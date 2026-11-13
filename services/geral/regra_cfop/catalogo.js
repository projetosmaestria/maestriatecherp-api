const bancoEmpresa = require('../../../utils/banco_empresa');
const t = require('./tabelas');

/*
 * Expressões SQL, filtro avançado e colunas da grid das regras de CFOP. A listagem é SQL direto sobre
 * publico.regras_cfop (apelido "r"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const PRIORIDADE_PRODUTO = "(CASE r.APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END)";
const PRIORIDADE_SERVICO = "(CASE r.APLIC_SERV WHEN 'E' THEN 1 WHEN 'G' THEN 2 ELSE 3 END)";
// Ordem da consulta do desktop (RegrasCFOP.ExibirDados): aplicação nos produtos e nos serviços, listas, e as condições
const ORDEM_DESKTOP = `${PRIORIDADE_PRODUTO}, ${PRIORIDADE_SERVICO}, (CASE r.SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 ELSE 3 END),
	(CASE r.SUBAPLIC_SERV WHEN 'S' THEN 1 ELSE 2 END), r.ENT_SAI DESC, r.SUBST_TRIBUT DESC, r.DOMINIO DESC, r.ATIV_EMIT DESC, r.CONTRIB DESC,
	r.SUFR_DEST DESC, r.ATIV_DEST DESC, r.GRUPO DESC, r.SUBGRUPO DESC, r.MARCA DESC, r.CLASS_FISCAL DESC, r.FORNECEDOR DESC, r.CFOP, r.DESCRICAO, r.CODIGO`;
const NAS_TRANSACOES = () => `(SELECT COUNT(*) FROM ${PRI()}.transacoes tr WHERE r.CODIGO IN (tr.CFOP01, tr.CFOP02, tr.CFOP03, tr.CFOP04, tr.CFOP05, tr.CFOP06, tr.CFOP07, tr.CFOP08))`;
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const ITEM_NA_LISTA = (prodServ, condicao, valores) => `(${condicao} AND EXISTS (SELECT 1 FROM ${PUB()}.itens_regra_cfop i WHERE i.REGRA = r.CODIGO AND i.PROD_SERV = '${prodServ}' AND i.COD_ITEM IN (${valores})))`;
// CFOP de 4 dígitos que a regra pode gerar: ENT_SAI + DOMINIO + sufixo ("5102", "6102"...)
const CFOP_COMPLETO = "CONCAT(IF(r.ENT_SAI = 'S', 5, 1) + (CASE r.DOMINIO WHEN 'I' THEN 1 WHEN 'N' THEN 2 ELSE 0 END), r.CFOP)";

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'r.CODIGO' },
		cfop: { rotulo: 'CFOP (3 dígitos)', grupo: 'Regra', tipo: 'texto', sql: 'r.CFOP', ajuda: 'Os 3 dígitos da regra, sem o primeiro (ex.: 102).' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'r.DESCRICAO' },
		aplicacao: { rotulo: 'Texto da aplicação', grupo: 'Regra', tipo: 'texto', sql: "COALESCE(r.APLICACAO, '')" },
		ent_sai: { rotulo: 'Entrada/saída', grupo: 'Regra', tipo: 'lista', valorTexto: true, sql: 'r.ENT_SAI' },
		ativo: { rotulo: 'Ativa', grupo: 'Regra', tipo: 'sn', sql: "IF(r.ATIVO = 'S', 'S', 'N')" },
		inventario: { rotulo: 'Considerada no inventário', grupo: 'Regra', tipo: 'sn', sql: "IF(r.CONSID_INVENT = 'S', 'S', 'N')" },
		em_transacao: { rotulo: 'Está em alguma transação', grupo: 'Regra', tipo: 'sn', sql: `IF(${NAS_TRANSACOES()} > 0, 'S', 'N')`, ajuda: 'A regra só é usada pelas transações que a listam (CFOP01 a CFOP08).' },
		substituicao: { rotulo: 'Substituição tributária', grupo: 'Condições', tipo: 'lista', valorTexto: true, sql: 'r.SUBST_TRIBUT' },
		dominio: { rotulo: 'Domínio', grupo: 'Condições', tipo: 'lista', valorTexto: true, sql: 'r.DOMINIO' },
		atividade_emitente: { rotulo: 'Tipo de empresa do emitente', grupo: 'Condições', tipo: 'lista', valorTexto: true, sql: 'r.ATIV_EMIT' },
		atividade_destinatario: { rotulo: 'Tipo de empresa do destinatário', grupo: 'Condições', tipo: 'lista', valorTexto: true, sql: 'r.ATIV_DEST' },
		contribuinte: { rotulo: 'Contribuinte', grupo: 'Condições', tipo: 'lista', valorTexto: true, sql: 'r.CONTRIB' },
		suframa: { rotulo: 'SUFRAMA do destinatário', grupo: 'Condições', tipo: 'lista', valorTexto: true, sql: 'r.SUFR_DEST' },
		aplic_produto: { rotulo: 'Aplicação nos produtos', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_PROD' },
		lista_produto: { rotulo: 'Produtos: específica por', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: "IF(r.APLIC_PROD = 'E', r.SUBAPLIC_PROD, '')" },
		aplic_servico: { rotulo: 'Aplicação nos serviços', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_SERV' },
		lista_servico: { rotulo: 'Serviços: específica por', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: "IF(r.APLIC_SERV = 'E', r.SUBAPLIC_SERV, '')" },
		produto: {
			rotulo: 'Produto específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/produto/', titulo: 'Selecionar produto' },
			emLista: (v) => ITEM_NA_LISTA('P', "r.APLIC_PROD = 'E' AND r.SUBAPLIC_PROD = 'P'", v),
		},
		classificacao_fiscal: {
			rotulo: 'Classificação fiscal (na lista ou na condição)', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/class_fiscal/', titulo: 'Selecionar classificação fiscal' },
			emLista: (v) => `((r.APLIC_PROD = 'C' AND r.CLASS_FISCAL IN (${v})) OR ${ITEM_NA_LISTA('P', "r.APLIC_PROD = 'E' AND r.SUBAPLIC_PROD = 'C'", v)})`,
		},
		grupo: {
			rotulo: 'Grupo de produtos (na lista ou na condição)', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/grupo/', titulo: 'Selecionar grupo' },
			emLista: (v) => `((r.APLIC_PROD = 'C' AND r.GRUPO IN (${v})) OR ${ITEM_NA_LISTA('P', "r.APLIC_PROD = 'E' AND r.SUBAPLIC_PROD = 'G'", v)})`,
		},
		servico: {
			rotulo: 'Serviço específico na lista', grupo: 'Aplicação', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/regra_cfop/busca/S', titulo: 'Selecionar serviço' },
			emLista: (v) => ITEM_NA_LISTA('S', "r.APLIC_SERV = 'E' AND r.SUBAPLIC_SERV = 'S'", v),
		},
	};
}

/** Opções das listas do filtro avançado. */
function opcoesFiltro() {
	const lista = (mapa) => opcoes(mapa);
	const curtas = (mapa) => opcoes(Object.fromEntries(Object.entries(mapa).map(([k, v]) => [k, v.split(':')[0]])));
	return {
		ent_sai: lista(t.ENT_SAI), substituicao: lista(t.SIM_NAO), dominio: lista(t.DOMINIOS), atividade_emitente: lista(t.ATIVIDADES),
		atividade_destinatario: lista(t.ATIVIDADES), contribuinte: lista(t.SIM_NAO), suframa: lista(t.SIM_NAO),
		aplic_produto: curtas(t.APLICACOES_PRODUTO), lista_produto: lista(t.LISTAS_PRODUTO), aplic_servico: curtas(t.APLICACOES_SERVICO), lista_servico: lista(t.LISTAS_SERVICO),
	};
}

