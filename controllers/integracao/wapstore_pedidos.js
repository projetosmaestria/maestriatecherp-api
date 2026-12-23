const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const configuracao = require('../../services/integracao/wapstore/configuracao');
const pedidos = require('../../services/integracao/wapstore/pedidos');
const filtrosTela = require('./wapstore_filtros');
const ligacoes = require('../../services/integracao/wapstore/ligacoes');
const { ErroAcesso } = require('../../services/integracao/wapstore/acesso');
const { ErroWapstore } = require('../../services/integracao/wapstore/cliente_http');

/*
 * Integração Wapstore — pedidos lidos da loja, acompanhamento e ações. Visibilidade por empresa liberada.
 *
 *   GET  /integracao/wapstore/pedidos                    lista (filtros, avancado, colunas, somente_total)  1014.01 / 315.01
 *   GET  /integracao/wapstore/pedidos/filtros            catálogo do filtro avançado                         —
 *   GET  /integracao/wapstore/pedidos/:id                detalhe: JSON resumido, pendências e pedido do SAX   1014.01 / 315.01
 *   POST /integracao/wapstore/pedidos/reprocessar        { ids } lê de novo na loja e importa                433.36
 *   POST /integracao/wapstore/pedidos/descartar          { ids } descarta a pendência (tudo ou nada)        433.37
 *   POST /integracao/wapstore/pedidos/:id/ligar          { tipo, codigo, posicao } liga o que falta e reprocessa os que esperam  433.36
 *   POST /integracao/wapstore/empresa/:id/situacao_final confere na loja a situação final dos pedidos        433.96
 *   POST /integracao/wapstore/empresa/:id/sincronizar    importa agora os pedidos da empresa                 433.36
 *   GET  /integracao/wapstore/empresa/:id/log            log das chamadas à loja                             1014.01 / 315.01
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
    sincronizar: { codigos: ['433.36'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Pedidos Wapstore (433.36)` },
    final: { codigos: ['433.96'], caminho: `${CAMINHO_433} &gt; Marcar Atualizar Status Pedidos Wapstore (433.96)` },
    descartar: { codigos: ['433.37'], caminho: `${CAMINHO_433} &gt; Marcar Excluir Pendências Wapstore (433.37)` },
};
const LOG = {
    tabela: 'pedido_wapstore', entidade: 'Wapstore: pedido da loja',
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
    console.error(`Erro em wapstore_pedidos.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

// ------------------------------------------------------------------------------------------------ listagem

const ORDEM = {
    id: 'p.ID', data_pedido: 'p.DATA_PEDIDO_LOJA', numero: 'p.NUMERO', cliente: filtrosTela.SQL.CLIENTE, valor_total: 'p.VALOR_TOTAL',
    situacao: 'p.SITUACAO', pedido_id: 'p.PEDIDO_ID', status_loja: 'p.STATUS_LOJA', parceiro_canal: 'p.PARCEIRO_CANAL', canal_venda: 'p.CANAL_VENDA', forma_pagamento: 'p.FORMA_PAGAMENTO', tentativas: 'p.TENTATIVAS',
    total_sax: 'o.TOTAL_GERAL', data_cadastro: 'p.DATA_CADASTRO', empresa: 'p.EMPRESA_ID',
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
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_inicial))) { onde.push('p.DATA_PEDIDO_LOJA >= :di'); repl.di = `${texto(q.data_inicial)} 00:00:00`; }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_final))) { onde.push('p.DATA_PEDIDO_LOJA <= :df'); repl.df = `${texto(q.data_final)} 23:59:59`; }
    const busca = texto(q.busca);
    if (busca) {
        const digitos = busca.replace(/\D/g, '');
        onde.push(`(p.NUMERO LIKE :busca OR p.CLIENTE_NOME LIKE :busca OR c.NOME LIKE :busca OR c.APELIDO LIKE :busca OR p.PENDENCIA LIKE :busca OR p.CANAL_VENDA LIKE :busca OR p.PARCEIRO_CANAL LIKE :busca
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

const SELECT_LINHA = () => `p.ID id, p.EMPRESA_ID empresa, p.NUMERO numero, ${dataHora('p.DATA_PEDIDO_LOJA')} data_pedido,
    ${filtrosTela.SQL.CLIENTE} cliente_nome, p.CLIENTE_DOCUMENTO cliente_documento, p.VALOR_TOTAL valor_total, p.STATUS_LOJA status_loja, p.PARCEIRO_CANAL parceiro_canal,
    p.RETORNO_STATUS retorno, o.WAPSTORE_STATUS_FINAL final_loja,
    p.CANAL_VENDA canal_venda, p.FORMA_PAGAMENTO forma_pagamento, p.SITUACAO situacao, p.PENDENCIA pendencia, p.TENTATIVAS tentativas,
    ${dataHora('p.PROXIMA_TENTATIVA')} proxima_tentativa, p.PEDIDO_ID pedido_id, o.SITUACAO pedido_situacao, o.TOTAL_GERAL pedido_total,
    ${dataHora('p.DATA_CADASTRO')} data_cadastro, ${dataHora('p.DATA_ATUALIZACAO')} data_atualizacao`;

function paraTela(l) {
    const temPendencia = !!texto(l.pendencia);
    return {
        ...l,
        id: n(l.id), empresa: n(l.empresa), numero: texto(l.numero), status_loja: texto(l.status_loja), canal_venda: texto(l.canal_venda), parceiro_canal: texto(l.parceiro_canal), valor_total: l.valor_total === null ? null : Number(l.valor_total),
        tentativas: n(l.tentativas), pedido_id: n(l.pedido_id) || null, pedido_total: l.pedido_total === null || l.pedido_total === undefined ? null : Number(l.pedido_total),
        cliente_nome: texto(l.cliente_nome) || 'Cliente da loja', situacao_nome: pedidos.SITUACOES[l.situacao] || l.situacao,
        pedido_situacao_nome: l.pedido_situacao ? (filtrosTela.SITUACOES_SAX[l.pedido_situacao] || l.pedido_situacao) : '',
        tem_pendencia: temPendencia,
        retorno_nome: { nota: 'Nota enviada', enviado: 'Rastreio enviado', entregue: 'Entrega informada', reversa: 'Postagem reversa enviada' }[l.retorno] || '',
        final_loja: l.final_loja === 'S' ? 'S' : 'N',
        pode_reprocessar: l.situacao !== 'C' && !(l.situacao === 'I' && !temPendencia),
        pode_descartar: ['E', 'P'].includes(l.situacao) || (['I', 'C'].includes(l.situacao) && temPendencia),
    };
}

async function consultarPedidos(req, { todas = false } = {}) {
    const q = req.query || {};
    const { sql, repl } = await montarFiltro(req);
    const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${P()}_principal.pedido_wapstore p ${JUNCOES()} ${sql}`, repl);
    if (String(q.somente_total) === '1') return { total: Number(total) };
    let ordem = 'p.DATA_PEDIDO_LOJA DESC, p.ID DESC';
    try {
        const o = JSON.parse(q.ordem || '[]')[0];
        if (o && ORDEM[o.campo]) ordem = `${ORDEM[o.campo]} ${String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}, p.ID DESC`;
    } catch (e) { /* padrão */ }
    const inicio = Math.max(0, n(q.offset));
    const limite = todas ? 100000 : Math.min(500, Math.max(1, n(q.limit) || 50));
    const linhas = await consultar(`SELECT ${SELECT_LINHA()} FROM ${P()}_principal.pedido_wapstore p ${JUNCOES()} ${sql} ORDER BY ${ordem} LIMIT ${inicio}, ${limite}`, repl);
    return { total: Number(total), data: linhas.map(paraTela) };
}

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os pedidos da Wapstore', 'consultar');
        res.json(await consultarPedidos(req));
    } catch (erro) {
        if (erro instanceof ErroAvancado) return res.status(422).json({ message: erro.message, erros: [erro.message] });
        erroInterno(res, 'listar', erro, 'Erro ao consultar os pedidos da Wapstore.');
    }
};

