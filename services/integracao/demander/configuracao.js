const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * Demander — configuração por empresa (tabela do desktop ${DB_PREFIX}_principal.integracao_demander, uma linha por empresa,
 * + colunas da web PROCESSADO_POR, CREDENCIAIS_WEB e DATA_ALTERACAO_WEB), tipos de pedido × status (demander_tipo_pedido)
 * e faturamento por empresa (faturamento_pedido_demander). Levantamento e decisões: docs/integracao_demander/.
 *
 * Token: a web grava cifrado em CREDENCIAIS_WEB (AES-256-GCM, services/marketplace/mercado_livre/cripto.js, contexto
 * DEMANDER:<empresa>; chave DEMANDER_CHAVE_CRIPTOGRAFIA ou, sem ela, MARKETPLACE_CHAVE_CRIPTOGRAFIA). Enquanto o desktop
 * processa, o token digitado vai também para a coluna TOKEN (que o desktop lê em texto). Sem credenciais da web vale a
 * coluna TOKEN. Nenhum segredo sai desta camada: a tela recebe só "possui_token" (paraTela).
 */

const OBSERVACOES = ['OBSERVACAO_1', 'OBSERVACAO_2', 'COMPLEMENTO', 'NAO_IMPORTAR'];
const FATURAR = ['FATURAR', 'FATURAR_TRANSMITIR', 'FATURAR_RECEBER'];
const URL_PADRAO = 'https://busca-erp.demander.com.br/demander/producao/webservice/integracao/retta/exportacao_dados.php';

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const contexto = (empresaId) => `DEMANDER:${Number(empresaId) || 0}`;
const sn = (v, padrao) => { const t = texto(v).toUpperCase(); return t === 'S' ? true : (t === 'N' ? false : padrao); };
const obs = (v, padrao = 'OBSERVACAO_1') => (OBSERVACOES.includes(texto(v).toUpperCase()) ? texto(v).toUpperCase() : padrao);

function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.DEMANDER_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.DEMANDER_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
    };
}

function cifraDisponivel(env = process.env) {
    try { cripto.chaves(ambienteCifra(env)); return true; } catch (e) { return false; }
}

function cifrarToken(empresaId, token, env = process.env) {
    if (!texto(token)) return null;
    try {
        return cripto.cifrar(JSON.stringify({ token: texto(token) }), contexto(empresaId), ambienteCifra(env));
    } catch (e) {
        throw new ErroConfiguracao('A chave de criptografia das integrações não está configurada no servidor da API (DEMANDER_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.', { semChave: true });
    }
}

function decifrarToken(empresaId, valor, env = process.env) {
    if (!texto(valor)) return '';
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env)) || '{}');
        return texto(obj.token);
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler o token gravado da Demander (chave de criptografia diferente). Informe o token de novo.', { credenciais: true });
    }
}

/** Data gravada pelo desktop: 0000-00-00, 1899-12-30 e datas antes de 2000 valem como "nunca leu". */
function dataValida(v) {
    const t = texto(v);
    return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t) && t >= '2000-01-01' ? t : null;
}

