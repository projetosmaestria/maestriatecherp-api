const { QueryTypes } = require('sequelize');

/*
 * API Distribuidor — fila de envio dos produtos: ${DB_PREFIX}_principal.pendencias_integracao com API = 'DISTRIBUIDOR' e
 * OBJETO = 'PRODUTO' (ID_OBJETO = produto, prioridade 1), como o desktop (uFuncoesIntegracoes.pas). O envio (produtos.js)
 * leva o ESTADO ATUAL do produto (nome, situação, preço e estoque): várias mudanças viram um envio só.
 *
 * Só as empresas com a integração ligada e PROCESSADO_POR = 'WEB'. Outro objeto fica parado como "não enviado pela
 * integração" para o usuário excluir. Tentativas: sucesso apaga a linha (só se ninguém a renovou durante o envio); erro conta
 * em CONTEUDO_JSON.tentativas, com nova tentativa depois de 5, 15, 60 e 240 minutos, até MAX_TENTATIVAS; depois fica para o
 * usuário (reenviar 1069.03 ou excluir 1069.04). Erro definitivo (configuração faltando) vai direto para o usuário. Quando
 * esgota, o sino avisa quem tem a 1069.03 e a empresa liberada, mais os supervisores. Uma rodada por base por vez.
 */

const API = 'DISTRIBUIDOR';
const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const POR_RODADA = 300;
const OBJETOS_WEB = ['PRODUTO'];
const NOMES_OBJETO = { PRODUTO: 'Produto' };

const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');
const B = (nome) => bancoEmpresa().banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB API DISTRIBUIDOR' };

