const auditoria = require('../../utils/auditoria');
const configuracao = require('../../services/integracao/anymarket/configuracao');
const webhook = require('../../services/integracao/anymarket/webhook');
const { ErroAnyMarket } = require('../../services/integracao/anymarket/cliente_http');
const base = require('./anymarket');

/*
 * AnyMarket — notificações em tempo real (etapa 4, services/integracao/anymarket/webhook.js).
 *
 *   POST   /integracao/anymarket/webhook/:chave         público: a AnyMarket avisa que um pedido mudou      (sem login)
 *   GET    /integracao/anymarket/empresa/:id/webhook    situação (confere a regra na AnyMarket)             1014.01 / 315.01
 *   POST   /integracao/anymarket/empresa/:id/webhook    ativa (cadastra ou atualiza a regra)                1014.03 / 315.03
 *   DELETE /integracao/anymarket/empresa/:id/webhook    desativa (apaga a regra)                            1014.03 / 315.03
 */

/** Responde na hora (a AnyMarket espera só 1,5 s) e processa depois. */
module.exports.receber = async function (req, res) {
    let r;
    try {
        r = await webhook.identificar(req.params.chave, req.headers[webhook.CABECALHO]);
    } catch (erro) {
        console.error('Webhook AnyMarket: erro ao identificar a chave', erro.message);
        return res.status(500).json({ message: 'Erro ao processar a notificação.' });
    }
    if (r.status === 404) return res.status(404).json({ message: 'Notificação não encontrada.' });
    if (r.status === 401) return res.status(401).json({ message: 'Código da notificação inválido.' });
    res.status(200).json({ recebido: true });
    webhook.notificacao(r.conf, req.body || {})
        .catch((erro) => console.error('Webhook AnyMarket: erro ao tratar a notificação', erro && erro.message));
};

function erroParaResposta(res, erro, acao) {
    if (erro instanceof webhook.ErroWebhook || erro instanceof configuracao.ErroConfiguracao) return res.status(erro.status || 409).json({ message: erro.message });
    if (erro instanceof ErroAnyMarket) return res.status(502).json({ message: `Não foi possível ${acao} na AnyMarket: ${erro.message}.` });
    console.error(`Erro em anymarket_webhook (${acao}):`, erro && erro.message);
    return res.status(500).json({ message: `Erro ao ${acao}.` });
}

module.exports.situacao = async function (req, res) {
    try {
        if (!await base.temPermissao(req, 'consultar')) return base.semPermissao(res, 'consultar a integração AnyMarket', 'consultar');
        if (!await base.empresaExiste(req.params.id, req)) return res.status(404).json({ message: base.NAO_LIBERADA });
        const conf = await configuracao.configuracao(req.params.id);
        res.json(await webhook.situacao(conf));
    } catch (erro) {
        erroParaResposta(res, erro, 'consultar as notificações');
    }
};

async function alterar(req, res, ativar) {
    const acao = ativar ? 'ativar as notificações' : 'desativar as notificações';
    try {
        if (!await base.temPermissao(req, 'alterar')) return base.semPermissao(res, 'alterar a integração AnyMarket', 'alterar');
        if (!await base.empresaExiste(req.params.id, req)) return res.status(404).json({ message: base.NAO_LIBERADA });
        const conf = await configuracao.configuracao(req.params.id);
        if (!conf) return res.status(409).json({ message: 'Salve a configuração da integração antes.' });
        const antes = !!(conf.webhook && conf.webhook.regra);
        const r = ativar ? await webhook.ativar(conf) : await webhook.desativar(conf);
        if (antes !== r.ativo) {
            await auditoria.registrar(req, {
                ...base.LOG, registroId: Number(req.params.id), acao: 'A', descricao: `empresa ${req.params.id}`,
                antes: { webhook: antes ? 'Ativas' : 'Desativadas' }, depois: { webhook: r.ativo ? 'Ativas' : 'Desativadas' },
                rotulos: { ...base.LOG.rotulos, webhook: 'Notificações em tempo real' },
            });
        }
        res.json({ message: r.ativo ? 'Notificações em tempo real ativadas.' : 'Notificações em tempo real desativadas.', data: await webhook.situacao(await configuracao.configuracao(req.params.id), { consultar: false }) });
    } catch (erro) {
        erroParaResposta(res, erro, acao);
    }
}

module.exports.ativar = (req, res) => alterar(req, res, true);
module.exports.desativar = (req, res) => alterar(req, res, false);
