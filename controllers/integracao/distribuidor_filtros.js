const { catalogoPublico } = require('../../utils/filtro_avancado');
const { SITUACOES } = require('../../services/integracao/distribuidor/pedidos');

/*
 * Filtro avançado e colunas da grid de Integrações > API Distribuidor > Pedidos importados
 * (controllers/integracao/distribuidor_pedidos.js). SQL sobre ${DB_PREFIX}_principal.pedido_distribuidor com o apelido "p",
 * o pedido do SAX em "o" (cad_orca) e o cliente do SAX em "c". Mantenha CAMPOS e COLUNAS alinhados.
 */

const SQL = {
    CLIENTE: "COALESCE(NULLIF(TRIM(c.NOME), ''), p.CLIENTE_NOME, '')",
    COM_PENDENCIA: "IF(IFNULL(p.PENDENCIA, '') <> '', 'S', 'N')",
    ALTERADO: "IF(p.SITUACAO = 'I' AND p.ASSINATURA <> p.ASSINATURA_LIDA, 'S', 'N')",
};

const SITUACOES_SAX = { EA: 'Orçamento em aberto', RE: 'Reprovado', AI: 'Pedido aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Faturado', BM: 'Baixado', CA: 'Cancelado' };

function campos() {
    return {
        situacao: { rotulo: 'Situação da importação', grupo: 'Importação', tipo: 'lista', valorTexto: true, sql: 'p.SITUACAO' },
        com_pendencia: { rotulo: 'Com aviso ou erro', grupo: 'Importação', tipo: 'sn', sql: SQL.COM_PENDENCIA },
        alterado: { rotulo: 'Alterado no distribuidor', grupo: 'Importação', tipo: 'sn', sql: SQL.ALTERADO },
        pendencia: { rotulo: 'Texto do aviso', grupo: 'Importação', tipo: 'texto', sql: 'p.PENDENCIA' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', sql: 'p.TENTATIVAS' },
        data_cadastro: { rotulo: 'Lido do distribuidor em', grupo: 'Importação', tipo: 'data', sql: 'p.DATA_CADASTRO' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'lista', sql: 'p.EMPRESA_ID' },
        numero: { rotulo: 'Número no distribuidor', grupo: 'Distribuidor', tipo: 'texto', sql: 'p.NUMERO' },
        data_pedido: { rotulo: 'Data do pedido no distribuidor', grupo: 'Distribuidor', tipo: 'data', sql: 'p.DATA_PEDIDO_DISTRIBUIDOR' },
        cancelado: { rotulo: 'Cancelado no distribuidor', grupo: 'Distribuidor', tipo: 'sn', sql: 'p.CANCELADO' },
        status: { rotulo: 'Status no distribuidor (código)', grupo: 'Distribuidor', tipo: 'texto', sql: 'p.STATUS_DISTRIBUIDOR' },
        integrador: { rotulo: 'Integrador', grupo: 'Distribuidor', tipo: 'texto', sql: 'p.INTEGRADOR_NOME' },
        integrador_documento: { rotulo: 'CNPJ do integrador', grupo: 'Distribuidor', tipo: 'texto', sql: 'p.INTEGRADOR_DOCUMENTO' },
        vendedor_email: { rotulo: 'E-mail do vendedor', grupo: 'Distribuidor', tipo: 'texto', sql: 'p.VENDEDOR_EMAIL' },
        forma_pagamento: { rotulo: 'Forma de pagamento (código)', grupo: 'Distribuidor', tipo: 'numero', sql: 'p.FORMA_PAGAMENTO' },
        valor_total: { rotulo: 'Total no distribuidor', grupo: 'Distribuidor', tipo: 'numero', sql: 'p.VALOR_TOTAL' },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', sql: SQL.CLIENTE },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', sql: 'p.CLIENTE_DOCUMENTO' },
        pedido_sax: { rotulo: 'Código do pedido no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'p.PEDIDO_ID' },
        situacao_sax: { rotulo: 'Situação no MaestriaTech', grupo: 'SAX', tipo: 'lista', valorTexto: true, sql: 'o.SITUACAO' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'o.TOTAL_GERAL' },
    };
}

function colunas() {
    return {
        data_pedido: { rotulo: 'Data', grupo: 'Distribuidor', tipo: 'datahora', padrao: true, dado: 'data_pedido', ordem: 'data_pedido' },
        numero: { rotulo: 'Pedido do distribuidor', grupo: 'Distribuidor', tipo: 'pedido_loja', fixa: true, padrao: true, dado: 'numero', ordem: 'numero' },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente_li', padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
        integrador: { rotulo: 'Integrador', grupo: 'Distribuidor', tipo: 'texto', padrao: true, dado: 'integrador_nome', ordem: 'integrador' },
        valor_total: { rotulo: 'Total', grupo: 'Distribuidor', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
        situacao: { rotulo: 'Situação', grupo: 'Importação', tipo: 'situacao_li', padrao: true, dado: 'situacao', ordem: 'situacao' },
        pedido_sax: { rotulo: 'No MaestriaTech', grupo: 'SAX', tipo: 'pedido_sax', padrao: true, dado: 'pedido_id', ordem: 'pedido_id' },
        status: { rotulo: 'Status no distribuidor', grupo: 'Distribuidor', tipo: 'texto', dado: 'status', ordem: 'status' },
        cancelado: { rotulo: 'Cancelado no distribuidor', grupo: 'Distribuidor', tipo: 'sn', dado: 'cancelado', ordem: 'cancelado' },
        alterado: { rotulo: 'Alterado no distribuidor', grupo: 'Importação', tipo: 'sn', dado: 'alterado' },
        vendedor_email: { rotulo: 'E-mail do vendedor', grupo: 'Distribuidor', tipo: 'texto', dado: 'vendedor_email', ordem: 'vendedor_email' },
        forma_pagamento: { rotulo: 'Forma de pagamento (código)', grupo: 'Distribuidor', tipo: 'numero', dado: 'forma_pagamento', ordem: 'forma_pagamento' },
        integrador_documento: { rotulo: 'CNPJ do integrador', grupo: 'Distribuidor', tipo: 'texto', dado: 'integrador_documento' },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_documento' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', dado: 'tentativas', ordem: 'tentativas' },
        pendencia: { rotulo: 'Aviso', grupo: 'Importação', tipo: 'texto', dado: 'pendencia' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'moeda', dado: 'pedido_total', ordem: 'total_sax' },
        data_cadastro: { rotulo: 'Lido em', grupo: 'Importação', tipo: 'datahora', dado: 'data_cadastro', ordem: 'data_cadastro' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'numero', dado: 'empresa', ordem: 'empresa' },
    };
}

const ATALHOS = [
    { nome: 'Com erro (não entraram no MaestriaTech)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }] } },
    { nome: 'Alterados no distribuidor', definicao: { op: 'E', itens: [{ campo: 'alterado', operador: 'sim' }] } },
    { nome: 'Cancelados no distribuidor', definicao: { op: 'E', itens: [{ campo: 'cancelado', operador: 'sim' }] } },
    { nome: 'Descartados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['G'] }] } },
];

async function permitido() {
    return () => true;
}

async function montarCatalogo(req, { empresas = [] } = {}) {
    const opcoes = {
        situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
        situacao_sax: Object.entries(SITUACOES_SAX).map(([valor, texto]) => ({ valor, texto })),
        empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.nome ? `${e.codigo} - ${e.nome}` : String(e.codigo) })),
    };
    const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
    return { campos: lista, atalhos: ATALHOS };
}

module.exports = { campos, colunas, permitido, montarCatalogo, ATALHOS, SQL, SITUACOES_SAX };
