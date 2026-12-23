const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * Wapstore — configuração por empresa (tabela do desktop ${DB_PREFIX}_principal.integracao_wapstore, uma linha por
 * empresa, + colunas da web), setores do estoque (integracao_wapstore_setor_estoq), ligação da forma de pagamento
 * (tipo_recebimento_sax_wapstore) e do cupom com o vendedor (vendedores_sax_wapstore). Docs: docs/integracao_wapstore/.
 *
 * Acesso (acesso.js): a loja dá uma chave da API (apiKey) e uma chave secreta (secretKey), trocadas por um acesso de 30
 * minutos. A web guarda os três cifrados em CREDENCIAIS_WEB (AES-256-GCM, services/marketplace/mercado_livre/cripto.js,
 * contexto WAPSTORE:<empresa>). Chave: WAPSTORE_CHAVE_CRIPTOGRAFIA (ou, sem ela, MARKETPLACE_CHAVE_CRIPTOGRAFIA), fora do
 * banco. O que não houver na web vale da coluna do desktop (TOKEN = apiKey, SENHA = secretKey), que a web só lê. Os
 * segredos não saem desta camada: as telas recebem só "possui_..." e a situação do acesso (paraTela).
 *
 * VALIDADE_AUTHORIZATION_TOKEN é timestamp com ON UPDATE CURRENT_TIMESTAMP: todo UPDATE nesta tabela precisa regravar o
 * próprio valor (MANTER_VALIDADE), senão um acesso vencido do desktop passaria por válido.
 *
 * Sem uso na web: CARACTERISTICA_COR_ID e ADICIONAL_* (o desktop também não usa), HORA_ENVIO_ESTOQUE_AUTOMATICO (trocada
 * pela conferência noturna) e os campos da Estoca.
 */

const CAMPOS_SEGREDO = ['api_key', 'secret_key', 'access_token', 'access_validade'];
const CALCULOS_ESTOQUE = ['ESTOQUE_ATUAL', 'ESTOQUE_REAL', 'ESTOQUE_CUSTOMIZADO'];
const SINCRONIZACOES = ['AUTOMATICA', 'MANUAL', 'DESATIVADA'];
const FORMATOS_ACESSO = ['CORPO', 'CABECALHO'];
const FORMATOS_PRODUTO = ['SKU', 'ID_MAIS_CARACTERISTICA'];
const DESCRICOES = ['DESCRICAO_ECOMMERCE', 'DESCRICAO_HTML'];
const CODIGOS_ESTOQUE = ['CODIGO', 'IDENTIFICACAO_1', 'IDENTIFICACAO_2', 'WAPSTORE_ID'];
const MANTER_VALIDADE = 'VALIDADE_AUTHORIZATION_TOKEN = VALIDADE_AUTHORIZATION_TOKEN';

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const contexto = (empresaId) => `WAPSTORE:${Number(empresaId) || 0}`;
const sn = (v, padrao) => { const t = texto(v).toUpperCase(); return t === 'S' ? true : (t === 'N' ? false : padrao); };
const opcao = (v, lista, padrao) => { const t = texto(v).toUpperCase(); return lista.includes(t) ? t : padrao; };

function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.WAPSTORE_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.WAPSTORE_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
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
        throw new ErroConfiguracao('A chave de criptografia das integrações não está configurada no servidor da API (WAPSTORE_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.', { semChave: true });
    }
}

function decifrarCredenciais(empresaId, valor, env = process.env) {
    if (!texto(valor)) return {};
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env)) || '{}');
        return Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(obj[k])).map((k) => [k, texto(obj[k])]));
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler o acesso gravado da Wapstore (chave de criptografia diferente). Informe de novo a chave da API e a chave secreta da loja.', { credenciais: true });
    }
}

/** URL base da API (sem barra no fim). */
const urlBase = (url) => texto(url).replace(/\/+$/, '');

/** Data e hora "AAAA-MM-DD HH:MM:SS" (horário de Brasília) → instante, ou 0. */
function instante(v) {
    const m = texto(v).match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?/);
    if (!m || m[1] < '2000-01-01') return 0;
    return Date.parse(`${m[1]}T${m[2]}${m[3] || ':00'}-03:00`) || 0;
}

