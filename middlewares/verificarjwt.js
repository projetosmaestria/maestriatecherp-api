const Op = require('sequelize').Op;
const jwt = require('jsonwebtoken');
const Colaborador = require('../models/vendas/colaborador')
const Permissoes = require('../models/vendas/permissoes')
const Item = require('../models/vendas/permissoes_item')
const APISaxService = require('../services/geral/api_sax')
const helper = require('../utils/helper.util');
const contexto = require('../utils/contexto_requisicao');
const bancoEmpresa = require('../utils/banco_empresa');
const empresas = require('../services/geral/empresa_cnpj');
const erroBanco = require('../utils/erro_banco');
const integracao = require('../services/geral/token_integracao');
const rotasIntegracao = require('../utils/token_api_rotas');
const acessoContador = require('../services/geral/acesso_contador');
const rotasContador = require('../utils/contador_rotas');
const rotasAssistente = require('../mcp/rotas');
const { TIPO_INTERNO: ASSISTENTE } = require('../mcp/acesso');
const { comoLiberar } = require('../mcp/permissoes');

// O Express 4 não trata a rejeição de um middleware async: sem este try/catch, uma falha ao consultar o
// banco (ex.: pool esgotado, "Operation timeout") deixava a requisição sem resposta e virava
// "[API] Erro não tratado" no console
module.exports = async function (req, res, next) {
    try {
        await verificar(req, res, next);
    } catch (erro) {
        console.error('Erro ao validar o acesso (verificarjwt):', erro && erro.message ? erro.message : erro);
        if (res.headersSent) return;
        const status = erroBanco.statusDoErro(erro);
        res.status(status).json({
            auth: false,
            ...(status === 401 ? { codigo: 'sessao_expirada' } : {}),
            message: status === 503 ? erroBanco.MENSAGEM_OCUPADO
                : status !== 500 && erro && erro.message ? erro.message : 'Não foi possível validar o acesso. Tente novamente.',
        });
    }
};

/*
 * Token de integração (services/geral/token_integracao.js): JWT emitido por POST /auth/integracao ou, até a data de
 * corte do token, o próprio token direto no header token-api-sax sem JWT. Devolve { reg, forma } ou null quando a
 * requisição não é de integração (segue o fluxo de sempre: token de aplicação + login do usuário).
 */
async function identificarIntegracao(req) {
    const tokenJwt = req.headers['x-access-token'];
    const tokenApi = String(req.headers['token-api-sax'] || '').trim();
    if (tokenJwt) {
        let decoded = null;
        try { decoded = jwt.verify(tokenJwt, process.env.SECRET); } catch (e) { return null; /* o fluxo normal responde 401 */ }
        if (decoded && decoded.tipo === 'integracao') {
            if (!(await integracao.disponivel())) throw new integracao.ErroToken(401, 'aplicacao_nao_autorizada', 'Tokens de integração ainda não estão disponíveis nesta base.');
            const reg = await integracao.porId(decoded.token_id);
            if (reg && Number(reg.COLABORADOR_ID) !== Number(decoded.codigo)) throw new integracao.ErroToken(401, 'sessao_expirada', 'O usuário do token mudou. Peça um novo acesso em POST /auth/integracao.');
            return { reg, forma: 'JWT' };
        }
        // Login de usuário com um token de integração no header: não é permitido (a integração entra sozinha)
        if (tokenApi && (await integracao.disponivel())) {
            const achado = await integracao.porTexto(tokenApi);
            if (achado && achado.reg.TIPO === 'INTEGRACAO') {
                throw new integracao.ErroToken(401, 'aplicacao_nao_autorizada', 'Token de integração não é usado com login de usuário. A integração entra só com o token, em POST /auth/integracao.');
            }
        }
        return null;
    }
    if (tokenApi && (await integracao.disponivel())) {
        const achado = await integracao.porTexto(tokenApi);
        if (achado && achado.reg.TIPO === 'INTEGRACAO') return { reg: achado.reg, forma: 'DIRETO' };
    }
    return null;
}

const responderErroToken = (res, erro) => {
    if (erro.extra && erro.extra.retryAfter) res.set('Retry-After', String(erro.extra.retryAfter));
    return res.status(erro.status).json({ auth: false, codigo: erro.codigo, message: erro.message });
};

