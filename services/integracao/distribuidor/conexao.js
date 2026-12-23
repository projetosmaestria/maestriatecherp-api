const { criarCliente, chamadaPermitida, ErroDistribuidor } = require('./cliente_http');
const { acessoCompleto } = require('./configuracao');
const conversao = require('./conversao');

/*
 * API Distribuidor — "Testar conexão": pede um token e lê os pedidos de hoje (nada é gravado no SAX nem no distribuidor).
 * Devolve { ok, etapa?, motivo?, pedidos, formas: [códigos], status: [códigos] }. A API do distribuidor não lista as formas de
 * pagamento nem os status: os vistos hoje ajudam a preencher as ligações.
 */

async function testarConexao(conf, opcoes = {}) {
    if (!acessoCompleto(conf)) return { ok: false, etapa: 'acesso', motivo: 'Informe o endereço da API, o usuário, a senha e o identificador.' };
    if (!chamadaPermitida(conf.urlBase, opcoes.env)) {
        return { ok: false, etapa: 'servidor', motivo: 'As chamadas à API Distribuidor estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' };
    }
    const cliente = criarCliente(conf, { ...opcoes, origem: 'testar' });
    let etapa = 'autenticacao';
    try {
        await cliente.renovarToken();
        etapa = 'pedidos';
        const d = new Date();
        const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const lista = await cliente.pedidosDaData(hoje);
        const unicos = (f) => [...new Set(lista.map(f).filter((x) => x !== '' && x !== 0))].sort((a, b) => Number(a) - Number(b));
        return { ok: true, pedidos: lista.length, formas: unicos(conversao.formaPagamento), status: unicos(conversao.status) };
    } catch (erro) {
        if (!(erro instanceof ErroDistribuidor)) throw erro;
        const m = erro.message;
        return { ok: false, etapa: erro.rede ? 'conexao' : etapa, motivo: `${m.charAt(0).toUpperCase()}${m.slice(1)}.`, status: erro.status };
    }
}

module.exports = { testarConexao };
