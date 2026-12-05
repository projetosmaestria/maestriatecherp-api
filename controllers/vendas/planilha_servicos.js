const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/planilha_servicos');
const vendedoresPedido = require('../../services/vendas/comissao_motor/pedido_vendedores');

/*
 * Venda e Faturamento > Utilitários > Importação Planilha de Serviços (TFrmConsultaImportacaoPlanilhaServicos do
 * desktop): só a parte HTTP. As regras ficam em services/vendas/planilha_servicos.
 *
 *   GET    /planilha_servicos/opcoes               empresas liberadas, situações, colunas e o que pode
 *   GET    /planilha_servicos/tipos_recebimento    tipos de recebimento da empresa (empresa)
 *   GET    /planilha_servicos                      lista (texto, situacao, offset, limit)
 *   POST   /planilha_servicos/previa               confere as linhas da planilha ({ linhas, numeros })
 *   POST   /planilha_servicos                      importa (cabeçalho + linhas)
 *   GET    /planilha_servicos/:id                  detalhe com pedidos, itens e o que impede cada ação
 *   PUT    /planilha_servicos/:id                  altera o cabeçalho (sem pedidos gerados)
 *   DELETE /planilha_servicos/:id                  exclui a planilha e os pedidos dela
 *   POST   /planilha_servicos/:id/pedidos          gera os pedidos
 *   POST   /planilha_servicos/:id/recalcular       recalcula os tributos dos pedidos
 *   POST   /planilha_servicos/:id/lote             forma o lote de faturamento (331.02)
 * O desktop não pedia permissão; a web exige a 019.04 (pedidos de ordens de serviço) e a 331.02 para o lote. Os logs
 * do usuário têm os textos do desktop.
 */

const { PERMISSOES, NOMES_PERMISSOES } = servico.tabelas;
const tela = criarTela({
	nome: 'Importação Planilha de Serviços',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento',
	permissoes: PERMISSOES,
	nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'importar planilhas de serviços',
});

const contexto = async (req) => ({
	filiais: await filiais.condicao(req, 'a.ID_FILIAL'),
	filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL'),
	liberada: (filial) => filiais.liberada(req, filial),
});
const podeDe = (u) => ({ lote: Boolean(u.pode.lote) });
const ROTULOS = { arquivo: 'Arquivo', empresa: 'Empresa', cliente: 'Cliente', tipo_recebimento: 'Tipo de recebimento', vencimento: 'Vencimento', pedidos: 'Pedidos', lote: 'Lote' };
const resumo = (p) => ({ arquivo: String(p.arquivo || '').split(/[\\/]/).pop(), empresa: p.empresa, cliente: p.cliente, tipo_recebimento: p.tipo_recebimento, vencimento: p.vencimento });
const historico = (req, id, acao, antes, depois, descricao) => auditoria.registrar(req, {
	tabela: 'importacao_planilha_servicos', entidade: 'Planilha de serviços', registroId: id, acao, antes, depois, rotulos: ROTULOS, descricao,
});

module.exports.opcoes = tela.rota('carregar a tela', {}, async (req, res, usuario) => {
	res.json({ ...(await servico.consulta.opcoes(await contexto(req))), pode: podeDe(usuario) });
});

module.exports.tiposRecebimento = tela.rota('buscar os tipos de recebimento', {}, async (req, res) => {
	const ctx = await contexto(req);
	if (!(await ctx.liberada(req.query.empresa))) return res.json({ data: [] });
	return res.json({ data: await servico.consulta.tiposRecebimento(req.query.empresa) });
});

module.exports.index = tela.rota('consultar as planilhas', {}, async (req, res) => {
	res.json(await servico.consulta.listar(req.query, await contexto(req)));
});

module.exports.previa = tela.rota('conferir a planilha', {}, async (req, res) => {
	await servico.consulta.exigirDisponivel();
	res.json(await servico.analise.analisar(servico.regras.lerLinhas(req.body || {})));
});

module.exports.detalhe = tela.rota('carregar a planilha', {}, async (req, res, usuario) => {
	res.json({ ...(await servico.consulta.detalhe(req.params.id, await contexto(req))), pode: podeDe(usuario) });
});

module.exports.incluir = tela.rota('importar a planilha', {}, async (req, res, usuario) => {
	const r = await servico.gravacao.incluir(req.body || {}, usuario, await contexto(req));
	await auditoria.logDesktop(req, '1', `IMPORTAÇÃO DE PLANILHA DE SERVIÇO - Cód.: ${r.id}`);
	await historico(req, r.id, 'I', {}, { ...resumo(req.body), pedidos: r.pedidos }, `Planilha de serviços ${r.id} importada (${r.itens} itens)`);
	return res.status(201).json({ ...r, message: `Planilha ${r.id} importada com ${r.itens} itens de ${r.pedidos} pedido(s).` });
});

