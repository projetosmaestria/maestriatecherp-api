const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/magento2/configuracao');
const { chamadaPermitida } = require('../../services/integracao/magento2/cliente_http');
const { testarConexao } = require('../../services/integracao/magento2/conexao');
const cronMagento2 = require('../../services/integracao/magento2/cron');

/*
 * Integração Magento 2 — configuração por empresa (etapa 1: conexão e de-para de pagamento; pedidos, estoque, preço e
 * catálogo entram nas próximas etapas). Tabela do desktop ${DB_PREFIX}_principal.integracao_magento2 (+ colunas da web)
 * e integracao_magento2_pagamento (só da web).
 *
 *   GET  /integracao/magento2/empresa/:id              configuração (segredos nunca voltam: só possui_*)   1014.01 / 315.01
 *   PUT  /integracao/magento2/empresa/:id              grava (segredo vazio mantém o atual)                 1014.03 / 315.03
 *   POST /integracao/magento2/testar                   testa com o gravado + o digitado (só consultas)      1014.06 / 315.03
 *   GET  /integracao/magento2/empresa/:id/pagamentos   de-para método da loja → tipo de recebimento        1014.01 / 315.01
 *   PUT  /integracao/magento2/empresa/:id/pagamentos   grava a lista inteira do de-para + tipo padrão       1014.03 / 315.03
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
const LOG = {
    tabela: 'integracao_magento2', entidade: 'Integração Magento 2',
    rotulos: {
        ativo: 'Integração ativa', processado_por: 'Processada por', url: 'URL da loja', autenticacao: 'Autenticação', token: 'Token de integração',
        consumer_key: 'Consumer key', consumer_secret: 'Consumer secret', access_token: 'Access token', token_secret: 'Access token secret',
        website_id: 'Site (website) da loja', modo_estoque: 'Modo de estoque', fonte_estoque: 'Fonte de estoque (MSI)',
        tipo_recebimento_padrao_id: 'Tipo de recebimento padrão', forma_pagamento_padrao_id: 'Forma de pagamento padrão',
        tabela_preco_pedido_id: 'Tabela de preços dos pedidos', vendedor_padrao_id: 'Vendedor padrão dos pedidos', setor_pedido_id: 'Setor de estoque dos pedidos',
        transportadora_padrao_id: 'Transportadora padrão', frete_pedido: 'Modalidade do frete', atributo_documento: 'Atributo do CPF/CNPJ na loja',
        ultima_leitura_pedidos: 'Ler pedidos alterados a partir de',
        integrar_estoque: 'Enviar o estoque', calculo_estoque: 'Cálculo do estoque', formula_estoque: 'Fórmula do estoque', setores_estoque: 'Setores de estoque',
        integrar_preco: 'Enviar os preços', tabelas_preco: 'Tabelas de preços × grupos de cliente', conferencia_noturna: 'Conferência noturna de estoque e preço',
        comentario_faturado: 'Comentário ao faturar', status_faturado: 'Status na loja ao faturar', enviar_fatura: 'Criar a fatura na loja',
        enviado_ao_faturar: 'Enviado ao faturar (rastreio com o número da nota)', enviar_rastreio: 'Enviar o rastreio', enviar_cancelamento: 'Cancelar na loja',
        notificar_cliente: 'Avisar o cliente por e-mail',
        conjunto_atributos_id: 'Conjunto de atributos dos produtos novos', categoria_raiz_id: 'Categoria raiz dos grupos', enviar_fotos: 'Enviar as fotos',
        atributo_marca: 'Atributo da marca', atributo_largura: 'Atributo da largura', atributo_altura: 'Atributo da altura',
        atributo_comprimento: 'Atributo do comprimento', atributo_codigo_barras: 'Atributo do código de barras',
        caracteristica_largura_id: 'Característica da largura', caracteristica_altura_id: 'Característica da altura',
        caracteristica_comprimento_id: 'Característica do comprimento', fator_peso: 'Fator de peso (peso sem unidade definida)',
        atributos_grade: 'Atributos da grade',
    },
};
const LOG_PAGAMENTO = {
    tabela: 'integracao_magento2_pagamento', entidade: 'Magento 2: método de pagamento',
    rotulos: { metodo: 'Método da loja', descricao: 'Descrição', tipo_recebimento_id: 'Tipo de recebimento', forma_pagamento_id: 'Forma de pagamento' },
};
const SEGREDOS = [['token', 'Token de integração'], ['consumer_key', 'Consumer key'], ['consumer_secret', 'Consumer secret'], ['access_token', 'Access token'], ['token_secret', 'Access token secret']];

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
    const url = conf ? conf.urlRest : '';
    return {
        chamadas_liberadas: url ? chamadaPermitida(url) : process.env.MAGENTO2_LIBERADO === 'S',
        rotina_agendada: cronMagento2.ligado(),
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
        pedidos_pendentes: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_magento2 WHERE EMPRESA_ID = :empresa AND SITUACAO IN ('P', 'E')`),
        pedidos_com_pendencia: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_magento2 WHERE EMPRESA_ID = :empresa AND IFNULL(PENDENCIA, '') <> ''`),
        fila_desktop: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'MAGENTO2' AND EMPRESA_ID = :empresa`),
        chamadas_com_erro_24h: await um(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_magento2 WHERE EMPRESA_ID = :empresa AND (STATUS = 0 OR STATUS >= 400) AND DATA >= DATE_SUB(NOW(), INTERVAL 1 DAY)`),
    };
}

/** Nomes do vendedor e da transportadora padrão (para o campo de busca da tela). */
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

