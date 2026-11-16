const bancoEmpresa = require('../../../utils/banco_empresa');
const t = require('./tabelas');

/*
 * Expressões SQL, filtro avançado e colunas da grid das regras de contribuição previdenciária. A listagem é SQL direto
 * sobre publico.regras_contribprev (apelido "r"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRIORIDADE_PRODUTO = "(CASE r.APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END)";
const PRIORIDADE_SERVICO = "(CASE r.APLIC_SERV WHEN 'E' THEN 1 WHEN 'G' THEN 2 ELSE 3 END)";
// Ordem da consulta do desktop (RegrasContribPrev.ExibirDados)
const ORDEM_DESKTOP = `${PRIORIDADE_PRODUTO}, ${PRIORIDADE_SERVICO}, (CASE r.SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END),
	(CASE r.SUBAPLIC_SERV WHEN 'S' THEN 1 ELSE 2 END), r.TIPO_TRANS DESC, r.ORIGEM DESC, r.REGIME_EMIT DESC, r.ATIV_EMIT DESC, r.DESTINO DESC,
	r.PESSOA_DEST DESC, r.CONSUM_FINAL DESC, r.ATIV_DEST DESC, r.GRUPO DESC, r.SUBGRUPO DESC, r.MARCA DESC, r.CLASS_FISCAL DESC, r.FORNECEDOR DESC,
	r.DESCRICAO, r.CODIGO`;
// Vigente hoje: começou e não terminou (término vazio = sem fim)
const VIGENTE = "(r.DATA_INICIO <= CURDATE() AND (r.DATA_TERMINO < '1900-01-01' OR r.DATA_TERMINO >= CURDATE()))";
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const curtas = (mapa) => opcoes(Object.fromEntries(Object.entries(mapa).map(([k, v]) => [k, v.split(':')[0]])));
const ITEM_NA_LISTA = (tipo, condicao, valores) => `(${condicao} AND EXISTS (SELECT 1 FROM ${PUB()}.itens_regra_contribprev i WHERE i.REGRA = r.CODIGO AND i.TIPO = '${tipo}' AND i.COD_ITEM IN (${valores})))`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'r.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'r.DESCRICAO' },
		aliquota: { rotulo: 'Alíquota', grupo: 'Regra', tipo: 'numero', sql: 'r.ALIQ_CONT' },
		vigente: { rotulo: 'Vigente hoje', grupo: 'Vigência', tipo: 'sn', sql: `IF(${VIGENTE}, 'S', 'N')` },
		inicio: { rotulo: 'Início da vigência', grupo: 'Vigência', tipo: 'data', sql: "IF(r.DATA_INICIO >= '1900-01-01', r.DATA_INICIO, NULL)" },
		termino: { rotulo: 'Término da vigência', grupo: 'Vigência', tipo: 'data', sql: "IF(r.DATA_TERMINO >= '1900-01-01', r.DATA_TERMINO, NULL)" },
		tipo_transacao: { rotulo: 'Tipo de transação', grupo: 'Operação', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_TRANS' },
		origem: { rotulo: 'Origem do emitente', grupo: 'Emitente', tipo: 'lista', valorTexto: true, sql: 'r.ORIGEM' },
		regime: { rotulo: 'Regime do emitente', grupo: 'Emitente', tipo: 'lista', valorTexto: true, sql: 'r.REGIME_EMIT' },
		atividade_emitente: { rotulo: 'Tipo de empresa do emitente', grupo: 'Emitente', tipo: 'lista', valorTexto: true, sql: 'r.ATIV_EMIT' },
		destino: { rotulo: 'Destino', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'r.DESTINO' },
		pessoa: { rotulo: 'Pessoa do destinatário', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'r.PESSOA_DEST' },
		consumidor_final: { rotulo: 'Consumidor final', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CONSUM_FINAL' },
		atividade_destinatario: { rotulo: 'Tipo de empresa do destinatário', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'r.ATIV_DEST' },
		aplic_produto: { rotulo: 'Aplicação nos produtos', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_PROD' },
		aplic_servico: { rotulo: 'Aplicação nos serviços', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_SERV' },
		aplic_cnae: { rotulo: 'Aplicação nas atividades (CNAE)', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_CNAE' },
		produto: {
			rotulo: 'Produto específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/regra_contribprev/busca/P', titulo: 'Selecionar produto' },
			emLista: (v) => ITEM_NA_LISTA('P', "r.APLIC_PROD = 'E' AND r.SUBAPLIC_PROD = 'P'", v),
		},
		servico: {
			rotulo: 'Serviço específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/regra_contribprev/busca/S', titulo: 'Selecionar serviço' },
			emLista: (v) => ITEM_NA_LISTA('S', "r.APLIC_SERV = 'E' AND r.SUBAPLIC_SERV = 'S'", v),
		},
		cnae: {
			rotulo: 'CNAE na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/regra_contribprev/busca/A', titulo: 'Selecionar CNAE' },
			emLista: (v) => ITEM_NA_LISTA('C', "r.APLIC_CNAE = 'E'", v),
		},
	};
}

/** Opções das listas do filtro avançado. */
function opcoesFiltro() {
	return {
		tipo_transacao: opcoes(t.TRANSACOES), origem: opcoes(t.PAISES), regime: opcoes(t.REGIMES), atividade_emitente: opcoes(t.ATIVIDADES),
		destino: opcoes(t.PAISES), pessoa: opcoes(t.PESSOAS), consumidor_final: opcoes(t.SIM_NAO), atividade_destinatario: opcoes(t.ATIVIDADES),
		aplic_produto: curtas(t.APLICACOES_PRODUTO), aplic_servico: curtas(t.APLICACOES_SERVICO), aplic_cnae: curtas({ ...t.APLICACOES_CNAE, N: 'Não aplicável' }),
	};
}

