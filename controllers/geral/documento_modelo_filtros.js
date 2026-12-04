const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const catalogoDocumentos = require('../../services/documentos/catalogo');

/*
 * Filtro avançado e colunas da grid de Parâmetros > Modelos de documentos (services/documentos/modelos.js, SQL sobre
 * ${DB_PREFIX}_principal.documento_modelo "m", empresa em "e" e usuário da última alteração em "u").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const ORIGENS = { web: 'Criado no MaestriaTech', desktop: 'Importado do MaestriaTech desktop', arquivo: 'Importado de arquivo' };

const SQL = {
	USUARIOS: () => `(SELECT COUNT(*) FROM ${P()}_principal.documento_modelo_usuario mu WHERE mu.MODELO_ID = m.ID)`,
	VERSOES: () => `(SELECT COUNT(*) FROM ${P()}_principal.documento_modelo_versao mv WHERE mv.MODELO_ID = m.ID)`,
	TEXTO: 'm.CONTEUDO',
	REVISAR: "IF(CONCAT(IFNULL(m.CONTEUDO, ''), IFNULL(m.CABECALHO, ''), IFNULL(m.RODAPE, '')) LIKE '%data-revisar%', 'S', 'N')",
	REPETE: "IF(m.CONTEUDO LIKE '%data-repetir%', 'S', 'N')",
	CONDICOES: "IF(CONCAT(IFNULL(m.CONTEUDO, ''), IFNULL(m.CABECALHO, ''), IFNULL(m.RODAPE, '')) LIKE '%data-se=%', 'S', 'N')",
	CABECALHO: "IF(TRIM(IFNULL(m.CABECALHO, '')) <> '', 'S', 'N')",
	TAMANHO: 'ROUND((LENGTH(IFNULL(m.CONTEUDO, \'\')) + LENGTH(IFNULL(m.CABECALHO, \'\')) + LENGTH(IFNULL(m.RODAPE, \'\'))) / 1024)',
};

function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Modelo', tipo: 'texto', sql: 'm.DESCRICAO' },
		tipo: { rotulo: 'Tipo de documento', grupo: 'Modelo', tipo: 'lista', valorTexto: true, sql: 'm.TIPO' },
		empresa: { rotulo: 'Empresa (0 = todas)', grupo: 'Modelo', tipo: 'lista', sql: 'm.FILIAL' },
		padrao: { rotulo: 'Padrão do tipo', grupo: 'Modelo', tipo: 'sn', sql: 'm.PADRAO' },
		ativo: { rotulo: 'Ativo', grupo: 'Modelo', tipo: 'sn', sql: 'm.ATIVO' },
		origem: { rotulo: 'Origem', grupo: 'Modelo', tipo: 'lista', valorTexto: true, sql: 'm.ORIGEM' },
		todos: { rotulo: 'Liberado para todos os usuários', grupo: 'Liberação', tipo: 'sn', sql: 'm.LIBERADO_TODOS' },
		usuarios: { rotulo: 'Usuários liberados', grupo: 'Liberação', tipo: 'numero', sql: SQL.USUARIOS() },
		texto: { rotulo: 'Texto do modelo', grupo: 'Conteúdo', tipo: 'texto', sql: SQL.TEXTO },
		revisar: { rotulo: 'Tem marcadores do desktop a revisar', grupo: 'Conteúdo', tipo: 'sn', sql: SQL.REVISAR },
		repete: { rotulo: 'Tem linhas repetidas (itens, parcelas...)', grupo: 'Conteúdo', tipo: 'sn', sql: SQL.REPETE },
		condicoes: { rotulo: 'Tem trechos com condição', grupo: 'Conteúdo', tipo: 'sn', sql: SQL.CONDICOES },
		cabecalho: { rotulo: 'Tem cabeçalho', grupo: 'Conteúdo', tipo: 'sn', sql: SQL.CABECALHO },
		versao: { rotulo: 'Versão', grupo: 'Histórico', tipo: 'numero', sql: 'm.VERSAO' },
		atualizado_em: { rotulo: 'Atualizado em', grupo: 'Histórico', tipo: 'data', sql: 'DATE(m.ATUALIZADO_EM)' },
		criado_em: { rotulo: 'Criado em', grupo: 'Histórico', tipo: 'data', sql: 'DATE(m.CRIADO_EM)' },
		codigo: { rotulo: 'Código', grupo: 'Modelo', tipo: 'numero', sql: 'm.ID' },
	};
}

/* Colunas da grid. Tipos próprios (desenhados no front): codigo, modelo_documento, tipo_documento, empresa, situacao_modelo, padrao, atualizacao. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Modelo', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Modelo', grupo: 'Modelo', tipo: 'modelo_documento', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		tipo: { rotulo: 'Tipo de documento', grupo: 'Modelo', tipo: 'tipo_documento', padrao: true, dado: 'tipo_nome', ordem: 'tipo' },
		empresa: { rotulo: 'Empresa', grupo: 'Modelo', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'empresa' },
		padrao: { rotulo: 'Padrão', grupo: 'Modelo', tipo: 'padrao', padrao: true, dado: 'padrao', ordem: 'padrao' },
		situacao: { rotulo: 'Situação', grupo: 'Modelo', tipo: 'situacao_modelo', padrao: true, dado: 'ativo', ordem: 'situacao' },
		atualizacao: { rotulo: 'Atualizado em / por', grupo: 'Histórico', tipo: 'atualizacao', padrao: true, dado: 'atualizado_em', ordem: 'atualizado_em' },
		liberacao: { rotulo: 'Liberação', grupo: 'Liberação', tipo: 'texto', dado: 'liberacao_texto' },
		origem: { rotulo: 'Origem', grupo: 'Modelo', tipo: 'texto', dado: 'origem_nome' },
		versao: { rotulo: 'Versão', grupo: 'Histórico', tipo: 'numero', dado: 'versao', ordem: 'versao' },
		versoes: { rotulo: 'Versões guardadas', grupo: 'Histórico', tipo: 'numero', sql: SQL.VERSOES() },
		revisar: { rotulo: 'A revisar (desktop)', grupo: 'Conteúdo', tipo: 'sn', sql: SQL.REVISAR },
		tamanho: { rotulo: 'Tamanho (KB)', grupo: 'Conteúdo', tipo: 'numero', sql: SQL.TAMANHO },
	};
}

const ATALHOS = [
	{ nome: 'Contratos', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['contrato_venda'] }] } },
	{ nome: 'Importados do desktop com marcadores a revisar', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['desktop'] }, { campo: 'revisar', operador: 'sim' }] } },
	{ nome: 'Padrões', definicao: { op: 'E', itens: [{ campo: 'padrao', operador: 'sim' }] } },
	{ nome: 'Sem usuários liberados', definicao: { op: 'E', itens: [{ campo: 'todos', operador: 'nao' }, { campo: 'usuarios', operador: 'igual', valor: 0 }] } },
	{ nome: 'Inativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
];

async function permitido() {
	return () => true;
}

/** GET /documento_modelo/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await db_principal.query(`SELECT FILIAL valor, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) texto
			FROM ${P()}_principal.empresas WHERE 1 = 1 ${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`, { type: QueryTypes.SELECT }).catch(() => []);
		const opcoes = {
			tipo: Object.entries(catalogoDocumentos.TIPOS).map(([valor, t]) => ({ valor, texto: t.nome })),
			origem: Object.entries(ORIGENS).map(([valor, texto]) => ({ valor, texto })),
			empresa: [{ valor: '0', texto: '0 - Todas as empresas' }, ...empresas.map((e) => ({ valor: String(e.valor), texto: `${e.valor} - ${e.texto}` }))],
		};
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos modelos de documentos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { SQL, ORIGENS, campos, colunas, permitido, catalogo, ATALHOS };
