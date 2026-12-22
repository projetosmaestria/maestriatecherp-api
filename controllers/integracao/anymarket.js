const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/anymarket/configuracao');
const { chamadaPermitida } = require('../../services/integracao/anymarket/cliente_http');
const { testarConexao } = require('../../services/integracao/anymarket/conexao');
const cronAnyMarket = require('../../services/integracao/anymarket/cron');

/*
 * Integração AnyMarket — configuração por empresa. Tabela do desktop ${DB_PREFIX}_principal.integracao_anymarket (+ colunas
 * da web), listas do desktop integracao_anymarket_setor_est (setores do estoque) e vendedores_sax_anymarket (marketplace →
 * vendedor). Abas da tela do desktop levadas à web: Dados (sem o FTP, decisão 13), Estoques, Pedidos, Vendedores e o que
 * o Full precisa nesta etapa (decisões 3 a 6).
 *
 *   GET  /integracao/anymarket/empresa/:id    configuração (o token nunca volta: só possui_token)   1014.01 / 315.01
 *   PUT  /integracao/anymarket/empresa/:id    grava (token vazio mantém o atual)                    1014.03 / 315.03
 *   POST /integracao/anymarket/testar         testa com o gravado + o digitado (só consultas)       1014.06 / 315.03
 *   GET  /integracao/anymarket/ativa          alguma empresa liberada ao usuário tem a integração   (logado)
 */

const PERMISSOES = {
    consultar: ['1014.01', '315.01'],
    alterar: ['1014.03', '315.03'],
    testar: ['1014.06', '315.03'],
};
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = {
    consultar: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)`,
    alterar: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03)`,
    testar: `${CAMINHO_1014} &gt; Marcar Testar conexão (1014.06)`,
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();

/*
 * Campos da tela → colunas. tipo: sn (S/N), lista (valores do enum), int (código; tabela para conferir que existe).
 */
