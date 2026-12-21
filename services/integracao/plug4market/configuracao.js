const { QueryTypes } = require('sequelize');
const cripto = require('../../marketplace/mercado_livre/cripto');

/*
 * Xkey Marketplace (hub Plug4Market; no código "plug4market") — configuração por empresa: tabela do desktop
 * ${DB_PREFIX}_principal.integracao_plug4market (uma linha por empresa, ~60 colunas) + colunas da web
 * (scripts_banco/script_integracao_plug4market.sql) e as listas do desktop: integracao_plug4market_setor_est (setores
 * de estoque), vendedores_sax_plug4market (canal de venda → vendedor, tipo de recebimento e forma de pagamento),
 * integracao_plug4market_canais (canais usados) e faturamento_pedido_plug4market (faturamento por canal).
 *
 * Acesso (decisão "credenciais cifradas"):
 *   CREDENCIAIS_WEB   { usuario, senha } da Xkey Marketplace, cifrados (AES-256-GCM, utilitário
 *                     services/marketplace/mercado_livre/cripto.js, contexto PLUG4MARKET:<empresa> como dado autenticado:
 *                     o valor copiado para outra empresa não abre). Chave: PLUG4MARKET_CHAVE_CRIPTOGRAFIA (ou, sem ela,
 *                     MARKETPLACE_CHAVE_CRIPTOGRAFIA), 32 bytes em base64 ou hexadecimal, fora do banco.
 *   TOKEN_WEB         { accessToken, refreshToken } da loja obtidos pela web, cifrados (contexto PLUG4MARKET_TOKEN:<empresa>),
 *                     com VALIDADE_TOKEN_WEB (agora + 23 h, como o desktop).
 *   Sem credenciais da web, valem USUARIO/SENHA do desktop (texto puro nas colunas dele) — a web nunca grava nelas.
 * A senha (e qualquer token) nunca sai desta camada: a tela recebe só "possui_senha" e a situação do token (paraTela).
 *
 * A estrutura varia entre as bases: a leitura usa SELECT * e a gravação só as colunas que existem (colunas()).
 */

const AMBIENTE = 'PLUG4MARKET';
const PROCESSADORES = ['DESKTOP', 'WEB'];
const SKUS = ['CODIGO', 'IDENTIFICACAO_1', 'IDENTIFICACAO_2'];
const DESCRICOES = ['INFORMACAO_HTML', 'INFORMACAO', 'OBSERVACAO_1', 'OBSERVACAO_2', 'OBSERVACAO_3'];
const CALCULOS_ESTOQUE = ['ESTOQUE_REAL', 'ESTOQUE_ATUAL', 'ESTOQUE_CUSTOMIZADO'];
const GRAVAR_COMO = ['ORCAMENTO', 'PEDIDO'];
const FRETES = ['C', 'F', 'T', 'R', 'D', 'S'];
const ENDERECOS = ['ENTREGA', 'COBRANCA'];
const FOTOS = ['URL', 'FTP'];
const FATURAR = ['FATURAR', 'FATURAR_TRANSMITIR', 'FATURAR_RECEBER'];
// Parcelas da fórmula do estoque customizado (mesmas do desktop, uFrmParametroPlug4Market.setPlug4Market)
const PARCELAS_FORMULA = [
    { chave: 'estoque_geral', formula: '+funEstoqueGeral', rotulo: '(+) Estoque geral', le: ['funEstoqueGeral', 'funEstoqueAtual'] },
    { chave: 'pedido_compra', formula: '+funProdCompra', rotulo: '(+) Pedido de compra' },
    { chave: 'montagem', formula: '+funAcabEmMont', rotulo: '(+) Montagem (produto acabado)' },
    { chave: 'pedido_venda', formula: '-funProdVenda', rotulo: '(−) Pedido de venda' },
    { chave: 'ordem_servico', formula: '-funProdOrdemServico', rotulo: '(−) Ordem de serviço aprovada' },
    { chave: 'transferencia', formula: '+funMvtoTransferenciaEnt-funMvtoTransferenciaSai', rotulo: '(+/−) Transferência (movimento interno)', le: ['funMvtoTransferenciaSai'] },
    { chave: 'empenho', formula: '-funAjusteEmpenhoProducao', rotulo: '(−) Empenho (produção)' },
    { chave: 'lote_montagem', formula: '-funSubEmMont', rotulo: '(−) Lotes de montagem (subproduto)' },
    { chave: 'pedido_montagem', formula: '-funSubEmPed', rotulo: '(−) Pedido de montagem (subproduto)' },
    { chave: 'orcamento_venda', formula: '-funProdOrcamentoVenda', rotulo: '(−) Orçamento de venda' },
];
const FUNCOES_FORMULA = ['funEstoqueGeral', 'funEstoqueAtual', 'funProdCompra', 'funAcabEmMont', 'funProdVenda', 'funProdOrdemServico', 'funMvtoTransferenciaEnt',
    'funMvtoTransferenciaSai', 'funAjusteEmpenhoProducao', 'funSubEmMont', 'funSubEmPed', 'funProdOrcamentoVenda'];

