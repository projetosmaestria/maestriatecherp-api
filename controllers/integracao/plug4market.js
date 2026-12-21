const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/plug4market/configuracao');
const { chamadaPermitida, tokenEmMemoria, esquecerToken, URL_PRODUCAO } = require('../../services/integracao/plug4market/cliente_http');
const { testarConexao } = require('../../services/integracao/plug4market/conexao');
const cronP4m = require('../../services/integracao/plug4market/cron');

/*
 * Xkey Marketplace (hub Plug4Market; no código "plug4market") — configuração por empresa (etapa 2). Tabela do desktop
 * ${DB_PREFIX}_principal.integracao_plug4market + colunas da web (script_integracao_plug4market.sql) e as listas do
 * desktop (setores, vendedores por canal, canais usados e faturamento por canal). Levantamento: docs/xkey_marketplace/.
 *
 *   GET    /integracao/plug4market/empresa/:id          configuração (senha e tokens nunca voltam)         1014.01
 *   PUT    /integracao/plug4market/empresa/:id          grava (senha vazia mantém a atual)                 1014.03
 *   GET    /integracao/plug4market/empresa/:id/opcoes   listas da tela (setores, tabelas, tipos...)        1014.01
 *   GET    /integracao/plug4market/empresa/:id/log      log das chamadas                                   1014.01
 *   POST   /integracao/plug4market/testar               testa com o gravado + o digitado (só consultas)    1014.06
 *   GET    /integracao/plug4market/canais               cadastro de canais de venda                        489.01 ou 1014.01
 *   POST   /integracao/plug4market/canais               novo canal                                         489.02
 *   PUT    /integracao/plug4market/canais/:id           altera                                             489.03
 *   DELETE /integracao/plug4market/canais/:id           exclui (409 se em uso)                             489.04
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_489 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 489 - Canais de vendas Plug4Market';
const PERMISSOES = {
    consultar: { codigos: ['1014.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    alterar: { codigos: ['1014.03'], caminho: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03)` },
    testar: { codigos: ['1014.06'], caminho: `${CAMINHO_1014} &gt; Marcar Testar conexão (1014.06)` },
    canais_consultar: { codigos: ['489.01', '1014.01'], caminho: `${CAMINHO_489} &gt; Marcar Consulta (489.01)` },
    canais_novo: { codigos: ['489.02'], caminho: `${CAMINHO_489} &gt; Marcar Novo (489.02)` },
    canais_alterar: { codigos: ['489.03'], caminho: `${CAMINHO_489} &gt; Marcar Alterar (489.03)` },
    canais_excluir: { codigos: ['489.04'], caminho: `${CAMINHO_489} &gt; Marcar Excluir (489.04)` },
};
const NOME = 'MaestriaTech Marketplace';
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const inteiroOuNulo = (v) => (v === null || v === undefined || texto(v) === '' || texto(v) === '0' ? null : (/^\d+$/.test(texto(v)) ? Number(texto(v)) : NaN));

const ROTULOS = {
    ativo: 'Integração ativa', processado_por: 'Processada por', url: 'Endereço da MaestriaTech Marketplace', usuario: 'Usuário', senha: 'Senha',
    fotos_origem: 'Fotos dos produtos', integracao_automatica: 'Integração automática',
    sku_produto: 'SKU do produto', campo_descricao_produto: 'Descrição do produto', tabela_preco_produto_id: 'Tabela de preços do produto',
    integrar_preco: 'Enviar os preços', caracteristica_largura_id: 'Característica da largura', caracteristica_altura_id: 'Característica da altura',
    caracteristica_comprimento_id: 'Característica do comprimento', fator_peso: 'Fator de multiplicação do peso',
    integrar_estoque: 'Enviar o estoque', sincronizar_estoque: 'Cálculo do estoque', formula_estoque: 'Fórmula do estoque',
    setores_estoque: 'Setores de estoque', setor_estoque_pedido_id: 'Setor de estoque dos pedidos',
    integra_estoque_sincronizar_ped: 'Enviar o estoque ao importar os pedidos',
    sincronizar_pedidos: 'Importar pedidos aprovados', sincronizar_orcamentos: 'Importar pedidos criados (orçamentos)',
    sincronizar_pedidos_orcamentos: 'Gravar os pedidos aprovados como', sincronizar_pedidos_integrados: 'Importar de novo os já integrados',
    sincronizar_cancelados: 'Cancelar os pedidos cancelados no marketplace', data_integracao_cancelados: 'Cancelados a partir de',
    sincronizar_fulfillment: 'Importar pedidos fulfillment faturados', aviso_faturamento_fulfillment: 'Avisar o faturamento fulfillment',
    tabela_preco_pedido_id: 'Tabela de preços dos pedidos', tipo_recebimento_pedido_id: 'Tipo de recebimento padrão',
    forma_pagamento_pedido_id: 'Forma de pagamento padrão', modalidade_frete_pedido: 'Modalidade do frete', status_pedido_id: 'Status do pedido',
    status_pedido_fulfillment_id: 'Status do pedido fulfillment', endereco_pedido: 'Endereço do pedido', separar_produtos_pedido: 'Separar os produtos automaticamente',
    atualiza_pedido_enviado_faturar: 'Pedido "enviado" ao faturar', integra_transportadora_estado: 'Transportadora por estado/região',
    atualizar_pedido_ocorren: 'Atualizar o pedido pelo arquivo OCOREN', imprimir_etiqueta_ao_faturar: 'Imprimir a etiqueta ao faturar',
    recuperar_etiqueta_ao_faturar: 'Recuperar a etiqueta ao faturar', calcular_ipi_pedido: 'Calcular o IPI no pedido',
    vendedor_padrao_id: 'Vendedor padrão', transportador_padrao_id: 'Transportadora padrão',
    integrar_pedidos_estoca: 'Enviar os pedidos à Estoca', faturar_pedidos_estoca: 'Faturar os pedidos da Estoca',
    empresa_parametro_estoca_id: 'Empresa dos parâmetros da Estoca', validar_estoque_estoca: 'Validar o estoque na Estoca',
    seller_id_mercado_livre: 'Seller ID do Mercado Livre', vendedores: 'Vendedores por canal', canais: 'Canais de venda usados',
    faturamento: 'Faturamento por canal',
};
const LOG = { tabela: 'integracao_plug4market', entidade: 'Integração MaestriaTech Marketplace', rotulos: ROTULOS };
const LOG_CANAL = {
    tabela: 'canais_vendas_plug4market', entidade: 'MaestriaTech Marketplace: canal de venda',
    rotulos: { canal_venda_id: 'Código do canal no marketplace', descricao: 'Descrição', ativo: 'Ativo', tipo_listagem: 'Tipo de anúncio', tabela_preco_id: 'Tabela de preços', importar_valor_frete: 'Importar o valor do frete' },
};

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo].codigos) if (await helper.verificarPermissao(codigo, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${PERMISSOES[tipo].caminho}</small>`,
        permissao: PERMISSOES[tipo].codigos[0],
    });
}
async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id))) return false;
    if (req && !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}
async function consulta(sql, replacements = {}, transaction) {
    return db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
}

function ambiente(conf) {
    const url = conf ? conf.urlBase : '';
    return {
        chamadas_liberadas: url ? chamadaPermitida(url) : process.env.PLUG4MARKET_LIBERADO === 'S',
        rotina_agendada: cronP4m.ligado(),
        cifra_configurada: configuracao.cifraDisponivel(),
        url_producao: URL_PRODUCAO,
    };
}

async function contagens(empresaId, integracaoId) {
    const um = async (sql, repl) => {
        try { const [l] = await consulta(sql, repl); return Number(l && l.qtd) || 0; } catch (e) { return null; }
    };
    return {
        pendencias: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'PLUG4MARKET' AND EMPRESA_ID = :e`, { e: Number(empresaId) }),
        pedidos_importados: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.cad_orca WHERE FILIAL = :e AND IFNULL(PLUG4MARKET_ID, '') <> ''`, { e: Number(empresaId) }),
        canais: integracaoId ? await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.integracao_plug4market_canais WHERE INTEGRACAO_PLUG4MARKET_ID = :i`, { i: integracaoId }) : 0,
        chamadas_com_erro_24h: await um(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_plug4market WHERE EMPRESA_ID = :e AND (STATUS = 0 OR STATUS >= 400) AND DATA >= DATE_SUB(NOW(), INTERVAL 1 DAY)`, { e: Number(empresaId) }),
    };
}

/** Nomes dos códigos (para os campos de busca da tela). */
async function nomesDosCodigos(t) {
    const nome = async (sql, codigo) => {
        if (!(Number(codigo) > 0)) return '';
        const [l] = await consulta(sql, { c: Number(codigo) }).catch(() => []);
        return l ? String(l.nome || '').trim() : '';
    };
    return {
        vendedor_padrao_nome: await nome(`SELECT COALESCE(NULLIF(TRIM(NOME), ''), APELIDO) nome FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, t.vendedor_padrao_id),
        transportador_padrao_nome: await nome(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL) nome FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, t.transportador_padrao_id),
    };
}

/** Configuração para a tela (sem segredos), também quando a empresa ainda não tem linha. */
async function paraTela(empresaId) {
    const l = await configuracao.linha(empresaId);
    const conf = configuracao.montar(l);
    if (!conf) {
        return { ...configuracao.vazioParaTela(Number(empresaId)), ambiente: ambiente(null), setores_estoque: [], vendedores: [], canais: [], faturamento: [] };
    }
    return {
        ...configuracao.paraTela(conf, { cacheMemoria: tokenEmMemoria(conf) }), ambiente: ambiente(conf),
        setores_estoque: (await configuracao.setoresEstoque(conf.id)).map((x) => ({ setor: Number(x.setor), nome: x.nome || '' })),
        vendedores: (await configuracao.vendedores(conf.id)).map((v) => ({
            canal: v.canal, vendedor_id: Number(v.vendedor_id) || null, vendedor_nome: v.vendedor_nome || '',
            tipo_recebimento_id: Number(v.tipo_recebimento_id) || null, forma_pagamento_id: Number(v.forma_pagamento_id) || null,
        })),
        canais: await configuracao.canaisDaIntegracao(conf.id),
        faturamento: (await configuracao.faturamento(conf.id)).map((f) => ({
            canal_id: Number(f.canal_id), empresa_id: Number(f.empresa_id), transacao_id: Number(f.transacao_id), serie_id: Number(f.serie_id) || null,
            plano_financeiro_id: Number(f.plano_financeiro_id) || null, faturar: f.faturar, fulfillment: f.fulfillment, buscar_cnpj: f.buscar_cnpj === 'S' ? 'S' : 'N',
        })),
    };
}

/** Versão para o log de auditoria: senha só como "configurada"/"alterada"; listas em texto. */
function paraLog(t, senhaTrocada = null) {
    if (!t || !t.configurado) return null;
    const r = {};
    for (const campo of Object.keys(ROTULOS)) if (t[campo] !== undefined) r[campo] = t[campo];
    r.senha = senhaTrocada || (t.possui_senha ? 'configurada' : '');
    r.setores_estoque = (t.setores_estoque || []).map((x) => x.setor).join(', ');
    r.vendedores = (t.vendedores || []).map((v) => `canal ${v.canal} → vendedor ${v.vendedor_id || '-'} (tipo ${v.tipo_recebimento_id || '-'}${v.forma_pagamento_id ? `, forma ${v.forma_pagamento_id}` : ''})`).join('; ');
    r.canais = (t.canais || []).join(', ');
    r.faturamento = (t.faturamento || []).map((f) => `canal ${f.canal_id}: empresa ${f.empresa_id}, transação ${f.transacao_id}, série ${f.serie_id || '-'}, ${f.faturar}${f.fulfillment === 'S' ? ', fulfillment' : ''}${f.buscar_cnpj === 'S' ? ', só a empresa do CNPJ emitente' : ''}`).join('; ');
    return r;
}

async function existe(sql, codigo) {
    if (!(codigo > 0)) return true;
    const [x] = await consulta(sql, { c: codigo });
    return !!x;
}

/** Valida o corpo do PUT. Devolve { problemas, valores, listas }. */
async function validar(b, antes, conf, req) {
    const problemas = [];
    const valor = (campo) => (b[campo] !== undefined ? b[campo] : antes[campo]);
    const v = {};
    v.ativo = texto(valor('ativo')).toUpperCase() === 'S' ? 'S' : 'N';
    v.processado_por = texto(valor('processado_por')).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP';
    v.url = texto(valor('url')).replace(/\/+$/, '');
    if (v.url && (!/^https?:\/\/[^\s/]+/i.test(v.url) || v.url.length > 200)) problemas.push('Endereço da MaestriaTech Marketplace inválido (comece com https:// e use até 200 caracteres)');
    v.usuario = texto(valor('usuario'));
    if (v.usuario.length > 200) problemas.push('Usuário aceita no máximo 200 caracteres');
    const senhaNova = b.senha !== undefined && b.senha !== null ? String(b.senha) : '';
    if (senhaNova.length > 200) problemas.push('Senha aceita no máximo 200 caracteres');
    v.fotos_origem = texto(valor('fotos_origem')).toUpperCase() || 'FTP';
    if (!configuracao.FOTOS.includes(v.fotos_origem)) problemas.push('Fotos dos produtos: escolha URL ou FTP');
    v.sku_produto = texto(valor('sku_produto')).toUpperCase();
    if (!configuracao.SKUS.includes(v.sku_produto)) problemas.push('SKU do produto inválido (CODIGO, IDENTIFICACAO_1 ou IDENTIFICACAO_2)');
    v.campo_descricao_produto = texto(valor('campo_descricao_produto')).toUpperCase();
    if (!configuracao.DESCRICOES.includes(v.campo_descricao_produto)) problemas.push('Descrição do produto inválida');
    v.sincronizar_estoque = texto(valor('sincronizar_estoque')).toUpperCase();
    if (!configuracao.CALCULOS_ESTOQUE.includes(v.sincronizar_estoque)) problemas.push('Cálculo do estoque inválido (ESTOQUE_REAL, ESTOQUE_ATUAL ou ESTOQUE_CUSTOMIZADO)');
    if (b.formula_parcelas !== undefined) {
        if (!Array.isArray(b.formula_parcelas)) problemas.push('Fórmula do estoque inválida');
        v.formula_estoque = configuracao.formulaDasParcelas(Array.isArray(b.formula_parcelas) ? b.formula_parcelas : []);
    } else v.formula_estoque = texto(valor('formula_estoque'));
    if (v.formula_estoque.length > 200 || !configuracao.formulaValida(v.formula_estoque)) problemas.push('Fórmula do estoque inválida');
    if (v.sincronizar_estoque === 'ESTOQUE_CUSTOMIZADO' && !v.formula_estoque) problemas.push('Com o estoque customizado, marque ao menos uma parcela da fórmula');
    v.sincronizar_pedidos_orcamentos = texto(valor('sincronizar_pedidos_orcamentos')).toUpperCase();
    if (!configuracao.GRAVAR_COMO.includes(v.sincronizar_pedidos_orcamentos)) problemas.push('"Gravar os pedidos aprovados como" inválido (ORCAMENTO ou PEDIDO)');
    v.modalidade_frete_pedido = texto(valor('modalidade_frete_pedido')).toUpperCase();
    if (!configuracao.FRETES.includes(v.modalidade_frete_pedido)) problemas.push('Modalidade do frete inválida (C, F, T, R, D ou S)');
    v.endereco_pedido = texto(valor('endereco_pedido')).toUpperCase();
    if (!configuracao.ENDERECOS.includes(v.endereco_pedido)) problemas.push('Endereço do pedido inválido (ENTREGA ou COBRANCA)');
    let fator = valor('fator_peso');
    fator = fator === null || fator === undefined || texto(fator) === '' ? null : Number(String(fator).replace(',', '.'));
    if (fator !== null && !(fator > 0 && fator < 10000)) problemas.push('Fator de multiplicação do peso inválido (maior que zero)');
    v.fator_peso = fator;
    v.seller_id_mercado_livre = texto(valor('seller_id_mercado_livre'));
    if (v.seller_id_mercado_livre.length > 20) problemas.push('Seller ID do Mercado Livre aceita no máximo 20 caracteres');
    let cancelados = valor('data_integracao_cancelados');
    cancelados = cancelados ? texto(cancelados).replace('T', ' ') : null;
    if (cancelados && /^\d{4}-\d{2}-\d{2}$/.test(cancelados)) cancelados += ' 00:00:00';
    if (cancelados && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(cancelados)) cancelados += ':00';
    if (cancelados && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(cancelados)) problemas.push('Data "cancelados a partir de" inválida');
    v.data_integracao_cancelados = cancelados;
    for (const campo of Object.keys(configuracao.FLAGS)) v[campo] = texto(valor(campo)).toUpperCase() === 'S' ? 'S' : 'N';
    for (const campo of Object.keys(configuracao.CODIGOS)) {
        v[campo] = inteiroOuNulo(valor(campo));
        if (Number.isNaN(v[campo])) problemas.push(`${ROTULOS[campo]} inválido(a)`);
    }

    // Códigos que precisam existir (422 com a lista)
    const checar = [
        ['tabela_preco_produto_id', `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`],
        ['tabela_preco_pedido_id', `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`],
        ['tipo_recebimento_pedido_id', `SELECT 1 x FROM ${P()}_financeiro.tip_rece WHERE CODIGO = :c`],
        ['forma_pagamento_pedido_id', `SELECT 1 x FROM ${P()}_publico.cad_fpgt WHERE CODIGO = :c`],
        ['setor_estoque_pedido_id', `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`],
        ['status_pedido_id', `SELECT 1 x FROM ${P()}_publico.status WHERE CODIGO = :c`],
        ['status_pedido_fulfillment_id', `SELECT 1 x FROM ${P()}_publico.status WHERE CODIGO = :c`],
        ['vendedor_padrao_id', `SELECT 1 x FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`],
        ['transportador_padrao_id', `SELECT 1 x FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`],
        ['caracteristica_largura_id', `SELECT 1 x FROM ${P()}_publico.caracteristicas WHERE CODIGO = :c`],
        ['caracteristica_altura_id', `SELECT 1 x FROM ${P()}_publico.caracteristicas WHERE CODIGO = :c`],
        ['caracteristica_comprimento_id', `SELECT 1 x FROM ${P()}_publico.caracteristicas WHERE CODIGO = :c`],
        ['empresa_parametro_estoca_id', `SELECT 1 x FROM ${P()}_principal.empresas WHERE FILIAL = :c`],
    ];
    for (const [campo, sql] of checar) if (v[campo] > 0 && !(await existe(sql, v[campo]))) problemas.push(`${ROTULOS[campo]}: o código ${v[campo]} não existe`);

    // Listas (trocadas inteiras quando vêm)
    const listas = {};
    if (b.setores_estoque !== undefined) {
        const s = Array.isArray(b.setores_estoque) ? [...new Set(b.setores_estoque.map((x) => Number(x && x.setor !== undefined ? x.setor : x)))] : null;
        if (!s || s.some((x) => !(x > 0))) problemas.push('Setores de estoque inválidos');
        else for (const x of s) if (!(await existe(`SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`, x))) problemas.push(`Setor de estoque ${x} não existe`);
        listas.setores = s || [];
    }
    if (b.vendedores !== undefined) {
        const lista = Array.isArray(b.vendedores) ? b.vendedores : null;
        if (!lista) problemas.push('Vendedores por canal inválidos');
        listas.vendedores = (lista || []).map((x, i) => ({
            linha: i + 1, canal: texto(x && x.canal), vendedor: inteiroOuNulo(x && x.vendedor_id),
            tipo: inteiroOuNulo(x && x.tipo_recebimento_id), forma: inteiroOuNulo(x && x.forma_pagamento_id),
        }));
        const vistos = new Set();
        for (const x of listas.vendedores) {
            const r = `Vendedores por canal, linha ${x.linha}`;
            if (!x.canal) problemas.push(`${r}: informe o código do canal de venda no marketplace`);
            else if (x.canal.length > 20 || !/^[A-Za-z0-9_.-]+$/.test(x.canal)) problemas.push(`${r}: código do canal inválido (letras, números, _ . -; até 20)`);
            else if (vistos.has(x.canal.toLowerCase())) problemas.push(`${r}: o canal ${x.canal} aparece duas vezes`);
            vistos.add(x.canal.toLowerCase());
            if (!(x.vendedor > 0)) problemas.push(`${r}: escolha o vendedor`);
            else if (!(await existe(`SELECT 1 x FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, x.vendedor))) problemas.push(`${r}: o vendedor ${x.vendedor} não existe`);
            if (!(x.tipo > 0)) problemas.push(`${r}: escolha o tipo de recebimento`);
            else if (!(await existe(`SELECT 1 x FROM ${P()}_financeiro.tip_rece WHERE CODIGO = :c`, x.tipo))) problemas.push(`${r}: o tipo de recebimento ${x.tipo} não existe`);
            if (Number.isNaN(x.forma)) problemas.push(`${r}: forma de pagamento inválida`);
            else if (x.forma > 0 && !(await existe(`SELECT 1 x FROM ${P()}_publico.cad_fpgt WHERE CODIGO = :c`, x.forma))) problemas.push(`${r}: a forma de pagamento ${x.forma} não existe`);
        }
    }
    if (b.canais !== undefined) {
        const c = Array.isArray(b.canais) ? [...new Set(b.canais.map(Number))] : null;
        if (!c || c.some((x) => !(x > 0))) problemas.push('Canais de venda inválidos');
        else for (const x of c) if (!(await existe(`SELECT 1 x FROM ${P()}_principal.canais_vendas_plug4market WHERE ID = :c`, x))) problemas.push(`Canal de venda ${x} não existe`);
        listas.canais = c || [];
    }
    if (b.faturamento !== undefined) {
        const lista = Array.isArray(b.faturamento) ? b.faturamento : null;
        if (!lista) problemas.push('Faturamento por canal inválido');
        listas.faturamento = (lista || []).map((x, i) => ({
            linha: i + 1, canal: inteiroOuNulo(x && x.canal_id), empresa: inteiroOuNulo(x && x.empresa_id), transacao: inteiroOuNulo(x && x.transacao_id),
            serie: inteiroOuNulo(x && x.serie_id), plano: inteiroOuNulo(x && x.plano_financeiro_id),
            faturar: texto(x && x.faturar).toUpperCase() || 'FATURAR', fulfillment: texto(x && x.fulfillment).toUpperCase() === 'S' ? 'S' : 'N',
            buscar_cnpj: texto(x && x.buscar_cnpj).toUpperCase() === 'S' ? 'S' : 'N',
        }));
        const vistos = new Set();
        for (const f of listas.faturamento) {
            const r = `Faturamento por canal, linha ${f.linha}`;
            if (!(f.canal > 0)) problemas.push(`${r}: escolha o canal de venda`);
            else if (!(await existe(`SELECT 1 x FROM ${P()}_principal.canais_vendas_plug4market WHERE ID = :c`, f.canal))) problemas.push(`${r}: o canal ${f.canal} não existe`);
            if (!(f.empresa > 0)) problemas.push(`${r}: escolha a empresa que fatura`);
            else if (!(await empresaExiste(f.empresa, req))) problemas.push(`${r}: a empresa ${f.empresa} não existe ou não está liberada para você`);
            if (!(f.transacao > 0)) problemas.push(`${r}: escolha a transação`);
            else if (f.empresa > 0) {
                const [t] = await consulta(`SELECT 1 x FROM ${P()}_principal.transacoes WHERE FILIAL = :e AND CODIGO = :t`, { e: f.empresa, t: f.transacao });
                if (!t) problemas.push(`${r}: a transação ${f.transacao} não existe na empresa ${f.empresa}`);
            }
            if (!(f.serie > 0)) problemas.push(`${r}: escolha a série`);
            else if (!(await existe(`SELECT 1 x FROM ${P()}_principal.series WHERE CODIGO = :c`, f.serie))) problemas.push(`${r}: a série ${f.serie} não existe`);
            if (Number.isNaN(f.plano)) problemas.push(`${r}: plano financeiro inválido`);
            else if (f.plano > 0 && !(await existe(`SELECT 1 x FROM ${P()}_principal.plano_financeiro WHERE CODIGO = :c`, f.plano))) problemas.push(`${r}: o plano financeiro ${f.plano} não existe`);
            if (!configuracao.FATURAR.includes(f.faturar)) problemas.push(`${r}: "faturar os pedidos" inválido`);
            const chave = `${f.canal}:${f.empresa}:${f.fulfillment}`;
            if (vistos.has(chave)) problemas.push(`${r}: o mesmo canal, empresa e fulfillment aparecem duas vezes`);
            vistos.add(chave);
        }
    }

    // Regras ao ligar
    const temAcesso = !!((v.usuario && (senhaNova || (conf && conf.senha))) || (conf && conf.tokenWeb && conf.tokenWeb.refreshToken) || (conf && conf.tokenDesktop.refreshToken));
    if (v.ativo === 'S') {
        if (!v.url) problemas.push('Para ligar, informe o endereço da MaestriaTech Marketplace');
        if (!temAcesso) problemas.push('Para ligar, informe o usuário e a senha da MaestriaTech Marketplace');
    }
    if (v.ativo === 'S' && v.processado_por === 'WEB') {
        if ((v.sincronizar_pedidos === 'S' || v.sincronizar_orcamentos === 'S') && !(v.tipo_recebimento_pedido_id > 0)) {
            problemas.push('Para importar os pedidos pelo MaestriaTech, escolha o tipo de recebimento padrão');
        }
        const setores = listas.setores || (antes.setores_estoque || []).map((x) => x.setor);
        if (v.integrar_estoque === 'S' && !setores.length) problemas.push('Para enviar o estoque pelo MaestriaTech, marque ao menos um setor de estoque');
    }
    return { problemas, valores: v, senhaNova, listas };
}

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, `consultar a integração ${NOME}`, 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({ ...dados, ...(await nomesDosCodigos(dados)), contagens: await contagens(req.params.id, dados.id) });
    } catch (erro) {
        console.error('Erro em plug4market.obter:', erro.message);
        res.status(500).json({ message: `Erro ao consultar a integração ${NOME}.` });
    }
};

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, `alterar a integração ${NOME}`, 'alterar');
    const empresaId = Number(req.params.id);
    try {
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const linhaAtual = await configuracao.linha(empresaId);
        const confAtual = configuracao.montar(linhaAtual);
        const { problemas, valores: v, senhaNova, listas } = await validar(b, antes, confAtual, req);
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        // Credenciais da web: usuário (tela) + senha (nova ou a atual). As do desktop (USUARIO/SENHA) nunca são gravadas.
        let credenciaisWeb = {};
        if (confAtual && !confAtual.erroCredenciais && linhaAtual && linhaAtual.CREDENCIAIS_WEB) credenciaisWeb = configuracao.decifrarCredenciais(empresaId, linhaAtual.CREDENCIAIS_WEB);
        else if (confAtual && confAtual.credenciaisDoDesktop && !senhaNova && v.usuario === confAtual.usuario) credenciaisWeb = { usuario: confAtual.usuario, senha: confAtual.senha };
        const usuarioTrocado = v.usuario !== (credenciaisWeb.usuario || (confAtual ? confAtual.usuario : ''));
        credenciaisWeb = { usuario: v.usuario, senha: senhaNova || credenciaisWeb.senha || '' };
        let cifradas;
        try { cifradas = configuracao.cifrarCredenciais(empresaId, credenciaisWeb); } catch (erro) { return res.status(409).json({ message: erro.message }); }

        const cols = await configuracao.colunas('principal', 'integracao_plug4market');
        if (!cols.has('PROCESSADO_POR') || !cols.has('CREDENCIAIS_WEB')) {
            return res.status(409).json({ message: 'A base ainda não tem as colunas da integração no MaestriaTech (script_integracao_plug4market.sql). Fale com o suporte da Xkey.' });
        }
        const sets = {
            ATIVO: v.ativo, PROCESSADO_POR: v.processado_por, URL: v.url || null, CREDENCIAIS_WEB: cifradas, FOTOS_ORIGEM: v.fotos_origem,
            SKU_PRODUTO: v.sku_produto, CAMPO_DESCRICAO_PRODUTO: v.campo_descricao_produto, SINCRONIZAR_ESTOQUE: v.sincronizar_estoque,
            FORMULA_ESTOQUE: v.formula_estoque || null, SINCRONIZAR_PEDIDOS_ORCAMENTOS: v.sincronizar_pedidos_orcamentos,
            MODALIDADE_FRETE_PEDIDO: v.modalidade_frete_pedido, ENDERECO_PEDIDO: v.endereco_pedido, FATOR_PESO_PRODUTO: v.fator_peso,
            SELLER_ID_MERCADO_LIVRE: v.seller_id_mercado_livre || null, DATA_INTEGRACAO_CANCELADOS: v.data_integracao_cancelados, DATA_ALTERACAO_WEB: configuracao.paraTexto(new Date()),
        };
        for (const [campo, [coluna]] of Object.entries(configuracao.FLAGS)) sets[coluna] = v[campo];
        // Códigos: o desktop grava 0 para "sem vínculo"
        for (const [campo, coluna] of Object.entries(configuracao.CODIGOS)) sets[coluna] = v[campo] || 0;
        // Usuário ou senha trocados: o token gravado pela web é de outro acesso (descartado)
        if (usuarioTrocado || senhaNova || v.url !== (confAtual ? confAtual.urlBase : '')) { sets.TOKEN_WEB = null; sets.VALIDADE_TOKEN_WEB = null; }
        // Volta para o desktop: o desktop só renova pelo refresh token dele (o login do desktop está desligado) — leva o
        // token mais novo da web para as colunas do desktop, para ele continuar sem um novo acesso.
        const voltaDesktop = confAtual && confAtual.processadoPor === 'WEB' && v.processado_por === 'DESKTOP';
        if (voltaDesktop) {
            const emMemoria = tokenEmMemoria(confAtual);
            const web = emMemoria ? { ...emMemoria, validade: new Date(emMemoria.validade) } : (confAtual.tokenWeb ? { ...confAtual.tokenWeb, validade: confAtual.validadeTokenWeb } : null);
            if (web && web.accessToken && (!confAtual.tokenDesktop.validade || (web.validade && web.validade > confAtual.tokenDesktop.validade))) {
                sets.TOKEN = web.accessToken; sets.REFRESH_TOKEN = web.refreshToken || null; sets.VALIDADE_TOKEN = web.validade ? configuracao.paraTexto(web.validade) : null;
            }
        }
        const usadas = Object.keys(sets).filter((c) => cols.has(c));
        const repl = Object.fromEntries(usadas.map((c) => [c, sets[c]]));

        await db_principal.transaction(async (t) => {
            let integracaoId = linhaAtual ? linhaAtual.ID : null;
            if (!integracaoId) {
                await db_principal.query(`INSERT INTO ${P()}_principal.integracao_plug4market (EMPRESA_ID, ATIVO) VALUES (:empresa, 'N')`, { type: QueryTypes.INSERT, replacements: { empresa: empresaId }, transaction: t });
                const [nova] = await consulta(`SELECT ID FROM ${P()}_principal.integracao_plug4market WHERE EMPRESA_ID = :empresa ORDER BY ID DESC LIMIT 1`, { empresa: empresaId }, t);
                integracaoId = nova.ID;
            }
            await db_principal.query(`UPDATE ${P()}_principal.integracao_plug4market SET ${usadas.map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :ID_LINHA`,
                { type: QueryTypes.UPDATE, replacements: { ...repl, ID_LINHA: integracaoId }, transaction: t });
            if (listas.setores) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_plug4market_setor_est WHERE INTEGRACAO_PLUG4MARKET_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const setor of listas.setores) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.integracao_plug4market_setor_est (INTEGRACAO_PLUG4MARKET_ID, SETOR_ESTOQUE_ID) VALUES (:id, :setor)`, { replacements: { id: integracaoId, setor }, transaction: t });
                }
            }
            if (listas.vendedores) {
                await db_principal.query(`DELETE FROM ${P()}_principal.vendedores_sax_plug4market WHERE INTEGRACAO_PLUG4MARKET_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const x of listas.vendedores) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.vendedores_sax_plug4market (INTEGRACAO_PLUG4MARKET_ID, USUARIO_ID, PLUG4MARKET_ID, TIPO_RECEBIMENTO_ID, FORMA_PAGAMENTO_ID)
                        VALUES (:id, :vendedor, :canal, :tipo, :forma)`, { replacements: { id: integracaoId, vendedor: x.vendedor, canal: x.canal, tipo: x.tipo, forma: x.forma || 0 }, transaction: t });
                }
            }
            if (listas.canais) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_plug4market_canais WHERE INTEGRACAO_PLUG4MARKET_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const canal of listas.canais) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.integracao_plug4market_canais (INTEGRACAO_PLUG4MARKET_ID, CANAL_VENDA_ID) VALUES (:id, :canal)`, { replacements: { id: integracaoId, canal }, transaction: t });
                }
            }
            if (listas.faturamento) {
                // BUSCAR_CNPJ_EMPRESA só nas bases que já têm a coluna (desktop ou script_integracao_plug4market.sql, seção 10)
                const buscar = await configuracao.temBuscarCnpj(t);
                await db_principal.query(`DELETE FROM ${P()}_principal.faturamento_pedido_plug4market WHERE INTEGRACAO_PLUG4MARKET_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const f of listas.faturamento) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.faturamento_pedido_plug4market
                        (INTEGRACAO_PLUG4MARKET_ID, CANAL_VENDA_ID, EMPRESA_ID, TRANSACAO_ID, SERIE_ID, PLANO_FINANCEIRO_ID, FATURAR_PEDIDOS, FULFILLMENT${buscar ? ', BUSCAR_CNPJ_EMPRESA' : ''})
                        VALUES (:id, :canal, :empresa, :transacao, :serie, :plano, :faturar, :fulfillment${buscar ? ', :buscar' : ''})`, {
                        replacements: { id: integracaoId, canal: f.canal, empresa: f.empresa, transacao: f.transacao, serie: f.serie, plano: f.plano || null, faturar: f.faturar, fulfillment: f.fulfillment, buscar: f.buscar_cnpj },
                        transaction: t,
                    });
                }
            }
        });
        if (sets.TOKEN_WEB === null && confAtual) esquecerToken(confAtual);
        const depois = await paraTela(empresaId);
        await auditoria.registrar(req, {
            ...LOG, registroId: empresaId, acao: linhaAtual ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linhaAtual ? paraLog(antes) : null, depois: paraLog(depois, senhaNova ? (antes.possui_senha ? 'alterada' : 'configurada') : null),
        });
        if (v.ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, empresaId, 'plug4market')
                .catch((e) => console.error('MaestriaTech Marketplace: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        res.json({ message: `Integração ${NOME} salva.`, data: depois });
    } catch (erro) {
        if (erro instanceof configuracao.ErroConfiguracao) return res.status(409).json({ message: erro.message });
        console.error('Erro em plug4market.salvar:', erro.message, erro.stack && erro.stack.split('\n')[1]);
        res.status(500).json({ message: `Erro ao salvar a integração ${NOME}.` });
    }
};

