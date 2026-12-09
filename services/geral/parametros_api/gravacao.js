const b = require('./banco');
const c = require('./catalogo');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravações dos Parâmetros da API, numa transação só: o registro principal (parametro_api_sax) e as listas filhas,
 * que são apagadas e gravadas de novo, como TParametroAPISAX.Salvar do desktop. Antes de gravar confere o token
 * (formato e repetição), os códigos das listas e as transações/séries/planos/setores do faturamento.
 *
 * Erros: ErroParametroApi(status, mensagem, { erros }) — 404 não encontrado, 409 conflito (token repetido, parâmetro
 * da fila), 422 dados da tela.
 */

class ErroParametroApi extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const recusar = (status, mensagem, erros) => { throw new ErroParametroApi(status, mensagem, erros && erros.length ? { erros } : undefined); };

/** Códigos que não existem nos cadastros, por lista. */
async function conferirListas(listas, t, problemas) {
	for (const [nome, codigos] of Object.entries(listas)) {
		const itens = await consulta.comNomes(nome, codigos, t);
		const faltando = itens.filter((i) => !i.existe).map((i) => i.codigo);
		if (faltando.length) problemas.push(`${c.LISTAS[nome].rotulo}: não encontrado(s) ${faltando.join(', ')}.`);
	}
}

/** Transação, série, plano e setor de cada linha do faturamento (conforme os combos do desktop). */
async function conferirFaturamento(faturamento, t, problemas) {
	const planos = [...new Set(faturamento.flatMap((f) => [f.plano, f.plano_venda]).filter(Boolean))];
	const setores = [...new Set(faturamento.flatMap((f) => [f.setor, f.setor_venda]).filter(Boolean))];
	const [linhasPlano, linhasSetor] = await Promise.all([
		planos.length ? b.consultar(`SELECT CODIGO AS codigo, TIPO AS tipo, ATIVO AS ativo FROM ${b.PRI()}.plano_financeiro WHERE CODIGO IN (:planos)`, { planos }, t) : [],
		setores.length ? b.consultar(`SELECT CODIGO AS codigo FROM ${b.PRI()}.setores WHERE CODIGO IN (:setores)`, { setores }, t) : [],
	]);
	const plano = new Map(linhasPlano.map((p) => [Number(p.codigo), p]));
	const setor = new Set(linhasSetor.map((s) => Number(s.codigo)));
	const empresas = new Set((await consulta.comNomes('empresas', [...new Set(faturamento.map((f) => f.empresa))], t)).filter((e) => e.existe).map((e) => e.codigo));

	for (const [i, f] of faturamento.entries()) {
		const linha = `Faturamento de pedido de compra, linha ${i + 1}`;
		if (!empresas.has(f.empresa)) { problemas.push(`${linha}: empresa ${f.empresa} não encontrada.`); continue; }
		const ops = await consulta.opcoesFaturamento(f.empresa, t);
		const lado = (lista, transacao, serie, rotulo) => {
			const tr = lista.find((x) => x.codigo === transacao);
			if (!tr) problemas.push(`${linha}: a transação de ${rotulo} ${transacao} não é uma transação de ${rotulo} ativa da empresa ${f.empresa}.`);
			else if (!tr.series.some((s) => Number(s.codigo) === serie)) problemas.push(`${linha}: a série ${serie} não pertence à transação de ${rotulo} ${transacao}.`);
		};
		const conferirPlano = (codigo, rotulo) => {
			const p = plano.get(codigo);
			if (!p) problemas.push(`${linha}: plano financeiro de ${rotulo} ${codigo} não encontrado.`);
			else if (p.tipo !== 'O') problemas.push(`${linha}: o plano financeiro de ${rotulo} ${codigo} é totalizador; escolha um operacional.`);
			else if (p.ativo === 'N') problemas.push(`${linha}: o plano financeiro de ${rotulo} ${codigo} está inativo.`);
		};
		lado(ops.compra, f.transacao, f.serie, 'compra');
		conferirPlano(f.plano, 'compra');
		if (!setor.has(f.setor)) problemas.push(`${linha}: setor de compra ${f.setor} não encontrado.`);
		if (f.faturar_venda) {
			lado(ops.venda, f.transacao_venda, f.serie_venda, 'venda');
			conferirPlano(f.plano_venda, 'venda');
			if (!setor.has(f.setor_venda)) problemas.push(`${linha}: setor de venda ${f.setor_venda} não encontrado.`);
		}
	}
}

