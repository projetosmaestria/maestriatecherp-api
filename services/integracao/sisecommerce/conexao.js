const { criarCliente, chamadaPermitida, ErroSisEcommerce } = require('./cliente_http');
const { acessoCompleto } = require('./configuracao');

/*
 * SIS eCommerce — "Testar conexão": só consulta (nada é gravado na loja).
 *   GET /pedidos?status=<status dos pedidos>&pagina=1     confere o acesso e conta os pedidos da 1ª página
 *   GET /pedidos?status=<status dos orçamentos>&pagina=1  idem, quando configurado
 * A API da loja não lista os status nem as formas de pagamento: os códigos vistos na 1ª página voltam para ajudar a
 * preencher o de-para (forma_de_pagamento_id/nome) e os canais de venda (canal_venda_id/nome).
 * Devolve { ok, etapa?, motivo?, pedidos, orcamentos, formas_pagamento, canais, avisos }.
 */

const texto = (v) => String(v ?? '').trim();

function codigosVistos(pedidos) {
    const formas = new Map();
    const canais = new Map();
    for (const p of pedidos) {
        const pg = (p && p.pagamento) || {};
        const forma = texto(pg.forma_de_pagamento_id);
        if (forma && !formas.has(forma)) formas.set(forma, { codigo: forma, nome: texto(pg.forma_de_pagamento_nome) });
        const canal = texto(p && p.canal_venda_id);
        if (canal && !canais.has(canal)) canais.set(canal, { codigo: canal, nome: texto(p.canal_venda_nome) });
    }
    return { formas: [...formas.values()], canais: [...canais.values()] };
}

async function testarConexao(conf, opcoes = {}) {
    const avisos = [];
    if (!acessoCompleto(conf)) return { ok: false, etapa: 'acesso', motivo: 'Informe o endereço da API, o apelido da loja e o token.' };
    if (!chamadaPermitida(conf.urlBase, opcoes.env)) {
        return { ok: false, etapa: 'servidor', motivo: 'As chamadas à SIS eCommerce estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' };
    }
    const cliente = criarCliente(conf, { ...opcoes, origem: 'testar' });
    const status = [conf.statusPedido, conf.statusOrcamento].map(Number).filter((x) => x > 0);
    const consultas = status.length ? status : [1];
    const lidos = [];
    const contagem = {};
    for (const s of consultas) {
        try {
            const r = await cliente.chamar('GET', 'pedidos', { query: { status: s, pagina: 1 } });
            const lista = r && Array.isArray(r.pedidos) ? r.pedidos : [];
            contagem[s] = lista.length;
            lidos.push(...lista);
        } catch (erro) {
            if (!(erro instanceof ErroSisEcommerce)) throw erro;
            if (!lidos.length && s === consultas[0]) {
                return { ok: false, etapa: [401, 403].includes(erro.status) ? 'autenticacao' : 'conexao', motivo: `${erro.message.charAt(0).toUpperCase()}${erro.message.slice(1)}.`, status: erro.status };
            }
            avisos.push(`Não foi possível ler os pedidos com o status ${s}: ${erro.message}.`);
        }
    }
    if (!status.length) avisos.push('Informe o código do status dos pedidos e o dos orçamentos (os códigos de status são os da loja).');
    const vistos = codigosVistos(lidos);
    return {
        ok: true,
        pedidos: conf.statusPedido ? contagem[conf.statusPedido] ?? null : null,
        orcamentos: conf.statusOrcamento ? contagem[conf.statusOrcamento] ?? null : null,
        formas_pagamento: vistos.formas, canais: vistos.canais, avisos,
    };
}

module.exports = { testarConexao, codigosVistos };
