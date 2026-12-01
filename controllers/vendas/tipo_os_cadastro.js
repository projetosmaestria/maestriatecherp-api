const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/tipo_os_cadastro');

/*
 * Venda e Faturamento > Cadastros > Tipos de OS (TForm_TiposOS / TCad_TipoOS do desktop): só a parte HTTP.
 *
 *   GET    /tipo_os_cadastro            listagem (058.01)
 *   GET    /tipo_os_cadastro/filtros    catálogo do filtro avançado
 *   GET    /tipo_os_cadastro/status     busca de status para a lista (058.01)
 *   GET    /tipo_os_cadastro/:id        tipo com a lista de status e o uso (058.01)
 *   POST   /tipo_os_cadastro · PUT /tipo_os_cadastro/:id · DELETE /tipo_os_cadastro/:ids  (058.02, 058.03, 058.04)
 */

const PERMISSOES = {
	consultar: ['058.01', 'Consultar', 'consultar os tipos de OS'],
	novo: ['058.02', 'Novo', 'cadastrar tipos de OS'],
	alterar: ['058.03', 'Alterar', 'alterar tipos de OS'],
	excluir: ['058.04', 'Excluir', 'excluir tipos de OS'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 058 - Tipos de O.S.';
const LOG = { tabela: 'tipos_os', entidade: 'Tipo de OS', rotulos: { descricao: 'Descrição', exigir_laudo: 'Exigir laudo', exigir_status: 'Exigir status', status: 'Status da OS' } };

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
	console.error(`Tipos de OS: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/** Envolve um handler: confere a permissão e trata o erro. */
const rota = (contexto, permissao, fn) => async (req, res) => {
	if (permissao && !await permitido(req, res, permissao)) return;
	try { await fn(req, res); } catch (erro) { responderErro(res, erro, contexto); }
};

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const sn = (v) => (v === 'S' ? 'Sim' : 'Não');
const paraLog = (t) => (t ? {
	descricao: t.descricao, exigir_laudo: sn(t.exigir_laudo), exigir_status: sn(t.exigir_status),
	status: t.status.map((s) => `${s.item}. ${s.descricao}${s.obrigatorio === 'S' ? ' (obrigatório)' : ''}`).join('; '),
} : null);
const registrar = (req, acao, antes, depois) => {
	const t = depois || antes;
	return auditoria.registrar(req, { ...LOG, registroId: t.codigo, acao, antes: paraLog(antes), depois: paraLog(depois), descricao: `${t.codigo} - ${t.descricao}` });
};

module.exports.index = rota('carregar os tipos de OS', 'consultar', async (req, res) => {
	const catalogo = servico.catalogo.colunas();
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
});

module.exports.filtros = rota('carregar os filtros', null, async (req, res) => {
	res.json({ campos: catalogoPublico(servico.catalogo.campos()), atalhos: servico.catalogo.ATALHOS, limite_descricao: servico.regras.LIMITE_DESCRICAO });
});

module.exports.status = rota('buscar os status', 'consultar', async (req, res) => res.json(await servico.buscarStatus(req.query)));

module.exports.read = rota('carregar o tipo de OS', 'consultar', async (req, res) => {
	const t = await servico.ler(codigoDe(req.params.id));
	if (!t) return res.status(404).json({ message: 'Tipo de OS não encontrado.' });
	res.json({ ...t, historico_id: helper.verificarCodificarPk(t.codigo) });
});

const gravar = (novo) => rota('gravar o tipo de OS', novo ? 'novo' : 'alterar', async (req, res) => {
	const { antes, depois } = await servico.gravar(novo ? 0 : codigoDe(req.params.id), req.body || {});
	await registrar(req, antes ? 'A' : 'I', antes, depois);
	res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Tipo de OS ${depois.codigo} - ${depois.descricao} gravado.` });
});
module.exports.create = gravar(true);
module.exports.update = gravar(false);

module.exports.delete = rota('excluir os tipos de OS', 'excluir', async (req, res) => {
	const excluidos = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0));
	for (const t of excluidos) await registrar(req, 'E', t, null);
	res.json({ message: `${excluidos.length} tipo(s) de OS excluído(s).`, excluidos: excluidos.map((t) => t.codigo) });
});
