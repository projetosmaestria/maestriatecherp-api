const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');
const { CATEGORIAS, VALIDADES, LADOS, DIAS_AVISO, hojeSP } = require('../../services/contabil/contador_documento/regras');

/*
 * Filtro avançado e colunas da grid dos Documentos com o contador. A listagem (services/contabil/contador_documento/consulta.js)
 * usa principal.contador_documento com o apelido "d", a empresa ("e") e quem enviou ("u"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const ARQUIVOS = () => `${bancoEmpresa.banco('principal')}.contador_arquivo`;
const SQL = {
	SITUACAO: (hoje = hojeSP()) => `CASE WHEN d.VALIDADE IS NULL THEN 'SEM_VALIDADE' WHEN d.VALIDADE < '${hoje}' THEN 'VENCIDO' WHEN d.VALIDADE <= DATE_ADD('${hoje}', INTERVAL ${DIAS_AVISO} DAY) THEN 'A_VENCER' ELSE 'VIGENTE' END`,
	CATEGORIA: `CASE d.CATEGORIA ${Object.entries(CATEGORIAS).map(([c, nome]) => `WHEN '${c}' THEN '${nome}'`).join(' ')} END`,
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	QTD_ARQUIVOS: () => `(SELECT COUNT(*) FROM ${ARQUIVOS()} a WHERE a.DOCUMENTO_ID = d.ID)`,
	NOMES_ARQUIVOS: () => `(SELECT GROUP_CONCAT(a.NOME SEPARATOR ' ') FROM ${ARQUIVOS()} a WHERE a.DOCUMENTO_ID = d.ID)`,
	JUNCOES: () => `LEFT JOIN ${bancoEmpresa.banco('principal')}.empresas e ON e.FILIAL = d.FILIAL
	LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend u ON u.CODIGO = d.ID_USUARIO`,
};

/** Campos do filtro avançado. */
function campos() {
	return {
		titulo: { rotulo: 'Título', grupo: 'Documento', tipo: 'texto', sql: 'd.TITULO' },
		filial: { rotulo: 'Empresa', grupo: 'Documento', tipo: 'lista', sql: 'd.FILIAL' },
		categoria: { rotulo: 'Categoria', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: 'd.CATEGORIA' },
		observacao: { rotulo: 'Observação', grupo: 'Documento', tipo: 'texto', sql: "COALESCE(d.OBSERVACAO, '')" },
		lado: { rotulo: 'Quem enviou', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: 'd.LADO' },
		enviado_por: { rotulo: 'Enviado por', grupo: 'Documento', tipo: 'texto', sql: "COALESCE(TRIM(u.NOME), '')" },
		arquivo: { rotulo: 'Nome do arquivo', grupo: 'Documento', tipo: 'texto', sql: `COALESCE(${SQL.NOMES_ARQUIVOS()}, '')` },
		arquivos: { rotulo: 'Quantidade de arquivos', grupo: 'Documento', tipo: 'numero', sql: SQL.QTD_ARQUIVOS() },
		codigo: { rotulo: 'Código', grupo: 'Documento', tipo: 'numero', sql: 'd.ID' },
		mes: { rotulo: 'Mês (dia 1)', grupo: 'Datas', tipo: 'data', sql: 'd.COMPETENCIA' },
		validade: { rotulo: 'Validade', grupo: 'Datas', tipo: 'data', sql: 'd.VALIDADE' },
		situacao: { rotulo: 'Situação da validade', grupo: 'Datas', tipo: 'lista', valorTexto: true, sql: `(${SQL.SITUACAO()})` },
		envio: { rotulo: 'Envio', grupo: 'Datas', tipo: 'data', sql: 'DATE(d.DATA_INCLUSAO)' },
	};
}

/* Colunas da grid. Tipos próprios (desenhados no front): documento, mes, validade, situacao_validade e codigo. */
function colunas() {
	return {
		titulo: { rotulo: 'Documento', grupo: 'Documento', tipo: 'documento', fixa: true, padrao: true, dado: 'titulo', ordem: 'titulo' },
		categoria: { rotulo: 'Categoria', grupo: 'Documento', tipo: 'texto', padrao: true, dado: 'categoria_nome', ordem: 'categoria' },
		empresa: { rotulo: 'Empresa', grupo: 'Documento', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		mes: { rotulo: 'Mês', grupo: 'Datas', tipo: 'mes', padrao: true, dado: 'mes', ordem: 'mes' },
		validade: { rotulo: 'Validade', grupo: 'Datas', tipo: 'validade', padrao: true, dado: 'validade', ordem: 'validade' },
		envio: { rotulo: 'Envio', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'enviado_em', ordem: 'envio' },
		situacao: { rotulo: 'Situação da validade', grupo: 'Datas', tipo: 'situacao_validade', dado: 'situacao_nome', ordem: 'validade' },
		lado: { rotulo: 'Quem enviou', grupo: 'Documento', tipo: 'texto', dado: 'lado_nome', ordem: 'lado' },
		enviado_por: { rotulo: 'Enviado por', grupo: 'Documento', tipo: 'texto', dado: 'enviado_por', ordem: 'enviado_por' },
		arquivos: { rotulo: 'Arquivos', grupo: 'Documento', tipo: 'quantidade', dado: 'arquivos', ordem: 'arquivos' },
		observacao: { rotulo: 'Observação', grupo: 'Documento', tipo: 'texto', dado: 'observacao' },
		codigo: { rotulo: 'Cód.', grupo: 'Documento', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
	};
}

const ATALHOS = [
	{ nome: 'A vencer e vencidos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A_VENCER', 'VENCIDO'] }] } },
	{ nome: 'Enviados pelo contador', definicao: { op: 'E', itens: [{ campo: 'lado', operador: 'em', valor: ['CONTADOR'] }] } },
];

async function permitido() {
	return () => true; // a folha é restrita por documento, na listagem
}

const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /contador_documento/filtros. */
async function catalogo(req) {
	const opcoes = { filial: await competenciaFiltros.empresas(req), categoria: lista(CATEGORIAS), lado: lista(LADOS), situacao: lista(VALIDADES) };
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { SQL, campos, colunas, permitido, catalogo, lista, ATALHOS };
