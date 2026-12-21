const { QueryTypes } = require('sequelize');

/*
 * Xkey Marketplace (Plug4Market) — fila de envio pela web (etapa 3): ${DB_PREFIX}_principal.pendencias_integracao com
 * API = 'PLUG4MARKET', no formato do desktop (InserePendenciaIntegracaoPlug4Market, uFuncoesIntegracoes.pas): OBJETO,
 * ID_OBJETO, EMPRESA_ID, PRIORIDADE (1 produto, 2 preço, 3 estoque ... 10 status, 11 nota, 12 rastreio, 13 entregue),
 * VALOR '' e tabela_preco_id = 0.
 *
 * Só as empresas com a integração ligada e PROCESSADO_POR = 'WEB' (as demais continuam com o desktop). O envio olha o
 * ESTADO ATUAL (estoque e preço de agora, nota e rastreio de agora): várias mudanças viram um envio só.
 *
 * Objetos enviados pela web: ESTOQUE_PRODUTO, ESTOQUE_PADRONIZADO (estoque.js), PRECO_PRODUTO (precos.js), STATUS_PEDIDO
 * (confirmação da importação), NOTA_FISCAL (só autorizada, com a etiqueta), RASTREIO_TRANSPORTADORA e
 * RASTREIO_TRANSPORTADORA_ENTREGUE (retorno.js) e, desde a etapa 6b, o catálogo: PRODUTO, ANUNCIO_PRODUTO, FOTO_PRODUTO,
 * PADRONIZADO, ANUNCIO_PADRONIZADO e FOTO_PADRONIZADO (catalogo_envio.js). Objeto que a web não conhece fica para o desktop.
 *
 * Tentativas: sucesso apaga a linha (só se ninguém a renovou durante o envio: DATA_CADASTRO igual à lida); erro grava
 * RESULTADO e DATA_INTEGRACAO e conta em CONTEUDO_JSON.tentativas, com nova tentativa depois de 5, 15, 60 e 240 minutos,
 * até MAX_TENTATIVAS; depois fica para o usuário (reenviar 433.74 ou excluir 433.76). Erro definitivo vai direto para o
 * usuário; "aguardar" (NF-e não autorizada, etiqueta ainda não disponível, data de entrega vazia) não gasta tentativa.
 * Ao esgotar, o sino avisa (uma notificação por empresa por rodada) os usuários ativos com a 433.74 e a empresa liberada,
 * mais os supervisores. Uma rodada por base por vez (trava nomeada GET_LOCK). As chamadas respeitam o limite de 100 por
 * minuto da loja (cliente_http.js).
 */

const API = 'PLUG4MARKET';
const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const ESPERA_AGUARDAR_MINUTOS = 15;
const POR_RODADA = 300;
const OBJETOS_WEB = ['PRODUTO', 'PRECO_PRODUTO', 'ESTOQUE_PRODUTO', 'FOTO_PRODUTO', 'ANUNCIO_PRODUTO', 'PADRONIZADO', 'ESTOQUE_PADRONIZADO', 'FOTO_PADRONIZADO',
    'ANUNCIO_PADRONIZADO', 'STATUS_PEDIDO', 'NOTA_FISCAL', 'RASTREIO_TRANSPORTADORA', 'RASTREIO_TRANSPORTADORA_ENTREGUE'];
const NOMES_OBJETO = {
    ESTOQUE_PRODUTO: 'Estoque do produto', ESTOQUE_PADRONIZADO: 'Estoque do serviço padronizado', PRECO_PRODUTO: 'Preço do produto',
    STATUS_PEDIDO: 'Confirmação do pedido', NOTA_FISCAL: 'Nota fiscal (faturado)', RASTREIO_TRANSPORTADORA: 'Envio com rastreio',
    RASTREIO_TRANSPORTADORA_ENTREGUE: 'Entregue', PRODUTO: 'Produto', ANUNCIO_PRODUTO: 'Anúncio do produto', FOTO_PRODUTO: 'Fotos do produto',
    PADRONIZADO: 'Serviço padronizado', ANUNCIO_PADRONIZADO: 'Anúncio do padronizado', FOTO_PADRONIZADO: 'Fotos do padronizado',
};
const CAMINHO_TELA = 'Parâmetros > Integrações > MaestriaTech Marketplace > Fila de envio';