/** Configuração para a tela (sem segredos), também quando a empresa ainda não tem linha. */
async function paraTela(empresaId) {
    const l = await configuracao.linha(empresaId);
    const conf = configuracao.montar(l);
    if (!conf) {
        return {
            empresa_id: Number(empresaId), configurado: false, ativo: 'N', processado_por: 'DESKTOP', url: '', url_rest: '', autenticacao: 'BEARER',
            possui_token: false, token_do_desktop: false, possui_consumer_key: false, possui_consumer_secret: false, possui_access_token: false,
            possui_token_secret: false, erro_credenciais: null, acesso_completo: false, website_id: null, modo_estoque: 'LEGADO', fonte_estoque: '',
            tipo_recebimento_padrao_id: null, forma_pagamento_padrao_id: null, ultima_leitura_pedidos: null, automatica_desktop: 'N', data_alteracao_web: null,
            tabela_preco_pedido_id: null, vendedor_padrao_id: null, setor_pedido_id: null, transportadora_padrao_id: null, frete_pedido: 'C',
            atributo_documento: 'cpf', transportadora_por_estado: 'N',
            integrar_estoque: 'S', integrar_preco: 'S', calculo_estoque: 'ESTOQUE_ATUAL', formula_estoque: '', conferencia_noturna: 'N', ultima_conferencia: null,
            enviar_fatura: 'N', comentario_faturado: 'S', status_faturado: '', notificar_cliente: 'S', enviar_rastreio: 'S', enviado_ao_faturar: 'N', enviar_cancelamento: 'S',
            conjunto_atributos_id: null, categoria_raiz_id: 2, enviar_fotos: 'S', atributo_marca: 'manufacturer', atributo_largura: 'correios_width',
            atributo_altura: 'correios_height', atributo_comprimento: 'correios_depth', atributo_codigo_barras: 'codigo_de_barras',
            caracteristica_largura_id: null, caracteristica_altura_id: null, caracteristica_comprimento_id: null, fator_peso: null,
            setores_estoque: [], tabelas_preco: [], atributos_grade: [],
            ambiente: ambiente(null),
        };
    }
    return {
        configurado: true, ...configuracao.paraTela(conf, l), ambiente: ambiente(conf),
        setores_estoque: (await configuracao.setoresEstoque(conf.id)).map((x) => ({ setor: Number(x.setor), nome: x.nome || '' })),
        tabelas_preco: await configuracao.tabelasPreco(conf.id),
        atributos_grade: [...(await configuracao.atributosGrade(conf.empresaId)).entries()].map(([caracteristica_id, atributo]) => ({ caracteristica_id, atributo })),
    };
}

/** Versão para o log de auditoria: segredos só como "configurado"/"alterado". */
const paraLog = (t, trocados = {}) => (t && t.configurado ? {
    ativo: t.ativo, processado_por: t.processado_por, url: t.url, autenticacao: t.autenticacao,
    token: trocados.token || (t.possui_token ? 'configurado' : ''),
    consumer_key: trocados.consumer_key || (t.possui_consumer_key ? 'configurado' : ''),
    consumer_secret: trocados.consumer_secret || (t.possui_consumer_secret ? 'configurado' : ''),
    access_token: trocados.access_token || (t.possui_access_token ? 'configurado' : ''),
    token_secret: trocados.token_secret || (t.possui_token_secret ? 'configurado' : ''),
    website_id: t.website_id, modo_estoque: t.modo_estoque, fonte_estoque: t.fonte_estoque,
    tipo_recebimento_padrao_id: t.tipo_recebimento_padrao_id, forma_pagamento_padrao_id: t.forma_pagamento_padrao_id,
    tabela_preco_pedido_id: t.tabela_preco_pedido_id, vendedor_padrao_id: t.vendedor_padrao_id, setor_pedido_id: t.setor_pedido_id,
    transportadora_padrao_id: t.transportadora_padrao_id, frete_pedido: t.frete_pedido, atributo_documento: t.atributo_documento,
    ultima_leitura_pedidos: t.ultima_leitura_pedidos,
    integrar_estoque: t.integrar_estoque, calculo_estoque: t.calculo_estoque, formula_estoque: t.formula_estoque,
    setores_estoque: (t.setores_estoque || []).map((x) => x.setor).join(', '), integrar_preco: t.integrar_preco,
    tabelas_preco: (t.tabelas_preco || []).map((x) => `${x.tabela}${x.grupo ? ` (grupo ${x.grupo})` : ' (preço base)'}`).join(', '),
    conferencia_noturna: t.conferencia_noturna, comentario_faturado: t.comentario_faturado, status_faturado: t.status_faturado, enviar_fatura: t.enviar_fatura,
    enviado_ao_faturar: t.enviado_ao_faturar, enviar_rastreio: t.enviar_rastreio, enviar_cancelamento: t.enviar_cancelamento, notificar_cliente: t.notificar_cliente,
    conjunto_atributos_id: t.conjunto_atributos_id, categoria_raiz_id: t.categoria_raiz_id, enviar_fotos: t.enviar_fotos, atributo_marca: t.atributo_marca,
    atributo_largura: t.atributo_largura, atributo_altura: t.atributo_altura, atributo_comprimento: t.atributo_comprimento, atributo_codigo_barras: t.atributo_codigo_barras,
    caracteristica_largura_id: t.caracteristica_largura_id, caracteristica_altura_id: t.caracteristica_altura_id, caracteristica_comprimento_id: t.caracteristica_comprimento_id,
    fator_peso: t.fator_peso, atributos_grade: (t.atributos_grade || []).map((x) => `${x.caracteristica_id} → ${x.atributo}`).join(', '),
} : null);

