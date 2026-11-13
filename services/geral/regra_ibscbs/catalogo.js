const bancoEmpresa = require('../../../utils/banco_empresa');
const t = require('./tabelas');

/*
 * Expressões SQL, filtro avançado e colunas da grid das regras de IBS e CBS. A listagem é SQL direto sobre
 * principal.regra_ibscbs (apelido "r"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PRIORIDADE = "(CASE WHEN r.DOCUMENTO_FISCAL = 'CTE' THEN 0 WHEN r.APLICACAO_PRODUTO = 'E' THEN 1 WHEN r.APLICACAO_PRODUTO = 'C' THEN 2 WHEN r.APLICACAO_PRODUTO = 'G' THEN 3 ELSE 4 END)";
// Ordem do cálculo (services/fiscal/tributacao/regras/ibscbs.js): transação, produtos, lista da específica, cidades e
// atividade primeiro; o CT-e no fim
const ORDEM_DESKTOP = `(r.DOCUMENTO_FISCAL = 'CTE'), (CASE r.APLICACAO_TRANSACAO WHEN 'E' THEN 1 ELSE 2 END), ${PRIORIDADE},
	(CASE r.SUBAPLICACAO_PRODUTO WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END), (CASE r.APLICACAO_LOCAL WHEN 'E' THEN 1 ELSE 2 END),
	(CASE r.APLICACAO_ATIVIDADE WHEN 'E' THEN 1 ELSE 2 END), r.TIPO_TRANSACAO DESC, r.EMPRESA_ID DESC, r.ID`;
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const ITEM_NA_LISTA = (condicao, tipos, valores) => `(${condicao} AND EXISTS (SELECT 1 FROM ${PRI()}.itens_regra_ibscbs i WHERE i.REGRA_IBSCBS_ID = r.ID AND i.TIPO IN (${tipos}) AND i.ITEM_ID IN (${valores})))`;
// Efetiva calculada (alíquota menos a redução), como o cálculo da nota: a gravada pelo desktop costuma estar zerada
const efetiva = (sufixo) => `ROUND(r.ALIQUOTA_${sufixo} * (1 - r.REDUCAO_ALIQUOTA_${sufixo} / 100), 2)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'r.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'r.DESCRICAO' },
		documento: { rotulo: 'Documento fiscal', grupo: 'Regra', tipo: 'lista', valorTexto: true, sql: 'r.DOCUMENTO_FISCAL' },
		prioridade: { rotulo: 'Prioridade (produtos)', grupo: 'Regra', tipo: 'lista', valorTexto: true, sql: `CAST(${PRIORIDADE} AS CHAR)`, ajuda: '1 = específica, 2 = condicional, 3 = geral, 4 = não aplicável.' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Regra', tipo: 'data', sql: 'DATE(r.DATA_CADASTRO)' },
		data_recadastro: { rotulo: 'Última alteração', grupo: 'Regra', tipo: 'data', sql: 'DATE(r.DATA_RECADASTRO)' },
		empresa: { rotulo: 'Empresa', grupo: 'Operação', tipo: 'lista', sql: 'r.EMPRESA_ID', ajuda: 'Regras de todas as empresas ou da empresa escolhida.', emLista: (v) => `(r.EMPRESA_ID = 0 OR r.EMPRESA_ID IN (${v}))` },
		tipo_transacao: { rotulo: 'Tipo de transação', grupo: 'Operação', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_TRANSACAO' },
		inverter: { rotulo: 'Emitente e destinatário invertidos', grupo: 'Operação', tipo: 'sn', sql: "IF(r.INVERTER_DESTINATARIO_EMITENTE = 'S', 'S', 'N')" },
		uf_emitente: { rotulo: 'UF do emitente', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.UF_EMITENTE' },
		regime_emitente: { rotulo: 'Regime do emitente', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.REGIME_EMITENTE' },
		uf: {
			rotulo: 'Vale para a UF do destinatário', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.ID', ajuda: 'Regras de todas as UFs ou com a UF escolhida.',
			emLista: (v) => `(r.DOCUMENTO_FISCAL = 'NFE' AND (NOT EXISTS (SELECT 1 FROM ${PRI()}.itens_regra_ibscbs_uf u WHERE u.REGRA_IBSCBS_ID = r.ID)
				OR EXISTS (SELECT 1 FROM ${PRI()}.itens_regra_ibscbs_uf u WHERE u.REGRA_IBSCBS_ID = r.ID AND (u.UF_DEST = '*' OR u.UF_DEST IN (${v})))))`,
		},
		regime_destinatario: { rotulo: 'Regime do destinatário', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.REGIME_DESTINATARIO' },
		consumidor_final: { rotulo: 'Consumidor final', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CONSUMIDOR_FINAL' },
		contribuinte: { rotulo: 'Contribuinte', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CONTRIBUINTE' },
		cst: { rotulo: 'CST', grupo: 'Tributação', tipo: 'lista', valorTexto: true, sql: 'r.SITUACAO_TRIBUTARIA_ID' },
		classificacao: { rotulo: 'Código de classificação tributária', grupo: 'Tributação', tipo: 'texto', sql: `(SELECT c.CODIGO FROM ${PRI()}.classificacao_tributaria_ibscbs c WHERE c.ID = r.CLASSIFICACAO_TRIBUTARIA_ID)` },
		aliquota_cbs: { rotulo: 'Alíquota efetiva da CBS', grupo: 'Tributação', tipo: 'numero', sql: efetiva('CBS') },
		aliquota_ibs_estadual: { rotulo: 'Alíquota efetiva do IBS estadual', grupo: 'Tributação', tipo: 'numero', sql: efetiva('IBS_ESTADUAL') },
		aliquota_ibs_municipal: { rotulo: 'Alíquota efetiva do IBS municipal', grupo: 'Tributação', tipo: 'numero', sql: efetiva('IBS_MUNICIPAL') },
		com_reducao: { rotulo: 'Com redução de alíquota', grupo: 'Tributação', tipo: 'sn', sql: "IF(r.REDUCAO_ALIQUOTA_CBS > 0 OR r.REDUCAO_ALIQUOTA_IBS_ESTADUAL > 0 OR r.REDUCAO_ALIQUOTA_IBS_MUNICIPAL > 0, 'S', 'N')" },
		com_diferimento: { rotulo: 'Com diferimento', grupo: 'Tributação', tipo: 'sn', sql: "IF(r.DIFERIMENTO_CBS > 0 OR r.DIFERIMENTO_IBS_ESTADUAL > 0 OR r.DIFERIMENTO_IBS_MUNICIPAL > 0, 'S', 'N')" },
		aplic_produto: { rotulo: 'Aplicação nos produtos', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLICACAO_PRODUTO' },
		lista_produto: { rotulo: 'Produtos: específica por', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: "IF(r.APLICACAO_PRODUTO = 'E', r.SUBAPLICACAO_PRODUTO, '')" },
		aplic_servico: { rotulo: 'Aplicação nos serviços', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLICACAO_SERVICO' },
		aplic_local: { rotulo: 'Aplicação nas cidades', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLICACAO_LOCAL' },
		aplic_transacao: { rotulo: 'Aplicação nas transações', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLICACAO_TRANSACAO' },
		aplic_atividade: { rotulo: 'Aplicação nas atividades (CNAE)', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLICACAO_ATIVIDADE' },
		produto: {
			rotulo: 'Produto específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.ID', busca: { endpoint: '/produto/', titulo: 'Selecionar produto' },
			emLista: (v) => ITEM_NA_LISTA("r.APLICACAO_PRODUTO = 'E' AND r.SUBAPLICACAO_PRODUTO = 'P'", "'P'", v),
		},
		classificacao_fiscal: {
			rotulo: 'Classificação fiscal na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.ID', busca: { endpoint: '/class_fiscal/', titulo: 'Selecionar classificação fiscal' },
			emLista: (v) => ITEM_NA_LISTA("r.APLICACAO_PRODUTO = 'E' AND r.SUBAPLICACAO_PRODUTO = 'C'", "'C'", v),
		},
	};
}

/** Opções das listas do filtro avançado. `empresas` = [{ valor, texto }] do banco; `csts` = [{ valor, texto }]. */
function opcoesFiltro(empresas = [], csts = []) {
	return {
		documento: opcoes({ NFE: 'NF-e', CTE: 'CT-e' }),
		prioridade: [{ valor: '1', texto: '1 - Específica' }, { valor: '2', texto: '2 - Condicional' }, { valor: '3', texto: '3 - Geral' }, { valor: '4', texto: '4 - Não aplicável' }],
		empresa: empresas, tipo_transacao: opcoes(t.TRANSACOES),
		uf_emitente: ['*', ...t.UFS].map((u) => ({ valor: u, texto: u === '*' ? '(Indiferente)' : u })),
		regime_emitente: opcoes(t.REGIMES_EMITENTE), regime_destinatario: opcoes(t.REGIMES_DESTINATARIO),
		uf: t.UFS.map((u) => ({ valor: u, texto: u })), consumidor_final: opcoes(t.SIM_NAO), contribuinte: opcoes(t.SIM_NAO), cst: csts,
		aplic_produto: opcoes({ E: 'Específica', C: 'Condicional', G: 'Geral', N: 'Não aplicável' }),
		lista_produto: opcoes(t.LISTAS_PRODUTO),
		aplic_servico: opcoes({ C: 'Específica', G: 'Geral', N: 'Não aplicável' }),
		aplic_local: opcoes({ E: 'Específica', G: 'Geral' }), aplic_transacao: opcoes({ E: 'Específica', G: 'Geral' }), aplic_atividade: opcoes({ E: 'Específica', G: 'Geral' }),
	};
}

