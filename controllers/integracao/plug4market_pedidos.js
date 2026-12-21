const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const configuracao = require('../../services/integracao/plug4market/configuracao');
const pedidos = require('../../services/integracao/plug4market/pedidos');
const filtrosTela = require('./plug4market_filtros');
const { ErroPlug4Market } = require('../../services/integracao/plug4market/cliente_http');

/*
 * Xkey Marketplace (Plug4Market) — pedidos lidos do marketplace (etapa 4), acompanhamento e ações. Visibilidade por
 * empresa liberada (filiais.condicao). Levantamento: docs/xkey_marketplace/README.md.
 *
 *   GET  /integracao/plug4market/pedidos                      lista (filtros, avancado, somente_total)          1014.01
 *   GET  /integracao/plug4market/pedidos/filtros              catálogo do filtro avançado                        —
 *   GET  /integracao/plug4market/pedidos/:id                  detalhe: resumo, pendências e pedido do SAX         1014.01
 *   POST /integracao/plug4market/pedidos/reprocessar          { ids } lê de novo no marketplace e importa         433.75
 *   POST /integracao/plug4market/pedidos/descartar            { ids } descarta a pendência (tudo ou nada)        433.76
 *   POST /integracao/plug4market/empresa/:id/pedidos/sincronizar  importa agora os pedidos da empresa            433.75
 * Permissões do desktop (433 - Integrações SAX): .74 Sincronizar Dados Plug4Market (fila), .75 Sincronizar Pedidos
 * Plug4Market, .76 Excluir Pendências Plug4Market — sem código novo.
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
    consultar: { codigos: ['1014.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    sincronizar: { codigos: ['433.75'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Pedidos Plug4Market (433.75)` },
    descartar: { codigos: ['433.76'], caminho: `${CAMINHO_433} &gt; Marcar Excluir Pendências Plug4Market (433.76)` },
};
const LOG = {
    tabela: 'pedido_plug4market', entidade: 'MaestriaTech Marketplace: pedido',
    rotulos: { situacao: 'Situação da importação', pendencia: 'Pendência', pedido: 'Pedido no MaestriaTech' },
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
    console.error(`Erro em plug4market_pedidos.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

// ------------------------------------------------------------------------------------------------ listagem

const ORDEM = {
    id: 'p.ID', data_pedido: 'p.DATA_PEDIDO_PLUG4MARKET', numero: 'p.NUMERO_PEDIDO', cliente: filtrosTela.SQL.CLIENTE, valor_total: 'p.VALOR_TOTAL',
    situacao: 'p.SITUACAO', pedido_id: 'p.PEDIDO_ID', status_marketplace: 'p.STATUS_PLUG4MARKET', canal: 'p.CANAL_NOME', pedido_canal: 'p.PEDIDO_CANAL',
    tentativas: 'p.TENTATIVAS', total_sax: 'o.TOTAL_GERAL', data_cadastro: 'p.DATA_CADASTRO', empresa: 'p.EMPRESA_ID',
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
    if (n(q.empresa)) { onde.push('p.EMPRESA_ID = :empresa'); repl.empresa = n(q.empresa); }
    if (n(q.canal)) { onde.push('p.CANAL_VENDA_ID = :canal'); repl.canal = n(q.canal); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_inicial))) { onde.push('p.DATA_PEDIDO_PLUG4MARKET >= :di'); repl.di = `${texto(q.data_inicial)} 00:00:00`; }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_final))) { onde.push('p.DATA_PEDIDO_PLUG4MARKET <= :df'); repl.df = `${texto(q.data_final)} 23:59:59`; }
    const busca = texto(q.busca);
    if (busca) {
        const digitos = busca.replace(/\D/g, '');
        onde.push(`(p.NUMERO_PEDIDO LIKE :busca OR p.PEDIDO_CANAL LIKE :busca OR p.CLIENTE_NOME LIKE :busca OR c.NOME LIKE :busca OR c.APELIDO LIKE :busca OR p.PENDENCIA LIKE :busca
            OR CAST(p.PEDIDO_ID AS CHAR) = :exato ${digitos.length >= 5 ? "OR REPLACE(REPLACE(REPLACE(p.CLIENTE_DOCUMENTO, '.', ''), '-', ''), '/', '') LIKE :doc" : ''})`);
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

const SELECT_LINHA = () => `p.ID id, p.EMPRESA_ID empresa, p.PLUG4MARKET_ID plug4market_id, p.NUMERO_PEDIDO numero, ${dataHora('p.DATA_PEDIDO_PLUG4MARKET')} data_pedido,
    ${filtrosTela.SQL.CLIENTE} cliente_nome, p.CLIENTE_DOCUMENTO cliente_documento, p.VALOR_TOTAL valor_total, p.STATUS_PLUG4MARKET status_marketplace,
    p.CANAL_VENDA_ID canal, p.CANAL_NOME canal_nome, p.PEDIDO_CANAL pedido_canal, p.SITUACAO situacao, p.PENDENCIA pendencia, p.TENTATIVAS tentativas,
    IF(p.RETORNO_CONFIRMADO IS NULL, 'N', 'S') confirmado, IF(IFNULL(p.RETORNO_NOTA_ID, 0) > 0, 'S', 'N') nota_avisada, p.RETORNO_RASTREIO rastreio_avisado,
    ${dataHora('p.PROXIMA_TENTATIVA')} proxima_tentativa, p.PEDIDO_ID pedido_id, o.SITUACAO pedido_situacao, o.TOTAL_GERAL pedido_total, o.CLIENTE pedido_cliente,
    ${dataHora('p.DATA_CADASTRO')} data_cadastro, ${dataHora('p.DATA_ATUALIZACAO')} data_atualizacao`;

function paraTela(l) {
    const temPendencia = !!texto(l.pendencia);
    return {
        ...l,
        id: n(l.id), empresa: n(l.empresa), canal: n(l.canal) || null, canal_nome: texto(l.canal_nome) || (l.canal ? `Canal ${l.canal}` : ''),
        status_marketplace_nome: pedidos.SITUACOES_MARKETPLACE[l.status_marketplace] || l.status_marketplace || '', valor_total: l.valor_total === null ? null : Number(l.valor_total),
        tentativas: n(l.tentativas), pedido_id: n(l.pedido_id) || null, pedido_total: l.pedido_total === null || l.pedido_total === undefined ? null : Number(l.pedido_total), pedido_cliente: n(l.pedido_cliente) || null,
        cliente_nome: texto(l.cliente_nome) || 'Cliente do marketplace', situacao_nome: pedidos.SITUACOES[l.situacao] || l.situacao,
        pedido_situacao_nome: l.pedido_situacao ? (filtrosTela.SITUACOES_SAX[l.pedido_situacao] || l.pedido_situacao) : '',
        tem_pendencia: temPendencia,
        pode_reprocessar: !(l.situacao === 'C' || (l.situacao === 'I' && !temPendencia)),
        pode_descartar: ['E', 'P'].includes(l.situacao) || (l.situacao === 'I' && temPendencia),
    };
}

async function consultarPedidos(req, { todas = false } = {}) {
    const q = req.query || {};
    const { sql, repl } = await montarFiltro(req);
    const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${P()}_principal.pedido_plug4market p ${JUNCOES()} ${sql}`, repl);
    if (String(q.somente_total) === '1') return { total: Number(total) };
    let ordem = 'p.DATA_PEDIDO_PLUG4MARKET DESC, p.ID DESC';
    try {
        const o = JSON.parse(q.ordem || '[]')[0];
        if (o && ORDEM[o.campo]) ordem = `${ORDEM[o.campo]} ${String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}, p.ID DESC`;
    } catch (e) { /* padrão */ }
    const inicio = Math.max(0, n(q.offset));
    const limite = todas ? 100000 : Math.min(500, Math.max(1, n(q.limit) || 50));
    const linhas = await consultar(`SELECT ${SELECT_LINHA()} FROM ${P()}_principal.pedido_plug4market p ${JUNCOES()} ${sql} ORDER BY ${ordem} LIMIT ${inicio}, ${limite}`, repl);
    return { total: Number(total), data: linhas.map(paraTela) };
}

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os pedidos do MaestriaTech Marketplace', 'consultar');
        res.json(await consultarPedidos(req));
    } catch (erro) {
        if (erro instanceof ErroAvancado) return res.status(422).json({ message: erro.message, erros: [erro.message] });
        erroInterno(res, 'listar', erro, 'Erro ao consultar os pedidos do MaestriaTech Marketplace.');
    }
};

