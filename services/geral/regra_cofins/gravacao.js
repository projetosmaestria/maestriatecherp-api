const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const rf = require('../regras_filiais');

/*
 * Gravação das regras de Cofins, PIS/Pasep e CSLL (CadRegraCofins.btnGravarClick e RegrasCofins.btnExcluirClick do
 * desktop), numa transação: a regra, os itens das listas e as UFs juntos. Diferenças de propósito:
 *   - o código da regra nova vem do INSERT (o desktop relia "a última com estas condições", sem as UFs e os itens);
 *   - o valor mínimo de retenção é lido e gravado de novo (o desktop não o carregava ao alterar e gravava zero);
 *   - a lista específica de padronizados é conferida (o desktop olhava a de classificações fiscais) e a conferência de
 *     regra repetida usa a lista certa (o desktop trocava classificações fiscais e grupos nessa hora);
 *   - a conferência de regra repetida é feita regra a regra, com as UFs ("*" cruza com todas), sem as opções de base
 *     (que não entram na escolha da regra no cálculo) e só recusa o conflito novo: duas regras que já disputavam o
 *     mesmo item continuam podendo ser alteradas, desde que a alteração não crie outro;
 *   - os códigos das listas são conferidos (o desktop gravava o que estivesse digitado na grid);
 *   - SQL com parâmetros (uma aspa na descrição ou na justificativa quebrava a gravação);
 *   - a regra gravada em vendas, espelhos, pré-notas ou orçamentos não é excluída, e a exclusão leva as UFs junto (o
 *     desktop excluía qualquer regra e deixava as UFs dela).
 * Colunas que o banco não tem (TOTALIZA_EM_CSLL e as opções de base em bancos antigos) não são gravadas.
 */

const ROTULO_LISTA = { P: 'Produtos', S: 'Serviços', C: 'CFOP', T: 'Transações' };

