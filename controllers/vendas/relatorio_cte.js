const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/relatorio_cte');

/*
 * Venda e Faturamento > CT-e > Relatório CTE (TFrm_RelatorioCTE do desktop): só a parte HTTP. Sem permissão própria,
 * como no desktop (o menu abre a tela para quem está logado). As regras ficam em services/vendas/relatorio_cte.
 *
 *   GET /relatorio_cte/opcoes      empresas ativas, situações, papéis do cliente, origens e o que o banco não tem
 *   GET /relatorio_cte             lista (filtros, ordem, offset, limit; -1 = até 20.000) com os totais
 *   GET /relatorio_cte/relatorio   todos os CT-e dos filtros na ordem do desktop, com os totais por empresa
 *   GET /relatorio_cte/:id         CT-e com as notas (prévia)
 */

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message] });
	if (erro && erro.status === 401) return res.status(401).json({ message: erro.message });
	console.error(`Relatório CTE: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}
const rota = (contexto, executar) => async (req, res) => {
	try {
		await executar(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

module.exports.opcoes = rota('carregar as opções do relatório', async (req, res) => res.json(await servico.opcoes()));
module.exports.index = rota('consultar os CT-e', async (req, res) => res.json(await servico.listar(req.query)));
module.exports.relatorio = rota('gerar o relatório de CT-e', async (req, res) => res.json(await servico.relatorio(req.query)));
module.exports.read = rota('carregar o CT-e', async (req, res) => {
	const c = await servico.detalhe(req.params.id);
	if (!c) return res.status(404).json({ message: 'CT-e não encontrado.' });
	return res.json(c);
});
