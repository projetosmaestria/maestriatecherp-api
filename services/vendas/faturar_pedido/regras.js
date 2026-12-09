/*
 * Regras puras do faturamento do pedido de venda (etapa 1 do faturamento de saída, 05/12/2026; levantamento em
 * docs/faturamento_saida/01_faturar_pedido.md). Sem banco: quantidade a faturar de cada item, parcelas do título,
 * documento do título, situação do pedido depois de faturar e depois de excluir a nota.
 *
 * Fonte no desktop: VENDAS/FuncoesVendas.pas `Faturar` (quantidade l. 3666-3674, parcelas l. 2640-2720 e 8228-8600,
 * situação l. 9380-9560) e _Shared/DADOS.pas (exclusão da nota, l. 16712-16990).
 */

const CASAS_QTDE = 7;
const arred = (v, casas = 2) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;
const num = (v) => Number(v) || 0;

// Situação do item no pedido que entra no faturamento (R = reprovado não entra)
const APROVADOS_PRODUTO = ['A', 'C', 'G', 'P', 'D'];
const APROVADOS_SERVICO = ['A', 'C', 'G', 'N'];
const SITUACOES_FATURAVEIS = ['AI', 'AP', 'FP'];
const TIPOS_FATURAVEIS = ['1', '2', '3'];

/** Saldo do item na unidade do item: quantidade − já movimentada (nunca negativo). */
function saldo(item) {
	return Math.max(0, arred(num(item.QUANTIDADE) - num(item.QTDE_MOV), CASAS_QTDE));
}

/**
 * Quantidade do produto a faturar (decisão 1): o saldo; com a transação que confere a separação (VERIF_SEPAR_PROD = 'S'),
 * a quantidade separada (limitada ao saldo), salvo o item de repasse (APROVADO 'D'), que vai pelo saldo como no desktop.
 * O desktop multiplica a separada pelo fator da unidade e o saldo não; aqui as duas ficam na unidade do item (as duas
 * colunas de pro_orca estão nela — defeito não copiado, decisão 18).
 */
function quantidadeProduto(item, { verificaSeparacao = false, movimentaEstoque = true } = {}) {
	const s = saldo(item);
	if (String(item.APROVADO || '').toUpperCase() === 'D' || !verificaSeparacao || !movimentaEstoque) return s;
	return Math.min(s, Math.max(0, arred(num(item.QTDE_SEPARADA), CASAS_QTDE)));
}

/** Quantidade informada pela tela (faturamento parcial) conferida contra o máximo. Devolve { quantidade, erro }. */
function quantidadeInformada(informada, maximo, rotulo) {
	if (informada === undefined || informada === null || informada === '') return { quantidade: maximo };
	const q = Number(String(informada).replace(',', '.'));
	if (!Number.isFinite(q) || q < 0) return { quantidade: 0, erro: `${rotulo}: quantidade inválida.` };
	if (q > maximo + 1e-7) return { quantidade: 0, erro: `${rotulo}: a quantidade (${q}) passa do que falta faturar (${maximo}).` };
	return { quantidade: arred(q, CASAS_QTDE) };
}

// Documento do título, datas e o que vai inteiro na 1ª parcela: comuns às notas de saída (núcleo da etapa 2)
const { documentoTitulo, somarDias, diasEntre, valorNaPrimeira } = require('../nota_saida_nucleo/regras');

/**
 * Parcelas dos títulos a receber da nota (decisão 8) a partir das parcelas do pedido ainda não faturadas (par_orca):
 *  - total da nota igual à soma das parcelas: os valores do pedido;
 *  - diferente (faturamento parcial ou impostos recalculados): o total da nota repartido nas mesmas parcelas pela regra
 *    da cobrança do frete (o que vai na 1ª parcela) e a última fica com a diferença dos centavos, como o desktop;
 *  - vencimentos do pedido, empurrados pelos dias desde o cadastro do pedido quando a empresa recalcula o vencimento
 *    (RECALC_VENCTO) e a transação manda atualizar (ATUALIZAR_VENCIMENTO_PARCELAS).
 * Pura. @returns {{ parcelas: Array<{ origem, parcela, valor, vencimento, tipo_recebimento, acrescimo, desconto }>, regerada: boolean }}
 */
function parcelasDaNota(parcelasPedido, { totalNota, cobrancaFrete = 0, extras = {}, deslocarDias = 0 } = {}) {
	const lista = (parcelasPedido || []).filter((p) => num(p.VALOR) > 0 || parcelasPedido.length === 1);
	const total = arred(totalNota);
	if (!lista.length || !(total > 0)) return { parcelas: [], regerada: false };
	const soma = arred(lista.reduce((s, p) => s + num(p.VALOR), 0));
	const regerada = Math.abs(soma - total) >= 0.01;
	const n = lista.length;
	let valores;
	if (!regerada) valores = lista.map((p) => arred(p.VALOR));
	else {
		const primeira = Math.min(valorNaPrimeira(cobrancaFrete, extras), total);
		const base = arred((total - primeira) / n);
		valores = lista.map((_, i) => (i === 0 ? arred(base + primeira) : base));
		valores[n - 1] = arred(total - valores.slice(0, n - 1).reduce((s, v) => s + v, 0));
	}
	return {
		regerada,
		parcelas: lista.map((p, i) => ({
			origem: num(p.CODIGO), parcela: i + 1, valor: valores[i],
			vencimento: somarDias(String(p.VENCIMENTO instanceof Date ? p.VENCIMENTO.toISOString() : p.VENCIMENTO).slice(0, 10), deslocarDias),
			tipo_recebimento: num(p.TIPO_RECEB), acrescimo: 0, desconto: 0,
		})),
	};
}