const CAMPOS = [
    // Dados
    { campo: 'integrar_produto', coluna: 'INTEGRAR_PRODUTO', tipo: 'sn', rotulo: 'Enviar o catálogo (produtos, grades, marcas, categorias e fotos)' },
    { campo: 'integrar_preco', coluna: 'INTEGRAR_PRECO_PRODUTO', tipo: 'sn', rotulo: 'Enviar os preços' },
    { campo: 'tabela_preco_produto_id', coluna: 'TABELA_PRECO_PRODUTO_ID', tipo: 'int', tabela: 'publico.tab_precos', rotulo: 'Tabela de preços enviada' },
    // Estoques
    { campo: 'integrar_estoque', coluna: 'INTEGRAR_ESTOQUE', tipo: 'sn', rotulo: 'Enviar o estoque' },
    { campo: 'calculo_estoque', coluna: 'SINCRONIZAR_ESTOQUE', tipo: 'lista', lista: configuracao.CALCULOS_ESTOQUE, rotulo: 'Cálculo do estoque' },
    { campo: 'produto_estoque_por', coluna: 'SINCRONIZAR_PRODUTO_ESTOQUE', tipo: 'lista', lista: configuracao.PRODUTO_POR, rotulo: 'Estoque enviado pelo código' },
    { campo: 'estoque_por_local', coluna: 'ESTOQUE_POR_LOCAL', tipo: 'sn', opcional: true, rotulo: 'Enviar o estoque por local (um local da AnyMarket por setor)' },
    // Catálogo: medidas do produto (cm) pelas características, como o desktop
    { campo: 'caracteristica_largura_id', coluna: 'CARACTERISTICA_LARGURA_ID', tipo: 'int', tabela: 'publico.caracteristicas', rotulo: 'Característica da largura (cm)' },
    { campo: 'caracteristica_altura_id', coluna: 'CARACTERISTICA_ALTURA_ID', tipo: 'int', tabela: 'publico.caracteristicas', rotulo: 'Característica da altura (cm)' },
    { campo: 'caracteristica_comprimento_id', coluna: 'CARACTERISTICA_COMPRIMENTO_ID', tipo: 'int', tabela: 'publico.caracteristicas', rotulo: 'Característica do comprimento (cm)' },
    // Pedidos
    { campo: 'importar_pagos', coluna: 'SINCRONIZAR_PEDIDOS', tipo: 'sn', rotulo: 'Importar pedidos pagos' },
    { campo: 'pagos_como', coluna: 'SINCRONIZAR_PEDIDOS_ORCAMENTOS', tipo: 'lista', lista: configuracao.PAGOS_COMO, rotulo: 'Pedidos pagos entram como' },
    { campo: 'importar_pendentes', coluna: 'SINCRONIZAR_ORCAMENTOS', tipo: 'sn', rotulo: 'Importar pedidos aguardando pagamento (orçamento)' },
    { campo: 'importar_fulfillment', coluna: 'SINCRONIZAR_PEDIDOS_FULFILLMENT', tipo: 'sn', rotulo: 'Importar pedidos do Full (fulfillment)' },
    { campo: 'remover_full_sem_endereco', coluna: 'REMOVE_FULFILLMENT_SEM_ENDERECO', tipo: 'sn', rotulo: 'Descartar pedidos do Full sem endereço' },
    // Faturamento do Full (etapa 3): transação e série conferidas na empresa da integração (validarFull)
    { campo: 'faturar_full', coluna: 'MAGALU_FULFILLMENT', tipo: 'sn', rotulo: 'Faturar o Full automaticamente (Magalu e Mercado Livre)' },
    { campo: 'transacao_full_id', coluna: 'TRANSACAO_MAGALU_FULFILLMENT_ID', tipo: 'int', rotulo: 'Transação do faturamento do Full' },
    { campo: 'serie_full_id', coluna: 'SERIE_MAGALU_FULFILLMENT_ID', tipo: 'int', rotulo: 'Série do faturamento do Full' },
    { campo: 'plano_full_id', coluna: 'PLANO_MAGALU_FULFILLMENT_ID', tipo: 'int', tabela: 'principal.plano_financeiro', ativo: true, rotulo: 'Plano financeiro do faturamento do Full' },
    { campo: 'avisar_faturamento_full', coluna: 'AVISO_FATURAMENTO_MAGALU', tipo: 'sn', rotulo: 'Avisar no sino a falha no faturamento do Full' },
    { campo: 'cancelar_no_sax', coluna: 'SINCRONIZAR_CANCELADOS', tipo: 'sn', rotulo: 'Cancelar no MaestriaTech o pedido cancelado na AnyMarket' },
    { campo: 'cancelar_aprovados', coluna: 'CANCELAR_PEDIDOS', tipo: 'sn', rotulo: 'Cancelar também pedidos já aprovados' },
    { campo: 'data_pedido', coluna: 'DATA_PEDIDO', tipo: 'lista', lista: configuracao.DATAS_PEDIDO, rotulo: 'Data do pedido no MaestriaTech' },
    { campo: 'produto_pedido_por', coluna: 'SINCRONIZAR_PRODUTO_PEDIDO', tipo: 'lista', lista: configuracao.PRODUTO_POR, rotulo: 'Produto do pedido achado pelo código' },
    { campo: 'tabela_preco_pedido_id', coluna: 'TABELA_PRECO_PEDIDO_ID', tipo: 'int', tabela: 'publico.tab_precos', rotulo: 'Tabela de preços dos pedidos' },
    { campo: 'tipo_recebimento_padrao_id', coluna: 'TIPO_RECEBIMENTO_PEDIDO_ID', tipo: 'int', tabela: 'financeiro.tip_rece', ativo: true, rotulo: 'Tipo de recebimento dos pedidos' },
    { campo: 'forma_pagamento_padrao_id', coluna: 'FORMA_PAGAMENTO_PEDIDO_ID', tipo: 'int', tabela: 'publico.cad_fpgt', ativo: true, rotulo: 'Forma de pagamento dos pedidos' },
    { campo: 'setor_pedido_id', coluna: 'SETOR_PEDIDO_ID', tipo: 'int', tabela: 'principal.setores', rotulo: 'Setor de estoque dos pedidos' },
    { campo: 'tipo_pedido_id', coluna: 'TIPO_PEDIDO_ID', tipo: 'int', tabela: 'publico.tipos_pedidos', rotulo: 'Tipo de pedido' },
    { campo: 'vendedor_padrao_id', coluna: 'VENDEDOR_PADRAO_ID', tipo: 'int', tabela: 'publico.cad_vend', rotulo: 'Vendedor padrão dos pedidos' },
    { campo: 'transportadora_padrao_id', coluna: 'TRANSPORTADORA_PADRAO_ID', tipo: 'int', tabela: 'publico.cad_forn', rotulo: 'Transportadora padrão' },
    { campo: 'transportadora_por_estado', coluna: 'INTEGRA_TRANSPORTADORA_ESTADO', tipo: 'sn', rotulo: 'Transportadora pelo estado do cliente' },
    { campo: 'separar_produtos', coluna: 'SEPARAR_PRODUTOS_PEDIDO', tipo: 'sn', rotulo: 'Separar os produtos ao importar' },
    { campo: 'estoque_ao_importar', coluna: 'INTEGRA_ESTOQUE_SINCRONIZAR_PED', tipo: 'sn', rotulo: 'Enviar o estoque dos produtos ao importar o pedido' },
    { campo: 'enviado_ao_faturar', coluna: 'ATUALIZA_PEDIDO_ENVIADO_FATURAR', tipo: 'sn', rotulo: 'Marcar como enviado ao faturar' },
    { campo: 'atualizar_conemb', coluna: 'ATUALIZAR_PEDIDO_CONEMB', tipo: 'sn', rotulo: 'Atualizar o pedido pelo CONEMB' },
    { campo: 'atualizar_ocoren', coluna: 'ATUALIZAR_PEDIDO_OCORREN', tipo: 'sn', rotulo: 'Atualizar o pedido pelo OCOREN' },
    { campo: 'confirmar_feed', coluna: 'REMOVER_PEDIDO_FILA', tipo: 'sn', rotulo: 'Tirar o pedido da fila da AnyMarket depois de importar' },
    { campo: 'nome_cobranca', coluna: 'NOME_CLIENTE_BILLING_ADDRESS', tipo: 'sn', rotulo: 'Nome do cliente pelo endereço de cobrança' },
    { campo: 'endereco_cobranca', coluna: 'ENDERECO_CLIENTE_BILLING_ADDRES', tipo: 'sn', rotulo: 'Endereço do cliente pelo endereço de cobrança' },
    { campo: 'calcular_ipi', coluna: 'CALCULAR_IPI_PEDIDO', tipo: 'sn', rotulo: 'Calcular o IPI no pedido' },
];
const LOG = {
    tabela: 'integracao_anymarket', entidade: 'Integração AnyMarket',
    rotulos: {
        ativo: 'Integração ativa', processado_por: 'Processada por', url: 'Endereço da API', token: 'Token', client_id: 'Client ID (OAuth)', client_secret: 'Client secret (OAuth)',
        ...Object.fromEntries(CAMPOS.map((c) => [c.campo, c.rotulo])),
        formula_estoque: 'Fórmula do estoque customizado', setores: 'Setores de estoque', vendedores: 'Vendedores por marketplace',
    },
};
const SEGREDOS = [['token', 'Token'], ['client_id', 'Client ID'], ['client_secret', 'Client secret']];

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${FUNCOES[tipo]}</small>`,
        permissao: PERMISSOES[tipo][0],
    });
}
async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id))) return false;
    if (req && !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

function ambiente(conf) {
    return {
        chamadas_liberadas: chamadaPermitida(conf ? conf.urlBase : configuracao.URL_PADRAO),
        rotina_agendada: cronAnyMarket.ligado(),
        cifra_configurada: configuracao.cifraDisponivel(),
    };
}

async function contagens(empresaId) {
    const um = async (sql) => {
        try {
            const [l] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) } });
            return Number(l && l.qtd) || 0;
        } catch (e) { return null; }
    };
    return {
        pedidos_pendentes: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_anymarket WHERE EMPRESA_ID = :empresa AND SITUACAO IN ('AGUARDANDO', 'COM_ERRO')`),
        pedidos_com_pendencia: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_anymarket WHERE EMPRESA_ID = :empresa AND IFNULL(PENDENCIA, '') <> ''`),
        fila: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'ANYMARKET' AND EMPRESA_ID = :empresa`),
        chamadas_com_erro_24h: await um(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_anymarket WHERE EMPRESA_ID = :empresa AND (STATUS = 0 OR STATUS >= 400) AND DATA >= DATE_SUB(NOW(), INTERVAL 1 DAY)`),
    };
}

/** Nomes dos códigos escolhidos (para os campos de busca da tela). */
async function nomesDosCodigos(t) {
    const nome = async (sql, codigo) => {
        if (!(Number(codigo) > 0)) return '';
        const [l] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { c: Number(codigo) } }).catch(() => []);
        return l ? String(l.nome || '').trim() : '';
    };
    return {
        vendedor_padrao_nome: await nome(`SELECT COALESCE(NULLIF(TRIM(NOME), ''), APELIDO) nome FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, t.vendedor_padrao_id),
        transportadora_padrao_nome: await nome(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL) nome FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, t.transportadora_padrao_id),
    };
}

