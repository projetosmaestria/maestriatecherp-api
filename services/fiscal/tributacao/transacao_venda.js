const banco = require('./banco');
const helper = require('../../../utils/helper.util');

/*
 * Transação dos orçamentos, pedidos e OS do SAX Web e do aplicativo (etapa 6, decisões 1 a 6 de
 * docs/fiscal/08_etapa6_proposta.md):
 *
 * - Parâmetro da empresa `principal.empresa_parametros.transacao_venda` (Empresas > Parâmetros da empresa > Regras das
 *   telas > Vendas; catálogo utils/parametros_catalogo.js, tipo `transacao`). Preenchido, vale ele e a tela esconde o
 *   campo; vazio (NULL/0), o vendedor escolhe.
 * - Transações oferecidas: as de saída para cliente, ativas, de venda, outras saídas ou transferência (TIPO V/O/T) da
 *   empresa, restritas às liberadas ao vendedor em `transacoes_vendedor` como o desktop (DADOS.pas
 *   GetListaTransacoesVendedor: sem nenhuma liberada, nenhuma; supervisor e acesso restrito veem todas). Sem filtrar
 *   TRIBUT (remessa e bonificação sem tributos são pedidos válidos; o cálculo avisa).
 * - Sem o script scripts_banco/script_transacao_venda_web.sql (coluna inexistente), o parâmetro vale vazio.
 */

const TIPOS = ['V', 'O', 'T'];
const NOMES_TIPO = { V: 'Venda', O: 'Outras saídas', T: 'Transferência' };
const texto = (v) => String(v === null || v === undefined ? '' : v).trim();

/** Condição SQL das transações que servem para o pedido (alias `t`). */
const CONDICAO = `t.ENT_SAI = 'S' AND t.CLI_FOR = 'C' AND COALESCE(t.ATIVA, 'S') = 'S' AND t.TIPO IN ('V', 'O', 'T')`;

/** Supervisor ou acesso restrito: vê todas as transações (como o desktop, QPERMISSAO.Tag = 1). */
const veTodas = (req) => !req || !!req.restrito || helper.ehSupervisor(req.supervisor);

/** Linha de transacoes → resposta. Pura. */
function paraResposta(l) {
	if (!l) return null;
	const tipo = texto(l.TIPO);
	return {
		codigo: Number(l.CODIGO),
		nome: texto(l.NOME),
		tipo,
		tipo_nome: NOMES_TIPO[tipo] || tipo,
		tributa: texto(l.TRIBUT || 'S').toUpperCase() === 'S',
		valida: l.VALIDA === undefined ? true : Number(l.VALIDA) === 1,
	};
}

/**
 * Código gravado no parâmetro da empresa (0 = vazio). Coluna ou tabela inexistente (script não aplicado) = vazio.
 * @param {number} filial empresas.FILIAL
 */
