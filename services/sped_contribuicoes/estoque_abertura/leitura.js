const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { ler, primeiro, filho, todos, valor } = require('../../vendas/impressao_faturamento/danfe/xml');
const ressarcimento = require('../../contabil/ressarcimento_st/leitura');
const { lerInventario } = require('../../sped_fiscal/blocoH');
const { n, texto } = require('./regras');

/*
 * Estoque de abertura da CBS (F150): leitura do inventário, das compras, do XML e da estrutura dos produtos (só SELECT).
 * As compras vêm do espelho fiscal e, sem ele, da nota lançada, como no ressarcimento de ST.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const { lotes } = ressarcimento;
const ANOS_PRIMEIRA_BUSCA = 2; // quase todo o estoque sai daqui; só o que faltar busca o histórico inteiro
const NIVEIS_ESTRUTURA = 10;

/** Inventário encerrado da empresa com a data final pedida (o de maior número, se houver mais de um) ou null. */
async function lerEstoque(filial, data) {
	const [achado] = await b.consultar(`SELECT CODIGO codigo FROM ${PRI}.inventarios WHERE FILIAL = :filial AND SITUACAO = 'E' AND DATA_FINAL = :data ORDER BY CODIGO DESC LIMIT 1`, { filial, data });
	const inventario = achado ? await lerInventario(filial, achado.codigo) : null;
	return inventario && { codigo: n(inventario.CODIGO), itens: inventario.itens.map((i) => ({ filial, produto: n(i.PRODUTO), quantidade: n(i.QUANTIDADE), custo: n(i.CUSTO_DIGIT) })) };
}

/** Map código → { tipo, ncm }. */
async function lerProdutos(codigos) {
	const mapa = new Map();
	for (const lote of lotes(codigos)) for (const p of await b.consultar(`SELECT P.CODIGO codigo, P.TIPO tipo, CF.NCM ncm FROM ${PUB}.cad_prod P LEFT JOIN ${PUB}.class_fiscal CF ON CF.CODIGO = P.CLASS_FISCAL WHERE P.CODIGO IN (:lote)`, { lote })) mapa.set(n(p.codigo), { tipo: n(p.tipo), ncm: texto(p.ncm) });
	return mapa;
}

const sqlCompras = (sufixo, extra) => `SELECT N.FILIAL filial, N.CODIGO id_nota, N.NUMERO_NF numero, N.CHAVE_NFE chave, DATE_FORMAT(N.DATA_SAIDA_ENTRADA, '%Y-%m-%d') data, N.CODIGO_CLI_FOR fornecedor, M.CODIGO id_mvto, M.ITEM item,
		M.PRODUTO produto, M.QUANTIDADE quantidade, M.CFOP cfop, M.CST_PIS cst_entrada, M.ALIQ_PIS aliquota_pis, M.ALIQ_COFINS aliquota_cofins, T.VALOR_PIS valor_pis, T.VALOR_COFINS valor_cofins, F.FIS_JUR pessoa, F.REGIME_TRIBUT regime_fornecedor
	FROM ${PRI}.mvto_produtos${sufixo} M
	JOIN ${PRI}.cad_nf${sufixo} N ON N.CODIGO = M.CHAVE_MVTO
	JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
	JOIN ${PRI}.transacoes TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
	LEFT JOIN ${PRI}.mvto_tributos${sufixo} T ON T.CHAVE_MVTO = M.CHAVE_MVTO AND T.ITEM = M.ITEM AND T.PROD_SERV = 'P'
	LEFT JOIN ${PUB}.cad_forn F ON F.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'F'
	WHERE M.PRODUTO IN (:produtos) AND M.TIPO = 'F' AND M.QUANTIDADE > 0 AND N.FILIAL IN (:filiais) AND N.DATA_SAIDA_ENTRADA BETWEEN :de AND :ate
		AND N.CANCELADA <> 'S' AND N.SITUACAO_NFE NOT IN ('C', 'D', 'R') AND IFNULL(N.ERRO_GRAV, '') <> 'S' AND N.NUMERO_NF > 0
		AND S.GERAR = 'S' AND TRIM(S.MODELO) IN ('1', '1A', '01', '55') AND TR.ENT_SAI = 'E' AND TR.TIPO = 'C' ${extra}`;

