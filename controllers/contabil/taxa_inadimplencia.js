const helper = require('../../utils/helper.util');
const taxa = require('../../services/contabil/taxa_inadimplencia');
const { acessoRecebimentos, condicaoAcesso } = require('../financeiro/contas_receber');

/*
 * Contábil > Taxa de inadimplência: só a parte HTTP (permissão e resposta). O cálculo fica em
 * services/contabil/taxa_inadimplencia.js.
 *
 * Permissões: 169.02 (Relatórios do item 169 - Previsão e Realização de receitas e despesas, a mesma do demonstrativo
 * anual) para ver e exportar; o desktop não conferia permissão. Os títulos de um mês (janela) mostram clientes e
 * valores: além da 169.02, seguem as regras de Recebimentos (102.01; sem 102.14 só os títulos do próprio vendedor...).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 169 - Previsão e Realização de receitas e despesas &gt; Marcar Relatórios (169.02)';
const CAMINHO_RECEBIMENTOS = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Consultar (102.01)';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };

const negar = (res, acao, caminho, permissao) => res.status(403).json({
	message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho}</small>`,
	permissao,
});

const rota = (contexto, acao) => async function (req, res) {
	try {
		if (!(await helper.verificarPermissao('169.02', req.userId))) return negar(res, 'emitir a taxa de inadimplência', CAMINHO, '169.02');
		await acao(req, res);
	} catch (erro) {
		if (erro instanceof taxa.ErroLote) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
		console.error(`Taxa de inadimplência: erro ao ${contexto}:`, erro);
		return res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};

/** GET /contabil_taxa_inadimplencia — a taxa mês a mês. */
module.exports.index = rota('calcular a taxa de inadimplência', async (req, res) => res.json(await taxa.consultarTaxa(req, req.query)));

/** GET /contabil_taxa_inadimplencia/opcoes — empresas, período padrão e contas configuradas. */
module.exports.opcoes = rota('carregar as opções da taxa de inadimplência', async (req, res) => res.json(await taxa.opcoes(req)));

/** GET /contabil_taxa_inadimplencia/titulos — os títulos vencidos de um mês. */
module.exports.titulos = rota('carregar os títulos vencidos', async (req, res) => {
	const acesso = await acessoRecebimentos(req);
	if (!acesso.permitido) return negar(res, 'ver os títulos a receber', CAMINHO_RECEBIMENTOS, '102.01');
	return res.json(await taxa.titulos(req, req.query, condicaoAcesso(acesso, 'cr')));
});
