const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Despesas de viagem
 * (services/financeiro/despesa_viagem.js, SQL sobre despesas_viagem com o apelido "d").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 * { itens: false } quando o banco não tem item_solicitacao_viagem (as contagens viram 0).
 */

const ATIVO = "IF(d.ATIVO = 'N', 'N', 'S')";
// Solicitações de viagem que usam a despesa
const SOLICITACOES = ({ itens = true } = {}) => (itens
	? '(SELECT COUNT(DISTINCT i.SOLICITACAO_VIAGEM_ID) FROM item_solicitacao_viagem i WHERE i.DESPESAS_VIAGEM_ID = d.ID)'
	: '0');

/** Campos do filtro avançado. */
function campos(estrutura = {}) {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Despesa', tipo: 'texto', sql: "IFNULL(d.DESCRICAO, '')" },
		codigo: { rotulo: 'Código', grupo: 'Despesa', tipo: 'numero', sql: 'd.ID' },
		valor: { rotulo: 'Valor', grupo: 'Despesa', tipo: 'numero', sql: 'IFNULL(d.VALOR, 0)' },
		ativo: { rotulo: 'Ativa', grupo: 'Despesa', tipo: 'sn', sql: ATIVO },
		solicitacoes: { rotulo: 'Solicitações de viagem com a despesa', grupo: 'Uso', tipo: 'numero', sql: SOLICITACOES(estrutura) },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, despesa (descrição com o selo de inativa) e contagem. */
function colunas(estrutura = {}) {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Despesa', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Despesa', grupo: 'Despesa', tipo: 'despesa', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		valor: { rotulo: 'Valor', grupo: 'Despesa', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		ativo: { rotulo: 'Ativa', grupo: 'Despesa', tipo: 'sn', padrao: true, dado: 'ativo', ordem: 'ativo' },
		solicitacoes: { rotulo: 'Solicitações', grupo: 'Uso', tipo: 'contagem', sql: SOLICITACOES(estrutura) },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem valor padrão', definicao: { op: 'E', itens: [{ campo: 'valor', operador: 'igual', valor: 0 }] } },
	{ nome: 'Usadas em solicitações', definicao: { op: 'E', itens: [{ campo: 'solicitacoes', operador: 'maior', valor: 0 }] } },
	{ nome: 'Nunca usadas', definicao: { op: 'E', itens: [{ campo: 'solicitacoes', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /despesa_viagem/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de despesas de viagem:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
