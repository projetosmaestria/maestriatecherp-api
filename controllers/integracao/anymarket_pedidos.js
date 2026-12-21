const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const configuracao = require('../../services/integracao/anymarket/configuracao');
const pedidos = require('../../services/integracao/anymarket/pedidos');
const faturamentoFull = require('../../services/integracao/anymarket/faturamento');
const filtrosTela = require('./anymarket_filtros');
const { ErroAnyMarket } = require('../../services/integracao/anymarket/cliente_http');
const { NOMES_STATUS } = require('../../services/integracao/anymarket/conversao');

/*
 * Integração AnyMarket — pedidos lidos da AnyMarket (decisões 2 e 4 a 10), acompanhamento e ações. Visibilidade por
 * empresa liberada.
 *
 *   GET  /integracao/anymarket/pedidos                    lista (filtros, avancado, colunas, somente_total)  1014.01 / 315.01
 *   GET  /integracao/anymarket/pedidos/filtros            catálogo do filtro avançado                         —
 *   GET  /integracao/anymarket/pedidos/:id                detalhe: resumo, pendências, avisos e pedido do SAX 1014.01 / 315.01
 *   POST /integracao/anymarket/pedidos/reprocessar        { ids } lê de novo na AnyMarket e importa           433.51
 *   POST /integracao/anymarket/pedidos/descartar          { ids } descarta a pendência (tudo ou nada)        433.52
 *   POST /integracao/anymarket/empresa/:id/sincronizar    lê o feed e importa agora                           433.51
 *   GET  /integracao/anymarket/empresa/:id/log            log das chamadas à AnyMarket                        1014.01 / 315.01
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db_principal.query(sql, { replacements });
const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const dataHora = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s')`;

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    sincronizar: { codigos: ['433.51'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Pedidos AnyMarket (433.51)` },
    descartar: { codigos: ['433.52'], caminho: `${CAMINHO_433} &gt; Marcar Excluir Pendências AnyMarket (433.52)` },
};
const LOG = {
    tabela: 'pedido_anymarket', entidade: 'AnyMarket: pedido',
    rotulos: { situacao: 'Situação da importação', pendencia: 'Pendência', pedido: 'Pedido no MaestriaTech', faturamento: 'Faturamento do Full' },
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';

async function pode(req, tipo) {
    for (const c of PERMISSOES[tipo].codigos) if (await helper.verificarPermissao(c, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${PERMISSOES[tipo].caminho}</small>`,
        permissao: PERMISSOES[tipo].codigos[0],
    });
}
function erroInterno(res, onde, erro, mensagem) {
    console.error(`Erro em anymarket_pedidos.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

// ------------------------------------------------------------------------------------------------ listagem

const ORDEM = {
    id: 'p.ID', data_pedido: 'p.DATA_PEDIDO_ANYMARKET', marketplace_numero: 'p.MARKETPLACE_NUMERO', marketplace: 'p.MARKETPLACE', cliente: filtrosTela.SQL.CLIENTE,
    valor_total: 'p.VALOR_TOTAL', situacao: 'p.SITUACAO', pedido_id: 'p.PEDIDO_ID', status_anymarket: 'p.STATUS_ANYMARKET', anymarket_id: 'p.ANYMARKET_ID',
    conta: 'p.CONTA', fulfillment: 'p.FULFILLMENT', tentativas: 'p.TENTATIVAS', total_sax: 'o.TOTAL_GERAL', retorno_status: 'p.RETORNO_STATUS',
    data_cadastro: 'p.DATA_CADASTRO', empresa: 'p.EMPRESA_ID',
};
const JUNCOES = () => `LEFT JOIN ${P()}_principal.cad_orca o ON o.CODIGO = p.PEDIDO_ID
    LEFT JOIN ${P()}_publico.cad_clie c ON c.CODIGO = o.CLIENTE`;
class ErroAvancado extends Error {}

async function montarFiltro(req) {
    const q = req.query || {};
    const onde = ['1 = 1'];
    const repl = {};
    const situacoes = String(q.situacao || '').split(',').map((s) => texto(s).toUpperCase()).filter((s) => pedidos.SITUACOES[s]);
    if (situacoes.length) { onde.push('p.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
    if (String(q.com_pendencia) === '1') onde.push("IFNULL(p.PENDENCIA, '') <> ''");
    if (texto(q.marketplace)) { onde.push('p.MARKETPLACE = :marketplace'); repl.marketplace = texto(q.marketplace).toUpperCase(); }
    if (['S', 'N'].includes(texto(q.fulfillment).toUpperCase())) { onde.push('p.FULFILLMENT = :full'); repl.full = texto(q.fulfillment).toUpperCase(); }
    if (n(q.empresa)) { onde.push('p.EMPRESA_ID = :empresa'); repl.empresa = n(q.empresa); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_inicial))) { onde.push('p.DATA_PEDIDO_ANYMARKET >= :di'); repl.di = `${texto(q.data_inicial)} 00:00:00`; }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_final))) { onde.push('p.DATA_PEDIDO_ANYMARKET <= :df'); repl.df = `${texto(q.data_final)} 23:59:59`; }
    const busca = texto(q.busca);
    if (busca) {
        const digitos = busca.replace(/\D/g, '');
        onde.push(`(p.MARKETPLACE_NUMERO LIKE :busca OR p.CLIENTE_NOME LIKE :busca OR c.NOME LIKE :busca OR c.APELIDO LIKE :busca OR p.PENDENCIA LIKE :busca
            OR CAST(p.PEDIDO_ID AS CHAR) = :exato OR CAST(p.ANYMARKET_ID AS CHAR) = :exato ${digitos.length >= 5 ? "OR REPLACE(REPLACE(REPLACE(p.CLIENTE_DOCUMENTO, '.', ''), '-', ''), '/', '') LIKE :doc" : ''})`);
        repl.busca = `%${busca}%`; repl.exato = busca; repl.doc = `%${digitos}%`;
    }
    if (q.avancado) {
        try {
            const c = compilar(q.avancado, filtrosTela.campos(), { permitido: await filtrosTela.permitido(req) });
            if (c.sql) { onde.push(`(${c.sql})`); Object.assign(repl, c.repl); }
        } catch (erro) {
            if (erro instanceof ErroFiltro) throw new ErroAvancado(erro.message);
            throw erro;
        }
    }
    return { sql: `WHERE ${onde.join(' AND ')} ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, repl };
}

const SELECT_LINHA = () => `p.ID id, p.EMPRESA_ID empresa, p.ANYMARKET_ID anymarket_id, p.MARKETPLACE marketplace, p.MARKETPLACE_NUMERO marketplace_numero,
    p.CONTA conta, p.FULFILLMENT fulfillment, ${dataHora('p.DATA_PEDIDO_ANYMARKET')} data_pedido, ${filtrosTela.SQL.CLIENTE} cliente_nome,
    p.CLIENTE_DOCUMENTO cliente_documento, p.VALOR_TOTAL valor_total, p.STATUS_ANYMARKET status_anymarket, p.SITUACAO situacao, p.PENDENCIA pendencia,
    p.AVISOS avisos, p.TENTATIVAS tentativas, p.FEED_TOKEN IS NOT NULL feed_pendente, ${dataHora('p.FEED_CONFIRMADO')} feed_confirmado,
    p.RETORNO_STATUS retorno_status, p.RETORNO_RASTREIO retorno_rastreio, ${dataHora('p.RETORNO_DATA')} retorno_data,
    ${dataHora('p.PROXIMA_TENTATIVA')} proxima_tentativa, p.PEDIDO_ID pedido_id, o.SITUACAO pedido_situacao, o.TOTAL_GERAL pedido_total,
    ${dataHora('p.DATA_CADASTRO')} data_cadastro, ${dataHora('p.DATA_ATUALIZACAO')} data_atualizacao`;

function paraTela(l) {
    const temPendencia = !!texto(l.pendencia);
    return {
        ...l,
        id: n(l.id), empresa: n(l.empresa), anymarket_id: n(l.anymarket_id), valor_total: l.valor_total === null || l.valor_total === undefined ? null : Number(l.valor_total),
        tentativas: n(l.tentativas), pedido_id: n(l.pedido_id) || null, pedido_total: l.pedido_total === null || l.pedido_total === undefined ? null : Number(l.pedido_total),
        feed_pendente: n(l.feed_pendente) === 1, fulfillment: l.fulfillment === 'S' ? 'S' : 'N',
        status_anymarket_nome: NOMES_STATUS[l.status_anymarket] || l.status_anymarket || '', retorno_status_nome: NOMES_STATUS[l.retorno_status] || l.retorno_status || '',
        cliente_nome: texto(l.cliente_nome) || 'Cliente do marketplace', situacao_nome: pedidos.SITUACOES[l.situacao] || l.situacao,
        pedido_situacao_nome: l.pedido_situacao ? (filtrosTela.SITUACOES_SAX[l.pedido_situacao] || l.pedido_situacao) : '',
        tem_pendencia: temPendencia,
        pode_reprocessar: !(l.situacao === 'CANCELADO' || (l.situacao === 'IMPORTADO' && !temPendencia)),
        pode_descartar: ['COM_ERRO', 'AGUARDANDO'].includes(l.situacao) || (l.situacao === 'IMPORTADO' && temPendencia),
        // "Faturar agora" (etapa 3, decisão 10): Full importado ainda não faturado no SAX ou com a pendência do faturamento
        pode_faturar: l.fulfillment === 'S' && l.situacao === 'IMPORTADO'
            && (['AI', 'AP', 'FP'].includes(texto(l.pedido_situacao)) || texto(l.pendencia).startsWith(faturamentoFull.PREFIXO_PENDENCIA)),
    };
}

async function consultarPedidos(req, { todas = false } = {}) {
    const q = req.query || {};
    const { sql, repl } = await montarFiltro(req);
    const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${P()}_principal.pedido_anymarket p ${JUNCOES()} ${sql}`, repl);
    if (String(q.somente_total) === '1') return { total: Number(total) };
    let ordem = 'p.DATA_PEDIDO_ANYMARKET DESC, p.ID DESC';
    try {
        const o = JSON.parse(q.ordem || '[]')[0];
        if (o && ORDEM[o.campo]) ordem = `${ORDEM[o.campo]} ${String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}, p.ID DESC`;
    } catch (e) { /* padrão */ }
    const inicio = Math.max(0, n(q.offset));
    const limite = todas ? 100000 : Math.min(500, Math.max(1, n(q.limit) || 50));
    const linhas = await consultar(`SELECT ${SELECT_LINHA()} FROM ${P()}_principal.pedido_anymarket p ${JUNCOES()} ${sql} ORDER BY ${ordem} LIMIT ${inicio}, ${limite}`, repl);
    return { total: Number(total), data: linhas.map(paraTela) };
}

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os pedidos da AnyMarket', 'consultar');
        res.json(await consultarPedidos(req));
    } catch (erro) {
        if (erro instanceof ErroAvancado) return res.status(422).json({ message: erro.message, erros: [erro.message] });
        erroInterno(res, 'listar', erro, 'Erro ao consultar os pedidos da AnyMarket.');
    }
};

