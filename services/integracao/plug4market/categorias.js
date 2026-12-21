const { QueryTypes } = require('sequelize');

/*
 * Xkey Marketplace (Plug4Market), etapa 6a: categorias do grupo e do subgrupo de produtos (Mais ações > Xkey Marketplace;
 * tela do desktop TFrmGrupoFilialPlug4Market) e a árvore de categorias personalizadas da loja.
 *
 *   cad_pgru.PLUG4MARKET_ID / subgrupos.PLUG4MARKET_ID   categoria principal (categoryId do produto; o subgrupo, quando
 *                                                         preenchido, vence o grupo). Vale para todas as empresas.
 *   publico.categoria_grupo_p4m_ids / categoria_subgrupo_p4m_ids   categorias personalizadas por empresa (customCategory:
 *                                                         os PLUG4MARKET_ALTERNATIVE_ID). O subgrupo usa subgrupos.ID.
 *   principal.categoria_personalizada_p4m                 cache da árvore da loja (GET /custom-categories e, para cada nó
 *                                                         com filhos, GET /custom-categories/{id}), por empresa.
 *
 * Diferenças conscientes em relação ao desktop (decisões de 19/12/2026): a flag "Ativo" de grupo_/subgrupo_plug4market_filial
 * não aparece (o envio nunca a leu; o valor gravado fica); "Atualizar categorias" troca o cache da empresa inteiro numa
 * transação (o desktop acumulava linhas repetidas); só categorias do último nível e existentes no cache são aceitas.
 */

const TIPOS = {
    grupo: { nome: 'grupo', origem: 'cad_pgru', chave: 'CODIGO', descricao: 'NOME', categorias: 'categoria_grupo_p4m_ids', coluna: 'GRUPO_ID', tabelaLog: 'cad_pgru', entidade: 'Grupo de produtos' },
    subgrupo: { nome: 'subgrupo', origem: 'subgrupos', chave: 'ID', descricao: 'DESCRICAO', categorias: 'categoria_subgrupo_p4m_ids', coluna: 'SUBGRUPO_ID', tabelaLog: 'subgrupos', entidade: 'Subgrupo de produtos' },
};
const TAMANHO_PRINCIPAL = 50;
const MAX_CATEGORIAS = 50;
const MAX_NOS = 20000;

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();

/** Registro: { id, descricao, principal, ativo } ou null (o subgrupo é achado pelo ID, como no desktop). */
async function registro(tipo, id, transaction = null) {
    const t = TIPOS[tipo];
    const [r] = await consultar(`SELECT ${t.chave} AS id, TRIM(${t.descricao}) AS descricao, TRIM(IFNULL(PLUG4MARKET_ID, '')) AS principal, IFNULL(ATIVO, 'S') AS ativo
          FROM ${B('publico')}.${t.origem} WHERE ${t.chave} = :id`, { id: Number(id) }, transaction);
    return r ? { ...r, id: Number(r.id) } : null;
}

