const { catalogoPublico } = require('../../utils/filtro_avancado');
const { SITUACOES } = require('../../services/integracao/demander/pedidos');
const { SITUACOES_FATURAMENTO } = require('../../services/integracao/demander/faturamento');

/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Integrações > Demander > Pedidos da Demander
 * (controllers/integracao/demander_pedidos.js). SQL sobre ${DB_PREFIX}_principal.pedido_demander com o apelido "p",
 * o pedido do SAX em "o" (cad_orca), o cliente do SAX em "c", o vendedor em "v" e a nota do faturamento automático em "nf"
 * (cad_nf). Mantenha CAMPOS e COLUNAS alinhados.
 */

const SQL = {
    CLIENTE: "COALESCE(NULLIF(TRIM(c.APELIDO), ''), NULLIF(TRIM(c.NOME), ''), p.CLIENTE_NOME, '')",
    VENDEDOR: "COALESCE(NULLIF(TRIM(v.APELIDO), ''), NULLIF(TRIM(v.NOME), ''), CAST(p.VENDEDOR_ID AS CHAR), '')",
    COM_PENDENCIA: "IF(IFNULL(p.PENDENCIA, '') <> '', 'S', 'N')",
    FATURAMENTO: "IFNULL(p.FATURAMENTO, 'NAO_FATURADO')",
};

const SITUACOES_SAX = { EA: 'Orçamento em aberto', RE: 'Reprovado', AI: 'Pedido aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Faturado', BM: 'Baixado', CA: 'Cancelado' };
const FATURAMENTOS = { NAO_FATURADO: 'Não faturado pela integração', ...SITUACOES_FATURAMENTO };
const ORIGENS = { LEITURA: 'Leitura da Demander', PRONTA_ENTREGA: 'Enviado pela Demander (pronta entrega)' };

