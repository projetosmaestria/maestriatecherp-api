const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Seguradoras (controllers/vendas/seguradora.js).
 * A listagem usa o Sequelize sobre seguradora (apelido "seguradora"); as subconsultas usam seguradora.ID.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const texto = (coluna) => `IFNULL(seguradora.${coluna}, '')`;
// MDF-e com a seguradora (mdfe_seguros: nem todo banco tem; sem a tabela, o service troca a expressão por 0)
const MDFES = () => '(SELECT COUNT(DISTINCT m.CODIGO_MDFE) FROM mdfe_seguros m WHERE m.ID_SEGURADORA = seguradora.ID)';

/** Campos do filtro avançado. */
function campos() {
	return {
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'seguradora.NOME' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'seguradora.ID' },
		cnpj: { rotulo: 'CNPJ', grupo: 'Identificação', tipo: 'texto', sql: texto('CNPJ') },
		nome_responsavel: { rotulo: 'Responsável pelo seguro', grupo: 'Responsável', tipo: 'texto', sql: texto('NOME_RESPONSAVEL') },
		cpf_responsavel: { rotulo: 'CPF/CNPJ do responsável', grupo: 'Responsável', tipo: 'texto', sql: texto('CPF_RESPONSAVEL') },
		numero_apolice: { rotulo: 'Número da apólice', grupo: 'Seguro', tipo: 'texto', sql: texto('NUMERO_APOLICE') },
		numero_averbacao: { rotulo: 'Número da averbação', grupo: 'Seguro', tipo: 'texto', sql: texto('NUMERO_AVERBACAO') },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'seguradora.DATA_CADASTRO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo e seguradora (nome com o CNPJ).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Seguradora', grupo: 'Identificação', tipo: 'seguradora', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		nome_responsavel: { rotulo: 'Responsável', grupo: 'Responsável', tipo: 'texto', padrao: true, dado: 'nome_responsavel', ordem: 'nome_responsavel' },
		numero_apolice: { rotulo: 'Apólice', grupo: 'Seguro', tipo: 'texto', padrao: true, dado: 'numero_apolice', ordem: 'numero_apolice' },
		numero_averbacao: { rotulo: 'Averbação', grupo: 'Seguro', tipo: 'texto', padrao: true, dado: 'numero_averbacao', ordem: 'numero_averbacao' },
		cpf_responsavel: { rotulo: 'CPF/CNPJ do responsável', grupo: 'Responsável', tipo: 'texto', dado: 'cpf_responsavel', ordem: 'cpf_responsavel' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		mdfes: { rotulo: 'MDF-e', grupo: 'Uso', tipo: 'contagem', sql: MDFES() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem CNPJ', definicao: { op: 'E', itens: [{ campo: 'cnpj', operador: 'vazio' }] } },
	{ nome: 'Sem número da apólice', definicao: { op: 'E', itens: [{ campo: 'numero_apolice', operador: 'vazio' }] } },
	{ nome: 'Cadastradas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /seguradora/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de seguradoras:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
