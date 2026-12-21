/*
 * AnyMarket — catálogo SAX → AnyMarket pela web (etapa 2). O SAX é a fonte: a AnyMarket recebe marcas, categorias (a
 * categoria do produto como raiz, grupos e subgrupos como subcategorias), locais de estoque (setores), produtos simples,
 * grades (produto com variações) e fotos. Preço e estoque seguem pelas rotinas da etapa 1 (precos.js e estoque.js), que
 * recebem na fila o estoque e as fotos de cada produto novo.
 *
 * Objetos da fila (pendencias_integracao, API ANYMARKET, formato e prioridades do desktop):
 *   SETOR_ESTOQUE (0)      local de estoque (/v2/stocks/locals) com o nome do setor; id em setores.ANYMARKET_ID. Procurado
 *                          pelo nome antes de criar (a AnyMarket não guarda partnerId do local).
 *   MARCA_PRODUTO (5)      marca (/v2/brands), partnerId = código da marca (o mesmo do desktop); id em cad_pmar.ANYMARKET_ID.
 *   CATEGORIA_PRODUTO (6)  categoria raiz (/v2/categories), partnerId "cat-<código>" (o mesmo do desktop).
 *   GRUPO_PRODUTO (7)      subcategoria da categoria do grupo (cad_pgru.CATEGORIA_PRODUTO_ID) ou raiz, partnerId "grp-<código>".
 *   SUBGRUPO_PRODUTO (8)   subcategoria do grupo (ID_OBJETO = subgrupos.ID), partnerId "sub-<ID>".
 *                          O desktop usava o número puro no grupo e no subgrupo (o grupo 5 e o subgrupo de ID 5 brigavam
 *                          pelo mesmo partnerId): o partnerId antigo com o mesmo nome é aceito e trocado pelo novo.
 *   PRODUTO (9)            produto simples (um SKU). Variação de grade marcada vai com a grade inteira.
 *   FOTO_PRODUTO (13)      fotos do produto (fotos.js). GRADE (14): produto com variações. FOTO_GRADE (15): fotos da grade
 *                          e das variações (o desktop deixava essa pendência vazia e ela ficava presa).
 *
 * Cadastros auxiliares (marca, categorias, local): o id gravado é conferido com PUT (atualiza o nome); 404 = procura pelo
 * partnerId (ou nome) e, sem achar, cria (POST). POST recusado por "já existe" procura de novo — o desktop gravava o id
 * como SKU e procurava como ID, e repetia o POST a cada envio. Limite conhecido: o ANYMARKET_ID desses cadastros é um só
 * para todas as empresas (coluna do desktop); com contas da AnyMarket diferentes por empresa, cada envio confere e troca
 * o id pelo da conta da vez.
 *
 * Produto (POST /v2/products quando não existe; PATCH /v2/products/{id} e PATCH .../skus/{sku} quando existe e a
 * marcação da empresa tem "Atualizar cadastro" — ATUALIZAR_CADASTRO_PRODUTO = S; sem ela, só liga os códigos):
 *   title (descrição), description (HTML do e-commerce, descrição do e-commerce ou descrição), category (subgrupo, senão
 *   grupo, senão a categoria do produto), brand (obrigatória na AnyMarket), nbm (NCM), origin (origem 0 a 8),
 *   warrantyTime (garantia em meses), medidas em cm pelas características da integração, weight em kg (definição do
 *   peso dos parâmetros), definitionPriceScope = controle de preço da marcação, calculatedPrice com o preço pelo custo e
 *   priceFactor = 1 + LBC/100 da tabela (o desktop usava uma conta própria que dava fator errado), isProductActive.
 *   SKU: partnerId = o código SKU gravado ou, sem ele, o código do produto (como o desktop); ean = Nº do fabricante só
 *   quando é um GTIN válido (8, 12, 13 ou 14 dígitos); price/sellPrice pela tabela da integração (serviço único de
 *   preços: o "por" é a promoção vigente), amount 0 (o estoque vai pela fila logo depois) e additionalTime = prazo.
 *   Códigos gravados (produto_anymarket_ids): SKU = partnerId, ID = id do SKU na AnyMarket; grade_anymarket_ids ID = id
 *   do produto. JSON montado como objeto (o desktop concatenava texto e mandava 'discountPrice ' com espaço).
 *
 * Grade: tipos de variação (/v2/variations, partnerId "var-<característica>") e valores que faltam são criados; cada
 * variação ativa é um SKU com variations { característica: valor }; variação nova vira SKU novo (POST .../skus),
 * variação inativa fica com o SKU inativo. As variações de uma grade marcada são marcadas na empresa
 * (produto_anymarket_filial, copiando prazo e controle de preço da grade) para o estoque e o preço delas irem.
 */

const { ErroAnyMarket } = require('./cliente_http');
const fotos = require('./fotos');

const OBJETOS = ['SETOR_ESTOQUE', 'MARCA_PRODUTO', 'CATEGORIA_PRODUTO', 'GRUPO_PRODUTO', 'SUBGRUPO_PRODUTO', 'PRODUTO', 'FOTO_PRODUTO', 'GRADE', 'FOTO_GRADE'];
const PARTNER = {
    MARCA: (c) => String(c), CATEGORIA: (c) => `cat-${c}`, GRUPO: (c) => `grp-${c}`, SUBGRUPO: (c) => `sub-${c}`, VARIACAO: (c) => `var-${c}`,
};
const MERGE = 'application/merge-patch+json';
const MAX_PAGINAS = 20;

