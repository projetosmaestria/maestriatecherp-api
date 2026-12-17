const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');

/*
 * Parte HTTP comum às telas de movimento com várias permissões (Conta Corrente do Vendedor, Controle de Sucata):
 * confere todas as permissões da tela de uma vez, exige a de acesso (e a da ação), monta o usuário da tela e trata os
 * erros (ErroBaixa → status e mensagem; o resto → 500 com log). Também grava os logs no formato do desktop e o
 * histórico (log_alteracao).
 *
 *   const tela = criarTela({ nome, caminho, permissoes: { acessar: '718.01', ... }, nomes: { '718.01': 'Consulta' }, usuarioDaTela });
 *   module.exports.index = tela.rota('consultar', {}, async (req, res, usuario) => res.json(...));
 *   module.exports.novo = tela.rota('incluir', { exige: 'novo', acao: 'incluir lançamentos' }, ...);
 */

function criarTela({ nome, caminho, permissoes, nomes = {}, usuarioDaTela, acessar = 'consultar a tela' }) {
	async function conferirPermissoes(userId) {
		const pares = await Promise.all(Object.entries(permissoes).map(async ([k, p]) => [k, await helper.verificarPermissao(p, userId)]));
		return Object.fromEntries(pares);
	}

	function negar(res, permissao, acao) {
		return res.status(403).json({
			message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho} &gt; Marcar ${nomes[permissao] || permissao} (${permissao})</small>`,
			permissao,
		});
	}

	function responderErro(res, erro, contexto) {
		if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) && erro.detalhes.length ? erro.detalhes : [erro.message] });
		console.error(`${nome}: erro ao ${contexto}:`, erro);
		return res.status(500).json({ message: `Não foi possível ${contexto}.` });
	}

	/** Rota que exige a permissão de acesso (e a `exige`) e entrega ao `executar` o usuário da tela. */
	const rota = (contexto, { exige = null, acao = contexto } = {}, executar) => async (req, res) => {
		try {
			const pode = await conferirPermissoes(req.userId);
			if (!pode.acessar) return negar(res, permissoes.acessar, acessar);
			if (exige && !pode[exige]) return negar(res, permissoes[exige], acao);
			return await executar(req, res, await usuarioDaTela(req.userId, pode));
		} catch (erro) {
			return responderErro(res, erro, contexto);
		}
	};

	/** Linhas avulsas no log do desktop (ação 5 = informação), com os textos do próprio desktop. */
	async function logsDesktop(req, logs) {
		for (const texto of logs) await auditoria.logDesktop(req, '5', String(texto).slice(0, 1000));
	}

	return { rota, logsDesktop, conferirPermissoes };
}

module.exports = { criarTela };
