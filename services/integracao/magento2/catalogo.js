/*
 * Magento 2 — catálogo SAX → loja pela web (etapa 6; levantamento, decisões 4 e 12). O SAX é a fonte: a loja recebe
 * marca, categorias, produtos simples, grades (configuráveis) e fotos; preço e estoque continuam pelas rotinas das etapas
 * 3 e 4 (precos.js e estoque.js), que recebem na fila o preço, o estoque e as fotos de cada SKU novo.
 *
 * Objetos da fila (pendencias_integracao, API MAGENTO2, formato do desktop):
 *   MARCA_PRODUTO (1)       opção do atributo da marca (padrão manufacturer): procurada pelo nome antes de criar, criada uma
 *                           vez e guardada por empresa em principal.magento2_vinculo; nome alterado no SAX = rótulo
 *                           atualizado (PUT .../options/{id}).
 *   GRUPO_PRODUTO (2)       categoria debaixo da categoria raiz da integração (padrão 2, "Default Category").
 *   SUBGRUPO_PRODUTO (3)    subcategoria do grupo (ID_OBJETO = subgrupos.ID, como o desktop). Corpo do Magento
 *                           ({"category": {parent_id, name, is_active, include_in_menu}}), não o da Wapstore do desktop.
 *                           Procura pelo nome debaixo da categoria-mãe antes de criar (não duplica o que o desktop criou).
 *   PRODUTO (5)             produto simples. Variação de grade marcada para a loja vai junto com a grade inteira.
 *   FOTO_PRODUTO (7)        fotos do produto (fotos.js). FOTO_GRADE (12): fotos da 1ª variação ativa no produto configurável.
 *   GRADE (11)              produto configurável: atributos pelas características da grade (de-para da integração ou pelo
 *                           nome, como o desktop; opção que falta é criada), variações como simples (visibilidade 1, SKU
 *                           próprio em produto_magento2_ids), pai em grade_magento2_ids, opções configuráveis e ligação
 *                           pai × filhos; variação inativa sai do pai e fica desativada.
 *   CARACTERISTICA_GRADE    cria na loja as opções que faltam dos valores usados da característica.
 *
 * Produto (POST /V1/products quando o SKU ainda não existe na loja, PUT /V1/products/{sku} quando existe), no escopo
 * global (/rest/all/V1, cliente_http.urlGlobal):
 *   sku          o gravado em produto_magento2_ids da empresa; sem ele, Nº original (variação: Nº do fabricante, ou Nº
 *                original + valores da grade quando falta/repete — regra do desktop); sem nenhum, o código do produto.
 *                SKU já usado por outro produto/grade da empresa = erro (o Magento guarda um produto por SKU).
 *   name         descrição do e-commerce (ou a descrição); status pelo ativo do produto e "ativo no painel" da filial;
 *   visibility   1 na variação, senão a da filial (1 ou 4); attribute_set_id da integração (sem 4 fixo; produto novo
 *                sem conjunto configurado = erro para o usuário); weight em kg (DEFINICAO_KILO_GRAMA: gramas ÷ 1.000;
 *                "não definida" usa o fator de peso do desktop, se houver);
 *   website_ids  os sites escolhidos no desktop para o produto (lojas) ou o site da integração;
 *   category_links grupo e subgrupo; custom_attributes: description (HTML do e-commerce), marca, largura, ALTURA
 *                (o desktop montava e não enviava) e comprimento pelas características configuradas, código de barras
 *                (Nº do fabricante) e, na variação, os atributos da grade. Códigos dos atributos configuráveis.
 *   price        só no produto novo (o Magento exige): preço base da tabela da integração; depois, pelas rotinas de preço.
 *   url_key      só no produto novo: nome + SKU (variações têm o mesmo nome e a loja recusa chave de URL repetida).
 */

const { ErroMagento2 } = require('./cliente_http');
const fotos = require('./fotos');

const OBJETOS = ['MARCA_PRODUTO', 'GRUPO_PRODUTO', 'SUBGRUPO_PRODUTO', 'PRODUTO', 'FOTO_PRODUTO', 'GRADE', 'FOTO_GRADE', 'CARACTERISTICA_GRADE'];

