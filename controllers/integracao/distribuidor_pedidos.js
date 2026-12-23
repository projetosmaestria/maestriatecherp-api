const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const configuracao = require('../../services/integracao/distribuidor/configuracao');
const pedidos = require('../../services/integracao/distribuidor/pedidos');
const conversao = require('../../services/integracao/distribuidor/conversao');
const filtrosTela = require('./distribuidor_filtros');
const { ErroDistribuidor } = require('../../services/integracao/distribuidor/cliente_http');

/*
 * Integração API Distribuidor — pedidos lidos do distribuidor, acompanhamento e ações. Visibilidade por empresa liberada.
 *
 *   GET  /integracao/distribuidor/pedidos                    lista (filtros, avancado, somente_total)            1069.01
 *   GET  /integracao/distribuidor/pedidos/filtros            catálogo do filtro avançado                         —
 *   GET  /integracao/distribuidor/pedidos/:id                detalhe: resumo, avisos e o pedido do SAX           1069.01
 *   POST /integracao/distribuidor/pedidos/reprocessar        { ids } tenta importar de novo                      1069.02
 *   POST /integracao/distribuidor/pedidos/:id/atualizar      regrava o orçamento com os dados do distribuidor    1069.02
 *   POST /integracao/distribuidor/pedidos/descartar          { ids } descarta a pendência (tudo ou nada)         1069.04
 *   POST /integracao/distribuidor/empresa/:id/sincronizar    importa agora os pedidos da empresa                 1069.02
 *   GET  /integracao/distribuidor/empresa/:id/log            log das chamadas                                    1069.01 / 1014.01 / 315.01
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db_principal.query(sql, { replacements });
const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const dataHora = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s')`;

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 1069 - API Distribuidor';
const PERMISSOES = {
    consultar: { codigos: ['1069.01'], caminho: `${CAMINHO} &gt; Marcar Consultar pedidos (1069.01)` },
    log: { codigos: ['1069.01', '1014.01', '315.01'], caminho: `${CAMINHO} &gt; Marcar Consultar pedidos (1069.01)` },
    sincronizar: { codigos: ['1069.02'], caminho: `${CAMINHO} &gt; Marcar Sincronizar pedidos (1069.02)` },
    descartar: { codigos: ['1069.04'], caminho: `${CAMINHO} &gt; Marcar Excluir pendências (1069.04)` },
};
const LOG = {
    tabela: 'pedido_distribuidor', entidade: 'API Distribuidor: pedido do distribuidor',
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
    console.error(`Erro em distribuidor_pedidos.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

// ------------------------------------------------------------------------------------------------ listagem

const ORDEM = {
    id: 'p.ID', data_pedido: 'p.DATA_PEDIDO_DISTRIBUIDOR', numero: 'CAST(p.NUMERO AS UNSIGNED)', cliente: filtrosTela.SQL.CLIENTE, valor_total: 'p.VALOR_TOTAL',
    situacao: 'p.SITUACAO', pedido_id: 'p.PEDIDO_ID', status: 'p.STATUS_DISTRIBUIDOR', cancelado: 'p.CANCELADO', integrador: 'p.INTEGRADOR_NOME', vendedor_email: 'p.VENDEDOR_EMAIL',
    forma_pagamento: 'p.FORMA_PAGAMENTO', tentativas: 'p.TENTATIVAS',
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
    if (String(q.com_pendencia) === '1') onde.push(`(IFNULL(p.PENDENCIA, '') <> '' OR ${filtrosTela.SQL.ALTERADO} = 'S')`);
    if (n(q.empresa)) { onde.push('p.EMPRESA_ID = :empresa'); repl.empresa = n(q.empresa); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_inicial))) { onde.push('p.DATA_PEDIDO_DISTRIBUIDOR >= :di'); repl.di = `${texto(q.data_inicial)} 00:00:00`; }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_final))) { onde.push('p.DATA_PEDIDO_DISTRIBUIDOR <= :df'); repl.df = `${texto(q.data_final)} 23:59:59`; }
    const busca = texto(q.busca);
    if (busca) {
        const digitos = busca.replace(/\D/g, '');
        onde.push(`(p.NUMERO LIKE :busca OR p.CLIENTE_NOME LIKE :busca OR c.NOME LIKE :busca OR c.APELIDO LIKE :busca OR p.PENDENCIA LIKE :busca OR p.INTEGRADOR_NOME LIKE :busca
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

const SELECT_LINHA = () => `p.ID id, p.EMPRESA_ID empresa, p.NUMERO numero, ${dataHora('p.DATA_PEDIDO_DISTRIBUIDOR')} data_pedido,
    ${filtrosTela.SQL.CLIENTE} cliente_nome, p.CLIENTE_DOCUMENTO cliente_documento, p.VALOR_TOTAL valor_total, p.STATUS_DISTRIBUIDOR status, p.CANCELADO cancelado,
    p.INTEGRADOR_NOME integrador_nome, p.INTEGRADOR_DOCUMENTO integrador_documento, p.VENDEDOR_EMAIL vendedor_email, p.FORMA_PAGAMENTO forma_pagamento, ${filtrosTela.SQL.ALTERADO} alterado, p.SITUACAO situacao, p.PENDENCIA pendencia, p.TENTATIVAS tentativas,
    ${dataHora('p.PROXIMA_TENTATIVA')} proxima_tentativa, p.PEDIDO_ID pedido_id, o.SITUACAO pedido_situacao, o.TOTAL_GERAL pedido_total,
    ${dataHora('p.DATA_CADASTRO')} data_cadastro, ${dataHora('p.DATA_ATUALIZACAO')} data_atualizacao`;

function paraTela(l) {
    const temPendencia = !!texto(l.pendencia);
    return {
        ...l,
        id: n(l.id), empresa: n(l.empresa), numero: texto(l.numero), status: texto(l.status), integrador_nome: texto(l.integrador_nome), vendedor_email: texto(l.vendedor_email), forma_pagamento: n(l.forma_pagamento) || null, valor_total: l.valor_total === null ? null : Number(l.valor_total),
        tentativas: n(l.tentativas), pedido_id: n(l.pedido_id) || null, pedido_total: l.pedido_total === null || l.pedido_total === undefined ? null : Number(l.pedido_total),
        cliente_nome: texto(l.cliente_nome) || 'Cliente do distribuidor', situacao_nome: l.situacao === 'P' && l.cancelado === 'S' ? 'Não importado' : pedidos.SITUACOES[l.situacao] || l.situacao,
        pedido_situacao_nome: l.pedido_situacao ? (filtrosTela.SITUACOES_SAX[l.pedido_situacao] || l.pedido_situacao) : '',
        tem_pendencia: temPendencia,
        pode_reprocessar: l.situacao !== 'I' && l.cancelado !== 'S',
        pode_atualizar: l.situacao === 'I' && l.pedido_situacao === 'EA',
        pode_descartar: ['E', 'P'].includes(l.situacao) || (l.situacao === 'I' && (temPendencia || l.alterado === 'S')),
    };
}

async function consultarPedidos(req, { todas = false } = {}) {
    const q = req.query || {};
    const { sql, repl } = await montarFiltro(req);
    const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${P()}_principal.pedido_distribuidor p ${JUNCOES()} ${sql}`, repl);
    if (String(q.somente_total) === '1') return { total: Number(total) };
    let ordem = 'p.DATA_PEDIDO_DISTRIBUIDOR DESC, p.ID DESC';
    try {
        const o = JSON.parse(q.ordem || '[]')[0];
        if (o && ORDEM[o.campo]) ordem = `${ORDEM[o.campo]} ${String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}, p.ID DESC`;
    } catch (e) { /* padrão */ }
    const inicio = Math.max(0, n(q.offset));
    const limite = todas ? 100000 : Math.min(500, Math.max(1, n(q.limit) || 50));
    const linhas = await consultar(`SELECT ${SELECT_LINHA()} FROM ${P()}_principal.pedido_distribuidor p ${JUNCOES()} ${sql} ORDER BY ${ordem} LIMIT ${inicio}, ${limite}`, repl);
    return { total: Number(total), data: linhas.map(paraTela) };
}

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os pedidos da API Distribuidor', 'consultar');
        res.json(await consultarPedidos(req));
    } catch (erro) {
        if (erro instanceof ErroAvancado) return res.status(422).json({ message: erro.message, erros: [erro.message] });
        erroInterno(res, 'listar', erro, 'Erro ao consultar os pedidos da API Distribuidor.');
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
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os pedidos da API Distribuidor', 'consultar');
        const [l] = await consultar(`SELECT ${SELECT_LINHA()}, p.DADOS dados, p.MENSAGEM mensagem, p.VERSAO_PEDIDO versao, o.CLIENTE pedido_cliente, o.ID_PROJETO projeto_id, TRIM(j.DESCRICAO) projeto_nome,
                ${dataHora("IF(o.DATA_PEDIDO > '1900-01-01', o.DATA_PEDIDO, NULL)")} pedido_data
            FROM ${P()}_principal.pedido_distribuidor p ${JUNCOES()} LEFT JOIN ${P()}_publico.projeto j ON j.ID_PROJETO = o.ID_PROJETO
            WHERE p.ID = :id ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { id: n(req.params.id) });
        if (!l) return res.status(404).json({ message: 'Pedido do distribuidor não encontrado (ou de empresa não liberada para você).' });
        let resumo = null;
        try { resumo = conversao.resumo(JSON.parse(l.dados), (await configuracao.configuracao(l.empresa)) || {}); } catch (e) { resumo = null; }
        const { dados: _d, mensagem, versao, ...resto } = l;
        const atual = n(l.pedido_id) && versao ? await require('../../services/vendas/pedido_versao').calcular(n(l.pedido_id)).catch(() => null) : null;
        res.json({
            ...paraTela(resto), pedido_cliente: n(l.pedido_cliente) || null, projeto_id: n(l.projeto_id) || null, resumo,
            alterado_no_sax: !!(atual && atual.versao && String(atual.versao).slice(0, 40) !== versao),
            pendencias: texto(l.pendencia) ? String(mensagem || l.pendencia).split('\n').map(texto).filter(Boolean) : [], mensagem: texto(l.pendencia) ? '' : texto(mensagem),
        });
    } catch (erro) { erroInterno(res, 'detalhe', erro, 'Erro ao consultar o pedido do distribuidor.'); }
};

// ------------------------------------------------------------------------------------------------ ações

const lerIds = (b) => [...new Set((Array.isArray(b && b.ids) ? b.ids : []).map(n).filter((x) => x > 0))].slice(0, 200);

/** Linhas pedidas; null quando alguma não existe ou é de empresa não liberada. */
async function registrosLiberados(req, ids) {
    const linhas = await consultar(`SELECT p.ID, p.EMPRESA_ID, p.NUMERO, p.SITUACAO, p.CANCELADO, p.PENDENCIA, p.PEDIDO_ID, ${filtrosTela.SQL.ALTERADO} AS ALTERADO
        FROM ${P()}_principal.pedido_distribuidor p WHERE p.ID IN (:ids) ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { ids });
    return linhas.length === ids.length ? linhas : null;
}

