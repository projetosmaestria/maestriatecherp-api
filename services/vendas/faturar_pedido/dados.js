const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');

/*
 * Leitura do pedido de venda para o faturamento (etapa 1 do faturamento de saída): cabeçalho (cad_orca), produtos
 * (pro_orca com o tipo do produto), serviços (ser_orca), parcelas não faturadas (par_orca), lotes separados
 * (lotes_series_orca), vendedores (vend_orca), a transação, a série e os parâmetros da empresa e do sistema.
 * Só leitura; com `travar`, o pedido fica travado (FOR UPDATE) até o fim da transação, para dois faturamentos do mesmo
 * pedido não passarem juntos.
 */

const num = (v) => Number(v) || 0;
const sn = (v) => String(v || '').trim().toUpperCase() === 'S';

// Colunas que a tabela tem neste banco (nem todo cliente tem todas): núcleo comum das notas de saída
const { colunas, limparCache } = require('../nota_saida_nucleo/colunas');

async function pedido(codigo, t = null, { travar = false } = {}) {
	const [p] = await b.consultar(`SELECT * FROM ${b.PRI()}.cad_orca WHERE CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo }, t);
	return p || null;
}

async function produtos(codigo, t = null) {
	return b.consultar(`
		SELECT po.*, cp.TIPO AS TIPO_PRODUTO, cp.DESCRICAO AS DESCRICAO_PRODUTO, cp.CONTR_LOTE_SERIE, cp.BLOQ_RECALC
		  FROM ${b.PRI()}.pro_orca po
		  LEFT JOIN ${b.PUB()}.cad_prod cp ON cp.CODIGO = po.PRODUTO
		 WHERE po.ORCAMENTO = :codigo ORDER BY po.SEQUENCIA`, { codigo }, t);
}

async function servicos(codigo, t = null) {
	return b.consultar(`
		SELECT so.*, cs.APLICACAO AS DESCRICAO_SERVICO
		  FROM ${b.PRI()}.ser_orca so
		  LEFT JOIN ${b.PUB()}.cad_serv cs ON cs.CODIGO = so.SERVICO
		 WHERE so.ORCAMENTO = :codigo ORDER BY so.SEQUENCIA`, { codigo }, t).catch(() => b.consultar(
		`SELECT so.* FROM ${b.PRI()}.ser_orca so WHERE so.ORCAMENTO = :codigo ORDER BY so.SEQUENCIA`, { codigo }, t));
}

async function parcelas(codigo, t = null) {
	return b.consultar(`SELECT * FROM ${b.PRI()}.par_orca WHERE ORCAMENTO = :codigo AND IFNULL(FATURADO, 'N') <> 'S' ORDER BY PARCELA, VENCIMENTO`, { codigo }, t);
}

async function lotes(codigo, t = null) {
	return b.consultar(`SELECT SEQUENCIA, LOTE_SERIE, QTDE_SEPARADA, QTDE_MOV FROM ${b.PRI()}.lotes_series_orca WHERE ORCAMENTO = :codigo AND QTDE_SEPARADA > 0`, { codigo }, t);
}

async function vendedores(p, t = null) {
	const l = await b.consultar(`SELECT VENDEDOR, SEQ FROM ${b.PRI()}.vend_orca WHERE ORCAMENTO = :codigo ORDER BY SEQ`, { codigo: num(p.CODIGO) }, t).catch(() => []);
	const lista = [...new Set(l.map((x) => num(x.VENDEDOR)).filter(Boolean))];
	if (!lista.length && num(p.VENDEDOR)) lista.push(num(p.VENDEDOR));
	return lista;
}

async function transacao(filial, codigo, t = null) {
	const [tr] = await b.consultar(`SELECT * FROM ${b.PRI()}.transacoes WHERE FILIAL = :filial AND CODIGO = :codigo`, { filial, codigo }, t);
	return tr || null;
}

async function serie(codigo, t = null) {
	const [s] = await b.consultar(`SELECT * FROM ${b.PRI()}.series WHERE CODIGO = :codigo`, { codigo }, t);
	return s || null;
}

async function seriesDaEmpresa(filial, t = null) {
	return b.consultar(`SELECT * FROM ${b.PRI()}.series WHERE FILIAL = :filial ORDER BY NOME, CODIGO`, { filial }, t);
}

async function empresa(filial, t = null) {
	const [e] = await b.consultar(`SELECT * FROM ${b.PRI()}.empresas WHERE FILIAL = :filial`, { filial }, t);
	return e || null;
}

async function parametros(t = null) {
	const [p] = await b.consultar(`SELECT * FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => [null]);
	return p || {};
}

