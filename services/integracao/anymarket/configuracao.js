const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * AnyMarket — configuração por empresa (tabela do desktop ${DB_PREFIX}_principal.integracao_anymarket, uma linha por
 * empresa, + colunas da web), setores de estoque (integracao_anymarket_setor_est) e vendedores por marketplace
 * (vendedores_sax_anymarket). Levantamento e decisões: docs/integracao_anymarket/.
 *
 * Acesso: token da AnyMarket (header gumgaToken da API v2). A web grava o token cifrado em CREDENCIAIS_WEB (AES-256-GCM,
 * utilitário services/marketplace/mercado_livre/cripto.js, contexto ANYMARKET:<empresa> como dado autenticado). Chave:
 * ANYMARKET_CHAVE_CRIPTOGRAFIA (ou, sem ela, MARKETPLACE_CHAVE_CRIPTOGRAFIA), fora do banco. Sem credenciais da web
 * (empresa configurada só no desktop), vale a coluna TOKEN do desktop — a web nunca grava nela. Preparado para o OAuth2
 * da API v3: CREDENCIAIS_WEB guarda também client_id/client_secret quando houver (tipo_autenticacao OAUTH).
 * Nenhum segredo sai desta camada: as telas recebem só "configurado" (paraTela).
 *
 * Colunas do desktop reaproveitadas com o mesmo sentido (ver 02_desktop_telas_banco.md), inclusive as características de
 * medida do catálogo (CARACTERISTICA_LARGURA_ID/_ALTURA_ID/_COMPRIMENTO_ID, etapa 2). Coluna nova da web na etapa 2:
 * ESTOQUE_POR_LOCAL (S = estoque enviado por local de estoque da AnyMarket, um local por setor; N = a soma dos setores,
 * como o desktop). Faturamento do Full (etapa 3): MAGALU_FULFILLMENT
 * (faturar automaticamente), TRANSACAO_/SERIE_/PLANO_MAGALU_FULFILLMENT_ID e AVISO_FATURAMENTO_MAGALU, os mesmos para a Magalu e
 * o Mercado Livre, como o desktop. Fora da web: FTP (decisão 13: fotos pela URL da API), TABELA_PRECO_ID (sem uso no
 * desktop) e ENVIAR_FATURAMENTO_WHATSAPP: a nota do Full não é enviada ao cliente pelo WhatsApp, porque o marketplace nem
 * sempre manda o telefone dele (a web não lê nem grava a coluna).
 */

// webhook_*: notificações em tempo real (etapa 4, webhook.js): chave da URL, código do cabeçalho e id da regra na AnyMarket
const CAMPOS_SEGREDO = ['token', 'client_id', 'client_secret', 'webhook_chave', 'webhook_token', 'webhook_regra'];
const CALCULOS_ESTOQUE = ['ESTOQUE_ATUAL', 'ESTOQUE_REAL', 'ESTOQUE_CUSTOMIZADO'];
const PAGOS_COMO = ['PEDIDO', 'ORCAMENTO'];
const DATAS_PEDIDO = ['DATA_ANYMARKET', 'DATA_ATUAL'];
const PRODUTO_POR = ['SKU', 'PARTNER_ID'];
const GERAR_PARCELA = ['UNICA', 'TODAS'];
const TIPOS_ANUNCIO = ['TODOS', 'MERCADOLIVRE_CLASSICO', 'MERCADOLIVRE_PREMIUM'];
const URL_PADRAO = 'https://api.anymarket.com.br/v2';
const URL_SANDBOX = 'https://sandbox-api.anymarket.com.br/v2';
const PLATAFORMA = 'SAXWEB';

