const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/lojaintegrada/configuracao');
const { chamadaPermitida } = require('../../services/integracao/lojaintegrada/cliente_http');
const { testarConexao } = require('../../services/integracao/lojaintegrada/conexao');
const cronLojaIntegrada = require('../../services/integracao/lojaintegrada/cron');

/*
 * Integração Loja Integrada — configuração por empresa. Tabela do desktop ${DB_PREFIX}_principal.integracao_lojaintegrada
 * (+ colunas da web), listas do desktop integracao_lojaintegrada_set_es (setores do estoque) e vendedores_sax_lojaintegrada
 * (cupom → vendedor), e integracao_lojaintegrada_pagamento (só da web).
 *
 *   GET  /integracao/lojaintegrada/empresa/:id              configuração (chaves nunca voltam: só possui_*)   1014.01 / 315.01
 *   PUT  /integracao/lojaintegrada/empresa/:id              grava (chave vazia mantém a atual)                1014.03 / 315.03
 *   POST /integracao/lojaintegrada/testar                   testa com o gravado + o digitado (só consultas)   1014.06 / 315.03
 *   GET  /integracao/lojaintegrada/empresa/:id/pagamentos   de-para forma da loja → tipo de recebimento      1014.01 / 315.01
 *   PUT  /integracao/lojaintegrada/empresa/:id/pagamentos   grava a lista inteira do de-para + tipo padrão    1014.03 / 315.03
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
    tabela: 'integracao_lojaintegrada', entidade: 'Integração Loja Integrada',
    rotulos: {
        ativo: 'Integração ativa', processado_por: 'Processada por', url: 'Endereço da API', chave_api: 'Chave da API', chave_aplicacao: 'Chave da aplicação',
        tipo_recebimento_padrao_id: 'Tipo de recebimento padrão', forma_pagamento_padrao_id: 'Forma de pagamento padrão',
        importar_pagos: 'Importar pedidos pagos', pagos_como: 'Pedidos pagos entram como', importar_aguardando: 'Importar aguardando pagamento (orçamento)',
        importar_em_analise: 'Importar pagamento em análise (orçamento)', cancelar_no_sax: 'Cancelar no MaestriaTech o pedido cancelado na loja',
        tabela_preco_pedido_id: 'Tabela de preços dos pedidos', vendedor_padrao_id: 'Vendedor padrão dos pedidos', setor_pedido_id: 'Setor de estoque dos pedidos',
        transportadora_padrao_id: 'Transportadora padrão', frete_pedido: 'Modalidade do frete', transportadora_por_estado: 'Transportadora por estado/região',
        ultima_leitura_pedidos: 'Ler pedidos alterados a partir de', vendedores_cupom: 'Cupons × vendedores',
        integrar_estoque: 'Enviar o estoque', calculo_estoque: 'Cálculo do estoque', formula_estoque: 'Fórmula do estoque', setores_estoque: 'Setores de estoque',
        integrar_preco: 'Enviar os preços', tabela_preco_produto_id: 'Tabela de preços enviada', enviar_custo: 'Enviar o custo',
        conferencia_noturna: 'Conferência noturna de estoque e preço',
        enviar_nota: 'Enviar a nota fiscal', situacao_faturado: 'Situação na loja ao faturar', enviado_ao_faturar: 'Marcar como enviado ao faturar',
        enviar_rastreio: 'Enviar o código de rastreio', enviar_cancelamento: 'Cancelar na loja o pedido cancelado no MaestriaTech',
    },
};
const LOG_PAGAMENTO = {
    tabela: 'integracao_lojaintegrada_pagamento', entidade: 'Loja Integrada: forma de pagamento',
    rotulos: { forma: 'Forma da loja', descricao: 'Descrição', tipo_recebimento_id: 'Tipo de recebimento', forma_pagamento_id: 'Forma de pagamento' },
};
const SEGREDOS = [['chave_api', 'Chave da API'], ['chave_aplicacao', 'Chave da aplicação']];
const FLAGS = ['importar_pagos', 'importar_aguardando', 'importar_em_analise', 'cancelar_no_sax', 'transportadora_por_estado', 'integrar_estoque',
    'integrar_preco', 'enviar_custo', 'conferencia_noturna', 'enviar_nota', 'enviado_ao_faturar', 'enviar_rastreio', 'enviar_cancelamento'];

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
        rotina_agendada: cronLojaIntegrada.ligado(),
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
        pedidos_pendentes: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_lojaintegrada WHERE EMPRESA_ID = :empresa AND SITUACAO IN ('P', 'E')`),
        pedidos_com_pendencia: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_lojaintegrada WHERE EMPRESA_ID = :empresa AND IFNULL(PENDENCIA, '') <> ''`),
        fila: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'LOJA_INTEGRADA' AND EMPRESA_ID = :empresa`),
        chamadas_com_erro_24h: await um(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_lojaintegrada WHERE EMPRESA_ID = :empresa AND (STATUS = 0 OR STATUS >= 400) AND DATA >= DATE_SUB(NOW(), INTERVAL 1 DAY)`),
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

const PADRAO = {
    configurado: false, ativo: 'N', processado_por: 'DESKTOP', url: '', url_base: configuracao.URL_PADRAO,
    possui_chave_api: false, possui_chave_aplicacao: false, chaves_do_desktop: false, erro_credenciais: null, acesso_completo: false,
    automatica_desktop: 'N', tipo_recebimento_padrao_id: null, forma_pagamento_padrao_id: null, ultima_leitura_pedidos: null,
    importar_pagos: 'S', pagos_como: 'PEDIDO', importar_aguardando: 'N', importar_em_analise: 'S', cancelar_no_sax: 'N',
    tabela_preco_pedido_id: null, vendedor_padrao_id: null, setor_pedido_id: null, transportadora_padrao_id: null, frete_pedido: 'C',
    transportadora_por_estado: 'N', integrar_estoque: 'S', calculo_estoque: 'ESTOQUE_ATUAL', formula_estoque: '', integrar_preco: 'S',
    tabela_preco_produto_id: null, enviar_custo: 'S', conferencia_noturna: 'N', ultima_conferencia: null, enviar_nota: 'S', situacao_faturado: '',
    enviado_ao_faturar: 'N', enviar_rastreio: 'S', enviar_cancelamento: 'S', data_alteracao_web: null,
};

/** Configuração para a tela (sem segredos), também quando a empresa ainda não tem linha. */
async function paraTela(empresaId) {
    const l = await configuracao.linha(empresaId);
    const conf = configuracao.montar(l);
    if (!conf) {
        return { ...PADRAO, empresa_id: Number(empresaId), setores_estoque: [], vendedores_cupom: [], ambiente: ambiente(null) };
    }
    return {
        configurado: true, ...configuracao.paraTela(conf, l), ambiente: ambiente(conf),
        setores_estoque: (await configuracao.setoresEstoque(conf.id)).map((x) => ({ setor: Number(x.setor), nome: x.nome || '' })),
        vendedores_cupom: await configuracao.vendedoresCupom(conf.id),
    };
}