module.exports.filtros = async function (req, res) {
    try {
        const empresas = await consultar(`SELECT FILIAL codigo, NOME_FANTASIA nome FROM ${P()}_principal.empresas WHERE 1 = 1 ${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`);
        const marketplaces = (await consultar(`SELECT DISTINCT MARKETPLACE m FROM ${P()}_principal.pedido_anymarket WHERE IFNULL(MARKETPLACE, '') <> '' ORDER BY MARKETPLACE LIMIT 100`).catch(() => []))
            .map((x) => x.m);
        res.json(await filtrosTela.montarCatalogo(req, { empresas, marketplaces }));
    } catch (erro) { erroInterno(res, 'filtros', erro, 'Erro ao carregar os filtros.'); }
};

module.exports.detalhe = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os pedidos da AnyMarket', 'consultar');
        const [l] = await consultar(`SELECT ${SELECT_LINHA()}, p.RESUMO resumo, p.MENSAGEM mensagem, o.CLIENTE pedido_cliente, ${dataHora('p.PROXIMA_TENTATIVA')} proxima,
                ${dataHora("IF(o.DATA_PEDIDO > '1900-01-01', o.DATA_PEDIDO, NULL)")} pedido_data
            FROM ${P()}_principal.pedido_anymarket p ${JUNCOES()} WHERE p.ID = :id ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { id: n(req.params.id) });
        if (!l) return res.status(404).json({ message: 'Pedido da AnyMarket não encontrado (ou de empresa não liberada para você).' });
        let resumo = null;
        try { resumo = JSON.parse(l.resumo || 'null'); } catch (e) { resumo = null; }
        const { resumo: _r, mensagem, ...resto } = l;
        res.json({ ...paraTela(resto), pedido_cliente: n(l.pedido_cliente) || null, resumo, mensagem: texto(mensagem), pendencias: String(l.pendencia || '').split(' · ').map(texto).filter(Boolean), avisos_lista: String(l.avisos || '').split(' · ').map(texto).filter(Boolean) });
    } catch (erro) { erroInterno(res, 'detalhe', erro, 'Erro ao consultar o pedido da AnyMarket.'); }
};

// ------------------------------------------------------------------------------------------------ ações

const lerIds = (b) => [...new Set((Array.isArray(b && b.ids) ? b.ids : []).map(n).filter((x) => x > 0))].slice(0, 200);

/** Linhas pedidas; null quando alguma não existe ou é de empresa não liberada. */
async function registrosLiberados(req, ids) {
    const linhas = await consultar(`SELECT p.ID, p.EMPRESA_ID, p.ANYMARKET_ID, p.MARKETPLACE_NUMERO, p.FEED_TOKEN, p.SITUACAO, p.PENDENCIA, p.PEDIDO_ID,
            p.FULFILLMENT, o.SITUACAO AS PEDIDO_SITUACAO
        FROM ${P()}_principal.pedido_anymarket p LEFT JOIN ${P()}_principal.cad_orca o ON o.CODIGO = p.PEDIDO_ID WHERE p.ID IN (:ids) ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { ids });
    return linhas.length === ids.length ? linhas : null;
}

