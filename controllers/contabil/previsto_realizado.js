const helper = require('../../utils/helper.util');
const servico = require('../../services/contabil/previsto_realizado');
const trimestral = require('../../services/contabil/previsto_realizado_trimestral');

/*
 * Contábil > Previsão e realização: só a parte HTTP (permissão e resposta). O cálculo fica em
 * services/contabil/previsto_realizado.js. Permissão 169.02 (169 - Previsão e Realização de receitas e despesas >
 * Relatórios), a mesma que o menu do desktop confere.
 */

const PERMISSAO = {
	codigo: '169.02',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 169 - Previsão e Realização de receitas e despesas &gt; Marcar Relatórios (169.02)',
};

async function barrarSemPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return false;
	res.status(403).json({
		message: `Você não tem permissão para emitir a previsão e realização de receitas e despesas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${PERMISSAO.caminho}</small>`,
		permissao: PERMISSAO.codigo,
	});
	return true;
}

const rota = (contexto, acao) => async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		res.json(await acao(req));
	} catch (erro) {
		if (erro instanceof servico.ErroLote) {
			return res.status(erro.tipo === 'nao_encontrado' ? 404 : 422).json({ message: erro.message, ...(erro.detalhes || {}) });
		}
		console.error(`Previsão e realização: erro ao ${contexto}:`, erro);
		return res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};

/** GET /contabil_previsto_realizado */
module.exports.index = rota('montar a previsão e realização', (req) => servico.consultar(req, req.query));

/** GET /contabil_previsto_realizado/opcoes */
module.exports.opcoes = rota('carregar as opções da previsão e realização', (req) => servico.opcoes(req));

/** GET /contabil_previsto_realizado/cenarios?filial= */
module.exports.cenarios = rota('carregar os cenários da empresa', (req) => servico.cenarios(req, req.query));

/** GET /contabil_previsto_realizado/trimestral */
module.exports.trimestral = rota('montar a previsão e realização trimestral', (req) => trimestral.consultar(req, req.query));

/** GET /contabil_previsto_realizado/trimestral/opcoes */
module.exports.trimestralOpcoes = rota('carregar as opções da previsão e realização trimestral', (req) => trimestral.opcoes(req));
