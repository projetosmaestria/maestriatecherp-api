const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Produtos > Grupos (controllers/geral/grupo.js).
 * A listagem usa o Sequelize sobre cad_pgru (apelido "cad_pgru"); as subconsultas usam cad_pgru.CODIGO.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro. O código externo do Xkey Marketplace fica fora:
 * é técnico e só aparece no cadastro quando a integração está ligada.
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
// Uso do grupo (sem chave estrangeira: o desktop grava 0 para "sem grupo")
const PRODUTOS = '(SELECT COUNT(*) FROM cad_prod p WHERE p.GRUPO = cad_pgru.CODIGO)';
const PRODUTOS_ATIVOS = "(SELECT COUNT(*) FROM cad_prod p WHERE p.GRUPO = cad_pgru.CODIGO AND COALESCE(p.ATIVO, 'S') <> 'N')";
const SUBGRUPOS = '(SELECT COUNT(*) FROM subgrupos s WHERE s.COD_GRUPO = cad_pgru.CODIGO)';
const GRADES = '(SELECT COUNT(*) FROM grades g WHERE g.GRUPO = cad_pgru.CODIGO)';
const CATEGORIA_NOME = '(SELECT c.DESCRICAO FROM cad_categ c WHERE c.CODIGO = cad_pgru.CATEGORIA_PRODUTO_ID)';
const SEM_USO = `IF(NOT EXISTS (SELECT 1 FROM cad_prod p WHERE p.GRUPO = cad_pgru.CODIGO) AND NOT EXISTS (SELECT 1 FROM subgrupos s WHERE s.COD_GRUPO = cad_pgru.CODIGO)
	AND NOT EXISTS (SELECT 1 FROM grades g WHERE g.GRUPO = cad_pgru.CODIGO), 'S', 'N')`;

/** Campos do filtro avançado. */
function campos() {
	return {
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'cad_pgru.NOME' },
		nome_reduzido: { rotulo: 'Nome reduzido', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(cad_pgru.NOME_REDUZIDO), '')" },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_pgru.CODIGO' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: "COALESCE(cad_pgru.ATIVO, 'S')" },
		categoria: { rotulo: 'Categoria', grupo: 'Identificação', tipo: 'lista', sql: 'cad_pgru.CATEGORIA_PRODUTO_ID', semValor: '(COALESCE(cad_pgru.CATEGORIA_PRODUTO_ID, 0) = 0)' },
		no_site: { rotulo: 'Enviado ao site (integrações)', grupo: 'Identificação', tipo: 'sn', sql: 'cad_pgru.NO_SITE' },
		gerar_lote: { rotulo: 'Gera lote de produção', grupo: 'Produção', tipo: 'sn', sql: "COALESCE(cad_pgru.GERAR_LOTEPRODUCAO, 'N')" },
		tempo_compra_dias: { rotulo: 'Tempo de compra', grupo: 'Compra', tipo: 'numero', unidade: 'dias', ajuda: 'Dias para comprar os produtos do grupo; vazio usa o padrão da empresa.', sql: 'cad_pgru.TEMPO_COMPRA_DIAS' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('cad_pgru.DATA_CADASTRO') },
		produtos: { rotulo: 'Produtos do grupo', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS },
		produtos_ativos: { rotulo: 'Produtos ativos do grupo', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS_ATIVOS },
		subgrupos: { rotulo: 'Subgrupos do grupo', grupo: 'Uso', tipo: 'numero', sql: SUBGRUPOS },
		grades: { rotulo: 'Grades do grupo', grupo: 'Uso', tipo: 'numero', sql: GRADES },
		sem_uso: { rotulo: 'Sem uso (nenhum produto, subgrupo nem grade)', grupo: 'Uso', tipo: 'sn', sql: SEM_USO, ajuda: 'Grupo sem produtos, subgrupos e grades. Regras fiscais, de comissão, de desconto ou roteiros de produção também impedem a exclusão.' },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front):
 * codigo, grupo, contagem ("Nenhum" quando zero) e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Grupo', grupo: 'Identificação', tipo: 'grupo', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_produtos', ordem: 'qtd_produtos' },
		subgrupos: { rotulo: 'Subgrupos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_subgrupos', ordem: 'qtd_subgrupos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		nome_reduzido: { rotulo: 'Nome reduzido', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(cad_pgru.NOME_REDUZIDO), '')" },
		categoria: { rotulo: 'Categoria', grupo: 'Identificação', tipo: 'texto', dado: 'categoria_nome', ordem: 'categoria_nome' },
		gerar_lote: { rotulo: 'Gera lote de produção', grupo: 'Produção', tipo: 'sn', sql: "COALESCE(cad_pgru.GERAR_LOTEPRODUCAO, 'N')" },
		no_site: { rotulo: 'Site', grupo: 'Identificação', tipo: 'sn', sql: 'cad_pgru.NO_SITE' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('cad_pgru.DATA_CADASTRO') },
		tempo_compra_dias: { rotulo: 'Tempo de compra (dias)', grupo: 'Compra', tipo: 'numero', sql: 'cad_pgru.TEMPO_COMPRA_DIAS' },
		produtos_ativos: { rotulo: 'Produtos ativos', grupo: 'Uso', tipo: 'contagem', sql: PRODUTOS_ATIVOS },
		grades: { rotulo: 'Grades', grupo: 'Uso', tipo: 'contagem', sql: GRADES },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso (nenhum produto, subgrupo nem grade)', definicao: { op: 'E', itens: [{ campo: 'sem_uso', operador: 'sim' }] } },
	{ nome: 'Inativos com produtos ativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }, { campo: 'produtos_ativos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem categoria', definicao: { op: 'E', itens: [{ campo: 'categoria', operador: 'vazio' }] } },
	{ nome: 'Geram lote de produção', definicao: { op: 'E', itens: [{ campo: 'gerar_lote', operador: 'sim' }] } },
	{ nome: 'Enviados ao site', definicao: { op: 'E', itens: [{ campo: 'no_site', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /grupo/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const categorias = await publico.query('SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM cad_categ ORDER BY DESCRICAO', { type: QueryTypes.SELECT });
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (c.campo === 'categoria' ? { ...c, opcoes: categorias } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de grupos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS, PRODUTOS, SUBGRUPOS, CATEGORIA_NOME };
