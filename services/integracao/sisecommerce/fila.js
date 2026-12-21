const { QueryTypes } = require('sequelize');

/*
 * SIS eCommerce — fila de envio à loja pela web: ${DB_PREFIX}_principal.pendencias_integracao com API = 'SISECOMMERCE',
 * no formato do desktop (InserePendenciaIntegracaoSISeCommerce, uFuncoesIntegracoes.pas): OBJETO, ID_OBJETO = produto,
 * EMPRESA_ID, PRIORIDADE (1 preço, 2 estoque), VALOR vazio. Mesmo desenho da fila da Loja Integrada.
 *
 * Só as empresas com a integração ligada e PROCESSADO_POR = 'WEB' (as demais continuam com o desktop). O envio olha o
 * ESTADO ATUAL do produto (estoque e preço de agora): várias mudanças viram um envio só.
 *
 * Objetos enviados: ESTOQUE_PRODUTO (estoque.js) e PRECO_PRODUTO (precos.js) — os únicos que o desktop envia à SIS. Se
 * aparecer outro objeto, fica parado como "não enviado pela integração" para o usuário excluir.
 *
 * Tentativas: sucesso apaga a linha (só se ninguém a renovou durante o envio: DATA_CADASTRO igual à lida); erro grava
 * RESULTADO e DATA_INTEGRACAO e conta em CONTEUDO_JSON.tentativas, com nova tentativa automática depois de 5, 15, 60 e
 * 240 minutos, até MAX_TENTATIVAS (o desktop tentava para sempre); depois fica para o usuário (reenviar 433.71 ou
 * excluir 433.73 na tela da integração). Erro definitivo (código que não existe na loja, configuração faltando) vai
 * direto para o usuário. Quando uma pendência esgota as tentativas, o sino avisa (uma notificação por empresa por
 * rodada) os usuários com a 433.71 e a empresa liberada, mais os supervisores. Uma pendência que o SAX renova depois do
 * erro volta a ter as 5 tentativas. Uma rodada por base por vez (trava nomeada GET_LOCK).
 */

const API = 'SISECOMMERCE';
const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const POR_RODADA = 300;
const OBJETOS_WEB = ['ESTOQUE_PRODUTO', 'PRECO_PRODUTO'];
const PRIORIDADES = { PRECO_PRODUTO: 1, ESTOQUE_PRODUTO: 2 };
const NOMES_OBJETO = {
    ESTOQUE_PRODUTO: 'Estoque do produto', PRECO_PRODUTO: 'Preço do produto', NOTA_FISCAL: 'Nota fiscal', RASTREIO_TRANSPORTADORA: 'Rastreio',
    STATUS_PEDIDO: 'Situação do pedido', PRODUTO: 'Produto', FOTO_PRODUTO: 'Fotos do produto', MARCA_PRODUTO: 'Marca', GRUPO_PRODUTO: 'Grupo',
    SUBGRUPO_PRODUTO: 'Subgrupo', GRADE: 'Grade', CARACTERISTICA_GRADE: 'Característica da grade', SETOR_ESTOQUE: 'Setor de estoque',
};

const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');
const B = (nome) => bancoEmpresa().banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB SIS ECOMMERCE' };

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
    const nome = `${bancoEmpresa().prefixo()}_saxweb_sisecommerce_fila`;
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
            await require('../../../utils/auditoria').logDesktop(reqSistema(req), '5', `O OBJETO ${p.objeto} - ID: ${p.id_objeto} -SisEcommerce- FOI INTEGRADO COM SUCESSO (MaestriaTech): ${r.mensagem}`.slice(0, 1000)).catch(() => {});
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
 * Avisa no sino que pendências da empresa esgotaram as tentativas: usuários ativos com a 433.71 (Sincronizar dados SIS
 * eCommerce) e a empresa liberada (usuario_filial), mais os supervisores. Falha aqui só vai para o console.
 */
