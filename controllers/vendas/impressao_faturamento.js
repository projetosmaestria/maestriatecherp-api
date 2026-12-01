const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/impressao_faturamento');

/*
 * Venda e Faturamento > Vendas > Impressão em lote (TForm_ImpressaoFatur do desktop): só a parte HTTP (permissão,
 * leitura da requisição, resposta e log). As regras ficam em services/vendas/impressao_faturamento.
 *
 *   GET  /impressao_faturamento          listagem (073.01)
 *   GET  /impressao_faturamento/filtros  catálogo do filtro avançado e as opções da tela
 *   POST /impressao_faturamento/pdf      PDF com os DANFEs (e os boletos) das notas marcadas; marca as impressas (073.01)
 *
 * A visibilidade das notas é a do Gerenciador de faturamentos (empresas liberadas, 033.17 e fornecedores do colaborador).
 */

const PERMISSAO = ['073.01', 'Acessar'];
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 073 - Impressão de faturamentos';
const t = servico.tabelas;

async function permitido(req, res) {
	if (await helper.verificarPermissao(PERMISSAO[0], req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para imprimir faturamentos em lote.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${PERMISSAO[1]} (${PERMISSAO[0]})</small>`, permissao: PERMISSAO[0] });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Impressão de faturamentos em lote: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res)) return;
	try {
		res.json(await servico.listar(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar os faturamentos');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const opcoes = servico.catalogo.opcoesFiltro();
		res.json({
			campos: catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)),
			atalhos: servico.catalogo.ATALHOS,
			tela: {
				...await servico.opcoes(req), modos: t.MODOS, tipos_transacao: t.TIPOS_TRANSACAO, ordenacoes: t.ORDENACOES_TELA,
				localidade: t.LOCALIDADE_OPERADORES, limite: t.LIMITE_IMPRESSAO,
				tipos_impressao: Object.fromEntries(Object.entries(t.TIPOS_IMPRESSAO).map(([k, v]) => [k, v.rotulo])),
			},
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros');
	}
};

/** POST { notas: [códigos], boletos: true|false, marcar: true|false } → { pdf (base64), impressas, falhas, boletos, marcadas }. */
module.exports.pdf = async function (req, res) {
	if (!await permitido(req, res)) return;
	try {
		const corpo = req.body || {};
		const opcoes = servico.regras.opcoesImpressao(corpo);
		const notas = await servico.notasParaImprimir(req, servico.regras.notas(corpo.notas));
		const r = await servico.gerarPdf(notas, opcoes);
		const marcadas = opcoes.marcar ? await servico.marcar(notas, r.impressas, r.boletos) : [];
		for (const codigo of marcadas) {
			const nota = notas.find((n) => n.codigo === codigo);
			await auditoria.registrar(req, {
				tabela: 'cad_nf', entidade: 'Faturamento', registroId: codigo, acao: 'A', descricao: `${servico.nomeNota(nota)}, impressão em lote`,
				rotulos: { impresso: 'Impresso' }, antes: { impresso: 'Não' }, depois: { impresso: `Sim (impressão em lote${r.boletos.length ? ', com os boletos' : ''})` },
			});
		}
		res.json({ pdf: r.pdf.toString('base64'), impressas: r.impressas, falhas: r.falhas, boletos: r.boletos.length, marcadas });
	} catch (erro) {
		responderErro(res, erro, 'imprimir os faturamentos');
	}
};
