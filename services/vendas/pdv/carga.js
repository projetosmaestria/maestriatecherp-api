const precoVenda = require('../../precos/venda');
const c = require('../conferencia/comum');
const regras = require('./regras');
const produto = require('./produto');
const contingencia = require('./contingencia');

/*
 * Carga da venda offline do SAX PDV (etapa 7a): os produtos ativos que a estação guarda para vender sem conexão, com
 * todas as unidades, os códigos que a leitura aceita (embalagem, referência da grade, código do fabricante, original
 * ou outro código) e o preço de cada unidade para o cliente padrão da empresa (sem conexão a venda é sempre para o
 * consumidor). Em páginas por código (`apos`), para a estação baixar aos poucos e em segundo plano.
 *
 * Estação que emite NFC-e (etapa 7b): a primeira página traz `fiscal` (emitente, série, ambiente, endereços do QR Code e
 * responsável técnico, ou `disponivel: false` com o motivo) e cada produto traz `tributacao` (pronta para a NFC-e em
 * contingência) ou `tributacao: { erro }` (o produto só é vendido com conexão).
 */

const POR_PAGINA = 1000;
const POR_PAGINA_MAXIMO = 2000;

/**
 * GET /pdv/carga?empresa=&apos=&quantos= — { gerada_em, cliente, tabela, produtos: [...], proximo } (proximo = o `apos`
 * da página seguinte; null na última). Só para estação com a venda offline ligada (empresa e estação).
 */
