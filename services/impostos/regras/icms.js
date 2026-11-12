const { D, currency } = require('../dinheiro');
const { encSubst, MARCA_PPB } = require('../enc_subst');
const { carregarProduto, int } = require('./produto');

/*
 * Regra de ICMS (incluindo ST, DIFAL e opções de base): resolvedor por prioridade, banco publico.
 * Conversão de RegraICMS_New (sax/_Shared/uFuncoesRegrasImpostos.pas:264). Especificação: docs/plano_calculo_impostos_anexo_b/e.
 * Mesma consulta e mesma ordenação do Delphi (inclusive a falta de desempate final).
 */

const texto = (v, padrao = '') => (v === null || v === undefined ? padrao : String(v));
const primeiro = (v, padrao) => (v === null || v === undefined || String(v) === '' ? padrao : String(v)[0]);
const sim = (v) => v === 'S';

/** Última alíquota mensal do Simples Nacional da filial (getUltimaAliquotaICMS, uFuncoesRegrasImpostos.pas:110). */
async function ultimaAliquotaSimples(db, filial) {
	const [r] = await db.consultar(
		`SELECT ALIQUOTA FROM ${db.principal}.aliquota_simples_nacional WHERE FILIAL = :f ORDER BY ANO DESC, MES DESC LIMIT 1`, { f: int(filial) });
	return currency(r ? r.ALIQUOTA : 0);
}

/**
 * @param {object} db  ver services/impostos/banco.js
 * @param {object} p
 * @param {string} p.ufOrig, p.ufDest, p.regimeOrig, p.regimeDest
 * @param {string} p.tipoEmprOrig, p.tipoEmprDest   atividade (1º caractere)
 * @param {string} p.contribDest, p.consumFinalDest 'S'/'N'
 * @param {string} p.tipoTrans                      'V' no serviço atual
 * @param {boolean} p.suframaOrig, p.suframaDest
 * @param {number} p.localDest, p.produto, p.codTransacao (0 no serviço atual), p.filial, p.clienteId
 * @param {number} [p.indicadorPresenca=-1]  o serviço atual não o informa para o ICMS (fica -1)
 * @param {number} [p.modalidadeFrete=-1]    idem
 */