async function cliente(codigo, t = null) {
	const [c] = await b.consultar(`SELECT CODIGO, NOME, REDE_GRUPO, PRIMEIRA_COMPRA, CREDITO, FIS_JUR FROM ${b.PUB()}.cad_clie WHERE CODIGO = :codigo`, { codigo }, t);
	return c || null;
}

/** Tudo o que o faturamento precisa do pedido, com os itens já com a quantidade a faturar (sem a escolha da tela). */
async function carregar(codigo, { transaction = null, travar = false } = {}) {
	const p = await pedido(codigo, transaction, { travar });
	if (!p) return null;
	const [prods, servs, pars, lts, vends, emp, par] = await Promise.all([
		produtos(codigo, transaction), servicos(codigo, transaction), parcelas(codigo, transaction), lotes(codigo, transaction),
		vendedores(p, transaction), empresa(num(p.FILIAL), transaction), parametros(transaction),
	]);
	return { pedido: p, produtos: prods, servicos: servs, parcelas: pars, lotes: lts, vendedores: vends, empresa: emp, parametros: par };
}

/**
 * Itens com o que falta faturar, conforme a transação (pura sobre o que foi lido): produtos aprovados com saldo (a
 * quantidade separada quando a transação confere a separação e o tipo movimenta estoque) e serviços aprovados com saldo.
 * `semEstoque` (nota da ordem de recebimentos): nenhum produto movimenta o estoque, então vai o saldo inteiro, sem
 * separação, sem setor e sem lotes.
 */
function itensAFaturar(d, tr, { semEstoque = false } = {}) {
	const movEstoque = String((tr && tr.MOV_ESTOQUE) || '').split('');
	const movimenta = (tipo) => !semEstoque && !!tr && String(tr.ENT_SAI || '').toUpperCase() !== 'X' && movEstoque[num(tipo)] !== 'N';
	const verifica = sn(tr && tr.VERIF_SEPAR_PROD);
	const produtosP = sn(tr ? tr.PRODUTOS : 'S') ? d.produtos.filter((l) => regras.APROVADOS_PRODUTO.includes(String(l.APROVADO || '').toUpperCase())) : [];
	const servicosP = sn(tr ? tr.SERVICOS : 'S') ? d.servicos.filter((l) => regras.APROVADOS_SERVICO.includes(String(l.APROVADO || '').toUpperCase())) : [];
	return {
		produtos: produtosP.map((l) => ({
			linha: l, sequencia: num(l.SEQUENCIA), produto: num(l.PRODUTO), descricao: String(l.DESCRICAO_PRODUTO || '').trim(),
			saldo: regras.saldo(l), movimenta: movimenta(l.TIPO_PRODUTO),
			maximo: regras.quantidadeProduto(l, { verificaSeparacao: verifica, movimentaEstoque: movimenta(l.TIPO_PRODUTO) }),
		})).filter((i) => i.saldo > 0),
		servicos: servicosP.map((l) => ({
			linha: l, sequencia: num(l.SEQUENCIA), servico: num(l.SERVICO), descricao: String(l.DESCRICAO_SERVICO || '').trim(),
			saldo: regras.saldo(l), maximo: regras.saldo(l),
		})).filter((i) => i.saldo > 0),
		verificaSeparacao: verifica,
	};
}

