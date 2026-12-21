/*
 * Regras puras da nota de débito de pagamento antecipado (Reforma Tributária 2027, chamado 52508). Sem banco.
 *
 * A partir de 2027, o recebimento antecipado de cliente (venda ainda não entregue) exige uma NF-e de nota de débito
 * (finalidade 6, tipo 06 = pagamento antecipado), CFOP 5.949 (mesma UF) ou 6.949 (outra UF), emitida até 5 dias depois
 * do recebimento e no máximo até o dia 3 do mês seguinte. Fica dispensada quando a NF-e de venda sai em até 5 dias do
 * recebimento. Decisões aprovadas: a antecipação é sempre ligada a um pedido de venda; os itens da nota são os do
 * pedido, proporcionais ao valor recebido; IBS/CBS pelo cálculo de impostos da API (services/fiscal/tributacao).
 */

const SITUACOES = { PENDENTE: 'Pendente', EMITIDA: 'Emitida', DISPENSADA: 'Dispensada', CANCELADA: 'Cancelada' };
const TIPO_NOTA_DEBITO = 'PAGAMENTO_ANTECIPADO';
const INICIO_PADRAO = '2027-01-01';
const DIAS_PRAZO = 5;
const DIA_LIMITE_MES_SEGUINTE = 3;
const MOTIVO_DISPENSA_FATURAMENTO = 'Mercadoria faturada em até 5 dias do recebimento';
const MOTIVO_ESTORNO = 'Recebimento antecipado estornado';
// Pedido de venda que aceita antecipação: tipos e situações faturáveis (como o faturar pedido)
const TIPOS_PEDIDO = ['1', '2', '3'];
const SITUACOES_PEDIDO = ['AI', 'AP', 'FP'];
const APROVADOS_PRODUTO = ['A', 'C', 'G', 'P', 'D'];
const CASAS_QTDE = 4;
const CASAS_UNITARIO = 7;

const num = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
	return Number.isFinite(n) ? n : 0;
};
const texto = (v) => String(v ?? '').trim();
const arred = (v, casas = 2) => Math.round((num(v) + Number.EPSILON) * 10 ** casas) / 10 ** casas;

/** Data (Date ou texto) como AAAA-MM-DD; '' se inválida. */
function dataIso(v) {
	if (v === null || v === undefined || v === '') return '';
	if (v instanceof Date) {
		if (Number.isNaN(v.getTime())) return '';
		const p = (n) => String(n).padStart(2, '0');
		return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
	}
	const t = String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) ? t : '';
}

