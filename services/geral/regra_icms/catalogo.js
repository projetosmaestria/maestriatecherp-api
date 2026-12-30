const bancoEmpresa = require('../../../utils/banco_empresa');
const t = require('./tabelas');

/*
 * Expressões SQL, filtro avançado e colunas da grid das regras de ICMS. A listagem é SQL direto sobre
 * publico.regras_icms (apelido "r"; nos bancos antigos, a tabela com as colunas que faltam). Mantenha CAMPOS e COLUNAS
 * alinhados.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRIORIDADE = "(CASE r.APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 ELSE 3 END)";
// Ordem do cálculo (services/fiscal/tributacao/regras/icms.js): transação, produtos, lista, cidades e atividade primeiro
const ORDEM_DESKTOP = `(CASE r.APLIC_TRANS WHEN 'E' THEN 1 ELSE 2 END), ${PRIORIDADE},
	(CASE r.SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END), (CASE r.APLIC_LOCAL WHEN 'E' THEN 1 ELSE 2 END),
	(CASE r.APLIC_ATIVIDADE WHEN 'E' THEN 1 ELSE 2 END), r.TIPO_TRANS DESC, r.UF_EMIT DESC, r.UF_DEST DESC, r.FILIAL DESC, r.CODIGO`;
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const ITEM_NA_LISTA = (condicao, valores) => `(${condicao} AND EXISTS (SELECT 1 FROM ${PUB()}.itens_regra_icms i WHERE i.REGRA = r.CODIGO AND i.TIPO = 'P' AND i.COD_ITEM IN (${valores})))`;
const TRATAMENTOS = [...t.CSTS, ...t.CSOSNS];

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'r.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'r.DESCRICAO' },
		prioridade: { rotulo: 'Prioridade (produtos)', grupo: 'Regra', tipo: 'lista', valorTexto: true, sql: `CAST(${PRIORIDADE} AS CHAR)`, ajuda: '1 = específica, 2 = condicional, 3 = geral.' },
		data_regra: { rotulo: 'Última alteração', grupo: 'Regra', tipo: 'data', sql: 'DATE(r.DATA_REGRA)' },
		empresa: { rotulo: 'Empresa', grupo: 'Operação', tipo: 'lista', sql: 'r.FILIAL', ajuda: 'Regras de todas as empresas ou da empresa escolhida.', emLista: (v) => `(r.FILIAL = 0 OR r.FILIAL IN (${v}))` },
		tipo_transacao: { rotulo: 'Tipo de transação', grupo: 'Operação', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_TRANS' },
		inverter: { rotulo: 'Emitente e destinatário invertidos', grupo: 'Operação', tipo: 'sn', sql: "IF(r.INVERTER_DESTINATARIO_EMITENTE = 'S', 'S', 'N')" },
		uf_emitente: { rotulo: 'UF do emitente', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.UF_EMIT' },
		regime_emitente: { rotulo: 'Regime do emitente', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.REGIME_EMIT' },
		uf: {
			rotulo: 'Vale para a UF do destinatário', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CODIGO', ajuda: 'Regras de todas as UFs ou com a UF escolhida.',
			emLista: (v) => `EXISTS (SELECT 1 FROM ${PUB()}.itens_regra_icms_uf u WHERE u.REGRA = r.CODIGO AND (u.UF_DEST = '*' OR u.UF_DEST IN (${v})))`,
		},
		regime_destinatario: { rotulo: 'Regime do destinatário', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.REGIME_DEST' },
		consumidor_final: { rotulo: 'Consumidor final', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CONSUM_FINAL' },
		contribuinte: { rotulo: 'Contribuinte', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CONTRIB' },
		tratamento: { rotulo: 'CST / CSOSN', grupo: 'ICMS', tipo: 'lista', valorTexto: true, sql: 'TRIM(r.TRAT_TRIBUT)' },
		aliquota: { rotulo: 'Alíquota do ICMS', grupo: 'ICMS', tipo: 'numero', sql: 'r.ALIQ_ICMS' },
		incidencia: { rotulo: 'Incidência do ICMS', grupo: 'ICMS', tipo: 'numero', sql: 'r.INCID_ICMS' },
		mensal: { rotulo: 'ICMS mensal do Simples', grupo: 'ICMS', tipo: 'sn', sql: "IF(r.USAR_REGRA_MESAL = 1, 'S', 'N')" },
		desoneracao: { rotulo: 'Usa desoneração', grupo: 'ICMS', tipo: 'sn', sql: "IF(r.USAR_DESONERACAO = 'S', 'S', 'N')" },
		credito_presumido_codigo: { rotulo: 'Crédito presumido: código do benefício', grupo: 'Crédito presumido', tipo: 'texto', sql: 'r.CODIGO_CREDITO_PRESUMIDO' },
		credito_presumido_percentual: { rotulo: 'Crédito presumido: percentual', grupo: 'Crédito presumido', tipo: 'numero', sql: 'r.PERCENTUAL_CREDITO_PRESUMIDO' },
		aliquota_st: { rotulo: 'Alíquota do ICMS/ST', grupo: 'ICMS/ST e DIFAL', tipo: 'numero', sql: 'r.ALIQ_SUBST' },
		mva: { rotulo: 'M.V.A.', grupo: 'ICMS/ST e DIFAL', tipo: 'numero', sql: 'r.MARG_SUBST' },
		difal: { rotulo: 'Calcula o DIFAL pela alíquota', grupo: 'ICMS/ST e DIFAL', tipo: 'sn', sql: "IF(r.CALCULAR_ALIQUOTA_DIFAL = 'S', 'S', 'N')" },
		aplic_produto: { rotulo: 'Aplicação nos produtos', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_PROD' },
		lista_produto: { rotulo: 'Produtos: específica por', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: "IF(r.APLIC_PROD = 'E', r.SUBAPLIC_PROD, '')" },
		aplic_local: { rotulo: 'Aplicação nas cidades', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_LOCAL' },
		aplic_transacao: { rotulo: 'Aplicação nas transações', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_TRANS' },
		aplic_atividade: { rotulo: 'Aplicação nas atividades (CNAE)', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_ATIVIDADE' },
		produto: {
			rotulo: 'Produto específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/produto/', titulo: 'Selecionar produto' },
			emLista: (v) => ITEM_NA_LISTA("r.APLIC_PROD = 'E' AND r.SUBAPLIC_PROD = 'P'", v),
		},
		classificacao_fiscal: {
			rotulo: 'Classificação fiscal (na lista ou na condição)', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/class_fiscal/', titulo: 'Selecionar classificação fiscal' },
			// O filtro do desktop procurava a NCM na condicional; aqui também na lista específica
			emLista: (v) => `(r.CLASS_FISCAL IN (${v}) OR ${ITEM_NA_LISTA("r.APLIC_PROD = 'E' AND r.SUBAPLIC_PROD = 'C'", v)})`,
		},
	};
}

/** Opções das listas do filtro avançado. `empresas` = [{ valor, texto }] do banco. */
function opcoesFiltro(empresas = []) {
	return {
		prioridade: [{ valor: '1', texto: '1 - Específica' }, { valor: '2', texto: '2 - Condicional' }, { valor: '3', texto: '3 - Geral' }],
		empresa: empresas, tipo_transacao: opcoes(t.TRANSACOES),
		uf_emitente: ['*', ...t.UFS].map((u) => ({ valor: u, texto: u === '*' ? '(Indiferente)' : u })),
		regime_emitente: opcoes(t.REGIMES_EMITENTE), regime_destinatario: opcoes(t.REGIMES_DESTINATARIO),
		uf: t.UFS.map((u) => ({ valor: u, texto: u })), consumidor_final: opcoes(t.SIM_NAO), contribuinte: opcoes(t.SIM_NAO),
		tratamento: TRATAMENTOS.map((x) => ({ valor: x.codigo, texto: `${x.codigo} - ${x.rotulo}` })),
		aplic_produto: opcoes({ E: 'Específica', C: 'Condicional', G: 'Geral' }), lista_produto: opcoes(t.LISTAS_PRODUTO),
		aplic_local: opcoes({ E: 'Específica', G: 'Geral' }), aplic_transacao: opcoes({ E: 'Específica', G: 'Geral' }), aplic_atividade: opcoes({ E: 'Específica', G: 'Geral' }),
	};
}