/** Marcações do estoque customizado (as 10 do desktop, nesta ordem) → trecho da fórmula. */
const FORMULA_PARTES = [
    { chave: 'estoque_geral', rotulo: '(+) Estoque geral', formula: '+funEstoqueGeral' },
    { chave: 'pedido_compra', rotulo: '(+) Pedido de compra', formula: '+funProdCompra' },
    { chave: 'montagem', rotulo: '(+) Montagem', formula: '+funAcabEmMont' },
    { chave: 'pedido_venda', rotulo: '(-) Pedido de venda', formula: '-funProdVenda' },
    { chave: 'os_aprovada', rotulo: '(-) Ordem de serviço aprovada', formula: '-funProdOrdemServico' },
    { chave: 'transferencia', rotulo: '(+/-) Transferência', formula: '+funMvtoTransferenciaEnt-funMvtoTransferenciaSai' },
    { chave: 'empenho', rotulo: '(-) Empenho', formula: '-funAjusteEmpenhoProducao' },
    { chave: 'lotes_montagem', rotulo: '(-) Lotes de montagem', formula: '-funSubEmMont' },
    { chave: 'pedido_montagem', rotulo: '(-) Pedido de montagem', formula: '-funSubEmPed' },
    { chave: 'orcamento_venda', rotulo: '(-) Orçamento de venda', formula: '-funProdOrcamentoVenda' },
];

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const contexto = (empresaId) => `ANYMARKET:${Number(empresaId) || 0}`;
const sn = (v, padrao) => { const t = texto(v).toUpperCase(); return t === 'S' ? true : (t === 'N' ? false : padrao); };
const umDe = (v, lista, padrao) => { const t = texto(v).toUpperCase(); return lista.includes(t) ? t : padrao; };

/** Marcações a partir da fórmula gravada (o desktop grava o texto concatenado). */
function marcacoesDaFormula(formula) {
    let resto = texto(formula);
    const marcadas = [];
    for (const p of FORMULA_PARTES) {
        if (resto.includes(p.formula)) { marcadas.push(p.chave); resto = resto.replace(p.formula, ''); }
    }
    return marcadas;
}

/** Fórmula a partir das marcações (mesma ordem do desktop). */
function formulaDasMarcacoes(marcacoes) {
    const set = new Set((marcacoes || []).map(String));
    return FORMULA_PARTES.filter((p) => set.has(p.chave)).map((p) => p.formula).join('');
}

function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.ANYMARKET_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.ANYMARKET_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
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
        throw new ErroConfiguracao('A chave de criptografia das integrações não está configurada no servidor da API (ANYMARKET_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.', { semChave: true });
    }
}

function decifrarCredenciais(empresaId, valor, env = process.env) {
    if (!texto(valor)) return {};
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env)) || '{}');
        return Object.fromEntries(CAMPOS_SEGREDO.filter((k) => texto(obj[k])).map((k) => [k, texto(obj[k])]));
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler o token gravado da AnyMarket (chave de criptografia diferente). Informe o token de novo.', { credenciais: true });
    }
}

/**
 * Endereço aceito para a API: https:// (até 200 caracteres) ou, só para o simulador do ambiente demo e dos testes,
 * http:// na própria máquina (127.0.0.1 ou localhost) — o token nunca trafega sem criptografia fora dela.
 */
function urlValida(url) {
    const u = texto(url);
    if (!u) return true;
    if (u.length > 200) return false;
    return /^https:\/\/[^\s/]+/i.test(u) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(u);
}

/** URL base da API (com /v2 e sem barra no fim). Vazia = a de produção da AnyMarket. */
function urlBase(url) {
    let u = texto(url).replace(/\/+$/, '');
    if (!u) return URL_PADRAO;
    if (!/\/v\d+$/i.test(u)) u = `${u}/v2`;
    return u;
}

