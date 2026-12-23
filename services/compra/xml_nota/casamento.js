const { PRI, PUB, consultar, num, texto, maiuscula, casas } = require('./banco');

/*
 * Qual produto e qual unidade do cadastro é cada item do XML (decisões 10 e 11 de 22/12/2026). A ordem de busca é a do
 * desktop (u_produtosImportacaoXML.pas): código do fornecedor (for_prod), descrição gravada como código do fornecedor,
 * código de barras do produto ou de uma unidade dele e, por último, referência, outro código e código de barras iguais
 * ao código do fornecedor. Diferenças: mais de um produto nunca é escolhido sozinho, e o achado só pela última busca
 * precisa ser confirmado.
 */

const SINONIMOS = [
	['UN', 'UND', 'UNI', 'UNID', 'UNIDADE', 'UD'], ['PC', 'PCA', 'PÇ', 'PECA', 'PEÇA', 'PCS', 'PÇS'], ['CX', 'CXA', 'CAIXA'], ['KG', 'KGS', 'QUILO', 'KILO'],
	['M', 'MT', 'MTS', 'METRO', 'METROS'], ['M2', 'MT2', 'M²'], ['M3', 'MT3', 'M³'], ['L', 'LT', 'LTS', 'LITRO', 'LITROS'], ['PCT', 'PACOTE', 'PAC'],
	['TON', 'TN', 'T', 'TONELADA'], ['CJ', 'CONJ', 'CONJUNTO'], ['PAR', 'PR', 'PARES'], ['RL', 'ROLO'], ['FD', 'FARDO'], ['SC', 'SACO', 'SACA'], ['DZ', 'DUZIA', 'DÚZIA'], ['G', 'GR', 'GRAMA'],
];
const semPonto = (v) => maiuscula(v).replace(/\.$/, '');

/** Unidade da lista com a sigla do XML; sem a mesma sigla, a de sentido igual (UN = UND = UNID...). Pura. */
function unidadePelaSigla(unidades, sigla) {
	const s = semPonto(sigla);
	if (!s) return null;
	const igual = (unidades || []).filter((u) => semPonto(u.sigla) === s);
	if (igual.length) return igual[0];
	const grupo = SINONIMOS.find((g) => g.includes(s));
	const parecidas = grupo ? (unidades || []).filter((u) => grupo.includes(semPonto(u.sigla))) : [];
	return parecidas.length === 1 ? parecidas[0] : null;
}

/** Quantidade, unitário, unidade e lotes do item na medida que a transação importa (0 comercial, 1 tributável). Pura. */
function medida(item, tributavel = false) {
	const m = tributavel && item.tributavel.quantidade > 0 ? item.tributavel : item.comercial;
	const quantidade = casas(m.quantidade, 7);
	let unitario = casas(m.unitario, 7);
	// O total do item é o do XML: se quantidade × unitário não dá nele, vale o unitário tirado do total
	if (quantidade > 0 && casas(quantidade * unitario, 2) !== casas(item.total, 2)) unitario = casas(item.total / quantidade, 7);
	const fator = m === item.comercial || !(item.comercial.quantidade > 0) ? 1 : m.quantidade / item.comercial.quantidade;
	const lotes = new Map();
	for (const l of item.lotes) {
		const chave = l.lote.toUpperCase();
		const atual = lotes.get(chave);
		if (atual) atual.quantidade = casas(atual.quantidade + l.quantidade * fator, 7);
		else lotes.set(chave, { ...l, quantidade: casas(l.quantidade * fator, 7) });
	}
	return { unidade: m.unidade, quantidade, unitario, gtin: m.gtin, lotes: [...lotes.values()] };
}

const SITUACAO = { RELACIONADO: 'relacionado', ENCONTRADO: 'encontrado', CONFIRMAR: 'confirmar', AMBIGUO: 'ambiguo', NAO_ENCONTRADO: 'nao_encontrado' };

/**
 * Produto do item pelos índices já carregados. Pura.
 * @param {object} item item do XML; gtins = códigos de barras válidos dele
 * @param {object} indices Maps de texto maiúsculo → [códigos de produto]: proprio, fornecedor, barras, outros
 * @returns {{ situacao: string, origem: string, produtos: number[] }}
 */
function escolher(item, gtins, indices) {
	const codigo = maiuscula(item.codigo);
	const unicos = (listas) => [...new Set(listas.flat().filter(Boolean))];
	const buscas = [
		{ origem: 'codigo_proprio', certo: SITUACAO.RELACIONADO, achados: unicos([indices.proprio.get(codigo) || []]) },
		{ origem: 'codigo_fornecedor', certo: SITUACAO.RELACIONADO, achados: unicos([indices.fornecedor.get(codigo) || []]) },
		{ origem: 'descricao_fornecedor', certo: SITUACAO.RELACIONADO, achados: unicos([indices.fornecedor.get(maiuscula(item.descricao)) || []]) },
		{ origem: 'codigo_barras', certo: SITUACAO.ENCONTRADO, achados: unicos(gtins.map((g) => indices.barras.get(g) || [])) },
		{ origem: 'outros_codigos', certo: SITUACAO.CONFIRMAR, achados: unicos([indices.outros.get(codigo) || []]) },
	];
	const achada = buscas.find((b) => b.achados.length);
	if (!achada) return { situacao: SITUACAO.NAO_ENCONTRADO, origem: '', produtos: [] };
	return { situacao: achada.achados.length > 1 ? SITUACAO.AMBIGUO : achada.certo, origem: achada.origem, produtos: achada.achados };
}

