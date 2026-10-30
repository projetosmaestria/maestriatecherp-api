const Principal = require('../databases/principal');
var jwt = require('jsonwebtoken');
const Permissoes = require('../models/vendas/permissoes');
const Colaborador = require('../models/vendas/colaborador');
const { createHash } = require('crypto');
const fetch = require('node-fetch');
const helper = require('../utils/helper.util');
const { semCredenciais } = require('../utils/credenciais');

const PagIniUsuario = require('../models/geral/pag_ini_usuario');
const Empresa = require('../models/parametro/empresa');
const bancoEmpresa = require('../utils/banco_empresa');
const empresas = require('../services/geral/empresa_cnpj');
const contexto = require('../utils/contexto_requisicao');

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
        const empresa = await empresas.localizar(req.body.cnpj || (req.empresa && req.empresa.cnpj));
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
        const params = new URLSearchParams();
        params.append('email', req.body.usuario);
        params.append('password', req.body.senha);

        const response = await fetch("http://app.xkeysti.com.br/v2/api/v2/login.php", {method: 'post', body: params});
        const json = await response.json();

        if(json.login == 'success'){
            usuario = await Colaborador.findOne({where: { codigo: 1 }});
            // Acesso restrito: acesso total (como supervisor), independente do cadastro do colaborador 1 no cliente.
            // O token leva "restrito" e o middleware verificarjwt libera todas as permissões.
            if (usuario) {
                usuario.dataValues.supervisor = 'S';
                usuario.dataValues.restrito = true;
            }
        }
    }else{
        usuario = await Colaborador.findOne({
            where: {
                apelido: req.body.usuario, 
                senha: createHash('sha256').update(req.body.senha).digest('hex'),
                acesso: 'S',
                ativo: 'S'
            }
        });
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

    return res.json({ auth: false, mensagem: 'Login inválido!' });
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
        const permissoes = await Permissoes.findAll({ where: { colaborador: req.userId } });
        // Supervisor e acesso restrito (login "Acesso restrito") têm acesso total: o front libera tudo com supervisor = 'S'
        res.json({
            supervisor: req.supervisor === 'S' ? 'S' : 'N',
            restrito: req.restrito === true,
            permissoes: permissoes.map((p) => p.operacoes),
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
    let senha = req.body.senha;
    if(this.validaSenha(senha)){
        const usuario = await Colaborador.findOne({
            where: {
                codigo: req.userId, 
                senha: createHash('sha256').update(req.body.senha_antiga).digest('hex')
            }
        });
        
        if (!usuario) {
            res.send({
                success: false,
                field: 'a',
                message: `A senha antiga não confere`
            });
        }else{
            usuario.senha = createHash('sha256').update(senha).digest('hex');
        
            await usuario.update(usuario.dataValues)
                .then(num => {
                    if (num) {
                        res.send({
                            success: true,
                            message: `Senha alterada com sucesso.`,
                        });
                    } else {
                        res.send({
                            success: false,
                            message: `Erro ao alterar a senha!`
                        });
                    }
                })
                .catch(err => {
                    console.log(err)
                    res.send({
                        success: false,
                        field: 'a',
                        message: "Erro na atualização do usuário "
                    });
                });
        }
    }else{
        res.send({ 
            success: false, 
            field: 'n',
            message: 'A senha deve ter no mínimo 8 caracteres, Uma letra maiúscula, uma letra minúscula, um número e um caractere especial.' 
        });
    }
    
}
