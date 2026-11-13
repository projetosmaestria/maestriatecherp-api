const b = require('../../financeiro/baixa/banco');

/*
 * Regras do cadastro de padronizados (kits) — SAX desktop: VENDAS/CadPadronizado.pas. Funções puras: conferem e
 * normalizam o cabeçalho e os itens e calculam os totais; quem grava é gravacao.js. O desktop usa o mesmo cadastro para
 * os padronizados de produtos (PROD_SERV = 'P', menu Padronizados) e os de serviços ('S', menu Serviços padronizados).
 */

/** Tipo do padronizado: 'S' (serviços) ou 'P' (produtos, o padrão). */
const tipoDe = (v) => (String(v ?? '').toUpperCase() === 'S' ? 'S' : 'P');
const NOME_ITEM = { P: 'produto', S: 'serviço' };

const ORIGENS = [
	'0 - Nacional', '1 - Estrangeira (importação direta)', '2 - Estrangeira (adquirida no mercado interno)',
	'3 - Nacional, com mais de 40% de conteúdo estrangeiro', '4 - Nacional, produzida conforme processos produtivos básicos',
	'5 - Nacional, com até 40% de conteúdo estrangeiro', '6 - Estrangeira (importação direta), sem similar nacional',
	'7 - Estrangeira (mercado interno), sem similar nacional', '8 - Nacional, com mais de 70% de conteúdo de importação',
].map((texto, codigo) => ({ codigo: String(codigo), texto }));

const TAMANHOS = { descricao: 50, identificacao: 50, codigo_barras: 80, numero_original: 80, outro_codigo: 150, descricao_ecommerce: 65000 };
const CASAS_QUANTIDADE = 7;
const MAX_ITENS = 500;

/** Erro de regra (mesma forma do erro da baixa: status + mensagem + detalhes). */
const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);

const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const sn = (v, padrao = 'N') => (v === true || v === 'S' || v === 's' || v === 1 || v === '1' ? 'S' : v === false || v === 'N' || v === 'n' || v === 0 || v === '0' ? 'N' : padrao);
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const t = String(v ?? '').trim();
	if (!t) return 0;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
}
const arredondar = (v, casas) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;

/**
 * Cabeçalho do padronizado conferido. Lança ErroBaixa(422) com a lista de todos os problemas.
 * Campos: descricao, identificacao, ativo, permitir_venda_sax, destacar, integrar_wapstore, codigo_barras,
 * numero_original, outro_codigo, marca, grupo, subgrupo, garantia, peso, classificacao_fiscal, origem,
 * descricao_ecommerce, informacao_html, aplicacao, observacao1..3.
 */
function cabecalho(d) {
	const c = {
		descricao: texto(d.descricao), identificacao: texto(d.identificacao), ativo: sn(d.ativo, 'S'),
		permitir_venda_sax: sn(d.permitir_venda_sax, 'S'), destacar: sn(d.destacar), integrar_wapstore: sn(d.integrar_wapstore),
		codigo_barras: texto(d.codigo_barras), numero_original: texto(d.numero_original), outro_codigo: texto(d.outro_codigo),
		marca: inteiro(d.marca), grupo: inteiro(d.grupo), subgrupo: inteiro(d.subgrupo), garantia: inteiro(d.garantia),
		peso: numero(d.peso), classificacao_fiscal: inteiro(d.classificacao_fiscal), origem: texto(d.origem || '0'),
		descricao_ecommerce: texto(d.descricao_ecommerce), informacao_html: String(d.informacao_html ?? ''),
		aplicacao: texto(d.aplicacao), observacao1: texto(d.observacao1), observacao2: texto(d.observacao2), observacao3: texto(d.observacao3),
	};
	const problemas = [];
	if (!c.descricao) problemas.push('Informe a descrição.');
	if (!c.identificacao) problemas.push('Informe a identificação.');
	for (const [campo, max] of Object.entries(TAMANHOS)) if (c[campo].length > max) problemas.push(`${rotulo(campo)}: até ${max} caracteres.`);
	if (!Number.isFinite(c.peso) || c.peso < 0 || c.peso >= 1e6) problemas.push('Informe um peso válido (em kg, até 4 casas).');
	if (!ORIGENS.some((o) => o.codigo === c.origem)) problemas.push('Escolha a origem da mercadoria.');
	if (c.subgrupo && !c.grupo) problemas.push('Escolha o grupo do subgrupo.');
	if (c.garantia > 9999) problemas.push('A garantia vai até 9999 meses.');
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	c.peso = arredondar(c.peso, 4);
	return c;
}

const ROTULOS = {
	descricao: 'Descrição', identificacao: 'Identificação', codigo_barras: 'Código de barras', numero_original: 'Nº original',
	outro_codigo: 'Outro código', descricao_ecommerce: 'Descrição para o e-commerce',
};
const rotulo = (campo) => ROTULOS[campo] || campo;

/**
 * Totais de um item como o desktop (TotalItem/edtPerDesc/edtValDesc): subtotal = unitário × quantidade; o desconto vem
 * em valor ou em percentual (o outro é calculado); total = subtotal − desconto. Devolve o item normalizado.
 */
