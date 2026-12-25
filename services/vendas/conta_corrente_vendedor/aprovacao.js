const b = require('../../financeiro/baixa/banco');
const custoItem = require('../custo_item_venda');
const calculo = require('./aprovacao_calculo');
const { r2 } = require('./faturamento_calculo');
const { opcional, sim } = require('./empresa');
const { contexto, movimento, lerItens, entra } = require('./saldo');

/*
 * Aprovação do pedido pela conta corrente do vendedor (464.11): o crédito que a empresa assume da diferença abaixo da
 * tabela, gravado por item em cad_orca_credito_conta_corrente e pro_orca_credito_conta_corrente (as tabelas do desktop).
 * Vira lançamento, sem aceite, quando o pedido é faturado (faturamento.js).
 *
 *   ler(codigo, t)                     itens com o limite, crédito gravado, saldos do vendedor, margem e avisos
 *   gravar(t, { codigo, ... })         grava ou troca a aprovação
 *   retirar(t, codigo)                 apaga a aprovação
 *   valorAprovado(codigo, t)           total do crédito (0 sem aprovação ou base sem as tabelas)
 *   foto(codigo, t) e conferirEdicao(t, codigo, foto)  antes e depois de gravar os itens do pedido: tira o crédito se eles mudaram
 */

const num = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).replace(/\0/g, '').trim();

/** Aprovação gravada: { id, usuario, usuario_nome, observacao, itens: Map(item do pedido → valor), total } ou null. */
async function gravada(codigo, t) {
	const [c] = await opcional(`SELECT c.ID id, c.USUARIO_ID usuario, c.OBSERVACAO observacao, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) usuario_nome
		FROM ${b.PRI()}.cad_orca_credito_conta_corrente c LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = c.USUARIO_ID WHERE c.ORCAMENTO_ID = :codigo`, { codigo }, t);
	if (!c) return null;
	const itens = await opcional(`SELECT PRO_ORCA_ID item, VALOR valor FROM ${b.PRI()}.pro_orca_credito_conta_corrente WHERE ORCAMENTO_CREDITO_CONTA_CORR_ID = :id`, { id: num(c.id) }, t);
	return {
		id: num(c.id), usuario: num(c.usuario), usuario_nome: texto(c.usuario_nome), observacao: texto(c.observacao),
		itens: new Map(itens.map((i) => [num(i.item), num(i.valor)])), total: r2(itens.reduce((s, i) => s + num(i.valor), 0)),
	};
}

async function valorAprovado(codigo, t) {
	const [c] = await opcional(`SELECT SUM(i.VALOR) total FROM ${b.PRI()}.cad_orca_credito_conta_corrente c
		JOIN ${b.PRI()}.pro_orca_credito_conta_corrente i ON i.ORCAMENTO_CREDITO_CONTA_CORR_ID = c.ID WHERE c.ORCAMENTO_ID = :codigo`, { codigo }, t);
	return r2(c && c.total);
}

/** Tudo o que a janela mostra e a gravação confere. */
async function ler(codigo, t) {
	const [c] = await b.consultar(`SELECT o.CODIGO codigo, o.FILIAL filial, o.VENDEDOR vendedor, o.FORMA_PAGAMENTO forma, o.TOTAL_PRODUTOS produtos, o.TOTAL_GERAL total,
			o.VALOR_FRETE frete, o.TRANSACAO transacao, COALESCE(NULLIF(TRIM(cl.APELIDO), ''), TRIM(cl.NOME)) cliente
		FROM ${b.PRI()}.cad_orca o LEFT JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = o.CLIENTE
		WHERE o.CODIGO = :codigo`, { codigo }, t);
	const ctx = await contexto(c, t);
	const { empresa: e, tabelas, vendedor } = ctx;
	const linhas = (await lerItens(codigo, t)).filter(entra);
	const aprovacao = await gravada(codigo, t);
	const opcoes = { percentualDesconto: num(e.CCV_PERCENTUAL_DESCONTO), brutoItem: sim(e.CCV_CALCULAR_VALOR_BRUTO_ITEM), tabelas };
	const itens = linhas.map((i) => ({
		...calculo.item(i, opcoes), sequencia: num(i.sequencia), descricao: texto(i.descricao), identificacao: texto(i.identificacao), unidade: texto(i.unidade),
		tabela_nome: texto(i.tabela_nome), credito: aprovacao ? r2(aprovacao.itens.get(num(i.id))) : 0,
	}));
	const custos = await custoItem.carregar({ produtos: linhas.map((i) => i.produto) }, t);
	const custo = r2(linhas.reduce((s, i) => s + custoItem.custoDoItem(custos.produtos.get(num(i.produto)), { indice: custos.indice, fatorQtde: num(i.fator_qtde) }).custo_medio * num(i.quantidade), 0));
	const m = movimento(ctx, { itens: linhas, frete: c.frete, produtos: c.produtos });
	const avisos = [];
	if (!ctx.usa) avisos.push('A conta corrente do vendedor está desligada na empresa deste registro: o crédito só entra se ela for ligada antes de faturar.');
	else if (!ctx.ativa) avisos.push('O vendedor está sem o cálculo da conta corrente no cadastro: o crédito só entra se ele for ativado antes de faturar.');
	else if (!ctx.lanca) avisos.push('A transação deste registro não entra na conta corrente do vendedor: ao faturar, nada é lançado.');
	return {
		registro: { codigo, filial: num(c.filial), cliente: texto(c.cliente), total: r2(c.total) },
		vendedor: { codigo: vendedor.codigo, nome: vendedor.nome, saldo: vendedor.saldo, limite: vendedor.limite },
		itens, aprovacao, custo, avisos, faturado: linhas.some((i) => num(i.faturada) > 0),
		saldo: { pedido: m.pedido, frete: m.frete, desconto_forma: m.desconto_forma, final: r2(vendedor.saldo + m.pedido + m.desconto_forma) },
		limite: r2(itens.reduce((s, i) => s + i.limite, 0)), margem_minima: r2(e.CCV_PERCENTUAL_MARGEM_MINIMA),
	};
}

