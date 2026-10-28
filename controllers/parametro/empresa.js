const EmpresaService = require('../../services/parametro/empresa');
const ClienteService = require("../../services/geral/cliente");
const helper = require('../../utils/helper.util');
const { QueryTypes } = require('sequelize');
const database = require('../../databases/sq_principal');

// Tipo da imagem pelos primeiros bytes (o banco não guarda o formato)
function tipoImagem(buffer) {
	const hex = buffer.subarray(0, 4).toString('hex').toUpperCase();
	if (hex.startsWith('FFD8')) return 'image/jpeg';
	if (hex.startsWith('89504E47')) return 'image/png';
	if (hex.startsWith('47494638')) return 'image/gif';
	if (hex.startsWith('424D')) return 'image/bmp';
	return null;
}

// Senhas gravadas pelo SAX desktop (e-mail do financeiro e Correios) nunca saem na resposta:
// a rota é aberta a qualquer usuário logado e nenhuma tela do SAX Web ou do aplicativo as usa.
const CAMPOS_SECRETOS = ['senha_email_finan', 'correio_senha'];
function semSegredos(empresa) {
	if (!empresa || typeof empresa !== 'object') return empresa;
	const dados = typeof empresa.get === 'function' ? { ...empresa.get({ plain: true }) } : { ...empresa };
	CAMPOS_SECRETOS.forEach((campo) => delete dados[campo]);
	return dados;
}

module.exports.logo = async function (req, res) {
	try {
		const codigo = helper.verificarDecodificarPk(req.params.id);
		const linhas = await database.query(
			'SELECT LOGOMARCA, LOGONFE FROM empresas WHERE FILIAL = :codigo LIMIT 1',
			{ replacements: { codigo }, type: QueryTypes.SELECT }
		);
		const linha = linhas[0];
		const imagem = linha && [linha.LOGOMARCA, linha.LOGONFE].find((b) => b && b.length > 0 && tipoImagem(Buffer.from(b)));
		if (!imagem) return res.status(204).send();

		const buffer = Buffer.from(imagem);
		res.json({ mime: tipoImagem(buffer), base64: buffer.toString('base64') });
	} catch (erro) {
		res.status(500).send({ erro: erro.message });
	}
}

module.exports.index = async function (req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		params.userId = req.userId

		const empresas = await EmpresaService.list(params)
		for(let i = 0; i < empresas.length; i++){
			empresas[i].codigo = helper.verificarCodificarPk(empresas[i].codigo)
		}
		res.json({ "total": typeof empresas.total !== 'undefined' ? empresas.total : empresas.length, "data": empresas.map(semSegredos) })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function (req, res) {
	try{
		const empresa = await EmpresaService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api, userId: req.userId })
		if(empresa != null)
			empresa.codigo = helper.verificarCodificarPk(empresa.codigo)
		
		res.json(semSegredos(empresa))
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function (req, res) {
    try {
        const { id_cliente_origem } = req.body;
        
        // Consulta o cliente no banco
        const cliente = await ClienteService.details({ codigo: id_cliente_origem });
        
        if (cliente.id_empresa_dest !== null) {
            return res.status(400).json({ error: "O cliente já está vinculado a uma empresa." });
        }
        
        // Se tudo estiver certo, cria a empresa
        const empresa = await EmpresaService.create(req.body);
        res.json(semSegredos(empresa));
        
    } catch (erro) {
        console.error("Erro ao criar empresa:", erro);
        res.status(500).send({ error: "Erro interno do servidor." });
    }
};

module.exports.update = async function (req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)
		let empresa = await EmpresaService.update(pReq)
		
		empresa.codigo = helper.verificarCodificarPk(empresa.codigo)
		//empresa.vendedor.codigo = helper.verificarCodificarPk(empresa.vendedor.codigo)
		empresa.vendedor_id = helper.verificarCodificarPk(empresa.vendedor_id)
		
		res.json(semSegredos(empresa));
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const empresa = await EmpresaService.delete(list_ids);
		res.json(empresa);
	}catch(erro){
		res.status(500).send(erro)
	}
}