module.exports.filtros = async function (req, res) {
    try {
        const empresas = await consultar(`SELECT FILIAL codigo, NOME_FANTASIA nome FROM ${P()}_principal.empresas WHERE 1 = 1 ${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`);
        const canais = await consultar(`SELECT CANAL_VENDA_ID codigo, TRIM(DESCRICAO) nome FROM ${P()}_principal.canais_vendas_plug4market ORDER BY CANAL_VENDA_ID`).catch(() => []);
        res.json(await filtrosTela.montarCatalogo(req, { empresas, canais }));
    } catch (erro) { erroInterno(res, 'filtros', erro, 'Erro ao carregar os filtros.'); }
};

module.exports.detalhe = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os pedidos do MaestriaTech Marketplace', 'consultar');
        const [l] = await consultar(`SELECT ${SELECT_LINHA()}, p.RESUMO resumo, p.MENSAGEM mensagem,
                ${dataHora("IF(o.DATA_PEDIDO > '1900-01-01', o.DATA_PEDIDO, NULL)")} pedido_data
            FROM ${P()}_principal.pedido_plug4market p ${JUNCOES()} WHERE p.ID = :id ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { id: n(req.params.id) });
        if (!l) return res.status(404).json({ message: 'Pedido do marketplace não encontrado (ou de empresa não liberada para você).' });
        let resumo = null;
        try { resumo = JSON.parse(l.resumo || 'null'); } catch (e) { resumo = null; }
        const { resumo: _r, mensagem, ...resto } = l;
        res.json({ ...paraTela(resto), pedido_cliente: n(l.pedido_cliente) || null, resumo, pendencias: String(mensagem || l.pendencia || '').split('\n').map(texto).filter(Boolean) });
    } catch (erro) { erroInterno(res, 'detalhe', erro, 'Erro ao consultar o pedido do marketplace.'); }
};

// ------------------------------------------------------------------------------------------------ ações

const lerIds = (b) => [...new Set((Array.isArray(b && b.ids) ? b.ids : []).map(n).filter((x) => x > 0))].slice(0, 200);

/** Linhas pedidas; null quando alguma não existe ou é de empresa não liberada. */
async function registrosLiberados(req, ids) {
    const linhas = await consultar(`SELECT p.ID, p.EMPRESA_ID, p.PLUG4MARKET_ID, p.NUMERO_PEDIDO, p.SITUACAO, p.PENDENCIA, p.PEDIDO_ID
        FROM ${P()}_principal.pedido_plug4market p WHERE p.ID IN (:ids) ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { ids });
    return linhas.length === ids.length ? linhas : null;
}

