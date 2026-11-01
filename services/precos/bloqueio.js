const calculo = require('./calculo');
const custoMedio = require('./custo_medio');
const { PUB, PRI, consultar } = require('./banco');

/*
 * Bloqueio de produto para recálculo de preço (cad_prod.BLOQ_RECALC), como o SAX desktop.
 *
 * Quando bloqueia (NF.pas:24434-24492 e 32064-32150): só a nota de ENTRADA de COMPRA (transação TIPO 'C',
 * ENT_SAI 'E') cuja transação está configurada para isso, no SAX desktop em Transações > "Recalcular custo médio"
 * (transacoes.CUSTO) e "Bloquear produto" (transacoes.BLOQ_PROD, CADTRANSACOES.pas:4531-4552):
 *   CUSTO 'P' (automático com encargos) ou 'M' (manual), e
 *   BLOQ_PROD 'S' (sempre) ou 'M' (só quando o unitário da nota é maior que o custo médio × fator da unidade × índice).
 * No caso 'P' o produto é bloqueado EM VEZ de recalcular o custo médio. Não existe outro caminho de bloqueio.
 *
 * Onde o bloqueio vale (o produto bloqueado não entra): faturamento com transação de venda, compra, transferência ou
 * permuta (TIPO V, C, T, P — NF.pas:8911/11899), venda rápida (VendaRapida.pas:1907), orçamento/pedido/OS
 * (CadOrcamentos.pas:3909/8841/23317/32236) e pedido de compra/cliente (PedidosCliFor.pas:1048/1685).
 * Item já gravado no documento continua (o desktop só confere na inclusão do item).
 */

const TIPOS_QUE_CONFEREM = ['V', 'C', 'T', 'P'];
const CAMINHO = 'Compras > Custos e preços > Desbloqueio de produtos';

class ErroProdutoBloqueado extends Error {
	constructor(produtos) {
		super(produtos.map(mensagem).join(' '));
		this.produtos = produtos;
		this.erros = produtos.map(mensagem);
		this.status = 422;
	}
}

/** Mensagem do produto bloqueado (a mesma em toda tela e no aplicativo). */
function mensagem(p) {
	const nome = p.descricao ? `${p.codigo} - ${p.descricao}` : String(p.codigo);
	return `Produto ${nome} bloqueado para recálculo de preço: desbloqueie em ${CAMINHO}.`;
}

/**
 * A transação bloqueia o produto nesta entrada? (puro)
 * @param {{tipo:string, ent_sai:string, custo:string, bloq_prod:string}} transacao
 * @param {{unitario:number, fatorVal?:number, custoMedio:number, indexado?:boolean, indice?:number}} item
 */
function transacaoBloqueia(transacao, { unitario, fatorVal = 1, custoMedio: custo, indexado = false, indice = 0 }) {
	if (!transacao) return false;
	const tipo = String(transacao.tipo || '').toUpperCase();
	const entSai = String(transacao.ent_sai || '').toUpperCase();
	const regra = String(transacao.custo || '').toUpperCase();
	const bloq = String(transacao.bloq_prod || '').toUpperCase();
	if (tipo !== 'C' || entSai !== 'E' || !['P', 'M'].includes(regra)) return false;
	if (bloq === 'S') return true;
	if (bloq !== 'M') return false;
	const medio = calculo.aplicarIndice((Number(custo) || 0) * (Number(fatorVal) || 1), indice, indexado);
	return (Number(unitario) || 0) > medio;
}

/** A transação do documento exige produto liberado? (venda, compra, transferência, permuta) */
const transacaoConfere = (transacao) => Boolean(transacao) && TIPOS_QUE_CONFEREM.includes(String(transacao.tipo || '').toUpperCase());

/** Produtos bloqueados entre os códigos: [{codigo, descricao}]. */
async function bloqueados(codigos, { transaction = null } = {}) {
	const lista = [...new Set([].concat(codigos || []).map(Number).filter(Boolean))];
	if (!lista.length) return [];
	return consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${PUB()}.cad_prod WHERE CODIGO IN (:lista) AND BLOQ_RECALC = 'S' ORDER BY CODIGO`,
		{ lista }, transaction);
}

/**
 * Confere os produtos que estão ENTRANDO no documento (itens novos). Devolve as mensagens (vazio = liberados).
 * Uso: `erros.push(...await bloqueio.conferir(codigosNovos))` ou `await bloqueio.exigirLiberados(codigos)` (lança 422).
 */
async function conferir(codigos, opcoes = {}) {
	return (await bloqueados(codigos, opcoes)).map(mensagem);
}

/** Lança ErroProdutoBloqueado (status 422, com `erros`) se algum produto estiver bloqueado. */
async function exigirLiberados(codigos, opcoes = {}) {
	const lista = await bloqueados(codigos, opcoes);
	if (lista.length) throw new ErroProdutoBloqueado(lista);
}

/**
 * Nota de entrada gravada: marca BLOQ_RECALC nos itens que a transação manda bloquear.
 * @param {Array<{produtoId:number, unitario:number, unid?:{fatorVal:number}}>} itens
 * @param {object} transacao model Transacoes (tipo, ent_sai, custo, bloq_prod)
 * @returns {Promise<number[]>} produtos bloqueados
 */
async function marcarPelaNota(itens, transacao, { transaction } = {}) {
	if (!transacao || !itens || !itens.length) return [];
	const regra = String(transacao.custo || '').toUpperCase();
	if (String(transacao.tipo || '').toUpperCase() !== 'C' || !['P', 'M'].includes(regra) || !['S', 'M'].includes(String(transacao.bloq_prod || '').toUpperCase())) return [];
	const codigos = [...new Set(itens.map((i) => Number(i.produtoId)).filter(Boolean))];
	const prods = await consultar(`SELECT CODIGO, CUSTO_MEDIO, INDEXADO FROM ${PUB()}.cad_prod WHERE CODIGO IN (:codigos)`, { codigos }, transaction);
	const [par] = await consultar(`SELECT INDICE FROM ${PRI()}.parametros LIMIT 1`, {}, transaction).catch(() => [{}]);
	const marcar = new Set();
	for (const item of itens) {
		const p = prods.find((x) => Number(x.CODIGO) === Number(item.produtoId));
		if (!p) continue;
		if (transacaoBloqueia(transacao, {
			unitario: item.unitario, fatorVal: item.unid ? item.unid.fatorVal : 1, custoMedio: p.CUSTO_MEDIO,
			indexado: p.INDEXADO === 'S', indice: Number(par && par.INDICE) || 0,
		})) marcar.add(Number(item.produtoId));
	}
	if (marcar.size) await custoMedio.marcarBloqueio([...marcar], true, { transaction });
	return [...marcar];
}

module.exports = {
	ErroProdutoBloqueado, mensagem, transacaoBloqueia, transacaoConfere, bloqueados, conferir, exigirLiberados, marcarPelaNota,
	TIPOS_QUE_CONFEREM, CAMINHO,
};
