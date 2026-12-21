const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * SIS eCommerce — configuração por empresa (tabela do desktop ${DB_PREFIX}_principal.integracao_sisecommerce, uma linha
 * por empresa, + colunas da web), listas do desktop integracao_sisecommerce_setor_est (setores do estoque) e
 * vendedores_sax_sisecommerce (cupom/canal → vendedor), e integracao_sisecommerce_pagamento (de-para, só da web).
 * Levantamento e decisões: docs/integracao_sisecommerce/.
 *
 * Acesso como o desktop (uIntegracaoSISeCommerce.pas inicializaHTTP): Authorization Basic <apelido da loja>:<token>.
 * A web grava o token cifrado em CREDENCIAIS_WEB (AES-256-GCM, utilitário services/marketplace/mercado_livre/cripto.js,
 * contexto SISECOMMERCE:<empresa> como dado autenticado). Chave: SISECOMMERCE_CHAVE_CRIPTOGRAFIA (ou, sem ela,
 * MARKETPLACE_CHAVE_CRIPTOGRAFIA), fora do banco. Sem token da web (empresa configurada só no desktop), vale a coluna do
 * desktop TOKEN — a web nunca grava nela. O apelido da loja não é segredo (vai em APELIDO_LOJA, como no desktop).
 * Nenhum segredo sai desta camada: as telas recebem só "possui_token" (paraTela).
 *
 * Colunas do desktop reaproveitadas com o mesmo sentido: ATIVO, URL, APELIDO_LOJA, STATUS_PEDIDO_ID (status da loja que
 * entra como pedido aprovado), STATUS_ORCAMENTO_ID (status que entra como orçamento), TIPO_RECEBIMENTO_PEDIDO_ID,
 * FORMA_PAGAMENTO_PEDIDO_ID, VENDEDOR_PADRAO_ID, TRANSPORTADOR_PADRAO_ID, TABELA_PRECO_PRODUTO_ID (preço enviado e tabela
 * dos pedidos, como o desktop), SEPARAR_PRODUTOS_PEDIDO, INTEGRA_ESTOQUE_SINCRONIZAR_PED, CALCULAR_IPI_PEDIDO,
 * INTEGRAR_ESTOQUE, SINCRONIZAR_ESTOQUE + FORMULA_ESTOQUE, INTEGRACAO_AUTOMATICA (serviço do desktop). As colunas sem uso
 * no desktop (FTP, características, TABELA_PRECO_ID, TABELA_PRECO_PEDIDO_ID, INTEGRA_TRANSPORTADORA_ESTADO,
 * ATUALIZA_PEDIDO_ENVIADO_FATURAR) não aparecem na web (decisão 10).
 */

const CAMPOS_SEGREDO = ['token'];
const FRETES = ['C', 'F', 'T', 'R', 'D', 'S'];
const CALCULOS_ESTOQUE = ['ESTOQUE_ATUAL', 'ESTOQUE_REAL', 'ESTOQUE_CUSTOMIZADO'];

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const contexto = (empresaId) => `SISECOMMERCE:${Number(empresaId) || 0}`;
const sn = (v, padrao) => { const t = texto(v).toUpperCase(); return t === 'S' ? true : (t === 'N' ? false : padrao); };

function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.SISECOMMERCE_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.SISECOMMERCE_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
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
        throw new ErroConfiguracao('A chave de criptografia das integrações não está configurada no servidor da API (SISECOMMERCE_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.', { semChave: true });
    }
}

function decifrarCredenciais(empresaId, valor, env = process.env) {
    if (!texto(valor)) return {};
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env)) || '{}');
        return Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(obj[k])).map((k) => [k, texto(obj[k])]));
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler o token gravado da SIS eCommerce (chave de criptografia diferente). Informe o token de novo.', { credenciais: true });
    }
}

/** URL base da API (sem barra no fim). A SIS eCommerce não tem endereço padrão: o desktop exigia a URL. */
function urlBase(url) {
    return texto(url).replace(/\/+$/, '');
}

