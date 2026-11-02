const b = require('./banco');

/*
 * Gravações da baixa no título (ct_receb / ct_pagar) e nos vínculos da baixa (contas_mvtos: título ↔ lançamento
 * de conta; caixas_mvtos: título ↔ lançamento de caixa), como o desktop (BaixarRecebimento/BaixarPagamento,
 * Gravar_Contas_Mvtos e Gravar_Caixas_Mvtos). Só este serviço grava valor pago, data de pagamento e COD_CAIXA
 * dos títulos e as tabelas de vínculo (regra "Baixa de títulos" do api/CLAUDE.md).
 */

const TABELA = { R: 'ct_receb', P: 'ct_pagar' };
const tabela = (tipo) => {
	if (!TABELA[tipo]) throw new b.ErroBaixa(422, 'Tipo de título inválido (R = a receber, P = a pagar).');
	return `${b.FIN()}.${TABELA[tipo]}`;
};

/** Título com o que a baixa precisa; `travar` usa FOR UPDATE (dentro da transação). */
async function ler(t, tipo, codigo, { travar = false } = {}) {
	const pessoa = tipo === 'R' ? 'CLIENTE' : 'FORNECEDOR';
	const [linha] = await b.consultar(`
		SELECT CODIGO AS codigo, FILIAL AS filial, TRIM(DOCUMENTO) AS documento, ${pessoa} AS pessoa, VALOR AS valor,
		       IFNULL(VALOR_PAGO, 0) AS valor_pago, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') AS data_pagamento,
		       IFNULL(DESCONTO, 0) AS desconto, IFNULL(JUROS, 0) AS juros, IFNULL(VALOR_MULTA, 0) AS multa,
		       ${tipo === 'R' ? 'IFNULL(ACRESCIMO, 0)' : '0'} AS acrescimo,
		       CENTRO_CUSTO AS plano, DEPART AS centro, IFNULL(COD_CAIXA, 0) AS cod_caixa,
		       IFNULL(AGRUP_DESTINO, 0) AS agrup_destino, ${tipo === 'R' ? 'TIPO_RECEBIMENTO' : 'TIPO_PAGAMENTO'} AS tipo_recebimento,
		       ${tipo === 'P' ? "IFNULL(LIBERADO_PAGAMENTO, 'S')" : "'S'"} AS liberado, ${tipo === 'R' ? 'VENDEDOR' : '0'} AS vendedor,
		       ID_PROJETO AS projeto, ID_ATIVIDADE AS atividade, IFNULL(CHAVE_MVTO, 0) AS chave_mvto, IFNULL(AGRUP_ORIGEM, 0) AS agrup_origem
		  FROM ${tabela(tipo)} WHERE CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, t);
	if (!linha) return null;
	return { ...linha, tipo, data_pagamento: b.dataValida(linha.data_pagamento), baixado: baixado(linha) };
}

/** Título baixado: valor pago ou data de pagamento válida (mesma regra do resto da API). */
function baixado(titulo) {
	return (Number(titulo.valor_pago ?? titulo.VALOR_PAGO) || 0) > 0 || !!b.dataValida(titulo.data_pagamento ?? titulo.DATA_PGTO);
}

/**
 * Grava a baixa no título: data e valor pagos, PROVISAO = 'N' e, quando vierem, desconto/juros/multa e o caixa
 * (COD_CAIXA = sessão de mov_caixa em que a baixa entrou).
 */
async function gravarBaixa(t, tipo, codigo, { data, valorPago, desconto, juros, multa, codCaixa }) {
	const dia = b.dataValida(data);
	if (!dia) throw new b.ErroBaixa(422, 'Informe a data do pagamento.');
	const sets = ['DATA_PGTO = :data', 'VALOR_PAGO = :valor', "PROVISAO = 'N'"];
	const repl = { data: dia, valor: b.r2(valorPago), codigo: Number(codigo) || 0 };
	if (desconto !== undefined) { sets.push('DESCONTO = :desconto'); repl.desconto = b.r2(desconto); }
	if (juros !== undefined) { sets.push('JUROS = :juros'); repl.juros = b.r2(juros); }
	if (multa !== undefined) { sets.push('VALOR_MULTA = :multa'); repl.multa = b.r2(multa); }
	if (codCaixa !== undefined) { sets.push('COD_CAIXA = :caixa'); repl.caixa = Number(codCaixa) || 0; }
	return b.executar(`UPDATE ${tabela(tipo)} SET ${sets.join(', ')} WHERE CODIGO = :codigo`, repl, t);
}

/** Desfaz a baixa no título: volta a ficar em aberto (e sai do caixa). */
async function limparBaixa(t, tipo, codigo, { ajustes = false } = {}) {
	return b.executar(`UPDATE ${tabela(tipo)} SET DATA_PGTO = '0000-00-00', VALOR_PAGO = 0, COD_CAIXA = 0
		${ajustes ? ', DESCONTO = 0, JUROS = 0, VALOR_MULTA = 0' : ''} WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 }, t);
}

/** Tira de títulos o vínculo com uma sessão de caixa (exclusão de sessão do desktop). */
async function soltarDoCaixa(t, tipo, sessao) {
	return b.executar(`UPDATE ${tabela(tipo)} SET COD_CAIXA = 0 WHERE COD_CAIXA = :sessao`, { sessao: Number(sessao) || 0 }, t);
}

// ---------- vínculos da baixa ----------

