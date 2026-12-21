/*
 * Regras puras do Faturar (330.04) e do Estornar (330.07) da Ordem de Faturamento, sem banco (decisões aprovadas em
 * 20/12/2026, docs/ordem_faturamento/02_faturar_estornar.md). Fonte no desktop: VENDAS/OrdensFatur.pas (btnFaturarClick
 * l. 814-1698, popEstonarClick l. 262-429) e VENDAS/FuncoesVendas.pas (Faturar).
 *   foraDoEscopo        o que a ordem usa e o SAX Web não fatura (decisão 1): a ordem inteira vai para o desktop
 *   ordenar             ordem das notas: região, sub-região, prioridade, cliente, responsável e data (OrdensFatur l. 1364)
 *   descontosDaOrdem    desconto da ordem rateado só nos produtos (decisão 6; FuncoesVendas l. 4564-4600)
 *   vencimentoContrato  dia do contrato no mês do "vencimento dos contratos" (FuncoesVendas l. 8197-8226)
 *   fatorProporcional   parcela proporcional do contrato (PARCELA_PROPORCIONAL_CONTRATO; FuncoesVendas l. 3517-3535)
 *   escalarServicos     serviços do contrato reduzidos na proporção, com os centavos no último
 * Ordem de recebimentos (20/12/2026, docs/ordem_faturamento/03_recebimentos_cancelar.md):
 *   valorDoTitulo       valor da nota de um título recebido (getValorRecebimento/getValorPagoRecebimento do desktop)
 *   itensNoValor        produtos e serviços da parcela rateados para somar exatamente o valor do título
 *                       (servicosNoValor: o mesmo, nome antigo)
 *   motivoTitulo        o que deixa um título da ordem de fora (não recebido, ligado a outra nota, situação do pedido)
 */

const num = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const sn = (v) => texto(v).toUpperCase() === 'S';
const arred = (v, casas = 2) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;

const PRODUTO_APROVADO = ['A', 'C', 'G', 'P', 'D'];

/** Série de nota modelo 21/22 (comunicação/telecomunicação): fora desta etapa (decisão 19). */
const serieComunicacao = (serie) => !!serie && ['21', '22'].includes(texto(serie.MODELO ?? serie.modelo));

/**
 * Motivos que impedem faturar a ordem pelo SAX Web (lista vazia = pode). A ordem que usa qualquer um deles é faturada
 * pelo SAX desktop (decisão 1): série modelo 21/22, multifaturamento, distribuição de valores
 * entre empresas, WMS, agrupar pedidos do mesmo cliente, devolução e "não faturar frete".
 * @param {object} ordem linha de ordens_fatur
 * @param {object} p { parametros (linha de parametros), serie (série da ordem), pedidos (linhas com TIPO) }
 */
function foraDoEscopo(ordem, { parametros = {}, serie = null, pedidos = [] } = {}) {
	const motivos = [];
	// Ordem de recebimentos: faturada pelo SAX Web desde 20/12/2026 (uma nota por título recebido — decisão R1)
	if (serieComunicacao(serie)) motivos.push(`a série ${texto(serie.NOME) || num(ordem.SERIE)} é de nota modelo 21/22 (comunicação)`);
	if (sn(parametros.MULTI_FATURAMENTO) || sn(ordem.MULTI_FATURAMENTO)) motivos.push('o multifaturamento (garantia, cortesia e assinatura) está ligado');
	if (num(ordem.PERCENTUAL_DISTRIBUICAO_PRODUTO) > 0 || num(ordem.VALOR_DISTRIBUICAO_PRODUTO) > 0 || num(ordem.TRANSACAO_DISTRIBUICAO) > 0) {
		motivos.push('tem distribuição de valores entre empresas');
	}
	if (sn(parametros.ATIVAR_RECURSOS_WMS)) motivos.push('os recursos de WMS (endereçamento do lote) estão ligados');
	if (sn(ordem.AGRUP_PED)) motivos.push('agrupa os pedidos do mesmo cliente numa nota');
	if (sn(ordem.NAO_FATURAR_FRETE)) motivos.push('está marcada para não faturar o frete');
	const devolucoes = pedidos.filter((p) => texto(p.TIPO) === '5').map((p) => num(p.CODIGO));
	if (devolucoes.length) motivos.push(`tem devolução (pedido${devolucoes.length > 1 ? 's' : ''} ${devolucoes.join(', ')})`);
	return motivos;
}

