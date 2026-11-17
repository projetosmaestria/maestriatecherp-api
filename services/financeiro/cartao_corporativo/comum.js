const b = require('../baixa/banco');
const cal = require('./calendario');

/*
 * Peças comuns do cartão corporativo (Financeiro > Cartões corporativos): erro de regra, leitura do cartão, faturas
 * (criadas sob demanda por competência), títulos a pagar dos itens e o limite. Todo SQL passa por baixa/banco.js
 * (transação de quem chama) com o nome completo das tabelas.
 */

class ErroCartao extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const T = {
	cartao: () => `${b.FIN()}.cartao_corporativo`,
	portador: () => `${b.FIN()}.cartao_portador`,
	compra: () => `${b.FIN()}.cartao_compra`,
	anexo: () => `${b.FIN()}.cartao_compra_anexo`,
	fatura: () => `${b.FIN()}.cartao_fatura`,
	item: () => `${b.FIN()}.cartao_fatura_item`,
	conferencia: () => `${b.FIN()}.cartao_conferencia`,
	linha: () => `${b.FIN()}.cartao_conferencia_linha`,
	pagar: () => `${b.FIN()}.ct_pagar`,
};

const n = (v) => Number(v) || 0;
const r2 = cal.r2;
const agoraTexto = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };
const competenciaBr = (c) => (c ? `${String(c).slice(5, 7)}/${String(c).slice(0, 4)}` : '');

const COLUNAS_CARTAO = `c.ID AS id, c.FILIAL AS filial, TRIM(c.DESCRICAO) AS descricao, c.EMISSOR_ID AS emissor, TRIM(c.FINAL) AS final, TRIM(c.BANDEIRA) AS bandeira,
	c.LIMITE AS limite, c.DIA_FECHAMENTO AS dia_fechamento, c.DIA_VENCIMENTO AS dia_vencimento, c.CONTA_ID AS conta, c.TIPO_PAGAMENTO_ID AS tipo_pagamento,
	c.PLANO_COMPRAS_ID AS plano_compras, c.CENTRO_CUSTO_ID AS centro_custo, c.PLANO_JUROS_ID AS plano_juros, c.PLANO_IOF_ID AS plano_iof,
	c.PLANO_MULTA_ID AS plano_multa, c.PLANO_TARIFA_ID AS plano_tarifa, c.COMPROVANTE_OBRIGATORIO AS comprovante_obrigatorio,
	c.LIMITE_ACAO AS limite_acao, c.APROVACAO_ALCADA AS aprovacao_alcada, DATE_FORMAT(c.DATA_INICIO, '%Y-%m-%d') AS data_inicio, c.ATIVO AS ativo, c.OBSERVACAO AS observacao`;

/** Cartão (ou null). `travar`: FOR UPDATE (serializa compras e fechamentos do mesmo cartão). */
async function lerCartao(t, id, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT ${COLUNAS_CARTAO} FROM ${T.cartao()} c WHERE c.ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: n(id) }, t);
	if (!c) return null;
	return { ...c, limite: r2(c.limite), dia_fechamento: n(c.dia_fechamento), dia_vencimento: n(c.dia_vencimento) };
}

const COLUNAS_FATURA = `f.ID AS id, f.CARTAO_ID AS cartao, f.COMPETENCIA AS competencia, DATE_FORMAT(f.DATA_INICIO, '%Y-%m-%d') AS inicio,
	DATE_FORMAT(f.DATA_FECHAMENTO, '%Y-%m-%d') AS fechamento, DATE_FORMAT(f.DATA_VENCIMENTO, '%Y-%m-%d') AS vencimento, f.SITUACAO AS situacao_gravada,
	f.TITULO_ID AS titulo, f.GRUPO AS grupo, f.VALOR_TOTAL AS valor_total, f.SALDO_LEVADO AS saldo_levado, f.SALDO_TITULO_ID AS saldo_titulo`;