function totaisItem(i) {
	const quantidade = arredondar(numero(i.quantidade), CASAS_QUANTIDADE);
	const valorUnitario = arredondar(numero(i.valor_unitario), 2);
	const subtotal = arredondar(valorUnitario * quantidade, 2);
	let valorDesconto = arredondar(numero(i.valor_desconto), 2);
	let percentual = arredondar(numero(i.percentual_desconto), 2);
	if (!(valorDesconto > 0) && percentual > 0) valorDesconto = arredondar(subtotal * percentual / 100, 2);
	percentual = subtotal > 0 && valorDesconto > 0 ? arredondar(valorDesconto * 100 / subtotal, 2) : 0;
	return {
		quantidade, valor_unitario: valorUnitario, valor_subtotal: subtotal, valor_desconto: valorDesconto > 0 ? valorDesconto : 0,
		percentual_desconto: percentual, valor_total: arredondar(subtotal - (valorDesconto > 0 ? valorDesconto : 0), 2),
	};
}

/**
 * Itens conferidos e numerados (SEQ 1, 2, 3...): produto, unidade (CODUNID de unid_prod), tabela, quantidade, unitário e
 * desconto. Produto repetido, quantidade zero, desconto maior que o subtotal e valores inválidos são recusados.
 */
function itens(lista, tipo = 'P') {
	const nome = NOME_ITEM[tipoDe(tipo)];
	if (!Array.isArray(lista) || !lista.length) throw erro(422, `Inclua ao menos um ${nome} no padronizado.`);
	if (lista.length > MAX_ITENS) throw erro(422, `O padronizado aceita até ${MAX_ITENS} itens.`);
	const problemas = [];
	const vistos = new Map();
	const saida = lista.map((bruto, indice) => {
		const seq = indice + 1;
		const produto = inteiro(bruto.produto);
		// Serviço não tem unidade nem tabela de preço (o desktop gravava as do produto que estivesse na tela)
		const servico = tipoDe(tipo) === 'S';
		const item = { seq, produto, unidade: servico ? 0 : inteiro(bruto.unidade), tabela: servico ? 0 : inteiro(bruto.tabela), ...totaisItem(bruto) };
		const n = String(seq).padStart(3, '0');
		if (!produto) problemas.push(`Item ${n}: escolha o ${nome}.`);
		else if (vistos.has(produto)) problemas.push(`Item ${n}: o ${nome} ${produto} já está no item ${String(vistos.get(produto)).padStart(3, '0')}.`);
		else vistos.set(produto, seq);
		if (!Number.isFinite(numero(bruto.quantidade)) || !(item.quantidade > 0)) problemas.push(`Item ${n}: a quantidade deve ser maior que zero.`);
		if (!Number.isFinite(numero(bruto.valor_unitario)) || item.valor_unitario < 0) problemas.push(`Item ${n}: informe um valor unitário válido.`);
		if (item.valor_desconto > item.valor_subtotal) problemas.push(`Item ${n}: o desconto passa do valor do item.`);
		return item;
	});
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return saida;
}

const totalPadronizado = (lista) => arredondar(lista.reduce((s, i) => s + i.valor_total, 0), 2);

/** O item mudou em relação ao gravado? (só os itens novos ou alterados passam pelas regras de preço). */
function itemAlterado(novo, gravado) {
	if (!gravado) return true;
	return ['unidade', 'tabela', 'quantidade', 'valor_unitario', 'valor_desconto'].some((c) => Math.abs((Number(novo[c]) || 0) - (Number(gravado[c]) || 0)) > 1e-7);
}

/**
 * Preço mínimo do item (edtValUnitProdExit/btnUnidProd do desktop, sem a permissão 017.14): com promoção válida, o
 * preço promocional; sem ela, o preço da tabela menos o desconto máximo do produto (descmax_prod, quando o produto usa
 * desconto). Valores na unidade do item (× fator de valor). null quando o produto não tem preço na tabela.
 */
function precoMinimo({ preco, promocao, fator = 1, descontoMaximo = 0 }) {
	const f = Number(fator) > 0 ? Number(fator) : 1;
	if (Number(promocao) > 0) return arredondar(Number(promocao) * f, 2);
	if (!(Number(preco) > 0)) return null;
	return arredondar(Number(preco) * f * (1 - (Number(descontoMaximo) || 0) / 100), 2);
}

/** Característica marcada conferida: { caracteristica, valor, mult }. Número aceita "1,5" ou "1.5". */
function caracteristicas(lista, catalogo) {
	const porCodigo = new Map(catalogo.map((c) => [Number(c.codigo), c]));
	const problemas = [];
	const saida = [];
	for (const bruto of Array.isArray(lista) ? lista : []) {
		const c = porCodigo.get(inteiro(bruto.caracteristica));
		if (!c) { problemas.push(`Característica ${bruto.caracteristica} não encontrada.`); continue; }
		let valor = texto(bruto.valor);
		if (c.tipo === 'NUMERO') {
			const n = numero(valor || '0');
			if (!Number.isFinite(n)) { problemas.push(`${c.descricao}: informe um número.`); continue; }
			// Como a grid do desktop grava: "15,00"
			valor = n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
		}
		if (valor.length > 20) { problemas.push(`${c.descricao}: até 20 caracteres.`); continue; }
		saida.push({ caracteristica: Number(c.codigo), valor, mult: sn(bruto.mult) });
	}
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return saida;
}

module.exports = {
	ORIGENS, TAMANHOS, CASAS_QUANTIDADE, MAX_ITENS, NOME_ITEM, tipoDe, erro, texto, inteiro, sn, numero, arredondar, cabecalho, totaisItem, itens,
	totalPadronizado, itemAlterado, precoMinimo, caracteristicas,
};
