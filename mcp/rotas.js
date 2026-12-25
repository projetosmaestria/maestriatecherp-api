/*
 * O que o assistente de IA (servidor MCP, pasta mcp/) pode chamar na API, com a permissão de usuário exigida em cada
 * consulta. Várias listagens da API não conferem a permissão de consultar (servem às buscas das telas: GET /cliente,
 * /fornecedor, /produto), por isso ela é conferida aqui, no middleware verificarjwt, antes do controller. O que não está
 * na lista responde 403. Só GET: nenhuma gravação passa por aqui.
 *
 *   [caminho exato, permissões]   ':id' = um código; basta uma das permissões; lista vazia = só o login.
 *
 * Ferramenta nova (mcp/ferramentas.js) que use outra rota: acrescente-a aqui, com a permissão da tela.
 */
const ROTAS = [
	['/cliente', ['001.01']],
	['/cliente/:id/resumo', ['001.01']],
	['/fornecedor', ['002.01']],
	['/fornecedor/:id/resumo', ['002.01']],
	['/produto/cadastro', ['009.01']],
	['/produto/:id/resumo', ['009.01']],
	['/contas_receber', ['102.01']],
	['/contas_receber/:id/resumo', ['102.01']],
	['/contas_pagar', ['115.01']],
	['/contas_pagar/:id/resumo', ['115.01']],
	// Orçamentos 017.03, OS 017.04 e pedidos 019.03/019.04: o controller confere a da tela pedida
	['/pedidos_venda', ['017.03', '017.04', '019.03', '019.04']],
	['/pedidos_venda/:id/resumo', ['017.03', '017.04', '019.03', '019.04']],
	['/orcamentos_compra', ['027.01', '028.01']],
	['/orcamentos_compra/:id/resumo', ['027.01', '028.01']],
	['/solicitacoes_compra', ['343.01']],
	['/solicitacoes_compra/:id/resumo', ['343.01']],
	['/solicitacoes_compra/servico/:id/resumo', ['343.01']],
	['/solicitacoes_compra/sem_cadastro/:id/resumo', ['343.01']],
	['/ordens_producao/lista', ['424.01']],
	['/ordens_producao/:id/resumo', ['424.01']],
	['/dre_modelo', ['149.01']],
	['/dre_modelo/:id/apurar', ['149.01']],
	['/resumo_faturamentos', ['342.01']],
	['/notificacao', []],
].map(([caminho, codigos]) => ({
	caminho, codigos,
	teste: new RegExp(`^${caminho.replace(/:id/g, '[A-Za-z0-9]+')}$`),
}));

/** Permissão de uma chamada: { permitido, codigos }. caminho = req.originalUrl (sem o /cnpj/...). */
function permissaoDaRota(metodo, caminho) {
	const p = String(caminho || '').split('?')[0].replace(/\/+$/, '') || '/';
	const rota = String(metodo).toUpperCase() === 'GET' ? ROTAS.find((r) => r.teste.test(p)) : null;
	return rota ? { permitido: true, codigos: rota.codigos } : { permitido: false, codigos: [] };
}

module.exports = { ROTAS, permissaoDaRota };