/** Versão para o log de auditoria: chaves só como "configurada"/"alterada". */
function paraLog(t, trocados = {}) {
    if (!t || !t.configurado) return null;
    const r = {};
    for (const campo of Object.keys(LOG.rotulos)) r[campo] = t[campo];
    r.chave_api = trocados.chave_api || (t.possui_chave_api ? 'configurada' : '');
    r.chave_aplicacao = trocados.chave_aplicacao || (t.possui_chave_aplicacao ? 'configurada' : '');
    r.setores_estoque = (t.setores_estoque || []).map((x) => x.setor).join(', ');
    r.vendedores_cupom = (t.vendedores_cupom || []).map((x) => `${x.cupom} → ${x.vendedor}`).join(', ');
    return r;
}

/** Códigos de tipo de recebimento e forma de pagamento que existem (para o 422). */
async function existentes({ tipos = [], formas = [], outros = [] }) {
    const r = { tipos: new Set(), formas: new Set(), outros: [] };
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
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Loja Integrada', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({ ...dados, ...(await nomesDosCodigos(dados)), contagens: await contagens(req.params.id) });
    } catch (erro) {
        console.error('Erro em lojaintegrada.obter:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar a integração Loja Integrada.' });
    }
};

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Loja Integrada', 'alterar');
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
        if (url && (!/^https?:\/\/[^\s/]+/i.test(url) || url.length > 200)) problemas.push('Endereço da API inválido (comece com https:// e use até 200 caracteres)');
        const tipoPadrao = inteiroOuNulo(valor('tipo_recebimento_padrao_id', antes.tipo_recebimento_padrao_id));
        const formaPadrao = inteiroOuNulo(valor('forma_pagamento_padrao_id', antes.forma_pagamento_padrao_id));
        if (Number.isNaN(tipoPadrao)) problemas.push('Tipo de recebimento padrão inválido');
        if (Number.isNaN(formaPadrao)) problemas.push('Forma de pagamento padrão inválida');
        const sn = (campo) => (texto(valor(campo, antes[campo])).toUpperCase() === 'S' ? 'S' : 'N');
        const flags = Object.fromEntries(FLAGS.map((c) => [c, sn(c)]));
        const pagosComo = texto(valor('pagos_como', antes.pagos_como) || 'PEDIDO').toUpperCase();
        if (!configuracao.PAGOS_COMO.includes(pagosComo)) problemas.push('"Pedidos pagos entram como" inválido (PEDIDO ou ORCAMENTO)');
        const tabelaPedido = inteiroOuNulo(valor('tabela_preco_pedido_id', antes.tabela_preco_pedido_id));
        const vendedorPadrao = inteiroOuNulo(valor('vendedor_padrao_id', antes.vendedor_padrao_id));
        const setorPedido = inteiroOuNulo(valor('setor_pedido_id', antes.setor_pedido_id));
        const transportadoraPadrao = inteiroOuNulo(valor('transportadora_padrao_id', antes.transportadora_padrao_id));
        const tabelaProduto = inteiroOuNulo(valor('tabela_preco_produto_id', antes.tabela_preco_produto_id));
        [[tabelaPedido, 'Tabela de preços dos pedidos'], [vendedorPadrao, 'Vendedor padrão'], [setorPedido, 'Setor de estoque dos pedidos'],
            [transportadoraPadrao, 'Transportadora padrão'], [tabelaProduto, 'Tabela de preços enviada']]
            .forEach(([v, r]) => { if (Number.isNaN(v)) problemas.push(`${r} inválido(a)`); });
        const fretePedido = texto(valor('frete_pedido', antes.frete_pedido) || 'C').toUpperCase();
        if (!configuracao.FRETES.includes(fretePedido)) problemas.push('Modalidade do frete inválida (C, F, T, R, D ou S)');
        let ultimaLeitura = valor('ultima_leitura_pedidos', antes.ultima_leitura_pedidos);
        ultimaLeitura = ultimaLeitura ? texto(ultimaLeitura).replace('T', ' ') : null;
        if (ultimaLeitura && /^\d{4}-\d{2}-\d{2}$/.test(ultimaLeitura)) ultimaLeitura += ' 00:00:00';
        if (ultimaLeitura && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(ultimaLeitura)) ultimaLeitura += ':00';
        if (ultimaLeitura && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(ultimaLeitura)) problemas.push('Data "ler pedidos a partir de" inválida');
        const calculoEstoque = texto(valor('calculo_estoque', antes.calculo_estoque) || 'ESTOQUE_ATUAL').toUpperCase();
        if (!configuracao.CALCULOS_ESTOQUE.includes(calculoEstoque)) problemas.push('Cálculo do estoque inválido (ESTOQUE_ATUAL, ESTOQUE_REAL ou ESTOQUE_CUSTOMIZADO)');
        const formulaEstoque = texto(valor('formula_estoque', antes.formula_estoque));
        if (formulaEstoque.length > 200) problemas.push('Fórmula do estoque aceita no máximo 200 caracteres');
        if (calculoEstoque === 'ESTOQUE_CUSTOMIZADO' && !/fun[A-Za-z]+/.test(formulaEstoque)) problemas.push('Com o estoque customizado, informe a fórmula (ex.: funEstoqueAtual - funProdVenda)');
        const situacaoFaturado = texto(valor('situacao_faturado', antes.situacao_faturado));
        if (situacaoFaturado && !/^[a-z0-9_]{1,50}$/.test(situacaoFaturado)) problemas.push('Situação na loja ao faturar: use o código da situação (letras minúsculas, números e _, até 50)');
        if (flags.importar_pagos === 'N' && flags.importar_aguardando === 'N' && ativo === 'S' && processadoPor === 'WEB') {
            problemas.push('Marque ao menos "Importar pedidos pagos" ou "Importar aguardando pagamento" para a web ler os pedidos');
        }
        // Com a web importando os pedidos, vendedor e tipo de recebimento padrão são obrigatórios (a tela pede o mesmo)
        if (ativo === 'S' && processadoPor === 'WEB') {
            if (!(vendedorPadrao > 0)) problemas.push('Para importar pelo MaestriaTech, escolha o vendedor padrão');
            if (!(tipoPadrao > 0)) problemas.push('Para importar pelo MaestriaTech, escolha o tipo de recebimento padrão');
        }

        let setoresNovos;
        if (b.setores_estoque !== undefined) {
            setoresNovos = Array.isArray(b.setores_estoque) ? [...new Set(b.setores_estoque.map((x) => Number(x && x.setor !== undefined ? x.setor : x)))] : null;
            if (!setoresNovos || setoresNovos.some((x) => !(x > 0))) { problemas.push('Setores de estoque inválidos'); setoresNovos = []; }
        }
        let cuponsNovos;
        if (b.vendedores_cupom !== undefined) {
            if (!Array.isArray(b.vendedores_cupom)) problemas.push('Cupons × vendedores inválidos');
            cuponsNovos = (Array.isArray(b.vendedores_cupom) ? b.vendedores_cupom : []).map((x, i) => ({ linha: i + 1, cupom: texto(x && x.cupom), vendedor: inteiroOuNulo(x && x.vendedor) }));
            const vistos = new Set();
            cuponsNovos.forEach((c) => {
                if (!c.cupom || c.cupom.length > 20) problemas.push(`Cupom da linha ${c.linha}: informe o código do cupom (até 20 caracteres)`);
                if (!(c.vendedor > 0)) problemas.push(`Cupom ${c.cupom || `da linha ${c.linha}`}: escolha o vendedor`);
                const chave = c.cupom.toLowerCase();
                if (c.cupom && vistos.has(chave)) problemas.push(`Cupom "${c.cupom}" repetido`);
                vistos.add(chave);
            });
        }

        const novos = {};
        for (const [campo, rotulo] of SEGREDOS) {
            const v = texto(b[campo]);
            if (v.length > 200) problemas.push(`${rotulo} aceita no máximo 200 caracteres`);
            if (v) novos[campo] = v;
        }
        const ok = await existentes({
            tipos: [tipoPadrao].filter((x) => x > 0), formas: [formaPadrao].filter((x) => x > 0),
            outros: [
                [tabelaPedido, `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`, 'Tabela de preços'],
                [tabelaProduto, `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`, 'Tabela de preços'],
                [vendedorPadrao, `SELECT 1 x FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, 'Vendedor'],
                [setorPedido, `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`, 'Setor de estoque'],
                [transportadoraPadrao, `SELECT 1 x FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, 'Transportadora'],
                ...(setoresNovos || []).map((x) => [x, `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`, 'Setor de estoque']),
                ...(cuponsNovos || []).filter((c) => c.vendedor > 0).map((c) => [c.vendedor, `SELECT 1 x FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, 'Vendedor']),
            ],
        });
        problemas.push(...ok.outros);
        if (tipoPadrao > 0 && !ok.tipos.has(tipoPadrao)) problemas.push(`Tipo de recebimento ${tipoPadrao} não existe ou está inativo`);
        if (formaPadrao > 0 && !ok.formas.has(formaPadrao)) problemas.push(`Forma de pagamento ${formaPadrao} não existe ou está inativa`);

        // Chaves que valerão depois de gravar (as da web; as do desktop só valem enquanto a web não grava as dela)
        const linhaAtual = await configuracao.linha(empresaId);
        const confAtual = configuracao.montar(linhaAtual);
        let credenciais = {};
        if (confAtual && !confAtual.erroCredenciais && linhaAtual.CREDENCIAIS_WEB) credenciais = configuracao.decifrarCredenciais(empresaId, linhaAtual.CREDENCIAIS_WEB);
        else if (confAtual && confAtual.chavesDoDesktop) credenciais = { chave_api: confAtual.chaveApi, chave_aplicacao: confAtual.chaveAplicacao };
        credenciais = { ...credenciais, ...novos };
        if (ativo === 'S') {
            const falta = SEGREDOS.filter(([k]) => !credenciais[k]).map(([, r]) => r);
            if (falta.length) problemas.push(`Para ligar, informe: ${falta.join(', ')}`);
        }
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        let cifradas = null;
        try { cifradas = configuracao.cifrarCredenciais(empresaId, credenciais); } catch (erro) {
            return res.status(409).json({ message: erro.message });
        }
        const web = processadoPor === 'WEB';
        const repl = {
            empresa: Number(empresaId), ativo, processado: web ? 'WEB' : null, url: url || null, credenciais: cifradas,
            tipo: tipoPadrao || null, forma: formaPadrao || null, pagos: flags.importar_pagos, pagosComo, aguardando: flags.importar_aguardando,
            emAnalise: flags.importar_em_analise, cancelados: flags.cancelar_no_sax, tabelaPedido: tabelaPedido || null,
            vendedorPadrao: vendedorPadrao || null, setorPedido: setorPedido || null, transportadoraPadrao: transportadoraPadrao || null,
            fretePedido, porEstado: flags.transportadora_por_estado, ultimaLeitura, integrarEstoque: flags.integrar_estoque,
            calculoEstoque, formulaEstoque: formulaEstoque || null, integrarPreco: flags.integrar_preco, tabelaProduto: tabelaProduto || null,
            enviarCusto: flags.enviar_custo, conferencia: flags.conferencia_noturna, enviarNota: flags.enviar_nota,
            situacaoFaturado: situacaoFaturado || null, enviadoFaturar: flags.enviado_ao_faturar, rastreio: flags.enviar_rastreio,
            cancelamento: flags.enviar_cancelamento,
        };
        // Com a web processando, a automação do desktop (serviço do Windows) é desligada para não importar em dobro
        const sets = `ATIVO = :ativo, PROCESSADO_POR = :processado, URL = :url, CREDENCIAIS_WEB = :credenciais,
            TIPO_RECEBIMENTO_PEDIDO_ID = :tipo, FORMA_PAGAMENTO_PEDIDO_ID = :forma, SINCRONIZAR_PEDIDOS = :pagos,
            SINCRONIZAR_PEDIDOS_ORCAMENTOS = :pagosComo, SINCRONIZAR_ORCAMENTOS = :aguardando, IMPORTAR_EM_ANALISE = :emAnalise,
            SINCRONIZAR_CANCELADOS = :cancelados, TABELA_PRECO_PEDIDO_ID = :tabelaPedido, VENDEDOR_PADRAO_ID = :vendedorPadrao,
            SETOR_PEDIDO_ID = :setorPedido, TRANSPORTADORA_PADRAO_ID = :transportadoraPadrao, FRETE_PEDIDO = :fretePedido,
            INTEGRA_TRANSPORTADORA_ESTADO = :porEstado, DATA_HORA_ULTIMO_PEDIDO = :ultimaLeitura, INTEGRAR_ESTOQUE = :integrarEstoque,
            SINCRONIZAR_ESTOQUE = :calculoEstoque, FORMULA_ESTOQUE = :formulaEstoque, INTEGRAR_PRECO = :integrarPreco,
            TABELA_PRECO_PRODUTO_ID = :tabelaProduto, ENVIAR_CUSTO = :enviarCusto, CONFERENCIA_NOTURNA = :conferencia,
            ENVIAR_NOTA = :enviarNota, SITUACAO_FATURADO = :situacaoFaturado, ATUALIZA_PEDIDO_ENVIADO_FATURAR = :enviadoFaturar,
            ENVIAR_RASTREIO = :rastreio, ENVIAR_CANCELAMENTO = :cancelamento,
            ${web ? "INTEGRACAO_AUTOMATICA_ATIVA = 'N'," : ''} DATA_ALTERACAO_WEB = NOW()`;
        await db_principal.transaction(async (t) => {
            let integracaoId = linhaAtual ? linhaAtual.ID : null;
            if (!linhaAtual) {
                await db_principal.query(`INSERT INTO ${P()}_principal.integracao_lojaintegrada (EMPRESA_ID, ATIVO) VALUES (:empresa, 'N')`, { type: QueryTypes.INSERT, replacements: repl, transaction: t });
                const [nova] = await db_principal.query(`SELECT ID FROM ${P()}_principal.integracao_lojaintegrada WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { type: QueryTypes.SELECT, replacements: repl, transaction: t });
                integracaoId = nova.ID;
            }
            await db_principal.query(`UPDATE ${P()}_principal.integracao_lojaintegrada SET ${sets} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...repl, id: integracaoId }, transaction: t });
            // Listas do desktop: trocadas inteiras quando vêm na tela
            if (setoresNovos) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_lojaintegrada_set_es WHERE INTEGRACAO_LOJAINTEGRADA_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const setor of setoresNovos) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.integracao_lojaintegrada_set_es (INTEGRACAO_LOJAINTEGRADA_ID, SETOR_ESTOQUE_ID) VALUES (:id, :setor)`, { replacements: { id: integracaoId, setor }, transaction: t });
                }
            }
            if (cuponsNovos) {
                await db_principal.query(`DELETE FROM ${P()}_principal.vendedores_sax_lojaintegrada WHERE INTEGRACAO_LOJAINTEGRADA_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const c of cuponsNovos) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.vendedores_sax_lojaintegrada (USUARIO_ID, LOJAINTEGRADA_ID, INTEGRACAO_LOJAINTEGRADA_ID) VALUES (:vendedor, :cupom, :id)`,
                        { replacements: { id: integracaoId, vendedor: c.vendedor, cupom: c.cupom }, transaction: t });
                }
            }
        });
        const depois = await paraTela(empresaId);
        const trocados = Object.fromEntries(Object.keys(novos).map((k) => [k, antes[`possui_${k}`] ? 'alterada' : 'configurada']));
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linhaAtual ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linhaAtual ? paraLog(antes) : null, depois: paraLog(depois, trocados),
        });
        if (ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, Number(empresaId), 'lojaintegrada')
                .catch((e) => console.error('Loja Integrada: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        res.json({ message: 'Integração Loja Integrada salva.', data: depois });
    } catch (erro) {
        if (erro instanceof configuracao.ErroConfiguracao) return res.status(409).json({ message: erro.message });
        console.error('Erro em lojaintegrada.salvar:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar a integração Loja Integrada.' });
    }
};

