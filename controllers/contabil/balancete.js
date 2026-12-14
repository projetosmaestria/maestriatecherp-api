const helper = require('../../utils/helper.util');
const balancete = require('../../services/contabil/balancete');
const lotes = require('../../services/contabil/lote');

/*
 * Contábil > Balancete: só a parte HTTP. O cálculo fica em services/contabil/balancete.js.
 *
 * Permissão: 167.01 (167 - Relatório Balancete > Visualizar), a única do item no desktop (u_menucontabil.pas confere a
 * 167.01 ao abrir o balancete). Ela vale para consultar a tela e exportar.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 167 - Relatório Balancete &gt; Marcar Visualizar (167.01)';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };

async function barrarSemPermissao(req, res) {
	if (await helper.verificarPermissao('167.01', req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para emitir o balancete.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: '167.01',
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof lotes.ErroLote) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	console.error(`Balancete: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const rota = (contexto, acao) => async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		res.json(await acao(req));
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** GET /contabil_balancete — o balancete (filial, modo, exercicio, mes, nivel, tipo_conta, zeradas, resultado). */
module.exports.index = rota('montar o balancete', (req) => balancete.consultarBalancete(req, req.query));

/** GET /contabil_balancete/opcoes — empresas liberadas, empresa e competência iniciais e as listas dos filtros. */
module.exports.opcoes = rota('carregar as opções do balancete', (req) => balancete.opcoes(req));