async function lerFatura(t, id, { travar = false } = {}) {
	const [f] = await b.consultar(`SELECT ${COLUNAS_FATURA} FROM ${T.fatura()} f WHERE f.ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: n(id) }, t);
	return f || null;
}

/**
 * Fatura da competência, criada aberta se ainda não existe (as datas saem do calendário do cartão do momento).
 * Devolve a fatura lida.
 */
async function garantirFatura(t, cartao, competencia) {
	const [f] = await b.consultar(`SELECT ${COLUNAS_FATURA} FROM ${T.fatura()} f WHERE f.CARTAO_ID = :c AND f.COMPETENCIA = :comp FOR UPDATE`, { c: cartao.id, comp: competencia }, t);
	if (f) return f;
	const d = cal.datasDaFatura(cartao, competencia);
	await b.executar(`INSERT IGNORE INTO ${T.fatura()} (CARTAO_ID, COMPETENCIA, DATA_INICIO, DATA_FECHAMENTO, DATA_VENCIMENTO, SITUACAO, CRIADO_EM)
		VALUES (:c, :comp, :inicio, :fechamento, :vencimento, 'A', :agora)`, { c: cartao.id, comp: d.competencia, inicio: d.inicio, fechamento: d.fechamento, vencimento: d.vencimento, agora: agoraTexto() }, t);
	const [nova] = await b.consultar(`SELECT ${COLUNAS_FATURA} FROM ${T.fatura()} f WHERE f.CARTAO_ID = :c AND f.COMPETENCIA = :comp FOR UPDATE`, { c: cartao.id, comp: d.competencia }, t);
	return nova;
}

/**
 * Primeira fatura ABERTA a partir da competência: compra lançada com data de uma fatura já fechada entra na seguinte
 * (como o banco faz com lançamento atrasado). Devolve { fatura, deslocada }.
 */
async function faturaAberta(t, cartao, competencia) {
	let comp = competencia;
	for (let i = 0; i < 36; i++) {
		const f = await garantirFatura(t, cartao, comp);
		if (f.situacao_gravada === 'A') return { fatura: f, deslocada: i > 0 };
		comp = cal.competenciaSeguinte(comp, 1);
	}
	throw new ErroCartao(409, 'Não há fatura aberta nos próximos 36 meses deste cartão.');
}

/**
 * Título a pagar de um item (compra, parcela, encargo, tarifa): em aberto, com o tipo de pagamento do cartão e o
 * vencimento da fatura. Entra na alçada pelo gatilho de ct_pagar como qualquer título. Devolve o CODIGO.
 */
async function inserirTitulo(t, { filial, fornecedor, valor, vencimento, documento, historico, plano, centro, projeto, tipoPagamento, competencia, parcela = 1 }) {
	// baixas-somente-leitura: título novo em aberto (sem valor pago, data de pagamento nem caixa)
	return b.inserir(`INSERT INTO ${T.pagar()} (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, ID_PROJETO,
			PARCIAL, PERC_MULTA, PERC_JUROS, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, ACEITE, TIPO_PAGAMENTO, COMPETENCIA, IMPRESSO,
			AGRUP_ORIGEM, AGRUP_DESTINO, PROVISAO)
		VALUES (:filial, :documento, :fornecedor, :valor, :vencimento, :historico, :plano, 0, :centro, :projeto, 'N', 0, 0, :hoje, 0, 0, 0, :parcela, ' ',
			:tipo, :competencia, 'N', 0, 0, 'N')`, {
		filial: n(filial), documento: String(documento || '').slice(0, 30), fornecedor: n(fornecedor), valor: r2(valor), vencimento,
		historico: Buffer.from(b.ascii(historico), 'latin1'), plano: n(plano), centro: n(centro), projeto: n(projeto) || null, hoje: b.agora().data,
		parcela: n(parcela) || 1, tipo: n(tipoPagamento), competencia,
	}, t);
}

/**
 * Títulos dos itens que ainda podem ser mexidos (excluídos ou alterados): em aberto e fora de agrupamento. Devolve a
 * lista dos que impedem: [{ titulo, motivo }].
 */
async function titulosPresos(t, codigos) {
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	if (!lista.length) return [];
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, IFNULL(VALOR_PAGO, 0) AS pago, IFNULL(AGRUP_DESTINO, 0) AS agrup FROM ${T.pagar()}
		WHERE CODIGO IN (:lista) FOR UPDATE`, { lista }, t);
	const achados = new Set(linhas.map((l) => n(l.codigo)));
	const presos = linhas.filter((l) => n(l.pago) > 0 || n(l.agrup) > 0)
		.map((l) => ({ titulo: n(l.codigo), motivo: n(l.pago) > 0 ? 'já baixado no contas a pagar' : 'agrupado (fatura fechada)' }));
	lista.filter((c) => !achados.has(c)).forEach((c) => presos.push({ titulo: c, motivo: 'excluído no contas a pagar' }));
	return presos;
}

