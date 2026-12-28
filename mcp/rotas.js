/*
 * O que o assistente de IA (servidor MCP, pasta mcp/) pode chamar na API, com a permissão de usuário exigida em cada
 * consulta. Várias listagens da API não conferem a permissão de consultar (servem às buscas das telas: GET /cliente,
 * /fornecedor, /produto), por isso ela é conferida aqui, no middleware verificarjwt, antes do controller. O que não está
 * na lista responde 403. Só GET: nenhuma gravação passa por aqui.
 *
 *   [caminho exato, permissões, dados, area]   ':id' = um código; basta uma das permissões; lista vazia = só o login.
 *   dados = o que exige outra permissão além da de entrar na tela: { codigo, aviso, pedido, campos }
 *     pedido(consulta) verdadeiro = a consulta inteira é recusada (403) sem a permissão;
 *     campos = os campos da resposta trocados pelo aviso sem a permissão.
 * area = o que o usuário pode deixar de ver nela (services/parametro/assistente_acesso.js): a resposta sai com `restricoes`.
 *
 * Ferramenta nova (mcp/ferramentas.js) que use outra rota: acrescente-a aqui, com a permissão da tela.
 */
// O centro de custo só aparece para quem consulta centros de custo. As telas não separam (decisão de 28/12/2026: só aqui)
const CENTRO_CUSTO = {
	codigo: '146.01',
	aviso: 'Você não tem permissão para ver centro de custo no assistente.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 146 - Centros de custo &gt; Marcar Consultar (146.01)</small>',
};
const CENTRO_NO_TITULO = { ...CENTRO_CUSTO, campos: ['centro_custo'] };
// Agrupar, filtrar (centros=) ou usar o filtro avançado por centro de custo
const CENTRO_NO_FATURAMENTO = { ...CENTRO_CUSTO, pedido: (q) => q.get('agrupar') === 'centro_custo' || !!q.get('centros') || String(q.get('avancado') || '').includes('centro_custo') };

const ROTAS = [
	['/cliente', ['001.01'], null, 'clientes'],
	['/cliente/:id/resumo', ['001.01'], null, 'detalheCliente'],
	['/fornecedor', ['002.01'], null, 'fornecedores'],
	['/fornecedor/:id/resumo', ['002.01'], null, 'empresas'],
	['/produto/cadastro', ['009.01'], null, 'produtos'],
	['/produto/:id/resumo', ['009.01'], null, 'produtos'],
	['/contas_receber', ['102.01'], null, 'contasReceber'],
	['/contas_receber/:id/resumo', ['102.01'], CENTRO_NO_TITULO],
	['/contas_pagar', ['115.01'], null, 'contasPagar'],
	['/contas_pagar/:id/resumo', ['115.01'], CENTRO_NO_TITULO],
	// Orçamentos 017.03, OS 017.04 e pedidos 019.03/019.04: o controller confere a da tela pedida
	['/pedidos_venda', ['017.03', '017.04', '019.03', '019.04'], null, 'vendas'],
	['/pedidos_venda/:id/resumo', ['017.03', '017.04', '019.03', '019.04']],
	['/orcamentos_compra', ['027.01', '028.01'], null, 'compras'],
	['/orcamentos_compra/:id/resumo', ['027.01', '028.01']],
	['/solicitacoes_compra', ['343.01'], null, 'empresas'],
	['/solicitacoes_compra/:id/resumo', ['343.01']],
	['/solicitacoes_compra/servico/:id/resumo', ['343.01']],
	['/solicitacoes_compra/sem_cadastro/:id/resumo', ['343.01']],
	['/ordens_producao/lista', ['424.01'], null, 'producao'],
	['/ordens_producao/:id/resumo', ['424.01']],
	['/dre_modelo', ['149.01']],
	['/dre_modelo/:id/apurar', ['149.01'], null, 'empresas'],
	['/resumo_faturamentos', ['342.01'], CENTRO_NO_FATURAMENTO, 'empresas'],
	['/notificacao', []],
	['/assistentes/meu_acesso', []],
].map(([caminho, codigos, dados, area]) => ({
	caminho, codigos, dados, area,
	teste: new RegExp(`^${caminho.replace(/:id/g, '[A-Za-z0-9]+')}$`),
}));

/**
 * Permissão de uma chamada: { permitido, codigos, dados?, area? }. caminho = req.originalUrl (sem o /cnpj/...).
 * dados = { codigo, aviso, campos? } quando a consulta pede ou devolve o que exige outra permissão; sem campos, recusa tudo.
 */
function permissaoDaRota(metodo, caminho) {
	const [inicio, busca] = String(caminho || '').split('?');
	const p = inicio.replace(/\/+$/, '') || '/';
	const rota = String(metodo).toUpperCase() === 'GET' ? ROTAS.find((r) => r.teste.test(p)) : null;
	if (!rota) return { permitido: false, codigos: [] };
	const d = rota.dados;
	const aplica = d && (d.campos || d.pedido(new URLSearchParams(busca)));
	return { permitido: true, codigos: rota.codigos, ...(rota.area ? { area: rota.area } : {}), ...(aplica ? { dados: { codigo: d.codigo, aviso: d.aviso, campos: d.campos } } : {}) };
}

module.exports = { ROTAS, permissaoDaRota };