/** Códigos de tipo de recebimento e forma de pagamento que existem (para o 422). */
async function existentes({ tipos = [], formas = [], outros = [] }) {
    const r = { tipos: new Set(), formas: new Set(), outros: [] };
    // outros: [[codigo, sql, rótulo]] — vendedor, setor, transportadora e tabela de preços dos pedidos
    for (const [codigo, sql, rotulo] of outros) {
        if (!(codigo > 0)) continue;
        const [x] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { c: codigo } });
        if (!x) r.outros.push(`${rotulo} ${codigo} não existe`);
    }
    const t = [...new Set(tipos.map(Number).filter((x) => x > 0))];
    const f = [...new Set(formas.map(Number).filter((x) => x > 0))];
    if (t.length) {
        (await db_principal.query(`SELECT CODIGO c FROM ${P()}_financeiro.tip_rece WHERE CODIGO IN (:t) AND IFNULL(ATIVO, 'S') = 'S'`, { type: QueryTypes.SELECT, replacements: { t } }))
            .forEach((x) => r.tipos.add(Number(x.c)));
    }
    if (f.length) {
        (await db_principal.query(`SELECT CODIGO c FROM ${P()}_publico.cad_fpgt WHERE CODIGO IN (:f) AND IFNULL(ATIVO, 'S') = 'S'`, { type: QueryTypes.SELECT, replacements: { f } }))
            .forEach((x) => r.formas.add(Number(x.c)));
    }
    return r;
}

