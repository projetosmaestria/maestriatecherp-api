const Principal = require('../databases/principal');
const { Op } = require('sequelize');
var jwt = require('jsonwebtoken');
const Permissoes = require('../models/vendas/permissoes');
const Colaborador = require('../models/vendas/colaborador');
const { createHash } = require('crypto');
const helper = require('../utils/helper.util');
const { semCredenciais } = require('../utils/credenciais');

const PagIniUsuario = require('../models/geral/pag_ini_usuario');
const Empresa = require('../models/parametro/empresa');
const bancoEmpresa = require('../utils/banco_empresa');
const empresas = require('../services/geral/empresa_cnpj');
const contexto = require('../utils/contexto_requisicao');
const acessoColaborador = require('../services/vendas/colaborador_acesso');
const acessoRestrito = require('../services/geral/acesso_restrito');
const preferenciasUsuario = require('../services/geral/preferencias_usuario');
const loginXkey = require('../services/geral/login_xkey');
const auditoria = require('../utils/auditoria');

// Nome da empresa do CNPJ no próprio banco (filial com o mesmo CNPJ ou, sem ela, a primeira)
async function nomeDaEmpresa(cnpj) {
    const filiais = await Empresa.findAll({ attributes: ['codigo', 'nome_fantasia', 'razao_social', 'cnpj'], order: [['codigo', 'ASC']] });
    const filial = filiais.find((f) => empresas.normalizarCnpj(f.cnpj) === cnpj) || filiais[0];
    if (!filial) return null;
    return String(filial.nome_fantasia || '').trim() || String(filial.razao_social || '').trim() || null;
}

/* POST /auth/empresa { cnpj }: primeiro passo do login com várias empresas na mesma API */
module.exports.empresa = async function(req, res) {
    try {
        const cnpjInformado = req.body.cnpj || (req.empresa && req.empresa.cnpj);
        console.info(`[Auth/Empresa] POST /auth/empresa cnpj=${cnpjInformado || '(vazio)'} cache=${req.body.cache === true}`);
        // Login sem o cache: o cadastro na MaestriaTech (url_node, IP) pode ter acabado de mudar. A conferência
        // periódica do front (cache: true) usa o cache, para não consultar a MaestriaTech a cada página de cada usuário
        const empresa = await empresas.localizar(cnpjInformado, { atualizar: req.body.cache !== true });
        // Cliente com API própria (url_node, temporário até migrar): o front passa a usar essa API, com o
        // token-api-sax do cliente (como no api_config.js de antes); o banco dele não é acessado daqui.
        // Exceção ao filtro de credenciais (utils/credenciais.js): a API própria do cliente exige o token
        if (empresa.urlApi) {
            return res.type('json').send(JSON.stringify({ cnpj: empresa.cnpj, nome: empresa.nome || empresa.cnpj, prefixo: empresa.prefixo, api: empresa.urlApi, token: empresa.tokenApi || '' }));
        }
        // Confere o acesso ao banco antes de liberar a tela de usuário e senha
        const nome = await new Promise((resolve, reject) => {
            contexto.executar({ empresa }, () => nomeDaEmpresa(empresa.cnpj).then(resolve, reject));
        });
        console.info(`[Auth/Empresa] OK cnpj=${empresa.cnpj} prefixo=${empresa.prefixo} nome="${nome || empresa.nome || empresa.cnpj}"`);
        return res.json({ cnpj: empresa.cnpj, nome: nome || empresa.nome || empresa.cnpj });
    } catch (erro) {
        if (erro.status) {
            console.warn(`[Auth/Empresa] Recusado (${erro.status}): ${erro.message}`);
            return res.status(erro.status).json({ message: erro.message });
        }
        console.error('[Empresa] Erro ao acessar o banco da empresa:', erro);
        return res.status(503).json({ message: 'Não foi possível acessar o banco desta empresa. Entre em contato com o suporte.' });
    }
}

/*
 * POST /auth/restrito { usuario, senha }: "Acesso restrito" sem CNPJ. Confere o e-mail e a senha na MaestriaTech e
 * devolve as empresas habilitadas para o front mostrar a escolha. Não entra em nenhuma empresa nem
 * gera token: a entrada continua pelo POST /auth/empresa + POST /auth com modo 'admin'.
 */
module.exports.restrito = async function(req, res) {
    try {
        console.info(`[Auth/Restrito] POST /auth/restrito usuario="${(req.body && req.body.usuario) || ''}"`);
        const lista = await acessoRestrito.listarEmpresas(req.body && req.body.usuario, req.body && req.body.senha);
        console.info(`[Auth/Restrito] OK empresas=${lista.length}`);
        return res.json({ auth: true, empresas: lista });
    } catch (erro) {
        if (erro.status) {
            console.warn(`[Auth/Restrito] Recusado (${erro.status}): ${erro.message}`);
            return res.status(erro.status).json({ auth: false, mensagem: erro.message, message: erro.message });
        }
        console.error('[Acesso restrito] Erro ao listar as empresas:', erro);
        return res.status(503).json({ auth: false, mensagem: 'Não foi possível conferir o acesso agora. Tente novamente em instantes.' });
    }
}

