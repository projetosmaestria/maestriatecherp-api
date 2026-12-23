const tributacaoNota = require('../fiscal/tributacao/nota');
const { servicoDigitado } = require('../fiscal/tributacao/digitados');
const { totalDasParcelas } = require('../vendas/nota_saida/regras');
const dados = require('../vendas/nota_saida/dados');
const nucleoSaida = require('../vendas/nota_saida_nucleo');
const pedidoNaNota = require('../compra/pedido_na_nota');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Serviços na nota de entrada (entrega 6, decisões 1 a 5 de 23/12/2026; docs/nota_entrada/06_servicos.md). A nota de
 * fornecedor leva produtos, serviços ou os dois, conforme a transação (PRODUTOS e SERVICOS). O serviço fica em
 * mvto_servicos e os impostos saem do mesmo cálculo da nota de saída (services/fiscal/tributacao). Corpo:
 *   servicos[]  { servico, quantidade, valor_unitario, desconto, complemento, cfop, natureza_credito, pedido, tributos }
 *   retencoes   { iss: { subtrair }, inss: { valor, subtrair }, irrf: { valor, subtrair }, csll: { subtrair } }
 * O imposto retido só sai do total e das parcelas com `subtrair` (cad_nf.SUBTR_*). INSS e IRRF podem ser digitados: sem o
 * valor, vale a alíquota de parametros.INSS e parametros.IRRF, como na tela do desktop.
 */

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const letra = (v) => texto(v).toUpperCase().charAt(0);
const arred = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const sim = (v) => v === true || letra(v) === 'S';
const vazio = (v) => v === undefined || v === null || v === '';
const numero = (v) => (typeof v === 'number' ? v : Number(texto(v).replace(',', '.')));

const LIMITE = 99999999.99; // decimal(10,2) de mvto_servicos
/** Natureza da base de cálculo do crédito de PIS/COFINS (tabela 4.3.7 do SPED) que mvto_servicos aceita. */
const NATUREZAS = {
	'03': 'Aquisição de serviços utilizados como insumo', '05': 'Aluguéis de prédios', '06': 'Aluguéis de máquinas e equipamentos',
	'07': 'Armazenagem de mercadoria e frete na operação de venda', 13: 'Outras operações com direito a crédito',
	14: 'Transporte de cargas, subcontratação', 15: 'Atividade imobiliária, custo incorrido de unidade imobiliária',
};
const NATUREZA_PADRAO = '13';
const RETIDOS = ['iss', 'inss', 'irrf', 'csll'];

/** Valor com até 2 casas, dentro do limite da coluna; '' = certo. Pura. */
function problemaDoValor(v, nome) {
	if (!Number.isFinite(v)) return `${nome} inválido`;
	if (Math.abs(v * 100 - Math.round(v * 100)) > 1e-4) return `${nome} com mais de 2 casas decimais`;
	return v > LIMITE ? `${nome} acima do limite` : '';
}

/** Retenções da nota: { erros, subtrair: { iss, inss, irrf, csll }, valores: { inss?, irrf? } }. Pura. */
function lerRetencoes(bruto, liquido) {
	const r = { erros: [], subtrair: {}, valores: {} };
	const c = bruto && typeof bruto === 'object' && !Array.isArray(bruto) ? bruto : {};
	for (const k of RETIDOS) r.subtrair[k] = sim(c[k] && c[k].subtrair) ? 'S' : 'N';
	for (const k of ['inss', 'irrf']) {
		const v = c[k] && c[k].valor;
		if (vazio(v)) continue;
		const valor = numero(v);
		const problema = valor < 0 ? `${k.toUpperCase()} retido inválido` : problemaDoValor(valor, `${k.toUpperCase()} retido`);
		if (problema) r.erros.push(`${problema}.`);
		else r.valores[k] = arred(valor);
	}
	if (num(r.valores.inss) + num(r.valores.irrf) > liquido + 0.004) r.erros.push('INSS e IRRF retidos somam mais que o valor dos serviços.');
	return r;
}

/**
 * Lê e confere os serviços do corpo. Pura.
 * transacao = linha de models/geral/transacoes; cadastro = Map código → linha de cad_serv.
 * Devolve { erros, servicos, retencoes }.
 */
