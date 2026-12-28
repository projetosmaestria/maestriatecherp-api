const { criarRota, podeFaturar } = require('./qive_rota');
const servico = require('../../services/vendas/notas_qive');

/*
 * Venda e Faturamento > Vendas > Notas Fiscais Qive (TFrmPesquisaNFeQive do desktop): só a parte HTTP (permissão,
 * leitura da requisição e resposta). As regras ficam em services/vendas/notas_qive. A tela só consulta: nada é gravado.
 *
 *   GET /notas_qive/filtros   empresas com a integração ativa, tipos e situações
 *   GET /notas_qive           notas da Qive (empresa, de, ate, tipo, somente_cnpj, texto, situacao_sax, ordem, offset, limit, atualizar)
 *   GET /notas_qive/nota      prévia da nota com a conferência para o faturamento (empresa, tipo, chave)
 *   GET /notas_qive/xml       XML da nota (empresa, tipo, chave)
 *   GET /notas_qive/danfe     DANFE em PDF (empresa, tipo, chave)
 * Todas exigem 433.109 (Notas Fiscais Qive), como o menu do desktop.
 */

const rota = criarRota({ permissao: '433.109', tela: 'Notas Fiscais Qive', acao: 'consultar as notas fiscais da Qive' });

module.exports.filtros = rota('carregar as opções das notas da Qive', async (req, res) => {
	res.json({ tela: await servico.opcoes() });
});

module.exports.index = rota('consultar as notas da Qive', async (req, res) => {
	res.json(await servico.listar(req.query));
});

module.exports.nota = rota('carregar a nota da Qive', async (req, res) => {
	res.json(await servico.detalhe(req.query));
});

module.exports.xml = rota('baixar o XML da nota', async (req, res) => {
	const r = await servico.xml(req.query);
	res.set('Content-Type', 'application/xml; charset=utf-8').set('Content-Disposition', `attachment; filename="${r.chave}-nfe.xml"`).send(r.xml);
});

module.exports.danfe = rota('gerar o DANFE da nota', async (req, res) => {
	const r = await servico.danfePdf(req.query);
	res.set('Content-Type', 'application/pdf').set('Content-Disposition', `inline; filename="danfe-${r.chave}.pdf"`).send(r.pdf);
});

/** XML da nota para a tela da nota de entrada ("Faturar selecionados"); pede também a 032.01. */
module.exports.entrada = rota('abrir a nota para o lançamento', async (req, res) => {
	if (!await podeFaturar(req, res)) return;
	res.json(await servico.entrada(req, req.query));
});