// Colaborador de referência do Acesso restrito: tenta o código 1 (padrão do SAX); se o cliente não tiver
// código 1, procura apelido ou nome com XKEY (XKEY, XKEYSTI etc.) e, por último, o primeiro colaborador.
async function buscarColaboradorAcessoRestrito() {
    let usuario = await Colaborador.findOne({ where: { codigo: 1 } });
    if (usuario) return usuario;

    usuario = await Colaborador.findOne({
        where: { apelido: { [Op.like]: '%MaestriaTech%' } },
        order: [['ativo', 'DESC'], ['codigo', 'ASC']],
    });
    if (usuario) return usuario;

    usuario = await Colaborador.findOne({
        where: { nome: { [Op.like]: '%MaestriaTech%' } },
        order: [['ativo', 'DESC'], ['codigo', 'ASC']],
    });
    if (usuario) return usuario;

    usuario = await Colaborador.findOne({
        where: { ativo: 'S', supervisor: 'S' },
        order: [['codigo', 'ASC']],
    });
    if (usuario) return usuario;

    return Colaborador.findOne({ order: [['ativo', 'DESC'], ['codigo', 'ASC']] });
}

// Falha de banco no login responde ao front em vez de derrubar a API (que atende todas as empresas)
module.exports.auth = async function(req, res) {
    try {
        return await entrar(req, res);
    } catch (erro) {
        console.error('[Login] Erro ao autenticar:', erro.message || erro);
        return res.status(503).json({ auth: false, mensagem: 'Não foi possível acessar o banco da empresa. Tente novamente ou entre em contato com o suporte.' });
    }
}

async function entrar(req, res) {
    let usuario = null
    const modo = req.body && req.body.modo ? req.body.modo : 'normal';
    const userInformado = String((req.body && req.body.usuario) || '').trim();
    console.info(`[Login] POST /auth modo=${modo} usuario="${userInformado}" cnpj=${(req.empresa && req.empresa.cnpj) || '(sem empresa)'} prefixo=${(req.empresa && req.empresa.prefixo) || '(sem prefixo)'}`);

    // Com várias empresas na API, o login (inclusive o "Acesso restrito") precisa do CNPJ da empresa
    if (bancoEmpresa.multiEmpresa() && !req.empresa) {
        console.warn('[Login] Recusado: MULTI_EMPRESA ativo e requisição chegou sem empresa identificada');
        return res.status(400).json({ auth: false, mensagem: 'Informe o CNPJ da empresa.' });
    }
    if(req.body.modo == 'admin'){
        // Acesso restrito com CNPJ: a mesma conferência do Acesso restrito sem CNPJ (app.maestriatech.com.br, maestriaerp_app/empresas),
        // que só aceita usuários da MaestriaTech nos grupos liberados.
        let liberado = false;
        try {
            await acessoRestrito.listarEmpresas(req.body.usuario, req.body.senha);
            liberado = true;
        } catch (erro) {
            if (!erro.status) throw erro;
            const mensagem = erro.message;
            console.warn(`[Login] Acesso restrito recusado (${erro.status}): ${mensagem}`);
            return res.status(erro.status === 401 ? 200 : erro.status).json({ auth: false, mensagem, message: mensagem });
        }

        if(liberado){
            usuario = await buscarColaboradorAcessoRestrito();
            // Acesso restrito: acesso total (como supervisor), independente do cadastro do colaborador de referência no cliente.
            // O token leva "restrito" e o middleware verificarjwt libera todas as permissões.
            if (usuario) {
                usuario.dataValues.supervisor = 'S';
                usuario.dataValues.restrito = true;
                console.info(`[Login] OK acesso restrito usuario="${userInformado}" no banco ${req.empresa && req.empresa.prefixo}`);
                return responderComUsuario(req, res, usuario, req.empresa, { restrito_usuario: String(req.body.usuario || '').trim() });
            }
        }
    }else{
        // Regras de acesso do desktop (u_login.pas / uUsuarioUtils.pas): senha em SHA-256 ou no MD5 antigo,
        // bloqueio do cadastro, bloqueio por senhas erradas e senha vencida (troca obrigatória antes de entrar)
        const verificacao = await acessoColaborador.verificarLogin(req.body.usuario, req.body.senha, req.body.origem);
        if (!verificacao.ok) {
            console.warn(`[Login] Recusado para "${userInformado}": ${verificacao.mensagem}`);
            const corpo = { auth: false, mensagem: verificacao.mensagem, message: verificacao.mensagem };
            if (verificacao.troca_senha) Object.assign(corpo, { troca_obrigatoria: true, motivo: verificacao.motivo, regra_forte: verificacao.regra_forte, usuario: verificacao.apelido });
            return res.json(corpo);
        }
        // SAX Separação e SAX PDV (Windows): o usuário do Windows da estação precisa ser o do cadastro (USUARIO_WINDOWS), como no desktop
        const origemEstacao = String(req.body.origem || '').toLowerCase();
        if (origemEstacao === 'sax_separacao' || origemEstacao === 'sax_pdv') {
            const windows = await acessoColaborador.conferirUsuarioWindows(verificacao.codigo, req.body.usuario_windows, req.headers['x-estacao'], origemEstacao === 'sax_pdv' ? 'MaestriaTech PDV' : 'MaestriaTech SEPARACAO');
            if (!windows.ok) return res.json({ auth: false, mensagem: windows.mensagem, message: windows.mensagem, codigo: 'usuario_windows' });
        }
        usuario = await Colaborador.findOne({ where: { codigo: verificacao.codigo } });
    }

    if (usuario) {
        console.info(`[Login] OK colaborador=${usuario.codigo} (${userInformado}) no banco ${req.empresa && req.empresa.prefixo}`);
        return responderComUsuario(req, res, usuario, req.empresa);
    }

    console.warn(`[Login] Login inválido para "${userInformado}" (colaborador não encontrado)`);
    return res.json({ auth: false, mensagem: 'Login inválido!', message: 'Login inválido!' });
}

