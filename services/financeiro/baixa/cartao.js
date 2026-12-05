const b = require('./banco');

/*
 * Cartões recebidos na baixa de títulos a receber, como o SAX desktop (BAIXAR_RECEBER.pas, btnBaixarClick e
 * GravarRelContasCartoes; tela de entrada uFrmEntrCartoes.pas):
 *   ct_cartao      cartões aceitos por conta (Contas movimento > Cartões): taxa (JUROS, %), TIPO_CAR D = débito / C = crédito,
 *                  TIPO_FIN A = administradora (um recebível) / L = loja (parcelado, um recebível por parcela),
 *                  INTER_PARCELAS (dias até o crédito e entre as parcelas), QTDE_PARCELAS (sugestão), INTEGRAR_CONCILIADORA.
 *   cartao_mvtos   os recebíveis: valor bruto, taxa, líquido (bruto − taxa %), data do lançamento (a da baixa) e do crédito.
 *                  Débito: vencimento padrão = data + 1; crédito: data + INTER_PARCELAS. Crédito loja: uma linha por parcela,
 *                  bruto dividido (a última leva a sobra) e líquido = líquido total / parcelas.
 *   contas_cartoes vínculo de cada título com cada recebível (CT_RECEB, CARTAO = cartao_mvtos.CODIGO).
 *   pendencias_integracao  CONTA_RECEBER / CONCILIADORA para cada título quando o cartão integra com a XKEY Conciliação
 *                  e a integração está ativa na empresa (InserePendenciaIntegracaoConciliadora).
 * A baixa com cartão não lança na conta: o crédito entra pela conciliação de cartões.
 * HISTORICO de cartao_mvtos é BLOB lido pelo desktop em latin1: gravado convertido para latin1.
 */

const r4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;
const somarDias = (iso, dias) => {
	const d = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + (Number(dias) || 0));
	return d.toISOString().slice(0, 10);
};

const SQL_CARTAO = () => `SELECT CC.CODIGO AS codigo, CC.CONTA AS conta, CC.CARTAO AS cartao, TRIM(CC.NOME) AS nome, IFNULL(CC.JUROS, 0) AS taxa,
	CC.TIPO_CAR AS tipo, IF(CC.TIPO_CAR = 'D', '', IF(CC.TIPO_FIN = 'L', 'L', 'A')) AS financiamento, IFNULL(CC.INTER_PARCELAS, 0) AS intervalo,
	GREATEST(IFNULL(CC.QTDE_PARCELAS, 1), 1) AS parcelas_padrao, IFNULL(CC.INTEGRAR_CONCILIADORA, 'N') AS integrar_conciliadora, IFNULL(CC.ATIVO, 'S') AS ativo,
	TRIM(M.NOME) AS conta_nome, M.FILIAL AS filial
	FROM ${b.FIN()}.ct_cartao CC LEFT JOIN ${b.FIN()}.ct_mvto M ON M.CODIGO = CC.CONTA`;

/** Cartões ativos (TCartaoUtils.setCombobox), opcionalmente só das empresas da condição (" AND M.FILIAL IN (...)"). */
function listar(t, { condicaoFilial = '' } = {}) {
	return b.consultar(`${SQL_CARTAO()} WHERE IFNULL(CC.ATIVO, 'S') = 'S' ${condicaoFilial} ORDER BY M.FILIAL, CC.CONTA, CC.CARTAO`, {}, t);
}

async function ler(t, codigo) {
	const [c] = await b.consultar(`${SQL_CARTAO()} WHERE CC.CODIGO = :codigo`, { codigo: Number(codigo) || 0 }, t);
	return c || null;
}

/** Vencimento padrão do primeiro recebível (comboCartoesChange do desktop). */
function vencimentoPadrao(cartao, data) {
	return cartao.tipo === 'C' ? somarDias(data, cartao.intervalo) : somarDias(data, 1);
}

/**
 * Recebíveis de um cartão (Simulacao / btnBaixarClick do desktop): [{ parcela, vencimento, bruto, liquido, taxa }].
 */
