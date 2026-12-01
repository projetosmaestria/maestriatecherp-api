const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/otimizacao');

/*
 * Venda e Faturamento > Vendas > Otimiza Orçamento / Otimiza Pedido de Venda / Otimiza Faturamento (TForm_ExcluirPed e
 * TForm_ExcluirNotas do desktop): só a parte HTTP. As regras ficam em services/vendas/otimizacao.
 *
 *   GET  /otimizacao/orcamento | /pedido             lista (de, ate, cliente, vendedor, situacoes, destacados, pronta_entrega, garantia)
 *   POST /otimizacao/orcamento | /pedido/excluir     { codigos } exclui (até 200 por vez)
 *   POST /otimizacao/orcamento/reprovar              { codigos } reprova orçamentos em aberto
 *   GET  /otimizacao/notas/opcoes                    empresas, transações e séries
 *   GET  /otimizacao/notas                           lista (empresa, de, ate, transacao, serie, cli_for, codigo_cli_for, vendedor)
 *   POST /otimizacao/notas/excluir                   { codigos, financeiro } exclui (até 200 por vez)
 * Permissões do desktop: 316.01 (orçamentos), 317.01 (pedidos), 384.01 (notas). Só as empresas liberadas ao usuário.
 */

const { TIPOS, PERMISSAO_NOTAS } = servico.tabelas;
const CAMINHO = (item) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; ${item}`;
const tela = (permissao, caminho, nome) => criarTela({
	nome, caminho: CAMINHO(caminho), permissoes: { acessar: permissao }, nomes: { [permissao]: 'Acessar' },
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }), acessar: `usar a ${nome.toLowerCase()}`,
});
const TELAS = {
	orcamento: tela(TIPOS.orcamento.permissao, TIPOS.orcamento.caminho, 'Limpeza de orçamentos'),
	pedido: tela(TIPOS.pedido.permissao, TIPOS.pedido.caminho, 'Limpeza de pedidos'),
	notas: tela(PERMISSAO_NOTAS.codigo, PERMISSAO_NOTAS.caminho, 'Limpeza de notas fiscais'),
};
const naoEncontrada = (req, res) => res.status(404).json({ message: 'Tela de limpeza inexistente.' });
const doUsuario = async (req, coluna) => ({ filiais: await filiais.condicao(req, coluna) });
/** Linhas do log do desktop (ação 3 = exclusão), como o Cad.Log da limpeza. */
async function registrarLogs(req, logs) {
	for (const texto of logs) await auditoria.logDesktop(req, '3', String(texto).slice(0, 1000));
}
/** Rota da tela do tipo (orcamento|pedido) pedida na URL. */
const porTipo = (contexto, executar) => (req, res) => {
	const t = TELAS[req.params.tipo];
	if (!t || !TIPOS[req.params.tipo]) return naoEncontrada(req, res);
	return t.rota(contexto, {}, executar)(req, res);
};

module.exports.listarPedidos = porTipo('consultar os registros', async (req, res) => {
	res.json(await servico.consulta.listarPedidos(req.params.tipo, req.query, await doUsuario(req, 'co.FILIAL')));
});
module.exports.excluirPedidos = porTipo('excluir os registros', async (req, res) => {
	const r = await servico.exclusao.excluirPedidos(req.params.tipo, (req.body || {}).codigos, await doUsuario(req, 'co.FILIAL'));
	await registrarLogs(req, r.logs);
	res.json({ excluidos: r.excluidos, recusados: r.recusados, message: `${r.excluidos.length} excluído(s), ${r.recusados.length} recusado(s).` });
});
module.exports.reprovar = TELAS.orcamento.rota('reprovar os orçamentos', {}, async (req, res) => {
	const r = await servico.exclusao.reprovarOrcamentos((req.body || {}).codigos, await doUsuario(req, 'co.FILIAL'));
	for (const texto of r.logs) await auditoria.logDesktop(req, '2', texto);
	res.json({ reprovados: r.reprovados, ignorados: r.ignorados, message: `${r.reprovados.length} orçamento(s) reprovado(s).` });
});

module.exports.opcoesNotas = TELAS.notas.rota('carregar as opções', {}, async (req, res) => res.json(await servico.consulta.opcoesNotas(await doUsuario(req, 'n.FILIAL'))));
module.exports.listarNotas = TELAS.notas.rota('consultar as notas', {}, async (req, res) => res.json(await servico.consulta.listarNotas(req.query, await doUsuario(req, 'n.FILIAL'))));
module.exports.excluirNotas = TELAS.notas.rota('excluir as notas', {}, async (req, res) => {
	const corpo = req.body || {};
	const r = await servico.exclusao.excluirNotas(corpo.codigos, { financeiro: servico.regras.sim(corpo.financeiro), ...(await doUsuario(req, 'n.FILIAL')) });
	await registrarLogs(req, r.logs);
	res.json({ excluidos: r.excluidos, recusados: r.recusados, message: `${r.excluidos.length} nota(s) excluída(s), ${r.recusados.length} recusada(s).` });
});