/** Monta a configuração (com segredos — uso interno) a partir da linha do banco e das listas. */
function montar(l, { setores = [], vendedores = [] } = {}, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID);
    let credenciais = {};
    let erroCredenciais = null;
    try { credenciais = decifrarCredenciais(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    const daWeb = !!credenciais.token;
    const token = daWeb ? credenciais.token : texto(l.TOKEN);
    const calculo = umDe(l.SINCRONIZAR_ESTOQUE, CALCULOS_ESTOQUE, 'ESTOQUE_ATUAL');
    return {
        id: l.ID,
        empresaId,
        ativo: l.ATIVO === 'S',
        processadoPor: texto(l.PROCESSADO_POR).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP',
        url: texto(l.URL),
        urlBase: urlBase(l.URL),
        token,
        tokenDoDesktop: !daWeb && !!token,
        tipoAutenticacao: credenciais.client_id && credenciais.client_secret ? 'OAUTH' : 'TOKEN',
        clientId: credenciais.client_id || '',
        clientSecret: credenciais.client_secret || '',
        erroCredenciais,
        webhook: { chave: credenciais.webhook_chave || '', token: credenciais.webhook_token || '', regra: credenciais.webhook_regra || '' },
        automatica: l.INTEGRACAO_AUTOMATICA === 'S',
        // Dados
        integrarProduto: sn(l.INTEGRAR_PRODUTO, true),
        integrarPreco: sn(l.INTEGRAR_PRECO_PRODUTO, true),
        tabelaPrecoProduto: Number(l.TABELA_PRECO_PRODUTO_ID) || null,
        // Estoques
        integrarEstoque: sn(l.INTEGRAR_ESTOQUE, true),
        calculoEstoque: calculo,
        formulaEstoque: texto(l.FORMULA_ESTOQUE),
        produtoEstoquePor: umDe(l.SINCRONIZAR_PRODUTO_ESTOQUE, PRODUTO_POR, 'SKU'),
        setores: setores.map((s) => Number(s.setor)).filter(Boolean),
        estoquePorLocal: sn(l.ESTOQUE_POR_LOCAL, false),
        // Catálogo (etapa 2): características com a largura, a altura e o comprimento do produto (em cm)
        caracteristicaLargura: Number(l.CARACTERISTICA_LARGURA_ID) || null,
        caracteristicaAltura: Number(l.CARACTERISTICA_ALTURA_ID) || null,
        caracteristicaComprimento: Number(l.CARACTERISTICA_COMPRIMENTO_ID) || null,
        // Pedidos
        importarPagos: sn(l.SINCRONIZAR_PEDIDOS, false),
        importarPendentes: sn(l.SINCRONIZAR_ORCAMENTOS, false),
        pagosComo: umDe(l.SINCRONIZAR_PEDIDOS_ORCAMENTOS, PAGOS_COMO, 'PEDIDO'),
        importarFulfillment: sn(l.SINCRONIZAR_PEDIDOS_FULFILLMENT, false),
        cancelarNoSax: sn(l.SINCRONIZAR_CANCELADOS, false),
        cancelarAprovados: sn(l.CANCELAR_PEDIDOS, false),
        dataPedido: umDe(l.DATA_PEDIDO, DATAS_PEDIDO, 'DATA_ANYMARKET'),
        tabelaPrecoPedido: Number(l.TABELA_PRECO_PEDIDO_ID) || null,
        tipoRecebimentoPadrao: Number(l.TIPO_RECEBIMENTO_PEDIDO_ID) || null,
        formaPagamentoPadrao: Number(l.FORMA_PAGAMENTO_PEDIDO_ID) || null,
        setorPedido: Number(l.SETOR_PEDIDO_ID) || null,
        tipoPedido: Number(l.TIPO_PEDIDO_ID) || null,
        separarProdutos: sn(l.SEPARAR_PRODUTOS_PEDIDO, false),
        enviadoAoFaturar: sn(l.ATUALIZA_PEDIDO_ENVIADO_FATURAR, false),
        estoqueAoImportar: sn(l.INTEGRA_ESTOQUE_SINCRONIZAR_PED, false),
        transportadoraPorEstado: sn(l.INTEGRA_TRANSPORTADORA_ESTADO, false),
        atualizarConemb: sn(l.ATUALIZAR_PEDIDO_CONEMB, false),
        atualizarOcoren: sn(l.ATUALIZAR_PEDIDO_OCORREN, false),
        confirmarFeed: sn(l.REMOVER_PEDIDO_FILA, true),
        produtoPedidoPor: umDe(l.SINCRONIZAR_PRODUTO_PEDIDO, PRODUTO_POR, 'SKU'),
        nomeCobranca: sn(l.NOME_CLIENTE_BILLING_ADDRESS, false),
        enderecoCobranca: sn(l.ENDERECO_CLIENTE_BILLING_ADDRES, true),
        calcularIpi: sn(l.CALCULAR_IPI_PEDIDO, false),
        vendedorPadrao: Number(l.VENDEDOR_PADRAO_ID) || null,
        transportadoraPadrao: Number(l.TRANSPORTADORA_PADRAO_ID) || null,
        // Full (só o necessário nesta etapa)
        removerFullSemEndereco: sn(l.REMOVE_FULFILLMENT_SEM_ENDERECO, false),
        // Faturamento do Full (etapa 3): colunas do desktop (*_MAGALU_*), que valem para a Magalu e o Mercado Livre
        faturarFull: sn(l.MAGALU_FULFILLMENT, false),
        transacaoFull: Number(l.TRANSACAO_MAGALU_FULFILLMENT_ID) || null,
        serieFull: Number(l.SERIE_MAGALU_FULFILLMENT_ID) || null,
        planoFull: Number(l.PLANO_MAGALU_FULFILLMENT_ID) || null,
        avisarFaturamentoFull: sn(l.AVISO_FATURAMENTO_MAGALU, false),
        // Vendedores por marketplace
        vendedores: vendedores.map((v) => ({
            vendedor: Number(v.vendedor) || null,
            nome: v.nome || '',
            marketplace: texto(v.marketplace),
            gerarParcela: umDe(v.gerar_parcela, GERAR_PARCELA, 'UNICA'),
            tipoAnuncio: umDe(v.tipo_anuncio, TIPOS_ANUNCIO, 'TODOS'),
            preencherFrete: sn(v.preencher_frete, true),
        })),
    };
}

/** A configuração tem o necessário para chamar a AnyMarket? */
function acessoCompleto(conf) {
    return !!(conf && conf.urlBase && (conf.token || (conf.clientId && conf.clientSecret)));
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
        possui_token: !!conf.token,
        token_do_desktop: conf.tokenDoDesktop,
        tipo_autenticacao: conf.tipoAutenticacao,
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        webhook_ativo: !!(conf.webhook && conf.webhook.regra),
        automatica_desktop: s(conf.automatica),
        integrar_produto: s(conf.integrarProduto),
        integrar_preco: s(conf.integrarPreco),
        tabela_preco_produto_id: conf.tabelaPrecoProduto,
        integrar_estoque: s(conf.integrarEstoque),
        calculo_estoque: conf.calculoEstoque,
        formula_estoque: conf.formulaEstoque,
        formula_marcacoes: marcacoesDaFormula(conf.formulaEstoque),
        produto_estoque_por: conf.produtoEstoquePor,
        setores: conf.setores,
        estoque_por_local: s(conf.estoquePorLocal),
        caracteristica_largura_id: conf.caracteristicaLargura,
        caracteristica_altura_id: conf.caracteristicaAltura,
        caracteristica_comprimento_id: conf.caracteristicaComprimento,
        importar_pagos: s(conf.importarPagos),
        importar_pendentes: s(conf.importarPendentes),
        pagos_como: conf.pagosComo,
        importar_fulfillment: s(conf.importarFulfillment),
        cancelar_no_sax: s(conf.cancelarNoSax),
        cancelar_aprovados: s(conf.cancelarAprovados),
        data_pedido: conf.dataPedido,
        tabela_preco_pedido_id: conf.tabelaPrecoPedido,
        tipo_recebimento_padrao_id: conf.tipoRecebimentoPadrao,
        forma_pagamento_padrao_id: conf.formaPagamentoPadrao,
        setor_pedido_id: conf.setorPedido,
        tipo_pedido_id: conf.tipoPedido,
        separar_produtos: s(conf.separarProdutos),
        enviado_ao_faturar: s(conf.enviadoAoFaturar),
        estoque_ao_importar: s(conf.estoqueAoImportar),
        transportadora_por_estado: s(conf.transportadoraPorEstado),
        atualizar_conemb: s(conf.atualizarConemb),
        atualizar_ocoren: s(conf.atualizarOcoren),
        confirmar_feed: s(conf.confirmarFeed),
        produto_pedido_por: conf.produtoPedidoPor,
        nome_cobranca: s(conf.nomeCobranca),
        endereco_cobranca: s(conf.enderecoCobranca),
        calcular_ipi: s(conf.calcularIpi),
        vendedor_padrao_id: conf.vendedorPadrao,
        transportadora_padrao_id: conf.transportadoraPadrao,
        remover_full_sem_endereco: s(conf.removerFullSemEndereco),
        faturar_full: s(conf.faturarFull),
        transacao_full_id: conf.transacaoFull,
        serie_full_id: conf.serieFull,
        plano_full_id: conf.planoFull,
        avisar_faturamento_full: s(conf.avisarFaturamentoFull),
        vendedores: conf.vendedores.map((v) => ({
            vendedor: v.vendedor, nome: v.nome, marketplace: v.marketplace, gerar_parcela: v.gerarParcela,
            tipo_anuncio: v.tipoAnuncio, preencher_frete: s(v.preencherFrete),
        })),
        data_alteracao_web: l ? l.DATA_ALTERACAO_WEB || null : null,
    };
}

