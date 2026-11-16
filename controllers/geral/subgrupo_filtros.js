const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Produtos > Subgrupos (controllers/geral/subgrupo.js).
 * A listagem usa o Sequelize sobre subgrupos (apelido "subgrupos"). O subgrupo é o par (grupo, código): o código
 * recomeça em cada grupo e é ele que os produtos gravam (cad_prod.SUBGRUPO junto com cad_prod.GRUPO).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro. O código externo do Xkey Marketplace fica fora.
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const DO_SUBGRUPO = 'p.GRUPO = subgrupos.COD_GRUPO AND p.SUBGRUPO = subgrupos.CODIGO';
const PRODUTOS = `(SELECT COUNT(*) FROM cad_prod p WHERE ${DO_SUBGRUPO})`;
const PRODUTOS_ATIVOS = `(SELECT COUNT(*) FROM cad_prod p WHERE ${DO_SUBGRUPO} AND COALESCE(p.ATIVO, 'S') <> 'N')`;
const GRADES = '(SELECT COUNT(*) FROM grades g WHERE g.GRUPO = subgrupos.COD_GRUPO AND g.SUBGRUPO = subgrupos.CODIGO)';
const GRUPO_NOME = '(SELECT g.NOME FROM cad_pgru g WHERE g.CODIGO = subgrupos.COD_GRUPO)';
const SEM_USO = `IF(NOT EXISTS (SELECT 1 FROM cad_prod p WHERE ${DO_SUBGRUPO})
	AND NOT EXISTS (SELECT 1 FROM grades g WHERE g.GRUPO = subgrupos.COD_GRUPO AND g.SUBGRUPO = subgrupos.CODIGO), 'S', 'N')`;

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'subgrupos.DESCRICAO' },
		descricao_reduzida: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(subgrupos.DESCRICAO_REDUZIDA), '')" },
		grupo: { rotulo: 'Grupo', grupo: 'Identificação', tipo: 'lista', sql: 'subgrupos.COD_GRUPO', semValor: '(subgrupos.COD_GRUPO = 0 OR NOT EXISTS (SELECT 1 FROM cad_pgru g WHERE g.CODIGO = subgrupos.COD_GRUPO))' },
		codigo: { rotulo: 'Código no grupo', grupo: 'Identificação', tipo: 'numero', sql: 'subgrupos.CODIGO' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: "COALESCE(subgrupos.ATIVO, 'S')" },
		no_site: { rotulo: 'Enviado ao site (integrações)', grupo: 'Identificação', tipo: 'sn', sql: 'subgrupos.NO_SITE' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('subgrupos.DATA_CADASTRO') },
		produtos: { rotulo: 'Produtos do subgrupo', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS },
		produtos_ativos: { rotulo: 'Produtos ativos do subgrupo', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS_ATIVOS },
		grades: { rotulo: 'Grades do subgrupo', grupo: 'Uso', tipo: 'numero', sql: GRADES },
		sem_uso: { rotulo: 'Sem uso (nenhum produto nem grade)', grupo: 'Uso', tipo: 'sn', sql: SEM_USO, ajuda: 'Subgrupo sem produtos e sem grades. Regras fiscais, de comissão ou de desconto também impedem a exclusão.' },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front):
 * grupo ("Sem grupo" quando falta), codigo, subgrupo, contagem ("Nenhum" quando zero) e situacao.
 */
function colunas() {
	return {
		grupo: { rotulo: 'Grupo', grupo: 'Identificação', tipo: 'grupo', padrao: true, dado: 'grupo_nome', ordem: 'grupo_nome' },
		codigo: { rotulo: 'Cód. no grupo', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Subgrupo', grupo: 'Identificação', tipo: 'subgrupo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_produtos', ordem: 'qtd_produtos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		descricao_reduzida: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(subgrupos.DESCRICAO_REDUZIDA), '')" },
		no_site: { rotulo: 'Site', grupo: 'Identificação', tipo: 'sn', sql: 'subgrupos.NO_SITE' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('subgrupos.DATA_CADASTRO') },
		produtos_ativos: { rotulo: 'Produtos ativos', grupo: 'Uso', tipo: 'contagem', sql: PRODUTOS_ATIVOS },
		grades: { rotulo: 'Grades', grupo: 'Uso', tipo: 'contagem', sql: GRADES },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso (nenhum produto nem grade)', definicao: { op: 'E', itens: [{ campo: 'sem_uso', operador: 'sim' }] } },
	{ nome: 'Inativos com produtos ativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }, { campo: 'produtos_ativos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem grupo', definicao: { op: 'E', itens: [{ campo: 'grupo', operador: 'vazio' }] } },
	{ nome: 'Enviados ao site', definicao: { op: 'E', itens: [{ campo: 'no_site', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /subgrupo/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const grupos = await publico.query('SELECT CODIGO valor, TRIM(NOME) texto FROM cad_pgru ORDER BY NOME', { type: QueryTypes.SELECT });
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (c.campo === 'grupo' ? { ...c, opcoes: grupos } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de subgrupos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS, PRODUTOS, GRUPO_NOME };