/** Mensagem do 422 de fora do escopo. */
const mensagemForaDoEscopo = (motivos) => `Esta ordem não pode ser faturada pelo MaestriaTech: ${motivos.join('; ')}. Fature no MaestriaTech desktop.`;

/**
 * Ordem das notas, como o desktop (OrdensFatur.pas l. 1364): região, sub-região e prioridade do cliente, cliente,
 * responsável financeiro e, do mesmo cliente, os pedidos mais novos primeiro. Pura; não altera a lista recebida.
 */
function ordenar(pedidos) {
	const cmp = (a, z) => (a < z ? -1 : a > z ? 1 : 0);
	return [...(pedidos || [])].sort((a, z) => cmp(num(a.REGIAO), num(z.REGIAO)) || cmp(num(a.SUBREGIAO), num(z.SUBREGIAO))
		|| cmp(num(a.PRIOR), num(z.PRIOR)) || cmp(num(a.CLIENTE), num(z.CLIENTE)) || cmp(num(a.CLIENTE_FINANC), num(z.CLIENTE_FINANC))
		|| cmp(texto(z.DATA_PEDIDO), texto(a.DATA_PEDIDO)) || cmp(texto(z.HORA_PEDIDO), texto(a.HORA_PEDIDO)) || cmp(num(z.CODIGO), num(a.CODIGO)));
}

/**
 * Desconto dos produtos com o desconto da ordem (decisão 6, como o desktop: só nos produtos, rateado pelo valor bruto de
 * cada item, os centavos no último). Vale quando a ordem tem desconto diferente do do pedido: a tela grava como padrão
 * o desconto do pedido (produtos + serviços) e o desktop, o dos produtos — os dois contam como "sem mudança". O
 * desconto da ordem é o do pedido inteiro (como a grade mostra), então o dos serviços fica e o dos produtos é o resto.
 * Devolve Map(sequência → desconto do item, na quantidade inteira do item) ou null quando não muda nada. Pura.
 */
function descontosDaOrdem(pedido, produtos) {
	const descOrdem = arred(pedido.DESC_ORDEM);
	const descProd = arred(pedido.DESC_PROD);
	const descServ = arred(pedido.DESC_SERV);
	if (!(descOrdem > 0) || Math.abs(descOrdem - descProd) < 0.005 || Math.abs(descOrdem - (descProd + descServ)) < 0.005) return null;
	const itens = (produtos || []).filter((l) => PRODUTO_APROVADO.includes(texto(l.APROVADO).toUpperCase()) && num(l.QUANTIDADE) > 0);
	if (!itens.length) return null;
	const brutos = itens.map((l) => arred(num(l.UNITARIO) * num(l.QUANTIDADE)));
	const totalBruto = arred(brutos.reduce((s, v) => s + v, 0));
	const alvo = Math.min(arred(Math.max(0, descOrdem - descServ)), totalBruto);
	const mapa = new Map();
	let usado = 0;
	itens.forEach((l, i) => {
		const ultimo = i === itens.length - 1;
		let d = ultimo ? arred(alvo - usado) : (totalBruto > 0 ? arred((alvo * brutos[i]) / totalBruto) : 0);
		d = Math.max(0, Math.min(d, brutos[i]));
		usado = arred(usado + d);
		mapa.set(num(l.SEQUENCIA), d);
	});
	return mapa;
}

/** "MM/AAAA" válido? */
const competenciaValida = (v) => /^(0[1-9]|1[0-2])\/\d{4}$/.test(texto(v));

