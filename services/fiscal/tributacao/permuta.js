const banco = require('./banco');
const { num, arred } = require('./numero');
const calc = require('./calculo/permuta');
const { calcularProdutos } = require('./produtos');
const { calcularTotalNota } = require('./calculo/totais');

/*
 * Permuta / troca (etapa 4): a venda e a entrada dos itens de troca calculadas juntas (calculo/permuta.js tem as regras
 * e as diferenças do desktop). Só leitura no banco.
 *
 *   const r = await calcularPermuta(ctxVenda, { venda: [...itens], entrada: [...itens de troca] }, {
 *     transaction, transacaoPermuta: 70, cabecalhoVenda: { desconto, frete }, cabecalhoEntrada: { frete, seguro, outras },
 *   });
 *   // r.venda e r.entrada no formato de calcularProdutos; r.permuta = { transacao, totalEntrada, totalVenda, credito,
 *   //   desconto: { aplicado, total, partes } }
 *
 * `ctxVenda` é o cabeçalho com a transação da VENDA (transacoes.TRANS_PERMUTA da transação de permuta); a entrada usa a
 * transação de permuta (TIPO 'P'), com o parceiro como origem.
 */

const informado = (v) => v !== undefined && v !== null && v !== '';

/** Transação de permuta da empresa (linha de transacoes) pelo código. */
async function carregarTransacao(empresaId, codigo, transaction) {
	return banco.primeira(
		`SELECT ID, CODIGO, NOME, TIPO, ENT_SAI, CLI_FOR, TRIBUT, TRANSF_IMPOSTOS, TRANS_PERMUTA,
			TOTAL_ENTRADA_DESCONTO_PERMUTA, PERMITIR_DESCONTO_DEVOLUCAO
		FROM ${banco.PRI()}.transacoes WHERE FILIAL = :filial AND CODIGO = :codigo`,
		{ filial: Number(empresaId) || 0, codigo: Number(codigo) || 0 }, transaction);
}

/**
 * Calcula a venda e a entrada da permuta.
 * @param {object} ctxVenda cabeçalho da venda (contexto.montarCabecalho / carregarCabecalho)
 * @param {object} itens `{ venda: object[], entrada: object[] }` no formato de calcularProdutos
 * @param {object} opcoes
 * @param {number|object} opcoes.transacaoPermuta código da transação de permuta (ou a linha de transacoes)
 * @param {object} [opcoes.cabecalhoVenda] cabeçalho a ratear na venda (`desconto, frete, seguro, outras...`)
 * @param {object} [opcoes.cabecalhoEntrada] frete, seguro e outras da entrada
 * @param {boolean} [opcoes.totalEntradaComoDesconto] padrão: transacoes.TOTAL_ENTRADA_DESCONTO_PERMUTA
 * @param {number} [opcoes.inss] @param {number} [opcoes.irrf] retenções da troca
 * @param {boolean} [opcoes.tributosVenda] false = caixa "Tributos" desmarcada: a venda sem tributos (ponto 14); a entrada não muda
 *   As demais opções (transaction, parametros, somarOutrasDespesasBaseIcms...) valem para as duas operações.
 * @returns {Promise<{ venda: object, entrada: object, permuta: object, avisos: string[] }>}
 */
async function calcularPermuta(ctxVenda, { venda = [], entrada = [] } = {}, opcoes = {}) {
	const { transaction = null, cabecalhoVenda = {}, cabecalhoEntrada = {}, transacaoPermuta, inss = 0, irrf = 0, tributosVenda, ...comuns } = opcoes;
	// Caixa "Tributos" desmarcada (tributosVenda = false): só a venda fica sem tributos; a entrada segue a transação de permuta
	const opcVenda = tributosVenda === false ? { tributos: false } : {};
	const avisos = [];
	const linha = transacaoPermuta && typeof transacaoPermuta === 'object'
		? transacaoPermuta
		: await carregarTransacao(ctxVenda.empresaId, transacaoPermuta, transaction);
	if (!linha) {
		avisos.push(`Transação de permuta ${transacaoPermuta} não encontrada na empresa ${ctxVenda.empresaId}: só a venda foi calculada`);
		const v = await calcularProdutos(ctxVenda, venda, { ...comuns, ...opcVenda, transaction, cabecalho: cabecalhoVenda });
		return { venda: v, entrada: null, permuta: null, avisos: [...avisos, ...v.avisos] };
	}
	if (String(linha.TIPO || '').toUpperCase() !== 'P') avisos.push(`A transação ${linha.CODIGO} não é de permuta (tipo ${linha.TIPO})`);

	// 1. Entrada (itens de troca), com origem = cliente
	const ctxEntrada = calc.cabecalhoEntrada(ctxVenda, linha);
	const e = await calcularProdutos(ctxEntrada, entrada, { ...comuns, transaction, cabecalho: cabecalhoEntrada });
	const totalEntradaBruto = calc.totaisPermuta({ totaisEntrada: e.totais, totalVenda: 0, inss, irrf }).totalEntrada;

	// 2. Total da entrada como desconto na venda (TOTAL_ENTRADA_DESCONTO_PERMUTA)
	const comoDesconto = informado(opcoes.totalEntradaComoDesconto)
		? !!opcoes.totalEntradaComoDesconto
		: String(linha.TOTAL_ENTRADA_DESCONTO_PERMUTA || '').toUpperCase() === 'S';
	let itensVenda = venda;
	let cabVenda = cabecalhoVenda;
	let desconto = { aplicado: false, total: 0, partes: [] };
	if (comoDesconto && totalEntradaBruto > 0) {
		const liquidos = venda.map((it) => {
			const total = informado(it.valorProdutos) ? num(it.valorProdutos) : arred(num(it.quantidade) * num(it.valorUnitario !== undefined ? it.valorUnitario : it.valor_unitario));
			return total - (informado(cabecalhoVenda.desconto) ? 0 : num(it.desconto));
		});
		// Com desconto no cabeçalho, o desconto da permuta cabe no que sobra dele
		const limite = informado(cabecalhoVenda.desconto)
			? Math.max(0, liquidos.reduce((s, x) => s + x, 0) - num(cabecalhoVenda.desconto)) : totalEntradaBruto;
		const d = calc.descontoPermuta(liquidos, Math.min(totalEntradaBruto, limite));
		desconto = { aplicado: true, ...d };
		if (informado(cabecalhoVenda.desconto)) cabVenda = { ...cabecalhoVenda, desconto: arred(num(cabecalhoVenda.desconto) + d.total) };
		else itensVenda = venda.map((it, i) => ({ ...it, desconto: arred(num(it.desconto) + d.partes[i]) }));
	}

	// 3. Venda
	const v = await calcularProdutos(ctxVenda, itensVenda, { ...comuns, ...opcVenda, transaction, cabecalho: cabVenda });
	const totalVenda = calcularTotalNota({ produtos: v.totais }).total;
	const t = calc.totaisPermuta({ totaisEntrada: e.totais, totalVenda, descontoAplicado: desconto.total, inss, irrf });

	return {
		venda: v,
		entrada: { ...e, cabecalho: ctxEntrada },
		permuta: {
			transacao: { id: Number(linha.ID) || 0, codigo: Number(linha.CODIGO) || 0, transacaoVenda: Number(linha.TRANS_PERMUTA) || 0 },
			totalEntrada: t.totalEntrada,
			retencoesEntrada: t.retencoes,
			totalVenda,
			credito: t.credito,
			desconto,
		},
		avisos: [...avisos, ...e.avisos.map((a) => `Entrada: ${a}`), ...v.avisos],
	};
}

module.exports = { calcularPermuta, carregarTransacao };