/*
 * Resposta do login com o colaborador já conferido: página inicial, token com a empresa (banco) e os dados do usuário
 * sem credenciais. Usada pelo login por usuário e senha (entrar) e pelo login pelo usuário da Xkey (xkey).
 * `extra` vai junto no token e na resposta (ex.: { xkey: { id, email } }); `soResposta`, só na resposta.
 */
async function responderComUsuario(req, res, usuario, empresaReq, extra = {}, soResposta = {}) {
    {
        delete usuario.senha
        // Supervisor sempre como 'S'/'N' (o desktop pode gravar com espaço ou minúscula)
        usuario.dataValues.supervisor = usuario.dataValues.restrito || helper.ehSupervisor(usuario.dataValues.supervisor) ? 'S' : 'N';
        let url_inicial = null;
        let permissao_inicial = null;
        let descricao_inicial = null;
        
        if (usuario.pag_inicial && parseInt(usuario.pag_inicial, 10) !== 0) {
            let pag = await PagIniUsuario.findOne({where: { codigo: usuario.pag_inicial }});
            if (pag) {
                url_inicial = pag.url;
                permissao_inicial = pag.permissao;
                descricao_inicial = pag.descricao;
            }
        }
        usuario.dataValues.url_inicial = url_inicial;
        usuario.dataValues.permissao_inicial = permissao_inicial;
        usuario.dataValues.descricao_inicial = descricao_inicial;

        // O JWT é legível por quem o recebe: vai sem a senha (hash) e demais credenciais do colaborador
        const dadosUsuario = semCredenciais(usuario.dataValues);
        // O token leva a empresa (banco) do login: cada requisição usa o banco do token (middleware identificar_empresa)
        const empresa = empresaReq ? { cnpj: empresaReq.cnpj, prefixo: empresaReq.prefixo, ip: empresaReq.ip } : null;
        const opcoesToken = process.env.JWT_EXPIRACAO ? { expiresIn: process.env.JWT_EXPIRACAO } : {};
        const token = jwt.sign(empresa ? { ...dadosUsuario, ...extra, empresa } : { ...dadosUsuario, ...extra }, process.env.SECRET, opcoesToken)
        return res.json({ auth: true, token: token, usuario: dadosUsuario, empresa: empresa ? { cnpj: empresa.cnpj, prefixo: empresa.prefixo } : null, ...extra, ...soResposta });
    }
}

/* ---------- Login pelo usuário da Xkey (saxwebv2) ---------- */

const ESCOLHA_XKEY = 'escolha_xkey';
const MSG_SEM_VINCULO = 'Seu usuário da MaestriaTech ainda não está vinculado a um colaborador com acesso ao MaestriaTech. Use "Acesso por usuário e senha" ou peça a um supervisor para fazer o vínculo no Cadastro de colaboradores.';
const MSG_BLOQUEADO = 'O colaborador vinculado ao seu usuário da MaestriaTech está bloqueado, com o prazo de acesso vencido, inativo ou sem acesso ao sistema no cadastro de colaboradores. Procure um supervisor.';
const MSG_EXPIROU = 'A escolha da empresa expirou. Entre de novo com o seu e-mail e senha.';
const MSG_PROPRIO = 'Esta empresa tem servidor próprio: entre por usuário e senha.';
const msgForaDoAr = (nomes) => `O servidor ${nomes.length > 1 ? 'das empresas' : 'da empresa'} ${nomes.join(', ')} está fora do ar ou sem acesso. Tente novamente em instantes ou entre em contato com o suporte.`;