const inteiroOuNulo = (v) => (v === null || v === undefined || texto(v) === '' ? null : (/^\d+$/.test(texto(v)) ? Number(texto(v)) : NaN));

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Magento 2', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({ ...dados, ...(await nomesDosCodigos(dados)), contagens: await contagens(req.params.id) });
    } catch (erro) {
        console.error('Erro em magento2.obter:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar a integração Magento 2.' });
    }
};

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Magento 2', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const valor = (campo, atual) => (b[campo] !== undefined ? b[campo] : atual);
        const problemas = [];

        const ativo = texto(valor('ativo', antes.ativo)).toUpperCase() === 'S' ? 'S' : 'N';
        const processadoPor = texto(valor('processado_por', antes.processado_por)).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP';
        const url = texto(valor('url', antes.url));
        if (url && (!/^https?:\/\/[^\s/]+/i.test(url) || url.length > 200)) problemas.push('URL da loja inválida (comece com https:// e use até 200 caracteres)');
        const autenticacao = texto(valor('autenticacao', antes.autenticacao)).toUpperCase();
        if (!configuracao.AUTENTICACOES.includes(autenticacao)) problemas.push('Autenticação inválida (BEARER ou OAUTH)');
        const websiteId = inteiroOuNulo(valor('website_id', antes.website_id));
        if (Number.isNaN(websiteId) || websiteId === 0) problemas.push('Site (website) da loja inválido');
        const modoEstoque = texto(valor('modo_estoque', antes.modo_estoque)).toUpperCase() || 'LEGADO';
        if (!configuracao.MODOS_ESTOQUE.includes(modoEstoque)) problemas.push('Modo de estoque inválido (MSI ou LEGADO)');
        const fonteEstoque = texto(valor('fonte_estoque', antes.fonte_estoque));
        if (fonteEstoque.length > 64) problemas.push('Fonte de estoque aceita no máximo 64 caracteres');
        if (modoEstoque === 'MSI' && !fonteEstoque) problemas.push('Com o estoque MSI, informe a fonte (source code) que recebe o estoque');
        const tipoPadrao = inteiroOuNulo(valor('tipo_recebimento_padrao_id', antes.tipo_recebimento_padrao_id));
        const formaPadrao = inteiroOuNulo(valor('forma_pagamento_padrao_id', antes.forma_pagamento_padrao_id));
        if (Number.isNaN(tipoPadrao)) problemas.push('Tipo de recebimento padrão inválido');
        if (Number.isNaN(formaPadrao)) problemas.push('Forma de pagamento padrão inválida');
        // Pedidos (etapa 2)
        const tabelaPedido = inteiroOuNulo(valor('tabela_preco_pedido_id', antes.tabela_preco_pedido_id));
        const vendedorPadrao = inteiroOuNulo(valor('vendedor_padrao_id', antes.vendedor_padrao_id));
        const setorPedido = inteiroOuNulo(valor('setor_pedido_id', antes.setor_pedido_id));
        const transportadoraPadrao = inteiroOuNulo(valor('transportadora_padrao_id', antes.transportadora_padrao_id));
        [[tabelaPedido, 'Tabela de preços dos pedidos'], [vendedorPadrao, 'Vendedor padrão'], [setorPedido, 'Setor de estoque dos pedidos'], [transportadoraPadrao, 'Transportadora padrão']]
            .forEach(([v, r]) => { if (Number.isNaN(v)) problemas.push(`${r} inválido(a)`); });
        const fretePedido = texto(valor('frete_pedido', antes.frete_pedido) || 'C').toUpperCase();
        if (!configuracao.FRETES.includes(fretePedido)) problemas.push('Modalidade do frete inválida (C, F, T, R, D ou S)');
        const atributoDocumento = texto(valor('atributo_documento', antes.atributo_documento)) || 'cpf';
        if (!/^[A-Za-z0-9_]{1,60}$/.test(atributoDocumento)) problemas.push('Atributo do CPF/CNPJ: use letras, números e _ (até 60)');
        let ultimaLeitura = valor('ultima_leitura_pedidos', antes.ultima_leitura_pedidos);
        ultimaLeitura = ultimaLeitura ? texto(ultimaLeitura).replace('T', ' ') : null;
        if (ultimaLeitura && /^\d{4}-\d{2}-\d{2}$/.test(ultimaLeitura)) ultimaLeitura += ' 00:00:00';
        if (ultimaLeitura && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(ultimaLeitura)) ultimaLeitura += ':00';
        if (ultimaLeitura && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(ultimaLeitura)) problemas.push('Data "ler pedidos a partir de" inválida');
        // Estoque, preço e retorno à loja (etapas 3 a 5)
        const sn = (campo) => (texto(valor(campo, antes[campo])).toUpperCase() === 'S' ? 'S' : 'N');
        const flags = Object.fromEntries(['integrar_estoque', 'integrar_preco', 'conferencia_noturna', 'enviar_fatura', 'comentario_faturado', 'notificar_cliente',
            'enviar_rastreio', 'enviado_ao_faturar', 'enviar_cancelamento', 'enviar_fotos'].map((c) => [c, sn(c)]));
        // Catálogo (etapa 6)
        const conjunto = inteiroOuNulo(valor('conjunto_atributos_id', antes.conjunto_atributos_id));
        if (Number.isNaN(conjunto) || conjunto === 0) problemas.push('Conjunto de atributos inválido (número do conjunto na loja)');
        const categoriaRaiz = inteiroOuNulo(valor('categoria_raiz_id', antes.categoria_raiz_id));
        if (Number.isNaN(categoriaRaiz) || categoriaRaiz === 0) problemas.push('Categoria raiz inválida (número da categoria na loja)');
        const codigosAtributo = {};
        for (const [campo, rotulo] of [['atributo_marca', 'Atributo da marca'], ['atributo_largura', 'Atributo da largura'], ['atributo_altura', 'Atributo da altura'],
            ['atributo_comprimento', 'Atributo do comprimento'], ['atributo_codigo_barras', 'Atributo do código de barras']]) {
            const v = texto(valor(campo, antes[campo]));
            if (v && !/^[a-z][a-z0-9_]{0,59}$/.test(v)) problemas.push(`${rotulo}: use o código do atributo (letras minúsculas, números e _, até 60)`);
            codigosAtributo[campo] = v;
        }
        if (!codigosAtributo.atributo_marca) codigosAtributo.atributo_marca = 'manufacturer';
        const caracs = {};
        for (const campo of ['caracteristica_largura_id', 'caracteristica_altura_id', 'caracteristica_comprimento_id']) {
            caracs[campo] = inteiroOuNulo(valor(campo, antes[campo]));
            if (Number.isNaN(caracs[campo])) problemas.push(`${LOG.rotulos[campo]} inválida`);
        }
        let fatorPeso = valor('fator_peso', antes.fator_peso);
        fatorPeso = fatorPeso === null || fatorPeso === undefined || texto(fatorPeso) === '' ? null : Number(String(fatorPeso).replace(',', '.'));
        if (fatorPeso !== null && !(fatorPeso > 0 && fatorPeso < 10000)) problemas.push('Fator de peso inválido (maior que zero)');
        let atributosNovos;
        if (b.atributos_grade !== undefined) {
            atributosNovos = (Array.isArray(b.atributos_grade) ? b.atributos_grade : []).map((x, i) => ({ linha: i + 1, carac: inteiroOuNulo(x && x.caracteristica_id), atributo: texto(x && x.atributo) }));
            if (!Array.isArray(b.atributos_grade)) problemas.push('Atributos da grade inválidos');
            const vistas = new Set();
            atributosNovos.forEach((a) => {
                if (!(a.carac > 0)) problemas.push(`Atributos da grade, linha ${a.linha}: escolha a característica`);
                if (!/^[a-z][a-z0-9_]{0,59}$/.test(a.atributo)) problemas.push(`Atributos da grade, linha ${a.linha}: use o código do atributo (letras minúsculas, números e _)`);
                if (a.carac > 0 && vistas.has(a.carac)) problemas.push(`Atributos da grade: característica ${a.carac} repetida`);
                vistas.add(a.carac);
            });
        }
        const calculoEstoque = texto(valor('calculo_estoque', antes.calculo_estoque) || 'ESTOQUE_ATUAL').toUpperCase();
        if (!configuracao.CALCULOS_ESTOQUE.includes(calculoEstoque)) problemas.push('Cálculo do estoque inválido (ESTOQUE_ATUAL, ESTOQUE_REAL ou ESTOQUE_CUSTOMIZADO)');
        const formulaEstoque = texto(valor('formula_estoque', antes.formula_estoque));
        if (formulaEstoque.length > 200) problemas.push('Fórmula do estoque aceita no máximo 200 caracteres');
        if (calculoEstoque === 'ESTOQUE_CUSTOMIZADO' && !/fun[A-Za-z]+/.test(formulaEstoque)) problemas.push('Com o estoque customizado, informe a fórmula (ex.: funEstoqueAtual - funProdVenda)');
        const statusFaturado = texto(valor('status_faturado', antes.status_faturado));
        if (statusFaturado && !/^[a-z0-9_]{1,50}$/.test(statusFaturado)) problemas.push('Status na loja ao faturar: use o código do status (letras minúsculas, números e _, até 50)');
        let setoresNovos;
        if (b.setores_estoque !== undefined) {
            setoresNovos = Array.isArray(b.setores_estoque) ? [...new Set(b.setores_estoque.map((x) => Number(x && x.setor !== undefined ? x.setor : x)))] : null;
            if (!setoresNovos || setoresNovos.some((x) => !(x > 0))) { problemas.push('Setores de estoque inválidos'); setoresNovos = []; }
        }
        let tabelasNovas;
        if (b.tabelas_preco !== undefined) {
            tabelasNovas = (Array.isArray(b.tabelas_preco) ? b.tabelas_preco : []).map((x, i) => ({ linha: i + 1, tabela: Number(x && x.tabela), grupo: texto(x && x.grupo) }));
            if (!Array.isArray(b.tabelas_preco)) problemas.push('Tabelas de preços inválidas');
            const vistos = new Set();
            tabelasNovas.forEach((t) => {
                if (!(t.tabela > 0)) problemas.push(`Tabela de preços da linha ${t.linha}: escolha a tabela`);
                if (t.grupo.length > 50 || /[;'"]/.test(t.grupo)) problemas.push(`Tabela de preços da linha ${t.linha}: grupo de cliente inválido (até 50 caracteres)`);
                const chave = t.grupo.toLowerCase();
                if (vistos.has(chave)) problemas.push(t.grupo ? `Grupo de cliente "${t.grupo}" repetido nas tabelas de preços` : 'Só uma tabela de preços pode ficar sem grupo (é o preço base)');
                vistos.add(chave);
            });
        }

        const novos = {};
        for (const [campo, rotulo] of SEGREDOS) {
            const v = texto(b[campo]);
            if (v.length > 500) problemas.push(`${rotulo} aceita no máximo 500 caracteres`);
            if (v) novos[campo] = v;
        }
        const ok = await existentes({
            tipos: [tipoPadrao].filter((x) => x > 0), formas: [formaPadrao].filter((x) => x > 0),
            outros: [
                [tabelaPedido, `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`, 'Tabela de preços'],
                [vendedorPadrao, `SELECT 1 x FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, 'Vendedor'],
                [setorPedido, `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`, 'Setor de estoque'],
                [transportadoraPadrao, `SELECT 1 x FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, 'Transportadora'],
                ...(setoresNovos || []).map((x) => [x, `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`, 'Setor de estoque']),
                ...(tabelasNovas || []).filter((t) => t.tabela > 0).map((t) => [t.tabela, `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`, 'Tabela de preços']),
                ...Object.values(caracs).filter((c) => c > 0).map((c) => [c, `SELECT 1 x FROM ${P()}_publico.caracteristicas WHERE CODIGO = :c`, 'Característica do produto']),
                ...(atributosNovos || []).filter((a) => a.carac > 0).map((a) => [a.carac, `SELECT 1 x FROM ${P()}_publico.carac_grade WHERE CODIGO = :c`, 'Característica da grade']),
            ],
        });
        problemas.push(...ok.outros);
        if (tipoPadrao > 0 && !ok.tipos.has(tipoPadrao)) problemas.push(`Tipo de recebimento ${tipoPadrao} não existe ou está inativo`);
        if (formaPadrao > 0 && !ok.formas.has(formaPadrao)) problemas.push(`Forma de pagamento ${formaPadrao} não existe ou está inativa`);

        // Credenciais que valerão depois de gravar (as da web; o token do desktop só vale enquanto a web não grava as dela)
        const linhaAtual = await configuracao.linha(empresaId);
        const confAtual = configuracao.montar(linhaAtual);
        let credenciais = {};
        if (confAtual && !confAtual.erroCredenciais && linhaAtual.CREDENCIAIS_WEB) credenciais = configuracao.decifrarCredenciais(empresaId, linhaAtual.CREDENCIAIS_WEB);
        else if (confAtual && confAtual.tokenDoDesktop && !Object.keys(novos).length && autenticacao === 'BEARER') credenciais = { token: confAtual.token };
        credenciais = { ...credenciais, ...novos };
        if (ativo === 'S') {
            if (!url) problemas.push('Para ligar, informe a URL da loja');
            const falta = autenticacao === 'OAUTH'
                ? SEGREDOS.slice(1).filter(([k]) => !credenciais[k]).map(([, r]) => r)
                : (credenciais.token ? [] : ['Token de integração']);
            if (falta.length) problemas.push(`Para ligar, informe: ${falta.join(', ')}`);
        }
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        let cifradas = null;
        try { cifradas = configuracao.cifrarCredenciais(empresaId, credenciais); } catch (erro) {
            return res.status(409).json({ message: erro.message });
        }
        const repl = {
            empresa: Number(empresaId), ativo, processado: processadoPor === 'WEB' ? 'WEB' : null, url, autenticacao, credenciais: cifradas,
            website: websiteId, modo: modoEstoque, fonte: fonteEstoque || null, tipo: tipoPadrao || null, forma: formaPadrao || null,
            tabelaPedido: tabelaPedido || null, vendedorPadrao: vendedorPadrao || null, setorPedido: setorPedido || null,
            transportadoraPadrao: transportadoraPadrao || null, fretePedido, atributoDocumento, ultimaLeitura,
            integrarEstoque: flags.integrar_estoque, integrarPreco: flags.integrar_preco, calculoEstoque, formulaEstoque: formulaEstoque || null,
            conferencia: flags.conferencia_noturna, enviarFatura: flags.enviar_fatura, comentario: flags.comentario_faturado, statusFaturado: statusFaturado || null,
            notificar: flags.notificar_cliente, rastreio: flags.enviar_rastreio, enviadoFaturar: flags.enviado_ao_faturar, cancelamento: flags.enviar_cancelamento,
            conjunto: conjunto || null, categoriaRaiz: categoriaRaiz || null, enviarFotos: flags.enviar_fotos, atributoMarca: codigosAtributo.atributo_marca,
            atributoLargura: codigosAtributo.atributo_largura, atributoAltura: codigosAtributo.atributo_altura, atributoComprimento: codigosAtributo.atributo_comprimento,
            atributoCodigoBarras: codigosAtributo.atributo_codigo_barras, caracLargura: caracs.caracteristica_largura_id || null,
            caracAltura: caracs.caracteristica_altura_id || null, caracComprimento: caracs.caracteristica_comprimento_id || null, fatorPeso,
        };
        const sets = `ATIVO = :ativo, PROCESSADO_POR = :processado, URL = :url, AUTENTICACAO = :autenticacao, CREDENCIAIS_WEB = :credenciais,
            WEBSITE_ID = :website, MODO_ESTOQUE = :modo, FONTE_ESTOQUE = :fonte, TIPO_RECEBIMENTO_PEDIDO_ID = :tipo, FORMA_PAGAMENTO_PEDIDO_ID = :forma,
            TABELA_PRECO_PEDIDO_ID = :tabelaPedido, VENDEDOR_PADRAO_ID = :vendedorPadrao, SETOR_PEDIDO_ID = :setorPedido,
            TRANSPORTADORA_PADRAO_ID = :transportadoraPadrao, FRETE_PEDIDO = :fretePedido, ATRIBUTO_DOCUMENTO = :atributoDocumento,
            ULTIMA_LEITURA_PEDIDOS = :ultimaLeitura, INTEGRAR_ESTOQUE = :integrarEstoque, INTEGRAR_PRECO = :integrarPreco, SINCRONIZAR_ESTOQUE = :calculoEstoque,
            FORMULA_ESTOQUE = :formulaEstoque, CONFERENCIA_NOTURNA = :conferencia, ENVIAR_FATURA = :enviarFatura, COMENTARIO_FATURADO = :comentario,
            STATUS_FATURADO = :statusFaturado, NOTIFICAR_CLIENTE = :notificar, ENVIAR_RASTREIO = :rastreio, ATUALIZA_PEDIDO_ENVIADO_FATURAR = :enviadoFaturar,
            ENVIAR_CANCELAMENTO = :cancelamento, CONJUNTO_ATRIBUTOS_ID = :conjunto, CATEGORIA_RAIZ_ID = :categoriaRaiz, ENVIAR_FOTOS = :enviarFotos,
            ATRIBUTO_MARCA = :atributoMarca, ATRIBUTO_LARGURA = :atributoLargura, ATRIBUTO_ALTURA = :atributoAltura, ATRIBUTO_COMPRIMENTO = :atributoComprimento,
            ATRIBUTO_CODIGO_BARRAS = :atributoCodigoBarras, CARACTERISTICA_LARGURA_ID = :caracLargura, CARACTERISTICA_ALTURA_ID = :caracAltura,
            CARACTERISTICA_COMPRIMENTO_ID = :caracComprimento, FATOR_PESO_PRODUTO = :fatorPeso, DATA_ALTERACAO_WEB = NOW()`;
        await db_principal.transaction(async (t) => {
            let integracaoId = linhaAtual ? linhaAtual.ID : null;
            if (linhaAtual) {
                await db_principal.query(`UPDATE ${P()}_principal.integracao_magento2 SET ${sets} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...repl, id: linhaAtual.ID }, transaction: t });
            } else {
                await db_principal.query(`INSERT INTO ${P()}_principal.integracao_magento2 (EMPRESA_ID, ATIVO) VALUES (:empresa, 'N')`, { type: QueryTypes.INSERT, replacements: repl, transaction: t });
                const [nova] = await db_principal.query(`SELECT ID FROM ${P()}_principal.integracao_magento2 WHERE EMPRESA_ID = :empresa`, { type: QueryTypes.SELECT, replacements: repl, transaction: t });
                integracaoId = nova.ID;
                await db_principal.query(`UPDATE ${P()}_principal.integracao_magento2 SET ${sets} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...repl, id: integracaoId }, transaction: t });
            }
            // Listas do desktop (integracao_magento2_setor_est e _tabela_preco): trocadas inteiras quando vêm na tela
            if (setoresNovos) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_magento2_setor_est WHERE INTEGRACAO_MAGENTO2_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const setor of setoresNovos) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.integracao_magento2_setor_est (INTEGRACAO_MAGENTO2_ID, SETOR_ESTOQUE_ID) VALUES (:id, :setor)`, { replacements: { id: integracaoId, setor }, transaction: t });
                }
            }
            if (atributosNovos) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_magento2_atributo WHERE EMPRESA_ID = :empresa`, { replacements: { empresa: Number(empresaId) }, transaction: t });
                for (const a of atributosNovos) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.integracao_magento2_atributo (EMPRESA_ID, CARACTERISTICA_ID, ATRIBUTO, USUARIO_ID, DATA_ALTERACAO) VALUES (:empresa, :carac, :atributo, :usuario, NOW())`,
                        { replacements: { empresa: Number(empresaId), carac: a.carac, atributo: a.atributo, usuario: Number(req.userId) || null }, transaction: t });
                }
            }
            if (tabelasNovas) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_magento2_tabela_preco WHERE INTEGRACAO_MAGENTO2_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const tp of tabelasNovas) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.integracao_magento2_tabela_preco (INTEGRACAO_MAGENTO2_ID, TABELA_PRECO_ID, GRUPO_MAGENTO_ID) VALUES (:id, :tabela, :grupo)`,
                        { replacements: { id: integracaoId, tabela: tp.tabela, grupo: tp.grupo }, transaction: t });
                }
            }
        });
        const depois = await paraTela(empresaId);
        const trocados = Object.fromEntries(Object.keys(novos).map((k) => [k, antes[`possui_${k}`] ? 'alterado' : 'configurado']));
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linhaAtual ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linhaAtual ? paraLog(antes) : null, depois: paraLog(depois, trocados),
        });
        if (ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, Number(empresaId), 'magento2')
                .catch((e) => console.error('Magento 2: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        res.json({ message: 'Integração Magento 2 salva.', data: depois });
    } catch (erro) {
        if (erro instanceof configuracao.ErroConfiguracao) return res.status(409).json({ message: erro.message });
        console.error('Erro em magento2.salvar:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar a integração Magento 2.' });
    }
};

