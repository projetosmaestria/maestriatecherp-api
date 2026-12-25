const precoVenda = require('../../precos/venda');
const c = require('../conferencia/comum');
const regras = require('./regras');
const ctx = require('./contexto');

/*
 * Produto no SAX PDV: busca pelo código lido (referência da grade, embalagem, código do fabricante, código interno,
 * original ou outro código, etiqueta de balança) e pelo nome, sempre com o preço do serviço único de preços
 * (services/precos/venda.js) para o cliente, a tabela e a forma da venda.
 */

const LIMITE_BUSCA = 30;

/** Cliente, tabela e forma da venda (o escolhido ou o padrão da empresa) e o setor de estoque da transação. */
async function base(req, filial, clienteCodigo) {
	await ctx.exigirAcesso(req, filial);
	const emp = await ctx.empresa(filial);
	if (!emp) throw new regras.ErroPdv(404, 'empresa_inexistente', `A empresa ${filial} não existe.`);
	const est = await require('./estacao').daMaquina(req, filial);
	const tr = await ctx.transacao(filial, est && est.transacao && est.transacao.codigo);
	const setor = tr ? Number((await c.primeira(`SELECT SETOR FROM ${c.PRI()}.transacoes WHERE CODIGO = :t AND FILIAL = :f`, { t: Number(tr.CODIGO), f: filial }) || {}).SETOR) || 0 : 0;
	const cli = await ctx.cliente(c.inteiro(clienteCodigo) || emp.cliente_padrao);
	return { emp, tr, setor, cli, tabela: (cli && cli.tabela) || (tr && Number(tr.TAB_PRECOS)) || 0, forma: (cli && cli.forma) || 0 };
}

/** Unidades (unid_prod) dos produtos, com a balança da unidade (cad_unid.UTILIZA_BALANCA). */
async function unidades(codigos) {
	if (!codigos.length) return new Map();
	const l = await c.consultar(`SELECT U.CODIGO, U.PRODUTO, U.ITEM, TRIM(U.SIGLA) SIGLA, U.FATOR_QTDE, U.FATOR_VAL, U.PADR_SAI, U.FRACIONAVEL,
			IFNULL(CU.UTILIZA_BALANCA, 'N') BALANCA
		FROM ${c.PUB()}.unid_prod U LEFT JOIN ${c.PUB()}.cad_unid CU ON CU.CODIGO = U.CODUNID
		WHERE U.PRODUTO IN (:codigos) ORDER BY U.PRODUTO, U.ITEM`, { codigos });
	const m = new Map();
	for (const u of l) {
		const p = Number(u.PRODUTO);
		if (!m.has(p)) m.set(p, []);
		m.get(p).push(u);
	}
	return m;
}

/** Produtos com balança integrada na empresa (principal.integracao_balanca); sem a tabela, nenhum. */
async function balancaIntegrada(filial, codigos) {
	if (!codigos.length) return new Set();
	try {
		const l = await c.consultar(`SELECT PRODUTO_ID FROM ${c.PRI()}.integracao_balanca WHERE FILIAL = :filial AND INTEGRACAO_ATIVA = 'S' AND PRODUTO_ID IN (:codigos)`, { filial, codigos });
		return new Set(l.map((x) => Number(x.PRODUTO_ID)));
	} catch (e) {
		if (c.tabelaNaoExiste(e) || c.colunaNaoExiste(e)) return new Set();
		throw e;
	}
}

/**
 * Monta os produtos encontrados com o preço, a unidade, o estoque do setor da transação e se são de balança.
 * achados: [{ codigo, unidadeItem?, referencia? }].
 */
