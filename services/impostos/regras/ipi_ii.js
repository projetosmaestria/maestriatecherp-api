const { D, currency } = require('../dinheiro');
const { carregarProduto, int } = require('./produto');

/*
 * Regra de IPI e II (imposto de importação): resolvedor por prioridade, banco publico.
 * Conversão de RegraIPIeII_New (sax/_Shared/uFuncoesRegrasImpostos.pas:125). Especificação: docs/plano_calculo_impostos_anexo_e.md.
 * Mesma consulta e mesma ordenação do Delphi (inclusive a falta de desempate final).
 */

const primeiro = (v, padrao) => (v === null || v === undefined || String(v) === '' ? padrao : String(v)[0]);

/**
 * @param {object} db  ver services/impostos/banco.js
 * @param {object} p
 * @param {'E'|'S'} p.entSai        entrada/saída (o serviço atual manda sempre 'S')
 * @param {string} p.origem         UF do emitente
 * @param {string} p.destino        UF do destinatário
 * @param {string} p.regimeOrig     regime do emitente ('N', 'S'...)
 * @param {string} p.regimeDest     regime do destinatário
 * @param {string} p.tipoTrans      tipo da transação ('V' no serviço atual)
 * @param {string} p.tipoEmprOrig   atividade do emitente (1º caractere)
 * @param {string} p.consumFinalDest 'S'/'N'
 * @param {string} p.tipoEmprDest   atividade do destinatário
 * @param {boolean} p.suframaOrig
 * @param {boolean} p.suframaDest
 * @param {number} p.localDest      código IBGE da cidade do destinatário
 * @param {number} p.produto
 * @param {number} [p.codTransacao] 0 no serviço atual
 * @param {number} [p.filial]       empresa (AEmpresaID)
 */
