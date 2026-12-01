const bancoEmpresa = require('../../../utils/banco_empresa');
const { DIMENSOES, ETAPAS } = require('./regras');

/*
 * Expressões SQL, filtro avançado e colunas da grid das exceções de bloqueio de vendas. A listagem é SQL direto
 * sobre principal.regras_liberacao (apelido "r"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PRIORIDADE = "(CASE WHEN r.APLIC_PROD = 'E' OR r.APLIC_SERV = 'E' THEN 1 WHEN r.APLIC_PROD = 'C' THEN 2 ELSE 3 END)";
// Validade: 'S' sem validade, 'V' vigente hoje, 'F' futura, 'E' encerrada
const SITUACAO_VALIDADE = `(CASE WHEN r.DATA <> 'S' OR (r.DATA_INICIAL < '1900-01-01' AND r.DATA_FINAL < '1900-01-01') THEN 'S'
	WHEN r.DATA_FINAL >= '1900-01-01' AND DATE(r.DATA_FINAL) < CURDATE() THEN 'E'
	WHEN r.DATA_INICIAL >= '1900-01-01' AND DATE(r.DATA_INICIAL) > CURDATE() THEN 'F' ELSE 'V' END)`;
const OPCOES_APLIC = (com) => com.map((v) => ({ valor: v, texto: { G: 'Geral', C: 'Condicional', E: 'Específica' }[v] }));
const ITEM_NA_LISTA = (condicao, tipo, valores) => `(${condicao} AND EXISTS (SELECT 1 FROM ${PRI()}.itens_regra_liberacao i WHERE i.REGRA = r.CODIGO AND i.TIPO = '${tipo}' AND i.COD_ITEM IN (${valores})))`;

function campos() {
	const c = {
		codigo: { rotulo: 'Código', grupo: 'Exceção', tipo: 'numero', sql: 'r.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Exceção', tipo: 'texto', sql: 'r.DESCRICAO' },
		ativo: { rotulo: 'Ativa', grupo: 'Exceção', tipo: 'sn', sql: "IF(r.ATIVO = 'N', 'N', 'S')" },
		prioridade: { rotulo: 'Prioridade', grupo: 'Exceção', tipo: 'lista', valorTexto: true, sql: `CAST(${PRIORIDADE} AS CHAR)`, ajuda: '1 = específica por produto ou serviço, 2 = condicional por produto, 3 = geral.' },
		situacao_validade: { rotulo: 'Validade', grupo: 'Condições', tipo: 'lista', valorTexto: true, sql: SITUACAO_VALIDADE },
		faixa_valor: { rotulo: 'Com faixa de valores', grupo: 'Condições', tipo: 'sn', sql: "IF(r.VALOR = 'S', 'S', 'N')" },
		...Object.fromEntries(ETAPAS.map((e) => [`etapa_${e.chave}`, { rotulo: `Libera: ${e.rotulo.toLowerCase()}`, grupo: 'Etapas', tipo: 'sn', sql: `IF(r.${e.coluna} = 'S', 'S', 'N')` }])),
		cliente: {
			rotulo: 'Vale para o cliente', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' },
			ajuda: 'Exceções gerais ou condicionais para clientes, ou específicas com o cliente na lista.',
			emLista: (v) => `(r.APLIC_REG <> 'E' OR (r.SUBAPLIC_REG = 'C' AND EXISTS (SELECT 1 FROM ${PRI()}.itens_regra_liberacao i WHERE i.REGRA = r.CODIGO AND i.TIPO = 'R' AND i.COD_ITEM IN (${v}))))`,
		},
		vendedor: {
			rotulo: 'Vale para o vendedor', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/colaborador/', titulo: 'Selecionar vendedor' },
			emLista: (v) => `(r.APLIC_VEND = 'G' OR EXISTS (SELECT 1 FROM ${PRI()}.itens_regra_liberacao i WHERE i.REGRA = r.CODIGO AND i.TIPO = 'V' AND i.COD_ITEM IN (${v})))`,
		},
		produto: {
			rotulo: 'Produto específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/produto/', titulo: 'Selecionar produto' },
			emLista: (v) => ITEM_NA_LISTA("r.APLIC_PROD = 'E' AND r.SUBAPLIC_PROD = 'P'", 'P', v),
		},
	};
	for (const d of DIMENSOES) c[`aplic_${d.chave}`] = { rotulo: `Aplicação: ${d.rotulo.toLowerCase()}`, grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: `r.${d.coluna}` };
	return c;
}

/** Opções das listas do filtro avançado. */
function opcoes() {
	const o = {
		prioridade: [{ valor: '1', texto: '1 - Específica' }, { valor: '2', texto: '2 - Condicional' }, { valor: '3', texto: '3 - Geral' }],
		situacao_validade: [{ valor: 'S', texto: 'Sem validade' }, { valor: 'V', texto: 'Vigente hoje' }, { valor: 'F', texto: 'Começa depois de hoje' }, { valor: 'E', texto: 'Encerrada' }],
	};
	for (const d of DIMENSOES) o[`aplic_${d.chave}`] = OPCOES_APLIC(d.aplicacoes);
	return o;
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, descrição, ativa, etapas, aplicação em produtos e
 * serviços) mais a prioridade, os clientes, as outras dimensões e as condições. Tipos próprios: prioridade, excecao,
 * etapas, aplicacao, outras, condicoes.
 */
function colunas() {
	return {
		prioridade: { rotulo: 'Prior.', grupo: 'Exceção', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		codigo: { rotulo: 'Cód.', grupo: 'Exceção', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Exceção', tipo: 'excecao', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		etapas: { rotulo: 'Libera em', grupo: 'Etapas', tipo: 'etapas', padrao: true, dado: 'etapas' },
		clientes: { rotulo: 'Clientes', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'clientes' },
		produtos: { rotulo: 'Produtos', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'produtos' },
		servicos: { rotulo: 'Serviços', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'servicos' },
		outras: { rotulo: 'Outras aplicações', grupo: 'Aplicação', tipo: 'outras', padrao: true, dado: 'outras' },
		condicoes: { rotulo: 'Validade e valores', grupo: 'Condições', tipo: 'condicoes', padrao: true, dado: 'condicoes' },
		ativo: { rotulo: 'Ativa', grupo: 'Exceção', tipo: 'sn', sql: "IF(r.ATIVO = 'N', 'N', 'S')" },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDEM_DESKTOP = `r.DESCRICAO, r.CODIGO`;
const ORDENACOES = () => ({ prioridade: [PRIORIDADE, 'r.DESCRICAO'], codigo: ['r.CODIGO'], descricao: ['r.DESCRICAO'] });

const ATALHOS = [
	{ nome: 'Ativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }] } },
	{ nome: 'Inativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
	{ nome: 'Validade encerrada', definicao: { op: 'E', itens: [{ campo: 'situacao_validade', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Por clientes específicos', definicao: { op: 'E', itens: [{ campo: 'aplic_clientes', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Liberam o faturamento', definicao: { op: 'OU', itens: [{ campo: 'etapa_faturamento_inicio', operador: 'sim' }, { campo: 'etapa_faturamento_fim', operador: 'sim' }] } },
];

module.exports = { PRI, PRIORIDADE, SITUACAO_VALIDADE, ORDEM_DESKTOP, campos, opcoes, colunas, ORDENACOES, ATALHOS };