const recusa = (res, status, mensagem, extra = {}) => res.status(status).json({ auth: false, mensagem, message: mensagem, ...extra });

function erroLogin(res, erro, onde) {
    if (erro.status) return recusa(res, erro.status, erro.message, erro.restrito ? { restrito: true } : {});
    console.error(`[Login MaestriaTech] ${onde}:`, erro.message || erro);
    return recusa(res, 503, 'Não foi possível entrar agora. Tente novamente em instantes.');
}

/** Entra na empresa com o colaborador (no banco dela) e responde como o login de sempre, com o nome da empresa. */
function entrarComColaborador(req, res, empresa, { codigo, contador = false }, xkey, nomeEmpresa) {
    return loginXkey.naEmpresa(empresa, async () => {
        const usuario = await Colaborador.findOne({ where: { codigo } });
        if (!usuario) return recusa(res, 403, MSG_SEM_VINCULO, { sem_vinculo: true });
        return responderComUsuario(req, res, usuario, empresa, { xkey: { id: xkey.id, email: xkey.email }, empresa_nome: nomeEmpresa || empresa.nome || empresa.cnpj }, { contador });
    });
}

/*
 * Opções de entrada do usuário da Xkey: as empresas desta API (tipo 'local', colaborador no banco daqui) e as das APIs
 * dos clientes com servidor próprio (tipo 'remoto': a API do cliente confere e devolve o login pronto ou a escolha).
 * Na chamada da API central (corpo.remoto), só as empresas daqui, sem chamar outras APIs.
 */
async function opcoesDeEntrada(usuario, lista, corpo) {
    const remoto = corpo.remoto === true;
    const r = await loginXkey.acessosDoUsuario(usuario, lista, { remoto, cnpjs: corpo.cnpjs });
    const opcoes = r.acessos.map((a) => ({
        tipo: 'local', cnpj: a.empresa.cnpj, nome: a.nome, colaborador: String(a.colaborador.apelido || a.colaborador.nome || '').trim(), contador: a.colaborador.contador === true, acesso: a,
    }));
    let bloqueado = r.bloqueados.length > 0;
    // Empresas cuja API (servidor próprio) não respondeu: sem outra opção, o login avisa o servidor fora do ar, não "sem vínculo"
    const foraDoAr = [];
    if (!remoto) {
        for (const grupo of r.remotos) {
            const rr = await loginXkey.chamarApiCliente(grupo.api, 'auth/xkey',
                { email: usuario.email, senha: corpo.senha, remoto: true, cnpjs: grupo.empresas.map((e) => e.cnpj) });
            if (!rr) {
                foraDoAr.push(...grupo.empresas.map((e) => e.nome || e.cnpj));
                continue;
            }
            const nomeDe = (cnpj) => (grupo.empresas.find((e) => e.cnpj === cnpj) || {}).nome;
            if (rr.auth && rr.empresa && rr.empresa.cnpj) {
                const cnpj = empresas.normalizarCnpj(rr.empresa.cnpj);
                const { status, ...resposta } = rr;
                opcoes.push({ tipo: 'remoto', cnpj, nome: nomeDe(cnpj) || rr.empresa_nome || cnpj, api: grupo.api, resposta, contador: rr.contador === true,
                    colaborador: String((rr.usuario && (rr.usuario.apelido || rr.usuario.nome)) || '').trim() });
            } else if (rr.escolher && Array.isArray(rr.empresas)) {
                for (const e of rr.empresas) {
                    const cnpj = empresas.normalizarCnpj(e.cnpj);
                    opcoes.push({ tipo: 'remoto', cnpj, nome: e.nome || nomeDe(cnpj) || cnpj, colaborador: String(e.colaborador || ''), contador: e.contador === true, api: grupo.api, chave: rr.chave });
                }
            } else if (rr.bloqueado) {
                bloqueado = true;
            }
        }
    }
    opcoes.sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR', { sensitivity: 'base' }));
    return { opcoes, bloqueado, foraDoAr };
}

/*
 * Entra pela opção: 'local' no banco daqui; 'remoto' com o login feito na API do cliente (pronto ou pela escolha), com
 * o endereço e o token dela para o front e o app passarem a usá-la (como no POST /auth/empresa: exceção ao filtro de
 * credenciais, por isso o JSON vai pelo send).
 */
