const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * Commerceplus — configuração por empresa (tabela do desktop ${DB_PREFIX}_principal.integracao_commerceplus, uma linha
 * por empresa, + colunas da web), lista do desktop integracao_commerceplus_setor_e (setores do estoque) e
 * integracao_commerceplus_pagamento (de-para, só da web). Levantamento e decisões: docs/integracao_commerceplus/.
 *
 * Acesso como o desktop: usuário e senha nos cabeçalhos da API e, para as fotos, um FTP (opcional). A web grava os
 * quatro cifrados em CREDENCIAIS_WEB (AES-256-GCM, utilitário services/marketplace/mercado_livre/cripto.js, contexto
 * COMMERCEPLUS:<empresa> como dado autenticado). Chave: COMMERCEPLUS_CHAVE_CRIPTOGRAFIA (ou, sem ela,
 * MARKETPLACE_CHAVE_CRIPTOGRAFIA), fora do banco. O que não tiver sido informado na web vale da coluna do desktop (USER,
 * PASSWORD, USUARIO_SERVIDOR_FTP, SENHA_SERVIDOR_FTP) — a web nunca grava nelas. As senhas não saem desta camada: as
 * telas recebem só "possui_senha" (paraTela).
 *
 * Colunas do desktop reaproveitadas com o mesmo sentido: ATIVO, URL, SINCRONIZAR_PEDIDOS, SINCRONIZAR_ORCAMENTOS,
 * TIPO_RECEBIMENTO_PEDIDO_ID, TIPO_RECEBIMEN_CARTAO_PEDIDO_ID, FORMA_PAGAMENTO_PEDIDO_ID, TABELA_PRECO_PEDIDO_ID,
 * TABELA_PRECO_PRODUTO_ID, SEPARAR_PRODUTOS_PEDIDO, INTEGRA_ESTOQUE_SINCRONIZAR_PED, SINCRONIZAR_ESTOQUE +
 * FORMULA_ESTOQUE, CARACTERISTICA_*_ID (medidas), NPM, SERVIDOR_FTP/TLS/SSL/URL_IMAGENS_FTP e INTEGRACAO_AUTOMATICA
 * (serviço do desktop). As sem uso no desktop (TABELA_PRECO_ID, SINCRONIZAR_CANCELADOS, ATUALIZA_PEDIDO_ENVIADO_FATURAR)
 * não aparecem na web.
 */

const CAMPOS_SEGREDO = ['usuario', 'senha', 'ftp_usuario', 'ftp_senha'];
const FRETES = ['C', 'F', 'T', 'R', 'D', 'S'];
const CALCULOS_ESTOQUE = ['ESTOQUE_ATUAL', 'ESTOQUE_REAL', 'ESTOQUE_CUSTOMIZADO'];

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const contexto = (empresaId) => `COMMERCEPLUS:${Number(empresaId) || 0}`;
const sn = (v, padrao) => { const t = texto(v).toUpperCase(); return t === 'S' ? true : (t === 'N' ? false : padrao); };

function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.COMMERCEPLUS_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.COMMERCEPLUS_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
    };
}

function cifraDisponivel(env = process.env) {
    try { cripto.chaves(ambienteCifra(env)); return true; } catch (e) { return false; }
}

function cifrarCredenciais(empresaId, credenciais, env = process.env) {
    const limpo = Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(credenciais && credenciais[k])).map((k) => [k, texto(credenciais[k])]));
    if (!Object.keys(limpo).length) return null;
    try {
        return cripto.cifrar(JSON.stringify(limpo), contexto(empresaId), ambienteCifra(env));
    } catch (e) {
        throw new ErroConfiguracao('A chave de criptografia das integrações não está configurada no servidor da API (COMMERCEPLUS_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.', { semChave: true });
    }
}

function decifrarCredenciais(empresaId, valor, env = process.env) {
    if (!texto(valor)) return {};
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env)) || '{}');
        return Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(obj[k])).map((k) => [k, texto(obj[k])]));
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler o acesso gravado da Commerceplus (chave de criptografia diferente). Informe o usuário e a senha de novo.', { credenciais: true });
    }
}

/** URL base da API (sem barra no fim). Não há endereço padrão; o /v1 no fim é tirado (os caminhos já o levam). */
function urlBase(url) {
    return texto(url).replace(/\/+$/, '').replace(/\/v1$/i, '');
}

