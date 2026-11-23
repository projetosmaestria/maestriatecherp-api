/*
 * Valores do cadastro de Tipos de Lançamento de Comissão Marketplace (TFrmConsultaTipoLancaComissaoMarketplace e
 * TFrmCadastroTipoLancaComissaoMarketplace do desktop). Os rótulos e a ordem são os dos enumerados do desktop
 * (uEnumConciliacaoMarketPlace, uEnumFormaLancamentoComissaoMarketplace, uEnumTipoComissaoMarketplace e
 * uEnumTipoConciliacaoMarketPlace). A tela só oferece os valores que o ENUM da coluna aceita no banco (consulta.js):
 * Pagar.me, WebContinental, Shopee e Mercado Pago só existem em parte dos bancos; Estorno e Cupom em nenhum.
 */

const LAYOUTS = {
	B2W: 'B2W', CARREFOUR: 'Carrefour', CNOVA_BOLETO: 'Cnova Boletos', CNOVA_CARTAO: 'Cnova Cartões', ZOOM: 'Zoom', MAGAZINE_LUIZA: 'Magazine Luiza',
	LEROY_MERLIN: 'Leroy Merlin', LEROY_MERLIN_TEXTO: 'Leroy Merlin (Texto)', MADEIRA_MADEIRA: 'Madeira Madeira', OLIST: 'Olist', MUNDO_NOVO: 'Mundo Novo',
	MERCADO_LIVRE: 'Mercado Livre', PRECODE: 'Precode', 'PAGAR.ME': 'Pagar.ME', WEBCONTINENTAL: 'WebContinental', SHOPEE: 'Shopee', MERCADO_PAGO: 'Mercado Pago',
};
const FORMAS = { MANUAL: 'Manual', AUTOMATICO_REGRA: 'Automático Regra', AUTOMATICO_CONCILIACAO: 'Automático Conciliação' };
const TIPOS_COMISSAO = {
	PRODUTO: 'Produto', FRETE: 'Frete', TARIFA: 'Tarifa', DESCONTO: 'Desconto', RESSARCIMENTO: 'Ressarcimento', COMISSAO_RESSARCIMENTO: 'Comissão do Ressarcimento',
	DEVOLUCAO: 'Devolução', CANCELAMENTO_LOJISTA: 'Cancelamento do Lojista', CUPOM: 'Cupom',
};
const TIPOS_CONCILIACAO = {
	BAIXA: 'Baixa', ESTORNO: 'Estorno', COMISSAO: 'Comissão', TARIFA: 'Tarifa', DESCONTO: 'Desconto', RESSARCIMENTO: 'Ressarcimento',
	COMISSAO_RESSARCIMENTO: 'Comissão de Ressarcimento', DEVOLUCAO: 'Devolução', CANCELAMENTO_LOJISTA: 'Cancelamento do Lojista', FRETE: 'Frete',
};
const TIPOS_VALOR = { DEBITO: 'Débito', CREDITO: 'Crédito' };

/** Campo da tela -> coluna ENUM e os rótulos conhecidos. */
const ENUMS = {
	layout: { coluna: 'LAYOUT_MARKETPLACE_CONCILIACAO', rotulos: LAYOUTS, nome: 'API de integração' },
	forma_lancamento: { coluna: 'FORMA_LANCAMENTO', rotulos: FORMAS, nome: 'Forma de lançamento' },
	tipo_comissao: { coluna: 'TIPO_COMISSAO_MARKETPLACE', rotulos: TIPOS_COMISSAO, nome: 'Tipo de comissão marketplace' },
	tipo_conciliacao: { coluna: 'TIPO_CONCILIACAO', rotulos: TIPOS_CONCILIACAO, nome: 'Tipo de conciliação' },
	tipo_valor: { coluna: 'TIPO_VALOR', rotulos: TIPOS_VALOR, nome: 'Débito/crédito' },
};

/** Valores do tipo novo (o construtor da entidade do desktop). */
const PADROES = { ativo: true, tipo_valor: 'CREDITO', forma_lancamento: 'MANUAL', layout: 'B2W', tipo_conciliacao: 'COMISSAO', tipo_comissao: 'PRODUTO' };

const PERMISSOES = { acessar: '697.01', novo: '697.02', alterar: '697.03', excluir: '697.04' };

const TAMANHO_DESCRICAO = 50;

module.exports = { LAYOUTS, FORMAS, TIPOS_COMISSAO, TIPOS_CONCILIACAO, TIPOS_VALOR, ENUMS, PADROES, PERMISSOES, TAMANHO_DESCRICAO };