/** Padrões da tela quando a empresa ainda não tem linha (os mesmos do desktop). */
function padrao(empresaId) {
    const conf = configuracao.montar({ EMPRESA_ID: empresaId, ATIVO: 'N' });
    return { configurado: false, ...configuracao.paraTela(conf, null), setores_nomes: [] };
}

/** Configuração para a tela (sem segredos), também quando a empresa ainda não tem linha. */
async function paraTela(empresaId) {
    const l = await configuracao.linha(empresaId);
    if (!l) return { ...padrao(empresaId), ambiente: ambiente(null), opcoes_full: await opcoesFull(empresaId) };
    const setores = await configuracao.setoresEstoque(l.ID);
    const vendedores = await configuracao.vendedoresMarketplace(l.ID);
    const conf = configuracao.montar(l, { setores, vendedores });
    return {
        configurado: true, ...configuracao.paraTela(conf, l), ambiente: ambiente(conf), opcoes_full: await opcoesFull(empresaId),
        setores_nomes: setores.map((x) => ({ setor: Number(x.setor), nome: x.nome || '' })),
    };
}

/*
 * Histórico: o log mostra "código - nome" nos campos de código e o texto da tela nas listas, em vez do código gravado.
 */
const TEXTO_LISTA = {
    processado_por: { DESKTOP: 'MaestriaTech desktop', WEB: 'MaestriaTech' },
    calculo_estoque: { ESTOQUE_ATUAL: 'Saldo atual dos setores', ESTOQUE_REAL: 'Estoque real (fórmula do sistema)', ESTOQUE_CUSTOMIZADO: 'Customizado' },
    produto_estoque_por: { SKU: 'Código do SKU na AnyMarket', PARTNER_ID: 'Código do produto (partnerId)' },
    produto_pedido_por: { SKU: 'Código do SKU na AnyMarket', PARTNER_ID: 'Código do produto (partnerId)' },
    pagos_como: { PEDIDO: 'Pedido aprovado', ORCAMENTO: 'Orçamento' },
    data_pedido: { DATA_ANYMARKET: 'Data do pedido no marketplace', DATA_ATUAL: 'Data da importação' },
};
const TEXTO_ANUNCIO = { MERCADOLIVRE_CLASSICO: 'Mercado Livre clássico', MERCADOLIVRE_PREMIUM: 'Mercado Livre premium' };
const NOME_VENDEDOR = (p) => `SELECT COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome FROM ${p}_publico.cad_vend WHERE CODIGO = :c`;
const NOME_SETOR = (p) => `SELECT TRIM(NOME) nome FROM ${p}_principal.setores WHERE CODIGO = :c`;
const NOME_DO_CODIGO = {
    tabela_preco_produto_id: (p) => `SELECT TRIM(DESCRICAO) nome FROM ${p}_publico.tab_precos WHERE CODIGO = :c`,
    tabela_preco_pedido_id: (p) => `SELECT TRIM(DESCRICAO) nome FROM ${p}_publico.tab_precos WHERE CODIGO = :c`,
    caracteristica_largura_id: (p) => `SELECT TRIM(DESCRICAO) nome FROM ${p}_publico.caracteristicas WHERE CODIGO = :c`,
    caracteristica_altura_id: (p) => `SELECT TRIM(DESCRICAO) nome FROM ${p}_publico.caracteristicas WHERE CODIGO = :c`,
    caracteristica_comprimento_id: (p) => `SELECT TRIM(DESCRICAO) nome FROM ${p}_publico.caracteristicas WHERE CODIGO = :c`,
    transacao_full_id: (p) => `SELECT TRIM(NOME) nome FROM ${p}_principal.transacoes WHERE FILIAL = :e AND CODIGO = :c`,
    serie_full_id: (p) => `SELECT TRIM(NOME) nome FROM ${p}_principal.series WHERE FILIAL = :e AND CODIGO = :c`,
    plano_full_id: (p) => `SELECT TRIM(NOME) nome FROM ${p}_principal.plano_financeiro WHERE CODIGO = :c`,
    tipo_recebimento_padrao_id: (p) => `SELECT TRIM(NOME) nome FROM ${p}_financeiro.tip_rece WHERE CODIGO = :c LIMIT 1`,
    forma_pagamento_padrao_id: (p) => `SELECT TRIM(DESCRICAO) nome FROM ${p}_publico.cad_fpgt WHERE CODIGO = :c`,
    setor_pedido_id: NOME_SETOR,
    tipo_pedido_id: (p) => `SELECT TRIM(TIPO) nome FROM ${p}_publico.tipos_pedidos WHERE CODIGO = :c`,
    vendedor_padrao_id: NOME_VENDEDOR,
    transportadora_padrao_id: (p) => `SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) nome FROM ${p}_publico.cad_forn WHERE CODIGO = :c`,
};

