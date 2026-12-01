const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid das regras de desconto. A listagem é SQL direto sobre
 * publico.regras_desconto (apelido "r"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRIORIDADE = "(CASE r.APLICACAO_PRODUTO WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END)";
// Ordem da listagem do desktop (uFrmConsultaRegraDesconto): prioridade do produto, a lista da específica e a descrição
const ORDEM_DESKTOP = `${PRIORIDADE}, (CASE r.SUBAPLICACAO_PRODUTO WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 WHEN 'S' THEN 4 ELSE 5 END), r.DESCRICAO, r.ID`;
// Situação da validade: 'I' indefinida, 'V' vigente (vale até a data), 'E' encerrada
const SITUACAO_VALIDADE = "(CASE WHEN r.VALIDADE_DESCONTO <> 'DEFINIDA' OR r.DATA_VALIDADE_DESCONTO IS NULL THEN 'I' WHEN r.DATA_VALIDADE_DESCONTO >= CURDATE() THEN 'V' ELSE 'E' END)";
const ITEM_NA_LISTA = (lista, valores) => `(r.APLICACAO_PRODUTO = 'E' AND r.SUBAPLICACAO_PRODUTO = '${lista}' AND EXISTS (SELECT 1 FROM ${PUB()}.itens_regra_desconto i
	WHERE i.REGRA_DESCONTO_ID = r.ID AND i.TIPO = 'P' AND i.COD_ITEM IN (${valores})))`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'r.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'r.DESCRICAO' },
		prioridade: { rotulo: 'Prioridade', grupo: 'Regra', tipo: 'lista', valorTexto: true, sql: `CAST(${PRIORIDADE} AS CHAR)`, ajuda: '1 = específica, 2 = condicional, 3 = geral, 4 = não aplicável.' },
		tipo_desconto: { rotulo: 'Tipo de desconto', grupo: 'Desconto', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_DESCONTO' },
		valor_desconto: { rotulo: 'Valor do desconto', grupo: 'Desconto', tipo: 'numero', sql: 'r.VALOR_DESCONTO', ajuda: 'Em R$ ou %, conforme o tipo de desconto.' },
		tipo_quantidade: { rotulo: 'Quantidade de produtos', grupo: 'Desconto', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_QUANTIDADE_PRODUTOS' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Desconto', tipo: 'numero', sql: 'r.QUANTIDADE_PRODUTOS' },
		aplicar_produtos: { rotulo: 'Aplicar em', grupo: 'Desconto', tipo: 'lista', valorTexto: true, sql: 'r.APLICAR_PRODUTOS' },
		situacao_validade: { rotulo: 'Validade', grupo: 'Validade', tipo: 'lista', valorTexto: true, sql: SITUACAO_VALIDADE },
		data_validade: { rotulo: 'Data de validade', grupo: 'Validade', tipo: 'data', sql: "IF(r.VALIDADE_DESCONTO = 'DEFINIDA', r.DATA_VALIDADE_DESCONTO, NULL)" },
		aplicacao_produto: { rotulo: 'Aplicação nos produtos', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLICACAO_PRODUTO' },
		lista_especifica: { rotulo: 'Específica por', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: "IF(r.APLICACAO_PRODUTO = 'E', r.SUBAPLICACAO_PRODUTO, '')" },
		aplicacao_empresa: { rotulo: 'Aplicação nas empresas', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLICACAO_EMPRESA' },
		empresa: {
			rotulo: 'Vale para a empresa', grupo: 'Aplicação', tipo: 'lista', sql: 'r.ID', ajuda: 'Regras gerais ou específicas com a empresa na lista.',
			emLista: (v) => `(IFNULL(r.APLICACAO_EMPRESA, 'GERAL') <> 'ESPECIFICO' OR EXISTS (SELECT 1 FROM ${PUB()}.empresas_regra_desconto e WHERE e.REGRA_DESCONTO_ID = r.ID AND e.EMPRESA_ID IN (${v})))`,
		},
		produto: {
			rotulo: 'Produto específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.ID', busca: { endpoint: '/produto/', titulo: 'Selecionar produto' },
			emLista: (v) => ITEM_NA_LISTA('P', v),
		},
		grupo: {
			rotulo: 'Grupo específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.ID', busca: { endpoint: '/grupo/', titulo: 'Selecionar grupo' },
			emLista: (v) => ITEM_NA_LISTA('G', v),
		},
		marca: {
			rotulo: 'Marca específica na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.ID', busca: { endpoint: '/marca/', titulo: 'Selecionar marca' },
			emLista: (v) => ITEM_NA_LISTA('M', v),
		},
	};
}

/** Opções das listas do filtro avançado. `empresas` = [{ valor, texto }] do banco (a lista da empresa). */
function opcoes(empresas = []) {
	return {
		prioridade: [{ valor: '1', texto: '1 - Específica' }, { valor: '2', texto: '2 - Condicional' }, { valor: '3', texto: '3 - Geral' }, { valor: '4', texto: '4 - Não aplicável' }],
		tipo_desconto: [{ valor: 'PERCENTUAL', texto: 'Percentual (%)' }, { valor: 'VALOR', texto: 'Valor (R$)' }],
		tipo_quantidade: [{ valor: 'ACIMA', texto: 'Acima de' }, { valor: 'CADA', texto: 'A cada' }],
		aplicar_produtos: [{ valor: 'TODOS', texto: 'Todos os produtos' }, { valor: 'ULTIMO', texto: 'Somente o último produto' }],
		situacao_validade: [{ valor: 'I', texto: 'Indefinida' }, { valor: 'V', texto: 'Vigente (até a data)' }, { valor: 'E', texto: 'Encerrada' }],
		aplicacao_produto: [{ valor: 'E', texto: 'Específica' }, { valor: 'C', texto: 'Condicional' }, { valor: 'G', texto: 'Geral' }, { valor: 'N', texto: 'Não aplicável' }],
		lista_especifica: [{ valor: 'P', texto: 'Produtos' }, { valor: 'C', texto: 'Classificações fiscais' }, { valor: 'G', texto: 'Grupos' }, { valor: 'M', texto: 'Marcas' }, { valor: 'S', texto: 'Subgrupos' }],
		aplicacao_empresa: [{ valor: 'GERAL', texto: 'Todas as empresas' }, { valor: 'ESPECIFICO', texto: 'Empresas específicas' }],
		empresa: empresas,
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, descrição, quantidade, desconto, aplicar em,
 * aplicação nos produtos) mais a prioridade, as empresas e a validade. Tipos próprios: regra, prioridade, desconto,
 * quantidade, produtos, empresas, validade.
 */
function colunas() {
	return {
		prioridade: { rotulo: 'Prior.', grupo: 'Regra', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		codigo: { rotulo: 'Cód.', grupo: 'Regra', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		desconto: { rotulo: 'Desconto', grupo: 'Desconto', tipo: 'desconto', padrao: true, dado: 'valor_desconto', ordem: 'desconto' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Desconto', tipo: 'quantidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		produtos: { rotulo: 'Produtos', grupo: 'Aplicação', tipo: 'produtos', padrao: true, dado: 'produtos' },
		empresas: { rotulo: 'Empresas', grupo: 'Aplicação', tipo: 'empresas', padrao: true, dado: 'empresas' },
		validade: { rotulo: 'Validade', grupo: 'Validade', tipo: 'validade', padrao: true, dado: 'validade', ordem: 'validade' },
		aplicar_produtos: { rotulo: 'Aplicar em', grupo: 'Desconto', tipo: 'texto', sql: "IF(r.APLICAR_PRODUTOS = 'ULTIMO', 'Somente o último produto', 'Todos os produtos')" },
		tipo_desconto: { rotulo: 'Tipo de desconto', grupo: 'Desconto', tipo: 'texto', sql: "IF(r.TIPO_DESCONTO = 'VALOR', 'Valor (R$)', 'Percentual (%)')" },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({
	prioridade: [ORDEM_DESKTOP], codigo: ['r.ID'], descricao: ['r.DESCRICAO'], desconto: ['r.TIPO_DESCONTO', 'r.VALOR_DESCONTO'], quantidade: ['r.QUANTIDADE_PRODUTOS'],
	validade: ["IF(r.VALIDADE_DESCONTO = 'DEFINIDA', r.DATA_VALIDADE_DESCONTO, '9999-12-31')"],
});

const ATALHOS = [
	{ nome: 'Vigentes ou sem validade', definicao: { op: 'E', itens: [{ campo: 'situacao_validade', operador: 'em', valor: ['I', 'V'] }, { campo: 'aplicacao_produto', operador: 'nao_em', valor: ['N'] }] } },
	{ nome: 'Validade encerrada', definicao: { op: 'E', itens: [{ campo: 'situacao_validade', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Não aplicáveis (desligadas)', definicao: { op: 'E', itens: [{ campo: 'aplicacao_produto', operador: 'em', valor: ['N'] }] } },
	{ nome: 'Por produtos específicos', definicao: { op: 'E', itens: [{ campo: 'aplicacao_produto', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Por empresas específicas', definicao: { op: 'E', itens: [{ campo: 'aplicacao_empresa', operador: 'em', valor: ['ESPECIFICO'] }] } },
];

module.exports = { PUB, PRIORIDADE, ORDEM_DESKTOP, SITUACAO_VALIDADE, campos, opcoes, colunas, ORDENACOES, ATALHOS };
