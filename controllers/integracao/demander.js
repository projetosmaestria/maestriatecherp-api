const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/demander/configuracao');
const { chamadaPermitida, criarCliente, ErroDemander } = require('../../services/integracao/demander/cliente_http');
const arquivo = require('../../services/integracao/demander/arquivo');
const cronDemander = require('../../services/integracao/demander/cron');

/*
 * Integração Demander — parâmetros por empresa: tabela do desktop ${DB_PREFIX}_principal.integracao_demander (+ colunas da
 * web), tipos de pedido × status (demander_tipo_pedido) e faturamento por empresa (faturamento_pedido_demander), como a
 * tela do desktop (uFrmParametroIntegracaoDemander). Decisões: docs/integracao_demander/decisoes.md.
 *
 *   GET  /integracao/demander/empresa/:id      parâmetros (o token nunca volta: só possui_token)        1014.01 / 315.01
 *   PUT  /integracao/demander/empresa/:id      grava (token vazio mantém o atual; listas trocadas inteiras) 1014.03 / 315.03
 *   POST /integracao/demander/testar           lê o arquivo do momento com o gravado + o digitado          1014.06 / 315.03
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
const OBS = { OBSERVACAO_1: 'Observação 1', OBSERVACAO_2: 'Observação 2', COMPLEMENTO: 'Complemento', NAO_IMPORTAR: 'Não importar' };
const FATURAR = { FATURAR: 'Faturar', FATURAR_TRANSMITIR: 'Faturar e transmitir', FATURAR_RECEBER: 'Faturar e receber (vale como Faturar)' };
const LOG = {
    tabela: 'integracao_demander', entidade: 'Integração Demander',
    rotulos: {
        ativo: 'Integração ativa', processado_por: 'Processada por', automatica_desktop: 'Integração automática (desktop)', url: 'Endereço (URL)',
        token: 'Token', ultima_leitura: 'Ler pedidos alterados a partir de',
        importar_orcamentos: 'Importar orçamentos', importar_pedidos: 'Importar pedidos', orcamento_para_pedido: 'Atualizar orçamentos para pedidos',
        pedido_para_cancelado: 'Atualizar pedidos para cancelado', separar_automaticamente: 'Separar os pedidos automaticamente',
        status_orcamento_demander: 'Código do status de orçamento na Demander', status_pedido_demander: 'Código do status de pedido na Demander',
        centro_custo_id: 'Centro de custo dos pedidos', status_pedido_id: 'Status padrão dos pedidos', setor_estoque_id: 'Setor de estoque padrão',
        transportadora_do_cliente: 'Usar a transportadora do cliente', tabela_preco_padrao_id: 'Tabela de preços padrão', tipo_pedido_padrao_id: 'Tipo de pedido padrão',
        observacao_interna: 'Observação interna vai para', observacao_cliente: 'Observação do cliente vai para', observacao_integracao: 'Observação da integração vai para',
        aviso_faturamento: 'Avisar falha no faturamento', tipos_pedido: 'Tipos de pedido × status', faturamentos: 'Faturamento por empresa',
    },
};
const FLAGS = ['importar_orcamentos', 'importar_pedidos', 'orcamento_para_pedido', 'pedido_para_cancelado', 'separar_automaticamente',
    'transportadora_do_cliente', 'aviso_faturamento', 'automatica_desktop'];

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
        chamadas_liberadas: chamadaPermitida(conf && conf.url ? conf.url : configuracao.URL_PADRAO),
        rotina_agendada: cronDemander.ligado(),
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
        pedidos_com_erro: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_demander WHERE EMPRESA_ID = :empresa AND SITUACAO = 'COM_ERRO'`),
        pedidos_com_pendencia: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_demander WHERE EMPRESA_ID = :empresa AND IFNULL(PENDENCIA, '') <> ''`),
        pedidos_importados_7d: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_demander WHERE EMPRESA_ID = :empresa AND SITUACAO = 'IMPORTADO' AND DATA_CADASTRO >= DATE_SUB(NOW(), INTERVAL 7 DAY)`),
        pedidos_do_desktop: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.cad_orca WHERE DEMANDER = 'S' AND FILIAL = :empresa`),
        chamadas_com_erro_24h: await um(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_demander WHERE EMPRESA_ID = :empresa AND (STATUS = 0 OR STATUS >= 400) AND DATA >= DATE_SUB(NOW(), INTERVAL 1 DAY)`),
    };
}

/** Nomes dos códigos (para os campos de busca da tela). */
async function nomesDosCodigos(t) {
    const nome = async (sql, codigo) => {
        if (!(Number(codigo) > 0)) return '';
        const [l] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { c: Number(codigo) } }).catch(() => []);
        return l ? String(l.nome || '').trim() : '';
    };
    return {
        centro_custo_nome: await nome(`SELECT NOME nome FROM ${P()}_principal.centro_custo WHERE CODIGO = :c`, t.centro_custo_id),
        status_pedido_nome: await nome(`SELECT DESCRICAO nome FROM ${P()}_publico.cad_status WHERE CODIGO = :c`, t.status_pedido_id),
        setor_estoque_nome: await nome(`SELECT NOME nome FROM ${P()}_principal.setores WHERE CODIGO = :c`, t.setor_estoque_id),
        tabela_preco_padrao_nome: await nome(`SELECT DESCRICAO nome FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`, t.tabela_preco_padrao_id),
        tipo_pedido_padrao_nome: await nome(`SELECT TIPO nome FROM ${P()}_publico.tipos_pedidos WHERE CODIGO = :c`, t.tipo_pedido_padrao_id),
    };
}

