const { D, currency } = require('../dinheiro');
const { carregarProduto, int } = require('./produto');

/*
 * Regra de PIS, COFINS e CSLL: resolvedor por prioridade, banco publico.
 * Conversão de RegraCofins (sax/_Shared/uFuncoesRegrasImpostos.pas:652). Especificação: docs/plano_calculo_impostos_anexo_d.md, D.7.
 */

const texto = (v, padrao = '') => (v === null || v === undefined ? padrao : String(v));
const primeiro = (v, padrao) => (v === null || v === undefined || String(v) === '' ? padrao : String(v)[0]);
const sim = (v) => v === 'S';

/**
 * @param {object} db  ver services/impostos/banco.js
 * @param {object} p
 * @param {string} p.origem, p.destino  UF do emitente e do destinatário ('EX' = exterior)
 * @param {string} p.regimeOrig, p.regimeDest
 * @param {string} p.tipoEmprOrig, p.tipoEmprDest   atividade (1º caractere)
 * @param {string} p.pessoaDest   'F'/'J'. NO SERVIÇO ATUAL É UMA VARIÁVEL NÃO INICIALIZADA (Anexo D, D.8 item 3): o Node manda '' (só casam regras '*').
 * @param {string} p.consumFinalDest 'S'/'N'
 * @param {string} p.tipoTrans       'V' no serviço atual
 * @param {string} [p.padroniz='N']  'S' = produto padronizado
 * @param {'P'|'S'} [p.prodServ='P']
 * @param {number} p.codProdServ     código do produto ou do serviço
 * @param {number} [p.codCFOP=0]     id da regra de CFOP (serviço atual: não inicializado -> 0)
 * @param {number} [p.codTransacao=0] (serviço atual: não inicializado -> 0)
 * @param {boolean} p.suframaDest
 * @param {string} p.ufDestino       UF para itens_regra_cofins_uf
 */