/** Exclui títulos a pagar dos itens (em aberto, conferidos por titulosPresos) com o rateio e a aprovação deles. */
async function excluirTitulos(t, codigos) {
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	if (!lista.length) return;
	await b.executar(`DELETE FROM ${b.FIN()}.ct_rateio WHERE PAGAR_ID IN (:lista)`, { lista }, t);
	await b.executar(`DELETE FROM ${b.FIN()}.aprovacao_titulo WHERE PAGAR_ID IN (:lista)`, { lista }, t).catch((erro) => { if (!/doesn't exist/i.test(erro.message)) throw erro; });
	await b.executar(`DELETE FROM ${T.pagar()} WHERE CODIGO IN (:lista) AND IFNULL(VALOR_PAGO, 0) = 0 AND IFNULL(AGRUP_DESTINO, 0) = 0`, { lista }, t);
}

/*
 * Limite usado do cartão: itens das faturas abertas (compras e parcelas ainda não pagas, encargos, tarifas, saldo
 * anterior, menos estornos) + o título das faturas fechadas ainda não pagas. O pagamento libera (no parcial, o saldo
 * levado volta como item da fatura seguinte). Por portador: os itens dele nas faturas abertas ou fechadas não pagas.
 */
const SQL_USADO = (filtro) => `SELECT
	IFNULL((SELECT SUM(i.VALOR) FROM ${T.item()} i JOIN ${T.fatura()} f ON f.ID = i.FATURA_ID
		LEFT JOIN ${T.pagar()} p ON p.CODIGO = i.TITULO_ID
		WHERE f.CARTAO_ID = :cartao AND f.SITUACAO = 'A' AND IFNULL(p.VALOR_PAGO, 0) = 0 ${filtro}), 0) AS abertas,
	IFNULL((SELECT SUM(p.VALOR) FROM ${T.fatura()} f JOIN ${T.pagar()} p ON p.CODIGO = f.TITULO_ID
		WHERE f.CARTAO_ID = :cartao AND f.SITUACAO = 'F' AND IFNULL(p.VALOR_PAGO, 0) = 0), 0) AS fechadas`;

async function limite(t, cartao, { portador = null, excetoCompra = 0 } = {}) {
	const exceto = n(excetoCompra) > 0 ? 'AND IFNULL(i.COMPRA_ID, 0) <> :exceto' : '';
	const [u] = await b.consultar(SQL_USADO(exceto), { cartao: cartao.id, exceto: n(excetoCompra) }, t);
	const usado = r2(n(u.abertas) + n(u.fechadas));
	const res = { limite: r2(cartao.limite), usado, disponivel: r2(r2(cartao.limite) - usado), abertas: r2(u.abertas), fechadas: r2(u.fechadas) };
	if (portador && n(portador.limite) > 0) {
		const [p] = await b.consultar(`SELECT IFNULL(SUM(i.VALOR), 0) AS usado FROM ${T.item()} i JOIN ${T.fatura()} f ON f.ID = i.FATURA_ID
			LEFT JOIN ${T.pagar()} tf ON tf.CODIGO = f.TITULO_ID
			WHERE f.CARTAO_ID = :cartao AND i.PORTADOR_ID = :portador AND (f.SITUACAO = 'A' OR IFNULL(tf.VALOR_PAGO, 0) = 0) ${exceto}`,
		{ cartao: cartao.id, portador: n(portador.id), exceto: n(excetoCompra) }, t);
		const usadoP = r2(p.usado);
		res.portador = { limite: r2(portador.limite), usado: usadoP, disponivel: r2(r2(portador.limite) - usadoP) };
	}
	return res;
}

/**
 * Apaga as faturas abertas que ficaram sem lançamento (e sem conferência) depois de excluir/refazer compras ou excluir
 * avulsos: são criadas de novo sob demanda, com as datas do cartão do momento.
 */
async function limparFaturasVazias(t, cartao) {
	await b.executar(`DELETE f FROM ${T.fatura()} f
		WHERE f.CARTAO_ID = :c AND f.SITUACAO = 'A' AND f.TITULO_ID IS NULL
		  AND NOT EXISTS (SELECT 1 FROM ${T.item()} i WHERE i.FATURA_ID = f.ID)
		  AND NOT EXISTS (SELECT 1 FROM ${T.conferencia()} cf WHERE cf.FATURA_ID = f.ID)`, { c: n(cartao) }, t);
}

/** Portador do cartão (ou null). */
async function lerPortador(t, cartao, id) {
	if (!(n(id) > 0)) return null;
	const [p] = await b.consultar(`SELECT p.ID AS id, p.CARTAO_ID AS cartao, p.COLABORADOR_ID AS colaborador, p.TITULAR AS titular, TRIM(p.FINAL) AS final,
			p.LIMITE AS limite, p.ATIVO AS ativo, TRIM(COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO)) AS nome
		FROM ${T.portador()} p LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = p.COLABORADOR_ID WHERE p.ID = :id AND p.CARTAO_ID = :cartao`, { id: n(id), cartao: n(cartao) }, t);
	return p || null;
}

/** Portadores ativos do colaborador (para quem não tem a função 10 - ver compras de todos). */
async function portadoresDoColaborador(t, colaborador) {
	const linhas = await b.consultar(`SELECT ID AS id FROM ${T.portador()} WHERE COLABORADOR_ID = :c`, { c: n(colaborador) }, t);
	return linhas.map((l) => n(l.id));
}

/** Confere se códigos existem (para o 422). */
async function existe(t, sql, repl) {
	const [r] = await b.consultar(sql, repl, t).catch(() => [null]);
	return !!r;
}

module.exports = {
	ErroCartao, T, n, r2, agoraTexto, competenciaBr, COLUNAS_CARTAO, COLUNAS_FATURA, lerCartao, lerFatura, garantirFatura, faturaAberta,
	inserirTitulo, titulosPresos, excluirTitulos, limite, lerPortador, portadoresDoColaborador, existe, limparFaturasVazias,
};