const PADRAO = {
    configurado: false, ativo: 'N', processado_por: 'DESKTOP', automatica_desktop: 'N', url: configuracao.URL_PADRAO, possui_token: false,
    token_do_desktop: false, erro_credenciais: null, acesso_completo: false, ultima_leitura: null,
    importar_orcamentos: 'N', importar_pedidos: 'S', orcamento_para_pedido: 'N', pedido_para_cancelado: 'N', separar_automaticamente: 'S',
    status_orcamento_demander: null, status_pedido_demander: null, centro_custo_id: null, status_pedido_id: null, setor_estoque_id: null,
    transportadora_do_cliente: 'S', tabela_preco_padrao_id: null, tipo_pedido_padrao_id: null,
    observacao_interna: 'OBSERVACAO_1', observacao_cliente: 'OBSERVACAO_1', observacao_integracao: 'OBSERVACAO_1', aviso_faturamento: 'N', data_alteracao_web: null,
};

/** Parâmetros para a tela (sem o token), também quando a empresa ainda não tem linha. */
async function paraTela(empresaId) {
    const l = await configuracao.linha(empresaId);
    const conf = configuracao.montar(l);
    if (!conf) return { ...PADRAO, empresa_id: Number(empresaId), tipos_pedido: [], faturamentos: [], ambiente: ambiente(null) };
    return {
        configurado: true, ...configuracao.paraTela(conf, l), ambiente: ambiente(conf),
        tipos_pedido: await configuracao.tiposPedido(conf.id), faturamentos: await configuracao.faturamentos(conf.id),
    };
}

/** Versão para o log de auditoria: token só como "configurado"/"alterado". */
function paraLog(t, tokenTrocado = '') {
    if (!t || !t.configurado) return null;
    const r = {};
    for (const campo of Object.keys(LOG.rotulos)) r[campo] = t[campo];
    r.token = tokenTrocado || (t.possui_token ? 'configurado' : '');
    for (const c of ['observacao_interna', 'observacao_cliente', 'observacao_integracao']) r[c] = OBS[t[c]] || t[c];
    r.tipos_pedido = (t.tipos_pedido || []).map((x) => `${x.tipo_pedido_id} → ${x.status_id}`).join(', ');
    r.faturamentos = (t.faturamentos || []).map((x) => `empresa ${x.empresa_id}: ${FATURAR[x.faturar] || x.faturar}, transação ${x.transacao_id}, série ${x.serie_id}${x.plano_financeiro_id ? `, plano ${x.plano_financeiro_id}` : ''}`).join('; ');
    return r;
}

const inteiroOuNulo = (v) => (v === null || v === undefined || texto(v) === '' ? null : (/^\d+$/.test(texto(v)) ? Number(texto(v)) : NaN));

