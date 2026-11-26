/*
 * Tabelas da impressão de pedidos em lote (Tfrm_impressaoPedidoLote do desktop): situações, tipos de documento,
 * canais de integração (colunas de cad_orca) e os modelos de impressão.
 */

const SITUACOES = {
	EA: 'Em aberto',
	RE: 'Reprovado',
	AI: 'Em aberto (aprovado integralmente)',
	AP: 'Em aberto (aprovado parcialmente)',
	FP: 'Faturado parcialmente',
	FI: 'Faturado integralmente',
	BM: 'Baixado manualmente',
	CA: 'Cancelado',
};

// Busca simples do desktop: os pedidos em aberto e os faturados parcialmente
const SITUACOES_PADRAO = ['AI', 'AP', 'FP'];

// "Tipo" do desktop (rdbTipoPed)
const TIPOS = {
	todos: { rotulo: 'Todos', tipos: [] },
	pedidos: { rotulo: 'Orçamentos/pedidos', tipos: ['1', '2'] },
	os: { rotulo: 'Ordens de serviço', tipos: ['3'] },
	contratos: { rotulo: 'Contratos', tipos: ['4'] },
	devolucoes: { rotulo: 'Devoluções', tipos: ['5'] },
};
const TIPOS_DOCUMENTO = { 1: 'Orçamento/pedido', 2: 'Orçamento/pedido (fora do sistema)', 3: 'Ordem de serviço', 4: 'Contrato', 5: 'Devolução' };

const IMPRESSOS = { todos: 'Todos', S: 'Impressos', N: 'Não impressos' };
const DATAS = { cadastro: 'Data de cadastro', pedido: 'Data do pedido' };

// Canal/integração: a coluna de cad_orca que marca o pedido vindo de cada canal (TEnumApiIntegracao)
const CANAIS = {
	precode: { rotulo: 'Precode', coluna: 'PRECODE' },
	mkx: { rotulo: 'MKX', coluna: 'MKX' },
	xkey: { rotulo: 'XKEY (SAX Web)', coluna: 'SAXWEB_ID', numerica: true },
	mercos: { rotulo: 'Mercos', coluna: 'MERCOS' },
	magento: { rotulo: 'Magento', coluna: 'MAGENTO' },
	wapstore: { rotulo: 'Wapstore', coluna: 'WAPSTORE' },
	integracommerce: { rotulo: 'Integra Commerce', coluna: 'INTEGRACOMMERCE' },
	skyhub: { rotulo: 'SkyHub', coluna: 'SKYHUB' },
	anymarket: { rotulo: 'AnyMarket', coluna: 'ANYMARKET' },
	commerceplus: { rotulo: 'Commerce Plus', coluna: 'COMMERCEPLUS' },
	tray: { rotulo: 'Tray', coluna: 'TRAY' },
	traycorp: { rotulo: 'Tray Corp', coluna: 'TRAYCORP' },
	lojaintegrada: { rotulo: 'Loja Integrada', coluna: 'LOJA_INTEGRADA' },
	magento2: { rotulo: 'Magento 2', coluna: 'MAGENTO2' },
	sisecommerce: { rotulo: 'SIS eCommerce', coluna: 'SISECOMMERCE' },
	plug4market: { rotulo: 'Plug4Market', coluna: 'PLUG4MARKET' },
};

// Modelos de impressão: a configuração de impressão (HTML do SAX) e os relatórios do lote (PDF)
const MODELOS = {
	configuracao: 'Configuração de impressão (HTML)',
	completo: 'Relação de pedidos (A4)',
	grades: 'Relação de pedidos com as grades (A4)',
	simplificado: 'Simplificado (bobina de 80 colunas)',
};

// Uma impressão junta no máximo estes pedidos (o desktop imprimia tudo o que estivesse na grade)
const LIMITE_IMPRESSAO = 300;

module.exports = { SITUACOES, SITUACOES_PADRAO, TIPOS, TIPOS_DOCUMENTO, IMPRESSOS, DATAS, CANAIS, MODELOS, LIMITE_IMPRESSAO };
