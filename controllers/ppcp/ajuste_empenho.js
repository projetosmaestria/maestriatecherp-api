const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const visibilidade = require('../../utils/visibilidade_producao');
const servico = require('../../services/ppcp/ajuste_empenho');

/*
 * PPCP > Ajuste de empenho (tela de operação por OP; desktop PCP/AjustesEmpenho.pas), rotas em routes/ppcp/ordens_producao.js
 * com a permissão 1038 no middleware (01 Consultar, 02 Gravar o ajuste, 03 Incluir/trocar/excluir componente, 04
 * Registrar perdas, 05 Relatórios). Regras no serviço único services/ppcp/ajuste_empenho.js (o mesmo do encerramento).
 *
 * Visibilidade (dec. 16): OP de empresa não liberada ao usuário (e, sem a 400.12, de outro responsável) responde 404,
 * como o encerramento. Auditoria (dec. 17): uma linha por componente (tabela ajuste_empenho) e por perda (apon_perda),
 * sempre com o código da OP como registro; o histórico agrupado da OP junta as duas com o da própria OP (producoes).
 */

const numero = (v) => Number(v) || 0;

async function opVisivel(req, res) {
	const id = Number(helper.verificarDecodificarPk(req.params.id));
	if (!(await visibilidade.liberada(req, id, { proprias: true }))) {
		res.status(404).json({ success: false, message: `Ordem de produção ${req.params.id} não encontrada.` });
		return 0;
	}
	return id;
}

function responderErro(res, erro, mensagemPadrao) {
	if (erro instanceof servico.ErroAjuste) return res.status(erro.status).json({ success: false, message: erro.message, ...erro.extra });
	console.error(`[AJUSTE DE EMPENHO] ${mensagemPadrao}:`, erro);
	return res.status(500).json({ success: false, message: `${mensagemPadrao}. Nada foi gravado.` });
}

async function auditarComponente(req, id, acao, r) {
	await auditoria.registrar(req, { tabela: 'ajuste_empenho', entidade: 'Ajuste de empenho', registroId: id, acao, antes: r.antes || null, depois: r.depois || null, rotulos: servico.ROTULOS, descricao: r.descricao });
}

/** GET /ordens_producao/:id/empenho (1038.01): empenho da OP para a tela. */
async function ler(req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		res.json(await servico.ler(req, id));
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível carregar o ajuste de empenho agora');
	}
}

/**
 * PUT /ordens_producao/:id/empenho (1038.02) { componentes: [{ item, produto, utilizado?, perdido?, setor?, lotes? }] }:
 * grava o ajuste, sem movimentar estoque. 200 { success, message, avisos, alterados }.
 */
async function gravar(req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		const r = await servico.gravar(req, id, req.body || {});
		for (const a of r.alterados) await auditarComponente(req, id, 'A', a);
		res.json({ success: true, message: `Ajuste de empenho da ordem de produção ${id} gravado.`, avisos: r.avisos, alterados: r.alterados.map((a) => a.item) });
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível gravar o ajuste de empenho agora');
	}
}

/** POST /ordens_producao/:id/empenho/componentes (1038.03) { produto, quantidade, setor }. 201 { success, item }. */
async function incluirComponente(req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		const corpo = req.body || {};
		const r = await servico.incluirComponente(req, id, { ...corpo, produto: helper.verificarDecodificarPk(corpo.produto) });
		await auditarComponente(req, id, 'I', r);
		res.status(201).json({ success: true, message: `Componente incluído no item ${r.item}.`, item: r.item });
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível incluir o componente agora');
	}
}

/** PUT /ordens_producao/:id/empenho/componentes/:item (1038.03) { produto?, quantidade?, setor? }: troca ou altera o componente. */
async function trocarComponente(req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		const corpo = req.body || {};
		const r = await servico.trocarComponente(req, id, numero(req.params.item), { ...corpo, ...(corpo.produto !== undefined ? { produto: helper.verificarDecodificarPk(corpo.produto) } : {}) });
		await auditarComponente(req, id, 'A', r);
		res.json({ success: true, message: r.trocaProduto ? `Componente do item ${r.item} trocado.` : `Componente do item ${r.item} alterado.`, item: r.item });
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível alterar o componente agora');
	}
}

/** DELETE /ordens_producao/:id/empenho/componentes/:item (1038.03): 409 com baixa, perda ou lote separado. */
async function excluirComponente(req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		const r = await servico.excluirComponente(req, id, numero(req.params.item));
		await auditarComponente(req, id, 'E', r);
		res.json({ success: true, message: `Componente do item ${r.item} excluído.` });
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível excluir o componente agora');
	}
}

/** GET /ordens_producao/:id/empenho/componentes/:item/lotes?setor= (1038.01): lotes com saldo no setor e a sugestão FIFO. */
async function lotes(req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		res.json(await servico.lotesDisponiveis(id, numero(req.params.item), req.query.setor));
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível consultar os lotes agora');
	}
}

/** POST /ordens_producao/:id/empenho/perdas (1038.04) { item, produto_destino, motivo, quantidade, lote?, perdido_componente? }. */
async function registrarPerda(req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		const corpo = req.body || {};
		const r = await servico.registrarPerda(req, id, { ...corpo, produto_destino: corpo.produto_destino ? helper.verificarDecodificarPk(corpo.produto_destino) : corpo.produto_destino });
		await auditoria.registrar(req, { tabela: 'apon_perda', entidade: 'Perda do ajuste de empenho', registroId: id, acao: 'I', depois: r.depois, rotulos: servico.ROTULOS_PERDA, descricao: r.descricao });
		if (r.componente) await auditarComponente(req, id, 'A', r.componente);
		res.status(201).json({ success: true, message: `Perda ${r.item} registrada.`, item: r.item });
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível registrar a perda agora');
	}
}

/** DELETE /ordens_producao/:id/empenho/perdas/:item (1038.04): perda apontada (baixada no apontamento) responde 409. */
async function removerPerda(req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		const r = await servico.removerPerda(req, id, numero(req.params.item));
		await auditoria.registrar(req, { tabela: 'apon_perda', entidade: 'Perda do ajuste de empenho', registroId: id, acao: 'E', antes: r.antes, rotulos: servico.ROTULOS_PERDA, descricao: r.descricao });
		res.json({ success: true, message: `Perda ${r.item} removida.` });
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível remover a perda agora');
	}
}

/**
 * GET /ordens_producao/:id/empenho/historico?offset=&limit= (1038.01 + 065.01 do Log de usuário): histórico agrupado do
 * empenho da OP — componentes (ajuste_empenho), perdas (apon_perda) e a própria OP (producoes: encerramento, estorno,
 * alteração) — no molde de GET /apontamento/:codBarras/historico.
 */
async function historico(req, res) {
	try {
		const id = await opVisivel(req, res);
		if (!id) return;
		const ids = [String(id)];
		await require('../geral/log_alteracao').historicoAgrupado(req, res, [
			{ tabela: 'ajuste_empenho', parte: 'Componente', ids },
			{ tabela: 'apon_perda', parte: 'Perda', ids },
			{ tabela: 'producoes', parte: 'Ordem de produção', ids },
		]);
	} catch (erro) {
		responderErro(res, erro, 'Não foi possível consultar o histórico agora');
	}
}

module.exports = { ler, gravar, incluirComponente, trocarComponente, excluirComponente, lotes, registrarPerda, removerPerda, historico };