// Opções S/N do desktop: campo da tela → coluna, padrão do desktop quando a coluna está vazia
const FLAGS = {
    integracao_automatica: ['INTEGRACAO_AUTOMATICA', 'N'],
    integrar_estoque: ['INTEGRAR_ESTOQUE', 'S'],
    integrar_preco: ['INTEGRAR_PRECO', 'S'],
    integra_estoque_sincronizar_ped: ['INTEGRA_ESTOQUE_SINCRONIZAR_PED', 'N'],
    sincronizar_pedidos: ['SINCRONIZAR_PEDIDOS', 'N'],
    sincronizar_orcamentos: ['SINCRONIZAR_ORCAMENTOS', 'N'],
    sincronizar_pedidos_integrados: ['SINCRONIZAR_PEDIDOS_INTEGRADOS', 'S'],
    sincronizar_cancelados: ['SINCRONIZAR_CANCELADOS', 'N'],
    sincronizar_fulfillment: ['SINCRONIZAR_FULFILLMENT', 'N'],
    separar_produtos_pedido: ['SEPARAR_PRODUTOS_PEDIDO', 'N'],
    atualiza_pedido_enviado_faturar: ['ATUALIZA_PEDIDO_ENVIADO_FATURAR', 'N'],
    integra_transportadora_estado: ['INTEGRA_TRANSPORTADORA_ESTADO', 'N'],
    atualizar_pedido_ocorren: ['ATUALIZAR_PEDIDO_OCORREN', 'N'],
    imprimir_etiqueta_ao_faturar: ['IMPRIMIR_ETIQUETA_AO_FATURAR', 'N'],
    recuperar_etiqueta_ao_faturar: ['RECUPERAR_ETIQUETA_AO_FATURAR', 'N'],
    aviso_faturamento_fulfillment: ['AVISO_FATURAMENTO_FULFILLMENT', 'N'],
    calcular_ipi_pedido: ['CALCULAR_IPI_PEDIDO', 'N'],
    integrar_pedidos_estoca: ['INTEGRAR_PEDIDOS_ESTOCA', 'N'],
    faturar_pedidos_estoca: ['FATURAR_PEDIDOS_ESTOCA', 'N'],
    validar_estoque_estoca: ['VALIDAR_ESTOQUE_ESTOCA', 'N'],
};
// Códigos (int) do desktop: campo da tela → coluna (0/NULL = sem vínculo)
const CODIGOS = {
    tabela_preco_produto_id: 'TABELA_PRECO_PRODUTO_ID',
    tabela_preco_pedido_id: 'TABELA_PRECO_PEDIDO_ID',
    tipo_recebimento_pedido_id: 'TIPO_RECEBIMENTO_PEDIDO_ID',
    forma_pagamento_pedido_id: 'FORMA_PAGAMENTO_PEDIDO_ID',
    setor_estoque_pedido_id: 'SETOR_ESTOQUE_PEDIDO_ID',
    status_pedido_id: 'STATUS_PEDIDO_ID',
    status_pedido_fulfillment_id: 'STATUS_PEDIDO_FULFILLMENT_ID',
    vendedor_padrao_id: 'VENDEDOR_PADRAO_ID',
    transportador_padrao_id: 'TRANSPORTADOR_PADRAO_ID',
    caracteristica_largura_id: 'CARACTERISTICA_LARGURA_ID',
    caracteristica_altura_id: 'CARACTERISTICA_ALTURA_ID',
    caracteristica_comprimento_id: 'CARACTERISTICA_COMPRIMENTO_ID',
    empresa_parametro_estoca_id: 'EMPRESA_PARAMETRO_ESTOCA_ID',
};

