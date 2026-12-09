const filiais = require('../../utils/filiais_usuario');
const { SQL } = require('./comissao_gerenciador_filtros');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/relatorio_comissoes');

/*
 * Relatórios gerenciais > Comissões (TForm_RelComis do desktop): só a parte HTTP. Exige a 365.01, como o menu do desktop.
 * Sem a 072.02 o relatório mostra só as comissões do próprio usuário (o desktop deixava trocar o vendedor); a base
 * efetiva exige a 072.05 e os produtos e serviços a 072.06, como no Gerenciador. Só as empresas liberadas.
 *
 *   GET /relatorio_comissoes/opcoes     empresas liberadas, parâmetros (sobre pedido, por parcela), oficina e as listas fixas
 *   GET /relatorio_comissoes            lista (filtros, opções, offset, limit) com os totais
 *   GET /relatorio_comissoes/relatorio  comissões agrupadas por vendedor com os totais (e os itens): o PDF
 *   GET /relatorio_comissoes/planilha   uma linha por comissão (e os itens): a planilha
 */

const t = servico.tabelas;
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Relatório Gerencial &gt; 365 - Relatório de comissões';
const tela = criarTela({
	nome: 'Relatório de comissões', caminho: CAMINHO, permissoes: t.PERMISSOES, nomes: t.NOMES_PERMISSOES, acessar: 'abrir o relatório de comissões',
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
});

/** O que a consulta precisa saber do usuário: empresas liberadas, vendedor travado e o que ele pode ver. */
async function contexto(req, usuario) {
	const [condFiliais, liberadas, filiaisEmpresa] = await Promise.all([filiais.condicao(req, SQL.FILIAL), filiais.permitidas(req), filiais.condicao(req, 'FILIAL')]);
	return {
		filiais: condFiliais, filiaisEmpresa, empresasLiberadas: liberadas === null ? null : liberadas.map(Number),
		vendedorTravado: usuario.pode.outros ? 0 : usuario.codigo, pode: usuario.pode,
	};
}

module.exports.opcoes = tela.rota('carregar as opções do relatório de comissões', {}, async (req, res, usuario) => {
	const ctx = await contexto(req, usuario);
	res.json({
		...(await servico.opcoesTela(ctx)), ordens: t.ORDENS, bases: t.BASES, nomes_cliente: t.NOMES_CLIENTE, periodos: t.PERIODOS, limites: t.LIMITES,
		pode: { outros: !!usuario.pode.outros, base_efetiva: !!usuario.pode.baseEfetiva, itens: !!usuario.pode.itens }, vendedor_travado: ctx.vendedorTravado,
	});
});
module.exports.index = tela.rota('consultar as comissões', {}, async (req, res, usuario) => res.json(await servico.listar(req.query, await contexto(req, usuario))));
module.exports.relatorio = tela.rota('gerar o relatório de comissões', {}, async (req, res, usuario) => res.json(await servico.relatorio(req.query, await contexto(req, usuario))));
module.exports.planilha = tela.rota('montar a planilha de comissões', {}, async (req, res, usuario) => res.json(await servico.planilha(req.query, await contexto(req, usuario))));
