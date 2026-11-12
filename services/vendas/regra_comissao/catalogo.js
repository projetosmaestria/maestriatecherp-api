const bancoEmpresa = require('../../../utils/banco_empresa');
const { DIMENSOES } = require('./regras');

/*
 * Expressões SQL, filtro avançado e colunas da grid das regras de comissão. A listagem é SQL direto sobre
 * principal.regras_comis (apelido "r"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = () => bancoEmpresa.banco('principal');
const QTD = (tipo) => `(SELECT COUNT(*) FROM ${PRI()}.itens_regra_comis i WHERE i.REGRA = r.CODIGO AND i.TIPO = '${tipo}')`;
const PRIORIDADE = "(CASE WHEN r.APLIC_PROD = 'E' OR r.APLIC_SERV = 'E' THEN 1 WHEN r.APLIC_PROD = 'C' THEN 2 ELSE 3 END)";
// Ordem da listagem do desktop (ExibirDados do RegrasComis.pas): as mais específicas primeiro
const ORDEM_DESKTOP = `(CASE r.APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END),
	(CASE r.APLIC_SERV WHEN 'E' THEN 1 WHEN 'G' THEN 2 ELSE 3 END),
	(CASE r.SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 WHEN 'S' THEN 4 ELSE 5 END),
	(CASE r.APLIC_TAB WHEN 'E' THEN 1 ELSE 2 END), (CASE r.APLIC_VEND WHEN 'E' THEN 1 ELSE 2 END), (CASE r.APLIC_PGTO WHEN 'E' THEN 1 ELSE 2 END),
	(CASE r.APLIC_SERIES WHEN 'E' THEN 1 ELSE 2 END), (CASE r.APLIC_TRANS WHEN 'E' THEN 1 ELSE 2 END), (CASE r.APLIC_CENTR WHEN 'E' THEN 1 ELSE 2 END),
	(CASE r.APLIC_REG WHEN 'E' THEN 1 WHEN 'C' THEN 2 ELSE 3 END), r.DESCRICAO, r.CODIGO`;
const OPCOES_APLIC = (com = ['G', 'E']) => com.map((v) => ({ valor: v, texto: { G: 'Geral', C: 'Condicional', E: 'Específica', N: 'Não aplicável' }[v] }));

function campos() {
	const c = {
		codigo: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'r.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'r.DESCRICAO' },
		comissao: { rotulo: 'Comissão (%)', grupo: 'Regra', tipo: 'numero', unidade: '%', sql: 'r.COMISSAO' },
		tipo_percentual: { rotulo: 'Tipo do percentual', grupo: 'Regra', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_PERC' },
		prioridade: { rotulo: 'Prioridade', grupo: 'Regra', tipo: 'lista', valorTexto: true, sql: `CAST(${PRIORIDADE} AS CHAR)`, ajuda: '1 = específica, 2 = condicional, 3 = geral (por produto/serviço).' },
		faixa_valor: { rotulo: 'Comissão por faixa de valor', grupo: 'Cálculo', tipo: 'sn', sql: "IF(r.COMISSAO_POR_FAIXA_DE_VALOR = 'S', 'S', 'N')" },
		venda_compartilhada: { rotulo: 'Venda compartilhada', grupo: 'Cálculo', tipo: 'sn', sql: "IF(r.VENDA_COMPART = 'C', 'S', 'N')" },
		indicacao: { rotulo: 'Compartilha com indicação', grupo: 'Cálculo', tipo: 'sn', sql: "IF(r.INDICACAO = 'S', 'S', 'N')" },
		gerar_credito: { rotulo: 'Gera crédito ao cliente', grupo: 'Cálculo', tipo: 'sn', sql: "IF(r.GERAR_CREDITO = 'S', 'S', 'N')" },
		usar_lbv: { rotulo: 'Usa LBV', grupo: 'Cálculo', tipo: 'sn', sql: "IF(r.USAR_LBV = 'S', 'S', 'N')" },
		limitar_teto: { rotulo: 'Limita o teto da comissão', grupo: 'Cálculo', tipo: 'sn', sql: "IF(r.LIMIT_COMIS = 'S', 'S', 'N')" },
		rentabilidade: { rotulo: 'Condição de rentabilidade', grupo: 'Condições', tipo: 'sn', sql: "IF(r.RENTAB = 'S', 'S', 'N')" },
		desconto: { rotulo: 'Condição de desconto', grupo: 'Condições', tipo: 'sn', sql: "IF(r.DESCONTO = 'S', 'S', 'N')" },
		icms: { rotulo: 'Condição de ICMS', grupo: 'Condições', tipo: 'sn', sql: "IF(r.ICMS = 'S', 'S', 'N')" },
		prazo: { rotulo: 'Condição de prazo', grupo: 'Condições', tipo: 'sn', sql: "IF(r.PRAZO = 'S', 'S', 'N')" },
		vendedor: {
			rotulo: 'Vale para o vendedor', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/colaborador/', titulo: 'Selecionar vendedor' },
			ajuda: 'Regras gerais para vendedores ou específicas com ele na lista.',
			emLista: (v) => `(r.APLIC_VEND = 'G' OR EXISTS (SELECT 1 FROM ${PRI()}.itens_regra_comis i WHERE i.REGRA = r.CODIGO AND i.TIPO = 'V' AND i.COD_ITEM IN (${v})))`,
		},
		produto: {
			rotulo: 'Produto específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/produto/', titulo: 'Selecionar produto' },
			emLista: (v) => `(r.APLIC_PROD = 'E' AND r.SUBAPLIC_PROD = 'P' AND EXISTS (SELECT 1 FROM ${PRI()}.itens_regra_comis i WHERE i.REGRA = r.CODIGO AND i.TIPO = 'P' AND i.COD_ITEM IN (${v})))`,
		},
	};
	for (const d of DIMENSOES) {
		c[`aplic_${d.chave}`] = { rotulo: `Aplicação: ${d.rotulo.toLowerCase()}`, grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: `r.${d.coluna}` };
	}
	return c;
}

/** Opções das listas do filtro avançado. */
function opcoes() {
	const o = {
		tipo_percentual: [{ valor: 'F', texto: 'Fixo' }, { valor: 'V', texto: 'Variável' }],
		prioridade: [{ valor: '1', texto: '1 - Específica' }, { valor: '2', texto: '2 - Condicional' }, { valor: '3', texto: '3 - Geral' }],
	};
	for (const d of DIMENSOES) o[`aplic_${d.chave}`] = OPCOES_APLIC(d.aplicacoes);
	return o;
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, descrição, comissão, aplicação em produtos e
 * serviços) mais a prioridade e o resumo das outras dimensões. Tipos próprios: regra, prioridade, aplicacao, condicoes.
 */