async function notificarEsgotadas(empresa, linhas) {
    if (!linhas.length) return 0;
    try {
        const usuarios = await consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${B('publico')}.cad_vend v
            WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
              AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${B('principal')}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = '433.71')
                AND EXISTS (SELECT 1 FROM ${B('principal')}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`, { empresa: Number(empresa) });
        if (!usuarios.length) return 0;
        const notificacao = require('../../../utils/notificacao');
        const lista = linhas.slice(0, 10).map((l) => `- ${NOMES_OBJETO[l.p.objeto] || l.p.objeto} ${l.p.id_objeto}: ${l.r.mensagem}`).join('\n');
        const titulo = `SIS eCommerce: ${linhas.length} envio(s) à loja com erro (empresa ${empresa})`;
        let n = 0;
        for (const { usuario } of usuarios) {
            await notificacao.criar(usuario, {
                tipo: 'SISECOMMERCE_FILA', titulo, link: `param/integracoes/sisecommerce/${Number(empresa)}`, registroTabela: 'pendencias_integracao', registroId: String(linhas[0].p.id),
                mensagem: `${linhas.length} pendência(s) da fila de envio à SIS eCommerce esgotaram as tentativas automáticas e esperam você reenviar ou excluir (Parâmetros > Integrações > SIS eCommerce > Fila de envio à loja):\n${lista}${linhas.length > 10 ? `\n... e mais ${linhas.length - 10}` : ''}`,
            });
            n += 1;
        }
        return n;
    } catch (erro) {
        console.error(`[sisecommerce] notificação da fila (empresa ${empresa}):`, erro.message);
        return 0;
    }
}

function resultadoDoErro(erro) {
    const { ErroSisEcommerce } = require('./cliente_http');
    if (erro && (erro.definitivo || erro.configuracao)) return { ok: false, definitivo: true, mensagem: `Não enviado: ${erro.message}.` };
    if (erro instanceof ErroSisEcommerce) return { ok: false, mensagem: `Não enviado: ${erro.message}.` };
    return { ok: false, mensagem: `Erro ao enviar: ${erro && erro.message ? erro.message : erro}` };
}

/** Envia um grupo de linhas da mesma empresa e do mesmo objeto. Devolve [{ p, r }]. */
async function enviarGrupo(conf, http, objeto, linhas) {
    if (objeto === 'ESTOQUE_PRODUTO' || objeto === 'PRECO_PRODUTO') {
        const estoque = objeto === 'ESTOQUE_PRODUTO';
        const ligado = estoque ? conf.integrarEstoque : conf.integrarPreco;
        if (!ligado) return linhas.map((p) => ({ p, r: { ok: true, nada: true, mensagem: `envio de ${estoque ? 'estoque' : 'preço'} desligado na integração` } }));
        const produto = (p) => Number(p.id_objeto) || 0;
        const produtos = [...new Set(linhas.map(produto).filter((n) => n > 0))];
        let mapa = new Map();
        try {
            if (produtos.length) mapa = await require(estoque ? './estoque' : './precos').enviar(conf, http, produtos);
        } catch (erro) {
            return linhas.map((p) => ({ p, r: resultadoDoErro(erro) }));
        }
        return linhas.map((p) => {
            const cod = produto(p);
            if (!cod) return { p, r: { ok: true, nada: true, mensagem: 'sem produto: nada a enviar' } };
            return { p, r: mapa.get(cod) || { ok: false, mensagem: 'sem resultado' } };
        });
    }
    return linhas.map((p) => ({ p, r: { ok: false, definitivo: true, mensagem: 'Objeto não enviado pela integração SIS eCommerce' } }));
}

/**
 * Processa a fila. opcoes: { empresaId, ids (escolhidas na tela), manual (tela: tenta também as esgotadas), req,
 * http (testes: conf → cliente), configuracoes (testes) }. Devolve { processadas, enviadas, erros, itens }.
 */
async function processar({ empresaId = 0, ids = [], manual = false, req = null, http = null, configuracoes = null } = {}) {
    return comTrava(async () => {
        const filtros = ["API = 'SISECOMMERCE'", 'OBJETO IN (:objetos)'];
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
            const chave = `${p.empresa}:${p.objeto}`;
            if (!grupos.has(chave)) grupos.set(chave, { conf, objeto: p.objeto, linhas: [] });
            grupos.get(chave).linhas.push(p);
        }
        const ordem = [...grupos.values()].sort((a, b) => (PRIORIDADES[a.objeto] || 99) - (PRIORIDADES[b.objeto] || 99));
        const clientes = new Map();
        const esgotadas = new Map();
        for (const g of ordem) {
            if (!clientes.has(g.conf.empresaId)) clientes.set(g.conf.empresaId, http ? http(g.conf) : require('./cliente_http').criarCliente(g.conf, { origem: 'fila' }));
            const resultados = await enviarGrupo(g.conf, clientes.get(g.conf.empresaId), g.objeto, g.linhas);
            for (const { p, r } of resultados) {
                resumo.processadas += 1;
                if (r.ok) resumo.enviadas += 1; else resumo.erros += 1;
                if (await registrar(p, r, req)) {
                    if (!esgotadas.has(Number(p.empresa))) esgotadas.set(Number(p.empresa), []);
                    esgotadas.get(Number(p.empresa)).push({ p, r });
                }
                resumo.itens.push({ id: p.id, objeto: p.objeto, id_objeto: Number(p.id_objeto), empresa: Number(p.empresa), ok: !!r.ok, aguardar: !!r.aguardar, mensagem: r.mensagem });
            }
        }
        for (const [empresa, linhas] of esgotadas) resumo.notificados = (resumo.notificados || 0) + await notificarEsgotadas(empresa, linhas);
        return resumo;
    });
}

/**
 * Enfileira estoque e/ou preço de produtos da empresa (conferência noturna, "Enviar estoque e preço de todos" e "enviar
 * agora" do produto, pedido importado). Formato do desktop: ID_OBJETO = produto, VALOR vazio. Devolve { estoque, preco }.
 */
async function enfileirarProdutos(conf, produtos, { estoque = true, preco = true } = {}) {
    const r = { estoque: 0, preco: 0 };
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const inserir = async (valores) => {
        if (!valores.length) return;
        await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
            VALUES ${valores.join(', ')} ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`);
    };
    const empresa = Number(conf.empresaId);
    for (let k = 0; k < lista.length; k += 500) {
        const lote = lista.slice(k, k + 500);
        if (estoque && conf.integrarEstoque) {
            await inserir(lote.map((p) => `(${p}, 'ESTOQUE_PRODUTO', 'SISECOMMERCE', NOW(), ${empresa}, ${PRIORIDADES.ESTOQUE_PRODUTO}, '', 0, '')`));
            r.estoque += lote.length;
        }
        if (preco && conf.integrarPreco && conf.tabelaPrecoProduto) {
            await inserir(lote.map((p) => `(${p}, 'PRECO_PRODUTO', 'SISECOMMERCE', NOW(), ${empresa}, ${PRIORIDADES.PRECO_PRODUTO}, '', 0, '')`));
            r.preco += lote.length;
        }
    }
    return r;
}

