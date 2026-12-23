const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const ressarcimentoSt = require('./ressarcimentoSt');
const regrasUf = require('./regrasUf');
const icmsRs = require('./icmsRs');

/*
 * SPED Fiscal: leitura do espelho fiscal do período para os blocos C e D (parte 2b da etapa 2, docs/sped_fiscal/motor.md).
 * Só leitura (SELECT): nada é gravado, nem as regras de crédito (o desktop gravava em mvto_produtos_espelho pelo
 * AlterarMvtoEspelho; aqui elas são aplicadas em memória pelo bloco C).
 *
 * Devolve { empresa, notas, ctes, creditos, beneficios, recuperacao } com:
 *   notas      cad_nf_espelho (CFOP vazio no espelho: o da cad_nf, visto nos CT-e de entrada da base de testes) + series + transacoes + participante (UF, consumidor final, contribuinte) + prazo médio da
 *              forma de pagamento, cada uma com itens (mvto_produtos_espelho, menos os de TIPO 'ORIGEM', com os tributos de
 *              mvto_tributos_espelho, a sigla e o fator da unidade do documento e o IBS/CBS de mvto_produtos_ibscbs),
 *              servicos (mvto_servicos_espelho + tributos 'S' + IBS/CBS), dis (di_fatur) e referenciadas (fatur_refer)
 *   ctes       CT-e emitidos (cad_cte_espelho + cte_ibscbs)
 *   creditos   sped_fiscal_creditos da filial: Map 'transação|série|CFOP só algarismos' -> regra
 *   beneficios sped_ajuste_beneficio: Map código do ajuste -> IND_BENEFICIO (tabela opcional: sem ela, vazio)
 *   recuperacao sped_efd.recuperacao_mvto do mês (C176), com os dados da nota e do item da última entrada
 * Itens repetidos no espelho (mesma CHAVE_MVTO e ITEM, visto em agosto/2026 na base de testes) entram uma vez só.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const SPED = bancoEmpresa.banco('sped_efd');
const LOTE = 500;
const lotes = (lista) => Array.from({ length: Math.ceil(lista.length / LOTE) }, (_, i) => lista.slice(i * LOTE, (i + 1) * LOTE));
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;

/** Soma do IBS e da CBS de uma linha das tabelas *_ibscbs (estadual + municipal + CBS). */
const somaIbsCbs = (r) => n(r.VALOR_IBS_ESTADUAL) + n(r.VALOR_IBS_MUNICIPAL) + n(r.VALOR_CBS);

async function lerEmpresaFiscal(filial) {
	const [e] = await consultar(`SELECT FILIAL, ESTADO, REGIME_TRIBUT, LUCRO, SPED_SOMAR_ICMSST_AOPRODUTO, SPED_TRANSPORTADORA
		FROM ${PRI}.empresas WHERE FILIAL = :filial`, { filial });
	return e || null;
}

