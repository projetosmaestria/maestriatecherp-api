const fetch = require('node-fetch');
const { limpar: limparDocumento } = require('../../utils/documentos'); // CPF/CNPJ com letras (CNPJ alfanumérico)
const { ErroEmpresa } = require('./empresa_cnpj');

/*
 * "Acesso restrito": confere o e-mail e a senha no app.maestriatech.com.br (POST maestriaerp_app/empresas), que só aceita
 * usuários ativos da Maestria Tech (empresa 1) nos grupos liberados (Maestriaerp_app::RESTRITO_GRUPOS: admin,
 * franqueadora_suporte, desenvolvedor), e devolve as empresas habilitadas no produto Maestria.
 * Vale nos três caminhos: sem CNPJ (POST /auth/restrito), com CNPJ (POST /auth com modo 'admin') e a atualização de
 * banco das empresas (services/geral/atualizar_banco.js).
 *
 * URL: MAESTRIA_EMPRESAS_URL / XKEY_EMPRESAS_URL ou, sem elas, MAESTRIA_EMPRESA_URL / XKEY_EMPRESA_URL trocando o
 * /banco final por /empresas (padrão https://app.maestriatech.com.br/maestriaerp_app/empresas).
 */

const URL_PADRAO = 'https://app.maestriatech.com.br/maestriaerp_app/empresas';
const MSG_SEM_ACESSO = 'E-mail ou senha inválidos, ou usuário sem permissão para o acesso restrito.';

function urlEmpresas() {
    const direta = String(process.env.MAESTRIA_EMPRESAS_URL || '').trim();
    if (direta) return direta;
    const legada = String(process.env.XKEY_EMPRESAS_URL || '').trim();
    if (legada && !/xkeysti\.com\.br|\/saxweb_app\b/i.test(legada)) return legada;
    const banco = String(process.env.MAESTRIA_EMPRESA_URL || process.env.XKEY_EMPRESA_URL || '').trim();
    if (banco && !/xkeysti\.com\.br|\/saxweb_app\b/i.test(banco) && /\/banco\/?$/.test(banco)) {
        return banco.replace(/\/banco\/?$/, '/empresas');
    }
    return URL_PADRAO;
}

async function listarEmpresas(email, senha) {
    email = String(email || '').trim();
    senha = String(senha || '');
    if (!email || !senha) throw new ErroEmpresa('Informe o e-mail e a senha.', 401);

    const url = urlEmpresas();
    console.info(`[Acesso restrito] Conferindo e-mail "${email}" em ${url}`);
    let resposta;
    try {
        resposta = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ email, password: senha }),
            timeout: 15000,
        });
    } catch (erro) {
        console.error(`[Acesso restrito] Falha ao consultar ${url}:`, erro.code || '', erro.message);
        throw new ErroEmpresa('Não foi possível conferir o acesso agora. Tente novamente em instantes.', 503);
    }

    let json = null;
    try { json = await resposta.json(); } catch (e) { /* resposta sem JSON */ }
    console.info(`[Acesso restrito] Retorno de ${url}: HTTP ${resposta.status}, login=${json && json.login}, empresas=${Array.isArray(json && json.empresas) ? json.empresas.length : 'n/a'}${json && json.msg ? `, msg="${json.msg}"` : ''}`);
    // Senha errada ou usuário fora dos grupos liberados (Maestriaerp_app::RESTRITO_GRUPOS)
    if (resposta.status === 401) throw new ErroEmpresa((json && json.msg) || MSG_SEM_ACESSO, 401);
    // 5 senhas erradas em 1 hora: a Xkey diz quanto falta e quem pode limpar as tentativas
    if (resposta.status === 429) {
        throw new ErroEmpresa((json && json.msg) || 'Muitas tentativas em pouco tempo. Aguarde alguns instantes e tente novamente.', 429);
    }
    if (!resposta.ok || !json || json.login !== 'success' || !Array.isArray(json.empresas)) {
        console.error(`[Acesso restrito] Resposta inesperada de ${url}: HTTP ${resposta.status}`, json ? JSON.stringify(json).slice(0, 300) : '(sem JSON)');
        throw new ErroEmpresa('Não foi possível conferir o acesso agora. Tente novamente em instantes.', 503);
    }

    return json.empresas
        .map((e) => ({
            cnpj: limparDocumento(e.cnpj),
            nome: String(e.unidade || e.nome || '').trim(),
            servidor_proprio: e.servidor_proprio === true,
        }))
        .filter((e) => e.cnpj.length === 14)
        .map((e) => ({ ...e, nome: e.nome || e.cnpj }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' }));
}

module.exports = { listarEmpresas, urlEmpresas, MSG_SEM_ACESSO };