/** Primeiro e último dia do mês "MM/AAAA" ({ inicio, fim } em AAAA-MM-DD) ou null. */
function mesDe(comp) {
	if (!competenciaValida(comp)) return null;
	const [mes, ano] = texto(comp).split('/').map(Number);
	const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
	const mm = String(mes).padStart(2, '0');
	return { inicio: `${ano}-${mm}-01`, fim: `${ano}-${mm}-${String(ultimo).padStart(2, '0')}`, ultimo };
}

/**
 * Vencimento do título do contrato (FuncoesVendas.pas l. 8197-8226): o dia do contrato (INTERVALO_PARCELAS) no mês do
 * "vencimento dos contratos" da ordem; dia maior que o mês vira o último dia (o desktop só tratava fevereiro e dava erro
 * no dia 31 de um mês de 30 dias). Sem dia no contrato, o vencimento da própria parcela. Pura.
 */
function vencimentoContrato(vencContr, diaContrato, vencimentoParcela) {
	const m = mesDe(vencContr);
	const dia = Math.trunc(num(diaContrato));
	if (!m || dia <= 0) return texto(vencimentoParcela instanceof Date ? vencimentoParcela.toISOString() : vencimentoParcela).slice(0, 10);
	return `${m.inicio.slice(0, 8)}${String(Math.min(dia, m.ultimo)).padStart(2, '0')}`;
}

/**
 * Proporção da nota do contrato (FuncoesVendas.pas l. 3517-3535): com PARCELA_PROPORCIONAL_CONTRATO = 'S' e a parcela
 * menor que o total do contrato, todos os valores são reduzidos na razão parcela / total; senão a nota sai pelo total
 * do contrato (1). Pura.
 */
function fatorProporcional(valorParcela, totalContrato, proporcional) {
	const parcela = arred(valorParcela);
	const total = arred(totalContrato);
	if (!sn(proporcional) || !(total > 0) || !(parcela > 0) || parcela >= total) return 1;
	return parcela / total;
}

/**
 * Serviços do contrato na proporção (decisão 7): unitário e desconto de cada serviço multiplicados pelo fator, com os
 * centavos que sobram no último serviço, para a soma bater com fator × total. Altera as linhas recebidas. Pura.
 */
function escalarServicos(servicos, fator) {
	const lista = (servicos || []).filter((l) => num(l.QUANTIDADE) > 0);
	if (fator === 1 || !lista.length) return lista;
	const liquido = (l) => num(l.UNITARIO) * num(l.QUANTIDADE) - num(l.DESCONTO);
	const alvo = arred(lista.reduce((s, l) => s + liquido(l), 0) * fator);
	let soma = 0;
	lista.forEach((l, i) => {
		const q = num(l.QUANTIDADE);
		l.DESCONTO = arred(num(l.DESCONTO) * fator);
		const totalItem = i === lista.length - 1 ? arred(alvo - soma + num(l.DESCONTO)) : arred(num(l.UNITARIO) * q * fator);
		l.UNITARIO = Math.round((totalItem / q) * 1e6) / 1e6;
		soma = arred(soma + arred(l.UNITARIO * q) - num(l.DESCONTO));
	});
	return lista;
}

/* ---------- Ordem de recebimentos (decisões R1–R4 de 20/12/2026) ---------- */

/**
 * Valor da nota de um título recebido, como o desktop (FuncoesVendas.pas l. 4352-4361; FuncoesFinanceiro.pas
 * getValorRecebimento/getValorPagoRecebimento l. 3261-3283): o valor do título; recebido em parte (valor pago maior que
 * zero e menor que o valor), o valor pago. Pura.
 */
function valorDoTitulo(titulo) {
	const valor = arred(titulo && titulo.VALOR);
	const pago = arred(titulo && titulo.VALOR_PAGO);
	return pago > 0 && pago < valor ? pago : valor;
}

