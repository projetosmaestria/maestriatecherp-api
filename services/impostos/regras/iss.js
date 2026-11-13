const { D } = require('../dinheiro');
const { int } = require('./produto');

/*
 * Regra de ISSQN (serviços): resolvedor por prioridade, banco publico.
 * Conversão de RegraISSQN (sax/_Shared/uFuncoesRegrasImpostos.pas:564). O serviço /sax/imposto atual não a chama; entra aqui para o ISS.
 */

const texto = (v, padrao = '') => (v === null || v === undefined ? padrao : String(v));

/**
 * @param {object} db
 * @param {object} p
 * @param {number} p.filial
 * @param {string} p.ufOrig, p.ufDest, p.regimeOrig      (regime de SERVIÇO do emitente: REGIME_TRIBUT_SERVICO)
 * @param {string} p.tipoEmprOrig, p.tipoEmprDest, p.contribDest, p.consumFinalDest, p.tipoTrans
 * @param {boolean} p.suframaOrig, p.suframaDest
 * @param {number} p.servico
 * @param {string} p.codigoIBGEDestino
 */
async function resolverRegraIss(db, p) {
	const pub = db.publico;
	const linhas = await db.consultar(
		`SELECT *,
		   (CASE APLIC_SERV WHEN 'E' THEN 1 WHEN 'G' THEN 2 END) AS PRIOR_SERV,
		   (CASE SUBAPLIC_SERV WHEN 'S' THEN 1 WHEN 'G' THEN 2 END) AS SUBPRIOR_SERV
		 FROM ${pub}.regras_issqn
		 WHERE TIPO_TRANS IN ('*', :TRANS)
		   AND UF_EMIT IN ('*', :UFE)
		   AND REGIME_EMIT IN ('*', :REG)
		   AND SUFR_EMIT IN ('*', :SUEMIT)
		   AND ATIV_EMIT IN ('*', :ATEMIT)
		   AND UF_DEST IN ('*', :UFD)
		   AND CONTRIB IN ('*', :CONTR)
		   AND CONSUM_FINAL IN ('*', :CONS)
		   AND SUFR_DEST IN ('*', :SUDEST)
		   AND ATIV_DEST IN ('*', :ATDEST)
		   AND ((APLIC_SERV = 'G')
		     OR (APLIC_SERV = 'E' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_issqn WHERE TIPO = 'S' AND COD_ITEM = :SERV))
		     OR (APLIC_SERV = 'E' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_issqn WHERE TIPO = 'F' AND COD_ITEM = :FILIAL)))
		   AND ((APLICACAO_CIDADE = 'GERAL')
		     OR (APLICACAO_CIDADE = 'ESPECIFICA' AND CODIGO IN (SELECT REGRA_ISSQN_ID FROM ${pub}.cidades_regra_issqn WHERE CODIGO_IBGE = :CODIGO_IBGE_DESTINO)))
		 ORDER BY PRIOR_SERV, SUBPRIOR_SERV, TIPO_TRANS DESC,
		   UF_EMIT DESC, REGIME_EMIT DESC, SUFR_EMIT DESC, ATIV_EMIT DESC,
		   UF_DEST DESC, CONSUM_FINAL DESC, CONTRIB DESC, SUFR_DEST DESC, ATIV_DEST DESC, APLICACAO_CIDADE DESC
		 LIMIT ${p.todasCandidatas ? 200 : 1}`,
		{
			TRANS: p.tipoTrans, UFE: p.ufOrig, REG: p.regimeOrig, SUEMIT: p.suframaOrig ? 'S' : 'N', ATEMIT: p.tipoEmprOrig, UFD: p.ufDest,
			CONTR: p.contribDest, CONS: p.consumFinalDest, SUDEST: p.suframaDest ? 'S' : 'N', ATDEST: p.tipoEmprDest, SERV: int(p.servico),
			FILIAL: int(p.filial), CODIGO_IBGE_DESTINO: String(p.codigoIBGEDestino || ''),
		});

	const candidatas = linhas.map((l) => int(l.CODIGO));
	if (!linhas.length) {
		return { candidatas, regra: 0, aliqISSQN: D(0), reterISSQN: 'N', respRetencaoISS: 'P', itemListaServico: 0, tributacaoMunicipio: 0, situacaoISSLondrina: 'TP' };
	}
	const r = linhas[0];
	return {
		candidatas,
		regra: int(r.CODIGO),
		dataRegra: r.DATA_REGRA || null,
		aliqISSQN: D(r.ALIQ_ISSQN),
		reterISSQN: texto(r.RETER_ISSQN),
		respRetencaoISS: texto(r.RESP_RETENCAO_ISS),
		itemListaServico: int(r.ITEM_LISTA_SERVICO),
		tributacaoMunicipio: int(r.TRIBUTACAO_MUNICIPIO_ID),
		situacaoISSLondrina: texto(r.SITUACAO_ISS_LONDRINA),
	};
}

module.exports = { resolverRegraIss };