/** Monta a configuração (com o token — uso interno) a partir da linha do banco. */
function montar(l, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID);
    let tokenWeb = '';
    let erroCredenciais = null;
    try { tokenWeb = decifrarToken(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    const token = tokenWeb || texto(l.TOKEN);
    return {
        id: l.ID,
        empresaId,
        ativo: l.ATIVO === 'S',
        processadoPor: texto(l.PROCESSADO_POR).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP',
        automaticaDesktop: l.INTEGRACAO_AUTOMATICA === 'S',
        url: texto(l.URL),
        token,
        tokenDoDesktop: !tokenWeb && !!token,
        erroCredenciais,
        ultimaLeitura: dataValida(l.DATA_ULTIMA_INTEGRACAO),
        importarOrcamentos: sn(l.INTEGRAR_ORCAMENTOS, false),
        importarPedidos: sn(l.INTEGRAR_PEDIDOS, true),
        orcamentoParaPedido: sn(l.ATUALIZAR_ORCAMENTO_PARA_PEDIDO, false),
        pedidoParaCancelado: sn(l.ATUALIZAR_PEDIDO_PARA_CANCELADO, false),
        separarAutomaticamente: sn(l.SEPARAR_PEDIDOS_AUTOMATICAMENTE, true),
        statusOrcamentoDemander: l.STATUS_ORCAMENTO_DEMANDER_ID === null || l.STATUS_ORCAMENTO_DEMANDER_ID === undefined ? null : Number(l.STATUS_ORCAMENTO_DEMANDER_ID),
        statusPedidoDemander: l.STATUS_PEDIDO_DEMANDER_ID === null || l.STATUS_PEDIDO_DEMANDER_ID === undefined ? null : Number(l.STATUS_PEDIDO_DEMANDER_ID),
        centroCusto: Number(l.CENTRO_CUSTO_PEDIDO_ID) || null,
        statusPedido: Number(l.STATUS_PEDIDO_ID) || null,
        setorEstoque: Number(l.SETOR_ESTOQUE_PADRAO_ID) || null,
        transportadoraDoCliente: sn(l.UTILIZAR_TRANSPORTADORA_CLIENTE, true),
        tabelaPrecoPadrao: Number(l.TABELA_PRECO_PEDIDO_PADRAO_ID) || null,
        tipoPedidoPadrao: Number(l.TIPO_PEDIDO_PADRAO_ID) || null,
        observacaoInterna: obs(l.INTEGRAR_OBSERVACAO_INTERNA),
        observacaoCliente: obs(l.INTEGRAR_OBSERVACAO_CLIENTE),
        observacaoIntegracao: obs(l.INTEGRAR_OBSERVACAO_INTEGRACAO),
        avisoFaturamento: l.AVISO_FATURAMENTO_FULFILLMENT === 'S',
    };
}

/** A configuração tem o necessário para chamar a Demander? */
function acessoCompleto(conf) {
    return !!(conf && conf.url && conf.token);
}

/** O que a tela vê (sem o token). */
function paraTela(conf, l) {
    if (!conf) return null;
    const s = (b) => (b ? 'S' : 'N');
    return {
        empresa_id: conf.empresaId,
        ativo: s(conf.ativo),
        processado_por: conf.processadoPor,
        automatica_desktop: s(conf.automaticaDesktop),
        url: conf.url,
        possui_token: !!conf.token,
        token_do_desktop: conf.tokenDoDesktop,
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        ultima_leitura: conf.ultimaLeitura,
        importar_orcamentos: s(conf.importarOrcamentos),
        importar_pedidos: s(conf.importarPedidos),
        orcamento_para_pedido: s(conf.orcamentoParaPedido),
        pedido_para_cancelado: s(conf.pedidoParaCancelado),
        separar_automaticamente: s(conf.separarAutomaticamente),
        status_orcamento_demander: conf.statusOrcamentoDemander,
        status_pedido_demander: conf.statusPedidoDemander,
        centro_custo_id: conf.centroCusto,
        status_pedido_id: conf.statusPedido,
        setor_estoque_id: conf.setorEstoque,
        transportadora_do_cliente: s(conf.transportadoraDoCliente),
        tabela_preco_padrao_id: conf.tabelaPrecoPadrao,
        tipo_pedido_padrao_id: conf.tipoPedidoPadrao,
        observacao_interna: conf.observacaoInterna,
        observacao_cliente: conf.observacaoCliente,
        observacao_integracao: conf.observacaoIntegracao,
        aviso_faturamento: s(conf.avisoFaturamento),
        data_alteracao_web: l ? l.DATA_ALTERACAO_WEB || null : null,
    };
}

// ------------------------------------------------------------------------------------------- banco

function db() {
    return { principal: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

const COLUNAS = `ID, EMPRESA_ID, ATIVO, INTEGRACAO_AUTOMATICA, CONVERT(URL USING utf8) AS URL, CONVERT(TOKEN USING utf8) AS TOKEN,
    PROCESSADO_POR, CREDENCIAIS_WEB, IF(DATA_ULTIMA_INTEGRACAO < '1900-01-01', NULL, DATE_FORMAT(DATA_ULTIMA_INTEGRACAO, '%Y-%m-%d %H:%i:%s')) AS DATA_ULTIMA_INTEGRACAO,
    INTEGRAR_ORCAMENTOS, INTEGRAR_PEDIDOS, ATUALIZAR_ORCAMENTO_PARA_PEDIDO, ATUALIZAR_PEDIDO_PARA_CANCELADO, SEPARAR_PEDIDOS_AUTOMATICAMENTE,
    STATUS_ORCAMENTO_DEMANDER_ID, STATUS_PEDIDO_DEMANDER_ID, CENTRO_CUSTO_PEDIDO_ID, STATUS_PEDIDO_ID, SETOR_ESTOQUE_PADRAO_ID,
    UTILIZAR_TRANSPORTADORA_CLIENTE, TABELA_PRECO_PEDIDO_PADRAO_ID, TIPO_PEDIDO_PADRAO_ID, INTEGRAR_OBSERVACAO_INTERNA,
    INTEGRAR_OBSERVACAO_CLIENTE, INTEGRAR_OBSERVACAO_INTEGRACAO, AVISO_FATURAMENTO_FULFILLMENT,
    DATE_FORMAT(DATA_ALTERACAO_WEB, '%Y-%m-%d %H:%i:%s') AS DATA_ALTERACAO_WEB`;

/** Linha da empresa (com o token — uso interno) ou null. */
async function linha(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    const [l] = await principal.query(`SELECT ${COLUNAS} FROM ${bancoEmpresa.banco('principal')}.integracao_demander
         WHERE EMPRESA_ID = :empresaId ORDER BY (ATIVO = 'S') DESC, ID LIMIT 1`,
    { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 }, transaction });
    return l || null;
}

async function configuracao(empresaId) {
    return montar(await linha(empresaId));
}

/** Empresas com a integração ativa e processada pela web (rotina agendada). */
async function empresasDaWeb() {
    const { principal, bancoEmpresa } = db();
    const ids = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_demander
        WHERE ATIVO = 'S' AND PROCESSADO_POR = 'WEB' ORDER BY EMPRESA_ID`, { type: QueryTypes.SELECT });
    const lista = [];
    for (const { id } of ids) lista.push(await configuracao(id));
    return lista.filter(Boolean);
}

/** Tipos de pedido × status: [{ tipo_pedido_id, tipo_pedido_nome, status_id, status_nome }]. */
async function tiposPedido(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    const linhas = await principal.query(`SELECT d.TIPO_PEDIDO_ID AS tipo, TRIM(tp.TIPO) AS tipo_nome, d.STATUS_PEDIDO_ID AS status, TRIM(st.DESCRICAO) AS status_nome
        FROM ${bancoEmpresa.banco('principal')}.demander_tipo_pedido d
        LEFT JOIN ${bancoEmpresa.banco('publico')}.tipos_pedidos tp ON tp.CODIGO = d.TIPO_PEDIDO_ID
        LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_status st ON st.CODIGO = d.STATUS_PEDIDO_ID
        WHERE d.INTEGRACAO_DEMANDER_ID = :id ORDER BY d.TIPO_PEDIDO_ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
    return linhas.map((x) => ({
        tipo_pedido_id: Number(x.tipo), tipo_pedido_nome: x.tipo_nome || '', status_id: Number(x.status) || null, status_nome: x.status_nome || '',
    }));
}

/** Faturamento por empresa: [{ empresa_id, faturar, transacao_id, serie_id, plano_financeiro_id }]. */
async function faturamentos(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    const linhas = await principal.query(`SELECT EMPRESA_ID AS empresa, FATURAR_PEDIDOS AS faturar, TRANSACAO_ID AS transacao, SERIE_ID AS serie,
            PLANO_FINANCEIRO_ID AS plano
        FROM ${bancoEmpresa.banco('principal')}.faturamento_pedido_demander WHERE INTEGRACAO_DEMANDER_ID = :id ORDER BY EMPRESA_ID`,
    { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
    return linhas.map((x) => ({
        empresa_id: Number(x.empresa), faturar: FATURAR.includes(x.faturar) ? x.faturar : 'FATURAR',
        transacao_id: Number(x.transacao) || null, serie_id: Number(x.serie) || null, plano_financeiro_id: Number(x.plano) || null,
    }));
}

module.exports = {
    OBSERVACOES, FATURAR, URL_PADRAO, ErroConfiguracao,
    ambienteCifra, cifraDisponivel, cifrarToken, decifrarToken, dataValida, montar, acessoCompleto, paraTela,
    linha, configuracao, empresasDaWeb, tiposPedido, faturamentos,
};
