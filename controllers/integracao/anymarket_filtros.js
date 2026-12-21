const { catalogoPublico } = require('../../utils/filtro_avancado');
const { SITUACOES } = require('../../services/integracao/anymarket/pedidos');
const { NOMES_STATUS } = require('../../services/integracao/anymarket/conversao');

/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Integrações > AnyMarket > Pedidos importados
 * (controllers/integracao/anymarket_pedidos.js). SQL sobre ${DB_PREFIX}_principal.pedido_anymarket com o apelido "p",
 * o pedido do SAX em "o" (cad_orca) e o cliente do SAX em "c". Mantenha CAMPOS e COLUNAS alinhados.
 */

const SQL = {
    CLIENTE: "COALESCE(NULLIF(TRIM(c.NOME), ''), p.CLIENTE_NOME, '')",
    COM_PENDENCIA: "IF(IFNULL(p.PENDENCIA, '') <> '', 'S', 'N')",
};

const SITUACOES_SAX = { EA: 'Orçamento em aberto', RE: 'Reprovado', AI: 'Pedido aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Faturado', BM: 'Baixado', CA: 'Cancelado' };

function campos() {
    return {
        situacao: { rotulo: 'Situação da importação', grupo: 'Importação', tipo: 'lista', valorTexto: true, sql: 'p.SITUACAO' },
        com_pendencia: { rotulo: 'Com pendência', grupo: 'Importação', tipo: 'sn', sql: SQL.COM_PENDENCIA },
        pendencia: { rotulo: 'Texto da pendência', grupo: 'Importação', tipo: 'texto', sql: 'p.PENDENCIA' },
        avisos: { rotulo: 'Avisos', grupo: 'Importação', tipo: 'texto', sql: 'p.AVISOS' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', sql: 'p.TENTATIVAS' },
        data_cadastro: { rotulo: 'Lido da AnyMarket em', grupo: 'Importação', tipo: 'data', sql: 'p.DATA_CADASTRO' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'lista', sql: 'p.EMPRESA_ID' },
        anymarket_id: { rotulo: 'Código do pedido na AnyMarket', grupo: 'AnyMarket', tipo: 'numero', sql: 'p.ANYMARKET_ID' },
        marketplace: { rotulo: 'Marketplace', grupo: 'AnyMarket', tipo: 'lista', valorTexto: true, sql: 'p.MARKETPLACE' },
        marketplace_numero: { rotulo: 'Número do pedido no marketplace', grupo: 'AnyMarket', tipo: 'texto', sql: 'p.MARKETPLACE_NUMERO' },
        conta: { rotulo: 'Conta do marketplace', grupo: 'AnyMarket', tipo: 'texto', sql: 'p.CONTA' },
        fulfillment: { rotulo: 'Full (enviado pelo marketplace)', grupo: 'AnyMarket', tipo: 'sn', sql: 'p.FULFILLMENT' },
        status_anymarket: { rotulo: 'Situação na AnyMarket', grupo: 'AnyMarket', tipo: 'lista', valorTexto: true, sql: 'p.STATUS_ANYMARKET' },
        data_pedido: { rotulo: 'Data do pedido', grupo: 'AnyMarket', tipo: 'data', sql: 'p.DATA_PEDIDO_ANYMARKET' },
        valor_total: { rotulo: 'Total na AnyMarket', grupo: 'AnyMarket', tipo: 'numero', sql: 'p.VALOR_TOTAL' },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', sql: SQL.CLIENTE },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', sql: 'p.CLIENTE_DOCUMENTO' },
        pedido_sax: { rotulo: 'Código do pedido no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'p.PEDIDO_ID' },
        situacao_sax: { rotulo: 'Situação no MaestriaTech', grupo: 'SAX', tipo: 'lista', valorTexto: true, sql: 'o.SITUACAO' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'o.TOTAL_GERAL' },
        retorno_status: { rotulo: 'Última situação avisada à AnyMarket', grupo: 'Retorno', tipo: 'lista', valorTexto: true, sql: 'p.RETORNO_STATUS' },
        retorno_rastreio: { rotulo: 'Rastreio avisado', grupo: 'Retorno', tipo: 'texto', sql: 'p.RETORNO_RASTREIO' },
    };
}

function colunas() {
    return {
        data_pedido: { rotulo: 'Data', grupo: 'AnyMarket', tipo: 'datahora', padrao: true, dado: 'data_pedido', ordem: 'data_pedido' },
        pedido_anymarket: { rotulo: 'Pedido', grupo: 'AnyMarket', tipo: 'pedido_anymarket', fixa: true, padrao: true, dado: 'marketplace_numero', ordem: 'marketplace_numero' },
        marketplace: { rotulo: 'Marketplace', grupo: 'AnyMarket', tipo: 'marketplace', padrao: true, dado: 'marketplace', ordem: 'marketplace' },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente_am', padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
        valor_total: { rotulo: 'Total', grupo: 'AnyMarket', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
        situacao: { rotulo: 'Situação', grupo: 'Importação', tipo: 'situacao_am', padrao: true, dado: 'situacao', ordem: 'situacao' },
        pedido_sax: { rotulo: 'No MaestriaTech', grupo: 'SAX', tipo: 'pedido_sax', padrao: true, dado: 'pedido_id', ordem: 'pedido_id' },
        status_anymarket: { rotulo: 'Situação na AnyMarket', grupo: 'AnyMarket', tipo: 'texto', dado: 'status_anymarket_nome', ordem: 'status_anymarket' },
        anymarket_id: { rotulo: 'Código na AnyMarket', grupo: 'AnyMarket', tipo: 'numero', dado: 'anymarket_id', ordem: 'anymarket_id' },
        conta: { rotulo: 'Conta', grupo: 'AnyMarket', tipo: 'texto', dado: 'conta', ordem: 'conta' },
        fulfillment: { rotulo: 'Full', grupo: 'AnyMarket', tipo: 'sn', dado: 'fulfillment', ordem: 'fulfillment' },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_documento' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', dado: 'tentativas', ordem: 'tentativas' },
        pendencia: { rotulo: 'Pendência', grupo: 'Importação', tipo: 'texto', dado: 'pendencia' },
        avisos: { rotulo: 'Avisos', grupo: 'Importação', tipo: 'texto', dado: 'avisos' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'moeda', dado: 'pedido_total', ordem: 'total_sax' },
        retorno_status: { rotulo: 'Avisado à AnyMarket', grupo: 'Retorno', tipo: 'texto', dado: 'retorno_status_nome', ordem: 'retorno_status' },
        retorno_rastreio: { rotulo: 'Rastreio avisado', grupo: 'Retorno', tipo: 'texto', dado: 'retorno_rastreio' },
        data_cadastro: { rotulo: 'Lido em', grupo: 'Importação', tipo: 'datahora', dado: 'data_cadastro', ordem: 'data_cadastro' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'numero', dado: 'empresa', ordem: 'empresa' },
    };
}

const ATALHOS = [
    { nome: 'Com erro (não entraram no MaestriaTech)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['COM_ERRO'] }] } },
    { nome: 'Com pendência', definicao: { op: 'E', itens: [{ campo: 'com_pendencia', operador: 'sim' }] } },
    { nome: 'Pedidos Full', definicao: { op: 'E', itens: [{ campo: 'fulfillment', operador: 'sim' }] } },
    { nome: 'Orçamentos aguardando pagamento', definicao: { op: 'E', itens: [{ campo: 'situacao_sax', operador: 'em', valor: ['EA'] }] } },
    { nome: 'Cancelados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['CANCELADO'] }] } },
];

async function permitido() {
    return () => true;
}

async function montarCatalogo(req, { empresas = [], marketplaces = [] } = {}) {
    const opcoes = {
        situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
        situacao_sax: Object.entries(SITUACOES_SAX).map(([valor, texto]) => ({ valor, texto })),
        status_anymarket: Object.entries(NOMES_STATUS).map(([valor, texto]) => ({ valor, texto })),
        retorno_status: Object.entries(NOMES_STATUS).map(([valor, texto]) => ({ valor, texto })),
        marketplace: marketplaces.map((m) => ({ valor: m, texto: m })),
        empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.nome ? `${e.codigo} - ${e.nome}` : String(e.codigo) })),
    };
    const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
    return { campos: lista, atalhos: ATALHOS };
}

module.exports = { campos, colunas, permitido, montarCatalogo, ATALHOS, SQL, SITUACOES_SAX };
