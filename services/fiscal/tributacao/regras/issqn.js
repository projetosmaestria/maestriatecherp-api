const banco = require('../banco');
const { num } = require('../numero');

/*
 * Regra de ISSQN (tabela `regras_issqn`), como a RegraISSQN do desktop (uFuncoesRegrasImpostos.pas:564;
 * levantamento 01_regras.md, seção 4, e 04_servicos_ibscbs.md, seção 2.1).
 *
 * Emitente = a empresa, com o regime de serviço (empresas.REGIME_TRIBUT_SERVICO), como o desktop; destino = o do
 * cabeçalho. O município é o IBGE do destino, ou o município de incidência informado no item (D10: campo próprio).
 *
 * Diferenças do desktop (erros corrigidos):
 * - Regra específica por grupo de serviços (SUBAPLIC_SERV = 'G', itens com TIPO 'G' = cad_serv.GRUPO): o desktop não
 *   tinha esse ramo e a regra nunca era encontrada. Cada ramo fica amarrado à sua subaplicação (S = serviço,
 *   G = grupo, F = filial); no desktop um item de filial valia para regra marcada "por serviço" e vice-versa.
 * - Prioridade da subaplicação explícita: serviço (1), grupo (2), filial (3). No desktop a filial ficava sem
 *   prioridade (NULL), que no MySQL ordena antes de 1: a regra da filial vencia a regra do serviço.
 * - Tipo da transação: o real (o desktop passava sempre 'V', D11).
 * - Regime de serviço da empresa vazio: vale o regime da empresa (o desktop não achava regra, porque REGIME_EMIT
 *   não aceita "*").
 * Mantido: cidade específica antes da geral — no desktop o `APLICACAO_CIDADE Desc` já fazia isso, porque a coluna é
 * ENUM('GERAL','ESPECIFICA') e o MySQL ordena ENUM pela posição (ESPECIFICA = 2).
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim().toUpperCase();

/** Valores quando nenhuma regra é encontrada (uFuncoesRegrasImpostos.pas:635-641). */
function semRegra() {
	return {
		regraId: 0,
		aliquota: 0,
		reter: false,
		responsavelRetencao: 'P',
		itemListaServico: 0,
		tributacaoMunicipioId: 0,
		situacaoIssLondrina: 'TP',
		aplicacaoCidade: '',
		municipioIbge: '',
		codigoServicoMunicipio: '',
		codigoBeneficioMunicipio: '',
	};
}

const PRIOR_SERV = { E: 1, G: 2 };
const SUBPRIOR_SERV = { S: 1, G: 2, F: 3 };
const prior = (tabela, v, outro) => tabela[texto(v)] || outro;
const especifico = (v) => (texto(v) === '*' || texto(v) === '' ? 1 : 0);

/**
 * Escolhe a regra entre as candidatas. Pura.
 * Ordem: aplicação (específica, geral), subaplicação da específica (serviço, grupo, filial), depois os campos do
 * cabeçalho com o valor informado antes do "*" e, por fim, a cidade específica antes da geral.
 */
function escolher(linhas) {
	if (!linhas || !linhas.length) return null;
	const chaves = [
		(l) => prior(PRIOR_SERV, l.APLIC_SERV, 3),
		(l) => (texto(l.APLIC_SERV) === 'E' ? prior(SUBPRIOR_SERV, l.SUBAPLIC_SERV, 4) : 0),
		(l) => especifico(l.TIPO_TRANS), (l) => especifico(l.UF_EMIT), (l) => especifico(l.REGIME_EMIT),
		(l) => especifico(l.SUFR_EMIT), (l) => especifico(l.ATIV_EMIT), (l) => especifico(l.UF_DEST),
		(l) => especifico(l.CONSUM_FINAL), (l) => especifico(l.CONTRIB), (l) => especifico(l.SUFR_DEST),
		(l) => especifico(l.ATIV_DEST),
		(l) => (texto(l.APLICACAO_CIDADE) === 'ESPECIFICA' ? 0 : 1),
		(l) => Number(l.CODIGO) || 0,
	];
	return [...linhas].sort((a, b) => {
		for (const chave of chaves) {
			const d = chave(a) - chave(b);
			if (d !== 0) return d;
		}
		return 0;
	})[0];
}

