const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const configuracao = require('../../services/integracao/demander/configuracao');
const pedidos = require('../../services/integracao/demander/pedidos');
const arquivo = require('../../services/integracao/demander/arquivo');
const filtrosTela = require('./demander_filtros');
const { ErroDemander } = require('../../services/integracao/demander/cliente_http');

/*
 * Integração Demander — pedidos lidos do portal (etapa 2), acompanhamento e ações. Visibilidade por empresa liberada.
 *
 *   GET  /integracao/demander/pedidos                     lista (filtros, avancado, somente_total)                 1014.01 / 315.01
 *   GET  /integracao/demander/pedidos/filtros             catálogo do filtro avançado                               —
 *   GET  /integracao/demander/pedidos/:id                 detalhe: itens e cliente do arquivo, pendências e pedido   1014.01 / 315.01
 *   POST /integracao/demander/pedidos/reprocessar         { ids } processa de novo as linhas guardadas              433.94
 *   POST /integracao/demander/pedidos/descartar           { ids } descarta a pendência (tudo ou nada)              433.94
 *   POST /integracao/demander/empresa/:id/sincronizar     lê a Demander e importa agora                            433.94
 *   GET  /integracao/demander/empresa/:id/log             log das chamadas à Demander                              1014.01 / 315.01
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const dataHora = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s')`;

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações SAX';
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    sincronizar: { codigos: ['433.94'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Pedidos Demander (433.94)` },
};
const LOG = {
    tabela: 'pedido_demander', entidade: 'Demander: pedido da Demander',
    rotulos: { situacao: 'Situação da importação', pendencia: 'Pendência', pedido: 'Pedido no SAX' },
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
    console.error(`Erro em demander_pedidos.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

// ------------------------------------------------------------------------------------------------ listagem

const ORDEM = {
    id: 'p.ID', data_pedido: 'p.DATA_PEDIDO_DEMANDER', numero: 'p.NUMERO', cliente: filtrosTela.SQL.CLIENTE, vendedor: filtrosTela.SQL.VENDEDOR,
    valor_total: 'p.VALOR_TOTAL', situacao: 'p.SITUACAO', pedido_id: 'p.PEDIDO_ID', status_demander: 'p.STATUS_DEMANDER', tentativas: 'p.TENTATIVAS',
    total_sax: 'o.TOTAL_GERAL', data_cadastro: 'p.DATA_CADASTRO', empresa: 'p.EMPRESA_ID', origem: 'p.ORIGEM',
};
const JUNCOES = () => `LEFT JOIN ${P()}_principal.cad_orca o ON o.CODIGO = p.PEDIDO_ID
    LEFT JOIN ${P()}_publico.cad_clie c ON c.CODIGO = o.CLIENTE
    LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = p.VENDEDOR_ID`;
class ErroAvancado extends Error {}

async function montarFiltro(req) {
    const q = req.query || {};
    const onde = ['1 = 1'];
    const repl = {};
    const situacoes = String(q.situacao || '').split(',').map((s) => texto(s).toUpperCase()).filter((s) => pedidos.SITUACOES[s]);
    if (situacoes.length) { onde.push('p.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
    if (String(q.com_pendencia) === '1') onde.push("IFNULL(p.PENDENCIA, '') <> ''");
    if (n(q.empresa)) { onde.push('p.EMPRESA_ID = :empresa'); repl.empresa = n(q.empresa); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_inicial))) { onde.push('p.DATA_PEDIDO_DEMANDER >= :di'); repl.di = `${texto(q.data_inicial)} 00:00:00`; }
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto(q.data_final))) { onde.push('p.DATA_PEDIDO_DEMANDER <= :df'); repl.df = `${texto(q.data_final)} 23:59:59`; }
    const busca = texto(q.busca);
    if (busca) {
        const digitos = busca.replace(/\D/g, '');
        onde.push(`(CAST(p.NUMERO AS CHAR) LIKE :busca OR p.CLIENTE_NOME LIKE :busca OR c.NOME LIKE :busca OR c.APELIDO LIKE :busca OR p.PENDENCIA LIKE :busca
            OR v.NOME LIKE :busca OR v.APELIDO LIKE :busca OR CAST(p.PEDIDO_ID AS CHAR) = :exato
            ${digitos.length >= 5 ? "OR REPLACE(REPLACE(REPLACE(p.CLIENTE_DOCUMENTO, '.', ''), '-', ''), '/', '') LIKE :doc" : ''})`);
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

const SELECT_LINHA = () => `p.ID id, p.EMPRESA_ID empresa, p.NUMERO numero, p.IDENTIFICADOR identificador, ${dataHora('p.DATA_PEDIDO_DEMANDER')} data_pedido,
    ${filtrosTela.SQL.CLIENTE} cliente_nome, p.CLIENTE_DOCUMENTO cliente_documento, p.VENDEDOR_ID vendedor_id, ${filtrosTela.SQL.VENDEDOR} vendedor_nome,
    p.VALOR_TOTAL valor_total, p.STATUS_DEMANDER status_demander, p.CANCELADO_DEMANDER cancelado_demander, p.ORIGEM origem,
    p.SITUACAO situacao, p.PENDENCIA pendencia, p.TENTATIVAS tentativas, ${dataHora('p.PROXIMA_TENTATIVA')} proxima_tentativa,
    p.PEDIDO_ID pedido_id, o.SITUACAO pedido_situacao, o.TOTAL_GERAL pedido_total,
    ${dataHora('p.DATA_CADASTRO')} data_cadastro, ${dataHora('p.DATA_ATUALIZACAO')} data_atualizacao`;

function paraTela(l) {
    const temPendencia = !!texto(l.pendencia);
    return {
        ...l,
        id: n(l.id), empresa: n(l.empresa), numero: n(l.numero), identificador: n(l.identificador) || null, vendedor_id: n(l.vendedor_id) || null,
        valor_total: l.valor_total === null || l.valor_total === undefined ? null : Number(l.valor_total), status_demander: l.status_demander === null || l.status_demander === undefined ? null : n(l.status_demander),
        tentativas: n(l.tentativas), pedido_id: n(l.pedido_id) || null, pedido_total: l.pedido_total === null || l.pedido_total === undefined ? null : Number(l.pedido_total),
        cliente_nome: texto(l.cliente_nome) || 'Cliente da Demander', vendedor_nome: texto(l.vendedor_nome),
        situacao_nome: pedidos.SITUACOES[l.situacao] || l.situacao, origem_nome: filtrosTela.ORIGENS[l.origem] || l.origem || '',
        pedido_situacao_nome: l.pedido_situacao ? (filtrosTela.SITUACOES_SAX[l.pedido_situacao] || l.pedido_situacao) : '',
        tem_pendencia: temPendencia,
        pode_reprocessar: !(l.situacao === 'CANCELADO' || (l.situacao === 'IMPORTADO' && !temPendencia)),
        pode_descartar: ['COM_ERRO', 'AGUARDANDO'].includes(l.situacao) || (l.situacao === 'IMPORTADO' && temPendencia),
    };
}

async function consultarPedidos(req, { todas = false } = {}) {
    const q = req.query || {};
    const { sql, repl } = await montarFiltro(req);
    const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${P()}_principal.pedido_demander p ${JUNCOES()} ${sql}`, repl);
    if (String(q.somente_total) === '1') return { total: Number(total) };
    let ordem = 'p.DATA_PEDIDO_DEMANDER DESC, p.ID DESC';
    try {
        const o = JSON.parse(q.ordem || '[]')[0];
        if (o && ORDEM[o.campo]) ordem = `${ORDEM[o.campo]} ${String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}, p.ID DESC`;
    } catch (e) { /* padrão */ }
    const inicio = Math.max(0, n(q.offset));
    const limite = todas ? 100000 : Math.min(500, Math.max(1, n(q.limit) || 50));
    const linhas = await consultar(`SELECT ${SELECT_LINHA()} FROM ${P()}_principal.pedido_demander p ${JUNCOES()} ${sql} ORDER BY ${ordem} LIMIT ${inicio}, ${limite}`, repl);
    return { total: Number(total), data: linhas.map(paraTela) };
}

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os pedidos da Demander', 'consultar');
        res.json(await consultarPedidos(req));
    } catch (erro) {
        if (erro instanceof ErroAvancado) return res.status(422).json({ message: erro.message, erros: [erro.message] });
        erroInterno(res, 'listar', erro, 'Erro ao consultar os pedidos da Demander.');
    }
};

