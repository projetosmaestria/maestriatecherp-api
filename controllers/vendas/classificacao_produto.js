const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/classificacao_produto');

/*
 * Venda e Faturamento > Produtos > Classificação de produtos (TfrmConsultaClassificacaoProdutos / TfrmClassificacaoProdutos
 * do desktop): só a parte HTTP. Como no desktop, uma permissão só (009.41) vale para consultar, cadastrar, alterar,
 * inativar e ajustar a estrutura. As regras ficam em services/vendas/classificacao_produto.
 *
 *   GET  /classificacao_produto                 listagem em ordem de código (árvore)
 *   GET  /classificacao_produto/filtros         catálogo do filtro avançado e a máscara
 *   GET  /classificacao_produto/sugerir?pai=    próximo código abaixo do pai (sem pai: 1º nível)
 *   GET  /classificacao_produto/ajuste          plano do "Ajustar estrutura" (só leitura)
 *   POST /classificacao_produto/ajuste          aplica o ajuste
 *   POST /classificacao_produto/inativar/:ids   inativa (o "Excluir" do desktop), tudo ou nada
 *   POST /classificacao_produto/reativar/:ids   reativa, tudo ou nada
 *   GET  /classificacao_produto/:id             classificação completa
 *   POST /classificacao_produto  ·  PUT /classificacao_produto/:id
 */

const PERMISSAO = '009.41';
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const LOG = { tabela: 'classificacao_produto', entidade: 'Classificação de produto', rotulos: { classificacao: 'Código', nome: 'Nome', situacao: 'Situação' } };

async function permitido(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para a classificação de produtos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Classificação de Produtos (${PERMISSAO})</small>`, permissao: PERMISSAO });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Classificação de produtos: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const idDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const idsDe = (v) => String(v || '').split(',').map(idDe).filter((n) => n > 0);
const paraLog = (c) => (c ? { classificacao: c.classificacao, nome: c.nome, situacao: c.ativo === 'N' ? 'Inativa' : 'Ativa' } : null);
const registrar = (req, acao, antes, depois) => auditoria.registrar(req, {
	...LOG, registroId: (depois || antes).id, acao, antes: paraLog(antes), depois: paraLog(depois), descricao: `${(depois || antes).classificacao} - ${(depois || antes).nome}`,
});

/** Envolve um handler: confere a permissão e trata o erro. */
const rota = (contexto, fn) => async (req, res) => {
	if (!await permitido(req, res)) return;
	try { await fn(req, res); } catch (erro) { responderErro(res, erro, contexto); }
};

module.exports.index = rota('carregar as classificações', async (req, res) => {
	const catalogo = servico.catalogo.colunas();
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
});

module.exports.filtros = (req, res) => {
	try {
		res.json({ campos: catalogoPublico(servico.catalogo.campos()), atalhos: servico.catalogo.ATALHOS, mascara: servico.regras.MASCARA, digitos: servico.regras.DIGITOS });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.sugerir = rota('sugerir o código', async (req, res) => res.json(await servico.sugerir(idDe(req.query.pai))));

module.exports.read = rota('carregar a classificação', async (req, res) => {
	const c = await servico.ler(idDe(req.params.id));
	if (!c) return res.status(404).json({ message: 'Classificação não encontrada.' });
	res.json({ ...c, historico_id: helper.verificarCodificarPk(c.id) });
});

const gravar = (novo) => rota('gravar a classificação', async (req, res) => {
	const { antes, depois } = await servico.gravar(novo ? 0 : idDe(req.params.id), req.body || {});
	await registrar(req, antes ? 'A' : 'I', antes, depois);
	res.status(antes ? 200 : 201).json({ id: depois.id, historico_id: helper.verificarCodificarPk(depois.id), message: `Classificação ${depois.classificacao} - ${depois.nome} gravada.` });
});
module.exports.create = gravar(true);
module.exports.update = gravar(false);

const situacao = (ativo) => rota(ativo === 'N' ? 'inativar as classificações' : 'reativar as classificações', async (req, res) => {
	const feitas = await servico.mudarSituacao(idsDe(req.params.ids), ativo);
	for (const f of feitas) await registrar(req, 'A', f.antes, f.depois);
	res.json({ message: `${feitas.length} classificação(ões) ${ativo === 'N' ? 'inativada(s)' : 'reativada(s)'}.`, alteradas: feitas.map((f) => f.depois.id) });
});
module.exports.inativar = situacao('N');
module.exports.reativar = situacao('S');

module.exports.previaAjuste = rota('preparar o ajuste da estrutura', async (req, res) => res.json(await servico.previaAjuste()));

module.exports.aplicarAjuste = rota('ajustar a estrutura', async (req, res) => {
	const plano = await servico.aplicarAjuste();
	for (const m of plano.mudancas.filter((x) => x.de !== x.para)) {
		await registrar(req, 'A', { id: m.id, classificacao: m.de, nome: m.nome, ativo: 'S' }, { id: m.id, classificacao: m.para, nome: m.nome, ativo: 'S' });
	}
	res.json({ ...plano, message: `Estrutura ajustada: ${plano.mudancas.length} classificação(ões) corrigida(s)${plano.conflitos.length ? `, ${plano.conflitos.length} para ajustar à mão` : ''}.` });
});