/** Testa a conexão com o gravado e o digitado (campos vazios usam os gravados). Só consultas. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, `testar a integração ${NOME}`, 'testar');
    const b = req.body || {};
    const empresaId = b.empresa_id ?? b.empresa ?? req.query.empresa;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const url = texto(b.url).replace(/\/+$/, '');
        if (url && !/^https?:\/\/[^\s/]+/i.test(url)) return res.status(422).json({ message: 'Revise os campos: endereço da MaestriaTech Marketplace inválido.', campos: ['Endereço da MaestriaTech Marketplace inválido'] });
        const gravada = (await configuracao.configuracao(empresaId)) || configuracao.montar({ EMPRESA_ID: empresaId, ATIVO: 'N' });
        if (!gravada.cnpjEmpresa) gravada.cnpjEmpresa = await configuracao.cnpjDaEmpresa(empresaId);
        const digitou = !!(texto(b.usuario) && texto(b.usuario) !== gravada.usuario) || !!(b.senha && String(b.senha)) || !!(url && url !== gravada.urlBase);
        const conf = {
            ...gravada, url: url || gravada.url, urlBase: url || gravada.urlBase,
            usuario: texto(b.usuario) || gravada.usuario, senha: (b.senha && String(b.senha)) || gravada.senha,
        };
        if (digitou) { conf.tokenWeb = null; conf.validadeTokenWeb = null; }
        // Com dados digitados (ainda não salvos) ou com o desktop processando: só login, sem gravar o token
        const opcoes = digitou ? { forcarLogin: true, persistir: false, usarTokenDesktop: false, cache: new Map() } : {};
        res.json(await testarConexao(conf, opcoes));
    } catch (erro) {
        console.error('Erro em plug4market.testar:', erro.message);
        res.status(500).json({ message: `Erro ao testar a integração ${NOME}.` });
    }
};

/** Listas da tela (só códigos e nomes). */
module.exports.opcoes = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, `consultar a integração ${NOME}`, 'consultar');
        const empresaId = Number(req.params.id);
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const tenta = (sql, repl = {}) => consulta(sql, repl).catch(() => []);
        const empresas = await tenta(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(NOME_FANTASIA, ''), RAZAO_SOCIAL)) nome FROM ${P()}_principal.empresas ORDER BY FILIAL`);
        const liberadas = [];
        for (const e of empresas) if (await filiais.liberada(req, Number(e.codigo))) liberadas.push({ codigo: Number(e.codigo), nome: e.nome || '' });
        const codigos = liberadas.map((e) => e.codigo);
        res.json({
            empresas: liberadas,
            setores: await tenta(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL empresa FROM ${P()}_principal.setores WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO`),
            tabelas_preco: await tenta(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${P()}_publico.tab_precos WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO`),
            tipos_recebimento: await tenta(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${P()}_financeiro.tip_rece WHERE IFNULL(ATIVO, 'S') = 'S' AND FILIAL IN (0, :e) ORDER BY NOME`, { e: empresaId }),
            formas_pagamento: await tenta(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${P()}_publico.cad_fpgt WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY DESCRICAO`),
            status: await tenta(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${P()}_publico.status ORDER BY CODIGO`),
            caracteristicas: await tenta(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${P()}_publico.caracteristicas ORDER BY DESCRICAO`),
            canais: await tenta(`SELECT ID id, CANAL_VENDA_ID canal_venda_id, TRIM(DESCRICAO) nome, ATIVO ativo FROM ${P()}_principal.canais_vendas_plug4market ORDER BY DESCRICAO`),
            transacoes: codigos.length ? await tenta(`SELECT FILIAL empresa, CODIGO codigo, TRIM(NOME) nome FROM ${P()}_principal.transacoes WHERE FILIAL IN (:c) ORDER BY FILIAL, CODIGO`, { c: codigos }) : [],
            series: codigos.length ? await tenta(`SELECT FILIAL empresa, CODIGO codigo, TRIM(NOME) nome, TRIM(SERIE) serie FROM ${P()}_principal.series WHERE FILIAL IN (:c) ORDER BY FILIAL, CODIGO`, { c: codigos }) : [],
            planos_financeiros: await tenta(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${P()}_principal.plano_financeiro WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO`),
            parcelas_formula: configuracao.PARCELAS_FORMULA.map((p) => ({ chave: p.chave, rotulo: p.rotulo })),
        });
    } catch (erro) {
        console.error('Erro em plug4market.opcoes:', erro.message);
        res.status(500).json({ message: `Erro ao consultar as listas da integração ${NOME}.` });
    }
};

