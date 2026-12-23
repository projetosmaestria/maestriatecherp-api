const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const visibilidade = require('../../utils/visibilidade_producao');
const { ErroEstoque } = require('../../services/estoque/erro');
const { ErroAjuste } = require('../../services/ppcp/ajuste_empenho');
const servico = require('../../services/ppcp/separacao_estoque');

/*
 * Separar estoque da ordem de produção (424.05), rotas /ordens_producao/:id/separacao. Regras em
 * services/ppcp/separacao_estoque.js. Ordem de empresa não liberada (e, sem a 400.12, de outro responsável) responde 404.
 * Auditoria na própria ordem (tabela producoes), um campo por componente, para aparecer no histórico dela.
 */

async function opVisivel(req, res) {
	const id = Number(helper.verificarDecodificarPk(req.params.id));
	if (id && await visibilidade.liberada(req, id, { proprias: true })) return id;
	res.status(404).json({ success: false, message: `Ordem de produção ${req.params.id} não encontrada.` });
	return 0;
}

function responderErro(res, erro, mensagem) {
	if (erro instanceof ErroAjuste) return res.status(erro.status).json({ success: false, message: erro.message, ...erro.extra });
	if (erro instanceof ErroEstoque) return res.status(erro.status).json({ success: false, message: erro.message, erros: (erro.problemas || []).map((p) => p.motivo) });
	console.error(`[SEPARAR ESTOQUE] ${mensagem}:`, erro);
	return res.status(500).json({ success: false, message: `${mensagem}. Nada foi gravado.` });
}

async function auditar(req, id, alterados, descricao) {
	if (!alterados.length) return;
	const por = (campo) => Object.fromEntries(alterados.map((a) => [`separado_${a.item}`, a[campo]]));
	await auditoria.registrar(req, {
		tabela: 'producoes', entidade: 'Ordem de produção', registroId: id, acao: 'A', antes: por('antes'), depois: por('depois'),
		rotulos: Object.fromEntries(alterados.map((a) => [`separado_${a.item}`, `Estoque separado: ${a.componente}`])), descricao,
	});
}

module.exports.ler = async function (req, res) {
	try {
		const id = await opVisivel(req, res);
		if (id) res.json(await servico.ler(req, id));
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível carregar a separação agora');
	}
};

module.exports.gravar = async function (req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		const r = await servico.gravar(req, id, req.body || {});
		await auditar(req, id, r.alterados, 'separação de estoque');
		res.json({ success: true, message: r.alterados.length ? `Separação da ordem de produção ${id} gravada.` : 'Nada mudou na separação.', alterados: r.alterados.map((a) => a.item), avisos: r.avisos });
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível gravar a separação agora');
	}
};

module.exports.limpar = async function (req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		const r = await servico.gravar(req, id, {}, { limpar: true });
		await auditar(req, id, r.alterados, 'separação de estoque retirada');
		res.json({ success: true, message: `Separação da ordem de produção ${id} retirada: os lotes voltaram a ficar disponíveis.` });
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível limpar a separação agora');
	}
};