module.exports.filtros = async function (req, res) {
    try {
        const empresas = await consultar(`SELECT FILIAL codigo, NOME_FANTASIA nome FROM ${P()}_principal.empresas WHERE 1 = 1 ${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`);
        res.json(await filtrosTela.montarCatalogo(req, { empresas }));
    } catch (erro) { erroInterno(res, 'filtros', erro, 'Erro ao carregar os filtros.'); }
};

/** Itens, totais e cliente do arquivo guardado (para a prévia), com o nome dos produtos do SAX. */
async function resumoDasLinhas(linhas) {
    const p = arquivo.ler(linhas || '', { semCabecalho: true }).pedidos[0];
    if (!p) return null;
    const codigos = [...new Set(p.itens.map((i) => Number(i.produto)).filter((x) => x > 0))];
    const nomes = new Map();
    if (codigos.length) {
        (await consultar(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${P()}_publico.cad_prod WHERE CODIGO IN (:codigos)`, { codigos }).catch(() => []))
            .forEach((x) => nomes.set(Number(x.c), x.d));
    }
    const cli = p.cliente || {};
    // Nomes dos códigos do pedido (vazio quando o código não existe no SAX: a pendência já avisa)
    const nome = async (sql, codigo) => {
        if (!/^\d+$/.test(String(codigo ?? '').trim())) return '';
        const [l] = await consultar(sql, { c: Number(codigo) }).catch(() => []);
        return l ? String(l.n || '').trim() : '';
    };
    const nomes2 = {
        forma_pagamento_nome: await nome(`SELECT NOME n FROM ${P()}_financeiro.tip_rece WHERE CODIGO = :c`, p.forma_pagamento),
        condicao_pagamento_nome: await nome(`SELECT DESCRICAO n FROM ${P()}_publico.cad_fpgt WHERE CODIGO = :c`, p.condicao_pagamento),
        lista_preco_nome: await nome(`SELECT DESCRICAO n FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`, p.lista_preco),
        tipo_pedido_nome: await nome(`SELECT TIPO n FROM ${P()}_publico.tipos_pedidos WHERE CODIGO = :c`, p.tipo_pedido),
        transportadora_nome: await nome(`SELECT IF(TRIM(IFNULL(NOME_FANTASIA, '')) <> '', NOME_FANTASIA, RAZAO_SOCIAL) n FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, p.transportadora),
    };
    return {
        ...nomes2,
        emissao: p.emissao, previsao_entrega: p.previsao_entrega, status: p.status, tipo_pedido: p.tipo_pedido, cancelado: p.cancelado,
        forma_pagamento: p.forma_pagamento, condicao_pagamento: p.condicao_pagamento, lista_preco: p.lista_preco, transportadora: p.transportadora,
        ordem_compra: p.ordem_compra, valor_produtos: p.valor_produtos, valor_desconto: p.valor_desconto, valor_frete: p.valor_frete,
        despesas_acessorias: p.despesas_acessorias, valor_total: p.valor_total,
        observacoes: [p.observacao_interna, p.observacao_cliente, p.observacao_integracao].filter(Boolean),
        cliente: p.cliente ? {
            codigo_demander: cli.codigo_demander, documento: cli.documento, nome: cli.razao_social, fantasia: cli.fantasia,
            cidade_uf: cli.uf, cep: cli.cep, endereco: [cli.endereco, cli.numero, cli.bairro].filter(Boolean).join(', '),
        } : { codigo_demander: p.cliente_demander, documento: p.documento },
        itens: p.itens.map((i) => ({
            produto: i.produto, descricao: nomes.get(Number(i.produto)) || '', quantidade: i.quantidade,
            unitario: i.unitario_com_desconto, total: i.total_com_desconto || Math.round(i.quantidade * i.unitario_com_desconto * 100) / 100,
            no_sax: nomes.has(Number(i.produto)),
        })),
    };
}

module.exports.detalhe = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os pedidos da Demander', 'consultar');
        const [l] = await consultar(`SELECT ${SELECT_LINHA()}, p.LINHAS linhas, p.MENSAGEM mensagem, o.CLIENTE pedido_cliente,
                ${dataHora("IF(o.DATA_PEDIDO > '1900-01-01', o.DATA_PEDIDO, NULL)")} pedido_data
            FROM ${P()}_principal.pedido_demander p ${JUNCOES()} WHERE p.ID = :id ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { id: n(req.params.id) });
        if (!l) return res.status(404).json({ message: 'Pedido da Demander não encontrado (ou de empresa não liberada para você).' });
        const { linhas, mensagem, ...resto } = l;
        res.json({
            ...paraTela(resto), pedido_cliente: n(l.pedido_cliente) || null, resumo: await resumoDasLinhas(linhas),
            pendencias: String(mensagem || l.pendencia || '').split('\n').map(texto).filter(Boolean),
        });
    } catch (erro) { erroInterno(res, 'detalhe', erro, 'Erro ao consultar o pedido da Demander.'); }
};

// ------------------------------------------------------------------------------------------------ ações

const lerIds = (b) => [...new Set((Array.isArray(b && b.ids) ? b.ids : []).map(n).filter((x) => x > 0))].slice(0, 200);

/** Linhas pedidas; null quando alguma não existe ou é de empresa não liberada. */
async function registrosLiberados(req, ids) {
    const linhas = await consultar(`SELECT p.ID, p.EMPRESA_ID, p.NUMERO, p.SITUACAO, p.PENDENCIA, p.PEDIDO_ID, p.ORIGEM
        FROM ${P()}_principal.pedido_demander p WHERE p.ID IN (:ids) ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { ids });
    return linhas.length === ids.length ? linhas : null;
}