function lerJson(v) {
    try { const o = JSON.parse(texto(Buffer.isBuffer(v) ? v.toString('utf8') : v) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
}

/** Tentativas que valem para a linha (zeradas se o SAX renovou a pendência depois da última tentativa). */
function tentativasDe(p) {
    const c = lerJson(p.conteudo);
    if (!c.cadastro || texto(c.cadastro) !== texto(p.data_cadastro)) return 0;
    return Number(c.tentativas) || 0;
}

/** Situação da linha para a tela e para a rotina: aguardando | com_erro | esgotada | nao_enviado. */
function situacao(p) {
    if (!OBJETOS_WEB.includes(p.objeto)) return 'nao_enviado';
    const c = lerJson(p.conteudo);
    if (!texto(p.resultado) || c.aguardar) return 'aguardando';
    if (c.definitivo && texto(c.cadastro) === texto(p.data_cadastro)) return 'esgotada';
    if (tentativasDe(p) >= MAX_TENTATIVAS) return 'esgotada';
    return 'com_erro';
}

/** A rotina pode tentar agora? (manual = sempre, exceto objeto que a integração não envia) */
function podeTentar(p, { manual = false, agora = Date.now() } = {}) {
    const s = situacao(p);
    if (s === 'nao_enviado') return false;
    if (manual) return true;
    if (s === 'esgotada') return false;
    if (!texto(p.resultado)) return true;
    const c = lerJson(p.conteudo);
    const ultima = p.data_integracao ? Date.parse(`${texto(p.data_integracao).replace(' ', 'T')}`) : 0;
    const espera = c.aguardar ? 15 : ESPERAS_MINUTOS[Math.max(0, Math.min(ESPERAS_MINUTOS.length - 1, tentativasDe(p) - 1))];
    return !ultima || agora - ultima >= espera * 60000;
}

/** Trava nomeada por base: uma rodada da fila por vez (rotina e botões). */
async function comTrava(trabalho) {
    const nome = `${bancoEmpresa().prefixo()}_saxweb_distribuidor_fila`;
    const trava = await db().transaction();
    try {
        const [r] = await db().query('SELECT GET_LOCK(:nome, 0) AS ok', { type: QueryTypes.SELECT, replacements: { nome }, transaction: trava });
        if (Number(r.ok) !== 1) return { ocupado: true, processadas: 0, enviadas: 0, erros: 0, itens: [] };
        return await trabalho();
    } finally {
        await db().query('SELECT RELEASE_LOCK(:nome)', { replacements: { nome }, transaction: trava }).catch(() => {});
        await trava.commit().catch(() => {});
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
            await require('../../../utils/auditoria').logDesktop(reqSistema(req), '5', `O OBJETO ${p.objeto} - ID: ${p.id_objeto} -API Distribuidor- FOI INTEGRADO COM SUCESSO (MaestriaTech): ${r.mensagem}`.slice(0, 1000)).catch(() => {});
        }
        return false;
    }
    const anterior = tentativasDe(p);
    const conteudo = {
        origem: 'SAXWEB', cadastro: p.data_cadastro, tentativas: r.aguardar ? anterior : (r.definitivo ? MAX_TENTATIVAS : anterior + 1),
        ...(r.aguardar ? { aguardar: true } : {}), ...(r.definitivo ? { definitivo: true } : {}),
    };
    await executar(`UPDATE ${B('principal')}.pendencias_integracao SET RESULTADO = :resultado, DATA_INTEGRACAO = NOW(), ID_USUARIO = :usuario, CONTEUDO_JSON = :json
        WHERE ID = :id`, { resultado: String(r.mensagem || 'erro').slice(0, 2000), usuario: req && Number(req.userId) > 0 ? Number(req.userId) : null, json: JSON.stringify(conteudo), id: p.id });
    return !r.aguardar && anterior < MAX_TENTATIVAS && conteudo.tentativas >= MAX_TENTATIVAS;
}

/**
 * Avisa no sino que pendências da empresa esgotaram as tentativas: usuários ativos com a 1069.03 (Enviar
 * produtos) e a empresa liberada (usuario_filial), mais os supervisores. Falha aqui só vai para o console.
 */
async function notificarEsgotadas(empresa, linhas) {
    if (!linhas.length) return 0;
    try {
        const usuarios = await consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${B('publico')}.cad_vend v
            WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
              AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${B('principal')}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = '1069.03')
                AND EXISTS (SELECT 1 FROM ${B('principal')}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`, { empresa: Number(empresa) });
        if (!usuarios.length) return 0;
        const notificacao = require('../../../utils/notificacao');
        const lista = linhas.slice(0, 10).map((l) => `- ${NOMES_OBJETO[l.p.objeto] || l.p.objeto} ${l.p.produto || l.p.id_objeto}: ${l.r.mensagem}`).join('\n');
        const titulo = `API Distribuidor: ${linhas.length} produto(s) não enviado(s) (empresa ${empresa})`;
        let n = 0;
        for (const { usuario } of usuarios) {
            await notificacao.criar(usuario, {
                tipo: 'DISTRIBUIDOR_FILA', titulo, link: `param/integracoes/distribuidor/${Number(empresa)}`, registroTabela: 'pendencias_integracao', registroId: String(linhas[0].p.id),
                mensagem: `${linhas.length} pendência(s) da fila de envio ao distribuidor esgotaram as tentativas automáticas e esperam você reenviar ou excluir (Integrações > API Distribuidor > Fila de envio):\n${lista}${linhas.length > 10 ? `\n... e mais ${linhas.length - 10}` : ''}`,
            });
            n += 1;
        }
        return n;
    } catch (erro) {
        console.error(`[distribuidor] notificação da fila (empresa ${empresa}):`, erro.message);
        return 0;
    }
}

function resultadoDoErro(erro) {
    const { ErroDistribuidor } = require('./cliente_http');
    if (erro && (erro.definitivo || erro.configuracao)) return { ok: false, definitivo: true, mensagem: `Não enviado: ${erro.message}.` };
    if (erro instanceof ErroDistribuidor) return { ok: false, mensagem: `Não enviado: ${erro.message}.` };
    return { ok: false, mensagem: `Erro ao enviar: ${erro && erro.message ? erro.message : erro}` };
}

/** Envia as linhas de uma empresa. Devolve [{ p, r }]. */
async function enviarGrupo(conf, http, linhas) {
    if (!conf.enviarProdutos) return linhas.map((p) => ({ p, r: { ok: true, nada: true, mensagem: 'envio de produtos desligado na integração' } }));
    const resultados = [];
    for (const p of linhas) {
        p.produto = Number(p.id_objeto) || 0;
        try { resultados.push({ p, r: await require('./produtos').enviar(conf, http, p.produto) }); } catch (erro) { resultados.push({ p, r: resultadoDoErro(erro) }); }
    }
    return resultados;
}

/**
 * Processa a fila. opcoes: { empresaId, ids (escolhidas na tela), manual (tela: tenta também as esgotadas), req,
 * http (testes: conf → cliente), configuracoes (testes) }. Devolve { processadas, enviadas, erros, itens }.
 */
async function processar({ empresaId = 0, ids = [], manual = false, req = null, http = null, configuracoes = null } = {}) {
    return comTrava(async () => {
        const filtros = ["API = 'DISTRIBUIDOR'", 'OBJETO IN (:objetos)'];
        const repl = { objetos: OBJETOS_WEB };
        if (Number(empresaId) > 0) { filtros.push('EMPRESA_ID = :empresa'); repl.empresa = Number(empresaId); }
        const lista = (ids || []).map(Number).filter((n) => n > 0);
        if (lista.length) { filtros.push('ID IN (:ids)'); repl.ids = lista; }
        const pendencias = await consultar(`${SELECT()} WHERE ${filtros.join(' AND ')} ORDER BY PRIORIDADE, DATA_CADASTRO, ID LIMIT ${POR_RODADA}`, repl);
        const resumo = { processadas: 0, enviadas: 0, erros: 0, itens: [] };
        const confs = new Map();
        const confDe = async (e) => {
            if (!confs.has(e)) confs.set(e, configuracoes ? configuracoes(e) : await require('./configuracao').configuracao(e));
            return confs.get(e);
        };
        const grupos = new Map();
        for (const p of pendencias) {
            if (!podeTentar(p, { manual })) continue;
            const conf = await confDe(p.empresa);
            if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
                if (manual) {
                    resumo.processadas += 1; resumo.erros += 1;
                    resumo.itens.push({ id: p.id, objeto: p.objeto, id_objeto: Number(p.id_objeto), empresa: Number(p.empresa), ok: false, mensagem: 'A integração desta empresa está desligada ou é processada pelo MaestriaTech desktop.' });
                }
                continue;
            }
            const chave = Number(p.empresa);
            if (!grupos.has(chave)) grupos.set(chave, { conf, linhas: [] });
            grupos.get(chave).linhas.push(p);
        }
        const esgotadas = new Map();
        for (const g of grupos.values()) {
            const cliente = http ? http(g.conf) : require('./cliente_http').criarCliente(g.conf, { origem: 'produto' });
            const resultados = await enviarGrupo(g.conf, cliente, g.linhas);
            for (const { p, r } of resultados) {
                resumo.processadas += 1;
                if (r.ok) resumo.enviadas += 1; else resumo.erros += 1;
                if (await registrar(p, r, req)) {
                    if (!esgotadas.has(Number(p.empresa))) esgotadas.set(Number(p.empresa), []);
                    esgotadas.get(Number(p.empresa)).push({ p, r });
                }
                resumo.itens.push({ id: p.id, objeto: p.objeto, id_objeto: Number(p.id_objeto), produto_id: p.produto || null, empresa: Number(p.empresa), ok: !!r.ok, aguardar: !!r.aguardar, mensagem: r.mensagem });
            }
        }
        for (const [empresa, linhas] of esgotadas) resumo.notificados = (resumo.notificados || 0) + await notificarEsgotadas(empresa, linhas);
        return resumo;
    });
}

/** Enfileira produtos da empresa ("Enviar agora" do produto e "Enviar todos os produtos"). Devolve quantos. */
async function enfileirar(conf, produtos) {
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    for (let k = 0; k < lista.length; k += 500) {
        await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
            VALUES ${lista.slice(k, k + 500).map((id) => `(${id}, 'PRODUTO', 'DISTRIBUIDOR', NOW(), ${Number(conf.empresaId)}, 1, '', 0, '')`).join(', ')}
            ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`);
    }
    return lista.length;
}

