const { criarCliente, chamadaPermitida, ErroTray } = require('./cliente_http');
const { ErroAcesso } = require('./acesso');
const conversao = require('./conversao');

/*
 * Tray — "Testar conexão": só consulta (nada é gravado na loja).
 *   GET /orders/statuses       situações da loja (as mesmas da lista de escolha da tela)
 *   GET /orders?limit=50       últimos pedidos: conta e mostra as formas de pagamento, os canais e os envios vistos
 *   com o FTP das fotos configurado, entra e sai dele (sem enviar nem apagar nada).
 * Devolve { ok, etapa?, motivo?, situacoes, pedidos, formas_pagamento, canais, transportadoras, ftp, avisos }.
 */

function vistosNosPedidos(pedidos) {
    const formas = new Map();
    const canais = new Map();
    const envios = new Map();
    for (const p of pedidos) {
        const forma = conversao.formaPagamento(p);
        if (forma && !formas.has(forma.toLowerCase())) formas.set(forma.toLowerCase(), { codigo: forma, nome: forma });
        const canal = conversao.canal(p).nome;
        if (canal && !canais.has(canal.toLowerCase())) canais.set(canal.toLowerCase(), { codigo: canal, nome: canal });
        const e = conversao.envio(p);
        if (e.codigo && !envios.has(e.codigo.toLowerCase())) envios.set(e.codigo.toLowerCase(), { codigo: e.codigo, nome: e.nome });
    }
    return { formas: [...formas.values()], canais: [...canais.values()], transportadoras: [...envios.values()] };
}

/** Situações da loja: [{ id, nome, tipo }], sem repetir o nome. */
async function situacoes(cliente) {
    const { itens } = await cliente.listarPaginas('orders/statuses', {}, 'OrderStatuses', { maxPaginas: 10 });
    const lista = new Map();
    for (const s of itens) {
        const nome = conversao.texto(s && s.status);
        if (nome && !lista.has(nome.toUpperCase())) lista.set(nome.toUpperCase(), { id: Number(s.id) || 0, nome, tipo: conversao.texto(s.type).toLowerCase() });
    }
    return [...lista.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

const frase = (t) => `${t.charAt(0).toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}`;

async function testarConexao(conf, opcoes = {}) {
    const avisos = [];
    if (!conf.urlBase) return { ok: false, etapa: 'acesso', motivo: 'Informe o endereço da API da loja.' };
    if (!chamadaPermitida(conf.urlBase, opcoes.env)) {
        return { ok: false, etapa: 'servidor', motivo: 'As chamadas à Tray estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' };
    }
    const cliente = criarCliente(conf, { ...opcoes, origem: 'testar' });
    let lista;
    try {
        lista = await situacoes(cliente);
    } catch (erro) {
        if (!(erro instanceof ErroTray) && !(erro instanceof ErroAcesso)) throw erro;
        return { ok: false, etapa: erro instanceof ErroAcesso || [401, 403].includes(erro.status) ? 'autenticacao' : 'conexao', motivo: frase(erro.message), status: erro.status || 0 };
    }
    let lidos = [];
    let total = 0;
    try {
        const r = await cliente.listarPaginas('orders', { sort: 'id_desc' }, 'Orders', { maxPaginas: 1 });
        lidos = r.itens;
        total = r.total ?? lidos.length;
    } catch (erro) {
        if (!(erro instanceof ErroTray)) throw erro;
        avisos.push(`Não foi possível ler os pedidos: ${erro.message}.`);
    }
    const faltam = [...conf.statusPedido, ...conf.statusOrcamento].filter((s) => !lista.some((x) => x.nome.toUpperCase() === s.toUpperCase()));
    if (lista.length && faltam.length) avisos.push(`Situação que não existe mais na loja: ${faltam.join(', ')}.`);
    let ftp = null;
    if (conf.ftpServidor) {
        try {
            await (opcoes.testarFtp || require('./fotos').testarFtp)(conf);
            ftp = { ok: true };
        } catch (erro) {
            ftp = { ok: false, motivo: erro.message };
            avisos.push(`O FTP das fotos não respondeu: ${erro.message}.`);
        }
    }
    const v = vistosNosPedidos(lidos);
    return { ok: true, situacoes: lista, pedidos: total, formas_pagamento: v.formas, canais: v.canais, transportadoras: v.transportadoras, ftp, avisos };
}

module.exports = { testarConexao, situacoes, vistosNosPedidos };