function resultado(linha, municipioIbge) {
	if (!linha) return { ...semRegra(), municipioIbge };
	const especifica = texto(linha.APLICACAO_CIDADE) === 'ESPECIFICA';
	return {
		regraId: Number(linha.CODIGO) || 0,
		aliquota: num(linha.ALIQ_ISSQN),
		reter: texto(linha.RETER_ISSQN) === 'S',
		responsavelRetencao: texto(linha.RESP_RETENCAO_ISS) === 'T' ? 'T' : 'P',
		itemListaServico: Number(linha.ITEM_LISTA_SERVICO) || 0,
		tributacaoMunicipioId: Number(linha.TRIBUTACAO_MUNICIPIO_ID) || 0,
		situacaoIssLondrina: texto(linha.SITUACAO_ISS_LONDRINA) || 'TP',
		aplicacaoCidade: especifica ? 'ESPECIFICA' : 'GERAL',
		municipioIbge,
		// códigos do município só existem na regra por cidade (cidades_regra_issqn)
		codigoServicoMunicipio: especifica ? String(linha.CODIGO_SERVICO_MUNICIPIO || '') : '',
		codigoBeneficioMunicipio: especifica ? String(linha.CODIGO_BENEFICIO_MUNICIPIO || '') : '',
	};
}

/** Entrada normalizada. Pura. */
function entrada(ctx, item, servico) {
	const empresa = ctx.empresa || {};
	const destino = ctx.destino || {};
	const municipio = item.municipioIncidencia || item.municipioIbge || destino.ibge || '';
	return {
		tipoTrans: texto(ctx.transacao && ctx.transacao.tipo) || 'V',
		ufEmit: texto(empresa.uf),
		regimeEmit: texto(empresa.regimeServico) || texto(empresa.regime) || 'N',
		suframaEmit: texto(empresa.suframa) ? 'S' : 'N',
		ativEmit: texto(empresa.atividade) || 'U',
		ufDest: texto(destino.uf),
		contribuinte: texto(destino.contribuinte) || 'N',
		consumidorFinal: texto(ctx.consumidorFinal) || 'N',
		suframaDest: texto(destino.suframa) ? 'S' : 'N',
		ativDest: texto(destino.atividade) || 'U',
		filial: Number(ctx.empresaId) || 0,
		servico: servico.codigo,
		grupoServico: servico.grupo,
		municipioIbge: String(Number(municipio) || ''),
	};
}

function montarConsulta(e) {
	const PUB = banco.PUB();
	const itens = `${PUB}.itens_regra_issqn`;
	const sql = `SELECT R.*, C.CODIGO_SERVICO_MUNICIPIO, C.CODIGO_BENEFICIO_MUNICIPIO
		FROM ${PUB}.regras_issqn R
		LEFT JOIN ${PUB}.cidades_regra_issqn C ON R.APLICACAO_CIDADE = 'ESPECIFICA' AND C.REGRA_ISSQN_ID = R.CODIGO AND C.CODIGO_IBGE = :ibge
		WHERE R.TIPO_TRANS IN ('*', :trans) AND R.UF_EMIT IN ('*', :ufEmit) AND R.REGIME_EMIT IN ('*', :regimeEmit)
		AND R.SUFR_EMIT IN ('*', :suframaEmit) AND R.ATIV_EMIT IN ('*', :ativEmit) AND R.UF_DEST IN ('*', :ufDest)
		AND R.CONTRIB IN ('*', :contribuinte) AND R.CONSUM_FINAL IN ('*', :consumidor) AND R.SUFR_DEST IN ('*', :suframaDest)
		AND R.ATIV_DEST IN ('*', :ativDest)
		AND (R.APLIC_SERV = 'G'
			OR (R.APLIC_SERV = 'E' AND R.SUBAPLIC_SERV = 'S' AND R.CODIGO IN (SELECT REGRA FROM ${itens} WHERE TIPO = 'S' AND COD_ITEM = :servico))
			OR (R.APLIC_SERV = 'E' AND R.SUBAPLIC_SERV = 'G' AND :grupoServico > 0 AND R.CODIGO IN (SELECT REGRA FROM ${itens} WHERE TIPO = 'G' AND COD_ITEM = :grupoServico))
			OR (R.APLIC_SERV = 'E' AND R.SUBAPLIC_SERV = 'F' AND R.CODIGO IN (SELECT REGRA FROM ${itens} WHERE TIPO = 'F' AND COD_ITEM = :filial)))
		AND (R.APLICACAO_CIDADE = 'GERAL' OR R.APLICACAO_CIDADE IS NULL OR C.ID IS NOT NULL)`;
	return {
		sql,
		replacements: {
			trans: e.tipoTrans, ufEmit: e.ufEmit, regimeEmit: e.regimeEmit, suframaEmit: e.suframaEmit, ativEmit: e.ativEmit,
			ufDest: e.ufDest, contribuinte: e.contribuinte, consumidor: e.consumidorFinal, suframaDest: e.suframaDest,
			ativDest: e.ativDest, servico: e.servico, grupoServico: e.grupoServico, filial: e.filial, ibge: e.municipioIbge,
		},
	};
}