async function existe(sql, repl) {
    const [x] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: repl });
    return !!x;
}

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Demander', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({
            ...dados, ...(await nomesDosCodigos(dados)), contagens: await contagens(req.params.id),
            pronta_entrega: await require('../../services/integracao/demander/pronta_entrega').situacaoDaEmpresa(req.params.id),
        });
    } catch (erro) {
        console.error('Erro em demander.obter:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar a integração Demander.' });
    }
};

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Demander', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const valor = (campo, atual) => (b[campo] !== undefined ? b[campo] : atual);
        const problemas = [];

        const ativo = texto(valor('ativo', antes.ativo)).toUpperCase() === 'S' ? 'S' : 'N';
        const processadoPor = texto(valor('processado_por', antes.processado_por)).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP';
        const web = processadoPor === 'WEB';
        const url = texto(valor('url', antes.url));
        if (url && (!/^https?:\/\/[^\s/]+/i.test(url) || url.length > 300)) problemas.push('Endereço (URL) inválido (comece com https:// e use até 300 caracteres)');
        const sn = (campo) => (texto(valor(campo, antes[campo])).toUpperCase() === 'S' ? 'S' : 'N');
        const flags = Object.fromEntries(FLAGS.map((c) => [c, sn(c)]));
        const numeros = {};
        for (const [campo, rotulo] of [['status_orcamento_demander', 'Código do status de orçamento na Demander'], ['status_pedido_demander', 'Código do status de pedido na Demander'],
            ['centro_custo_id', 'Centro de custo'], ['status_pedido_id', 'Status padrão'], ['setor_estoque_id', 'Setor de estoque'],
            ['tabela_preco_padrao_id', 'Tabela de preços padrão'], ['tipo_pedido_padrao_id', 'Tipo de pedido padrão']]) {
            numeros[campo] = inteiroOuNulo(valor(campo, antes[campo]));
            if (Number.isNaN(numeros[campo])) problemas.push(`${rotulo} inválido`);
        }
        if (numeros.status_orcamento_demander !== null && numeros.status_orcamento_demander === numeros.status_pedido_demander) {
            problemas.push('Os códigos de status de orçamento e de pedido na Demander precisam ser diferentes');
        }
        const obs = {};
        for (const c of ['observacao_interna', 'observacao_cliente', 'observacao_integracao']) {
            obs[c] = texto(valor(c, antes[c]) || 'OBSERVACAO_1').toUpperCase();
            if (!configuracao.OBSERVACOES.includes(obs[c])) problemas.push(`${LOG.rotulos[c]}: use OBSERVACAO_1, OBSERVACAO_2, COMPLEMENTO ou NAO_IMPORTAR`);
        }
        let ultimaLeitura = valor('ultima_leitura', antes.ultima_leitura);
        ultimaLeitura = ultimaLeitura ? texto(ultimaLeitura).replace('T', ' ') : null;
        if (ultimaLeitura && /^\d{4}-\d{2}-\d{2}$/.test(ultimaLeitura)) ultimaLeitura += ' 00:00:00';
        if (ultimaLeitura && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(ultimaLeitura)) ultimaLeitura += ':00';
        if (ultimaLeitura && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(ultimaLeitura)) problemas.push('Data "ler pedidos a partir de" inválida');

        // Tipos de pedido × status e faturamento por empresa: trocados inteiros quando vêm na tela
        let tiposNovos;
        if (b.tipos_pedido !== undefined) {
            if (!Array.isArray(b.tipos_pedido)) problemas.push('Tipos de pedido × status inválidos');
            tiposNovos = (Array.isArray(b.tipos_pedido) ? b.tipos_pedido : []).map((x, i) => ({
                linha: i + 1, tipo: inteiroOuNulo(x && x.tipo_pedido_id), status: inteiroOuNulo(x && x.status_id),
            }));
            const vistos = new Set();
            for (const t of tiposNovos) {
                if (!(t.tipo > 0)) problemas.push(`Tipos de pedido, linha ${t.linha}: escolha o tipo de pedido`);
                if (!(t.status > 0)) problemas.push(`Tipos de pedido, linha ${t.linha}: escolha o status`);
                if (t.tipo > 0 && vistos.has(t.tipo)) problemas.push(`Tipo de pedido ${t.tipo} repetido`);
                vistos.add(t.tipo);
            }
        }
        let faturamentosNovos;
        if (b.faturamentos !== undefined) {
            if (!Array.isArray(b.faturamentos)) problemas.push('Faturamento por empresa inválido');
            faturamentosNovos = (Array.isArray(b.faturamentos) ? b.faturamentos : []).map((x, i) => ({
                linha: i + 1, empresa: inteiroOuNulo(x && x.empresa_id), faturar: texto(x && x.faturar).toUpperCase() || 'FATURAR',
                transacao: inteiroOuNulo(x && x.transacao_id), serie: inteiroOuNulo(x && x.serie_id), plano: inteiroOuNulo(x && x.plano_financeiro_id),
            }));
            const vistas = new Set();
            for (const f of faturamentosNovos) {
                const r = `Faturamento, linha ${f.linha}`;
                if (!(f.empresa > 0)) problemas.push(`${r}: escolha a empresa`);
                if (!configuracao.FATURAR.includes(f.faturar)) problemas.push(`${r}: ação inválida (FATURAR, FATURAR_TRANSMITIR ou FATURAR_RECEBER)`);
                if (!(f.transacao > 0)) problemas.push(`${r}: escolha a transação`);
                if (!(f.serie > 0)) problemas.push(`${r}: escolha a série`);
                if (Number.isNaN(f.plano)) problemas.push(`${r}: plano financeiro inválido`);
                if (f.empresa > 0 && vistas.has(f.empresa)) problemas.push(`Faturamento da empresa ${f.empresa} repetido`);
                vistas.add(f.empresa);
            }
        }

        // Códigos conferidos (o desktop grava 0 para "sem vínculo": a web grava nulo e confere o que vier)
        const confere = async (codigo, sql, rotulo) => { if (codigo > 0 && !(await existe(sql, { c: codigo }))) problemas.push(`${rotulo} ${codigo} não existe`); };
        await confere(numeros.centro_custo_id, `SELECT 1 x FROM ${P()}_principal.centro_custo WHERE CODIGO = :c`, 'Centro de custo');
        await confere(numeros.status_pedido_id, `SELECT 1 x FROM ${P()}_publico.cad_status WHERE CODIGO = :c`, 'Status');
        await confere(numeros.setor_estoque_id, `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`, 'Setor de estoque');
        await confere(numeros.tabela_preco_padrao_id, `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`, 'Tabela de preços');
        await confere(numeros.tipo_pedido_padrao_id, `SELECT 1 x FROM ${P()}_publico.tipos_pedidos WHERE CODIGO = :c`, 'Tipo de pedido');
        for (const t of tiposNovos || []) {
            await confere(t.tipo, `SELECT 1 x FROM ${P()}_publico.tipos_pedidos WHERE CODIGO = :c`, 'Tipo de pedido');
            await confere(t.status, `SELECT 1 x FROM ${P()}_publico.cad_status WHERE CODIGO = :c`, 'Status');
        }
        for (const f of faturamentosNovos || []) {
            await confere(f.empresa, `SELECT 1 x FROM ${P()}_principal.empresas WHERE FILIAL = :c`, 'Empresa');
            if (f.empresa > 0 && f.transacao > 0 && !(await existe(`SELECT 1 x FROM ${P()}_principal.transacoes WHERE FILIAL = :e AND CODIGO = :c`, { e: f.empresa, c: f.transacao }))) {
                problemas.push(`Transação ${f.transacao} não existe na empresa ${f.empresa}`);
            }
            await confere(f.serie, `SELECT 1 x FROM ${P()}_principal.series WHERE CODIGO = :c`, 'Série');
            await confere(f.plano, `SELECT 1 x FROM ${P()}_principal.plano_financeiro WHERE CODIGO = :c`, 'Plano financeiro');
        }

        // Token que valerá depois de gravar
        const tokenNovo = texto(b.token);
        if (tokenNovo.length > 500) problemas.push('Token aceita no máximo 500 caracteres');
        const linhaAtual = await configuracao.linha(empresaId);
        const confAtual = configuracao.montar(linhaAtual);
        const token = tokenNovo || (confAtual && !confAtual.erroCredenciais ? confAtual.token : '');
        if (ativo === 'S' && !token) problemas.push('Para ligar, informe o token da Demander');
        if (ativo === 'S' && !url) problemas.push('Para ligar, informe o endereço (URL) da Demander');
        if (ativo === 'S' && web) {
            if (!(numeros.setor_estoque_id > 0)) problemas.push('Para importar pelo MaestriaTech, escolha o setor de estoque padrão');
            if (flags.importar_orcamentos === 'N' && flags.importar_pedidos === 'N' && flags.orcamento_para_pedido === 'N') {
                problemas.push('Para importar pelo MaestriaTech, marque ao menos "Importar orçamentos", "Importar pedidos" ou "Atualizar orçamentos para pedidos"');
            }
            if (flags.importar_orcamentos === 'S' && numeros.status_orcamento_demander === null) problemas.push('Com "Importar orçamentos", informe o código do status de orçamento na Demander');
            if ((flags.importar_pedidos === 'S' || flags.orcamento_para_pedido === 'S') && numeros.status_pedido_demander === null) {
                problemas.push('Com "Importar pedidos" ou "Atualizar orçamentos para pedidos", informe o código do status de pedido na Demander');
            }
        }
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        let cifrado = linhaAtual ? linhaAtual.CREDENCIAIS_WEB || null : null;
        if (tokenNovo || (!cifrado && token)) {
            try { cifrado = configuracao.cifrarToken(empresaId, token); } catch (erro) { return res.status(409).json({ message: erro.message }); }
        }
        const repl = {
            empresa: Number(empresaId), ativo, processado: web ? 'WEB' : null, url: url || null, credenciais: cifrado,
            // Enquanto o desktop processa, o token digitado também vai para a coluna que ele lê (decisão 3)
            token: !web && tokenNovo ? tokenNovo : null,
            automatica: web ? 'N' : flags.automatica_desktop, ultimaLeitura: ultimaLeitura || '1899-12-30 00:00:00',
            orc: flags.importar_orcamentos, ped: flags.importar_pedidos, orcPed: flags.orcamento_para_pedido, cancel: flags.pedido_para_cancelado,
            separar: flags.separar_automaticamente, stOrc: numeros.status_orcamento_demander, stPed: numeros.status_pedido_demander,
            centro: numeros.centro_custo_id, status: numeros.status_pedido_id, setor: numeros.setor_estoque_id, transpCli: flags.transportadora_do_cliente,
            tabela: numeros.tabela_preco_padrao_id, tipo: numeros.tipo_pedido_padrao_id, obsInt: obs.observacao_interna, obsCli: obs.observacao_cliente,
            obsIntegr: obs.observacao_integracao, aviso: flags.aviso_faturamento,
        };
        // Com a web processando, a automação do desktop (serviço do Windows) é desligada para não importar em dobro
        const sets = `ATIVO = :ativo, PROCESSADO_POR = :processado, URL = :url, CREDENCIAIS_WEB = :credenciais, ${repl.token ? 'TOKEN = :token,' : ''}
            INTEGRACAO_AUTOMATICA = :automatica, DATA_ULTIMA_INTEGRACAO = :ultimaLeitura, INTEGRAR_ORCAMENTOS = :orc, INTEGRAR_PEDIDOS = :ped,
            ATUALIZAR_ORCAMENTO_PARA_PEDIDO = :orcPed, ATUALIZAR_PEDIDO_PARA_CANCELADO = :cancel, SEPARAR_PEDIDOS_AUTOMATICAMENTE = :separar,
            STATUS_ORCAMENTO_DEMANDER_ID = :stOrc, STATUS_PEDIDO_DEMANDER_ID = :stPed, CENTRO_CUSTO_PEDIDO_ID = :centro, STATUS_PEDIDO_ID = :status,
            SETOR_ESTOQUE_PADRAO_ID = :setor, UTILIZAR_TRANSPORTADORA_CLIENTE = :transpCli, TABELA_PRECO_PEDIDO_PADRAO_ID = :tabela,
            TIPO_PEDIDO_PADRAO_ID = :tipo, INTEGRAR_OBSERVACAO_INTERNA = :obsInt, INTEGRAR_OBSERVACAO_CLIENTE = :obsCli,
            INTEGRAR_OBSERVACAO_INTEGRACAO = :obsIntegr, AVISO_FATURAMENTO_FULFILLMENT = :aviso, DATA_ALTERACAO_WEB = NOW()`;
        await db_principal.transaction(async (t) => {
            let integracaoId = linhaAtual ? linhaAtual.ID : null;
            if (!linhaAtual) {
                await db_principal.query(`INSERT INTO ${P()}_principal.integracao_demander (EMPRESA_ID, ATIVO) VALUES (:empresa, 'N')`, { type: QueryTypes.INSERT, replacements: repl, transaction: t });
                const [nova] = await db_principal.query(`SELECT ID FROM ${P()}_principal.integracao_demander WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { type: QueryTypes.SELECT, replacements: repl, transaction: t });
                integracaoId = nova.ID;
            }
            await db_principal.query(`UPDATE ${P()}_principal.integracao_demander SET ${sets} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...repl, id: integracaoId }, transaction: t });
            if (tiposNovos) {
                await db_principal.query(`DELETE FROM ${P()}_principal.demander_tipo_pedido WHERE INTEGRACAO_DEMANDER_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const x of tiposNovos) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.demander_tipo_pedido (INTEGRACAO_DEMANDER_ID, TIPO_PEDIDO_ID, STATUS_PEDIDO_ID) VALUES (:id, :tipo, :status)`,
                        { replacements: { id: integracaoId, tipo: x.tipo, status: x.status }, transaction: t });
                }
            }
            if (faturamentosNovos) {
                await db_principal.query(`DELETE FROM ${P()}_principal.faturamento_pedido_demander WHERE INTEGRACAO_DEMANDER_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const f of faturamentosNovos) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.faturamento_pedido_demander (FATURAR_PEDIDOS, EMPRESA_ID, TRANSACAO_ID, SERIE_ID, PLANO_FINANCEIRO_ID, INTEGRACAO_DEMANDER_ID)
                        VALUES (:faturar, :empresa, :transacao, :serie, :plano, :id)`,
                    { replacements: { id: integracaoId, faturar: f.faturar, empresa: f.empresa, transacao: f.transacao, serie: f.serie, plano: f.plano || null }, transaction: t });
                }
            }
        });
        const depois = await paraTela(empresaId);
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linhaAtual ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linhaAtual ? paraLog(antes) : null, depois: paraLog(depois, tokenNovo ? (antes.possui_token ? 'alterado' : 'configurado') : ''),
        });
        if (ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, Number(empresaId), 'demander')
                .catch((e) => console.error('Demander: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        res.json({ message: 'Integração Demander salva.', data: { ...depois, ...(await nomesDosCodigos(depois)) } });
    } catch (erro) {
        if (erro instanceof configuracao.ErroConfiguracao) return res.status(409).json({ message: erro.message });
        console.error('Erro em demander.salvar:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar a integração Demander.' });
    }
};

