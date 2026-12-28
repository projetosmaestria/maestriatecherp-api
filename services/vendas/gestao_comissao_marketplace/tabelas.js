/*
 * Constantes do Gerenciador de Comissão Marketplace (SAX desktop: VENDAS/uFrmGestaoComissaoMarketplace.pas,
 * form_cadastro/uFrmCadastroGestaoComissaoMarketplace.pas, uFrmDetalheComissaoMarketplace.pas e o cálculo de
 * _Shared/objetos/uComissaoMarketplaceUtils.pas; permissão 696).
 */

const PERMISSOES = { acessar: '696.01', recalcular: '696.02', novo: '696.03', alterar: '696.04', excluir: '696.05', relatorio: '696.06' };

// comissao_marketplace.TIPO
const TIPOS = {
	PRODUTO: 'Produto', FRETE: 'Frete', TARIFA: 'Tarifa', DESCONTO: 'Desconto', RESSARCIMENTO: 'Ressarcimento',
	COMISSAO_RESSARCIMENTO: 'Comissão sobre ressarcimento', DEVOLUCAO: 'Devolução', CANCELAMENTO_LOJISTA: 'Cancelamento pelo lojista', CUPOM: 'Cupom',
};
// comissao_marketplace.API_INTEGRACAO (o desktop mostra PLUG4MARKET como "XKEY MARKETPLACE")
const APIS = { PRECODE: 'Precode', PLUG4MARKET: 'MaestriaTech Marketplace', ANYMARKET: 'AnyMarket' };

// tipo_lancamento_comis_marketplace.TIPO_VALOR
const TIPOS_VALOR = { DEBITO: 'Débito', CREDITO: 'Crédito' };

// Origem do lançamento: regra (cálculo, sem tipo de lançamento), manual (tipo de lançamento manual) ou conciliação
const ORIGENS = { regra: 'Regra de comissão', manual: 'Lançamento manual', conciliacao: 'Conciliação' };

// Filtros de período da tela (o desktop tinha os cinco): coluna e se é da comissão (cm) ou do pedido (co)
const PERIODOS = {
	cadastro: { rotulo: 'Cadastro da comissão', coluna: 'cm.DATA_CADASTRO' },
	pedido: { rotulo: 'Cadastro do pedido', coluna: 'co.DATA_CADASTRO' },
	liberacao: { rotulo: 'Liberação', coluna: 'cm.DATA_LIBERACAO_COMISSAO' },
	pagamento: { rotulo: 'Pagamento', coluna: 'cm.DATA_PAGAMENTO_COMISSAO' },
	cancelamento: { rotulo: 'Cancelamento', coluna: 'cm.DATA_CANCELAMENTO_COMISSAO' },
};

// Recálculo: pedidos nestas situações (como o desktop) e no máximo LIMITE_RECALCULO pedidos por vez
const SITUACOES_RECALCULO = ['AI', 'AP', 'FI', 'FP'];
const LIMITE_RECALCULO = 2000;
const MAXIMO_DIAS_RECALCULO = 400;

module.exports = { PERMISSOES, TIPOS, TIPOS_VALOR, APIS, ORIGENS, PERIODOS, SITUACOES_RECALCULO, LIMITE_RECALCULO, MAXIMO_DIAS_RECALCULO };