module.exports.reprocessar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'importar de novo pedidos da AnyMarket', 'sincronizar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os pedidos a reprocessar.', erros: ['Escolha os pedidos a reprocessar.'] });
        const linhas = await registrosLiberados(req, ids);
        if (!linhas) return res.status(404).json({ message: 'Algum pedido não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const invalidos = linhas.filter((l) => {
            const t = paraTela({ situacao: l.SITUACAO, pendencia: l.PENDENCIA, fulfillment: l.FULFILLMENT, pedido_situacao: l.PEDIDO_SITUACAO });
            return !t.pode_reprocessar && !t.pode_faturar;
        })
            .map((l) => ({ id: l.ID, numero: l.MARKETPLACE_NUMERO || l.ANYMARKET_ID, motivo: l.SITUACAO === 'CANCELADO' ? 'cancelado' : 'já importado, sem pendência' }));
        if (invalidos.length) {
            return res.status(409).json({ message: `Nenhum pedido foi importado de novo: só os com erro, aguardando, descartados, com pendência ou Full ainda não faturado. Desmarque: ${invalidos.map((i) => `${i.numero} (${i.motivo})`).join(', ')}.`, invalidos });
        }
        const resultados = [];
        for (const empresaId of [...new Set(linhas.map((l) => n(l.EMPRESA_ID)))]) {
            const conf = await configuracao.configuracao(empresaId);
            if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
                return res.status(409).json({ message: `A integração AnyMarket da empresa ${empresaId} está desligada ou é processada pelo MaestriaTech desktop: nada foi importado de novo.` });
            }
            resultados.push(...await pedidos.reprocessar(conf, linhas.filter((l) => n(l.EMPRESA_ID) === empresaId), { req }));
        }
        for (const r of resultados) {
            const antes = linhas.find((l) => l.ID === r.id);
            await auditoria.registrar(req, {
                ...LOG, registroId: r.id, acao: 'A', descricao: `pedido ${antes.MARKETPLACE_NUMERO || r.anymarket_id} da AnyMarket importado de novo`,
                antes: { situacao: pedidos.SITUACOES[antes.SITUACAO], pendencia: antes.PENDENCIA || '', pedido: n(antes.PEDIDO_ID) || '' },
                depois: { situacao: r.resultado, pendencia: r.pendencia || '', pedido: r.pedido_id || '', ...(r.faturamento && r.faturamento.descricao ? { faturamento: r.faturamento.descricao } : {}) },
            });
        }
        const ok = resultados.filter((r) => !['erro', 'pendencia'].includes(r.resultado)).length;
        res.json({ message: `${ok} de ${resultados.length} pedido(s) processado(s) sem pendência.`, resultados });
    } catch (erro) { erroInterno(res, 'reprocessar', erro, 'Erro ao importar de novo os pedidos.'); }
};

