const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');
const { TIPOS, SITUACOES } = require('../../services/contabil/contador_guia/regras');

/*
 * Filtro avançado e colunas da grid de Guias e impostos. A listagem (services/contabil/contador_guia/consulta.js) usa
 * principal.contador_guia com o apelido "g", o título ("p"), a empresa ("e") e quem enviou ("u"). Mantenha CAMPOS e COLUNAS
 * alinhados.
 */

const listaSql = (mapa, coluna) => `CASE ${coluna} ${Object.entries(mapa).map(([k, v]) => `WHEN '${k}' THEN '${v}'`).join(' ')} END`;
const PAGO = "(IFNULL(p.VALOR_PAGO, 0) > 0 OR p.DATA_PGTO > '1900-01-01')";
const SITUACAO = `CASE WHEN g.SITUACAO <> 'ATIVA' THEN g.SITUACAO WHEN p.CODIGO IS NULL THEN 'RECEBIDA' WHEN ${PAGO} THEN 'PAGA' ELSE 'GERADA' END`;
const SQL = {
	PAGO, SITUACAO,
	GUIA: `IF(g.TIPO = 'OUTRA' AND g.DESCRICAO <> '', g.DESCRICAO, ${listaSql(TIPOS, 'g.TIPO')})`,
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	JUNCOES: () => `LEFT JOIN ${bancoEmpresa.banco('financeiro')}.ct_pagar p ON p.CODIGO = g.PAGAR_ID
	LEFT JOIN ${bancoEmpresa.banco('principal')}.empresas e ON e.FILIAL = g.FILIAL
	LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend u ON u.CODIGO = g.ID_USUARIO`,
};

/** Campos do filtro avançado. */
function campos() {
	return {
		tipo: { rotulo: 'Tipo', grupo: 'Guia', tipo: 'lista', valorTexto: true, sql: 'g.TIPO' },
		guia: { rotulo: 'Nome da guia', grupo: 'Guia', tipo: 'texto', sql: SQL.GUIA },
		filial: { rotulo: 'Empresa', grupo: 'Guia', tipo: 'lista', sql: 'g.FILIAL' },
		situacao: { rotulo: 'Situação', grupo: 'Guia', tipo: 'lista', valorTexto: true, sql: `(${SITUACAO})` },
		competencia: { rotulo: 'Mês (dia 1º)', grupo: 'Datas', tipo: 'data', sql: 'g.COMPETENCIA' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', sql: 'g.VENCIMENTO' },
		pagamento: { rotulo: 'Pagamento', grupo: 'Datas', tipo: 'data', sql: "IF(p.DATA_PGTO > '1900-01-01', p.DATA_PGTO, NULL)" },
		envio: { rotulo: 'Envio', grupo: 'Datas', tipo: 'data', sql: 'DATE(g.DATA_INCLUSAO)' },
		valor: { rotulo: 'Valor', grupo: 'Guia', tipo: 'numero', sql: 'g.VALOR' },
		codigo_barras: { rotulo: 'Tem código de barras', grupo: 'Guia', tipo: 'sn', sql: "IF(g.CODIGO_BARRAS <> '', 'S', 'N')" },
		observacao: { rotulo: 'Observação', grupo: 'Guia', tipo: 'texto', sql: "COALESCE(g.OBSERVACAO, '')" },
		enviado_por: { rotulo: 'Enviada por', grupo: 'Guia', tipo: 'texto', sql: "COALESCE(TRIM(u.NOME), '')" },
		codigo: { rotulo: 'Código', grupo: 'Guia', tipo: 'numero', sql: 'g.ID' },
	};
}

/* Colunas da grid. Tipos próprios (desenhados no front): guia, mes, vencimento e situacao_guia. */
function colunas() {
	return {
		guia: { rotulo: 'Guia', grupo: 'Guia', tipo: 'guia', fixa: true, padrao: true, dado: 'nome', ordem: 'guia' },
		competencia: { rotulo: 'Mês', grupo: 'Datas', tipo: 'mes', padrao: true, dado: 'competencia', ordem: 'competencia' },
		empresa: { rotulo: 'Empresa', grupo: 'Guia', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'vencimento', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		valor: { rotulo: 'Valor', grupo: 'Guia', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		situacao: { rotulo: 'Situação', grupo: 'Guia', tipo: 'situacao_guia', padrao: true, dado: 'situacao_nome', ordem: 'situacao' },
		pagamento: { rotulo: 'Pagamento', grupo: 'Datas', tipo: 'data', dado: 'data_pagamento', ordem: 'pagamento' },
		envio: { rotulo: 'Envio', grupo: 'Datas', tipo: 'data', dado: 'enviada_em', ordem: 'envio' },
		enviado_por: { rotulo: 'Enviada por', grupo: 'Guia', tipo: 'texto', dado: 'enviada_por', ordem: 'enviado_por' },
		observacao: { rotulo: 'Observação', grupo: 'Guia', tipo: 'texto', dado: 'observacao', ordem: 'observacao' },
		codigo: { rotulo: 'Cód.', grupo: 'Guia', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
	};
}

const ATALHOS = [
	{ nome: 'Falta gerar a conta a pagar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['RECEBIDA'] }] } },
	{ nome: 'Falta pagar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['RECEBIDA', 'GERADA'] }] } },
	{ nome: 'Folha: INSS, FGTS e IRRF', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['INSS', 'FGTS', 'IRRF'] }] } },
];

async function permitido() {
	return () => true;
}

const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /contador_guia/filtros. */
async function catalogo(req) {
	const opcoes = { filial: await competenciaFiltros.empresas(req), tipo: lista(TIPOS), situacao: lista(SITUACOES) };
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { SQL, campos, colunas, permitido, catalogo, lista, ATALHOS };