/** Confere os itens das listas e o fornecedor da condicional. Lança ErroBaixa(422) com o que não existe. */
async function conferir(tr, nova, ocultas = []) {
	const jaEstava = new Set(ocultas.map((x) => `${x.codigo}/${x.filial}`));
	const problemas = [];
	const c = nova.colunas;
	for (const tipo of ['P', 'S', 'C', 'T']) {
		const itens = nova.itens.filter((x) => x.tipo === tipo && !(tipo === 'T' && jaEstava.has(`${x.codigo}/${x.filial}`)));
		if (!itens.length) continue;
		const mapa = await consulta.nomes(consulta.listaDosItens(tipo, c), itens, tr);
		const faltam = itens.filter((x) => !mapa.has(`${x.codigo}/${x.filial || 0}`));
		if (faltam.length) problemas.push(`${ROTULO_LISTA[tipo]}: ${faltam.map((x) => (x.filial ? `${x.codigo} (empresa ${x.filial})` : x.codigo)).join(', ')} não encontrado(s).`);
	}
	if (c.FORNECEDOR && !(await consulta.nomes('F', [{ codigo: c.FORNECEDOR }], tr)).size) problemas.push(`Produtos (condicional): fornecedor ${c.FORNECEDOR} não encontrado.`);
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Regras com as mesmas condições (candidatas a conflito), sem a própria. */
function candidatas(tr, colunas, codigo) {
	const chaves = regras.CHAVE_CONFLITO;
	return b.consultar(`SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM ${b.PUB()}.regras_cofins WHERE ${chaves.map((k) => `\`${k}\` = :${k}`).join(' AND ')} AND CODIGO <> :codigo`,
		{ ...Object.fromEntries(chaves.map((k) => [k, colunas[k]])), codigo: Number(codigo) || 0 }, tr);
}

/** Recusa (409) a regra que passaria a disputar um item com outra; o conflito que já existia antes da alteração é tolerado. */
async function conferirConflitos(tr, nova, gravada, codigo) {
	for (const c of await candidatas(tr, nova.colunas, codigo)) {
		const outra = await consulta.bruta(c.codigo, tr);
		const comuns = regras.conflito(nova, outra);
		if (comuns.length && !(gravada && regras.conflito(gravada, outra).length)) {
			throw regras.erro(409, `A regra ${c.codigo} - ${c.descricao} já tem condições de aplicação equivalentes a estas (${comuns.join(', ')}). Ajuste a regra ou altere aquela.`,
				{ conflito: c.codigo });
		}
	}
}

/** Regra pronta para gravar a partir do corpo da tela: { gravada, ocultas, nova }. As transações que o usuário não vê voltam para a lista. */
async function montar(codigo, dados, { filiais = null, tr = null, travar = false } = {}) {
	const gravada = codigo ? await consulta.bruta(codigo, tr, { travar }) : null;
	if (codigo && !gravada) throw regras.erro(404, `Regra de Cofins, PIS/Pasep e CSLL ${codigo} não encontrada.`);
	const ocultas = consulta.transacoesOcultas(gravada, filiais);
	return { gravada, ocultas, nova: regras.normalizar(rf.aplicarTransacoes(dados || {}, { ocultas, filiais, erro: regras.erro, comEmpresa: false })) };
}

/** Grava a regra (nova sem `codigo`). Recusa (409) a regra equivalente a outra, dizendo qual. Devolve { antes, depois } (para o log). `filiais`: empresas liberadas ao usuário (null = todas); as transações das outras continuam na regra. `transaction`: a de quem chama (simulação e regra programada). */
async function gravar(codigo, dados, { filiais = null, transaction = null } = {}) {
	return b.emTransacao(transaction, async (tr) => {
		const e = await consulta.estrutura(tr);
		const { gravada, ocultas, nova } = await montar(codigo, dados, { filiais, tr, travar: true });
		await conferir(tr, nova, ocultas);
		await conferirConflitos(tr, nova, gravada, codigo);
		const antes = gravada ? await consulta.ler(codigo, tr) : null;
		const colunas = Object.keys(nova.colunas).filter((k) => e.colunas.has(k));
		const valores = Object.fromEntries(colunas.map((k) => [k, nova.colunas[k]]));
		let id = gravada ? Number(gravada.colunas.CODIGO) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PUB()}.regras_cofins SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE CODIGO = :id`, { ...valores, id }, tr);
		} else {
			id = Number(await b.inserir(`INSERT INTO ${b.PUB()}.regras_cofins (${colunas.map((k) => `\`${k}\``).join(', ')}) VALUES (${colunas.map((k) => `:${k}`).join(', ')})`, valores, tr));
		}
		await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_cofins WHERE REGRA = :id`, { id }, tr);
		for (const x of nova.itens) {
			await b.executar(`INSERT INTO ${b.PUB()}.itens_regra_cofins (PROD_SERV, REGRA, COD_ITEM, FILIAL) VALUES (:tipo, :id, :codigo, :filial)`, { ...x, id }, tr);
		}
		if (e.uf) {
			await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_cofins_uf WHERE REGRA_COFINS_ID = :id`, { id }, tr);
			for (const [i, uf] of nova.ufs.entries()) {
				await b.executar(`INSERT INTO ${b.PUB()}.itens_regra_cofins_uf (REGRA_COFINS_ID, UF, ITEM) VALUES (:id, :uf, :item)`, { id, uf, item: i + 1 }, tr);
			}
		}
		return { antes, depois: await consulta.ler(id, tr) };
	});
}

/**
 * Exclui as regras (tudo ou nada): itens, UFs e a regra. Recusa (409) as que estão gravadas em vendas, espelhos,
 * pré-notas ou orçamentos e (422) as com transações de empresas não liberadas. Devolve as excluídas (para o log).
 */
async function excluir(codigos, { filiais = null } = {}) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma regra.');
	return b.emTransacao(null, async (tr) => {
		const e = await consulta.estrutura(tr);
		const alvos = [];
		const deOutras = [];
		for (const codigo of lista) {
			const r = await consulta.ler(codigo, tr);
			if (!r) throw regras.erro(404, `Regra de Cofins, PIS/Pasep e CSLL ${codigo} não encontrada.`);
			if (rf.restrito(filiais) && consulta.transacoesOcultas(await consulta.bruta(codigo, tr), filiais).length) deOutras.push(`${r.codigo} - ${r.descricao}`);
			alvos.push(r);
		}
		rf.recusarExclusao(deOutras, regras.erro);
		const emUso = await consulta.usos(lista, tr);
		if (emUso.size) {
			const texto = [...emUso.entries()].map(([c, usos]) => `regra ${c} (${usos.join(', ')})`).join('; ');
			throw regras.erro(409, `Nenhuma regra foi excluída: ${texto}. Regra já usada fica no histórico das notas; para deixar de usá-la, altere as condições.`,
				{ em_uso: [...emUso.keys()] });
		}
		for (const r of alvos) {
			await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_cofins WHERE REGRA = :c`, { c: r.codigo }, tr);
			if (e.uf) await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_cofins_uf WHERE REGRA_COFINS_ID = :c`, { c: r.codigo }, tr);
			await b.executar(`DELETE FROM ${b.PUB()}.regras_cofins WHERE CODIGO = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { montar, gravar, excluir };
