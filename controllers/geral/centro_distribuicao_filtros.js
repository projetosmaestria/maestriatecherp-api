const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Centros de distribuição
 * (controllers/geral/centro_distribuicao.js). A listagem usa o Sequelize sobre centro_distribuicao
 * (apelido "centro_distribuicao"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const texto = (coluna) => `IFNULL(centro_distribuicao.${coluna}, '')`;
// Data de cadastro como texto ISO (o desktop grava datetime e há registros sem data)
const DATA = "IF(centro_distribuicao.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(centro_distribuicao.DATA_CADASTRO, '%Y-%m-%d'), NULL)";

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'centro_distribuicao.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'centro_distribuicao.ID' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: 'centro_distribuicao.ATIVO' },
		traycorp_id: { rotulo: 'Código TrayCorp', grupo: 'Integrações', tipo: 'texto', sql: "IFNULL(CAST(centro_distribuicao.TRAYCORP_ID AS CHAR), '')" },
		precode_id: { rotulo: 'Código Precode', grupo: 'Integrações', tipo: 'texto', sql: texto('PRECODE_ID') },
		intelipost_id: { rotulo: 'Código Intelipost', grupo: 'Integrações', tipo: 'texto', sql: texto('INTELIPOST_ID') },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'centro_distribuicao.DATA_CADASTRO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, centro (descrição) e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Centro de distribuição', grupo: 'Identificação', tipo: 'centro', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		precode_id: { rotulo: 'Precode', grupo: 'Integrações', tipo: 'texto', padrao: true, dado: 'precode_id', ordem: 'precode_id' },
		traycorp_id: { rotulo: 'TrayCorp', grupo: 'Integrações', tipo: 'texto', padrao: true, dado: 'traycorp_id', ordem: 'traycorp_id' },
		intelipost_id: { rotulo: 'Intelipost', grupo: 'Integrações', tipo: 'texto', padrao: true, dado: 'intelipost_id', ordem: 'intelipost_id' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: DATA },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem código Precode', definicao: { op: 'E', itens: [{ campo: 'precode_id', operador: 'vazio' }] } },
	{ nome: 'Sem código Intelipost', definicao: { op: 'E', itens: [{ campo: 'intelipost_id', operador: 'vazio' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /centro_distribuicao/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de centros de distribuição:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