class ErroCatalogo extends Error {
    constructor(mensagem, { definitivo = false } = {}) { super(mensagem); this.definitivo = definitivo; }
}
const definitivo = (m) => new ErroCatalogo(m, { definitivo: true });

const enc = (s) => encodeURIComponent(String(s));
const texto = (v) => String(v ?? '').trim();
const igual = (a, b) => texto(a).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === texto(b).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const lista = (r) => (Array.isArray(r) ? r : ((r && (r.content || r.data)) || []));
const idDe = (r) => Number((r && (r.id || (r.data && r.data.id))) || 0) || null;
const status = (e) => (e instanceof ErroAnyMarket ? Number(e.status) : 0);
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const m2 = () => require('../magento2/catalogo');

/** GTIN válido (8, 12, 13 ou 14 dígitos) ou undefined. */
function ean(numFabricante) {
    const t = texto(numFabricante);
    return /^(\d{8}|\d{12,14})$/.test(t) ? t : undefined;
}

/** Fator de preço (multiplicador da AnyMarket) pelo LBC da tabela: 1 + LBC/100; sem LBC, 1. */
function fatorPreco(lbc) {
    const n = Number(lbc) || 0;
    return n > 0 ? Math.round((1 + n / 100) * 10000) / 10000 : 1;
}

/** Corpo do produto (puro). d: { item, filial, categoria, marca, fiscais, medidas, peso, preco, ativo, variacoes, skus }. */
function montarProduto(d) {
    const i = d.item;
    const corpo = {
        title: texto(i.descricao).slice(0, 150),
        description: texto(i.html) || texto(i.descricao_ecommerce) || texto(i.descricao),
        category: { id: Number(d.categoria) },
        brand: { id: Number(d.marca) },
        warrantyTime: Math.max(0, Number(d.fiscais.garantia) || 0),
        height: Number(d.medidas.altura) || 0,
        width: Number(d.medidas.largura) || 0,
        length: Number(d.medidas.comprimento) || 0,
        weight: Number(d.peso) || 0,
        priceFactor: fatorPreco(d.preco && d.preco.lbc),
        calculatedPrice: d.filial.controle === 'COST',
        definitionPriceScope: ['SKU', 'SKU_MARKETPLACE', 'COST'].includes(d.filial.controle) ? d.filial.controle : 'SKU',
        isProductActive: d.ativo !== false,
    };
    if (d.fiscais.ncm && d.fiscais.ncm.length === 8) corpo.nbm = { id: d.fiscais.ncm };
    if (d.fiscais.origem !== null && d.fiscais.origem !== undefined) corpo.origin = { id: Number(d.fiscais.origem) };
    if (d.skus) {
        corpo.hasVariations = !!d.variacoes;
        corpo.images = [];
        corpo.skus = d.skus;
    }
    return corpo;
}

/** Corpo de um SKU (puro). */
function montarSku({ item, partnerId, preco, prazo, variacoes = null, ativo = true }) {
    const sku = {
        title: texto(item.descricao).slice(0, 150), partnerId: String(partnerId), amount: 0, additionalTime: Math.max(0, Number(prazo) || 0),
        price: r2(preco.de), sellPrice: r2(preco.por), active: ativo,
    };
    const e = ean(item.num_fabricante);
    if (e) sku.ean = e;
    if (variacoes) sku.variations = variacoes;
    return sku;
}

