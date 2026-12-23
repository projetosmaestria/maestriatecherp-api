const { QueryTypes } = require('sequelize');

/*
 * Commerceplus — estoque dos produtos ligados (decisão 11).
 *
 * Pendência ESTOQUE_PRODUTO no formato do desktop (InserePendenciaIntegracaoCommerceplus): ID_OBJETO = prod_setor.CODIGO
 * (produto no setor, NÃO o produto), VALOR vazio, prioridade 8 (services/estoque/integracoes.js, aviso da rotina única de
 * estoque). A fila (fila.js) descobre o produto; o envio manda o saldo ATUAL.
 *
 * Produto ligado: marcado para a loja na empresa (publico.produto_commerceplus_filial.INTEGRAR_COMMERCEPLUS = 'S'). SKU: os
 * códigos de publico.produto_commerceplus_ids da empresa; sem nenhum, o próprio código do produto (como o desktop).
 *
 * Quantidade: soma, pelos setores de estoque da integração (integracao_commerceplus_setor_e), do cálculo de "Sincronizar
 * estoque" (SINCRONIZAR_ESTOQUE), sempre pela rotina de estoque da API (services/compras/setor.js getEstoqueReal):
 *   ESTOQUE_ATUAL        saldo do setor (funEstoqueAtual). No desktop esta opção caía na fórmula customizada.
 *   ESTOQUE_REAL         fórmula de estoque real dos parâmetros do sistema.
 *   ESTOQUE_CUSTOMIZADO  fórmula da integração (FORMULA_ESTOQUE); vazia = erro de configuração.
 * Negativo vira 0 e a quantidade vai inteira (truncada), como o desktop. Sem setor configurado nada é enviado (erro de
 * configuração): enviar 0 zeraria a loja.
 *
 * Envio (corpo do desktop): PUT /v1/estoques [{ "sku": "...", "quantity": "10" }], um SKU por vez (com vários, a loja não
 * diz qual recusou).
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const r4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;

/** Item do PUT /v1/estoques. */
const linha = (sku, quantidade) => ({ sku: String(sku), quantity: String(quantidade) });

class ErroEstoque extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

/** Fórmula a passar ao getEstoqueReal (null = a do sistema). */
function formulaDoCalculo(conf) {
    if (conf.calculoEstoque === 'ESTOQUE_REAL') return null;
    if (conf.calculoEstoque === 'ESTOQUE_CUSTOMIZADO') {
        if (!String(conf.formulaEstoque || '').trim()) throw new ErroEstoque('A fórmula de estoque customizada da integração está vazia: informe a fórmula ou escolha outro cálculo de estoque', { configuracao: true });
        return String(conf.formulaEstoque);
    }
    return 'funEstoqueAtual';
}

/** SKUs dos produtos ligados da empresa: Map(produto → { ids: [..] }). produtos = null → todos. */
async function idsLigados(empresaId, produtos = null) {
    const lista = produtos ? [...new Set(produtos.map(Number).filter((n) => n > 0))] : null;
    if (lista && !lista.length) return new Map();
    const linhas = await consultar(`SELECT f.PRODUTO_ID AS produto, TRIM(IFNULL(i.COMMERCEPLUS_ID, '')) AS id
          FROM (SELECT DISTINCT PRODUTO_ID FROM ${B('publico')}.produto_commerceplus_filial
                 WHERE EMPRESA_ID = :empresa AND INTEGRAR_COMMERCEPLUS = 'S' AND PRODUTO_ID > 0 ${lista ? 'AND PRODUTO_ID IN (:lista)' : ''}) f
          JOIN ${B('publico')}.cad_prod p ON p.CODIGO = f.PRODUTO_ID
          LEFT JOIN ${B('publico')}.produto_commerceplus_ids i ON i.PRODUTO_ID = f.PRODUTO_ID AND i.EMPRESA_ID = :empresa
         ORDER BY f.PRODUTO_ID, i.ID`, { empresa: Number(empresaId), lista });
    const mapa = new Map();
    for (const l of linhas) {
        const p = Number(l.produto);
        if (!mapa.has(p)) mapa.set(p, { ids: [] });
        if (l.id && l.id !== '0' && !mapa.get(p).ids.includes(String(l.id))) mapa.get(p).ids.push(String(l.id));
    }
    for (const [p, l] of mapa) if (!l.ids.length) l.ids.push(String(p));
    return mapa;
}

