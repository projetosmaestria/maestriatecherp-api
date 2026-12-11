const { catalogoPublico } = require('../../utils/filtro_avancado');
const fila = require('../../services/integracao/xkeychat_fila');

/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Integrações > Envios do XKEYchat
 * (controllers/integracao/xkeychat.js, SQL sobre ${DB_PREFIX}_principal.xkeychat_envio com o apelido "x", o cliente em
 * "cl" e a empresa em "e"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos na listagem.
 */

const SQL = {
    CLIENTE: "IFNULL(NULLIF(TRIM(cl.APELIDO), ''), cl.NOME)",
    DESTINATARIO: "IFNULL(NULLIF(x.DESTINATARIO, ''), IFNULL(NULLIF(TRIM(cl.APELIDO), ''), cl.NOME))",
    ANEXO: "IF(IFNULL(x.ARQUIVO_NOME, '') <> '', 'S', 'N')",
};

function campos() {
    return {
        situacao: { rotulo: 'Situação', grupo: 'Envio', tipo: 'lista', valorTexto: true, sql: 'x.SITUACAO' },
        origem: { rotulo: 'Origem', grupo: 'Envio', tipo: 'lista', valorTexto: true, sql: 'x.ORIGEM' },
        tipo: { rotulo: 'Tipo de mensagem', grupo: 'Envio', tipo: 'lista', valorTexto: true, sql: 'x.TIPO' },
        empresa: { rotulo: 'Empresa', grupo: 'Envio', tipo: 'lista', sql: 'x.EMPRESA_ID' },
        data_cadastro: { rotulo: 'Data do pedido de envio', grupo: 'Envio', tipo: 'data', sql: 'x.DATA_CADASTRO' },
        data_envio: { rotulo: 'Data do envio', grupo: 'Envio', tipo: 'data', sql: 'x.DATA_ENVIO' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Envio', tipo: 'numero', sql: 'x.TENTATIVAS' },
        erro: { rotulo: 'Motivo da falha', grupo: 'Envio', tipo: 'texto', sql: 'x.ERRO' },
        finalizacao: { rotulo: 'Atendimento finalizado', grupo: 'Envio', tipo: 'texto', sql: 'x.FINALIZACAO', ajuda: 'Cobrança automática com "Finalizar o atendimento": Finalizado ou Não finalizado com o motivo.' },
        texto: { rotulo: 'Texto da mensagem', grupo: 'Mensagem', tipo: 'texto', sql: 'x.TEXTO' },
        anexo: { rotulo: 'Com anexo', grupo: 'Mensagem', tipo: 'sn', sql: SQL.ANEXO },
        arquivo: { rotulo: 'Nome do anexo', grupo: 'Mensagem', tipo: 'texto', sql: 'x.ARQUIVO_NOME' },
        destinatario: { rotulo: 'Destinatário', grupo: 'Destinatário', tipo: 'texto', sql: SQL.DESTINATARIO },
        telefone: { rotulo: 'Telefone', grupo: 'Destinatário', tipo: 'texto', sql: 'x.TELEFONE' },
        cliente: { rotulo: 'Código do cliente', grupo: 'Destinatário', tipo: 'numero', sql: 'x.CLIENTE_ID' },
        carta: { rotulo: 'Código do modelo de carta de cobrança', grupo: 'Documento', tipo: 'numero', sql: 'x.CARTA_COBRANCA_ID' },
        registro: { rotulo: 'Código do documento', grupo: 'Documento', tipo: 'numero', sql: 'x.REGISTRO_ID', ajuda: 'Ex.: o código do título a receber, da nota ou do pedido.' },
        usuario: { rotulo: 'Código do usuário que enviou', grupo: 'Envio', tipo: 'numero', sql: 'x.USUARIO_ID' },
    };
}

function colunas() {
    return {
        data_cadastro: { rotulo: 'Data', grupo: 'Envio', tipo: 'datahora', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
        destinatario: { rotulo: 'Destinatário', grupo: 'Destinatário', tipo: 'destinatario', fixa: true, padrao: true, dado: 'destinatario', ordem: 'destinatario' },
        origem: { rotulo: 'Origem', grupo: 'Envio', tipo: 'texto', padrao: true, dado: 'origem_nome', ordem: 'origem' },
        mensagem: { rotulo: 'Mensagem', grupo: 'Mensagem', tipo: 'mensagem', padrao: true, dado: 'resumo' },
        situacao: { rotulo: 'Situação', grupo: 'Envio', tipo: 'situacao_envio', padrao: true, dado: 'situacao', ordem: 'situacao' },
        tentativas: { rotulo: 'Tentativas', grupo: 'Envio', tipo: 'numero', dado: 'tentativas', ordem: 'tentativas' },
        data_envio: { rotulo: 'Enviada em', grupo: 'Envio', tipo: 'datahora', dado: 'data_envio', ordem: 'data_envio' },
        data_situacao: { rotulo: 'Última situação em', grupo: 'Envio', tipo: 'datahora', dado: 'data_situacao', ordem: 'data_situacao' },
        erro: { rotulo: 'Motivo da falha', grupo: 'Envio', tipo: 'texto', dado: 'erro' },
        finalizacao: { rotulo: 'Atendimento', grupo: 'Envio', tipo: 'texto', dado: 'finalizacao' },
        telefone: { rotulo: 'Telefone', grupo: 'Destinatário', tipo: 'texto', dado: 'telefone', ordem: 'telefone' },
        empresa: { rotulo: 'Empresa', grupo: 'Envio', tipo: 'numero', dado: 'empresa', ordem: 'empresa' },
        documento: { rotulo: 'Documento', grupo: 'Documento', tipo: 'texto', dado: 'documento' },
        anexo: { rotulo: 'Anexo', grupo: 'Mensagem', tipo: 'texto', dado: 'arquivo_nome' },
        codigo: { rotulo: 'Cód. do envio', grupo: 'Envio', tipo: 'numero', dado: 'id', ordem: 'id' },
    };
}

const ATALHOS = [
    { nome: 'Com falha', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['FALHA'] }] } },
    { nome: 'Ainda na fila', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['PENDENTE', 'ENVIANDO'] }] } },
    { nome: 'Cobrança automática', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['cobranca_automatica'] }] } },
    { nome: 'Bloqueadas (cliente não aceita WhatsApp)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['BLOQUEADO'] }] } },
];

/** FINALIZACAO só existe depois do script_xkeychat_finalizar_atendimento.sql: sem ela, o campo não é oferecido. */
const temFinalizacao = () => require('../../services/ppcp/roteiro').temColuna(`${require('../../utils/banco_empresa').prefixo()}_principal.xkeychat_envio`, 'FINALIZACAO');

async function permitido() {
    const comFinalizacao = await temFinalizacao();
    return (campo) => comFinalizacao || campo !== 'finalizacao';
}

async function montarCatalogo(req, { empresas = [] } = {}) {
    const opcoes = {
        situacao: Object.entries(fila.NOMES_SITUACAO).map(([valor, texto]) => ({ valor, texto })),
        origem: Object.entries(fila.ORIGENS).map(([valor, texto]) => ({ valor, texto })),
        tipo: [{ valor: 'TEXTO', texto: 'Texto' }, { valor: 'MODELO', texto: 'Modelo aprovado (template)' }, { valor: 'ARQUIVO', texto: 'Arquivo' }],
        empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.nome ? `${e.codigo} - ${e.nome}` : String(e.codigo) })),
    };
    const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
    return { campos: lista, atalhos: ATALHOS };
}

module.exports = { campos, colunas, permitido, montarCatalogo, ATALHOS, SQL, temFinalizacao };