module.exports.log = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, `consultar a integração ${NOME}`, 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const offset = Math.max(0, Number(req.query.offset) || 0);
        const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
        const erros = req.query.erros === '1' ? ' AND (STATUS = 0 OR STATUS >= 400)' : '';
        const repl = { e: Number(req.params.id), offset, limit };
        const [tot] = await consulta(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_plug4market WHERE EMPRESA_ID = :e${erros}`, repl);
        const data = await consulta(`SELECT DATE_FORMAT(DATA, '%Y-%m-%d %H:%i:%s') data, METODO metodo, ROTA rota, STATUS status, DURACAO_MS duracao_ms, TENTATIVA tentativa,
                ORIGEM origem, RESUMO resumo, (STATUS = 0 OR STATUS >= 400) erro
              FROM ${P()}_xlog.log_plug4market WHERE EMPRESA_ID = :e${erros} ORDER BY ID DESC LIMIT :limit OFFSET :offset`, repl);
        res.json({ total: Number(tot && tot.qtd) || 0, data: data.map((l) => ({ ...l, erro: !!Number(l.erro) })) });
    } catch (erro) {
        console.error('Erro em plug4market.log:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar o log das chamadas.' });
    }
};

// ------------------------------------------------------------------------------------- canais de venda (489)

const TIPOS_LISTAGEM = ['NENHUM', 'CLASSICO', 'PREMIUM'];
const canalParaTela = (c) => (c ? {
    id: Number(c.ID), canal_venda_id: Number(c.CANAL_VENDA_ID), descricao: texto(c.DESCRICAO), ativo: c.ATIVO === 'N' ? 'N' : 'S',
    tipo_listagem: TIPOS_LISTAGEM.includes(texto(c.TIPO_LISTAGEM)) ? texto(c.TIPO_LISTAGEM) : 'NENHUM',
    tabela_preco_id: Number(c.TABELA_PRECO_ID) || null, importar_valor_frete: c.IMPORTAR_VALOR_FRETE_PEDIDOS === 'N' ? 'N' : 'S',
} : null);

async function lerCanal(id) {
    const [c] = await consulta(`SELECT * FROM ${P()}_principal.canais_vendas_plug4market WHERE ID = :id`, { id: Number(id) || 0 });
    return c || null;
}

module.exports.canais = async function (req, res) {
    try {
        if (!await temPermissao(req, 'canais_consultar')) return semPermissao(res, 'consultar os canais de venda da MaestriaTech Marketplace', 'canais_consultar');
        const linhas = await consulta(`SELECT c.*, TRIM(t.DESCRICAO) TABELA_NOME,
                (SELECT COUNT(*) FROM ${P()}_principal.integracao_plug4market_canais ic WHERE ic.CANAL_VENDA_ID = c.ID) USOS
              FROM ${P()}_principal.canais_vendas_plug4market c LEFT JOIN ${P()}_publico.tab_precos t ON t.CODIGO = c.TABELA_PRECO_ID ORDER BY c.DESCRICAO`);
        res.json({ data: linhas.map((c) => ({ ...canalParaTela(c), tabela_preco_nome: c.TABELA_NOME || '', integracoes: Number(c.USOS) || 0 })) });
    } catch (erro) {
        console.error('Erro em plug4market.canais:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar os canais de venda.' });
    }
};

async function validarCanal(b, id = null) {
    const problemas = [];
    const v = {
        canal_venda_id: inteiroOuNulo(b.canal_venda_id), descricao: texto(b.descricao), ativo: texto(b.ativo).toUpperCase() === 'N' ? 'N' : 'S',
        tipo_listagem: texto(b.tipo_listagem).toUpperCase() || 'NENHUM', tabela_preco_id: inteiroOuNulo(b.tabela_preco_id),
        importar_valor_frete: texto(b.importar_valor_frete).toUpperCase() === 'N' ? 'N' : 'S',
    };
    if (!(v.canal_venda_id > 0)) problemas.push('Informe o código do canal no marketplace (número)');
    if (!v.descricao) problemas.push('Informe a descrição');
    if (v.descricao.length > 255) problemas.push('A descrição aceita no máximo 255 caracteres');
    if (!TIPOS_LISTAGEM.includes(v.tipo_listagem)) problemas.push('Tipo de anúncio inválido (NENHUM, CLASSICO ou PREMIUM)');
    if (Number.isNaN(v.tabela_preco_id)) problemas.push('Tabela de preços inválida');
    else if (v.tabela_preco_id > 0 && !(await existe(`SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`, v.tabela_preco_id))) problemas.push(`A tabela de preços ${v.tabela_preco_id} não existe`);
    if (v.canal_venda_id > 0) {
        const [rep] = await consulta(`SELECT ID FROM ${P()}_principal.canais_vendas_plug4market WHERE CANAL_VENDA_ID = :c AND ID <> :id`, { c: v.canal_venda_id, id: Number(id) || 0 });
        if (rep) problemas.push(`O canal ${v.canal_venda_id} já está cadastrado`);
    }
    return { problemas, v };
}

module.exports.criarCanal = async function (req, res) {
    if (!await temPermissao(req, 'canais_novo')) return semPermissao(res, 'cadastrar canais de venda da MaestriaTech Marketplace', 'canais_novo');
    try {
        const { problemas, v } = await validarCanal(req.body || {});
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
        const [id] = await db_principal.query(`INSERT INTO ${P()}_principal.canais_vendas_plug4market (CANAL_VENDA_ID, DESCRICAO, ATIVO, TIPO_LISTAGEM, TABELA_PRECO_ID, IMPORTAR_VALOR_FRETE_PEDIDOS)
            VALUES (:canal, :descricao, :ativo, :tipo, :tabela, :frete)`, {
            type: QueryTypes.INSERT, replacements: { canal: v.canal_venda_id, descricao: v.descricao, ativo: v.ativo, tipo: v.tipo_listagem, tabela: v.tabela_preco_id || null, frete: v.importar_valor_frete },
        });
        const depois = canalParaTela(await lerCanal(id));
        await auditoria.registrar(req, { ...LOG_CANAL, registroId: Number(id), acao: 'I', descricao: v.descricao, antes: null, depois });
        res.status(201).json({ message: 'Canal de venda cadastrado.', data: depois });
    } catch (erro) {
        console.error('Erro em plug4market.criarCanal:', erro.message);
        res.status(500).json({ message: 'Erro ao cadastrar o canal de venda.' });
    }
};

module.exports.alterarCanal = async function (req, res) {
    if (!await temPermissao(req, 'canais_alterar')) return semPermissao(res, 'alterar canais de venda da MaestriaTech Marketplace', 'canais_alterar');
    try {
        const atual = await lerCanal(req.params.id);
        if (!atual) return res.status(404).json({ message: 'Canal de venda não encontrado.' });
        const antes = canalParaTela(atual);
        const { problemas, v } = await validarCanal({ ...antes, ...(req.body || {}) }, atual.ID);
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
        await db_principal.query(`UPDATE ${P()}_principal.canais_vendas_plug4market SET CANAL_VENDA_ID = :canal, DESCRICAO = :descricao, ATIVO = :ativo,
            TIPO_LISTAGEM = :tipo, TABELA_PRECO_ID = :tabela, IMPORTAR_VALOR_FRETE_PEDIDOS = :frete WHERE ID = :id`, {
            type: QueryTypes.UPDATE, replacements: { canal: v.canal_venda_id, descricao: v.descricao, ativo: v.ativo, tipo: v.tipo_listagem, tabela: v.tabela_preco_id || null, frete: v.importar_valor_frete, id: atual.ID },
        });
        const depois = canalParaTela(await lerCanal(atual.ID));
        await auditoria.registrar(req, { ...LOG_CANAL, registroId: Number(atual.ID), acao: 'A', descricao: v.descricao, antes, depois });
        res.json({ message: 'Canal de venda alterado.', data: depois });
    } catch (erro) {
        console.error('Erro em plug4market.alterarCanal:', erro.message);
        res.status(500).json({ message: 'Erro ao alterar o canal de venda.' });
    }
};

module.exports.excluirCanal = async function (req, res) {
    if (!await temPermissao(req, 'canais_excluir')) return semPermissao(res, 'excluir canais de venda da MaestriaTech Marketplace', 'canais_excluir');
    try {
        const atual = await lerCanal(req.params.id);
        if (!atual) return res.status(404).json({ message: 'Canal de venda não encontrado.' });
        // Em uso: nas integrações, no faturamento por canal, nos anúncios ou nos pedidos → 409 (inative em vez de excluir)
        const usos = [];
        const conta = async (sql, rotulo) => {
            try { const [l] = await consulta(sql, { id: Number(atual.ID), canal: Number(atual.CANAL_VENDA_ID) }); if (Number(l && l.qtd) > 0) usos.push(`${rotulo} (${Number(l.qtd)})`); } catch (e) { /* tabela ausente na base */ }
        };
        await conta(`SELECT COUNT(*) qtd FROM ${P()}_principal.integracao_plug4market_canais WHERE CANAL_VENDA_ID = :id`, 'integrações das empresas');
        await conta(`SELECT COUNT(*) qtd FROM ${P()}_principal.faturamento_pedido_plug4market WHERE CANAL_VENDA_ID = :id`, 'faturamento por canal');
        await conta(`SELECT COUNT(*) qtd FROM ${P()}_publico.produto_plug4market_canais WHERE CANAL_VENDA_ID = :id`, 'anúncios de produtos');
        await conta(`SELECT COUNT(*) qtd FROM ${P()}_publico.grade_plug4market_canais WHERE CANAL_VENDA_ID = :id`, 'anúncios de grades');
        await conta(`SELECT COUNT(*) qtd FROM ${P()}_publico.padronizado_plug4market_canais WHERE CANAL_VENDA_ID = :id`, 'anúncios de padronizados');
        await conta(`SELECT COUNT(*) qtd FROM ${P()}_principal.cad_orca WHERE CANAL_VENDA_PLUG4MARKET_ID = :canal`, 'pedidos');
        if (usos.length) {
            return res.status(409).json({ message: `O canal "${texto(atual.DESCRICAO)}" está em uso e não pode ser excluído: ${usos.join(', ')}. Inative-o.`, usos });
        }
        await db_principal.query(`DELETE FROM ${P()}_principal.canais_vendas_plug4market WHERE ID = :id`, { type: QueryTypes.DELETE, replacements: { id: Number(atual.ID) } });
        await auditoria.registrar(req, { ...LOG_CANAL, registroId: Number(atual.ID), acao: 'E', descricao: texto(atual.DESCRICAO), antes: canalParaTela(atual), depois: null });
        res.json({ message: 'Canal de venda excluído.' });
    } catch (erro) {
        console.error('Erro em plug4market.excluirCanal:', erro.message);
        res.status(500).json({ message: 'Erro ao excluir o canal de venda.' });
    }
};

module.exports.PERMISSOES = PERMISSOES;
module.exports.validar = validar;
