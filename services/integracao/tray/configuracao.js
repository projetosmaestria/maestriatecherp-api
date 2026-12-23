const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * Tray — configuração por empresa (tabela do desktop ${DB_PREFIX}_principal.integracao_tray, uma linha por empresa, +
 * colunas da web), setores do estoque (integracao_tray_setor_estoq, lista do desktop) e integracao_tray_pagamento
 * (de-para, só da web). Levantamento e decisões: docs/integracao_tray/.
 *
 * Acesso (acesso.js): a loja dá um código de autorização, trocado por um acesso de cerca de 3 horas e uma renovação de
 * cerca de 30 dias. A web guarda os dois e o usuário e a senha do FTP cifrados em CREDENCIAIS_WEB (AES-256-GCM, utilitário
 * services/marketplace/mercado_livre/cripto.js, contexto TRAY:<empresa>). Chave: TRAY_CHAVE_CRIPTOGRAFIA (ou, sem ela,
 * MARKETPLACE_CHAVE_CRIPTOGRAFIA), fora do banco. O que não houver na web vale da coluna do desktop (TOKEN, REFRESH_TOKEN,
 * USUARIO_/SENHA_SERVIDOR_FTP), que a web só lê. Os segredos não saem desta camada: as telas recebem só a situação do
 * acesso e "possui_ftp_senha" (paraTela). A chave do aplicativo da Xkey (TRAY_CONSUMER_KEY e TRAY_CONSUMER_SECRET) fica
 * no servidor da API e é uma só para todas as empresas.
 *
 * Colunas do desktop reaproveitadas com o mesmo sentido: as listadas em montar(). Sem uso no desktop e fora da web:
 * DIAS_PEDIDO, FILTRO_DATA_PEDIDO, FILTRO_SITUACAO_PEDIDO, BUSCAR_PRODUTO_CODIGO_INTERNO, PESO_PRODUTO_PEDIDO, CODE_KEY.
 */

const CAMPOS_SEGREDO = ['access_token', 'access_validade', 'refresh_token', 'refresh_validade', 'ftp_usuario', 'ftp_senha'];
const FRETES = ['C', 'F', 'T', 'R', 'D', 'S'];
const CALCULOS_ESTOQUE = ['ESTOQUE_ATUAL', 'ESTOQUE_REAL', 'ESTOQUE_CUSTOMIZADO'];
const VINCULOS_SKU = ['CODIGO', 'IDENTIFICACAO_1', 'IDENTIFICACAO_2'];
const FILIAIS_COMPRA = ['FILIAL_PEDIDO_VENDA', 'FILIAL_SETOR_ESTOQUE'];

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const contexto = (empresaId) => `TRAY:${Number(empresaId) || 0}`;
const sn = (v, padrao) => { const t = texto(v).toUpperCase(); return t === 'S' ? true : (t === 'N' ? false : padrao); };
const listaDe = (v) => [...new Set(texto(v).split(',').map((x) => x.trim()).filter(Boolean))];

function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.TRAY_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.TRAY_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
    };
}

function cifraDisponivel(env = process.env) {
    try { cripto.chaves(ambienteCifra(env)); return true; } catch (e) { return false; }
}

/** Chave do aplicativo da Xkey na Tray (servidor da API). null quando não foi preenchida. */
function aplicativo(env = process.env) {
    const chave = texto(env.TRAY_CONSUMER_KEY);
    const segredo = texto(env.TRAY_CONSUMER_SECRET);
    return chave && segredo ? { chave, segredo } : null;
}

function cifrarCredenciais(empresaId, credenciais, env = process.env) {
    const limpo = Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(credenciais && credenciais[k])).map((k) => [k, texto(credenciais[k])]));
    if (!Object.keys(limpo).length) return null;
    try {
        return cripto.cifrar(JSON.stringify(limpo), contexto(empresaId), ambienteCifra(env));
    } catch (e) {
        throw new ErroConfiguracao('A chave de criptografia das integrações não está configurada no servidor da API (TRAY_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.', { semChave: true });
    }
}

