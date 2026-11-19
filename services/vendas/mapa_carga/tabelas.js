/*
 * Tabelas de domínio dos mapas de carga (SAX desktop: VENDAS/MapaCarga.pas, CadMapaCarga.pas e RelMapaCarga.pas).
 */

// mapa_carga.SITUACAO (ENUM 'A','E'): as caixas "Aguardando" e "Entregue" da listagem do desktop
const SITUACOES = { A: 'Aguardando entrega', E: 'Entregue' };

// cad_orca.SITUACAO (para mostrar a situação de cada pedido do mapa)
const SITUACOES_PEDIDO = {
	EA: 'Em aberto', AI: 'Aprovado integral', AP: 'Aprovado parcial', FI: 'Faturado integral', FP: 'Faturado parcial', BM: 'Baixa manual',
	CA: 'Cancelado', RE: 'Reprovado',
};

// O que o mapa pode fazer em cada situação (btnAlterarClick, Aguardando1Click, Entregue1Click e btnExcluirClick do desktop)
const ACOES = {
	alterar: ['A'],
	entregar: ['A'],
	aguardar: ['E'],
	excluir: ['A'],
};

// Visualizar/imprimir do desktop: Detalhado (peso, volume, endereços, subtotal por empresa) e Simples
const MODELOS_IMPRESSAO = { detalhado: 'Detalhado', simples: 'Simples' };

// Relatório de mapas de carga (TRel_MapaCarga): sintetizado por pedido ou por produto
const AGRUPAMENTOS_RELATORIO = { pedido: 'Pedido', produto: 'Produto' };

module.exports = { SITUACOES, SITUACOES_PEDIDO, ACOES, MODELOS_IMPRESSAO, AGRUPAMENTOS_RELATORIO };
