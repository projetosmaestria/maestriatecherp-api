const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const pagamentos = require('../../services/fiscal/pagamento_cbs');

/*
 * Contábil e Escrita > Pagamentos de CBS: só a parte HTTP (permissão, leitura da requisição, auditoria e resposta).
 * Regras em services/fiscal/pagamento_cbs. Rotas /pagamento_cbs. Permissão 1063; a credencial da Receita é a dos
 * créditos (1052.06). Os pagamentos de uma nota (GET /nota/:chave) aparecem também em Débitos (1060.01) e Créditos (1052.01).
 */

const RAIZ = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Relatórios';
const CAMINHOS = { 1063: `${RAIZ} &gt; 1063 - Pagamentos de CBS`, 1060: `${RAIZ} &gt; 1060 - Débitos de CBS`, 1052: `${RAIZ} &gt; 1052 - Créditos de CBS/IBS` };
const FUNCOES = {
	'1063.01': ['Consultar', 'consultar os pagamentos de CBS'],
	'1063.02': ['Buscar na Receita', 'buscar os pagamentos na Receita'],
	'1063.03': ['Ligar e desligar título', 'ligar ou desligar o pagamento do DARF ou do título'],
	'1060.01': ['Consultar', 'consultar os débitos de CBS'],
	'1052.01': ['Consultar', 'consultar os créditos de CBS/IBS'],
};
const LOG = { ...pagamentos.ligacao.LOG_PAGAMENTO };

function negar(res, codigo) {
	const [funcao, acao] = FUNCOES[codigo];
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHOS[codigo.slice(0, 4)]} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
}

async function permitido(req, res, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	negar(res, codigo);
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	// licenca: false = Apuração CBS não contratada para a raiz (403); licenca_indisponivel = a Xkey não respondeu (503)
	if (erro && erro.status >= 400 && erro.status < 600) return res.status(erro.status).json({ message: erro.message, erros: erro.erros || [erro.message], ...(erro.licenca !== undefined ? { licenca: erro.licenca } : {}), ...(erro.licenca_indisponivel ? { licenca_indisponivel: true } : {}) });
	console.error(`Pagamentos de CBS: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/** Handler com a permissão e o tratamento de erro. */
const rota = (codigo, contexto, rotina) => async (req, res) => {
	if (!await permitido(req, res, codigo)) return;
	try { res.json(await rotina(req)); } catch (erro) { responderErro(res, erro, contexto); }
};

module.exports.filtros = rota('1063.01', 'carregar os filtros avançados', async () => {
	await pagamentos.estrutura.exigir();
	const opcoes = pagamentos.catalogo.opcoes();
	const campos = catalogoPublico(pagamentos.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
	return { campos, atalhos: pagamentos.catalogo.ATALHOS };
});

module.exports.index = rota('1063.01', 'carregar os pagamentos', async (req) => {
	await pagamentos.estrutura.exigir();
	const catalogo = pagamentos.catalogo.colunas();
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	return pagamentos.consulta.listar(req, req.query, { extras: pedidas.filter((c) => catalogo[c].sql) });
});

module.exports.read = rota('1063.01', 'carregar o pagamento', (req) => pagamentos.consulta.detalhe(req, Number(req.params.id) || 0));

/** Empresas liberadas e a situação das buscas por raiz e por API (topo da tela). */
module.exports.estado = rota('1063.01', 'carregar a situação das buscas', async (req) => ({
	empresas: (await pagamentos.consulta.empresas(req)).map((e) => ({ filial: e.filial, nome: e.nome })), bases: await pagamentos.receita.estado(req),
}));

module.exports.buscas = rota('1063.01', 'carregar o histórico das buscas', async (req) => ({ data: await pagamentos.receita.historico(req, req.query.limit) }));

/** POST { base, api? } — sem api pede as duas, cada uma na sua cota. */
module.exports.buscar = rota('1063.02', 'buscar os pagamentos na Receita', async (req) => {
	const corpo = req.body || {};
	const base = String(corpo.base || '');
	if (!(await pagamentos.receita.estado(req)).some((b) => b.base === base)) throw new pagamentos.estrutura.ErroPagamento(404, 'Empresa não encontrada (ou não liberada para você).');
	const r = await pagamentos.receita.solicitar(base, { api: corpo.api || null, req });
	return { ...r, message: 'Solicitação enviada. A Receita prepara o arquivo e a tela atualiza quando ele chegar.' };
});

module.exports.verificar = rota('1063.01', 'conferir a busca', async (req) => {
	const id = Number(req.params.id) || 0;
	if (!await pagamentos.receita.pertence(req, id)) throw new pagamentos.estrutura.ErroPagamento(404, 'Busca não encontrada.');
	const { usuario, ...resposta } = await pagamentos.receita.verificar(id);
	return resposta;
});

module.exports.titulos = rota('1063.03', 'carregar os títulos', (req) => pagamentos.consulta.titulosSugeridos(req, Number(req.params.id) || 0));

/** Grava o log da ligação do pagamento (o do DARF a rotina grava). */
async function registrar(req, id, r, descricao) {
	await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', descricao, antes: r.antes, depois: r.depois });
}

/** POST { darf } ou { titulo } */
module.exports.ligar = rota('1063.03', 'ligar o pagamento', async (req) => {
	const id = Number(req.params.id) || 0;
	const { p } = await pagamentos.consulta.lerPagamento(req, id);
	const corpo = req.body || {};
	const r = await pagamentos.ligacao.ligarManual(req, id, { darf: corpo.darf, titulo: corpo.titulo });
	const alvo = Number(corpo.darf) > 0 ? `ao DARF nº ${Number(corpo.darf)}` : `ao título ${Number(corpo.titulo)}`;
	await registrar(req, id, r, `Pagamento ${p.numero_darf} ligado ${alvo}`);
	return { message: `Pagamento ligado ${alvo}.`, pagamento: await pagamentos.consulta.detalhe(req, id) };
});

module.exports.desligar = rota('1063.03', 'desligar o pagamento', async (req) => {
	const id = Number(req.params.id) || 0;
	const { p } = await pagamentos.consulta.lerPagamento(req, id);
	const r = await pagamentos.ligacao.desligar(req, id);
	await registrar(req, id, r, `Pagamento ${p.numero_darf} desligado do DARF ou do título`);
	return { message: 'Ligação desfeita. O pagamento não volta a ser ligado sozinho ao mesmo DARF.', pagamento: await pagamentos.consulta.detalhe(req, id) };
});

/** GET /nota/:chave — pagamentos e recolhimentos de uma nota (prévias de Débitos e Créditos): 1060.01 ou 1052.01 (ou 1063.01). */
module.exports.porChave = async function (req, res) {
	try {
		const pode = await helper.verificarPermissao('1063.01', req.userId) || await helper.verificarPermissao('1060.01', req.userId) || await helper.verificarPermissao('1052.01', req.userId);
		if (!pode) return negar(res, '1060.01');
		if (!(await pagamentos.estrutura.existe())) return res.json([]);
		res.json(await pagamentos.consulta.porChave(req, req.params.chave));
	} catch (erro) { responderErro(res, erro, 'carregar os pagamentos da nota'); }
};
