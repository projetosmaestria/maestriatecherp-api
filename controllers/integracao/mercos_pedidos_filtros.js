const { catalogoPublico } = require('../../utils/filtro_avancado');
const { SITUACOES, STATUS_MERCOS } = require('../../services/integracao/mercos/pedidos');

/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Integrações > Mercos > Pedidos da Mercos
 * (controllers/integracao/mercos_pedidos.js). SQL sobre ${DB_PREFIX}_principal.pedido_mercos_importacao com o apelido "p",
 * o pedido de venda do SAX em "o" (cad_orca), o pedido de compra em "pc" (cad_comp) e o cliente do SAX em "c".
 * Mantenha CAMPOS e COLUNAS alinhados.
 */

const SQL = {
    CLIENTE: "COALESCE(NULLIF(TRIM(c.APELIDO), ''), NULLIF(TRIM(c.NOME), ''), p.CLIENTE_NOME, '')",
    COM_PENDENCIA: "IF(IFNULL(p.PENDENCIA, '') <> '', 'S', 'N')",
    DESTINO: "IF(IFNULL(p.PEDIDO_COMPRA_ID, 0) > 0, 'COMPRA', IF(IFNULL(p.PEDIDO_ID, 0) > 0, 'VENDA', ''))",
};

const SITUACOES_SAX = { EA: 'Orçamento em aberto', RE: 'Reprovado', AI: 'Pedido aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Faturado', BM: 'Baixado', CA: 'Cancelado' };
const DESTINOS = { VENDA: 'Pedido de venda', COMPRA: 'Pedido de compra' };

function campos() {
    return {
        situacao: { rotulo: 'Situação da importação', grupo: 'Importação', tipo: 'lista', valorTexto: true, sql: 'p.SITUACAO' },
        com_pendencia: { rotulo: 'Com pendência', grupo: 'Importação', tipo: 'sn', sql: SQL.COM_PENDENCIA },
        pendencia: { rotulo: 'Texto da pendência', grupo: 'Importação', tipo: 'texto', sql: 'p.PENDENCIA' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', sql: 'p.TENTATIVAS' },
        data_cadastro: { rotulo: 'Lido da Mercos em', grupo: 'Importação', tipo: 'data', sql: 'p.DATA_CADASTRO' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'lista', sql: 'p.EMPRESA_ID' },
        destino: { rotulo: 'Entrou como', grupo: 'Importação', tipo: 'lista', valorTexto: true, sql: SQL.DESTINO },
        numero_mercos: { rotulo: 'Número do pedido na Mercos', grupo: 'Mercos', tipo: 'texto', sql: 'p.NUMERO' },
        id_mercos: { rotulo: 'Código do pedido na Mercos', grupo: 'Mercos', tipo: 'numero', sql: 'p.MERCOS_ID' },
        status_mercos: { rotulo: 'Situação na Mercos', grupo: 'Mercos', tipo: 'lista', valorTexto: true, sql: 'p.STATUS_MERCOS' },
        data_emissao: { rotulo: 'Emissão na Mercos', grupo: 'Mercos', tipo: 'data', sql: 'p.DATA_EMISSAO' },
        data_alteracao: { rotulo: 'Alterado na Mercos em', grupo: 'Mercos', tipo: 'data', sql: 'p.DATA_ALTERACAO_MERCOS' },
        valor_total: { rotulo: 'Total na Mercos', grupo: 'Mercos', tipo: 'numero', sql: 'p.VALOR_TOTAL' },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', sql: SQL.CLIENTE },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', sql: 'p.CLIENTE_DOCUMENTO' },
        cliente_mercos: { rotulo: 'Código do cliente na Mercos', grupo: 'Cliente', tipo: 'numero', sql: 'p.CLIENTE_MERCOS_ID' },
        pedido_sax: { rotulo: 'Código do pedido de venda no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'p.PEDIDO_ID' },
        pedido_compra: { rotulo: 'Código do pedido de compra no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'p.PEDIDO_COMPRA_ID' },
        situacao_sax: { rotulo: 'Situação no MaestriaTech', grupo: 'SAX', tipo: 'lista', valorTexto: true, sql: 'COALESCE(o.SITUACAO, pc.SITUACAO)' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'COALESCE(o.TOTAL_GERAL, pc.TOTAL_GERAL)' },
    };
}

function colunas() {
    return {
        data_emissao: { rotulo: 'Emissão', grupo: 'Mercos', tipo: 'data', padrao: true, dado: 'data_emissao', ordem: 'data_emissao' },
        pedido_mercos: { rotulo: 'Pedido da Mercos', grupo: 'Mercos', tipo: 'pedido_mercos', fixa: true, padrao: true, dado: 'numero', ordem: 'numero' },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente_mercos', padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
        valor_total: { rotulo: 'Total', grupo: 'Mercos', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
        situacao: { rotulo: 'Situação', grupo: 'Importação', tipo: 'situacao_mercos', padrao: true, dado: 'situacao', ordem: 'situacao' },
        pedido_sax: { rotulo: 'No MaestriaTech', grupo: 'SAX', tipo: 'pedido_sax_mercos', padrao: true, dado: 'pedido_id', ordem: 'pedido_id' },
        status_mercos: { rotulo: 'Situação na Mercos', grupo: 'Mercos', tipo: 'texto', dado: 'status_mercos_nome', ordem: 'status_mercos' },
        data_alteracao: { rotulo: 'Alterado na Mercos', grupo: 'Mercos', tipo: 'datahora', dado: 'data_alteracao', ordem: 'data_alteracao' },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_documento' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', dado: 'tentativas', ordem: 'tentativas' },
        pendencia: { rotulo: 'Pendência', grupo: 'Importação', tipo: 'texto', dado: 'pendencia' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'moeda', dado: 'pedido_total', ordem: 'total_sax' },
        data_cadastro: { rotulo: 'Lido em', grupo: 'Importação', tipo: 'datahora', dado: 'data_cadastro', ordem: 'data_cadastro' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'numero', dado: 'empresa', ordem: 'empresa' },
    };
}

const ATALHOS = [
    { nome: 'Não importados (pendência ou erro)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['COM_ERRO'] }] } },
    { nome: 'Com pendência', definicao: { op: 'E', itens: [{ campo: 'com_pendencia', operador: 'sim' }] } },
    { nome: 'Orçamentos em aberto no MaestriaTech', definicao: { op: 'E', itens: [{ campo: 'situacao_sax', operador: 'em', valor: ['EA'] }] } },
    { nome: 'Pedidos de compra', definicao: { op: 'E', itens: [{ campo: 'destino', operador: 'em', valor: ['COMPRA'] }] } },
    { nome: 'Cancelados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['CANCELADO'] }] } },
];

async function permitido() {
    return () => true;
}

async function montarCatalogo(req, { empresas = [] } = {}) {
    const opcoes = {
        situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
        status_mercos: Object.entries(STATUS_MERCOS).map(([valor, texto]) => ({ valor, texto })),
        situacao_sax: Object.entries(SITUACOES_SAX).map(([valor, texto]) => ({ valor, texto })),
        destino: Object.entries(DESTINOS).map(([valor, texto]) => ({ valor, texto })),
        empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.nome ? `${e.codigo} - ${e.nome}` : String(e.codigo) })),
    };
    const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
    return { campos: lista, atalhos: ATALHOS };
}

module.exports = { campos, colunas, permitido, montarCatalogo, ATALHOS, SQL, SITUACOES_SAX, DESTINOS };
