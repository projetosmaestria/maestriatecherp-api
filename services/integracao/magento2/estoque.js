const { QueryTypes } = require('sequelize');

/*
 * Magento 2 — estoque dos produtos ligados (etapa 3; levantamento, decisão 10).
 *
 * Produto ligado: marcado para a integração na empresa (publico.produto_magento2_filial.INTEGRAR_MAGENTO2 = 'S'), ou
 * variação de uma grade marcada (grade_magento2_filial, etapa 6: a variação vai à loja com a grade), e com o SKU da loja
 * em publico.produto_magento2_ids (mesma empresa). Sem SKU não há o que enviar.
 *
 * Quantidade: soma, pelos setores de estoque da integração (principal.integracao_magento2_setor_est), do cálculo
 * escolhido em "Sincronizar estoque" (coluna do desktop SINCRONIZAR_ESTOQUE), sempre pela rotina de estoque da API
 * (services/compras/setor.js getEstoqueReal — a mesma fórmula do desktop, TEstoqueReal):
 *   ESTOQUE_ATUAL        saldo do setor (funEstoqueAtual). O desktop testava ESTOQUE_REAL duas vezes e esta opção caía
 *                        na fórmula customizada (defeito 7 do levantamento): corrigido aqui.
 *   ESTOQUE_REAL         fórmula de estoque real dos parâmetros do sistema (FORMULA_ESTOQUE_REAL).
 *   ESTOQUE_CUSTOMIZADO  fórmula da integração (FORMULA_ESTOQUE); vazia = erro de configuração (o desktop mandava 0).
 * Negativo vira 0. Sem setor configurado nada é enviado (erro de configuração): enviar 0 zeraria a loja.
 *
 * Envio:
 *   MSI     POST /V1/inventory/source-items { sourceItems: [{ sku, source_code: FONTE_ESTOQUE, quantity, status }] } em
 *           lotes de até 100 (lote recusado → um a um, para achar o SKU com problema).
 *   LEGADO  GET /V1/stockItems/{sku} (item_id) + PUT /V1/products/{sku}/stockItems/{itemId} { stockItem: { qty, is_in_stock } }.
 *   is_in_stock / status pelo saldo real (> 0), não mais "sempre em estoque" como o desktop (defeito 7).
 */

const LOTE_MSI = 100;
const r4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });

class ErroEstoque extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

/**
 * Fórmula a passar ao getEstoqueReal (null = a do sistema). Com várias fontes (MSI) o "estoque real" vira o saldo atual
 * (decisão de 20/11/2026): a loja já reserva os pedidos dela, e o estoque real do SAX os descontaria de novo.
 */
function formulaDoCalculo(conf) {
    if (conf.calculoEstoque === 'ESTOQUE_REAL') return conf.modoEstoque === 'MSI' ? 'funEstoqueAtual' : null;
    if (conf.calculoEstoque === 'ESTOQUE_CUSTOMIZADO') {
        if (!String(conf.formulaEstoque || '').trim()) throw new ErroEstoque('A fórmula de estoque customizada da integração está vazia: informe a fórmula ou escolha outro cálculo de estoque', { configuracao: true });
        return String(conf.formulaEstoque);
    }
    return 'funEstoqueAtual';
}

/** SKUs dos produtos ligados da empresa: Map(produto → [skus]). produtos = null → todos os ligados. */
async function skusLigados(empresaId, produtos = null) {
    const lista = produtos ? [...new Set(produtos.map(Number).filter((n) => n > 0))] : null;
    if (lista && !lista.length) return new Map();
    const linhas = await consultar(`SELECT DISTINCT i.PRODUTO_ID AS produto, TRIM(i.MAGENTO2_ID) AS sku
          FROM ${B('publico')}.produto_magento2_ids i
          JOIN ${B('publico')}.cad_prod p ON p.CODIGO = i.PRODUTO_ID
         WHERE i.EMPRESA_ID = :empresa AND TRIM(i.MAGENTO2_ID) NOT IN ('', '0') ${lista ? 'AND i.PRODUTO_ID IN (:lista)' : ''}
           AND (EXISTS (SELECT 1 FROM ${B('publico')}.produto_magento2_filial f WHERE f.PRODUTO_ID = i.PRODUTO_ID AND f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_MAGENTO2 = 'S')
             OR (IFNULL(p.GRADE, 0) > 0 AND EXISTS (SELECT 1 FROM ${B('publico')}.grade_magento2_filial gf WHERE gf.GRADE_ID = p.GRADE AND gf.EMPRESA_ID = i.EMPRESA_ID AND gf.INTEGRAR_MAGENTO2 = 'S')))
         ORDER BY i.PRODUTO_ID`, { empresa: Number(empresaId), lista });
    const mapa = new Map();
    for (const l of linhas) {
        const p = Number(l.produto);
        if (!mapa.has(p)) mapa.set(p, []);
        mapa.get(p).push(String(l.sku));
    }
    return mapa;
}

