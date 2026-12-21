const prontaEntrega = require('../../services/integracao/demander/pronta_entrega');

/*
 * POST /integracao/demander/pronta-entrega (e a cópia no caminho da ServiceAPI do desktop, /sax/demander/ws-pronta-entrega):
 * pedido enviado pela Demander. Público (sem verificarjwt): o Basic auth de Parâmetros > Parâmetros da API identifica
 * quem envia; a empresa (base) vem do /cnpj/<cnpj> da URL. Regras em services/integracao/demander/pronta_entrega.js.
 * Respostas no formato do desktop: { retorno, xmlnfe, codclientezada } + mensagem.
 */

/** Corpo em JSON ou em texto (o desktop lia o corpo cru, sem exigir o Content-Type). */
function corpoDe(req) {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && Object.keys(req.body).length) return req.body;
    const cru = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : (typeof req.body === 'string' ? req.body : '');
    if (!cru.trim()) return {};
    try { return JSON.parse(cru); } catch (e) {
        throw new prontaEntrega.ErroProntaEntrega(422, 'O corpo deve ser um JSON { "arquivo": [linhas] }.');
    }
}

module.exports.receber = async function (req, res) {
    const inicio = Date.now();
    let empresaId = 0;
    try {
        const r = await prontaEntrega.receber({ authorization: req.headers.authorization, corpo: corpoDe(req), ip: req.ip, });
        empresaId = r.empresaId;
        prontaEntrega.registrarLog({ empresaId, status: r.status, duracaoMs: Date.now() - inicio, resumo: r.status >= 400 ? r.corpo.mensagem : r.corpo.retorno });
        return res.status(r.status).json(r.corpo);
    } catch (erro) {
        const previsto = erro instanceof prontaEntrega.ErroProntaEntrega;
        const status = previsto ? erro.status : 500;
        if (!previsto) console.error('[demander] pronta entrega:', erro && erro.message);
        const mensagem = previsto ? erro.message : 'Erro ao processar o pedido enviado pela Demander.';
        prontaEntrega.registrarLog({ empresaId, status, duracaoMs: Date.now() - inicio, resumo: mensagem });
        if (erro.pedirLogin) res.set('WWW-Authenticate', 'Basic realm="MaestriaTech - Demander", charset="UTF-8"');
        if (erro.retryAfter) res.set('Retry-After', String(erro.retryAfter));
        return res.status(status).json({ retorno: mensagem, mensagem });
    }
};