async function resolverRegraIcms(db, p) {
	const indicadorPresenca = p.indicadorPresenca === undefined ? -1 : p.indicadorPresenca;
	const modalidadeFrete = p.modalidadeFrete === undefined ? -1 : p.modalidadeFrete;
	const prod = await carregarProduto(db, p.produto);
	const pub = db.publico;

	// Consumidor final, operação presencial e sem frete: o destino passa a ser a UF do emitente
	const ufDestino = (p.consumFinalDest === 'S' && indicadorPresenca === 1 && modalidadeFrete === 5) ? p.ufOrig : p.ufDest;

	const linhas = await db.consultar(
		`SELECT ri.*,
		   (CASE APLIC_LOCAL WHEN 'E' THEN 1 ELSE 2 END) AS PRIOR_LOCAL,
		   (CASE APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_PROD,
		   (CASE SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 WHEN 'S' THEN 4 ELSE 5 END) AS SUBPRIOR_PROD,
		   (CASE APLIC_TRANS WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_TRANS,
		   (CASE APLIC_ATIVIDADE WHEN 'E' THEN 1 ELSE 2 END) AS PRIOR_ATIVIDADE
		 FROM ${pub}.regras_icms AS ri
		 WHERE ((ORIGEM_CST = '*') OR (ORIGEM_CST LIKE :CST))
		   AND TIPO_TRANS IN ('*', :TRANS)
		   AND ((FILIAL = 0) OR (FILIAL = :FILIAL))
		   AND (
		     (INVERTER_DESTINATARIO_EMITENTE = 'N'
		       AND UF_EMIT IN ('*', :UFE) AND REGIME_EMIT IN ('*', :REG) AND SUFR_EMIT IN ('*', :SUEMIT) AND ATIV_EMIT IN ('*', :ATEMIT)
		       AND CONTRIB IN ('*', :CONTR) AND CONSUM_FINAL IN ('*', :CONS)
		       AND REGIME_DEST IN ('*', :REGDEST) AND SUFR_DEST IN ('*', :SUDEST) AND ATIV_DEST IN ('*', :ATDEST)
		       AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_icms_uf WHERE UF_DEST IN ('*', :UFD)))
		     OR
		     (INVERTER_DESTINATARIO_EMITENTE = 'S'
		       AND UF_EMIT IN ('*', :UFD) AND REGIME_EMIT IN ('*', :REGDEST) AND SUFR_EMIT IN ('*', :SUDEST) AND ATIV_EMIT IN ('*', :ATDEST)
		       AND CONTRIB IN ('*', :CONTR)
		       AND REGIME_DEST IN ('*', :REG) AND SUFR_DEST IN ('*', :SUEMIT) AND ATIV_DEST IN ('*', :ATEMIT)
		       AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_icms_uf WHERE UF_DEST IN ('*', :UFE)))
		   )
		   AND ((APLIC_LOCAL = 'G')
		     OR (APLIC_LOCAL = 'E' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_icms WHERE TIPO = 'L' AND COD_ITEM = :LOC)))
		   AND ((APLIC_TRANS = 'G')
		     OR (APLIC_TRANS = 'E' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_icms WHERE TIPO = 'T' AND COD_ITEM = :CODTRANS)))
		   AND ((APLIC_PROD = 'G')
		     OR (APLIC_PROD = 'C' AND (
		          (GRUPO IN (0, :GRUP)) AND (SUBGRUPO IN (0, :SUBG)) AND (MARCA IN (0, :MARC)) AND (CLASS_FISCAL IN (0, :CLAS))
		          AND (SUBSTR(TIPO_PROD, :TIP, 1) = 'S')))
		     OR (APLIC_PROD = 'E' AND (
		          (SUBAPLIC_PROD = 'P' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_icms WHERE COD_ITEM = :PROD))
		       OR (SUBAPLIC_PROD = 'C' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_icms WHERE COD_ITEM = :CLAS))
		       OR (SUBAPLIC_PROD = 'N' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_icms WHERE COD_ITEM = :CEST))
		       OR (SUBAPLIC_PROD = 'G' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_icms WHERE COD_ITEM = :GRUP)))))
		   AND ((ri.APLIC_ATIVIDADE = 'G')
		     OR ((ri.APLIC_ATIVIDADE = 'E') AND (ri.CODIGO IN (
		          SELECT DISTINCT REGRA FROM ${pub}.regras_ativ ra
		          WHERE CNAE IN (SELECT DISTINCT ATIVIDADE FROM ${pub}.cli_ativ ca WHERE CLIENTE = :CLIENTE)))))
		 ORDER BY PRIOR_TRANS, PRIOR_PROD, SUBPRIOR_PROD, PRIOR_LOCAL, PRIOR_ATIVIDADE, TIPO_TRANS DESC,
		   UF_EMIT DESC, REGIME_EMIT DESC, SUFR_EMIT DESC, ATIV_EMIT DESC,
		   UF_DEST DESC, REGIME_DEST DESC, ORIGEM_CST DESC, CONSUM_FINAL DESC, CONTRIB DESC, SUFR_DEST DESC, ATIV_DEST DESC,
		   GRUPO DESC, SUBGRUPO DESC, MARCA DESC, CLASS_FISCAL DESC, FILIAL DESC
		 LIMIT ${p.todasCandidatas ? 200 : 1}`,
		{
			TRANS: p.tipoTrans, CEST: prod.cest, UFE: p.ufOrig, REG: p.regimeOrig, SUEMIT: p.suframaOrig ? 'S' : 'N', ATEMIT: p.tipoEmprOrig,
			UFD: ufDestino, CST: `%${prod.origemTexto};%`, CONTR: p.contribDest, CONS: p.consumFinalDest, SUDEST: p.suframaDest ? 'S' : 'N',
			ATDEST: p.tipoEmprDest, REGDEST: p.regimeDest, LOC: int(p.localDest), CODTRANS: int(p.codTransacao), PROD: int(p.produto),
			GRUP: prod.grupo, SUBG: prod.subgrupo, MARC: prod.marca, CLAS: prod.classFiscal, TIP: prod.tipo + 1, CLIENTE: int(p.clienteId),
			FILIAL: int(p.filial),
		});

	const candidatas = linhas.map((l) => int(l.CODIGO)); // todas as que casam, em ordem de prioridade (mais de 1 só com p.todasCandidatas)
	let out;
	if (linhas.length) {
		const r = linhas[0];
		out = {
			regra: int(r.CODIGO),
			dataRegra: r.DATA_REGRA || null,
			creditarICMS: primeiro(r.CREDITAR_ICMS, 'S'),
			creditarICMSST: primeiro(r.CREDITAR_ICMSST, 'S'),
			cst: prod.origemTexto + texto(r.TRAT_TRIBUT),
			indECF: texto(r.IND_ALIQ_ECF),
			recICMS: currency(r.REC_ICMS),
			incidICMS: currency(r.INCID_ICMS),
			diferICMS: currency(r.DIFER),
			justICMS: encSubst(texto(r.JUST_ICMS), MARCA_PPB, prod.ppb, 'E'),
			aliqSubst: currency(r.ALIQ_SUBST),
			incidSubst: currency(r.INCID_SUBST),
			margemSubst: currency(r.MARG_SUBST),
			aplicMVA: primeiro(r.APLIC_MVA, 'A'),
			aliqSubtr: currency(r.ALIQ_SUBTR),
			incidSubtr: currency(r.INCID_SUBTR),
			justSubst: encSubst(texto(r.JUST_SUBST), MARCA_PPB, prod.ppb, 'E'),
			aliquotaDIFAL: currency(r.ALIQUOTA_DIFAL),
			calcularAliquotaDIFAL: sim(r.CALCULAR_ALIQUOTA_DIFAL),
			baseCalculoAliquotaDIFAL: texto(r.BASE_CALCULO_ALIQUOTA_DIFAL),
			incidenciaDIFAL: currency(r.INCIDENCIA_DIFAL),
			somarPISBaseICMS: sim(r.SOMA_PIS_BASE_ICMS),
			somarCOFINSBaseICMS: sim(r.SOMA_COFINS_BASE_ICMS),
			somarIIBaseICMS: sim(r.SOMA_II_BASE_ICMS),
			utilizarCalculoImportacaoBaseICMS: sim(r.CALCULO_IMPORTACAO_BASE_ICMS),
			utilizarCalculoImportacaoTotalNFIgualBaseICMS: sim(r.CALCULO_IMPORTACAO_TOTAL_NF),
			somarFreteBaseICMS: sim(r.SOMA_FRETE_BASE_ICMS),
			usarDesoneracao: sim(r.USAR_DESONERACAO),
			baseCalculoAliquotaICMSST: texto(r.BASE_CALCULO_ALIQUOTA_ICMSST),
			somarFCPBaseCalculoICMSST: texto(r.SOMAR_FCP_BASE_CALCULO_ICMSST),
			// campos que o cálculo do item lê direto da mesma linha da regra (uImpostosPedido.pas:867-875)
			ctm: texto(r.CTM),
			somarTotalIpiBaseIcmsSt: sim(r.SOMAR_TOTAL_IPI_BASE_ICMSST),
			somarIpiBaseIcmsPresumido: sim(r.SOMAR_IPI_BASE_ICMS_PRESUMIDO),
			pautaSubst: D(0),
		};

		// Simples Nacional: alíquota mensal da filial
		if (r.REGIME_EMIT === 'S' && int(r.USAR_REGRA_MESAL) === 1) {
			out.aliqICMS = await ultimaAliquotaSimples(db, int(r.FILIAL) === 0 ? p.filial : r.FILIAL);
		} else {
			out.aliqICMS = currency(r.ALIQ_ICMS);
		}

		// Pauta do ST: só regra específica por produto com alíquota de ST
		if (out.aliqSubst.gt(0) && r.APLIC_PROD === 'E' && r.SUBAPLIC_PROD === 'P') {
			const [pa] = await db.consultar(`SELECT PAUTA_SUBST FROM ${pub}.itens_regra_icms WHERE REGRA = :r AND COD_ITEM = :prod`, { r: int(r.CODIGO), prod: int(p.produto) });
			out.pautaSubst = D(pa ? pa.PAUTA_SUBST : 0);
		}
	} else {
		out = {
			regra: 0, creditarICMS: 'S', creditarICMSST: 'S', cst: '', indECF: '', aliqICMS: D(0), recICMS: D(0), incidICMS: D(0), diferICMS: D(0),
			justICMS: '', aliqSubst: D(0), incidSubst: D(0), margemSubst: D(0), aplicMVA: 'A', pautaSubst: D(0), aliqSubtr: D(0), incidSubtr: D(0),
			justSubst: '', aliquotaDIFAL: D(0), calcularAliquotaDIFAL: false, incidenciaDIFAL: D(100),
			baseCalculoAliquotaDIFAL: '', somarPISBaseICMS: false, somarCOFINSBaseICMS: false, somarIIBaseICMS: false,
			utilizarCalculoImportacaoBaseICMS: false, utilizarCalculoImportacaoTotalNFIgualBaseICMS: false, somarFreteBaseICMS: true, usarDesoneracao: false,
			baseCalculoAliquotaICMSST: 'UNICA', somarFCPBaseCalculoICMSST: 'N', ctm: '', somarTotalIpiBaseIcmsSt: false, somarIpiBaseIcmsPresumido: false,
		};
	}

	out.candidatas = candidatas;

	// DIFAL com alíquota fixa (parâmetro da empresa CALCULO_DIFAL_INTERESTADUAL = 'FIXO')
	const [par] = await db.consultar(`SELECT CALCULO_DIFAL_INTERESTADUAL AS v FROM ${db.principal}.parametros LIMIT 1`);
	if (par && par.v === 'FIXO' && p.consumFinalDest === 'S' && p.ufOrig !== p.ufDest && (indicadorPresenca !== 1 || modalidadeFrete !== 5)) {
		const [al] = await db.consultar(
			`SELECT ALIQUOTA FROM ${db.principal}.aliquota_icms_fixa WHERE UF_ORIGEM = :uf AND UF_DESTINO = :uf`, { uf: String(p.ufDest).trim() });
		out.aliquotaDIFAL = D(al ? al.ALIQUOTA : 0);
		out.calcularAliquotaDIFAL = true;
		out.incidenciaDIFAL = D(100);
		const [dupla] = await db.consultar(`SELECT ID FROM ${db.principal}.uf_destino_difal_base_dupla WHERE UF = :uf`, { uf: p.ufDest });
		out.baseCalculoAliquotaDIFAL = dupla && int(dupla.ID) > 0 ? 'DUPLA' : 'UNICA';
	}
	return out;
}

module.exports = { resolverRegraIcms, ultimaAliquotaSimples };