/*
 * Colunas da grid: as padrão reproduzem a do desktop (código, descrição, operação, emitente, destinatário e aplicações)
 * com a alíquota e a vigência. Tipos próprios: prioridade, regra, aliquota, vigencia, aplicacao.
 */
function colunas() {
	return {
		prioridade: { rotulo: 'Prior.', grupo: 'Regra', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		codigo: { rotulo: 'Cód.', grupo: 'Regra', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		aliquota: { rotulo: 'Alíquota', grupo: 'Regra', tipo: 'aliquota', padrao: true, dado: 'aliquota', ordem: 'aliquota' },
		vigencia: { rotulo: 'Vigência', grupo: 'Vigência', tipo: 'vigencia', padrao: true, dado: 'vigencia', ordem: 'inicio' },
		condicoes: { rotulo: 'Condições', grupo: 'Operação', tipo: 'condicoes', padrao: true, dado: 'condicoes' },
		produtos: { rotulo: 'Produtos', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'produtos', ordem: 'produtos' },
		servicos: { rotulo: 'Serviços', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'servicos', ordem: 'servicos' },
		atividades: { rotulo: 'CNAE', grupo: 'Aplicação', tipo: 'aplicacao', dado: 'atividades' },
		emitente: { rotulo: 'Emitente', grupo: 'Emitente', tipo: 'texto', dado: 'texto_emitente' },
		destinatario: { rotulo: 'Destinatário', grupo: 'Destinatário', tipo: 'texto', dado: 'texto_destinatario' },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({
	codigo: ['r.CODIGO'], descricao: ['r.DESCRICAO'], aliquota: ['r.ALIQ_CONT'], inicio: ['r.DATA_INICIO'],
	produtos: [PRIORIDADE_PRODUTO, "(CASE r.SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END)"], servicos: [PRIORIDADE_SERVICO],
});

const ATALHOS = [
	{ nome: 'Vigentes hoje', definicao: { op: 'E', itens: [{ campo: 'vigente', operador: 'sim' }] } },
	{ nome: 'Fora da vigência', definicao: { op: 'E', itens: [{ campo: 'vigente', operador: 'nao' }] } },
	{ nome: 'Para serviços', definicao: { op: 'E', itens: [{ campo: 'aplic_servico', operador: 'em', valor: ['G', 'E'] }] } },
	{ nome: 'Por CNAE específico', definicao: { op: 'E', itens: [{ campo: 'aplic_cnae', operador: 'em', valor: ['E'] }] } },
];

module.exports = { PUB, PRIORIDADE_PRODUTO, PRIORIDADE_SERVICO, ORDEM_DESKTOP, VIGENTE, campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