function colunas() {
	const c = {
		prioridade: { rotulo: 'Prior.', grupo: 'Regra', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		codigo: { rotulo: 'Cód.', grupo: 'Regra', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		comissao: { rotulo: 'Comissão', grupo: 'Regra', tipo: 'comissao', padrao: true, dado: 'comissao', ordem: 'comissao' },
		produtos: { rotulo: 'Produtos', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'produtos' },
		servicos: { rotulo: 'Serviços', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'servicos' },
		vendedores: { rotulo: 'Vendedores', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'vendedores' },
		outras: { rotulo: 'Outras aplicações', grupo: 'Aplicação', tipo: 'outras', padrao: true, dado: 'outras' },
		condicoes: { rotulo: 'Condições', grupo: 'Condições', tipo: 'condicoes', padrao: true, dado: 'condicoes' },
		incidencia: { rotulo: 'Incidência (%)', grupo: 'Cálculo', tipo: 'numero', sql: 'r.INCIDENCIA' },
		lbv: { rotulo: 'LBV base', grupo: 'Cálculo', tipo: 'numero', sql: "IF(r.USAR_LBV = 'S', r.LBV_BASE, NULL)" },
		faixa_valor: { rotulo: 'Por faixa de valor', grupo: 'Cálculo', tipo: 'sn', sql: "IF(r.COMISSAO_POR_FAIXA_DE_VALOR = 'S', 'S', 'N')" },
		venda_compartilhada: { rotulo: 'Compartilhada', grupo: 'Cálculo', tipo: 'sn', sql: "IF(r.VENDA_COMPART = 'C', 'S', 'N')" },
		indicacao: { rotulo: 'Indicação', grupo: 'Cálculo', tipo: 'sn', sql: "IF(r.INDICACAO = 'S', 'S', 'N')" },
		gerar_credito: { rotulo: 'Crédito ao cliente', grupo: 'Cálculo', tipo: 'sn', sql: "IF(r.GERAR_CREDITO = 'S', 'S', 'N')" },
	};
	return c;
}

const ORDENACOES = () => ({ prioridade: `${PRIORIDADE}, ${ORDEM_DESKTOP}`, codigo: 'r.CODIGO', descricao: 'r.DESCRICAO', comissao: 'r.COMISSAO' });

const ATALHOS = [
	{ nome: 'Por vendedor específico', definicao: { op: 'E', itens: [{ campo: 'aplic_vendedores', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Por produtos específicos', definicao: { op: 'E', itens: [{ campo: 'aplic_produtos', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Com faixas de valor', definicao: { op: 'E', itens: [{ campo: 'faixa_valor', operador: 'sim' }] } },
	{ nome: 'Venda compartilhada', definicao: { op: 'E', itens: [{ campo: 'venda_compartilhada', operador: 'sim' }] } },
	{ nome: 'Com condição de desconto', definicao: { op: 'E', itens: [{ campo: 'desconto', operador: 'sim' }] } },
];

module.exports = { PRI, QTD, PRIORIDADE, ORDEM_DESKTOP, campos, opcoes, colunas, ORDENACOES, ATALHOS };