/** Código e grupo do serviço (`item.servico` = código ou `{ codigo, grupo }`). */
async function dadosServico(servico, transaction) {
	if (servico && typeof servico === 'object') {
		const codigo = Number(servico.codigo) || 0;
		if (servico.grupo !== undefined && servico.grupo !== null) return { codigo, grupo: Number(servico.grupo) || 0 };
		return dadosServico(codigo, transaction);
	}
	const codigo = Number(servico) || 0;
	if (!codigo) return { codigo: 0, grupo: 0 };
	const linha = await banco.primeira(`SELECT GRUPO FROM ${banco.PUB()}.cad_serv WHERE CODIGO = :codigo`, { codigo }, transaction);
	return { codigo, grupo: linha ? Number(linha.GRUPO) || 0 : 0 };
}

/**
 * Busca a regra de ISSQN do serviço.
 * @param {object} ctx cabeçalho (contexto.montarCabecalho)
 * @param {object} item `{ servico, municipioIncidencia? }` (`servico` = código ou `{ codigo, grupo }`;
 *   `municipioIncidencia` = IBGE do município de incidência do ISS, quando diferente do destino)
 * @param {object} [opts] `{ transaction }`
 */
async function buscar(ctx, item, { transaction = null } = {}) {
	if (!item || item.servico === undefined || item.servico === null) return semRegra();
	const servico = await dadosServico(item.servico, transaction);
	const e = entrada(ctx, item, servico);
	const { sql, replacements } = montarConsulta(e);
	const linhas = await banco.consultar(sql, replacements, transaction);
	return resultado(escolher(linhas), e.municipioIbge);
}

/**
 * Percentual do valor do serviço que forma a base do ISS para o cliente no município (cidades_cliente, banco
 * principal; NF.pas TotalizaServ). Sem cadastro: 0 (base = valor cheio). Fica aqui por ser leitura de cadastro do
 * ISS; quem decide se vale (município de incidência informado, D7) é o cálculo.
 * @returns {Promise<{ percentualServico: number, percentualMaterial: number }>}
 */
async function percentualServico(clienteId, municipioIbge, { transaction = null } = {}) {
	const vazio = { percentualServico: 0, percentualMaterial: 0 };
	if (!(Number(clienteId) > 0) || !(Number(municipioIbge) > 0)) return vazio;
	const linha = await banco.primeira(
		`SELECT PERC_SERVICO, PERC_MATERIAL FROM ${banco.PRI()}.cidades_cliente WHERE ID_CLIENTE = :cliente AND CODIGO_IBGE = :ibge ORDER BY ID LIMIT 1`,
		{ cliente: Number(clienteId), ibge: Number(municipioIbge) }, transaction);
	return linha ? { percentualServico: num(linha.PERC_SERVICO), percentualMaterial: num(linha.PERC_MATERIAL) } : vazio;
}

module.exports = { buscar, escolher, resultado, entrada, montarConsulta, semRegra, percentualServico };