/**
 * Situação do pedido depois de faturar (FuncoesVendas.pas l. 9380-9420): FP se algum produto aprovado ainda tem
 * quantidade por faturar ou movimentar, ou algum serviço por movimentar; senão FI. Recebe os itens já atualizados.
 */
function situacaoDepois(produtos, servicos) {
	const prodAberto = (produtos || []).some((p) => APROVADOS_PRODUTO.slice(0, 4).includes(String(p.APROVADO || '').toUpperCase())
		&& (num(p.QTDE_FATURADA) < num(p.QUANTIDADE) - 1e-7 || (num(p.QTDE_MOV) < num(p.QUANTIDADE) - 1e-7 && num(p.QTDE_SEPARADA) > 0)));
	const servAberto = (servicos || []).some((s) => APROVADOS_SERVICO.includes(String(s.APROVADO || '').toUpperCase())
		&& num(s.QTDE_MOV) < num(s.QUANTIDADE) - 1e-7);
	return prodAberto || servAberto ? 'FP' : 'FI';
}

/** Situação da separação (cad_orca.SIT_SEPAR): N nada separado, P parte, I tudo (ou sem produtos). */
function situacaoSeparacao(produtos) {
	if (!produtos || !produtos.length) return 'I';
	const separada = produtos.reduce((s, p) => s + num(p.QTDE_SEPARADA), 0);
	const naoSeparada = produtos.reduce((s, p) => s + Math.max(0, num(p.QUANTIDADE) - num(p.QTDE_MOV) - num(p.QTDE_SEPARADA)), 0);
	if (separada <= 0) return 'N';
	return naoSeparada > 1e-7 ? 'P' : 'I';
}

/**
 * Situação do pedido depois de excluir uma nota dele (DADOS.pas l. 16855-16935): FI se nada mais falta; FP se ainda há
 * algo faturado; sem nada faturado, AP quando há item reprovado e AI quando não.
 */
function situacaoAposExclusao(produtos, servicos) {
	const ativosP = (produtos || []).filter((p) => APROVADOS_PRODUTO.includes(String(p.APROVADO || '').toUpperCase()));
	const ativosS = (servicos || []).filter((s) => APROVADOS_SERVICO.includes(String(s.APROVADO || '').toUpperCase()));
	const abertosP = ativosP.filter((p) => num(p.QTDE_MOV) < num(p.QUANTIDADE) - 1e-7 || num(p.QTDE_SEPARADA) > 0);
	const abertosS = ativosS.filter((s) => num(s.QTDE_MOV) < num(s.QUANTIDADE) - 1e-7);
	if (!abertosP.length && !abertosS.length) return 'FI';
	const faturado = abertosP.reduce((s, p) => s + num(p.QTDE_FATURADA), 0) + abertosS.reduce((s, x) => s + num(x.QTDE_FATURADA), 0);
	if (faturado > 1e-7) return 'FP';
	const reprovado = [...(produtos || []), ...(servicos || [])].some((i) => String(i.APROVADO || '').toUpperCase() === 'R');
	return reprovado ? 'AP' : 'AI';
}

/**
 * Atualizar a situação do pedido ao faturar? transacoes.SITUACAO_PEDIDO: A sempre, N nunca, P (perguntar) = o que a
 * tela mandou (padrão sim). Transação que exclui o pedido (EXCLUIR_PEDIDO) também atualiza (decisão 10: o pedido não é
 * apagado na web).
 */
function atualizarSituacao(transacao, resposta) {
	const s = String((transacao && (transacao.SITUACAO_PEDIDO ?? transacao.situacao_pedido)) || 'A').toUpperCase();
	if (s === 'A' || String((transacao && (transacao.EXCLUIR_PEDIDO ?? transacao.excluir_pedido)) || '').toUpperCase() === 'S') return true;
	if (s === 'N') return false;
	return resposta !== false && resposta !== 'N' && resposta !== 'n';
}

// Vários pedidos numa nota (etapa 3, decisões aprovadas em 06/12/2026, docs/faturamento_saida/03_varios_pedidos.md)
const LIMITE_PEDIDOS = 50;

/**
 * Pedidos que podem ir juntos na mesma nota (decisão 3): mesmo cliente, mesma empresa, mesma transação e mesmo
 * responsável financeiro. Compara cada pedido com o primeiro e devolve a lista do que não bate. Pura.
 * @param {Array<object>} pedidos linhas de cad_orca (CODIGO, CLIENTE, FILIAL, TRANSACAO, CLIENTE_FINANC)
 * @param {object} nomes { clientes: Map(código → nome) } (opcional, só para a mensagem)
 */