async function entrarNaOpcao(req, res, opcao, xkey) {
    if (opcao.tipo === 'local') {
        return entrarComColaborador(req, res, opcao.acesso.empresa, opcao.acesso.colaborador, xkey, opcao.nome);
    }
    let resposta = opcao.resposta;
    if (!resposta) {
        const rr = await loginXkey.chamarApiCliente(opcao.api, 'auth/xkey/empresa', { chave: opcao.chave, cnpj: opcao.cnpj });
        if (!rr) return recusa(res, 503, msgForaDoAr([opcao.nome || opcao.cnpj]), { fora_do_ar: true });
        if (!rr.auth) {
            return recusa(res, rr.status >= 400 ? rr.status : 403, rr.mensagem || rr.message || 'Não foi possível entrar nesta empresa.', rr.sem_vinculo ? { sem_vinculo: true } : {});
        }
        const { status, ...corpoCliente } = rr;
        resposta = corpoCliente;
    }
    let empresa = null;
    try { empresa = await empresas.localizar(opcao.cnpj); } catch (e) { empresa = null; }
    const corpo = { ...resposta, empresa_nome: opcao.nome, api: (empresa && empresa.urlApi) || opcao.api, token_api: (empresa && empresa.tokenApi) || '' };
    return res.type('json').send(JSON.stringify(corpo));
}

/*
 * POST /auth/xkey { email, senha }: login pelo e-mail e senha da Xkey. Com uma empresa, entra direto (mesma resposta do
 * POST /auth; servidor próprio: com api e token_api da API do cliente); com várias, { escolher: true, chave, empresas } e a
 * entrada vem pelo POST /auth/xkey/empresa; sem colaborador vinculado (ou só bloqueado), { auth: false, sem_vinculo: true }
 * e o front oferece o login por usuário e senha. { remoto: true, cnpjs } é a chamada da API central na API do cliente.
 */
module.exports.xkey = async function (req, res) {
    try {
        const corpo = req.body || {};
        console.info(`[Auth/Xkey] POST /auth/xkey email="${corpo.email || corpo.usuario || ''}" remoto=${corpo.remoto === true}`);
        const { usuario, empresas: lista } = await loginXkey.conferirXkey(corpo.email || corpo.usuario, corpo.senha);
        const { opcoes, bloqueado, foraDoAr } = await opcoesDeEntrada(usuario, lista, corpo);
        console.info(`[Auth/Xkey] usuarioId=${usuario.id} empresasRetornadas=${lista.length} opcoes=${opcoes.length} bloqueado=${bloqueado} foraDoAr=${foraDoAr.length}`);
        if (!opcoes.length && foraDoAr.length && !bloqueado) {
            return recusa(res, 503, msgForaDoAr(foraDoAr), { fora_do_ar: true });
        }
        if (!opcoes.length) {
            const mensagem = bloqueado ? MSG_BLOQUEADO : MSG_SEM_VINCULO;
            return res.json({ auth: false, sem_vinculo: true, bloqueado, mensagem, message: mensagem });
        }
        if (opcoes.length === 1) return await entrarNaOpcao(req, res, opcoes[0], usuario);
        const chave = jwt.sign({
            tipo: ESCOLHA_XKEY, xkey: { id: usuario.id, email: usuario.email }, remoto: corpo.remoto === true,
            cnpjs: opcoes.filter((o) => o.tipo === 'local').map((o) => o.cnpj),
            remotos: opcoes.filter((o) => o.tipo === 'remoto').map((o) => ({ cnpj: o.cnpj, nome: o.nome, api: o.api, chave: o.chave || null, resposta: o.resposta || null })),
        }, process.env.SECRET, { expiresIn: '10m' });
        return res.json({
            auth: false, escolher: true, chave,
            usuario: { nome: usuario.nome, email: usuario.email },
            empresas: opcoes.map((o) => ({ cnpj: o.cnpj, nome: o.nome, colaborador: o.colaborador, contador: o.contador })),
        });
    } catch (erro) {
        return erroLogin(res, erro, 'Erro no login');
    }
}

/* POST /auth/xkey/empresa { chave, cnpj }: entrada na empresa escolhida (a chave vem do POST /auth/xkey e vale 10 minutos). */
module.exports.xkeyEmpresa = async function (req, res) {
    try {
        const corpo = req.body || {};
        let chave = null;
        try { chave = jwt.verify(String(corpo.chave || ''), process.env.SECRET); } catch (e) { chave = null; }
        if (!chave || chave.tipo !== ESCOLHA_XKEY || !chave.xkey || !Array.isArray(chave.cnpjs)) return recusa(res, 401, MSG_EXPIROU);
        const cnpj = empresas.normalizarCnpj(corpo.cnpj);
        const remota = (chave.remotos || []).find((o) => o.cnpj === cnpj);
        if (remota) return await entrarNaOpcao(req, res, { tipo: 'remoto', ...remota }, chave.xkey);
        if (!chave.cnpjs.includes(cnpj)) return recusa(res, 403, 'Você não tem acesso a esta empresa.');
        const empresa = await empresas.localizar(cnpj);
        // Na API do cliente (chave da chamada remota) a empresa com url_node é desta API
        if (empresa.urlApi && !chave.remoto) return recusa(res, 409, MSG_PROPRIO);
        // O vínculo pode ter mudado depois da primeira etapa: confere de novo
        const colaborador = await loginXkey.naEmpresa(empresa, () => loginXkey.colaboradorDoUsuario(chave.xkey.id));
        if (!colaborador) return recusa(res, 403, MSG_SEM_VINCULO, { sem_vinculo: true });
        if (colaborador.bloqueado) return recusa(res, 403, MSG_BLOQUEADO);
        return await entrarComColaborador(req, res, empresa, colaborador, chave.xkey, empresa.nome);
    } catch (erro) {
        return erroLogin(res, erro, 'Erro ao entrar na empresa escolhida');
    }
}

