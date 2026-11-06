const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Cadastros > Ramos de atividade
 * (controllers/imobiliaria/ramo.js). A listagem usa principal.ramos com o apelido "r"; os clientes ficam em
 * publico.cad_clie (LIG_ID_RAMO, 0 = sem ramo). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
// Clientes com o ramo (calculado na hora: o banco público depende da empresa do login)
const CLIENTES = () => `(SELECT COUNT(*) FROM \`${bancoEmpresa.prefixo()}_publico\`.cad_clie c WHERE c.LIG_ID_RAMO = r.ID_RAMO)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'r.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'r.ID_RAMO' },
		clientes: { rotulo: 'Clientes com o ramo', grupo: 'Uso', tipo: 'numero', sql: CLIENTES() },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'r.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'r.DATA_ALTERACAO' },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): ramo (descrição em destaque) e contagem ("Nenhum" quando zero). */
function colunas() {
	return {
		descricao: { rotulo: 'Ramo de atividade', grupo: 'Identificação', tipo: 'ramo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		clientes: { rotulo: 'Clientes', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_clientes', ordem: 'clientes' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('r.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem clientes', definicao: { op: 'E', itens: [{ campo: 'clientes', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com clientes', definicao: { op: 'E', itens: [{ campo: 'clientes', operador: 'maior', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /ramo/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de ramos de atividade:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, CLIENTES, dataSql };