async function registrarReprocessados(req, linhas, resultados) {
    for (const r of resultados) {
        const antes = linhas.find((l) => l.ID === r.id);
        await auditoria.registrar(req, {
            ...LOG, registroId: r.id, acao: 'A', descricao: `pedido ${r.numero} do distribuidor reprocessado`,
            antes: { situacao: pedidos.SITUACOES[antes.SITUACAO], pendencia: antes.PENDENCIA || '', pedido: n(antes.PEDIDO_ID) || '' },
            depois: { situacao: r.resultado, pendencia: r.pendencia || '', pedido: r.pedido_id || '' },
        });
    }
}

module.exports.reprocessar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'reprocessar pedidos da API Distribuidor', 'sincronizar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os pedidos a reprocessar.', erros: ['Escolha os pedidos a reprocessar.'] });
        const linhas = await registrosLiberados(req, ids);
        if (!linhas) return res.status(404).json({ message: 'Algum pedido não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const invalidos = linhas.filter((l) => !paraTela({ situacao: l.SITUACAO, cancelado: l.CANCELADO, pendencia: l.PENDENCIA, alterado: l.ALTERADO }).pode_reprocessar)
            .map((l) => ({ id: l.ID, numero: l.NUMERO, motivo: l.SITUACAO === 'I' ? 'já está no MaestriaTech' : 'cancelado no distribuidor' }));
        if (invalidos.length) {
            return res.status(409).json({ message: `Nenhum pedido foi reprocessado: só os com erro, aguardando ou descartados. Desmarque: ${invalidos.map((i) => `${i.numero} (${i.motivo})`).join(', ')}.`, invalidos });
        }
        const resultados = [];
        for (const empresaId of [...new Set(linhas.map((l) => n(l.EMPRESA_ID)))]) {
            const conf = await configuracao.configuracao(empresaId);
            if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
                return res.status(409).json({ message: `A integração API Distribuidor da empresa ${empresaId} está desligada ou é processada pelo MaestriaTech desktop: nada foi reprocessado.` });
            }
            resultados.push(...await pedidos.reprocessar(conf, linhas.filter((l) => n(l.EMPRESA_ID) === empresaId), { req }));
        }
        await registrarReprocessados(req, linhas, resultados);
        const ok = resultados.filter((r) => !['erro', 'pendencia'].includes(r.resultado)).length;
        res.json({ message: `${ok} de ${resultados.length} pedido(s) processado(s) sem pendência.`, resultados });
    } catch (erro) { erroInterno(res, 'reprocessar', erro, 'Erro ao reprocessar os pedidos.'); }
};