/*
 * POST /auth/trocar_senha { usuario, senha_atual, senha_nova } — sem login: troca obrigatória da senha vencida ou
 * em branco (primeiro acesso), pedida pelo POST /auth com troca_senha = true. Confere a senha atual com as mesmas
 * regras do login (tentativas erradas contam), aplica "Exigir senhas fortes" e grava SHA-256 com a data da troca.
 */
module.exports.trocarSenha = async function(req, res) {
    try {
        if (bancoEmpresa.multiEmpresa() && !req.empresa) {
            return res.status(400).json({ success: false, message: 'Informe o CNPJ da empresa.' });
        }
        const resultado = await acessoColaborador.trocarSenhaVencida(req, req.body || {});
        return res.status(resultado.status || 200).json({ success: !!resultado.ok, message: resultado.mensagem, mensagem: resultado.mensagem, campo: resultado.campo });
    } catch (erro) {
        console.error('[Login] Erro ao trocar a senha:', erro.message || erro);
        return res.status(503).json({ success: false, message: 'Não foi possível trocar a senha agora. Tente novamente ou entre em contato com o suporte.' });
    }
}

module.exports.validaSenha = senha => {
    if(senha.length >= 8){
        let cha = 0;
        let min = 0;
        let mai = 0;
        let num = 0;
        let caracteres = ['!','@','#','$','%','¨','&','*','(',')','_','-','+','='];
        for(let i = 0; i < senha.length; i++){
            let ch = senha.charCodeAt(i);

            if(ch >= 48 && ch < 58){ // números
                num++;
            }else if(ch >= 65 && ch < 91){ // letras maiúsculas
                mai++;
            }else if(ch >= 97 && ch < 123){ // letras minúsculas
                min++;
            }else if(caracteres.includes(senha.charAt(i))){ // caracteres especiais
                cha++;
            }
        }

        if(cha > 0 && min > 0 && mai > 0 && num > 0){
            return true;
        }
    }

    return false;
}

module.exports.permisoes = async (req, res)=>{
    const permissoes = await Permissoes.findAll({where: {colaborador: req.userId}});

    let lista = []
    for(let i = 0; i < permissoes.length; i++){
        lista.push(permissoes[i].operacoes);
    }

    res.json(lista);
}

// Permissões vigentes do usuário logado: o front decide o que bloquear com base nesta resposta,
// então uma permissão liberada ou retirada vale na próxima página, sem novo login
module.exports.acesso = async (req, res) => {
    try {
        const [permissoes, fonte, livraria, shopping] = await Promise.all([
            Permissoes.findAll({ where: { colaborador: req.userId } }),
            // Tamanho das letras (preferência do usuário ou padrão do sistema): o template já sai com ele (nunca falha)
            preferenciasUsuario.tamanhoFonte(Number(req.userId) || 0),
            // Empresa do login é livraria: o menu e a tela de marcas mostram "Editoras / Marcas" (nunca falha)
            require('../utils/parametros_cliente').livraria().catch(() => false),
            // Módulo Shopping liberado à empresa (principal.empresas_liberacao, como no desktop): sem ele, o front não mostra o módulo.
            // null = não foi possível conferir agora (o front mantém a última resposta)
            require('../utils/modulos_cliente').ativo('shopping').catch(() => null),
        ]);
        // Supervisor e acesso restrito (login "Acesso restrito") têm acesso total: o front libera tudo com supervisor = 'S'
        res.json({
            supervisor: req.supervisor === 'S' ? 'S' : 'N',
            restrito: req.restrito === true,
            acessado_por: req.acessadoPor || null,
            permissoes: permissoes.map((p) => p.operacoes),
            tamanho_fonte: fonte.tamanho,
            livraria,
            shopping,
            // Módulos contratados à parte (instalados e liberados à empresa): o front mostra o módulo só com a licença (nunca falha)
            modulos: await require('../utils/modulos_instalados').licenciados().catch(() => []),
        });
    } catch (erro) {
        console.error('Erro ao consultar as permissões do usuário:', erro);
        res.status(500).json({ message: 'Não foi possível consultar as permissões do usuário.' });
    }
}

