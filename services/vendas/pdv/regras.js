/*
 * Regras puras do SAX PDV (frente de caixa do SAX Separação): permissões, leitura do código (multiplicador e etiqueta
 * de balança), pagamento → parcelas e normalização da venda. Sem banco: testadas em test/vendas/pdv_regras.test.js.
 *
 * Migração da Venda rápida do desktop (VENDAS/VendaRapida*.pas), decisões de 19/12/2026 (saxweb-ia/decisoes e a
 * memória do projeto): gravação direta no faturamento pela nota de saída, caixa obrigatório, permissão 020.
 */

const crypto = require('crypto');

/** Funções da permissão 020 (Venda rápida) e 156 (Abertura de caixa), na ordem do PERMISSOES.xml do desktop. */
const PERMISSOES = {
	'020.01': 'Venda rápida > Acessar',
	'020.02': 'Venda rápida > Alterar valor unitário',
	'020.03': 'Venda rápida > Preço abaixo do mínimo',
	'020.04': 'Venda rápida > Liberar venda',
	'020.05': 'Venda rápida > Usar Forma de Pgto. Personalizada',
	'020.06': 'Venda rápida > Permissões de acesso cancelar item',
	'020.07': 'Venda rápida > Permissões de acesso cancelar venda',
	'020.08': 'Venda rápida > Alterar Descontos de Produtos',
	'020.09': 'Venda rápida > Alterar Descontos de Serviços',
	'020.10': 'Venda rápida > Alterar Tabela de Preços',
	'020.11': 'Venda rápida > Alterar Empresa/Filial',
	'020.12': 'Venda rápida > Multiplica itens',
	'020.13': 'Venda rápida > Permite alterar vendedor',
	'020.14': 'Venda rápida > Cancelar cupom emitido',
	'156.01': 'Abertura de Caixa > Abrir/Reabrir',
	'156.02': 'Abertura de Caixa > Relatório',
	'156.03': 'Abertura de Caixa > Visualizar Saldos',
	'156.04': 'Abertura de Caixa > Sangria',
	'156.05': 'Abertura de Caixa > Suprimento',
};

/** O que a senha do supervisor libera na hora (decisão da tela: sem a permissão, abre a senha do supervisor). */
const AUTORIZAVEIS = {
	'020.02': 'alterar o valor unitário',
	'020.03': 'vender abaixo do preço mínimo',
	'020.04': 'liberar a venda bloqueada (crédito do cliente)',
	'020.06': 'cancelar um item',
	'020.07': 'cancelar a venda',
	'020.08': 'dar desconto',
	'020.12': 'multiplicar itens',
	'020.13': 'trocar o vendedor',
	'020.14': 'cancelar um cupom já emitido',
	'156.01': 'abrir ou fechar o caixa',
	'156.04': 'fazer sangria',
	'156.05': 'fazer suprimento',
};

/**
 * Perfil das permissões da nota de saída (services/vendas/nota_saida/conferencia.js, permissoesDoPerfil): cada
 * conferência da nota pede a função equivalente da Venda rápida; null = a Venda rápida não confere.
 */
const PERMISSOES_NOTA = {
	precoMinimo: { codigo: '020.03', nome: 'Preço abaixo do mínimo' },
	liberarVenda: { codigo: '020.04', nome: 'Liberar venda' },
	formaPersonalizada: { codigo: '020.05', nome: 'Usar Forma de Pgto. Personalizada' },
	vendedor: { codigo: '020.13', nome: 'Permite alterar vendedor' },
	forma: { codigo: '020.05', nome: 'Usar Forma de Pgto. Personalizada' },
	// A tabela da venda é a do cliente ou, sem ela, a da transação (o PDV não troca tabela, decisão 9): a API escolhe
	tabela: null,
	vencimentos: null,
	abaixoCusto: null,
};

/** Tipos de recebimento da NFC-e (tPag) usados para achar o tip_rece de cada espécie, como a VendaRapidaConclusao. */
const TPAG = { dinheiro: '01', credito: '03', debito: '04', pix: '17' };