/** Monta a configuração (com segredos — uso interno) a partir da linha do banco. */
function montar(l, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID);
    let cred = {};
    let erroCredenciais = null;
    try { cred = decifrarCredenciais(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    return {
        id: l.ID,
        empresaId,
        ativo: l.ATIVO === 'S',
        processadoPor: texto(l.PROCESSADO_POR).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP',
        url: texto(l.URL),
        urlBase: urlBase(l.URL),
        acesso: {
            apiKey: cred.api_key || texto(l.TOKEN),
            secretKey: cred.secret_key || texto(l.SENHA),
            token: cred.access_token || '', tokenAte: instante(cred.access_validade),
            tokenDesktop: texto(l.AUTHORIZATION_TOKEN), tokenDesktopAte: instante(l.VALIDADE_AUTHORIZATION_TOKEN),
            doDesktop: !cred.api_key && !!texto(l.TOKEN),
            recusadoEm: instante(l.ACESSO_RECUSADO_EM),
        },
        erroCredenciais,
        formatoAcesso: opcao(l.FORMATO_AUTHORIZATION_TOKEN, FORMATOS_ACESSO, 'CABECALHO'),
        automaticaDesktop: l.INTEGRACAO_AUTOMATICA_ATIVA === 'S',
        // Pedidos
        sincronizarPedidos: opcao(l.SINCRONIZAR_PEDIDO, SINCRONIZACOES, 'AUTOMATICA'),
        pedidoFila: l.INTEGRAR_PEDIDO_FILA === 'S',
        limitePedidos: Number(l.LIMITE_PEDIDOS) || null,
        quantidadeCancelados: Math.min(100, Number(l.QUANTIDADE_PEDIDOS_CANCELADOS) || 100),
        statusOrcamento: Number(l.STATUS_ORCAMENTO_ID) || null,
        statusPedido: Number(l.STATUS_PEDIDO_ID) || null,
        statusCancelado: Number(l.STATUS_PEDIDO_CANCELADO_ID) || null,
        statusFinal: Number(l.STATUS_PEDIDO_FINAL_ID) || null,
        consultarFinal: l.CONSULTAR_STATUS_PEDIDOS === 'S',
        statusSax: Number(l.STATUS_PEDIDO_PADRAO_ID) || null,
        tipoRecebimentoPadrao: Number(l.TIPO_RECEBIMENTO_ID) || null,
        formaPagamentoPadrao: Number(l.FORMA_PAGAMENTO_ID) || null,
        utilizarVendedorPadrao: l.UTILIZAR_VENDEDOR_PADRAO === 'S',
        vendedorPadrao: Number(l.VENDEDOR_PADRAO_ID) || null,
        semFilial: l.INTEGRAR_PEDIDO_SEM_FILIAL === 'S',
        setorPedido: Number(l.SETOR_ESTOQUE_PEDIDO_PADRAO_ID) || null,
        tabelaPrecoPedido: Number(l.TABELA_PRECO_PEDIDO_ID) || null,
        fretePedido: sn(l.FRETE_CIF, true) ? 'C' : 'F',
        freteZerado: l.FRETE_ZERADO === 'S',
        separarProdutos: l.SEPARAR_PRODUTOS_PEDIDO === 'S',
        ipiIncluso: l.VERIFICAR_IPI_IMPORTAR_PEDIDO === 'S',
        estoqueAoImportar: l.INTEGRA_ESTOQUE_IMPORTAR_PEDIDO === 'S',
        // Estoque e preço
        integrarEstoque: l.INTEGRAR_ESTOQUE === 'S',
        calculoEstoque: opcao(l.SINCRONIZAR_ESTOQUE, CALCULOS_ESTOQUE, 'ESTOQUE_ATUAL'),
        formulaEstoque: texto(l.FORMULA_ESTOQUE),
        codigoEstoque: opcao(l.CODIGO_PRODUTO_ESTOQUE, CODIGOS_ESTOQUE, 'IDENTIFICACAO_1'),
        integrarPreco: sn(l.INTEGRAR_PRECO_PRODUTO, true),
        integrarPrecoGrade: sn(l.INTEGRAR_PRECO_GRADE, true),
        integrarPrecoKit: l.INTEGRAR_PRECO_PADRONIZADO === 'S',
        tabelaPreco: Number(l.TABELA_PRECO_ID) || null,
        tabelaEspecial: Number(l.TABELA_PRECO_ESPECIAL_ID) || null,
        conferenciaNoturna: sn(l.CONFERENCIA_NOTURNA, false),
        ultimaConferencia: l.ULTIMA_CONFERENCIA || null,
        // Produto e fotos
        integrarProduto: l.INTEGRAR_PRODUTO === 'S',
        integrarGrade: sn(l.INTEGRAR_GRADE, true),
        integrarKit: l.INTEGRAR_PADRONIZADO === 'S',
        alterarProduto: l.ALTERAR_PRODUTO === 'S',
        integrarFoto: sn(l.INTEGRAR_FOTO_PRODUTO, true),
        formatoProduto: opcao(l.FORMATO_PRODUTO, FORMATOS_PRODUTO, 'SKU'),
        descricaoProduto: opcao(l.DESCRICAO_PRODUTO, DESCRICOES, 'DESCRICAO_ECOMMERCE'),
        fatorPeso: Number(l.FATOR_PESO_PRODUTO) > 0 ? Number(l.FATOR_PESO_PRODUTO) : 1,
        caracteristicaTamanho: Number(l.CARACTERISTICA_TAMANHO_ID) || null,
        caracteristicaLargura: Number(l.CARACTERISTICA_LARGURA_ID) || null,
        caracteristicaAltura: Number(l.CARACTERISTICA_ALTURA_ID) || null,
        caracteristicaComprimento: Number(l.CARACTERISTICA_COMPRIMENTO_ID) || null,
        // Retorno
        integrarNota: sn(l.INTEGRAR_NOTA_FISCAL, true),
        enviadoAoFaturar: sn(l.PEDIDO_ENVIADO_AO_FATURAR, true),
        integrarReversa: l.INTEGRAR_POSTAGEM_REVERSA === 'S',
    };
}

/** Situação do acesso para a tela e para a rotina: sem_acesso | recusado | valido (a loja não recusou as chaves). */
function situacaoAcesso(conf) {
    const a = conf && conf.acesso;
    if (!a || !a.apiKey || !a.secretKey) return 'sem_acesso';
    return a.recusadoEm ? 'recusado' : 'valido';
}

/** A configuração tem o necessário para chamar a loja? */
const acessoCompleto = (conf) => !!(conf && conf.urlBase && situacaoAcesso(conf) === 'valido');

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
        formato_acesso: conf.formatoAcesso,
        possui_api_key: !!conf.acesso.apiKey,
        possui_secret_key: !!conf.acesso.secretKey,
        acesso_do_desktop: conf.acesso.doDesktop,
        situacao_acesso: situacaoAcesso(conf),
        acesso_recusado_em: dataHoraLocal(conf.acesso.recusadoEm),
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        automatica_desktop: s(conf.automaticaDesktop),
        sincronizar_pedidos: conf.sincronizarPedidos,
        pedido_fila: s(conf.pedidoFila),
        limite_pedidos: conf.limitePedidos,
        quantidade_cancelados: conf.quantidadeCancelados,
        status_orcamento_id: conf.statusOrcamento,
        status_pedido_id: conf.statusPedido,
        status_cancelado_id: conf.statusCancelado,
        status_final_id: conf.statusFinal,
        consultar_final: s(conf.consultarFinal),
        status_sax_id: conf.statusSax,
        tipo_recebimento_padrao_id: conf.tipoRecebimentoPadrao,
        forma_pagamento_padrao_id: conf.formaPagamentoPadrao,
        utilizar_vendedor_padrao: s(conf.utilizarVendedorPadrao),
        vendedor_padrao_id: conf.vendedorPadrao,
        pedido_sem_filial: s(conf.semFilial),
        setor_pedido_id: conf.setorPedido,
        tabela_preco_pedido_id: conf.tabelaPrecoPedido,
        frete_cif: s(conf.fretePedido === 'C'),
        frete_zerado: s(conf.freteZerado),
        separar_produtos: s(conf.separarProdutos),
        ipi_incluso: s(conf.ipiIncluso),
        estoque_ao_importar: s(conf.estoqueAoImportar),
        integrar_estoque: s(conf.integrarEstoque),
        calculo_estoque: conf.calculoEstoque,
        formula_estoque: conf.formulaEstoque,
        codigo_estoque: conf.codigoEstoque,
        integrar_preco: s(conf.integrarPreco),
        integrar_preco_grade: s(conf.integrarPrecoGrade),
        integrar_preco_kit: s(conf.integrarPrecoKit),
        tabela_preco_id: conf.tabelaPreco,
        tabela_especial_id: conf.tabelaEspecial,
        conferencia_noturna: s(conf.conferenciaNoturna),
        ultima_conferencia: conf.ultimaConferencia,
        integrar_produto: s(conf.integrarProduto),
        integrar_grade: s(conf.integrarGrade),
        integrar_kit: s(conf.integrarKit),
        alterar_produto: s(conf.alterarProduto),
        integrar_foto: s(conf.integrarFoto),
        formato_produto: conf.formatoProduto,
        descricao_produto: conf.descricaoProduto,
        fator_peso: conf.fatorPeso,
        caracteristica_tamanho_id: conf.caracteristicaTamanho,
        caracteristica_largura_id: conf.caracteristicaLargura,
        caracteristica_altura_id: conf.caracteristicaAltura,
        caracteristica_comprimento_id: conf.caracteristicaComprimento,
        integrar_nota: s(conf.integrarNota),
        enviado_ao_faturar: s(conf.enviadoAoFaturar),
        integrar_reversa: s(conf.integrarReversa),
        data_alteracao_web: l ? l.DATA_ALTERACAO_WEB || null : null,
    };
}