module.exports.descartar = async function (req, res) {
    if (!await pode(req, 'descartar')) return semPermissao(res, 'descartar pendências da AnyMarket', 'descartar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os pedidos.', erros: ['Escolha os pedidos.'] });
        const linhas = await registrosLiberados(req, ids);
        if (!linhas) return res.status(404).json({ message: 'Algum pedido não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const invalidos = linhas.filter((l) => !paraTela({ situacao: l.SITUACAO, pendencia: l.PENDENCIA }).pode_descartar)
            .map((l) => ({ id: l.ID, numero: l.MARKETPLACE_NUMERO || l.ANYMARKET_ID, motivo: pedidos.SITUACOES[l.SITUACAO] || l.SITUACAO }));
        if (invalidos.length) {
            return res.status(409).json({ message: `Nada foi descartado: há pedido sem pendência. Desmarque: ${invalidos.map((i) => `${i.numero} (${i.motivo})`).join(', ')}.`, invalidos });
        }
        await db_principal.transaction(async (t) => {
            for (const l of linhas) {
                const naoImportado = l.SITUACAO !== 'IMPORTADO';
                await db_principal.query(`UPDATE ${P()}_principal.pedido_anymarket SET SITUACAO = :situacao, PENDENCIA = NULL, PROXIMA_TENTATIVA = NULL,
                    USUARIO_ID = :usuario, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { replacements: { situacao: naoImportado ? 'DESCARTADO' : 'IMPORTADO', usuario: n(req.userId) || null, id: l.ID }, transaction: t });
            }
        });
        for (const l of linhas) {
            await auditoria.registrar(req, {
                ...LOG, registroId: l.ID, acao: 'A', descricao: `pendência do pedido ${l.MARKETPLACE_NUMERO || l.ANYMARKET_ID} da AnyMarket descartada`,
                antes: { situacao: pedidos.SITUACOES[l.SITUACAO], pendencia: l.PENDENCIA || '' },
                depois: { situacao: pedidos.SITUACOES[l.SITUACAO !== 'IMPORTADO' ? 'DESCARTADO' : 'IMPORTADO'], pendencia: '' },
            });
        }
        res.json({ message: `Pendência de ${linhas.length} pedido(s) descartada.` });
    } catch (erro) { erroInterno(res, 'descartar', erro, 'Erro ao descartar as pendências.'); }
};

module.exports.sincronizar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'sincronizar os pedidos da AnyMarket', 'sincronizar');
    const empresaId = req.params.id;
    try {
        if (!/^\d+$/.test(String(empresaId)) || !(await filiais.liberada(req, Number(empresaId)))) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        if (!conf) return res.status(409).json({ message: 'Configure a integração AnyMarket desta empresa antes de sincronizar.' });
        const r = await pedidos.importar(conf, { req });
        await auditoria.logDesktop(req, '5', `ANYMARKET: PEDIDOS SINCRONIZADOS PELO MaestriaTech (EMPRESA ${empresaId}): ${r.lidos} LIDOS, ${r.importados} IMPORTADOS, ${r.com_erro} COM ERRO`).catch(() => {});
        res.json({ message: `${r.lidos} pedido(s) lido(s): ${r.importados} importado(s), ${r.aprovados} aprovado(s), ${r.cancelados} cancelado(s), ${r.com_erro} com erro, ${r.com_pendencia} com pendência.`, ...r });
    } catch (erro) {
        if (erro instanceof pedidos.ErroImportacao) return res.status(erro.status).json({ message: erro.message });
        if (erro instanceof pedidos.Pendencia) return res.status(409).json({ message: erro.message });
        if (erro instanceof ErroAnyMarket) return res.status(502).json({ message: `Não foi possível ler os pedidos: ${erro.message}.` });
        erroInterno(res, 'sincronizar', erro, 'Erro ao sincronizar os pedidos da AnyMarket.');
    }
};

module.exports.log = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar o log da integração AnyMarket', 'consultar');
        const empresaId = req.params.id;
        if (!/^\d+$/.test(String(empresaId)) || !(await filiais.liberada(req, Number(empresaId)))) return res.status(404).json({ message: NAO_LIBERADA });
        const q = req.query || {};
        const onde = ['EMPRESA_ID = :empresa'];
        if (String(q.erros) === '1') onde.push('(STATUS = 0 OR STATUS >= 400)');
        const repl = { empresa: Number(empresaId) };
        const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${P()}_xlog.log_anymarket WHERE ${onde.join(' AND ')}`, repl);
        const inicio = Math.max(0, n(q.offset));
        const limite = Math.min(200, Math.max(1, n(q.limit) || 25));
        const linhas = await consultar(`SELECT ID id, ${dataHora('DATA')} data, METODO metodo, ROTA rota, STATUS status, DURACAO_MS duracao_ms, TENTATIVA tentativa,
                ORIGEM origem, RESUMO resumo FROM ${P()}_xlog.log_anymarket WHERE ${onde.join(' AND ')} ORDER BY ID DESC LIMIT ${inicio}, ${limite}`, repl);
        res.json({ total: Number(total), data: linhas.map((l) => ({ ...l, id: n(l.id), status: n(l.status), duracao_ms: n(l.duracao_ms), erro: n(l.status) === 0 || n(l.status) >= 400 })) });
    } catch (erro) { erroInterno(res, 'log', erro, 'Erro ao consultar o log da integração AnyMarket.'); }
};

module.exports.consultarPedidos = consultarPedidos;
module.exports.ErroAvancado = ErroAvancado;
module.exports.PERMISSOES = PERMISSOES;
