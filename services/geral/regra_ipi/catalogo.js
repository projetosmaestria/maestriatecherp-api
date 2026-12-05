const bancoEmpresa = require('../../../utils/banco_empresa');
const t = require('./tabelas');

/*
 * Expressões SQL, filtro avançado e colunas da grid das regras de IPI e II. A listagem é SQL direto sobre
 * publico.regras_ipi_ii (apelido "r"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRIORIDADE = "(CASE r.APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 ELSE 3 END)";
// Ordem do cálculo (services/fiscal/tributacao/regras/ipi.js): transação, produtos, lista da específica e cidades primeiro
const ORDEM_DESKTOP = `(CASE r.APLIC_TRANS WHEN 'E' THEN 1 WHEN 'G' THEN 2 ELSE 3 END), ${PRIORIDADE},
	(CASE r.SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END), (CASE r.APLIC_LOCAL WHEN 'E' THEN 1 ELSE 2 END),
	r.ENT_SAI DESC, r.DOMINIO DESC, r.TIPO_TRANS DESC, r.FILIAL DESC, r.DESCRICAO, r.CODIGO`;
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const ITEM_NA_LISTA = (condicao, tipo, valores) => `(${condicao} AND EXISTS (SELECT 1 FROM ${PUB()}.itens_regra_ipi_ii i WHERE i.REGRA = r.CODIGO AND i.TIPO = '${tipo}' AND i.COD_ITEM IN (${valores})))`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'r.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'r.DESCRICAO' },
		prioridade: { rotulo: 'Prioridade (produtos)', grupo: 'Regra', tipo: 'lista', valorTexto: true, sql: `CAST(${PRIORIDADE} AS CHAR)`, ajuda: '1 = específica, 2 = condicional, 3 = geral.' },
		data_regra: { rotulo: 'Última alteração', grupo: 'Regra', tipo: 'data', sql: 'DATE(r.DATA_REGRA)' },
		ent_sai: { rotulo: 'Entrada/saída', grupo: 'Operação', tipo: 'lista', valorTexto: true, sql: 'r.ENT_SAI' },
		dominio: { rotulo: 'Domínio', grupo: 'Operação', tipo: 'lista', valorTexto: true, sql: 'r.DOMINIO' },
		tipo_trans: { rotulo: 'Tipo de transação', grupo: 'Operação', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_TRANS' },
		filial: { rotulo: 'Empresa', grupo: 'Operação', tipo: 'lista', sql: 'r.FILIAL', ajuda: 'Regras de todas as empresas ou da empresa escolhida.', emLista: (v) => `(r.FILIAL = 0 OR r.FILIAL IN (${v}))` },
		regime_emit: { rotulo: 'Regime do emitente', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.REGIME_EMIT' },
		regime_dest: { rotulo: 'Regime do destinatário', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.REGIME_DEST' },
		consumidor_final: { rotulo: 'Consumidor final', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CONSUM_FINAL' },
		uf: {
			rotulo: 'Vale para a UF do destinatário', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CODIGO', ajuda: 'Regras de todas as UFs ou com a UF escolhida.',
			emLista: (v) => `EXISTS (SELECT 1 FROM ${PUB()}.itens_regra_ipi_ii_uf u WHERE u.REGRA_IPI_II_ID = r.CODIGO AND (u.UF = '*' OR u.UF IN (${v})))`,
		},
		cst: { rotulo: 'CST do IPI', grupo: 'IPI', tipo: 'lista', valorTexto: true, sql: 'r.CST_IPI' },
		tipo_tributacao: { rotulo: 'Modo de tributação', grupo: 'IPI', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_TRIBUT_IPI' },
		aliquota: { rotulo: 'Alíquota / valor do IPI', grupo: 'IPI', tipo: 'numero', sql: 'r.ALIQ_VAL_IPI' },
		livro: { rotulo: 'Livro fiscal', grupo: 'IPI', tipo: 'lista', valorTexto: true, sql: 'r.LIVRO_FISC_IPI' },
		creditar: { rotulo: 'Credita o IPI', grupo: 'IPI', tipo: 'sn', sql: "IF(r.CREDITAR_IPI = 'S', 'S', 'N')" },
		enquadramento: { rotulo: 'Enquadramento legal', grupo: 'IPI', tipo: 'texto', sql: 'r.ENQ_LEGAL' },
		tec: { rotulo: 'Alíquota do II (TEC)', grupo: 'II', tipo: 'numero', sql: 'r.TEC' },
		aplic_prod: { rotulo: 'Aplicação nos produtos', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_PROD' },
		lista_produto: { rotulo: 'Específica por', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: "IF(r.APLIC_PROD = 'E', r.SUBAPLIC_PROD, '')" },
		aplic_local: { rotulo: 'Aplicação nas cidades', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_LOCAL' },
		aplic_trans: { rotulo: 'Aplicação nas transações', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_TRANS' },
		produto: {
			rotulo: 'Produto específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/produto/', titulo: 'Selecionar produto' },
			emLista: (v) => ITEM_NA_LISTA("r.APLIC_PROD = 'E' AND r.SUBAPLIC_PROD = 'P'", 'P', v),
		},
		classificacao_fiscal: {
			rotulo: 'Classificação fiscal na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/class_fiscal/', titulo: 'Selecionar classificação fiscal' },
			emLista: (v) => ITEM_NA_LISTA("r.APLIC_PROD = 'E' AND r.SUBAPLIC_PROD = 'C'", 'P', v),
		},
	};
}

/** Opções das listas do filtro avançado. `empresas` = [{ valor, texto }] do banco. */
function opcoesFiltro(empresas = []) {
	return {
		prioridade: [{ valor: '1', texto: '1 - Específica' }, { valor: '2', texto: '2 - Condicional' }, { valor: '3', texto: '3 - Geral' }],
		ent_sai: opcoes(t.ENTRADA_SAIDA), dominio: opcoes(t.DOMINIOS), tipo_trans: opcoes(t.TRANSACOES), filial: empresas,
		regime_emit: opcoes(t.REGIMES), regime_dest: opcoes(t.REGIMES), consumidor_final: opcoes(t.SIM_NAO),
		uf: t.UFS.map((u) => ({ valor: u, texto: u })),
		cst: [...t.CSTS.E, ...t.CSTS.S].map(([valor, texto]) => ({ valor, texto: `${valor} - ${texto}` })),
		tipo_tributacao: opcoes(t.TRIBUTACOES), livro: opcoes(t.LIVROS),
		aplic_prod: opcoes({ E: 'Específica', C: 'Condicional', G: 'Geral' }),
		lista_produto: Object.entries(t.LISTAS_PRODUTO).map(([valor, l]) => ({ valor, texto: l.rotulo })),
		aplic_local: opcoes({ E: 'Específica', G: 'Geral' }), aplic_trans: opcoes({ E: 'Específica', G: 'Geral', N: 'Não aplicável' }),
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, descrição, entrada/saída, domínio, transação,
 * aplicações; a empresa é opcional) mais a prioridade e o CST com o IPI. Tipos próprios: prioridade, regra, operacao, ipi, aplicacao.
 */
function colunas() {
	return {
		prioridade: { rotulo: 'Prior.', grupo: 'Regra', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		codigo: { rotulo: 'Cód.', grupo: 'Regra', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		operacao: { rotulo: 'Operação', grupo: 'Operação', tipo: 'operacao', padrao: true, dado: 'operacao' },
		ipi: { rotulo: 'CST / IPI', grupo: 'IPI', tipo: 'ipi', padrao: true, dado: 'texto_ipi', ordem: 'cst' },
		produtos: { rotulo: 'Produtos', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'produtos' },
		transacoes: { rotulo: 'Transações', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'transacoes' },
		destino: { rotulo: 'Destino', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'destino' },
		empresa: { rotulo: 'Empresa', grupo: 'Operação', tipo: 'texto', dado: 'texto_empresa', ordem: 'empresa' },
		emitente: { rotulo: 'Emitente', grupo: 'Emitente e destinatário', tipo: 'texto', dado: 'texto_emitente' },
		destinatario: { rotulo: 'Destinatário', grupo: 'Emitente e destinatário', tipo: 'texto', dado: 'texto_destinatario' },
		livro: { rotulo: 'Livro fiscal', grupo: 'IPI', tipo: 'texto', sql: t.casos('r.LIVRO_FISC_IPI', t.LIVROS) },
		creditar: { rotulo: 'Credita o IPI', grupo: 'IPI', tipo: 'sn', sql: "IF(r.CREDITAR_IPI = 'S', 'S', 'N')" },
		enquadramento: { rotulo: 'Enquadramento', grupo: 'IPI', tipo: 'texto', sql: 'r.ENQ_LEGAL' },
		tec: { rotulo: 'II (TEC %)', grupo: 'II', tipo: 'numero', sql: "IF(r.DOMINIO = 'N', NULL, r.TEC)" },
		data_regra: { rotulo: 'Última alteração', grupo: 'Regra', tipo: 'data', sql: "IF(r.DATA_REGRA > '1900-01-01', DATE(r.DATA_REGRA), NULL)" },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({
	codigo: ['r.CODIGO'], descricao: ['r.DESCRICAO'], cst: ['r.CST_IPI'], ipi: ['r.TIPO_TRIBUT_IPI', 'r.ALIQ_VAL_IPI'], empresa: ['r.FILIAL'],
});

const ATALHOS = [
	{ nome: 'Saídas', definicao: { op: 'E', itens: [{ campo: 'ent_sai', operador: 'em', valor: ['S'] }] } },
	{ nome: 'Entradas', definicao: { op: 'E', itens: [{ campo: 'ent_sai', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Saídas tributadas (CST 50)', definicao: { op: 'E', itens: [{ campo: 'cst', operador: 'em', valor: ['50'] }] } },
	{ nome: 'Por produtos específicos', definicao: { op: 'E', itens: [{ campo: 'aplic_prod', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Por transações específicas', definicao: { op: 'E', itens: [{ campo: 'aplic_trans', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Importação (com II)', definicao: { op: 'E', itens: [{ campo: 'tec', operador: 'maior', valor: 0 }] } },
];

module.exports = { PUB, PRIORIDADE, ORDEM_DESKTOP, campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
