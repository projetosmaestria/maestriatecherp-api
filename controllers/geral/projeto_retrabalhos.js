const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { SQL, SITUACOES } = require('../ppcp/retrabalho_filtros');
const R = require('./projeto_resumo');

/*
 * Retrabalhos no Painel do projeto (controllers/geral/projeto_analise.js): indicador em `resultado.retrabalhos` e a
 * seção `retrabalhos` (lista com os custos de cada um). Permissão da tela de origem: 1048.01.
 *
 * O retrabalho é do projeto pelo pedido dele (cad_orca.ID_PROJETO ou PROJETO_SERVICO_ID, inclusive o cancelado: o custo
 * aconteceu); o registrado só com a OP entra pelo pedido de origem da OP (ped_prod). Só as empresas liberadas.
 * Custos pela mesma conta de PPCP > Retrabalhos (SQL de retrabalho_filtros.js): material do empenho da OP de retrabalho
 * + horas apontadas × custo da hora da empresa + despesas pendentes e aprovadas (recusadas fora).
 *
 * O custo NÃO entra no pago nem nas margens do projeto (decisão de 17/12/2026): vai na margem à parte
 * `margem_com_retrabalho`. A despesa cujo título já está pago NESTE projeto (a aprovação grava o título sem projeto, mas
 * ele pode ser ligado depois) já foi descontada pelo pago e não é descontada de novo (`despesas_no_pago`).
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const PRO = () => bancoEmpresa.banco('producao');
const consultar = (sql) => db.query(sql, { type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = R.valor;
const r4 = (v) => Math.round(n(v) * 10000) / 10000;

const PERMISSAO = {
	codigo: '1048.01', acao: 'consultar os retrabalhos',
	caminho: 'Aba PPCP &gt; Producao &gt; 1048 - Retrabalhos &gt; Marcar Consultar (1048.01)',
};
const NOMES = Object.fromEntries(SITUACOES.map((s) => [s.valor, s.texto]));
const DESPESA = { P: 'Aguardando aprovação', A: 'Aprovada' };
const FILTROS = { abertos: "r.SITUACAO <> 'R'", resolvidos: "r.SITUACAO = 'R'" };

/** Bloco da análise: { bloqueado, mensagem } sem 1048.01 ou { cond } (empresas liberadas e a escolhida). */
async function contexto(req, empresa) {
	if (!(await helper.verificarPermissao(PERMISSAO.codigo, req.userId))) return R.bloqueado(PERMISSAO);
	return { cond: `${await filiais.condicao(req, 'r.FILIAL')}${n(empresa) ? ` AND r.FILIAL = ${n(empresa)}` : ''}` };
}

const doProjeto = (codigo) => {
	const pedidos = `SELECT vp.orc FROM ${R.pedidoProjeto(codigo)} vp`;
	return `(r.PEDIDO IN (${pedidos}) OR (r.PEDIDO = 0 AND r.OP > 0 AND r.OP IN (SELECT pp.PRODUCAO FROM ${PRO()}.ped_prod pp WHERE pp.PEDIDO IN (${pedidos}))))`;
};

/** Base do cliente ainda sem as tabelas dos retrabalhos: o painel segue sem eles. */
function semTabela(erro) {
	if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes((erro && (erro.original || erro.parent || erro).code) || '')) return false;
	console.error('Painel do projeto: retrabalhos indisponíveis nesta base:', erro.message);
	return true;
}

/** Custos de cada retrabalho (uma linha por retrabalho), para somar ou listar. */
const COLUNAS_CUSTO = () => `${SQL.material()} material, ${SQL.horas()} horas, ${SQL.custoHora()} custo_hora, ${SQL.despesas()} despesas`;
function custosDa(l) {
	const maoObra = r2(n(l.horas) * n(l.custo_hora));
	return { material: r2(l.material), horas: r2(l.horas), custo_hora: r2(l.custo_hora), mao_obra: maoObra, despesas: r2(l.despesas), total: r2(r2(l.material) + maoObra + r2(l.despesas)) };
}
function somar(linhas) {
	const t = { material: 0, horas: 0, mao_obra: 0, despesas: 0, total: 0, horas_sem_custo: 0 };
	for (const l of linhas) {
		const c = custosDa(l);
		for (const k of ['material', 'horas', 'mao_obra', 'despesas', 'total']) t[k] += c[k];
		if (!c.custo_hora) t.horas_sem_custo += c.horas;
	}
	return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, r2(v)]));
}

