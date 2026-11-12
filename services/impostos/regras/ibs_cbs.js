const { D, currency } = require('../dinheiro');
const { carregarProduto, int } = require('./produto');

/*
 * Regra de IBS/CBS (reforma tributária): resolvedor por prioridade, banco principal (tabela regra_ibscbs).
 * Conversão de TRegraIBSCBS.CreateBuscaRegra (produto) e CreateBuscaRegraServico (serviço), sax/_Shared/entidade/uRegraIBSCBS.pas:346 e 541.
 * As alíquotas e reduções do período de transição vêm TODAS da regra cadastrada (não há data de corte no código).
 */

const texto = (v, padrao = '') => (v === null || v === undefined ? padrao : String(v));
const sim = (v) => v === 'S';
const REGIME_PADRAO = 'TRIBUTACAO_PADRAO';   // TEnumRegimeTributacaoIBSCBS.trtIBSCBSTributacaoPadrao (regra sem situação tributária)

/** Parte do filtro comum a produto e serviço (emitente x destinatário, com a opção de inverter os papéis). */
const FILTRO_PARTES = (pri) => `
		   AND (
		     (INVERTER_DESTINATARIO_EMITENTE = 'N'
		       AND UF_EMITENTE IN ('*', :UFE) AND REGIME_EMITENTE IN ('*', :REG) AND SUFRAMA_EMITENTE IN ('*', :SUEMIT) AND ATIVIDADE_EMITENTE IN ('*', :ATEMIT)
		       AND CONTRIBUINTE IN ('*', :CONTR) AND CONSUMIDOR_FINAL IN ('*', :CONS)
		       AND REGIME_DESTINATARIO IN ('*', :REGDEST) AND SUFRAMA_DESTINATARIO IN ('*', :SUDEST) AND ATIVIDADE_DESTINATARIO IN ('*', :ATDEST)
		       AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs_uf WHERE UF_DESTINATARIO IN ('*', :UFD)))
		     OR
		     (INVERTER_DESTINATARIO_EMITENTE = 'S'
		       AND UF_EMITENTE IN ('*', :UFD) AND REGIME_EMITENTE IN ('*', :REGDEST) AND SUFRAMA_EMITENTE IN ('*', :SUDEST) AND ATIVIDADE_EMITENTE IN ('*', :ATDEST)
		       AND CONTRIBUINTE IN ('*', :CONTR)
		       AND REGIME_DESTINATARIO IN ('*', :REG) AND SUFRAMA_DESTINATARIO IN ('*', :SUEMIT) AND ATIVIDADE_DESTINATARIO IN ('*', :ATEMIT)
		       AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs_uf WHERE UF_DESTINATARIO IN ('*', :UFE)))
		   )`;

const ORDEM_FINAL = `UF_EMITENTE DESC, REGIME_EMITENTE DESC, SUFRAMA_EMITENTE DESC, ATIVIDADE_EMITENTE DESC,
		   UF_DESTINATARIO DESC, REGIME_DESTINATARIO DESC, ORIGEM_CST DESC, CONSUMIDOR_FINAL DESC, CONTRIBUINTE DESC, SUFRAMA_DESTINATARIO DESC, ATIVIDADE_DESTINATARIO DESC,
		   GRUPO_ID DESC, SUBGRUPO_ID DESC, MARCA_ID DESC, CLASSIFICACAO_FISCAL_ID DESC, EMPRESA_ID DESC`;

/** Parâmetros comuns. `ufDestino` já com a exceção (consumidor final presencial sem frete usa a UF do emitente, só no produto). */
function parametrosComuns(p, ufDestino) {
	return {
		TRANS: p.tipoTransacao, UFE: p.ufOrig, REG: p.regimeOrig, SUEMIT: p.suframaOrig ? 'S' : 'N', ATEMIT: p.tipoEmprOrig, UFD: ufDestino, CONTR: p.contribDest, CONS: p.consumFinalDest,
		SUDEST: p.suframaDest ? 'S' : 'N', ATDEST: p.tipoEmprDest, REGDEST: p.regimeDest, LOC: int(p.localDest), CODTRANS: int(p.transacaoId), CLIENTE: int(p.clienteId), EMP: int(p.empresaId),
	};
}