class ErroConfiguracao extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const sn = (v, padrao) => { const t = texto(v).toUpperCase(); return t === 'S' || t === 'N' ? t : padrao; };
const umDe = (v, lista, padrao) => { const t = texto(v).toUpperCase(); return lista.includes(t) ? t : padrao; };
const codigo = (v) => (Number(v) > 0 ? Number(v) : null);
const soDigitos = (v) => texto(v).replace(/\D/g, '');
const contexto = (empresaId) => `${AMBIENTE}:${Number(empresaId) || 0}`;
const contextoToken = (empresaId) => `${AMBIENTE}_TOKEN:${Number(empresaId) || 0}`;
const dataHora = (v) => {
    if (!v) return null;
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
    const d = new Date(String(v).replace(' ', 'T'));
    return Number.isNaN(d.getTime()) ? null : d;
};
const paraTexto = (d) => {
    if (!d) return null;
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/** Ambiente da cifra: a chave própria da integração ou a do marketplace (mesmo formato). */
function ambienteCifra(env = process.env) {
    return {
        MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.PLUG4MARKET_CHAVE_CRIPTOGRAFIA || env.MARKETPLACE_CHAVE_CRIPTOGRAFIA,
        MARKETPLACE_CHAVE_ANTERIOR: env.PLUG4MARKET_CHAVE_ANTERIOR || env.MARKETPLACE_CHAVE_ANTERIOR,
    };
}

function cifraDisponivel(env = process.env) {
    try { cripto.chaves(ambienteCifra(env)); return true; } catch (e) { return false; }
}

const SEM_CHAVE = 'A chave de criptografia das integrações não está configurada no servidor da API (PLUG4MARKET_CHAVE_CRIPTOGRAFIA). Fale com o suporte da Xkey.';

/** Cifra { usuario, senha } (só os preenchidos); null quando nada. */
function cifrarCredenciais(empresaId, credenciais, env = process.env) {
    const limpo = {};
    if (texto(credenciais && credenciais.usuario)) limpo.usuario = texto(credenciais.usuario);
    if (texto(credenciais && credenciais.senha)) limpo.senha = String(credenciais.senha);
    if (!Object.keys(limpo).length) return null;
    try {
        return cripto.cifrar(JSON.stringify(limpo), contexto(empresaId), ambienteCifra(env));
    } catch (e) {
        throw new ErroConfiguracao(SEM_CHAVE, { semChave: true });
    }
}

/** Decifra CREDENCIAIS_WEB; {} quando vazio. Erro (ErroConfiguracao) quando a chave não abre. */
function decifrarCredenciais(empresaId, valor, env = process.env) {
    if (!texto(valor)) return {};
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contexto(empresaId), ambienteCifra(env)) || '{}');
        const r = {};
        if (texto(obj.usuario)) r.usuario = texto(obj.usuario);
        if (obj.senha !== undefined && String(obj.senha) !== '') r.senha = String(obj.senha);
        return r;
    } catch (e) {
        throw new ErroConfiguracao('Não foi possível ler o acesso gravado da MaestriaTech Marketplace (chave de criptografia diferente). Informe o usuário e a senha de novo.', { credenciais: true });
    }
}

/** Cifra { accessToken, refreshToken } da loja. */
function cifrarToken(empresaId, token, env = process.env) {
    if (!token || !texto(token.accessToken)) return null;
    try {
        return cripto.cifrar(JSON.stringify({ accessToken: texto(token.accessToken), refreshToken: texto(token.refreshToken) }), contextoToken(empresaId), ambienteCifra(env));
    } catch (e) {
        throw new ErroConfiguracao(SEM_CHAVE, { semChave: true });
    }
}

/** Decifra TOKEN_WEB; null quando vazio ou quando a chave não abre (a web obtém outro). */
function decifrarToken(empresaId, valor, env = process.env) {
    if (!texto(valor)) return null;
    try {
        const obj = JSON.parse(cripto.decifrar(texto(valor), contextoToken(empresaId), ambienteCifra(env)) || '{}');
        return texto(obj.accessToken) ? { accessToken: texto(obj.accessToken), refreshToken: texto(obj.refreshToken) } : null;
    } catch (e) {
        return null;
    }
}

