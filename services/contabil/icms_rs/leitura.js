const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const espelho = require('../../sped_fiscal/espelho');
const { n } = require('./regras');

/* Importação e antecipação do RS: leitura das notas de entrada (pelo espelho fiscal, o mesmo que vai no SPED). */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const dataSql = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
const UF_NOTA = "UPPER(COALESCE(NULLIF(TRIM(nf.ESTADO_CLI_FOR), ''), IF(nf.CLI_FOR = 'C', cl.ESTADO, f.ESTADO)))";
const PARTICIPANTE = "TRIM(IF(nf.CLI_FOR = 'C', cl.NOME, COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)))";
/** Junções do participante e da série da nota "nf". */
const JUNCOES_NOTA = () => `LEFT JOIN ${PRI()}.series s ON s.FILIAL = nf.FILIAL AND s.CODIGO = nf.SERIE
	LEFT JOIN ${PUB()}.cad_forn f ON nf.CLI_FOR = 'F' AND f.CODIGO = nf.CODIGO_CLI_FOR
	LEFT JOIN ${PUB()}.cad_clie cl ON nf.CLI_FOR = 'C' AND cl.CODIGO = nf.CODIGO_CLI_FOR`;

/**
 * Notas de entrada válidas de empresa do RS, cada uma com os itens do espelho. filtro = { ids } ou { filial, inicio, fim }.
 */
async function lerNotas({ ids, filial, inicio, fim }, transaction) {
	if (ids && !ids.length) return [];
	const notas = await b.consultar(`SELECT nf.CODIGO codigo, nf.FILIAL filial, nf.NUMERO_NF numero, s.SERIE serie, nf.CHAVE_NFE chave, ${dataSql('nf.DATA_EMISSAO')} emissao, ${dataSql('nf.DATA_SAIDA_ENTRADA')} entrada,
			nf.TOTAL_NF total, ${UF_NOTA} uf, ${PARTICIPANTE} participante, e.ESTADO uf_empresa,
			(SELECT ${dataSql('MIN(d.DATA_DESEMBAR)')} FROM ${PRI()}.di_fatur d WHERE d.FATUR = nf.CODIGO AND d.DATA_DESEMBAR > '1990-01-01') desembaraco,
			(SELECT GROUP_CONCAT(l.TIPO) FROM ${PRI()}.sped_icms_rs l WHERE l.ID_NOTA = nf.CODIGO) lancados
		FROM ${PRI()}.cad_nf_espelho nf
		JOIN ${PRI()}.empresas e ON e.FILIAL = nf.FILIAL
		JOIN ${PRI()}.transacoes t ON t.FILIAL = nf.FILIAL AND t.CODIGO = nf.TRANSACAO
		${JUNCOES_NOTA()}
		WHERE ${ids ? 'nf.CODIGO IN (:ids)' : 'nf.FILIAL = :filial AND nf.DATA_SAIDA_ENTRADA >= :inicio AND nf.DATA_SAIDA_ENTRADA <= :fim'}
			AND t.ENT_SAI = 'E' AND s.GERAR = 'S' AND IFNULL(nf.CANCELADA, 'N') <> 'S' AND IFNULL(nf.SITUACAO_NFE, '') NOT IN ('C', 'D', 'R', 'N') AND nf.NUMERO_NF > 0
		ORDER BY nf.DATA_SAIDA_ENTRADA, nf.NUMERO_NF, nf.CODIGO`, { ids, filial, inicio, fim }, transaction);
	const itens = await espelho.lerItens(notas.map((x) => n(x.codigo)));
	return notas.map((x) => ({ ...x, codigo: n(x.codigo), filial: n(x.filial), numero: n(x.numero), total: n(x.total), lancados: String(x.lancados || '').split(',').filter(Boolean), itens: itens.get(n(x.codigo)) || [] }));
}

/** Meses com o SPED Fiscal já transmitido: Set de 'AAAA-MM'. */
async function transmitidos(filial, transaction) {
	const linhas = await b.consultar(`SELECT ANO ano, MES mes FROM ${PRI()}.sped_geracao WHERE FILIAL = :filial AND SITUACAO = 'T'`, { filial }, transaction);
	return new Set(linhas.map((l) => `${l.ano}-${String(l.mes).padStart(2, '0')}`));
}

module.exports = { PRI, PUB, dataSql, UF_NOTA, PARTICIPANTE, JUNCOES_NOTA, lerNotas, transmitidos };