/** Monta a configuração (com segredos — uso interno) a partir da linha do banco. */
function montar(l, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID);
    let credenciais = {};
    let erroCredenciais = null;
    try { credenciais = decifrarCredenciais(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    const daWeb = !!credenciais.token;
    const token = daWeb ? credenciais.token : texto(l.TOKEN);
    return {
        id: l.ID,
        empresaId,
        ativo: l.ATIVO === 'S',
        processadoPor: texto(l.PROCESSADO_POR).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP',
        url: texto(l.URL),
        urlBase: urlBase(l.URL),
        apelidoLoja: texto(l.APELIDO_LOJA),
        token,
        tokenDoDesktop: !daWeb && !!token,
        erroCredenciais,
        automatica: l.INTEGRACAO_AUTOMATICA === 'S',
        // Pedidos
        statusPedido: Number(l.STATUS_PEDIDO_ID) || 0,
        statusOrcamento: Number(l.STATUS_ORCAMENTO_ID) || 0,
        tipoRecebimentoPadrao: Number(l.TIPO_RECEBIMENTO_PEDIDO_ID) || null,
        formaPagamentoPadrao: Number(l.FORMA_PAGAMENTO_PEDIDO_ID) || null,
        vendedorPadrao: Number(l.VENDEDOR_PADRAO_ID) || null,
        setorPedido: Number(l.SETOR_PEDIDO_ID) || null,
        transportadoraPadrao: Number(l.TRANSPORTADOR_PADRAO_ID) || null,
        fretePedido: FRETES.includes(texto(l.FRETE_PEDIDO).toUpperCase()) ? texto(l.FRETE_PEDIDO).toUpperCase() : 'C',
        separarProdutos: l.SEPARAR_PRODUTOS_PEDIDO === 'S',
        calcularIpi: l.CALCULAR_IPI_PEDIDO === 'S',
        estoqueAoImportar: l.INTEGRA_ESTOQUE_SINCRONIZAR_PED === 'S',
        // Estoque e preço
        integrarEstoque: sn(l.INTEGRAR_ESTOQUE, true),
        calculoEstoque: CALCULOS_ESTOQUE.includes(texto(l.SINCRONIZAR_ESTOQUE).toUpperCase()) ? texto(l.SINCRONIZAR_ESTOQUE).toUpperCase() : 'ESTOQUE_ATUAL',
        formulaEstoque: texto(l.FORMULA_ESTOQUE),
        integrarPreco: sn(l.INTEGRAR_PRECO, true),
        tabelaPrecoProduto: Number(l.TABELA_PRECO_PRODUTO_ID) || null,
        conferenciaNoturna: sn(l.CONFERENCIA_NOTURNA, false),
        ultimaConferencia: l.ULTIMA_CONFERENCIA || null,
    };
}

/** A configuração tem o necessário para chamar a loja? */
function acessoCompleto(conf) {
    return !!(conf && conf.urlBase && conf.apelidoLoja && conf.token);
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
        apelido_loja: conf.apelidoLoja,
        possui_token: !!conf.token,
        token_do_desktop: conf.tokenDoDesktop,
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        automatica_desktop: s(conf.automatica),
        status_pedido_id: conf.statusPedido || null,
        status_orcamento_id: conf.statusOrcamento || null,
        tipo_recebimento_padrao_id: conf.tipoRecebimentoPadrao,
        forma_pagamento_padrao_id: conf.formaPagamentoPadrao,
        vendedor_padrao_id: conf.vendedorPadrao,
        setor_pedido_id: conf.setorPedido,
        transportadora_padrao_id: conf.transportadoraPadrao,
        frete_pedido: conf.fretePedido,
        separar_produtos: s(conf.separarProdutos),
        calcular_ipi: s(conf.calcularIpi),
        estoque_ao_importar: s(conf.estoqueAoImportar),
        integrar_estoque: s(conf.integrarEstoque),
        calculo_estoque: conf.calculoEstoque,
        formula_estoque: conf.formulaEstoque,
        integrar_preco: s(conf.integrarPreco),
        tabela_preco_produto_id: conf.tabelaPrecoProduto,
        conferencia_noturna: s(conf.conferenciaNoturna),
        ultima_conferencia: conf.ultimaConferencia,
        data_alteracao_web: l ? l.DATA_ALTERACAO_WEB || null : null,
    };
}