module.exports.filtros = async function (req, res) {
    try {
        const empresas = await consultar(`SELECT FILIAL codigo, NOME_FANTASIA nome FROM ${P()}_principal.empresas WHERE 1 = 1 ${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`);
        res.json(await filtrosTela.montarCatalogo(req, { empresas }));
    } catch (erro) { erroInterno(res, 'filtros', erro, 'Erro ao carregar os filtros.'); }
};

module.exports.detalhe = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os pedidos da Wapstore', 'consultar');
        const [l] = await consultar(`SELECT ${SELECT_LINHA()}, p.RESUMO resumo, p.MENSAGEM mensagem, o.CLIENTE pedido_cliente,
                ${dataHora("IF(o.DATA_PEDIDO > '1900-01-01', o.DATA_PEDIDO, NULL)")} pedido_data
            FROM ${P()}_principal.pedido_wapstore p ${JUNCOES()} WHERE p.ID = :id ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { id: n(req.params.id) });
        if (!l) return res.status(404).json({ message: 'Pedido da loja não encontrado (ou de empresa não liberada para você).' });
        let resumo = null;
        try { resumo = JSON.parse(l.resumo || 'null'); } catch (e) { resumo = null; }
        const { resumo: _r, mensagem, ...resto } = l;
        const falta = resumo && !n(l.pedido_id) ? await ligacoes.faltando(await configuracao.configuracao(l.empresa), resumo) : { transportadora: false, intermediador: false, vendedor: false, cupom: false, produtos: [] };
        res.json({ ...paraTela(resto), pedido_cliente: n(l.pedido_cliente) || null, resumo, falta, pendencias: String(mensagem || l.pendencia || '').split('\n').map(texto).filter(Boolean) });
    } catch (erro) { erroInterno(res, 'detalhe', erro, 'Erro ao consultar o pedido da loja.'); }
};

// ------------------------------------------------------------------------------------------------ ações

const lerIds = (b) => [...new Set((Array.isArray(b && b.ids) ? b.ids : []).map(n).filter((x) => x > 0))].slice(0, 200);

/** Linhas pedidas; null quando alguma não existe ou é de empresa não liberada. */
async function registrosLiberados(req, ids) {
    const linhas = await consultar(`SELECT p.ID, p.EMPRESA_ID, p.NUMERO, p.SITUACAO, p.PENDENCIA, p.PEDIDO_ID, p.NA_FILA
        FROM ${P()}_principal.pedido_wapstore p WHERE p.ID IN (:ids) ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { ids });
    return linhas.length === ids.length ? linhas : null;
}

