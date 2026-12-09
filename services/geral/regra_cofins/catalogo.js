const bancoEmpresa = require('../../../utils/banco_empresa');
const t = require('./tabelas');

/*
 * Expressões SQL, filtro avançado e colunas da grid das regras de Cofins, PIS/Pasep e CSLL. A listagem é SQL direto
 * sobre publico.regras_cofins (apelido "r"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRIORIDADE = "(CASE r.APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END)";
// Ordem do cálculo (RegraCofins / services/fiscal/tributacao/regras/cofins.js): transação, produtos, serviços, listas e
// depois as condições mais restritivas ("*" é o primeiro valor de cada ENUM, então DESC põe o indiferente por último)
const ORDEM_DESKTOP = `(CASE r.APLIC_TRANS WHEN 'E' THEN 1 WHEN 'G' THEN 2 ELSE 3 END), ${PRIORIDADE},
	(CASE r.APLIC_SERV WHEN 'E' THEN 1 WHEN 'G' THEN 2 ELSE 3 END), (CASE r.SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END),
	(CASE r.SUBAPLIC_SERV WHEN 'S' THEN 1 ELSE 2 END), r.TIPO_TRANS DESC, r.ORIGEM DESC, r.REGIME_EMIT DESC, r.ATIV_EMIT DESC, r.DESTINO DESC,
	r.PESSOA_DEST DESC, r.CONSUM_FINAL DESC, r.SUFR_DEST DESC, r.ATIV_DEST DESC, r.GRUPO DESC, r.SUBGRUPO DESC, r.MARCA DESC, r.CLASS_FISCAL DESC,
	r.FORNECEDOR DESC, r.DESCRICAO, r.CODIGO`;
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const ITEM_NA_LISTA = (condicao, tipo, valores) => `(${condicao} AND EXISTS (SELECT 1 FROM ${PUB()}.itens_regra_cofins i WHERE i.REGRA = r.CODIGO AND i.PROD_SERV = '${tipo}' AND i.COD_ITEM IN (${valores})))`;
const csts = () => t.CSTS.map(([valor, texto]) => ({ valor, texto: `${valor} - ${texto}` }));

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'r.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'r.DESCRICAO' },
		prioridade: { rotulo: 'Prioridade (produtos)', grupo: 'Regra', tipo: 'lista', valorTexto: true, sql: `CAST(${PRIORIDADE} AS CHAR)`, ajuda: '1 = específica, 2 = condicional, 3 = geral, 4 = só serviços.' },
		tipo_trans: { rotulo: 'Tipo de transação', grupo: 'Operação', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_TRANS' },
		origem: { rotulo: 'Origem do emitente', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.ORIGEM' },
		regime_emit: { rotulo: 'Regime do emitente', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.REGIME_EMIT' },
		destino: { rotulo: 'Destino', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.DESTINO' },
		pessoa: { rotulo: 'Pessoa do destinatário', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.PESSOA_DEST' },
		consumidor_final: { rotulo: 'Consumidor final', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CONSUM_FINAL' },
		regime_dest: { rotulo: 'Regime do destinatário', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.REGIME_TRIBUT' },
		uf: {
			rotulo: 'Vale para a UF do destinatário', grupo: 'Emitente e destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CODIGO', ajuda: 'Regras de todas as UFs ou com a UF escolhida.',
			emLista: (v) => `EXISTS (SELECT 1 FROM ${PUB()}.itens_regra_cofins_uf u WHERE u.REGRA_COFINS_ID = r.CODIGO AND (u.UF = '*' OR u.UF IN (${v})))`,
		},
		cst_pis: { rotulo: 'CST do PIS/Pasep', grupo: 'Tributação', tipo: 'lista', valorTexto: true, sql: 'r.CST_PIS' },
		cst_cofins: { rotulo: 'CST da Cofins', grupo: 'Tributação', tipo: 'lista', valorTexto: true, sql: 'r.CST_COFINS' },
		aliq_pis: { rotulo: 'Alíquota do PIS/Pasep', grupo: 'Tributação', tipo: 'numero', sql: 'r.ALIQ_PIS' },
		aliq_cofins: { rotulo: 'Alíquota da Cofins', grupo: 'Tributação', tipo: 'numero', sql: 'r.ALIQ_COFINS' },
		aliq_csll: { rotulo: 'Alíquota da CSLL', grupo: 'Tributação', tipo: 'numero', sql: 'r.ALIQ_CSLL' },
		icms_na_base: { rotulo: 'ICMS na base do PIS/Cofins', grupo: 'Tributação', tipo: 'sn', sql: "IF(r.INCIDENCIA_PIS = 1 AND r.INCIDENCIA_COFINS = 1, 'N', 'S')", ajuda: 'Não = o ICMS sai da base das duas contribuições.' },
		reter: { rotulo: 'Retém PIS/Cofins/CSLL', grupo: 'Tributação', tipo: 'sn', sql: "IF(r.RETER_VALOR = 'S', 'S', 'N')" },
		aplic_prod: { rotulo: 'Aplicação nos produtos', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_PROD' },
		lista_produto: { rotulo: 'Produtos: específica por', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: "IF(r.APLIC_PROD = 'E', r.SUBAPLIC_PROD, '')" },
		aplic_serv: { rotulo: 'Aplicação nos serviços', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_SERV' },
		aplic_cfop: { rotulo: 'Aplicação nos CFOPs', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_CFOP' },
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

/** Opções das listas do filtro avançado. */
function opcoesFiltro() {
	const aplicacoes = (mapa) => Object.keys(mapa).map((valor) => ({ valor, texto: mapa[valor].split(':')[0] }));
	return {
		prioridade: [{ valor: '1', texto: '1 - Específica' }, { valor: '2', texto: '2 - Condicional' }, { valor: '3', texto: '3 - Geral' }, { valor: '4', texto: '4 - Só serviços' }],
		tipo_trans: opcoes(t.TRANSACOES), origem: opcoes(t.LOCAIS), destino: opcoes(t.LOCAIS), regime_emit: opcoes(t.REGIMES), regime_dest: opcoes(t.REGIMES),
		pessoa: opcoes(t.PESSOAS), consumidor_final: opcoes(t.SIM_NAO), uf: t.UFS.map((u) => ({ valor: u, texto: u })),
		cst_pis: csts(), cst_cofins: csts(),
		aplic_prod: aplicacoes(t.APLICACOES_PRODUTO), lista_produto: Object.entries(t.LISTAS_PRODUTO).map(([valor, l]) => ({ valor, texto: l.rotulo })),
		aplic_serv: aplicacoes(t.APLICACOES_SERVICO), aplic_cfop: aplicacoes(t.APLICACOES_CFOP), aplic_trans: aplicacoes(t.APLICACOES_TRANSACAO),
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, descrição, transação, alíquotas e aplicações) mais a
 * prioridade e os CSTs. Tipos próprios: prioridade, regra, contribuicao, aplicacao.
 */
function colunas() {
	return {
		prioridade: { rotulo: 'Prior.', grupo: 'Regra', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		codigo: { rotulo: 'Cód.', grupo: 'Regra', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		operacao: { rotulo: 'Transação', grupo: 'Operação', tipo: 'texto', padrao: true, dado: 'texto_operacao', ordem: 'tipo_trans' },
		pis: { rotulo: 'PIS/Pasep', grupo: 'Tributação', tipo: 'contribuicao', padrao: true, dado: 'pis', ordem: 'pis' },
		cofins: { rotulo: 'Cofins', grupo: 'Tributação', tipo: 'contribuicao', padrao: true, dado: 'cofins', ordem: 'cofins' },
		produtos: { rotulo: 'Produtos', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'produtos' },
		servicos: { rotulo: 'Serviços', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'servicos' },
		transacoes: { rotulo: 'Transações', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'transacoes' },
		destino: { rotulo: 'UFs', grupo: 'Emitente e destinatário', tipo: 'aplicacao', padrao: true, dado: 'destino' },
		cfop: { rotulo: 'CFOP', grupo: 'Aplicação', tipo: 'aplicacao', dado: 'cfop' },
		csll: { rotulo: 'CSLL (%)', grupo: 'Tributação', tipo: 'numero', sql: 'r.ALIQ_CSLL', ordem: 'csll' },
		emitente: { rotulo: 'Emitente', grupo: 'Emitente e destinatário', tipo: 'texto', dado: 'texto_emitente' },
		destinatario: { rotulo: 'Destinatário', grupo: 'Emitente e destinatário', tipo: 'texto', dado: 'texto_destinatario' },
		retencao: { rotulo: 'Retenção acima de (R$)', grupo: 'Tributação', tipo: 'numero', sql: "IF(r.RETER_VALOR = 'S', r.VALOR_MINIMO_RETENCAO, NULL)" },
		frete_base: { rotulo: 'Frete na base', grupo: 'Tributação', tipo: 'sn', sql: "IF(r.FRETE_BASE = 'S', 'S', 'N')" },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({
	codigo: ['r.CODIGO'], descricao: ['r.DESCRICAO'], tipo_trans: ['r.TIPO_TRANS'], pis: ['r.ALIQ_PIS', 'r.CST_PIS'], cofins: ['r.ALIQ_COFINS', 'r.CST_COFINS'],
	csll: ['r.ALIQ_CSLL'],
});

const ATALHOS = [
	{ nome: 'Vendas', definicao: { op: 'E', itens: [{ campo: 'tipo_trans', operador: 'em', valor: ['V'] }] } },
	{ nome: 'Compras', definicao: { op: 'E', itens: [{ campo: 'tipo_trans', operador: 'em', valor: ['C'] }] } },
	{ nome: 'Por produtos específicos', definicao: { op: 'E', itens: [{ campo: 'aplic_prod', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Para serviços', definicao: { op: 'E', itens: [{ campo: 'aplic_serv', operador: 'em', valor: ['G', 'E'] }] } },
	{ nome: 'Com retenção', definicao: { op: 'E', itens: [{ campo: 'reter', operador: 'sim' }] } },
	{ nome: 'Só para padronizados (CFOP ou transação não aplicável)', definicao: { op: 'OU', itens: [{ campo: 'aplic_cfop', operador: 'em', valor: ['N'] }, { campo: 'aplic_trans', operador: 'em', valor: ['N'] }] } },
];

module.exports = { PUB, PRIORIDADE, ORDEM_DESKTOP, campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