const FILTRO_ATIVIDADE = (pub) => `
		   AND ((ri.APLICACAO_ATIVIDADE = 'G')
		     OR ((ri.APLICACAO_ATIVIDADE = 'E') AND (ri.ID IN (
		          SELECT DISTINCT REGRA_IBSCBS_ID FROM {PRI}.atividades_regra_ibscbs ra
		          WHERE CNAE_ID IN (SELECT DISTINCT ATIVIDADE FROM ${pub}.cli_ativ ca WHERE CLIENTE = :CLIENTE)))))`;

/** Linha da tabela -> objeto de regra (nomes em camelCase; valores monetários em Decimal de 4 casas, como Currency). */
async function montarRegra(db, linha) {
	if (!linha) {
		return {
			id: 0, situacaoTributariaId: '', classificacaoTributariaId: 0, classificacaoTributaria: '', regimeTributacao: REGIME_PADRAO,
			aliquotaIbsEstadual: D(0), aliquotaIbsMunicipal: D(0), aliquotaCbs: D(0), reducaoAliquotaIbsEstadual: D(0), reducaoAliquotaIbsMunicipal: D(0), reducaoAliquotaCbs: D(0),
			diferimentoIbsEstadual: D(0), diferimentoIbsMunicipal: D(0), diferimentoCbs: D(0), devolucaoIbsEstadual: false, devolucaoIbsMunicipal: false, devolucaoCbs: false,
			situacaoTributariaRegularId: '', classificacaoTributariaRegularId: 0, classificacaoTributariaRegular: '', aliquotaIbsEstadualRegular: D(0), aliquotaIbsMunicipalRegular: D(0), aliquotaCbsRegular: D(0),
		};
	}
	const pri = db.principal;
	const [sit] = await db.consultar(`SELECT REGIME_TRIBUTACAO FROM ${pri}.situacao_tributaria_ibscbs WHERE ID = :id`, { id: texto(linha.SITUACAO_TRIBUTARIA_ID) });
	const codigoClassificacao = async (id) => {
		if (!int(id)) return '';
		const [c] = await db.consultar(`SELECT CODIGO FROM ${pri}.classificacao_tributaria_ibscbs WHERE ID = :id`, { id: int(id) });
		return c ? texto(c.CODIGO) : '';
	};
	return {
		id: int(linha.ID),
		situacaoTributariaId: texto(linha.SITUACAO_TRIBUTARIA_ID),
		classificacaoTributariaId: int(linha.CLASSIFICACAO_TRIBUTARIA_ID),
		classificacaoTributaria: await codigoClassificacao(linha.CLASSIFICACAO_TRIBUTARIA_ID),
		regimeTributacao: sit && sit.REGIME_TRIBUTACAO ? String(sit.REGIME_TRIBUTACAO) : REGIME_PADRAO,
		aliquotaIbsEstadual: currency(linha.ALIQUOTA_IBS_ESTADUAL), aliquotaIbsMunicipal: currency(linha.ALIQUOTA_IBS_MUNICIPAL), aliquotaCbs: currency(linha.ALIQUOTA_CBS),
		reducaoAliquotaIbsEstadual: currency(linha.REDUCAO_ALIQUOTA_IBS_ESTADUAL), reducaoAliquotaIbsMunicipal: currency(linha.REDUCAO_ALIQUOTA_IBS_MUNICIPAL), reducaoAliquotaCbs: currency(linha.REDUCAO_ALIQUOTA_CBS),
		diferimentoIbsEstadual: currency(linha.DIFERIMENTO_IBS_ESTADUAL), diferimentoIbsMunicipal: currency(linha.DIFERIMENTO_IBS_MUNICIPAL), diferimentoCbs: currency(linha.DIFERIMENTO_CBS),
		devolucaoIbsEstadual: sim(linha.DEVOLUCAO_IBS_ESTADUAL), devolucaoIbsMunicipal: sim(linha.DEVOLUCAO_IBS_MUNICIPAL), devolucaoCbs: sim(linha.DEVOLUCAO_CBS),
		situacaoTributariaRegularId: texto(linha.SITUACAO_TRIBUTARIA_REGULAR_ID), classificacaoTributariaRegularId: int(linha.CLASSIFICACAO_TRIBUT_REGULAR_ID),
		classificacaoTributariaRegular: await codigoClassificacao(linha.CLASSIFICACAO_TRIBUT_REGULAR_ID),
		aliquotaIbsEstadualRegular: currency(linha.ALIQUOTA_IBS_ESTADUAL_REGULAR), aliquotaIbsMunicipalRegular: currency(linha.ALIQUOTA_IBS_MUNICIPAL_REGULAR), aliquotaCbsRegular: currency(linha.ALIQUOTA_CBS_REGULAR),
	};
}

