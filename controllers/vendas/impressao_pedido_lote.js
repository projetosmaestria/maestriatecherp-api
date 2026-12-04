const auditoria = require('../../utils/auditoria');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/impressao_pedido_lote');

/*
 * Venda e Faturamento > Vendas > Impressão de pedidos em lote (Tfrm_impressaoPedidoLote do desktop): só a parte HTTP
 * (permissão, leitura da requisição, resposta e log). As regras ficam em services/vendas/impressao_pedido_lote.
 *
 *   GET  /impressao_pedido_lote          listagem (?somente_codigos=1 devolve os códigos de todos os filtrados)
 *   GET  /impressao_pedido_lote/filtros  catálogo do filtro avançado e as opções da tela
 *   POST /impressao_pedido_lote/dados    dados dos relatórios do lote (PDF montado no SAX Web) e marca os impressos
 *   POST /impressao_pedido_lote/html     HTML da configuração de impressão de cada pedido e marca os impressos
 *
 * Permissões: as de imprimir o registro, como o desktop (017.09 Visualizar nos em aberto, 019.08 Visualizar nos que já
 * são pedido) e as de ver os de outros vendedores (017.13 / 019.09). O desktop não conferia nenhuma nesta tela.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda';
const SEM_PERMISSAO = `Você não tem permissão para imprimir orçamentos nem pedidos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço &gt; Marcar Visualizar (017.09)<br>ou ${CAMINHO} &gt; 019 - Contratos (finalizados)/Pedidos &gt; Marcar Visualizar (019.08)</small>`;
const t = servico.tabelas;

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		const mensagem = erro.status === 403 ? SEM_PERMISSAO : erro.message;
		return res.status(erro.status).json({ message: mensagem, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Impressão de pedidos em lote: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/** Log de cada pedido que passou a "impresso" (o desktop gravava "IMPRESSAO DE PEDIDO EM LOTE - PEDIDO : n"). */
async function registrarImpressos(req, codigos, modelo) {
	for (const codigo of codigos) {
		await auditoria.registrar(req, {
			tabela: 'cad_orca', entidade: 'Pedido de venda', registroId: codigo, acao: 'A', descricao: 'impressão em lote',
			rotulos: { impresso: 'Impresso' }, antes: { impresso: 'Não' }, depois: { impresso: `Sim (impressão em lote: ${t.MODELOS[modelo]})` },
		});
	}
}

module.exports.index = async function (req, res) {
	try {
		const r = await servico.listar(req, req.query);
		if (!r) return res.status(403).json({ message: SEM_PERMISSAO, permissao: '017.09' });
		res.json(r);
	} catch (erro) {
		responderErro(res, erro, 'carregar os pedidos');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const opcoes = servico.catalogo.opcoesFiltro();
		res.json({
			campos: catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)),
			atalhos: servico.catalogo.ATALHOS,
			tela: {
				...await servico.opcoes(req), situacoes: t.SITUACOES, situacoes_padrao: t.SITUACOES_PADRAO, impressos: t.IMPRESSOS, datas: t.DATAS,
				tipos: Object.fromEntries(Object.entries(t.TIPOS).map(([k, v]) => [k, v.rotulo])), modelos: t.MODELOS, limite: t.LIMITE_IMPRESSAO,
			},
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros');
	}
};

module.exports.dados = async function (req, res) {
	try {
		const corpo = req.body || {};
		const opcoes = servico.regras.opcoesImpressao({ ...corpo, modelo: corpo.modelo === 'configuracao' ? 'completo' : corpo.modelo });
		const codigos = await servico.visiveis(req, servico.regras.pedidos(corpo.pedidos));
		const dados = await servico.dadosImpressao(codigos);
		const marcados = opcoes.marcar ? await servico.marcar(codigos) : [];
		await registrarImpressos(req, marcados, opcoes.modelo);
		res.json({ ...dados, modelo: opcoes.modelo, valores: opcoes.valores, marcados });
	} catch (erro) {
		responderErro(res, erro, 'montar a impressão dos pedidos');
	}
};

module.exports.html = async function (req, res) {
	try {
		const corpo = req.body || {};
		const opcoes = servico.regras.opcoesImpressao({ ...corpo, modelo: 'configuracao' });
		const codigos = await servico.visiveis(req, servico.regras.pedidos(corpo.pedidos));
		const { documentos, falhas } = await servico.htmlDosPedidos(codigos, opcoes.configuracao, opcoes.totais);
		if (!documentos.length) {
			return res.status(502).json({ message: `O MaestriaTech não gerou a impressão de nenhum pedido (${falhas[0] ? falhas[0].motivo : 'sem resposta'}). Confira se o MaestriaTech desktop está no ar e a configuração de impressão.`, falhas });
		}
		// Só os que o SAX imprimiu ficam marcados, como o desktop
		const marcados = opcoes.marcar ? await servico.marcar(documentos.map((d) => d.pedido)) : [];
		await registrarImpressos(req, marcados, 'configuracao');
		res.json({ documentos, falhas, marcados });
	} catch (erro) {
		responderErro(res, erro, 'gerar a impressão dos pedidos');
	}
};
