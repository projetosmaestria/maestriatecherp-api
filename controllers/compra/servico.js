const ServicoService = require('../../services/compras/servico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');

/*
 * Cadastro de serviços (publico.cad_serv): parte HTTP. As regras ficam em services/compras/servico.js.
 * A consulta (GET) não é barrada: a lista serve à venda, à solicitação de serviço e à cotação de compra.
 * Gravação com as permissões do desktop (Servicos.pas): 013.02 Novo, 013.03 Alterar, 013.04 Excluir, e auditoria.
 */

// Cadastros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > Serviços > 013 - Cadastro
const PERMISSAO = {
	novo: { codigo: '013.02', funcao: 'Novo (013.02)', acao: 'cadastrar serviços' },
	alterar: { codigo: '013.03', funcao: 'Alterar (013.03)', acao: 'alterar serviços' },
	excluir: { codigo: '013.04', funcao: 'Excluir (013.04)', acao: 'excluir serviços' },
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Serviços &gt; 013 - Cadastro';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };
const LOG = { tabela: 'cad_serv', entidade: 'Serviço', rotulos: ServicoService.ROTULOS };

const mensagemPermissao = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${p.funcao}</small>`;

/** 403 com o caminho da permissão; null quando o usuário pode. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({ message: mensagemPermissao(permissao), permissao: permissao.codigo });
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ServicoService.ErroServico) {
		const erros = erro.detalhes && erro.detalhes.erros;
		const message = erros && erros.length
			? `${erro.message}<ul class="text-left mb-0">${erros.map((e) => `<li>${String(e).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))}</li>`).join('')}</ul>`
			: erro.message;
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message, ...erro.detalhes });
	}
	console.error(`Serviços: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /servico — listagem antiga (venda). */
module.exports.index = async function (req, res) {
	try {
		const params = { ...req.query, token_api: req.token_api };
		const servicos = await ServicoService.list(params);
		for (let i = 0; i < servicos.length; i++) servicos[i].codigo = helper.verificarCodificarPk(servicos[i].codigo);
		res.json({ total: servicos.length, data: servicos });
	} catch (erro) {
		responderErro(res, erro, 'listar os serviços');
	}
};

/** GET /servico/busca — busca do modal compartilhado (helpers/buscas/servico.js). */
module.exports.busca = async function (req, res) {
	try {
		res.json(await ServicoService.buscar(req.query));
	} catch (erro) {
		responderErro(res, erro, 'buscar os serviços');
	}
};

/** GET /servico/cadastro_padroes — listas do mini-cadastro e se o usuário pode cadastrar (013.02). */
module.exports.cadastroPadroes = async function (req, res) {
	try {
		const padroes = await ServicoService.padroesCadastro();
		const pode = await helper.verificarPermissao(PERMISSAO.novo.codigo, req.userId);
		res.json({ ...padroes, pode_cadastrar: pode, aviso_permissao: pode ? '' : mensagemPermissao(PERMISSAO.novo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar os dados do cadastro de serviços');
	}
};

module.exports.read = async function (req, res) {
	try {
		const servico = await ServicoService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api });
		if (servico != null) servico.codigo = helper.verificarCodificarPk(servico.codigo);
		res.json(servico);
	} catch (erro) {
		responderErro(res, erro, 'carregar o serviço');
	}
};

/** POST /servico — { descricao, grupo, marca, modelo, valor, garantia, ativo, outro_codigo } (013.02). */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const servico = await ServicoService.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: servico.codigo, acao: 'I', depois: ServicoService.paraLog(servico), descricao: servico.descricao });
		res.status(201).json({ message: `Serviço ${servico.codigo} - ${servico.descricao} cadastrado.`, ...servico });
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o serviço');
	}
};

/** PUT /servico/:id (013.03); campos ausentes ficam como estão. */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await ServicoService.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: ServicoService.paraLog(antes), depois: ServicoService.paraLog(depois), descricao: depois.descricao });
		res.json({ message: `Serviço ${depois.codigo} alterado.`, ...depois });
	} catch (erro) {
		responderErro(res, erro, 'alterar o serviço');
	}
};

/** DELETE /servico/:id — um ou vários (vírgula), tudo ou nada; com movimento responde 409 (013.04). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await ServicoService.excluir(req.params.id);
		for (const s of excluidos) await auditoria.registrar(req, { ...LOG, registroId: s.codigo, acao: 'E', antes: ServicoService.paraLog(s), descricao: s.descricao });
		res.json({ message: excluidos.length === 1 ? `Serviço ${excluidos[0].codigo} excluído.` : `${excluidos.length} serviços excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o serviço');
	}
};

module.exports.PERMISSAO = PERMISSAO;
module.exports.mensagemPermissao = mensagemPermissao;