async function resolverRegraCofins(db, p) {
	const padroniz = p.padroniz || 'N';
	const prodServ = p.prodServ || 'P';
	const pub = db.publico;
	let grupo = 0; let subgrupo = 0; let marca = 0; let classFiscal = 0; let tipo = 0;

	if (padroniz !== 'S') {
		if (prodServ === 'P') {
			const prod = await carregarProduto(db, p.codProdServ);
			({ grupo, subgrupo, marca, classFiscal, tipo } = prod);
		} else {
			const [sv] = await db.consultar(`SELECT GRUPO FROM ${pub}.cad_serv WHERE CODIGO = :cod`, { cod: int(p.codProdServ) });
			grupo = sv ? int(sv.GRUPO) : 0;
		}
	}

	let filtroProduto;
	if (padroniz === 'S') {
		filtroProduto = `AND ((APLIC_PROD = 'G')
		  OR (APLIC_PROD = 'E' AND SUBAPLIC_PROD = 'Z' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cofins WHERE PROD_SERV = 'P' AND COD_ITEM = :PRODSERV)))`;
	} else {
		if (prodServ === 'P') {
			filtroProduto = `AND ((APLIC_PROD = 'G')
			  OR (APLIC_PROD = 'C' AND (
			       (GRUPO IN (0, :GRUP)) AND (SUBGRUPO IN (0, :SUBG)) AND (MARCA IN (0, :MARC)) AND (CLASS_FISCAL IN (0, :CLAS))
			       AND (FORNECEDOR = 0 OR FORNECEDOR IN (SELECT FORNECEDOR FROM ${db.principal}.for_prod WHERE PRODUTO = :PRODSERV))
			       AND (SUBSTR(TIPO_PROD, :TIP, 1) = 'S')))
			  OR (APLIC_PROD = 'E' AND (
			       (SUBAPLIC_PROD = 'P' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cofins WHERE PROD_SERV = 'P' AND COD_ITEM = :PRODSERV))
			    OR (SUBAPLIC_PROD = 'C' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cofins WHERE PROD_SERV = 'P' AND COD_ITEM = :CLAS))
			    OR (SUBAPLIC_PROD = 'G' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cofins WHERE PROD_SERV = 'P' AND COD_ITEM = :GRUP)))))`;
		} else {
			filtroProduto = `AND ((APLIC_SERV = 'G')
			  OR (APLIC_SERV = 'E' AND (
			       (SUBAPLIC_SERV = 'S' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cofins WHERE PROD_SERV = 'S' AND COD_ITEM = :PRODSERV))
			    OR (SUBAPLIC_SERV = 'G' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cofins WHERE PROD_SERV = 'S' AND COD_ITEM = :GRUP)))))`;
		}
		filtroProduto += `
		   AND ((APLIC_CFOP = 'G') OR (APLIC_CFOP = 'E' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cofins WHERE PROD_SERV = 'C' AND COD_ITEM = :CFOP)))
		   AND ((APLIC_TRANS = 'G') OR (APLIC_TRANS = 'E' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cofins WHERE PROD_SERV = 'T' AND COD_ITEM = :CODTRANS)))`;
	}

	// Parâmetros: o Delphi só liga GRUP/SUBG/MARC/CLAS/TIP para produto; para serviço :GRUP fica SEM valor (NULL), então
	// as regras de serviço por grupo nunca casam. Reproduzido aqui (null).
	const prm = {
		TRANS: p.tipoTrans, ORG: p.origem !== 'EX' ? 'BR' : p.origem, EMP: p.regimeOrig, REGDEST: p.regimeDest, ATEMIT: p.tipoEmprOrig,
		UF_DESTINO: p.ufDestino, DEST: p.destino !== 'EX' ? 'BR' : p.destino, PES: p.pessoaDest || '', CONS: p.consumFinalDest,
		SUDEST: p.suframaDest ? 'S' : 'N', ATDEST: p.tipoEmprDest, PRODSERV: int(p.codProdServ),
		GRUP: null, SUBG: null, MARC: null, CLAS: null, TIP: null, CFOP: null, CODTRANS: null,
	};
	if (padroniz !== 'S' && prodServ === 'P') {
		Object.assign(prm, { GRUP: grupo, SUBG: subgrupo, MARC: marca, CLAS: classFiscal, TIP: tipo + 1, CFOP: int(p.codCFOP), CODTRANS: int(p.codTransacao) });
	} else if (prodServ === 'S' && padroniz !== 'S') {
		Object.assign(prm, { CFOP: int(p.codCFOP), CODTRANS: int(p.codTransacao) });
	}

	const linhas = await db.consultar(
		`SELECT *,
		   (CASE APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_PROD,
		   (CASE SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS SUBPRIOR_PROD,
		   (CASE APLIC_SERV WHEN 'E' THEN 1 WHEN 'G' THEN 2 ELSE 3 END) AS PRIOR_SERV,
		   (CASE SUBAPLIC_SERV WHEN 'S' THEN 1 ELSE 2 END) AS SUBPRIOR_SERV,
		   (CASE APLIC_TRANS WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_TRANS
		 FROM ${pub}.regras_cofins
		 WHERE TIPO_TRANS IN ('*', :TRANS)
		   AND ORIGEM IN ('*', :ORG)
		   AND REGIME_EMIT IN ('*', :EMP)
		   AND ATIV_EMIT IN ('*', :ATEMIT)
		   AND DESTINO IN ('*', :DEST)
		   AND PESSOA_DEST IN ('*', :PES)
		   AND CONSUM_FINAL IN ('*', :CONS)
		   AND SUFR_DEST IN ('*', :SUDEST)
		   AND ATIV_DEST IN ('*', :ATDEST)
		   AND REGIME_TRIBUT IN ('*', :REGDEST)
		   AND CODIGO IN (SELECT REGRA_COFINS_ID FROM ${pub}.itens_regra_cofins_uf WHERE UF IN ('*', :UF_DESTINO))
		   ${filtroProduto}
		 ORDER BY PRIOR_TRANS, PRIOR_PROD, PRIOR_SERV, SUBPRIOR_PROD, SUBPRIOR_SERV,
		   TIPO_TRANS DESC, ORIGEM DESC, REGIME_EMIT DESC, ATIV_EMIT DESC,
		   DESTINO DESC, PESSOA_DEST DESC, CONSUM_FINAL DESC,
		   ATIV_DEST DESC, GRUPO DESC, SUBGRUPO DESC,
		   MARCA DESC, CLASS_FISCAL DESC, FORNECEDOR DESC
		 LIMIT ${p.todasCandidatas ? 200 : 1}`, prm);

	const candidatas = linhas.map((l) => int(l.CODIGO));
	if (!linhas.length) {
		return {
			candidatas, regra: 0, aliqCofins: D(0), aliqPIS: D(0), aliqCSLL: D(0), cstCofins: '99', cstPis: '99', reterValor: 'N', totalizaEmCSLL: 'N',
			somaFreteBase: 'N', justCofins: '', justPisPasep: '', justCSLL: '', incidenciaPIS: 0, incidenciaCOFINS: 0,
			incidenciaIPIPIS: true, incidenciaIPICOFINS: true, incidenciaIIPIS: true, incidenciaIICOFINS: true,
			incidenciaOutrasDespesasPIS: true, incidenciaOutrasDespesasCOFINS: true, somarPISTotalNF: false, somarCOFINSTotalNF: false,
			subtrairICMSSTBaseCofins: false, subtrairICMSSTBasePIS: false,
		};
	}
	const r = linhas[0];
	return {
		candidatas,
		regra: int(r.CODIGO),
		dataRegra: r.DATA_REGRA || null,
		aliqCofins: currency(r.ALIQ_COFINS),
		aliqPIS: currency(r.ALIQ_PIS),
		aliqCSLL: prodServ === 'P' ? D(0) : currency(r.ALIQ_CSLL),
		cstCofins: texto(r.CST_COFINS) === '' ? '99' : texto(r.CST_COFINS),
		cstPis: texto(r.CST_PIS) === '' ? '99' : texto(r.CST_PIS),
		somaFreteBase: primeiro(r.FRETE_BASE, 'N'),
		reterValor: primeiro(r.RETER_VALOR, 'N'),
		totalizaEmCSLL: primeiro(r.TOTALIZA_EM_CSLL, 'N'),
		justCofins: texto(r.JUST_COFINS), justPisPasep: texto(r.JUST_PISPASEP), justCSLL: texto(r.JUST_CSLL),
		incidenciaPIS: int(r.INCIDENCIA_PIS), incidenciaCOFINS: int(r.INCIDENCIA_COFINS),
		incidenciaIPIPIS: sim(r.INCIDENCIA_IPI_PIS), incidenciaIPICOFINS: sim(r.INCIDENCIA_IPI_COFINS),
		incidenciaIIPIS: sim(r.INCIDENCIA_II_PIS), incidenciaIICOFINS: sim(r.INCIDENCIA_II_COFINS),
		incidenciaOutrasDespesasPIS: sim(r.INCIDENCIA_OUTRAS_PIS), incidenciaOutrasDespesasCOFINS: sim(r.INCIDENCIA_OUTRAS_COFINS),
		somarPISTotalNF: sim(r.SOMAR_PIS_TOTAL_NOTA_FISCAL), somarCOFINSTotalNF: sim(r.SOMAR_COFINS_TOTAL_NOTA_FISCAL),
		subtrairICMSSTBaseCofins: sim(r.SUBTRAIR_ICMSST_BASE_COFINS), subtrairICMSSTBasePIS: sim(r.SUBTRAIR_ICMSST_BASE_PIS),
	};
}

module.exports = { resolverRegraCofins };