/**
 * Lê os nomes dos códigos uma vez para o "antes" e o "depois" (com cache): um nome trocado em outra tela não aparece
 * como alteração aqui. Sem o nome (código apagado, falha na consulta), fica só o código.
 */
function leitorDeNomes(empresaId) {
    const cache = new Map();
    return async (sqlDe, codigo) => {
        const c = Number(codigo);
        if (!(c > 0)) return '';
        const sql = sqlDe(P());
        const chave = `${sql}|${c}`;
        if (!cache.has(chave)) {
            cache.set(chave, db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { c, e: Number(empresaId) || 0 } })
                .then(([l]) => (l && texto(l.nome) ? `${c} - ${texto(l.nome)}` : String(c)))
                .catch(() => String(c)));
        }
        return cache.get(chave);
    };
}

/** Versão para o log de auditoria: segredos só como "configurado"/"alterado"; códigos com o nome. */
async function paraLog(t, trocados = {}, nome = leitorDeNomes(t && t.empresa_id)) {
    if (!t || !t.configurado) return null;
    const lista = (campo, v) => ((TEXTO_LISTA[campo] || {})[v] ?? v);
    const r = { ativo: t.ativo, processado_por: lista('processado_por', t.processado_por), url: t.url, formula_estoque: t.formula_estoque };
    for (const c of CAMPOS) {
        if (NOME_DO_CODIGO[c.campo]) r[c.campo] = await nome(NOME_DO_CODIGO[c.campo], t[c.campo]);
        else r[c.campo] = c.tipo === 'lista' ? lista(c.campo, t[c.campo]) : t[c.campo];
    }
    r.token = trocados.token || (t.possui_token ? 'configurado' : '');
    r.client_id = trocados.client_id || (t.tipo_autenticacao === 'OAUTH' ? 'configurado' : '');
    r.client_secret = trocados.client_secret || (t.tipo_autenticacao === 'OAUTH' ? 'configurado' : '');
    const setores = [];
    for (const s of t.setores || []) setores.push(await nome(NOME_SETOR, s));
    r.setores = setores.join(', ');
    const vendedores = [];
    for (const v of t.vendedores || []) {
        const anuncio = v.tipo_anuncio && v.tipo_anuncio !== 'TODOS' ? ` (${TEXTO_ANUNCIO[v.tipo_anuncio] || v.tipo_anuncio})` : '';
        vendedores.push(`${v.marketplace}${anuncio} → ${await nome(NOME_VENDEDOR, v.vendedor)}`);
    }
    r.vendedores = vendedores.join(', ');
    return r;
}

