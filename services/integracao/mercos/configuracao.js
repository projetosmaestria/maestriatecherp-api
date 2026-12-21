const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * Integração Mercos — configuração por empresa (tabela do desktop ${DB_PREFIX}_principal.integracao_mercos, uma linha por
 * empresa, + colunas da web) e listas do desktop: mercos_setor_estoque (setores somados no estoque enviado),
 * mercos_tabela_preco (tabelas de preço enviadas, com a padrão) e mercos_tipo_pedido (status inicial por tipo de pedido).
 * Levantamento e decisões: docs/integracao_mercos/. Tela do desktop: TFrmParametroMercos (uFrmParametroMercos.pas).
 *
 * Acesso: ApplicationToken e CompanyToken nos cabeçalhos de cada chamada. A web grava os dois cifrados em CREDENCIAIS_WEB
 * (AES-256-GCM, utilitário services/marketplace/mercado_livre/cripto.js, contexto MERCOS:<empresa> como dado
 * autenticado). Chave: MERCOS_CHAVE_CRIPTOGRAFIA (ou, sem ela, MARKETPLACE_CHAVE_CRIPTOGRAFIA), fora do banco. Sem
 * credenciais da web (empresa configurada só no desktop), valem as colunas do desktop APPLICATION_TOKEN_MERCOS e
 * COMPANY_TOKEN_MERCOS. O token digitado na web vai também para essas colunas (o desktop continua enviando a fila SAX →
 * Mercos até a etapa 3). Nenhum segredo sai desta camada: a tela recebe só "configurado".
 *
 * CAMPOS é o catálogo dos parâmetros da tela: nome na tela → coluna do desktop, tipo, padrão e rótulo (o mesmo rótulo vai
 * para o log de alteração). As colunas mantêm o sentido do desktop.
 */

const CAMPOS_SEGREDO = [['application_token', 'ApplicationToken'], ['company_token', 'CompanyToken']];
const URL_PADRAO = 'https://app.mercos.com/api/v1';
const CALCULOS_ESTOQUE = ['ESTOQUE_REAL', 'ESTOQUE_CUSTOMIZADO'];
const UNIDADES = ['UNIDADE_PADRAO_SAIDA', 'TODAS_UNIDADES'];
const PEDIDOS_COMO = ['PEDIDO', 'ORCAMENTO'];

/** Componentes da fórmula do estoque customizado (lista do desktop, com o sinal que ele grava). */
const COMPONENTES_ESTOQUE = [
    { chave: 'estoque_geral', formula: '+funEstoqueGeral', rotulo: '(+) Estoque geral', acha: ['funEstoqueGeral', 'funEstoqueAtual'] },
    { chave: 'pedido_compra', formula: '+funProdCompra', rotulo: '(+) Pedidos de compra' },
    { chave: 'montagem', formula: '+funAcabEmMont', rotulo: '(+) Montagem (produto acabado)' },
    { chave: 'pedido_venda', formula: '-funProdVenda', rotulo: '(−) Pedidos de venda' },
    { chave: 'ordem_servico', formula: '-funProdOrdemServico', rotulo: '(−) Ordens de serviço aprovadas' },
    { chave: 'transferencia', formula: '+funMvtoTransferenciaEnt-funMvtoTransferenciaSai', rotulo: '(+/−) Transferências (movimento interno)', acha: ['funMvtoTransferenciaSai', 'funMvtoTransferenciaEnt'] },
    { chave: 'empenho', formula: '-funAjusteEmpenhoProducao', rotulo: '(−) Empenho (produção)' },
    { chave: 'lote_montagem', formula: '-funSubEmMont', rotulo: '(−) Lotes de montagem (subproduto)' },
    { chave: 'pedido_montagem', formula: '-funSubEmPed', rotulo: '(−) Pedidos de montagem (subproduto)' },
    { chave: 'orcamento_venda', formula: '-funProdOrcamentoVenda', rotulo: '(−) Orçamentos de venda' },
];

