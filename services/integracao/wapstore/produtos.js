const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');

/*
 * Wapstore — item da loja → produto ou kit do SAX, como o desktop (uIntegracaoWapstore.pas), com desempate:
 *   "Código do produto na loja" = SKU, ou item sem variação   cad_prod.NUM_ORIGINAL (Identificação 1) = sku
 *   ID_MAIS_CARACTERISTICA                                    cad_prod.WAPSTORE_ID = id e o valor da característica da grade
 *                                                             (itens_carac.WAPSTORE_ID ou ID_EXTERNO) = idAtributoSimples
 * Sem resultado por um, vale o outro. Mais de um produto com a mesma Identificação 1: fica o que tem o código da loja (é o
 * que "Ligar produto" grava). O WAPSTORE_ID é um só por cadastro, para todas as empresas.
 *
 * Kit (tipo 'lista'): os itens vêm do próprio pedido, com quantidade e valor; o kit do SAX (cad_padr) só identifica as linhas.
 * Sem os itens no pedido, vale a composição do cadastro, com o valor rateado.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r7 = (v) => Math.round((Number(v) || 0) * 1e7) / 1e7;
const unicos = (l) => [...new Set(l.map(Number))];

/** Produtos candidatos dos itens: { porSku: Map(sku → [códigos]), porLoja: Map(id → [{ codigo, atributos: [ids] }]) }. */
async function candidatos(itens) {
    const skus = [...new Set(itens.map((i) => i.sku).filter(Boolean))];
    const ids = [...new Set(itens.map((i) => i.produto_loja).filter(Boolean))].map(Number);
    const porSku = new Map();
    const porLoja = new Map();
    const por = (mapa, chave, valor) => { if (!mapa.has(chave)) mapa.set(chave, []); mapa.get(chave).push(valor); };
    if (skus.length) {
        const linhas = await consultar(`SELECT CODIGO AS codigo, TRIM(NUM_ORIGINAL) AS sku, IFNULL(ATIVO, 'S') AS ativo FROM ${B('publico')}.cad_prod WHERE NUM_ORIGINAL IN (:skus) ORDER BY CODIGO`, { skus });
        for (const l of linhas.filter((x) => x.ativo !== 'N' || !linhas.some((y) => y.ativo !== 'N' && y.sku.toUpperCase() === x.sku.toUpperCase()))) por(porSku, conversao.limparSku(l.sku).toUpperCase(), Number(l.codigo));
    }
    if (ids.length) {
        const linhas = await consultar(`SELECT p.CODIGO AS codigo, p.WAPSTORE_ID AS loja, IFNULL(p.ATIVO, 'S') AS ativo, IFNULL(ic.WAPSTORE_ID, 0) AS atributo, TRIM(IFNULL(ic.ID_EXTERNO, '')) AS externo
              FROM ${B('publico')}.cad_prod p LEFT JOIN ${B('publico')}.itens_grade ig ON ig.GRADE = p.GRADE AND ig.PRODUTO = p.CODIGO AND p.GRADE > 0
              LEFT JOIN ${B('publico')}.itens_carac ic ON ic.CARAC = ig.CARAC AND ic.VALOR = ig.VALOR
             WHERE p.WAPSTORE_ID IN (:ids) ORDER BY p.CODIGO`, { ids });
        for (const l of linhas) {
            const chave = String(l.loja);
            let p = (porLoja.get(chave) || []).find((x) => x.codigo === Number(l.codigo));
            if (!p) { p = { codigo: Number(l.codigo), atributos: [] }; por(porLoja, chave, p); }
            for (const a of [Number(l.atributo) ? String(l.atributo) : '', l.externo]) if (a && !p.atributos.includes(a)) p.atributos.push(a);
        }
    }
    return { porSku, porLoja };
}

/** Códigos SAX de um item (puro): um = achou; vazio = falta ligar; vários = mais de um. */
function achar(conf, item, { porSku, porLoja }) {
    const daIdentificacao = item.sku ? unicos(porSku.get(item.sku.toUpperCase()) || []) : [];
    const daLoja = item.produto_loja ? unicos((porLoja.get(item.produto_loja) || []).filter((p) => !item.variacao || p.atributos.includes(item.variacao)).map((p) => p.codigo)) : [];
    const [primeiro, segundo] = conf.formatoProduto === 'SKU' || !item.variacao ? [daIdentificacao, daLoja] : [daLoja, daIdentificacao];
    if (primeiro.length <= 1) return primeiro.length ? primeiro : segundo;
    const dosDois = primeiro.filter((c) => segundo.includes(c));
    return dosDois.length === 1 ? dosDois : primeiro;
}

