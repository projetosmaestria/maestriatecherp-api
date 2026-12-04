const fetch = require('node-fetch');
const { ErroEmpresa } = require('./empresa_cnpj');

/*
 * "Acesso restrito": confere o e-mail e a senha no app.maestriatech.com.br (POST api/login.php) e só libera quem está
 * no grupo admin da própria MaestriaTech. Os grupos do app são por empresa (cada empresa cliente tem o seu "admin"),
 * então vale só o grupo da empresa MAESTRIA_EMPRESA_ID (grupos_empresa da resposta): admin de cliente não entra.
 * Devolve as unidades a que o usuário está vinculado no app (CNPJ e nome), para a escolha da empresa.
 *
 * Vale nos três caminhos: sem CNPJ (POST /auth/restrito, a lista para o front escolher a empresa), com CNPJ (POST /auth
 * com modo 'admin') e a atualização de banco das empresas (services/geral/atualizar_banco.js). A entrada na empresa
 * escolhida continua pelo login de sempre (POST /auth/empresa + POST /auth com modo 'admin').
 *
 * .env:
 *   MAESTRIA_LOGIN_URL         endereço do login (padrão https://app.maestriatech.com.br/api/login.php)
 *   MAESTRIA_EMPRESA_ID        id da empresa MaestriaTech no app (obrigatório: sem ele ninguém entra)
 *   MAESTRIA_RESTRITO_GRUPOS   grupos liberados, separados por vírgula (padrão "admin"; sem diferenciar maiúsculas)
 */

const URL_PADRAO = 'https://app.maestriatech.com.br/api/login.php';
const MSG_SEM_ACESSO = 'E-mail ou senha inválidos, ou usuário sem permissão para o acesso restrito.';
const MSG_INDISPONIVEL = 'Não foi possível conferir o acesso agora. Tente novamente em instantes.';

function urlLogin() {
    return String(process.env.MAESTRIA_LOGIN_URL || '').trim() || URL_PADRAO;
}

function empresaMaestria() {
    const id = Number(String(process.env.MAESTRIA_EMPRESA_ID || '').trim());
    return Number.isInteger(id) && id > 0 ? id : null;
}

function gruposLiberados() {
    const lista = String(process.env.MAESTRIA_RESTRITO_GRUPOS || 'admin').split(',')
        .map((g) => g.trim().toLowerCase()).filter(Boolean);
    return lista.length ? lista : ['admin'];
}

/* O usuário está num grupo liberado da empresa MaestriaTech? */
function temGrupoLiberado(gruposEmpresa, empresaId, liberados = gruposLiberados()) {
    return gruposEmpresa.some((g) => g && Number(g.empresa_id) === empresaId
        && liberados.includes(String(g.nome || '').trim().toLowerCase()));
}

async function listarEmpresas(email, senha) {
    email = String(email || '').trim();
    senha = String(senha || '');
    if (!email || !senha) throw new ErroEmpresa('Informe o e-mail e a senha.', 401);

    // Sem a empresa configurada não dá para saber qual é o admin da MaestriaTech: ninguém entra
    const empresaId = empresaMaestria();
    if (!empresaId) {
        console.error('[Acesso restrito] MAESTRIA_EMPRESA_ID não configurado no .env da API.');
        throw new ErroEmpresa('O acesso restrito não está configurado neste servidor. Fale com o suporte da MaestriaTech.', 503);
    }

    let resposta;
    try {
        resposta = await fetch(urlLogin(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ email, password: senha }),
            timeout: 15000,
        });
    } catch (erro) {
        console.error('[Acesso restrito] Falha ao consultar o app.maestriatech:', erro.message);
        throw new ErroEmpresa(MSG_INDISPONIVEL, 503);
    }

    let json = null;
    try { json = await resposta.json(); } catch (e) { /* resposta sem JSON */ }
    if (resposta.status === 429) throw new ErroEmpresa('Muitas tentativas em pouco tempo. Aguarde alguns instantes e tente novamente.', 429);
    // O login.php responde 200 com login "failure" para e-mail ou senha errados
    if (resposta.ok && json && json.login === 'failure') throw new ErroEmpresa(MSG_SEM_ACESSO, 401);
    if (!resposta.ok || !json || json.login !== 'success' || !Array.isArray(json.empresas)) {
        throw new ErroEmpresa(MSG_INDISPONIVEL, 503);
    }
    // login.php antigo (sem a empresa de cada grupo): não dá para separar o admin da MaestriaTech do admin de um cliente
    if (!Array.isArray(json.grupos_empresa)) {
        console.error('[Acesso restrito] O api/login.php do app.maestriatech não devolve grupos_empresa: publique a versão nova.');
        throw new ErroEmpresa(MSG_INDISPONIVEL, 503);
    }
    // Senha certa, mas fora do grupo admin da MaestriaTech: a mesma mensagem, sem dizer qual dos dois
    if (!temGrupoLiberado(json.grupos_empresa, empresaId)) throw new ErroEmpresa(MSG_SEM_ACESSO, 401);

    const vistos = new Set();
    return json.empresas
        .map((e) => ({
            cnpj: String((e && e.cnpj) || '').replace(/\D/g, ''),
            nome: String((e && (e.nome || e.unidade)) || '').trim(),
            servidor_proprio: !!(e && e.servidor_proprio === true),
        }))
        .filter((e) => e.cnpj.length === 14 && !vistos.has(e.cnpj) && vistos.add(e.cnpj))
        .map((e) => ({ ...e, nome: e.nome || e.cnpj }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' }));
}

module.exports = { listarEmpresas, urlLogin, empresaMaestria, gruposLiberados, temGrupoLiberado, MSG_SEM_ACESSO };
