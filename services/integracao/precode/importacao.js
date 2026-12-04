const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const { URLS, FOTOS } = require('./tabelas');
const empresas = require('./empresas');
const servicoPrecos = require('../../precos');
const fotos = require('../../../controllers/compra/produto_fotos');

/*
 * Importar Produtos/Grades Precode (uFrmImportarProdutoPrecode do desktop): consulta o produto na Precode (v3, pelo SKU
 * ou pelo código agrupador) e cadastra no SAX o produto simples ou a grade com as variações, como o desktop fazia ao
 * abrir o cadastro de produto/grade já preenchido (CreatePrecode).
 *
 * O cadastro é feito pelas próprias rotas de produto (POST /produto, 009.02) e de grade (POST /grade, 300.02), com as
 * mesmas validações, confirmações e histórico. Antes, como o desktop, são achados ou cadastrados marca, categoria,
 * grupo (subcategoria da Precode), subgrupo (categoria final) e os valores das características de grade. Depois:
 * SKU e referência de cada variação, o código agrupador da grade, os vínculos Precode das empresas com o mesmo token
 * (grade_precode_filial, produto_precode_filial, produto_precode_ids), o custo médio e as fotos.
 *
 * Diferenças do desktop (erros corrigidos):
 * - A grade nasce só com as combinações que existem na Precode (o desktop gerava todas as combinações dos valores
 *   marcados e deixava as que não existem sem SKU).
 * - Característica de grade da Precode que não existe no SAX é avisada antes (o desktop seguia sem ela e a grade ficava
 *   errada); NCM que não existe também (o desktop gravava a classificação fiscal 1).
 * - SKU já cadastrado no SAX é avisado antes (o desktop cadastrava de novo).
 */

const fmt = (modelo, valor) => modelo.replace('%s', encodeURIComponent(valor));
const cima = (v) => regras.texto(v).toUpperCase();

async function primeiro(sql, repl, tr) { const [r] = await b.consultar(sql, repl, tr); return r || null; }