/** Soma dias a uma data AAAA-MM-DD (em UTC, sem fuso). */
function somarDias(data, dias) {
	const d = new Date(`${dataIso(data)}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + Number(dias || 0));
	return d.toISOString().slice(0, 10);
}

/**
 * Último dia para emitir a nota de débito: o menor entre o recebimento + 5 dias e o dia 3 do mês seguinte.
 * Ex.: 31/01 → 03/02; 11/01 → 16/01; 29/12/2027 → 03/01/2028.
 */
function prazo(dataRecebimento) {
	const d = dataIso(dataRecebimento);
	if (!d) return '';
	const maisCinco = somarDias(d, DIAS_PRAZO);
	const [a, m] = d.split('-').map(Number);
	const proximo = m === 12 ? { a: a + 1, m: 1 } : { a, m: m + 1 };
	const dia3 = `${proximo.a}-${String(proximo.m).padStart(2, '0')}-${String(DIA_LIMITE_MES_SEGUINTE).padStart(2, '0')}`;
	return maisCinco < dia3 ? maisCinco : dia3;
}

/** A antecipação recebida nesta data exige a nota de débito (data >= início do parâmetro da empresa)? */
function exigeNota(dataRecebimento, inicio) {
	const d = dataIso(dataRecebimento);
	const i = dataIso(inicio) || INICIO_PADRAO;
	return !!d && d >= i;
}

/** A NF-e de venda emitida nesta data dispensa a nota de débito (emissão <= recebimento + 5 dias)? */
function dispensaPelaVenda(dataRecebimento, dataEmissaoVenda) {
	const r = dataIso(dataRecebimento);
	const e = dataIso(dataEmissaoVenda);
	return !!r && !!e && e <= somarDias(r, DIAS_PRAZO);
}

/** Valor da nota de débito (pura): o recebido menos o que já foi faturado em até 5 dias (VALOR_DISPENSADO). */
const valorNota = (r) => arred(Math.max(0, num(r && r.VALOR) - num(r && r.VALOR_DISPENSADO)));

/**
 * Dispensa pelo faturamento em até 5 dias, só do que a venda forneceu (pura; chamado 52508: a nota de débito sai sobre
 * "a parcela ainda não fornecida"). pendencias: as PENDENTE de um pedido, da mais antiga para a mais nova; fornecido: valor
 * líquido dos produtos do pedido nesta nota de venda. O fornecido é consumido nessa ordem, só pelas que estão dentro dos
 * 5 dias. Devolve [{ id, dispensado (deste faturamento), restante, total }] só das que tiveram dispensa.
 */
function dispensaParcial(pendencias, fornecido, emissao) {
	let resta = arred(fornecido);
	const r = [];
	for (const p of pendencias || []) {
		if (!(resta > 0.004)) break;
		if (!dispensaPelaVenda(p.DATA_RECEBIMENTO, emissao)) continue;
		const aberto = valorNota(p);
		if (!(aberto > 0)) continue;
		const dispensado = arred(Math.min(aberto, resta));
		resta = arred(resta - dispensado);
		const restante = arred(aberto - dispensado);
		r.push({ id: num(p.ID), dispensado, restante: restante > 0.009 ? restante : 0, total: !(restante > 0.009) });
	}
	return r;
}

/** Situação do prazo de uma pendência na data de hoje: VENCIDO, VENCE_HOJE, VENCE_AMANHA, NO_PRAZO. */
function situacaoPrazo(prazoEmissao, hoje) {
	const p = dataIso(prazoEmissao);
	const h = dataIso(hoje);
	if (!p || !h) return '';
	if (p < h) return 'VENCIDO';
	if (p === h) return 'VENCE_HOJE';
	if (p === somarDias(h, 1)) return 'VENCE_AMANHA';
	return 'NO_PRAZO';
}

/** CFOP da nota de débito pela UF da empresa e a do cliente: 5.949 (mesma UF) ou 6.949 (outra UF). */
function cfop(ufEmpresa, ufCliente) {
	const e = texto(ufEmpresa).toUpperCase();
	const c = texto(ufCliente).toUpperCase();
	return e && c && e !== c ? '6.949' : '5.949';
}

/**
 * Pedido que aceita a antecipação (pura): mesmo cliente e empresa do recebimento, pedido de venda aprovado e não
 * totalmente faturado. Devolve a lista de problemas (vazia = ok).
 */
function conferirPedido(pedido, { cliente, filial, codigo }) {
	const rot = `O pedido ${codigo}`;
	if (!pedido) return [`${rot} não existe.`];
	const erros = [];
	if (!TIPOS_PEDIDO.includes(texto(pedido.TIPO))) erros.push(`${rot} não é um pedido de venda ou ordem de serviço.`);
	const sit = texto(pedido.SITUACAO).toUpperCase();
	if (sit === 'FT' || sit === 'FI') erros.push(`${rot} já foi faturado: a antecipação precisa de um pedido com saldo a faturar.`);
	else if (!SITUACOES_PEDIDO.includes(sit)) erros.push(`${rot} está na situação ${sit || 'em aberto'}: só pedidos aprovados (integral ou parcial) ou faturados em parte recebem antecipação.`);
	if (cliente && num(pedido.CLIENTE) !== num(cliente)) erros.push(`${rot} é de outro cliente.`);
	if (filial && num(pedido.FILIAL) !== num(filial)) erros.push(`${rot} é de outra empresa (empresa ${num(pedido.FILIAL)}).`);
	return erros;
}

/** Saldo a faturar do item do pedido, na unidade do item. */
const saldoItem = (l) => Math.max(0, arred(num(l.QUANTIDADE) - num(l.QTDE_MOV), 7));

/** Itens aprovados com saldo, com o líquido do saldo (desconto proporcional à quantidade). Pura. */
function itensComSaldo(linhas) {
	return (linhas || [])
		.filter((l) => APROVADOS_PRODUTO.includes(texto(l.APROVADO).toUpperCase()) && num(l.PRODUTO) > 0)
		.map((l) => {
			const saldo = saldoItem(l);
			const qtd = num(l.QUANTIDADE);
			const desconto = qtd > 0 ? (num(l.DESCONTO) / qtd) * saldo : 0;
			return { linha: l, produto: num(l.PRODUTO), saldo, liquido: arred(saldo * num(l.UNITARIO) - desconto) };
		})
		.filter((i) => i.saldo > 0 && i.liquido > 0);
}

/**
 * Rateio do valor recebido pelos itens com saldo (pura): valor de cada item = recebido × líquido do item ÷ soma dos
 * líquidos (2 casas), a diferença do arredondamento no item de maior líquido; quantidade = saldo × (valor ÷ líquido),
 * em 4 casas e no mínimo 0,0001; unitário com 7 casas, arredondado para cima, e o que passar do valor vai como desconto
 * (o líquido de cada item fica exatamente o valor rateado).
 * @returns {Array<{ produto, linha, quantidade, unitario, desconto, valor }>}
 */
/**
 * Total do pedido que pode ser antecipado (pura): soma dos líquidos dos produtos aprovados inteiros (sem descontar o já
 * faturado), a mesma base do rateio da nota de débito. Serviços não entram (a nota de débito leva só produtos).
 */
function totalAntecipavel(linhas) {
	return arred(itensComSaldo((linhas || []).map((l) => ({ ...l, QTDE_MOV: 0 }))).reduce((s, i) => s + i.liquido, 0));
}

const moeda = (v) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Antecipação que passa do pedido (pura; decisão de 20/12/2026: bloquear). Devolve a mensagem, ou '' quando cabe
 * (valor + já antecipado <= total dos produtos aprovados, com tolerância de 1 centavo).
 */
function conferirLimite({ pedido, valor, total, antecipado }) {
	const disponivel = arred(Math.max(0, num(total) - num(antecipado)));
	if (arred(valor) <= disponivel + 0.009) return '';
	return `O recebimento antecipado de R$ ${moeda(valor)} passa do valor do pedido ${pedido}: produtos aprovados R$ ${moeda(total)}, `
		+ `já antecipado R$ ${moeda(antecipado)}, disponível R$ ${moeda(disponivel)}. Receba no máximo o disponível ou ajuste o pedido.`;
}

function ratear(valorRecebido, itens) {
	const total = arred(valorRecebido);
	const lista = (itens || []).filter((i) => i.liquido > 0);
	if (!(total > 0) || !lista.length) return [];
	const soma = lista.reduce((s, i) => s + i.liquido, 0);
	const valores = lista.map((i) => arred((total * i.liquido) / soma));
	const diferenca = arred(total - valores.reduce((s, v) => s + v, 0));
	if (diferenca) {
		let maior = 0;
		lista.forEach((i, k) => { if (i.liquido > lista[maior].liquido) maior = k; });
		valores[maior] = arred(valores[maior] + diferenca);
	}
	return lista.map((i, k) => {
		const valor = valores[k];
		const proporcao = i.liquido > 0 ? valor / i.liquido : 0;
		const quantidade = Math.max(0.0001, arred(i.saldo * proporcao, CASAS_QTDE));
		const fator = 10 ** CASAS_UNITARIO;
		const unitario = Math.ceil(arred((valor / quantidade) * fator, 4)) / fator;
		const bruto = arred(quantidade * unitario);
		return { produto: i.produto, linha: i.linha, quantidade, unitario, desconto: Math.max(0, arred(bruto - valor)), valor };
	}).filter((x) => x.valor > 0);
}

/**
 * Tributos da nota de débito de pagamento antecipado (pura; decisão de 20/12/2026): sem ICMS e sem PIS/COFINS, o IBS/CBS
 * continua pela regra fiscal. ICMS não tributado com a origem do produto: CST 41 no regime normal, CSOSN 400 no Simples
 * (S/SE); PIS e COFINS 08 (sem incidência); sem IPI. Vai como "tributos digitados" (dispensa a regra de ICMS do item).
 */
function tributosNotaDebito({ origem, regime }) {
	const o = String(Math.trunc(num(origem)) % 10);
	const simples = ['S', 'SE'].includes(texto(regime).toUpperCase() || 'S');
	return { cst: o + (simples ? '400' : '41'), cst_pis: '08', cst_cofins: '08' };
}

/** Motivo informado para dispensar ou cancelar (obrigatório, até 255 caracteres). Devolve { motivo } ou { erro }. */
function motivo(v) {
	const m = texto(v).replace(/\s+/g, ' ');
	if (m.length < 5) return { erro: 'Informe o motivo (pelo menos 5 caracteres).' };
	return { motivo: m.slice(0, 255) };
}

/** Transação marcada como nota de débito de pagamento antecipado? */
const ehTransacaoNotaDebito = (tr) => !!tr && texto(tr.TIPO_NOTA_DEBITO ?? tr.tipo_nota_debito).toUpperCase() === TIPO_NOTA_DEBITO;

module.exports = {
	SITUACOES, TIPO_NOTA_DEBITO, INICIO_PADRAO, DIAS_PRAZO, MOTIVO_DISPENSA_FATURAMENTO, MOTIVO_ESTORNO, TIPOS_PEDIDO, SITUACOES_PEDIDO,
	num, texto, arred, dataIso, somarDias, prazo, exigeNota, dispensaPelaVenda, situacaoPrazo, cfop, conferirPedido, saldoItem, itensComSaldo,
	totalAntecipavel, conferirLimite, tributosNotaDebito, valorNota, dispensaParcial, ratear, motivo, ehTransacaoNotaDebito,
};