const indexar = (linhas, chave) => {
	const mapa = new Map();
	for (const l of linhas) {
		const k = maiuscula(l[chave]);
		if (!k) continue;
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push(num(l.PRODUTO));
	}
	return mapa;
};

/** Índices de busca dos itens do XML numa leitura só. propria = a nota é da própria empresa (o código é o do SAX). */
async function carregarIndices(itens, { fornecedor, propria = false }) {
	const codigos = [...new Set(itens.map((i) => i.codigo).filter(Boolean))];
	const gtins = [...new Set(itens.flatMap((i) => [i.comercial.gtin, i.tributavel.gtin]).filter(Boolean))];
	const vazio = Promise.resolve([]);
	const numericos = codigos.filter((c) => /^\d{1,9}$/.test(c)).map(Number);
	const [proprios, vinculos, barras, unidades, outros] = await Promise.all([
		propria && numericos.length ? consultar(`SELECT CODIGO PRODUTO, CODIGO K FROM ${PUB()}.cad_prod WHERE CODIGO IN (:l)`, { l: numericos }) : vazio,
		fornecedor ? consultar(`SELECT fp.PRODUTO, TRIM(fp.COD_PROD) K FROM ${PRI()}.for_prod fp JOIN ${PUB()}.cad_prod p ON p.CODIGO = fp.PRODUTO
			WHERE fp.FORNECEDOR = :fornecedor AND fp.COD_PROD IN (:l)`, { fornecedor, l: [...codigos, ...itens.map((i) => i.descricao).filter(Boolean)] }) : vazio,
		gtins.length ? consultar(`SELECT CODIGO PRODUTO, TRIM(NUM_FABRICANTE) K FROM ${PUB()}.cad_prod WHERE NUM_FABRICANTE IN (:l)`, { l: gtins }) : vazio,
		gtins.length ? consultar(`SELECT PRODUTO, CODIGO UNIDADE, TRIM(CODIGO_BARRAS) K FROM ${PUB()}.unid_prod WHERE CODIGO_BARRAS IN (:l)`, { l: gtins }) : vazio,
		codigos.length ? consultar(`SELECT CODIGO PRODUTO, TRIM(NUM_ORIGINAL) A, TRIM(OUTRO_COD) B, TRIM(NUM_FABRICANTE) C FROM ${PUB()}.cad_prod
			WHERE NUM_ORIGINAL IN (:l) OR OUTRO_COD IN (:l) OR NUM_FABRICANTE IN (:l)`, { l: codigos }) : vazio,
	]);
	const mapaOutros = indexar(outros.flatMap((o) => [...new Set([o.A, o.B, o.C].map(maiuscula))].map((K) => ({ PRODUTO: o.PRODUTO, K }))), 'K');
	return {
		proprio: indexar(proprios, 'K'), fornecedor: indexar(vinculos, 'K'), barras: indexar([...barras, ...unidades], 'K'), outros: mapaOutros,
		// unidade cujo código de barras está no XML: "produto:gtin" → código da unidade
		unidades: new Map(unidades.map((u) => [`${num(u.PRODUTO)}:${maiuscula(u.K)}`, num(u.UNIDADE)])),
	};
}

/** Produtos para a conferência, por código. */
async function lerProdutos(codigos, transaction = null) {
	const lista = [...new Set(codigos.map(num).filter(Boolean))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT p.CODIGO, TRIM(p.DESCRICAO) DESCRICAO, p.TIPO, p.GRADE, p.ATIVO, p.CLASS_FISCAL, TRIM(cf.NCM) NCM, TRIM(p.ORIGEM) ORIGEM,
			UPPER(p.CONTR_LOTE_SERIE) CONTR_LOTE_SERIE, TRIM(p.NUM_FABRICANTE) NUM_FABRICANTE, TRIM(p.NUM_ORIGINAL) NUM_ORIGINAL
		FROM ${PUB()}.cad_prod p LEFT JOIN ${PUB()}.class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL WHERE p.CODIGO IN (:lista)`, { lista }, transaction);
	return new Map(linhas.map((p) => [num(p.CODIGO), {
		codigo: num(p.CODIGO), descricao: texto(p.DESCRICAO), tipo: num(p.TIPO), grade: num(p.GRADE), ativo: maiuscula(p.ATIVO) !== 'N', class_fiscal: num(p.CLASS_FISCAL), ncm: texto(p.NCM),
		origem: texto(p.ORIGEM), controla_lote: p.CONTR_LOTE_SERIE === 'S', codigo_barras: texto(p.NUM_FABRICANTE), referencia: texto(p.NUM_ORIGINAL),
	}]));
}

module.exports = { SITUACAO, unidadePelaSigla, medida, escolher, carregarIndices, lerProdutos };
