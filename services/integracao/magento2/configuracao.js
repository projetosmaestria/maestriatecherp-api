const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * Magento 2 — configuração por empresa (tabela do desktop ${DB_PREFIX}_principal.integracao_magento2, uma linha por
 * empresa) e de-para dos métodos de pagamento (integracao_magento2_pagamento, só da web).
 *
 * Autenticação (decisão 3 do levantamento):
 *   BEARER  token de integração como Bearer (Magento 2.4.4+ exige oauth/consumer/enable_integration_as_bearer = 1);
 *   OAUTH   OAuth 1.0a com as 4 chaves da integração (consumer key/secret, access token/token secret).
 * Os segredos da web ficam cifrados em CREDENCIAIS_WEB (AES-256-GCM, utilitário services/marketplace/mercado_livre/cripto.js,
 * com o contexto MAGENTO2:<empresa> como dado autenticado: o valor copiado para outra empresa não abre). Chave:
 * MAGENTO2_CHAVE_CRIPTOGRAFIA (ou, sem ela, MARKETPLACE_CHAVE_CRIPTOGRAFIA), 32 bytes em base64 ou hexadecimal, fora do banco.
 * Sem credenciais da web (empresa configurada só no desktop), vale o TOKEN do desktop como Bearer — é o que o desktop usa.
 * Nenhum segredo sai desta camada: as telas recebem só "configurado" (situacaoParaTela).
 */

const CAMPOS_SEGREDO = ['token', 'consumer_key', 'consumer_secret', 'access_token', 'token_secret'];
const AUTENTICACOES = ['BEARER', 'OAUTH'];
const MODOS_ESTOQUE = ['MSI', 'LEGADO'];
const FRETES = ['C', 'F', 'T', 'R', 'D', 'S'];
// Como o estoque é calculado (coluna do desktop SINCRONIZAR_ESTOQUE). O desktop testava ESTOQUE_REAL duas vezes e o
// "estoque atual" caía na fórmula customizada (defeito 7 do levantamento): aqui cada opção tem o seu cálculo.
const CALCULOS_ESTOQUE = ['ESTOQUE_ATUAL', 'ESTOQUE_REAL', 'ESTOQUE_CUSTOMIZADO'];

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const contexto = (empresaId) => `MAGENTO2:${Number(empresaId) || 0}`;

/** Ambiente da cifra: a chave própria da integração ou a do marketplace (mesmo formato). */
function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.MAGENTO2_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.MAGENTO2_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
    };
}

function cifraDisponivel(env = process.env) {
    try { cripto.chaves(ambienteCifra(env)); return true; } catch (e) { return false; }
}

/** Cifra o objeto de credenciais (só os campos de segredo preenchidos). */
function cifrarCredenciais(empresaId, credenciais, env = process.env) {
    const limpo = Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(credenciais && credenciais[k])).map((k) => [k, texto(credenciais[k])]));
    if (!Object.keys(limpo).length) return null;
    try {
        return cripto.cifrar(JSON.stringify(limpo), contexto(empresaId), ambienteCifra(env));
    } catch (e) {
        throw new ErroConfiguracao('A chave de criptografia das integrações não está configurada no servidor da API (MAGENTO2_CHAVE_CRIPTOGRAFIA). Fale com o suporte da Xkey.', { semChave: true });
    }
}

/** Decifra CREDENCIAIS_WEB; {} quando vazio. Erro (ErroConfiguracao) quando a chave não abre. */
function decifrarCredenciais(empresaId, valor, env = process.env) {
    if (!texto(valor)) return {};
    try {
        const json = cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env));
        const obj = JSON.parse(json || '{}');
        return Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(obj[k])).map((k) => [k, texto(obj[k])]));
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler o acesso gravado da loja Magento (chave de criptografia diferente). Informe o token ou as chaves de novo.', { credenciais: true });
    }
}

/** URL base da API REST: aceita a URL da loja, com /rest, /rest/V1 ou /rest/<loja>/V1 (como o desktop grava). */
function urlRest(url) {
    let u = texto(url).replace(/\/+$/, '');
    if (!u) return '';
    if (/\/rest(\/[^/]+)?\/V1$/i.test(u)) return u;
    if (/\/rest(\/[^/]+)?$/i.test(u)) return `${u}/V1`;
    return `${u}/rest/V1`;
}

