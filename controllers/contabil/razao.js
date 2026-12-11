const helper = require('../../utils/helper.util');
const razao = require('../../services/contabil/razao');
const lotes = require('../../services/contabil/lote');

/*
 * Contábil > Relatório razão: só a parte HTTP. O cálculo fica em services/contabil/razao.js.
 *
 * Permissão: 166.01 (166 - Relatório Razão > Visualizar), a única do item no desktop (u_menucontabil.pas confere a
 * 166.01 ao abrir o relatório). Ela vale para consultar a tela, abrir o razão de uma conta e exportar.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 166 - Relatório Razão &gt; Marcar Visualizar (166.01)';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };

async function barrarSemPermissao(req, res) {
	if (await helper.verificarPermissao('166.01', req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para emitir o relatório razão.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: '166.01',
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof lotes.ErroLote) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	console.error(`Relatório razão: erro ao ${contexto}:`, erro);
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

/** GET /contabil_razao — resumo por conta (filial, competencia, data_inicial, data_final, conta, contrapartidas, ordem, texto). */
module.exports.index = rota('montar o relatório razão', (req) => razao.resumo(req, req.query));

/** GET /contabil_razao/opcoes — empresas liberadas, empresa e competência iniciais e as ordens. */
module.exports.opcoes = rota('carregar as opções do relatório razão', (req) => razao.opcoes(req));

/** GET /contabil_razao/conta/:conta — o razão de uma conta (filial_conta + os filtros do período). */
module.exports.conta = rota('carregar o razão da conta', (req) => razao.razaoDaConta(req, req.params.conta, req.query));

/** GET /contabil_razao/completo — todas as contas com os lançamentos, para a exportação (até 100.000 lançamentos). */
module.exports.completo = rota('gerar o relatório razão', (req) => razao.completo(req, req.query));