async function montar(b, filial, achados) {
	const codigos = [...new Set(achados.map((a) => Number(a.codigo)))];
	if (!codigos.length) return [];
	const cad = new Map((await c.consultar(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO, TRIM(NUM_FABRICANTE) NUM_FABRICANTE, ATIVO, TIPO, CONTR_LOTE_SERIE, GARANTIA
		FROM ${c.PUB()}.cad_prod WHERE CODIGO IN (:codigos)`, { codigos })).map((p) => [Number(p.CODIGO), p]));
	const unids = await unidades(codigos);
	const integrada = await balancaIntegrada(filial, codigos);
	const estoques = b.setor ? new Map((await c.consultar(`SELECT PRODUTO, SUM(ESTOQUE) ESTOQUE FROM ${c.PRI()}.prod_setor WHERE SETOR = :setor AND PRODUTO IN (:codigos) GROUP BY PRODUTO`,
		{ setor: b.setor, codigos })).map((x) => [Number(x.PRODUTO), c.n(x.ESTOQUE)])) : new Map();
	const escolhida = (a) => {
		const l = unids.get(Number(a.codigo)) || [];
		return (a.unidadeItem && l.find((u) => Number(u.ITEM) === Number(a.unidadeItem))) || l.find((u) => c.sim(u.PADR_SAI)) || l[0] || null;
	};
	const precos = await precoVenda.carregar({
		filial, cliente: b.cli ? b.cli.codigo : 0, forma: b.forma, tabela: b.tabela,
		produtos: achados.map((a) => { const u = escolhida(a); return { produto: Number(a.codigo), tabela: b.tabela, itemUnid: u ? Number(u.ITEM) : undefined }; }),
	});
	const lista = [];
	for (const a of achados) {
		const p = cad.get(Number(a.codigo));
		if (!p) continue;
		const u = escolhida(a);
		const r = precos.produto({ produto: Number(a.codigo), tabela: b.tabela, itemUnid: u ? Number(u.ITEM) : undefined });
		lista.push({
			produto: Number(p.CODIGO), descricao: a.descricao || c.texto(p.DESCRICAO), codigo_fabricante: c.texto(p.NUM_FABRICANTE),
			ativo: c.texto(p.ATIVO).toUpperCase() !== 'N',
			unidade: u ? { id: Number(u.CODIGO), item: Number(u.ITEM), sigla: c.texto(u.SIGLA), fracionavel: c.sim(u.FRACIONAVEL) } : null,
			valor_unitario: regras.r2(r.unitario), preco_minimo: regras.r2(r.minimo_unitario), sem_preco: !!r.sem_preco,
			desconto_maximo_perc: c.n(r.desconto_maximo_perc),
			balanca: !!(u && c.sim(u.BALANCA)) || integrada.has(Number(p.CODIGO)),
			controla_lote: c.sim(p.CONTR_LOTE_SERIE), garantia: c.texto(p.GARANTIA),
			estoque: estoques.has(Number(p.CODIGO)) ? estoques.get(Number(p.CODIGO)) : null,
		});
	}
	return lista;
}

/** Descrição da referência da grade (cad_prod_referencia.REFERENCIA), com DESCR_REFER P: produto / referência. */
function descricaoReferencia(emp, produto, referencia) {
	const r = c.texto(referencia);
	if (!r) return '';
	return emp.descricao_com_referencia ? `${c.texto(produto)} / ${r}` : r;
}

/**
 * GET /pdv/produto/:codigo?empresa=&cliente= — o código lido. Devolve { produto, quantidade, via } ou, quando o
 * código serve para mais de um produto, { produtos: [...], via: 'varios' }. 404 nao_encontrado.
 */
async function porCodigo(req, codigoLido, query = {}) {
	const filial = c.inteiro(query.empresa);
	const b = await base(req, filial, query.cliente);
	const { codigo, multiplicador } = regras.lerCodigo(codigoLido);
	if (!codigo) throw new regras.ErroPdv(422, 'campos_invalidos', 'Informe o código do produto.');

	const ref = await c.primeira(`SELECT LIG_COD_PRODUTO, TRIM(REFERENCIA) REFERENCIA FROM ${c.PUB()}.cad_prod_referencia WHERE COD_BARRAS = :codigo LIMIT 1`, { codigo });
	let achados = [];
	let via = 'cadastro';
	if (ref) {
		const p = await c.primeira(`SELECT TRIM(DESCRICAO) DESCRICAO FROM ${c.PUB()}.cad_prod WHERE CODIGO = :p`, { p: Number(ref.LIG_COD_PRODUTO) });
		achados = [{ codigo: Number(ref.LIG_COD_PRODUTO), descricao: descricaoReferencia(b.emp, p && p.DESCRICAO, ref.REFERENCIA) || undefined }];
		via = 'referencia';
	}
	if (!achados.length) {
		const emb = await c.primeira(`SELECT PRODUTO, ITEM FROM ${c.PUB()}.unid_prod WHERE CODIGO_BARRAS = :codigo LIMIT 1`, { codigo });
		if (emb) { achados = [{ codigo: Number(emb.PRODUTO), unidadeItem: Number(emb.ITEM) }]; via = 'embalagem'; }
	}
	if (!achados.length) {
		const l = await c.consultar(`SELECT CODIGO FROM ${c.PUB()}.cad_prod WHERE (NUM_FABRICANTE = :codigo OR NUM_ORIGINAL = :codigo OR OUTRO_COD = :codigo OR CODIGO = :num)
			AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY (NUM_FABRICANTE = :codigo) DESC, CODIGO LIMIT 20`, { codigo, num: /^\d{1,9}$/.test(codigo) ? Number(codigo) : -1 });
		achados = l.map((x) => ({ codigo: Number(x.CODIGO) }));
	}
	let etiqueta = null;
	if (!achados.length) {
		etiqueta = regras.lerEtiquetaBalanca(codigo);
		if (etiqueta) {
			const p = await c.primeira(`SELECT CODIGO FROM ${c.PUB()}.cad_prod WHERE NUM_FABRICANTE = :cod AND IFNULL(ATIVO, 'S') <> 'N' LIMIT 1`, { cod: etiqueta.codigoProduto });
			if (p) { achados = [{ codigo: Number(p.CODIGO) }]; via = 'etiqueta'; }
		}
	}
	if (!achados.length) throw new regras.ErroPdv(404, 'nao_encontrado', `Código ${codigo} não encontrado.`);
	const produtos = await montar(b, filial, achados);
	if (!produtos.length) throw new regras.ErroPdv(404, 'nao_encontrado', `Código ${codigo} não encontrado.`);
	if (produtos.length > 1) return { via: 'varios', produtos, multiplicador };
	const produto = produtos[0];
	if (!produto.ativo) throw new regras.ErroPdv(422, 'inativo', `${produto.descricao} está inativo.`, { produto: produto.produto });
	if (via === 'etiqueta' && !produto.balanca) throw new regras.ErroPdv(404, 'nao_encontrado', `Código ${codigo} não encontrado (o produto ${produto.descricao} não é vendido pela balança).`);
	let quantidade = multiplicador || 1;
	let total = null;
	if (via === 'etiqueta') {
		if (produto.sem_preco) throw new regras.ErroPdv(422, 'sem_preco', `${produto.descricao} está sem preço na tabela: não dá para calcular o peso da etiqueta.`);
		quantidade = regras.quantidadeDaEtiqueta(etiqueta.valor, produto.valor_unitario);
		total = etiqueta.valor;
	}
	return { via, produto, quantidade, multiplicado: !!multiplicador, total_etiqueta: total };
}

/**
 * GET /pdv/produtos?empresa=&busca=&cliente= — busca por nome (palavras em qualquer ordem) ou código. Com
 * <code>codigos=1,2,3</code> (códigos internos, até 500), devolve esses produtos com o preço para o cliente: a tela
 * recalcula os itens quando o cliente da venda muda. Com <code>unidades=44,9</code> (códigos de unid_prod), devolve o
 * produto de cada unidade com o preço dela: o item vendido na embalagem é recalculado pela embalagem, não pela unidade
 * padrão. Os produtos dos dois parâmetros vêm juntos (a unidade diz qual é qual).
 */
async function buscar(req, query = {}) {
	const filial = c.inteiro(query.empresa);
	const b = await base(req, filial, query.cliente);
	const codigos = [...new Set(c.texto(query.codigos).split(',').map((x) => c.inteiro(x)).filter((x) => x > 0))].slice(0, 500);
	const unids = [...new Set(c.texto(query.unidades).split(',').map((x) => c.inteiro(x)).filter((x) => x > 0))].slice(0, 500);
	if (codigos.length || unids.length) {
		const achados = codigos.map((codigo) => ({ codigo }));
		if (unids.length) {
			const l = await c.consultar(`SELECT PRODUTO, ITEM FROM ${c.PUB()}.unid_prod WHERE CODIGO IN (:unids) ORDER BY PRODUTO, ITEM`, { unids });
			achados.push(...l.map((u) => ({ codigo: Number(u.PRODUTO), unidadeItem: Number(u.ITEM) })));
		}
		return { produtos: await montar(b, filial, achados) };
	}
	const palavras = regras.palavras(query.busca);
	if (!palavras.length) return { produtos: [] };
	const r = {};
	const cond = palavras.map((p, i) => { r[`p${i}`] = `%${p}%`; return `(P.DESCRICAO LIKE :p${i} OR P.NUM_FABRICANTE LIKE :p${i})`; }).join(' AND ');
	const l = await c.consultar(`SELECT P.CODIGO FROM ${c.PUB()}.cad_prod P WHERE IFNULL(P.ATIVO, 'S') <> 'N' AND ${cond}
		ORDER BY P.DESCRICAO LIMIT ${LIMITE_BUSCA}`, r);
	return { produtos: await montar(b, filial, l.map((x) => ({ codigo: Number(x.CODIGO) }))) };
}

module.exports = { porCodigo, buscar, base, montar, unidades, balancaIntegrada, descricaoReferencia };