/** Segue a requisição como o colaborador de integração do token (permissões, filiais e auditoria dele). */
async function seguirComoIntegracao(req, res, next, { reg, forma }) {
    integracao.conferir(reg, { ip: req.ip, forma });
    integracao.limitar(reg);
    const rota = rotasIntegracao.permissaoDaRota(req.method, req.originalUrl);
    if (!rota.permitido) {
        return res.status(403).json({ auth: false, codigo: 'rota_nao_liberada', message: `${req.method} ${req.originalUrl.split('?')[0]} não está liberado para tokens de integração.` });
    }
    const userId = Number(reg.COLABORADOR_ID);
    req.userId = userId;
    req.acessadoPor = null;
    req.restritoUsuario = null;
    req.xkey = null;
    req.restrito = false;
    req.supervisor = helper.ehSupervisor(reg.V_SUPERVISOR) ? 'S' : 'N';
    req.tipo = 'V';
    req.operacoes = [];
    req.integracao = { id: reg.ID, descricao: reg.DESCRICAO || '', forma };
    req.token_api = { id: reg.ID, descricao: reg.DESCRICAO || '', tipo: 'INTEGRACAO' };

    contexto.executar({ userId, supervisor: req.supervisor, restrito: false, acessadoPor: null, integracao: req.integracao }, async () => {
        try {
            if (rota.codigos.length && !(await temAlguma(rota.codigos, userId))) {
                return res.status(403).json({
                    auth: false, codigo: 'sem_permissao', permissao: rota.codigo,
                    message: `O usuário de integração "${reg.V_NOME || userId}" não tem a permissão ${rota.codigos.join(' ou ')} (${rota.recurso}). Libere em Cadastros > Colaboradores > Permissões de acesso.`,
                });
            }
            integracao.registrarUso(reg, req.ip, forma);
            contexto.vincularRequisicao(req);
            next();
        } catch (erro) {
            console.error('Erro ao validar o token de integração:', erro && erro.message ? erro.message : erro);
            if (!res.headersSent) res.status(500).json({ auth: false, message: 'Não foi possível validar o acesso. Tente novamente.' });
        }
    });
}

async function temAlguma(codigos, userId) {
    for (const codigo of codigos) if (await helper.verificarPermissao(codigo, userId)) return true;
    return false;
}

/**
 * Assistente de IA: acrescenta `restricoes` (o que o usuário deixa de ver na consulta) e, sem a permissão do dado, troca os
 * campos por { bloqueado, mensagem }, tenham valor ou não.
 */
