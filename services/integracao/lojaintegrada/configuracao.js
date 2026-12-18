const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * Loja Integrada — configuração por empresa (tabela do desktop ${DB_PREFIX}_principal.integracao_lojaintegrada, uma
 * linha por empresa, + colunas da web) e de-para das formas de pagamento (integracao_lojaintegrada_pagamento, só da web).
 * Levantamento e decisões: docs/integracao_lojaintegrada/.
 *
 * Acesso: chave da API (chave_api, do lojista) e chave da aplicação (chave_aplicacao, do parceiro), na query string de
 * cada chamada, como o desktop. A web grava as duas cifradas em CREDENCIAIS_WEB (AES-256-GCM, utilitário
 * services/marketplace/mercado_livre/cripto.js, contexto LOJAINTEGRADA:<empresa> como dado autenticado). Chave:
 * LOJAINTEGRADA_CHAVE_CRIPTOGRAFIA (ou, sem ela, MARKETPLACE_CHAVE_CRIPTOGRAFIA), fora do banco. Sem credenciais da web
 * (empresa configurada só no desktop), valem as colunas do desktop CHAVE_API/CHAVE_APLICACAO — a web nunca grava nelas.
 * Nenhum segredo sai desta camada: as telas recebem só "configurado" (paraTela).
 *
 * Colunas do desktop reaproveitadas com o mesmo sentido: ATIVO, URL, TIPO_RECEBIMENTO_PEDIDO_ID, FORMA_PAGAMENTO_PEDIDO_ID,
 * TABELA_PRECO_PEDIDO_ID, VENDEDOR_PADRAO_ID, TABELA_PRECO_PRODUTO_ID (preço enviado), SINCRONIZAR_ESTOQUE + FORMULA_ESTOQUE,
 * SINCRONIZAR_PEDIDOS (pagos), SINCRONIZAR_PEDIDOS_ORCAMENTOS (pagos entram como PEDIDO ou ORCAMENTO), SINCRONIZAR_ORCAMENTOS
 * (aguardando pagamento), SINCRONIZAR_CANCELADOS (agora usada: cancela no SAX), INTEGRA_TRANSPORTADORA_ESTADO,
 * ATUALIZA_PEDIDO_ENVIADO_FATURAR, DATA_HORA_ULTIMO_PEDIDO (última data_modificacao lida). As colunas só do código
 * desativado do desktop (FTP, características, CONEMB/OCOREN, fila FEED) não aparecem na web.
 */

const CAMPOS_SEGREDO = ['chave_api', 'chave_aplicacao'];
const FRETES = ['C', 'F', 'T', 'R', 'D', 'S'];
const CALCULOS_ESTOQUE = ['ESTOQUE_ATUAL', 'ESTOQUE_REAL', 'ESTOQUE_CUSTOMIZADO'];
const PAGOS_COMO = ['PEDIDO', 'ORCAMENTO'];
const URL_PADRAO = 'https://api.awsli.com.br';

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const contexto = (empresaId) => `LOJAINTEGRADA:${Number(empresaId) || 0}`;
const sn = (v, padrao) => { const t = texto(v).toUpperCase(); return t === 'S' ? true : (t === 'N' ? false : padrao); };

function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.LOJAINTEGRADA_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.LOJAINTEGRADA_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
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
        throw new ErroConfiguracao('A chave de criptografia das integrações não está configurada no servidor da API (LOJAINTEGRADA_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.', { semChave: true });
    }
}

function decifrarCredenciais(empresaId, valor, env = process.env) {
    if (!texto(valor)) return {};
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env)) || '{}');
        return Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(obj[k])).map((k) => [k, texto(obj[k])]));
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler as chaves gravadas da Loja Integrada (chave de criptografia diferente). Informe as chaves de novo.', { credenciais: true });
    }
}

/** URL base da API (sem /v1 e sem barra no fim). Vazia = a da Loja Integrada. */
function urlBase(url) {
    const u = texto(url).replace(/\/+$/, '').replace(/\/v1$/i, '').replace(/\/api$/i, '');
    return u || URL_PADRAO;
}

/** Data gravada pelo desktop: 1899-12-30 (zero do Delphi) e datas antes de 2000 valem como "nunca leu". */
function dataValida(v) {
    const t = texto(v);
    return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t) && t >= '2000-01-01' ? t : null;
}