/** Regrava o orçamento em aberto com o último conteúdo lido do distribuidor (o que foi mudado no SAX se perde). */
module.exports.atualizar = async function (req, res) {
    try {
        if (!await pode(req, 'sincronizar')) return semPermissao(res, 'atualizar o orçamento com os dados do distribuidor', 'sincronizar');
        const linhas = n(req.params.id) ? await registrosLiberados(req, [n(req.params.id)]) : null;
        if (!linhas) return res.status(404).json({ message: 'Pedido do distribuidor não encontrado (ou de empresa não liberada para você).' });
        const conf = await configuracao.configuracao(linhas[0].EMPRESA_ID);
        if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') return res.status(409).json({ message: `A integração API Distribuidor da empresa ${linhas[0].EMPRESA_ID} está desligada ou é processada pelo MaestriaTech desktop: nada foi atualizado.` });
        const r = await pedidos.atualizar(conf, linhas[0], { req });
        res.json({ message: `Orçamento ${r.pedido_id} atualizado com os dados do distribuidor${r.pendencia ? `. Confira: ${r.pendencia}` : '.'}`, ...r });
    } catch (erro) {
        if (erro instanceof pedidos.ErroImportacao) return res.status(erro.status).json({ message: erro.message });
        erroInterno(res, 'atualizar', erro, 'Erro ao atualizar o orçamento com os dados do distribuidor.');
    }
};

