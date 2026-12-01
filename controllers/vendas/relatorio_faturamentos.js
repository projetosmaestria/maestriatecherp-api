const filiais = require('../../utils/filiais_usuario');
const faturamentos = require('../financeiro/faturamento_acoes');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/relatorio_faturamentos');

/*
 * Venda e Faturamento > Relatórios gerenciais > Relatório Gerenciador de Faturamento (TRel_NotasFiscais do desktop):
 * só a parte HTTP. Exige a 033.05 (Gerenciador de faturamentos > Relatórios), como o menu do desktop. Só as notas que o
 * usuário pode ver no Gerenciador (empresas liberadas, 033.17, transações e fornecedores do colaborador). As regras
 * ficam em services/vendas/relatorio_faturamentos.
 *
 *   GET /relatorio_faturamentos/opcoes            empresas, transações (com séries e vendas BI), séries, marcas e as listas fixas
 *   GET /relatorio_faturamentos/subgrupos?grupo=  subgrupos do grupo de produtos
 *   GET /relatorio_faturamentos                   lista (filtros, ordem_grid, offset, limit) com os totais
 *   GET /relatorio_faturamentos/relatorio         notas na ordem escolhida, com grupos, detalhes e totais (o Imprimir)
 *   GET /relatorio_faturamentos/planilha/:tipo    linhas de uma planilha do desktop (geral, transacao, plano, transportadora, produtos, categorias)
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';
const tela = criarTela({
	nome: 'Relatório Gerenciador de Faturamento', caminho: CAMINHO, permissoes: servico.tabelas.PERMISSOES, nomes: { '033.05': 'Relatórios' },
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }), acessar: 'abrir os relatórios de faturamento',
});

async function doUsuario(req) {
	const [filiaisEmpresa, visivelNotas, modoNome] = await Promise.all([filiais.condicao(req, 'e.FILIAL'), faturamentos.condicao(req, 'CN'), faturamentos.modoNome(req)]);
	return { filiaisEmpresa, visivelNotas, modoNome };
}

module.exports.opcoes = tela.rota('carregar as opções do relatório', {}, async (req, res) => res.json(await servico.opcoes(await doUsuario(req))));
module.exports.subgrupos = tela.rota('carregar os subgrupos', {}, async (req, res) => res.json(await servico.subgrupos(req.query.grupo)));
module.exports.index = tela.rota('consultar os faturamentos', {}, async (req, res) => res.json(await servico.listar(req.query, await doUsuario(req))));
module.exports.relatorio = tela.rota('gerar o relatório de faturamentos', {}, async (req, res) => res.json(await servico.relatorio(req.query, await doUsuario(req))));
module.exports.planilha = tela.rota('montar a planilha', {}, async (req, res) => res.json(await servico.planilha(req.params.tipo, req.query, await doUsuario(req))));