const TOL = 0.005;
const num = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	const x = parseFloat(String(v ?? '').replace(',', '.'));
	return Number.isFinite(x) ? x : 0;
};
const r2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const r3 = (v) => Math.round((num(v) + Number.EPSILON) * 1000) / 1000;
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const moeda = (v) => `R$ ${r2(v).toFixed(2).replace('.', ',')}`;

class ErroPdv extends Error {
	constructor(status, codigo, mensagem, dados = {}) {
		super(mensagem);
		this.status = status;
		this.codigo = codigo;
		this.dados = dados;
	}
}

/**
 * Código lido no campo da venda: "3*7891234" (multiplicador, aceita vírgula: "1,5*...") ou só o código.
 * Devolve { codigo, multiplicador } (multiplicador null quando não veio). Pura.
 */
function lerCodigo(entrada) {
	const t = texto(entrada);
	const m = /^(\d+(?:[.,]\d+)?)\s*[*xX]\s*(.+)$/.exec(t);
	if (!m) return { codigo: t, multiplicador: null };
	const mult = num(m[1]);
	return { codigo: texto(m[2]), multiplicador: mult > 0 ? mult : null };
}

/**
 * Etiqueta de balança (VendaRapida.pas): EAN-13 em que os 7 primeiros dígitos são o código do produto
 * (NUM_FABRICANTE) e as posições 8 a 12 o valor total em centavos; o 13º é o dígito verificador.
 * Devolve { codigoProduto, valor } ou null quando não tem o formato. Pura.
 */
function lerEtiquetaBalanca(codigo) {
	const t = texto(codigo);
	if (!/^\d{13}$/.test(t)) return null;
	const valor = r2(Number(t.slice(7, 12)) / 100);
	if (!(valor > 0)) return null;
	return { codigoProduto: t.slice(0, 7), valor };
}

/** Quantidade da etiqueta: valor ÷ preço unitário, com 3 casas (como o desktop). Pura. */
function quantidadeDaEtiqueta(valor, unitario) {
	if (!(num(unitario) > 0)) return 0;
	return r3(num(valor) / num(unitario));
}

/** Palavras da busca por nome (qualquer ordem): até 6, com 1 caractere ou mais. Pura. */
function palavras(busca) {
	return texto(busca).toUpperCase().split(/\s+/).filter(Boolean).slice(0, 6);
}

/**
 * Pagamento informado na estação → { dinheiro, pix, cartoes, prazo, pago, troco }. Confere: pagamento que cobre o
 * total; troco só com dinheiro (PIX, cartão e "a prazo" não passam do total). Lança ErroPdv 422. Pura.
 */
function conferirPagamento(pagamentos, total) {
	const p = pagamentos && typeof pagamentos === 'object' ? pagamentos : {};
	const dinheiro = r2(p.dinheiro);
	const pix = r2(p.pix && typeof p.pix === 'object' ? p.pix.valor : p.pix);
	const cartoes = (Array.isArray(p.cartoes) ? p.cartoes : []).map((c, i) => {
		const x = {
			cartao: Math.trunc(num(c && c.cartao)), valor: r2(c && c.valor), parcelas: Math.max(1, Math.trunc(num(c && c.parcelas)) || 1),
			doc: texto(c && c.doc).slice(0, 20), autorizacao: texto(c && c.autorizacao).slice(0, 20),
		};
		if (!x.cartao) throw new ErroPdv(422, 'pagamento_invalido', `Cartão ${i + 1}: escolha o cartão.`);
		if (!(x.valor > 0)) throw new ErroPdv(422, 'pagamento_invalido', `Cartão ${i + 1}: informe o valor.`);
		return x;
	});
	const prazo = r2(p.prazo && typeof p.prazo === 'object' ? p.prazo.valor : p.prazo);
	for (const [v, nome] of [[dinheiro, 'dinheiro'], [pix, 'PIX'], [prazo, 'a prazo']]) {
		if (v < 0) throw new ErroPdv(422, 'pagamento_invalido', `Valor inválido em ${nome}.`);
	}
	const t = r2(total);
	const semDinheiro = r2(pix + prazo + cartoes.reduce((s, c) => s + c.valor, 0));
	const pago = r2(dinheiro + semDinheiro);
	if (pago < t - TOL) {
		throw new ErroPdv(422, 'pagamento_insuficiente', `O pagamento (${moeda(pago)}) não cobre o total da venda (${moeda(t)}). Falta ${moeda(t - pago)}.`, { falta: r2(t - pago) });
	}
	if (semDinheiro > t + TOL) {
		throw new ErroPdv(422, 'troco_sem_dinheiro', 'PIX, cartão e "a prazo" somados passam do total da venda: o troco só sai do dinheiro.');
	}
	const troco = r2(pago - t);
	return { dinheiro, pix, cartoes, prazo, pago, troco };
}