/*
 * Catálogo dos parâmetros. tipo: sn (S/N) | lista (opcoes) | codigo (ref: [banco, tabela, rótulo]; 0/vazio = nenhum) |
 * inteiro (min, max) | texto (max) | data (data e hora) | cor (TColor do Delphi ↔ #rrggbb).
 */
const CAMPOS = [
    // Acesso e envio de cadastros
    { campo: 'url', coluna: 'URL_MERCOS', tipo: 'texto', max: 90, padrao: URL_PADRAO, rotulo: 'Endereço da API' },
    { campo: 'automatica_desktop', coluna: 'INTEGRACAO_AUTOMATICA_MERCOS', tipo: 'sn', padrao: 'N', rotulo: 'Integração automática pelo MaestriaTech desktop (a cada 5 minutos)' },
    { campo: 'somente_site', coluna: 'SINCRONIZAR_SITE_MERCOS', tipo: 'sn', padrao: 'N', rotulo: 'Somente sincronizar itens com o campo "Site"' },
    { campo: 'unidade_produto', coluna: 'INTEGRAR_PRODUTO_UNIDADE_MERCOS', tipo: 'lista', opcoes: UNIDADES, padrao: 'UNIDADE_PADRAO_SAIDA', rotulo: 'Unidades de medida enviadas' },
    { campo: 'integrar_produtos', coluna: 'INTEGRAR_PRODUTOS', tipo: 'sn', padrao: 'S', rotulo: 'Enviar os produtos' },
    { campo: 'integrar_produtos_automatico', coluna: 'INTEGRAR_PRODUTOS_AUTOMATICO', tipo: 'sn', padrao: 'N', rotulo: 'Enviar o produto ao gravar o cadastro' },
    { campo: 'concatenar_marca', coluna: 'CONCATENAR_MARCA_PRODUTO', tipo: 'sn', padrao: 'N', rotulo: 'Acrescentar a marca na descrição do produto' },
    { campo: 'concatenar_identificacao', coluna: 'CONCATENAR_IDENTIF_1_PRODUTO', tipo: 'sn', padrao: 'N', rotulo: 'Acrescentar a Identificação 1 na descrição do produto' },
    { campo: 'integrar_impostos', coluna: 'INTEGRAR_IPI_PRODUTO', tipo: 'sn', padrao: 'N', rotulo: 'Calcular IPI e ST nos pedidos importados' },
    { campo: 'registros_por_requisicao', coluna: 'ESTOQUE_REGISTROS_REQUISICAO', tipo: 'inteiro', min: 0, max: 500, padrao: 0, rotulo: 'Produtos por envio de estoque e preço em lote' },
    // Estoque
    { campo: 'integrar_estoque', coluna: 'INTEGRAR_ESTOQUE_PRODUTO', tipo: 'sn', padrao: 'S', rotulo: 'Enviar o estoque' },
    // Clientes e financeiro
    { campo: 'atualizar_cliente', coluna: 'ATUALIZAR_CLIENTE_PEDIDO_MERCOS', tipo: 'sn', padrao: 'N', rotulo: 'Atualizar o cadastro do cliente ao importar o pedido' },
    { campo: 'cliente_novo_bloqueado', coluna: 'CRIA_CLI_STATUS_BLOQUEADO', tipo: 'sn', padrao: 'N', rotulo: 'Cliente novo entra inativo' },
    { campo: 'observacao_cliente_novo', coluna: 'OBSERVACAO_CAD_CLI', tipo: 'texto', max: 2000, padrao: '', rotulo: 'Observação do cliente novo' },
    { campo: 'vendedor_que_cadastrou', coluna: 'VENDEDOR_QUE_CADASTROU', tipo: 'sn', padrao: 'N', rotulo: 'Vendedor do cliente novo = quem o cadastrou na Mercos' },
    { campo: 'enviar_vinculo_vendedor', coluna: 'ENVIAR_VINCULO_VENDEDOR_CLIENTE', tipo: 'sn', padrao: 'S', rotulo: 'Não limitar o acesso do vendedor aos clientes (não envia o vendedor do cliente)' },
    { campo: 'bloquear_vencidos', coluna: 'BLOQ_CLIENTE_RECEBER_VENCIDO', tipo: 'sn', padrao: 'N', rotulo: 'Bloquear na Mercos o cliente com títulos vencidos' },
    { campo: 'integrar_contas_receber', coluna: 'INTEGRAR_CONTA_RECEBER', tipo: 'sn', padrao: 'S', rotulo: 'Enviar os títulos vencidos do contas a receber' },
    // Pedidos
    { campo: 'ler_pedidos_desde', coluna: 'DATA_HORA_PEDIDO_MERCOS', tipo: 'data', padrao: null, rotulo: 'Ler pedidos alterados a partir de' },
    { campo: 'importar_pedidos', coluna: 'IMPORTAR_PEDIDO_MERCOS', tipo: 'sn', padrao: 'S', rotulo: 'Importar os pedidos' },
    { campo: 'importar_orcamentos', coluna: 'IMPORTAR_ORCAMENTO_MERCOS', tipo: 'sn', padrao: 'S', rotulo: 'Importar os orçamentos' },
    { campo: 'atualizar_orcamento', coluna: 'ATUALIZAR_ORCAMENTO_MERCOS', tipo: 'sn', padrao: 'S', rotulo: 'Aprovar no MaestriaTech o orçamento que virou pedido na Mercos' },
    { campo: 'atualizar_cancelado', coluna: 'ATUALIZAR_CANCELADO_MERCOS', tipo: 'sn', padrao: 'S', rotulo: 'Cancelar no MaestriaTech o pedido cancelado na Mercos' },
    { campo: 'enviar_alteracao_pedido', coluna: 'INTEGRAR_ATUALIZACAO_PEDIDO', tipo: 'sn', padrao: 'N', rotulo: 'Enviar à Mercos as alterações do pedido feitas no MaestriaTech' },
    { campo: 'desconto_explicito', coluna: 'DESCONTO_EXPLICITO_PEDIDO', tipo: 'sn', padrao: 'S', rotulo: 'Itens com o preço de tabela e o desconto à parte' },
    { campo: 'separar_automaticamente', coluna: 'SEPARAR_PEDIDO_AUTOMATICAMENTE', tipo: 'sn', padrao: 'N', rotulo: 'Pedido importado já separado' },
    { campo: 'vendedor_do_cliente', coluna: 'VENDEDOR_CLIENTE_PEDIDO', tipo: 'sn', padrao: 'N', rotulo: 'Vendedor do pedido = vendedor do cliente' },
    { campo: 'transportadora_do_cliente', coluna: 'UTILIZAR_TRANSPORTADORA_CLIENTE', tipo: 'sn', padrao: 'N', rotulo: 'Transportadora do pedido = transportadora do cliente' },
    { campo: 'frete_campo_extra', coluna: 'UTILIZAR_CAMPO_EXTRA_CIF_FOB', tipo: 'sn', padrao: 'N', rotulo: 'Modalidade do frete (CIF/FOB) pelo campo extra do pedido' },
    { campo: 'solicitacao_compra', coluna: 'SOLICITACAO_COMPRA_PEDIDO', tipo: 'sn', padrao: 'N', rotulo: 'Gerar solicitação de compra do item sem estoque' },
    { campo: 'pendencia_estoque', coluna: 'PENDENCIA_ESTOQUE_SINC_PEDIDO', tipo: 'sn', padrao: 'N', rotulo: 'Reenviar o estoque dos itens ao importar o pedido' },
    { campo: 'cor_pedido', coluna: 'COR_PEDIDO', tipo: 'cor', padrao: '', rotulo: 'Cor do pedido' },
    { campo: 'status_pedido_id', coluna: 'STATUS_PEDIDO', tipo: 'codigo', ref: ['publico', 'cad_status', 'Status'], padrao: null, rotulo: 'Status inicial do pedido' },
    { campo: 'setor_estoque_id', coluna: 'SETOR_ESTOQUE_PADRAO', tipo: 'codigo', ref: ['principal', 'setores', 'Setor de estoque'], padrao: null, rotulo: 'Setor de estoque padrão do pedido' },
    { campo: 'centro_custo_id', coluna: 'CENTRO_CUSTO_ID', tipo: 'codigo', ref: ['principal', 'centro_custo', 'Centro de custo'], padrao: null, rotulo: 'Centro de custo do pedido' },
    { campo: 'tipo_pedido_compra_id', coluna: 'TIPO_PEDIDO_COMPRA_ID', tipo: 'codigo', ref: ['publico', 'tipos_pedidos', 'Tipo de pedido'], padrao: null, rotulo: 'Tipo de pedido da Mercos que vira pedido de compra' },
    { campo: 'empresa_pedido_id', coluna: 'PEDIDO_EMPRESA_ID', tipo: 'codigo', ref: ['principal', 'empresas', 'Empresa', 'FILIAL'], padrao: null, rotulo: 'Empresa em que o pedido é gravado' },
    { campo: 'campo_extra_prazo_id', coluna: 'EXTRA_PRAZO_ENTREGA_ID', tipo: 'inteiro', min: 0, max: 999999999, padrao: 0, rotulo: 'Campo extra da Mercos com o prazo de entrega' },
    { campo: 'tipo_recebimento_padrao_id', coluna: 'TIPO_RECEBIMENTO_PADRAO_ID', tipo: 'codigo', ref: ['financeiro', 'tip_rece', 'Tipo de recebimento'], padrao: null, rotulo: 'Tipo de recebimento padrão (forma de pagamento sem vínculo)' },
    { campo: 'forma_pagamento_padrao_id', coluna: 'FORMA_PAGAMENTO_PADRAO_ID', tipo: 'codigo', ref: ['publico', 'cad_fpgt', 'Forma de pagamento'], padrao: null, rotulo: 'Forma de pagamento padrão (condição de pagamento sem vínculo)' },
];

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const contexto = (empresaId) => `MERCOS:${Number(empresaId) || 0}`;