/**
 * Conferência (noturna, ou "Enviar estoque e preço de todos" na tela): enfileira estoque e preço de todos os produtos
 * ligados da empresa. A rotina da fila envia nos minutos seguintes.
 */
async function conferir(conf) {
    const produtos = [...(await require('./estoque').idsLigados(conf.empresaId)).keys()];
    const r = await enfileirarProdutos(conf, produtos);
    await executar(`UPDATE ${B('principal')}.integracao_sisecommerce SET ULTIMA_CONFERENCIA = NOW() WHERE EMPRESA_ID = :empresa`, { empresa: conf.empresaId });
    return r;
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

const DESCRICAO = () => `CASE WHEN q.OBJETO IN ('ESTOQUE_PRODUTO', 'PRECO_PRODUTO', 'PRODUTO') THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_prod WHERE CODIGO = q.ID_OBJETO) ELSE '' END`;
const PRODUTO = () => `CASE WHEN q.OBJETO IN ('ESTOQUE_PRODUTO', 'PRECO_PRODUTO') THEN q.ID_OBJETO ELSE NULL END`;

/** Lista da tela (situacao, objeto, busca, offset, limit). */
async function listar(empresaId, q = {}) {
    const onde = ["q.API = 'SISECOMMERCE'", 'q.EMPRESA_ID = :empresa'];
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
    return consultar(`${SELECT()} WHERE API = 'SISECOMMERCE' AND EMPRESA_ID = :empresa AND ID IN (:ids)`, { empresa: Number(empresaId), ids });
}

/** Exclui as linhas escolhidas na tela. */
async function excluir(linhas) {
    await executar(`DELETE FROM ${B('principal')}.pendencias_integracao WHERE API = 'SISECOMMERCE' AND ID IN (:ids)`, { ids: linhas.map((l) => Number(l.id)) });
}

/** Rotina a cada minuto: envio da fila das empresas da web. */
async function rotina() {
    const r = await processar({});
    if (r.processadas) console.log(`[sisecommerce] fila: ${r.processadas} pendência(s), ${r.enviadas} enviada(s), ${r.erros} com erro`);
    return r;
}

/** Rotina noturna: conferência das empresas que a ligaram. */
async function rotinaNoturna(empresas) {
    for (const conf of empresas.filter((c) => c.conferenciaNoturna)) {
        try {
            const r = await conferir(conf);
            console.log(`[sisecommerce] conferência noturna da empresa ${conf.empresaId}: ${r.estoque} estoque(s) e ${r.preco} preço(s) na fila`);
        } catch (erro) { console.error(`[sisecommerce] conferência noturna (empresa ${conf.empresaId}):`, erro.message); }
    }
}

module.exports = {
    API, MAX_TENTATIVAS, ESPERAS_MINUTOS, OBJETOS_WEB, PRIORIDADES, NOMES_OBJETO, processar, conferir, enfileirarProdutos, listar, linhasDaEmpresa, excluir,
    rotina, rotinaNoturna, notificarEsgotadas, situacao, podeTentar, tentativasDe, paraTela, enviarGrupo, lerJson,
};