/** Testa a conexão com o que está gravado e o que veio na tela (campos vazios usam os gravados). Só consultas. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração Magento 2', 'testar');
    const b = req.body || {};
    const empresaId = b.empresa_id ?? b.empresa ?? req.query.empresa;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await configuracao.configuracao(empresaId)) || configuracao.montar({ EMPRESA_ID: empresaId, ATIVO: 'N' });
        const autenticacao = configuracao.AUTENTICACOES.includes(texto(b.autenticacao).toUpperCase()) ? texto(b.autenticacao).toUpperCase() : gravada.autenticacao;
        const url = texto(b.url) || gravada.url;
        const conf = {
            ...gravada, url, urlRest: configuracao.urlRest(url), autenticacao,
            token: texto(b.token) || gravada.token,
            oauth: {
                consumerKey: texto(b.consumer_key) || gravada.oauth.consumerKey, consumerSecret: texto(b.consumer_secret) || gravada.oauth.consumerSecret,
                accessToken: texto(b.access_token) || gravada.oauth.accessToken, tokenSecret: texto(b.token_secret) || gravada.oauth.tokenSecret,
            },
            websiteId: inteiroOuNulo(b.website_id) || gravada.websiteId,
        };
        if (url && !/^https?:\/\//i.test(url)) return res.status(422).json({ message: 'Revise os campos: URL da loja inválida.', campos: ['URL da loja inválida'] });
        res.json(await testarConexao(conf));
    } catch (erro) {
        console.error('Erro em magento2.testar:', erro.message);
        res.status(500).json({ message: 'Erro ao testar a integração Magento 2.' });
    }
};

// ------------------------------------------------------------------------------------------- de-para de pagamento

module.exports.pagamentos = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Magento 2', 'consultar');
        const empresaId = req.params.id;
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        const lista = await configuracao.deparaPagamentos(empresaId);
        let semDepara = [];
        try {
            semDepara = await db_principal.query(`SELECT p.METODO_PAGAMENTO metodo, COUNT(*) pedidos FROM ${P()}_principal.pedido_magento2 p
                WHERE p.EMPRESA_ID = :empresa AND IFNULL(p.METODO_PAGAMENTO, '') <> ''
                  AND NOT EXISTS (SELECT 1 FROM ${P()}_principal.integracao_magento2_pagamento d WHERE d.EMPRESA_ID = p.EMPRESA_ID AND d.METODO = p.METODO_PAGAMENTO)
                GROUP BY p.METODO_PAGAMENTO ORDER BY pedidos DESC LIMIT 50`, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) } });
        } catch (e) { semDepara = []; }
        res.json({
            empresa_id: Number(empresaId),
            tipo_recebimento_padrao_id: conf ? conf.tipoRecebimentoPadrao : null,
            data: lista,
            metodos_sem_depara: semDepara.map((x) => ({ metodo: x.metodo, pedidos: Number(x.pedidos) })),
        });
    } catch (erro) {
        console.error('Erro em magento2.pagamentos:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar o de-para de pagamentos do Magento 2.' });
    }
};

module.exports.salvarPagamentos = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Magento 2', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const entrada = Array.isArray(b.metodos) ? b.metodos : null;
        const problemas = [];
        if (!entrada) problemas.push('Envie a lista de métodos (metodos: [...])');
        const itens = (entrada || []).map((m, i) => ({
            linha: i + 1, metodo: texto(m && m.metodo), descricao: texto(m && m.descricao).slice(0, 100) || null,
            tipo_recebimento_id: inteiroOuNulo(m && m.tipo_recebimento_id), forma_pagamento_id: inteiroOuNulo(m && m.forma_pagamento_id),
        }));
        const vistos = new Map();
        for (const it of itens) {
            const nome = it.metodo || `linha ${it.linha}`;
            if (!it.metodo) problemas.push(`Linha ${it.linha}: informe o código do método da loja`);
            else if (it.metodo.length > 100 || !/^[A-Za-z0-9_.:-]+$/.test(it.metodo)) problemas.push(`${nome}: código do método inválido (letras, números, _ . : -; até 100)`);
            const chave = it.metodo.toLowerCase();
            if (it.metodo && vistos.has(chave)) problemas.push(`${nome}: método repetido (linhas ${vistos.get(chave)} e ${it.linha})`);
            if (it.metodo) vistos.set(chave, it.linha);
            if (!it.tipo_recebimento_id || Number.isNaN(it.tipo_recebimento_id)) problemas.push(`${nome}: informe o tipo de recebimento`);
            if (Number.isNaN(it.forma_pagamento_id)) problemas.push(`${nome}: forma de pagamento inválida`);
        }
        const tipoPadrao = b.tipo_recebimento_padrao_id !== undefined ? inteiroOuNulo(b.tipo_recebimento_padrao_id) : undefined;
        if (Number.isNaN(tipoPadrao)) problemas.push('Tipo de recebimento padrão inválido');
        const ok = await existentes({
            tipos: [...itens.map((i) => i.tipo_recebimento_id), tipoPadrao].filter((x) => x > 0),
            formas: itens.map((i) => i.forma_pagamento_id).filter((x) => x > 0),
        });
        for (const it of itens) {
            if (it.tipo_recebimento_id > 0 && !ok.tipos.has(it.tipo_recebimento_id)) problemas.push(`${it.metodo || `Linha ${it.linha}`}: tipo de recebimento ${it.tipo_recebimento_id} não existe ou está inativo`);
            if (it.forma_pagamento_id > 0 && !ok.formas.has(it.forma_pagamento_id)) problemas.push(`${it.metodo || `Linha ${it.linha}`}: forma de pagamento ${it.forma_pagamento_id} não existe ou está inativa`);
        }
        if (tipoPadrao > 0 && !ok.tipos.has(tipoPadrao)) problemas.push(`Tipo de recebimento padrão ${tipoPadrao} não existe ou está inativo`);
        const linhaConf = await configuracao.linha(empresaId);
        if (tipoPadrao !== undefined && !linhaConf) problemas.push('Grave a conexão da integração antes do tipo de recebimento padrão');
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const antes = await configuracao.deparaPagamentos(empresaId);
        const porMetodo = new Map(antes.map((a) => [a.metodo.toLowerCase(), a]));
        const usuario = Number(req.userId) || null;
        const logs = [];
        await db_principal.transaction(async (t) => {
            for (const it of itens) {
                const atual = porMetodo.get(it.metodo.toLowerCase());
                const novo = { metodo: it.metodo, descricao: it.descricao, tipo_recebimento_id: it.tipo_recebimento_id, forma_pagamento_id: it.forma_pagamento_id || null };
                if (atual) {
                    porMetodo.delete(it.metodo.toLowerCase());
                    const velho = { metodo: atual.metodo, descricao: atual.descricao, tipo_recebimento_id: atual.tipo_recebimento_id, forma_pagamento_id: atual.forma_pagamento_id };
                    if (JSON.stringify(velho) === JSON.stringify(novo)) continue;
                    await db_principal.query(`UPDATE ${P()}_principal.integracao_magento2_pagamento SET METODO = :metodo, DESCRICAO = :descricao,
                        TIPO_RECEBIMENTO_ID = :tipo, FORMA_PAGAMENTO_ID = :forma, USUARIO_ID = :usuario, DATA_ALTERACAO = NOW() WHERE ID = :id`, {
                        type: QueryTypes.UPDATE, transaction: t,
                        replacements: { metodo: it.metodo, descricao: it.descricao, tipo: it.tipo_recebimento_id, forma: it.forma_pagamento_id || null, usuario, id: atual.id },
                    });
                    logs.push({ registroId: atual.id, acao: 'A', antes: velho, depois: novo, descricao: it.metodo });
                } else {
                    const [id] = await db_principal.query(`INSERT INTO ${P()}_principal.integracao_magento2_pagamento
                        (EMPRESA_ID, METODO, DESCRICAO, TIPO_RECEBIMENTO_ID, FORMA_PAGAMENTO_ID, USUARIO_ID, DATA_ALTERACAO)
                        VALUES (:empresa, :metodo, :descricao, :tipo, :forma, :usuario, NOW())`, {
                        type: QueryTypes.INSERT, transaction: t,
                        replacements: { empresa: Number(empresaId), metodo: it.metodo, descricao: it.descricao, tipo: it.tipo_recebimento_id, forma: it.forma_pagamento_id || null, usuario },
                    });
                    logs.push({ registroId: id, acao: 'I', antes: null, depois: novo, descricao: it.metodo });
                }
            }
            for (const restante of porMetodo.values()) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_magento2_pagamento WHERE ID = :id`, { type: QueryTypes.DELETE, transaction: t, replacements: { id: restante.id } });
                logs.push({
                    registroId: restante.id, acao: 'E', descricao: restante.metodo, depois: null,
                    antes: { metodo: restante.metodo, descricao: restante.descricao, tipo_recebimento_id: restante.tipo_recebimento_id, forma_pagamento_id: restante.forma_pagamento_id },
                });
            }
            if (tipoPadrao !== undefined && linhaConf && (Number(linhaConf.TIPO_RECEBIMENTO_PEDIDO_ID) || null) !== (tipoPadrao || null)) {
                await db_principal.query(`UPDATE ${P()}_principal.integracao_magento2 SET TIPO_RECEBIMENTO_PEDIDO_ID = :tipo, DATA_ALTERACAO_WEB = NOW() WHERE ID = :id`,
                    { type: QueryTypes.UPDATE, transaction: t, replacements: { tipo: tipoPadrao || null, id: linhaConf.ID } });
                logs.push({
                    log: LOG, registroId: Number(empresaId), acao: 'A', descricao: `empresa ${empresaId}`,
                    antes: { tipo_recebimento_padrao_id: Number(linhaConf.TIPO_RECEBIMENTO_PEDIDO_ID) || null }, depois: { tipo_recebimento_padrao_id: tipoPadrao || null },
                });
            }
        });
        for (const l of logs) {
            const { log = LOG_PAGAMENTO, ...resto } = l;
            await auditoria.registrar(req, { ...log, ...resto, descricao: log === LOG ? resto.descricao : `empresa ${empresaId}: ${resto.descricao}` });
        }
        const lista = await configuracao.deparaPagamentos(empresaId);
        res.json({ message: `De-para de pagamentos salvo (${lista.length} método(s)).`, data: lista, alteracoes: logs.length });
    } catch (erro) {
        console.error('Erro em magento2.salvarPagamentos:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar o de-para de pagamentos do Magento 2.' });
    }
};

module.exports.PERMISSOES = PERMISSOES;