/** Endereço base da API (sem barra no fim). Vazio quando não informado. */
function urlBase(url) {
    return texto(url).replace(/\/+$/, '');
}

/** Fórmula do estoque → parcelas marcadas (como o desktop lê, getPlug4Market). */
function parcelasDaFormula(formula) {
    const f = texto(formula);
    return PARCELAS_FORMULA.filter((p) => (p.le || [p.formula.replace(/^[+-]/, '')]).some((fn) => f.includes(fn))).map((p) => p.chave);
}

/** Parcelas → fórmula (na ordem do desktop). */
function formulaDasParcelas(chaves) {
    const marcadas = new Set((chaves || []).map(String));
    return PARCELAS_FORMULA.filter((p) => marcadas.has(p.chave)).map((p) => p.formula).join('');
}

/** A fórmula só tem funções conhecidas (sinal + nome)? */
function formulaValida(formula) {
    const f = texto(formula);
    if (!f) return true;
    const partes = f.match(/[+-][A-Za-z]+/g) || [];
    return partes.join('') === f && partes.every((p) => FUNCOES_FORMULA.includes(p.slice(1)));
}

/** Monta a configuração (com segredos — uso interno) a partir da linha do banco (SELECT *). */
function montar(l, env = process.env) {
    if (!l) return null;
    const empresaId = Number(l.EMPRESA_ID) || 0;
    let credenciais = {};
    let erroCredenciais = null;
    try { credenciais = decifrarCredenciais(empresaId, l.CREDENCIAIS_WEB, env); } catch (e) { erroCredenciais = e.message; }
    const usuarioDesktop = texto(l.USUARIO);
    const senhaDesktop = l.SENHA === null || l.SENHA === undefined ? '' : texto(l.SENHA);
    const daWeb = !!(credenciais.usuario || credenciais.senha);
    const conf = {
        id: Number(l.ID) || null,
        empresaId,
        cnpjEmpresa: soDigitos(l.CNPJ_EMPRESA),
        ativo: l.ATIVO === 'S',
        processadoPor: umDe(l.PROCESSADO_POR, PROCESSADORES, 'DESKTOP'),
        url: texto(l.URL),
        urlBase: urlBase(l.URL),
        usuario: daWeb ? (credenciais.usuario || '') : usuarioDesktop,
        senha: daWeb ? (credenciais.senha || '') : senhaDesktop,
        credenciaisDoDesktop: !daWeb && !!(usuarioDesktop || senhaDesktop),
        erroCredenciais,
        tokenWeb: decifrarToken(empresaId, l.TOKEN_WEB, env),
        validadeTokenWeb: dataHora(l.VALIDADE_TOKEN_WEB),
        tokenDesktop: { accessToken: texto(l.TOKEN), refreshToken: texto(l.REFRESH_TOKEN), validade: dataHora(l.VALIDADE_TOKEN) },
        fotosOrigem: umDe(l.FOTOS_ORIGEM, FOTOS, 'FTP'),
        ftp: {
            servidor: texto(l.SERVIDOR_FTP), usuario: texto(l.USUARIO_SERVIDOR_FTP), possuiSenha: !!texto(l.SENHA_SERVIDOR_FTP),
            urlImagens: texto(l.URL_IMAGENS_FTP), tls: l.TLS_SERVIDOR_FTP === 'S', ssl: l.SSL_SERVIDOR_FTP === 'S',
        },
        skuProduto: umDe(l.SKU_PRODUTO, SKUS, 'CODIGO'),
        campoDescricaoProduto: umDe(l.CAMPO_DESCRICAO_PRODUTO, DESCRICOES, 'INFORMACAO_HTML'),
        sincronizarEstoque: umDe(l.SINCRONIZAR_ESTOQUE, CALCULOS_ESTOQUE, 'ESTOQUE_ATUAL'),
        formulaEstoque: texto(l.FORMULA_ESTOQUE),
        gravarComo: umDe(l.SINCRONIZAR_PEDIDOS_ORCAMENTOS, GRAVAR_COMO, 'PEDIDO'),
        modalidadeFrete: umDe(l.MODALIDADE_FRETE_PEDIDO, FRETES, 'C'),
        enderecoPedido: umDe(l.ENDERECO_PEDIDO, ENDERECOS, 'ENTREGA'),
        fatorPeso: Number(l.FATOR_PESO_PRODUTO) > 0 ? Number(l.FATOR_PESO_PRODUTO) : null,
        sellerIdMercadoLivre: texto(l.SELLER_ID_MERCADO_LIVRE),
        dataIntegracaoCancelados: dataHora(l.DATA_INTEGRACAO_CANCELADOS),
        dataUltimaIntegracaoPedido: dataHora(l.DATA_ULTIMA_INTEGRACAO_PEDIDO),
        dataAlteracaoWeb: dataHora(l.DATA_ALTERACAO_WEB),
        flags: {},
        codigos: {},
    };
    for (const [campo, [coluna, padrao]] of Object.entries(FLAGS)) conf.flags[campo] = sn(l[coluna], padrao) === 'S';
    for (const [campo, coluna] of Object.entries(CODIGOS)) conf.codigos[campo] = codigo(l[coluna]);
    return conf;
}