async function registrarReprocessados(req, linhas, resultados) {
    for (const r of resultados) {
        const antes = linhas.find((l) => l.ID === r.id);
        await auditoria.registrar(req, {
            ...LOG, registroId: r.id, acao: 'A', descricao: `pedido ${r.numero} da loja reprocessado`,
            antes: { situacao: pedidos.SITUACOES[antes.SITUACAO], pendencia: antes.PENDENCIA || '', pedido: n(antes.PEDIDO_ID) || '' },
            depois: { situacao: r.resultado, pendencia: r.pendencia || '', pedido: r.pedido_id || '' },
        });
    }
}

module.exports.reprocessar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'reprocessar pedidos da Wapstore', 'sincronizar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os pedidos a reprocessar.', erros: ['Escolha os pedidos a reprocessar.'] });
        const linhas = await registrosLiberados(req, ids);
        if (!linhas) return res.status(404).json({ message: 'Algum pedido não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const invalidos = linhas.filter((l) => !paraTela({ situacao: l.SITUACAO, pendencia: l.PENDENCIA }).pode_reprocessar)
            .map((l) => ({ id: l.ID, numero: l.NUMERO, motivo: l.SITUACAO === 'C' ? 'cancelado na loja' : 'já importado, sem pendência' }));
        if (invalidos.length) {
            return res.status(409).json({ message: `Nenhum pedido foi reprocessado: só os com erro, aguardando, descartados ou com pendência. Desmarque: ${invalidos.map((i) => `${i.numero} (${i.motivo})`).join(', ')}.`, invalidos });
        }
        const resultados = [];
        for (const empresaId of [...new Set(linhas.map((l) => n(l.EMPRESA_ID)))]) {
            const conf = await configuracao.configuracao(empresaId);
            if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
                return res.status(409).json({ message: `A integração Wapstore da empresa ${empresaId} está desligada ou é processada pelo MaestriaTech desktop: nada foi reprocessado.` });
            }
            resultados.push(...await pedidos.reprocessar(conf, linhas.filter((l) => n(l.EMPRESA_ID) === empresaId), { req }));
        }
        await registrarReprocessados(req, linhas, resultados);
        const ok = resultados.filter((r) => !['erro', 'pendencia'].includes(r.resultado)).length;
        res.json({ message: `${ok} de ${resultados.length} pedido(s) processado(s) sem pendência.`, resultados });
    } catch (erro) { erroInterno(res, 'reprocessar', erro, 'Erro ao reprocessar os pedidos.'); }
};

