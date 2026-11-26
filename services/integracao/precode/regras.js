const { ErroBaixa } = require('../../financeiro/baixa/banco');

/*
 * Regras puras da Integração Precode: URL e mensagens de erro da API, o SKU do produto conforme a empresa, a leitura
 * do produto/grade da Precode, vínculos (transportadora e meio de pagamento) e o CSV da exportação.
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim();
const numero = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** URL da versão 3 da API (getDefaultURLV3: troca /v1 por /v3). */
const urlV3 = (url) => texto(url).replace(/\/v1(?=\/|$)/g, '/v3');

/** Junta a URL da empresa com o caminho, sem barra dobrada. */
const juntarUrl = (base, caminho) => `${texto(base).replace(/\/+$/, '')}/${String(caminho).replace(/^\/+/, '')}`;

/** Mensagem de erro da Precode ({ codigoErro, mensagem } ou "memsagem", como o desktop trata). */
function mensagemErro(status, corpo) {
	let j = corpo;
	if (typeof corpo === 'string') { try { j = JSON.parse(corpo); } catch (e) { j = null; } }
	if (j && typeof j === 'object' && (j.codigoErro || j.mensagem || j.memsagem)) {
		return [texto(j.codigoErro), texto(j.mensagem || j.memsagem)].filter(Boolean).join(' - ');
	}
	const t = typeof corpo === 'string' ? corpo.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
	return t || `a Precode respondeu ${status}`;
}

/** SKU do produto na Precode conforme VINCULO_PRODUTO_SKU_PRECODE (getSKUProduto). */
function skuDoProduto(produto, vinculo) {
	if (vinculo === 'IDENTIFICACAO_1') return texto(produto.num_original);
	if (vinculo === 'IDENTIFICACAO_2') return texto(produto.outro_cod);
	return String(Number(produto.codigo) || '');
}

/** Coluna do cadastro onde vai o SKU importado (IMPORTAR_CODIGO_PRECODE / VINCULO_PRODUTO_SKU_PRECODE). */
const colunaSku = (vinculo) => (vinculo === 'IDENTIFICACAO_2' ? 'outro_cod' : 'num_original');

/** Código de comparação do produto da lista da Precode: SKU ou IdReferencia (CODIGO_PRODUTO_PRECODE). */
const codigoDaLista = (item, campo) => (campo === 'IDREFERENCIA' ? texto(item.referencia) : texto(item.sku));

/** NCM com 8 dígitos no formato do cadastro (0000.00.00); vazio se não tiver 8 dígitos. */
function formatarNcm(v) {
	const d = texto(v).replace(/\D/g, '');
	return d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : '';
}

/** Produto/grade da consulta v3 da Precode (getProdutoGradePrecode). */
function lerProdutoGrade(json) {
	const p = (json && json.produto) || null;
	if (!p || typeof p !== 'object') return null;
	const atributos = (Array.isArray(p.atributos) ? p.atributos : []).map((a) => ({
		sku: texto(a.sku), ean: texto(a.ean), ref: texto(a.ref),
		tipo_x: texto(a.tipogradex), nome_x: texto(a.nomegradex), tipo_y: texto(a.tipogradey), nome_y: texto(a.nomegradey),
		status: texto(a.status),
		fotos: [texto(a.fotoprincipal), ...(Array.isArray(a.fotosadicional) ? a.fotosadicional.map((f) => texto(f && f.foto)) : [])].filter(Boolean),
	}));
	return {
		codigo_agrupador: texto(p.codigoAgrupador), titulo: texto(p.titulo), titulo_curto: texto(p.tituloCurto), descricao: texto(p.descricao),
		codigo_fornecedor: numero(p.codigoFornecedor), peso: numero(p.peso), cubagem: numero(p.cubagem), volumes: numero(p.volumes),
		modelo: texto(p.modelo), marca: texto(p.marca), preco_avista: numero(p.precoAvista), preco_site: numero(p.precoSite), preco_custo: numero(p.precoCusto),
		garantia: numero(p.garantia), ncm: formatarNcm(p.NCM), altura: numero(p.altura_cm), largura: numero(p.largura_cm), profundidade: numero(p.profundidade_cm),
		categoria: texto(p.categoria), subcategoria: texto(p.subCategoria), categoria_final: texto(p.categoriaFinal),
		referencia_fabrica: texto(p.codigoReferenciaFabrica), atributos,
	};
}