// ------------------------------------------------------------------------------------------------ tela

function paraTela(p) {
    const s = situacao(p);
    return {
        id: Number(p.id), objeto: p.objeto, objeto_nome: NOMES_OBJETO[p.objeto] || p.objeto, id_objeto: Number(p.id_objeto), empresa: Number(p.empresa),
        prioridade: Number(p.prioridade) || 0, valor: p.valor || '', resultado: texto(p.resultado), data_cadastro: p.data_cadastro, data_integracao: p.data_integracao,
        tentativas: tentativasDe(p), situacao: s, descricao: p.descricao || '', produto_id: Number(p.produto_id) || null,
        situacao_nome: { aguardando: 'Aguardando envio', com_erro: 'Com erro (nova tentativa automática)', esgotada: 'Com erro (aguarda você)', nao_enviado: 'Não enviado pela integração (exclua)' }[s],
        pode_reenviar: s !== 'nao_enviado',
    };
}

const PRODUTO = () => "IF(q.OBJETO = 'PRODUTO', q.ID_OBJETO, NULL)";
const DESCRICAO = () => `IF(q.OBJETO = 'PRODUTO', (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_prod WHERE CODIGO = q.ID_OBJETO), '')`;

/** Lista da tela (situacao, objeto, busca, offset, limit). */
async function listar(empresaId, q = {}) {
    const onde = ["q.API = 'DISTRIBUIDOR'", 'q.EMPRESA_ID = :empresa'];
    const repl = { empresa: Number(empresaId) };
    if (texto(q.objeto)) { onde.push('q.OBJETO = :objeto'); repl.objeto = texto(q.objeto).toUpperCase(); }
    if (texto(q.busca)) { onde.push(`(CAST(q.ID_OBJETO AS CHAR) = :exato OR CAST(${PRODUTO()} AS CHAR) = :exato OR q.RESULTADO LIKE :busca OR ${DESCRICAO()} LIKE :busca)`); repl.exato = texto(q.busca); repl.busca = `%${texto(q.busca)}%`; }
    const linhas = await consultar(`SELECT q.ID AS id, q.OBJETO AS objeto, q.ID_OBJETO AS id_objeto, q.EMPRESA_ID AS empresa, q.PRIORIDADE AS prioridade, q.VALOR AS valor,
            q.RESULTADO AS resultado, q.CONTEUDO_JSON AS conteudo, DATE_FORMAT(q.DATA_CADASTRO, '%Y-%m-%d %H:%i:%s') AS data_cadastro,
            IF(q.DATA_INTEGRACAO > '1900-01-01', DATE_FORMAT(q.DATA_INTEGRACAO, '%Y-%m-%d %H:%i:%s'), NULL) AS data_integracao, ${DESCRICAO()} AS descricao, ${PRODUTO()} AS produto_id
          FROM ${B('principal')}.pendencias_integracao q WHERE ${onde.join(' AND ')} ORDER BY q.PRIORIDADE, q.DATA_CADASTRO, q.ID LIMIT 5000`, repl);
    let lista = linhas.map(paraTela);
    const situacoes = texto(q.situacao).split(',').map(texto).filter(Boolean);
    const contagem = { total: lista.length, aguardando: 0, com_erro: 0, esgotada: 0, nao_enviado: 0 };
    lista.forEach((l) => { contagem[l.situacao] += 1; });
    if (situacoes.length) lista = lista.filter((l) => situacoes.includes(l.situacao));
    const total = lista.length;
    const inicio = Math.max(0, Number(q.offset) || 0);
    const limite = Math.min(500, Math.max(1, Number(q.limit) || 50));
    return { total, contagem, data: lista.slice(inicio, inicio + limite) };
}

async function linhasDaEmpresa(empresaId, ids) {
    return consultar(`${SELECT()} WHERE API = 'DISTRIBUIDOR' AND EMPRESA_ID = :empresa AND ID IN (:ids)`, { empresa: Number(empresaId), ids });
}

/** Exclui as linhas escolhidas na tela. */
async function excluir(linhas) {
    await executar(`DELETE FROM ${B('principal')}.pendencias_integracao WHERE API = 'DISTRIBUIDOR' AND ID IN (:ids)`, { ids: linhas.map((l) => Number(l.id)) });
}

/** Rotina a cada minuto. */
async function rotina() {
    const r = await processar({});
    if (r.processadas) console.log(`[distribuidor] fila: ${r.processadas} produto(s), ${r.enviadas} enviado(s), ${r.erros} com erro`);
    return r;
}

module.exports = {
    API, MAX_TENTATIVAS, ESPERAS_MINUTOS, OBJETOS_WEB, NOMES_OBJETO, processar, enfileirar, listar, linhasDaEmpresa, excluir, rotina, notificarEsgotadas, situacao, podeTentar,
    tentativasDe, paraTela, enviarGrupo, lerJson,
};