/**
 * Indicador do projeto inteiro: quantidade por situação e custos. condPagar: condição do bloco a pagar (null sem
 * 115.01) para achar as despesas que já estão no pago do projeto. null se a base não tem os retrabalhos.
 */
async function indicador(bloco, codigo, { condPagar = null } = {}) {
	try {
		const linhas = await consultar(`SELECT r.CODIGO codigo, r.SITUACAO situacao, r.PEDIDO pedido, ${COLUNAS_CUSTO()},
				${SQL.despesasPendentes()} despesas_pendentes
			FROM ${PRI()}.retrabalho r WHERE ${doProjeto(codigo)}${bloco.cond}`);
		const [pago = {}] = condPagar === null || !linhas.length ? [] : await consultar(`SELECT COALESCE(SUM(d.VALOR), 0) valor
			FROM ${PRI()}.retrabalho r JOIN ${PRI()}.retrabalho_despesa d ON d.RETRABALHO = r.CODIGO AND d.SITUACAO <> 'R'
			JOIN ${FIN()}.ct_pagar x ON x.CODIGO = d.TITULO AND x.ID_PROJETO = ${Number(codigo)} AND IFNULL(x.AGRUP_DESTINO, 0) = 0 AND ${R.PAGO}
			WHERE ${doProjeto(codigo)}${bloco.cond}${condPagar}`); // baixas-somente-leitura
		const qtd = (s) => linhas.filter((l) => l.situacao === s).length;
		return {
			quantidade: linhas.length, pedidos: new Set(linhas.map((l) => n(l.pedido)).filter(Boolean)).size,
			abertos: qtd('A'), em_producao: qtd('P'), enviados: qtd('E'), resolvidos: qtd('R'),
			custo: somar(linhas), despesas_pendentes: linhas.reduce((s, l) => s + n(l.despesas_pendentes), 0),
			despesas_no_pago: r2(pago.valor),
		};
	} catch (erro) {
		if (!semTabela(erro)) throw erro;
		return null;
	}
}

/**
 * Seção: retrabalhos (mais recentes primeiro) com os custos e, em `custos`, cada lançamento que os forma (material,
 * mão de obra e despesas) dos retrabalhos da página. Período pela data da ocorrência (sem ela, a de abertura).
 * situacao: abertos (não resolvidos) ou resolvidos. `totais` é de todos os filtrados.
 */
async function secao(bloco, codigo, { pg, per = null, situacao = '' }) {
	let where = `${doProjeto(codigo)}${bloco.cond}`;
	if (FILTROS[situacao]) where += ` AND ${FILTROS[situacao]}`;
	if (per) where += ` AND ${SQL.dataPeriodo()} BETWEEN ${R.lit(per.ini)} AND ${R.lit(per.fim)}`;
	try {
		const todos = await consultar(`SELECT r.CODIGO codigo, ${COLUNAS_CUSTO()} FROM ${PRI()}.retrabalho r WHERE ${where}`);
		const linhas = !todos.length ? [] : await consultar(`SELECT r.CODIGO codigo, r.FILIAL empresa, DATE_FORMAT(${SQL.dataPeriodo()}, '%Y-%m-%d') data,
				DATE_FORMAT(r.DATA_RESOLUCAO, '%Y-%m-%d') data_resolucao, NULLIF(r.PEDIDO, 0) pedido, IF(r.PEDIDO > 0, ${SQL.pedidoNumero()}, NULL) pedido_numero,
				NULLIF(r.OP, 0) op, NULLIF(r.OP_RETRABALHO, 0) op_retrabalho, k.NOME classificacao, NULLIF(r.PRODUTO, 0) produto_codigo, TRIM(pr.DESCRICAO) produto,
				r.DESCRICAO descricao, r.SITUACAO situacao, ${SQL.despesasPendentes()} despesas_pendentes
			FROM ${PRI()}.retrabalho r
			LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = r.PEDIDO AND r.PEDIDO > 0
			LEFT JOIN ${PRI()}.retrabalho_classificacao k ON k.CODIGO = r.CLASSIFICACAO
			LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = r.PRODUTO AND r.PRODUTO > 0
			WHERE ${where} ORDER BY ${SQL.dataPeriodo()} DESC, r.CODIGO DESC${pg.sql}`);
		const porCodigo = new Map(todos.map((l) => [n(l.codigo), custosDa(l)]));
		const itens = linhas.map((l) => ({
			...l, codigo: n(l.codigo), empresa: n(l.empresa), pedido: n(l.pedido) || null, op: n(l.op) || null, op_retrabalho: n(l.op_retrabalho) || null,
			produto_codigo: n(l.produto_codigo) || null, descricao: String(l.descricao || '').trim(), situacao_nome: NOMES[l.situacao] || l.situacao,
			despesas_pendentes: n(l.despesas_pendentes), custos: porCodigo.get(n(l.codigo)) || custosDa({}),
		}));
		return { total: todos.length, limit: pg.limit, offset: pg.offset, itens, custos: await lancamentos(itens), totais: somar(todos) };
	} catch (erro) {
		if (!semTabela(erro)) throw erro;
		return { total: 0, limit: pg.limit, offset: pg.offset, itens: [], custos: [], totais: somar([]) };
	}
}

