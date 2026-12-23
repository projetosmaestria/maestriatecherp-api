const { criarCliente, chamadaPermitida, ErroCommerceplus } = require('./cliente_http');
const { acessoCompleto } = require('./configuracao');
const conversao = require('./conversao');

/*
 * Commerceplus — "Testar conexão": só consulta (nada é gravado na loja).
 *   GET /v1/pedidos (1ª página de cada consulta usada na importação) confere o acesso e conta os pedidos da página;
 *   com o FTP das fotos configurado, entra e sai dele (sem enviar nem apagar nada).
 * A API da loja não lista as instituições de pagamento, os canais nem os tipos de frete: os vistos na 1ª página voltam
 * para ajudar a preencher as ligações.
 * Devolve { ok, etapa?, motivo?, pedidos, orcamentos, formas_pagamento, canais, transportadoras, ftp, avisos }.
 */

function vistosNosPedidos(pedidos) {
    const formas = new Map();
    const canais = new Map();
    const fretes = new Map();
    for (const p of pedidos) {
        const forma = conversao.instituicao(p);
        if (forma && !formas.has(forma)) formas.set(forma, { codigo: forma, nome: '' });
        const c = conversao.canal(p);
        const canal = c.nome || c.cnpj || c.emitente;
        if (canal && !canais.has(canal)) canais.set(canal, { codigo: canal, nome: c.nome, cnpj: c.cnpj });
        const e = conversao.envio(p);
        if (e.codigo && !fretes.has(e.codigo)) fretes.set(e.codigo, { codigo: e.codigo, nome: e.nome });
    }
    return { formas: [...formas.values()], canais: [...canais.values()], transportadoras: [...fretes.values()] };
}

async function testarConexao(conf, opcoes = {}) {
    const avisos = [];
    if (!acessoCompleto(conf)) return { ok: false, etapa: 'acesso', motivo: 'Informe o endereço da API, o usuário e a senha.' };
    if (!chamadaPermitida(conf.urlBase, opcoes.env)) {
        return { ok: false, etapa: 'servidor', motivo: 'As chamadas à Commerceplus estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' };
    }
    const cliente = criarCliente(conf, { ...opcoes, origem: 'testar' });
    const { CONSULTAS } = require('./pedidos');
    const lidos = [];
    const contagem = { pedidos: 0, orcamentos: 0 };
    let primeira = true;
    for (const c of CONSULTAS) {
        try {
            const r = await cliente.chamar('GET', 'v1/pedidos', { query: { ...c.query, pagina: 1 } });
            const lista = Array.isArray(r) ? r : [];
            contagem[c.tipo] += lista.length;
            lidos.push(...lista);
        } catch (erro) {
            if (!(erro instanceof ErroCommerceplus)) throw erro;
            if (primeira) {
                return { ok: false, etapa: [401, 403].includes(erro.status) ? 'autenticacao' : 'conexao', motivo: `${erro.message.charAt(0).toUpperCase()}${erro.message.slice(1)}.`, status: erro.status };
            }
            avisos.push(`Não foi possível ler os ${c.nome}: ${erro.message}.`);
        }
        primeira = false;
    }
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
    return { ok: true, pedidos: contagem.pedidos, orcamentos: contagem.orcamentos, formas_pagamento: v.formas, canais: v.canais, transportadoras: v.transportadoras, ftp, avisos };
}

module.exports = { testarConexao, vistosNosPedidos };