// ------------------------------------------------------------------------------------------- banco

function db() {
    return { principal: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

const COLUNAS = `ID, EMPRESA_ID, ATIVO, INTEGRACAO_AUTOMATICA, CONVERT(URL USING utf8) AS URL, CONVERT(TOKEN USING utf8) AS TOKEN,
    PROCESSADO_POR, CREDENCIAIS_WEB, INTEGRAR_PRODUTO, INTEGRAR_PRECO_PRODUTO, TABELA_PRECO_PRODUTO_ID, INTEGRAR_ESTOQUE,
    SINCRONIZAR_ESTOQUE, CONVERT(FORMULA_ESTOQUE USING utf8) AS FORMULA_ESTOQUE, SINCRONIZAR_PRODUTO_ESTOQUE, SINCRONIZAR_PEDIDOS,
    SINCRONIZAR_ORCAMENTOS, SINCRONIZAR_PEDIDOS_ORCAMENTOS, SINCRONIZAR_PEDIDOS_FULFILLMENT, SINCRONIZAR_CANCELADOS, CANCELAR_PEDIDOS,
    DATA_PEDIDO, TABELA_PRECO_PEDIDO_ID, TIPO_RECEBIMENTO_PEDIDO_ID, FORMA_PAGAMENTO_PEDIDO_ID, SETOR_PEDIDO_ID, TIPO_PEDIDO_ID,
    SEPARAR_PRODUTOS_PEDIDO, ATUALIZA_PEDIDO_ENVIADO_FATURAR, INTEGRA_ESTOQUE_SINCRONIZAR_PED, INTEGRA_TRANSPORTADORA_ESTADO,
    ATUALIZAR_PEDIDO_CONEMB, ATUALIZAR_PEDIDO_OCORREN, REMOVER_PEDIDO_FILA, SINCRONIZAR_PRODUTO_PEDIDO, NOME_CLIENTE_BILLING_ADDRESS,
    ENDERECO_CLIENTE_BILLING_ADDRES, CALCULAR_IPI_PEDIDO, VENDEDOR_PADRAO_ID, TRANSPORTADORA_PADRAO_ID, REMOVE_FULFILLMENT_SEM_ENDERECO,
    CARACTERISTICA_LARGURA_ID, CARACTERISTICA_ALTURA_ID, CARACTERISTICA_COMPRIMENTO_ID, MAGALU_FULFILLMENT, TRANSACAO_MAGALU_FULFILLMENT_ID,
    SERIE_MAGALU_FULFILLMENT_ID, PLANO_MAGALU_FULFILLMENT_ID, AVISO_FATURAMENTO_MAGALU, DATE_FORMAT(DATA_ALTERACAO_WEB, '%Y-%m-%d %H:%i:%s') AS DATA_ALTERACAO_WEB`;

/** Linha da empresa (com segredos — uso interno) ou null. */
async function linha(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    // ESTOQUE_POR_LOCAL: coluna da etapa 2 (script_integracao_anymarket.sql, seção 6); sem ela, vale a soma dos setores
    const porLocal = (await temColuna('integracao_anymarket', 'ESTOQUE_POR_LOCAL', transaction)) ? 'ESTOQUE_POR_LOCAL' : "'N' AS ESTOQUE_POR_LOCAL";
    const [l] = await principal.query(`SELECT ${COLUNAS}, ${porLocal} FROM ${bancoEmpresa.banco('principal')}.integracao_anymarket
         WHERE EMPRESA_ID = :empresaId ORDER BY (ATIVO = 'S') DESC, ID LIMIT 1`,
    { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 }, transaction });
    return l || null;
}

/** Setores de estoque da integração: [{ setor, nome }]. */
async function setoresEstoque(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT s.SETOR_ESTOQUE_ID AS setor, TRIM(st.NOME) AS nome FROM ${bancoEmpresa.banco('principal')}.integracao_anymarket_setor_est s
        LEFT JOIN ${bancoEmpresa.banco('principal')}.setores st ON st.CODIGO = s.SETOR_ESTOQUE_ID
        WHERE s.INTEGRACAO_ANYMARKET_ID = :id ORDER BY s.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

/** Vendedores por marketplace + tipo de anúncio: [{ vendedor, nome, marketplace, gerar_parcela, tipo_anuncio, preencher_frete }]. */
async function vendedoresMarketplace(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    const colunaFrete = await temColuna('vendedores_sax_anymarket', 'PREENCHER_FRETE', transaction);
    return principal.query(`SELECT v.USUARIO_ID AS vendedor, TRIM(v.ANYMARKET_ID) AS marketplace, v.GERAR_PARCELA AS gerar_parcela,
            v.TIPO_ANUNCIO AS tipo_anuncio, ${colunaFrete ? 'v.PREENCHER_FRETE' : "'S'"} AS preencher_frete,
            COALESCE(NULLIF(TRIM(c.NOME), ''), TRIM(c.APELIDO)) AS nome
        FROM ${bancoEmpresa.banco('principal')}.vendedores_sax_anymarket v
        LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend c ON c.CODIGO = v.USUARIO_ID
        WHERE v.INTEGRACAO_ANYMARKET_ID = :id ORDER BY v.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

const colunasConferidas = new Map();
async function temColuna(tabela, coluna, transaction) {
    const { principal, bancoEmpresa } = db();
    const chave = `${bancoEmpresa.prefixo()}:${tabela}.${coluna}`;
    if (colunasConferidas.has(chave)) return colunasConferidas.get(chave);
    const [r] = await principal.query(`SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela AND COLUMN_NAME = :coluna`,
        { type: QueryTypes.SELECT, replacements: { banco: String(bancoEmpresa.banco('principal')).replace(/`/g, ''), tabela, coluna }, transaction });
    const tem = Number(r && r.n) > 0;
    colunasConferidas.set(chave, tem);
    return tem;
}