/*
 * POST /auth/registro_acesso { troca }: linha no log do desktop (xlog.log) de quem entrou no SAX Web, como o "ACESSO AO
 * SISTEMA" do desktop. O front chama com o token do login recém-feito, porque no login pela Xkey a API do cliente pode
 * devolver o acesso pronto antes de a pessoa escolher a empresa. `troca` = entrou pela troca de empresa do cabeçalho.
 * A linha não diz de qual empresa a pessoa veio: seria o nome de um cliente no log de outro.
 * O Acesso restrito grava o e-mail de quem entrou, e não o apelido do colaborador de referência (contaria como acesso dele).
 */
const APELIDO_RESTRITO = 'ACESSO RESTRITO';
module.exports.registrarAcesso = async (req, res) => {
    const troca = !!req.body && req.body.troca === true;
    let historico = `ACESSO AO SISTEMA PELO MaestriaTech${troca ? ' (TROCA DE EMPRESA)' : ''}`;
    let quem = req;
    if (req.restrito) {
        historico += ` - Acesso restrito: ${String(req.restritoUsuario || '').trim().slice(0, 150) || 'usuário não informado'}`;
        quem = {
            userId: req.userId, headers: req.headers, ip: req.ip, socket: req.socket,
            _usuarioAuditoria: { apelido: APELIDO_RESTRITO, nome: APELIDO_RESTRITO },
        };
    }
    await auditoria.logDesktop(quem, '5', historico);
    return res.json({ ok: true });
}

module.exports.modulos = async (req, res) => {
    const sql = `SELECT m.* FROM permissoes p
                JOIN permissoes_item i ON (i.opcao = p.opcoes AND i.tipo != 'menu') OR (p.opcoes LIKE concat(i.opcao, '%') AND i.tipo = 'menu')
                JOIN permissoes_modulo m ON m.id = i.modulo_id
                WHERE p.vendedor = :usuario GROUP BY m.id`;
                
    // const result = await Principal.query(sql, { replacements: { usuario: req.userId }, type: QueryTypes.SELECT });
    Principal.query() (sql, {usuario: req.userId}, (err, value)=>{
        res.json(value);
    })
}

module.exports.itens = async (req, res) => {
    const sql = `SELECT i.* FROM permissoes p
                JOIN permissoes_item i ON (i.opcao = p.opcoes AND i.tipo != 'menu') OR (p.opcoes LIKE concat(i.opcao, '%') AND i.tipo = 'menu')
                WHERE p.vendedor = :usuario AND i.modulo_id = :modulo
                GROUP BY i.id`;
    // const result = await Principal.query(sql, { replacements: { usuario: req.userId, modulo: req.params.modulo }, type: QueryTypes.SELECT });
    Principal.query() (sql, {usuario: req.userId, modulo: req.params.modulo}, (err, value)=>{
        res.json(value);
    })

    res.json(result);
}

module.exports.altSenha = async (req, res) => {
    // Troca da própria senha (usuário logado): confere a senha atual (SHA-256 ou MD5 antigo do desktop), aplica
    // "Exigir senhas fortes" e grava SHA-256 com a data da troca, como o ALTERARSENHA.pas do desktop
    try {
        const resultado = await acessoColaborador.trocarPropriaSenha(req, req.body || {});
        return res.send({ success: !!resultado.ok, field: resultado.campo === 'senha_atual' ? 'a' : (resultado.campo ? 'n' : undefined), message: resultado.mensagem });
    } catch (erro) {
        console.error('[Senha] Erro ao alterar a senha:', erro.message || erro);
        return res.send({ success: false, field: 'a', message: 'Erro na atualização do usuário.' });
    }
}

/*
 * POST /auth/acessar_como { colaborador_id }: permite a um supervisor (SUPERVISOR = 'S') ou acesso restrito
 * assumir a sessão de outro colaborador com as permissões, filiais e telas dele. O novo JWT leva `acessado_por`
 * (sem `restrito`) para que toda alteração gravada em auditoria registre quem realmente operou a conta.
 */