/**
 * Produto simples ou grade (sbConsultarClick): sem atributos, ou um só sem nome de grade X/Y, é produto (o EAN do
 * atributo, quando há, vira o código agrupador); senão é grade.
 */
function classificar(p) {
	if (!p.atributos.length) return { tipo: 'produto', codigo_barras: p.codigo_agrupador };
	if (p.atributos.length === 1 && !p.atributos[0].nome_x && !p.atributos[0].nome_y) {
		return { tipo: 'produto', codigo_barras: p.atributos[0].ean || p.codigo_agrupador };
	}
	return { tipo: 'grade', codigo_barras: '' };
}

/** Preço de venda: o do site ou, sem ele, o à vista (TimerNovoPrecode). */
const precoVenda = (p) => (p.preco_site > 0 ? p.preco_site : p.preco_avista);

/** Eixos da grade (tipos de grade X e Y, na ordem) e as combinações de cada atributo. */
function eixosDaGrade(p) {
	const eixos = [];
	for (const a of p.atributos) {
		if (a.tipo_x && a.nome_x && !eixos.includes(a.tipo_x)) eixos.push(a.tipo_x);
		if (a.tipo_y && a.nome_y && !eixos.includes(a.tipo_y)) eixos.push(a.tipo_y);
	}
	return eixos;
}

/** Vínculos enviados pela tela: códigos válidos, sem o mesmo item do SAX em dois códigos da Precode. */
function lerVinculos(lista, { campoPrecode, campoSax, nomeSax }) {
	const vinculos = (Array.isArray(lista) ? lista : []).map((v) => ({ precode: texto(v && v[campoPrecode]), sax: Number(v && v[campoSax]) || 0 }))
		.filter((v) => v.precode);
	const usados = new Map();
	for (const v of vinculos) {
		if (!v.sax) continue;
		if (usados.has(v.sax)) throw new ErroBaixa(422, `${nomeSax} ${v.sax} está vinculado(a) a dois códigos da Precode (${usados.get(v.sax)} e ${v.precode}).`);
		usados.set(v.sax, v.precode);
	}
	return vinculos;
}

/** Tira o HTML dos textos longos da exportação (removeTags do desktop) e as quebras de linha. */
function semTags(v) {
	return texto(v).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;?/gi, ' ').replace(/&#233;?/g, 'é')
		.replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}


/** Filtros da exportação de produtos (os do desktop). */
function filtrosExportacao(q = {}) {
	const n = (v) => Math.max(Number(v) || 0, 0);
	const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(texto(v)) ? texto(v) : '');
	const f = {
		grupo: n(q.grupo), subgrupo: n(q.subgrupo), marca: n(q.marca), categoria: n(q.categoria), grade: n(q.grade),
		ativos: q.ativos === 'S' || q.ativos === true, destacados: q.destacados === 'S' || q.destacados === true,
		de: data(q.de), ate: data(q.ate),
	};
	if (f.de && f.ate && f.de > f.ate) throw new ErroBaixa(422, 'A data inicial do recadastro é maior que a final.');
	if (f.subgrupo && !f.grupo) throw new ErroBaixa(422, 'Escolha o grupo do subgrupo.');
	return f;
}

module.exports = {
	texto, numero, urlV3, juntarUrl, mensagemErro, skuDoProduto, colunaSku, codigoDaLista, formatarNcm, lerProdutoGrade, classificar,
	precoVenda, eixosDaGrade, lerVinculos, semTags, filtrosExportacao,
};