class ErroCatalogo extends Error {
    constructor(mensagem, { definitivo = false } = {}) { super(mensagem); this.definitivo = definitivo; }
}
const definitivo = (m) => new ErroCatalogo(m, { definitivo: true });

const enc = (s) => encodeURIComponent(String(s));
const naoExiste = (e) => e instanceof ErroMagento2 && Number(e.status) === 404;
const texto = (v) => String(v ?? '').trim();
const igual = (a, b) => texto(a).toLocaleLowerCase('pt-BR') === texto(b).toLocaleLowerCase('pt-BR');

/** Número de uma característica do produto (carac_prod.VALOR, ex.: "12,5000000"); null quando vazio ou zero. */
function numero(valor) {
    const t = texto(valor).replace(/\./g, '').replace(',', '.');
    const n = Number(t);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 10000) / 10000 : null;
}

/** Peso em kg: DEFINICAO_KILO_GRAMA 2 = gramas (÷ 1.000), 1 = quilos; 0 (não definida) usa o fator de peso do desktop. */
function pesoKg(peso, definicao, fatorPeso) {
    const p = Number(peso) || 0;
    if (!(p > 0)) return 0;
    if (Number(definicao) === 2) return Math.round(p / 10) / 100;
    if (Number(definicao) === 1) return Math.round(p * 10000) / 10000;
    return Math.round(p * (fatorPeso > 0 ? fatorPeso : 1) * 10000) / 10000;
}

/** Valor da característica como opção do atributo: o texto depois dos dois pontos (" TAM: P" → "P"), como o desktop. */
function limparOpcao(valor) {
    const t = texto(valor);
    const i = t.indexOf(':');
    return i >= 0 ? t.slice(i + 1).trim() : t;
}

/** Chave de URL: minúsculas sem acento, só letras, números e hífen. */
function chaveUrl(...partes) {
    return partes.map(texto).filter(Boolean).join('-').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 200);
}

/** Corpo do produto (puro). d: { p, sku, tipo ('simple'|'configurable'), conf, filial, variacao, marcaOpcao, categorias,
 * sites, medidas: { largura, altura, comprimento }, definicaoPeso, preco, criar }. */
function montarProduto(d) {
    const { p, conf } = d;
    const nome = (texto(p.descricao_ecommerce) || texto(p.descricao)).slice(0, 255);
    const corpo = {
        sku: d.sku,
        name: nome,
        type_id: d.tipo || 'simple',
        status: p.ativo === 'N' || (d.filial && d.filial.ativo_painel === 'N') ? 2 : 1,
        visibility: d.variacao ? 1 : (Number(d.filial && d.filial.visibilidade) === 1 ? 1 : 4),
        weight: pesoKg(p.peso, d.definicaoPeso, conf.fatorPeso),
    };
    if (conf.conjuntoAtributos) corpo.attribute_set_id = conf.conjuntoAtributos;
    if (d.criar && d.preco !== null && d.preco !== undefined && corpo.type_id === 'simple') corpo.price = d.preco;
    const ext = {};
    if (d.sites && d.sites.length) ext.website_ids = d.sites;
    if (d.categorias && d.categorias.length) ext.category_links = d.categorias.map((c, i) => ({ position: i, category_id: String(c) }));
    if (Object.keys(ext).length) corpo.extension_attributes = ext;
    const attrs = [];
    const html = texto(p.html) || texto(p.descricao_ecommerce);
    if (html) attrs.push({ attribute_code: 'description', value: html });
    if (d.marcaOpcao && conf.atributoMarca) attrs.push({ attribute_code: conf.atributoMarca, value: String(d.marcaOpcao) });
    const m = d.medidas || {};
    [[conf.atributoLargura, m.largura], [conf.atributoAltura, m.altura], [conf.atributoComprimento, m.comprimento]].forEach(([codigo, valor]) => {
        if (codigo && valor) attrs.push({ attribute_code: codigo, value: String(valor) });
    });
    if (conf.atributoCodigoBarras && texto(p.num_fabricante) && corpo.type_id === 'simple') attrs.push({ attribute_code: conf.atributoCodigoBarras, value: texto(p.num_fabricante) });
    if (d.variacao) d.variacao.atributos.forEach((a) => attrs.push({ attribute_code: a.codigo, value: String(a.opcao) }));
    if (d.criar) attrs.push({ attribute_code: 'url_key', value: chaveUrl(nome, d.sku) });
    corpo.custom_attributes = attrs;
    return corpo;
}