/** Códigos já cadastrados das descrições da Precode (sem gravar nada): o que será criado fica com 0. */
async function mapear(p, eixos, tr = null) {
	const PUB = b.PUB();
	const marca = p.marca ? await primeiro(`SELECT CODIGO c FROM ${PUB}.cad_pmar WHERE UPPER(TRIM(DESCRICAO)) = :n ORDER BY CODIGO LIMIT 1`, { n: cima(p.marca) }, tr) : null;
	const categoria = p.categoria ? await primeiro(`SELECT CODIGO c FROM ${PUB}.cad_categ WHERE UPPER(TRIM(DESCRICAO)) = :n ORDER BY CODIGO LIMIT 1`, { n: cima(p.categoria) }, tr) : null;
	const grupo = p.subcategoria ? await primeiro(`SELECT CODIGO c FROM ${PUB}.cad_pgru WHERE UPPER(TRIM(NOME)) = :n ORDER BY CODIGO LIMIT 1`, { n: cima(p.subcategoria) }, tr) : null;
	const subgrupo = grupo && p.categoria_final ? await primeiro(`SELECT CODIGO c FROM ${PUB}.subgrupos WHERE COD_GRUPO = :g AND UPPER(TRIM(DESCRICAO)) = :n LIMIT 1`, { g: grupo.c, n: cima(p.categoria_final) }, tr) : null;
	const ncm = p.ncm ? await primeiro(`SELECT CODIGO c FROM ${PUB}.class_fiscal WHERE NCM = :n ORDER BY EX = '00' DESC, CODIGO LIMIT 1`, { n: p.ncm }, tr) : null;
	const caracs = [];
	for (const tipo of eixos) {
		const c = await primeiro(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${PUB}.carac_grade WHERE UPPER(TRIM(DESCRICAO)) = :n ORDER BY CODIGO LIMIT 1`, { n: cima(tipo) }, tr);
		caracs.push({ tipo, codigo: c ? Number(c.c) : 0, descricao: c ? c.d : tipo });
	}
	const cod = (x) => (x ? Number(x.c) : 0);
	return { marca: cod(marca), categoria: cod(categoria), grupo: cod(grupo), subgrupo: cod(subgrupo), ncm: cod(ncm), caracs };
}

/** Produtos do SAX que já têm o SKU (vínculo da empresa ou produto_precode_ids). */
async function skusCadastrados(empresa, skus, tr = null) {
	const l = [...new Set(skus.filter(Boolean))];
	if (!l.length) return new Map();
	const coluna = { IDENTIFICACAO_1: 'NUM_ORIGINAL', IDENTIFICACAO_2: 'OUTRO_COD' }[empresa.importar_codigo] || 'NUM_ORIGINAL';
	const achados = [
		...await b.consultar(`SELECT PRECODE_ID s, PRODUTO_ID p FROM ${b.PUB()}.produto_precode_ids WHERE EMPRESA_ID = :e AND PRECODE_ID IN (:l)`, { e: empresa.filial, l }, tr),
		...await b.consultar(`SELECT ${coluna} s, CODIGO p FROM ${b.PUB()}.cad_prod WHERE ${coluna} IN (:l)`, { l }, tr),
	];
	const m = new Map();
	for (const x of achados) if (!m.has(cima(x.s))) m.set(cima(x.s), Number(x.p));
	return m;
}

/**
 * Consulta na Precode e prévia do que será cadastrado. tipoBusca: 'sku' (produto/grade pelo SKU) ou 'agrupador'.
 * empresa precisa ter IMPORTAR_PRODUTO_GRADE_PRECODE = 'S' (só essas aparecem no desktop).
 */
async function consultar(filial, codigo, tipoBusca, ctx, api, tr = null) {
	const empresa = await empresas.empresa(filial, ctx, tr);
	if (empresa.importar_produto_grade !== 'S') throw new ErroBaixa(409, `A empresa ${empresa.filial} não está configurada para importar produtos e grades da Precode (parâmetro "Importar produtos/grades" da empresa).`);
	const busca = regras.texto(codigo);
	if (!busca) throw new ErroBaixa(422, 'Informe o código/SKU.');
	const json = await api.get(empresa, fmt(tipoBusca === 'agrupador' ? URLS.consultaAgrupador : URLS.consultaSku, busca), { v3: true }).catch((e) => {
		if (e.status === 404) throw new ErroBaixa(404, `O código/SKU ${busca} não foi encontrado na Precode.`);
		throw e;
	});
	const p = regras.lerProdutoGrade(json);
	if (!p || !p.codigo_agrupador) throw new ErroBaixa(404, `O código/SKU ${busca} não foi encontrado na Precode.`);
	const classe = regras.classificar(p);
	const eixos = classe.tipo === 'grade' ? regras.eixosDaGrade(p) : [];
	const mapa = await mapear(p, eixos, tr);
	const problemas = [];
	const avisos = [];
	if (!p.titulo) problemas.push('A Precode não informou o título do produto.');
	if (!p.ncm) problemas.push(`A Precode não informou um NCM válido (${regras.texto(json.produto && json.produto.NCM) || 'vazio'}).`);
	else if (!mapa.ncm) problemas.push(`O NCM ${p.ncm} não está cadastrado no MaestriaTech: cadastre-o (Tributações > NCM) e consulte de novo.`);
	if (!p.subcategoria) problemas.push('A Precode não informou a subcategoria, que vira o grupo do produto no SAX.');
	mapa.caracs.filter((c) => !c.codigo).forEach((c) => problemas.push(`A característica de grade "${c.tipo}" não existe no MaestriaTech: cadastre-a (Produtos > Características de grade) e consulte de novo.`));
	if (classe.tipo === 'grade' && p.atributos.some((a) => !a.nome_x && !a.nome_y)) problemas.push('Há variações sem valor de grade na Precode.');

	const skuProduto = classe.tipo === 'produto' ? (p.atributos[0] && p.atributos[0].sku) || p.codigo_agrupador : '';
	const skus = classe.tipo === 'produto' ? [skuProduto] : p.atributos.map((a) => a.sku);
	const ja = await skusCadastrados(empresa, skus, tr);
	const variacoes = classe.tipo === 'grade' ? p.atributos.map((a) => ({
		sku: a.sku, ean: a.ean, referencia: a.ref || p.referencia_fabrica, ativo: a.status === 'A' || !a.status,
		valores: mapa.caracs.reduce((o, c) => { o[c.tipo] = a.tipo_x === c.tipo ? a.nome_x : a.tipo_y === c.tipo ? a.nome_y : ''; return o; }, {}),
		fotos: a.fotos.length, produto_existente: ja.get(cima(a.sku)) || 0,
	})) : [];
	const existentes = classe.tipo === 'produto' ? (ja.get(cima(skuProduto)) ? [ja.get(cima(skuProduto))] : []) : variacoes.filter((v) => v.produto_existente).map((v) => v.produto_existente);
	if (existentes.length) problemas.push(`Já cadastrado no MaestriaTech: produto(s) ${[...new Set(existentes)].slice(0, 10).join(', ')} com o mesmo SKU.`);
	if (p.atributos.length > 1 && classe.tipo === 'grade' && new Set(variacoes.map((v) => mapa.caracs.map((c) => cima(v.valores[c.tipo])).join('|'))).size !== variacoes.length) {
		problemas.push('A Precode tem variações com os mesmos valores de grade.');
	}
	const novos = [!mapa.marca && p.marca && `marca ${p.marca}`, !mapa.categoria && p.categoria && `categoria ${p.categoria}`,
		!mapa.grupo && p.subcategoria && `grupo ${p.subcategoria}`, !mapa.subgrupo && p.categoria_final && `subgrupo ${p.categoria_final}`].filter(Boolean);
	if (novos.length) avisos.push(`Serão cadastrados: ${novos.join(', ')}.`);
	if (!(p.preco_site > 0 || p.preco_avista > 0)) avisos.push('A Precode não informou preço de venda: o produto fica sem preço.');
	return {
		empresa: empresas.paraTela(empresa), tipo: classe.tipo, busca, codigo_barras: classe.codigo_barras, sku: skuProduto,
		precode: { ...p, atributos: p.atributos.map((a) => ({ ...a, fotos: a.fotos.length })) }, preco_venda: regras.precoVenda(p),
		mapeamento: { ...mapa, eixos }, variacoes, problemas, avisos, pode_importar: problemas.length === 0,
		interno: { empresa, p, classe, mapa, eixos, skuProduto },
	};
}

/** Acha ou cadastra marca, categoria, grupo, subgrupo e os valores das características (como o desktop). */
async function prepararCadastros(previa, tr) {
	const PUB = b.PUB();
	const { p, mapa } = previa.interno;
	const hoje = b.agora().data;
	const n50 = (v) => regras.texto(v).toUpperCase().slice(0, 50);
	const ids = { ...mapa };
	if (p.marca && !ids.marca) ids.marca = await b.inserir(`INSERT INTO ${PUB}.cad_pmar (DESCRICAO, DATA_CADASTRO, ATIVO) VALUES (:d, :h, 'S')`, { d: n50(p.marca), h: hoje }, tr);
	if (p.categoria && !ids.categoria) ids.categoria = await b.inserir(`INSERT INTO ${PUB}.cad_categ (DESCRICAO, DATA_CADASTRO, ATIVO) VALUES (:d, :h, 'S')`, { d: n50(p.categoria), h: hoje }, tr);
	if (!ids.grupo) ids.grupo = await b.inserir(`INSERT INTO ${PUB}.cad_pgru (NOME, NOME_REDUZIDO, DATA_CADASTRO, ATIVO) VALUES (:d, :d, :h, 'S')`, { d: n50(p.subcategoria), h: hoje }, tr);
	if (p.categoria_final && !ids.subgrupo) {
		const [r] = await b.consultar(`SELECT COALESCE(MAX(CODIGO), 0) + 1 n FROM ${PUB}.subgrupos WHERE COD_GRUPO = :g FOR UPDATE`, { g: ids.grupo }, tr);
		ids.subgrupo = Number(r.n) || 1;
		await b.inserir(`INSERT INTO ${PUB}.subgrupos (CODIGO, COD_GRUPO, DESCRICAO, DESCRICAO_REDUZIDA, DATA_CADASTRO, ATIVO) VALUES (:c, :g, :d, :d, :h, 'S')`,
			{ c: ids.subgrupo, g: ids.grupo, d: n50(p.categoria_final), h: hoje }, tr);
	}
	for (const c of mapa.caracs) {
		const valores = [...new Set(previa.variacoes.map((v) => regras.texto(v.valores[c.tipo])).filter(Boolean))];
		for (const valor of valores) {
			const existe = await primeiro(`SELECT CODIGO c FROM ${PUB}.itens_carac WHERE CARAC = :c AND UPPER(TRIM(VALOR)) = :v LIMIT 1`, { c: c.codigo, v: cima(valor) }, tr);
			if (existe) continue;
			const [r] = await b.consultar(`SELECT COALESCE(MAX(ITEM), 0) + 1 n FROM ${PUB}.itens_carac WHERE CARAC = :c FOR UPDATE`, { c: c.codigo }, tr);
			await b.inserir(`INSERT INTO ${PUB}.itens_carac (CARAC, ITEM, VALOR) VALUES (:c, :i, :v)`, { c: c.codigo, i: Number(r.n) || 1, v: valor.slice(0, 50) }, tr);
		}
	}
	return ids;
}

/** Unidade inicial (UND ou UN, fator 1, entrada e saída), a do cadastro de grade novo. */
async function unidadeInicial() {
	const [u] = await b.consultar(`SELECT CODIGO codunid FROM ${b.PUB()}.cad_unid WHERE TRIM(SIGLA) IN ('UND', 'UN') ORDER BY TRIM(SIGLA) = 'UND' DESC LIMIT 1`);
	if (!u) throw new ErroBaixa(422, 'Cadastre a unidade de medida UN (ou UND) para importar produtos da Precode.');
	return [{ codunid: Number(u.codunid), fracionavel: 'S', fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S' }];
}

/** Preço de venda em todas as tabelas ativas (TimerNovoPrecode marcava todas). */
async function precosDasTabelas(preco) {
	if (!(preco > 0)) return [];
	const tabelas = await b.consultar(`SELECT CODIGO c FROM ${b.PUB()}.tab_precos WHERE ATIVO = 'S'`);
	return tabelas.map((t) => ({ tabela: Number(t.c), preco }));
}

/** Características técnicas de medida configuradas na empresa (largura, altura, comprimento e cubagem). */
function medidas(empresa, p) {
	const c = empresa.caracteristicas;
	return [[c.largura, p.largura], [c.altura, p.altura], [c.comprimento, p.profundidade], [c.cubagem, p.cubagem]]
		.filter(([carac, valor]) => carac > 0 && valor > 0).map(([carac, valor]) => ({ carac, valor: String(valor) }));
}

/** Corpo das rotas de produto/grade montado com os dados da Precode (o que o desktop preenchia no cadastro). */
async function montarCorpo(previa, ids, extras = {}) {
	const { p, classe, empresa, skuProduto } = previa.interno;
	const comum = {
		descricao: p.titulo.slice(0, 150), descr_reduz: (p.titulo_curto || p.titulo).slice(0, 60), tipo: 8, ativo: 'S',
		grupo: ids.grupo, subgrupo: ids.subgrupo || 0, marca: ids.marca || 0, categoria: ids.categoria || 0, class_fiscal: ids.ncm,
		peso: p.peso, volumes: p.volumes, garantia: p.garantia, informacao_html: p.descricao,
		unidades: await unidadeInicial(), precos: await precosDasTabelas(regras.precoVenda(p)), ...extras,
	};
	if (classe.tipo === 'produto') {
		const sku = regras.colunaSku(empresa.importar_codigo);
		return { ...comum, descricao_ecommerce: p.descricao, num_fabricante: classe.codigo_barras, [sku]: skuProduto };
	}
	return {
		...comum, descricao_ecommerce: p.titulo, caracteristicas_tecnicas: medidas(empresa, p), eixos: previa.mapeamento.caracs.map((c) => c.codigo),
		variacoes: previa.variacoes.map((v) => ({ valores: Object.fromEntries(previa.mapeamento.caracs.map((c) => [c.codigo, v.valores[c.tipo]])), num_fabricante: v.ean, ativo: v.ativo ? 'S' : 'N' })),
	};
}

/** Chama a rota de cadastro (produto ou grade) com o corpo montado, como se a tela tivesse enviado. */
function chamarRota(handler, req, body) {
	return new Promise((resolve) => {
		const r = Object.create(req);
		r.body = body;
		r.params = {};
		r.query = {};
		const res = {
			statusCode: 200,
			status(c) { this.statusCode = c; return this; },
			json(d) { resolve({ status: this.statusCode, dados: d }); return this; },
			send(d) { resolve({ status: this.statusCode, dados: d }); return this; },
		};
		Promise.resolve(handler(r, res)).catch((e) => resolve({ status: 500, dados: { message: e.message } }));
	});
}

/** Empresas com o mesmo token Precode da empresa (o desktop grava os vínculos em todas). */
async function empresasDoToken(filial, tr) {
	const r = await b.consultar(`SELECT FILIAL f FROM ${b.PRI()}.empresas WHERE TOKEN_INTEGRACAO_PRECODE = (SELECT TOKEN_INTEGRACAO_PRECODE FROM ${b.PRI()}.empresas WHERE FILIAL = :e)
		AND IFNULL(TOKEN_INTEGRACAO_PRECODE, '') <> ''`, { e: filial }, tr);
	return r.length ? r.map((x) => Number(x.f)) : [filial];
}

async function vincularProduto(produto, sku, filiais, tr) {
	for (const e of filiais) {
		const f = await primeiro(`SELECT ID id FROM ${b.PUB()}.produto_precode_filial WHERE PRODUTO_ID = :p AND EMPRESA_ID = :e LIMIT 1`, { p: produto, e }, tr);
		if (f) await b.executar(`UPDATE ${b.PUB()}.produto_precode_filial SET INTEGRAR_PRECODE = 'S', PRECODE_ATIVO = 'S' WHERE ID = :id`, f, tr);
		else await b.inserir(`INSERT INTO ${b.PUB()}.produto_precode_filial (PRODUTO_ID, EMPRESA_ID, INTEGRAR_PRECODE, PRECODE_ATIVO) VALUES (:p, :e, 'S', 'S')`, { p: produto, e }, tr);
		if (sku && !await primeiro(`SELECT ID id FROM ${b.PUB()}.produto_precode_ids WHERE PRODUTO_ID = :p AND EMPRESA_ID = :e AND PRECODE_ID = :s LIMIT 1`, { p: produto, e, s: sku }, tr)) {
			await b.inserir(`INSERT INTO ${b.PUB()}.produto_precode_ids (PRODUTO_ID, EMPRESA_ID, PRECODE_ID) VALUES (:p, :e, :s)`, { p: produto, e, s: sku.slice(0, 20) }, tr);
		}
	}
}

/** Custo médio da Precode no produto, mantendo os preços informados (serviço único de preços). */
async function gravarCusto(produto, custo, preco, usuario, tr) {
	if (!(custo > 0)) return;
	const tabelas = await precosDasTabelas(preco);
	await servicoPrecos.atualizarCustoEPrecos({ produto, novoCusto: custo, precosManuais: Object.fromEntries(tabelas.map((t) => [t.tabela, t.preco])) },
		{ transaction: tr, usuario, origem: 'P' });
}

/** Produtos da grade criada, ligados a cada variação pela combinação de valores. */
async function produtosDaGrade(grade, previa, tr) {
	const linhas = await b.consultar(`SELECT p.CODIGO produto, ig.CARAC carac, TRIM(ig.VALOR) valor FROM ${b.PUB()}.cad_prod p
		JOIN ${b.PUB()}.itens_grade ig ON ig.PRODUTO = p.CODIGO WHERE p.GRADE = :g`, { g: grade }, tr);
	const porProduto = new Map();
	for (const l of linhas) {
		if (!porProduto.has(l.produto)) porProduto.set(l.produto, {});
		porProduto.get(l.produto)[l.carac] = cima(l.valor);
	}
	return previa.variacoes.map((v) => {
		const alvo = previa.mapeamento.caracs.map((c) => cima(v.valores[c.tipo]));
		const achado = [...porProduto.entries()].find(([, vals]) => previa.mapeamento.caracs.every((c, i) => vals[c.codigo] === alvo[i]));
		return { ...v, produto: achado ? Number(achado[0]) : 0 };
	});
}

/** Baixa e grava as fotos (até FOTOS.maximo por produto); foto que não baixa é pulada, como no desktop. */
async function importarFotos(produto, urls, api) {
	let gravadas = 0; let puladas = 0;
	const cfg = await fotos.configuracao();
	for (const url of urls.slice(0, FOTOS.maximo)) {
		const buffer = await api.baixar(url);
		const mime = buffer ? fotos.tipoImagem(buffer) : null;
		if (!mime || !fotos.formatosAceitos(cfg).includes(mime)) { puladas += 1; continue; }
		let gravado = null;
		try {
			await b.emTransacao(null, async (tr) => {
				const [{ seq }] = await b.consultar(`SELECT COALESCE(MAX(SEQ), 0) + 1 seq FROM ${b.PUB()}.fotos_prod WHERE PRODUTO = :p`, { p: produto }, tr);
				gravado = fotos.gravarNova(cfg, { produto, seq, buffer, mime });
				const descricao = decodeURIComponent(String(url).split('?')[0].split('/').pop() || 'FOTO').replace(/\.[^.]+$/, '').slice(0, 100);
				await b.inserir(`INSERT INTO ${b.PUB()}.fotos_prod (PRODUTO, SEQ, DESCRICAO, FOTO) VALUES (:p, :seq, :d, :f)`, { p: produto, seq, d: descricao, f: gravado.valor }, tr);
			});
			gravadas += 1;
		} catch (e) {
			if (gravado && gravado.arquivo) fotos.apagarArquivo(cfg, produto, gravado.arquivo);
			puladas += 1;
		}
	}
	if (gravadas) await fotos.gravarCopias(produto).catch(() => {});
	return { gravadas, puladas };
}

/**
 * Importa. Rotas de cadastro injetadas ({ produto, grade }: handlers express) para não acoplar o serviço aos
 * controllers. confirmacoes: { confirmar_codigo_barras, confirmar_duplicidade, ... } vindas da tela depois de um 409.
 */
async function importar(filial, codigo, tipoBusca, { req, api, rotas, ctx, confirmacoes = {} }) {
	const previa = await consultar(filial, codigo, tipoBusca, ctx, api);
	if (!previa.pode_importar) throw new ErroBaixa(422, previa.problemas.join(' '));
	const { p, classe, empresa } = previa.interno;
	const ids = await b.emTransacao(null, (tr) => prepararCadastros(previa, tr));
	const corpo = await montarCorpo(previa, ids, confirmacoes);
	const r = await chamarRota(classe.tipo === 'grade' ? rotas.grade : rotas.produto, req, corpo);
	if (r.status === 409 && r.dados && r.dados.confirmar) return { confirmar: r.dados };
	if (r.status !== 200) throw new ErroBaixa(r.status >= 400 && r.status < 500 ? r.status : 500, (r.dados && (r.dados.message || r.dados.erro)) || 'Não foi possível cadastrar.');
	const usuario = Number(req.userId) || 0;
	const filiais = await empresasDoToken(empresa.filial);
	const preco = regras.precoVenda(p);
	let produtos;
	if (classe.tipo === 'produto') {
		const codigoProduto = Number(r.dados.codigo);
		await b.emTransacao(null, async (tr) => {
			for (const m of medidas(empresa, p)) {
				await b.inserir(`INSERT INTO ${b.PUB()}.carac_prod (PRODUTO, CARAC, VALOR, MULT) VALUES (:p, :c, :v, 'N')`, { p: codigoProduto, c: m.carac, v: m.valor }, tr);
			}
			await vincularProduto(codigoProduto, previa.sku, filiais, tr);
			await gravarCusto(codigoProduto, p.preco_custo, preco, usuario, tr);
		});
		produtos = [{ produto: codigoProduto, sku: previa.sku, urls: p.atributos[0] ? p.atributos[0].fotos : [] }];
	} else {
		const grade = Number(r.dados.codigo);
		const colSku = regras.colunaSku(empresa.vinculo_sku) === 'num_original' ? 'NUM_ORIGINAL' : 'OUTRO_COD';
		const colRef = colSku === 'NUM_ORIGINAL' ? 'OUTRO_COD' : 'NUM_ORIGINAL';
		const ligadas = await b.emTransacao(null, async (tr) => {
			await b.executar(`UPDATE ${b.PUB()}.grades SET CODIGO_AGRUPADOR_PRECODE_ID = :a WHERE CODIGO = :g`, { a: Number(p.codigo_agrupador) || null, g: grade }, tr);
			for (const e of filiais) {
				const f = await primeiro(`SELECT ID id FROM ${b.PUB()}.grade_precode_filial WHERE GRADE_ID = :g AND EMPRESA_ID = :e LIMIT 1`, { g: grade, e }, tr);
				if (f) await b.executar(`UPDATE ${b.PUB()}.grade_precode_filial SET INTEGRAR_PRECODE = 'S', PRECODE_ATIVO = 'S', CODIGO_AGRUPADOR_PRECODE_ID = :a WHERE ID = :id`, { ...f, a: Number(p.codigo_agrupador) || null }, tr);
				else await b.inserir(`INSERT INTO ${b.PUB()}.grade_precode_filial (GRADE_ID, EMPRESA_ID, INTEGRAR_PRECODE, PRECODE_ATIVO, CODIGO_AGRUPADOR_PRECODE_ID) VALUES (:g, :e, 'S', 'S', :a)`, { g: grade, e, a: Number(p.codigo_agrupador) || null }, tr);
			}
			const vars = await produtosDaGrade(grade, previa, tr);
			for (const v of vars.filter((x) => x.produto)) {
				await b.executar(`UPDATE ${b.PUB()}.cad_prod SET ${colSku} = :sku ${v.referencia ? `, ${colRef} = :ref` : ''}, ATIVO = :ativo WHERE CODIGO = :p`,
					{ sku: v.sku, ref: v.referencia, ativo: v.ativo ? 'S' : 'N', p: v.produto }, tr);
				await vincularProduto(v.produto, v.sku, filiais, tr);
				await gravarCusto(v.produto, p.preco_custo, preco, usuario, tr);
			}
			return vars;
		});
		produtos = ligadas.filter((v) => v.produto).map((v) => ({ produto: v.produto, sku: v.sku, urls: (p.atributos.find((a) => a.sku === v.sku) || { fotos: [] }).fotos }));
	}
	const resumoFotos = { gravadas: 0, puladas: 0 };
	for (const x of produtos) {
		const f = await importarFotos(x.produto, x.urls, api);
		resumoFotos.gravadas += f.gravadas; resumoFotos.puladas += f.puladas;
	}
	return { tipo: classe.tipo, codigo: Number(r.dados.codigo), descricao: r.dados.descricao || p.titulo, produtos: produtos.map((x) => ({ produto: x.produto, sku: x.sku })), fotos: resumoFotos, agrupador: p.codigo_agrupador };
}

module.exports = { consultar, importar, montarCorpo, prepararCadastros, chamarRota, produtosDaGrade, importarFotos };