function completarResposta(res, restricoes, bloqueado) {
    if (!restricoes.length && !bloqueado) return;
    const json = res.json.bind(res);
    res.json = (corpo) => {
        if (res.statusCode >= 400 || !corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return json(corpo);
        const campos = bloqueado ? Object.fromEntries(bloqueado.campos.map((c) => [c, { bloqueado: true, mensagem: bloqueado.aviso }])) : {};
        return json({ ...corpo, ...campos, ...(restricoes.length ? { restricoes } : {}) });
    };
}

async function verificar(req, res, next) {
    let doToken;
    try {
        doToken = await identificarIntegracao(req);
        if (doToken) return await seguirComoIntegracao(req, res, next, doToken);
    } catch (erro) {
        if (erro instanceof integracao.ErroToken) return responderErroToken(res, erro);
        throw erro;
    }

    // Verifica se a API SAX está ativa. Com várias empresas na mesma API o navegador não envia o
    // token-api-sax: vale o da empresa cadastrado na Xkey (token_api), com as mesmas restrições de hoje
    // (empresas, marcas, fornecedores e setores liberados). Integrações que enviam o token usam o delas.
    let token_api = req.headers['token-api-sax']
    const dadosContexto = contexto.atual();
    if (!token_api && bancoEmpresa.multiEmpresa() && dadosContexto && dadosContexto.empresa) {
        try {
            token_api = await empresas.tokenApi(dadosContexto.empresa.cnpj);
        } catch (erro) {
            return res.status(erro.status || 503).json({ auth: false, message: erro.message });
        }
    }
    if (token_api || !bancoEmpresa.multiEmpresa()) {
        if (!token_api) return res.status(401).json({ auth: false, codigo: 'aplicacao_nao_autorizada', message: 'Nenhum token de API enviado.' });

        const token_api_obj = await APISaxService.token(token_api)
        if(!token_api_obj) return res.status(401).json({ auth: false, codigo: 'aplicacao_nao_autorizada', message: 'Aplicação não autorizada' })
        // Só a identificação: as listas do token (empresas, marcas, fornecedores, setores) não restringem mais nada;
        // valem as restrições do usuário (liberação de filial, setores do colaborador...)
        req.token_api = { id: token_api_obj.get('id'), descricao: token_api_obj.get('descricao') || '', tipo: 'APLICACAO' }
    }


    // JWT
    const token = req.headers['x-access-token'];
    if (!token) return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: 'Nenhum token enviado.' });
    
    // Verificação síncrona (sem callback async), para que uma falha no banco abaixo chegue ao try/catch acima
    let decoded;
    try {
        decoded = jwt.verify(token, process.env.SECRET);
    } catch (err) {
        // Token de sessão vencido ou inválido: 401 com código, para a tela pedir um novo login
        return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: err.name === 'TokenExpiredError' ? 'Sessão expirada.' : 'Falha na autenticação do token.' });
    }
    // O token precisa ser da empresa da requisição (identificar_empresa já usa a empresa do token)
    if (bancoEmpresa.multiEmpresa() && !decoded.empresa) {
        return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: 'Sessão anterior à troca de servidor. Faça login novamente.' });
    }

    // verifica as permissões do usuário
    const userId = decoded.codigo || decoded.id;

    if (!userId) {
        return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: 'Token inválido: falta identificação do usuário.' });
    }

    const colaborador = await Colaborador.findOne({ where: { codigo: userId }});

    // Colaborador inativado, sem acesso ao sistema ou bloqueado depois do login: a sessão deixa de valer
    // (o "Acesso restrito" usa o colaborador 1 só como referência e não passa por esta regra)
    if (decoded.restrito !== true && colaborador && (colaborador.get('ativo') !== 'S' || colaborador.get('acesso') !== 'S' || String(colaborador.get('bloqueado') || 'N').toUpperCase() === 'S')) {
        return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: 'O seu acesso foi bloqueado ou desativado. Procure um supervisor.' });
    }

    // Contador (alguém de fora da empresa): com prazo de acesso e só as rotas de utils/contador_rotas.js
    const contador = decoded.restrito === true && !decoded.acessado_por ? acessoContador.INTERNO : await acessoContador.ler(userId);
    if (acessoContador.vencido(contador)) {
        return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: acessoContador.MSG_VENCIDO });
    }
    let codigosContador = [];
    if (contador.contador) {
        const rota = rotasContador.permissaoDaRota(req.method, req.originalUrl);
        if (!rota.permitido) return res.status(403).json({ codigo: 'rota_nao_liberada', message: acessoContador.MSG_ROTA });
        codigosContador = rota.codigos;
    }
    // Assistente de IA (mcp/): só as consultas de mcp/rotas.js, com a permissão de cada uma. O contador não usa.
    let codigosAssistente = [];
    let dadosAssistente = null;
    let areaAssistente = null;
    if (decoded.tipo === ASSISTENTE) {
        const rota = contador.contador ? { permitido: false } : rotasAssistente.permissaoDaRota(req.method, req.originalUrl);
        if (!rota.permitido) return res.status(403).json({ codigo: 'rota_nao_liberada', message: 'Esta consulta não está liberada para assistentes de IA.' });
        codigosAssistente = rota.codigos;
        dadosAssistente = rota.dados || null;
        areaAssistente = rota.area || null;
    }
	    //const permissoes = await Permissoes.findAll({where: {colaborador: helper.verificarDecodificarPk(colaborador.codigo)}})

    let url = req.originalUrl.split('/')
    url = [url[0],url[1]].join('/')

    let itens = [{
        id: 0, 
        modulo_id: 0, 
        nome: 'Alterar senha', 
        descricao: '', 
        opcao: '', 
        tipo: '', 
        controlador_frontend: '', 
        metodo_frontend: '', 
        icone: '', 
        url_requisicao: '/auth/alt_senha/', 
        metodo_requisicao: 'POST'
    }];

    const operacoes = []
    /*for(let i = 0; i < permissoes.length; i++){
        operacoes.push(permissoes[i].dataValues.operacoes)
        let itm = await Item.findOne({where: [
            {opcao: permissoes[i].dataValues.operacoes},
            {[Op.and]: {url_requisicao: url}},
            {[Op.and]: {metodo_requisicao: req.method}},
        ]})
        if(itm != null){
            itens.push(itm.dataValues)
        }
    }*/
    
    if(itens.length == 0){
        return res.status(200).json({ auth: false, message: 'Acesso negado.' });
    }

    // se tudo estiver ok, salva no request para uso posterior
    req.userId = userId;
    // Acesso assumido por um supervisor/acesso restrito (POST /auth/acessar_como): herda só as permissões do alvo
    req.acessadoPor = decoded.acessado_por && typeof decoded.acessado_por === 'object' ? decoded.acessado_por : null;
    req.restritoUsuario = decoded.restrito_usuario ? String(decoded.restrito_usuario).trim() : null;
    // Login pela conta Xkey: quem entrou, para conferir a senha de novo (services/geral/confirmar_senha.js)
    req.xkey = decoded.xkey && typeof decoded.xkey === 'object' && !req.acessadoPor ? decoded.xkey : null;
    // Login "Acesso restrito" (modo admin, validado na Xkey): acesso total, como supervisor,
    // mesmo que o colaborador usado (código 1) não seja supervisor no cadastro do cliente
    req.restrito = decoded.restrito === true && !req.acessadoPor;
    // O contador nunca é supervisor, mesmo que o cadastro diga o contrário (o desktop pode marcar)
    req.supervisor = req.restrito || (!contador.contador && colaborador && helper.ehSupervisor(colaborador.get('supervisor'))) ? 'S' : 'N';
    req.contador = contador.contador;
    req.tipo = colaborador ? (colaborador.get('tipo') || colaborador.get('TIPO') || 'V') : 'V';
    req.operacoes = operacoes

    // helper.verificarPermissao() consulta este contexto para liberar supervisor e acesso restrito
    contexto.executar({ userId, supervisor: req.supervisor, restrito: req.restrito, acessadoPor: req.acessadoPor }, async () => {
        try {
            if (codigosContador.length && !(await temAlguma(codigosContador, userId))) {
                return res.status(403).json({
                    codigo: 'sem_permissao', permissao: codigosContador[0],
                    message: `O seu acesso de contador não tem a permissão ${codigosContador.join(' ou ')}.<br><br><b>Peça a um supervisor da empresa a liberação em Cadastros &gt; Colaboradores &gt; Permissões de acesso.</b>`,
                });
            }
            if (codigosAssistente.length && !(await temAlguma(codigosAssistente, userId))) {
                return res.status(403).json({
                    codigo: 'sem_permissao', permissao: codigosAssistente[0],
                    message: `Você não tem a permissão ${codigosAssistente.join(' ou ')} no MaestriaTech. ${comoLiberar(codigosAssistente)}`,
                });
            }
            // Dado que exige outra permissão além da de entrar na tela (ex.: centro de custo)
            const bloqueado = dadosAssistente && !(await temAlguma([dadosAssistente.codigo], userId)) ? dadosAssistente : null;
            if (bloqueado && !bloqueado.campos) return res.status(403).json({ codigo: 'sem_permissao', permissao: bloqueado.codigo, message: bloqueado.aviso });
            // Carregado só no uso: o serviço usa controllers que dependem deste middleware
            const restricoes = areaAssistente ? await require('../services/parametro/assistente_acesso').restricoes(req, areaAssistente, req.query) : [];
            completarResposta(res, restricoes, bloqueado);
        } catch (erro) {
            console.error('Erro ao conferir a permissão da rota:', erro && erro.message ? erro.message : erro);
            return res.status(500).json({ message: 'Não foi possível validar o acesso. Tente novamente.' });
        }
        contexto.vincularRequisicao(req);
        next();
    });
}