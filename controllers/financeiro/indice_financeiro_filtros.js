const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Índice financeiro
 * (services/financeiro/indice_financeiro.js, SQL sobre indice_financeiro com o apelido "i", no banco financeiro).
 * Os usos (títulos, tipos de recebimento, locações e reajustes) que não existem no banco da empresa são trocados
 * por 0 pelo service. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const MESES = '(SELECT COUNT(*) FROM item_indice_financeiro m WHERE m.INDICE_FINANCEIRO_ID = i.ID)';
const ULTIMO_MES = "(SELECT DATE_FORMAT(MAX(m.MES_REFERENCIA), '%Y-%m-%d') FROM item_indice_financeiro m WHERE m.INDICE_FINANCEIRO_ID = i.ID)";
const VALOR_ULTIMO_MES = '(SELECT m.VALOR FROM item_indice_financeiro m WHERE m.INDICE_FINANCEIRO_ID = i.ID ORDER BY m.MES_REFERENCIA DESC LIMIT 1)';
const ATIVO = "IF(i.ATIVO <> 0, 'S', 'N')";
// Usos (calculados a cada chamada: o banco principal depende da empresa)
const usos = () => ({
	titulos: '(SELECT COUNT(*) FROM ct_receb u WHERE u.INDICE_FINANCEIRO_ID = i.ID)',
	tipos_recebimento: '(SELECT COUNT(*) FROM tip_rece u WHERE u.INDICE_FINANCEIRO_ID = i.ID)',
	locacoes: `(SELECT COUNT(*) FROM ${bancoEmpresa.banco('principal')}.locacoes u WHERE u.LIG_ID_INDICE_FINANCEIRO = i.ID)`,
	reajustes: `(SELECT COUNT(*) FROM ${bancoEmpresa.banco('principal')}.reajuste_aluguel u WHERE u.LIG_ID_INDICE_FINANCEIRO = i.ID)`,
});

/** Campos do filtro avançado. */
function campos() {
	const u = usos();
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Índice', tipo: 'texto', sql: 'i.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Índice', tipo: 'numero', sql: 'i.ID' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Índice', tipo: 'data', sql: 'i.DATA_CADASTRO' },
		ativo: { rotulo: 'Ativo', grupo: 'Índice', tipo: 'sn', sql: ATIVO },
		qtd_meses: { rotulo: 'Quantidade de meses', grupo: 'Índices mensais', tipo: 'numero', sql: MESES },
		ultimo_mes: { rotulo: 'Último mês informado', grupo: 'Índices mensais', tipo: 'data', sql: ULTIMO_MES },
		valor_ultimo_mes: { rotulo: 'Percentual do último mês', grupo: 'Índices mensais', tipo: 'numero', sql: VALOR_ULTIMO_MES },
		titulos: { rotulo: 'Títulos a receber que usam', grupo: 'Uso', tipo: 'numero', sql: u.titulos },
		tipos_recebimento: { rotulo: 'Tipos de recebimento que usam', grupo: 'Uso', tipo: 'numero', sql: u.tipos_recebimento },
		locacoes: { rotulo: 'Locações que usam', grupo: 'Uso', tipo: 'numero', sql: u.locacoes },
		reajustes: { rotulo: 'Reajustes de aluguel que usam', grupo: 'Uso', tipo: 'numero', sql: u.reajustes },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, indice (descrição com o selo de inativo),
 * mes (mm/aaaa), percentual e contagem.
 */
function colunas() {
	const u = usos();
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Índice', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Índice', grupo: 'Índice', tipo: 'indice', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Índice', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		ultimo_mes: { rotulo: 'Último mês', grupo: 'Índices mensais', tipo: 'mes', padrao: true, sql: ULTIMO_MES },
		valor_ultimo_mes: { rotulo: '% do último mês', grupo: 'Índices mensais', tipo: 'percentual', padrao: true, sql: VALOR_ULTIMO_MES },
		qtd_meses: { rotulo: 'Meses', grupo: 'Índices mensais', tipo: 'contagem', padrao: true, sql: MESES },
		titulos: { rotulo: 'Títulos a receber', grupo: 'Uso', tipo: 'contagem', sql: u.titulos },
		tipos_recebimento: { rotulo: 'Tipos de recebimento', grupo: 'Uso', tipo: 'contagem', sql: u.tipos_recebimento },
		locacoes: { rotulo: 'Locações', grupo: 'Uso', tipo: 'contagem', sql: u.locacoes },
		reajustes: { rotulo: 'Reajustes de aluguel', grupo: 'Uso', tipo: 'contagem', sql: u.reajustes },
		ativo: { rotulo: 'Ativo', grupo: 'Índice', tipo: 'sn', dado: 'ativo', ordem: 'ativo' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem índices mensais', definicao: { op: 'E', itens: [{ campo: 'qtd_meses', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem mês informado nos últimos 60 dias', definicao: { op: 'OU', itens: [{ campo: 'ultimo_mes', operador: 'mais_de_dias', valor: 60 }, { campo: 'ultimo_mes', operador: 'vazio' }] } },
	{ nome: 'Usados em títulos a receber', definicao: { op: 'E', itens: [{ campo: 'titulos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /indice_financeiro/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de índices financeiros:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