function parcelas(cartao, { valor, quantidade, vencimento, data }) {
	const bruto = b.r2(valor);
	const taxa = Number(cartao.taxa) || 0;
	const venc = b.dataValida(vencimento) || vencimentoPadrao(cartao, data);
	const n = Math.max(1, Math.floor(Number(quantidade) || 1));
	if (cartao.tipo === 'D') return [{ parcela: n, vencimento: venc, bruto, liquido: r4(bruto - (taxa * bruto) / 100), taxa }];
	if (cartao.financiamento !== 'L') return [{ parcela: 1, vencimento: venc, bruto, liquido: r4(bruto - (taxa * bruto) / 100), taxa, parcelas_cartao: n }];
	const totalLiquido = b.r2(bruto - (taxa * bruto) / 100);
	const lista = [];
	let somaBruto = 0;
	for (let k = 1; k <= n; k++) {
		const parcelaBruto = k < n ? b.r2(bruto / n) : b.r2(bruto - somaBruto);
		somaBruto = b.r2(somaBruto + parcelaBruto);
		lista.push({ parcela: k, vencimento: somarDias(venc, (Number(cartao.intervalo) || 0) * (k - 1)), bruto: parcelaBruto, liquido: n === 1 ? totalLiquido : Math.round((totalLiquido / n) * 1e7) / 1e7, taxa });
	}
	return lista;
}

/**
 * INSERT de um recebível em cartao_mvtos. Devolve o CODIGO. `cliente`: só o recebível lançado à mão (Novo do Movimento
 * de cartões, CADCARTAO.pas), que não tem título; os da baixa ficam com 0 e o cliente vem do título (contas_cartoes).
 */
async function inserir(t, cartao, p, { data, doc, autorizacao, historico, cliente = 0 }) {
	const comCliente = Number(cliente) > 0;
	return b.inserir(`INSERT INTO ${b.FIN()}.cartao_mvtos (CONTA, CARTAO, PARCELA, VALOR_BRUTO, JUROS, DATA_LANCAMENTO, DATA_CREDITO, VALOR_LIQ,
			DOC_CARTAO, AUTORIZACAO_CARTAO, HISTORICO${comCliente ? ', CLIENTE' : ''})
		VALUES (:conta, :cartao, :parcela, :bruto, :taxa, :data, :credito, :liquido, :doc, :autorizacao, CONVERT(:historico USING latin1)${comCliente ? ', :cliente' : ''})`, {
		conta: Number(cartao.conta), cartao: Number(cartao.cartao), parcela: p.parcela, bruto: p.bruto, taxa: b.r2(p.taxa), data,
		credito: p.vencimento, liquido: p.liquido, doc: String(doc || '').slice(0, 20), autorizacao: String(autorizacao || '').slice(0, 20),
		historico: String(historico || '').slice(0, 1000), ...(comCliente ? { cliente: Number(cliente) } : {}),
	}, t);
}

/** NSU (DOC_CARTAO) e/ou código de autorização de um recebível (uAlteraNSU.pas e uAlteraCodigoAutorizacao.pas). */
async function alterarIdentificacao(t, codigo, { doc, autorizacao }) {
	const campos = [];
	const repl = { codigo: Number(codigo) || 0 };
	if (doc !== undefined) { campos.push('DOC_CARTAO = :doc'); repl.doc = String(doc).slice(0, 20); }
	if (autorizacao !== undefined) { campos.push('AUTORIZACAO_CARTAO = :autorizacao'); repl.autorizacao = String(autorizacao).slice(0, 20); }
	if (campos.length) await b.executar(`UPDATE ${b.FIN()}.cartao_mvtos SET ${campos.join(', ')} WHERE CODIGO = :codigo`, repl, t);
}

/**
 * Troca a conta/cartão dos recebíveis (TMovimentoCartao.alterarCartao): a taxa passa a ser a do cartão novo e o
 * líquido é recalculado (bruto − taxa %).
 */
async function trocarCartao(t, codigos, cartao) {
	const ids = [...new Set((codigos || []).map(Number).filter((n) => n > 0))];
	if (!ids.length) return;
	await b.executar(`UPDATE ${b.FIN()}.cartao_mvtos SET CONTA = :conta, CARTAO = :cartao, JUROS = :taxa,
			VALOR_LIQ = ROUND(VALOR_BRUTO - (VALOR_BRUTO * :taxa / 100), 7)
		WHERE CODIGO IN (:ids)`, { conta: Number(cartao.conta), cartao: Number(cartao.cartao), taxa: b.r2(cartao.taxa), ids }, t);
}

