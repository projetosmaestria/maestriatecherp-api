const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Serviços > Grupos (controllers/compra/grupo_servico.js).
 * A listagem usa o Sequelize sobre cad_sgru (apelido "cad_sgru"); as subconsultas usam cad_sgru.CODIGO.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
// Serviços do grupo (sem chave estrangeira: o desktop grava 0 para "sem grupo")
const SERVICOS = '(SELECT COUNT(*) FROM cad_serv s WHERE s.GRUPO = cad_sgru.CODIGO)';
const SERVICOS_ATIVOS = "(SELECT COUNT(*) FROM cad_serv s WHERE s.GRUPO = cad_sgru.CODIGO AND s.ATIVO <> 'N')";

/** Campos do filtro avançado. */
function campos() {
	return {
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'cad_sgru.NOME' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_sgru.CODIGO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: 'cad_sgru.DATA_CADASTRO' },
		servicos: { rotulo: 'Serviços do grupo', grupo: 'Uso', tipo: 'numero', sql: SERVICOS },
		servicos_ativos: { rotulo: 'Serviços ativos do grupo', grupo: 'Uso', tipo: 'numero', sql: SERVICOS_ATIVOS },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, grupo e contagem ("Nenhum" quando zero). */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Grupo', grupo: 'Identificação', tipo: 'grupo', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		servicos: { rotulo: 'Serviços', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_servicos', ordem: 'servicos' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', padrao: true, sql: dataSql('cad_sgru.DATA_CADASTRO') },
		servicos_ativos: { rotulo: 'Serviços ativos', grupo: 'Uso', tipo: 'contagem', sql: SERVICOS_ATIVOS },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem serviços cadastrados', definicao: { op: 'E', itens: [{ campo: 'servicos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Cadastrados nos últimos 90 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 90 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /grupo_servico/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de grupos de serviços:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SERVICOS };
