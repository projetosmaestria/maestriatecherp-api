const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Produtos > Marcas (controllers/geral/marca.js).
 * A listagem usa o Sequelize sobre cad_pmar (apelido "cad_pmar"); as subconsultas usam cad_pmar.CODIGO.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro. Os códigos das integrações (Wapstore, VTEX)
 * ficam fora: são técnicos e só aparecem no cadastro quando a integração está ligada.
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
// Uso da marca (sem chave estrangeira: o desktop grava 0 para "sem marca")
const PRODUTOS = '(SELECT COUNT(*) FROM cad_prod p WHERE p.MARCA = cad_pmar.CODIGO)';
const PRODUTOS_ATIVOS = "(SELECT COUNT(*) FROM cad_prod p WHERE p.MARCA = cad_pmar.CODIGO AND COALESCE(p.ATIVO, 'S') <> 'N')";
const GRADES = '(SELECT COUNT(*) FROM grades g WHERE g.MARCA = cad_pmar.CODIGO)';
const SEM_USO = `IF(NOT EXISTS (SELECT 1 FROM cad_prod p WHERE p.MARCA = cad_pmar.CODIGO) AND NOT EXISTS (SELECT 1 FROM grades g WHERE g.MARCA = cad_pmar.CODIGO), 'S', 'N')`;
const ATIVO = "COALESCE(cad_pmar.ATIVO, 'S')";

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Marca', grupo: 'Identificação', tipo: 'texto', sql: 'cad_pmar.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_pmar.CODIGO' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: ATIVO },
		no_site: { rotulo: 'Enviada ao site (integrações)', grupo: 'Identificação', tipo: 'sn', sql: 'cad_pmar.NO_SITE' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('cad_pmar.DATA_CADASTRO') },
		produtos: { rotulo: 'Produtos da marca', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS },
		produtos_ativos: { rotulo: 'Produtos ativos da marca', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS_ATIVOS },
		grades: { rotulo: 'Grades da marca', grupo: 'Uso', tipo: 'numero', sql: GRADES },
		sem_uso: { rotulo: 'Sem uso (nenhum produto nem grade)', grupo: 'Uso', tipo: 'sn', sql: SEM_USO, ajuda: 'Marca sem produtos e sem grades. Regras fiscais, de comissão ou de desconto também impedem a exclusão.' },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front):
 * codigo, marca, contagem ("Nenhum" quando zero) e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Marca', grupo: 'Identificação', tipo: 'marca', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_produtos', ordem: 'qtd_produtos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('cad_pmar.DATA_CADASTRO') },
		no_site: { rotulo: 'Site', grupo: 'Identificação', tipo: 'sn', sql: 'cad_pmar.NO_SITE' },
		produtos_ativos: { rotulo: 'Produtos ativos', grupo: 'Uso', tipo: 'contagem', sql: PRODUTOS_ATIVOS },
		grades: { rotulo: 'Grades', grupo: 'Uso', tipo: 'contagem', sql: GRADES },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso (nenhum produto nem grade)', definicao: { op: 'E', itens: [{ campo: 'sem_uso', operador: 'sim' }] } },
	{ nome: 'Inativas com produtos ativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }, { campo: 'produtos_ativos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Enviadas ao site', definicao: { op: 'E', itens: [{ campo: 'no_site', operador: 'sim' }] } },
	{ nome: 'Cadastradas nos últimos 90 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 90 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /marca/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de marcas:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS, PRODUTOS };