async function lerNotas(filial, dtIni, dtFin) {
	return consultar(`SELECT CN.CODIGO, CN.FILIAL, CN.SERIE ID_SERIE, CN.NUMERO_NF, CN.CHAVE_NFE, CN.SITUACAO_NFE, CN.CANCELADA, CN.TRANSACAO,
			CN.CLI_FOR, CN.CODIGO_CLI_FOR, CN.ESTADO_CLI_FOR, IFNULL(NULLIF(TRIM(CN.CFOP), ''), NF.CFOP) CFOP, CN.CFOP CFOP_ESPELHO, CN.FORMA_PAGAMENTO, CN.BASE_ICMS, CN.VALOR_ICMS, CN.BASE_ICMS_SUB,
			CN.VALOR_ICMS_SUB, CN.TOTAL_PRODUTOS, CN.VALOR_FRETE, CN.VALOR_SEGURO, CN.VALOR_OUTRAS_DESPESAS, CN.DESC_PROD, CN.DESC_SERV,
			CN.BASE_IPI, CN.VALOR_IPI, CN.PIS_DEST, CN.COFINS_DEST, CN.PIS_SUBTR, CN.COFINS_SUBTR, CN.TOTAL_NF, CN.TOTAL_SERVICOS,
			CN.BASE_ISSQN, CN.ISSQN, CN.FRETE, CN.DATA_EMISSAO, CN.DATA_SAIDA_ENTRADA, CN.TRAT_TRIBUT, CN.VALOR_FCP, CN.VALOR_FCPST,
			CN.ID_EMITENTE, CN.ID_REMETENTE, CN.ID_DESTINATARIO_CLIENTE, CN.CODIGO_IBGE_CLI_FOR,
			IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) MODELO, S.ORIGEM, S.SERIE SERIE_CADASTRO, T.ENT_SAI, T.TIPO TIPO_TRANS,
			FP.PRAZO_MEDIO, IF(CN.CLI_FOR = 'C', CL.ESTADO, FO.ESTADO) UF_CADASTRO, CL.CONSUMIDOR_FINAL, CL.CONTRIB
		FROM ${PRI}.cad_nf_espelho CN
		JOIN ${PRI}.series S ON S.CODIGO = CN.SERIE AND S.FILIAL = CN.FILIAL
		LEFT JOIN ${PRI}.cad_nf NF ON NF.CODIGO = CN.CODIGO
		LEFT JOIN ${PRI}.transacoes T ON T.FILIAL = CN.FILIAL AND T.CODIGO = CN.TRANSACAO
		LEFT JOIN ${PUB}.cad_fpgt FP ON FP.CODIGO = CN.FORMA_PAGAMENTO
		LEFT JOIN ${PUB}.cad_clie CL ON CN.CLI_FOR = 'C' AND CL.CODIGO = CN.CODIGO_CLI_FOR
		LEFT JOIN ${PUB}.cad_forn FO ON CN.CLI_FOR = 'F' AND FO.CODIGO = CN.CODIGO_CLI_FOR
		WHERE CN.FILIAL = :filial AND CN.DATA_SAIDA_ENTRADA >= :dtIni AND CN.DATA_SAIDA_ENTRADA <= :dtFin
			AND CN.SITUACAO_NFE <> 'R' AND S.GERAR = 'S' AND IFNULL(CN.ERRO_GRAV, '') <> 'S' AND CN.NUMERO_NF > 0
		ORDER BY CN.DATA_SAIDA_ENTRADA, CN.NUMERO_NF, CN.CODIGO`, { filial, dtIni, dtFin });
}

async function lerItens(codigos) {
	const porNota = new Map();
	for (const lote of lotes(codigos)) {
		const linhas = await consultar(`SELECT M.CODIGO ID_MVTO, M.CHAVE_MVTO, M.ITEM, M.PRODUTO, M.UNIDADE UNIDADE_XML, M.ITEM_UNID, M.FATOR_QTDE,
				M.QUANTIDADE, M.VALOR_UNITARIO, M.VALOR_DESCONTO, M.TOTAL, M.CFOP, M.CST, M.CST_IPI, M.ALIQ_ICMS, M.ALIQ_SUBST, M.ALIQ_VAL_IPI,
				M.CST_PIS, M.ALIQ_PIS, M.CST_COFINS, M.ALIQ_COFINS, M.OUTRAS_DESP, M.FRETE, M.SEGURO, M.CREDITAR_ICMS, M.CREDITAR_ICMSST,
				M.CREDITAR_IPI, M.CREDITAR_ICMSST_OUTRAS_DESPESAS, M.CREDITAR_IPI_OUTRAS_DESPESAS, M.CODIGO_DRAWBACK,
				M.BASE_ICMS_MONOFASICO, M.VALOR_ICMS_MONOFASICO, M.ALIQUOTA_ICMS_MONOFASICO, M.CODIGO_CREDITO_PRESUMIDO,
				M.PERCENTUAL_CREDITO_PRESUMIDO, M.VALOR_CREDITO_PRESUMIDO, M.COMPLEMENTO,
				TRIM(U.SIGLA) SIGLA, U.FATOR_QTDE FATOR_CADASTRO,
				TR.BASE_ICMS, TR.VALOR_ICMS, TR.BASE_SUBST, TR.VALOR_SUBST, TR.BASE_SUBTR, TR.BASE_IPI, TR.VALOR_IPI, TR.BASE_PIS, TR.VALOR_PIS,
				TR.BASE_COFINS, TR.VALOR_COFINS, TR.VALOR_FCP, TR.VALOR_FCPST, TR.VL_ICMS_UF_DEST, TR.VL_ICMS_UF_REM, TR.VL_FCP_UF_DEST, TR.VALOR_DIFER
			FROM ${PRI}.mvto_produtos_espelho M
			LEFT JOIN ${PUB}.unid_prod U ON U.PRODUTO = M.PRODUTO AND U.ITEM = M.ITEM_UNID
			LEFT JOIN ${PRI}.mvto_tributos_espelho TR ON TR.CHAVE_MVTO = M.CHAVE_MVTO AND TR.ITEM = M.ITEM AND TR.PROD_SERV = 'P'
			WHERE M.CHAVE_MVTO IN (:lote) AND M.TIPO <> 'ORIGEM'
			ORDER BY M.CHAVE_MVTO, M.ITEM`, { lote });
		const ids = [];
		const vistos = new Set();
		for (const l of linhas) {
			const chave = `${l.CHAVE_MVTO}|${l.ITEM}`;
			if (vistos.has(chave)) continue;
			vistos.add(chave);
			if (!porNota.has(Number(l.CHAVE_MVTO))) porNota.set(Number(l.CHAVE_MVTO), []);
			porNota.get(Number(l.CHAVE_MVTO)).push(l);
			if (l.ID_MVTO) ids.push(l.ID_MVTO);
		}
		const ibs = await lerIbsCbs('mvto_produtos_ibscbs', 'MOVIMENTO_PRODUTO_ID', ids);
		for (const itens of porNota.values()) for (const i of itens) i.IBS_CBS = ibs.get(Number(i.ID_MVTO)) || 0;
	}
	return porNota;
}

