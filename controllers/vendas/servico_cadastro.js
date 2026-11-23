const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/servico_cadastro');

/*
 * Venda e Faturamento > Serviços > Cadastro (TForm_Servicos / TCad_Servicos do desktop): só a parte HTTP. Permissões
 * do desktop (013 - Serviços - Cadastro): 01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios (exportação,
 * conferida no front), 06 Clientes que compraram, 07 Fornecedores.
 *
 *   GET    /servico_cadastro                      listagem (ativo, texto, grupo, tipo_servico, avancado, colunas...) (013.01)
 *   GET    /servico_cadastro/filtros              catálogo do filtro avançado
 *   GET    /servico_cadastro/opcoes               grupos, tipos, modelos (oficina) e classificações
 *   GET    /servico_cadastro/:id                  serviço com o uso (013.01)
 *   POST   /servico_cadastro · PUT /:id           (013.02 / 013.03)
 *   DELETE /servico_cadastro/:ids                 tudo ou nada; com movimento responde 409 (013.04)
 *   POST   /servico_cadastro/inativar/:ids · /reativar/:ids   (013.03)
 *   GET    /servico_cadastro/:id/clientes         clientes que compraram (notas de venda) (013.06)
 *   GET    /servico_cadastro/:id/fornecedores     fornecedores vinculados (for_serv), busca por texto (013.07)
 *   POST   /servico_cadastro/:id/fornecedores · PUT /:id/fornecedores/:f   novo / altera o vínculo (013.07 e 013.03)
 *   DELETE /servico_cadastro/:id/fornecedores/:f  tira o vínculo (013.07 e 013.03)
 *   GET    /servico_cadastro/:id/fornecedores_compras   fornecedores pelas últimas compras (notas de compra) (013.07)
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Serviços &gt; 013 - Cadastro';
const PERMISSOES = {
	consultar: ['013.01', 'Consultar', 'consultar os serviços'],
	novo: ['013.02', 'Novo', 'cadastrar serviços'],
	alterar: ['013.03', 'Alterar', 'alterar serviços'],
	excluir: ['013.04', 'Excluir', 'excluir serviços'],
	clientes: ['013.06', 'Clientes que compraram este serviço', 'ver os clientes que compraram o serviço'],
	fornecedores: ['013.07', 'Fornecedores deste serviço', 'ver os fornecedores do serviço'],
};
const LOG = { tabela: 'cad_serv', entidade: 'Serviço', rotulos: servico.regras.ROTULOS };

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
	console.error(`Serviços: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const rota = (contexto, permissoes, fn) => async (req, res) => {
	for (const p of [].concat(permissoes || [])) if (!await permitido(req, res, p)) return;
	try { await fn(req, res); } catch (erro) { responderErro(res, erro, contexto); }
};

const idDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const idsDe = (v) => String(v || '').split(',').map(idDe).filter((n) => n > 0);
const registrar = (req, acao, antes, depois) => {
	const s = depois || antes;
	return auditoria.registrar(req, { ...LOG, registroId: s.codigo, acao, antes: servico.regras.paraLog(antes), depois: servico.regras.paraLog(depois), descricao: `${s.codigo} - ${s.descricao}` });
};

module.exports.index = rota('carregar os serviços', 'consultar', async (req, res) => {
	const catalogo = servico.catalogo.colunas();
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
});

module.exports.filtros = rota('carregar os filtros', null, async (req, res) => {
	const o = await servico.opcoes();
	const listas = { grupo: o.grupos, tipo_servico: o.tipos, classificacao: o.classificacoes, modelo: o.modelos };
	const campos = catalogoPublico(servico.catalogo.campos()).filter((c) => o.oficina || c.campo !== 'modelo').map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c));
	res.json({ campos, atalhos: servico.catalogo.ATALHOS });
});

module.exports.opcoes = rota('carregar as opções', null, async (req, res) => {
	res.json({ ...(await servico.opcoes()), limites: servico.regras.LIMITES });
});

module.exports.read = rota('carregar o serviço', 'consultar', async (req, res) => {
	const s = await servico.ler(idDe(req.params.id));
	if (!s) return res.status(404).json({ message: 'Serviço não encontrado.' });
	res.json({ ...s, historico_id: helper.verificarCodificarPk(s.codigo) });
});

const gravar = (novo) => rota('gravar o serviço', novo ? 'novo' : 'alterar', async (req, res) => {
	const { antes, depois, custo } = await servico.gravar(novo ? 0 : idDe(req.params.id), req.body || {}, { usuario: Number(req.userId) || 0 });
	await registrar(req, antes ? 'A' : 'I', antes, depois);
	const compostos = custo && custo.atualizados ? custo.atualizados.length : 0;
	res.status(antes ? 200 : 201).json({
		codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo),
		message: `Serviço ${depois.codigo} - ${depois.descricao} gravado.${compostos ? ` Custo de ${compostos} produto(s) que usam o serviço recalculado.` : ''}${custo && custo.pendencia ? ' O custo dos produtos que usam o serviço será recalculado pelo serviço do SAX.' : ''}`,
		custo: custo ? { produtos: compostos, pendencia: !!custo.pendencia } : null,
	});
});
module.exports.create = gravar(true);
module.exports.update = gravar(false);

module.exports.delete = rota('excluir os serviços', 'excluir', async (req, res) => {
	const excluidos = await servico.excluir(idsDe(req.params.id));
	for (const s of excluidos) await registrar(req, 'E', s, null);
	res.json({ message: `${excluidos.length} serviço(s) excluído(s).`, excluidos: excluidos.map((s) => s.codigo) });
});

const situacao = (ativo) => rota(ativo === 'N' ? 'inativar os serviços' : 'reativar os serviços', 'alterar', async (req, res) => {
	const feitas = await servico.mudarSituacao(idsDe(req.params.ids), ativo);
	for (const f of feitas) await registrar(req, 'A', f.antes, f.depois);
	res.json({ message: `${feitas.length} serviço(s) ${ativo === 'N' ? 'inativado(s)' : 'reativado(s)'}.`, alterados: feitas.map((f) => f.depois.codigo) });
});
module.exports.inativar = situacao('N');
module.exports.reativar = situacao('S');

module.exports.fornecedores = rota('consultar os fornecedores do serviço', ['consultar', 'fornecedores'], async (req, res) => {
	res.json(await servico.acoes.fornecedores(req, idDe(req.params.id), req.query));
});

module.exports.comprasFornecedores = rota('consultar as compras do serviço por fornecedor', ['consultar', 'fornecedores'], async (req, res) => {
	res.json(await servico.acoes.comprasFornecedores(req, idDe(req.params.id), req.query));
});

/** Novo vínculo (POST, sem :fornecedor) ou alteração (PUT /:fornecedor) do fornecedor com o serviço, com o histórico. */
module.exports.gravarFornecedor = rota('gravar o fornecedor do serviço', ['fornecedores', 'alterar'], async (req, res) => {
	const fornecedor = req.params.fornecedor ? idDe(req.params.fornecedor) : null;
	if (req.params.fornecedor && !fornecedor) return res.status(404).json({ message: 'Fornecedor não encontrado.' });
	const r = await servico.acoes.gravarFornecedor(req, idDe(req.params.id), fornecedor, req.body || {});
	await auditoria.registrar(req, {
		...LOG, registroId: r.servico.codigo, acao: 'A', descricao: `${r.servico.codigo} - ${r.servico.descricao}`,
		rotulos: { fornecedor: 'Fornecedor do serviço' }, antes: { fornecedor: servico.acoes.vinculoLog(r.antes) }, depois: { fornecedor: servico.acoes.vinculoLog(r.depois) },
	});
	const d = r.depois || {};
	res.status(fornecedor ? 200 : 201).json({ message: `Fornecedor ${d.fornecedor} - ${d.nome} ${fornecedor ? 'alterado' : 'vinculado ao serviço'}.`, fornecedor: d });
});

module.exports.removerFornecedor = rota('tirar o fornecedor do serviço', ['fornecedores', 'alterar'], async (req, res) => {
	const r = await servico.acoes.removerFornecedor(idDe(req.params.id), idDe(req.params.fornecedor));
	await auditoria.registrar(req, {
		...LOG, registroId: r.servico.codigo, acao: 'A', descricao: `${r.servico.codigo} - ${r.servico.descricao}`,
		rotulos: { fornecedor: 'Fornecedor do serviço' }, antes: { fornecedor: `${r.fornecedor} - ${r.nome}` }, depois: { fornecedor: '' },
	});
	res.json({ message: `Fornecedor ${r.fornecedor} - ${r.nome} retirado do serviço.` });
});

module.exports.clientes = rota('consultar os clientes que compraram o serviço', ['consultar', 'clientes'], async (req, res) => {
	res.json(await servico.acoes.clientes(req, idDe(req.params.id), req.query));
});

module.exports.PERMISSOES = PERMISSOES;