function criarCatalogo(conf, http, dados = require('./catalogo_dados'), opcoes = {}) {
    const empresa = conf.empresaId;
    const conferidos = new Map(); // `${objeto}:${registro}` → id (já conferido nesta rodada)
    let arvore = null; // categorias da AnyMarket (lista plana)
    let locais = null;
    const tipos = new Map(); // característica → tipo de variação da AnyMarket
    let definicaoPeso;

    const desligado = () => ({ ok: true, nada: true, mensagem: 'envio do catálogo desligado na integração ("Enviar o catálogo"): nada a enviar' });

    // ------------------------------------------------------------------------------------------ cadastros auxiliares

    /**
     * Garante o cadastro auxiliar na AnyMarket. a: { objeto, registro, caminho, corpo, achar(), resposta? }.
     * Devolve { id, acao: atualizado|ligado|criado }.
     */
    async function garantir(a) {
        const gravado = await dados.idAnyMarket(a.objeto, a.registro);
        const atualizar = async (id) => http.chamar('PUT', `${a.caminho}/${enc(id)}`, { corpo: a.corpoPut ? a.corpoPut(id) : a.corpo });
        if (gravado) {
            try { await atualizar(gravado); return { id: gravado, acao: 'atualizado' }; } catch (e) { if (status(e) !== 404) throw e; }
        }
        let id = await a.achar();
        if (!id) {
            try {
                id = idDe(await http.chamar('POST', a.caminho, { corpo: a.corpo }));
                if (!id) throw new ErroCatalogo(`a AnyMarket não devolveu o id ao criar ${a.nome}`);
                await dados.gravarIdAnyMarket(a.objeto, a.registro, id);
                return { id, acao: 'criado' };
            } catch (e) {
                if (![409, 422].includes(status(e))) throw e;
                a.limpar && a.limpar();
                id = await a.achar();
                if (!id) throw e;
            }
        }
        await atualizar(id);
        await dados.gravarIdAnyMarket(a.objeto, a.registro, id);
        return { id, acao: 'ligado' };
    }

    const ACOES = { atualizado: 'atualizada', ligado: 'ligada à que já existia', criado: 'criada' };
    const ACOES_M = { atualizado: 'atualizado', ligado: 'ligado ao que já existia', criado: 'criado' };

    async function enviarMarca(codigo) {
        if (!conf.integrarProduto) return desligado();
        const m = await dados.marca(codigo);
        if (!m) return { ok: true, nada: true, mensagem: 'a marca não existe mais no MaestriaTech: nada a enviar' };
        if (!m.descricao) throw definitivo(`a marca ${codigo} está sem nome`);
        const corpo = { name: m.descricao.slice(0, 100), partnerId: PARTNER.MARCA(codigo) };
        const r = await garantir({
            objeto: 'MARCA', registro: codigo, caminho: 'brands', corpo, nome: 'a marca',
            achar: async () => {
                const porPartner = lista(await http.chamar('GET', 'brands', { query: { partnerId: corpo.partnerId } })).find((b) => texto(b.partnerId) === corpo.partnerId);
                if (porPartner) return Number(porPartner.id);
                const porNome = lista(await http.chamar('GET', 'brands', { query: { name: m.descricao } })).find((b) => igual(b.name, m.descricao));
                return porNome ? Number(porNome.id) : null;
            },
        });
        conferidos.set(`MARCA:${codigo}`, r.id);
        return { ok: true, id: r.id, mensagem: `marca ${ACOES[r.acao]} na AnyMarket (id ${r.id})` };
    }

    /** Categorias da AnyMarket em lista plana [{ id, name, partnerId, parent }]. */
    async function categorias() {
        if (arvore) return arvore;
        const plana = [];
        const andar = (nos, pai) => (nos || []).forEach((c) => {
            plana.push({ id: Number(c.id), name: c.name, partnerId: texto(c.partnerId), parent: pai || (c.parent && Number(c.parent.id)) || null });
            andar(c.children, Number(c.id));
        });
        andar(lista(await http.chamar('GET', 'categories/fullPath')), null);
        arvore = plana;
        return arvore;
    }

    /** Categoria pelo partnerId novo ou pelo antigo do desktop (número puro) com o mesmo nome e debaixo da mesma mãe. */
    async function acharCategoria(partnerId, legado, nome, pai) {
        const todas = await categorias();
        const mesmaMae = (c) => (pai ? c.parent === pai : !c.parent);
        const achada = todas.find((c) => c.partnerId === partnerId)
            || (legado ? todas.find((c) => c.partnerId === legado && igual(c.name, nome)) : null)
            || todas.find((c) => mesmaMae(c) && igual(c.name, nome) && !/^(cat|grp|sub)-/.test(c.partnerId));
        return achada ? achada.id : null;
    }

    async function garantirCategoria({ objeto, registro, nome, partnerId, legado, pai }) {
        const corpo = { name: nome.slice(0, 100), partnerId, priceFactor: 1, definitionPriceScope: 'SKU', ...(pai ? { parent: { id: pai } } : {}) };
        const r = await garantir({
            objeto, registro, caminho: 'categories', corpo, nome: 'a categoria', corpoPut: (id) => ({ ...corpo, id: Number(id) }),
            achar: () => acharCategoria(partnerId, legado, nome, pai), limpar: () => { arvore = null; },
        });
        if (r.acao === 'criado') arvore = null;
        conferidos.set(`${objeto}:${registro}`, r.id);
        return r;
    }

    async function enviarCategoria(codigo) {
        if (!conf.integrarProduto) return desligado();
        const c = await dados.categoria(codigo);
        if (!c) return { ok: true, nada: true, mensagem: 'a categoria não existe mais no MaestriaTech: nada a enviar' };
        if (!c.descricao) throw definitivo(`a categoria ${codigo} está sem descrição`);
        const r = await garantirCategoria({ objeto: 'CATEGORIA', registro: codigo, nome: c.descricao, partnerId: PARTNER.CATEGORIA(codigo) });
        return { ok: true, id: r.id, mensagem: `categoria ${ACOES[r.acao]} na AnyMarket (id ${r.id})` };
    }

    async function enviarGrupo(codigo) {
        if (!conf.integrarProduto) return desligado();
        const g = await dados.grupo(codigo);
        if (!g) return { ok: true, nada: true, mensagem: 'o grupo não existe mais no MaestriaTech: nada a enviar' };
        if (!g.descricao) throw definitivo(`o grupo ${codigo} está sem nome`);
        const raiz = await dados.categoriaDoGrupo(codigo);
        const pai = raiz ? await idDo('CATEGORIA', raiz) : null;
        const r = await garantirCategoria({ objeto: 'GRUPO', registro: codigo, nome: g.descricao, partnerId: PARTNER.GRUPO(codigo), legado: String(codigo), pai });
        return { ok: true, id: r.id, mensagem: `grupo ${ACOES_M[r.acao]} na AnyMarket como categoria (id ${r.id})` };
    }

    async function enviarSubgrupo(id) {
        if (!conf.integrarProduto) return desligado();
        const s = await dados.subgrupo({ id });
        if (!s) return { ok: true, nada: true, mensagem: 'o subgrupo não existe mais no MaestriaTech: nada a enviar' };
        if (!s.descricao) throw definitivo(`o subgrupo ${s.codigo} do grupo ${s.grupo} está sem descrição`);
        const pai = await idDo('GRUPO', s.grupo);
        const r = await garantirCategoria({ objeto: 'SUBGRUPO', registro: s.id, nome: s.descricao, partnerId: PARTNER.SUBGRUPO(s.id), legado: String(s.id), pai });
        return { ok: true, id: r.id, mensagem: `subgrupo ${ACOES_M[r.acao]} na AnyMarket como subcategoria (id ${r.id})` };
    }

    async function locaisDaConta() {
        if (!locais) locais = lista(await http.chamar('GET', 'stocks/locals'));
        return locais;
    }

    async function enviarSetor(codigo) {
        const st = await dados.setor(codigo);
        if (!st) return { ok: true, nada: true, mensagem: 'o setor não existe mais no MaestriaTech: nada a enviar' };
        if (!st.nome) throw definitivo(`o setor ${codigo} está sem nome`);
        const corpo = { name: st.nome.slice(0, 100), virtual: false, defaultLocal: false };
        const r = await garantir({
            objeto: 'SETOR', registro: codigo, caminho: 'stocks/locals', corpo, nome: 'o local de estoque', limpar: () => { locais = null; },
            achar: async () => { const l = (await locaisDaConta()).find((x) => igual(x.name, st.nome)); return l ? Number(l.id) : null; },
        });
        if (r.acao === 'criado') locais = null;
        conferidos.set(`SETOR:${codigo}`, r.id);
        return { ok: true, id: r.id, mensagem: `local de estoque ${ACOES_M[r.acao]} na AnyMarket (id ${r.id})` };
    }

    const ENVIAR_AUXILIAR = { MARCA: (c) => enviarMarca(c), CATEGORIA: (c) => enviarCategoria(c), GRUPO: (c) => enviarGrupo(c), SUBGRUPO: (c) => enviarSubgrupo(c), SETOR: (c) => enviarSetor(c) };

    /** Id na AnyMarket de um cadastro auxiliar, conferido (e criado, se faltar) uma vez por rodada. */
    async function idDo(objeto, registro) {
        const chave = `${objeto}:${registro}`;
        if (conferidos.has(chave)) return conferidos.get(chave);
        const r = await ENVIAR_AUXILIAR[objeto](registro);
        if (!r.id) throw definitivo(r.mensagem);
        return r.id;
    }

    /** Local de estoque da AnyMarket do setor (estoque por local). */
    const localDoSetor = (setor) => idDo('SETOR', Number(setor));

    // ------------------------------------------------------------------------------------------ produto

    /** Produto e SKU da AnyMarket pelo partnerId do SKU: { produto, sku } ou null. */
    async function localizarPorSku(partnerId) {
        const r = lista(await http.chamar('GET', 'products', { query: { sku: partnerId, limit: 5 } }));
        for (const p of r) {
            const sku = (p.skus || []).find((s) => texto(s.partnerId) === String(partnerId));
            if (sku) return { produto: p, sku };
        }
        return null;
    }

    async function categoriaDo(item) {
        if (item.subgrupo && item.grupo) {
            const s = await dados.subgrupo({ grupo: item.grupo, codigo: item.subgrupo });
            if (s) return idDo('SUBGRUPO', s.id);
        }
        if (item.grupo) return idDo('GRUPO', item.grupo);
        const f = await dados.fiscais(item.tipo || 'produto', item.codigo);
        if (f.categoria) return idDo('CATEGORIA', f.categoria);
        throw definitivo(`a AnyMarket exige a categoria: preencha o grupo ${item.tipo === 'grade' ? 'da grade' : 'do produto'} ${item.codigo}`);
    }

    async function marcaDo(item) {
        if (!item.marca) throw definitivo(`a AnyMarket exige a marca: preencha a marca ${item.tipo === 'grade' ? 'da grade' : 'do produto'} ${item.codigo}`);
        return idDo('MARCA', item.marca);
    }

    async function medidasDo(codigoProduto) {
        const ler = async (c) => (c ? m2().numero(await dados.caracteristicaProduto(codigoProduto, c)) : null);
        return { largura: await ler(conf.caracteristicaLargura), altura: await ler(conf.caracteristicaAltura), comprimento: await ler(conf.caracteristicaComprimento) };
    }

    async function pesoDo(item) {
        if (definicaoPeso === undefined) definicaoPeso = await dados.definicaoPeso();
        return m2().pesoKg(item.peso, definicaoPeso, 1);
    }

    /** Preço do SKU: tabela da integração; com o preço pelo custo, o custo quando a tabela não tem o produto. */
    async function precoDo(codigo, filial) {
        const p = await dados.preco(conf, codigo);
        if (!p.problema) return p;
        if (filial.controle === 'COST' && Number(p.custo) > 0) return { de: p.custo, por: p.custo, lbc: 0 };
        throw definitivo(`${p.problema}: a AnyMarket exige o preço para criar o SKU (produto ${codigo})`);
    }

    /** Dados comuns do produto/grade (categoria, marca, fiscais, medidas e peso). */
    async function basicos(item, tipo, codigoMedidas) {
        const it = { ...item, tipo };
        return {
            categoria: await categoriaDo(it), marca: await marcaDo(it), fiscais: await dados.fiscais(tipo, item.codigo),
            medidas: await medidasDo(codigoMedidas), peso: await pesoDo(item),
        };
    }

    async function partnerDo(codigo) {
        return (await dados.codigos('produto', empresa, codigo)).skus[0] || String(codigo);
    }

    async function ligarSku(codigo, partnerId, skuId) {
        await dados.gravarCodigo('produto', empresa, codigo, partnerId, 'SKU');
        if (skuId) await dados.gravarCodigo('produto', empresa, codigo, String(skuId), 'ID', { unico: true });
    }

    async function enfileirarDepois(produtos, { foto = null } = {}) {
        if (produtos.length && conf.integrarEstoque) await require('./fila').enfileirarProdutos(conf, produtos, { preco: false });
        if (foto) await dados.enfileirar(empresa, foto.objeto, foto.id);
    }

    async function enviarSimples(p, filial) {
        const partnerId = await partnerDo(p.codigo);
        const achado = await localizarPorSku(partnerId);
        if (!achado) {
            if (p.ativo === 'N') return { ok: true, nada: true, mensagem: 'produto inativo que ainda não está na AnyMarket: nada a enviar' };
            const preco = await precoDo(p.codigo, filial);
            const b = await basicos(p, 'produto', p.codigo);
            const corpo = montarProduto({
                item: p, filial, ...b, preco, ativo: true, variacoes: false,
                skus: [montarSku({ item: p, partnerId, preco, prazo: filial.prazo })],
            });
            const r = await http.chamar('POST', 'products', { corpo });
            const sku = ((r && r.skus) || []).find((s) => texto(s.partnerId) === partnerId) || ((r && r.skus) || [])[0];
            await ligarSku(p.codigo, partnerId, sku && sku.id);
            await enfileirarDepois([p.codigo], { foto: { objeto: 'FOTO_PRODUTO', id: p.codigo } });
            return { ok: true, mensagem: `produto criado na AnyMarket (produto ${idDe(r)}, SKU ${partnerId}); estoque e fotos na fila` };
        }
        await ligarSku(p.codigo, partnerId, achado.sku.id);
        if (filial.atualizar !== 'S') {
            return { ok: true, mensagem: `produto já está na AnyMarket (produto ${achado.produto.id}, SKU ${partnerId}): códigos ligados; "Atualizar cadastro" desmarcado, cadastro não enviado` };
        }
        const preco = await dados.preco(conf, p.codigo);
        const b = await basicos(p, 'produto', p.codigo);
        await http.chamar('PATCH', `products/${enc(achado.produto.id)}`, { corpo: montarProduto({ item: p, filial, ...b, preco, ativo: p.ativo !== 'N' }), tipoConteudo: MERGE });
        const corpoSku = { title: texto(p.descricao).slice(0, 150), active: p.ativo !== 'N' };
        const e = ean(p.num_fabricante);
        if (e) corpoSku.ean = e;
        await http.chamar('PATCH', `products/${enc(achado.produto.id)}/skus/${enc(achado.sku.id)}`, { corpo: corpoSku, tipoConteudo: MERGE });
        return { ok: true, mensagem: `produto atualizado na AnyMarket (produto ${achado.produto.id}, SKU ${partnerId})` };
    }

    async function enviarProduto(codigo) {
        if (!conf.integrarProduto) return desligado();
        const p = await dados.produto(codigo);
        if (!p) return { ok: true, nada: true, mensagem: 'o produto não existe mais no MaestriaTech: nada a enviar' };
        if (p.grade) {
            const gf = await dados.filial('grade', empresa, p.grade);
            if (gf && gf.integrar === 'S') {
                const r = await enviarGrade(p.grade);
                return { ...r, mensagem: `variação da grade ${p.grade}: ${r.mensagem}` };
            }
        }
        const filial = await dados.filial('produto', empresa, p.codigo);
        if (!filial || filial.integrar !== 'S') return { ok: true, nada: true, mensagem: 'produto desmarcado para a AnyMarket nesta empresa: nada a enviar' };
        return enviarSimples(p, filial);
    }

    // ------------------------------------------------------------------------------------------ grade

    /** Tipo de variação da AnyMarket da característica, com os valores que faltam criados. */
    async function garantirVariacao(carac, nome, valores, { visual = false } = {}) {
        const partnerId = PARTNER.VARIACAO(carac);
        let tipo = tipos.get(carac);
        if (!tipo) {
            tipo = lista(await http.chamar('GET', 'variations', { query: { partnerId } })).find((t) => texto(t.partnerId) === partnerId) || null;
            for (let pagina = 0; !tipo && pagina < MAX_PAGINAS; pagina += 1) {
                const r = await http.chamar('GET', 'variations', { query: { offset: pagina * 100, limit: 100 } });
                const itens = lista(r);
                tipo = itens.find((t) => igual(t.name, nome)) || null;
                if (itens.length < 100) break;
            }
            if (!tipo) {
                tipo = await http.chamar('POST', 'variations', { corpo: { name: nome.slice(0, 100), partnerId, visualVariation: visual, values: valores.map((v) => ({ description: v })) } });
                if (!idDe(tipo)) throw new ErroCatalogo(`a AnyMarket não devolveu o id da variação ${nome}`);
            }
            tipo = { id: idDe(tipo), name: tipo.name || nome, values: [...(tipo.values || [])] };
            tipos.set(carac, tipo);
        }
        for (const v of valores) {
            if (tipo.values.some((x) => igual(x.description, v))) continue;
            const novo = await http.chamar('POST', `variations/${enc(tipo.id)}/values`, { corpo: { description: v } });
            tipo.values.push({ id: idDe(novo), description: v });
        }
        return tipo;
    }

    /** Variações da grade: Map(produto → { variations: { tipo: valor }, visual: valor da 1ª característica }). */
    async function variacoesDaGrade(gradeId, produtosAtivos) {
        const valores = await dados.valoresGrade(gradeId);
        const caracs = [...new Map(valores.map((v) => [v.carac, v.descricao])).entries()];
        const mapa = new Map();
        for (const [k, [carac, nome]] of caracs.entries()) {
            const usados = [...new Set(valores.filter((v) => v.carac === carac && produtosAtivos.includes(v.produto)).map((v) => m2().limparOpcao(v.valor)).filter(Boolean))];
            const tipo = usados.length ? await garantirVariacao(carac, nome, usados, { visual: k === 0 }) : null;
            for (const v of valores.filter((x) => x.carac === carac)) {
                const valor = m2().limparOpcao(v.valor);
                if (!valor) continue;
                if (!mapa.has(v.produto)) mapa.set(v.produto, { variations: {}, visual: null });
                const item = mapa.get(v.produto);
                item.variations[tipo ? tipo.name : nome] = valor;
                if (k === 0) item.visual = valor;
            }
        }
        return mapa;
    }

    /** Produto da AnyMarket da grade: pelo id gravado ou pelo SKU de uma variação. */
    async function produtoDaGrade(codigo, variantes) {
        const id = (await dados.codigos('grade', empresa, codigo)).ids[0];
        if (id) {
            try { return await http.chamar('GET', `products/${enc(id)}`); } catch (e) { if (status(e) !== 404) throw e; }
        }
        for (const v of variantes) {
            const achado = await localizarPorSku(await partnerDo(v.codigo));
            if (achado) return achado.produto;
        }
        return null;
    }

    async function enviarGrade(codigo) {
        if (!conf.integrarProduto) return desligado();
        const g = await dados.grade(codigo);
        if (!g) return { ok: true, nada: true, mensagem: 'a grade não existe mais no MaestriaTech: nada a enviar' };
        const gf = await dados.filial('grade', empresa, codigo);
        if (!gf || gf.integrar !== 'S') return { ok: true, nada: true, mensagem: 'grade desmarcada para a AnyMarket nesta empresa: nada a enviar' };
        const variantes = await dados.variacoes(codigo);
        if (!variantes.length) throw definitivo(`a grade ${codigo} não tem variações`);
        const ativas = variantes.filter((v) => v.ativo !== 'N');
        await dados.marcarVariacoes(empresa, variantes.map((v) => v.codigo), gf);
        const existente = await produtoDaGrade(codigo, variantes);
        if (!existente && !ativas.length) return { ok: true, nada: true, mensagem: 'grade sem variação ativa que ainda não está na AnyMarket: nada a enviar' };
        const vars = await variacoesDaGrade(codigo, ativas.map((v) => v.codigo));
        const semValor = ativas.filter((v) => !vars.has(v.codigo));
        if (semValor.length) throw definitivo(`variação ${semValor.map((v) => v.codigo).join(', ')} da grade ${codigo} sem os valores das características`);
        const partners = new Map();
        for (const v of variantes) partners.set(v.codigo, await partnerDo(v.codigo));
        const precoGrade = async (v) => precoDo(v.codigo, gf);
        const skuDe = async (v) => montarSku({ item: v, partnerId: partners.get(v.codigo), preco: await precoGrade(v), prazo: gf.prazo, variacoes: vars.get(v.codigo).variations, ativo: v.ativo !== 'N' });

        if (!existente) {
            const skus = [];
            for (const v of ativas) skus.push(await skuDe(v));
            const b = await basicos(g, 'grade', ativas[0].codigo);
            const preco = await dados.preco(conf, ativas[0].codigo);
            const r = await http.chamar('POST', 'products', { corpo: montarProduto({ item: g, filial: gf, ...b, preco, ativo: g.ativo !== 'N', variacoes: true, skus }) });
            await dados.gravarCodigo('grade', empresa, codigo, String(idDe(r)), 'ID', { unico: true });
            for (const v of ativas) {
                const s = ((r && r.skus) || []).find((x) => texto(x.partnerId) === partners.get(v.codigo));
                await ligarSku(v.codigo, partners.get(v.codigo), s && s.id);
            }
            await enfileirarDepois(ativas.map((v) => v.codigo), { foto: { objeto: 'FOTO_GRADE', id: codigo } });
            return { ok: true, mensagem: `grade criada na AnyMarket (produto ${idDe(r)}, ${ativas.length} SKU(s)); estoque e fotos na fila` };
        }

        const produtoId = Number(existente.id);
        await dados.gravarCodigo('grade', empresa, codigo, String(produtoId), 'ID', { unico: true });
        const atuais = lista(await http.chamar('GET', `products/${enc(produtoId)}/skus`));
        const novos = [];
        let atualizados = 0;
        let inativados = 0;
        for (const v of variantes) {
            const partnerId = partners.get(v.codigo);
            const s = atuais.find((x) => texto(x.partnerId) === partnerId);
            if (s) {
                await ligarSku(v.codigo, partnerId, s.id);
                const ativo = v.ativo !== 'N';
                if (gf.atualizar === 'S' || (!ativo && s.active !== false)) {
                    const corpo = gf.atualizar === 'S' ? { title: texto(v.descricao).slice(0, 150), active: ativo, ...(ean(v.num_fabricante) ? { ean: ean(v.num_fabricante) } : {}) } : { active: false };
                    await http.chamar('PATCH', `products/${enc(produtoId)}/skus/${enc(s.id)}`, { corpo, tipoConteudo: MERGE });
                    if (ativo) atualizados += 1; else inativados += 1;
                }
            } else if (v.ativo !== 'N') {
                const criado = await http.chamar('POST', `products/${enc(produtoId)}/skus`, { corpo: await skuDe(v) });
                await ligarSku(v.codigo, partnerId, idDe(criado));
                novos.push(v.codigo);
            }
        }
        if (gf.atualizar === 'S') {
            const base = ativas[0] || variantes[0];
            const b = await basicos(g, 'grade', base.codigo);
            await http.chamar('PATCH', `products/${enc(produtoId)}`, { corpo: montarProduto({ item: g, filial: gf, ...b, preco: await dados.preco(conf, base.codigo), ativo: g.ativo !== 'N' }), tipoConteudo: MERGE });
        }
        if (novos.length) await enfileirarDepois(novos, { foto: { objeto: 'FOTO_GRADE', id: codigo } });
        const partes = [novos.length ? `${novos.length} SKU(s) novo(s)` : null, atualizados ? `${atualizados} atualizado(s)` : null, inativados ? `${inativados} inativado(s)` : null].filter(Boolean);
        return {
            ok: true,
            mensagem: `grade ${gf.atualizar === 'S' ? 'atualizada' : 'ligada'} na AnyMarket (produto ${produtoId}${partes.length ? `; ${partes.join(', ')}` : ''})${gf.atualizar === 'S' ? '' : '; "Atualizar cadastro" desmarcado, cadastro não enviado'}`,
        };
    }

    // ------------------------------------------------------------------------------------------ fotos

    const raizFotos = () => fotos.base(opcoes.fotos || {});

    function resultadoFotos(r) {
        if (r.erros.length) return { ok: false, mensagem: `Não enviado: a AnyMarket não baixou ${r.erros.length} foto(s): ${r.erros.join('; ')} (${fotos.resumo(r)})` };
        return { ok: true, mensagem: fotos.resumo(r) };
    }

    async function enviarFotosProduto(codigo) {
        if (!conf.integrarProduto) return desligado();
        const p = await dados.produto(codigo);
        if (!p) return { ok: true, nada: true, mensagem: 'o produto não existe mais no MaestriaTech: nada a enviar' };
        if (p.grade) {
            const gf = await dados.filial('grade', empresa, p.grade);
            if (gf && gf.integrar === 'S') {
                const r = await enviarFotosGrade(p.grade);
                return { ...r, mensagem: `variação da grade ${p.grade}: ${r.mensagem}` };
            }
        }
        const filial = await dados.filial('produto', empresa, codigo);
        if (!filial || filial.integrar !== 'S') return { ok: true, nada: true, mensagem: 'produto desmarcado para a AnyMarket nesta empresa: nada a enviar' };
        const raiz = raizFotos();
        const achado = await localizarPorSku(await partnerDo(codigo));
        if (!achado) return { ok: false, mensagem: 'Não enviado: o produto ainda não está na AnyMarket (as fotos vão depois do envio do produto)' };
        const lista = fotos.desejadas(raiz, (await dados.fotos('produto', codigo)).map((f) => ({ tipo: 'produto', foto: f })));
        return resultadoFotos(await fotos.sincronizar(http, achado.produto.id, raiz, lista));
    }

    async function enviarFotosGrade(codigo) {
        if (!conf.integrarProduto) return desligado();
        const g = await dados.grade(codigo);
        if (!g) return { ok: true, nada: true, mensagem: 'a grade não existe mais no MaestriaTech: nada a enviar' };
        const gf = await dados.filial('grade', empresa, codigo);
        if (!gf || gf.integrar !== 'S') return { ok: true, nada: true, mensagem: 'grade desmarcada para a AnyMarket nesta empresa: nada a enviar' };
        const raiz = raizFotos();
        const variantes = await dados.variacoes(codigo);
        const produto = await produtoDaGrade(codigo, variantes);
        if (!produto) return { ok: false, mensagem: 'Não enviado: a grade ainda não está na AnyMarket (as fotos vão depois do envio da grade)' };
        const ativas = variantes.filter((v) => v.ativo !== 'N');
        const valores = await dados.valoresGrade(codigo);
        const primeira = valores.length ? valores[0].carac : null;
        const desejo = (await dados.fotos('grade', codigo)).map((f) => ({ tipo: 'grade', foto: f }));
        const vistos = new Set();
        for (const v of ativas) {
            const valor = m2().limparOpcao((valores.find((x) => x.produto === v.codigo && x.carac === primeira) || {}).valor);
            for (const f of await dados.fotos('produto', v.codigo)) {
                // Variações com o mesmo valor visual (ex.: a mesma cor em tamanhos diferentes) e a mesma foto: uma vez só
                const chave = `${valor}|${f.versao}`;
                if (vistos.has(chave)) continue;
                vistos.add(chave);
                desejo.push({ tipo: 'produto', foto: f, variation: valor || undefined });
            }
        }
        return resultadoFotos(await fotos.sincronizar(http, produto.id, raiz, fotos.desejadas(raiz, desejo)));
    }

    // ------------------------------------------------------------------------------------------ consulta (decisão 18)

    /**
     * Produtos da AnyMarket, uma página por vez (sem laço: o desktop paginava até o fim e podia não parar). A AnyMarket só
     * filtra pelo SKU (partnerId); a busca por título vale dentro da página lida.
     */
    async function consultarProdutos({ busca = '', sku = '', offset = 0, limit = 50 } = {}) {
        const lim = Math.min(100, Math.max(1, Number(limit) || 50));
        const off = Math.max(0, Number(offset) || 0);
        const r = await http.chamar('GET', 'products', { query: texto(sku) ? { sku: texto(sku), limit: lim } : { offset: off, limit: lim } });
        let itens = lista(r);
        if (texto(busca)) itens = itens.filter((p) => texto(p.title).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(texto(busca).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()));
        const total = r && r.page ? Number(r.page.totalElements) || 0 : itens.length;
        return {
            total, offset: off, limit: lim,
            data: itens.map((p) => ({
                id: Number(p.id), titulo: texto(p.title), ativo: p.isProductActive !== false, tem_variacoes: !!p.hasVariations,
                categoria: p.category ? texto(p.category.path || p.category.name) : '', marca: p.brand ? texto(p.brand.name) : '',
                skus: (p.skus || []).map((s) => ({
                    id: Number(s.id), partner_id: texto(s.partnerId), titulo: texto(s.title), ean: texto(s.ean), preco: Number(s.price) || 0,
                    preco_venda: Number(s.sellPrice) || 0, ativo: s.active !== false, variacoes: s.variations || {},
                })),
            })),
        };
    }

    // ------------------------------------------------------------------------------------------ fila

    const FUNCOES = {
        SETOR_ESTOQUE: enviarSetor, MARCA_PRODUTO: enviarMarca, CATEGORIA_PRODUTO: enviarCategoria, GRUPO_PRODUTO: enviarGrupo, SUBGRUPO_PRODUTO: enviarSubgrupo,
        PRODUTO: enviarProduto, FOTO_PRODUTO: enviarFotosProduto, GRADE: enviarGrade, FOTO_GRADE: enviarFotosGrade,
    };

    /** Processa uma pendência de catálogo. Devolve { ok, nada?, definitivo?, mensagem }. */
    async function processar(objeto, id) {
        const fn = FUNCOES[objeto];
        if (!fn) return { ok: false, definitivo: true, mensagem: `objeto ${objeto} não é enviado pelo MaestriaTech` };
        try {
            const r = await fn(Number(id));
            delete r.id;
            return r;
        } catch (erro) {
            if (erro instanceof ErroCatalogo || erro instanceof fotos.ErroFoto) return { ok: false, definitivo: !!erro.definitivo, mensagem: `Não enviado: ${erro.message}.` };
            if (erro instanceof ErroAnyMarket) {
                const dados400 = [400, 422].includes(Number(erro.status));
                return { ok: false, definitivo: dados400 || !!erro.configuracao, mensagem: `Não enviado: ${erro.message}${dados400 ? '. Corrija o cadastro no MaestriaTech e salve de novo (a pendência volta para a fila)' : ''}.` };
            }
            throw erro;
        }
    }

    return {
        processar, enviarMarca, enviarCategoria, enviarGrupo, enviarSubgrupo, enviarSetor, localDoSetor, enviarProduto, enviarGrade,
        enviarFotosProduto, enviarFotosGrade, localizarPorSku, consultarProdutos, idDo,
    };
}

module.exports = { criarCatalogo, montarProduto, montarSku, ean, fatorPreco, OBJETOS, PARTNER, ErroCatalogo };