/**
 * Parcelas da nota a partir do pagamento (perfil.parcelas da nota de saída): um título à vista para cada espécie
 * (dinheiro menos o troco, PIX, cada cartão), vencendo hoje, com o tipo de recebimento da espécie; e as parcelas
 * "a prazo" pela forma de pagamento do cliente. `tipos`: { dinheiro, pix, credito, debito, cliente } (códigos de
 * tip_rece); `prazoParcelas`: as parcelas da forma para o valor a prazo ([{ valor, vencimento }]).
 * Cada parcela leva `especie` (dinheiro, pix, cartao, prazo) e, no cartão, o índice do cartão. Pura.
 */
function montarParcelas({ pagamento, hoje, tipos = {}, prazoParcelas = [], tipoCartao = () => 0 }) {
	const lista = [];
	const tipoOu = (t) => Number(t) || Number(tipos.cliente) || 0;
	const dinheiro = r2(pagamento.dinheiro - pagamento.troco);
	if (dinheiro > 0) lista.push({ valor: dinheiro, vencimento: hoje, tipo: tipoOu(tipos.dinheiro), especie: 'dinheiro' });
	if (pagamento.pix > 0) lista.push({ valor: pagamento.pix, vencimento: hoje, tipo: tipoOu(tipos.pix), especie: 'pix' });
	pagamento.cartoes.forEach((c, i) => lista.push({ valor: c.valor, vencimento: hoje, tipo: tipoOu(tipoCartao(c)), especie: 'cartao', cartao: i }));
	if (pagamento.prazo > 0) {
		if (!prazoParcelas.length) throw new ErroPdv(422, 'sem_forma_prazo', 'O cliente não tem forma de pagamento padrão para vender a prazo. Escolha outro cliente ou receba à vista.');
		const soma = r2(prazoParcelas.reduce((s, p) => s + num(p.valor), 0));
		if (Math.abs(soma - pagamento.prazo) > TOL) throw new ErroPdv(422, 'prazo_invalido', 'As parcelas a prazo não fecham com o valor a prazo.');
		for (const p of prazoParcelas) lista.push({ valor: r2(p.valor), vencimento: p.vencimento, tipo: tipoOu(tipos.cliente), especie: 'prazo' });
	}
	return lista.map((p, i) => ({ ...p, parcela: i + 1 }));
}

