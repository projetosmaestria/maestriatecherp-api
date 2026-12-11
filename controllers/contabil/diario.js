const helper = require('../../utils/helper.util');
const diario = require('../../services/contabil/diario');
const lotes = require('../../services/contabil/lote');

/*
 * Contábil > Relatório diário: só a parte HTTP. A consulta fica em services/contabil/diario.js.
 *
 * Permissão: 165.01 (165 - Relatório Diário > Visualizar), a única do item no desktop (u_menucontabil.pas confere a
 * 165.01 ao abrir o relatório). Ela vale para consultar a tela e exportar.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 165 - Relatório Diário &gt; Marcar Visualizar (165.01)';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };

async function barrarSemPermissao(req, res) {
	if (await helper.verificarPermissao('165.01', req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para emitir o relatório diário.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: '165.01',
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof lotes.ErroLote) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	console.error(`Relatório diário: erro ao ${contexto}:`, erro);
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

/** GET /contabil_diario — uma página do diário com os totais (filial, competencia, data_inicial, data_final, conta, texto, limit, offset). */
module.exports.index = rota('montar o relatório diário', (req) => diario.listar(req, req.query));

/** GET /contabil_diario/opcoes — empresas liberadas, empresa e competência iniciais. */
module.exports.opcoes = rota('carregar as opções do relatório diário', (req) => diario.opcoes(req));

/** GET /contabil_diario/completo — todos os lançamentos dos filtros, para a exportação (até 100.000). */
module.exports.completo = rota('gerar o relatório diário', (req) => diario.completo(req, req.query));
