const { D, currency } = require('../dinheiro');
const { carregarProduto, int } = require('./produto');

/*
 * Regra de FCP (fundo de combate à pobreza): resolvedor por prioridade, banco publico.
 * Conversão de RegraFCP (sax/_Shared/uFuncoesRegrasImpostos.pas:1063).
 */

/**
 * @param {object} db
 * @param {object} p
 * @param {string} p.ufDest, p.tipoTrans, p.contribuinteDest ('S'/'N'), p.consumidorFinalDest ('S'/'N'), p.atividadeEmpresa (do destinatário)
 * @param {number} p.produto
 */
async function resolverRegraFcp(db, p) {
	const prod = await carregarProduto(db, p.produto);
	const pub = db.publico;
	const linhas = await db.consultar(
		`SELECT *,
		   (CASE APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_PROD,
		   (CASE SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 WHEN 'S' THEN 4 ELSE 5 END) AS SUBPRIOR_PROD
		 FROM ${pub}.regras_fcp
		 WHERE TIPO_TRANS IN ('*', :TRANS)
		   AND UF_DEST IN ('*', :UFD)
		   AND CONTRIBUINTE IN ('*', :CONTRIBUINTE)
		   AND CONSUMIDOR_FINAL IN ('*', :CONSUMIDOR_FINAL)
		   AND ATIVIDADE_EMPRESA IN ('*', :ATIVIDADE_EMPRESA)
		   AND ((APLIC_PROD = 'G')
		     OR (APLIC_PROD = 'C' AND (
		          (GRUPO IN (0, :GRUP)) AND (SUBGRUPO IN (0, :SUBG)) AND (MARCA IN (0, :MARC)) AND (CLASS_FISCAL IN (0, :CLAS))
		          AND (SUBSTR(TIPO_PROD, :TIP, 1) = 'S')))
		     OR (APLIC_PROD = 'E' AND (
		          (SUBAPLIC_PROD = 'P' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_fcp WHERE COD_ITEM = :PROD))
		       OR (SUBAPLIC_PROD = 'C' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_fcp WHERE COD_ITEM = :CLAS))
		       OR (SUBAPLIC_PROD = 'G' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_fcp WHERE COD_ITEM = :GRUP)))))
		 ORDER BY PRIOR_PROD, SUBPRIOR_PROD, TIPO_TRANS DESC,
		   UF_DEST DESC, GRUPO DESC, SUBGRUPO DESC, MARCA DESC, CLASS_FISCAL DESC, CONSUMIDOR_FINAL DESC, CONTRIBUINTE DESC
		 LIMIT ${p.todasCandidatas ? 200 : 1}`,
		{
			TRANS: p.tipoTrans, UFD: p.ufDest, PROD: int(p.produto), GRUP: prod.grupo, SUBG: prod.subgrupo, MARC: prod.marca, CLAS: prod.classFiscal,
			TIP: prod.tipo + 1, CONTRIBUINTE: p.contribuinteDest, CONSUMIDOR_FINAL: p.consumidorFinalDest, ATIVIDADE_EMPRESA: p.atividadeEmpresa,
		});

	const candidatas = linhas.map((l) => int(l.CODIGO));
	if (!linhas.length) return { candidatas, regra: 0, aliquota: D(0), baseAliquota: 'BASE_ICMS', somarTotalNota: false }; // 'BASE_ICMS' = TEnumBaseAliquotaFCP.tbaFCPICMS
	const r = linhas[0];
	return {
		candidatas,
		regra: int(r.CODIGO),
		dataRegra: r.DATA_REGRA || null,
		aliquota: D(r.ALIQUOTA),
		baseAliquota: r.BASE_ALIQUOTA === null || r.BASE_ALIQUOTA === undefined ? '' : String(r.BASE_ALIQUOTA),
		somarTotalNota: r.SOMAR_TOTAL_NOTA === 'S',
	};
}

module.exports = { resolverRegraFcp };