/** Categorias personalizadas por empresa: Map(empresa → [{ id, alternative_id, descricao }]). */
async function categorias(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const mapa = new Map(empresas.map((e) => [Number(e), []]));
    if (!empresas.length) return mapa;
    const linhas = await consultar(`SELECT EMPRESA_ID AS empresa, TRIM(PLUG4MARKET_ID) AS id, TRIM(PLUG4MARKET_ALTERNATIVE_ID) AS alternative_id, TRIM(PLUG4MARKET_DESCRICAO) AS descricao
          FROM ${B('publico')}.${t.categorias} WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
    for (const l of linhas) {
        const v = mapa.get(Number(l.empresa));
        if (v && !v.some((x) => x.alternative_id === l.alternative_id)) v.push({ id: l.id, alternative_id: l.alternative_id, descricao: l.descricao });
    }
    return mapa;
}

/** Valida o corpo do PUT (puro): { principal?, empresas: [{ empresa_id, categorias: [alternative_id] }] }. */
function validar(corpo, empresasPermitidas) {
    const erros = [];
    let principal;
    if (corpo && corpo.principal !== undefined) {
        principal = texto(corpo.principal);
        if (principal.length > TAMANHO_PRINCIPAL) erros.push(`A categoria principal passa de ${TAMANHO_PRINCIPAL} caracteres.`);
        if (principal && !/^[0-9A-Za-z_.-]+$/.test(principal)) erros.push('A categoria principal deve ser o código da categoria na MaestriaTech Marketplace (letras, números, ponto, - e _).');
    }
    const lista = Array.isArray(corpo && corpo.empresas) ? corpo.empresas : [];
    const vistas = new Set();
    const empresas = [];
    for (const e of lista) {
        const empresa = Number(e && (e.empresa_id ?? e.empresa));
        if (!Number.isInteger(empresa) || empresa <= 0) { erros.push('Empresa inválida na lista.'); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        vistas.add(empresa);
        if (!empresasPermitidas.includes(empresa)) { erros.push(`Empresa ${empresa}: sem a integração MaestriaTech Marketplace ou não liberada para você.`); continue; }
        if (!Array.isArray(e.categorias)) { erros.push(`Empresa ${empresa}: as categorias devem vir numa lista.`); continue; }
        const cats = [];
        for (const c of e.categorias) {
            const alt = texto(c && typeof c === 'object' ? c.alternative_id : c);
            if (!alt) { erros.push(`Empresa ${empresa}: categoria vazia.`); continue; }
            if (cats.includes(alt)) { erros.push(`Empresa ${empresa}: a categoria ${alt} está repetida.`); continue; }
            cats.push(alt);
        }
        if (cats.length > MAX_CATEGORIAS) erros.push(`Empresa ${empresa}: no máximo ${MAX_CATEGORIAS} categorias.`);
        empresas.push({ empresa, categorias: cats });
    }
    if (principal === undefined && !empresas.length && !erros.length) erros.push('Nada para gravar: informe a categoria principal ou as categorias das empresas.');
    return { principal, empresas, erros };
}

/** Árvore em cache da empresa: [{ id, parent, alternative_id, texto, filhos }] (vazia se nunca foi buscada). */
async function arvore(empresa, transaction = null) {
    const linhas = await consultar(`SELECT TRIM(P4M_id) AS id, TRIM(IFNULL(P4M_PARENT_ID, '')) AS parent, TRIM(IFNULL(P4M_ALTERNATIVE_ID, '')) AS alternative_id,
            TRIM(P4M_TEXT) AS texto, P4M_CHILDREN AS filhos FROM ${B('principal')}.categoria_personalizada_p4m WHERE EMPRESA_ID = :empresa ORDER BY ID`, { empresa }, transaction);
    const vistos = new Set();
    const saida = [];
    for (const l of linhas) {
        if (!l.id || vistos.has(l.id)) continue; // o desktop repetia linhas a cada atualização
        vistos.add(l.id);
        saida.push({ id: l.id, parent: ['#', ''].includes(l.parent) ? '' : l.parent, alternative_id: l.alternative_id, texto: l.texto, filhos: l.filhos === 'S' ? 'S' : 'N' });
    }
    return saida;
}

/** Caminho legível do nó ("Pai -> Filho -> Folha"), como o desktop grava em PLUG4MARKET_DESCRICAO. */
function caminho(nos, id) {
    const porId = new Map(nos.map((n) => [n.id, n]));
    const partes = [];
    let n = porId.get(id);
    for (let i = 0; n && i < 20; i += 1) { partes.unshift(n.texto); n = n.parent ? porId.get(n.parent) : null; }
    return partes.join(' -> ');
}

/**
 * Busca a árvore na loja (GET /custom-categories e, recursivamente, /custom-categories/{id} dos nós com filhos) e troca o
 * cache da empresa. cliente = criarCliente(conf) de cliente_http.js. Devolve a árvore nova.
 */
async function atualizarArvore(empresa, cliente) {
    const nos = [];
    const vistos = new Set();
    const lerLista = (r) => (Array.isArray(r) ? r : (r && Array.isArray(r.data) ? r.data : []));
    async function ler(caminhoApi, pai) {
        const lista = lerLista(await cliente.chamar('GET', caminhoApi));
        for (const c of lista) {
            const id = texto(c && c.id);
            if (!id || vistos.has(id)) continue;
            if (nos.length >= MAX_NOS) throw new Error(`a árvore de categorias passa de ${MAX_NOS} itens`);
            vistos.add(id);
            const filhos = c.children === true || c.children === 'true';
            const parent = texto(c.parent) || pai;
            nos.push({ id, parent: ['#', ''].includes(parent) ? '' : parent, alternative_id: texto(c.alternativeId), texto: texto(c.text) || id, filhos: filhos ? 'S' : 'N' });
            if (filhos) await ler(`custom-categories/${encodeURIComponent(id)}`, id);
        }
    }
    await ler('custom-categories', '');
    await db().transaction(async (t) => {
        await executar(`DELETE FROM ${B('principal')}.categoria_personalizada_p4m WHERE EMPRESA_ID = :empresa`, { empresa }, t);
        for (const n of nos) {
            await executar(`INSERT INTO ${B('principal')}.categoria_personalizada_p4m (EMPRESA_ID, P4M_id, P4M_PARENT_ID, P4M_TEXT, P4M_CHILDREN, P4M_ALTERNATIVE_ID)
                    VALUES (:empresa, :id, :parent, :texto, :filhos, :alt)`, { empresa, id: n.id, parent: n.parent || '#', texto: n.texto.slice(0, 1000), filhos: n.filhos, alt: n.alternative_id }, t);
        }
    });
    return nos;
}

/** Confere as categorias enviadas contra o cache de cada empresa (existem e são do último nível). Devolve { erros, escolhidas }. */
async function conferir(empresas, transaction = null) {
    const erros = [];
    const escolhidas = new Map();
    for (const e of empresas) {
        if (!e.categorias.length) { escolhidas.set(e.empresa, []); continue; }
        const nos = await arvore(e.empresa, transaction);
        const porAlt = new Map(nos.filter((n) => n.alternative_id).map((n) => [n.alternative_id, n]));
        const lista = [];
        for (const alt of e.categorias) {
            const n = porAlt.get(alt);
            if (!n) { erros.push(`Empresa ${e.empresa}: a categoria ${alt} não está na lista da loja (clique em "Atualizar categorias").`); continue; }
            if (n.filhos === 'S') { erros.push(`Empresa ${e.empresa}: a categoria "${caminho(nos, n.id)}" tem subcategorias; escolha uma do último nível.`); continue; }
            lista.push({ id: n.id, alternative_id: n.alternative_id, descricao: caminho(nos, n.id) });
        }
        escolhidas.set(e.empresa, lista);
    }
    return { erros, escolhidas };
}

/** Grava na transação: a categoria principal (se enviada) e troca as categorias de cada empresa enviada. */
async function gravar(tipo, id, principal, escolhidas, transaction) {
    const t = TIPOS[tipo];
    if (principal !== undefined) {
        await executar(`UPDATE ${B('publico')}.${t.origem} SET PLUG4MARKET_ID = :p WHERE ${t.chave} = :id`, { p: principal || null, id: Number(id) }, transaction);
    }
    for (const [empresa, lista] of escolhidas) {
        await executar(`DELETE FROM ${B('publico')}.${t.categorias} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa`, { id: Number(id), empresa }, transaction);
        for (const c of lista) {
            await executar(`INSERT INTO ${B('publico')}.${t.categorias} (${t.coluna}, EMPRESA_ID, PLUG4MARKET_ID, PLUG4MARKET_ALTERNATIVE_ID, PLUG4MARKET_DESCRICAO)
                    VALUES (:id, :empresa, :cid, :alt, :descricao)`, { id: Number(id), empresa, cid: c.id, alt: c.alternative_id, descricao: c.descricao }, transaction);
        }
    }
}

function paraLog(principal, mapa, nomes) {
    const valores = { principal: principal || '' };
    const rotulos = { principal: 'MaestriaTech Marketplace: categoria principal' };
    for (const [empresa, lista] of mapa) {
        valores[`e${empresa}_categorias`] = lista.map((c) => `${c.descricao} (${c.alternative_id})`).join('; ');
        rotulos[`e${empresa}_categorias`] = `MaestriaTech Marketplace (${nomes.get(empresa) || `Empresa ${empresa}`}): categorias personalizadas`;
    }
    return { valores, rotulos };
}

module.exports = { TIPOS, MAX_CATEGORIAS, registro, categorias, validar, arvore, caminho, atualizarArvore, conferir, gravar, paraLog };
