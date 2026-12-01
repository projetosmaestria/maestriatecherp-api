const helper = require('../../utils/helper.util');
const visibilidade = require('../../utils/visibilidade_producao');
const servico = require('../../services/ppcp/ordem_producao');
const { mensagem } = require('../../middlewares/permissao_ppcp');

/*
 * PPCP > Ordens de produção: criar, alterar, duplicar (formulário nos moldes do cadastro de produção do desktop).
 * Toda a regra fica no serviço único services/ppcp/ordem_producao.js, o mesmo do Gerador de OPs e da OP com o saldo.
 *   POST /ordens_producao             (424.02) cria a OP
 *   PUT  /ordens_producao/:id         (424.03) altera a OP (404 fora das empresas liberadas ou, sem 400.12, de outro usuário)
 *   GET  /ordens_producao/preparar    (424.02 ou 424.03) produto, roteiros, etapas, componentes e padrões para a tela
 *   GET  /ordens_producao/busca_pedidos (424.02 ou 424.03) pedidos/OS com o produto para vincular
 *   GET  /ordens_producao/busca_etapas  (424.02 ou 424.03) etapas dos roteiros do produto/grupo para "Incluir etapa"
 *   GET  /ordens_producao/componentes_info (424.02 ou 424.03) descrição, unidade, saldo no setor e custo de componentes
 *   GET  /ordens_producao/:id/edicao  (424.02 ou 424.03) a OP completa para editar ou duplicar
 * Respostas de erro: 422 { message, erros: [...] }, 409 { message, conflitos: [...] }, 403 com o caminho da permissão.
 */

function responderErro(res, erro, contexto) {
	if (erro instanceof servico.ErroOrdem) {
		const corpo = { success: false, message: erro.message };
		if (erro.status === 422) corpo.erros = erro.problemas;
		if (erro.status === 409) corpo.conflitos = erro.problemas;
		return res.status(erro.status).json(corpo);
	}
	console.error(`Ordem de produção (${contexto}):`, erro);
	return res.status(500).json({ success: false, message: `Não foi possível ${contexto} agora. Nada foi gravado; tente novamente.` });
}

/** Middleware: exige uma das permissões (criar ou alterar), para as consultas usadas pelo formulário. */
function exigirCriarOuAlterar(req, res, next) {
	Promise.all([helper.verificarPermissao('424.02', req.userId), helper.verificarPermissao('424.03', req.userId)])
		.then(([criar, alterar]) => (criar || alterar ? next() : res.status(403).json({ success: false, message: mensagem('424.02') })))
		.catch((erro) => {
			console.error('Permissão da ordem de produção:', erro);
			res.status(500).json({ success: false, message: 'Não foi possível conferir a permissão agora.' });
		});
}

async function idVisivel(req, res) {
	const id = Number(helper.verificarDecodificarPk(req.params.id));
	if (!Number.isInteger(id) || id <= 0 || !(await visibilidade.liberada(req, id, { proprias: true }))) {
		res.status(404).json({ success: false, message: `Ordem de produção ${req.params.id} não encontrada.` });
		return null;
	}
	return id;
}

module.exports.exigirCriarOuAlterar = exigirCriarOuAlterar;

module.exports.criar = async function (req, res) {
	try {
		const r = await servico.criarOrdem(req.body || {}, { req, origem: 'tela', descricao: req.body && req.body.duplicada_de ? `duplicada da OP ${Number(req.body.duplicada_de) || ''}` : '' });
		res.status(201).json({ success: true, codigo: r.codigo, cod_producao: r.codProducao, message: `Ordem de produção ${r.codigo} criada.` });
	} catch (erro) {
		responderErro(res, erro, 'criar a ordem de produção');
	}
};

module.exports.alterar = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const r = await servico.alterarOrdem(id, req.body || {}, { req });
		res.json({ success: true, codigo: r.codigo, cod_producao: r.codProducao, message: `Ordem de produção ${r.codigo} alterada.` });
	} catch (erro) {
		responderErro(res, erro, 'alterar a ordem de produção');
	}
};

module.exports.preparar = async function (req, res) {
	try {
		res.json(await servico.preparar({ produto: req.query.produto, quantidade: req.query.quantidade, roteiroId: req.query.roteiro_id, filial: req.query.filial }, req));
	} catch (erro) {
		responderErro(res, erro, 'carregar os dados do produto');
	}
};

module.exports.edicao = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const op = await servico.edicao(id);
		if (!op) return res.status(404).json({ success: false, message: `Ordem de produção ${id} não encontrada.` });
		res.json(op);
	} catch (erro) {
		responderErro(res, erro, 'carregar a ordem de produção');
	}
};

module.exports.buscaEtapas = async function (req, res) {
	try {
		res.json(await servico.buscarEtapas(req.query));
	} catch (erro) {
		responderErro(res, erro, 'buscar as etapas');
	}
};

module.exports.componentesInfo = async function (req, res) {
	try {
		res.json({ data: await servico.componentesInfo(req.query.itens) });
	} catch (erro) {
		responderErro(res, erro, 'carregar os componentes');
	}
};

module.exports.buscaPedidos = async function (req, res) {
	try {
		res.json(await servico.buscarPedidos(req.query, req));
	} catch (erro) {
		responderErro(res, erro, 'buscar os pedidos');
	}
};