const inteiroOuNulo = (v) => (v === null || v === undefined || texto(v) === '' || texto(v) === '0' ? null : (/^\d+$/.test(texto(v)) ? Number(texto(v)) : NaN));

/** O código existe (e está ativo, quando pedido)? */
async function existe(tabela, codigo, ativo = false) {
    const [banco, nome] = tabela.split('.');
    const [x] = await db_principal.query(`SELECT 1 x FROM ${P()}_${banco}.${nome} WHERE CODIGO = :c${ativo ? " AND IFNULL(ATIVO, 'S') = 'S'" : ''}`, { type: QueryTypes.SELECT, replacements: { c: codigo } });
    return !!x;
}

/**
 * Faturamento do Full (etapa 3): transação de venda (saída) ativa e série da empresa da integração; com "Faturar o Full
 * automaticamente", as duas são obrigatórias e a importação do Full precisa estar ligada.
 */
async function validarFull(v, empresaId) {
    const problemas = [];
    const t = v.TRANSACAO_MAGALU_FULFILLMENT_ID;
    const s = v.SERIE_MAGALU_FULFILLMENT_ID;
    if (t) {
        const [x] = await db_principal.query(`SELECT TRIM(NOME) nome, UPPER(IFNULL(ENT_SAI, '')) ent_sai, UPPER(IFNULL(TIPO, '')) tipo, UPPER(IFNULL(ATIVA, 'S')) ativa
            FROM ${P()}_principal.transacoes WHERE FILIAL = :e AND CODIGO = :t`, { type: QueryTypes.SELECT, replacements: { e: empresaId, t } });
        if (!x) problemas.push(`Transação do faturamento do Full: a transação ${t} não existe na empresa ${empresaId}`);
        else if (x.ent_sai !== 'S' || x.tipo !== 'V') problemas.push(`Transação do faturamento do Full: a transação ${t} - ${x.nome} não é de venda (saída)`);
        else if (x.ativa === 'N') problemas.push(`Transação do faturamento do Full: a transação ${t} - ${x.nome} está inativa`);
    }
    if (s) {
        const [x] = await db_principal.query(`SELECT 1 x FROM ${P()}_principal.series WHERE FILIAL = :e AND CODIGO = :s`, { type: QueryTypes.SELECT, replacements: { e: empresaId, s } });
        if (!x) problemas.push(`Série do faturamento do Full: a série ${s} não existe na empresa ${empresaId}`);
    }
    if (v.MAGALU_FULFILLMENT === 'S') {
        if (v.SINCRONIZAR_PEDIDOS_FULFILLMENT !== 'S') problemas.push('Para faturar o Full automaticamente, marque "Importar pedidos do Full"');
        if (!t) problemas.push('Para faturar o Full automaticamente, escolha a transação do faturamento do Full');
        if (!s) problemas.push('Para faturar o Full automaticamente, escolha a série do faturamento do Full');
    }
    return problemas;
}

