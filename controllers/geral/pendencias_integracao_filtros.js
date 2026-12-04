const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Pendências de integração
 * (controllers/geral/pendencias_integracao.js, SQL sobre ${DB_PREFIX}_principal.pendencias_integracao com o apelido "p",
 * o título a receber em "cr" e o cliente em "cl"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos na listagem.
 *
 * CONTEUDO_JSON (só da web) é texto gravado com JSON.stringify, sem espaços: a origem sai do trecho "origem":"SAXWEB"
 * (o MySQL 5.6 não tem funções de JSON).
 */

const SQL = {
    SITUACAO: "IF(IFNULL(p.RESULTADO, '') <> '', 'erro', 'aguardando')",
    // SAX Web: marcadas pela web (ProJuris) ou de integração que só a web envia (XKEYchat)
    ORIGEM: "IF(p.API = 'MaestriaTech Chat' OR IFNULL(p.CONTEUDO_JSON, '') LIKE '%\"origem\":\"MaestriaTech\"%', 'MaestriaTech', 'DESKTOP')",
    CLIENTE: "IFNULL(NULLIF(TRIM(cl.APELIDO), ''), cl.NOME)",
    RECEBIDO: "IF(IFNULL(cr.VALOR_PAGO, 0) > 0, 'S', 'N')",
};

const NOMES_SITUACAO = { erro: 'Com erro', aguardando: 'Aguardando envio' };
const NOMES_ORIGEM = { SAXWEB: 'MaestriaTech', DESKTOP: 'MaestriaTech desktop' };

/** Campos do filtro avançado. */
function campos() {
    return {
        integracao: { rotulo: 'Integração', grupo: 'Pendência', tipo: 'lista', valorTexto: true, sql: 'p.API' },
        objeto: { rotulo: 'Tipo de registro', grupo: 'Pendência', tipo: 'lista', valorTexto: true, sql: 'p.OBJETO' },
        codigo_registro: { rotulo: 'Código do registro', grupo: 'Pendência', tipo: 'numero', sql: 'p.ID_OBJETO', ajuda: 'Ex.: o código do título a receber.' },
        empresa: { rotulo: 'Empresa', grupo: 'Pendência', tipo: 'lista', sql: 'p.EMPRESA_ID' },
        situacao: { rotulo: 'Situação', grupo: 'Envio', tipo: 'lista', valorTexto: true, sql: SQL.SITUACAO },
        mensagem: { rotulo: 'Mensagem do último envio', grupo: 'Envio', tipo: 'texto', sql: 'p.RESULTADO' },
        origem: { rotulo: 'Origem', grupo: 'Envio', tipo: 'lista', valorTexto: true, sql: SQL.ORIGEM, ajuda: 'Onde a pendência foi criada: MaestriaTech ou MaestriaTech desktop.' },
        data_cadastro: { rotulo: 'Pendente desde', grupo: 'Envio', tipo: 'data', sql: 'p.DATA_CADASTRO' },
        data_integracao: { rotulo: 'Última tentativa', grupo: 'Envio', tipo: 'data', sql: "NULLIF(p.DATA_INTEGRACAO, '0000-00-00 00:00:00')" },
        documento: { rotulo: 'Documento do título', grupo: 'Título a receber', tipo: 'texto', sql: 'TRIM(cr.DOCUMENTO)' },
        cliente: { rotulo: 'Cliente', grupo: 'Título a receber', tipo: 'texto', sql: SQL.CLIENTE },
        valor: { rotulo: 'Valor do título', grupo: 'Título a receber', tipo: 'numero', sql: 'cr.VALOR' },
        vencimento: { rotulo: 'Vencimento', grupo: 'Título a receber', tipo: 'data', sql: 'cr.VENCIMENTO' },
        recebido: { rotulo: 'Título recebido', grupo: 'Título a receber', tipo: 'sn', sql: SQL.RECEBIDO },
    };
}

/*
 * Colunas da grid (todas já vêm na listagem). Tipos próprios da tela (desenhados no front e na exportação):
 * integracao (nome com a origem), registro (título com cliente e valor), empresa, datahora, situacao_pendencia e mensagem.
 */
function colunas() {
    return {
        integracao: { rotulo: 'Integração', grupo: 'Pendência', tipo: 'integracao', padrao: true, dado: 'api_nome', ordem: 'api' },
        registro: { rotulo: 'Registro', grupo: 'Pendência', tipo: 'registro', fixa: true, padrao: true, dado: 'id_objeto', ordem: 'id_objeto' },
        empresa: { rotulo: 'Empresa', grupo: 'Pendência', tipo: 'empresa', padrao: true, dado: 'empresa', ordem: 'empresa' },
        data_cadastro: { rotulo: 'Desde', grupo: 'Envio', tipo: 'datahora', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
        situacao: { rotulo: 'Situação', grupo: 'Envio', tipo: 'situacao_pendencia', padrao: true, dado: 'situacao', ordem: 'situacao' },
        data_integracao: { rotulo: 'Última tentativa', grupo: 'Envio', tipo: 'datahora', padrao: true, dado: 'data_integracao', ordem: 'data_integracao' },
        mensagem: { rotulo: 'Mensagem', grupo: 'Envio', tipo: 'mensagem', padrao: true, dado: 'resultado' },
        codigo: { rotulo: 'Cód. da pendência', grupo: 'Pendência', tipo: 'numero', dado: 'id', ordem: 'id' },
        objeto: { rotulo: 'Tipo de registro', grupo: 'Pendência', tipo: 'texto', dado: 'objeto_nome', ordem: 'objeto' },
        empresa_nome: { rotulo: 'Nome da empresa', grupo: 'Pendência', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Envio', tipo: 'numero', dado: 'tentativas' },
        origem: { rotulo: 'Origem', grupo: 'Envio', tipo: 'texto', dado: 'origem', ordem: 'origem' },
        documento: { rotulo: 'Documento', grupo: 'Título a receber', tipo: 'texto', dado: 'documento', ordem: 'documento' },
        cliente: { rotulo: 'Cliente', grupo: 'Título a receber', tipo: 'texto', dado: 'cliente_nome', ordem: 'cliente' },
        valor: { rotulo: 'Valor', grupo: 'Título a receber', tipo: 'moeda', dado: 'valor', ordem: 'valor' },
        vencimento: { rotulo: 'Vencimento', grupo: 'Título a receber', tipo: 'data', dado: 'vencimento', ordem: 'vencimento' },
    };
}

// Filtros prontos
const ATALHOS = [
    { nome: 'Do ProJuris com erro', definicao: { op: 'E', itens: [{ campo: 'integracao', operador: 'em', valor: ['PROJURIS'] }, { campo: 'situacao', operador: 'em', valor: ['erro'] }] } },
    { nome: 'Pendentes há mais de 7 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'mais_de_dias', valor: 7 }] } },
    { nome: 'Títulos já recebidos', definicao: { op: 'E', itens: [{ campo: 'objeto', operador: 'em', valor: ['CONTA_RECEBER'] }, { campo: 'recebido', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela (a consulta já confere 433.108, 433.112 ou 1014.01). */
async function permitido() {
    return () => true;
}

/**
 * Catálogo para a tela (GET /pendencias_integracao/filtros), com as opções das listas:
 * { integracoes: [{ codigo, nome }], objetos: [{ codigo, nome }], empresas: [{ codigo, nome }] }.
 */
async function montarCatalogo(req, { integracoes = [], objetos = [], empresas = [] } = {}) {
    const opcoes = {
        integracao: integracoes.map((a) => ({ valor: a.codigo, texto: a.nome })),
        objeto: objetos.map((o) => ({ valor: o.codigo, texto: o.nome })),
        empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.nome ? `${e.codigo} - ${e.nome}` : String(e.codigo) })),
        situacao: Object.entries(NOMES_SITUACAO).map(([valor, texto]) => ({ valor, texto })),
        origem: Object.entries(NOMES_ORIGEM).map(([valor, texto]) => ({ valor, texto })),
    };
    const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
    return { campos: lista, atalhos: ATALHOS };
}

module.exports = { campos, colunas, permitido, montarCatalogo, ATALHOS, SQL };