module.exports.reprocessar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'reprocessar pedidos da Demander', 'sincronizar');
    try {
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha os pedidos a reprocessar.', erros: ['Escolha os pedidos a reprocessar.'] });
        const linhas = await registrosLiberados(req, ids);
        if (!linhas) return res.status(404).json({ message: 'Algum pedido não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const invalidos = linhas.filter((l) => !paraTela({ situacao: l.SITUACAO, pendencia: l.PENDENCIA }).pode_reprocessar)
            .map((l) => ({ id: l.ID, numero: l.NUMERO, motivo: l.SITUACAO === 'CANCELADO' ? 'cancelado' : 'já importado, sem pendência' }));
        if (invalidos.length) {
            return res.status(409).json({ message: `Nenhum pedido foi reprocessado: só os com erro, aguardando, descartados ou com pendência. Desmarque: ${invalidos.map((i) => `${i.numero} (${i.motivo})`).join(', ')}.`, invalidos });
        }
        const empresas = [...new Set(linhas.map((l) => n(l.EMPRESA_ID)))];
        const confs = new Map();
        for (const empresaId of empresas) {
            const conf = await configuracao.configuracao(empresaId);
            if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
                return res.status(409).json({ message: `A integração Demander da empresa ${empresaId} está desligada ou é processada pelo SAX desktop: nada foi reprocessado.` });
            }
            confs.set(empresaId, conf);
        }
        const resultados = [];
        for (const empresaId of empresas) resultados.push(...await pedidos.reprocessar(confs.get(empresaId), linhas.filter((l) => n(l.EMPRESA_ID) === empresaId), { req }));
        for (const r of resultados) {
            const antes = linhas.find((l) => l.ID === r.id);
            await auditoria.registrar(req, {
                ...LOG, registroId: r.id, acao: 'A', descricao: `pedido ${r.numero} da Demander reprocessado`,
                antes: { situacao: pedidos.SITUACOES[antes.SITUACAO], pendencia: antes.PENDENCIA || '', pedido: n(antes.PEDIDO_ID) || '' },
                depois: { situacao: r.resultado, pendencia: r.pendencia || '', pedido: r.pedido_id || '' },
            });
        }
        const ok = resultados.filter((r) => !['erro', 'pendencia'].includes(r.resultado)).length;
        res.json({ message: `${ok} de ${resultados.length} pedido(s) processado(s) sem pendência.`, resultados });
    } catch (erro) { erroInterno(res, 'reprocessar', erro, 'Erro ao reprocessar os pedidos.'); }
};