/*
 * Colunas da grid: as padrão reproduzem a do desktop (código, descrição, UFs e aplicações) com a prioridade, a
 * tributação e os serviços. Tipos próprios: prioridade, regra, operacao, tributacao, aplicacao.
 */
function colunas() {
	return {
		prioridade: { rotulo: 'Prior.', grupo: 'Regra', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		codigo: { rotulo: 'Cód.', grupo: 'Regra', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		operacao: { rotulo: 'Operação', grupo: 'Operação', tipo: 'operacao', padrao: true, dado: 'operacao' },
		tributacao: { rotulo: 'CST / alíquotas', grupo: 'Tributação', tipo: 'tributacao', padrao: true, dado: 'tributacao', ordem: 'cst' },
		produtos: { rotulo: 'Produtos', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'produtos' },
		servicos: { rotulo: 'Serviços', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'servicos' },
		destino: { rotulo: 'Destino', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'destino' },
		transacoes: { rotulo: 'Transações', grupo: 'Aplicação', tipo: 'aplicacao', dado: 'transacoes' },
		atividades: { rotulo: 'Atividades (CNAE)', grupo: 'Aplicação', tipo: 'aplicacao', dado: 'atividades' },
		empresa: { rotulo: 'Empresa', grupo: 'Operação', tipo: 'texto', dado: 'texto_empresa', ordem: 'empresa' },
		emitente: { rotulo: 'Emitente', grupo: 'Emitente e destinatário', tipo: 'texto', dado: 'texto_emitente' },
		destinatario: { rotulo: 'Destinatário', grupo: 'Emitente e destinatário', tipo: 'texto', dado: 'texto_destinatario' },
		classificacao: { rotulo: 'Classificação tributária', grupo: 'Tributação', tipo: 'texto', sql: `(SELECT CONCAT(c.CODIGO, ' - ', LEFT(c.DESCRICAO, 80)) FROM ${PRI()}.classificacao_tributaria_ibscbs c WHERE c.ID = r.CLASSIFICACAO_TRIBUTARIA_ID)` },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Regra', tipo: 'data', sql: "IF(r.DATA_CADASTRO > '1900-01-01', DATE(r.DATA_CADASTRO), NULL)" },
		data_recadastro: { rotulo: 'Última alteração', grupo: 'Regra', tipo: 'data', sql: "IF(r.DATA_RECADASTRO > '1900-01-01', DATE(r.DATA_RECADASTRO), NULL)" },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({ codigo: ['r.ID'], descricao: ['r.DESCRICAO'], cst: ['r.SITUACAO_TRIBUTARIA_ID', efetiva('CBS')], empresa: ['r.EMPRESA_ID'] });

const ATALHOS = [
	{ nome: 'Regras de NF-e', definicao: { op: 'E', itens: [{ campo: 'documento', operador: 'em', valor: ['NFE'] }] } },
	{ nome: 'Regras de CT-e', definicao: { op: 'E', itens: [{ campo: 'documento', operador: 'em', valor: ['CTE'] }] } },
	{ nome: 'Tributação integral (CST 000)', definicao: { op: 'E', itens: [{ campo: 'cst', operador: 'em', valor: ['000'] }] } },
	{ nome: 'Com redução de alíquota', definicao: { op: 'E', itens: [{ campo: 'com_reducao', operador: 'sim' }] } },
	{ nome: 'Por produtos específicos', definicao: { op: 'E', itens: [{ campo: 'aplic_produto', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Só para serviços', definicao: { op: 'E', itens: [{ campo: 'aplic_produto', operador: 'em', valor: ['N'] }] } },
];

module.exports = { PRI, PRIORIDADE, ORDEM_DESKTOP, campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