module.exports.alterar = tela.rota('alterar a planilha', {}, async (req, res, usuario) => {
	const r = await servico.gravacao.alterar(req.params.id, req.body || {}, usuario, await contexto(req));
	await auditoria.logDesktop(req, '2', `IMPORTAÇÃO DE PLANILHA DE SERVIÇO - Cód.: ${r.antes.id}`);
	await historico(req, r.antes.id, 'A', resumo(r.antes), resumo(r.depois), `Planilha de serviços ${r.antes.id} alterada`);
	return res.json({ id: r.antes.id, message: 'Planilha alterada.' });
});

module.exports.excluir = tela.rota('excluir a planilha', {}, async (req, res) => {
	const r = await servico.gravacao.excluir(req.params.id, await contexto(req));
	await auditoria.logDesktop(req, '3', `IMPORTAÇÃO DE PLANILHA DE SERVIÇO - Cód.: ${r.planilha.id}`);
	await historico(req, r.planilha.id, 'E', { ...resumo(r.planilha), pedidos: r.pedidos.join(', ') }, {}, `Planilha de serviços ${r.planilha.id} excluída${r.pedidos.length ? ` com ${r.pedidos.length} pedido(s)` : ''}`);
	return res.json({ excluido: r.planilha.id, pedidos: r.pedidos, message: `Planilha excluída${r.pedidos.length ? ` com ${r.pedidos.length} pedido(s)` : ''}.` });
});

/**
 * Comissão dos pedidos da planilha depois da transação (só com a comissão sobre o pedido; decisão 12 do Gerador sobre pedido):
 * a falha não desfaz os pedidos, vira um aviso único com os códigos a recalcular pelo Gerador.
 */
async function comissaoDosPedidos(pedidos) {
	const falhas = [];
	for (const p of pedidos) {
		const aviso = await vendedoresPedido.avisoComissao(p.codigo);
		if (aviso) falhas.push(p.codigo);
	}
	return falhas.length ? ` A comissão não foi calculada no(s) pedido(s) ${falhas.join(', ')}: recalcule pelo Gerador de comissões (modo Pedidos).` : '';
}

module.exports.gerar = tela.rota('gerar os pedidos', {}, async (req, res, usuario) => {
	const r = await servico.pedidos.gerar(req.params.id, usuario, await contexto(req));
	for (const p of r.pedidos) await auditoria.logDesktop(req, '1', `ORDEM DE SERVIÇO - Cód.: ${p.codigo} via importação de planilha de serviços cód: ${r.planilha.id}`);
	await historico(req, r.planilha.id, 'A', { pedidos: '' }, { pedidos: r.pedidos.map((p) => p.codigo).join(', ') }, `Pedidos gerados pela planilha de serviços ${r.planilha.id}`);
	const aviso = await comissaoDosPedidos(r.pedidos);
	return res.json({ pedidos: r.pedidos, message: `Foram gerados ${r.pedidos.length} pedidos.${aviso}`, aviso: aviso.trim() });
});

module.exports.recalcular = tela.rota('recalcular os tributos', {}, async (req, res, usuario) => {
	const r = await servico.pedidos.recalcular(req.params.id, usuario, await contexto(req));
	for (const p of r.pedidos) await auditoria.logDesktop(req, '5', `RECALCULO DA ORDEM DE SERVIÇO - Cód.: ${p.codigo} / importação de planilha de serviços cód: ${r.planilha.id}`);
	const aviso = await comissaoDosPedidos(r.pedidos);
	return res.json({ pedidos: r.pedidos, message: `Tributos recalculados em ${r.pedidos.length} pedido(s).${aviso}`, aviso: aviso.trim() });
});

module.exports.lote = tela.rota('formar o lote', { exige: 'lote', acao: 'formar lote de pedidos' }, async (req, res, usuario) => {
	const r = await servico.pedidos.formarLote(req.params.id, usuario, await contexto(req));
	await auditoria.logDesktop(req, '1', `LOTE DE ORÇAMENTOS/PEDIDOS DE VENDA - Cód.: ${r.lote}, Importação Planilha de Serviços cód: ${r.planilha.id}`);
	await historico(req, r.planilha.id, 'A', { lote: '' }, { lote: r.lote }, `Lote de faturamento ${r.lote} formado com ${r.pedidos.length} pedido(s)`);
	return res.json({ lote: r.lote, pedidos: r.pedidos, message: `Lote de faturamento ${r.lote} formado com ${r.pedidos.length} pedido(s).` });
});
