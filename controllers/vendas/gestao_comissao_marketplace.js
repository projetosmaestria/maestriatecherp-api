const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/gestao_comissao_marketplace');

/*
 * Vendas > Marketplace > Gerenciador de Comissão Marketplace (TFrmGestaoComissaoMarketplace do desktop): só a parte
 * HTTP. As regras ficam em services/vendas/gestao_comissao_marketplace. Só as empresas liberadas ao usuário.
 *
 *   GET    /gestao_comissao_marketplace/opcoes              opções da tela e o que o usuário pode fazer
 *   GET    /gestao_comissao_marketplace/filtros   campos do filtro avançado e os filtros prontos
 *   GET    /gestao_comissao_marketplace                     lista (filtros, ordem, offset, limit; -1 = exportação) com os totais
 *   GET    /gestao_comissao_marketplace/pedido/:pedido      pedido para o lançamento manual (código ou código interno)
 *   GET    /gestao_comissao_marketplace/recalculo           simula o recálculo (de, ate, empresa, pedido, vendedor) (696.02)
 *   POST   /gestao_comissao_marketplace/recalculo           aplica o recálculo (mesmo corpo) (696.02)
 *   GET    /gestao_comissao_marketplace/:id                 lançamento com os itens calculados (o "Detalhes..." do desktop)
 *   POST   /gestao_comissao_marketplace                     lançamento manual novo (696.03)
 *   PUT    /gestao_comissao_marketplace/:id                 altera o lançamento manual (696.04)
 *   DELETE /gestao_comissao_marketplace/:id                 exclui o lançamento manual (696.05)
 * Todas exigem 696.01.
 */

const { PERMISSOES, TIPOS, APIS } = servico.tabelas;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 696 - Gerenciador de comissão marketplace';
const NOMES = { '696.01': 'Acessar', '696.02': 'Recálculo', '696.03': 'Novo', '696.04': 'Alterar', '696.05': 'Excluir', '696.06': 'Relatório' };
const ROTULOS = {
	pedido: 'Pedido', tipo: 'Tipo', tipo_lancamento: 'Tipo de lançamento', vendedor: 'Vendedor/marketplace', api: 'Integração', parcela: 'Parcela', valor: 'Valor', data: 'Data',
};

const { rota, logsDesktop } = criarTela({
	nome: 'Gerenciador de Comissão Marketplace', caminho: CAMINHO, permissoes: PERMISSOES, nomes: NOMES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }), acessar: 'consultar as comissões marketplace',
});
const doUsuario = async (req) => ({ filiais: await filiais.condicao(req, 'co.FILIAL') });
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const paraLog = (l) => (l ? {
	pedido: `${l.pedido}${l.id_interna ? ` (${l.id_interna})` : ''}`, tipo: TIPOS[l.tipo] || l.tipo, tipo_lancamento: `${l.tipo_lancamento} - ${l.tipo_lancamento_nome}`,
	vendedor: `${l.vendedor} - ${l.vendedor_nome}`, api: APIS[l.api] || l.api, parcela: l.parcela, valor: moeda(l.comissao), data: (l.cadastro || '').slice(0, 10),
} : null);
/** Histórico (log_alteracao) e a linha do log do desktop ("COMISSÃO MARKETPLACE MANUAL. tipo - API - vendedor - valor"). */
async function historico(req, acao, l, antes, depois) {
	await auditoria.registrar(req, {
		tabela: 'comissao_marketplace', entidade: 'Comissão marketplace (lançamento manual)', registroId: l.id, acao,
		antes: paraLog(antes), depois: paraLog(depois), rotulos: ROTULOS, descricao: `${l.id} - pedido ${l.pedido} - ${TIPOS[l.tipo] || l.tipo} ${moeda(l.comissao)}`,
	});
}

module.exports.opcoes = rota('carregar as opções', {}, async (req, res, usuario) => res.json({ ...(await servico.consulta.opcoes(await doUsuario(req))), pode: usuario.pode }));
module.exports.filtros = rota('carregar o filtro avançado', {}, async (req, res) => res.json(await servico.consulta.filtros(await doUsuario(req))));
module.exports.index = rota('consultar as comissões marketplace', {}, async (req, res) => res.json(await servico.consulta.listar(req.query, await doUsuario(req))));
module.exports.pedido = rota('carregar o pedido', {}, async (req, res) => {
	const p = await servico.consulta.pedido(req.params.pedido, await doUsuario(req));
	if (!p) return res.status(404).json({ message: 'Pedido não encontrado (ou de empresa não liberada para você).' });
	return res.json(p);
});
module.exports.read = rota('carregar o lançamento de comissão', {}, async (req, res) => {
	const l = await servico.consulta.ler(req.params.id, await doUsuario(req));
	if (!l) return res.status(404).json({ message: 'Lançamento de comissão não encontrado.' });
	return res.json(l);
});

const gravar = (novo) => rota('gravar o lançamento manual', { exige: novo ? 'novo' : 'alterar', acao: novo ? 'incluir lançamentos manuais de comissão' : 'alterar lançamentos manuais de comissão' }, async (req, res) => {
	const r = await servico.gravacao.gravar(novo ? 0 : Number(req.params.id) || 0, req.body || {}, await doUsuario(req));
	await historico(req, r.antes ? 'A' : 'I', r.depois, r.antes, r.depois);
	await logsDesktop(req, [`COMISSÃO MARKETPLACE MANUAL. ${r.depois.tipo} - ${r.depois.api} - ${r.depois.vendedor_nome} - ${moeda(r.depois.comissao)}`]);
	res.status(r.antes ? 200 : 201).json({ id: r.id, message: `Lançamento ${r.id} gravado no pedido ${r.depois.pedido}.` });
});
module.exports.create = gravar(true);
module.exports.update = gravar(false);

module.exports.delete = rota('excluir o lançamento manual', { exige: 'excluir', acao: 'excluir lançamentos manuais de comissão' }, async (req, res) => {
	const l = await servico.gravacao.excluir(Number(req.params.id) || 0, await doUsuario(req));
	await historico(req, 'E', l, l, null);
	await logsDesktop(req, [`EXCLUSÃO COMISSÃO MARKETPLACE MANUAL. ${l.tipo} - ${l.api} - Vend: ${l.vendedor} - ${moeda(l.comissao)}`]);
	res.json({ message: `Lançamento ${l.id} excluído.` });
});

module.exports.simular = rota('simular o recálculo', { exige: 'recalcular', acao: 'recalcular as comissões marketplace' }, async (req, res) => {
	const s = await servico.recalculo.simular(req.query, await doUsuario(req));
	res.json({ resumo: s.resumo, pedidos: s.pedidos, filtros: s.filtros });
});
module.exports.recalcular = rota('recalcular as comissões', { exige: 'recalcular', acao: 'recalcular as comissões marketplace' }, async (req, res) => {
	const r = await servico.recalculo.aplicar(req.body || {}, await doUsuario(req));
	const f = r.filtros;
	await logsDesktop(req, [`RECÁLCULO COMISSÃO MARKETPLACE. Pedidos de ${f.de} a ${f.ate}${f.empresa ? ` empresa ${f.empresa}` : ''}: ${r.resumo.pedidos} conferidos, ${r.alterados.length} recalculados`]);
	res.json({ resumo: r.resumo, alterados: r.alterados, ignorados: r.ignorados, message: `${r.alterados.length} pedido(s) recalculado(s).` });
});
