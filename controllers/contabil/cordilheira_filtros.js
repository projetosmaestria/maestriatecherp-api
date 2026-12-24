const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > Exportação > Cordilheira (uma linha por lote de exportação).
 * A listagem usa principal.contabil_lote_exportacao com o apelido "x", a empresa ("e"), o arquivo guardado ("a"), quem
 * gerou ("u") e quem encerrou ("ue"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const SITUACOES = { A: 'Aberto', E: 'Encerrado' };
const MVTO = (o) => `(SELECT ${o} FROM contabil_lote_mvto m WHERE m.LOTE_EXPORTACAO = x.ID_LOTE)`;
// Arquivo com a mesma data de geração do lote = gerado no SAX Web; diferente (ou sem arquivo) = gerado ou refeito no desktop
const WEB = 'a.ID_LOTE IS NOT NULL AND a.DATA_GERACAO = x.DATA_GERACAO';
const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	DA_WEB: `IF(${WEB}, 'S', 'N')`,
	QTD: `IF(${WEB}, x.QTD_LANCAMENTOS, ${MVTO('COUNT(*)')})`,
	TOTAL: `IF(${WEB}, x.VALOR_TOTAL, ${MVTO('COALESCE(SUM(m.VALOR), 0)')})`,
	ALTERADOS: `(SELECT COUNT(*) FROM contabil_lote_exportacao_envio v LEFT JOIN contabil_lote_mvto m ON m.ID_MVTO = v.ID_MVTO
		WHERE v.ID_LOTE = x.ID_LOTE AND COALESCE(m.LOTE_EXPORTACAO, 0) <> v.ID_LOTE)`,
};

function campos() {
	return {
		lote: { rotulo: 'Número do lote', grupo: 'Lote', tipo: 'numero', sql: 'x.ID_LOTE' },
		filial: { rotulo: 'Empresa', grupo: 'Lote', tipo: 'lista', sql: 'x.LIG_ID_FILIAL' },
		arquivo: { rotulo: 'Nome do arquivo', grupo: 'Lote', tipo: 'texto', sql: "COALESCE(x.ARQUIVO_GERADO, '')" },
		situacao: { rotulo: 'Situação', grupo: 'Lote', tipo: 'lista', valorTexto: true, sql: 'x.STATUS' },
		tem_arquivo: { rotulo: 'Arquivo guardado para baixar', grupo: 'Lote', tipo: 'sn', sql: SQL.DA_WEB },
		data_inicial: { rotulo: 'Início do período', grupo: 'Datas', tipo: 'data', sql: 'x.DATA_INICIAL' },
		data_final: { rotulo: 'Fim do período', grupo: 'Datas', tipo: 'data', sql: 'x.DATA_FINAL' },
		data_geracao: { rotulo: 'Data da geração', grupo: 'Datas', tipo: 'data', sql: 'DATE(x.DATA_GERACAO)' },
		data_encerramento: { rotulo: 'Data do encerramento', grupo: 'Datas', tipo: 'data', sql: 'DATE(x.DATA_ENCERRAMENTO)' },
		qtd_lancamentos: { rotulo: 'Quantidade de lançamentos', grupo: 'Lançamentos', tipo: 'numero', sql: SQL.QTD },
		total: { rotulo: 'Total', grupo: 'Lançamentos', tipo: 'numero', sql: SQL.TOTAL },
		alterados_depois: { rotulo: 'Lançamentos alterados depois do envio', grupo: 'Lançamentos', tipo: 'numero', sql: SQL.ALTERADOS },
		responsavel: { rotulo: 'Quem gerou', grupo: 'Pessoas', tipo: 'texto', sql: "TRIM(COALESCE(u.NOME, ''))" },
		encerrado_por: { rotulo: 'Quem encerrou', grupo: 'Pessoas', tipo: 'texto', sql: "TRIM(COALESCE(ue.NOME, ''))" },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): lote, periodo, situacao, contagem e alterados. */
function colunas() {
	return {
		lote: { rotulo: 'Lote', grupo: 'Lote', tipo: 'lote', fixa: true, padrao: true, dado: 'lote', ordem: 'lote' },
		periodo: { rotulo: 'Período', grupo: 'Datas', tipo: 'periodo', padrao: true, dado: 'data_inicial', ordem: 'periodo' },
		empresa: { rotulo: 'Empresa', grupo: 'Lote', tipo: 'texto', padrao: true, dado: 'empresa_texto', ordem: 'empresa' },
		qtd_lancamentos: { rotulo: 'Lançamentos', grupo: 'Lançamentos', tipo: 'contagem', padrao: true, dado: 'qtd_lancamentos', ordem: 'qtd_lancamentos' },
		total: { rotulo: 'Total', grupo: 'Lançamentos', tipo: 'moeda', padrao: true, dado: 'total', ordem: 'total' },
		situacao: { rotulo: 'Situação', grupo: 'Lote', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		data_geracao: { rotulo: 'Gerado em', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_geracao', ordem: 'data_geracao' },
		responsavel: { rotulo: 'Gerado por', grupo: 'Pessoas', tipo: 'texto', dado: 'responsavel', ordem: 'responsavel' },
		arquivo: { rotulo: 'Arquivo', grupo: 'Lote', tipo: 'texto', dado: 'arquivo', ordem: 'arquivo' },
		alterados_depois: { rotulo: 'Alterados depois', grupo: 'Lançamentos', tipo: 'contagem', dado: 'alterados_depois', ordem: 'alterados_depois' },
		data_encerramento: { rotulo: 'Encerrado em', grupo: 'Datas', tipo: 'data', dado: 'data_encerramento', ordem: 'data_encerramento' },
		encerrado_por: { rotulo: 'Encerrado por', grupo: 'Pessoas', tipo: 'texto', dado: 'encerrado_por', ordem: 'encerrado_por' },
	};
}

const ATALHOS = [
	{ nome: 'Abertos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Com lançamentos alterados depois', definicao: { op: 'E', itens: [{ campo: 'alterados_depois', operador: 'maior', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /contabil_cordilheira/filtros: campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req) {
	const opcoes = { filial: await competenciaFiltros.empresas(req), situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })) };
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { SQL, SITUACOES, campos, colunas, permitido, catalogo, ATALHOS };