// ------------------------------------------------------------------------------------------- credenciais

function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.MERCOS_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.MERCOS_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
    };
}

function cifraDisponivel(env = process.env) {
    try { cripto.chaves(ambienteCifra(env)); return true; } catch (e) { return false; }
}

function cifrarCredenciais(empresaId, credenciais, env = process.env) {
    const limpo = Object.fromEntries(CAMPOS_SEGREDO.filter(([k]) => texto(credenciais && credenciais[k])).map(([k]) => [k, texto(credenciais[k])]));
    if (!Object.keys(limpo).length) return null;
    try {
        return cripto.cifrar(JSON.stringify(limpo), contexto(empresaId), ambienteCifra(env));
    } catch (e) {
        throw new ErroConfiguracao('A chave de criptografia das integrações não está configurada no servidor da API (MERCOS_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.', { semChave: true });
    }
}

function decifrarCredenciais(empresaId, valor, env = process.env) {
    if (!texto(valor)) return {};
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env)) || '{}');
        return Object.fromEntries(CAMPOS_SEGREDO.filter(([k]) => texto(obj[k])).map(([k]) => [k, texto(obj[k])]));
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler os tokens gravados da Mercos (chave de criptografia diferente). Informe os tokens de novo.', { credenciais: true });
    }
}

