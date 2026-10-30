const Op = require('sequelize').Op;
const jwt = require('jsonwebtoken');
const Colaborador = require('../models/vendas/colaborador')
const Permissoes = require('../models/vendas/permissoes')
const Item = require('../models/vendas/permissoes_item')
const APISaxService = require('../services/geral/api_sax')
const helper = require('../utils/helper.util');
const contexto = require('../utils/contexto_requisicao');

module.exports = async function (req, res, next) {
    // Verifica se a API SAX está ativa
    const token_api = req.headers['token-api-sax']
    if (!token_api) return res.status(401).json({ auth: false, codigo: 'aplicacao_nao_autorizada', message: 'Nenhum token de API enviado.' });

    const token_api_obj = await APISaxService.token(token_api)
    if(!token_api_obj) return res.status(401).json({ auth: false, codigo: 'aplicacao_nao_autorizada', message: 'Aplicação não autorizada' })
    req.token_api = token_api_obj.dataValues


    // JWT
    const token = req.headers['x-access-token'];
    if (!token) return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: 'Nenhum token enviado.' });
    
    jwt.verify(token, process.env.SECRET, async function (err, decoded) {
        // Token de sessão vencido ou inválido: 401 com código, para a tela pedir um novo login
        if (err) return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: err.name === 'TokenExpiredError' ? 'Sessão expirada.' : 'Falha na autenticação do token.' });
        
        // verifica as permissões do usuário
        const userId = decoded.codigo || decoded.id;

        if (!userId) {
            return res.status(401).json({ auth: false, codigo: 'sessao_expirada', message: 'Token inválido: falta identificação do usuário.' });
        }

        const colaborador = await Colaborador.findOne({ where: { codigo: userId }});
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

        operacoes = []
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
        // Login "Acesso restrito" (modo admin, validado na Xkey): acesso total, como supervisor,
        // mesmo que o colaborador usado (código 1) não seja supervisor no cadastro do cliente
        req.restrito = decoded.restrito === true;
        req.supervisor = req.restrito || (colaborador && helper.ehSupervisor(colaborador.get('supervisor'))) ? 'S' : 'N';
        req.tipo = colaborador ? (colaborador.get('tipo') || colaborador.get('TIPO') || 'V') : 'V';
        req.operacoes = operacoes

        // helper.verificarPermissao() consulta este contexto para liberar supervisor e acesso restrito
        contexto.executar({ userId, supervisor: req.supervisor, restrito: req.restrito }, () => next());
    });
}