const TIPOS_LIGACAO = ['transportadora', 'intermediador', 'vendedor', 'cupom', 'produto'];
/** O que identifica na loja o que falta ligar (para achar os outros pedidos parados pelo mesmo motivo). */
function chaveDaLigacao(tipo, resumo, posicao) {
    const r = resumo || {};
    if (tipo === 'transportadora') return texto(r.envio && r.envio.codigo);
    if (tipo === 'intermediador') return texto(r.canal && (r.canal.nome || r.canal.parceiro)).toLowerCase();
    if (tipo === 'vendedor') return texto(r.vendedor && r.vendedor.seller);
    if (tipo === 'cupom') return texto(r.vendedor && r.vendedor.cupom);
    const i = ligacoes.itensDoResumo(r).flatMap((x) => [x, ...x.filhos]).find((x) => x.posicao === posicao);
    return i ? `${texto(i.produto_loja)}|${texto(i.variacao)}` : '';
}
/** O pedido (resumo) usa a mesma ligação? */
function usaLigacao(tipo, resumo, chave) {
    if (!chave) return false;
    if (tipo !== 'produto') return chaveDaLigacao(tipo, resumo) === chave;
    return ligacoes.itensDoResumo(resumo).flatMap((x) => [x, ...x.filhos]).some((x) => `${texto(x.produto_loja)}|${texto(x.variacao)}` === chave);
}

/**
 * Liga o que falta no pedido (transportadora, intermediador, vendedor, cupom ou produto) e reprocessa, da mesma ligação, os
 * pedidos com erro das empresas liberadas ao usuário (até 20). O cupom vale para a empresa do pedido; as outras, para todas.
 */
module.exports.ligar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'ligar os cadastros dos pedidos da Wapstore', 'sincronizar');
    let gravada = false;
    try {
        const b = req.body || {};
        const tipo = texto(b.tipo).toLowerCase();
        const alvoSax = n(b.codigo);
        const posicao = n(b.posicao);
        const erros = [];
        if (!TIPOS_LIGACAO.includes(tipo)) erros.push(`Tipo inválido: use ${TIPOS_LIGACAO.join(', ')}.`);
        if (!(alvoSax > 0)) erros.push('Escolha o cadastro do MaestriaTech (codigo).');
        if (tipo === 'produto' && !(posicao > 0)) erros.push('Informe a posição do item (posicao).');
        if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
        const campos = 'p.ID, p.EMPRESA_ID, p.NUMERO, p.SITUACAO, p.PENDENCIA, p.PEDIDO_ID, p.NA_FILA, p.RESUMO';
        const liberadas = await filiais.condicao(req, 'p.EMPRESA_ID');
        const [l] = await consultar(`SELECT ${campos} FROM ${P()}_principal.pedido_wapstore p WHERE p.ID = :id ${liberadas}`, { id: n(req.params.id) });
        if (!l) return res.status(404).json({ message: 'Pedido da loja não encontrado (ou de empresa não liberada para você).' });
        if (n(l.PEDIDO_ID)) return res.status(409).json({ message: `Este pedido já está no MaestriaTech (${l.PEDIDO_ID}): faça a mudança nele.` });
        const ler = (x) => { try { return JSON.parse(x.RESUMO || 'null') || {}; } catch (e) { return {}; } };
        const alvo = ler(l);
        const chave = chaveDaLigacao(tipo, alvo, posicao);
        const codigo = await ligacoes.ligar(req, await configuracao.configuracao(l.EMPRESA_ID), alvo, tipo, alvoSax, posicao);
        gravada = true;

        const parados = (await consultar(`SELECT ${campos} FROM ${P()}_principal.pedido_wapstore p
            WHERE p.SITUACAO = 'E' AND IFNULL(p.PEDIDO_ID, 0) = 0 ${liberadas} ORDER BY (p.ID = :id) DESC, p.ID DESC LIMIT 500`, { id: l.ID }))
            .filter((x) => (tipo !== 'cupom' || n(x.EMPRESA_ID) === n(l.EMPRESA_ID)) && usaLigacao(tipo, ler(x), chave)).slice(0, 20);
        const resultados = [];
        for (const empresaId of [...new Set(parados.map((x) => n(x.EMPRESA_ID)))]) {
            const conf = await configuracao.configuracao(empresaId);
            if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') continue;
            resultados.push(...await pedidos.reprocessar(conf, parados.filter((x) => n(x.EMPRESA_ID) === empresaId), { req }));
        }
        await registrarReprocessados(req, parados, resultados);
        const ok = resultados.filter((r) => r.resultado !== 'erro').length;
        const aQuem = { transportadora: 'à transportadora', intermediador: 'ao intermediador', vendedor: 'ao vendedor', cupom: 'ao vendedor', produto: 'ao produto' }[tipo];
        res.json({ message: `"${codigo}" ligado ${aQuem} ${alvoSax}. ${resultados.length ? `${ok} de ${resultados.length} pedido(s) que esperava(m) entrou(aram) no MaestriaTech.` : 'Nenhum pedido foi reprocessado agora.'}`, codigo, resultados });
    } catch (erro) {
        if (erro instanceof ligacoes.ErroLigacao) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
        if (gravada && (erro instanceof ErroWapstore || erro instanceof ErroAcesso)) return res.status(502).json({ message: `A ligação foi gravada, mas não foi possível ler o pedido na loja: ${erro.message}.` });
        erroInterno(res, 'ligar', erro, 'Erro ao gravar a ligação.');
    }
};

