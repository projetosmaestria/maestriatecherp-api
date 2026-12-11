const helper = require('../../utils/helper.util');
const posicao = require('../../services/contabil/posicao_inventario');
const inventarios = require('../../services/contabil/inventario');

/*
 * Contábil e Escrita > Relatórios gerenciais > Posição do estoque inventariado: só a parte HTTP. O cálculo fica em
 * services/contabil/posicao_inventario.js.
 *
 * Permissão: 096.05 (Inventários > Relatórios). O desktop não conferia permissão nenhuma neste relatório; no SAX Web
 * ele segue a permissão de relatórios dos inventários, nos dois lados.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; 096 - Inventários &gt; Marcar Relatórios (096.05)';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, bloqueado: 409 };

async function barrarSemPermissao(req, res) {
	if (await helper.verificarPermissao('096.05', req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para emitir a posição do estoque inventariado.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: '096.05',
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof inventarios.ErroInventario) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	console.error(`Posição do estoque inventariado: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /contabil_posicao_inventario — linhas do relatório (filial, data, produto, tipos, unidade, situacao, zerados, texto, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		res.json(await posicao.consultarPosicao(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'calcular a posição do estoque inventariado');
	}
};

/** GET /contabil_posicao_inventario/opcoes — empresas liberadas, tipos de produto, unidades e situações. */
module.exports.opcoes = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		res.json(await posicao.opcoes(req));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções do relatório');
	}
};
