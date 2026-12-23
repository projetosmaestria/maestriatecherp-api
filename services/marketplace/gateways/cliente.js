const http = require('../mercado_livre/http');
const config = require('./config');

/*
 * Conciliação marketplace — chamadas ao Pagar.me (API v5) e à conta do Mercado Pago, pela porta única de saída
 * (mercado_livre/http.js). Só leitura: nada é cobrado, estornado ou alterado no Pagar.me. A chave vai só no cabeçalho.
 *
 * Tempo: o front desiste em 60 s; cada chamada espera no máximo 15 s e tenta de novo uma vez.
 */

const REDE = { tempoLimite: 15000, tentativas: 2 };

class ErroGateway extends Error {
    /** codigo: 'credencial' (chave recusada), 'recebedores' (escolher um) ou '' */
    constructor(mensagem, status = 422, codigo = '', detalhes = null) {
        super(mensagem);
        this.status = status;
        this.codigo = codigo;
        this.detalhes = detalhes;
    }
}

function exigirConfigurado(plataforma, env = process.env) {
    const faltam = config.pendencias(plataforma, env);
    if (faltam.length) {
        throw new ErroGateway(`A conexão com o ${config.PLATAFORMAS[plataforma].nome} ainda não está liberada no servidor da API (falta: ${faltam.join(', ')}). Avise o suporte da MaestriaTech.`, 503);
    }
    return config.ler(plataforma, env);
}

/** Erro da API externa em mensagem para o usuário, sem nada da chave. */
function traduzir(erro, plataforma) {
    if (!(erro instanceof http.ErroMarketplace)) return erro;
    const { nome, credencial } = config.PLATAFORMAS[plataforma];
    if (erro.status === 401 || erro.status === 403) {
        return new ErroGateway(`O ${nome} recusou ${credencial} (${erro.status}). Confira se está ativa, se é da conta certa e se o ${nome} não limita os endereços IP que podem usá-la.`, 409, 'credencial');
    }
    if (erro.status === 429) return new ErroGateway(`O ${nome} limitou a quantidade de consultas. Espere um minuto e busque de novo: o que já veio está gravado.`, 503);
    if (!erro.status) return new ErroGateway(`O ${nome} não respondeu. Tente de novo em alguns minutos.`, 502);
    const outro = new ErroGateway(`O ${nome} respondeu com erro (${erro.status}). Tente de novo em alguns minutos.`, 502);
    outro.externo = erro.status;
    return outro;
}

// ---------------------------------------------------------------- Pagar.me

async function pagarme(chave, caminho, query = {}, { env = process.env } = {}) {
    const c = exigirConfigurado('PAGAR.ME', env);
    const u = new URL(`${c.apiUrl}${caminho}`);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
    try {
        const r = await http.requisitar({ url: u.toString(), headers: { Authorization: `Basic ${Buffer.from(`${chave}:`).toString('base64')}` }, ...REDE });
        return r.dados || {};
    } catch (erro) {
        throw traduzir(erro, 'PAGAR.ME');
    }
}

/** Recebedores da conta (até 1000). */
async function recebedores(chave, o = {}) {
    const lista = [];
    for (let page = 1; page <= 10; page++) {
        const r = await pagarme(chave, '/recipients', { page, size: 100 }, o);
        const itens = Array.isArray(r.data) ? r.data : [];
        lista.push(...itens);
        if (itens.length < 100) break;
    }
    return lista.map((x) => ({ id: String(x.id || ''), nome: String(x.name || ''), situacao: String(x.status || '') })).filter((x) => x.id);
}

/**
 * Recebíveis pagos ao recebedor num dia. created_since vai sempre: sem ele o Pagar.me só olha os 6 últimos meses e as
 * últimas parcelas das vendas longas ficariam de fora.
 */
async function recebiveisDoDia(chave, { recebedor, dia }, o = {}) {
    const criados = new Date(Date.parse(`${dia}T00:00:00Z`) - 3 * 366 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const lista = [];
    const vistos = new Set();
    let cursor = '';
    for (let n = 0; n < 100; n++) {
        const r = await pagarme(chave, '/payables', {
            status: 'paid', recipient_id: recebedor, payment_date_since: `${dia}T00:00:00Z`, payment_date_until: `${dia}T23:59:59Z`,
            created_since: `${criados}T00:00:00Z`, size: 1000, forward_cursor: cursor,
        }, o);
        const itens = Array.isArray(r.data) ? r.data : [];
        lista.push(...itens);
        const proximo = String((r.paging && r.paging.forward_cursor) || '');
        if (!itens.length || !proximo || vistos.has(proximo)) break;
        vistos.add(proximo);
        cursor = proximo;
    }
    return lista;
}

/** Cobrança do recebível (traz o número do pedido na loja); null quando o Pagar.me não a encontra. */
async function cobranca(chave, id, o = {}) {
    try {
        return await pagarme(chave, `/charges/${encodeURIComponent(id)}`, {}, o);
    } catch (erro) {
        if (erro.externo === 404) return null;
        throw erro;
    }
}

// ---------------------------------------------------------------- Mercado Pago

/** Conta dona do access token: { id, apelido }. */
async function contaMercadoPago(acesso, { env = process.env } = {}) {
    const c = exigirConfigurado('MERCADO_PAGO', env);
    try {
        const { dados } = await http.requisitar({ url: `${c.apiUrl}/users/me`, token: acesso, ...REDE });
        return { id: String((dados && dados.id) || ''), apelido: String((dados && dados.nickname) || '') };
    } catch (erro) {
        throw traduzir(erro, 'MERCADO_PAGO');
    }
}

module.exports = { ErroGateway, REDE, exigirConfigurado, traduzir, recebedores, recebiveisDoDia, cobranca, contaMercadoPago };
