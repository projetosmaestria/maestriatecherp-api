const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * API Distribuidor — configuração por empresa (tabela do desktop ${DB_PREFIX}_principal.integracao_distribuidor + colunas
 * da web) e integracao_distribuidor_pagamento (forma do distribuidor → forma do SAX, só da web). Levantamento e decisões:
 * docs/integracao_distribuidor/.
 *
 * Acesso: usuário, senha e identificador, trocados por um token (auth/getToken). A web grava os três cifrados em
 * CREDENCIAIS_WEB e o token em TOKEN_WEB (AES-256-GCM, services/marketplace/mercado_livre/cripto.js, contexto
 * DISTRIBUIDOR:<empresa>). Chave: DISTRIBUIDOR_CHAVE_CRIPTOGRAFIA (ou MARKETPLACE_CHAVE_CRIPTOGRAFIA), fora do banco. O
 * que não foi informado na web vale da coluna do desktop (USUARIO, SENHA, IDENTIFICADOR); a web nunca grava nelas nem no
 * TOKEN. Senha, identificador e token não saem desta camada: as telas recebem só "possui_*" (paraTela).
 *
 * Colunas do desktop com o mesmo sentido: ATIVO, URL, SINCRONIZAR_PEDIDOS_ORCAMENTOS (o pedido entra como orçamento ou
 * pedido), SKU_PRODUTO, PRODUTO_ID (produto da comissão), TABELA_PRECO_PRODUTO_ID, INTEGRAR_PRODUTO (envio de produtos)
 * e ULTIMA_SINCRONIZACAO. Sem uso na web: SINCRONIZAR_*, INTEGRA_ESTOQUE_SINCRONIZAR_PED e INTEGRAR_ESTOQUE.
 */

const CAMPOS_SEGREDO = ['usuario', 'senha', 'identificador'];
const SKUS = ['CODIGO', 'IDENTIFICACAO_1', 'IDENTIFICACAO_2'];
const CALCULOS_ESTOQUE = ['ESTOQUE_ATUAL', 'ESTOQUE_REAL'];

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const contexto = (empresaId) => `DISTRIBUIDOR:${Number(empresaId) || 0}`;
/** "3, 7;9" → ['3', '7', '9'] (só números, sem repetir). */
const listaDeNumeros = (v) => [...new Set(texto(v).split(/[,;\s]+/).filter((x) => /^\d+$/.test(x)).map((x) => String(Number(x))))];

function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.DISTRIBUIDOR_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.DISTRIBUIDOR_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
    };
}

function cifraDisponivel(env = process.env) {
    try { cripto.chaves(ambienteCifra(env)); return true; } catch (e) { return false; }
}

function cifrar(empresaId, valor, env = process.env) {
    try {
        return cripto.cifrar(valor, contexto(empresaId), ambienteCifra(env));
    } catch (e) {
        throw new ErroConfiguracao('A chave de criptografia das integrações não está configurada no servidor da API (DISTRIBUIDOR_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.', { semChave: true });
    }
}

function cifrarCredenciais(empresaId, credenciais, env = process.env) {
    const limpo = Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(credenciais && credenciais[k])).map((k) => [k, texto(credenciais[k])]));
    return Object.keys(limpo).length ? cifrar(empresaId, JSON.stringify(limpo), env) : null;
}

function decifrarCredenciais(empresaId, valor, env = process.env) {
    if (!texto(valor)) return {};
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env)) || '{}');
        return Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(obj[k])).map((k) => [k, texto(obj[k])]));
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler o acesso gravado da API Distribuidor (chave de criptografia diferente). Informe o usuário, a senha e o identificador de novo.', { credenciais: true });
    }
}

/** Token gravado pela web, ou '' (sem token ou cifrado com outra chave: pede outro). */
function decifrarToken(empresaId, valor, env = process.env) {
    if (!texto(valor)) return '';
    try { return texto(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env))); } catch (e) { return ''; }
}

const urlBase = (url) => texto(url).replace(/\/+$/, '').replace(/\/api$/i, '');