/** Transações de venda, séries e planos para o quadro "Faturamento do Full" da tela. */
async function opcoesFull(empresaId) {
    const tenta = (sql) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { e: Number(empresaId) || 0 } }).catch(() => []);
    return {
        transacoes: await tenta(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${P()}_principal.transacoes
            WHERE FILIAL = :e AND UPPER(IFNULL(ENT_SAI, '')) = 'S' AND UPPER(IFNULL(TIPO, '')) = 'V' AND UPPER(IFNULL(ATIVA, 'S')) <> 'N' ORDER BY CODIGO`),
        series: await tenta(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(SERIE) serie FROM ${P()}_principal.series WHERE FILIAL = :e ORDER BY CODIGO`),
        planos: await tenta(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${P()}_principal.plano_financeiro WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO`),
    };
}

/** Valida o corpo do PUT. Devolve { valores (coluna → valor), setores, vendedores, novos (segredos), problemas }. */
async function validar(b, antes) {
    const problemas = [];
    const valor = (campo) => (b[campo] !== undefined ? b[campo] : antes[campo]);
    const r = { valores: {}, problemas };
    r.ativo = texto(valor('ativo')).toUpperCase() === 'S' ? 'S' : 'N';
    r.processadoPor = texto(valor('processado_por')).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP';
    r.url = texto(valor('url'));
    if (!configuracao.urlValida(r.url)) problemas.push('Endereço da API inválido (comece com https:// e use até 200 caracteres; vazio = o da AnyMarket)');
    for (const c of CAMPOS) {
        // Coluna da etapa 2 ainda não criada na base (script não aplicado): fica como está
        if (c.opcional && !(await configuracao.temColuna('integracao_anymarket', c.coluna))) continue;
        const v = valor(c.campo);
        if (c.tipo === 'sn') {
            r.valores[c.coluna] = texto(v).toUpperCase() === 'S' ? 'S' : 'N';
        } else if (c.tipo === 'lista') {
            const t = texto(v).toUpperCase();
            if (!c.lista.includes(t)) problemas.push(`${c.rotulo}: valor inválido (${c.lista.join(', ')})`);
            r.valores[c.coluna] = c.lista.includes(t) ? t : c.lista[0];
        } else {
            const n = inteiroOuNulo(v);
            if (Number.isNaN(n)) { problemas.push(`${c.rotulo}: código inválido`); r.valores[c.coluna] = null; continue; }
            if (n && c.tabela && !(await existe(c.tabela, n, c.ativo))) problemas.push(`${c.rotulo}: o código ${n} não existe${c.ativo ? ' ou está inativo' : ''}`);
            r.valores[c.coluna] = n;
        }
    }
    // Estoque customizado: marcações da tela (como o desktop) ou a fórmula pronta
    if (b.formula_marcacoes !== undefined) {
        if (!Array.isArray(b.formula_marcacoes)) problemas.push('Marcações do estoque customizado inválidas');
        const chaves = configuracao.FORMULA_PARTES.map((p) => p.chave);
        const invalidas = (Array.isArray(b.formula_marcacoes) ? b.formula_marcacoes : []).filter((m) => !chaves.includes(String(m)));
        if (invalidas.length) problemas.push(`Marcações do estoque customizado desconhecidas: ${invalidas.join(', ')}`);
        r.valores.FORMULA_ESTOQUE = configuracao.formulaDasMarcacoes(b.formula_marcacoes) || null;
    } else {
        r.valores.FORMULA_ESTOQUE = texto(antes.formula_estoque) || null;
    }
    if (r.valores.SINCRONIZAR_ESTOQUE === 'ESTOQUE_CUSTOMIZADO' && !r.valores.FORMULA_ESTOQUE) problemas.push('Com o estoque customizado, marque o que entra no cálculo');

    if (b.setores !== undefined) {
        r.setores = Array.isArray(b.setores) ? [...new Set(b.setores.map((x) => Number(x && x.setor !== undefined ? x.setor : x)))] : null;
        if (!r.setores || r.setores.some((x) => !(x > 0))) { problemas.push('Setores de estoque inválidos'); r.setores = []; }
        for (const s of r.setores) if (!(await existe('principal.setores', s))) problemas.push(`Setor de estoque ${s} não existe`);
    }
    if (b.vendedores !== undefined) {
        if (!Array.isArray(b.vendedores)) problemas.push('Vendedores por marketplace inválidos');
        r.vendedores = (Array.isArray(b.vendedores) ? b.vendedores : []).map((x, i) => ({
            linha: i + 1, marketplace: texto(x && x.marketplace).toUpperCase(), vendedor: inteiroOuNulo(x && x.vendedor),
            gerar_parcela: texto((x && x.gerar_parcela) || 'UNICA').toUpperCase(), tipo_anuncio: texto((x && x.tipo_anuncio) || 'TODOS').toUpperCase(),
            preencher_frete: texto((x && x.preencher_frete) || 'S').toUpperCase() === 'N' ? 'N' : 'S',
        }));
        const vistos = new Set();
        for (const v of r.vendedores) {
            const nome = v.marketplace || `linha ${v.linha}`;
            if (!v.marketplace || v.marketplace.length > 20 || !/^[A-Z0-9_]+$/.test(v.marketplace)) problemas.push(`Vendedores, ${nome}: informe o marketplace como a AnyMarket o chama (ex.: MERCADO_LIVRE; até 20 letras, números e _)`);
            if (!(v.vendedor > 0)) problemas.push(`Vendedores, ${nome}: escolha o vendedor`);
            else if (!(await existe('publico.cad_vend', v.vendedor))) problemas.push(`Vendedores, ${nome}: o vendedor ${v.vendedor} não existe`);
            if (!configuracao.GERAR_PARCELA.includes(v.gerar_parcela)) problemas.push(`Vendedores, ${nome}: "gerar parcela" inválido (UNICA ou TODAS)`);
            if (!configuracao.TIPOS_ANUNCIO.includes(v.tipo_anuncio)) problemas.push(`Vendedores, ${nome}: tipo de anúncio inválido (${configuracao.TIPOS_ANUNCIO.join(', ')})`);
            const chave = `${v.marketplace}|${v.tipo_anuncio}`;
            if (v.marketplace && vistos.has(chave)) problemas.push(`Vendedores: ${v.marketplace} (${v.tipo_anuncio}) repetido`);
            vistos.add(chave);
        }
    }
    problemas.push(...await validarFull(r.valores, Number(antes.empresa_id) || 0));
    r.novos = {};
    for (const [campo, rotulo] of SEGREDOS) {
        const v = texto(b[campo]);
        if (v.length > 500) problemas.push(`${rotulo} aceita no máximo 500 caracteres`);
        if (v) r.novos[campo] = v;
    }
    if (r.ativo === 'S' && r.processadoPor === 'WEB') {
        if (r.valores.SINCRONIZAR_PEDIDOS === 'N' && r.valores.SINCRONIZAR_ORCAMENTOS === 'N') problemas.push('Marque ao menos "Importar pedidos pagos" ou "Importar aguardando pagamento" para a web ler os pedidos');
        if (!r.valores.TIPO_RECEBIMENTO_PEDIDO_ID) problemas.push('Para importar pelo MaestriaTech, escolha o tipo de recebimento dos pedidos');
        const vendedores = r.vendedores || (antes.vendedores || []);
        if (!r.valores.VENDEDOR_PADRAO_ID && !vendedores.length) problemas.push('Para importar pelo MaestriaTech, escolha o vendedor padrão ou os vendedores por marketplace');
        if (r.valores.INTEGRAR_PRECO_PRODUTO === 'S' && !r.valores.TABELA_PRECO_PRODUTO_ID) problemas.push('Para enviar os preços, escolha a tabela de preços enviada');
        const setores = r.setores || antes.setores || [];
        if (r.valores.INTEGRAR_ESTOQUE === 'S' && !setores.length) problemas.push('Para enviar o estoque, escolha os setores de estoque');
    }
    return r;
}

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração AnyMarket', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({
            ...dados, ...(await nomesDosCodigos(dados)), contagens: await contagens(req.params.id),
            formula_partes: configuracao.FORMULA_PARTES.map((p) => ({ chave: p.chave, rotulo: p.rotulo })),
        });
    } catch (erro) {
        console.error('Erro em anymarket.obter:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar a integração AnyMarket.' });
    }
};

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração AnyMarket', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const antes = await paraTela(empresaId);
        const v = await validar(req.body || {}, antes);
        const problemas = v.problemas;

        // Credenciais que valerão depois de gravar (as da web; o token do desktop só vale enquanto a web não grava o dela)
        const linhaAtual = await configuracao.linha(empresaId);
        const confAtual = configuracao.montar(linhaAtual);
        let credenciais = {};
        if (confAtual && !confAtual.erroCredenciais && linhaAtual.CREDENCIAIS_WEB) credenciais = configuracao.decifrarCredenciais(empresaId, linhaAtual.CREDENCIAIS_WEB);
        // Só os dados das notificações gravados (etapa 4) e o token ainda do desktop: o token continua valendo
        if (confAtual && confAtual.tokenDoDesktop && !credenciais.token) credenciais = { ...credenciais, token: confAtual.token };
        credenciais = { ...credenciais, ...v.novos };
        if (v.ativo === 'S' && !credenciais.token && !(credenciais.client_id && credenciais.client_secret)) problemas.push('Para ligar, informe o token da AnyMarket');
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        let cifradas = null;
        try { cifradas = configuracao.cifrarCredenciais(empresaId, credenciais); } catch (erro) {
            return res.status(409).json({ message: erro.message });
        }
        const web = v.processadoPor === 'WEB';
        const colunas = Object.keys(v.valores);
        const repl = { ...v.valores, empresa: Number(empresaId), ativo: v.ativo, processado: web ? 'WEB' : null, url: v.url || null, credenciais: cifradas };
        // Com a web processando, a integração automática do desktop é desligada para não importar em dobro
        const sets = `ATIVO = :ativo, PROCESSADO_POR = :processado, URL = :url, CREDENCIAIS_WEB = :credenciais,
            ${colunas.map((c) => `${c} = :${c}`).join(', ')},
            ${web ? "INTEGRACAO_AUTOMATICA = 'N'," : ''} DATA_ALTERACAO_WEB = NOW()`;
        await db_principal.transaction(async (t) => {
            let integracaoId = linhaAtual ? linhaAtual.ID : null;
            if (!linhaAtual) {
                await db_principal.query(`INSERT INTO ${P()}_principal.integracao_anymarket (EMPRESA_ID, ATIVO) VALUES (:empresa, 'N')`, { type: QueryTypes.INSERT, replacements: repl, transaction: t });
                const [nova] = await db_principal.query(`SELECT ID FROM ${P()}_principal.integracao_anymarket WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { type: QueryTypes.SELECT, replacements: repl, transaction: t });
                integracaoId = nova.ID;
            }
            await db_principal.query(`UPDATE ${P()}_principal.integracao_anymarket SET ${sets} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...repl, id: integracaoId }, transaction: t });
            // Listas do desktop: trocadas inteiras quando vêm na tela
            if (v.setores) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_anymarket_setor_est WHERE INTEGRACAO_ANYMARKET_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const setor of v.setores) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.integracao_anymarket_setor_est (INTEGRACAO_ANYMARKET_ID, SETOR_ESTOQUE_ID) VALUES (:id, :setor)`, { replacements: { id: integracaoId, setor }, transaction: t });
                }
            }
            if (v.vendedores) {
                await db_principal.query(`DELETE FROM ${P()}_principal.vendedores_sax_anymarket WHERE INTEGRACAO_ANYMARKET_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                const comFrete = await configuracao.temColuna('vendedores_sax_anymarket', 'PREENCHER_FRETE', t);
                for (const x of v.vendedores) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.vendedores_sax_anymarket (USUARIO_ID, ANYMARKET_ID, INTEGRACAO_ANYMARKET_ID, GERAR_PARCELA, TIPO_ANUNCIO${comFrete ? ', PREENCHER_FRETE' : ''})
                        VALUES (:vendedor, :marketplace, :id, :parcela, :anuncio${comFrete ? ', :frete' : ''})`,
                    { replacements: { id: integracaoId, vendedor: x.vendedor, marketplace: x.marketplace, parcela: x.gerar_parcela, anuncio: x.tipo_anuncio, frete: x.preencher_frete }, transaction: t });
                }
            }
        });
        const depois = await paraTela(empresaId);
        const nomes = leitorDeNomes(empresaId);
        const trocados = Object.fromEntries(Object.keys(v.novos).map((k) => [k, (k === 'token' ? antes.possui_token : antes.tipo_autenticacao === 'OAUTH') ? 'alterado' : 'configurado']));
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linhaAtual ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linhaAtual ? await paraLog(antes, {}, nomes) : null, depois: await paraLog(depois, trocados, nomes),
        });
        if (v.ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, Number(empresaId), 'anymarket')
                .catch((e) => console.error('AnyMarket: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        // Notificações ativas (etapa 4): a regra na AnyMarket acompanha "Importar os pedidos do Full"
        let avisoWebhook = '';
        if (depois.webhook_ativo && antes.importar_fulfillment !== depois.importar_fulfillment && depois.processado_por === 'WEB' && depois.ativo === 'S') {
            try {
                await require('../../services/integracao/anymarket/webhook').ativar(await configuracao.configuracao(empresaId));
            } catch (erro) {
                avisoWebhook = ` Não foi possível atualizar as notificações em tempo real na AnyMarket (${erro.message}): use "Ativar" de novo.`;
            }
        }
        res.json({ message: `Integração AnyMarket salva.${avisoWebhook}`, data: depois });
    } catch (erro) {
        if (erro instanceof configuracao.ErroConfiguracao) return res.status(409).json({ message: erro.message });
        console.error('Erro em anymarket.salvar:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar a integração AnyMarket.' });
    }
};

