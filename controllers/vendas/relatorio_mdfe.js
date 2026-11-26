const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/relatorio_mdfe');

/*
 * Venda e Faturamento > Relatórios gerenciais > Relatórios MDF-e (TFrm_RelatoriosMDFe do desktop): só a parte HTTP.
 * O desktop abria o relatório sem conferir permissão; aqui vale a do MDF-e (033.01, a mesma do gerenciador) e só as
 * empresas liberadas ao usuário. As regras ficam em services/vendas/relatorio_mdfe.
 *
 *   GET /relatorio_mdfe/opcoes      empresas liberadas, situações, agrupamentos e periodicidades
 *   GET /relatorio_mdfe             lista (filtros, ordem, offset, limit; -1 = até 10.000) com os totais
 *   GET /relatorio_mdfe/relatorio   todos os MDF-e dos filtros, agrupados, com condutores, documentos e totais
 *   GET /relatorio_mdfe/:id         MDF-e com os condutores e os documentos (prévia)
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 033 - MDF-e';
const { rota } = criarTela({
	nome: 'Relatórios MDF-e', caminho: CAMINHO, permissoes: servico.tabelas.PERMISSOES, nomes: { '033.01': 'Acessar' },
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }), acessar: 'consultar os relatórios de MDF-e',
});
const doUsuario = async (req) => ({ filiais: await filiais.condicao(req, 'a.filial') });

module.exports.opcoes = rota('carregar as opções do relatório', {}, async (req, res) => res.json(await servico.consulta.opcoes(await doUsuario(req))));
module.exports.index = rota('consultar os MDF-e', {}, async (req, res) => res.json(await servico.consulta.listar(req.query, await doUsuario(req))));
module.exports.relatorio = rota('gerar o relatório de MDF-e', {}, async (req, res) => res.json(await servico.consulta.relatorio(req.query, await doUsuario(req))));
module.exports.read = rota('carregar o MDF-e', {}, async (req, res) => {
	const m = await servico.consulta.detalhe(req.params.id, await doUsuario(req));
	if (!m) return res.status(404).json({ message: 'MDF-e não encontrado.' });
	return res.json(m);
});
