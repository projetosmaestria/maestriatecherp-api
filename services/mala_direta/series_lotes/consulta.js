/*
 * Mala direta de séries/lotes: leitura no banco. O produto, a unidade, o preço e o local vêm da mala direta de produtos
 * (carregarLinhas): uma linha de série/lote é uma linha de produto com a série/lote escolhida. Na geração tudo é lido de
 * novo pelos códigos.
 */
const { PUB, PRI, consultar, numero } = require('../banco');
const { ErroMalaDireta, MAX_LISTAGEM, limitar, limpo, copiasDaLinha } = require('../comum');
const { documentosPorOrigem } = require('../origem');
const produtos = require('../produtos/consulta');
const regras = require('./regras');

// Séries/lotes de cada documento: documento, item, série/lote e quantidade (o que foi separado, faturado ou montado)
const LOTES_DO_DOCUMENTO = {
	ORCAMENTO: () => `SELECT L.ORCAMENTO DOC, L.SEQUENCIA ITEM, L.LOTE_SERIE, IFNULL(L.QTDE_SEPARADA, 0) + IFNULL(L.QTDE_MOV, 0) QUANTIDADE
		FROM ${PRI()}.lotes_series_orca L WHERE L.ORCAMENTO IN (:docs) ORDER BY L.ORCAMENTO, L.SEQUENCIA, L.CODIGO`,
	FATURAMENTO: () => `SELECT L.CHAVE_MVTO DOC, L.ITEM, L.LOTE_SERIE, L.QUANTIDADE
		FROM ${PRI()}.mvto_lotes_series L WHERE L.TIPO = 'F' AND L.CHAVE_MVTO IN (:docs) ORDER BY L.CHAVE_MVTO, L.ITEM, L.CODIGO`,
	LOTE_MONTAGEM: () => `SELECT L.LOTE DOC, L.ITEM, L.LOTE_SERIE, L.QTDE_MONTADA QUANTIDADE
		FROM ${PRI()}.lotes_series_lote L WHERE L.LOTE IN (:docs) ORDER BY L.LOTE, L.ITEM, L.CODIGO`,
};
LOTES_DO_DOCUMENTO.PEDIDO = LOTES_DO_DOCUMENTO.ORCAMENTO;

const chaveDoItem = (doc, item) => `${numero(doc)}:${numero(item)}`;

/** Séries/lotes dos documentos com o item (produto, tabela, cliente...) em `doc`; só os das empresas liberadas. */
async function lerLotesDocumentos(req, origem, docs) {
	if (!docs.length) return [];
	const [itens, lotes] = await Promise.all([produtos.lerItensDocumentos(req, origem, docs), consultar(LOTES_DO_DOCUMENTO[origem](), { docs })]);
	const porItem = new Map(itens.map((i) => [chaveDoItem(i.DOC, i.ITEM), { ...i, ORIGEM: origem }]));
	return lotes.map((l) => ({ lote: numero(l.LOTE_SERIE), quantidade: Number(l.QUANTIDADE) || 0, doc: porItem.get(chaveDoItem(l.DOC, l.ITEM)) })).filter((l) => l.doc);
}

/** Produto de cada série/lote: Map(código → produto). */
async function produtosDosLotes(codigos) {
	if (!codigos.length) return new Map();
	const linhas = await consultar(`SELECT LS.CODIGO, LS.PRODUTO FROM ${PUB()}.lotes_series LS WHERE LS.CODIGO IN (:codigos)`, { codigos });
	return new Map(linhas.map((l) => [numero(l.CODIGO), numero(l.PRODUTO)]));
}

/** Registro de produtos/consulta.carregarLinhas: a tabela, a unidade e a referência do item ou as padrão. */
function registroDoProduto({ lote, produto, quantidade, copias, dados_adicionais = '', doc = null }, ctx) {
	return {
		produto, lote, quantidade, copias, dados_adicionais, doc,
		tabela: numero(doc && doc.TABELA) || ctx.tabelas.padrao, unidade: String((doc && doc.UNIDADE) || '').toUpperCase(), referencia: numero(doc && doc.REFERENCIA),
	};
}

function linhaDaGrid(l, ctx) {
	const { registro, produto, lote, doc } = l;
	const v = produtos.precos(l, ctx);
	const fornecedor = numero(lote.FORNECEDOR);
	return {
		chave: doc ? `d${numero(doc.DOC)}-${numero(doc.ITEM)}-${registro.lote}` : `l${registro.lote}`,
		id: registro.lote, codigo: registro.produto, descricao: limpo(produto.DESCRICAO), referencia: limpo(produto.NUM_ORIGINAL), codigo_barras: limpo(produto.NUM_FABRICANTE),
		lote: limpo(lote.LOTE), serie: limpo(lote.SERIE), validade: lote.VALIDADE, fabricacao: lote.FABRICACAO,
		fornecedor: fornecedor ? `${fornecedor} - ${limpo(lote.FORNECEDOR_NOME)}` : '', local: l.local, unidade: l.unidade ? l.unidade.SIGLA : '',
		preco: v.preco, promocao: v.promocao, validade_promocao: v.validade, preco_vigente: v.vigente, ativo: produto.ATIVO === 'S' ? 'S' : 'N',
		quantidade: registro.quantidade, copias: registro.copias, dados_adicionais: registro.dados_adicionais,
		documento: doc ? { origem: doc.ORIGEM, id: numero(doc.DOC), item: numero(doc.ITEM), numero: numero(doc.NUMERO) } : null,
	};
}