/** Testa a conexão com o que está gravado e o que veio na tela (campos vazios usam os gravados). Só consultas. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração AnyMarket', 'testar');
    const b = req.body || {};
    const empresaId = b.empresa_id ?? b.empresa ?? req.query.empresa;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await configuracao.configuracao(empresaId)) || configuracao.montar({ EMPRESA_ID: empresaId, ATIVO: 'N' });
        const url = texto(b.url) || gravada.url;
        if (!configuracao.urlValida(url)) return res.status(422).json({ message: 'Revise os campos: Endereço da API inválido.', campos: ['Endereço da API inválido'] });
        const conf = {
            ...gravada, url, urlBase: configuracao.urlBase(url),
            token: texto(b.token) || gravada.token,
            clientId: texto(b.client_id) || gravada.clientId,
            clientSecret: texto(b.client_secret) || gravada.clientSecret,
        };
        if (texto(b.token)) conf.tipoAutenticacao = 'TOKEN';
        else if (conf.clientId && conf.clientSecret) conf.tipoAutenticacao = 'OAUTH';
        res.json(await testarConexao(conf));
    } catch (erro) {
        console.error('Erro em anymarket.testar:', erro.message);
        res.status(500).json({ message: 'Erro ao testar a integração AnyMarket.' });
    }
};

/** GET /integracao/anymarket/ativa — alguma empresa liberada ao usuário tem a integração ligada (campos da AnyMarket nos cadastros). */
module.exports.ativa = async function (req, res) {
    try {
        const permitidas = await filiais.permitidas(req);
        const ativas = await configuracao.ativaEm(permitidas === null ? [] : permitidas).catch(() => []);
        const lista = permitidas === null ? ativas : ativas.filter((e) => permitidas.includes(e));
        res.json({ ativa: lista.length > 0, empresas: lista });
    } catch (erro) {
        console.error('Erro em anymarket.ativa:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar a integração AnyMarket.' });
    }
};

module.exports.PERMISSOES = PERMISSOES;
module.exports.temPermissao = temPermissao;
module.exports.empresaExiste = empresaExiste;
module.exports.semPermissao = semPermissao;
module.exports.NAO_LIBERADA = NAO_LIBERADA;
module.exports.LOG = LOG;
module.exports._interno = { validar, paraLog, leitorDeNomes, CAMPOS };
