/*
 * Loja Integrada — preço dos produtos ligados (etapa 4; levantamento, seção 2.1 e defeito 4).
 *
 * Pendência PRECO_PRODUTO no formato do desktop: ID_OBJETO = produto (prioridade 8). Quem põe na fila: o serviço único de
 * preços (services/precos/extensoes.js aoGravarPreco, quando a tabela gravada é a da integração, e aoGravarCusto, com
 * "enviar o custo"), a conferência noturna e o "enviar agora" de Produtos > Mais ações > Loja Integrada.
 *
 * Valores SEMPRE pelo serviço único de preços (services/precos: tabelas.contexto lê prod_tabprecos e o índice do produto
 * indexado; calculo.aplicarIndice) — nada aqui grava preço no SAX. Tabela: "Tabela de preço do produto" da integração
 * (TABELA_PRECO_PRODUTO_ID); sem ela é erro de configuração.
 *
 * Envio: PUT /v1/produto_preco/{id da loja} { cheio, promocional, custo }
 *   cheio        preço da tabela (zerado não vai: erro para o usuário).
 *   promocional  a promoção da tabela quando marcada como promocional, maior que zero, menor que o cheio e dentro da
 *                validade (sem validade = vale sempre); senão null, que tira a promoção da loja. O desktop mandava o
 *                PREÇO CHEIO como promocional e nunca tirava a promoção vencida (defeito 4).
 *   custo        custo médio do produto, só com "Enviar o custo" (ENVIAR_CUSTO, padrão S como o desktop).
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const sn = (v) => texto(v).toUpperCase() === 'S';

class ErroPreco extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

function hojeLocal(agora = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}`;
}
function dataIso(v) {
    if (!v) return '';
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
    const t = texto(v).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
}

/**
 * Corpo do PUT produto_preco (puro). ctx = precos.tabelas.contexto(produto). Devolve { corpo } ou { problema }.
 */
function montar(ctx, tabela, { enviarCusto = true, hoje = hojeLocal() } = {}) {
    if (!ctx) return { problema: 'produto não encontrado no MaestriaTech' };
    const calculo = require('../../precos').calculo;
    const l = (ctx.linhas || []).find((x) => Number(x.TABELA) === Number(tabela));
    if (!l) return { problema: `o produto não tem preço na tabela ${tabela}` };
    const indexado = !!(ctx.produto && ctx.produto.indexado);
    const cheio = r2(calculo.aplicarIndice(l.PRECO, ctx.indice, indexado, 'aplicar'));
    if (!(cheio > 0)) return { problema: `o preço do produto na tabela ${tabela} está zerado` };
    const promocao = r2(calculo.aplicarIndice(l.PROMOCAO, ctx.indice, indexado, 'aplicar'));
    const validade = dataIso(l.VALID_PROM);
    const ativa = sn(l.PROMOCIONAL_MARCADO) && promocao > 0 && promocao < cheio && (!validade || validade >= hoje);
    const corpo = { cheio, promocional: ativa ? promocao : null };
    if (enviarCusto) corpo.custo = r2(calculo.aplicarIndice(ctx.produto && ctx.produto.custo, ctx.indice, indexado, 'aplicar'));
    return { corpo, validade: ativa ? validade : '' };
}

/**
 * Envia os preços. Devolve Map(produto → { ok, nada?, definitivo?, mensagem }). opcoes (testes): { contexto(produtos) → Map,
 * ligados (Map de estoque.idsLigados), hoje }.
 */
async function enviar(conf, http, produtos, opcoes = {}) {
    if (!conf.tabelaPrecoProduto) throw new ErroPreco('A integração não tem a tabela de preço do produto: escolha a tabela em "Preço enviado à loja" na tela da integração', { configuracao: true });
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const ligados = opcoes.ligados || (await require('./estoque').idsLigados(conf.empresaId, lista));
    const resultado = new Map();
    const comCodigo = lista.filter((p) => ligados.get(p) && ligados.get(p).ids.length);
    lista.filter((p) => !comCodigo.includes(p)).forEach((p) => resultado.set(p, { ok: true, nada: true, mensagem: 'produto sem código da loja ou desmarcado para a Loja Integrada nesta empresa: nada a enviar' }));
    const contexto = opcoes.contexto || ((ps) => require('../../precos').tabelas.contexto(ps));
    const ctxs = comCodigo.length ? await contexto(comCodigo) : new Map();
    for (const produto of comCodigo) {
        const m = montar(ctxs.get(produto), conf.tabelaPrecoProduto, { enviarCusto: conf.enviarCusto, hoje: opcoes.hoje });
        if (m.problema) { resultado.set(produto, { ok: false, definitivo: true, mensagem: `Não enviado: ${m.problema}` }); continue; }
        const falhas = [];
        let definitivo = false;
        const ids = ligados.get(produto).ids;
        for (const id of ids) {
            try {
                await http.chamar('PUT', `produto_preco/${encodeURIComponent(id)}`, { corpo: m.corpo });
            } catch (erro) {
                if (erro.status === 404) { definitivo = true; falhas.push(`o produto ${id} não existe na loja (confira o código em Produtos > Mais ações > Loja Integrada)`); } else falhas.push(`a loja recusou o preço do produto ${id}: ${erro.message}`);
            }
        }
        const valor = (v) => String(v.toFixed(2)).replace('.', ',');
        if (falhas.length) {
            const parcial = falhas.length < ids.length ? ' (o preço foi aos demais códigos)' : '';
            resultado.set(produto, { ok: false, definitivo: definitivo && !parcial, mensagem: `Não enviado: ${falhas.join('; ')}${parcial}` });
        }
        else {
            resultado.set(produto, {
                ok: true,
                mensagem: `preço ${valor(m.corpo.cheio)}${m.corpo.promocional !== null ? ` com promoção ${valor(m.corpo.promocional)}${m.validade ? ` até ${m.validade.split('-').reverse().join('/')}` : ''}` : ' sem promoção'}${m.corpo.custo !== undefined ? ` e custo ${valor(m.corpo.custo)}` : ''} enviado`,
            });
        }
    }
    return resultado;
}

module.exports = { enviar, montar, hojeLocal, ErroPreco };