/** Monta a configuração (com segredos — uso interno) a partir da linha do banco. */
function montar(l, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID);
    let credenciais = {};
    let erroCredenciais = null;
    try { credenciais = decifrarCredenciais(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    const daWeb = !!(credenciais.chave_api || credenciais.chave_aplicacao);
    const chaveApi = daWeb ? credenciais.chave_api || '' : texto(l.CHAVE_API);
    const chaveAplicacao = daWeb ? credenciais.chave_aplicacao || '' : texto(l.CHAVE_APLICACAO);
    return {
        id: l.ID,
        empresaId,
        ativo: l.ATIVO === 'S',
        processadoPor: texto(l.PROCESSADO_POR).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP',
        url: texto(l.URL),
        urlBase: urlBase(l.URL),
        chaveApi,
        chaveAplicacao,
        chavesDoDesktop: !daWeb && !!(chaveApi || chaveAplicacao),
        erroCredenciais,
        automatica: l.INTEGRACAO_AUTOMATICA_ATIVA === 'S',
        tipoRecebimentoPadrao: Number(l.TIPO_RECEBIMENTO_PEDIDO_ID) || null,
        formaPagamentoPadrao: Number(l.FORMA_PAGAMENTO_PEDIDO_ID) || null,
        ultimaLeituraPedidos: dataValida(l.DATA_HORA_ULTIMO_PEDIDO),
        // Pedidos
        importarPagos: sn(l.SINCRONIZAR_PEDIDOS, false),
        pagosComo: PAGOS_COMO.includes(texto(l.SINCRONIZAR_PEDIDOS_ORCAMENTOS).toUpperCase()) ? texto(l.SINCRONIZAR_PEDIDOS_ORCAMENTOS).toUpperCase() : 'PEDIDO',
        importarAguardando: sn(l.SINCRONIZAR_ORCAMENTOS, false),
        importarEmAnalise: sn(l.IMPORTAR_EM_ANALISE, true),
        cancelarNoSax: sn(l.SINCRONIZAR_CANCELADOS, false),
        tabelaPrecoPedido: Number(l.TABELA_PRECO_PEDIDO_ID) || null,
        vendedorPadrao: Number(l.VENDEDOR_PADRAO_ID) || null,
        setorPedido: Number(l.SETOR_PEDIDO_ID) || null,
        transportadoraPadrao: Number(l.TRANSPORTADORA_PADRAO_ID) || null,
        fretePedido: FRETES.includes(texto(l.FRETE_PEDIDO).toUpperCase()) ? texto(l.FRETE_PEDIDO).toUpperCase() : 'C',
        transportadoraPorEstado: l.INTEGRA_TRANSPORTADORA_ESTADO === 'S',
        // Estoque e preço
        integrarEstoque: sn(l.INTEGRAR_ESTOQUE, true),
        calculoEstoque: CALCULOS_ESTOQUE.includes(texto(l.SINCRONIZAR_ESTOQUE).toUpperCase()) ? texto(l.SINCRONIZAR_ESTOQUE).toUpperCase() : 'ESTOQUE_ATUAL',
        formulaEstoque: texto(l.FORMULA_ESTOQUE),
        integrarPreco: sn(l.INTEGRAR_PRECO, true),
        tabelaPrecoProduto: Number(l.TABELA_PRECO_PRODUTO_ID) || null,
        enviarCusto: sn(l.ENVIAR_CUSTO, true),
        conferenciaNoturna: sn(l.CONFERENCIA_NOTURNA, false),
        ultimaConferencia: l.ULTIMA_CONFERENCIA || null,
        // Situação de volta para a loja
        enviarNota: sn(l.ENVIAR_NOTA, true),
        situacaoFaturado: texto(l.SITUACAO_FATURADO),
        enviadoAoFaturar: l.ATUALIZA_PEDIDO_ENVIADO_FATURAR === 'S',
        enviarRastreio: sn(l.ENVIAR_RASTREIO, true),
        enviarCancelamento: sn(l.ENVIAR_CANCELAMENTO, true),
    };
}

/** A configuração tem o necessário para chamar a loja? */
function acessoCompleto(conf) {
    return !!(conf && conf.urlBase && conf.chaveApi && conf.chaveAplicacao);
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
        url_base: conf.urlBase,
        possui_chave_api: !!conf.chaveApi,
        possui_chave_aplicacao: !!conf.chaveAplicacao,
        chaves_do_desktop: conf.chavesDoDesktop,
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        automatica_desktop: s(conf.automatica),
        tipo_recebimento_padrao_id: conf.tipoRecebimentoPadrao,
        forma_pagamento_padrao_id: conf.formaPagamentoPadrao,
        ultima_leitura_pedidos: conf.ultimaLeituraPedidos,
        importar_pagos: s(conf.importarPagos),
        pagos_como: conf.pagosComo,
        importar_aguardando: s(conf.importarAguardando),
        importar_em_analise: s(conf.importarEmAnalise),
        cancelar_no_sax: s(conf.cancelarNoSax),
        tabela_preco_pedido_id: conf.tabelaPrecoPedido,
        vendedor_padrao_id: conf.vendedorPadrao,
        setor_pedido_id: conf.setorPedido,
        transportadora_padrao_id: conf.transportadoraPadrao,
        frete_pedido: conf.fretePedido,
        transportadora_por_estado: s(conf.transportadoraPorEstado),
        integrar_estoque: s(conf.integrarEstoque),
        calculo_estoque: conf.calculoEstoque,
        formula_estoque: conf.formulaEstoque,
        integrar_preco: s(conf.integrarPreco),
        tabela_preco_produto_id: conf.tabelaPrecoProduto,
        enviar_custo: s(conf.enviarCusto),
        conferencia_noturna: s(conf.conferenciaNoturna),
        ultima_conferencia: conf.ultimaConferencia,
        enviar_nota: s(conf.enviarNota),
        situacao_faturado: conf.situacaoFaturado,
        enviado_ao_faturar: s(conf.enviadoAoFaturar),
        enviar_rastreio: s(conf.enviarRastreio),
        enviar_cancelamento: s(conf.enviarCancelamento),
        data_alteracao_web: l ? l.DATA_ALTERACAO_WEB || null : null,
    };
}