// ------------------------------------------------------------------------------------------- banco

function db() {
    return { principal: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

const COLUNAS = `ID, EMPRESA_ID, ATIVO, INTEGRACAO_AUTOMATICA, CONVERT(URL USING utf8) AS URL, CONVERT(TOKEN USING utf8) AS TOKEN,
    CONVERT(APELIDO_LOJA USING utf8) AS APELIDO_LOJA, PROCESSADO_POR, CREDENCIAIS_WEB, STATUS_PEDIDO_ID, STATUS_ORCAMENTO_ID,
    TIPO_RECEBIMENTO_PEDIDO_ID, FORMA_PAGAMENTO_PEDIDO_ID, VENDEDOR_PADRAO_ID, SETOR_PEDIDO_ID, TRANSPORTADOR_PADRAO_ID, FRETE_PEDIDO,
    SEPARAR_PRODUTOS_PEDIDO, CALCULAR_IPI_PEDIDO, INTEGRA_ESTOQUE_SINCRONIZAR_PED, INTEGRAR_ESTOQUE, SINCRONIZAR_ESTOQUE,
    CONVERT(FORMULA_ESTOQUE USING utf8) AS FORMULA_ESTOQUE, INTEGRAR_PRECO, TABELA_PRECO_PRODUTO_ID, CONFERENCIA_NOTURNA,
    DATE_FORMAT(ULTIMA_CONFERENCIA, '%Y-%m-%d %H:%i:%s') AS ULTIMA_CONFERENCIA, DATA_ALTERACAO_WEB`;

/** Linha da empresa (com segredos — uso interno) ou null. */
async function linha(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    const [l] = await principal.query(`SELECT ${COLUNAS} FROM ${bancoEmpresa.banco('principal')}.integracao_sisecommerce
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
    const ids = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_sisecommerce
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
          FROM ${bancoEmpresa.banco('principal')}.integracao_sisecommerce_pagamento WHERE EMPRESA_ID = :empresa ORDER BY FORMA`,
    { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) || 0 }, transaction });
}

/** Setores de estoque da integração (integracao_sisecommerce_setor_est, lista do desktop): [{ setor, nome }]. */
async function setoresEstoque(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT s.SETOR_ESTOQUE_ID AS setor, TRIM(st.NOME) AS nome FROM ${bancoEmpresa.banco('principal')}.integracao_sisecommerce_setor_est s
        LEFT JOIN ${bancoEmpresa.banco('principal')}.setores st ON st.CODIGO = s.SETOR_ESTOQUE_ID
        WHERE s.INTEGRACAO_SISECOMMERCE_ID = :id ORDER BY s.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

/**
 * Cupom (ou canal de venda) da loja → vendedor (vendedores_sax_sisecommerce, lista do desktop): [{ cupom, vendedor, nome }].
 * Linhas sem INTEGRACAO_SISECOMMERCE_ID (gravadas pelo desktop antigo) valem para todas as empresas, como no desktop.
 */
async function vendedoresCupom(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    const linhas = await principal.query(`SELECT TRIM(v.SISECOMMERCE_ID) AS cupom, v.USUARIO_ID AS vendedor,
            COALESCE(NULLIF(TRIM(c.NOME), ''), TRIM(c.APELIDO)) AS nome
        FROM ${bancoEmpresa.banco('principal')}.vendedores_sax_sisecommerce v
        LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend c ON c.CODIGO = v.USUARIO_ID
        WHERE v.INTEGRACAO_SISECOMMERCE_ID = :id ORDER BY v.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
    return linhas.map((x) => ({ cupom: texto(x.cupom), vendedor: Number(x.vendedor) || null, nome: x.nome || '' }));
}

module.exports = {
    CAMPOS_SEGREDO, FRETES, CALCULOS_ESTOQUE, ErroConfiguracao,
    ambienteCifra, cifraDisponivel, cifrarCredenciais, decifrarCredenciais, urlBase, montar, acessoCompleto, paraTela,
    linha, configuracao, empresasDaWeb, deparaPagamentos, setoresEstoque, vendedoresCupom,
};