function conferirJuncao(pedidos, { clientes = new Map() } = {}) {
	const lista = pedidos || [];
	if (lista.length < 2) return [];
	const base = lista[0];
	const cod = (p) => num(p.CODIGO);
	const nomeCli = (c) => (clientes.get(num(c)) ? `${num(c)} - ${clientes.get(num(c))}` : String(num(c)));
	const erros = [];
	const regras = [
		['CLIENTE', (p) => `o pedido ${cod(p)} é do cliente ${nomeCli(p.CLIENTE)} e o pedido ${cod(base)}, do cliente ${nomeCli(base.CLIENTE)}`, 'Só pedidos do mesmo cliente vão na mesma nota'],
		['FILIAL', (p) => `o pedido ${cod(p)} é da empresa ${num(p.FILIAL)} e o pedido ${cod(base)}, da empresa ${num(base.FILIAL)}`, 'Só pedidos da mesma empresa vão na mesma nota'],
		['TRANSACAO', (p) => `o pedido ${cod(p)} tem a transação ${num(p.TRANSACAO) || 'em branco'} e o pedido ${cod(base)}, a transação ${num(base.TRANSACAO) || 'em branco'}`, 'Só pedidos com a mesma transação vão na mesma nota'],
		['CLIENTE_FINANC', (p) => `o pedido ${cod(p)} tem o responsável financeiro ${num(p.CLIENTE_FINANC) || 'em branco'} e o pedido ${cod(base)}, ${num(base.CLIENTE_FINANC) || 'nenhum'}`, 'Só pedidos com o mesmo responsável financeiro vão na mesma nota'],
	];
	for (const [campo, detalhe, titulo] of regras) {
		const diferentes = lista.slice(1).filter((p) => num(p[campo]) !== num(base[campo]));
		if (diferentes.length) erros.push(`${titulo}: ${diferentes.map(detalhe).join('; ')}.`);
	}
	return erros;
}

/** Vendedores da nota com vários pedidos: os de cada pedido, na ordem dos pedidos, sem repetir. Pura. */
function vendedoresDaNota(listas) {
	return [...new Set((listas || []).flat().map(num).filter(Boolean))];
}

/**
 * Parcelas dos pedidos com a mesma forma de pagamento juntadas pela posição (decisão 4: com forma igual, segue a dos
 * pedidos): a 1ª parcela da nota soma as 1ªs parcelas de cada pedido, e assim por diante. O vencimento de cada posição é
 * o mais distante entre os pedidos (nenhum título vence antes do combinado em algum dos pedidos) e o tipo de recebimento
 * é o da primeira parcela que tem um. Cada pedido pode ter o vencimento empurrado pelos próprios dias (RECALC_VENCTO).
 * Pura. Devolve no formato de par_orca (CODIGO 0: a parcela da nota não é de um pedido só).
 * @param {Array<{ parcelas: Array<object>, deslocarDias?: number }>} listas
 */
function juntarParcelas(listas) {
	const posicoes = [];
	for (const l of listas || []) {
		const validas = (l.parcelas || []).filter((p) => num(p.VALOR) > 0);
		validas.forEach((p, i) => {
			const venc = somarDias(String(p.VENCIMENTO instanceof Date ? p.VENCIMENTO.toISOString() : p.VENCIMENTO).slice(0, 10), num(l.deslocarDias));
			const atual = posicoes[i] || { CODIGO: 0, PARCELA: i + 1, VALOR: 0, VENCIMENTO: venc, TIPO_RECEB: 0 };
			atual.VALOR = arred(atual.VALOR + num(p.VALOR));
			if (venc > atual.VENCIMENTO) atual.VENCIMENTO = venc;
			if (!atual.TIPO_RECEB && num(p.TIPO_RECEB)) atual.TIPO_RECEB = num(p.TIPO_RECEB);
			posicoes[i] = atual;
		});
	}
	return posicoes;
}

/** Tipo de recebimento comum às parcelas dos pedidos (0 quando são diferentes ou não há). Pura. */
function tipoRecebimentoComum(listas) {
	const tipos = [...new Set((listas || []).flat().filter((p) => num(p.VALOR) > 0).map((p) => num(p.TIPO_RECEB)).filter(Boolean))];
	return tipos.length === 1 ? tipos[0] : 0;
}

module.exports = {
	LIMITE_PEDIDOS, conferirJuncao, vendedoresDaNota, juntarParcelas, tipoRecebimentoComum,
	CASAS_QTDE, APROVADOS_PRODUTO, APROVADOS_SERVICO, SITUACOES_FATURAVEIS, TIPOS_FATURAVEIS,
	arred, saldo, quantidadeProduto, quantidadeInformada, documentoTitulo, somarDias, diasEntre, valorNaPrimeira,
	parcelasDaNota, situacaoDepois, situacaoSeparacao, situacaoAposExclusao, atualizarSituacao,
};