const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');
const B = (nome) => bancoEmpresa().banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'MaestriaTech PLUG4MARKET' };

function lerJson(v) {
    try { const o = JSON.parse(texto(Buffer.isBuffer(v) ? v.toString('utf8') : v) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
}

/** Tentativas que valem para a linha (zeradas se o SAX renovou a pendência depois da última tentativa). */
function tentativasDe(p) {
    const c = lerJson(p.conteudo);
    if (!c.cadastro || texto(c.cadastro) !== texto(p.data_cadastro)) return 0;
    return Number(c.tentativas) || 0;
}

/** Situação da linha: aguardando | com_erro | esgotada | catalogo. */
function situacao(p) {
    if (!OBJETOS_WEB.includes(p.objeto)) return 'catalogo';
    const c = lerJson(p.conteudo);
    if (!texto(p.resultado) || c.aguardar) return 'aguardando';
    if (c.definitivo && texto(c.cadastro) === texto(p.data_cadastro)) return 'esgotada';
    if (tentativasDe(p) >= MAX_TENTATIVAS) return 'esgotada';
    return 'com_erro';
}

/** A rotina pode tentar agora? (manual = sempre, exceto catálogo) */
function podeTentar(p, { manual = false, agora = Date.now() } = {}) {
    const s = situacao(p);
    if (s === 'catalogo') return false;
    if (manual) return true;
    if (s === 'esgotada') return false;
    if (!texto(p.resultado)) return true;
    const c = lerJson(p.conteudo);
    const ultima = p.data_integracao ? Date.parse(texto(p.data_integracao).replace(' ', 'T')) : 0;
    const espera = c.aguardar ? ESPERA_AGUARDAR_MINUTOS : ESPERAS_MINUTOS[Math.max(0, Math.min(ESPERAS_MINUTOS.length - 1, tentativasDe(p) - 1))];
    return !ultima || agora - ultima >= espera * 60000;
}

/** Trava nomeada por base: uma rodada da fila por vez (rotina e botões). */
async function comTrava(trabalho) {
    const nome = `${bancoEmpresa().prefixo()}_saxweb_plug4market_fila`;
    const trava = await db().transaction();
    try {
        const [r] = await db().query('SELECT GET_LOCK(:nome, 0) AS ok', { type: QueryTypes.SELECT, replacements: { nome }, transaction: trava });
        if (Number(r && r.ok) !== 1) return { ocupado: true, processadas: 0, enviadas: 0, erros: 0, itens: [] };
        return await trabalho();
    } finally {
        await db().query('SELECT RELEASE_LOCK(:nome)', { replacements: { nome }, transaction: trava }).catch(() => {});
        if (trava && typeof trava.commit === 'function') await trava.commit().catch(() => {});
    }
}

const SELECT = () => `SELECT ID AS id, OBJETO AS objeto, ID_OBJETO AS id_objeto, EMPRESA_ID AS empresa, PRIORIDADE AS prioridade, VALOR AS valor,
    RESULTADO AS resultado, CONTEUDO_JSON AS conteudo, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d %H:%i:%s') AS data_cadastro,
    IF(DATA_INTEGRACAO > '1900-01-01', DATE_FORMAT(DATA_INTEGRACAO, '%Y-%m-%d %H:%i:%s'), NULL) AS data_integracao, ID_USUARIO AS usuario
    FROM ${B('principal')}.pendencias_integracao`;

/** Grava o resultado de uma linha. Devolve true quando a pendência acabou de esgotar as tentativas. */
async function registrar(p, r, req) {
    if (r.ok) {
        await executar(`DELETE FROM ${B('principal')}.pendencias_integracao WHERE ID = :id AND DATA_CADASTRO = :cadastro`, { id: p.id, cadastro: p.data_cadastro });
        if (!r.nada) {
            await require('../../../utils/auditoria').logDesktop(reqSistema(req), '5', `O OBJETO ${p.objeto} - ID: ${p.id_objeto} -Plug4Market- FOI INTEGRADO COM SUCESSO (MaestriaTech): ${r.mensagem}`.slice(0, 1000)).catch(() => {});
        }
        return false;
    }
    const anterior = tentativasDe(p);
    const conteudo = {
        origem: 'SAXWEB', cadastro: p.data_cadastro, tentativas: r.aguardar ? anterior : (r.definitivo ? MAX_TENTATIVAS : anterior + 1),
        ...(r.conteudo || {}), ...(r.aguardar ? { aguardar: true } : {}), ...(r.definitivo ? { definitivo: true } : {}),
    };
    await executar(`UPDATE ${B('principal')}.pendencias_integracao SET RESULTADO = :resultado, DATA_INTEGRACAO = NOW(), ID_USUARIO = :usuario, CONTEUDO_JSON = :json
        WHERE ID = :id`, { resultado: String(r.mensagem || 'erro').slice(0, 2000), usuario: req && Number(req.userId) > 0 ? Number(req.userId) : null, json: JSON.stringify(conteudo), id: p.id });
    return !r.aguardar && anterior < MAX_TENTATIVAS && conteudo.tentativas >= MAX_TENTATIVAS;
}

/**
 * Avisa no sino que pendências da empresa esgotaram as tentativas: usuários ativos com a 433.74 (Sincronizar Dados
 * Plug4Market) e a empresa liberada (usuario_filial), mais os supervisores. Falha aqui só vai para o console.
 */
async function notificarEsgotadas(empresa, linhas) {
    if (!linhas.length) return 0;
    try {
        const usuarios = await consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${B('publico')}.cad_vend v
            WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
              AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${B('principal')}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = '433.74')
                AND EXISTS (SELECT 1 FROM ${B('principal')}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`, { empresa: Number(empresa) });
        if (!usuarios.length) return 0;
        const notificacao = require('../../../utils/notificacao');
        const lista = linhas.slice(0, 10).map((l) => `- ${NOMES_OBJETO[l.p.objeto] || l.p.objeto} ${l.p.id_objeto}: ${l.r.mensagem}`).join('\n');
        const titulo = `MaestriaTech Marketplace: ${linhas.length} envio(s) com erro (empresa ${empresa})`;
        let n = 0;
        for (const { usuario } of usuarios) {
            await notificacao.criar(usuario, {
                tipo: 'PLUG4MARKET_FILA', titulo, link: `param/integracoes/xkey-marketplace/${Number(empresa)}`, registroTabela: 'pendencias_integracao', registroId: String(linhas[0].p.id),
                mensagem: `${linhas.length} pendência(s) da fila de envio à MaestriaTech Marketplace esgotaram as tentativas automáticas e esperam você reenviar ou excluir (${CAMINHO_TELA}):\n${lista}${linhas.length > 10 ? `\n... e mais ${linhas.length - 10}` : ''}`,
            });
            n += 1;
        }
        return n;
    } catch (erro) {
        console.error(`[plug4market] notificação da fila (empresa ${empresa}):`, erro.message);
        return 0;
    }
}

function mensagemErro(erro) {
    const { ErroPlug4Market } = require('./cliente_http');
    if (erro instanceof ErroPlug4Market) return `Não enviado: ${erro.message}.`;
    return `Erro ao enviar: ${erro && erro.message ? erro.message : erro}`;
}

/** Envia uma linha. Devolve { ok, nada?, aguardar?, definitivo?, mensagem, conteudo? }. */
async function enviarLinha(conf, http, p) {
    const retorno = require('./retorno');
    const estoque = require('./estoque');
    const catalogo = require('./catalogo_envio');
    const id = Number(p.id_objeto);
    try {
        switch (p.objeto) {
            case 'ESTOQUE_PRODUTO': return await estoque.enviarItem(conf, http, id);
            case 'ESTOQUE_PADRONIZADO': return await estoque.enviarItem(conf, http, id, { padronizado: true });
            case 'PRECO_PRODUTO': return await require('./precos').enviarItem(conf, http, id);
            case 'STATUS_PEDIDO': return await retorno.processarConfirmacao(conf, http, id);
            case 'NOTA_FISCAL': return await retorno.processarNota(conf, http, id, p);
            case 'RASTREIO_TRANSPORTADORA': return await retorno.processarRastreio(conf, http, id);
            case 'RASTREIO_TRANSPORTADORA_ENTREGUE': return await retorno.processarEntregue(conf, http, id);
            case 'PRODUTO': return await catalogo.enviarCadastro(conf, http, 'produto', id);
            case 'ANUNCIO_PRODUTO': return await catalogo.enviarAnuncios(conf, http, 'produto', id);
            case 'FOTO_PRODUTO': return await catalogo.enviarFotos(conf, http, 'produto', id);
            case 'PADRONIZADO': return await catalogo.enviarCadastro(conf, http, 'padronizado', id);
            case 'ANUNCIO_PADRONIZADO': return await catalogo.enviarAnuncios(conf, http, 'padronizado', id);
            case 'FOTO_PADRONIZADO': return await catalogo.enviarFotos(conf, http, 'padronizado', id);
            default: return { ok: false, definitivo: true, mensagem: 'objeto ainda enviado pelo MaestriaTech desktop' };
        }
    } catch (erro) {
        if (erro instanceof estoque.ErroEstoque && erro.configuracao) return { ok: false, definitivo: true, mensagem: `Não enviado: ${erro.message}.` };
        if (erro instanceof require('./catalogo_envio').ErroCatalogo) return { ok: false, definitivo: !!erro.definitivo, aguardar: !!erro.aguardar, mensagem: `Não enviado: ${erro.message}.` };
        return { ok: false, mensagem: mensagemErro(erro) };
    }
}

/**
 * Processa a fila. opcoes: { empresaId, ids (escolhidas na tela), manual (tela: tenta também as esgotadas), req,
 * http (testes: conf → cliente), configuracoes (testes: empresa → conf) }. Devolve { processadas, enviadas, erros, itens }.
 */
async function processar({ empresaId = 0, ids = [], manual = false, req = null, http = null, configuracoes = null } = {}) {
    return comTrava(async () => {
        const filtros = [`API = '${API}'`, 'OBJETO IN (:objetos)'];
        const repl = { objetos: OBJETOS_WEB };
        if (Number(empresaId) > 0) { filtros.push('EMPRESA_ID = :empresa'); repl.empresa = Number(empresaId); }
        const lista = (ids || []).map(Number).filter((n) => n > 0);
        if (lista.length) { filtros.push('ID IN (:ids)'); repl.ids = lista; }
        const pendencias = await consultar(`${SELECT()} WHERE ${filtros.join(' AND ')} ORDER BY PRIORIDADE, DATA_CADASTRO, ID LIMIT ${POR_RODADA}`, repl);
        const resumo = { processadas: 0, enviadas: 0, erros: 0, aguardando: 0, itens: [] };
        const confs = new Map();
        const confDe = async (e) => {
            if (!confs.has(e)) confs.set(e, configuracoes ? configuracoes(e) : await require('./configuracao').configuracao(e));
            return confs.get(e);
        };
        const clientes = new Map();
        const esgotadas = new Map();
        for (const p of pendencias) {
            if (!podeTentar(p, { manual })) continue;
            const conf = await confDe(Number(p.empresa));
            if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
                if (manual) {
                    resumo.processadas += 1; resumo.erros += 1;
                    resumo.itens.push({ id: p.id, objeto: p.objeto, id_objeto: Number(p.id_objeto), empresa: Number(p.empresa), ok: false, mensagem: 'A integração desta empresa está desligada ou é processada pelo MaestriaTech desktop.' });
                }
                continue;
            }
            if (!clientes.has(conf.empresaId)) clientes.set(conf.empresaId, http ? http(conf) : require('./cliente_http').criarCliente(conf, { origem: 'fila' }));
            const r = await enviarLinha(conf, clientes.get(conf.empresaId), p);
            resumo.processadas += 1;
            if (r.ok) resumo.enviadas += 1; else if (r.aguardar) resumo.aguardando += 1; else resumo.erros += 1;
            if (await registrar(p, r, req)) {
                if (!esgotadas.has(Number(p.empresa))) esgotadas.set(Number(p.empresa), []);
                esgotadas.get(Number(p.empresa)).push({ p, r });
            }
            resumo.itens.push({ id: p.id, objeto: p.objeto, id_objeto: Number(p.id_objeto), empresa: Number(p.empresa), ok: !!r.ok, aguardar: !!r.aguardar, mensagem: r.mensagem });
        }
        for (const [empresa, linhas] of esgotadas) resumo.notificados = (resumo.notificados || 0) + await notificarEsgotadas(empresa, linhas);
        return resumo;
    });
}

// ------------------------------------------------------------------------------------------------ tela

function paraTela(p) {
    const s = situacao(p);
    return {
        id: Number(p.id), objeto: p.objeto, objeto_nome: NOMES_OBJETO[p.objeto] || p.objeto, id_objeto: Number(p.id_objeto), empresa: Number(p.empresa),
        prioridade: Number(p.prioridade) || 0, resultado: texto(p.resultado), data_cadastro: p.data_cadastro, data_integracao: p.data_integracao,
        tentativas: tentativasDe(p), situacao: s, descricao: texto(p.descricao),
        situacao_nome: { aguardando: 'Aguardando envio', com_erro: 'Com erro (nova tentativa automática)', esgotada: 'Com erro (aguarda você)', catalogo: 'Enviado só pelo MaestriaTech desktop' }[s],
        pode_reenviar: s !== 'catalogo',
    };
}

const DESCRICAO = () => `CASE
    WHEN q.OBJETO IN ('ESTOQUE_PRODUTO', 'PRECO_PRODUTO', 'PRODUTO', 'FOTO_PRODUTO', 'ANUNCIO_PRODUTO') THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_prod WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO IN ('ESTOQUE_PADRONIZADO', 'PADRONIZADO', 'FOTO_PADRONIZADO', 'ANUNCIO_PADRONIZADO') THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_padr WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'NOTA_FISCAL' THEN (SELECT CONCAT('Nota ', n.NUMERO_NF, ' do pedido ', n.PEDIDO) FROM ${B('principal')}.cad_nf n WHERE n.CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO IN ('RASTREIO_TRANSPORTADORA', 'RASTREIO_TRANSPORTADORA_ENTREGUE') THEN (SELECT CONCAT('Rastreio ', TRIM(c.COD_RASTREIO)) FROM ${B('principal')}.codigo_rastreamento c WHERE c.CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'STATUS_PEDIDO' THEN CONCAT('Pedido ', q.ID_OBJETO)
    ELSE '' END`;

/** Lista da tela (situacao, objeto, busca, offset, limit). */
async function listar(empresaId, q = {}) {
    const onde = [`q.API = '${API}'`, 'q.EMPRESA_ID = :empresa'];
    const repl = { empresa: Number(empresaId) };
    if (texto(q.objeto)) { onde.push('q.OBJETO = :objeto'); repl.objeto = texto(q.objeto).toUpperCase(); }
    if (texto(q.busca)) { onde.push(`(CAST(q.ID_OBJETO AS CHAR) = :exato OR q.RESULTADO LIKE :busca OR ${DESCRICAO()} LIKE :busca)`); repl.exato = texto(q.busca); repl.busca = `%${texto(q.busca)}%`; }
    const linhas = await consultar(`SELECT q.ID AS id, q.OBJETO AS objeto, q.ID_OBJETO AS id_objeto, q.EMPRESA_ID AS empresa, q.PRIORIDADE AS prioridade,
            q.RESULTADO AS resultado, q.CONTEUDO_JSON AS conteudo, DATE_FORMAT(q.DATA_CADASTRO, '%Y-%m-%d %H:%i:%s') AS data_cadastro,
            IF(q.DATA_INTEGRACAO > '1900-01-01', DATE_FORMAT(q.DATA_INTEGRACAO, '%Y-%m-%d %H:%i:%s'), NULL) AS data_integracao, ${DESCRICAO()} AS descricao
          FROM ${B('principal')}.pendencias_integracao q WHERE ${onde.join(' AND ')} ORDER BY q.PRIORIDADE, q.DATA_CADASTRO, q.ID LIMIT 5000`, repl);
    let lista = linhas.map(paraTela);
    const situacoes = texto(q.situacao).split(',').map(texto).filter(Boolean);
    const contagem = { total: lista.length, aguardando: 0, com_erro: 0, esgotada: 0, catalogo: 0 };
    lista.forEach((l) => { contagem[l.situacao] += 1; });
    if (situacoes.length) lista = lista.filter((l) => situacoes.includes(l.situacao));
    const inicio = Math.max(0, Number(q.offset) || 0);
    const limite = Math.min(500, Math.max(1, Number(q.limit) || 50));
    return { total: lista.length, contagem, data: lista.slice(inicio, inicio + limite) };
}

async function linhasDaEmpresa(empresaId, ids) {
    return consultar(`${SELECT()} WHERE API = '${API}' AND EMPRESA_ID = :empresa AND ID IN (:ids)`, { empresa: Number(empresaId), ids });
}

/** Exclui as linhas (as de retorno ficam marcadas como avisadas, para a varredura não as pôr de volta). */
async function excluir(linhas) {
    await require('./retorno').aoExcluir(linhas);
    await executar(`DELETE FROM ${B('principal')}.pendencias_integracao WHERE API = '${API}' AND ID IN (:ids)`, { ids: linhas.map((l) => Number(l.id)) });
}

/**
 * Uma rodada de uma empresa (rotina e "Sincronizar agora"), na ordem aprovada: 1) importa os pedidos (se ligados), para o
 * estoque enviado em seguida já descontar os pedidos novos (o desktop exigia sincronizar os dados até 5 minutos depois
 * dos pedidos; aqui é na mesma rodada); 2) varredura do retorno (confirmação, nota, rastreio, entrega); 3) fila.
 * opcoes: { pedidos (padrão true), fila (padrão true), req, http }.
 */
async function rodada(conf, { pedidos = true, fila = true, req = null, http = null } = {}) {
    const r = { pedidos: null, varredura: null, fila: null };
    if (pedidos && (conf.flags.sincronizar_pedidos || conf.flags.sincronizar_orcamentos || conf.flags.sincronizar_cancelados)) {
        try { r.pedidos = await require('./pedidos').importar(conf, { req, http: http ? http(conf) : null }); } catch (erro) { r.pedidos = { erro: erro.message }; }
    }
    if (fila) {
        try { r.varredura = await require('./retorno').varrer(conf); } catch (erro) { r.varredura = { erro: erro.message }; }
        r.fila = await processar({ empresaId: conf.empresaId, req, http });
    }
    return r;
}

/** Rotina agendada (cron.js): uma rodada por empresa da web com a integração automática ligada. */
async function rotina(empresas) {
    for (const conf of empresas) {
        try {
            const r = await rodada(conf);
            const p = r.pedidos && !r.pedidos.erro ? `${r.pedidos.lidos} pedido(s) lido(s), ${r.pedidos.importados} importado(s); ` : (r.pedidos && r.pedidos.erro ? `pedidos: ${r.pedidos.erro}; ` : '');
            if (r.fila && (r.fila.processadas || p)) console.log(`[plug4market] empresa ${conf.empresaId}: ${p}fila: ${r.fila.processadas} pendência(s), ${r.fila.enviadas} enviada(s), ${r.fila.erros} com erro`);
        } catch (erro) {
            console.error(`[plug4market] rodada da empresa ${conf.empresaId}:`, erro.message);
        }
    }
}

module.exports = {
    API, MAX_TENTATIVAS, ESPERAS_MINUTOS, OBJETOS_WEB, NOMES_OBJETO, processar, rodada, rotina, listar, linhasDaEmpresa, excluir, enviarLinha,
    notificarEsgotadas, situacao, podeTentar, tentativasDe, paraTela, lerJson, registrar,
};