/*
 * Colunas da grid: as padrão reproduzem a do desktop (código, descrição, UFs, tratamento e aplicações) com a
 * prioridade e o ICMS/ST. Tipos próprios: prioridade, regra, operacao, icms, aplicacao.
 */
function colunas() {
	return {
		prioridade: { rotulo: 'Prior.', grupo: 'Regra', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		codigo: { rotulo: 'Cód.', grupo: 'Regra', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		operacao: { rotulo: 'Operação', grupo: 'Operação', tipo: 'operacao', padrao: true, dado: 'operacao' },
		icms: { rotulo: 'CST / ICMS', grupo: 'ICMS', tipo: 'icms', padrao: true, dado: 'icms', ordem: 'tratamento' },
		produtos: { rotulo: 'Produtos', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'produtos' },
		transacoes: { rotulo: 'Transações', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'transacoes' },
		destino: { rotulo: 'Destino', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'destino' },
		atividades: { rotulo: 'Atividades (CNAE)', grupo: 'Aplicação', tipo: 'aplicacao', dado: 'atividades' },
		empresa: { rotulo: 'Empresa', grupo: 'Operação', tipo: 'texto', dado: 'texto_empresa', ordem: 'empresa' },
		emitente: { rotulo: 'Emitente', grupo: 'Emitente e destinatário', tipo: 'texto', dado: 'texto_emitente' },
		destinatario: { rotulo: 'Destinatário', grupo: 'Emitente e destinatário', tipo: 'texto', dado: 'texto_destinatario' },
		st: { rotulo: 'ICMS/ST', grupo: 'ICMS/ST e DIFAL', tipo: 'texto', dado: 'texto_st' },
		difal: { rotulo: 'DIFAL', grupo: 'ICMS/ST e DIFAL', tipo: 'texto', sql: "IF(r.CALCULAR_ALIQUOTA_DIFAL = 'S', CONCAT(FORMAT(r.ALIQUOTA_DIFAL, 2, 'pt_BR'), '%'), NULL)" },
		credito_presumido: {
			rotulo: 'Crédito presumido', grupo: 'ICMS', tipo: 'texto',
			sql: "IF(r.CODIGO_CREDITO_PRESUMIDO <> '', CONCAT(CONVERT(r.CODIGO_CREDITO_PRESUMIDO USING utf8), ' - ', FORMAT(r.PERCENTUAL_CREDITO_PRESUMIDO, 2, 'pt_BR'), '%'), NULL)",
		},
		data_regra: { rotulo: 'Última alteração', grupo: 'Regra', tipo: 'data', sql: "IF(r.DATA_REGRA > '1900-01-01', DATE(r.DATA_REGRA), NULL)" },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({ codigo: ['r.CODIGO'], descricao: ['r.DESCRICAO'], tratamento: ['TRIM(r.TRAT_TRIBUT)', 'r.ALIQ_ICMS'], empresa: ['r.FILIAL'] });

const ATALHOS = [
	{ nome: 'Com substituição tributária', definicao: { op: 'E', itens: [{ campo: 'aliquota_st', operador: 'maior', valor: 0 }] } },
	{ nome: 'Calculam o DIFAL', definicao: { op: 'E', itens: [{ campo: 'difal', operador: 'sim' }] } },
	{ nome: 'Com crédito presumido', definicao: { op: 'E', itens: [{ campo: 'credito_presumido_percentual', operador: 'maior', valor: 0 }] } },
	{ nome: 'Simples Nacional (CSOSN)', definicao: { op: 'E', itens: [{ campo: 'regime_emitente', operador: 'em', valor: ['S', 'SE'] }] } },
	{ nome: 'Tributadas integralmente (CST 00)', definicao: { op: 'E', itens: [{ campo: 'tratamento', operador: 'em', valor: ['00'] }] } },
	{ nome: 'Por produtos específicos', definicao: { op: 'E', itens: [{ campo: 'aplic_produto', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Por transações específicas', definicao: { op: 'E', itens: [{ campo: 'aplic_transacao', operador: 'em', valor: ['E'] }] } },
];

module.exports = { PUB, PRIORIDADE, ORDEM_DESKTOP, campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