/* ---- Vários pedidos numa nota (etapa 3, 06/12/2026): nomes para a janela e o que a nota pede a mais ---- */

async function nomes(sql, codigos, t = null) {
	const lista = [...new Set((codigos || []).map(num).filter(Boolean))];
	if (!lista.length) return new Map();
	const l = await b.consultar(sql, { lista }, t).catch(() => []);
	return new Map(l.map((x) => [num(x.CODIGO), String(x.NOME || '').trim()]));
}
const nomesClientes = (codigos, t = null) => nomes(`SELECT CODIGO, NOME FROM ${b.PUB()}.cad_clie WHERE CODIGO IN (:lista)`, codigos, t);
const nomesVendedores = (codigos, t = null) => nomes(`SELECT CODIGO, NOME FROM ${b.PUB()}.cad_vend WHERE CODIGO IN (:lista)`, codigos, t);
const nomesFormas = (codigos, t = null) => nomes(`SELECT CODIGO, DESCRICAO AS NOME FROM ${b.PUB()}.cad_fpgt WHERE CODIGO IN (:lista)`, codigos, t);

/** Formas de pagamento ativas (para escolher a da nota quando os pedidos têm formas diferentes). */
async function formasAtivas(t = null) {
	return b.consultar(`SELECT CODIGO, DESCRICAO, NUM_PARCELAS, INTERVALO, DIAS_ENTRADA FROM ${b.PUB()}.cad_fpgt
		WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO LIMIT 500`, {}, t).catch(() => []);
}

/** Tipos de recebimento ativos da empresa. */
async function tiposRecebimento(filial, t = null) {
	return b.consultar(`SELECT CODIGO, NOME FROM ${b.FIN()}.tip_rece WHERE FILIAL = :filial AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY NOME`, { filial }, t).catch(() => []);
}

async function forma(codigo, t = null) {
	const [f] = num(codigo) ? await b.consultar(`SELECT * FROM ${b.PUB()}.cad_fpgt WHERE CODIGO = :codigo`, { codigo }, t) : [];
	return f || null;
}

/** Tipo de recebimento padrão do cliente (0 quando o banco não tem a coluna ou o cliente não tem um). */
async function tipoRecebimentoCliente(cliente, t = null) {
	const [c] = await b.consultar(`SELECT TIPO_RECEBIMENTO_PADRAO_ID AS t FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente }, t).catch(() => []);
	return num(c && c.t);
}

/**
 * O pedido tem parcelas de serviço separadas das de produto (SEPARAR_PARCELA_PRODUTO_SERVICO, parcela_servico_orcamento)?
 * Com a transação que fatura produtos e serviços juntos (TOTAL_NF = 'A'), o desktop não fatura
 * (TPedidoUtils.isPedidoParcelaValidoFaturamento, defeito do resultado ignorado não copiado — decisão 11 da etapa 3).
 */
async function parcelasSeparadas(p, t = null) {
	if (String(p.SEPARAR_PARCELA_PRODUTO_SERVICO || '').toUpperCase() !== 'S') return false;
	const [s] = await b.consultar(`SELECT COUNT(*) n FROM ${b.PRI()}.parcela_servico_orcamento WHERE ORCAMENTO_ID = :codigo AND VALOR > 0`, { codigo: num(p.CODIGO) }, t).catch(() => [{ n: 0 }]);
	const [pr] = await b.consultar(`SELECT COUNT(*) n FROM ${b.PRI()}.par_orca WHERE ORCAMENTO = :codigo AND VALOR > 0`, { codigo: num(p.CODIGO) }, t).catch(() => [{ n: 0 }]);
	return num(s && s.n) > 0 && num(pr && pr.n) > 0;
}

module.exports = {
	colunas, limparCache, carregar, itensAFaturar, transacao, serie, seriesDaEmpresa, empresa, parametros, cliente, pedido,
	nomesClientes, nomesVendedores, nomesFormas, formasAtivas, tiposRecebimento, forma, tipoRecebimentoCliente, parcelasSeparadas,
};