async function configuracao(empresaId, transaction) {
    const l = await linha(empresaId, transaction);
    if (!l) return null;
    const [setores, vendedores] = await Promise.all([setoresEstoque(l.ID, transaction), vendedoresMarketplace(l.ID, transaction)]);
    return montar(l, { setores, vendedores });
}

/** Empresas com a integração ativa e processada pela web (rotinas agendadas). */
async function empresasDaWeb() {
    const { principal, bancoEmpresa } = db();
    const ids = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_anymarket
        WHERE ATIVO = 'S' AND PROCESSADO_POR = 'WEB' AND EMPRESA_ID IS NOT NULL ORDER BY EMPRESA_ID`, { type: QueryTypes.SELECT });
    const lista = [];
    for (const { id } of ids) lista.push(await configuracao(id));
    return lista.filter(Boolean);
}

/** A integração está ativa em alguma das empresas (lista vazia = qualquer)? Para o endpoint leve /ativa. */
async function ativaEm(empresas) {
    const { principal, bancoEmpresa } = db();
    const lista = (empresas || []).map(Number).filter(Boolean);
    const linhas = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_anymarket
        WHERE ATIVO = 'S' AND EMPRESA_ID IS NOT NULL ${lista.length ? 'AND EMPRESA_ID IN (:lista)' : ''}`, { type: QueryTypes.SELECT, replacements: { lista } });
    return linhas.map((x) => Number(x.id));
}

module.exports = {
    CAMPOS_SEGREDO, CALCULOS_ESTOQUE, PAGOS_COMO, DATAS_PEDIDO, PRODUTO_POR, GERAR_PARCELA, TIPOS_ANUNCIO, URL_PADRAO, URL_SANDBOX, PLATAFORMA,
    FORMULA_PARTES, ErroConfiguracao, marcacoesDaFormula, formulaDasMarcacoes,
    ambienteCifra, cifraDisponivel, cifrarCredenciais, decifrarCredenciais, urlBase, urlValida, montar, acessoCompleto, paraTela,
    linha, configuracao, empresasDaWeb, setoresEstoque, vendedoresMarketplace, ativaEm, temColuna,
};