module.exports.descartar = async function (req, res) {
    if (!await pode(req, 'descartar')) return semPermissao(res, 'descartar pendências da API Distribuidor', 'descartar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os pedidos.', erros: ['Escolha os pedidos.'] });
        const linhas = await registrosLiberados(req, ids);
        if (!linhas) return res.status(404).json({ message: 'Algum pedido não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const invalidos = linhas.filter((l) => !paraTela({ situacao: l.SITUACAO, cancelado: l.CANCELADO, pendencia: l.PENDENCIA, alterado: l.ALTERADO }).pode_descartar)
            .map((l) => ({ id: l.ID, numero: l.NUMERO, motivo: pedidos.SITUACOES[l.SITUACAO] || l.SITUACAO }));
        if (invalidos.length) {
            return res.status(409).json({ message: `Nada foi descartado: há pedido sem pendência. Desmarque: ${invalidos.map((i) => `${i.numero} (${i.motivo})`).join(', ')}.`, invalidos });
        }
        await db_principal.transaction(async (t) => {
            for (const l of linhas) {
                const naoImportado = l.SITUACAO !== 'I';
                await db_principal.query(`UPDATE ${P()}_principal.pedido_distribuidor SET SITUACAO = :situacao, PENDENCIA = NULL, PROXIMA_TENTATIVA = NULL, ASSINATURA = IF(:situacao = 'I', ASSINATURA_LIDA, ASSINATURA),
                    USUARIO_ID = :usuario, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { replacements: { situacao: naoImportado ? 'G' : 'I', usuario: n(req.userId) || null, id: l.ID }, transaction: t });
            }
        });
        for (const l of linhas) {
            await auditoria.registrar(req, {
                ...LOG, registroId: l.ID, acao: 'A', descricao: `pendência do pedido ${l.NUMERO} do distribuidor descartada`,
                antes: { situacao: pedidos.SITUACOES[l.SITUACAO], pendencia: l.PENDENCIA || (l.ALTERADO === 'S' ? 'Alterado no distribuidor' : '') },
                depois: { situacao: pedidos.SITUACOES[l.SITUACAO !== 'I' ? 'G' : 'I'], pendencia: '' },
            });
        }
        res.json({ message: `Pendência de ${linhas.length} pedido(s) descartada.` });
    } catch (erro) { erroInterno(res, 'descartar', erro, 'Erro ao descartar as pendências.'); }
};

module.exports.sincronizar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'sincronizar os pedidos da API Distribuidor', 'sincronizar');
    const empresaId = req.params.id;
    try {
        if (!/^\d+$/.test(String(empresaId)) || !(await filiais.liberada(req, Number(empresaId)))) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        if (!conf) return res.status(409).json({ message: 'Configure a integração API Distribuidor desta empresa antes de sincronizar.' });
        const r = await pedidos.importar(conf, { req });
        await auditoria.logDesktop(req, '5', `API DISTRIBUIDOR: PEDIDOS SINCRONIZADOS PELO MaestriaTech (EMPRESA ${empresaId}): ${r.lidos} LIDOS, ${r.importados} IMPORTADOS, ${r.com_erro} COM ERRO`).catch(() => {});
        res.json({ message: `${r.lidos} pedido(s) lido(s): ${r.importados} importado(s), ${r.alterados} alterado(s) no distribuidor, ${r.com_erro} com erro, ${r.com_pendencia} com aviso.`, ...r });
    } catch (erro) {
        if (erro instanceof pedidos.ErroImportacao) return res.status(erro.status).json({ message: erro.message });
        if (erro instanceof pedidos.Pendencia) return res.status(409).json({ message: erro.message });
        if (erro instanceof ErroDistribuidor) return res.status(502).json({ message: `Não foi possível ler os pedidos: ${erro.message}.` });
        erroInterno(res, 'sincronizar', erro, 'Erro ao sincronizar os pedidos da API Distribuidor.');
    }
};

module.exports.log = async function (req, res) {
    try {
        if (!await pode(req, 'log')) return semPermissao(res, 'consultar o log da integração API Distribuidor', 'log');
        const empresaId = req.params.id;
        if (!/^\d+$/.test(String(empresaId)) || !(await filiais.liberada(req, Number(empresaId)))) return res.status(404).json({ message: NAO_LIBERADA });
        const q = req.query || {};
        const onde = ['EMPRESA_ID = :empresa'];
        if (String(q.erros) === '1') onde.push('(STATUS = 0 OR STATUS >= 400)');
        const repl = { empresa: Number(empresaId) };
        const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${P()}_xlog.log_distribuidor WHERE ${onde.join(' AND ')}`, repl);
        const inicio = Math.max(0, n(q.offset));
        const limite = Math.min(200, Math.max(1, n(q.limit) || 25));
        const linhas = await consultar(`SELECT ID id, ${dataHora('DATA')} data, METODO metodo, ROTA rota, STATUS status, DURACAO_MS duracao_ms, TENTATIVA tentativa,
                ORIGEM origem, RESUMO resumo FROM ${P()}_xlog.log_distribuidor WHERE ${onde.join(' AND ')} ORDER BY ID DESC LIMIT ${inicio}, ${limite}`, repl);
        res.json({ total: Number(total), data: linhas.map((l) => ({ ...l, id: n(l.id), status: n(l.status), duracao_ms: n(l.duracao_ms), erro: n(l.status) === 0 || n(l.status) >= 400 })) });
    } catch (erro) { erroInterno(res, 'log', erro, 'Erro ao consultar o log da integração API Distribuidor.'); }
};

module.exports.consultarPedidos = consultarPedidos;
module.exports.ErroAvancado = ErroAvancado;
module.exports.PERMISSOES = PERMISSOES;