/** Total da nota (calculado com os impostos) × o total que a estação mostrou ao operador: diferença → 409. Pura. */
function conferirTotal(totalNota, totalInformado) {
	if (totalInformado === undefined || totalInformado === null || totalInformado === '') return;
	if (Math.abs(r2(totalNota) - r2(totalInformado)) > TOL) {
		throw new ErroPdv(409, 'total_diferente', `O total da venda mudou (${moeda(totalInformado)} na estação, ${moeda(totalNota)} calculado). Confira os itens e conclua de novo.`, { total: r2(totalNota) });
	}
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Corpo de POST /pdv/vendas → venda normalizada. A chave (UUID gerado na estação) torna a gravação idempotente:
 * reenviar a mesma venda devolve a já gravada. Lança ErroPdv 422 com a lista dos problemas. Pura.
 */
function normalizarVenda(corpo = {}) {
	const c = corpo || {};
	const erros = [];
	const chave = texto(c.chave).toLowerCase();
	if (!UUID.test(chave)) erros.push('Chave da venda inválida (UUID gerado na estação).');
	const itens = (Array.isArray(c.itens) ? c.itens : []).map((x, i) => {
		const it = {
			numero: i + 1, produto: Math.trunc(num(x && (x.produto || x.produto_id))), quantidade: num(x && x.quantidade),
			unitario: r2(x && (x.valor_unitario ?? x.unitario)), desconto: r2(x && x.desconto), unidadeId: Math.trunc(num(x && x.unidade_id)),
			multiplicado: x && (x.multiplicado === true || x.multiplicado === 'S'), balanca: x && (x.balanca === true || x.balanca === 'S'),
			lotes: x && Array.isArray(x.lotes) ? x.lotes : undefined,
		};
		if (!it.produto) erros.push(`Item ${i + 1}: produto não informado.`);
		if (!(it.quantidade > 0)) erros.push(`Item ${i + 1}: quantidade inválida.`);
		if (it.unitario < 0) erros.push(`Item ${i + 1}: valor unitário inválido.`);
		if (it.desconto < 0) erros.push(`Item ${i + 1}: desconto inválido.`);
		return it;
	});
	if (!itens.length) erros.push('A venda não tem itens.');
	if (itens.length > 500) erros.push('A venda passa de 500 itens.');
	const cpf = texto(c.cpf).replace(/\D/g, '');
	if (cpf && cpf.length !== 11 && cpf.length !== 14) erros.push('CPF/CNPJ do consumidor inválido.');
	const autorizacoes = (Array.isArray(c.autorizacoes) ? c.autorizacoes : []).map(texto).filter(Boolean);
	const offline = c.offline === true || c.offline === 'S';
	const vendidaEm = texto(c.vendida_em).replace('T', ' ').slice(0, 19) || null;
	if (offline && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(vendidaEm || '')) erros.push('Informe a data e a hora da venda offline (vendida_em).');
	// NFC-e emitida em contingência na estação (etapa 7b): número, chave e o XML assinado
	let nfce = null;
	if (c.nfce && typeof c.nfce === 'object') {
		nfce = { numero: Math.trunc(num(c.nfce.numero)), chave: texto(c.nfce.chave), xml: String(c.nfce.xml ?? '').trim(), dhCont: texto(c.nfce.dh_cont).replace('T', ' ').slice(0, 19) };
		if (!offline) erros.push('A NFC-e em contingência só vem na venda offline.');
		if (!(nfce.numero > 0)) erros.push('Informe o número da NFC-e em contingência.');
		if (!/^\d{44}$/.test(nfce.chave)) erros.push('A chave da NFC-e em contingência deve ter 44 dígitos.');
		if (!nfce.xml) erros.push('Envie o XML assinado da NFC-e em contingência.');
		if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(nfce.dhCont)) erros.push('Informe a data e a hora da entrada em contingência (dh_cont).');
	}
	if (erros.length) throw new ErroPdv(422, 'campos_invalidos', erros.join(' '), { erros });
	return {
		chave, itens, cpf, nomeConsumidor: texto(c.nome || c.nome_consumidor).slice(0, 60),
		cliente: Math.trunc(num(c.cliente)), vendedor: Math.trunc(num(c.vendedor)),
		descontoGeral: r2(c.desconto_geral), total: c.total === undefined ? undefined : r2(c.total),
		pagamentos: c.pagamentos || {}, autorizacoes,
		offline, vendidaEm, caixaSessao: Math.trunc(num(c.caixa_sessao)), nfce,
		// Venda online depois da contingência: o último número de NFC-e que a estação usou sem conexão (a numeração normal segue dele)
		nfceOfflineAte: Math.trunc(num(c.nfce_offline_ate)),
		// Nextop: o cupom reservado em POST /pdv/nextop/cupom (ou da reserva da venda offline), ligado à nota ao gravar
		cupomNextop: Math.trunc(num(c.cupom_nextop)),
	};
}

/** Chave nova (a estação gera a dela; usado nos testes e no gerador do demo). */
const novaChave = () => crypto.randomUUID();

module.exports = {
	PERMISSOES, AUTORIZAVEIS, PERMISSOES_NOTA, TPAG, TOL, ErroPdv,
	num, r2, r3, texto, moeda,
	lerCodigo, lerEtiquetaBalanca, quantidadeDaEtiqueta, palavras,
	conferirPagamento, montarParcelas, conferirTotal, normalizarVenda, novaChave,
};