/** Setores de estoque da integração (códigos). Sem nenhum: erro de configuração. */
async function setoresDa(conf, informados = null) {
    const setores = (informados || (await require('./configuracao').setoresEstoque(conf.id))).map((s) => Number(s.setor || s)).filter((n) => n > 0);
    if (!setores.length) throw new ErroEstoque('A integração não tem setor de estoque: escolha os setores em "Estoque enviado à loja" na tela da integração', { configuracao: true });
    return setores;
}

/** Saldo de um produto nos setores da integração (cadastro do produto na loja). */
async function saldo(conf, produto) {
    return saldoDoProduto(conf, produto, await setoresDa(conf));
}

/** Saldo a enviar (soma dos setores da integração; negativo = 0; inteiro). opcoes.estoqueReal para testes. */
async function saldoDoProduto(conf, produto, setores, { estoqueReal = null } = {}) {
    const calcular = estoqueReal || require('../../compras/setor').getEstoqueReal;
    const formula = formulaDoCalculo(conf);
    let total = 0;
    for (const s of setores) total += Number(await calcular(Number(produto), Number(s), conf.empresaId, 'S', formula)) || 0;
    return Math.max(0, Math.trunc(r4(total)));
}

/**
 * Envia o estoque dos produtos. Devolve Map(produto → { ok, nada?, definitivo?, mensagem, quantidade }). Erro de
 * configuração (sem setor, fórmula vazia) vale para todos: ErroEstoque com configuracao = true.
 */
async function enviar(conf, http, produtos, opcoes = {}) {
    const resultado = new Map();
    const setores = await setoresDa(conf, opcoes.setores);
    formulaDoCalculo(conf);
    const ligados = opcoes.ligados || (await idsLigados(conf.empresaId, produtos));
    for (const produto of [...new Set(produtos.map(Number))]) {
        const l = ligados.get(produto);
        if (!l || !l.ids.length) { resultado.set(produto, { ok: true, nada: true, mensagem: 'produto desmarcado para a Commerceplus nesta empresa: nada a enviar' }); continue; }
        let quantidade;
        try {
            quantidade = await saldoDoProduto(conf, produto, setores, opcoes);
        } catch (erro) {
            resultado.set(produto, { ok: false, mensagem: `Erro ao calcular o estoque: ${erro.message}` });
            continue;
        }
        const falhas = [];
        for (const id of l.ids) {
            try {
                await http.chamar('PUT', 'v1/estoques', { corpo: [linha(id, quantidade)] });
            } catch (erro) {
                falhas.push(`a loja recusou o estoque do produto ${id}: ${erro.mensagemLoja || erro.message}`);
            }
        }
        if (falhas.length) {
            const parcial = falhas.length < l.ids.length ? ` (o estoque ${quantidade} foi aos demais códigos)` : '';
            resultado.set(produto, { ok: false, quantidade, mensagem: `Não enviado: ${falhas.join('; ')}${parcial}` });
        }
        else resultado.set(produto, { ok: true, quantidade, mensagem: `estoque ${quantidade} enviado (${l.ids.length > 1 ? `códigos ${l.ids.join(', ')}` : `código ${l.ids[0]}`} da loja)` });
    }
    return resultado;
}

module.exports = { enviar, saldo, saldoDoProduto, idsLigados, formulaDoCalculo, linha, ErroEstoque };