/*
 * Colunas da grid: as padrão reproduzem a do desktop (código, CFOP, descrição, aplicação nos produtos e nos serviços,
 * e ativo, que vai junto da descrição) com as condições e as transações que usam a regra. Tipos próprios: prioridade, cfop, regra,
 * condicoes, aplicacao, situacao.
 */
function colunas() {
	return {
		prioridade: { rotulo: 'Prior.', grupo: 'Regra', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		codigo: { rotulo: 'Cód.', grupo: 'Regra', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		cfop: { rotulo: 'CFOP', grupo: 'Regra', tipo: 'cfop', padrao: true, dado: 'cfop', ordem: 'cfop' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		condicoes: { rotulo: 'Condições', grupo: 'Condições', tipo: 'condicoes', padrao: true, dado: 'condicoes' },
		produtos: { rotulo: 'Produtos', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'produtos', ordem: 'produtos' },
		servicos: { rotulo: 'Serviços', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'servicos', ordem: 'servicos' },
		transacoes: { rotulo: 'Transações', grupo: 'Regra', tipo: 'aplicacao', padrao: true, dado: 'transacoes', ordem: 'transacoes' },
		situacao: { rotulo: 'Situação', grupo: 'Regra', tipo: 'situacao', dado: 'situacao', ordem: 'ativo' },
		inventario: { rotulo: 'Inventário', grupo: 'Regra', tipo: 'texto', sql: "IF(r.CONSID_INVENT = 'S', 'Considera', 'Não considera')" },
		emitente: { rotulo: 'Emitente', grupo: 'Condições', tipo: 'texto', dado: 'texto_emitente' },
		destinatario: { rotulo: 'Destinatário', grupo: 'Condições', tipo: 'texto', dado: 'texto_destinatario' },
		aplicacao: { rotulo: 'Texto da aplicação', grupo: 'Regra', tipo: 'texto', sql: "LEFT(COALESCE(r.APLICACAO, ''), 300)" },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({
	codigo: ['r.CODIGO'], descricao: ['r.DESCRICAO'], cfop: ['r.CFOP', 'r.ENT_SAI'], ativo: ['r.ATIVO'],
	produtos: [PRIORIDADE_PRODUTO, "(CASE r.SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 ELSE 3 END)"], servicos: [PRIORIDADE_SERVICO],
	transacoes: [NAS_TRANSACOES()],
});

const ATALHOS = [
	{ nome: 'Ativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }] } },
	{ nome: 'Inativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
	{ nome: 'Fora de qualquer transação', definicao: { op: 'E', itens: [{ campo: 'em_transacao', operador: 'nao' }] } },
	{ nome: 'Com substituição tributária', definicao: { op: 'E', itens: [{ campo: 'substituicao', operador: 'em', valor: ['S'] }] } },
	{ nome: 'Por produtos específicos', definicao: { op: 'E', itens: [{ campo: 'aplic_produto', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Para serviços', definicao: { op: 'E', itens: [{ campo: 'aplic_servico', operador: 'em', valor: ['G', 'E'] }] } },
];

module.exports = { PUB, PRI, PRIORIDADE_PRODUTO, PRIORIDADE_SERVICO, ORDEM_DESKTOP, NAS_TRANSACOES, CFOP_COMPLETO, campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