/** Monta a configuração (com segredos — uso interno) a partir da linha do banco. */
function montar(l, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID);
    let credenciais = {};
    let erroCredenciais = null;
    try { credenciais = decifrarCredenciais(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    const autenticacao = AUTENTICACOES.includes(texto(l.AUTENTICACAO).toUpperCase()) ? texto(l.AUTENTICACAO).toUpperCase() : 'BEARER';
    const tokenDesktop = texto(l.TOKEN).replace(/^Bearer\s+/i, '');
    const token = credenciais.token || (!texto(l.AUTENTICACAO) ? tokenDesktop : '');
    return {
        id: l.ID,
        empresaId,
        ativo: l.ATIVO === 'S',
        processadoPor: texto(l.PROCESSADO_POR).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP',
        url: texto(l.URL),
        urlRest: urlRest(l.URL),
        autenticacao,
        token,
        tokenDoDesktop: !credenciais.token && !!token,
        oauth: {
            consumerKey: credenciais.consumer_key || '', consumerSecret: credenciais.consumer_secret || '',
            accessToken: credenciais.access_token || '', tokenSecret: credenciais.token_secret || '',
        },
        erroCredenciais,
        websiteId: l.WEBSITE_ID === null || l.WEBSITE_ID === undefined ? null : Number(l.WEBSITE_ID),
        modoEstoque: MODOS_ESTOQUE.includes(texto(l.MODO_ESTOQUE).toUpperCase()) ? texto(l.MODO_ESTOQUE).toUpperCase() : 'LEGADO',
        fonteEstoque: texto(l.FONTE_ESTOQUE),
        tipoRecebimentoPadrao: Number(l.TIPO_RECEBIMENTO_PEDIDO_ID) || null,
        formaPagamentoPadrao: Number(l.FORMA_PAGAMENTO_PEDIDO_ID) || null,
        ultimaLeituraPedidos: l.ULTIMA_LEITURA_PEDIDOS || null,
        automatica: l.INTEGRACAO_AUTOMATICA === 'S',
        // Pedidos (etapa 2)
        tabelaPrecoPedido: Number(l.TABELA_PRECO_PEDIDO_ID) || null,
        vendedorPadrao: Number(l.VENDEDOR_PADRAO_ID) || null,
        setorPedido: Number(l.SETOR_PEDIDO_ID) || null,
        transportadoraPadrao: Number(l.TRANSPORTADORA_PADRAO_ID) || null,
        fretePedido: FRETES.includes(texto(l.FRETE_PEDIDO).toUpperCase()) ? texto(l.FRETE_PEDIDO).toUpperCase() : 'C',
        atributoDocumento: texto(l.ATRIBUTO_DOCUMENTO) || 'cpf',
        transportadoraPorEstado: l.INTEGRA_TRANSPORTADORA_ESTADO === 'S',
        // Estoque e preço (etapas 3 e 4; colunas do desktop)
        integrarEstoque: texto(l.INTEGRAR_ESTOQUE).toUpperCase() !== 'N',
        integrarPreco: texto(l.INTEGRAR_PRECO).toUpperCase() !== 'N',
        calculoEstoque: CALCULOS_ESTOQUE.includes(texto(l.SINCRONIZAR_ESTOQUE).toUpperCase()) ? texto(l.SINCRONIZAR_ESTOQUE).toUpperCase() : 'ESTOQUE_ATUAL',
        formulaEstoque: texto(l.FORMULA_ESTOQUE),
        conferenciaNoturna: texto(l.CONFERENCIA_NOTURNA).toUpperCase() === 'S',
        ultimaConferencia: l.ULTIMA_CONFERENCIA || null,
        // Situação de volta para a loja (etapa 5): nulo = padrão
        enviarFatura: texto(l.ENVIAR_FATURA).toUpperCase() === 'S',
        comentarioFaturado: texto(l.COMENTARIO_FATURADO).toUpperCase() !== 'N',
        statusFaturado: texto(l.STATUS_FATURADO),
        notificarCliente: texto(l.NOTIFICAR_CLIENTE).toUpperCase() !== 'N',
        enviarRastreio: texto(l.ENVIAR_RASTREIO).toUpperCase() !== 'N',
        enviadoAoFaturar: texto(l.ATUALIZA_PEDIDO_ENVIADO_FATURAR).toUpperCase() === 'S',
        enviarCancelamento: texto(l.ENVIAR_CANCELAMENTO).toUpperCase() !== 'N',
        // Catálogo (etapa 6). Atributos: NULL = o código padrão do desktop; vazio = não envia
        conjuntoAtributos: Number(l.CONJUNTO_ATRIBUTOS_ID) || null,
        categoriaRaiz: Number(l.CATEGORIA_RAIZ_ID) || 2,
        enviarFotos: texto(l.ENVIAR_FOTOS).toUpperCase() !== 'N',
        atributoMarca: texto(l.ATRIBUTO_MARCA) || 'manufacturer',
        atributoLargura: atributo(l.ATRIBUTO_LARGURA, 'correios_width'),
        atributoAltura: atributo(l.ATRIBUTO_ALTURA, 'correios_height'),
        atributoComprimento: atributo(l.ATRIBUTO_COMPRIMENTO, 'correios_depth'),
        atributoCodigoBarras: atributo(l.ATRIBUTO_CODIGO_BARRAS, 'codigo_de_barras'),
        caracteristicaLargura: Number(l.CARACTERISTICA_LARGURA_ID) || null,
        caracteristicaAltura: Number(l.CARACTERISTICA_ALTURA_ID) || null,
        caracteristicaComprimento: Number(l.CARACTERISTICA_COMPRIMENTO_ID) || null,
        fatorPeso: Number(l.FATOR_PESO_PRODUTO) > 0 ? Number(l.FATOR_PESO_PRODUTO) : null,
    };
}

/** Código de atributo da loja: NULL/undefined = o padrão do desktop; texto vazio = não enviar. */
function atributo(v, padrao) {
    if (v === null || v === undefined) return padrao;
    return texto(v);
}

/** A configuração tem o necessário para autenticar? */
function acessoCompleto(conf) {
    if (!conf || !conf.urlRest) return false;
    if (conf.autenticacao === 'OAUTH') return ['consumerKey', 'consumerSecret', 'accessToken', 'tokenSecret'].every((k) => conf.oauth[k]);
    return !!conf.token;
}

/** O que a tela vê (sem nenhum segredo). */
function paraTela(conf, l) {
    if (!conf) return null;
    return {
        empresa_id: conf.empresaId,
        ativo: conf.ativo ? 'S' : 'N',
        processado_por: conf.processadoPor,
        url: conf.url,
        url_rest: conf.urlRest,
        autenticacao: conf.autenticacao,
        possui_token: !!conf.token,
        token_do_desktop: conf.tokenDoDesktop,
        possui_consumer_key: !!conf.oauth.consumerKey,
        possui_consumer_secret: !!conf.oauth.consumerSecret,
        possui_access_token: !!conf.oauth.accessToken,
        possui_token_secret: !!conf.oauth.tokenSecret,
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        website_id: conf.websiteId,
        modo_estoque: conf.modoEstoque,
        fonte_estoque: conf.fonteEstoque,
        tipo_recebimento_padrao_id: conf.tipoRecebimentoPadrao,
        forma_pagamento_padrao_id: conf.formaPagamentoPadrao,
        ultima_leitura_pedidos: conf.ultimaLeituraPedidos,
        automatica_desktop: conf.automatica ? 'S' : 'N',
        tabela_preco_pedido_id: conf.tabelaPrecoPedido,
        vendedor_padrao_id: conf.vendedorPadrao,
        setor_pedido_id: conf.setorPedido,
        transportadora_padrao_id: conf.transportadoraPadrao,
        frete_pedido: conf.fretePedido,
        atributo_documento: conf.atributoDocumento,
        transportadora_por_estado: conf.transportadoraPorEstado ? 'S' : 'N',
        integrar_estoque: conf.integrarEstoque ? 'S' : 'N',
        integrar_preco: conf.integrarPreco ? 'S' : 'N',
        calculo_estoque: conf.calculoEstoque,
        formula_estoque: conf.formulaEstoque,
        conferencia_noturna: conf.conferenciaNoturna ? 'S' : 'N',
        ultima_conferencia: conf.ultimaConferencia,
        enviar_fatura: conf.enviarFatura ? 'S' : 'N',
        comentario_faturado: conf.comentarioFaturado ? 'S' : 'N',
        status_faturado: conf.statusFaturado,
        notificar_cliente: conf.notificarCliente ? 'S' : 'N',
        enviar_rastreio: conf.enviarRastreio ? 'S' : 'N',
        enviado_ao_faturar: conf.enviadoAoFaturar ? 'S' : 'N',
        enviar_cancelamento: conf.enviarCancelamento ? 'S' : 'N',
        conjunto_atributos_id: conf.conjuntoAtributos,
        categoria_raiz_id: conf.categoriaRaiz,
        enviar_fotos: conf.enviarFotos ? 'S' : 'N',
        atributo_marca: conf.atributoMarca,
        atributo_largura: conf.atributoLargura,
        atributo_altura: conf.atributoAltura,
        atributo_comprimento: conf.atributoComprimento,
        atributo_codigo_barras: conf.atributoCodigoBarras,
        caracteristica_largura_id: conf.caracteristicaLargura,
        caracteristica_altura_id: conf.caracteristicaAltura,
        caracteristica_comprimento_id: conf.caracteristicaComprimento,
        fator_peso: conf.fatorPeso,
        data_alteracao_web: l ? l.DATA_ALTERACAO_WEB || null : null,
    };
}

// ------------------------------------------------------------------------------------------- banco

function db() {
    return { principal: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

/** Linha da empresa (com segredos — uso interno) ou null. */
async function linha(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    const [l] = await principal.query(`
        SELECT ID, EMPRESA_ID, ATIVO, CONVERT(URL USING utf8) AS URL, CONVERT(TOKEN USING utf8) AS TOKEN, INTEGRACAO_AUTOMATICA,
               TIPO_RECEBIMENTO_PEDIDO_ID, FORMA_PAGAMENTO_PEDIDO_ID, PROCESSADO_POR, AUTENTICACAO, CREDENCIAIS_WEB, WEBSITE_ID,
               MODO_ESTOQUE, FONTE_ESTOQUE, DATE_FORMAT(ULTIMA_LEITURA_PEDIDOS, '%Y-%m-%d %H:%i:%s') AS ULTIMA_LEITURA_PEDIDOS, DATA_ALTERACAO_WEB,
               TABELA_PRECO_PEDIDO_ID, VENDEDOR_PADRAO_ID, SETOR_PEDIDO_ID, TRANSPORTADORA_PADRAO_ID, FRETE_PEDIDO, ATRIBUTO_DOCUMENTO,
               INTEGRA_TRANSPORTADORA_ESTADO, INTEGRAR_ESTOQUE, INTEGRAR_PRECO, SINCRONIZAR_ESTOQUE, CONVERT(FORMULA_ESTOQUE USING utf8) AS FORMULA_ESTOQUE,
               ATUALIZA_PEDIDO_ENVIADO_FATURAR, ENVIAR_FATURA, COMENTARIO_FATURADO, STATUS_FATURADO, NOTIFICAR_CLIENTE, ENVIAR_RASTREIO,
               ENVIAR_CANCELAMENTO, CONFERENCIA_NOTURNA, DATE_FORMAT(ULTIMA_CONFERENCIA, '%Y-%m-%d %H:%i:%s') AS ULTIMA_CONFERENCIA,
               CONJUNTO_ATRIBUTOS_ID, CATEGORIA_RAIZ_ID, ENVIAR_FOTOS, ATRIBUTO_MARCA, ATRIBUTO_LARGURA, ATRIBUTO_ALTURA, ATRIBUTO_COMPRIMENTO,
               ATRIBUTO_CODIGO_BARRAS, CARACTERISTICA_LARGURA_ID, CARACTERISTICA_ALTURA_ID, CARACTERISTICA_COMPRIMENTO_ID, FATOR_PESO_PRODUTO
          FROM ${bancoEmpresa.banco('principal')}.integracao_magento2
         WHERE EMPRESA_ID = :empresaId
         ORDER BY (ATIVO = 'S') DESC, ID
         LIMIT 1
    `, { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 }, transaction });
    return l || null;
}

/** Configuração da empresa (com segredos — uso interno) ou null. */
async function configuracao(empresaId) {
    return montar(await linha(empresaId));
}

/** Empresas com a integração ativa e processada pela web (para as rotinas das próximas etapas). */
async function empresasDaWeb() {
    const { principal, bancoEmpresa } = db();
    const ids = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_magento2
        WHERE ATIVO = 'S' AND PROCESSADO_POR = 'WEB' ORDER BY EMPRESA_ID`, { type: QueryTypes.SELECT });
    const lista = [];
    for (const { id } of ids) lista.push(await configuracao(id));
    return lista.filter(Boolean);
}

/** De-para de pagamento da empresa: [{ id, metodo, descricao, tipo_recebimento_id, forma_pagamento_id }]. */
async function deparaPagamentos(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT ID AS id, METODO AS metodo, DESCRICAO AS descricao, TIPO_RECEBIMENTO_ID AS tipo_recebimento_id,
            FORMA_PAGAMENTO_ID AS forma_pagamento_id, DATE_FORMAT(DATA_ALTERACAO, '%Y-%m-%d %H:%i') AS data_alteracao
          FROM ${bancoEmpresa.banco('principal')}.integracao_magento2_pagamento WHERE EMPRESA_ID = :empresa ORDER BY METODO`,
    { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) || 0 }, transaction });
}