/** Gravar_Contas_Mvtos: título ↔ lançamento de conta. */
async function vincularConta(t, { tipo, titulo, lancamento, codBaixa = 0 }) {
	if (!(Number(lancamento) > 0)) return 0;
	return b.inserir(`INSERT INTO ${b.FIN()}.contas_mvtos (CT_PAGAR_RECEB, MVTO_CONTA, PAGAR_RECEB, COD_BAIXA) VALUES (:titulo, :lancamento, :tipo, :codBaixa)`,
		{ titulo: Number(titulo) || 0, lancamento: Number(lancamento), tipo, codBaixa: Number(codBaixa) || 0 }, t);
}

/** Gravar_Caixas_Mvtos: título ↔ lançamento de caixa. */
async function vincularCaixa(t, { tipo, titulo, lancamento, codBaixa = 0 }) {
	if (!(Number(lancamento) > 0)) return 0;
	return b.inserir(`INSERT INTO ${b.FIN()}.caixas_mvtos (CT_PAGAR_RECEB, MVTO_CAIXA, PAGAR_RECEB, COD_BAIXA) VALUES (:titulo, :lancamento, :tipo, :codBaixa)`,
		{ titulo: Number(titulo) || 0, lancamento: Number(lancamento), tipo, codBaixa: Number(codBaixa) || 0 }, t);
}

/** Vínculos de conta de um título (ou só os de um COD_BAIXA). */
function vinculosConta(t, tipo, titulo, { codBaixa } = {}) {
	return b.consultar(`SELECT CODIGO AS id, MVTO_CONTA AS lancamento, COD_BAIXA AS cod_baixa FROM ${b.FIN()}.contas_mvtos
		WHERE PAGAR_RECEB = :tipo AND CT_PAGAR_RECEB = :titulo ${codBaixa !== undefined ? 'AND COD_BAIXA = :codBaixa' : ''}`,
	{ tipo, titulo: Number(titulo) || 0, codBaixa }, t);
}

/** Vínculos de caixa de um título, com a sessão de cada lançamento. */
function vinculosCaixa(t, tipo, titulo) {
	return b.consultar(`SELECT x.CODIGO AS id, x.MVTO_CAIXA AS lancamento, x.COD_BAIXA AS cod_baixa, IFNULL(m.COD_MOVCAIXA, 0) AS sessao
		FROM ${b.FIN()}.caixas_mvtos x LEFT JOIN ${b.FIN()}.mv_caixa m ON m.CODIGO = x.MVTO_CAIXA
		WHERE x.PAGAR_RECEB = :tipo AND x.CT_PAGAR_RECEB = :titulo`, { tipo, titulo: Number(titulo) || 0 }, t);
}

/** Outros vínculos (de qualquer título) que usam o mesmo lançamento. */
async function outrosUsos(t, qual, lancamento, excetoId) {
	const tab = qual === 'caixa' ? 'caixas_mvtos' : 'contas_mvtos';
	const col = qual === 'caixa' ? 'MVTO_CAIXA' : 'MVTO_CONTA';
	const [r] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.${tab} WHERE ${col} = :lancamento AND CODIGO <> :exceto`,
		{ lancamento: Number(lancamento) || 0, exceto: Number(excetoId) || 0 }, t);
	return Number(r && r.qtd) || 0;
}

async function desvincularConta(t, id) {
	return b.executar(`DELETE FROM ${b.FIN()}.contas_mvtos WHERE CODIGO = :id`, { id: Number(id) || 0 }, t);
}
async function desvincularCaixa(t, id) {
	return b.executar(`DELETE FROM ${b.FIN()}.caixas_mvtos WHERE CODIGO = :id`, { id: Number(id) || 0 }, t);
}

/** Exclui um título a pagar gerado pela própria rotina (taxa/antecipação da conciliadora), já sem vínculos. */
async function excluirPagarGerado(t, codigo) {
	return b.executar(`DELETE FROM ${b.FIN()}.ct_pagar WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 }, t);
}

/** INSERT de um título a pagar (GerarPagamento do desktop), ainda em aberto; devolve o CODIGO. */
async function inserirPagar(t, { filial, documento, fornecedor, valor, data, historico, plano, centro, tipoPagamento }) {
	return b.inserir(`
		INSERT INTO ${b.FIN()}.ct_pagar (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO,
		       DATA_PGTO, PARCIAL, PERC_MULTA, PERC_JUROS, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, ACEITE, TIPO_PAGAMENTO,
		       COMPETENCIA, IMPRESSO, AGRUP_ORIGEM, AGRUP_DESTINO)
		VALUES (:filial, :documento, :fornecedor, :valor, :data, :historico, :plano, 0, :centro, 0, '0000-00-00', 'N', 0, 0, :data, 0, 0, 0, 0, ' ',
		       :tipoPagamento, :competencia, 'N', 0, 0)
	`, {
		filial, documento: String(documento || '').slice(0, 30), fornecedor, valor: b.r2(valor), data, historico: b.ascii(historico), plano: plano || 0,
		centro: centro || 0, tipoPagamento: tipoPagamento || 0, competencia: b.competencia(data),
	}, t);
}

module.exports = {
	TABELA, ler, baixado, gravarBaixa, limparBaixa, soltarDoCaixa, vincularConta, vincularCaixa, vinculosConta, vinculosCaixa,
	outrosUsos, desvincularConta, desvincularCaixa, excluirPagarGerado, inserirPagar,
};