async function lerServicos(codigos) {
	const porNota = new Map();
	for (const lote of lotes(codigos)) {
		const linhas = await consultar(`SELECT M.CODIGO ID_MVTO, M.CHAVE_MVTO, M.ITEM, M.SERVICO, M.QUANTIDADE, M.VALOR_UNITARIO, M.VALOR_DESCONTO,
				M.TOTAL, M.CFOP, M.CST_PIS, M.ALIQ_PIS, M.CST_COFINS, M.ALIQ_COFINS,
				TR.BASE_ICMS, TR.VALOR_ICMS, TR.BASE_PIS, TR.VALOR_PIS, TR.BASE_COFINS, TR.VALOR_COFINS, TR.BASE_ISS, TR.VALOR_ISS
			FROM ${PRI}.mvto_servicos_espelho M
			LEFT JOIN ${PRI}.mvto_tributos_espelho TR ON TR.CHAVE_MVTO = M.CHAVE_MVTO AND TR.ITEM = M.ITEM AND TR.PROD_SERV = 'S'
			WHERE M.CHAVE_MVTO IN (:lote) ORDER BY M.CHAVE_MVTO, M.ITEM`, { lote });
		const ids = [];
		const vistos = new Set();
		for (const l of linhas) {
			const chave = `${l.CHAVE_MVTO}|${l.ITEM}`;
			if (vistos.has(chave)) continue;
			vistos.add(chave);
			if (!porNota.has(Number(l.CHAVE_MVTO))) porNota.set(Number(l.CHAVE_MVTO), []);
			porNota.get(Number(l.CHAVE_MVTO)).push(l);
			if (l.ID_MVTO) ids.push(l.ID_MVTO);
		}
		const ibs = await lerIbsCbs('mvto_servico_ibscbs', 'MOVIMENTO_SERVICO_ID', ids);
		for (const itens of porNota.values()) for (const i of itens) i.IBS_CBS = ibs.get(Number(i.ID_MVTO)) || 0;
	}
	return porNota;
}

