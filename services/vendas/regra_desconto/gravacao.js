const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação das regras de desconto (uFrmCadastroRegraDesconto.btnGravarClick e uFrmConsultaRegraDesconto.btnExcluirClick
 * do desktop), numa transação: a regra, os itens da lista específica e as empresas juntos. Diferenças de propósito:
 *   - a regra condicional nova é gravada (o INSERT do desktop listava 17 colunas e mandava 14 valores e falhava);
 *   - a conferência de "regra repetida" é feita regra a regra e diz qual regra conflita (no desktop, a específica
 *     lia uma coluna que não existe e dava erro, e as empresas ficavam fora da decisão);
 *   - os códigos das listas e das empresas são conferidos (o desktop gravava o que estivesse na grid);
 *   - SQL com parâmetros (o desktop concatenava a descrição: uma aspa quebrava a gravação);
 *   - a exclusão leva as empresas junto (no desktop ficavam sobrando em empresas_regra_desconto).
 */

const COLUNAS = Object.keys(regras.normalizar({ descricao: 'x', valor_desconto: 1 }).colunas);

/** Confere se os itens da lista e as empresas existem. Lança ErroBaixa(422) com os que não existem. */
async function conferirItens(t, nova) {
	const problemas = [];
	const c = nova.colunas;
	if (c.APLICACAO_PRODUTO === 'E') {
		const mapa = await consulta.nomes(c.SUBAPLICACAO_PRODUTO, nova.itens, t);
		const faltam = nova.itens.filter((x) => !mapa.has(`${x.codigo}/${x.aux}`));
		const lista = regras.LISTAS[c.SUBAPLICACAO_PRODUTO];
		if (faltam.length) problemas.push(`Produtos: ${faltam.map((x) => (x.aux ? `${x.codigo} (grupo ${x.aux})` : x.codigo)).join(', ')} não encontrado(s) em ${lista.rotulo.toLowerCase()}.`);
	}
	if (nova.empresas.length) {
		const mapa = await consulta.nomes('empresas', nova.empresas.map((codigo) => ({ codigo })), t);
		const faltam = nova.empresas.filter((e) => !mapa.has(`${e}/0`));
		if (faltam.length) problemas.push(`Empresas: ${faltam.join(', ')} não encontrada(s).`);
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Regras com as mesmas aplicações e valores (candidatas a conflito), sem a própria. */
async function candidatas(t, colunas, id) {
	const chaves = regras.CHAVE_CONFLITO.filter((k) => k !== 'DATA_VALIDADE_DESCONTO');
	const where = chaves.map((k) => `\`${k}\` = :${k}`);
	where.push(colunas.DATA_VALIDADE_DESCONTO ? 'DATA_VALIDADE_DESCONTO = :DATA_VALIDADE_DESCONTO' : "(VALIDADE_DESCONTO <> 'DEFINIDA' OR DATA_VALIDADE_DESCONTO IS NULL)");
	return b.consultar(`SELECT ID AS codigo, DESCRICAO AS descricao FROM ${b.PUB()}.regras_desconto WHERE ${where.join(' AND ')} AND ID <> :id`,
		{ ...Object.fromEntries(regras.CHAVE_CONFLITO.map((k) => [k, colunas[k]])), id: Number(id) || 0 }, t);
}

/**
 * Empresas liberadas ao usuário (`filiais`: null = todas): ele só inclui na regra empresas liberadas (422 com as
 * outras) e as empresas não liberadas que a regra já tinha continuam nela (ele não as vê nem as tira).
 */
function aplicarFiliais(nova, gravada, filiais) {
	if (filiais === null || filiais === undefined) return;
	const anteriores = gravada && gravada.colunas.APLICACAO_EMPRESA === 'ESPECIFICO' ? gravada.empresas : [];
	const { ocultas } = consulta.separarEmpresas(anteriores, filiais);
	const recusadas = consulta.separarEmpresas(nova.empresas, filiais).ocultas.filter((e) => !ocultas.includes(e));
	if (recusadas.length) throw regras.erro(422, `Empresas: ${recusadas.join(', ')} não liberada(s) para você.`, [`Empresas: ${recusadas.join(', ')} não liberada(s) para você.`]);
	if (nova.colunas.APLICACAO_EMPRESA === 'ESPECIFICO') nova.empresas = [...new Set([...nova.empresas, ...ocultas])];
}

/**
 * Grava a regra (nova sem `id`). Recusa (409) a regra equivalente a outra, dizendo qual. Devolve { antes, depois } no
 * formato da tela (para o log, com todas as empresas). Regra que o usuário não vê (filiais) responde 404.
 */
async function gravar(id, dados, { filiais = null } = {}) {
	const nova = regras.normalizar(dados);
	return b.emTransacao(null, async (t) => {
		const gravada = id ? await consulta.bruta(id, t, { travar: true }) : null;
		if (id && !consulta.visivel(gravada, filiais)) throw regras.erro(404, `Regra de desconto ${id} não encontrada.`);
		aplicarFiliais(nova, gravada, filiais);
		await conferirItens(t, nova);
		if (nova.colunas.APLICACAO_PRODUTO !== 'N') {
			for (const c of await candidatas(t, nova.colunas, id)) {
				const comuns = regras.conflito(nova, await consulta.bruta(c.codigo, t));
				if (comuns.length) {
					throw regras.erro(409, `A regra ${c.codigo} - ${c.descricao} já tem condições de aplicação equivalentes a estas (${comuns.join(', ')}). Ajuste a regra ou altere aquela.`,
						{ conflito: c.codigo });
				}
			}
		}
		const antes = gravada ? await consulta.ler(id, t) : null;
		const valores = Object.fromEntries(COLUNAS.map((k) => [k, nova.colunas[k]]));
		let codigo = gravada ? Number(gravada.colunas.ID) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PUB()}.regras_desconto SET ${COLUNAS.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE ID = :codigo`, { ...valores, codigo }, t);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${b.PUB()}.regras_desconto (${COLUNAS.map((k) => `\`${k}\``).join(', ')}) VALUES (${COLUNAS.map((k) => `:${k}`).join(', ')})`, valores, t));
		}
		await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_desconto WHERE REGRA_DESCONTO_ID = :codigo`, { codigo }, t);
		for (const x of nova.itens) {
			await b.executar(`INSERT INTO ${b.PUB()}.itens_regra_desconto (TIPO, REGRA_DESCONTO_ID, COD_ITEM, AUX) VALUES ('P', :codigo, :item, :aux)`, { codigo, item: x.codigo, aux: x.aux }, t);
		}
		await b.executar(`DELETE FROM ${b.PUB()}.empresas_regra_desconto WHERE REGRA_DESCONTO_ID = :codigo`, { codigo }, t);
		for (const empresa of nova.empresas) {
			await b.executar(`INSERT INTO ${b.PUB()}.empresas_regra_desconto (EMPRESA_ID, REGRA_DESCONTO_ID) VALUES (:empresa, :codigo)`, { empresa, codigo }, t);
		}
		return { antes, depois: await consulta.ler(codigo, t) };
	});
}