module.exports.reprocessar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'reprocessar pedidos do MaestriaTech Marketplace', 'sincronizar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os pedidos a reprocessar.', erros: ['Escolha os pedidos a reprocessar.'] });
        const linhas = await registrosLiberados(req, ids);
        if (!linhas) return res.status(404).json({ message: 'Algum pedido não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const invalidos = linhas.filter((l) => !paraTela({ situacao: l.SITUACAO, pendencia: l.PENDENCIA }).pode_reprocessar)
            .map((l) => ({ id: l.ID, numero: l.NUMERO_PEDIDO, motivo: l.SITUACAO === 'C' ? 'cancelado' : 'já importado, sem pendência' }));
        if (invalidos.length) {
            return res.status(409).json({ message: `Nenhum pedido foi reprocessado: só os com erro, aguardando, descartados ou com pendência. Desmarque: ${invalidos.map((i) => `${i.numero} (${i.motivo})`).join(', ')}.`, invalidos });
        }
        const resultados = [];
        for (const empresaId of [...new Set(linhas.map((l) => n(l.EMPRESA_ID)))]) {
            const conf = await configuracao.configuracao(empresaId);
            if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
                return res.status(409).json({ message: `A integração MaestriaTech Marketplace da empresa ${empresaId} está desligada ou é processada pelo MaestriaTech desktop: nada foi reprocessado.` });
            }
            resultados.push(...await pedidos.reprocessar(conf, linhas.filter((l) => n(l.EMPRESA_ID) === empresaId), { req }));
        }
        for (const r of resultados) {
            const antes = linhas.find((l) => l.ID === r.id);
            await auditoria.registrar(req, {
                ...LOG, registroId: r.id, acao: 'A', descricao: `pedido ${r.numero} do marketplace reprocessado`,
                antes: { situacao: pedidos.SITUACOES[antes.SITUACAO], pendencia: antes.PENDENCIA || '', pedido: n(antes.PEDIDO_ID) || '' },
                depois: { situacao: r.resultado, pendencia: r.pendencia || '', pedido: r.pedido_id || '' },
            });
        }
        const ok = resultados.filter((r) => !['erro', 'pendencia'].includes(r.resultado) && !r.pendencia).length;
        res.json({ message: `${ok} de ${resultados.length} pedido(s) processado(s) sem pendência.`, resultados });
    } catch (erro) { erroInterno(res, 'reprocessar', erro, 'Erro ao reprocessar os pedidos.'); }
};