function campos() {
    return {
        situacao: { rotulo: 'Situação da importação', grupo: 'Importação', tipo: 'lista', valorTexto: true, sql: 'p.SITUACAO' },
        com_pendencia: { rotulo: 'Com pendência', grupo: 'Importação', tipo: 'sn', sql: SQL.COM_PENDENCIA },
        pendencia: { rotulo: 'Texto da pendência', grupo: 'Importação', tipo: 'texto', sql: 'p.PENDENCIA' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', sql: 'p.TENTATIVAS' },
        origem: { rotulo: 'Origem', grupo: 'Importação', tipo: 'lista', valorTexto: true, sql: 'p.ORIGEM' },
        data_cadastro: { rotulo: 'Recebido da Demander em', grupo: 'Importação', tipo: 'data', sql: 'p.DATA_CADASTRO' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'lista', sql: 'p.EMPRESA_ID' },
        numero: { rotulo: 'Número do pedido na Demander', grupo: 'Demander', tipo: 'texto', sql: 'p.NUMERO' },
        identificador: { rotulo: 'Identificador na Demander', grupo: 'Demander', tipo: 'texto', sql: 'p.IDENTIFICADOR' },
        data_pedido: { rotulo: 'Data do pedido na Demander', grupo: 'Demander', tipo: 'data', sql: 'p.DATA_PEDIDO_DEMANDER' },
        status_demander: { rotulo: 'Status na Demander (código)', grupo: 'Demander', tipo: 'numero', sql: 'p.STATUS_DEMANDER' },
        cancelado_demander: { rotulo: 'Cancelado na Demander', grupo: 'Demander', tipo: 'sn', sql: 'p.CANCELADO_DEMANDER' },
        valor_total: { rotulo: 'Total na Demander', grupo: 'Demander', tipo: 'numero', sql: 'p.VALOR_TOTAL' },
        vendedor: { rotulo: 'Vendedor', grupo: 'Demander', tipo: 'texto', sql: SQL.VENDEDOR },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', sql: SQL.CLIENTE },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', sql: 'p.CLIENTE_DOCUMENTO' },
        pedido_sax: { rotulo: 'Código do pedido no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'p.PEDIDO_ID' },
        situacao_sax: { rotulo: 'Situação no MaestriaTech', grupo: 'SAX', tipo: 'lista', valorTexto: true, sql: 'o.SITUACAO' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'o.TOTAL_GERAL' },
        faturamento: { rotulo: 'Faturamento automático', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: SQL.FATURAMENTO },
        nota_numero: { rotulo: 'Número da nota fiscal', grupo: 'Faturamento', tipo: 'numero', sql: 'nf.NUMERO_NF' },
        data_faturamento: { rotulo: 'Faturado (ou tentado) em', grupo: 'Faturamento', tipo: 'data', sql: 'p.DATA_FATURAMENTO' },
        faturamento_mensagem: { rotulo: 'Mensagem do faturamento', grupo: 'Faturamento', tipo: 'texto', sql: 'p.FATURAMENTO_MENSAGEM' },
    };
}

function colunas() {
    return {
        data_pedido: { rotulo: 'Data', grupo: 'Demander', tipo: 'datahora', padrao: true, dado: 'data_pedido', ordem: 'data_pedido' },
        pedido_demander: { rotulo: 'Pedido da Demander', grupo: 'Demander', tipo: 'pedido_demander', fixa: true, padrao: true, dado: 'numero', ordem: 'numero' },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente_demander', padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
        vendedor: { rotulo: 'Vendedor', grupo: 'Demander', tipo: 'texto', padrao: true, dado: 'vendedor_nome', ordem: 'vendedor' },
        valor_total: { rotulo: 'Total', grupo: 'Demander', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
        situacao: { rotulo: 'Situação', grupo: 'Importação', tipo: 'situacao_demander', padrao: true, dado: 'situacao', ordem: 'situacao' },
        pedido_sax: { rotulo: 'No MaestriaTech', grupo: 'SAX', tipo: 'pedido_sax', padrao: true, dado: 'pedido_id', ordem: 'pedido_id' },
        status_demander: { rotulo: 'Status na Demander', grupo: 'Demander', tipo: 'numero', dado: 'status_demander', ordem: 'status_demander' },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_documento' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', dado: 'tentativas', ordem: 'tentativas' },
        pendencia: { rotulo: 'Pendência', grupo: 'Importação', tipo: 'texto', dado: 'pendencia' },
        origem: { rotulo: 'Origem', grupo: 'Importação', tipo: 'texto', dado: 'origem_nome', ordem: 'origem' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'moeda', dado: 'pedido_total', ordem: 'total_sax' },
        data_cadastro: { rotulo: 'Recebido em', grupo: 'Importação', tipo: 'datahora', dado: 'data_cadastro', ordem: 'data_cadastro' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'numero', dado: 'empresa', ordem: 'empresa' },
        faturamento: { rotulo: 'Faturamento', grupo: 'Faturamento', tipo: 'faturamento_demander', padrao: true, dado: 'faturamento', ordem: 'faturamento' },
        data_faturamento: { rotulo: 'Faturado em', grupo: 'Faturamento', tipo: 'datahora', dado: 'data_faturamento', ordem: 'data_faturamento' },
    };
}

const ATALHOS = [
    { nome: 'Com erro (não entraram no MaestriaTech)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['COM_ERRO'] }] } },
    { nome: 'Com pendência', definicao: { op: 'E', itens: [{ campo: 'com_pendencia', operador: 'sim' }] } },
    { nome: 'Orçamentos em aberto no MaestriaTech', definicao: { op: 'E', itens: [{ campo: 'situacao_sax', operador: 'em', valor: ['EA'] }] } },
    { nome: 'Cancelados na Demander', definicao: { op: 'E', itens: [{ campo: 'cancelado_demander', operador: 'sim' }] } },
    { nome: 'Com erro no faturamento automático', definicao: { op: 'E', itens: [{ campo: 'faturamento', operador: 'em', valor: ['ERRO_FATURAMENTO', 'ERRO_TRANSMISSAO'] }] } },
    { nome: 'Enviados pela Demander (pronta entrega)', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['PRONTA_ENTREGA'] }] } },
];

async function permitido() {
    return () => true;
}

async function montarCatalogo(req, { empresas = [] } = {}) {
    const opcoes = {
        situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
        situacao_sax: Object.entries(SITUACOES_SAX).map(([valor, texto]) => ({ valor, texto })),
        origem: Object.entries(ORIGENS).map(([valor, texto]) => ({ valor, texto })),
        faturamento: Object.entries(FATURAMENTOS).map(([valor, texto]) => ({ valor, texto })),
        empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.nome ? `${e.codigo} - ${e.nome}` : String(e.codigo) })),
    };
    const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
    return { campos: lista, atalhos: ATALHOS };
}

module.exports = { campos, colunas, permitido, montarCatalogo, ATALHOS, SQL, SITUACOES_SAX, ORIGENS, FATURAMENTOS };
