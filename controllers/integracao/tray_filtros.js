const { catalogoPublico } = require('../../utils/filtro_avancado');
const { SITUACOES } = require('../../services/integracao/tray/pedidos');

/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Integrações > Tray > Pedidos importados
 * (controllers/integracao/tray_pedidos.js). SQL sobre ${DB_PREFIX}_principal.pedido_tray com o apelido "p",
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
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', sql: 'p.TENTATIVAS' },
        data_cadastro: { rotulo: 'Lido da loja em', grupo: 'Importação', tipo: 'data', sql: 'p.DATA_CADASTRO' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'lista', sql: 'p.EMPRESA_ID' },
        numero_loja: { rotulo: 'Número do pedido na loja', grupo: 'Loja', tipo: 'texto', sql: 'p.NUMERO' },
        data_pedido: { rotulo: 'Data do pedido na loja', grupo: 'Loja', tipo: 'data', sql: 'p.DATA_PEDIDO_LOJA' },
        status_loja: { rotulo: 'Status na loja', grupo: 'Loja', tipo: 'texto', sql: 'p.STATUS_LOJA' },
        canal_venda: { rotulo: 'Canal de venda', grupo: 'Loja', tipo: 'texto', sql: 'p.CANAL_VENDA' },
        forma_pagamento: { rotulo: 'Forma de pagamento', grupo: 'Loja', tipo: 'texto', sql: 'p.FORMA_PAGAMENTO' },
        numero_marketplace: { rotulo: 'Número no marketplace', grupo: 'Loja', tipo: 'texto', sql: 'p.NUMERO_MARKETPLACE' },
        valor_total: { rotulo: 'Total na loja', grupo: 'Loja', tipo: 'numero', sql: 'p.VALOR_TOTAL' },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', sql: SQL.CLIENTE },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', sql: 'p.CLIENTE_DOCUMENTO' },
        pedido_sax: { rotulo: 'Código do pedido no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'p.PEDIDO_ID' },
        situacao_sax: { rotulo: 'Situação no MaestriaTech', grupo: 'SAX', tipo: 'lista', valorTexto: true, sql: 'o.SITUACAO' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'o.TOTAL_GERAL' },
        compra: { rotulo: 'Pedido de compra automático', grupo: 'SAX', tipo: 'lista', valorTexto: true, sql: 'p.COMPRA_SITUACAO' },
    };
}

function colunas() {
    return {
        data_pedido: { rotulo: 'Data', grupo: 'Loja', tipo: 'datahora', padrao: true, dado: 'data_pedido', ordem: 'data_pedido' },
        pedido_loja: { rotulo: 'Pedido da loja', grupo: 'Loja', tipo: 'pedido_loja', fixa: true, padrao: true, dado: 'numero', ordem: 'numero' },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente_li', padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
        valor_total: { rotulo: 'Total', grupo: 'Loja', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
        situacao: { rotulo: 'Situação', grupo: 'Importação', tipo: 'situacao_li', padrao: true, dado: 'situacao', ordem: 'situacao' },
        pedido_sax: { rotulo: 'No MaestriaTech', grupo: 'SAX', tipo: 'pedido_sax', padrao: true, dado: 'pedido_id', ordem: 'pedido_id' },
        canal_venda: { rotulo: 'Canal de venda', grupo: 'Loja', tipo: 'texto', padrao: true, dado: 'canal_venda', ordem: 'canal_venda' },
        status_loja: { rotulo: 'Status na loja', grupo: 'Loja', tipo: 'texto', dado: 'status_loja', ordem: 'status_loja' },
        forma_pagamento: { rotulo: 'Forma de pagamento', grupo: 'Loja', tipo: 'texto', dado: 'forma_pagamento', ordem: 'forma_pagamento' },
        numero_marketplace: { rotulo: 'Número no marketplace', grupo: 'Loja', tipo: 'texto', dado: 'numero_marketplace', ordem: 'numero_marketplace' },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_documento' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', dado: 'tentativas', ordem: 'tentativas' },
        pendencia: { rotulo: 'Pendência', grupo: 'Importação', tipo: 'texto', dado: 'pendencia' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'moeda', dado: 'pedido_total', ordem: 'total_sax' },
        compra: { rotulo: 'Pedido de compra', grupo: 'SAX', tipo: 'texto', dado: 'compra_situacao_nome', ordem: 'compra' },
        retorno: { rotulo: 'Aviso à loja', grupo: 'SAX', tipo: 'texto', dado: 'retorno_nome' },
        data_cadastro: { rotulo: 'Lido em', grupo: 'Importação', tipo: 'datahora', dado: 'data_cadastro', ordem: 'data_cadastro' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'numero', dado: 'empresa', ordem: 'empresa' },
    };
}

const ATALHOS = [
    { nome: 'Com erro (não entraram no MaestriaTech)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }] } },
    { nome: 'Com pendência', definicao: { op: 'E', itens: [{ campo: 'com_pendencia', operador: 'sim' }] } },
    { nome: 'Orçamentos aguardando pagamento', definicao: { op: 'E', itens: [{ campo: 'situacao_sax', operador: 'em', valor: ['EA'] }] } },
    { nome: 'Pedido de compra com erro', definicao: { op: 'E', itens: [{ campo: 'compra', operador: 'em', valor: ['ERRO'] }] } },
    { nome: 'Descartados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['G'] }] } },
];

async function permitido() {
    return () => true;
}

async function montarCatalogo(req, { empresas = [] } = {}) {
    const opcoes = {
        situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
        situacao_sax: Object.entries(SITUACOES_SAX).map(([valor, texto]) => ({ valor, texto })),
        compra: [['PENDENTE', 'Aguardando a geração'], ['GERADA', 'Gerado'], ['SEM_COMPRA', 'Sem itens de compra automática'], ['ERRO', 'Com erro']].map(([valor, texto]) => ({ valor, texto })),
        empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.nome ? `${e.codigo} - ${e.nome}` : String(e.codigo) })),
    };
    const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
    return { campos: lista, atalhos: ATALHOS };
}

module.exports = { campos, colunas, permitido, montarCatalogo, ATALHOS, SQL, SITUACOES_SAX };