/** Observação que vai para o lançamento ao faturar, com o texto do desktop. */
function observacaoDoLancamento({ dados, total, usuario, observacao }) {
	const margem = calculo.margem(dados.itens, dados.custo, total);
	const lucro = dados.itens.reduce((s, i) => s + i.tabela, 0) - dados.custo - total;
	return [`VENDEDOR ${usuario.codigo} - ${usuario.nome}`, `MARGEM ${b.moeda(margem)}%`, `VALOR LUCRO OBTIDO R$ ${b.moeda(lucro)}`, `VALOR TOTAL DÉBITO R$ ${b.moeda(dados.saldo.pedido)}`,
		`VALOR TOTAL CRÉDITO AUTORIZADO R$ ${b.moeda(total)}`, `VALOR TOTAL DO PEDIDO R$ ${b.moeda(dados.registro.total)}`, `PEDIDO Nº ${dados.registro.codigo}`]
		.join(' - ') + (observacao ? ` ${observacao}` : '');
}

/** Grava a aprovação (uma por pedido): troca a observação e o crédito de cada item. */
async function gravar(t, { codigo, usuario, observacao, observacaoLancamento, creditos }) {
	const p = { codigo, usuario, observacao, lancamento: observacaoLancamento };
	const [atual] = await b.consultar(`SELECT ID id FROM ${b.PRI()}.cad_orca_credito_conta_corrente WHERE ORCAMENTO_ID = :codigo FOR UPDATE`, { codigo }, t);
	let id = num(atual && atual.id);
	if (id) {
		await b.executar(`UPDATE ${b.PRI()}.cad_orca_credito_conta_corrente SET USUARIO_ID = :usuario, OBSERVACAO = :observacao, OBSERVACAO_LANCAMENTO = :lancamento WHERE ID = :id`, { ...p, id }, t);
		await b.executar(`DELETE FROM ${b.PRI()}.pro_orca_credito_conta_corrente WHERE ORCAMENTO_CREDITO_CONTA_CORR_ID = :id`, { id }, t);
	} else {
		id = num(await b.inserir(`INSERT INTO ${b.PRI()}.cad_orca_credito_conta_corrente (ORCAMENTO_ID, USUARIO_ID, OBSERVACAO, OBSERVACAO_LANCAMENTO)
			VALUES (:codigo, :usuario, :observacao, :lancamento)`, p, t));
	}
	for (const c of creditos) {
		await b.inserir(`INSERT INTO ${b.PRI()}.pro_orca_credito_conta_corrente (ORCAMENTO_CREDITO_CONTA_CORR_ID, PRO_ORCA_ID, VALOR) VALUES (:id, :item, :valor)`, { id, item: c.id, valor: c.valor }, t);
	}
	return id;
}

/** Apaga a aprovação do pedido (os itens saem junto, também em base sem a chave estrangeira). */
async function retirar(t, codigo) {
	await b.executar(`DELETE i FROM ${b.PRI()}.pro_orca_credito_conta_corrente i JOIN ${b.PRI()}.cad_orca_credito_conta_corrente c ON c.ID = i.ORCAMENTO_CREDITO_CONTA_CORR_ID
		WHERE c.ORCAMENTO_ID = :codigo`, { codigo }, t);
	return b.executar(`DELETE FROM ${b.PRI()}.cad_orca_credito_conta_corrente WHERE ORCAMENTO_ID = :codigo`, { codigo }, t);
}

/** Itens do pedido com crédito aprovado, antes de regravar (null = sem crédito, nada a conferir). */
async function foto(codigo, t) {
	const valor = await valorAprovado(codigo, t);
	return valor > 0 ? { valor, itens: await lerItens(codigo, t) } : null;
}

/** Depois de regravar os itens: se algum mudou, tira a aprovação. Devolve o valor retirado (0 = continua). */
async function conferirEdicao(t, codigo, antes) {
	if (!antes || !calculo.itensMudaram(antes.itens, await lerItens(codigo, t))) return 0;
	await retirar(t, codigo);
	return antes.valor;
}

module.exports = { ler, gravar, retirar, valorAprovado, foto, conferirEdicao, observacaoDoLancamento };
