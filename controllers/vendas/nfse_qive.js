const { criarRota } = require('./qive_rota');
const servico = require('../../services/vendas/nfse_qive');

/*
 * Venda e Faturamento > Vendas > Notas Fiscais de Serviço Qive (TFrmPesquisaNFSeQive do desktop): só a parte HTTP.
 * As regras ficam em services/vendas/nfse_qive. A tela só consulta: nada é gravado.
 *
 *   GET /nfse_qive/filtros   empresas com a integração ativa e tipos
 *   GET /nfse_qive           NFS-e da Qive (empresa, de, ate, tipo, somente_cnpj, texto, ordem, offset, limit, atualizar)
 *   GET /nfse_qive/nota      prévia da nota (empresa, de, ate, tipo, somente_cnpj, id)
 *   GET /nfse_qive/xml       XML da nota (os mesmos filtros e id; formato=abrasf para o XML ABRASF da Qive)
 * Todas exigem 433.116 (Notas Fiscais de Serviço Qive), como o menu do desktop.
 */

const rota = criarRota({ permissao: '433.116', tela: 'Notas Fiscais de Serviço Qive', acao: 'consultar as notas fiscais de serviço da Qive' });

module.exports.filtros = rota('carregar as opções das notas de serviço da Qive', async (req, res) => {
	res.json({ tela: await servico.opcoes() });
});

module.exports.index = rota('consultar as notas de serviço da Qive', async (req, res) => {
	res.json(await servico.listar(req.query));
});

module.exports.nota = rota('carregar a nota de serviço da Qive', async (req, res) => {
	res.json(await servico.detalhe(req.query));
});

module.exports.xml = rota('baixar o XML da nota de serviço', async (req, res) => {
	const r = await servico.xml(req.query);
	res.set('Content-Type', 'application/xml; charset=utf-8').set('Content-Disposition', `attachment; filename="${r.nome}"`).send(r.xml);
});
