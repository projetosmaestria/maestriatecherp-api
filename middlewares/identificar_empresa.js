const jwt = require('jsonwebtoken');
const contexto = require('../utils/contexto_requisicao');
const bancoEmpresa = require('../utils/banco_empresa');
const empresas = require('../services/geral/empresa_cnpj');

/*
 * Identifica a empresa (cliente) de cada requisição, antes de todas as rotas (app.js).
 *
 * O front monta a URL da API com o CNPJ: /cnpj/<cnpj>/rota é atendida como /rota. Assim os links e
 * imagens da API (fotos, NF-e) também levam a empresa. Também aceita o header x-empresa e, no login
 * (POST /auth), o campo cnpj do corpo.
 *
 * Padrão (várias empresas):
 *   - com JWT válido, a empresa é a do token (o CNPJ informado, se houver, precisa ser o mesmo: senão 401, novo login);
 *   - sem JWT, a empresa do CNPJ informado (consultada na Xkey, ver services/geral/empresa_cnpj.js);
 *   - sem nenhum dos dois a requisição segue sem empresa e qualquer consulta ao banco é recusada.
 * Com MULTI_EMPRESA=N (banco único, legado) vale o banco do .env.
 */

const PREFIXO_URL = /^\/cnpj\/([A-Za-z0-9]{14})(?=[/?]|$)/;
const ROTAS_LOGIN = ['/auth', '/auth/', '/auth/empresa', '/auth/trocar_senha', '/auth/integracao'];

module.exports = async function (req, res, next) {
    let cnpjInformado = null;
    const prefixo = req.url.match(PREFIXO_URL);
    if (prefixo) {
        cnpjInformado = prefixo[1];
        const resto = req.url.slice(prefixo[0].length);
        req.url = resto.startsWith('/') ? resto : `/${resto}`;
        req.originalUrl = req.url;
    }

    if (!bancoEmpresa.multiEmpresa()) {
        contexto.vincularRequisicao(req);
        return next();
    }

    cnpjInformado = cnpjInformado || req.headers['x-empresa']
        || (req.method === 'POST' && ROTAS_LOGIN.includes(req.path) && req.body && req.body.cnpj) || null;

    try {
        let empresa = null;
        const token = req.headers['x-access-token'];
        let decodificado = null;
        if (token) {
            try { decodificado = jwt.verify(token, process.env.SECRET); } catch (e) { /* verificarjwt responde */ }
        }
        if (decodificado) {
            if (!decodificado.empresa) {
                return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: 'Sessão anterior à troca de servidor. Faça login novamente.' });
            }
            if (cnpjInformado && empresas.normalizarCnpj(cnpjInformado) !== decodificado.empresa.cnpj) {
                return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: 'O acesso informado não pertence a esta empresa. Faça login novamente.' });
            }
            empresa = decodificado.empresa;
        } else if (cnpjInformado) {
            empresa = await empresas.localizar(cnpjInformado);
        }

        if (!empresa) {
            contexto.vincularRequisicao(req);
            return next();
        }

        req.empresa = empresa;
        contexto.executar({ empresa }, () => {
            contexto.vincularRequisicao(req);
            next();
        });
    } catch (erro) {
        if (!erro.status) console.error('[Empresa] Erro ao identificar a empresa:', erro);
        res.status(erro.status || 500).json({ auth: false, message: erro.status ? erro.message : 'Não foi possível identificar a empresa.' });
    }
};
