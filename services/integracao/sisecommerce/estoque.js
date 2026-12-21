const { QueryTypes } = require('sequelize');

/*
 * SIS eCommerce — estoque dos produtos ligados (etapa 3; levantamento, seções 1.1, 2.1 e defeitos 5 e 6).
 *
 * Pendência ESTOQUE_PRODUTO no formato do desktop (InserePendenciaIntegracaoSISeCommerce): ID_OBJETO = produto, VALOR
 * vazio, prioridade 2 (services/estoque/integracoes.js, aviso da rotina única de estoque). O envio manda o saldo ATUAL.
 *
 * Produto ligado: marcado para a loja na empresa (publico.produto_sisecommerce_filial.INTEGRAR_SISECOMMERCE = 'S') e
 * com o código do produto na loja em publico.produto_sisecommerce_ids (mesma empresa). Sem código não há o que enviar.
 *
 * Quantidade: soma, pelos setores de estoque DA INTEGRAÇÃO (principal.integracao_sisecommerce_setor_est pelo ID da
 * integração — o desktop comparava com o código da empresa, defeito 6), do cálculo de "Sincronizar estoque"
 * (SINCRONIZAR_ESTOQUE), sempre pela rotina de estoque da API (services/compras/setor.js getEstoqueReal, a fórmula do
 * desktop TEstoqueReal):
 *   ESTOQUE_ATUAL        saldo do setor (funEstoqueAtual). No desktop esta opção caía na fórmula customizada (o
 *                        "else if" repetia ESTOQUE_REAL).
 *   ESTOQUE_REAL         fórmula de estoque real dos parâmetros do sistema.
 *   ESTOQUE_CUSTOMIZADO  fórmula da integração (FORMULA_ESTOQUE); vazia = erro de configuração.
 * Negativo vira 0 e a quantidade vai inteira (truncada), como o desktop. Sem setor configurado nada é enviado (erro de
 * configuração): enviar 0 zeraria a loja.
 *
 * Envio (corpo do desktop, uIntegracaoSISeCommerce.pas integrarEstoqueProduto): PUT /produtos/{id_sku}
 *   { "produtos": [{ "id_sku": <id_sku>, "qtd": <quantidade> }] }
 * Cada código ligado recebe o mesmo saldo. Produto sem código da loja NÃO é enviado (o desktop mandava o id 0).
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const r4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;

/** id_sku no corpo: número quando só tem dígitos (como o desktop, que o escrevia sem aspas), senão texto. */
const idSku = (id) => (/^\d{1,15}$/.test(String(id)) ? Number(id) : String(id));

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

/** Códigos da loja dos produtos ligados da empresa: Map(produto → { ids: [..], prazo }). produtos = null → todos. */
async function idsLigados(empresaId, produtos = null) {
    const lista = produtos ? [...new Set(produtos.map(Number).filter((n) => n > 0))] : null;
    if (lista && !lista.length) return new Map();
    const linhas = await consultar(`SELECT i.PRODUTO_ID AS produto, TRIM(i.SISECOMMERCE_ID) AS id, IFNULL(f.PRAZO_ADICIONAL, 0) AS prazo
          FROM ${B('publico')}.produto_sisecommerce_ids i
          JOIN ${B('publico')}.produto_sisecommerce_filial f ON f.PRODUTO_ID = i.PRODUTO_ID AND f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_SISECOMMERCE = 'S'
         WHERE i.EMPRESA_ID = :empresa AND TRIM(i.SISECOMMERCE_ID) NOT IN ('', '0') ${lista ? 'AND i.PRODUTO_ID IN (:lista)' : ''}
         ORDER BY i.PRODUTO_ID, i.ID`, { empresa: Number(empresaId), lista });
    const mapa = new Map();
    for (const l of linhas) {
        const p = Number(l.produto);
        if (!mapa.has(p)) mapa.set(p, { ids: [], prazo: Math.max(0, Number(l.prazo) || 0) });
        if (!mapa.get(p).ids.includes(String(l.id))) mapa.get(p).ids.push(String(l.id));
    }
    return mapa;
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
    const setores = (opcoes.setores || (await require('./configuracao').setoresEstoque(conf.id))).map((s) => Number(s.setor || s)).filter((n) => n > 0);
    if (!setores.length) throw new ErroEstoque('A integração não tem setor de estoque: escolha os setores em "Estoque enviado à loja" na tela da integração', { configuracao: true });
    formulaDoCalculo(conf);
    const ligados = opcoes.ligados || (await idsLigados(conf.empresaId, produtos));
    for (const produto of [...new Set(produtos.map(Number))]) {
        const l = ligados.get(produto);
        if (!l || !l.ids.length) { resultado.set(produto, { ok: true, nada: true, mensagem: 'produto sem código da loja ou desmarcado para a SIS eCommerce nesta empresa: nada a enviar' }); continue; }
        let quantidade;
        try {
            quantidade = await saldoDoProduto(conf, produto, setores, opcoes);
        } catch (erro) {
            resultado.set(produto, { ok: false, mensagem: `Erro ao calcular o estoque: ${erro.message}` });
            continue;
        }
        const falhas = [];
        let definitivo = false;
        for (const id of l.ids) {
            try {
                await http.chamar('PUT', `produtos/${encodeURIComponent(id)}`, { corpo: { produtos: [{ id_sku: idSku(id), qtd: quantidade }] } });
            } catch (erro) {
                if (erro.status === 404) { definitivo = true; falhas.push(`o produto ${id} não existe na loja (confira o código em Produtos > Mais ações > SIS eCommerce)`); } else falhas.push(`a loja recusou o estoque do produto ${id}: ${erro.message}`);
            }
        }
        if (falhas.length) {
            const parcial = falhas.length < l.ids.length ? ` (o estoque ${quantidade} foi aos demais códigos)` : '';
            resultado.set(produto, { ok: false, definitivo: definitivo && !parcial, quantidade, mensagem: `Não enviado: ${falhas.join('; ')}${parcial}` });
        }
        else resultado.set(produto, { ok: true, quantidade, mensagem: `estoque ${quantidade} enviado (${l.ids.length > 1 ? `códigos ${l.ids.join(', ')}` : `código ${l.ids[0]}`} da loja)` });
    }
    return resultado;
}

module.exports = { enviar, saldoDoProduto, idsLigados, formulaDoCalculo, idSku, ErroEstoque };