// ------------------------------------------------------------------------------------------- banco

function db() {
    return { principal: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

const COLUNAS = `ID, EMPRESA_ID, ATIVO, INTEGRACAO_AUTOMATICA_ATIVA, CONVERT(URL USING utf8) AS URL, CONVERT(CHAVE_API USING utf8) AS CHAVE_API,
    CONVERT(CHAVE_APLICACAO USING utf8) AS CHAVE_APLICACAO, PROCESSADO_POR, CREDENCIAIS_WEB, TIPO_RECEBIMENTO_PEDIDO_ID, FORMA_PAGAMENTO_PEDIDO_ID,
    DATE_FORMAT(DATA_HORA_ULTIMO_PEDIDO, '%Y-%m-%d %H:%i:%s') AS DATA_HORA_ULTIMO_PEDIDO, SINCRONIZAR_PEDIDOS, SINCRONIZAR_PEDIDOS_ORCAMENTOS,
    SINCRONIZAR_ORCAMENTOS, IMPORTAR_EM_ANALISE, SINCRONIZAR_CANCELADOS, TABELA_PRECO_PEDIDO_ID, VENDEDOR_PADRAO_ID, SETOR_PEDIDO_ID,
    TRANSPORTADORA_PADRAO_ID, FRETE_PEDIDO, INTEGRA_TRANSPORTADORA_ESTADO, INTEGRAR_ESTOQUE, SINCRONIZAR_ESTOQUE,
    CONVERT(FORMULA_ESTOQUE USING utf8) AS FORMULA_ESTOQUE, INTEGRAR_PRECO, TABELA_PRECO_PRODUTO_ID, ENVIAR_CUSTO, CONFERENCIA_NOTURNA,
    DATE_FORMAT(ULTIMA_CONFERENCIA, '%Y-%m-%d %H:%i:%s') AS ULTIMA_CONFERENCIA, ENVIAR_NOTA, SITUACAO_FATURADO, ATUALIZA_PEDIDO_ENVIADO_FATURAR,
    ENVIAR_RASTREIO, ENVIAR_CANCELAMENTO, DATA_ALTERACAO_WEB`;

/** Linha da empresa (com segredos — uso interno) ou null. */
async function linha(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    const [l] = await principal.query(`SELECT ${COLUNAS} FROM ${bancoEmpresa.banco('principal')}.integracao_lojaintegrada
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
    const ids = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_lojaintegrada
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
          FROM ${bancoEmpresa.banco('principal')}.integracao_lojaintegrada_pagamento WHERE EMPRESA_ID = :empresa ORDER BY FORMA`,
    { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) || 0 }, transaction });
}

/** Setores de estoque da integração (integracao_lojaintegrada_set_es, lista do desktop): [{ setor, nome }]. */
async function setoresEstoque(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT s.SETOR_ESTOQUE_ID AS setor, TRIM(st.NOME) AS nome FROM ${bancoEmpresa.banco('principal')}.integracao_lojaintegrada_set_es s
        LEFT JOIN ${bancoEmpresa.banco('principal')}.setores st ON st.CODIGO = s.SETOR_ESTOQUE_ID
        WHERE s.INTEGRACAO_LOJAINTEGRADA_ID = :id ORDER BY s.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

/** Cupom da loja → vendedor (vendedores_sax_lojaintegrada, lista do desktop): [{ cupom, vendedor, nome }]. */
async function vendedoresCupom(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    const linhas = await principal.query(`SELECT TRIM(v.LOJAINTEGRADA_ID) AS cupom, v.USUARIO_ID AS vendedor,
            COALESCE(NULLIF(TRIM(c.NOME), ''), TRIM(c.APELIDO)) AS nome
        FROM ${bancoEmpresa.banco('principal')}.vendedores_sax_lojaintegrada v
        LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend c ON c.CODIGO = v.USUARIO_ID
        WHERE v.INTEGRACAO_LOJAINTEGRADA_ID = :id ORDER BY v.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
    return linhas.map((x) => ({ cupom: texto(x.cupom), vendedor: Number(x.vendedor) || null, nome: x.nome || '' }));
}

module.exports = {
    CAMPOS_SEGREDO, FRETES, CALCULOS_ESTOQUE, PAGOS_COMO, URL_PADRAO, ErroConfiguracao,
    ambienteCifra, cifraDisponivel, cifrarCredenciais, decifrarCredenciais, urlBase, dataValida, montar, acessoCompleto, paraTela,
    linha, configuracao, empresasDaWeb, deparaPagamentos, setoresEstoque, vendedoresCupom,
};
