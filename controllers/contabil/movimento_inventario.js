const helper = require('../../utils/helper.util');
const movimentacao = require('../../services/contabil/movimento_inventario');
const inventarios = require('../../services/contabil/inventario');

/*
 * Contábil e Escrita > Relatórios gerenciais > Movimentação de produtos do inventário: só a parte HTTP. O cálculo fica
 * em services/contabil/movimento_inventario.js.
 *
 * Permissão: 096.05 (Inventários > Relatórios), como a Posição do estoque inventariado. O desktop não conferia
 * permissão nenhuma neste relatório; no SAX Web ele segue a permissão de relatórios dos inventários, nos dois lados.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; 096 - Inventários &gt; Marcar Relatórios (096.05)';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, bloqueado: 409 };

async function barrarSemPermissao(req, res) {
	if (await helper.verificarPermissao('096.05', req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para emitir a movimentação de produtos do inventário.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: '096.05',
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof inventarios.ErroInventario) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	console.error(`Movimentação de produtos do inventário: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /contabil_movimento_inventario — produtos do relatório (filial, data, produto, tipos, unidade, situacao, sem_movimento, texto, ordem, offset, limit, com_notas). */
module.exports.index = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		res.json(await movimentacao.consultarMovimentacao(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'calcular a movimentação de produtos do inventário');
	}
};

/** GET /contabil_movimento_inventario/notas — notas de um produto no período, com o saldo acumulado. */
module.exports.notas = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		res.json(await movimentacao.notasDoProduto(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar as notas do produto');
	}
};

/** GET /contabil_movimento_inventario/opcoes — empresas liberadas, tipos de produto, unidades e situações. */
module.exports.opcoes = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		res.json(await movimentacao.opcoes(req));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções do relatório');
	}
};