/**
 * Itens da parcela (produtos e serviços juntos) com o valor do título (decisão R2): cada item fica com a sua parte do
 * valor, na proporção do líquido dele, sem desconto, a quantidade do pedido e os centavos que sobram no último (no
 * desconto dele, para a nota somar exatamente o título). O desktop faz a conta separada para produtos e serviços
 * (UNI_SERV = valor × unitário / total dos serviços, FuncoesVendas.pas l. 7878-7891; UNI_PROD = valor / soma dos
 * unitários × valor, l. 6931-6943) e, com as duas opções da transação ligadas, põe o valor inteiro do título nos
 * produtos e também nos serviços (TOTAL_PROD e TOTAL_SERV = valor, l. 4352-4361 e 4704-4712): a nota saía com o dobro do
 * título — defeito não copiado (docs/ordem_faturamento/03_recebimentos_cancelar.md). Altera as linhas e as devolve. Pura.
 */
function itensNoValor(itens, valor) {
	const lista = (itens || []).filter((l) => num(l.QUANTIDADE) > 0);
	const alvo = arred(valor);
	if (!lista.length || !(alvo > 0)) return lista;
	const liquido = (l) => Math.max(0, num(l.UNITARIO) * num(l.QUANTIDADE) - num(l.DESCONTO));
	const base = lista.reduce((s, l) => s + liquido(l), 0);
	let soma = 0;
	lista.forEach((l, i) => {
		const q = num(l.QUANTIDADE);
		const ultimo = i === lista.length - 1;
		const parte = ultimo ? arred(alvo - soma) : arred(base > 0 ? (alvo * liquido(l)) / base : alvo / lista.length);
		l.UNITARIO = Math.round((parte / q) * 1e6) / 1e6;
		// Diferença de arredondamento de quantidade × unitário vai para o desconto (só para menos; para mais sobe o unitário)
		let bruto = arred(l.UNITARIO * q);
		if (bruto < parte) { l.UNITARIO = Math.ceil((parte / q) * 1e6) / 1e6; bruto = arred(l.UNITARIO * q); }
		l.DESCONTO = arred(Math.max(0, bruto - parte));
		soma = arred(soma + bruto - l.DESCONTO);
	});
	return lista;
}

/** Serviços da parcela no valor do título (nome antigo de itensNoValor, para os serviços sozinhos). */
const servicosNoValor = (servicos, valor) => itensNoValor(servicos, valor);

const SITUACOES_RECEBIMENTO = ['AI', 'AP', 'FP', 'FI'];

/**
 * Motivo de um título da ordem de recebimentos ficar de fora antes de simular a nota ('' = segue): título sem
 * recebimento (decisão R1: uma nota por título recebido), já ligado a outra nota e pedido fora das situações que o
 * desktop fatura nessa ordem (OrdensFatur.pas l. 1346-1349: AI, AP, FP e FI, ou contrato em qualquer situação). Pura.
 */
function motivoTitulo(l) {
	if (!(num(l.VALOR_PAGO) > 0)) return `O título ${texto(l.DOCUMENTO) || num(l.TITULO)} ainda não foi recebido.`;
	if (num(l.CHAVE_MVTO) > 0 && !num(l.NOTA_DA_ORDEM)) return `O título ${texto(l.DOCUMENTO) || num(l.TITULO)} já está ligado a outra nota (faturamento ${num(l.CHAVE_MVTO)}).`;
	if (texto(l.TIPO) !== '4' && !SITUACOES_RECEBIMENTO.includes(texto(l.SITUACAO).toUpperCase())) {
		return `O pedido ${num(l.CODIGO)} está na situação ${texto(l.SITUACAO) || 'em branco'}: só pedidos aprovados ou faturados entram na ordem de recebimentos.`;
	}
	return '';
}

/** Texto curto de um erro do faturamento para a lista de pendências. */
function motivoDoErro(e) {
	if (!e) return 'Erro desconhecido.';
	const lista = Array.isArray(e.erros) && e.erros.length ? e.erros : [e.message || String(e)];
	return lista.map((x) => texto(x)).filter(Boolean).join(' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

module.exports = {
	PRODUTO_APROVADO, serieComunicacao, foraDoEscopo, mensagemForaDoEscopo, ordenar, descontosDaOrdem, competenciaValida, mesDe,
	vencimentoContrato, fatorProporcional, escalarServicos, motivoDoErro, arred, valorDoTitulo, itensNoValor, servicosNoValor, motivoTitulo, SITUACOES_RECEBIMENTO,
};