module.exports.descartar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'descartar pendências da Demander', 'sincronizar');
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
        const nova = (l) => (l.SITUACAO === 'IMPORTADO' ? 'IMPORTADO' : 'DESCARTADO');
        await db_principal.transaction(async (t) => {
            for (const l of linhas) {
                await db_principal.query(`UPDATE ${P()}_principal.pedido_demander SET SITUACAO = :situacao, PENDENCIA = NULL, PROXIMA_TENTATIVA = NULL,
                    USUARIO_ID = :usuario, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { replacements: { situacao: nova(l), usuario: n(req.userId) || null, id: l.ID }, transaction: t });
            }
        });
        for (const l of linhas) {
            await auditoria.registrar(req, {
                ...LOG, registroId: l.ID, acao: 'A', descricao: `pendência do pedido ${l.NUMERO} da Demander descartada`,
                antes: { situacao: pedidos.SITUACOES[l.SITUACAO], pendencia: l.PENDENCIA || '' },
                depois: { situacao: pedidos.SITUACOES[nova(l)], pendencia: '' },
            });
        }
        res.json({ message: `Pendência de ${linhas.length} pedido(s) descartada.` });
    } catch (erro) { erroInterno(res, 'descartar', erro, 'Erro ao descartar as pendências.'); }
};

module.exports.sincronizar = async function (req, res) {
    if (!await pode(req, 'sincronizar')) return semPermissao(res, 'sincronizar os pedidos da Demander', 'sincronizar');
    const empresaId = req.params.id;
    try {
        if (!/^\d+$/.test(String(empresaId)) || !(await filiais.liberada(req, Number(empresaId)))) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        if (!conf) return res.status(409).json({ message: 'Configure a integração Demander desta empresa antes de sincronizar.' });
        const r = await pedidos.importar(conf, { req, origem: 'sincronizar' });
        await auditoria.logDesktop(req, '5', `DEMANDER: PEDIDOS SINCRONIZADOS PELO SAX WEB (EMPRESA ${empresaId}): ${r.lidos} LIDOS, ${r.importados} IMPORTADOS, ${r.com_erro} COM ERRO`).catch(() => {});
        res.json({ message: `${r.lidos} pedido(s) lido(s): ${r.importados} importado(s), ${r.aprovados} finalizado(s), ${r.cancelados} cancelado(s), ${r.com_erro} com erro, ${r.com_pendencia} com pendência.`, ...r });
    } catch (erro) {
        if (erro instanceof pedidos.ErroImportacao) return res.status(erro.status).json({ message: erro.message });
        if (erro instanceof arquivo.ErroArquivo) return res.status(502).json({ message: `O arquivo da Demander veio com erro: ${erro.message}.` });
        if (erro instanceof ErroDemander) {
            if (erro.limite) return res.status(429).json({ message: `Não foi possível ler os pedidos agora: ${erro.message}.`, esperar_segundos: erro.esperarSegundos || null });
            return res.status(502).json({ message: `Não foi possível ler os pedidos: ${erro.message}.` });
        }
        erroInterno(res, 'sincronizar', erro, 'Erro ao sincronizar os pedidos da Demander.');
    }
};

module.exports.log = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar o log da integração Demander', 'consultar');
        const empresaId = req.params.id;
        if (!/^\d+$/.test(String(empresaId)) || !(await filiais.liberada(req, Number(empresaId)))) return res.status(404).json({ message: NAO_LIBERADA });
        const q = req.query || {};
        const onde = ['EMPRESA_ID = :empresa'];
        if (String(q.erros) === '1') onde.push('(STATUS = 0 OR STATUS >= 400)');
        const repl = { empresa: Number(empresaId) };
        const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${P()}_xlog.log_demander WHERE ${onde.join(' AND ')}`, repl);
        const inicio = Math.max(0, n(q.offset));
        const limite = Math.min(200, Math.max(1, n(q.limit) || 25));
        const linhas = await consultar(`SELECT ID id, ${dataHora('DATA')} data, METODO metodo, ROTA rota, STATUS status, DURACAO_MS duracao_ms, TENTATIVA tentativa,
                ORIGEM origem, RESUMO resumo FROM ${P()}_xlog.log_demander WHERE ${onde.join(' AND ')} ORDER BY ID DESC LIMIT ${inicio}, ${limite}`, repl);
        res.json({ total: Number(total), data: linhas.map((l) => ({ ...l, id: n(l.id), status: n(l.status), duracao_ms: n(l.duracao_ms), erro: n(l.status) === 0 || n(l.status) >= 400 })) });
    } catch (erro) { erroInterno(res, 'log', erro, 'Erro ao consultar o log da integração Demander.'); }
};

module.exports.consultarPedidos = consultarPedidos;
module.exports.ErroAvancado = ErroAvancado;
module.exports.PERMISSOES = PERMISSOES;