/**
 * Testa o acesso com o gravado e o digitado (vazios usam os gravados): lê o arquivo dos pedidos alterados na última hora,
 * sem importar nada. Gasta a leitura da janela da Demander (2 chamadas a cada 5 minutos).
 */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração Demander', 'testar');
    const b = req.body || {};
    const empresaId = b.empresa_id ?? b.empresa ?? req.query.empresa;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await configuracao.configuracao(empresaId)) || configuracao.montar({ EMPRESA_ID: empresaId, ATIVO: 'N' });
        const url = texto(b.url) || gravada.url || configuracao.URL_PADRAO;
        if (!/^https?:\/\//i.test(url)) return res.status(422).json({ message: 'Revise os campos: Endereço (URL) inválido.', campos: ['Endereço (URL) inválido'] });
        const conf = { ...gravada, url, token: texto(b.token) || gravada.token };
        const d = new Date(Date.now() - 3600000);
        const p2 = (x) => String(x).padStart(2, '0');
        const desde = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
        const conteudo = await criarCliente(conf, { origem: 'testar' }).lerArquivo(desde);
        const lido = arquivo.ler(conteudo);
        res.json({
            ok: true, message: `Acesso à Demander confirmado: o arquivo da última hora trouxe ${lido.pedidos.length} pedido(s) e ${lido.clientes.length} cliente(s). Nada foi importado.`,
            pedidos: lido.pedidos.length, clientes: lido.clientes.length, data_arquivo: lido.cabecalho ? lido.cabecalho.data_arquivo : null,
        });
    } catch (erro) {
        if (erro instanceof ErroDemander) {
            return res.status(erro.limite ? 429 : 200).json({ ok: false, message: `Não foi possível ler a Demander: ${erro.message}.`, esperar_segundos: erro.esperarSegundos || null });
        }
        if (erro instanceof arquivo.ErroArquivo) return res.json({ ok: false, message: `A Demander respondeu, mas o arquivo veio com erro: ${erro.message}.` });
        console.error('Erro em demander.testar:', erro.message);
        res.status(500).json({ message: 'Erro ao testar a integração Demander.' });
    }
};

module.exports.PERMISSOES = PERMISSOES;
module.exports.temPermissao = temPermissao;
module.exports.empresaExiste = empresaExiste;