// ------------------------------------------------------------------ listagem da tela
async function escolhasDoCadastro(f) {
	const { sql, replacements } = regras.condicoesCadastro(f);
	const achados = await consultar(`SELECT LS.CODIGO, LS.PRODUTO FROM ${PUB()}.lotes_series LS
		JOIN ${PUB()}.cad_prod P ON P.CODIGO = LS.PRODUTO
		WHERE ${sql}
		ORDER BY ${regras.ordem(f)}
		LIMIT ${MAX_LISTAGEM + 1}`, replacements);
	const { linhas, truncado, avisos } = limitar(achados, 'séries/lotes');
	return { truncado, avisos, resumo: '', escolhas: linhas.map((l) => ({ lote: numero(l.CODIGO), produto: numero(l.PRODUTO), quantidade: 1, copias: f.copias_fixo })) };
}

async function escolhasDoDocumento(req, f) {
	const { resumo, avisos } = await produtos.conferirDocumento(req, f.origem, f.documento);
	const lotes = await lerLotesDocumentos(req, f.origem, [f.documento]);
	if (!lotes.length) avisos.push(`${produtos.NOME_DOC[f.origem]} ${f.documento} não tem séries/lotes informados nos itens.`);
	return { truncado: false, avisos, resumo, escolhas: lotes.map((l) => ({ ...l, produto: numero(l.doc.PRODUTO), copias: copiasDaLinha(f, l.quantidade) })) };
}

/** Séries/lotes do cadastro (filtros) ou de um documento, com o produto, o preço e o local no setor. */
async function listar(req, f) {
	const ctx = await produtos.contexto(req);
	const setor = produtos.setorDoLocal(ctx, f.setor);
	const { escolhas, ...resultado } = await (f.origem === 'CADASTRO' ? escolhasDoCadastro(f) : escolhasDoDocumento(req, f));
	const linhas = await produtos.carregarLinhas(ctx, escolhas.map((e) => registroDoProduto(e, ctx)), setor);
	const data = linhas.filter((l) => l.produto && l.lote).map((l) => linhaDaGrid(l, ctx));
	return { data, total: data.length, ...resultado, setor };
}

/** Uma série/lote avulsa (botão Acrescentar série/lote). */
async function linhaAvulsa(req, { codigo, ...registro }, setorEscolhido) {
	const ctx = await produtos.contexto(req);
	const setor = produtos.setorDoLocal(ctx, setorEscolhido);
	const produto = (await produtosDosLotes([codigo])).get(codigo);
	const [l] = produto ? await produtos.carregarLinhas(ctx, [registroDoProduto({ ...registro, lote: codigo, produto }, ctx)], setor) : [];
	if (!l || !l.produto || !l.lote) throw new ErroMalaDireta('Série/lote não encontrada.', 404);
	if (l.produto.CONTR_LOTE_SERIE !== 'S') throw new ErroMalaDireta(`O produto ${produto} não controla série/lote.`);
	return linhaDaGrid(l, ctx);
}

// ------------------------------------------------------------------ geração das etiquetas
/** Linhas para a etiqueta (origem SERIE_LOTE), na ordem dos registros; produto null quando a série/lote ou o item não existe. */
async function linhasDaEtiqueta(req, registros, { setor } = {}) {
	const ctx = await produtos.contexto(req);
	const itens = new Map();
	for (const [origem, docs] of documentosPorOrigem(registros)) {
		for (const l of await lerLotesDocumentos(req, origem, docs)) itens.set(`${origem}:${chaveDoItem(l.doc.DOC, l.doc.ITEM)}:${l.lote}`, l.doc);
	}
	const produtoDe = await produtosDosLotes([...new Set(registros.map((r) => r.codigo).filter(Boolean))]);
	const escolhas = registros.map(({ codigo, documento: d, ...r }) => {
		const doc = d ? itens.get(`${d.origem}:${chaveDoItem(d.id, d.item)}:${codigo}`) : null;
		return { ...r, lote: codigo, doc, produto: d && !doc ? 0 : produtoDe.get(codigo) || 0 };
	});
	const setorLocal = ctx.setores.some((s) => s.codigo === Number(setor)) ? Number(setor) : ctx.setorPadrao;
	return { linhas: await produtos.carregarLinhas(ctx, escolhas.map((e) => registroDoProduto(e, ctx)), setorLocal), ctx };
}

async function opcoes(req) {
	const [cadastro, ctx] = await Promise.all([produtos.opcoesDoCadastro(), produtos.contexto(req)]);
	return { ...cadastro, setores: produtos.setoresDaTela(ctx), setor_padrao: ctx.setorPadrao };
}

module.exports = { listar, linhaAvulsa, linhasDaEtiqueta, opcoes, opcoesDoProduto: produtos.opcoesDoProduto, precos: produtos.precos };
