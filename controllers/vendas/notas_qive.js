const helper = require('../../utils/helper.util');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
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

const PERMISSAO = '433.109';
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações SAX';

async function permitido(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para consultar as notas fiscais da Qive.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Notas Fiscais Qive (${PERMISSAO})</small>`, permissao: PERMISSAO });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
	console.error(`Notas Fiscais Qive: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/** Rota que exige a permissão e responde JSON (ou o que `responder` fizer). */
const rota = (contexto, executar) => async (req, res) => {
	if (!await permitido(req, res)) return;
	try {
		await executar(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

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
