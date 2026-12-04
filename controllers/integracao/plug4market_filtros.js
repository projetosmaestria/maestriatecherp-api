const { catalogoPublico } = require('../../utils/filtro_avancado');
const { SITUACOES, SITUACOES_MARKETPLACE } = require('../../services/integracao/plug4market/pedidos');

/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Integrações > Xkey Marketplace > Pedidos
 * (controllers/integracao/plug4market_pedidos.js). SQL sobre ${DB_PREFIX}_principal.pedido_plug4market com o apelido "p",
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
        data_cadastro: { rotulo: 'Lido do marketplace em', grupo: 'Importação', tipo: 'data', sql: 'p.DATA_CADASTRO' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'lista', sql: 'p.EMPRESA_ID' },
        numero: { rotulo: 'Número do pedido no marketplace', grupo: 'Marketplace', tipo: 'texto', sql: 'p.NUMERO_PEDIDO' },
        pedido_canal: { rotulo: 'Número do pedido no canal', grupo: 'Marketplace', tipo: 'texto', sql: 'p.PEDIDO_CANAL' },
        canal: { rotulo: 'Canal de venda', grupo: 'Marketplace', tipo: 'lista', sql: 'p.CANAL_VENDA_ID' },
        data_pedido: { rotulo: 'Data do pedido', grupo: 'Marketplace', tipo: 'data', sql: 'p.DATA_PEDIDO_PLUG4MARKET' },
        status_marketplace: { rotulo: 'Situação no marketplace', grupo: 'Marketplace', tipo: 'lista', valorTexto: true, sql: 'p.STATUS_PLUG4MARKET' },
        valor_total: { rotulo: 'Total no marketplace', grupo: 'Marketplace', tipo: 'numero', sql: 'p.VALOR_TOTAL' },
        confirmado: { rotulo: 'Importação confirmada no marketplace', grupo: 'Marketplace', tipo: 'sn', sql: "IF(p.RETORNO_CONFIRMADO IS NULL, 'N', 'S')" },
        nota_avisada: { rotulo: 'Nota enviada ao marketplace', grupo: 'Marketplace', tipo: 'sn', sql: "IF(IFNULL(p.RETORNO_NOTA_ID, 0) > 0, 'S', 'N')" },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', sql: SQL.CLIENTE },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', sql: 'p.CLIENTE_DOCUMENTO' },
        pedido_sax: { rotulo: 'Código do pedido no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'p.PEDIDO_ID' },
        situacao_sax: { rotulo: 'Situação no MaestriaTech', grupo: 'SAX', tipo: 'lista', valorTexto: true, sql: 'o.SITUACAO' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'numero', sql: 'o.TOTAL_GERAL' },
    };
}

function colunas() {
    return {
        data_pedido: { rotulo: 'Data', grupo: 'Marketplace', tipo: 'datahora', padrao: true, dado: 'data_pedido', ordem: 'data_pedido' },
        pedido_mkt: { rotulo: 'Pedido', grupo: 'Marketplace', tipo: 'pedido_mkt', fixa: true, padrao: true, dado: 'numero', ordem: 'numero' },
        canal: { rotulo: 'Canal', grupo: 'Marketplace', tipo: 'texto', padrao: true, dado: 'canal_nome', ordem: 'canal' },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente_mkt', padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
        valor_total: { rotulo: 'Total', grupo: 'Marketplace', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
        situacao: { rotulo: 'Situação', grupo: 'Importação', tipo: 'situacao_mkt', padrao: true, dado: 'situacao', ordem: 'situacao' },
        pedido_sax: { rotulo: 'No MaestriaTech', grupo: 'SAX', tipo: 'pedido_sax', padrao: true, dado: 'pedido_id', ordem: 'pedido_id' },
        status_marketplace: { rotulo: 'Situação no marketplace', grupo: 'Marketplace', tipo: 'texto', dado: 'status_marketplace_nome', ordem: 'status_marketplace' },
        pedido_canal: { rotulo: 'Pedido no canal', grupo: 'Marketplace', tipo: 'texto', dado: 'pedido_canal', ordem: 'pedido_canal' },
        documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_documento' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Importação', tipo: 'numero', dado: 'tentativas', ordem: 'tentativas' },
        pendencia: { rotulo: 'Pendência', grupo: 'Importação', tipo: 'texto', dado: 'pendencia' },
        confirmado: { rotulo: 'Confirmado no marketplace', grupo: 'Marketplace', tipo: 'sn', dado: 'confirmado' },
        nota_avisada: { rotulo: 'Nota enviada', grupo: 'Marketplace', tipo: 'sn', dado: 'nota_avisada' },
        total_sax: { rotulo: 'Total no MaestriaTech', grupo: 'SAX', tipo: 'moeda', dado: 'pedido_total', ordem: 'total_sax' },
        data_cadastro: { rotulo: 'Lido em', grupo: 'Importação', tipo: 'datahora', dado: 'data_cadastro', ordem: 'data_cadastro' },
        empresa: { rotulo: 'Empresa', grupo: 'Importação', tipo: 'numero', dado: 'empresa', ordem: 'empresa' },
    };
}

const ATALHOS = [
    { nome: 'Com erro (não entraram no MaestriaTech)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }] } },
    { nome: 'Com pendência', definicao: { op: 'E', itens: [{ campo: 'com_pendencia', operador: 'sim' }] } },
    { nome: 'Orçamentos em aberto no MaestriaTech', definicao: { op: 'E', itens: [{ campo: 'situacao_sax', operador: 'em', valor: ['EA'] }] } },
    { nome: 'Sem a nota enviada', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['I'] }, { campo: 'nota_avisada', operador: 'nao' }] } },
    { nome: 'Cancelados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['C'] }] } },
];

async function permitido() {
    return () => true;
}

async function montarCatalogo(req, { empresas = [], canais = [] } = {}) {
    const opcoes = {
        situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
        status_marketplace: Object.entries(SITUACOES_MARKETPLACE).map(([valor, texto]) => ({ valor, texto })),
        canal: canais.map((c) => ({ valor: c.codigo, texto: c.nome ? `${c.codigo} - ${c.nome}` : String(c.codigo) })),
        situacao_sax: Object.entries(SITUACOES_SAX).map(([valor, texto]) => ({ valor, texto })),
        empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.nome ? `${e.codigo} - ${e.nome}` : String(e.codigo) })),
    };
    const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
    return { campos: lista, atalhos: ATALHOS };
}

module.exports = { campos, colunas, permitido, montarCatalogo, ATALHOS, SQL, SITUACOES_SAX };