/** Setores de estoque da integração (integracao_magento2_setor_est, lista do desktop): [{ setor, nome }]. */
async function setoresEstoque(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT s.SETOR_ESTOQUE_ID AS setor, TRIM(st.NOME) AS nome FROM ${bancoEmpresa.banco('principal')}.integracao_magento2_setor_est s
        LEFT JOIN ${bancoEmpresa.banco('principal')}.setores st ON st.CODIGO = s.SETOR_ESTOQUE_ID
        WHERE s.INTEGRACAO_MAGENTO2_ID = :id ORDER BY s.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

/**
 * Tabelas de preços da integração × grupo de cliente da loja (integracao_magento2_tabela_preco, lista do desktop):
 * [{ tabela, grupo, descricao }]. Grupo vazio = preço base do produto (como o desktop: só a 1ª sem grupo vale).
 */
async function tabelasPreco(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    const linhas = await principal.query(`SELECT t.TABELA_PRECO_ID AS tabela, TRIM(t.GRUPO_MAGENTO_ID) AS grupo, TRIM(tp.DESCRICAO) AS descricao
        FROM ${bancoEmpresa.banco('principal')}.integracao_magento2_tabela_preco t
        LEFT JOIN ${bancoEmpresa.banco('publico')}.tab_precos tp ON tp.CODIGO = t.TABELA_PRECO_ID
        WHERE t.INTEGRACAO_MAGENTO2_ID = :id ORDER BY t.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
    return linhas.map((l) => ({ tabela: Number(l.tabela), grupo: texto(l.grupo), descricao: l.descricao || '' }));
}

/** Característica da grade → código do atributo configurável na loja (integracao_magento2_atributo): Map(carac → código). */
async function atributosGrade(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    let linhas = [];
    try {
        linhas = await principal.query(`SELECT a.CARACTERISTICA_ID AS carac, TRIM(a.ATRIBUTO) AS atributo FROM ${bancoEmpresa.banco('principal')}.integracao_magento2_atributo a
            WHERE a.EMPRESA_ID = :empresa ORDER BY a.CARACTERISTICA_ID`, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) || 0 }, transaction });
    } catch (e) { linhas = []; }
    return new Map(linhas.filter((l) => texto(l.atributo)).map((l) => [Number(l.carac), texto(l.atributo)]));
}

module.exports = {
    atributosGrade, atributo,
    CAMPOS_SEGREDO, AUTENTICACOES, MODOS_ESTOQUE, FRETES, CALCULOS_ESTOQUE, ErroConfiguracao, setoresEstoque, tabelasPreco,
    ambienteCifra, cifraDisponivel, cifrarCredenciais, decifrarCredenciais, urlRest, montar, acessoCompleto, paraTela,
    linha, configuracao, empresasDaWeb, deparaPagamentos,
};