/** Compras dos produtos nas empresas do CNPJ, entre as datas, sem repetir o item. */
async function lerCompras(filiais, produtos, de, ate) {
	const mapa = new Map();
	for (const lote of lotes(produtos)) {
		const repl = { produtos: lote, filiais, de, ate };
		const espelho = await b.consultar(sqlCompras('_espelho', ''), repl);
		const notas = await b.consultar(sqlCompras('', `AND NOT EXISTS (SELECT 1 FROM ${PRI}.cad_nf_espelho E WHERE E.CODIGO = N.CODIGO)`), repl);
		for (const l of [...espelho, ...notas]) {
			if (mapa.has(n(l.id_mvto))) continue;
			const numeros = Object.fromEntries(['filial', 'id_nota', 'numero', 'fornecedor', 'id_mvto', 'item', 'produto', 'quantidade', 'aliquota_pis', 'aliquota_cofins', 'valor_pis', 'valor_cofins'].map((c) => [c, n(l[c])]));
			mapa.set(numeros.id_mvto, { ...l, ...numeros, fornecedor_simples: texto(l.regime_fornecedor) === 'S', devolvida: 0 });
		}
	}
	return [...mapa.values()];
}

/** Compras até a data: primeiro as dos últimos anos; depois, só para os produtos que `faltam(compras)` apontar, as anteriores. */
async function lerComprasDoEstoque(filiais, produtos, data, faltam) {
	const corte = `${Number(data.slice(0, 4)) - ANOS_PRIMEIRA_BUSCA}-12-31`;
	const recentes = await lerCompras(filiais, produtos, `${corte.slice(0, 4) * 1 + 1}-01-01`, data);
	const restantes = faltam(recentes);
	return restantes.length ? [...recentes, ...await lerCompras(filiais, restantes, '1900-01-01', corte)] : recentes;
}

/** PIS e COFINS de cada item do XML da NF-e. */
function gruposPis(xml) {
	const inf = primeiro(ler(xml), 'infNFe');
	const crt = String(valor(filho(inf, 'emit'), 'CRT') || '');
	return todos(inf, 'det').map((det, i) => {
		const prod = filho(det, 'prod');
		const pis = filho(filho(det, 'imposto'), 'PIS');
		const cofins = filho(filho(det, 'imposto'), 'COFINS');
		const [p, c] = [pis && pis.filhos[0], cofins && cofins.filhos[0]];
		return { item: Number(det.atributos.nItem) || i + 1, valor: n(valor(prod, 'vProd')), desconto: n(valor(prod, 'vDesc')), crt, cst_xml: String(valor(p, 'CST') || '').slice(0, 2), valor_pis: n(valor(p, 'vPIS')), aliquota_pis: n(valor(p, 'pPIS')), valor_cofins: n(valor(c, 'vCOFINS')), aliquota_cofins: n(valor(c, 'pCOFINS')) };
	});
}

/** Junta às compras o CST e o regime do emitente do XML; na importação, também o que foi pago, se a nota lançada não tiver. */
async function completarComXml(compras) {
	const xml = await ressarcimento.lerXml(compras, undefined, gruposPis);
	for (const c of compras) {
		const x = xml.get(c.id_mvto);
		if (!x) continue;
		Object.assign(c, { cst_xml: x.cst_xml, crt: x.crt });
		if (/^3/.test(texto(c.cfop)) && !(c.valor_pis > 0 && c.valor_cofins > 0)) Object.assign(c, { valor_pis: x.valor_pis, valor_cofins: x.valor_cofins, aliquota_pis: x.aliquota_pis, aliquota_cofins: x.aliquota_cofins });
	}
}

const lerDevolucoes = (filial, produtos, inicio, fim) => ressarcimento.lerDevolucoes(filial, 'S', produtos, inicio, fim);

/** Estrutura dos produtos, até o último nível: Map produto → [{ produto, quantidade }]. */
async function lerEstrutura(produtos) {
	const mapa = new Map();
	let nivel = [...new Set(produtos)];
	for (let i = 0; i < NIVEIS_ESTRUTURA && nivel.length; i += 1) {
		const linhas = [];
		for (const lote of lotes(nivel)) linhas.push(...await b.consultar(`SELECT PRODUTO pai, SUBPRODUTO filho, QUANTIDADE quantidade FROM ${PUB}.com_prod WHERE PRODUTO IN (:lote) AND SUBPRODUTO > 0 AND ORIGEM = 'ESTRUTURA'`, { lote }));
		for (const p of nivel) mapa.set(p, []);
		for (const l of linhas) mapa.get(n(l.pai)).push({ produto: n(l.filho), quantidade: n(l.quantidade) });
		nivel = [...new Set(linhas.map((l) => n(l.filho)))].filter((p) => !mapa.has(p));
	}
	return mapa;
}

module.exports = { PRI, PUB, lotes, lerEstoque, lerProdutos, lerComprasDoEstoque, gruposPis, completarComXml, lerDevolucoes, lerEstrutura };