// ------------------------------------------------------------------------------------------- conversões (puras)

/** TColor do Delphi (inteiro, ordem BGR) → #rrggbb. 0 ou vazio (padrão do desktop) = sem cor. */
function corParaHex(v) {
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0 || n > 0xFFFFFF) return '';
    const h = (x) => x.toString(16).padStart(2, '0');
    return `#${h(n & 0xFF)}${h((n >> 8) & 0xFF)}${h((n >> 16) & 0xFF)}`;
}

/** #rrggbb → TColor do Delphi (BGR). Vazio = 0. null quando inválido. */
function hexParaCor(v) {
    const t = texto(v);
    if (!t) return 0;
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(t);
    if (!m) return null;
    return parseInt(m[1], 16) + (parseInt(m[2], 16) << 8) + (parseInt(m[3], 16) << 16);
}

/** Data gravada pelo desktop: 1899-12-30 (zero do Delphi) e datas antes de 2000 valem como "nunca leu". */
function dataValida(v) {
    const t = texto(v);
    return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t) && t >= '2000-01-01' ? t : null;
}

/** Fórmula do desktop → chaves dos componentes marcados (como a tela do desktop: pelo nome da função). */
function componentesDaFormula(formula) {
    const f = texto(formula);
    return COMPONENTES_ESTOQUE.filter((c) => (c.acha || [c.formula.replace(/^[+-]/, '')]).some((nome) => f.includes(nome))).map((c) => c.chave);
}