module.exports.descartar = async function (req, res) {
    if (!await pode(req, 'descartar')) return semPermissao(res, 'descartar pendências do MaestriaTech Marketplace', 'descartar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os pedidos.', erros: ['Escolha os pedidos.'] });
        const linhas = await registrosLiberados(req, ids);
        if (!linhas) return res.status(404).json({ message: 'Algum pedido não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const invalidos = linhas.filter((l) => !paraTela({ situacao: l.SITUACAO, pendencia: l.PENDENCIA }).pode_descartar)
            .map((l) => ({ id: l.ID, numero: l.NUMERO_PEDIDO, motivo: pedidos.SITUACOES[l.SITUACAO] || l.SITUACAO }));
        if (invalidos.length) {
            return res.status(409).json({ message: `Nada foi descartado: há pedido sem pendência. Desmarque: ${invalidos.map((i) => `${i.numero} (${i.motivo})`).join(', ')}.`, invalidos });
        }
        await db_principal.transaction(async (t) => {
            for (const l of linhas) {
                const naoImportado = l.SITUACAO !== 'I';
                await db_principal.query(`UPDATE ${P()}_principal.pedido_plug4market SET SITUACAO = :situacao, PENDENCIA = NULL, PROXIMA_TENTATIVA = NULL,
                    USUARIO_ID = :usuario, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { replacements: { situacao: naoImportado ? 'G' : 'I', usuario: n(req.userId) || null, id: l.ID }, transaction: t });
            }
        });
        for (const l of linhas) {
            await auditoria.registrar(req, {
                ...LOG, registroId: l.ID, acao: 'A', descricao: `pendência do pedido ${l.NUMERO_PEDIDO} do marketplace descartada`,
                antes: { situacao: pedidos.SITUACOES[l.SITUACAO], pendencia: l.PENDENCIA || '' },
                depois: { situacao: pedidos.SITUACOES[l.SITUACAO !== 'I' ? 'G' : 'I'], pendencia: '' },
            });
        }
        res.json({ message: `Pendência de ${linhas.length} pedido(s) descartada.` });
    } catch (erro) { erroInterno(res, 'descartar', erro, 'Erro ao descartar as pendências.'); }
};

module.exports.sincronizar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'sincronizar os pedidos do MaestriaTech Marketplace', 'sincronizar');
    const empresaId = req.params.id;
    try {
        if (!/^\d+$/.test(String(empresaId)) || !(await filiais.liberada(req, Number(empresaId)))) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        if (!conf) return res.status(409).json({ message: 'Configure a integração MaestriaTech Marketplace desta empresa antes de sincronizar.' });
        const r = await pedidos.importar(conf, { req });
        await auditoria.logDesktop(req, '5', `MaestriaTech Marketplace: PEDIDOS SINCRONIZADOS PELO MaestriaTech (EMPRESA ${empresaId}): ${r.lidos} LIDOS, ${r.importados} IMPORTADOS, ${r.com_erro} COM ERRO`).catch(() => {});
        res.json({ message: `${r.lidos} pedido(s) lido(s): ${r.importados} importado(s), ${r.aprovados} aprovado(s), ${r.faturados} faturado(s), ${r.cancelados} cancelado(s), ${r.ja_importados} já importado(s) antes, ${r.repetidos} repetido(s), ${r.com_erro} com erro, ${r.com_pendencia} com pendência.`, ...r });
    } catch (erro) {
        if (erro instanceof pedidos.ErroImportacao) return res.status(erro.status).json({ message: erro.message });
        if (erro instanceof pedidos.Pendencia) return res.status(409).json({ message: erro.message });
        if (erro instanceof ErroPlug4Market) return res.status(502).json({ message: `Não foi possível ler os pedidos: ${erro.message}.` });
        erroInterno(res, 'sincronizar', erro, 'Erro ao sincronizar os pedidos do MaestriaTech Marketplace.');
    }
};

module.exports.consultarPedidos = consultarPedidos;
module.exports.ErroAvancado = ErroAvancado;
module.exports.PERMISSOES = PERMISSOES;
