const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const rf = require('../../geral/regras_filiais');

/*
 * Gravação das regras de comissão (CadRegraComis.btnGravarClick e RegrasComis.btnExcluirClick do desktop), numa
 * transação: a regra, os itens das listas específicas e as faixas de valor juntos. Diferenças de propósito:
 *   - a conferência de "regra repetida" é feita regra a regra (o desktop somava as regras candidatas: uma que não
 *     cruzava "liberava" a gravação mesmo havendo outra igual, e as empresas ficavam fora da decisão) e diz qual
 *     regra conflita e em quais listas;
 *   - os códigos das listas são conferidos (o desktop gravava o que estivesse na grid);
 *   - o código da regra nova vem do INSERT (o desktop relia "a última com esta descrição e estas aplicações");
 *   - as faixas de valor só são gravadas com a opção ligada e preenchidas (o desktop gravava uma faixa 0,00/0,00 em
 *     toda regra) e a exclusão leva as faixas junto.
 */

const COLUNAS = () => Object.keys(regras.normalizar({
	descricao: 'x', aplicacao: { produtos: { tipo: 'G' } },
}).colunas);

/** Confere se os itens das listas existem. Lança ErroBaixa(422) com os que não existem. */
async function conferirItens(t, aplicacao) {
	const problemas = [];
	for (const d of regras.DIMENSOES) {
		const a = aplicacao[d.chave];
		if (a.tipo !== 'E') continue;
		const mapa = await consulta.nomes(d.chave, a.lista, a.itens, t);
		const def = d.listas[a.lista] || Object.values(d.listas)[0];
		// Série tem código único: a filial (AUX) vem do cadastro quando a tela não mandar
		if (d.chave === 'series') {
			for (const x of a.itens) {
				const achado = [...mapa.keys()].find((k) => k.startsWith(`${x.codigo}/`));
				if (achado) x.aux = Number(achado.split('/')[1]);
			}
		}
		const faltam = a.itens.filter((x) => !mapa.has(`${x.codigo}/${x.aux}`));
		if (faltam.length) problemas.push(`${d.rotulo}: ${faltam.map((x) => (x.aux ? `${x.codigo} (${x.aux})` : x.codigo)).join(', ')} não encontrado(s) em ${def.rotulo.toLowerCase()}.`);
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/**
 * Empresas liberadas ao usuário: ele só inclui transações, empresas e séries liberadas (422) e as não liberadas que a
 * regra já tinha continuam nela. Chamada depois da conferência, que completa a filial (AUX) das séries.
 */
function aplicarFiliais(aplicacao, gravada, filiais) {
	if (!rf.restrito(filiais)) return;
	const fora = consulta.ocultas(gravada, filiais);
	for (const d of consulta.DIMENSOES_FILIAL) {
		const a = aplicacao[d.chave];
		const { filialDe, nome } = consulta.POR_FILIAL[d.chave];
		const mantidos = gravada && gravada.colunas[d.coluna] === 'E' ? gravada.itens.filter((x) => x.tipo === d.item && !fora[d.chave].includes(x)).map((x) => x.codigo) : [];
		a.itens = rf.aplicarLista({ especifica: a.tipo === 'E', itens: a.itens }, { ocultas: fora[d.chave], filiais, filialDe, rotulo: d.rotulo, nome, mantidos, erro: regras.erro })
			.map((x) => ({ codigo: x.codigo, aux: x.aux }));
	}
}

/** Regras com as mesmas aplicações e condições (candidatas a conflito), sem a própria. */
async function candidatas(t, colunas, codigo) {
	const chaves = regras.CHAVE_CONFLITO;
	const where = chaves.map((k) => `\`${k}\` = :${k}`).join(' AND ');
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM ${b.PRI()}.regras_comis WHERE ${where} AND CODIGO <> :codigo`,
		{ ...Object.fromEntries(chaves.map((k) => [k, colunas[k]])), codigo: Number(codigo) || 0 }, t);
	return linhas;
}

/**
 * Grava a regra (nova sem `codigo`). Recusa (409) a regra que tem as mesmas condições de outra, dizendo qual e em
 * quais listas. Devolve { antes, depois } no formato da tela (para o log, com todos os itens). `filiais`: empresas
 * liberadas ao usuário (null = todas); a regra que ele não vê responde 404 e, no conflito, não é identificada.
 */
async function gravar(codigo, dados, { filiais = null } = {}) {
	const nova = regras.normalizar(dados);
	return b.emTransacao(null, async (t) => {
		const gravada = codigo ? await consulta.bruta(codigo, t, { travar: true }) : null;
		if (codigo && !consulta.visivel(gravada, filiais)) throw regras.erro(404, `Regra de comissão ${codigo} não encontrada.`);
		await conferirItens(t, nova.aplicacao);
		aplicarFiliais(nova.aplicacao, gravada, filiais);
		// A conferência pode completar o AUX (filial da série): os itens gravados saem da aplicação conferida
		nova.itens = regras.DIMENSOES.flatMap((d) => nova.aplicacao[d.chave].itens.map((x) => ({ tipo: d.item, codigo: x.codigo, aux: x.aux })));
		for (const c of await candidatas(t, nova.colunas, codigo)) {
			const outra = await consulta.bruta(c.codigo, t);
			const comuns = regras.conflito(nova, outra);
			if (comuns.length && !consulta.visivel(outra, filiais)) {
				throw regras.erro(409, 'Já existe uma regra de empresa não liberada para você com condições de aplicação equivalentes a estas. Ajuste as listas ou as condições, ou peça a alteração a quem tem acesso a essa empresa.');
			}
			if (comuns.length) {
				throw regras.erro(409, `A regra ${c.codigo} - ${c.descricao} já tem condições de aplicação equivalentes a estas (${comuns.join(', ')}). Ajuste as listas ou as condições, ou altere aquela regra.`,
					{ conflito: c.codigo });
			}
		}
		const antes = gravada ? await consulta.ler(codigo, t) : null;
		const colunas = COLUNAS();
		const valores = Object.fromEntries(colunas.map((k) => [k, nova.colunas[k]]));
		let id = gravada ? Number(gravada.colunas.CODIGO) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PRI()}.regras_comis SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE CODIGO = :id`, { ...valores, id }, t);
		} else {
			id = Number(await b.inserir(`INSERT INTO ${b.PRI()}.regras_comis (${colunas.map((k) => `\`${k}\``).join(', ')}) VALUES (${colunas.map((k) => `:${k}`).join(', ')})`, valores, t));
		}
		await b.executar(`DELETE FROM ${b.PRI()}.itens_regra_comis WHERE REGRA = :id`, { id }, t);
		for (const x of nova.itens) {
			await b.executar(`INSERT INTO ${b.PRI()}.itens_regra_comis (TIPO, COD_ITEM, AUX, REGRA) VALUES (:tipo, :codigo, :aux, :id)`, { ...x, id }, t);
		}
		await b.executar(`DELETE FROM ${b.PRI()}.faixa_valores_regra_comissao WHERE REGRA_COMISSAO_ID = :id`, { id }, t);
		for (const f of nova.faixas) {
			await b.executar(`INSERT INTO ${b.PRI()}.faixa_valores_regra_comissao (REGRA_COMISSAO_ID, PERCENTUAL_COMISSAO, VALOR_ATE) VALUES (:id, :percentual, :ate)`, { id, ...f }, t);
		}
		return { antes, depois: await consulta.ler(id, t) };
	});
}

/**
 * Exclui as regras (tudo ou nada): itens, faixas e a regra. Devolve as excluídas (para o log). Com `filiais`, a regra que
 * o usuário não vê é "não encontrada" e a que também vale para empresa não liberada não é excluída (422).
 */
async function excluir(codigos, { filiais = null } = {}) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma regra.');
	return b.emTransacao(null, async (t) => {
		const alvos = [];
		const deOutras = [];
		for (const codigo of lista) {
			const r = await consulta.ler(codigo, t);
			const g = r && rf.restrito(filiais) ? await consulta.bruta(codigo, t) : null;
			if (!r || (g && !consulta.visivel(g, filiais))) throw regras.erro(404, `Regra de comissão ${codigo} não encontrada.`);
			if (g && Object.values(consulta.ocultas(g, filiais)).some((x) => x.length)) deOutras.push(`${r.codigo} - ${r.descricao}`);
			alvos.push(r);
		}
		rf.recusarExclusaoLista(deOutras, regras.erro);
		for (const r of alvos) {
			await b.executar(`DELETE FROM ${b.PRI()}.itens_regra_comis WHERE REGRA = :c`, { c: r.codigo }, t);
			await b.executar(`DELETE FROM ${b.PRI()}.faixa_valores_regra_comissao WHERE REGRA_COMISSAO_ID = :c`, { c: r.codigo }, t);
			await b.executar(`DELETE FROM ${b.PRI()}.regras_comis WHERE CODIGO = :c`, { c: r.codigo }, t);
		}
		return alvos;
	});
}

module.exports = { gravar, excluir, aplicarFiliais };
