const Op = require('sequelize').Op;
const FornecedorService = require('../../services/compras/fornecedor');
const Permissoes = require('../../models/vendas/permissoes');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');

// Permissões de Parâmetros > Colaboradores > Configurar Permissões > Cadastros > 002 - Fornecedores
const PERMISSAO_NOVO = '002.02';
const PERMISSAO_ALTERAR = '002.03';
const PERMISSAO_EXCLUIR = '002.04';

// "Visual. forn. tipo ...": tipos de atividade (ATIV_EMPR) que o colaborador pode ver
const PERMISSOES_TIPO = {
	'002.12': ['D'],           // Distribuidora
	'002.13': ['I'],           // Indústria
	'002.14': ['O'],           // O.N.G.
	'002.15': ['M', 'E', 'F'], // Governamental (municipal, estadual, federal)
	'002.16': ['P'],           // Prestadora de serviços
	'002.17': ['R'],           // Revendedora
	'002.18': ['U'],           // (Outro)
};

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'cad_forn',
	entidade: 'Fornecedor',
	rotulos: {
		razao_social: 'Razão social', nome_fantasia: 'Nome fantasia', fis_jur: 'Pessoa', cnpj: 'CNPJ/CPF', inscricao: 'Inscrição estadual',
		regime_tribut: 'Regime tributário', ativ_empr: 'Atividade', ativo: 'Situação', contrib: 'Contribuinte de ICMS', suframa: 'SUFRAMA',
		telefone: 'Telefone', celular: 'Celular', fax: 'Fax', toll_free: '0800', email: 'E-mail', endereco: 'Logradouro', numero: 'Número',
		complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', pais: 'País', cep: 'CEP', cod_cidade_ibge: 'Código IBGE',
		observacoes: 'Observações', observacoes2: 'Observações 2', cnae: 'Atividade (CNAE)', transportadora_id: 'Transportadora',
		rede_grupo_id: 'Rede/grupo', depart_id: 'Centro de custo', centro_custo_id: 'Plano financeiro', projeto_id: 'Projeto',
		atividade_id: 'Atividade do projeto', cliente_copia_id: 'Cliente cópia', banco: 'Banco', agencia: 'Agência', conta: 'Conta',
		nome_titular_conta: 'Titular da conta', chave_pix: 'Chave PIX', prazo_entrega_estado: 'Prazos de entrega por UF',
		marketplace: 'IDs nos marketplaces', transportadora_mercos: 'IDs no Mercos',
	},
};
const descricaoLog = (f) => (f ? String(f.nome_fantasia || f.razao_social || '').trim() : '');

const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 002 - Fornecedores';

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} fornecedores.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

// Supervisor vê todos os tipos (retorna null = sem restrição)
async function tiposPermitidos(req) {
	if (req.supervisor === 'S') return null;

	const concedidas = await Permissoes.findAll({
		where: { colaborador: req.userId, operacoes: { [Op.in]: Object.keys(PERMISSOES_TIPO) } }
	});
	return concedidas.reduce((tipos, p) => tipos.concat(PERMISSOES_TIPO[p.operacoes] || []), []);
}

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		params.tipos_permitidos = await tiposPermitidos(req)

		const fornecedores = await FornecedorService.list(params)
		for(let i = 0; i < fornecedores.data.length; i++){
			fornecedores.data[i].codigo = helper.verificarCodificarPk(fornecedores.data[i].codigo)
		}
		res.json({ "total": fornecedores.count, "data": fornecedores.data })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function(req, res) {
	try{
		const fornecedor = await FornecedorService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api })
		const tipos = await tiposPermitidos(req)
		if(fornecedor && tipos && !tipos.includes(fornecedor.ativ_empr)) return res.json(null)
		if(fornecedor) fornecedor.codigo = helper.verificarCodificarPk(fornecedor.codigo)
		res.json(fornecedor)
	}catch(erro){
		console.log(erro)
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	if(!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (002.02)')
	try{
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const fornecedor = await FornecedorService.create(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: fornecedor && fornecedor.codigo, acao: 'I', depois: fornecedor, descricao: descricaoLog(fornecedor) })
		res.json(fornecedor);
	}catch(erro){
		if(erro instanceof FornecedorService.VinculoInvalido) return res.status(422).json({ message: erro.message })
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	if(!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (002.03)')
	try{
		const pReq = req.body || {};
		// O código vem da URL (PUT /fornecedor/:id); o do corpo é opcional e não pode apontar para outro registro
		pReq.codigo = helper.verificarDecodificarPk(req.params.id || pReq.codigo)
		if(!pReq.codigo) return res.status(400).json({ message: 'Código do fornecedor não informado.' })

		const antes = await FornecedorService.details({ codigo: pReq.codigo })
		let fornecedor = await FornecedorService.update(pReq)
		if(!fornecedor) return res.status(404).json({ message: 'Fornecedor não encontrado.' })

		const depois = await FornecedorService.details({ codigo: pReq.codigo })
		await auditoria.registrar(req, { ...LOG, registroId: pReq.codigo, acao: 'A', antes, depois, descricao: descricaoLog(depois) })
		
		fornecedor.codigo = helper.verificarCodificarPk(fornecedor.codigo)
		
		res.json(fornecedor);
	}catch(erro){
		if(erro instanceof FornecedorService.VinculoInvalido) return res.status(422).json({ message: erro.message })
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}

module.exports.delete = async function(req, res) {
	if(!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (002.04)')
	const id = req.params.id;
	const list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const excluidos = []
		for (const codigo of list_ids) excluidos.push(await FornecedorService.details({ codigo }))
		const fornecedor = await FornecedorService.delete(list_ids);
		for (const antes of excluidos.filter(Boolean)) {
			await auditoria.registrar(req, { ...LOG, registroId: antes.codigo, acao: 'E', antes, descricao: descricaoLog(antes) })
		}
		res.json(fornecedor);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}