// ------------------------------------------------------------------------------------------- banco

function db() {
    return { principal: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

const TEXTOS = ['URL', 'TOKEN', 'SENHA', 'AUTHORIZATION_TOKEN', 'FORMULA_ESTOQUE'];
const DATAS = ['VALIDADE_AUTHORIZATION_TOKEN', 'ACESSO_RECUSADO_EM', 'ULTIMA_CONFERENCIA'];
const COLUNAS = `ID, EMPRESA_ID, ATIVO, INTEGRACAO_AUTOMATICA_ATIVA, PROCESSADO_POR, CREDENCIAIS_WEB, FORMATO_AUTHORIZATION_TOKEN, SINCRONIZAR_PEDIDO, INTEGRAR_PEDIDO_FILA,
    LIMITE_PEDIDOS, QUANTIDADE_PEDIDOS_CANCELADOS, STATUS_ORCAMENTO_ID, STATUS_PEDIDO_ID, STATUS_PEDIDO_CANCELADO_ID, STATUS_PEDIDO_FINAL_ID, CONSULTAR_STATUS_PEDIDOS,
    STATUS_PEDIDO_PADRAO_ID, TIPO_RECEBIMENTO_ID, FORMA_PAGAMENTO_ID, UTILIZAR_VENDEDOR_PADRAO, VENDEDOR_PADRAO_ID, INTEGRAR_PEDIDO_SEM_FILIAL,
    SETOR_ESTOQUE_PEDIDO_PADRAO_ID, TABELA_PRECO_PEDIDO_ID, FRETE_CIF, FRETE_ZERADO, SEPARAR_PRODUTOS_PEDIDO, VERIFICAR_IPI_IMPORTAR_PEDIDO, INTEGRA_ESTOQUE_IMPORTAR_PEDIDO,
    INTEGRAR_ESTOQUE, SINCRONIZAR_ESTOQUE, CODIGO_PRODUTO_ESTOQUE, INTEGRAR_PRECO_PRODUTO, INTEGRAR_PRECO_GRADE, INTEGRAR_PRECO_PADRONIZADO, TABELA_PRECO_ID,
    TABELA_PRECO_ESPECIAL_ID, CONFERENCIA_NOTURNA, INTEGRAR_PRODUTO, INTEGRAR_GRADE, INTEGRAR_PADRONIZADO, ALTERAR_PRODUTO, INTEGRAR_FOTO_PRODUTO, FORMATO_PRODUTO,
    DESCRICAO_PRODUTO, FATOR_PESO_PRODUTO, CARACTERISTICA_TAMANHO_ID, CARACTERISTICA_LARGURA_ID,
    CARACTERISTICA_ALTURA_ID, CARACTERISTICA_COMPRIMENTO_ID, INTEGRAR_NOTA_FISCAL, PEDIDO_ENVIADO_AO_FATURAR, INTEGRAR_POSTAGEM_REVERSA,
    ${TEXTOS.map((c) => `CONVERT(${c} USING utf8) AS ${c}`).join(', ')},
    ${DATAS.map((c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s') AS ${c}`).join(', ')}, DATA_ALTERACAO_WEB`;

/** Linha da empresa (com segredos — uso interno) ou null. */
async function linha(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    const [l] = await principal.query(`SELECT ${COLUNAS} FROM ${bancoEmpresa.banco('principal')}.integracao_wapstore
         WHERE EMPRESA_ID = :empresaId ORDER BY (ATIVO = 'S') DESC, ID LIMIT 1`,
    { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 }, transaction });
    return l || null;
}

async function configuracao(empresaId) {
    return montar(await linha(empresaId));
}

/** Empresas com a integração ativa e processada pela web (rotinas agendadas). */
async function empresasDaWeb(transaction) {
    const { principal, bancoEmpresa } = db();
    const ids = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_wapstore
        WHERE ATIVO = 'S' AND PROCESSADO_POR = 'WEB' ORDER BY EMPRESA_ID`, { type: QueryTypes.SELECT, transaction });
    const lista = [];
    for (const { id } of ids) lista.push(montar(await linha(id, transaction)));
    return lista.filter(Boolean);
}