/** Chaves dos componentes → fórmula no formato do desktop (na ordem da lista). */
function formulaDosComponentes(chaves) {
    const marcadas = new Set(chaves || []);
    return COMPONENTES_ESTOQUE.filter((c) => marcadas.has(c.chave)).map((c) => c.formula).join('');
}

/** "Pedidos entram como": orçamento quando qualquer das duas colunas do desktop diz orçamento (como a importação dele). */
function pedidosComo(l) {
    return texto(l.TIPO_PEDIDO_MERCOS).toUpperCase() === 'ORCAMENTOS' || texto(l.SINCRONIZAR_PEDIDOS_ORCAMENTOS).toUpperCase() === 'ORCAMENTO' ? 'ORCAMENTO' : 'PEDIDO';
}

/** Valor de um campo do catálogo para a tela, a partir da linha do banco. */
function valorDoCampo(c, l) {
    const v = l[c.coluna];
    switch (c.tipo) {
        case 'sn': { const t = texto(v).toUpperCase(); return t === 'S' || t === 'N' ? t : c.padrao; }
        case 'lista': { const t = texto(v).toUpperCase(); return c.opcoes.includes(t) ? t : c.padrao; }
        case 'codigo': return Number(v) > 0 ? Number(v) : null;
        case 'inteiro': return Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : c.padrao;
        case 'data': return dataValida(v);
        case 'cor': return corParaHex(v);
        default: return v === null || v === undefined ? (c.campo === 'url' ? '' : c.padrao) : texto(v);
    }
}

/** URL base da API (sem barra no fim). Vazia = a da Mercos. */
function urlBase(url) {
    return texto(url).replace(/\/+$/, '') || URL_PADRAO;
}