/** Testa a conexão com o que está gravado e o que veio na tela (campos vazios usam os gravados). Só consultas. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração Loja Integrada', 'testar');
    const b = req.body || {};
    const empresaId = b.empresa_id ?? b.empresa ?? req.query.empresa;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await configuracao.configuracao(empresaId)) || configuracao.montar({ EMPRESA_ID: empresaId, ATIVO: 'N' });
        const url = texto(b.url) || gravada.url;
        if (url && !/^https?:\/\//i.test(url)) return res.status(422).json({ message: 'Revise os campos: Endereço da API inválido.', campos: ['Endereço da API inválido'] });
        const conf = {
            ...gravada, url, urlBase: configuracao.urlBase(url),
            chaveApi: texto(b.chave_api) || gravada.chaveApi,
            chaveAplicacao: texto(b.chave_aplicacao) || gravada.chaveAplicacao,
        };
        res.json(await testarConexao(conf));
    } catch (erro) {
        console.error('Erro em lojaintegrada.testar:', erro.message);
        res.status(500).json({ message: 'Erro ao testar a integração Loja Integrada.' });
    }
};

// ------------------------------------------------------------------------------------------- de-para de pagamento

module.exports.pagamentos = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Loja Integrada', 'consultar');
        const empresaId = req.params.id;
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        const lista = await configuracao.deparaPagamentos(empresaId);
        let semDepara = [];
        try {
            semDepara = await db_principal.query(`SELECT p.FORMA_PAGAMENTO forma, COUNT(*) pedidos FROM ${P()}_principal.pedido_lojaintegrada p
                WHERE p.EMPRESA_ID = :empresa AND IFNULL(p.FORMA_PAGAMENTO, '') <> ''
                  AND NOT EXISTS (SELECT 1 FROM ${P()}_principal.integracao_lojaintegrada_pagamento d WHERE d.EMPRESA_ID = p.EMPRESA_ID AND d.FORMA = p.FORMA_PAGAMENTO)
                GROUP BY p.FORMA_PAGAMENTO ORDER BY pedidos DESC LIMIT 50`, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) } });
        } catch (e) { semDepara = []; }
        res.json({
            empresa_id: Number(empresaId),
            tipo_recebimento_padrao_id: conf ? conf.tipoRecebimentoPadrao : null,
            data: lista,
            formas_sem_depara: semDepara.map((x) => ({ forma: x.forma, pedidos: Number(x.pedidos) })),
        });
    } catch (erro) {
        console.error('Erro em lojaintegrada.pagamentos:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar o de-para de pagamentos da Loja Integrada.' });
    }
};

module.exports.salvarPagamentos = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Loja Integrada', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const entrada = Array.isArray(b.formas) ? b.formas : null;
        const problemas = [];
        if (!entrada) problemas.push('Envie a lista de formas (formas: [...])');
        const itens = (entrada || []).map((m, i) => ({
            linha: i + 1, forma: texto(m && m.forma), descricao: texto(m && m.descricao).slice(0, 100) || null,
            tipo_recebimento_id: inteiroOuNulo(m && m.tipo_recebimento_id), forma_pagamento_id: inteiroOuNulo(m && m.forma_pagamento_id),
        }));
        const vistos = new Map();
        for (const it of itens) {
            const nome = it.forma || `linha ${it.linha}`;
            if (!it.forma) problemas.push(`Linha ${it.linha}: informe o código da forma de pagamento da loja`);
            else if (it.forma.length > 100 || !/^[A-Za-z0-9_.:-]+$/.test(it.forma)) problemas.push(`${nome}: código da forma inválido (letras, números, _ . : -; até 100)`);
            const chave = it.forma.toLowerCase();
            if (it.forma && vistos.has(chave)) problemas.push(`${nome}: forma repetida (linhas ${vistos.get(chave)} e ${it.linha})`);
            if (it.forma) vistos.set(chave, it.linha);
            if (!it.tipo_recebimento_id || Number.isNaN(it.tipo_recebimento_id)) problemas.push(`${nome}: informe o tipo de recebimento`);
            if (Number.isNaN(it.forma_pagamento_id)) problemas.push(`${nome}: forma de pagamento do MaestriaTech inválida`);
        }
        const tipoPadrao = b.tipo_recebimento_padrao_id !== undefined ? inteiroOuNulo(b.tipo_recebimento_padrao_id) : undefined;
        if (Number.isNaN(tipoPadrao)) problemas.push('Tipo de recebimento padrão inválido');
        const ok = await existentes({
            tipos: [...itens.map((i) => i.tipo_recebimento_id), tipoPadrao].filter((x) => x > 0),
            formas: itens.map((i) => i.forma_pagamento_id).filter((x) => x > 0),
        });
        for (const it of itens) {
            if (it.tipo_recebimento_id > 0 && !ok.tipos.has(it.tipo_recebimento_id)) problemas.push(`${it.forma || `Linha ${it.linha}`}: tipo de recebimento ${it.tipo_recebimento_id} não existe ou está inativo`);
            if (it.forma_pagamento_id > 0 && !ok.formas.has(it.forma_pagamento_id)) problemas.push(`${it.forma || `Linha ${it.linha}`}: forma de pagamento ${it.forma_pagamento_id} não existe ou está inativa`);
        }
        if (tipoPadrao > 0 && !ok.tipos.has(tipoPadrao)) problemas.push(`Tipo de recebimento padrão ${tipoPadrao} não existe ou está inativo`);
        const linhaConf = await configuracao.linha(empresaId);
        if (tipoPadrao !== undefined && !linhaConf) problemas.push('Grave a conexão da integração antes do tipo de recebimento padrão');
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const antes = await configuracao.deparaPagamentos(empresaId);
        const porForma = new Map(antes.map((a) => [a.forma.toLowerCase(), a]));
        const usuario = Number(req.userId) || null;
        const logs = [];
        await db_principal.transaction(async (t) => {
            for (const it of itens) {
                const atual = porForma.get(it.forma.toLowerCase());
                const novo = { forma: it.forma, descricao: it.descricao, tipo_recebimento_id: it.tipo_recebimento_id, forma_pagamento_id: it.forma_pagamento_id || null };
                if (atual) {
                    porForma.delete(it.forma.toLowerCase());
                    const velho = { forma: atual.forma, descricao: atual.descricao, tipo_recebimento_id: atual.tipo_recebimento_id, forma_pagamento_id: atual.forma_pagamento_id };
                    if (JSON.stringify(velho) === JSON.stringify(novo)) continue;
                    await db_principal.query(`UPDATE ${P()}_principal.integracao_lojaintegrada_pagamento SET FORMA = :forma, DESCRICAO = :descricao,
                        TIPO_RECEBIMENTO_ID = :tipo, FORMA_PAGAMENTO_ID = :formaSax, USUARIO_ID = :usuario, DATA_ALTERACAO = NOW() WHERE ID = :id`, {
                        type: QueryTypes.UPDATE, transaction: t,
                        replacements: { forma: it.forma, descricao: it.descricao, tipo: it.tipo_recebimento_id, formaSax: it.forma_pagamento_id || null, usuario, id: atual.id },
                    });
                    logs.push({ registroId: atual.id, acao: 'A', antes: velho, depois: novo, descricao: it.forma });
                } else {
                    const [id] = await db_principal.query(`INSERT INTO ${P()}_principal.integracao_lojaintegrada_pagamento
                        (EMPRESA_ID, FORMA, DESCRICAO, TIPO_RECEBIMENTO_ID, FORMA_PAGAMENTO_ID, USUARIO_ID, DATA_ALTERACAO)
                        VALUES (:empresa, :forma, :descricao, :tipo, :formaSax, :usuario, NOW())`, {
                        type: QueryTypes.INSERT, transaction: t,
                        replacements: { empresa: Number(empresaId), forma: it.forma, descricao: it.descricao, tipo: it.tipo_recebimento_id, formaSax: it.forma_pagamento_id || null, usuario },
                    });
                    logs.push({ registroId: id, acao: 'I', antes: null, depois: novo, descricao: it.forma });
                }
            }
            for (const restante of porForma.values()) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_lojaintegrada_pagamento WHERE ID = :id`, { type: QueryTypes.DELETE, transaction: t, replacements: { id: restante.id } });
                logs.push({
                    registroId: restante.id, acao: 'E', descricao: restante.forma, depois: null,
                    antes: { forma: restante.forma, descricao: restante.descricao, tipo_recebimento_id: restante.tipo_recebimento_id, forma_pagamento_id: restante.forma_pagamento_id },
                });
            }
            if (tipoPadrao !== undefined && linhaConf && (Number(linhaConf.TIPO_RECEBIMENTO_PEDIDO_ID) || null) !== (tipoPadrao || null)) {
                await db_principal.query(`UPDATE ${P()}_principal.integracao_lojaintegrada SET TIPO_RECEBIMENTO_PEDIDO_ID = :tipo, DATA_ALTERACAO_WEB = NOW() WHERE ID = :id`,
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
        res.json({ message: `De-para de pagamentos salvo (${lista.length} forma(s)).`, data: lista, alteracoes: logs.length });
    } catch (erro) {
        console.error('Erro em lojaintegrada.salvarPagamentos:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar o de-para de pagamentos da Loja Integrada.' });
    }
};

module.exports.PERMISSOES = PERMISSOES;
module.exports.temPermissao = temPermissao;
module.exports.empresaExiste = empresaExiste;
