const Principal = require('../databases/principal');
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
        // Login sem o cache: o cadastro na Xkey (url_node, IP) pode ter acabado de mudar. A conferência
        // periódica do front (cache: true) usa o cache, para não consultar a Xkey a cada página de cada usuário
        const empresa = await empresas.localizar(req.body.cnpj || (req.empresa && req.empresa.cnpj), { atualizar: req.body.cache !== true });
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
        return res.json({ cnpj: empresa.cnpj, nome: nome || empresa.nome || empresa.cnpj });
    } catch (erro) {
        if (erro.status) return res.status(erro.status).json({ message: erro.message });
        console.error('[Empresa] Erro ao acessar o banco da empresa:', erro);
        return res.status(503).json({ message: 'Não foi possível acessar o banco desta empresa. Entre em contato com o suporte.' });
    }
}

/*
 * POST /auth/restrito { usuario, senha }: "Acesso restrito" sem CNPJ. Confere o e-mail e a senha na Xkey e
 * devolve as empresas habilitadas no SaxWeb para o front mostrar a escolha. Não entra em nenhuma empresa nem
 * gera token: a entrada continua pelo POST /auth/empresa + POST /auth com modo 'admin'.
 */
module.exports.restrito = async function(req, res) {
    try {
        const lista = await acessoRestrito.listarEmpresas(req.body && req.body.usuario, req.body && req.body.senha);
        return res.json({ auth: true, empresas: lista });
    } catch (erro) {
        if (erro.status) return res.status(erro.status).json({ auth: false, mensagem: erro.message, message: erro.message });
        console.error('[Acesso restrito] Erro ao listar as empresas:', erro);
        return res.status(503).json({ auth: false, mensagem: 'Não foi possível conferir o acesso agora. Tente novamente em instantes.' });
    }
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

    // Com várias empresas na API, o login (inclusive o "Acesso restrito") precisa do CNPJ da empresa
    if (bancoEmpresa.multiEmpresa() && !req.empresa) {
        return res.status(400).json({ auth: false, mensagem: 'Informe o CNPJ da empresa.' });
    }
    if(req.body.modo == 'admin'){
        // Acesso restrito com CNPJ: a mesma conferência do Acesso restrito sem CNPJ (saxwebv2, saxweb_app/empresas),
        // que só aceita usuários da Xkey nos grupos liberados. O api/v2/login.php não confere grupos.
        let liberado = false;
        try {
            await acessoRestrito.listarEmpresas(req.body.usuario, req.body.senha);
            liberado = true;
        } catch (erro) {
            if (!erro.status) throw erro;
            const mensagem = erro.message;
            return res.status(erro.status === 401 ? 200 : erro.status).json({ auth: false, mensagem, message: mensagem });
        }

        if(liberado){
            usuario = await Colaborador.findOne({where: { codigo: 1 }});
            // Acesso restrito: acesso total (como supervisor), independente do cadastro do colaborador 1 no cliente.
            // O token leva "restrito" e o middleware verificarjwt libera todas as permissões.
            if (usuario) {
                usuario.dataValues.supervisor = 'S';
                usuario.dataValues.restrito = true;
            }
        }
    }else{
        // Regras de acesso do desktop (u_login.pas / uUsuarioUtils.pas): senha em SHA-256 ou no MD5 antigo,
        // bloqueio do cadastro, bloqueio por senhas erradas e senha vencida (troca obrigatória antes de entrar)
        const verificacao = await acessoColaborador.verificarLogin(req.body.usuario, req.body.senha, req.body.origem);
        if (!verificacao.ok) {
            const corpo = { auth: false, mensagem: verificacao.mensagem, message: verificacao.mensagem };
            if (verificacao.troca_senha) Object.assign(corpo, { troca_obrigatoria: true, motivo: verificacao.motivo, regra_forte: verificacao.regra_forte, usuario: verificacao.apelido });
            return res.json(corpo);
        }
        // SAX Separação (Windows): o usuário do Windows da estação precisa ser o do cadastro (USUARIO_WINDOWS), como no desktop
        if (String(req.body.origem || '').toLowerCase() === 'sax_separacao') {
            const windows = await acessoColaborador.conferirUsuarioWindows(verificacao.codigo, req.body.usuario_windows, req.headers['x-estacao']);
            if (!windows.ok) return res.json({ auth: false, mensagem: windows.mensagem, message: windows.mensagem, codigo: 'usuario_windows' });
        }
        usuario = await Colaborador.findOne({ where: { codigo: verificacao.codigo } });
    }

    if (usuario) {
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
        const empresa = req.empresa ? { cnpj: req.empresa.cnpj, prefixo: req.empresa.prefixo, ip: req.empresa.ip } : null;
        const opcoesToken = process.env.JWT_EXPIRACAO ? { expiresIn: process.env.JWT_EXPIRACAO } : {};
        const token = jwt.sign(empresa ? { ...dadosUsuario, empresa } : dadosUsuario, process.env.SECRET, opcoesToken)
        return res.json({ auth: true, token: token, usuario: dadosUsuario, empresa: empresa ? { cnpj: empresa.cnpj, prefixo: empresa.prefixo } : null });
    }

    return res.json({ auth: false, mensagem: 'Login inválido!', message: 'Login inválido!' });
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
        const [permissoes, fonte, livraria] = await Promise.all([
            Permissoes.findAll({ where: { colaborador: req.userId } }),
            // Tamanho das letras (preferência do usuário ou padrão do sistema): o template já sai com ele (nunca falha)
            preferenciasUsuario.tamanhoFonte(Number(req.userId) || 0),
            // Empresa do login é livraria: o menu e a tela de marcas mostram "Editoras / Marcas" (nunca falha)
            require('../utils/parametros_cliente').livraria().catch(() => false),
        ]);
        // Supervisor e acesso restrito (login "Acesso restrito") têm acesso total: o front libera tudo com supervisor = 'S'
        res.json({
            supervisor: req.supervisor === 'S' ? 'S' : 'N',
            restrito: req.restrito === true,
            permissoes: permissoes.map((p) => p.operacoes),
            tamanho_fonte: fonte.tamanho,
            livraria,
            // Módulos contratados à parte (instalados e liberados à empresa): o front mostra o módulo só com a licença (nunca falha)
            modulos: await require('../utils/modulos_instalados').licenciados().catch(() => []),
        });
    } catch (erro) {
        console.error('Erro ao consultar as permissões do usuário:', erro);
        res.status(500).json({ message: 'Não foi possível consultar as permissões do usuário.' });
    }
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
