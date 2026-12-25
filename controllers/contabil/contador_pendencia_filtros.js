const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');
const { SITUACOES, LADOS } = require('../../services/contabil/contador_pendencia/regras');

/*
 * Filtro avançado e colunas da grid das Pendências com o contador. A listagem (services/contabil/contador_pendencia/consulta.js)
 * usa principal.contador_pendencia com o apelido "p", a empresa ("e") e quem abriu ("u"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const MENSAGENS = () => `${bancoEmpresa.banco('principal')}.contador_pendencia_mensagem`;
const VEZ = "CASE p.SITUACAO WHEN 'ABERTA' THEN IF(p.LADO = 'CONTADOR', 'EMPRESA', 'CONTADOR') WHEN 'RESPONDIDA' THEN p.LADO ELSE '' END";
const SQL = {
	VEZ,
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	QTD_MENSAGENS: () => `(SELECT COUNT(*) FROM ${MENSAGENS()} m WHERE m.PENDENCIA_ID = p.ID)`,
	TEM_ARQUIVO: () => `EXISTS (SELECT 1 FROM ${MENSAGENS()} m JOIN ${bancoEmpresa.banco('principal')}.contador_arquivo a ON a.MENSAGEM_ID = m.ID WHERE m.PENDENCIA_ID = p.ID)`,
	JUNCOES: () => `LEFT JOIN ${bancoEmpresa.banco('principal')}.empresas e ON e.FILIAL = p.FILIAL
	LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend u ON u.CODIGO = p.ID_USUARIO`,
};

/** Campos do filtro avançado. */
function campos() {
	return {
		titulo: { rotulo: 'Título', grupo: 'Pendência', tipo: 'texto', sql: 'p.TITULO' },
		filial: { rotulo: 'Empresa', grupo: 'Pendência', tipo: 'lista', sql: 'p.FILIAL' },
		situacao: { rotulo: 'Situação', grupo: 'Pendência', tipo: 'lista', valorTexto: true, sql: 'p.SITUACAO' },
		lado: { rotulo: 'Quem pediu', grupo: 'Pendência', tipo: 'lista', valorTexto: true, sql: 'p.LADO' },
		vez: { rotulo: 'Aguardando', grupo: 'Pendência', tipo: 'lista', valorTexto: true, sql: `(${VEZ})` },
		aberta_por: { rotulo: 'Aberta por', grupo: 'Pendência', tipo: 'texto', sql: "COALESCE(TRIM(u.NOME), '')" },
		mensagens: { rotulo: 'Quantidade de mensagens', grupo: 'Pendência', tipo: 'numero', sql: SQL.QTD_MENSAGENS() },
		arquivo: { rotulo: 'Tem arquivo', grupo: 'Pendência', tipo: 'sn', sql: `IF(${SQL.TEM_ARQUIVO()}, 'S', 'N')` },
		codigo: { rotulo: 'Código', grupo: 'Pendência', tipo: 'numero', sql: 'p.ID' },
		prazo: { rotulo: 'Prazo', grupo: 'Datas', tipo: 'data', sql: 'p.PRAZO' },
		abertura: { rotulo: 'Abertura', grupo: 'Datas', tipo: 'data', sql: 'DATE(p.DATA_INCLUSAO)' },
		movimento: { rotulo: 'Última movimentação', grupo: 'Datas', tipo: 'data', sql: 'DATE(p.DATA_MOVIMENTO)' },
	};
}

/* Colunas da grid. Tipos próprios (desenhados no front): pendencia, prazo, vez, situacao_pendencia e codigo. */
function colunas() {
	return {
		titulo: { rotulo: 'Pendência', grupo: 'Pendência', tipo: 'pendencia', fixa: true, padrao: true, dado: 'titulo', ordem: 'titulo' },
		empresa: { rotulo: 'Empresa', grupo: 'Pendência', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		prazo: { rotulo: 'Prazo', grupo: 'Datas', tipo: 'prazo', padrao: true, dado: 'prazo', ordem: 'prazo' },
		vez: { rotulo: 'Aguardando', grupo: 'Pendência', tipo: 'vez', padrao: true, dado: 'vez', ordem: 'vez' },
		situacao: { rotulo: 'Situação', grupo: 'Pendência', tipo: 'situacao_pendencia', padrao: true, dado: 'situacao_nome', ordem: 'situacao' },
		movimento: { rotulo: 'Última movimentação', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'movimento_em', ordem: 'movimento' },
		lado: { rotulo: 'Quem pediu', grupo: 'Pendência', tipo: 'texto', dado: 'lado_nome', ordem: 'lado' },
		aberta_por: { rotulo: 'Aberta por', grupo: 'Pendência', tipo: 'texto', dado: 'aberta_por', ordem: 'aberta_por' },
		abertura: { rotulo: 'Abertura', grupo: 'Datas', tipo: 'data', dado: 'aberta_em', ordem: 'abertura' },
		mensagens: { rotulo: 'Mensagens', grupo: 'Pendência', tipo: 'quantidade', dado: 'mensagens', ordem: 'mensagens' },
		codigo: { rotulo: 'Cód.', grupo: 'Pendência', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
	};
}

const ATALHOS = [
	{ nome: 'Aguardando a empresa', definicao: { op: 'E', itens: [{ campo: 'vez', operador: 'em', valor: ['EMPRESA'] }] } },
	{ nome: 'Aguardando o contador', definicao: { op: 'E', itens: [{ campo: 'vez', operador: 'em', valor: ['CONTADOR'] }] } },
];

async function permitido() {
	return () => true;
}

const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /contador_pendencia/filtros. */
async function catalogo(req) {
	const opcoes = { filial: await competenciaFiltros.empresas(req), situacao: lista(SITUACOES), lado: lista(LADOS), vez: lista(LADOS) };
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { SQL, campos, colunas, permitido, catalogo, lista, ATALHOS };