/** A configuração tem o necessário para obter o token? (URL + usuário e senha, ou um refresh token) */
function acessoCompleto(conf) {
    if (!conf || !conf.urlBase) return false;
    return !!((conf.usuario && conf.senha) || (conf.tokenWeb && conf.tokenWeb.refreshToken) || conf.tokenDesktop.refreshToken);
}

/** Situação do token para a tela (sem o token). */
function situacaoToken(conf, cacheMemoria = null, agora = Date.now()) {
    const um = (possui, validade) => ({ possui: !!possui, validade: validade ? paraTexto(validade) : null, vencido: !!(possui && validade && validade.getTime() <= agora) });
    return {
        web: um(conf.tokenWeb && conf.tokenWeb.accessToken, conf.validadeTokenWeb),
        desktop: um(conf.tokenDesktop.accessToken, conf.tokenDesktop.validade),
        memoria: cacheMemoria ? um(true, new Date(cacheMemoria.validade)) : null,
    };
}

/** O que a tela vê (sem nenhum segredo). */
function paraTela(conf, extra = {}) {
    if (!conf) return null;
    const t = {
        configurado: true,
        id: conf.id,
        empresa_id: conf.empresaId,
        ativo: conf.ativo ? 'S' : 'N',
        processado_por: conf.processadoPor,
        url: conf.url,
        usuario: conf.usuario,
        possui_senha: !!conf.senha,
        credenciais_do_desktop: conf.credenciaisDoDesktop,
        erro_credenciais: conf.erroCredenciais,
        acesso_completo: acessoCompleto(conf),
        token: situacaoToken(conf, extra.cacheMemoria),
        fotos_origem: conf.fotosOrigem,
        ftp_servidor: conf.ftp.servidor,
        ftp_usuario: conf.ftp.usuario,
        ftp_possui_senha: conf.ftp.possuiSenha,
        ftp_url_imagens: conf.ftp.urlImagens,
        ftp_tls: conf.ftp.tls ? 'S' : 'N',
        ftp_ssl: conf.ftp.ssl ? 'S' : 'N',
        sku_produto: conf.skuProduto,
        campo_descricao_produto: conf.campoDescricaoProduto,
        sincronizar_estoque: conf.sincronizarEstoque,
        formula_estoque: conf.formulaEstoque,
        formula_parcelas: parcelasDaFormula(conf.formulaEstoque),
        sincronizar_pedidos_orcamentos: conf.gravarComo,
        modalidade_frete_pedido: conf.modalidadeFrete,
        endereco_pedido: conf.enderecoPedido,
        fator_peso: conf.fatorPeso,
        seller_id_mercado_livre: conf.sellerIdMercadoLivre,
        data_integracao_cancelados: paraTexto(conf.dataIntegracaoCancelados),
        data_ultima_integracao_pedido: paraTexto(conf.dataUltimaIntegracaoPedido),
        data_alteracao_web: paraTexto(conf.dataAlteracaoWeb),
    };
    for (const [campo, v] of Object.entries(conf.flags)) t[campo] = v ? 'S' : 'N';
    for (const [campo, v] of Object.entries(conf.codigos)) t[campo] = v;
    return t;
}

/** Tela de uma empresa sem linha na tabela (padrões do desktop). */
function vazioParaTela(empresaId) {
    const t = paraTela(montar({ EMPRESA_ID: empresaId, ATIVO: 'N' }));
    return { ...t, configurado: false, id: null };
}

// ------------------------------------------------------------------------------------------- banco