/** "Atualizar situação final": confere na loja os pedidos do último mês que ainda não chegaram à situação final. */
module.exports.situacaoFinal = async function (req, res) {
    if (!await pode(req, 'final')) return semPermissao(res, 'atualizar a situação final dos pedidos da Wapstore', 'final');
    const empresaId = req.params.id;
    try {
        if (!/^\d+$/.test(String(empresaId)) || !(await filiais.liberada(req, Number(empresaId)))) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') return res.status(409).json({ message: 'A integração Wapstore desta empresa está desligada ou é processada pelo MaestriaTech desktop.' });
        if (!conf.consultarFinal || !conf.statusFinal) return res.status(409).json({ message: 'Ligue "Acompanhar a situação final" e escolha a situação na tela da integração.' });
        const r = await pedidos.conferirFinal(conf);
        res.json({ message: `${r.consultados} pedido(s) conferido(s): ${r.finalizados} chegou(aram) à situação final${r.erros ? `, ${r.erros} com erro` : ''}.`, ...r });
    } catch (erro) {
        if (erro instanceof ErroWapstore || erro instanceof ErroAcesso) return res.status(502).json({ message: `Não foi possível ler os pedidos: ${erro.message}.` });
        erroInterno(res, 'situacaoFinal', erro, 'Erro ao conferir a situação final dos pedidos.');
    }
};

/** Situação depois de descartar: importado e cancelado só perdem o aviso. */
const descartada = (situacao) => (['I', 'C'].includes(situacao) ? situacao : 'G');

