const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/etiqueta_produto');

/*
 * Venda e Faturamento > Produtos > Etiquetas do produto (TFRM_ConsultaImagem / TFRM_CadastroImagem do desktop): só a
 * parte HTTP. O desktop não conferia permissão; aqui valem as de Produtos (009): Consultar para ver e Alterar para
 * incluir, alterar e excluir.
 *
 *   GET    /etiqueta_produto            listagem com a imagem (009.01)
 *   GET    /etiqueta_produto/filtros    catálogo do filtro avançado e limites
 *   GET    /etiqueta_produto/:id        etiqueta com a imagem e o uso (009.01)
 *   POST   /etiqueta_produto · PUT /etiqueta_produto/:id · DELETE /etiqueta_produto/:ids  (009.03)
 */

const PERMISSOES = {
	consultar: ['009.01', 'Consultar', 'consultar as etiquetas do produto'],
	alterar: ['009.03', 'Alterar', 'cadastrar, alterar ou excluir etiquetas do produto'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const LOG = { tabela: 'imagem', entidade: 'Etiqueta do produto', rotulos: { descricao: 'Descrição', nome_arquivo: 'Arquivo', imagem: 'Imagem' } };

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
	console.error(`Etiquetas do produto: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const rota = (contexto, permissao, fn) => async (req, res) => {
	if (permissao && !await permitido(req, res, permissao)) return;
	try { await fn(req, res); } catch (erro) { responderErro(res, erro, contexto); }
};

const idDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const medidas = (m) => (m && m.largura ? `${m.largura}×${m.altura} px, ${m.bytes} bytes${m.monocromatica ? '' : ' (não monocromática)'}` : '');
const paraLog = (e, imagem = '') => (e ? { descricao: e.descricao, nome_arquivo: e.nome_arquivo, imagem: imagem || medidas(e.medidas) } : null);
const registrar = (req, acao, antes, depois, trocada = false) => {
	const e = depois || antes;
	return auditoria.registrar(req, {
		...LOG, registroId: e.id, acao, antes: paraLog(antes), depois: paraLog(depois, trocada ? `nova imagem: ${medidas(depois.medidas)}` : ''), descricao: `${e.id} - ${e.descricao}`,
	});
};

module.exports.index = rota('carregar as etiquetas', 'consultar', async (req, res) => {
	const catalogo = servico.catalogo.colunas();
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql), exportacao: req.query.exportacao === '1' }));
});

module.exports.filtros = rota('carregar os filtros', null, async (req, res) => {
	res.json({ campos: catalogoPublico(servico.catalogo.campos()), atalhos: servico.catalogo.ATALHOS, limite_bytes: servico.regras.LIMITE_BYTES, limite_descricao: servico.regras.LIMITE_DESCRICAO });
});

module.exports.read = rota('carregar a etiqueta', 'consultar', async (req, res) => {
	const e = await servico.ler(idDe(req.params.id));
	if (!e) return res.status(404).json({ message: 'Etiqueta não encontrada.' });
	res.json({ ...e, historico_id: helper.verificarCodificarPk(e.id) });
});

const gravar = (novo) => rota('gravar a etiqueta', 'alterar', async (req, res) => {
	const { antes, depois, imagem_trocada } = await servico.gravar(novo ? 0 : idDe(req.params.id), req.body || {});
	await registrar(req, antes ? 'A' : 'I', antes, depois, imagem_trocada);
	res.status(antes ? 200 : 201).json({ id: depois.id, historico_id: helper.verificarCodificarPk(depois.id), message: `Etiqueta ${depois.id} - ${depois.descricao} gravada.` });
});
module.exports.create = gravar(true);
module.exports.update = gravar(false);

module.exports.delete = rota('excluir as etiquetas', 'alterar', async (req, res) => {
	const excluidas = await servico.excluir(String(req.params.id).split(',').map(idDe).filter((n) => n > 0));
	for (const e of excluidas) await registrar(req, 'E', e, null);
	res.json({ message: `${excluidas.length} etiqueta(s) excluída(s).`, excluidas: excluidas.map((e) => e.id) });
});