/** Saldo a enviar de um produto (soma dos setores da integração; negativo = 0). opcoes.estoqueReal para testes. */
async function saldoDoProduto(conf, produto, setores, { estoqueReal = null } = {}) {
    const calcular = estoqueReal || require('../../compras/setor').getEstoqueReal;
    const formula = formulaDoCalculo(conf);
    let total = 0;
    for (const s of setores) total += Number(await calcular(Number(produto), Number(s), conf.empresaId, 'S', formula)) || 0;
    return Math.max(0, r4(total));
}

/**
 * Envia o estoque dos produtos. Devolve Map(produto → { ok, mensagem, quantidade }). Erro de configuração (sem setor,
 * fórmula vazia, MSI sem fonte) vale para todos: ErroEstoque com configuracao = true.
 */
async function enviar(conf, http, produtos, opcoes = {}) {
    const resultado = new Map();
    const setores = (opcoes.setores || (await require('./configuracao').setoresEstoque(conf.id))).map((s) => Number(s.setor || s)).filter((n) => n > 0);
    if (!setores.length) throw new ErroEstoque('A integração não tem setor de estoque: escolha os setores em "Estoque enviado à loja"', { configuracao: true });
    if (conf.modoEstoque === 'MSI' && !conf.fonteEstoque) throw new ErroEstoque('Com o estoque em várias fontes (MSI), informe a fonte de estoque da loja', { configuracao: true });
    formulaDoCalculo(conf);
    const skus = opcoes.skus || (await skusLigados(conf.empresaId, produtos));
    const itens = [];
    for (const produto of produtos.map(Number)) {
        const lista = skus.get(produto) || [];
        if (!lista.length) { resultado.set(produto, { ok: true, nada: true, mensagem: 'produto sem SKU ligado ou desmarcado para a loja nesta empresa: nada a enviar' }); continue; }
        try {
            const quantidade = await saldoDoProduto(conf, produto, setores, opcoes);
            lista.forEach((sku) => itens.push({ produto, sku, quantidade }));
            resultado.set(produto, { ok: true, quantidade, mensagem: '' });
        } catch (erro) {
            resultado.set(produto, { ok: false, mensagem: `Erro ao calcular o estoque: ${erro.message}` });
        }
    }
    const validos = itens.filter((i) => resultado.get(i.produto).ok);
    const falhar = (i, msg) => resultado.set(i.produto, { ok: false, mensagem: msg, quantidade: i.quantidade });
    if (conf.modoEstoque === 'MSI') {
        const corpoDe = (lista) => ({ sourceItems: lista.map((i) => ({ sku: i.sku, source_code: conf.fonteEstoque, quantity: i.quantidade, status: i.quantidade > 0 ? 1 : 0 })) });
        for (let k = 0; k < validos.length; k += LOTE_MSI) {
            const lote = validos.slice(k, k + LOTE_MSI);
            try {
                await http.chamar('POST', 'inventory/source-items', { corpo: corpoDe(lote) });
            } catch (erro) {
                if (lote.length === 1) { falhar(lote[0], `a loja recusou o estoque do SKU ${lote[0].sku}: ${erro.message}`); continue; }
                for (const i of lote) {
                    try { await http.chamar('POST', 'inventory/source-items', { corpo: corpoDe([i]) }); } catch (e) { falhar(i, `a loja recusou o estoque do SKU ${i.sku}: ${e.message}`); }
                }
            }
        }
    } else {
        for (const i of validos) {
            try {
                const item = await http.chamar('GET', `stockItems/${encodeURIComponent(i.sku)}`);
                if (!item || !Number(item.item_id)) { falhar(i, `o SKU ${i.sku} não tem estoque na loja (item_id não encontrado)`); continue; }
                await http.chamar('PUT', `products/${encodeURIComponent(i.sku)}/stockItems/${Number(item.item_id)}`, { corpo: { stockItem: { qty: i.quantidade, is_in_stock: i.quantidade > 0 } } });
            } catch (erro) {
                falhar(i, erro.status === 404 ? `o SKU ${i.sku} não existe na loja` : `a loja recusou o estoque do SKU ${i.sku}: ${erro.message}`);
            }
        }
    }
    for (const [p, r] of resultado) if (r.ok && !r.nada) r.mensagem = `estoque ${String(r.quantidade).replace('.', ',')} enviado (${conf.modoEstoque === 'MSI' ? `fonte ${conf.fonteEstoque}` : 'estoque padrão'})`;
    return resultado;
}

module.exports = { enviar, saldoDoProduto, skusLigados, formulaDoCalculo, ErroEstoque, LOTE_MSI };