module.exports.acessarComo = async (req, res) => {
    try {
        if (req.supervisor !== 'S' && !req.restrito) {
            return res.status(403).json({ auth: false, message: 'Somente um supervisor ou acesso restrito pode acessar como outro colaborador.' });
        }
        if (req.acessadoPor) {
            return res.status(409).json({ auth: false, message: 'Você já está acessando como outro colaborador. Saia e entre novamente na sua conta para trocar de usuário.' });
        }

        const bruto = req.body && (req.body.colaborador_id ?? req.body.codigo);
        const colaboradorId = Number(helper.verificarDecodificarPk(bruto)) || 0;
        if (colaboradorId <= 0) {
            return res.status(422).json({ auth: false, message: 'Informe um colaborador válido.' });
        }
        if (!req.restrito && colaboradorId === Number(req.userId)) {
            return res.status(422).json({ auth: false, message: 'Você já está logado com este colaborador.' });
        }

        const alvo = await Colaborador.findOne({ where: { codigo: colaboradorId } });
        if (!alvo) {
            return res.status(404).json({ auth: false, message: 'Colaborador não encontrado.' });
        }
        if (String(alvo.get('ativo') || 'N').trim().toUpperCase() !== 'S') {
            return res.status(422).json({ auth: false, message: 'Não é possível acessar como este colaborador porque o cadastro está inativo.' });
        }
        if (String(alvo.get('acesso') || 'N').trim().toUpperCase() !== 'S') {
            return res.status(422).json({ auth: false, message: 'Não é possível acessar como este colaborador porque ele não possui acesso ao sistema.' });
        }
        if (String(alvo.get('bloqueado') || 'N').trim().toUpperCase() === 'S') {
            return res.status(422).json({ auth: false, message: 'Não é possível acessar como este colaborador porque o acesso dele está bloqueado.' });
        }

        let acessadoPor;
        if (req.restrito) {
            const identificador = String(req.restritoUsuario || '').trim() || 'Acesso restrito';
            acessadoPor = { codigo: Number(req.userId) || 0, nome: identificador, apelido: identificador, restrito: true };
        } else {
            const origem = await Colaborador.findOne({ where: { codigo: req.userId }, attributes: ['codigo', 'nome', 'apelido'] });
            const apelido = String((origem && origem.apelido) || '').trim();
            const nome = String((origem && origem.nome) || '').trim() || apelido || `Usuário ${req.userId}`;
            acessadoPor = { codigo: Number(req.userId), nome, apelido: apelido || nome, restrito: false };
        }

        // Garante que o colaborador assumido nunca herde privilégio de acesso restrito
        delete alvo.dataValues.restrito;
        const nomeAlvo = String(alvo.get('nome') || alvo.get('apelido') || `colaborador ${colaboradorId}`).trim();
        await auditoria.logDesktop(req, 'A', `${acessadoPor.nome} iniciou acesso utilizando a conta de ${nomeAlvo} (cód. ${colaboradorId})`);

        return await responderComUsuario(req, res, alvo, req.empresa, { acessado_por: acessadoPor });
    } catch (erro) {
        console.error('[Auth] Erro em acessarComo:', erro.message || erro);
        return res.status(500).json({ auth: false, message: 'Não foi possível acessar como este colaborador agora. Tente novamente.' });
    }
}

/*
 * POST /auth/integracao: troca o token de integração (header token-api-sax ou corpo { token }) por um JWT de 1 hora
 * com a identidade do colaborador de integração (services/geral/token_integracao.js). Limite de tentativas por IP.
 */
module.exports.integracao = async (req, res) => {
    const integracao = require('../services/geral/token_integracao');
    const recusar = (erro) => {
        if (erro.extra && erro.extra.retryAfter) res.set('Retry-After', String(erro.extra.retryAfter));
        return res.status(erro.status).json({ auth: false, codigo: erro.codigo, message: erro.message });
    };
    try {
        integracao.limitarTroca(req.ip);
        if (bancoEmpresa.multiEmpresa() && !req.empresa) {
            return res.status(400).json({ auth: false, codigo: 'empresa_nao_informada', message: 'Informe a empresa: /cnpj/<cnpj>/auth/integracao, header x-empresa ou { cnpj } no corpo.' });
        }
        if (!(await integracao.disponivel())) {
            return res.status(401).json({ auth: false, codigo: 'aplicacao_nao_autorizada', message: 'Tokens de integração ainda não estão disponíveis nesta base.' });
        }
        const texto = String(req.headers['token-api-sax'] || (req.body && req.body.token) || '').trim();
        if (!texto) return res.status(401).json({ auth: false, codigo: 'aplicacao_nao_autorizada', message: 'Envie o token de integração no header token-api-sax.' });
        const achado = await integracao.porTexto(texto);
        integracao.conferir(achado && achado.reg, { ip: req.ip, forma: 'TROCA' });
        const reg = achado.reg;
        integracao.limitar(reg);
        const token = integracao.emitir(reg, req.empresa || null);
        integracao.registrarUso(reg, req.ip, 'JWT');
        return res.json({
            auth: true, token, expira_em: integracao.VALIDADE_JWT_SEGUNDOS,
            usuario: { codigo: reg.COLABORADOR_ID, nome: reg.V_NOME || '' },
            ...(achado.anterior ? { aviso: 'Este é o token anterior, aceito só até o fim do prazo de troca. Atualize a integração com o token novo.' } : {}),
        });
    } catch (erro) {
        if (erro instanceof integracao.ErroToken) return recusar(erro);
        console.error('[Integração] Erro ao trocar o token:', erro && erro.message ? erro.message : erro);
        return res.status(503).json({ auth: false, message: 'Não foi possível validar o token agora. Tente novamente.' });
    }
};
