const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const { URLS } = require('./tabelas');
const empresas = require('./empresas');

/*
 * Produtos Precode (uFrmProdutosPrecode / getListaProdutos do desktop): os produtos cadastrados na Precode de cada
 * empresa ativa, com saldo e preço, separados entre os que existem no SAX e os que não existem. Um produto só (código
 * do SAX) usa as consultas por SKU. Só leitura.
 *
 * Ligação com o SAX (getProdutoBySKU): primeiro os códigos Precode do produto (produto_precode_ids da empresa), depois
 * a coluna do vínculo da empresa (código, identificação 1 ou 2). O código comparado é o SKU ou o IdReferencia,
 * conforme CODIGO_PRODUTO_PRECODE.
 *
 * Diferenças do desktop: saldos e preços são lidos uma vez por empresa (o desktop relia a lista inteira a cada página)
 * e a ligação com o SAX é feita em poucas consultas (o desktop abria o produto um a um).
 */

const COLUNA_VINCULO = { CODIGO: 'CODIGO', IDENTIFICACAO_1: 'NUM_ORIGINAL', IDENTIFICACAO_2: 'OUTRO_COD' };
const lista = (json) => (Array.isArray(json && json.produto) ? json.produto : []);
const chave = (sku, ref) => `${regras.texto(sku).toUpperCase()}|${regras.texto(ref).toUpperCase()}`;

/** Lista completa da empresa (produtos + saldos + preços). */
async function daEmpresaInteira(empresa, api) {
	const [produtos, saldos, precos] = await Promise.all([api.get(empresa, URLS.produtos), api.get(empresa, URLS.saldos), api.get(empresa, URLS.precos)]);
	const itens = new Map();
	for (const p of lista(produtos)) {
		const k = chave(p.sku, p.IdReferencia);
		if (!itens.has(k)) {
			itens.set(k, { sku: regras.texto(p.sku), referencia: regras.texto(p.IdReferencia), descricao: regras.texto(p.titulo), agrupador: regras.texto(p.codigoAgrupador), status: regras.texto(p.status), estoque: 0, valor: 0, valor_de: 0 });
		}
	}
	for (const s of lista(saldos)) { const i = itens.get(chave(s.sku, s.IdReferencia)); if (i) i.estoque = regras.numero(s.saldo); }
	for (const p of lista(precos)) { const i = itens.get(chave(p.sku, p.IdReferencia)); if (i) { i.valor = regras.numero(p.precopor); i.valor_de = regras.numero(p.precode); } }
	return [...itens.values()];
}

/** Um produto do SAX consultado pelo SKU (ProdutoSku, saldo/sku e preco/sku). */
async function porProduto(empresa, produto, api) {
	const sku = regras.skuDoProduto(produto, empresa.vinculo_sku);
	if (!sku) throw new ErroBaixa(422, `O produto ${produto.codigo} não tem o código usado como SKU na empresa ${empresa.filial} (${empresa.vinculo_sku}).`);
	const enc = encodeURIComponent(sku);
	const [p, s, pr] = await Promise.all([api.get(empresa, URLS.produtoSku + enc), api.get(empresa, URLS.saldoSku + enc), api.get(empresa, URLS.precoSku + enc)]);
	const dados = (p && p.produto && !Array.isArray(p.produto)) ? p.produto : (lista(p)[0] || null);
	if (!dados) return [];
	const saldo = lista(s)[0] || {};
	const preco = lista(pr)[0] || {};
	return [{ sku, referencia: regras.texto(dados.codigoReferenciaFabrica || saldo.IdReferencia), descricao: regras.texto(dados.titulo), agrupador: regras.texto(dados.codigoAgrupador), status: regras.texto(dados.status),
		estoque: regras.numero(saldo.saldo), valor: regras.numero(preco.precopor), valor_de: regras.numero(preco.precode) }];
}

/** Produtos do SAX de cada código (multiplos IDs Precode, depois a coluna do vínculo). */
async function ligarAoSax(empresa, itens, tr = null) {
	const codigos = [...new Set(itens.map((i) => regras.codigoDaLista(i, empresa.codigo_produto)).filter(Boolean))];
	const mapa = new Map();
	for (let i = 0; i < codigos.length; i += 1000) {
		const parte = codigos.slice(i, i + 1000);
		const ids = await b.consultar(`SELECT ppi.PRECODE_ID c, cp.CODIGO codigo, cp.DESCRICAO descricao FROM ${b.PUB()}.produto_precode_ids ppi
			JOIN ${b.PUB()}.cad_prod cp ON cp.CODIGO = ppi.PRODUTO_ID WHERE ppi.EMPRESA_ID = :e AND ppi.PRECODE_ID IN (:l) ORDER BY ppi.ID`, { e: empresa.filial, l: parte }, tr);
		for (const x of ids) if (!mapa.has(String(x.c).toUpperCase())) mapa.set(String(x.c).toUpperCase(), x);
		const coluna = COLUNA_VINCULO[empresa.vinculo_sku] || 'CODIGO';
		const faltam = parte.filter((c) => !mapa.has(c.toUpperCase()) && (coluna !== 'CODIGO' || /^\d+$/.test(c)));
		if (faltam.length) {
			const r = await b.consultar(`SELECT ${coluna} c, CODIGO codigo, DESCRICAO descricao FROM ${b.PUB()}.cad_prod WHERE ${coluna} IN (:l) ORDER BY CODIGO`,
				{ l: coluna === 'CODIGO' ? faltam.map(Number) : faltam }, tr);
			for (const x of r) if (!mapa.has(String(x.c).toUpperCase())) mapa.set(String(x.c).toUpperCase(), x);
		}
	}
	return itens.map((i) => {
		const sax = mapa.get(regras.codigoDaLista(i, empresa.codigo_produto).toUpperCase());
		return { ...i, empresa: empresa.filial, produto: sax ? Number(sax.codigo) : 0, produto_descricao: sax ? regras.texto(sax.descricao) : '' };
	});
}

/**
 * Consulta. q: { empresa (opcional: todas as ativas), produto (opcional: código do SAX) }. Devolve os cadastrados e os
 * não cadastrados no SAX.
 */
async function consultar(q, ctx, api) {
	const lista0 = Number(q.empresa) ? [await empresas.empresa(q.empresa, ctx)] : await Promise.all((await empresas.ativas(ctx)).map((e) => empresas.empresa(e.filial, ctx)));
	if (!lista0.length) throw new ErroBaixa(404, 'Nenhuma empresa com a Integração Precode ativa está liberada para você.');
	const codigo = Number(q.produto) || 0;
	let produto = null;
	if (codigo) {
		[produto] = await b.consultar(`SELECT CODIGO codigo, DESCRICAO descricao, NUM_ORIGINAL num_original, OUTRO_COD outro_cod FROM ${b.PUB()}.cad_prod WHERE CODIGO = :c`, { c: codigo });
		if (!produto) throw new ErroBaixa(404, `Produto ${codigo} não encontrado.`);
	}
	const todos = [];
	for (const empresa of lista0) {
		const itens = produto ? await porProduto(empresa, produto, api) : await daEmpresaInteira(empresa, api);
		todos.push(...(await ligarAoSax(empresa, itens)));
	}
	const cadastrados = todos.filter((i) => i.produto);
	const naoCadastrados = todos.filter((i) => !i.produto);
	return { cadastrados, nao_cadastrados: naoCadastrados, resumo: { total: todos.length, cadastrados: cadastrados.length, nao_cadastrados: naoCadastrados.length, empresas: lista0.map((e) => e.filial) } };
}

module.exports = { consultar, ligarAoSax, daEmpresaInteira, porProduto };
