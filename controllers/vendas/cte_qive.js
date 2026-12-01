const { criarRota } = require('./qive_rota');
const servico = require('../../services/vendas/cte_qive');

/*
 * Venda e Faturamento > Vendas > Conhecimentos de Transporte Qive (TFrmPesquisaCTeQive do desktop): só a parte HTTP.
 * As regras ficam em services/vendas/cte_qive. A tela só consulta: nada é gravado.
 *
 *   GET /cte_qive/filtros   empresas com a integração ativa, tipos e situações no SAX
 *   GET /cte_qive           CT-e da Qive (empresa, de, ate, tipo, somente_cnpj, texto, situacao_sax, ordem, offset, limit, atualizar)
 *   GET /cte_qive/conhecimento  prévia com a conferência do faturamento (empresa, de, ate, tipo, somente_cnpj, chave)
 *   GET /cte_qive/xml       XML do CT-e (os mesmos filtros e a chave)
 * Todas exigem 433.115 (Conhecimentos de Transporte Qive), como o menu do desktop.
 */

const rota = criarRota({ permissao: '433.115', tela: 'Conhecimentos de Transporte Qive', acao: 'consultar os conhecimentos de transporte da Qive' });

module.exports.filtros = rota('carregar as opções dos conhecimentos da Qive', async (req, res) => {
	res.json({ tela: await servico.opcoes() });
});

module.exports.index = rota('consultar os conhecimentos de transporte da Qive', async (req, res) => {
	res.json(await servico.listar(req.query));
});

module.exports.conhecimento = rota('carregar o conhecimento de transporte da Qive', async (req, res) => {
	res.json(await servico.detalhe(req.query));
});

module.exports.xml = rota('baixar o XML do conhecimento', async (req, res) => {
	const r = await servico.xml(req.query);
	res.set('Content-Type', 'application/xml; charset=utf-8').set('Content-Disposition', `attachment; filename="${r.chave}-cte.xml"`).send(r.xml);
});
