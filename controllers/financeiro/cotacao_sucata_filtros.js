const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Cotação de sucata
 * (services/financeiro/cotacao_sucata.js, SQL sobre cotacao_sucata com o apelido "c").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

// Cotação imediatamente anterior (por data) e a variação em relação a ela
const ANTERIOR = '(SELECT a.VALOR FROM cotacao_sucata a WHERE a.DATA < c.DATA ORDER BY a.DATA DESC LIMIT 1)';
const VARIACAO = `ROUND((c.VALOR / NULLIF(${ANTERIOR}, 0) - 1) * 100, 2)`;
const DIA_SEMANA = "ELT(DAYOFWEEK(c.DATA), 'Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado')";

/** Campos do filtro avançado. */
function campos() {
	return {
		data: { rotulo: 'Data', grupo: 'Cotação', tipo: 'data', sql: 'c.DATA' },
		valor: { rotulo: 'Valor', grupo: 'Cotação', tipo: 'numero', sql: 'c.VALOR' },
		codigo: { rotulo: 'Código', grupo: 'Cotação', tipo: 'numero', sql: 'c.ID' },
		variacao: { rotulo: 'Variação sobre a anterior (%)', grupo: 'Comparação', tipo: 'numero', sql: VARIACAO },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, cotacao_data (data com o selo de vigente) e percentual. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Cotação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		data: { rotulo: 'Data', grupo: 'Cotação', tipo: 'cotacao_data', fixa: true, padrao: true, dado: 'data', ordem: 'data' },
		valor: { rotulo: 'Valor', grupo: 'Cotação', tipo: 'moeda', fixa: true, padrao: true, dado: 'valor', ordem: 'valor' },
		variacao: { rotulo: 'Variação', grupo: 'Comparação', tipo: 'percentual', padrao: true, sql: VARIACAO },
		valor_anterior: { rotulo: 'Cotação anterior', grupo: 'Comparação', tipo: 'moeda', sql: ANTERIOR },
		dia_semana: { rotulo: 'Dia da semana', grupo: 'Cotação', tipo: 'texto', sql: DIA_SEMANA },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Últimos 12 meses', definicao: { op: 'E', itens: [{ campo: 'data', operador: 'ultimos_dias', valor: 365 }] } },
	{ nome: 'Alta sobre a anterior', definicao: { op: 'E', itens: [{ campo: 'variacao', operador: 'maior', valor: 0 }] } },
	{ nome: 'Queda sobre a anterior', definicao: { op: 'E', itens: [{ campo: 'variacao', operador: 'menor', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /cotacao_sucata/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de cotações de sucata:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