/** Monta a configuração (com segredos — uso interno) a partir da linha do banco. */
function montar(l, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID);
    let credenciais = {};
    let erroCredenciais = null;
    try { credenciais = decifrarCredenciais(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    const desktop = { usuario: texto(l.USUARIO), senha: texto(l.SENHA), identificador: texto(l.IDENTIFICADOR) };
    const valor = (k) => credenciais[k] || desktop[k];
    const sku = texto(l.SKU_PRODUTO).toUpperCase();
    const calculo = texto(l.CALCULO_ESTOQUE).toUpperCase();
    return {
        id: l.ID,
        empresaId,
        ativo: l.ATIVO === 'S',
        processadoPor: texto(l.PROCESSADO_POR).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP',
        url: texto(l.URL),
        urlBase: urlBase(l.URL),
        usuario: valor('usuario'),
        senha: valor('senha'),
        identificador: valor('identificador'),
        token: decifrarToken(empresaId, l.TOKEN_WEB, env),
        acessoDoDesktop: !credenciais.senha && !!desktop.senha,
        erroCredenciais,
        // Pedidos
        situacaoPedido: texto(l.SINCRONIZAR_PEDIDOS_ORCAMENTOS).toUpperCase() === 'PEDIDO' ? 'PEDIDO' : 'ORCAMENTO',
        sku: SKUS.includes(sku) ? sku : 'CODIGO',
        produtoComissao: Number(l.PRODUTO_ID) || null,
        vendedorPadrao: Number(l.VENDEDOR_PADRAO_ID) || null,
        setorPedido: Number(l.SETOR_PEDIDO_ID) || null,
        tipoRecebimentoPadrao: Number(l.TIPO_RECEBIMENTO_PADRAO_ID) || null,
        formaPagamentoPadrao: Number(l.FORMA_PAGAMENTO_PADRAO_ID) || null,
        statusCancelados: listaDeNumeros(l.STATUS_CANCELADOS),
        ultimaLeitura: l.ULTIMA_LEITURA || null,
        // Produtos
        enviarProdutos: l.INTEGRAR_PRODUTO === 'S',
        tabelaPrecoProduto: Number(l.TABELA_PRECO_PRODUTO_ID) || null,
        calculoEstoque: CALCULOS_ESTOQUE.includes(calculo) ? calculo : 'ESTOQUE_ATUAL',
        setoresEstoque: listaDeNumeros(l.SETORES_ESTOQUE).map(Number).filter((x) => x > 0),
    };
}

/** A configuração tem o necessário para chamar o distribuidor? */
function acessoCompleto(conf) {
    return !!(conf && conf.urlBase && conf.usuario && conf.senha && conf.identificador);
}

/** O que a tela vê (sem senha, identificador nem token). */
function paraTela(conf, l) {
    if (!conf) return null;
    const s = (b) => (b ? 'S' : 'N');
    return {
        empresa_id: conf.empresaId,
        ativo: s(conf.ativo),
        processado_por: conf.processadoPor,
        url: conf.url,
        usuario: conf.usuario,
        possui_senha: !!conf.senha,
        possui_identificador: !!conf.identificador,
        acesso_do_desktop: conf.acessoDoDesktop,
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        situacao_pedido: conf.situacaoPedido,
        sku_produto: conf.sku,
        produto_comissao_id: conf.produtoComissao,
        vendedor_padrao_id: conf.vendedorPadrao,
        setor_pedido_id: conf.setorPedido,
        tipo_recebimento_padrao_id: conf.tipoRecebimentoPadrao,
        forma_pagamento_padrao_id: conf.formaPagamentoPadrao,
        status_cancelados: conf.statusCancelados.join(', '),
        ultima_leitura: conf.ultimaLeitura,
        enviar_produtos: s(conf.enviarProdutos),
        tabela_preco_produto_id: conf.tabelaPrecoProduto,
        calculo_estoque: conf.calculoEstoque,
        data_alteracao_web: l ? l.DATA_ALTERACAO_WEB || null : null,
    };
}

// ------------------------------------------------------------------------------------------- banco

function db() {
    return { principal: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

const TEXTOS = ['URL', 'USUARIO', 'SENHA', 'IDENTIFICADOR'];
const COLUNAS = `ID, EMPRESA_ID, ATIVO, PROCESSADO_POR, CREDENCIAIS_WEB, TOKEN_WEB, SINCRONIZAR_PEDIDOS_ORCAMENTOS, SKU_PRODUTO, PRODUTO_ID, VENDEDOR_PADRAO_ID,
    SETOR_PEDIDO_ID, TIPO_RECEBIMENTO_PADRAO_ID, FORMA_PAGAMENTO_PADRAO_ID, STATUS_CANCELADOS, INTEGRAR_PRODUTO, TABELA_PRECO_PRODUTO_ID, CALCULO_ESTOQUE,
    SETORES_ESTOQUE, ${TEXTOS.map((c) => `CONVERT(${c} USING utf8) AS ${c}`).join(', ')},
    DATE_FORMAT(ULTIMA_LEITURA, '%Y-%m-%d %H:%i:%s') AS ULTIMA_LEITURA, DATE_FORMAT(DATA_ALTERACAO_WEB, '%Y-%m-%d %H:%i:%s') AS DATA_ALTERACAO_WEB`;

/** Linha da empresa (com segredos — uso interno) ou null. */
async function linha(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    const [l] = await principal.query(`SELECT ${COLUNAS} FROM ${bancoEmpresa.banco('principal')}.integracao_distribuidor
         WHERE EMPRESA_ID = :empresaId ORDER BY (ATIVO = 'S') DESC, ID LIMIT 1`,
    { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 }, transaction });
    return l || null;
}

async function configuracao(empresaId) {
    return montar(await linha(empresaId));
}

/** Empresas com a integração ativa e processada pela web (rotinas agendadas). */
async function empresasDaWeb() {
    const { principal, bancoEmpresa } = db();
    const ids = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_distribuidor
        WHERE ATIVO = 'S' AND PROCESSADO_POR = 'WEB' ORDER BY EMPRESA_ID`, { type: QueryTypes.SELECT });
    const lista = [];
    for (const { id } of ids) lista.push(await configuracao(id));
    return lista.filter(Boolean);
}

/** Grava o token novo (cifrado). Sem a chave de criptografia o token vale só para esta execução. */
async function gravarToken(conf, token) {
    let cifrado;
    try { cifrado = token ? cifrar(conf.empresaId, token) : null; } catch (e) { return; }
    const { principal, bancoEmpresa } = db();
    await principal.query(`UPDATE ${bancoEmpresa.banco('principal')}.integracao_distribuidor SET TOKEN_WEB = :token WHERE ID = :id`, { replacements: { token: cifrado, id: Number(conf.id) || 0 } });
}

/** Ligação das formas de pagamento: [{ id, forma, descricao, forma_pagamento_id, tipo_recebimento_id }]. */
async function formasPagamento(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT ID AS id, FORMA AS forma, DESCRICAO AS descricao, FORMA_PAGAMENTO_ID AS forma_pagamento_id, TIPO_RECEBIMENTO_ID AS tipo_recebimento_id
          FROM ${bancoEmpresa.banco('principal')}.integracao_distribuidor_pagamento WHERE EMPRESA_ID = :empresa ORDER BY FORMA`,
    { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) || 0 }, transaction });
}

/** Setores do estoque enviado: [{ setor, nome }], na ordem gravada. */
async function setoresEstoque(conf) {
    if (!conf || !conf.setoresEstoque.length) return [];
    const { principal, bancoEmpresa } = db();
    const nomes = await principal.query(`SELECT CODIGO AS setor, TRIM(NOME) AS nome FROM ${bancoEmpresa.banco('principal')}.setores WHERE CODIGO IN (:ids)`,
        { type: QueryTypes.SELECT, replacements: { ids: conf.setoresEstoque } });
    return conf.setoresEstoque.map((s) => ({ setor: s, nome: (nomes.find((x) => Number(x.setor) === s) || {}).nome || '' }));
}

module.exports = {
    CAMPOS_SEGREDO, SKUS, CALCULOS_ESTOQUE, ErroConfiguracao,
    ambienteCifra, cifraDisponivel, cifrarCredenciais, decifrarCredenciais, decifrarToken, listaDeNumeros, urlBase, montar, acessoCompleto, paraTela,
    linha, configuracao, empresasDaWeb, gravarToken, formasPagamento, setoresEstoque,
};
