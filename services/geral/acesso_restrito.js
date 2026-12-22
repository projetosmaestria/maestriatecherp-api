const fetch = require('node-fetch');
const { limpar: limparDocumento } = require('../../utils/documentos'); // CPF/CNPJ com letras (CNPJ alfanumérico)
const { ErroEmpresa } = require('./empresa_cnpj');

/*
 * "Acesso restrito": confere o e-mail e a senha na Xkey (saxwebv2, POST saxweb_app/empresas), que só aceita
 * usuários ativos da Xkey (empresa 1) nos grupos liberados (admin, Suporte, Supervisor, Desenvolvedor), e devolve
 * as empresas habilitadas no SaxWeb. Vale nos dois caminhos: sem CNPJ (POST /auth/restrito, a lista para o front
 * escolher a empresa) e com CNPJ (POST /auth com modo 'admin'). A entrada na empresa escolhida continua pelo login
 * de sempre (POST /auth/empresa + POST /auth com modo 'admin'); empresas com servidor próprio (url_node) conferem
 * o login de novo na API delas, que ainda usa o api/v2/login.php (sem a regra dos grupos) até ser atualizada.
 *
 * URL: XKEY_EMPRESAS_URL ou, sem ela, a do XKEY_EMPRESA_URL trocando o /banco final por /empresas.
 */

const URL_PADRAO = 'https://app.xkeysti.com.br/v2/saxweb_app/empresas';
const MSG_SEM_ACESSO = 'E-mail ou senha inválidos, ou usuário sem permissão para o acesso restrito.';

function urlEmpresas() {
    if (process.env.XKEY_EMPRESAS_URL) return process.env.XKEY_EMPRESAS_URL;
    const banco = String(process.env.XKEY_EMPRESA_URL || '').trim();
    return /\/banco\/?$/.test(banco) ? banco.replace(/\/banco\/?$/, '/empresas') : URL_PADRAO;
}

async function listarEmpresas(email, senha) {
    email = String(email || '').trim();
    senha = String(senha || '');
    if (!email || !senha) throw new ErroEmpresa('Informe o e-mail e a senha.', 401);

    let resposta;
    try {
        resposta = await fetch(urlEmpresas(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ email, password: senha }),
            timeout: 15000,
        });
    } catch (erro) {
        console.error('[Acesso restrito] Falha ao consultar a Xkey:', erro.message);
        throw new ErroEmpresa('Não foi possível conferir o acesso agora. Tente novamente em instantes.', 503);
    }

    let json = null;
    try { json = await resposta.json(); } catch (e) { /* resposta sem JSON */ }
    // Senha errada ou usuário fora dos grupos liberados (Tentativas_acesso::equipe_restrita): a Xkey não diz qual dos dois
    if (resposta.status === 401) throw new ErroEmpresa((json && json.msg) || MSG_SEM_ACESSO, 401);
    // 5 senhas erradas em 1 hora: a Xkey diz quanto falta e quem pode limpar as tentativas
    if (resposta.status === 429) {
        throw new ErroEmpresa((json && json.msg) || 'Muitas tentativas em pouco tempo. Aguarde alguns instantes e tente novamente.', 429);
    }
    if (!resposta.ok || !json || json.login !== 'success' || !Array.isArray(json.empresas)) {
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
