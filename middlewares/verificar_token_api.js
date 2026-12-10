const crypto = require('crypto');
const contexto = require('../utils/contexto_requisicao');
const bancoEmpresa = require('../utils/banco_empresa');
const empresas = require('../services/geral/empresa_cnpj');
const APISaxService = require('../services/geral/api_sax');
const jwt = require('jsonwebtoken');
const integracao = require('../services/geral/token_integracao');

/*
 * Autorização só pelo token da aplicação (header token-api-sax), sem JWT de usuário: para programas que rodam sem
 * login, como o agente de impressão de etiquetas (agente-impressao).
 * Várias empresas (padrão): a empresa vem do prefixo /cnpj/<cnpj>/ da URL (middlewares/identificar_empresa.js) e o
 * token enviado precisa ser o token_api dessa empresa na Xkey. Banco único (legado, MULTI_EMPRESA=N): vale um token
 * ativo da tabela api_sax. Sem a empresa na URL a requisição é recusada.
 * Também aceita o JWT de um token de integração (POST /auth/integracao, services/geral/token_integracao.js), com as
 * mesmas conferências do verificarjwt (token ativo, validade, usuário de integração, IP e limite por minuto).
 */

function iguais(a, b) {
    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const recusar = (res, mensagem, status = 401) => res.status(status).json({ auth: false, codigo: 'aplicacao_nao_autorizada', message: mensagem });

module.exports = async function (req, res, next) {
    try {
        const jwtEnviado = req.headers['x-access-token'];
        if (jwtEnviado) {
            let decoded = null;
            try { decoded = jwt.verify(jwtEnviado, process.env.SECRET); } catch (e) { decoded = null; /* segue pelo token-api-sax */ }
            if (decoded && decoded.tipo === 'integracao') {
                const reg = await integracao.porId(decoded.token_id);
                integracao.conferir(reg, { ip: req.ip, forma: 'JWT' });
                integracao.limitar(reg);
                integracao.registrarUso(reg, req.ip, 'JWT');
                req.autorizadoPorTokenApi = true;
                req.integracao = { id: reg.ID, descricao: reg.DESCRICAO || '', forma: 'JWT' };
                return next();
            }
        }
        const enviado = String(req.headers['token-api-sax'] || '').trim();
        if (!enviado) return recusar(res, 'Nenhum token de API enviado (header token-api-sax).');

        if (bancoEmpresa.multiEmpresa()) {
            const dados = contexto.atual();
            if (!dados || !dados.empresa) return recusar(res, 'Informe a empresa na URL: /cnpj/<cnpj>/...');
            const esperado = await empresas.tokenApi(dados.empresa.cnpj);
            if (!esperado || !iguais(enviado, esperado)) return recusar(res, 'Aplicação não autorizada.');
        } else {
            const token = await APISaxService.token(enviado);
            if (!token) return recusar(res, 'Aplicação não autorizada.');
        }
        req.autorizadoPorTokenApi = true;
        next();
    } catch (erro) {
        if (erro instanceof integracao.ErroToken) {
            if (erro.extra && erro.extra.retryAfter) res.set('Retry-After', String(erro.extra.retryAfter));
            return res.status(erro.status).json({ auth: false, codigo: erro.codigo, message: erro.message });
        }
        console.error('Erro ao validar o token da aplicação:', erro && erro.message ? erro.message : erro);
        if (res.headersSent) return;
        const status = erro && erro.status ? erro.status : 500;
        res.status(status).json({ auth: false, message: status === 500 ? 'Não foi possível validar o acesso. Tente novamente.' : erro.message });
    }
};