module.exports.descartar = async function (req, res) {
    if (!await pode(req, 'descartar')) return semPermissao(res, 'descartar pendências da Wapstore', 'descartar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os pedidos.', erros: ['Escolha os pedidos.'] });
        const linhas = await registrosLiberados(req, ids);
        if (!linhas) return res.status(404).json({ message: 'Algum pedido não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const invalidos = linhas.filter((l) => !paraTela({ situacao: l.SITUACAO, pendencia: l.PENDENCIA }).pode_descartar)
            .map((l) => ({ id: l.ID, numero: l.NUMERO, motivo: pedidos.SITUACOES[l.SITUACAO] || l.SITUACAO }));
        if (invalidos.length) {
            return res.status(409).json({ message: `Nada foi descartado: há pedido sem pendência. Desmarque: ${invalidos.map((i) => `${i.numero} (${i.motivo})`).join(', ')}.`, invalidos });
        }
        await db_principal.transaction(async (t) => {
            for (const l of linhas) {
                await db_principal.query(`UPDATE ${P()}_principal.pedido_wapstore SET SITUACAO = :situacao, PENDENCIA = NULL, PROXIMA_TENTATIVA = NULL,
                    USUARIO_ID = :usuario, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { replacements: { situacao: descartada(l.SITUACAO), usuario: n(req.userId) || null, id: l.ID }, transaction: t });
            }
        });
        for (const l of linhas) {
            await auditoria.registrar(req, {
                ...LOG, registroId: l.ID, acao: 'A', descricao: `pendência do pedido ${l.NUMERO} da loja descartada`,
                antes: { situacao: pedidos.SITUACOES[l.SITUACAO], pendencia: l.PENDENCIA || '' },
                depois: { situacao: pedidos.SITUACOES[descartada(l.SITUACAO)], pendencia: '' },
            });
        }
        res.json({ message: `Pendência de ${linhas.length} pedido(s) descartada.` });
    } catch (erro) { erroInterno(res, 'descartar', erro, 'Erro ao descartar as pendências.'); }
};

module.exports.sincronizar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'sincronizar os pedidos da Wapstore', 'sincronizar');
    const empresaId = req.params.id;
    try {
        if (!/^\d+$/.test(String(empresaId)) || !(await filiais.liberada(req, Number(empresaId)))) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        if (!conf) return res.status(409).json({ message: 'Configure a integração Wapstore desta empresa antes de sincronizar.' });
        const r = await pedidos.importar(conf, { req });
        await auditoria.logDesktop(req, '5', `WAPSTORE: PEDIDOS SINCRONIZADOS PELO MaestriaTech (EMPRESA ${empresaId}): ${r.lidos} LIDOS, ${r.importados} IMPORTADOS, ${r.com_erro} COM ERRO`).catch(() => {});
        res.json({ message: `${r.lidos} pedido(s) lido(s): ${r.importados} importado(s), ${r.aprovados} aprovado(s), ${r.cancelados || 0} cancelado(s), ${r.com_erro} com erro, ${r.com_pendencia} com pendência.`, ...r });
    } catch (erro) {
        if (erro instanceof pedidos.ErroImportacao) return res.status(erro.status).json({ message: erro.message });
        if (erro instanceof pedidos.Pendencia) return res.status(409).json({ message: erro.message });
        if (erro instanceof ErroWapstore || erro instanceof ErroAcesso) return res.status(502).json({ message: `Não foi possível ler os pedidos: ${erro.message}.` });
        erroInterno(res, 'sincronizar', erro, 'Erro ao sincronizar os pedidos da Wapstore.');
    }
};

module.exports.log = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar o log da integração Wapstore', 'consultar');
        const empresaId = req.params.id;
        if (!/^\d+$/.test(String(empresaId)) || !(await filiais.liberada(req, Number(empresaId)))) return res.status(404).json({ message: NAO_LIBERADA });
        const q = req.query || {};
        const onde = ['EMPRESA_ID = :empresa'];
        if (String(q.erros) === '1') onde.push('(STATUS = 0 OR STATUS >= 400)');
        const repl = { empresa: Number(empresaId) };
        const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${P()}_xlog.log_wapstore WHERE ${onde.join(' AND ')}`, repl);
        const inicio = Math.max(0, n(q.offset));
        const limite = Math.min(200, Math.max(1, n(q.limit) || 25));
        const linhas = await consultar(`SELECT ID id, ${dataHora('DATA')} data, METODO metodo, ROTA rota, STATUS status, DURACAO_MS duracao_ms, TENTATIVA tentativa,
                ORIGEM origem, RESUMO resumo FROM ${P()}_xlog.log_wapstore WHERE ${onde.join(' AND ')} ORDER BY ID DESC LIMIT ${inicio}, ${limite}`, repl);
        res.json({ total: Number(total), data: linhas.map((l) => ({ ...l, id: n(l.id), status: n(l.status), duracao_ms: n(l.duracao_ms), erro: n(l.status) === 0 || n(l.status) >= 400 })) });
    } catch (erro) { erroInterno(res, 'log', erro, 'Erro ao consultar o log da integração Wapstore.'); }
};

module.exports.consultarPedidos = consultarPedidos;
module.exports.ErroAvancado = ErroAvancado;
module.exports.PERMISSOES = PERMISSOES;