async function resolverRegraIpiII(db, p) {
	const prod = await carregarProduto(db, p.produto);
	const pub = db.publico;
	const linhas = await db.consultar(
		`SELECT *,
		  (CASE APLIC_LOCAL WHEN 'E' THEN 1 ELSE 2 END) AS PRIOR_LOCAL,
		  (CASE APLIC_TRANS WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_TRANS,
		  (CASE APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_PROD,
		  (CASE SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 WHEN 'S' THEN 4 ELSE 5 END) AS SUBPRIOR_PROD
		 FROM ${pub}.regras_ipi_ii
		 WHERE ENT_SAI = :ENTSAI
		   AND DOMINIO IN ('*', :DOMIN)
		   AND FILIAL IN (0, :FILIAL)
		   AND TIPO_TRANS IN ('*', :TRANS)
		   AND REGIME_EMIT IN ('*', :EMPE)
		   AND SUFR_EMIT IN ('*', :SUEMIT)
		   AND ATIV_EMIT IN ('*', :ATEMIT)
		   AND REGIME_DEST IN ('*', :EMPD)
		   AND CONSUM_FINAL IN ('*', :CONS)
		   AND SUFR_DEST IN ('*', :SUDEST)
		   AND ATIV_DEST IN ('*', :ATDEST)
		   AND CODIGO IN (SELECT REGRA_IPI_II_ID FROM ${pub}.itens_regra_ipi_ii_uf WHERE UF IN ('*', :UF_DESTINO))
		   AND ((APLIC_LOCAL = 'G')
		     OR (APLIC_LOCAL = 'E' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_ipi_ii WHERE TIPO = 'L' AND COD_ITEM = :LOC)))
		   AND ((APLIC_TRANS = 'G')
		     OR (APLIC_TRANS = 'N' AND :CODTRANS = 0)
		     OR (APLIC_TRANS = 'E' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_ipi_ii WHERE TIPO = 'T' AND COD_ITEM = :CODTRANS)))
		   AND ((APLIC_PROD = 'G')
		     OR (APLIC_PROD = 'C' AND (
		          (GRUPO IN (0, :GRUP)) AND (SUBGRUPO IN (0, :SUBG)) AND (MARCA IN (0, :MARC)) AND (CLASS_FISCAL IN (0, :CLAS))
		          AND (ORIGEM_CST IN (-1, :ORIGEM)) AND (SUBSTR(TIPO_PROD, :TIP, 1) = 'S')))
		     OR (APLIC_PROD = 'E' AND (
		          (SUBAPLIC_PROD = 'P' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_ipi_ii WHERE COD_ITEM = :PROD AND TIPO = 'P'))
		       OR (SUBAPLIC_PROD = 'C' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_ipi_ii WHERE COD_ITEM = :CLAS AND TIPO = 'P'))
		       OR (SUBAPLIC_PROD = 'O' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_ipi_ii WHERE COD_ITEM = :ORIGEM AND TIPO = 'O'))
		       OR (SUBAPLIC_PROD = 'G' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_ipi_ii WHERE COD_ITEM = :GRUP AND TIPO = 'P')))))
		 ORDER BY PRIOR_TRANS, PRIOR_PROD, SUBPRIOR_PROD, PRIOR_LOCAL, DOMINIO DESC, TIPO_TRANS DESC,
		   REGIME_EMIT DESC, SUFR_EMIT DESC, ATIV_EMIT DESC, REGIME_DEST DESC,
		   CONSUM_FINAL DESC, SUFR_DEST DESC, ATIV_DEST DESC, GRUPO DESC,
		   SUBGRUPO DESC, MARCA DESC, CLASS_FISCAL DESC, FILIAL DESC
		 LIMIT ${p.todasCandidatas ? 200 : 1}`,
		{
			ENTSAI: p.entSai, DOMIN: (p.origem === 'EX' || p.destino === 'EX') ? 'I' : 'N', FILIAL: int(p.filial), TRANS: p.tipoTrans,
			EMPE: p.regimeOrig, SUEMIT: p.suframaOrig ? 'S' : 'N', ATEMIT: p.tipoEmprOrig, EMPD: p.regimeDest, CONS: p.consumFinalDest,
			SUDEST: p.suframaDest ? 'S' : 'N', ATDEST: p.tipoEmprDest, UF_DESTINO: p.destino, LOC: int(p.localDest), CODTRANS: int(p.codTransacao),
			PROD: int(p.produto), GRUP: prod.grupo, SUBG: prod.subgrupo, MARC: prod.marca, CLAS: prod.classFiscal, ORIGEM: prod.origem, TIP: prod.tipo + 1,
		});

	const candidatas = linhas.map((l) => int(l.CODIGO)); // idem
	if (!linhas.length) {
		return {
			candidatas, regra: 0, creditarIPI: 'S', cstIPI: '', tipoTributIPI: 'A', aliqValIPI: D(0), freteBaseIPI: 'N', subtrairDescontoBaseIPI: false,
			justIPI: '', tec: D(0), classeEnquadramentoLegal: '', enquadramentoLegal: '', iiIncideTotalProdutos: true,
		};
	}
	const r = linhas[0];
	return {
		candidatas,
		regra: int(r.CODIGO),
		dataRegra: r.DATA_REGRA || null,
		creditarIPI: primeiro(r.CREDITAR_IPI, 'S'),
		cstIPI: r.CST_IPI === null || r.CST_IPI === undefined ? '' : String(r.CST_IPI),
		tipoTributIPI: primeiro(r.TIPO_TRIBUT_IPI, 'A'),
		aliqValIPI: D(r.ALIQ_VAL_IPI),
		freteBaseIPI: primeiro(r.FRETE_BASE, 'N'),
		subtrairDescontoBaseIPI: r.SUBTRAI_DESCONTO_BASE_IPI === 'S',
		justIPI: r.JUST_IPI === null || r.JUST_IPI === undefined ? '' : String(r.JUST_IPI),
		tec: currency(r.TEC),
		classeEnquadramentoLegal: r.CLASSE_ENQ === null || r.CLASSE_ENQ === undefined ? '' : String(r.CLASSE_ENQ),
		enquadramentoLegal: r.ENQ_LEGAL === null || r.ENQ_LEGAL === undefined ? '' : String(r.ENQ_LEGAL),
		iiIncideTotalProdutos: r.II_INCIDE_TOTAL_PRODUTOS === 'S',
	};
}

module.exports = { resolverRegraIpiII };