async function gravarFilhas(id, dados, t) {
	for (const tabela of [...Object.values(c.LISTAS).map((l) => l.tabela), 'parametro_api_sax_pedido_compra']) {
		await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE PARAMETRO_API_SAX_ID = :id`, { id }, t);
	}
	for (const [nome, def] of Object.entries(c.LISTAS)) {
		const codigos = dados.listas[nome];
		if (!codigos.length) continue;
		const valores = codigos.map((_, i) => `(:id, :c${i})`).join(', ');
		await b.executar(`INSERT INTO ${b.PRI()}.${def.tabela} (PARAMETRO_API_SAX_ID, ${def.coluna}) VALUES ${valores}`,
			Object.fromEntries([['id', id], ...codigos.map((cod, i) => [`c${i}`, cod])]), t);
	}
	for (const f of dados.faturamento) {
		await b.executar(`INSERT INTO ${b.PRI()}.parametro_api_sax_pedido_compra (PARAMETRO_API_SAX_ID, EMPRESA_ID, TRANSACAO_ID, SERIE_ID,
			PLANO_FINANCEIRO_ID, SETOR_ID, FATURAR_PEDIDO_VENDA, TRANSACAO_VENDA_ID, SERIE_VENDA_ID, PLANO_FINANCEIRO_VENDA_ID, SETOR_VENDA_ID)
			VALUES (:id, :empresa, :transacao, :serie, :plano, :setor, :faturar, :transacao_venda, :serie_venda, :plano_venda, :setor_venda)`,
		{ id, ...f, faturar: f.faturar_venda ? 'S' : 'N' }, t);
	}
}

/**
 * Inclui (id = 0) ou altera um parâmetro. Devolve { id, novo, antes, depois, logs }; antes/depois são resumos sem
 * token nem senha em claro.
 */
async function salvar(id, pedido) {
	const novo = !id;
	return b.emTransacao(async (t) => {
		const atual = novo ? null : await consulta.ler(id, { t, travar: true, nomes: false });
		if (!novo && !atual) recusar(404, `Parâmetro da API ${id} não encontrado.`);

		const { dados, problemas } = regras.normalizar(pedido, { novo });
		if (!problemas.length) {
			const [repetido] = await b.consultar(`SELECT ID FROM ${b.PRI()}.parametro_api_sax WHERE TOKEN = :token AND ID <> :id LIMIT 1`, { token: dados.token, id: id || 0 }, t);
			if (repetido) recusar(409, `Este token já é usado pelo parâmetro ${repetido.ID}. Gere um novo token.`);
			await conferirListas(dados.listas, t, problemas);
			await conferirFaturamento(dados.faturamento, t, problemas);
		}
		if (problemas.length) recusar(422, problemas.length === 1 ? problemas[0] : 'Corrija os dados do parâmetro.', problemas);

		const colunas = regras.paraColunas(dados);
		const nomes = Object.keys(colunas);
		let codigo = id;
		if (novo) {
			codigo = await b.inserir(`INSERT INTO ${b.PRI()}.parametro_api_sax (${nomes.join(', ')}) VALUES (${nomes.map((n) => `:${n}`).join(', ')})`, colunas, t);
		} else {
			await b.executar(`UPDATE ${b.PRI()}.parametro_api_sax SET ${nomes.map((n) => `${n} = :${n}`).join(', ')} WHERE ID = :ID_ATUAL`, { ...colunas, ID_ATUAL: id }, t);
		}
		await gravarFilhas(codigo, dados, t);

		return {
			id: codigo, novo,
			antes: regras.resumo(atual), depois: regras.resumo(dados),
			senha_alterada: dados.senha !== undefined,
			logs: [[novo ? '1' : '2', regras.textoLog(codigo, dados.descricao)]],
		};
	});
}

/** Exclui o parâmetro e todas as listas filhas (o desktop deixava as filhas órfãs). O da fila (ID 1) não sai. */
async function excluir(id) {
	return b.emTransacao(async (t) => {
		const atual = await consulta.ler(id, { t, travar: true, nomes: false });
		if (!atual) recusar(404, `Parâmetro da API ${id} não encontrado.`);
		if (id === 1) recusar(409, 'O parâmetro 1 é o usado pela fila de integração do MaestriaTech e não pode ser excluído. Para bloquear o acesso, desmarque Ativo.');
		for (const tabela of c.TABELAS_FILHAS) await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE PARAMETRO_API_SAX_ID = :id`, { id }, t);
		await b.executar(`DELETE FROM ${b.PRI()}.parametro_api_sax WHERE ID = :id`, { id }, t);
		return { id, antes: regras.resumo(atual), logs: [['3', regras.textoLog(id, atual.descricao)]] };
	});
}

module.exports = { salvar, excluir, ErroParametroApi };
