/*
 * Tabelas de domínio dos lotes de pedidos de venda (SAX desktop: VENDAS/LotesPedVenda.pas, CadLotePedVenda.pas,
 * uFrmConfirmarPedidosLotePedido.pas e _Shared/enumerados/uEnumSituacaoLotePedido.pas).
 */

// lotes_ped.SITUACAO (ENUM), na ordem do fluxo
const SITUACOES = { ABERTO: 'Aberto', CONFIRMADO: 'Confirmado', EM_SEPARACAO: 'Em separação', SEPARADO: 'Separado', FECHADO: 'Fechado' };
// cad_orca.SITUACAO
const SITUACOES_PEDIDO = {
	EA: 'Em aberto', AI: 'Aprovado integral', AP: 'Aprovado parcial', FI: 'Faturado integral', FP: 'Faturado parcial', BM: 'Baixa manual',
	CA: 'Cancelado', RE: 'Reprovado',
};
// lotes_ped.FILTRO_ORCAPED: o lote junta orçamentos em aberto ou pedidos (rdbOrcamento / rdbPedido)
const DOCUMENTOS = { P: 'Pedidos', O: 'Orçamentos em aberto' };
// O que o lote pode fazer em cada situação (PopupMenu1Popup, btnAlterarClick, btnExcluirClick do desktop)
const ACOES = {
	alterar: ['ABERTO', 'CONFIRMADO', 'SEPARADO'], // dados do lote; os pedidos só com o lote aberto
	pedidos: ['ABERTO'],
	confirmar: ['ABERTO'],
	estornar: ['CONFIRMADO'],
	fechar: ['ABERTO', 'CONFIRMADO', 'EM_SEPARACAO', 'SEPARADO'],
	reabrir: ['CONFIRMADO', 'EM_SEPARACAO', 'SEPARADO', 'FECHADO'],
	excluir: ['ABERTO', 'CONFIRMADO', 'EM_SEPARACAO', 'SEPARADO'],
};

module.exports = { SITUACOES, SITUACOES_PEDIDO, DOCUMENTOS, ACOES };