/** Kits dos itens: Map(posicao → código do cad_padr). */
async function kitsDos(conf, itens) {
    const mapa = new Map();
    for (const i of itens.filter((x) => x.kit)) {
        const buscas = [i.sku ? ['TRIM(NUM_ORIGINAL) = :v', i.sku] : null, i.produto_loja ? ['WAPSTORE_ID = :v', Number(i.produto_loja)] : null];
        if (conf.formatoProduto !== 'SKU') buscas.reverse();
        for (const b of buscas.filter(Boolean)) {
            const l = await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_padr WHERE ${b[0]} ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 1`, { v: b[1] });
            if (l.length) { mapa.set(i.posicao, Number(l[0].c)); break; }
        }
    }
    return mapa;
}

/** Itens do kit pelo cadastro (puro): o valor do item rateado pelo valor de cada produto; o último leva a sobra. */
function ratearKit(item, filhos, padronizado) {
    const total = r2(item.quantidade * item.unitario);
    const soma = filhos.reduce((s, f) => s + (Number(f.total) || 0), 0);
    let resto = total;
    return filhos.map((f, k) => {
        const parte = k === filhos.length - 1 ? resto : r2(total * (soma > 0 ? (Number(f.total) || 0) / soma : 1 / filhos.length));
        resto = r2(resto - parte);
        const quantidade = Number(f.quantidade) * item.quantidade;
        return { produto: Number(f.produto), quantidade, unitario: r7(parte / quantidade), bruto: parte, padronizado, nome: item.nome };
    });
}

const nomeItem = (i) => `${[i.sku ? `SKU ${i.sku}` : '', i.produto_loja ? `código ${i.produto_loja}` : '', i.variacao ? `variação ${i.variacao}` : ''].filter(Boolean).join(', ') || 'sem código'} (${i.nome})`;

/**
 * Itens (conversao.itens) → { linhas: [{ produto, quantidade, unitario, bruto, padronizado, nome }], problemas, avisos,
 * faltam: [posições sem produto ou com mais de um] }.
 */
async function dosItens(conf, itens) {
    const problemas = [];
    const avisos = [];
    const linhas = [];
    const faltam = [];
    const kits = await kitsDos(conf, itens);
    const c = await candidatos(itens.flatMap((i) => (i.kit ? i.filhos : [i])));
    const ligar = (i, padronizado) => {
        if (!(i.quantidade > 0)) { problemas.push(`Item ${nomeItem(i)} sem quantidade`); return; }
        const p = achar(conf, i, c);
        if (p.length === 1) { linhas.push({ produto: p[0], quantidade: i.quantidade, unitario: i.unitario, bruto: r2(i.quantidade * i.unitario), padronizado, nome: i.nome }); return; }
        faltam.push(i.posicao);
        problemas.push(p.length ? `Mais de um produto do MaestriaTech para ${nomeItem(i)}: ${p.slice(0, 5).join(', ')}. Use "Ligar produto" para escolher o certo`
            : `Produto não encontrado: ${nomeItem(i)}. Use "Ligar produto" neste pedido`);
    };
    for (const i of itens) {
        if (!i.kit) { ligar(i, 0); continue; }
        const kit = kits.get(i.posicao) || 0;
        if (i.filhos.length) {
            if (!kit) avisos.push(`Kit ${nomeItem(i)} não está no cadastro de padronizados: os produtos entraram sem o kit`);
            i.filhos.forEach((f) => ligar(f, kit));
            continue;
        }
        if (!(i.quantidade > 0)) { problemas.push(`Item ${nomeItem(i)} sem quantidade`); continue; }
        const filhos = kit ? (await consultar(`SELECT PROD_SERV AS produto, QUANTIDADE AS quantidade, IFNULL(VALOR_TOTAL, 0) AS total FROM ${B('publico')}.ite_padr WHERE PADRONIZADO = :p ORDER BY SEQ`, { p: kit }))
            .filter((f) => Number(f.produto) > 0 && Number(f.quantidade) > 0) : [];
        if (filhos.length) linhas.push(...ratearKit(i, filhos, kit));
        else problemas.push(`Kit ${nomeItem(i)} sem os produtos no pedido e sem cadastro em Padronizados: confira a Identificação 1 do kit`);
    }
    return { linhas, problemas, avisos, faltam };
}

module.exports = { dosItens, candidatos, achar, kitsDos, ratearKit, nomeItem };