/** IBS + CBS por movimento (tabelas do leiaute 2026+ da NF-e). Tabela ausente na base: nada. */
async function lerIbsCbs(tabela, coluna, ids) {
	const mapa = new Map();
	if (!ids.length) return mapa;
	try {
		const linhas = await consultar(`SELECT ${coluna} ID, VALOR_IBS_ESTADUAL, VALOR_IBS_MUNICIPAL, VALOR_CBS FROM ${PRI}.${tabela} WHERE ${coluna} IN (:ids)`, { ids });
		for (const l of linhas) mapa.set(Number(l.ID), (mapa.get(Number(l.ID)) || 0) + somaIbsCbs(l));
	} catch (e) {
		if (!/doesn't exist|não existe|ER_NO_SUCH_TABLE/i.test(String(e.message))) throw e;
	}
	return mapa;
}

/** Finalidade da NF3e (conta de energia, modelo 66), gravada pelo desktop ao importar o XML. Tabela ausente: nada. */
async function lerNf3e(codigos) {
	if (!codigos.length) return new Map();
	try {
		const linhas = await consultar(`SELECT ID_FATUR, FIN_DOCe FIN FROM ${PRI}.cad_nf3e WHERE ID_FATUR IN (:codigos) ORDER BY ID`, { codigos });
		return new Map(linhas.map((l) => [Number(l.ID_FATUR), l.FIN]));
	} catch (e) {
		if (!/doesn't exist|não existe|ER_NO_SUCH_TABLE/i.test(String(e.message))) throw e;
		return new Map();
	}
}

async function lerDis(codigos) {
	const porNota = new Map();
	for (const lote of lotes(codigos)) {
		const linhas = await consultar(`SELECT FATUR, PROD, ITEM, TRIM(DOCUMENTO) DOCUMENTO FROM ${PRI}.di_fatur WHERE FATUR IN (:lote) ORDER BY FATUR, ITEM`, { lote });
		for (const l of linhas) {
			if (!porNota.has(Number(l.FATUR))) porNota.set(Number(l.FATUR), []);
			porNota.get(Number(l.FATUR)).push(l);
		}
	}
	return porNota;
}

async function lerReferenciadas(codigos) {
	const porNota = new Map();
	for (const lote of lotes(codigos)) {
		const linhas = await consultar(`SELECT FR.REFERENCIADOR, FR.REFERENCIADO, B.CHAVE_NFE, B.DATA_EMISSAO, B.NUMERO_NF, B.CLI_FOR, B.CODIGO_CLI_FOR,
				T.ENT_SAI, S.ORIGEM, IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) MODELO, S.SERIE SERIE_CADASTRO
			FROM ${PRI}.fatur_refer FR
			JOIN ${PRI}.cad_nf_espelho B ON B.CODIGO = FR.REFERENCIADO
			LEFT JOIN ${PRI}.transacoes T ON T.FILIAL = B.FILIAL AND T.CODIGO = B.TRANSACAO
			LEFT JOIN ${PRI}.series S ON S.FILIAL = B.FILIAL AND S.CODIGO = B.SERIE
			WHERE FR.REFERENCIADOR IN (:lote) ORDER BY FR.REFERENCIADOR, FR.CODIGO`, { lote });
		for (const l of linhas) {
			if (!porNota.has(Number(l.REFERENCIADOR))) porNota.set(Number(l.REFERENCIADOR), []);
			porNota.get(Number(l.REFERENCIADOR)).push(l);
		}
	}
	return porNota;
}

async function lerCreditos(filial) {
	const linhas = await consultar(`SELECT ID_TRANSACAO, ID_SERIE, CFOP, CREDITAR_ICMS, CREDITAR_ICMSST, CREDITAR_IPI,
		CREDITAR_ICMSST_OUTRAS_DESPESAS, CREDITAR_IPI_OUTRAS_DESPESAS FROM ${PRI}.sped_fiscal_creditos WHERE FILIAL = :filial`, { filial });
	const mapa = new Map();
	for (const l of linhas) mapa.set(`${l.ID_TRANSACAO}|${l.ID_SERIE}|${String(l.CFOP || '').replace(/\D/g, '')}`, l);
	return mapa;
}

async function lerBeneficios() {
	const mapa = new Map();
	try {
		const linhas = await consultar(`SELECT COD_AJ, IND_BENEFICIO FROM ${PRI}.sped_ajuste_beneficio`, {});
		for (const l of linhas) mapa.set(String(l.COD_AJ || '').trim().toUpperCase(), String(l.IND_BENEFICIO ?? '').trim());
	} catch (e) {
		// tabela ainda não criada na base (como no desktop): todos os ajustes ficam com "0"
		if (!/doesn't exist|não existe|ER_NO_SUCH_TABLE/i.test(String(e.message))) throw e;
	}
	return mapa;
}

/**
 * Ressarcimento de ST do mês (C176). A base sped_efd é criada pelo desktop ao calcular a recuperação: sem ela (base
 * nova ou que nunca calculou), não há C176 e o motor segue sem ele.
 */
async function lerRecuperacao(filial, ano, mes) {
	try {
		return await consultarRecuperacao(filial, ano, mes);
	} catch (e) {
		if (!/doesn't exist|Unknown database|ER_NO_SUCH_TABLE|ER_BAD_DB_ERROR/i.test(String(e.message))) throw e;
		return [];
	}
}

async function consultarRecuperacao(filial, ano, mes) {
	return consultar(`SELECT R.CHAVE_MVTO_SAI, R.ITEM_SAI, R.CHAVE_MVTO_ENT, R.ITEM_ENT, R.PRODUTO, R.QTDE_UTILIZADA, R.QTDE_ULT_E,
			R.VL_UNIT_LIMITE_BC_ICMS_ULT_E, R.VL_UNIT_ICMS_ULT_E, R.ALIQ_ST_ULT_E, R.VL_UNIT_RES, R.VL_UNIT_BC_ST, R.DATA_EMISSAO_ULT_E,
			E.NUMERO_NF NUM_ULT_E, E.CHAVE_NFE CHAVE_ULT_E, E.CLI_FOR CLI_FOR_ULT_E, E.CODIGO_CLI_FOR COD_CLI_FOR_ULT_E,
			IFNULL(NULLIF(TRIM(SE.MOD_SINTEGRA), ''), SE.MODELO) MODELO_ULT_E, SE.SERIE SERIE_ULT_E,
			ME.VALOR_UNITARIO VL_UNIT_ULT_E, ME.ALIQ_ICMS ALIQ_ICMS_ULT_E, ME.QUANTIDADE QTD_ITEM_ULT_E, TE.BASE_ICMS BASE_ICMS_ULT_E
		FROM ${SPED}.recuperacao_mvto R
		LEFT JOIN ${PRI}.cad_nf_espelho E ON E.CODIGO = R.CHAVE_MVTO_ENT
		LEFT JOIN ${PRI}.series SE ON SE.FILIAL = E.FILIAL AND SE.CODIGO = E.SERIE
		LEFT JOIN ${PRI}.mvto_produtos_espelho ME ON ME.CHAVE_MVTO = R.CHAVE_MVTO_ENT AND ME.ITEM = R.ITEM_ENT AND ME.TIPO <> 'ORIGEM'
		LEFT JOIN ${PRI}.mvto_tributos_espelho TE ON TE.CHAVE_MVTO = R.CHAVE_MVTO_ENT AND TE.ITEM = R.ITEM_ENT AND TE.PROD_SERV = 'P'
		WHERE R.FILIAL = :filial AND R.ANO = :ano AND R.MES = :mes
		GROUP BY R.ID ORDER BY R.CHAVE_MVTO_SAI, R.ITEM_SAI, R.ID`, { filial, ano, mes });
}

async function lerCtes(filial, dtIni, dtFin) {
	const ctes = await consultar(`SELECT CT.ID_CTE, CT.LIG_ID_TRANSACAO, CT.LIG_ID_SERIE, CT.DATA_EMISSAO, CT.DATA_SAIDA_ENTRADA, CT.NUMERO_CTE,
			CT.CHAVE_CTE, CT.SITUACAO_CTE, CT.CANCELADA, CT.CFOP, CT.TIPO_CTE, CT.COD_MUN_INI, CT.COD_MUN_FIM, CT.LIG_ID_TOMADOR,
			CT.TOTAL_PRESTACAO_SERVICO, CT.VALOR_BC_ICMS, CT.VALOR_ICMS, CT.ALIQ_ICMS, CT.PERC_REDUCAO_BC, CT.COD_CST, CT.MODALIDADE_FRETE,
			CT.VALOR_PIS, CT.VALOR_COFINS, IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) MODELO, S.SERIE SERIE_CADASTRO
		FROM ${PRI}.cad_cte_espelho CT
		JOIN ${PRI}.series S ON S.CODIGO = CT.LIG_ID_SERIE AND S.FILIAL = CT.LIG_ID_FILIAL
		WHERE CT.LIG_ID_FILIAL = :filial AND CT.DATA_SAIDA_ENTRADA >= :dtIni AND CT.DATA_SAIDA_ENTRADA <= :dtFin
			AND CT.SITUACAO_CTE <> 'R' AND S.GERAR = 'S' AND CT.NUMERO_CTE > 0
		ORDER BY CT.DATA_SAIDA_ENTRADA, CT.NUMERO_CTE`, { filial, dtIni, dtFin });
	const ibs = await lerIbsCbs('cte_ibscbs', 'CTE_ID', ctes.map((c) => c.ID_CTE));
	for (const c of ctes) c.IBS_CBS = ibs.get(Number(c.ID_CTE)) || 0;
	return ctes;
}

/**
 * Tudo o que os blocos C e D precisam do período. ctx = { filial, dtIni, dtFin ('AAAA-MM-DD') }.
 */
async function ler(ctx) {
	const { filial, dtIni, dtFin } = ctx;
	const [ano, mes] = dtIni.split('-').map(Number);
	const empresa = await lerEmpresaFiscal(filial);
	const notas = await lerNotas(filial, dtIni, dtFin);
	const codigos = notas.map((x) => Number(x.CODIGO));
	const itens = await lerItens(codigos);
	const servicos = await lerServicos(codigos);
	const dis = await lerDis(codigos);
	const referenciadas = await lerReferenciadas(codigos);
	const nf3e = await lerNf3e(notas.filter((x) => String(x.MODELO).trim() === '66').map((x) => Number(x.CODIGO)));
	for (const nota of notas) {
		nota.FIN_DOCE = nf3e.get(Number(nota.CODIGO));
		nota.itens = itens.get(Number(nota.CODIGO)) || [];
		nota.servicos = servicos.get(Number(nota.CODIGO)) || [];
		nota.dis = dis.get(Number(nota.CODIGO)) || [];
		nota.referenciadas = referenciadas.get(Number(nota.CODIGO)) || [];
	}
	// Regras do estado: a devolução confere o CFOP da venda referenciada
	const regras = ctx.opcoes && ctx.opcoes.ttd478 ? await regrasUf.ler(String(empresa.ESTADO || '').trim().toUpperCase(), dtIni, dtFin) : [];
	if (regras.length) {
		const cfopsRegra = new Set(regras.filter((r) => r.OPERACAO === 'DEVOLUCAO').map((r) => r.CFOP));
		const refs = notas.filter((x) => x.itens.some((i) => cfopsRegra.has(String(i.CFOP || '').replace(/\D/g, '')))).flatMap((x) => x.referenciadas);
		const cfops = await regrasUf.cfopsDasNotas([...new Set(refs.map((r) => Number(r.REFERENCIADO)))]);
		for (const r of refs) r.CFOPS = cfops.get(Number(r.REFERENCIADO));
	}
	const comC176 = !ctx.opcoes || ctx.opcoes.gerarC176 !== false;
	const st = comC176 ? await ressarcimentoSt.ler(filial, ano, mes) : null;
	return {
		empresa,
		notas,
		ctes: await lerCtes(filial, dtIni, dtFin),
		creditos: await lerCreditos(filial),
		beneficios: await lerBeneficios(),
		regrasUf: regras,
		icmsRs: String((empresa || {}).ESTADO || '').trim().toUpperCase() === 'RS' ? await icmsRs.ler(filial, dtIni, dtFin) : null,
		// Um só sistema calcula por empresa: com o SAX Web, o cálculo do desktop não é lido
		ressarcimentoSt: st,
		recuperacao: comC176 && !st ? await lerRecuperacao(filial, ano, mes) : [],
	};
}

module.exports = { ler, lerEmpresaFiscal, lerNotas, lerItens, lerServicos, lerDis, lerCreditos, lerBeneficios, lerRecuperacao, lerCtes, somaIbsCbs };