/**
 * Regra de IBS/CBS de um PRODUTO.
 * @param {object} db
 * @param {object} p  ufOrig, ufDest, regimeOrig, regimeDest, tipoEmprOrig, tipoEmprDest, contribDest, consumFinalDest ('S'/'N'), tipoTransacao, suframaOrig, suframaDest,
 *                    localDest, produto, transacaoId, empresaId, clienteId, [indicadorPresenca=-1], [modalidadeFrete=-1]
 */
async function resolverRegraIbsCbsProduto(db, p) {
	const prod = await carregarProduto(db, p.produto);
	const pri = db.principal; const pub = db.publico;
	const indicadorPresenca = p.indicadorPresenca === undefined ? -1 : p.indicadorPresenca;
	const modalidadeFrete = p.modalidadeFrete === undefined ? -1 : p.modalidadeFrete;
	const ufDestino = (p.consumFinalDest === 'S' && indicadorPresenca === 1 && modalidadeFrete === 5) ? p.ufOrig : p.ufDest;

	const [linha] = await db.consultar(
		`SELECT ri.*,
		   (CASE APLICACAO_LOCAL WHEN 'E' THEN 1 ELSE 2 END) AS PRIOR_LOCAL,
		   (CASE APLICACAO_PRODUTO WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_PROD,
		   (CASE SUBAPLICACAO_PRODUTO WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 WHEN 'S' THEN 4 ELSE 5 END) AS SUBPRIOR_PROD,
		   (CASE APLICACAO_TRANSACAO WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_TRANS,
		   (CASE APLICACAO_ATIVIDADE WHEN 'E' THEN 1 ELSE 2 END) AS PRIOR_ATIVIDADE
		 FROM ${pri}.regra_ibscbs AS ri
		 WHERE ri.DOCUMENTO_FISCAL = 'NFE'
		   AND ((ORIGEM_CST = '*') OR (ORIGEM_CST LIKE :CST))
		   AND TIPO_TRANSACAO IN ('*', :TRANS)
		   AND ((EMPRESA_ID = 0) OR (EMPRESA_ID = :EMP))
		   ${FILTRO_PARTES(pri)}
		   AND ((APLICACAO_LOCAL = 'G')
		     OR (APLICACAO_LOCAL = 'E' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE TIPO = 'L' AND ITEM_ID = :LOC)))
		   AND ((APLICACAO_TRANSACAO = 'G')
		     OR (APLICACAO_TRANSACAO = 'E' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE TIPO = 'T' AND ITEM_ID = :CODTRANS)))
		   AND ((APLICACAO_PRODUTO = 'G')
		     OR (APLICACAO_PRODUTO = 'C' AND (
		          (GRUPO_ID IN (0, :GRUP)) AND (SUBGRUPO_ID IN (0, :SUBG)) AND (MARCA_ID IN (0, :MARC)) AND (CLASSIFICACAO_FISCAL_ID IN (0, :CLAS))
		          AND (SUBSTR(TIPO_PRODUTO, :TIP, 1) = 'S')))
		     OR (APLICACAO_PRODUTO = 'E' AND (
		          (SUBAPLICACAO_PRODUTO = 'P' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE ITEM_ID = :PROD))
		       OR (SUBAPLICACAO_PRODUTO = 'C' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE ITEM_ID = :CLAS))
		       OR (SUBAPLICACAO_PRODUTO = 'N' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE ITEM_ID = :CEST))
		       OR (SUBAPLICACAO_PRODUTO = 'G' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE ITEM_ID = :GRUP)))))
		   ${FILTRO_ATIVIDADE(pub).replace('{PRI}', pri)}
		 ORDER BY PRIOR_TRANS, PRIOR_PROD, SUBPRIOR_PROD, PRIOR_LOCAL, PRIOR_ATIVIDADE, TIPO_TRANSACAO DESC,
		   ${ORDEM_FINAL}
		 LIMIT 1`,
		{ ...parametrosComuns(p, ufDestino), CST: `%${prod.origemTexto};%`, CEST: prod.cest, PROD: int(p.produto), GRUP: prod.grupo, SUBG: prod.subgrupo, MARC: prod.marca, CLAS: prod.classFiscal, TIP: prod.tipo + 1 });
	return montarRegra(db, linha);
}