/** Monta a configuração (com segredos — uso interno) a partir da linha do banco. */
function montar(l, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID);
    let credenciais = {};
    let erroCredenciais = null;
    try { credenciais = decifrarCredenciais(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    const daWeb = !!(credenciais.application_token || credenciais.company_token);
    const applicationToken = daWeb ? credenciais.application_token || '' : texto(l.APPLICATION_TOKEN_MERCOS);
    const companyToken = daWeb ? credenciais.company_token || '' : texto(l.COMPANY_TOKEN_MERCOS);
    const valores = Object.fromEntries(CAMPOS.map((c) => [c.campo, valorDoCampo(c, l)]));
    const calculo = texto(l.SINCRONIZAR_ESTOQUE).toUpperCase() === 'ESTOQUE_REAL' ? 'ESTOQUE_REAL' : 'ESTOQUE_CUSTOMIZADO';
    return {
        id: Number(l.ID),
        empresaId,
        ativo: texto(l.INTEGRACAO_MERCOS).toUpperCase() === 'ATIVO',
        processadoPor: texto(l.PROCESSADO_POR).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP',
        urlBase: urlBase(l.URL_MERCOS),
        applicationToken,
        companyToken,
        tokensDoDesktop: !daWeb && !!(applicationToken || companyToken),
        erroCredenciais,
        valores,
        calculoEstoque: calculo,
        componentesEstoque: componentesDaFormula(l.FORMULA_ESTOQUE),
        formulaEstoque: texto(l.FORMULA_ESTOQUE),
        pedidosComo: pedidosComo(l),
        ultimaImportacao: dataValida(l.DATA_ULTIMA_INTEGRACAO_PEDIDO),
        ultimaSincroniaTitulos: dataValida(l.DATA_SINCRONIA_TITULOS_MERCOS),
        dataAlteracaoWeb: l.DATA_ALTERACAO_WEB || null,
    };
}

/** A configuração tem o necessário para chamar a Mercos? */
function acessoCompleto(conf) {
    return !!(conf && conf.urlBase && conf.applicationToken && conf.companyToken);
}

/** Empresa no formato do cliente HTTP (services/integracao/mercos/cliente.js). */
function paraCliente(conf) {
    return { filial: conf.empresaId, url: conf.urlBase, application_token: conf.applicationToken, company_token: conf.companyToken };
}

/** O que a tela vê (sem nenhum segredo). */
function paraTela(conf) {
    if (!conf) return null;
    return {
        empresa_id: conf.empresaId,
        ativo: conf.ativo ? 'S' : 'N',
        processado_por: conf.processadoPor,
        url_base: conf.urlBase,
        possui_application_token: !!conf.applicationToken,
        possui_company_token: !!conf.companyToken,
        tokens_do_desktop: conf.tokensDoDesktop,
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        ...conf.valores,
        calculo_estoque: conf.calculoEstoque,
        componentes_estoque: conf.componentesEstoque,
        formula_estoque: conf.formulaEstoque,
        pedidos_como: conf.pedidosComo,
        ultima_importacao: conf.ultimaImportacao,
        ultima_sincronia_titulos: conf.ultimaSincroniaTitulos,
        data_alteracao_web: conf.dataAlteracaoWeb,
    };
}

/** Padrões da tela para a empresa que ainda não tem linha. */
function padraoTela(empresaId) {
    return {
        configurado: false, empresa_id: Number(empresaId), ativo: 'N', processado_por: 'DESKTOP', url_base: URL_PADRAO,
        possui_application_token: false, possui_company_token: false, tokens_do_desktop: false, erro_credenciais: null, acesso_completo: false,
        ...Object.fromEntries(CAMPOS.map((c) => [c.campo, c.campo === 'url' ? URL_PADRAO : c.padrao])),
        calculo_estoque: 'ESTOQUE_REAL', componentes_estoque: [], formula_estoque: '', pedidos_como: 'PEDIDO',
        ultima_importacao: null, ultima_sincronia_titulos: null, data_alteracao_web: null,
    };
}

// ------------------------------------------------------------------------------------------- banco

function db() {
    return { principal: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}
const B = (nome) => db().bancoEmpresa.banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const COLUNAS_DATA = ['DATA_HORA_PEDIDO_MERCOS', 'DATA_ULTIMA_INTEGRACAO_PEDIDO', 'DATA_SINCRONIA_TITULOS_MERCOS'];
const COLUNAS_TEXTO = ['URL_MERCOS', 'APPLICATION_TOKEN_MERCOS', 'COMPANY_TOKEN_MERCOS', 'OBSERVACAO_CAD_CLI', 'FORMULA_ESTOQUE'];
const COLUNAS = [...new Set(['ID', 'EMPRESA_ID', 'INTEGRACAO_MERCOS', 'PROCESSADO_POR', 'CREDENCIAIS_WEB', 'SINCRONIZAR_ESTOQUE', 'TIPO_PEDIDO_MERCOS',
    'SINCRONIZAR_PEDIDOS_ORCAMENTOS', 'DATA_ALTERACAO_WEB', ...CAMPOS.map((c) => c.coluna), ...COLUNAS_DATA, ...COLUNAS_TEXTO])]
    .map((c) => (COLUNAS_DATA.includes(c) ? `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s') AS ${c}`
        : COLUNAS_TEXTO.includes(c) ? `CONVERT(${c} USING utf8) AS ${c}`
            : c === 'DATA_ALTERACAO_WEB' ? `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i') AS ${c}` : c)).join(', ');

/** Linha da empresa (com segredos — uso interno) ou null. */
async function linha(empresaId, transaction = null) {
    const [l] = await consultar(`SELECT ${COLUNAS} FROM ${B('principal')}.integracao_mercos WHERE EMPRESA_ID = :empresaId
        ORDER BY (INTEGRACAO_MERCOS = 'ATIVO') DESC, ID LIMIT 1`, { empresaId: Number(empresaId) || 0 }, transaction);
    return l || null;
}

async function configuracao(empresaId, transaction = null) {
    return montar(await linha(empresaId, transaction));
}

/** Empresas com a integração ativa (todas, ou só as processadas pela web). */
async function empresasAtivas({ somenteWeb = false } = {}) {
    const ids = await consultar(`SELECT DISTINCT EMPRESA_ID AS id FROM ${B('principal')}.integracao_mercos
        WHERE INTEGRACAO_MERCOS = 'ATIVO' ${somenteWeb ? "AND PROCESSADO_POR = 'WEB'" : ''} ORDER BY EMPRESA_ID`);
    const lista = [];
    for (const { id } of ids) lista.push(await configuracao(id));
    return lista.filter(Boolean);
}

/** Listas do desktop da integração: setores do estoque, tabelas de preço e status por tipo de pedido. */
async function listas(integracaoId, transaction = null) {
    if (!Number(integracaoId)) return { setores_estoque: [], tabelas_preco: [], tipos_pedido_status: [] };
    const id = { id: Number(integracaoId) };
    const setores = await consultar(`SELECT s.SETOR_ESTOQUE_ID AS setor, TRIM(st.NOME) AS nome FROM ${B('principal')}.mercos_setor_estoque s
        LEFT JOIN ${B('principal')}.setores st ON st.CODIGO = s.SETOR_ESTOQUE_ID WHERE s.INTEGRACAO_MERCOS_ID = :id ORDER BY s.ID`, id, transaction);
    const tabelas = await consultar(`SELECT t.TABELA_PRECO_ID AS tabela, t.PADRAO AS padrao, TRIM(tp.DESCRICAO) AS nome FROM ${B('principal')}.mercos_tabela_preco t
        LEFT JOIN ${B('publico')}.tab_precos tp ON tp.CODIGO = t.TABELA_PRECO_ID WHERE t.INTEGRACAO_MERCOS_ID = :id ORDER BY t.ID`, id, transaction);
    const tipos = await consultar(`SELECT m.TIPO_PEDIDO_ID AS tipo, TRIM(tp.TIPO) AS tipo_nome, m.STATUS_PEDIDO_ID AS status, TRIM(s.DESCRICAO) AS status_nome
        FROM ${B('principal')}.mercos_tipo_pedido m LEFT JOIN ${B('publico')}.tipos_pedidos tp ON tp.CODIGO = m.TIPO_PEDIDO_ID
        LEFT JOIN ${B('publico')}.cad_status s ON s.CODIGO = m.STATUS_PEDIDO_ID WHERE m.INTEGRACAO_MERCOS_ID = :id ORDER BY m.ID`, id, transaction);
    return {
        setores_estoque: setores.map((x) => ({ setor: Number(x.setor), nome: x.nome || '' })),
        tabelas_preco: tabelas.map((x) => ({ tabela: Number(x.tabela), nome: x.nome || '', padrao: x.padrao === 'S' ? 'S' : 'N' })),
        tipos_pedido_status: tipos.map((x) => ({ tipo: Number(x.tipo), tipo_nome: x.tipo_nome || '', status: Number(x.status) || null, status_nome: x.status_nome || '' })),
    };
}

module.exports = {
    CAMPOS, CAMPOS_SEGREDO, COMPONENTES_ESTOQUE, CALCULOS_ESTOQUE, UNIDADES, PEDIDOS_COMO, URL_PADRAO, ErroConfiguracao,
    ambienteCifra, cifraDisponivel, cifrarCredenciais, decifrarCredenciais, corParaHex, hexParaCor, dataValida,
    componentesDaFormula, formulaDosComponentes, pedidosComo, urlBase, montar, acessoCompleto, paraCliente, paraTela, padraoTela,
    linha, configuracao, empresasAtivas, listas,
};
