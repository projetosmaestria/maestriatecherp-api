const helper = require('../../utils/helper.util');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');

/*
 * Parte HTTP comum às telas da Qive: permissão (a mesma do menu do desktop), erros de regra (ErroBaixa → status e
 * mensagem) e erros inesperados (500, com log). Uso:
 *   const rota = criarRota({ permissao: '433.116', tela: 'Notas Fiscais de Serviço Qive', acao: 'consultar as notas fiscais de serviço da Qive' });
 *   module.exports.index = rota('consultar as notas', async (req, res) => res.json(...));
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';

function criarRota({ permissao, tela, acao }) {
	async function permitido(req, res) {
		if (await helper.verificarPermissao(permissao, req.userId)) return true;
		res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${tela} (${permissao})</small>`, permissao });
		return false;
	}

	function responderErro(res, erro, contexto) {
		if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
		console.error(`${tela}: erro ao ${contexto}:`, erro);
		return res.status(500).json({ message: `Não foi possível ${contexto}.` });
	}

	/** Rota que exige a permissão e trata os erros de `executar(req, res)`. */
	return (contexto, executar) => async (req, res) => {
		if (!await permitido(req, res)) return;
		try {
			await executar(req, res);
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

module.exports = { criarRota };