/**
 * Catálogo de uma empresa. http: cliente da empresa (cliente_http.criarCliente); dados: catalogo_dados (ou o falso dos
 * testes). Os atributos lidos da loja ficam em memória durante a rodada.
 */
function criarCatalogo(conf, http, dados = require('./catalogo_dados'), opcoes = {}) {
    const empresa = conf.empresaId;
    const atributos = new Map(); // código → atributo da loja (com as opções)
    const porNome = new Map(); // nome da característica → código
    let definicaoPeso;

    async function lerAtributo(codigo, { reler = false } = {}) {
        if (!reler && atributos.has(codigo)) return atributos.get(codigo);
        let a;
        try { a = await http.chamar('GET', `products/attributes/${enc(codigo)}`); } catch (e) {
            if (naoExiste(e)) throw definitivo(`o atributo "${codigo}" não existe na loja`);
            throw e;
        }
        atributos.set(codigo, a);
        return a;
    }

    const opcaoPorRotulo = (a, rotulo) => ((a && a.options) || []).find((o) => texto(o.value) && igual(o.label, rotulo));

    /** Código da opção (cria quando falta). */
    async function garantirOpcao(codigoAtributo, rotulo) {
        let a = await lerAtributo(codigoAtributo);
        let o = opcaoPorRotulo(a, rotulo);
        if (o) return String(o.value);
        const r = await http.chamar('POST', `products/attributes/${enc(codigoAtributo)}/options`, {
            corpo: { option: { label: rotulo, sort_order: 0, is_default: false, store_labels: [{ store_id: 0, label: rotulo }] } }, global: true,
        });
        a = await lerAtributo(codigoAtributo, { reler: true });
        o = opcaoPorRotulo(a, rotulo);
        if (o) return String(o.value);
        const id = String(r ?? '').match(/(\d+)\s*"?$/);
        if (id) return id[1];
        throw new ErroCatalogo(`não foi possível criar a opção "${rotulo}" no atributo "${codigoAtributo}" da loja`);
    }

    // ------------------------------------------------------------------------------------------ marca

    async function enviarMarca(codigo) {
        const m = await dados.marca(codigo);
        if (!m) return { ok: true, nada: true, mensagem: 'a marca não existe mais no MaestriaTech: nada a enviar' };
        if (!conf.atributoMarca) return { ok: true, nada: true, mensagem: 'o atributo da marca está desligado na integração' };
        const rotulo = m.descricao.slice(0, 250);
        const atual = await dados.vinculo(empresa, 'MARCA', m.codigo);
        const a = await lerAtributo(conf.atributoMarca);
        const existente = atual && ((a && a.options) || []).find((o) => String(o.value) === String(atual));
        if (existente) {
            if (texto(existente.label) !== rotulo) {
                await http.chamar('PUT', `products/attributes/${enc(conf.atributoMarca)}/options/${enc(atual)}`, {
                    corpo: { option: { label: rotulo, value: String(atual), sort_order: 0, is_default: false, store_labels: [{ store_id: 0, label: rotulo }] } }, global: true,
                });
                atributos.delete(conf.atributoMarca);
                return { ok: true, id: atual, mensagem: `marca "${rotulo}" atualizada na loja (opção ${atual})` };
            }
            return { ok: true, id: atual, mensagem: `marca "${rotulo}" já está na loja (opção ${atual})` };
        }
        const id = await garantirOpcao(conf.atributoMarca, rotulo);
        await dados.gravarVinculo(empresa, 'MARCA', m.codigo, id);
        return { ok: true, id, mensagem: `marca "${rotulo}" ligada à opção ${id} do atributo ${conf.atributoMarca}` };
    }

    async function opcaoDaMarca(codigo) {
        if (!(Number(codigo) > 0) || !conf.atributoMarca) return null;
        const v = await dados.vinculo(empresa, 'MARCA', codigo);
        if (v) return v;
        const r = await enviarMarca(codigo);
        return r.id || null;
    }

    // ------------------------------------------------------------------------------------------ categorias

    async function enviarCategoria(objeto, registro, nome, ativo, pai) {
        const corpo = { name: nome.slice(0, 250), is_active: ativo !== 'N', include_in_menu: true };
        let id = await dados.vinculo(empresa, objeto, registro);
        if (id) {
            try {
                await http.chamar('PUT', `categories/${enc(id)}`, { corpo: { category: { id: Number(id), ...corpo } }, global: true });
                return { ok: true, id, mensagem: `categoria "${nome}" atualizada na loja (${id})` };
            } catch (e) {
                if (!naoExiste(e)) throw e;
                await dados.apagarVinculo(empresa, objeto, registro); // apagada na loja: cria de novo
                id = '';
            }
        }
        const achadas = await http.chamar('GET', 'categories/list', { query: require('./cliente_http').searchCriteria({ filtros: [[{ campo: 'name', valor: nome }], [{ campo: 'parent_id', valor: pai }]], pageSize: 10 }) });
        const achada = ((achadas && achadas.items) || []).find((c) => igual(c.name, nome) && Number(c.parent_id) === Number(pai));
        let mensagem;
        if (achada) {
            id = String(achada.id);
            await http.chamar('PUT', `categories/${enc(id)}`, { corpo: { category: { id: Number(id), ...corpo } }, global: true });
            mensagem = `categoria "${nome}" já existia na loja (${id}): ligada`;
        } else {
            const r = await http.chamar('POST', 'categories', { corpo: { category: { parent_id: Number(pai), ...corpo } }, global: true });
            if (!(r && Number(r.id) > 0)) throw new ErroCatalogo(`a loja não devolveu o código da categoria "${nome}"`);
            id = String(r.id);
            mensagem = `categoria "${nome}" criada na loja (${id})`;
        }
        await dados.gravarVinculo(empresa, objeto, registro, id);
        return { ok: true, id, mensagem };
    }

    async function enviarGrupo(codigo) {
        const g = await dados.grupo(codigo);
        if (!g) return { ok: true, nada: true, mensagem: 'o grupo não existe mais no MaestriaTech: nada a enviar' };
        return enviarCategoria('GRUPO', g.codigo, g.descricao, g.ativo, conf.categoriaRaiz || 2);
    }

    async function categoriaDoGrupo(codigo) {
        if (!(Number(codigo) > 0)) return null;
        return (await dados.vinculo(empresa, 'GRUPO', codigo)) || (await enviarGrupo(codigo)).id || null;
    }

    async function enviarSubgrupo(id) {
        const s = await dados.subgrupo({ id });
        if (!s) return { ok: true, nada: true, mensagem: 'o subgrupo não existe mais no MaestriaTech: nada a enviar' };
        const pai = await categoriaDoGrupo(s.grupo);
        if (!pai) throw definitivo(`o grupo ${s.grupo} do subgrupo não existe no MaestriaTech`);
        return enviarCategoria('SUBGRUPO', s.id, s.descricao, s.ativo, pai);
    }

    async function categoriasDo(item) {
        const lista = [];
        const g = await categoriaDoGrupo(item.grupo);
        if (g) lista.push(g);
        if (g && Number(item.subgrupo) > 0) {
            const s = await dados.subgrupo({ grupo: item.grupo, codigo: item.subgrupo });
            if (s) lista.push((await dados.vinculo(empresa, 'SUBGRUPO', s.id)) || (await enviarSubgrupo(s.id)).id);
        }
        return lista.filter(Boolean);
    }

    // ------------------------------------------------------------------------------------------ produto

    async function existeNaLoja(sku) {
        try { await http.chamar('GET', `products/${enc(sku)}`); return true; } catch (e) { if (naoExiste(e)) return false; throw e; }
    }

    async function medidasDo(p) {
        const [largura, altura, comprimento] = await Promise.all([conf.caracteristicaLargura, conf.caracteristicaAltura, conf.caracteristicaComprimento]
            .map(async (c) => (c ? numero(await dados.caracteristicaProduto(p.codigo, c)) : null)));
        return { largura, altura, comprimento };
    }

    /** SKU calculado de um produto fora de grade ou de uma variação (regra do desktop, getSKUProduto). */
    async function skuCalculado(p, { skuPai = '', valores = [] } = {}) {
        if (!p.grade) return p.num_original || String(p.codigo);
        let s = p.num_fabricante;
        if (!s || s === skuPai || (await dados.numFabricanteRepetido(p.grade, s, p.codigo))) {
            if (!p.num_original) return String(p.codigo);
            const sufixo = valores.filter((v) => v.produto === p.codigo).sort((a, b) => a.carac - b.carac).map((v) => limparOpcao(v.valor).replace(/\s+/g, '')).filter(Boolean).join('-');
            s = `${p.num_original}-${sufixo || p.codigo}`;
        }
        return s;
    }

    /** Envia um produto simples (ou uma variação). Devolve { sku, novo }. */
    async function enviarSimples(p, { variacao = null } = {}) {
        const gravado = await dados.sku(empresa, 'produto', p.codigo);
        const sku = (gravado || (await skuCalculado(p, variacao || {}))).slice(0, 64);
        if (!gravado) {
            const dono = await dados.donoDoSku(empresa, sku);
            if (dono && !(dono.tipo === 'produto' && dono.id === p.codigo)) {
                throw definitivo(`o SKU ${sku} já é ${dono.tipo === 'grade' ? 'da grade' : 'do produto'} ${dono.id} nesta empresa: preencha um Nº original (ou Nº do fabricante, na variação) diferente`);
            }
        }
        const existe = await existeNaLoja(sku);
        if (!existe && p.ativo === 'N') return { sku, novo: false, ignorado: true };
        if (!existe && !conf.conjuntoAtributos) throw definitivo('escolha o conjunto de atributos dos produtos novos na tela da integração (Catálogo enviado à loja)');
        const filial = variacao ? variacao.filial : await dados.produtoFilial(empresa, p.codigo);
        let preco = null;
        if (!existe) {
            preco = await dados.precoBase(conf, p.codigo);
            if (!preco) throw definitivo(`${variacao ? 'a variação' : 'o produto'} ${p.codigo} não tem preço na tabela do preço base da integração (nem na grade), e a loja exige preço para criar o produto`);
        }
        if (definicaoPeso === undefined) definicaoPeso = await dados.definicaoPeso();
        const sitesProduto = await dados.sites(empresa, variacao ? 'grade' : 'produto', variacao ? p.grade : p.codigo);
        const corpo = montarProduto({
            p, sku, conf, filial, variacao: variacao ? { atributos: variacao.atributos } : null, criar: !existe, preco,
            marcaOpcao: await opcaoDaMarca(p.marca), categorias: await categoriasDo(p), medidas: await medidasDo(p), definicaoPeso,
            sites: sitesProduto.length ? sitesProduto : (conf.websiteId ? [conf.websiteId] : []),
        });
        if (existe) await http.chamar('PUT', `products/${enc(sku)}`, { corpo: { product: corpo }, global: true });
        else await http.chamar('POST', 'products', { corpo: { product: corpo }, global: true });
        if (!gravado) await dados.gravarSku(empresa, 'produto', p.codigo, sku);
        if (!existe || !gravado) {
            for (const objeto of ['PRECO_PRODUTO', 'ESTOQUE_PRODUTO', 'FOTO_PRODUTO']) await dados.enfileirar(empresa, objeto, p.codigo);
        }
        return { sku, novo: !existe };
    }

    async function enviarProduto(codigo) {
        const p = await dados.produto(codigo);
        if (!p) return { ok: true, nada: true, mensagem: 'o produto não existe mais no MaestriaTech: nada a enviar' };
        if (p.grade) {
            const gf = await dados.gradeFilial(empresa, p.grade);
            if (gf && gf.integrar === 'S') {
                const r = await enviarGrade(p.grade);
                return { ...r, mensagem: `variação da grade ${p.grade}: ${r.mensagem}` };
            }
        }
        const filial = await dados.produtoFilial(empresa, p.codigo);
        if (!filial || filial.integrar !== 'S') return { ok: true, nada: true, mensagem: 'produto desmarcado para a loja nesta empresa: nada a enviar' };
        const r = await enviarSimples(p);
        if (r.ignorado) return { ok: true, nada: true, mensagem: 'produto inativo que ainda não está na loja: nada a enviar' };
        return { ok: true, mensagem: `produto ${r.novo ? 'criado' : 'atualizado'} na loja (SKU ${r.sku})${r.novo ? '; preço, estoque e fotos na fila' : ''}` };
    }

    // ------------------------------------------------------------------------------------------ grade

    /** Código do atributo da loja de uma característica da grade: de-para da integração ou pelo nome (rótulo/código). */
    async function atributoDaCaracteristica(carac, descricao, depara) {
        if (depara.has(carac)) return (await lerAtributo(depara.get(carac))).attribute_code || depara.get(carac);
        const chave = descricao.toLocaleUpperCase('pt-BR');
        if (porNome.has(chave)) return porNome.get(chave);
        const sc = require('./cliente_http').searchCriteria;
        for (const [campo, valor] of [['frontend_label', descricao], ['attribute_code', descricao.toLowerCase()]]) {
            const r = await http.chamar('GET', 'products/attributes', { query: sc({ filtros: [[{ campo, valor }]], pageSize: 1 }) });
            const a = r && Array.isArray(r.items) ? r.items[0] : null;
            if (a && a.attribute_code) {
                porNome.set(chave, a.attribute_code);
                return a.attribute_code;
            }
        }
        throw definitivo(`a característica "${descricao}" da grade não tem atributo na loja: cadastre na loja um atributo (lista suspensa, escopo global, usado em produtos configuráveis) com esse nome e inclua-o no conjunto de atributos, ou escolha o atributo na tela da integração (Atributos da grade)`);
    }

    async function enviarGrade(codigo) {
        const g = await dados.grade(codigo);
        if (!g) return { ok: true, nada: true, mensagem: 'a grade não existe mais no MaestriaTech: nada a enviar' };
        const gf = await dados.gradeFilial(empresa, g.codigo);
        if (!gf || gf.integrar !== 'S') return { ok: true, nada: true, mensagem: 'grade desmarcada para a loja nesta empresa: nada a enviar' };
        const todas = await dados.variacoes(g.codigo);
        const ativas = todas.filter((v) => v.ativo !== 'N');
        if (!ativas.length) throw definitivo('a grade não tem variações (produtos) ativas');
        const valores = await dados.valoresGrade(g.codigo);
        const depara = await (opcoes.atributosGrade || require('./configuracao').atributosGrade)(empresa);
        const gravadoPai = await dados.sku(empresa, 'grade', g.codigo);
        const skuPai = (gravadoPai || g.num_original || `GRADE-${g.codigo}`).slice(0, 64);
        if (!gravadoPai) {
            const dono = await dados.donoDoSku(empresa, skuPai);
            if (dono && !(dono.tipo === 'grade' && dono.id === g.codigo)) throw definitivo(`o SKU ${skuPai} da grade já é do produto ${dono.id} nesta empresa: preencha um Nº original diferente na grade`);
        }

        // 1) atributos e opções de cada característica usada pelas variações ativas
        const caracs = [...new Map(valores.map((v) => [v.carac, v.descricao])).entries()];
        const atributoDe = new Map();
        for (const [carac, descricao] of caracs) atributoDe.set(carac, await atributoDaCaracteristica(carac, descricao, depara));
        const opcoesDe = new Map(); // produto → [{ carac, codigo, opcao }]
        for (const v of valores) {
            const rotulo = limparOpcao(v.valor);
            if (!rotulo || !ativas.some((a) => a.codigo === v.produto)) continue;
            const opcao = await garantirOpcao(atributoDe.get(v.carac), rotulo);
            if (!opcoesDe.has(v.produto)) opcoesDe.set(v.produto, []);
            opcoesDe.get(v.produto).push({ carac: v.carac, codigo: atributoDe.get(v.carac), opcao });
        }

        // 2) variações (simples, não visíveis sozinhas)
        const filhos = [];
        let novas = 0;
        for (const v of todas) {
            if (v.ativo === 'N' && !(await dados.sku(empresa, 'produto', v.codigo))) continue;
            const r = await enviarSimples(v, { variacao: { filial: gf, atributos: opcoesDe.get(v.codigo) || [], skuPai, valores } });
            if (r.ignorado) continue;
            if (r.novo) novas += 1;
            filhos.push({ sku: r.sku, ativo: v.ativo !== 'N' });
        }

        // 3) produto configurável (pai)
        const existePai = await existeNaLoja(skuPai);
        if (!existePai && !conf.conjuntoAtributos) throw definitivo('escolha o conjunto de atributos dos produtos novos na tela da integração (Catálogo enviado à loja)');
        if (definicaoPeso === undefined) definicaoPeso = await dados.definicaoPeso();
        const sitesGrade = await dados.sites(empresa, 'grade', g.codigo);
        const corpoPai = montarProduto({
            p: g, sku: skuPai, tipo: 'configurable', conf, filial: gf, criar: !existePai, definicaoPeso,
            marcaOpcao: await opcaoDaMarca(g.marca), categorias: await categoriasDo(g), medidas: {},
            sites: sitesGrade.length ? sitesGrade : (conf.websiteId ? [conf.websiteId] : []),
        });
        if (existePai) await http.chamar('PUT', `products/${enc(skuPai)}`, { corpo: { product: corpoPai }, global: true });
        else await http.chamar('POST', 'products', { corpo: { product: corpoPai }, global: true });
        if (!gravadoPai) {
            await dados.gravarSku(empresa, 'grade', g.codigo, skuPai);
            await dados.enfileirar(empresa, 'FOTO_GRADE', g.codigo);
        }

        // 4) opções configuráveis (atributo + valores usados pelas variações ativas)
        const existentes = await http.chamar('GET', `configurable-products/${enc(skuPai)}/options/all`).catch((e) => { if (naoExiste(e)) return []; throw e; });
        let posicao = 0;
        for (const [carac, descricao] of caracs) {
            const codigoAtributo = atributoDe.get(carac);
            const usadas = [...new Set([...opcoesDe.values()].flat().filter((o) => o.carac === carac).map((o) => Number(o.opcao)))];
            if (!usadas.length) continue;
            const a = await lerAtributo(codigoAtributo);
            const opcao = { attribute_id: String(a.attribute_id), label: descricao, position: posicao, is_use_default: true, values: usadas.map((n) => ({ value_index: n })) };
            const atual = (Array.isArray(existentes) ? existentes : []).find((x) => String(x.attribute_id) === String(a.attribute_id));
            if (atual) await http.chamar('PUT', `configurable-products/${enc(skuPai)}/options/${enc(atual.id)}`, { corpo: { option: { ...opcao, id: Number(atual.id) } }, global: true });
            else await http.chamar('POST', `configurable-products/${enc(skuPai)}/options`, { corpo: { option: opcao }, global: true });
            posicao += 1;
        }

        // 5) ligação pai × filhos: ativas entram, inativas saem
        const ligados = new Set(((await http.chamar('GET', `configurable-products/${enc(skuPai)}/children`).catch(() => [])) || []).map((c) => texto(c.sku).toUpperCase()));
        let ligadas = 0;
        let removidas = 0;
        for (const f of filhos) {
            const ja = ligados.has(f.sku.toUpperCase());
            if (f.ativo && !ja) {
                try {
                    await http.chamar('POST', `configurable-products/${enc(skuPai)}/child`, { corpo: { childSku: f.sku }, global: true });
                    ligadas += 1;
                } catch (e) {
                    // /children não lista filho desativado: "já ligado" está certo
                    if (!/already attached|atrelado|já está/i.test(String(e.message))) throw e;
                }
            } else if (!f.ativo && ja) {
                try { await http.chamar('DELETE', `configurable-products/${enc(skuPai)}/children/${enc(f.sku)}`, { global: true }); removidas += 1; } catch (e) { if (!naoExiste(e)) throw e; }
            }
        }
        const partes = [`grade ${existePai ? 'atualizada' : 'criada'} na loja (SKU ${skuPai})`, `${filhos.filter((f) => f.ativo).length} variação(ões)`,
            novas ? `${novas} nova(s)` : null, ligadas ? `${ligadas} ligada(s) ao produto` : null, removidas ? `${removidas} inativa(s) desligada(s)` : null];
        return { ok: true, mensagem: partes.filter(Boolean).join(', ') };
    }

    async function enviarCaracteristica(codigo) {
        const c = await dados.caracteristicaGrade(codigo);
        if (!c) return { ok: true, nada: true, mensagem: 'a característica não existe mais no MaestriaTech: nada a enviar' };
        const depara = await (opcoes.atributosGrade || require('./configuracao').atributosGrade)(empresa);
        const codigoAtributo = await atributoDaCaracteristica(c.codigo, c.descricao, depara);
        const valores = [...new Set((await dados.valoresCaracteristica(c.codigo)).map((v) => limparOpcao(v.valor)).filter(Boolean))];
        for (const v of valores) await garantirOpcao(codigoAtributo, v);
        return { ok: true, mensagem: `${valores.length} valor(es) de "${c.descricao}" conferido(s) no atributo ${codigoAtributo}` };
    }

    // ------------------------------------------------------------------------------------------ fotos

    async function enviarFotosProduto(codigo) {
        if (!conf.enviarFotos) return { ok: true, nada: true, mensagem: 'envio de fotos desligado na integração' };
        const p = await dados.produto(codigo);
        if (!p) return { ok: true, nada: true, mensagem: 'o produto não existe mais no MaestriaTech: nada a enviar' };
        const sku = await dados.sku(empresa, 'produto', p.codigo);
        if (!sku) throw new ErroCatalogo('o produto ainda não foi enviado à loja (sem SKU): as fotos vão depois do produto');
        const r = await fotos.sincronizar(conf, http, dados, { sku, produto: p.codigo, nome: p.descricao }, opcoes);
        return { ok: true, mensagem: `${fotos.resumo(r)} (SKU ${sku})` };
    }

    async function enviarFotosGrade(codigo) {
        if (!conf.enviarFotos) return { ok: true, nada: true, mensagem: 'envio de fotos desligado na integração' };
        const g = await dados.grade(codigo);
        if (!g) return { ok: true, nada: true, mensagem: 'a grade não existe mais no MaestriaTech: nada a enviar' };
        const sku = await dados.sku(empresa, 'grade', g.codigo);
        if (!sku) throw new ErroCatalogo('a grade ainda não foi enviada à loja (sem SKU): as fotos vão depois da grade');
        const fonte = (await dados.variacoes(g.codigo)).find((v) => v.ativo !== 'N');
        if (!fonte) return { ok: true, nada: true, mensagem: 'a grade não tem variações ativas' };
        const r = await fotos.sincronizar(conf, http, dados, { sku, produto: fonte.codigo, nome: g.descricao }, opcoes);
        return { ok: true, mensagem: `${fotos.resumo(r)} (SKU ${sku}, fotos da variação ${fonte.codigo})` };
    }

    const FUNCOES = {
        MARCA_PRODUTO: enviarMarca, GRUPO_PRODUTO: enviarGrupo, SUBGRUPO_PRODUTO: enviarSubgrupo, PRODUTO: enviarProduto,
        FOTO_PRODUTO: enviarFotosProduto, GRADE: enviarGrade, FOTO_GRADE: enviarFotosGrade, CARACTERISTICA_GRADE: enviarCaracteristica,
    };

    /** Processa uma pendência de catálogo. Devolve { ok, nada?, definitivo?, mensagem }. */
    async function processar(objeto, id) {
        const fn = FUNCOES[objeto];
        if (!fn) return { ok: false, definitivo: true, mensagem: `objeto ${objeto} não é enviado pelo MaestriaTech` };
        try {
            return await fn(Number(id));
        } catch (erro) {
            if (erro instanceof ErroCatalogo || erro instanceof fotos.ErroFoto) return { ok: false, definitivo: !!erro.definitivo, mensagem: `Não enviado: ${erro.message}.` };
            if (erro instanceof ErroMagento2) return { ok: false, definitivo: !!erro.configuracao, mensagem: `Não enviado: ${erro.message}.` };
            throw erro;
        }
    }

    return { processar, enviarMarca, enviarGrupo, enviarSubgrupo, enviarProduto, enviarGrade, enviarFotosProduto, enviarFotosGrade, enviarCaracteristica, skuCalculado };
}

module.exports = { criarCatalogo, montarProduto, pesoKg, numero, limparOpcao, chaveUrl, OBJETOS, ErroCatalogo };