/** Os lançamentos que formam o custo dos retrabalhos, na ordem deles: material, mão de obra e despesas. */
async function lancamentos(itens) {
	if (!itens.length) return [];
	const codigos = itens.map((i) => i.codigo).join(',');
	const [materiais, despesas] = await Promise.all([
		consultar(`SELECT r.CODIGO retrabalho, ae.PRODUTO produto, TRIM(pr.DESCRICAO) descricao, ae.CUSTO custo, IF(ae.UTILIZADO > 0, ae.UTILIZADO, ae.QUANTIDADE) quantidade,
				IF(ae.UTILIZADO > 0, 'utilizado', 'previsto') base
			FROM ${PRI()}.retrabalho r JOIN ${PRO()}.ajuste_empenho ae ON ae.PRODUCAO = r.OP_RETRABALHO
			LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = ae.PRODUTO
			WHERE r.CODIGO IN (${codigos}) AND r.OP_RETRABALHO > 0 ORDER BY ae.ITEM, ae.PRODUTO`),
		consultar(`SELECT d.RETRABALHO retrabalho, d.ID id, DATE_FORMAT(d.DATA, '%Y-%m-%d') data, TRIM(d.DESCRICAO) descricao, d.VALOR valor, d.SITUACAO situacao,
				NULLIF(TRIM(d.DOCUMENTO), '') documento, NULLIF(d.TITULO, 0) titulo, COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) fornecedor
			FROM ${PRI()}.retrabalho_despesa d LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = d.FORNECEDOR AND d.FORNECEDOR > 0
			WHERE d.RETRABALHO IN (${codigos}) AND d.SITUACAO <> 'R' ORDER BY d.DATA, d.ID`),
	]);
	const vazio = { data: null, documento: null, fornecedor: null, situacao: null, situacao_nome: null, titulo: null };
	return itens.flatMap((i) => [
		...materiais.filter((m) => n(m.retrabalho) === i.codigo).map((m) => ({
			retrabalho: i.codigo, tipo: 'material', descricao: m.descricao || `Produto ${m.produto}`, ...vazio,
			produto_codigo: n(m.produto), quantidade: r4(m.quantidade), base: m.base, custo_unitario: r4(m.custo), valor: r2(n(m.custo) * n(m.quantidade)),
		})),
		...(i.custos.horas > 0 ? [{
			retrabalho: i.codigo, tipo: 'mao_obra', descricao: 'Horas apontadas na OP de retrabalho', ...vazio,
			quantidade: i.custos.horas, custo_unitario: i.custos.custo_hora, valor: i.custos.mao_obra,
		}] : []),
		...despesas.filter((d) => n(d.retrabalho) === i.codigo).map((d) => ({
			retrabalho: i.codigo, tipo: 'despesa', descricao: d.descricao || 'Despesa', data: d.data, documento: d.documento, fornecedor: d.fornecedor || null,
			situacao: d.situacao, situacao_nome: DESPESA[d.situacao] || d.situacao, titulo: n(d.titulo) || null, quantidade: null, custo_unitario: null, valor: r2(d.valor),
		})),
	]);
}

module.exports = { PERMISSAO, contexto, indicador, secao, somar, custosDa };
