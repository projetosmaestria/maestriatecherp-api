const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Vigência dos contratos de venda (cad_orca TIPO 4) na listagem: colunas extras do SELECT, situação da vigência por
 * linha ("vence em N dias" / "vencido") e os filtros prontos de vencimento.
 *
 * Regra do aviso de vencimento do desktop (_Shared/Funcoes.pas AvisarVencimentoContrato:5345): FIM_VIGENCIA entre hoje
 * e hoje + PRAZO_AVISO_VENCIMENTO_CONTRATO (parâmetro do sistema), ou já vencido, sem data vazia e sem renovação
 * (STATUS_RENOVACAO_CONTRATO <> RENOVADO/NAORENOVAR). O desktop também tirava os aprovados (AI) porque lá o contrato
 * ativo fica EA; no SAX Web o contrato convertido em pedido (AI/AP/FP) continua ativo e entra no aviso.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const PRAZO_PADRAO = 30;
const ENCERRADAS = ['RE', 'CA', 'FI', 'BM'];

const prazoSql = () => `COALESCE((SELECT NULLIF(px.PRAZO_AVISO_VENCIMENTO_CONTRATO, 0) FROM ${P()}_principal.parametros px LIMIT 1), ${PRAZO_PADRAO})`;
const ativo = (a) => `${a}.SITUACAO NOT IN ('${ENCERRADAS.join("', '")}') AND COALESCE(${a}.STATUS_RENOVACAO_CONTRATO, 'NOVO') NOT IN ('RENOVADO', 'NAORENOVAR')`;

/** Condição SQL dos filtros prontos: vencendo (no prazo de aviso), vencidos ou vigentes hoje. */
function condicao(tipo, a = 'c') {
	const comFim = `${a}.FIM_VIGENCIA > '1900-01-01'`;
	if (tipo === 'vencendo') return `(${comFim} AND ${a}.FIM_VIGENCIA BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL ${prazoSql()} DAY) AND ${ativo(a)})`;
	if (tipo === 'vencidos') return `(${comFim} AND ${a}.FIM_VIGENCIA < CURDATE() AND ${ativo(a)})`;
	return `(${a}.INICIO_VIGENCIA > '1900-01-01' AND ${a}.INICIO_VIGENCIA <= CURDATE() AND ${comFim} AND ${a}.FIM_VIGENCIA >= CURDATE() AND ${ativo(a)})`;
}

// Tabelas do SAX Web que podem não existir num banco sem o script (scripts_banco/script_contratos.sql)
const cacheTabelas = bancoEmpresa.porEmpresa(() => ({}));
async function existeTabela(tabela) {
	const cache = cacheTabelas();
	if (cache[tabela] === undefined) {
		const [t] = await consultar(`SELECT 1 ok FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela`,
			{ banco: `${P()}_principal`, tabela });
		cache[tabela] = !!t;
	}
	return cache[tabela];
}

/** Colunas extras da listagem de contratos (começa com vírgula). */
async function selectListagem(a = 'c') {
	const pri = `${P()}_principal`;
	const pub = `${P()}_publico`;
	const assinatura = (await existeTabela('contrato_assinatura'))
		? `(SELECT x.SITUACAO FROM ${pri}.contrato_assinatura x WHERE x.CONTRATO_ID = ${a}.CODIGO ORDER BY x.ID DESC LIMIT 1)`
		: 'NULL';
	return `,
		IF(${a}.INICIO_VIGENCIA > '1900-01-01', DATE_FORMAT(${a}.INICIO_VIGENCIA, '%Y-%m-%d'), NULL) AS inicio_vigencia,
		IF(${a}.FIM_VIGENCIA > '1900-01-01', DATE_FORMAT(${a}.FIM_VIGENCIA, '%Y-%m-%d'), NULL) AS fim_vigencia,
		${a}.FORMA_PAGTO_CONTRATO AS periodicidade,
		NULLIF(${a}.CLIENTE_FINANC, 0) AS cliente_financeiro_codigo,
		(SELECT TRIM(f.NOME) FROM ${pub}.cad_clie f WHERE f.CODIGO = ${a}.CLIENTE_FINANC AND ${a}.CLIENTE_FINANC > 0) AS cliente_financeiro_nome,
		NULLIF(${a}.CODIGO_RESPONSAVEL_FINANCEIRO, 0) AS responsavel_codigo,
		(SELECT TRIM(rf.NOME) FROM ${pub}.cad_clie rf WHERE rf.CODIGO = ${a}.CODIGO_RESPONSAVEL_FINANCEIRO) AS responsavel_nome,
		NULLIF(${a}.CODIGO_ORCAMENTO_PAI, 0) AS contrato_pai,
		(SELECT COUNT(*) FROM ${pri}.cad_orca ad WHERE ad.CODIGO_ORCAMENTO_PAI = ${a}.CODIGO) AS adendos,
		NULLIF(${a}.ASSINATURA_ORIGEM_ID, 0) AS renovado_de,
		(SELECT MAX(rn.CODIGO) FROM ${pri}.cad_orca rn WHERE rn.ASSINATURA_ORIGEM_ID = ${a}.CODIGO AND rn.TIPO = '4') AS renovado_para,
		${a}.STATUS_RENOVACAO_CONTRATO AS renovacao,
		IF(${a}.ULTIMO_REAJUSTE > '1900-01-01', DATE_FORMAT(${a}.ULTIMO_REAJUSTE, '%Y-%m-%d'), NULL) AS ultimo_reajuste,
		(SELECT COUNT(*) FROM ${pri}.par_orca pt JOIN ${P()}_financeiro.ct_receb tt ON tt.PARCELA_ID = pt.CODIGO WHERE pt.ORCAMENTO = ${a}.CODIGO) AS titulos,
		${assinatura} AS assinatura_situacao,
		${prazoSql()} AS prazo_aviso`;
}

function dias(de, ate) {
	return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);
}

/** Situação da vigência de uma linha: { dias_para_vencer, vigencia_situacao: vigente|vencendo|vencido|futuro|encerrado|null }. */
function linha(l, hoje) {
	const n = (v) => (v === null || v === undefined ? null : Number(v));
	const base = {
		adendos: Number(l.adendos) || 0, titulos: Number(l.titulos) || 0, prazo_aviso: Number(l.prazo_aviso) || PRAZO_PADRAO,
		cliente_financeiro_codigo: n(l.cliente_financeiro_codigo), responsavel_codigo: n(l.responsavel_codigo),
		contrato_pai: n(l.contrato_pai), renovado_de: n(l.renovado_de), renovado_para: n(l.renovado_para),
	};
	if (!l.fim_vigencia) return { ...base, dias_para_vencer: null, vigencia_situacao: null };
	const faltam = dias(hoje, l.fim_vigencia);
	let situacao = 'vigente';
	if (ENCERRADAS.includes(l.situacao) || ['RENOVADO', 'NAORENOVAR'].includes(l.renovacao)) situacao = 'encerrado';
	else if (faltam < 0) situacao = 'vencido';
	else if (faltam <= base.prazo_aviso) situacao = 'vencendo';
	else if (l.inicio_vigencia && l.inicio_vigencia > hoje) situacao = 'futuro';
	return { ...base, dias_para_vencer: faltam, vigencia_situacao: situacao };
}

module.exports = { condicao, selectListagem, linha, existeTabela, prazoSql, ENCERRADAS };