function db() {
    return { principal: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

const cacheColunas = new Map(); // `${banco}.${tabela}` → { em, colunas: Set }

/** Colunas que existem na tabela (a estrutura varia entre as bases); cache de 5 minutos. */
async function colunas(banco, tabela, transaction) {
    const { principal, bancoEmpresa } = db();
    const nome = String(bancoEmpresa.banco(banco)).replace(/`/g, '');
    const chave = `${nome}.${tabela}`;
    const c = cacheColunas.get(chave);
    if (c && Date.now() - c.em < 300000) return c.colunas;
    const linhas = await principal.query('SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :b AND TABLE_NAME = :t',
        { type: QueryTypes.SELECT, replacements: { b: nome, t: tabela }, transaction });
    const set = new Set(linhas.map((x) => x.c));
    cacheColunas.set(chave, { em: Date.now(), colunas: set });
    return set;
}
const esquecerColunas = () => cacheColunas.clear();

/** Linha da empresa (com segredos — uso interno) ou null. Junta o CNPJ da empresa (token da loja). */
async function linha(empresaId, transaction) {
    const { principal, bancoEmpresa } = db();
    const [l] = await principal.query(`
        SELECT i.*, e.CNPJ AS CNPJ_EMPRESA
          FROM ${bancoEmpresa.banco('principal')}.integracao_plug4market i
          LEFT JOIN ${bancoEmpresa.banco('principal')}.empresas e ON e.FILIAL = i.EMPRESA_ID
         WHERE i.EMPRESA_ID = :empresaId
         ORDER BY (i.ATIVO = 'S') DESC, i.ID
         LIMIT 1
    `, { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 }, transaction });
    return l || null;
}

/** Configuração da empresa (com segredos — uso interno) ou null. */
async function configuracao(empresaId) {
    return montar(await linha(empresaId));
}

/** CNPJ da empresa (para a tela de teste de uma empresa ainda sem linha). */
async function cnpjDaEmpresa(empresaId) {
    const { principal, bancoEmpresa } = db();
    const [e] = await principal.query(`SELECT CNPJ FROM ${bancoEmpresa.banco('principal')}.empresas WHERE FILIAL = :e`,
        { type: QueryTypes.SELECT, replacements: { e: Number(empresaId) || 0 } });
    return e ? soDigitos(e.CNPJ) : '';
}

/** Empresas com a integração ativa e processada pela web (rotinas das próximas etapas). */
async function empresasDaWeb() {
    const { principal, bancoEmpresa } = db();
    const ids = await principal.query(`SELECT DISTINCT EMPRESA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_plug4market
        WHERE ATIVO = 'S' AND PROCESSADO_POR = 'WEB' AND EMPRESA_ID IS NOT NULL ORDER BY EMPRESA_ID`, { type: QueryTypes.SELECT });
    const lista = [];
    for (const { id } of ids) lista.push(await configuracao(id));
    return lista.filter(Boolean);
}

/** Grava o token obtido pela web (cifrado) e a validade. Não toca nas colunas do desktop. */
async function salvarTokenWeb(empresaId, token, validade) {
    const { principal, bancoEmpresa } = db();
    const cols = await colunas('principal', 'integracao_plug4market');
    if (!cols.has('TOKEN_WEB')) return false;
    await principal.query(`UPDATE ${bancoEmpresa.banco('principal')}.integracao_plug4market SET TOKEN_WEB = :t, VALIDADE_TOKEN_WEB = :v WHERE EMPRESA_ID = :e`, {
        type: QueryTypes.UPDATE, replacements: { t: cifrarToken(empresaId, token), v: validade ? paraTexto(validade) : null, e: Number(empresaId) || 0 },
    });
    return true;
}

/** Setores de estoque da integração: [{ setor, nome }]. */
async function setoresEstoque(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT s.SETOR_ESTOQUE_ID AS setor, TRIM(st.NOME) AS nome FROM ${bancoEmpresa.banco('principal')}.integracao_plug4market_setor_est s
        LEFT JOIN ${bancoEmpresa.banco('principal')}.setores st ON st.CODIGO = s.SETOR_ESTOQUE_ID
        WHERE s.INTEGRACAO_PLUG4MARKET_ID = :id ORDER BY s.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

/** De-para canal de venda → vendedor, tipo de recebimento e forma de pagamento. */
async function vendedores(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    return principal.query(`SELECT v.ID AS id, TRIM(v.PLUG4MARKET_ID) AS canal, v.USUARIO_ID AS vendedor_id,
            COALESCE(NULLIF(TRIM(cv.NOME), ''), TRIM(cv.APELIDO)) AS vendedor_nome,
            NULLIF(v.TIPO_RECEBIMENTO_ID, 0) AS tipo_recebimento_id, NULLIF(v.FORMA_PAGAMENTO_ID, 0) AS forma_pagamento_id
          FROM ${bancoEmpresa.banco('principal')}.vendedores_sax_plug4market v
          LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend cv ON cv.CODIGO = v.USUARIO_ID
         WHERE v.INTEGRACAO_PLUG4MARKET_ID = :id ORDER BY v.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

/** Canais de venda usados pela integração (ids de canais_vendas_plug4market). */
async function canaisDaIntegracao(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    const l = await principal.query(`SELECT CANAL_VENDA_ID AS id FROM ${bancoEmpresa.banco('principal')}.integracao_plug4market_canais
        WHERE INTEGRACAO_PLUG4MARKET_ID = :id ORDER BY ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
    return l.map((x) => Number(x.id));
}

/** Faturamento dos pedidos por canal (faturamento_pedido_plug4market). */
/** A base tem faturamento_pedido_plug4market.BUSCAR_CNPJ_EMPRESA (criada pelo desktop ou por script_integracao_plug4market.sql)? */
const buscarCnpjNaBase = new Map();
async function temBuscarCnpj(transaction) {
    const { principal, bancoEmpresa } = db();
    const banco = String(bancoEmpresa.banco('principal')).replace(/`/g, '');
    if (!buscarCnpjNaBase.has(banco)) {
        const [l] = await principal.query(`SELECT COUNT(*) AS qtd FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco
            AND TABLE_NAME = 'faturamento_pedido_plug4market' AND COLUMN_NAME = 'BUSCAR_CNPJ_EMPRESA'`, { type: QueryTypes.SELECT, replacements: { banco }, transaction });
        buscarCnpjNaBase.set(banco, Number(l && l.qtd) > 0);
    }
    return buscarCnpjNaBase.get(banco);
}

/** Linhas do "Faturamento por canal" (buscar_cnpj S: a linha vale só quando a empresa é a do CNPJ emitente da nota do marketplace). */
async function faturamento(integracaoId, transaction) {
    if (!Number(integracaoId)) return [];
    const { principal, bancoEmpresa } = db();
    const buscar = await temBuscarCnpj(transaction);
    return principal.query(`SELECT f.ID AS id, f.CANAL_VENDA_ID AS canal_id, f.EMPRESA_ID AS empresa_id, f.TRANSACAO_ID AS transacao_id,
            f.SERIE_ID AS serie_id, f.PLANO_FINANCEIRO_ID AS plano_financeiro_id, f.FATURAR_PEDIDOS AS faturar, f.FULFILLMENT AS fulfillment,
            ${buscar ? "IF(f.BUSCAR_CNPJ_EMPRESA = 'S', 'S', 'N')" : "'N'"} AS buscar_cnpj
          FROM ${bancoEmpresa.banco('principal')}.faturamento_pedido_plug4market f
         WHERE f.INTEGRACAO_PLUG4MARKET_ID = :id ORDER BY f.ID`, { type: QueryTypes.SELECT, replacements: { id: Number(integracaoId) }, transaction });
}

module.exports = {
    AMBIENTE, PROCESSADORES, SKUS, DESCRICOES, CALCULOS_ESTOQUE, GRAVAR_COMO, FRETES, ENDERECOS, FOTOS, FATURAR, FLAGS, CODIGOS,
    PARCELAS_FORMULA, FUNCOES_FORMULA, ErroConfiguracao,
    ambienteCifra, cifraDisponivel, cifrarCredenciais, decifrarCredenciais, cifrarToken, decifrarToken, urlBase,
    parcelasDaFormula, formulaDasParcelas, formulaValida, montar, acessoCompleto, situacaoToken, paraTela, vazioParaTela, paraTexto,
    colunas, esquecerColunas, linha, configuracao, cnpjDaEmpresa, empresasDaWeb, salvarTokenWeb,
    setoresEstoque, vendedores, canaisDaIntegracao, faturamento, temBuscarCnpj,
};
