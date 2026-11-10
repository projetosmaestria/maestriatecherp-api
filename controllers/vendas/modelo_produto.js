const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/modelo_produto');

/*
 * Venda e Faturamento > Produtos > Modelos de produto (TFRM_ConsultaModeloProduto / TFRM_CadastroModeloProduto do
 * desktop): só a parte HTTP. O desktop não conferia permissão; aqui valem as de Produtos (009): Consultar para ver e
 * Alterar para incluir, alterar, inativar e excluir.
 *
 *   GET    /modelo_produto                   listagem, só ativos salvo mostrar_inativos=1 (009.01)
 *   GET    /modelo_produto/filtros           catálogo do filtro avançado
 *   GET    /modelo_produto/:id               modelo com o uso (009.01)
 *   POST   /modelo_produto · PUT /modelo_produto/:id · DELETE /modelo_produto/:ids   (009.03)
 *   POST   /modelo_produto/inativar/:ids · /modelo_produto/reativar/:ids             (009.03)
 */

const PERMISSOES = {
	consultar: ['009.01', 'Consultar', 'consultar os modelos de produto'],
	alterar: ['009.03', 'Alterar', 'cadastrar, alterar ou excluir modelos de produto'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const LOG = { tabela: 'modelo_produto', entidade: 'Modelo de produto', rotulos: { descricao: 'Descrição', situacao: 'Situação' } };

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Modelos de produto: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const rota = (contexto, permissao, fn) => async (req, res) => {
	if (permissao && !await permitido(req, res, permissao)) return;
	try { await fn(req, res); } catch (erro) { responderErro(res, erro, contexto); }
};

const idDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const idsDe = (v) => String(v || '').split(',').map(idDe).filter((n) => n > 0);
const paraLog = (m) => (m ? { descricao: m.descricao, situacao: m.ativo === 'N' ? 'Inativo' : 'Ativo' } : null);
const registrar = (req, acao, antes, depois) => {
	const m = depois || antes;
	return auditoria.registrar(req, { ...LOG, registroId: m.id, acao, antes: paraLog(antes), depois: paraLog(depois), descricao: `${m.id} - ${m.descricao}` });
};

module.exports.index = rota('carregar os modelos', 'consultar', async (req, res) => {
	const catalogo = servico.catalogo.colunas();
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
});

module.exports.filtros = rota('carregar os filtros', null, async (req, res) => {
	res.json({ campos: catalogoPublico(servico.catalogo.campos()), atalhos: servico.catalogo.ATALHOS, limite_descricao: servico.regras.LIMITE_DESCRICAO });
});

module.exports.read = rota('carregar o modelo', 'consultar', async (req, res) => {
	const m = await servico.ler(idDe(req.params.id));
	if (!m) return res.status(404).json({ message: 'Modelo não encontrado.' });
	res.json({ ...m, historico_id: helper.verificarCodificarPk(m.id) });
});

const gravar = (novo) => rota('gravar o modelo', 'alterar', async (req, res) => {
	const { antes, depois } = await servico.gravar(novo ? 0 : idDe(req.params.id), req.body || {});
	await registrar(req, antes ? 'A' : 'I', antes, depois);
	res.status(antes ? 200 : 201).json({ id: depois.id, historico_id: helper.verificarCodificarPk(depois.id), message: `Modelo ${depois.id} - ${depois.descricao} gravado.` });
});
module.exports.create = gravar(true);
module.exports.update = gravar(false);

module.exports.delete = rota('excluir os modelos', 'alterar', async (req, res) => {
	const excluidos = await servico.excluir(idsDe(req.params.id));
	for (const m of excluidos) await registrar(req, 'E', m, null);
	res.json({ message: `${excluidos.length} modelo(s) excluído(s).`, excluidos: excluidos.map((m) => m.id) });
});

const situacao = (ativo) => rota(ativo === 'N' ? 'inativar os modelos' : 'reativar os modelos', 'alterar', async (req, res) => {
	const feitas = await servico.mudarSituacao(idsDe(req.params.ids), ativo);
	for (const f of feitas) await registrar(req, 'A', f.antes, f.depois);
	res.json({ message: `${feitas.length} modelo(s) ${ativo === 'N' ? 'inativado(s)' : 'reativado(s)'}.`, alterados: feitas.map((f) => f.depois.id) });
});
module.exports.inativar = situacao('N');
module.exports.reativar = situacao('S');
