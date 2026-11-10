const helper = require('../../utils/helper.util');
const { ErroFiltro } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/produto_alteracao');

/*
 * Venda e Faturamento > Produtos > Alteração dinâmica de produtos (TForm_AlteraGrupoProd do desktop): só a parte HTTP.
 * Acesso pela 363.01 (como o menu do desktop); gravar exige também Alterar produtos (009.03), que o desktop não
 * conferia nesta tela.
 *
 *   GET  /produto_alteracao              listagem para escolher os produtos (filtros da barra e avançado da tela Produtos)
 *   GET  /produto_alteracao/opcoes       o que existe no banco (modelo, compra automática, Precode), filiais e características
 *   POST /produto_alteracao/previa       de → para por produto e os bloqueios
 *   POST /produto_alteracao              efetiva (tudo ou nada) e gera as pendências das integrações
 *   POST /produto_alteracao/pendencias   pendências manuais (Xkey Marketplace: produto, fotos, estoque; Precode: estoque)
 */

const { PERMISSOES } = servico.catalogo;

async function permitido(req, res, chave) {
	const p = PERMISSOES[chave];
	if (await helper.verificarPermissao(p.codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho} &gt; Marcar ${p.funcao} (${p.codigo})</small>`,
		permissao: p.codigo,
	});
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message] });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Alteração dinâmica de produtos: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.${contexto.startsWith('gravar') ? ' Nada foi alterado; tente novamente.' : ''}` });
}

const rota = (contexto, permissoes, fn) => async (req, res) => {
	for (const p of permissoes) if (!await permitido(req, res, p)) return;
	try { await fn(req, res); } catch (erro) { responderErro(res, erro, contexto); }
};

const codificar = (l) => ({ ...l, codigo: helper.verificarCodificarPk(l.codigo) });

module.exports.index = rota('carregar os produtos', ['acessar'], async (req, res) => {
	const r = await servico.listar(req, req.query);
	res.json(r.data ? { ...r, data: r.data.map(codificar) } : r);
});

module.exports.opcoes = rota('carregar as opções da tela', ['acessar'], async (req, res) => {
	res.json(await servico.opcoes());
});

module.exports.previa = rota('montar a prévia da alteração', ['acessar', 'alterar'], async (req, res) => {
	const body = req.body || {};
	const r = await servico.analisar(req, body);
	if (r.status) return res.status(r.status).json({ message: r.message, erros: r.erros });
	const offset = Math.max(Number(body.offset) || 0, 0);
	const limit = Number(body.limit) === -1 ? servico.regras.LIMITE : Math.min(Math.max(Number(body.limit) || 25, 1), servico.regras.LIMITE);
	// Bloqueados primeiro, depois os que mudam e por fim os que já estão com os valores novos
	const ordenados = [...r.itens.filter((i) => i.bloqueado), ...r.itens.filter((i) => !i.bloqueado && !i.ignorado), ...r.itens.filter((i) => i.ignorado)];
	const lista = body.somente === 'alterar' ? ordenados.filter((i) => !i.ignorado) : ordenados;
	res.json({
		total: r.itens.length, alterar: r.alterar, ignorados: r.ignorados, bloqueados: r.bloqueados.length, limite: servico.regras.LIMITE,
		novos: r.novos, rotulos: servico.regras.ROTULOS,
		itens: lista.slice(offset, offset + limit), total_itens: lista.length,
	});
});

module.exports.efetivar = rota('gravar a alteração', ['acessar', 'alterar'], async (req, res) => {
	res.json(await servico.efetivar(req, req.body || {}));
});

module.exports.pendencias = rota('gerar as pendências', ['acessar'], async (req, res) => {
	res.json(await servico.pendencias(req, req.body || {}));
});