/**
 * Regra de IBS/CBS de um SERVIÇO (mesmos parâmetros, com `servico` no lugar de `produto`; a UF de destino não tem a exceção do produto).
 */
async function resolverRegraIbsCbsServico(db, p) {
	const pri = db.principal; const pub = db.publico;
	const [linha] = await db.consultar(
		`SELECT ri.*,
		   (CASE APLICACAO_LOCAL WHEN 'E' THEN 1 ELSE 2 END) AS PRIOR_LOCAL,
		   (CASE APLICACAO_SERVICO WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_SERV,
		   (CASE SUBAPLICACAO_SERVICO WHEN 's' THEN 1 WHEN 'I' THEN 2 WHEN 'B' THEN 3 ELSE 4 END) AS SUBPRIOR_SERV,
		   (CASE APLICACAO_TRANSACAO WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_TRANS,
		   (CASE APLICACAO_ATIVIDADE WHEN 'E' THEN 1 ELSE 2 END) AS PRIOR_ATIVIDADE
		 FROM ${pri}.regra_ibscbs AS ri
		 WHERE TIPO_TRANSACAO IN ('*', :TRANS)
		   AND ri.DOCUMENTO_FISCAL = 'NFE'
		   AND ((EMPRESA_ID = 0) OR (EMPRESA_ID = :EMP))
		   ${FILTRO_PARTES(pri)}
		   AND ((APLICACAO_LOCAL = 'G')
		     OR (APLICACAO_LOCAL = 'E' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE TIPO = 'L' AND ITEM_ID = :LOC)))
		   AND ((APLICACAO_TRANSACAO = 'G')
		     OR (APLICACAO_TRANSACAO = 'E' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE TIPO = 'T' AND ITEM_ID = :CODTRANS)))
		   AND ((APLICACAO_SERVICO = 'G')
		     OR (SUBAPLICACAO_SERVICO = 'S' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE ITEM_ID = :SERV))
		     OR (SUBAPLICACAO_SERVICO = 'I' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE ITEM_ID = :SERV))
		     OR (SUBAPLICACAO_SERVICO = 'B' AND ID IN (SELECT REGRA_IBSCBS_ID FROM ${pri}.itens_regra_ibscbs WHERE ITEM_ID = :SERV)))
		   ${FILTRO_ATIVIDADE(pub).replace('{PRI}', pri)}
		 ORDER BY PRIOR_TRANS, PRIOR_SERV, SUBPRIOR_SERV, PRIOR_LOCAL, PRIOR_ATIVIDADE, TIPO_TRANSACAO DESC,
		   ${ORDEM_FINAL}
		 LIMIT 1`,
		{ ...parametrosComuns(p, p.ufDest), SERV: int(p.servico) });
	return montarRegra(db, linha);
}

module.exports = { resolverRegraIbsCbsProduto, resolverRegraIbsCbsServico, REGIME_PADRAO };