/** Monta a configuração (com segredos — uso interno) a partir da linha do banco. */
function montar(l, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID);
    let credenciais = {};
    let erroCredenciais = null;
    try { credenciais = decifrarCredenciais(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    const desktop = { usuario: texto(l.USER), senha: texto(l.PASSWORD), ftp_usuario: texto(l.USUARIO_SERVIDOR_FTP), ftp_senha: texto(l.SENHA_SERVIDOR_FTP) };
    const valor = (k) => credenciais[k] || desktop[k];
    return {
        id: l.ID,
        empresaId,
        ativo: l.ATIVO === 'S',
        processadoPor: texto(l.PROCESSADO_POR).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP',
        url: texto(l.URL),
        urlBase: urlBase(l.URL),
        usuario: valor('usuario'),
        senha: valor('senha'),
        acessoDoDesktop: !credenciais.senha && !!desktop.senha,
        erroCredenciais,
        automatica: l.INTEGRACAO_AUTOMATICA === 'S',
        // Pedidos
        sincronizarPedidos: l.SINCRONIZAR_PEDIDOS === 'S',
        sincronizarOrcamentos: l.SINCRONIZAR_ORCAMENTOS === 'S',
        tipoRecebimentoPadrao: Number(l.TIPO_RECEBIMENTO_PEDIDO_ID) || null,
        tipoRecebimentoCartao: Number(l.TIPO_RECEBIMEN_CARTAO_PEDIDO_ID) || null,
        formaPagamentoPadrao: Number(l.FORMA_PAGAMENTO_PEDIDO_ID) || null,
        vendedorPadrao: Number(l.VENDEDOR_PADRAO_ID) || null,
        setorPedido: Number(l.SETOR_PEDIDO_ID) || null,
        tabelaPrecoPedido: Number(l.TABELA_PRECO_PEDIDO_ID) || null,
        fretePedido: FRETES.includes(texto(l.FRETE_PEDIDO).toUpperCase()) ? texto(l.FRETE_PEDIDO).toUpperCase() : 'C',
        separarProdutos: l.SEPARAR_PRODUTOS_PEDIDO === 'S',
        estoqueAoImportar: l.INTEGRA_ESTOQUE_SINCRONIZAR_PED === 'S',
        enviarXml: sn(l.ENVIAR_XML, false),
        // Estoque e preço
        integrarEstoque: sn(l.INTEGRAR_ESTOQUE, true),
        calculoEstoque: CALCULOS_ESTOQUE.includes(texto(l.SINCRONIZAR_ESTOQUE).toUpperCase()) ? texto(l.SINCRONIZAR_ESTOQUE).toUpperCase() : 'ESTOQUE_ATUAL',
        formulaEstoque: texto(l.FORMULA_ESTOQUE),
        integrarPreco: sn(l.INTEGRAR_PRECO, true),
        tabelaPrecoProduto: Number(l.TABELA_PRECO_PRODUTO_ID) || null,
        conferenciaNoturna: sn(l.CONFERENCIA_NOTURNA, false),
        ultimaConferencia: l.ULTIMA_CONFERENCIA || null,
        // Produto e fotos
        integrarProduto: sn(l.INTEGRAR_PRODUTO, true),
        caracteristicaLargura: Number(l.CARACTERISTICA_LARGURA_ID) || null,
        caracteristicaAltura: Number(l.CARACTERISTICA_ALTURA_ID) || null,
        caracteristicaComprimento: Number(l.CARACTERISTICA_COMPRIMENTO_ID) || null,
        mpn: texto(l.NPM).toUpperCase() === 'IDENTIFICACAO_2' ? 'IDENTIFICACAO_2' : 'IDENTIFICACAO_1',
        ftpServidor: texto(l.SERVIDOR_FTP),
        ftpUsuario: valor('ftp_usuario'),
        ftpSenha: valor('ftp_senha'),
        ftpSeguro: l.TLS_SERVIDOR_FTP === 'S',
        ftpUrlImagens: texto(l.URL_IMAGENS_FTP),
    };
}

/** A configuração tem o necessário para chamar a loja? */
function acessoCompleto(conf) {
    return !!(conf && conf.urlBase && conf.usuario && conf.senha);
}

/** O que a tela vê (sem nenhum segredo). */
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
        acesso_do_desktop: conf.acessoDoDesktop,
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        automatica_desktop: s(conf.automatica),
        sincronizar_pedidos: s(conf.sincronizarPedidos),
        sincronizar_orcamentos: s(conf.sincronizarOrcamentos),
        tipo_recebimento_padrao_id: conf.tipoRecebimentoPadrao,
        tipo_recebimento_cartao_id: conf.tipoRecebimentoCartao,
        forma_pagamento_padrao_id: conf.formaPagamentoPadrao,
        vendedor_padrao_id: conf.vendedorPadrao,
        setor_pedido_id: conf.setorPedido,
        tabela_preco_pedido_id: conf.tabelaPrecoPedido,
        frete_pedido: conf.fretePedido,
        separar_produtos: s(conf.separarProdutos),
        estoque_ao_importar: s(conf.estoqueAoImportar),
        enviar_xml: s(conf.enviarXml),
        integrar_estoque: s(conf.integrarEstoque),
        calculo_estoque: conf.calculoEstoque,
        formula_estoque: conf.formulaEstoque,
        integrar_preco: s(conf.integrarPreco),
        tabela_preco_produto_id: conf.tabelaPrecoProduto,
        conferencia_noturna: s(conf.conferenciaNoturna),
        ultima_conferencia: conf.ultimaConferencia,
        integrar_produto: s(conf.integrarProduto),
        caracteristica_largura_id: conf.caracteristicaLargura,
        caracteristica_altura_id: conf.caracteristicaAltura,
        caracteristica_comprimento_id: conf.caracteristicaComprimento,
        mpn: conf.mpn,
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

const TEXTOS = ['URL', '`USER`', '`PASSWORD`', 'FORMULA_ESTOQUE', 'SERVIDOR_FTP', 'USUARIO_SERVIDOR_FTP', 'SENHA_SERVIDOR_FTP', 'URL_IMAGENS_FTP'];
const COLUNAS = `ID, EMPRESA_ID, ATIVO, INTEGRACAO_AUTOMATICA, PROCESSADO_POR, CREDENCIAIS_WEB, SINCRONIZAR_PEDIDOS, SINCRONIZAR_ORCAMENTOS,
    TIPO_RECEBIMENTO_PEDIDO_ID, TIPO_RECEBIMEN_CARTAO_PEDIDO_ID, FORMA_PAGAMENTO_PEDIDO_ID, VENDEDOR_PADRAO_ID, SETOR_PEDIDO_ID, TABELA_PRECO_PEDIDO_ID,
    FRETE_PEDIDO, SEPARAR_PRODUTOS_PEDIDO, INTEGRA_ESTOQUE_SINCRONIZAR_PED, ENVIAR_XML, INTEGRAR_ESTOQUE, SINCRONIZAR_ESTOQUE, INTEGRAR_PRECO,
    TABELA_PRECO_PRODUTO_ID, CONFERENCIA_NOTURNA, INTEGRAR_PRODUTO, CARACTERISTICA_LARGURA_ID, CARACTERISTICA_ALTURA_ID, CARACTERISTICA_COMPRIMENTO_ID,
    NPM, TLS_SERVIDOR_FTP, ${TEXTOS.map((c) => `CONVERT(${c} USING utf8) AS ${c}`).join(', ')},
    DATE_FORMAT(ULTIMA_CONFERENCIA, '%Y-%m-%d %H:%i:%s') AS ULTIMA_CONFERENCIA, DATA_ALTERACAO_WEB`;

/** Linha da empresa (com segredos — uso interno) ou null. */
async function linha(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    const [l] = await principal.query(`SELECT ${COLUNAS} FROM ${bancoEmpresa.banco('principal')}.integracao_commerceplus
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
    const ids = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_commerceplus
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
          FROM ${bancoEmpresa.banco('principal')}.integracao_commerceplus_pagamento WHERE EMPRESA_ID = :empresa ORDER BY FORMA`,
    { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) || 0 }, transaction });
}

/** Setores de estoque da integração (integracao_commerceplus_setor_e, lista do desktop): [{ setor, nome }]. */
async function setoresEstoque(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT s.SETOR_ESTOQUE_ID AS setor, TRIM(st.NOME) AS nome FROM ${bancoEmpresa.banco('principal')}.integracao_commerceplus_setor_e s
        LEFT JOIN ${bancoEmpresa.banco('principal')}.setores st ON st.CODIGO = s.SETOR_ESTOQUE_ID
        WHERE s.INTEGRACAO_COMMERCEPLUS_ID = :id ORDER BY s.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

module.exports = {
    CAMPOS_SEGREDO, FRETES, CALCULOS_ESTOQUE, ErroConfiguracao,
    ambienteCifra, cifraDisponivel, cifrarCredenciais, decifrarCredenciais, urlBase, montar, acessoCompleto, paraTela,
    linha, configuracao, empresasDaWeb, deparaPagamentos, setoresEstoque,
};