async function codigoDoParametro(filial, { transaction = null } = {}) {
	if (!(Number(filial) > 0)) return 0;
	try {
		const l = await banco.primeira(`SELECT transacao_venda FROM ${banco.PRI()}.empresa_parametros WHERE empresa_id = :filial`,
			{ filial: Number(filial) }, transaction);
		return Number(l && l.transacao_venda) || 0;
	} catch (e) {
		if (/Unknown column|doesn't exist/i.test(String(e && e.message))) return 0;
		throw e;
	}
}

/**
 * Parâmetro da empresa com o nome da transação: `{ codigo, nome, tipo, tipo_nome, tributa, valida }` ou null (vazio).
 * `valida` = false quando a transação gravada não serve mais (inativada, de entrada...): a gravação recusa e a tela avisa.
 */
async function parametro(filial, { transaction = null } = {}) {
	const codigo = await codigoDoParametro(filial, { transaction });
	if (!codigo) return null;
	const l = await banco.primeira(
		`SELECT t.CODIGO, t.NOME, t.TIPO, t.TRIBUT, (${CONDICAO}) AS VALIDA FROM ${banco.PRI()}.transacoes t WHERE t.FILIAL = :filial AND t.CODIGO = :codigo`,
		{ filial: Number(filial), codigo }, transaction);
	return l ? paraResposta(l) : { codigo, nome: '', tipo: '', tipo_nome: '', tributa: true, valida: false };
}

/** Códigos liberados ao vendedor na empresa (transacoes_vendedor); null = todas (supervisor/restrito). */
async function liberadasAoVendedor(req, filial, { transaction = null } = {}) {
	if (veTodas(req)) return null;
	const linhas = await banco.consultar(`SELECT COD_TRANSACAO c FROM ${banco.PRI()}.transacoes_vendedor WHERE VENDEDOR = :vendedor AND EMPRESA = :filial`,
		{ vendedor: Number(req.userId) || 0, filial: Number(filial) }, transaction);
	return [...new Set(linhas.map((l) => Number(l.c)).filter((c) => c > 0))];
}

/** Transações que o usuário pode escolher no pedido da empresa (ordem de código). */
async function listar(req, filial, { transaction = null } = {}) {
	const liberadas = await liberadasAoVendedor(req, filial, { transaction });
	if (liberadas && !liberadas.length) return [];
	const linhas = await banco.consultar(
		`SELECT t.CODIGO, t.NOME, t.TIPO, t.TRIBUT FROM ${banco.PRI()}.transacoes t
		WHERE t.FILIAL = :filial AND ${CONDICAO}${liberadas ? ' AND t.CODIGO IN (:liberadas)' : ''}
		ORDER BY t.CODIGO`,
		{ filial: Number(filial), ...(liberadas ? { liberadas } : {}) }, transaction);
	return linhas.map(paraResposta);
}

/**
 * Confere a transação informada para a empresa. Devolve a lista de problemas (vazia = ok).
 * @param {object} p
 * @param {number} p.codigo transacoes.CODIGO
 * @param {number} p.filial empresa do pedido
 * @param {object} [p.req] requisição (restrição por vendedor); sem ela, não confere a restrição
 * @param {boolean} [p.conferirVendedor] confere transacoes_vendedor (a do parâmetro da empresa não precisa)
 */
async function validar({ codigo, filial, req = null, conferirVendedor = true, transaction = null }) {
	const c = Number(codigo) || 0;
	if (!c) return [];
	const l = await banco.primeira(
		`SELECT t.CODIGO, t.NOME, t.TIPO, (${CONDICAO}) AS VALIDA FROM ${banco.PRI()}.transacoes t WHERE t.FILIAL = :filial AND t.CODIGO = :codigo`,
		{ filial: Number(filial) || 0, codigo: c }, transaction);
	if (!l) return [`A transação ${c} não existe na empresa ${filial}.`];
	if (Number(l.VALIDA) !== 1) {
		return [`A transação ${c} - ${texto(l.NOME)} não serve para orçamentos e pedidos: use uma transação ativa de saída para cliente (venda, outras saídas ou transferência).`];
	}
	if (conferirVendedor && req) {
		const liberadas = await liberadasAoVendedor(req, filial, { transaction });
		if (liberadas && !liberadas.includes(c)) {
			return [`A transação ${c} - ${texto(l.NOME)} não está liberada para você nesta empresa (Cadastros > Colaboradores > Transações liberadas).`];
		}
	}
	return [];
}

/**
 * Transação que o pedido grava (decisões 5 e 6). Pura.
 * - Novo (ou empresa trocada): o parâmetro da empresa, se preenchido; senão a informada; senão 0.
 * - Edição: mantém a gravada (o parâmetro vale para os novos); com o parâmetro vazio, a informada pode trocá-la.
 * @returns {{ codigo: number, origem: 'parametro'|'informada'|'gravada'|'' }}
 */
function resolver({ parametro: param = 0, informada = 0, gravada = 0, edicao = false }) {
	const p = Number(param) || 0;
	const i = Number(informada) || 0;
	const g = Number(gravada) || 0;
	if (edicao && g) {
		if (!p && i && i !== g) return { codigo: i, origem: 'informada' };
		return { codigo: g, origem: 'gravada' };
	}
	if (p) return { codigo: p, origem: 'parametro' };
	if (i) return { codigo: i, origem: 'informada' };
	return { codigo: 0, origem: '' };
}

module.exports = { TIPOS, CONDICAO, codigoDoParametro, parametro, liberadasAoVendedor, listar, validar, resolver, paraResposta, veTodas };