/** Ligação das formas de pagamento: [{ id, forma, canal, tipo_recebimento_id }]. */
async function deparaPagamentos(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT ID AS id, TRIM(CONVERT(WAPSTORE_ID USING utf8)) AS forma, NULLIF(TRIM(CONVERT(IFNULL(CANAL_LOJA_WAPSTORE_ID, '') USING utf8)), '') AS canal,
            NULLIF(TIPO_RECEBIMENTO_ID, 0) AS tipo_recebimento_id
          FROM ${bancoEmpresa.banco('principal')}.tipo_recebimento_sax_wapstore WHERE INTEGRACAO_WAPSTORE_ID = :id ORDER BY WAPSTORE_ID, CANAL_LOJA_WAPSTORE_ID, ID`,
    { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

/** Setores de estoque da integração: [{ setor, nome }]. */
async function setoresEstoque(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT s.SETOR_ESTOQUE_ID AS setor, TRIM(MAX(st.NOME)) AS nome FROM ${bancoEmpresa.banco('principal')}.integracao_wapstore_setor_estoq s
        LEFT JOIN ${bancoEmpresa.banco('principal')}.setores st ON st.CODIGO = s.SETOR_ESTOQUE_ID
        WHERE s.INTEGRACAO_WAPSTORE_ID = :id GROUP BY s.SETOR_ESTOQUE_ID ORDER BY MIN(s.ID)`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

module.exports = {
    CAMPOS_SEGREDO, CALCULOS_ESTOQUE, SINCRONIZACOES, FORMATOS_ACESSO, FORMATOS_PRODUTO, DESCRICOES, CODIGOS_ESTOQUE, MANTER_VALIDADE, ErroConfiguracao,
    ambienteCifra, cifraDisponivel, cifrarCredenciais, decifrarCredenciais, urlBase, instante, montar, situacaoAcesso, acessoCompleto, paraTela,
    linha, configuracao, empresasDaWeb, deparaPagamentos, setoresEstoque,
};