function decifrarCredenciais(empresaId, valor, env = process.env) {
    if (!texto(valor)) return {};
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env)) || '{}');
        return Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(obj[k])).map((k) => [k, texto(obj[k])]));
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler o acesso gravado da Tray (chave de criptografia diferente). Informe um novo código de autorização da loja.', { credenciais: true });
    }
}

/** URL base da API (sem barra no fim). Endereço da loja sem o /web_api ganha o sufixo. */
function urlBase(url) {
    const t = texto(url).replace(/\/+$/, '');
    if (!t) return '';
    return /\/web_api$/i.test(t) ? t : `${t}/web_api`;
}

/** Data e hora "AAAA-MM-DD HH:MM:SS" (horário de Brasília, como a Tray e o desktop) → instante, ou 0. */
function instante(v) {
    const t = texto(v);
    const m = t.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?/);
    if (!m || m[1] < '2000-01-01') return 0;
    return Date.parse(`${m[1]}T${m[2]}${m[3] || ':00'}-03:00`) || 0;
}

/** Monta a configuração (com segredos — uso interno) a partir da linha do banco. */
function montar(l, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID);
    let credenciais = {};
    let erroCredenciais = null;
    try { credenciais = decifrarCredenciais(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    const daWeb = !!credenciais.refresh_token;
    const acesso = daWeb
        ? { origem: 'WEB', token: credenciais.access_token || '', tokenAte: instante(credenciais.access_validade), renovacao: credenciais.refresh_token, renovacaoAte: instante(credenciais.refresh_validade) }
        : { origem: 'DESKTOP', token: texto(l.TOKEN), tokenAte: instante(l.VALIDADE_TOKEN), renovacao: texto(l.REFRESH_TOKEN), renovacaoAte: instante(l.VALIDADE_REFRESH_TOKEN) };
    if (!acesso.renovacao && !acesso.token) acesso.origem = null;
    return {
        id: l.ID,
        empresaId,
        ativo: l.ATIVO === 'S',
        processadoPor: texto(l.PROCESSADO_POR).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP',
        url: texto(l.URL),
        urlBase: urlBase(l.URL),
        acesso,
        erroCredenciais,
        automatica: l.INTEGRACAO_AUTOMATICA === 'S',
        // Pedidos
        sincronizarPedidos: l.SINCRONIZAR_PEDIDO === 'S',
        sincronizarOrcamentos: l.SINCRONIZAR_ORCAMENTO === 'S',
        statusPedido: listaDe(l.STATUS_PEDIDO),
        statusOrcamento: listaDe(l.STATUS_ORCAMENTO),
        verificarCancelados: l.VERIFICAR_PEDIDOS_CANCELADOS === 'S',
        ultimoCancelado: texto(l.ULTIMO_CANCELADO) || null,
        tipoRecebimentoPadrao: Number(l.TIPO_RECEBIMENTO_ID) || null,
        formaPagamentoPadrao: Number(l.FORMA_PAGAMENTO_ID) || null,
        vendedorPadrao: Number(l.VENDEDOR_PADRAO_ID) || null,
        filialPedido: Number(l.FILIAL_PADRAO_ID) || empresaId,
        filialPadrao: Number(l.FILIAL_PADRAO_ID) || null,
        tipoPedido: Number(l.TIPO_PEDIDO_ID) || null,
        setorPedido: Number(l.SETOR_PEDIDO_ID) || null,
        fretePedido: FRETES.includes(texto(l.FRETE_PEDIDO).toUpperCase()) ? texto(l.FRETE_PEDIDO).toUpperCase() : 'C',
        separarProdutos: l.SEPARAR_PRODUTOS_PEDIDO === 'S',
        estoqueAoImportar: l.INTEGRAR_ESTOQUE_PEDIDO === 'S',
        statusEnviado: Number(l.STATUS_PEDIDO_ENVIADO_ID) || null,
        enviadoAoFaturar: l.PEDIDO_ENVIADO_AO_FATURAR === 'S',
        vinculoSku: VINCULOS_SKU.includes(texto(l.VINCULO_PRODUTO_SKU)) ? texto(l.VINCULO_PRODUTO_SKU) : 'CODIGO',
        // Pedido de compra automático
        gerarCompra: l.GERAR_COMPRA_PEDIDO_VENDA === 'S',
        filialCompra: texto(l.FILIAL_PEDIDO_COMPRA) === 'FILIAL_SETOR_ESTOQUE' ? 'FILIAL_SETOR_ESTOQUE' : 'FILIAL_PEDIDO_VENDA',
        compradorCompra: Number(l.COMPRADOR_PEDIDO_COMPRA_ID) || null,
        // Estoque e preço
        integrarEstoque: l.INTEGRAR_ESTOQUE === 'S',
        calculoEstoque: CALCULOS_ESTOQUE.includes(texto(l.SINCRONIZAR_ESTOQUE).toUpperCase()) ? texto(l.SINCRONIZAR_ESTOQUE).toUpperCase() : 'ESTOQUE_ATUAL',
        formulaEstoque: texto(l.FORMULA_ESTOQUE),
        integrarPreco: l.INTEGRAR_PRECO_PRODUTO === 'S',
        tabelaPrecoProduto: Number(l.TABELA_PRECO_PRODUTO_ID) || null,
        conferenciaNoturna: sn(l.CONFERENCIA_NOTURNA, false),
        ultimaConferencia: l.ULTIMA_CONFERENCIA || null,
        // Produto e fotos
        integrarProduto: sn(l.INTEGRAR_PRODUTO, true),
        integrarDescricao: sn(l.INTEGRAR_DESCRICAO_PRODUTO, true),
        integrarFoto: sn(l.INTEGRAR_FOTO_PRODUTO, true),
        fatorPeso: Number(l.FATOR_PESO_PRODUTO) > 0 ? Number(l.FATOR_PESO_PRODUTO) : 1,
        caracteristicaLargura: Number(l.CARACTERISTICA_LARGURA_ID) || null,
        caracteristicaAltura: Number(l.CARACTERISTICA_ALTURA_ID) || null,
        caracteristicaComprimento: Number(l.CARACTERISTICA_COMPRIMENTO_ID) || null,
        ftpServidor: texto(l.SERVIDOR_FTP),
        ftpUsuario: credenciais.ftp_usuario || texto(l.USUARIO_SERVIDOR_FTP),
        ftpSenha: credenciais.ftp_senha || texto(l.SENHA_SERVIDOR_FTP),
        ftpSeguro: l.TLS_SERVIDOR_FTP === 'S',
        ftpUrlImagens: texto(l.URL_IMAGENS_FTP),
    };
}

/**
 * Situação do acesso para a tela e para a rotina: sem_acesso | vencido | valido.
 * A empresa processada pelo desktop não renova pela web: vale só enquanto o acesso atual do desktop durar.
 */
function situacaoAcesso(conf, agora = Date.now()) {
    const a = conf && conf.acesso;
    if (!a || !a.origem) return 'sem_acesso';
    if (a.token && a.tokenAte > agora) return 'valido';
    if (conf.processadoPor === 'WEB' && a.renovacao && (!a.renovacaoAte || a.renovacaoAte > agora)) return 'valido';
    return 'vencido';
}

/** A configuração tem o necessário para chamar a loja? */
function acessoCompleto(conf, agora = Date.now()) {
    return !!(conf && conf.urlBase && situacaoAcesso(conf, agora) === 'valido');
}

const dataHoraLocal = (ms) => (ms ? new Date(ms - 3 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : null);

/** O que a tela vê (sem nenhum segredo). */
function paraTela(conf, l) {
    if (!conf) return null;
    const s = (b) => (b ? 'S' : 'N');
    return {
        empresa_id: conf.empresaId,
        ativo: s(conf.ativo),
        processado_por: conf.processadoPor,
        url: conf.url,
        situacao_acesso: situacaoAcesso(conf),
        acesso_do_desktop: conf.acesso.origem === 'DESKTOP',
        acesso_renova_ate: dataHoraLocal(conf.acesso.renovacaoAte),
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        automatica_desktop: s(conf.automatica),
        sincronizar_pedidos: s(conf.sincronizarPedidos),
        sincronizar_orcamentos: s(conf.sincronizarOrcamentos),
        status_pedido: conf.statusPedido,
        status_orcamento: conf.statusOrcamento,
        verificar_cancelados: s(conf.verificarCancelados),
        tipo_recebimento_padrao_id: conf.tipoRecebimentoPadrao,
        forma_pagamento_padrao_id: conf.formaPagamentoPadrao,
        vendedor_padrao_id: conf.vendedorPadrao,
        filial_padrao_id: conf.filialPadrao,
        tipo_pedido_id: conf.tipoPedido,
        setor_pedido_id: conf.setorPedido,
        frete_pedido: conf.fretePedido,
        separar_produtos: s(conf.separarProdutos),
        estoque_ao_importar: s(conf.estoqueAoImportar),
        status_enviado_id: conf.statusEnviado,
        enviado_ao_faturar: s(conf.enviadoAoFaturar),
        vinculo_sku: conf.vinculoSku,
        gerar_compra: s(conf.gerarCompra),
        filial_compra: conf.filialCompra,
        comprador_compra_id: conf.compradorCompra,
        integrar_estoque: s(conf.integrarEstoque),
        calculo_estoque: conf.calculoEstoque,
        formula_estoque: conf.formulaEstoque,
        integrar_preco: s(conf.integrarPreco),
        tabela_preco_produto_id: conf.tabelaPrecoProduto,
        conferencia_noturna: s(conf.conferenciaNoturna),
        ultima_conferencia: conf.ultimaConferencia,
        integrar_produto: s(conf.integrarProduto),
        integrar_descricao: s(conf.integrarDescricao),
        integrar_foto: s(conf.integrarFoto),
        fator_peso: conf.fatorPeso,
        caracteristica_largura_id: conf.caracteristicaLargura,
        caracteristica_altura_id: conf.caracteristicaAltura,
        caracteristica_comprimento_id: conf.caracteristicaComprimento,
        ftp_servidor: conf.ftpServidor,
        ftp_usuario: conf.ftpUsuario,
        possui_ftp_senha: !!conf.ftpSenha,
        ftp_seguro: s(conf.ftpSeguro),
        ftp_url_imagens: conf.ftpUrlImagens,
        data_alteracao_web: l ? l.DATA_ALTERACAO_WEB || null : null,
    };
}

// ------------------------------------------------------------------------------------------- banco

function db() {
    return { principal: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

const TEXTOS = ['URL', 'TOKEN', 'REFRESH_TOKEN', 'STATUS_PEDIDO', 'STATUS_ORCAMENTO', 'FORMULA_ESTOQUE', 'SERVIDOR_FTP', 'USUARIO_SERVIDOR_FTP', 'SENHA_SERVIDOR_FTP', 'URL_IMAGENS_FTP'];
const DATAS = ['VALIDADE_TOKEN', 'VALIDADE_REFRESH_TOKEN', 'ULTIMA_CONFERENCIA'];
const COLUNAS = `ID, EMPRESA_ID, ATIVO, INTEGRACAO_AUTOMATICA, PROCESSADO_POR, CREDENCIAIS_WEB, SINCRONIZAR_PEDIDO, SINCRONIZAR_ORCAMENTO, VERIFICAR_PEDIDOS_CANCELADOS,
    TIPO_RECEBIMENTO_ID, FORMA_PAGAMENTO_ID, VENDEDOR_PADRAO_ID, FILIAL_PADRAO_ID, TIPO_PEDIDO_ID, SETOR_PEDIDO_ID, FRETE_PEDIDO, SEPARAR_PRODUTOS_PEDIDO,
    INTEGRAR_ESTOQUE_PEDIDO, STATUS_PEDIDO_ENVIADO_ID, PEDIDO_ENVIADO_AO_FATURAR, VINCULO_PRODUTO_SKU, GERAR_COMPRA_PEDIDO_VENDA, FILIAL_PEDIDO_COMPRA,
    COMPRADOR_PEDIDO_COMPRA_ID, INTEGRAR_ESTOQUE, SINCRONIZAR_ESTOQUE, INTEGRAR_PRECO_PRODUTO, TABELA_PRECO_PRODUTO_ID, CONFERENCIA_NOTURNA, INTEGRAR_PRODUTO,
    INTEGRAR_DESCRICAO_PRODUTO, INTEGRAR_FOTO_PRODUTO, FATOR_PESO_PRODUTO, CARACTERISTICA_LARGURA_ID, CARACTERISTICA_ALTURA_ID, CARACTERISTICA_COMPRIMENTO_ID,
    TLS_SERVIDOR_FTP, ${TEXTOS.map((c) => `CONVERT(${c} USING utf8) AS ${c}`).join(', ')},
    ${DATAS.map((c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s') AS ${c}`).join(', ')},
    DATE_FORMAT(DATA_ULTIMO_PEDIDO_CANCELADO, '%Y-%m-%d') AS ULTIMO_CANCELADO, DATA_ALTERACAO_WEB`;

/** Linha da empresa (com segredos — uso interno) ou null. */
async function linha(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    const [l] = await principal.query(`SELECT ${COLUNAS} FROM ${bancoEmpresa.banco('principal')}.integracao_tray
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
    const ids = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_tray
        WHERE ATIVO = 'S' AND PROCESSADO_POR = 'WEB' ORDER BY EMPRESA_ID`, { type: QueryTypes.SELECT });
    const lista = [];
    for (const { id } of ids) lista.push(await configuracao(id));
    return lista.filter(Boolean);
}

/** De-para de pagamento da empresa: [{ id, forma, descricao, tipo_recebimento_id, forma_pagamento_id, data_alteracao }]. */
async function deparaPagamentos(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT ID AS id, FORMA AS forma, DESCRICAO AS descricao, TIPO_RECEBIMENTO_ID AS tipo_recebimento_id,
            FORMA_PAGAMENTO_ID AS forma_pagamento_id, DATE_FORMAT(DATA_ALTERACAO, '%Y-%m-%d %H:%i') AS data_alteracao
          FROM ${bancoEmpresa.banco('principal')}.integracao_tray_pagamento WHERE EMPRESA_ID = :empresa ORDER BY FORMA`,
    { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) || 0 }, transaction });
}

/** Setores de estoque da integração (integracao_tray_setor_estoq, lista do desktop): [{ setor, nome }]. */
async function setoresEstoque(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT s.SETOR_ESTOQUE_ID AS setor, TRIM(MAX(st.NOME)) AS nome FROM ${bancoEmpresa.banco('principal')}.integracao_tray_setor_estoq s
        LEFT JOIN ${bancoEmpresa.banco('principal')}.setores st ON st.CODIGO = s.SETOR_ESTOQUE_ID
        WHERE s.INTEGRACAO_TRAY_ID = :id GROUP BY s.SETOR_ESTOQUE_ID ORDER BY MIN(s.ID)`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

module.exports = {
    CAMPOS_SEGREDO, FRETES, CALCULOS_ESTOQUE, VINCULOS_SKU, FILIAIS_COMPRA, ErroConfiguracao,
    ambienteCifra, cifraDisponivel, aplicativo, cifrarCredenciais, decifrarCredenciais, urlBase, instante, montar, situacaoAcesso, acessoCompleto, paraTela,
    linha, configuracao, empresasDaWeb, deparaPagamentos, setoresEstoque,
};
