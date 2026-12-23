const { QueryTypes } = require('sequelize');
const anuncios = require('./anuncios');

/*
 * Tray — preço dos anúncios (decisão 13).
 *
 * PRECO_PRODUTO (ID_OBJETO = produto) pelo serviço único de preços (services/precos: tabela da integração e índice do
 * produto indexado; variação sem linha na tabela usa a da grade); nada aqui grava preço no SAX. PRECO_PADRONIZADO
 * (ID_OBJETO = kit): o valor total do cadastro do serviço padronizado, como o desktop.
 *
 * Corpo: price, cost_price (custo médio), promotional_price, start_promotion e end_promotion. Promoção marcada, maior que
 * zero, menor que o preço e dentro da validade: de hoje até a validade, ou até 31/12/2099 sem validade. O desktop só enviava a
 * promoção SEM validade e com a data final zerada: a com validade nunca chegava à loja. Sem promoção: 0 e datas de ontem, que
 * encerram a que estiver lá. Preço zerado não vai (erro para o usuário).
 */

const SEM_FIM = '2099-12-31';
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const sn = (v) => texto(v).toUpperCase() === 'S';
const moeda = (v) => String(v.toFixed(2)).replace('.', ',');

class ErroPreco extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

function diaLocal(soma = 0, agora = new Date()) {
    const d = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + soma);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function dataIso(v) {
    if (!v) return '';
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
    const t = texto(v).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
}

/** Preço a enviar (puro). ctx = precos.tabelas.contexto(produto). Devolve { cheio, preco, promocao, validade, custo } ou { problema }. */
function montar(ctx, tabela, { hoje = diaLocal() } = {}) {
    if (!ctx) return { problema: 'produto não encontrado no MaestriaTech' };
    const calculo = require('../../precos').calculo;
    const l = (ctx.linhas || []).find((x) => Number(x.TABELA) === Number(tabela));
    if (!l) return { problema: `não há preço na tabela ${tabela}` };
    const indexado = !!(ctx.produto && ctx.produto.indexado);
    const cheio = r2(calculo.aplicarIndice(l.PRECO, ctx.indice, indexado, 'aplicar'));
    if (!(cheio > 0)) return { problema: `o preço na tabela ${tabela} está zerado` };
    const promocao = r2(calculo.aplicarIndice(l.PROMOCAO, ctx.indice, indexado, 'aplicar'));
    const validade = dataIso(l.VALID_PROM);
    const ativa = sn(l.PROMOCIONAL_MARCADO) && promocao > 0 && promocao < cheio && (!validade || validade >= hoje);
    return { cheio, preco: ativa ? promocao : cheio, promocao: ativa, validade: ativa ? validade : '', custo: r2(ctx.produto && ctx.produto.custo) };
}

/** Campos do preço no corpo da loja (puro). */
function campos(m, { hoje = diaLocal(), ontem = diaLocal(-1) } = {}) {
    return {
        price: m.cheio, cost_price: m.custo, promotional_price: m.promocao ? m.preco : 0,
        start_promotion: m.promocao ? hoje : ontem, end_promotion: m.promocao ? (m.validade || SEM_FIM) : ontem,
    };
}

/** Contexto de preço dos produtos, com a linha da grade para a variação sem preço próprio. */
async function contextoProdutos(conf, produtos) {
    const ctxs = await require('../../precos').tabelas.contexto(produtos);
    await require('../magento2/precos').completarComGrade(ctxs, produtos, [conf.tabelaPrecoProduto]);
    return ctxs;
}

function exigirTabela(conf) {
    if (!conf.tabelaPrecoProduto) throw new ErroPreco('A integração não tem a tabela de preço: escolha a tabela em "Estoque e preço" na tela da integração', { configuracao: true });
}

const resumo = (m) => `preço ${moeda(m.cheio)}${m.promocao ? `, promoção ${moeda(m.preco)}${m.validade ? ` até ${m.validade.split('-').reverse().join('/')}` : ''}` : ''}`;

/** Envia os preços dos produtos. Devolve Map(produto → { ok, nada?, definitivo?, mensagem }). opcoes (testes): { ligados, contexto, hoje }. */
async function enviar(conf, http, produtos, opcoes = {}) {
    exigirTabela(conf);
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const ligados = opcoes.ligados || await anuncios.ler(conf.empresaId, 'produto', lista);
    const resultado = new Map();
    const enviaveis = lista.filter((p) => {
        const a = ligados.get(p);
        if (a && a.integrar && a.alvos.length) return true;
        resultado.set(p, { ok: true, nada: true, mensagem: a && a.integrar ? 'produto ainda sem código na loja: o preço vai com o cadastro' : 'produto desmarcado para a Tray nesta empresa: nada a enviar' });
        return false;
    });
    const ctxs = enviaveis.length ? await (opcoes.contexto || ((ps) => contextoProdutos(conf, ps)))(enviaveis) : new Map();
    for (const p of enviaveis) {
        const m = montar(ctxs.get(p), conf.tabelaPrecoProduto, { hoje: opcoes.hoje });
        if (m.problema) { resultado.set(p, { ok: false, definitivo: true, mensagem: `Não enviado: ${m.problema}` }); continue; }
        const { alvos } = ligados.get(p);
        const falhas = await anuncios.alterarTodos(http, alvos, campos(m, opcoes.hoje ? { hoje: opcoes.hoje, ontem: opcoes.ontem } : {}), 'o preço');
        if (falhas.length) resultado.set(p, { ok: false, mensagem: `Não enviado: ${falhas.join('; ')}${falhas.length < alvos.length ? ' (o preço foi aos demais códigos)' : ''}` });
        else resultado.set(p, { ok: true, mensagem: `${resumo(m)} enviado` });
    }
    return resultado;
}

/** Envia o valor dos kits. opcoes (testes): { ligados, valores: Map(kit → valor) }. */
async function enviarKits(conf, http, kits, opcoes = {}) {
    const lista = [...new Set(kits.map(Number).filter((n) => n > 0))];
    const resultado = new Map();
    if (!lista.length) return resultado;
    const ligados = opcoes.ligados || await anuncios.ler(conf.empresaId, 'padronizado', lista);
    const valores = opcoes.valores || new Map((await db().query(`SELECT CODIGO AS c, VALOR_TOTAL AS v FROM ${B('publico')}.cad_padr WHERE CODIGO IN (:lista)`,
        { type: QueryTypes.SELECT, replacements: { lista } })).map((l) => [Number(l.c), r2(l.v)]));
    for (const k of lista) {
        const a = ligados.get(k);
        if (!a || !a.integrar || !a.alvos.length) { resultado.set(k, { ok: true, nada: true, mensagem: 'kit desmarcado para a Tray ou sem código na loja: nada a enviar' }); continue; }
        const valor = valores.get(k) || 0;
        if (!(valor > 0)) { resultado.set(k, { ok: false, definitivo: true, mensagem: 'Não enviado: o valor total do kit está zerado no cadastro' }); continue; }
        const falhas = await anuncios.alterarTodos(http, a.alvos, { price: valor }, 'o preço');
        resultado.set(k, falhas.length ? { ok: false, mensagem: `Não enviado: ${falhas.join('; ')}` } : { ok: true, mensagem: `preço ${moeda(valor)} enviado` });
    }
    return resultado;
}

module.exports = { enviar, enviarKits, montar, campos, contextoProdutos, exigirTabela, diaLocal, ErroPreco, SEM_FIM };