async function carga(req, query = {}) {
	const filial = c.inteiro(query.empresa);
	const b = await produto.base(req, filial, null);
	const est = await require('./estacao').daMaquina(req, filial);
	if (!(b.emp.venda_offline && est && est.venda_offline)) {
		throw new regras.ErroPdv(422, 'offline_desligado', 'A venda offline não está ligada para esta empresa ou estação (Empresas > Parâmetros e F12 > Configurar estação).');
	}
	const apos = Math.max(0, c.inteiro(query.apos));
	const quantos = Math.min(POR_PAGINA_MAXIMO, c.inteiro(query.quantos) || POR_PAGINA);

	const cad = await c.consultar(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO, TRIM(NUM_FABRICANTE) NUM_FABRICANTE, TRIM(NUM_ORIGINAL) NUM_ORIGINAL,
			TRIM(OUTRO_COD) OUTRO_COD, CONTR_LOTE_SERIE, GARANTIA
		FROM ${c.PUB()}.cad_prod WHERE CODIGO > :apos AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT ${quantos}`, { apos });
	const codigos = cad.map((p) => Number(p.CODIGO));
	const base = { gerada_em: c.agoraSql(), cliente: b.cli ? b.cli.codigo : 0, tabela: b.tabela };
	// Na primeira página, o cabeçalho do cupom e a série da estação: o cupom da venda offline sai na estação
	if (!apos) {
		const serieCodigo = Number(est.serie_nao_fiscal && (est.serie_nao_fiscal.codigo || est.serie_nao_fiscal)) || 0;
		const s = serieCodigo ? await c.primeira(`SELECT CODIGO, TRIM(NOME) NOME, SERIE, TRIM(TIPO_IMPR) TIPO_IMPR FROM ${c.PRI()}.series WHERE CODIGO = :s`, { s: serieCodigo }) : null;
		base.emitente = await require('./consulta').emitenteDe(filial);
		base.serie = s ? { codigo: Number(s.CODIGO), nome: c.texto(s.NOME), numero: c.texto(s.SERIE), tipo_impressao: c.texto(s.TIPO_IMPR) || null } : null;
		if (est.documento === 'NFCE') base.fiscal = await contingencia.dadosFiscais(filial, est);
	}
	if (!codigos.length) return { ...base, produtos: [], proximo: null };

	const unids = await produto.unidades(codigos);
	const integrada = await produto.balancaIntegrada(filial, codigos);
	const barras = await c.consultar(`SELECT CODIGO, PRODUTO, ITEM, TRIM(CODIGO_BARRAS) CODIGO_BARRAS FROM ${c.PUB()}.unid_prod
		WHERE PRODUTO IN (:codigos) AND IFNULL(TRIM(CODIGO_BARRAS), '') <> ''`, { codigos });
	const barrasPorUnidade = new Map(barras.map((x) => [Number(x.CODIGO), x.CODIGO_BARRAS]));
	const referencias = await c.consultar(`SELECT LIG_COD_PRODUTO PRODUTO, TRIM(COD_BARRAS) COD_BARRAS, TRIM(REFERENCIA) REFERENCIA
		FROM ${c.PUB()}.cad_prod_referencia WHERE LIG_COD_PRODUTO IN (:codigos) AND IFNULL(TRIM(COD_BARRAS), '') <> ''`, { codigos });
	const refsPorProduto = new Map();
	for (const r of referencias) {
		const p = Number(r.PRODUTO);
		if (!refsPorProduto.has(p)) refsPorProduto.set(p, []);
		refsPorProduto.get(p).push(r);
	}

	// Preço de cada unidade (sem unidade: o preço do produto)
	const pedidos = [];
	for (const p of cad) {
		const l = unids.get(Number(p.CODIGO)) || [];
		if (!l.length) pedidos.push({ produto: Number(p.CODIGO), tabela: b.tabela });
		for (const u of l) pedidos.push({ produto: Number(p.CODIGO), tabela: b.tabela, itemUnid: Number(u.ITEM) });
	}
	const precos = await precoVenda.carregar({ filial, cliente: base.cliente, forma: b.forma, tabela: b.tabela, produtos: pedidos });
	const preco = (codigo, itemUnid) => {
		const r = precos.produto({ produto: codigo, tabela: b.tabela, itemUnid });
		return { valor_unitario: regras.r2(r.unitario), preco_minimo: regras.r2(r.minimo_unitario), sem_preco: !!r.sem_preco, desconto_maximo_perc: c.n(r.desconto_maximo_perc) };
	};

	// NFC-e em contingência: tributação pronta de cada produto (o cálculo da venda, para uma unidade)
	let tributacao = null;
	if (est.documento === 'NFCE') {
		const emp = await c.primeira(`SELECT REGIME_TRIBUT FROM ${c.PRI()}.empresas WHERE FILIAL = :f`, { f: filial });
		const param = await c.primeira(`SELECT DESCRICAO_PROD FROM ${c.PRI()}.param_nfe WHERE FILIAL = :f LIMIT 1`, { f: filial });
		const tr = await require('./contexto').transacao(filial, est.transacao && est.transacao.codigo);
		tributacao = tr
			? await contingencia.tributacaoDosProdutos({ filial, transacao: Number(tr.CODIGO), cliente: base.cliente, crt: require('../../fiscal/sysnf/nfe_payload').crtDaEmpresa(emp || {}), modeloDescricao: c.texto(param && param.DESCRICAO_PROD), cad })
			: new Map(codigos.map((p) => [p, { erro: 'Sem NFC-e em contingência: a empresa não tem transação de saída para o terminal de caixa.' }]));
	}

	const produtos = cad.map((p) => {
		const codigo = Number(p.CODIGO);
		const l = unids.get(codigo) || [];
		const padrao = l.find((u) => c.sim(u.PADR_SAI)) || l[0] || null;
		return {
			produto: codigo, descricao: c.texto(p.DESCRICAO), codigo_fabricante: c.texto(p.NUM_FABRICANTE),
			outros_codigos: [...new Set([c.texto(p.NUM_ORIGINAL), c.texto(p.OUTRO_COD)].filter(Boolean))],
			controla_lote: c.sim(p.CONTR_LOTE_SERIE), garantia: c.texto(p.GARANTIA), balanca_integrada: integrada.has(codigo),
			...(l.length ? {} : preco(codigo, undefined)),
			unidades: l.map((u) => ({
				id: Number(u.CODIGO), item: Number(u.ITEM), sigla: c.texto(u.SIGLA), fracionavel: c.sim(u.FRACIONAVEL), padrao: u === padrao,
				balanca: c.sim(u.BALANCA), codigo_barras: barrasPorUnidade.get(Number(u.CODIGO)) || '', ...preco(codigo, Number(u.ITEM)),
			})),
			referencias: (refsPorProduto.get(codigo) || []).map((r) => ({
				codigo_barras: r.COD_BARRAS, descricao: produto.descricaoReferencia(b.emp, p.DESCRICAO, r.REFERENCIA),
			})),
			...(tributacao ? { tributacao: tributacao.get(codigo) || { erro: 'Sem tributação para a contingência.' } } : {}),
		};
	});
	return { ...base, produtos, proximo: cad.length < quantos ? null : codigos[codigos.length - 1] };
}

module.exports = { carga, POR_PAGINA };