/**
 * Exclui as regras (tudo ou nada): itens, empresas e a regra. Devolve as excluídas (para o log). Com `filiais`, a regra
 * que o usuário não vê é "não encontrada" e a que também vale para empresa não liberada a ele não é excluída (422).
 */
async function excluir(ids, { filiais = null } = {}) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma regra.');
	return b.emTransacao(null, async (t) => {
		const alvos = [];
		const deOutras = [];
		for (const id of lista) {
			const r = await consulta.ler(id, t);
			if (!r || !consulta.visivel(await consulta.bruta(id, t), filiais)) throw regras.erro(404, `Regra de desconto ${id} não encontrada.`);
			const { ocultas } = consulta.separarEmpresas(r.empresas.itens, filiais);
			if (ocultas.length) deOutras.push(`${r.codigo} - ${r.descricao}`);
			alvos.push(r);
		}
		if (deOutras.length) {
			throw regras.erro(422, `Nenhuma regra foi excluída: ${deOutras.join('; ')} também vale(m) para empresas não liberadas para você. Peça a exclusão a quem tem acesso a essas empresas.`, { bloqueados: deOutras });
		}
		for (const r of alvos) {
			await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_desconto WHERE REGRA_DESCONTO_ID = :c`, { c: r.codigo }, t);
			await b.executar(`DELETE FROM ${b.PUB()}.empresas_regra_desconto WHERE REGRA_DESCONTO_ID = :c`, { c: r.codigo }, t);
			await b.executar(`DELETE FROM ${b.PUB()}.regras_desconto WHERE ID = :c`, { c: r.codigo }, t);
		}
		return alvos;
	});
}

module.exports = { gravar, excluir, aplicarFiliais };