function lerServicos(corpo, { transacao, cliFor, cadastro }) {
	const erros = [];
	const lista = Array.isArray(corpo.servicos) ? corpo.servicos : [];
	const servicos = [];
	if (lista.length && transacao && letra(transacao.servicos) !== 'S') erros.push('A transação não aceita serviços: retire os serviços da nota ou escolha outra transação.');
	if (lista.length && cliFor === 'C') erros.push('Serviço só entra em nota de fornecedor.');
	const informaNatureza = transacao && letra(transacao.informar_natu_base_credito_sped) === 'S';
	const naturezaPadrao = NATUREZAS[texto(transacao && transacao.natureza_base_credito_sped)] ? texto(transacao.natureza_base_credito_sped) : NATUREZA_PADRAO;
	lista.forEach((s, i) => {
		const rotulo = `Serviço ${i + 1}`;
		const codigo = parseInt(s && s.servico, 10) || 0;
		if (!codigo) { erros.push(`${rotulo}: escolha o serviço.`); return; }
		if (!cadastro.has(codigo)) { erros.push(`${rotulo}: o serviço ${codigo} não existe.`); return; }
		const quantidade = numero(s.quantidade);
		const unitario = numero(s.valor_unitario);
		const desconto = vazio(s.desconto) ? 0 : arred(numero(s.desconto));
		const daQuantidade = problemaDoValor(quantidade, 'quantidade');
		const doPreco = problemaDoValor(unitario, 'preço unitário');
		if (daQuantidade) erros.push(`${rotulo}: ${daQuantidade}.`);
		else if (!(quantidade > 0)) erros.push(`${rotulo}: a quantidade deve ser maior que zero.`);
		if (doPreco || unitario < 0) erros.push(`${rotulo}: ${doPreco || 'preço unitário inválido'}.`);
		const bruto = arred(quantidade * unitario);
		if (bruto > LIMITE) erros.push(`${rotulo}: valor do serviço acima do limite.`);
		if (!Number.isFinite(numero(vazio(s.desconto) ? 0 : s.desconto)) || desconto < 0 || desconto > bruto + 0.004) erros.push(`${rotulo}: desconto inválido.`);
		const cfop = texto(s.cfop).replace(/\D/g, '');
		if (cfop && !/^[123]\d{3}$/.test(cfop)) erros.push(`${rotulo}: CFOP inválido (${texto(s.cfop)}); na entrada, use 4 dígitos começando com 1, 2 ou 3.`);
		const complemento = texto(s.complemento);
		if (complemento.length > 255) erros.push(`${rotulo}: o complemento deve ter até 255 caracteres.`);
		const digitado = servicoDigitado(s.tributos, rotulo);
		erros.push(...digitado.erros);
		if (digitado.digitados && (digitado.digitados.iss || digitado.digitados.cofins) && transacao && letra(transacao.tribut) === 'N') erros.push(`${rotulo}: a transação não calcula tributos; retire os tributos digitados.`);
		const natureza = texto(s.natureza_credito);
		if (natureza && !NATUREZAS[natureza]) erros.push(`${rotulo}: natureza da base de crédito inválida (${natureza}).`);
		const vinculo = pedidoNaNota.lerVinculo(s.pedido, rotulo);
		if (vinculo.erro) erros.push(vinculo.erro);
		servicos.push({
			numero: i + 1, servico: codigo, cad: cadastro.get(codigo), quantidade, unitario, desconto, bruto, complemento,
			cfop: cfop ? tributacaoNota.cfopComPonto(cfop) : '', natureza: informaNatureza && natureza ? natureza : naturezaPadrao,
			tributos: digitado.digitados ? s.tributos : null, tributosDigitados: digitado.digitados, pedido: vinculo.pedido,
		});
	});
	const liquido = arred(servicos.reduce((t, s) => t + s.bruto - s.desconto, 0));
	const retencoes = lerRetencoes(lista.length ? corpo.retencoes : null, liquido);
	return { erros: [...erros, ...retencoes.erros], servicos, retencoes, liquido };
}

/** Lê o cadastro e confere os serviços da nota. */
async function conferir(corpo, { transacao, cliFor }) {
	const lista = Array.isArray(corpo.servicos) ? corpo.servicos : [];
	const cadastro = lista.length ? await dados.servicos(lista.map((s) => parseInt(s && s.servico, 10) || 0)) : new Map();
	return lerServicos(corpo, { transacao, cliFor, cadastro });
}

/** Totais e retenções do cabeçalho (cad_nf); os impostos são os do cálculo (gravarTributos). Pura. */
function cabecalho({ servicos, retencoes, liquido }) {
	return {
		TOTAL_SERVICOS: arred(servicos.reduce((t, s) => t + s.bruto, 0)), DESC_SERV: arred(servicos.reduce((t, s) => t + s.desconto, 0)), VAL_SERV_MANIP: liquido,
		SUBTR_ISSQN: retencoes.subtrair.iss, SUBTR_INSS: retencoes.subtrair.inss, SUBTR_IRRF: retencoes.subtrair.irrf, SUBTR_CSLL: retencoes.subtrair.csll,
	};
}

/** Grava os serviços e as retenções da nota, antes do cálculo dos tributos (que relê as duas tabelas). */
async function gravar(nota, d, { dataMvto, transaction }) {
	if (!d.servicos.length) return;
	for (const s of d.servicos) {
		await nucleoSaida.colunas.inserir(transaction, () => `${bancoEmpresa.prefixo()}_principal`, 'mvto_servicos', {
			CHAVE_MVTO: nota, ITEM: s.numero, SERVICO: s.servico, COMPLEMENTO: s.complemento, QUANTIDADE: s.quantidade, VALOR_UNITARIO: s.unitario, VALOR_DESCONTO: s.desconto,
			// Bruto, como o desktop grava; o desconto fica em VALOR_DESCONTO
			TOTAL: s.bruto, DATA_MVTO: dataMvto, CFOP: s.cfop || undefined, CUSTO_MEDIO: arred(s.cad.CUSTO_MEDIO), ULT_CUSTO: arred(s.cad.ULT_CUSTO),
			CANCELADA: 'N', VEIO_PED: s.pedido ? 'S' : 'N', STATUS: 'A', NATUREZA_BASE_CREDITO_SPED: s.natureza,
		});
	}
	await nucleoSaida.colunas.atualizar(transaction, () => `${bancoEmpresa.prefixo()}_principal`, 'cad_nf', cabecalho(d), { CODIGO: nota });
}

/** O que os serviços acrescentam em tributacaoNota.gravarTributos. Pura. */
const paraTributos = (d) => (d.servicos.length ? { tributosServicos: new Map(d.servicos.map((s) => [s.numero, s.tributos])), valoresServicos: d.retencoes.valores } : {});

/** Total que as parcelas devem somar, conforme transacoes.TOTAL_NF (A = tudo, P = sem os serviços, S = sem os produtos). Pura. */
const totalParcelas = (total, { transacao, produtosLiquido, servicosLiquido }) => totalDasParcelas(total, { totalNf: transacao && transacao.total_nf, produtosLiquido, servicosLiquido });

module.exports = { NATUREZAS, lerRetencoes, lerServicos, conferir, cabecalho, gravar, paraTributos, totalParcelas };