/** Exclui um recebível lançado à mão, em aberto e sem título (Excluir do Movimento de cartões). true se excluiu. */
async function excluirAvulso(t, codigo) {
	const qtd = await b.executar(`DELETE FROM ${b.FIN()}.cartao_mvtos WHERE CODIGO = :codigo AND BAIXADO = 'N' AND MVTO_DIN = 0 AND COD_ANTECIPACAO = 0
		AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.contas_cartoes X WHERE X.CARTAO = :codigo)`, { codigo: Number(codigo) || 0 }, t);
	return Number(qtd) > 0;
}

/** GravarRelContasCartoes: vínculo do título com o recebível. */
function vincular(t, { titulo, mvto }) {
	return b.inserir(`INSERT INTO ${b.FIN()}.contas_cartoes (CT_RECEB, CARTAO) VALUES (:titulo, :mvto)`, { titulo: Number(titulo) || 0, mvto: Number(mvto) || 0 }, t);
}

/** Empresas com a integração XKEY Conciliação ativa (para a pendência do título). */
async function integracaoAtiva(t, filial) {
	const [r] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.PRI()}.integracao_conciliadora WHERE ATIVO = 'S' AND EMPRESA_ID = :filial`, { filial: Number(filial) || 0 }, t);
	return Number(r && r.qtd) > 0;
}

/** InserePendenciaIntegracaoConciliadora(oiContaReceber, título): uma pendência por empresa com a integração ativa. */
async function pendenciaConciliadora(t, titulo) {
	const empresas = await b.consultar(`SELECT EMPRESA_ID AS empresa FROM ${b.PRI()}.integracao_conciliadora WHERE ATIVO = 'S'`, {}, t);
	for (const e of empresas) {
		await b.executar(`INSERT INTO ${b.PRI()}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
			VALUES (:titulo, 'CONTA_RECEBER', 'CONCILIADORA', NOW(), :empresa, 1, '', 0, '') ON DUPLICATE KEY UPDATE DATA_CADASTRO = NOW()`,
		{ titulo: Number(titulo) || 0, empresa: Number(e.empresa) || 0 }, t);
	}
	return empresas.length;
}

/** Recebíveis de cartão (vínculos e cartao_mvtos) dos títulos a receber. */
async function vinculos(t, titulos) {
	const lista = [...new Set((titulos || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return [];
	return b.consultar(`SELECT X.CODIGO AS id, X.CT_RECEB AS titulo, X.CARTAO AS mvto, IFNULL(M.BAIXADO, 'N') AS baixado, IFNULL(M.COD_ANTECIPACAO, 0) AS antecipacao,
		M.CONTA AS conta, M.CARTAO AS cartao, M.VALOR_BRUTO AS valor, DATE_FORMAT(M.DATA_CREDITO, '%Y-%m-%d') AS data_credito
		FROM ${b.FIN()}.contas_cartoes X LEFT JOIN ${b.FIN()}.cartao_mvtos M ON M.CODIGO = X.CARTAO WHERE X.CT_RECEB IN (:lista)`, { lista }, t);
}

/** Exclui os vínculos e os recebíveis de cartão (estorno da baixa, como o popEstornarBaixaClick do desktop). */
async function excluir(t, { mvtos = [] }) {
	const ids = [...new Set(mvtos.map(Number).filter((n) => n > 0))];
	if (!ids.length) return;
	await b.executar(`DELETE FROM ${b.FIN()}.contas_cartoes WHERE CARTAO IN (:ids)`, { ids }, t);
	await b.executar(`DELETE FROM ${b.FIN()}.cartao_mvtos WHERE CODIGO IN (:ids)`, { ids }, t);
}

module.exports = {
	listar, ler, vencimentoPadrao, parcelas, inserir, vincular, integracaoAtiva, pendenciaConciliadora, vinculos, excluir, somarDias,
	alterarIdentificacao, trocarCartao, excluirAvulso,
};
