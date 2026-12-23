const { QueryTypes } = require('sequelize');

/*
 * Commerceplus — fila de envio à loja pela web: ${DB_PREFIX}_principal.pendencias_integracao com API = 'COMMERCEPLUS',
 * no formato e com as prioridades do desktop (InserePendenciaIntegracaoCommerceplus, uFuncoesIntegracoes.pas):
 *   PRODUTO (5)                  ID_OBJETO = produto                  catalogo.js
 *   PRECO_PRODUTO (7)            ID_OBJETO = produto                  precos.js
 *   ESTOQUE_PRODUTO (8)          ID_OBJETO = prod_setor.CODIGO        estoque.js
 *   NOTA_FISCAL (13), XML_NOTA_FISCAL (14), RASTREIO_TRANSPORTADORA (15)   retorno.js
 *
 * Só as empresas com a integração ligada e PROCESSADO_POR = 'WEB' (as demais continuam com o desktop). O envio olha o
 * ESTADO ATUAL do registro: várias mudanças viram um envio só (o mesmo produto em vários setores vai uma vez). Outro objeto
 * fica parado como "não enviado pela integração" para o usuário excluir.
 *
 * Tentativas: sucesso apaga a linha (só se ninguém a renovou durante o envio: DATA_CADASTRO igual à lida); erro grava
 * RESULTADO e DATA_INTEGRACAO e conta em CONTEUDO_JSON.tentativas, com nova tentativa automática depois de 5, 15, 60 e
 * 240 minutos, até MAX_TENTATIVAS (o desktop tentava para sempre); depois fica para o usuário (reenviar 433.53 ou
 * excluir 433.55 na tela da integração). Erro definitivo (configuração faltando) vai direto para o usuário. Quando uma
 * pendência esgota as tentativas, o sino avisa (uma notificação por empresa por rodada) os usuários com a 433.53 e a
 * empresa liberada, mais os supervisores. Uma pendência que o SAX renova depois do erro volta a ter as 5 tentativas. Uma
 * rodada por base por vez (trava nomeada GET_LOCK).
 */

const API = 'COMMERCEPLUS';
const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const POR_RODADA = 300;
const OBJETOS_WEB = ['PRODUTO', 'PRECO_PRODUTO', 'ESTOQUE_PRODUTO', 'NOTA_FISCAL', 'XML_NOTA_FISCAL', 'RASTREIO_TRANSPORTADORA'];
const PRIORIDADES = { PRODUTO: 5, PRECO_PRODUTO: 7, ESTOQUE_PRODUTO: 8, NOTA_FISCAL: 13, XML_NOTA_FISCAL: 14, RASTREIO_TRANSPORTADORA: 15 };
const NOMES_OBJETO = {
    PRODUTO: 'Cadastro do produto', PRECO_PRODUTO: 'Preço do produto', ESTOQUE_PRODUTO: 'Estoque do produto', NOTA_FISCAL: 'Nota fiscal',
    XML_NOTA_FISCAL: 'XML da nota fiscal', RASTREIO_TRANSPORTADORA: 'Rastreio', GRADE: 'Grade', STATUS_PEDIDO: 'Situação do pedido',
};

const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');
const B = (nome) => bancoEmpresa().banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB COMMERCEPLUS' };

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
    const nome = `${bancoEmpresa().prefixo()}_saxweb_commerceplus_fila`;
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
            await require('../../../utils/auditoria').logDesktop(reqSistema(req), '5', `O OBJETO ${p.objeto} - ID: ${p.id_objeto} -Commerceplus- FOI INTEGRADO COM SUCESSO (MaestriaTech): ${r.mensagem}`.slice(0, 1000)).catch(() => {});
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
 * Avisa no sino que pendências da empresa esgotaram as tentativas: usuários ativos com a 433.53 (Integrar
 * Objetos Commerceplus) e a empresa liberada (usuario_filial), mais os supervisores. Falha aqui só vai para o console.
 */
async function notificarEsgotadas(empresa, linhas) {
    if (!linhas.length) return 0;
    try {
        const usuarios = await consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${B('publico')}.cad_vend v
            WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
              AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${B('principal')}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = '433.53')
                AND EXISTS (SELECT 1 FROM ${B('principal')}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`, { empresa: Number(empresa) });
        if (!usuarios.length) return 0;
        const notificacao = require('../../../utils/notificacao');
        const lista = linhas.slice(0, 10).map((l) => `- ${NOMES_OBJETO[l.p.objeto] || l.p.objeto} ${l.p.produto || l.p.id_objeto}: ${l.r.mensagem}`).join('\n');
        const titulo = `Commerceplus: ${linhas.length} envio(s) à loja com erro (empresa ${empresa})`;
        let n = 0;
        for (const { usuario } of usuarios) {
            await notificacao.criar(usuario, {
                tipo: 'COMMERCEPLUS_FILA', titulo, link: `param/integracoes/commerceplus/${Number(empresa)}`, registroTabela: 'pendencias_integracao', registroId: String(linhas[0].p.id),
                mensagem: `${linhas.length} pendência(s) da fila de envio à Commerceplus esgotaram as tentativas automáticas e esperam você reenviar ou excluir (Parâmetros > Integrações > Commerceplus > Fila de envio à loja):\n${lista}${linhas.length > 10 ? `\n... e mais ${linhas.length - 10}` : ''}`,
            });
            n += 1;
        }
        return n;
    } catch (erro) {
        console.error(`[commerceplus] notificação da fila (empresa ${empresa}):`, erro.message);
        return 0;
    }
}

function resultadoDoErro(erro) {
    const { ErroCommerceplus } = require('./cliente_http');
    if (erro && (erro.definitivo || erro.configuracao)) return { ok: false, definitivo: true, mensagem: `Não enviado: ${erro.message}.` };
    if (erro instanceof ErroCommerceplus) return { ok: false, mensagem: `Não enviado: ${erro.message}.` };
    return { ok: false, mensagem: `Erro ao enviar: ${erro && erro.message ? erro.message : erro}` };
}

/** Produto de cada linha: o ID_OBJETO ou, no estoque, o produto do prod_setor. Grava em p.produto. */
async function descobrirProdutos(objeto, linhas) {
    if (objeto !== 'ESTOQUE_PRODUTO') { linhas.forEach((p) => { p.produto = Number(p.id_objeto) || 0; }); return; }
    const ids = [...new Set(linhas.map((p) => Number(p.id_objeto)).filter((n) => n > 0))];
    const ps = ids.length ? await consultar(`SELECT CODIGO AS id, PRODUTO AS produto FROM ${B('principal')}.prod_setor WHERE CODIGO IN (:ids)`, { ids }) : [];
    const mapa = new Map(ps.map((l) => [Number(l.id), Number(l.produto)]));
    linhas.forEach((p) => { p.produto = mapa.get(Number(p.id_objeto)) || 0; });
}

/** Envia um grupo de linhas da mesma empresa e do mesmo objeto. Devolve [{ p, r }]. */
async function enviarGrupo(conf, http, objeto, linhas) {
    const LIGADO = { PRODUTO: ['integrarProduto', 'cadastro'], ESTOQUE_PRODUTO: ['integrarEstoque', 'estoque'], PRECO_PRODUTO: ['integrarPreco', 'preço'] }[objeto];
    if (LIGADO) {
        if (!conf[LIGADO[0]]) return linhas.map((p) => ({ p, r: { ok: true, nada: true, mensagem: `envio de ${LIGADO[1]} desligado na integração` } }));
        await descobrirProdutos(objeto, linhas);
        const produtos = [...new Set(linhas.map((p) => p.produto).filter((n) => n > 0))];
        let mapa = new Map();
        if (objeto === 'PRODUTO') {
            for (const produto of produtos) {
                try { mapa.set(produto, await require('./catalogo').enviarProduto(conf, http, produto)); } catch (erro) { mapa.set(produto, resultadoDoErro(erro)); }
            }
        } else {
            try {
                if (produtos.length) mapa = await require(objeto === 'ESTOQUE_PRODUTO' ? './estoque' : './precos').enviar(conf, http, produtos);
            } catch (erro) {
                return linhas.map((p) => ({ p, r: resultadoDoErro(erro) }));
            }
        }
        return linhas.map((p) => ({ p, r: p.produto ? (mapa.get(p.produto) || { ok: false, mensagem: 'sem resultado' }) : { ok: true, nada: true, mensagem: 'produto não encontrado no MaestriaTech: nada a enviar' } }));
    }
    const funcao = { NOTA_FISCAL: 'processarNota', XML_NOTA_FISCAL: 'processarXml', RASTREIO_TRANSPORTADORA: 'processarRastreio' }[objeto];
    if (!funcao) return linhas.map((p) => ({ p, r: { ok: false, definitivo: true, mensagem: 'Objeto não enviado pela integração Commerceplus' } }));
    const resultados = [];
    for (const p of linhas) {
        try { resultados.push({ p, r: await require('./retorno')[funcao](conf, http, p.id_objeto) }); } catch (erro) { resultados.push({ p, r: resultadoDoErro(erro) }); }
    }
    return resultados;
}

/**
 * Processa a fila. opcoes: { empresaId, ids (escolhidas na tela), manual (tela: tenta também as esgotadas), req,
 * http (testes: conf → cliente), configuracoes (testes) }. Devolve { processadas, enviadas, erros, itens }.
 */
async function processar({ empresaId = 0, ids = [], manual = false, req = null, http = null, configuracoes = null } = {}) {
    return comTrava(async () => {
        const filtros = ["API = 'COMMERCEPLUS'", 'OBJETO IN (:objetos)'];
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
                resumo.itens.push({ id: p.id, objeto: p.objeto, id_objeto: Number(p.id_objeto), produto_id: p.produto || null, empresa: Number(p.empresa), ok: !!r.ok, aguardar: !!r.aguardar, mensagem: r.mensagem });
            }
        }
        for (const [empresa, linhas] of esgotadas) resumo.notificados = (resumo.notificados || 0) + await notificarEsgotadas(empresa, linhas);
        return resumo;
    });
}

/** Uma linha de prod_setor de cada produto, num setor da integração (é o ID_OBJETO do estoque no desktop): Map(produto → id). */
async function produtosNoSetor(conf, produtos) {
    const linhas = await consultar(`SELECT ps.PRODUTO AS produto, MIN(ps.CODIGO) AS id FROM ${B('principal')}.prod_setor ps
          JOIN ${B('principal')}.integracao_commerceplus_setor_e s ON s.SETOR_ESTOQUE_ID = ps.SETOR AND s.INTEGRACAO_COMMERCEPLUS_ID = :integracao
         WHERE ps.PRODUTO IN (:produtos) GROUP BY ps.PRODUTO`, { integracao: Number(conf.id) || 0, produtos });
    return new Map(linhas.map((l) => [Number(l.produto), Number(l.id)]));
}

/**
 * Enfileira cadastro, estoque e/ou preço de produtos da empresa (conferência noturna, "Enviar estoque e preço de todos",
 * "enviar agora" do produto, pedido importado). Devolve { produto, estoque, preco }. Produto que nunca teve estoque nos
 * setores da integração não tem linha de prod_setor: não entra no estoque.
 */
async function enfileirarProdutos(conf, produtos, { estoque = true, preco = true, cadastro = false } = {}) {
    const r = { produto: 0, estoque: 0, preco: 0 };
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const empresa = Number(conf.empresaId);
    const inserir = async (objeto, ids) => {
        if (!ids.length) return 0;
        await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
            VALUES ${ids.map((id) => `(${Number(id)}, '${objeto}', 'COMMERCEPLUS', NOW(), ${empresa}, ${PRIORIDADES[objeto]}, '', 0, '')`).join(', ')}
            ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`);
        return ids.length;
    };
    for (let k = 0; k < lista.length; k += 500) {
        const lote = lista.slice(k, k + 500);
        if (cadastro && conf.integrarProduto) r.produto += await inserir('PRODUTO', lote);
        if (estoque && conf.integrarEstoque) r.estoque += await inserir('ESTOQUE_PRODUTO', [...(await produtosNoSetor(conf, lote)).values()]);
        if (preco && conf.integrarPreco && conf.tabelaPrecoProduto) r.preco += await inserir('PRECO_PRODUTO', lote);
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
    await executar(`UPDATE ${B('principal')}.integracao_commerceplus SET ULTIMA_CONFERENCIA = NOW() WHERE EMPRESA_ID = :empresa`, { empresa: conf.empresaId });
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

const PRODUTO = () => `CASE WHEN q.OBJETO IN ('PRECO_PRODUTO', 'PRODUTO') THEN q.ID_OBJETO
    WHEN q.OBJETO = 'ESTOQUE_PRODUTO' THEN (SELECT PRODUTO FROM ${B('principal')}.prod_setor WHERE CODIGO = q.ID_OBJETO) ELSE NULL END`;
const DESCRICAO = () => `CASE WHEN q.OBJETO IN ('PRECO_PRODUTO', 'PRODUTO') THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_prod WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'ESTOQUE_PRODUTO' THEN (SELECT TRIM(cp.DESCRICAO) FROM ${B('principal')}.prod_setor ps JOIN ${B('publico')}.cad_prod cp ON cp.CODIGO = ps.PRODUTO WHERE ps.CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO IN ('NOTA_FISCAL', 'XML_NOTA_FISCAL') THEN (SELECT CONCAT('Nota ', NUMERO_NF, ' - pedido ', PEDIDO) FROM ${B('principal')}.cad_nf WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'RASTREIO_TRANSPORTADORA' THEN (SELECT CONCAT('Rastreio ', IFNULL(COD_RASTREIO, '')) FROM ${B('principal')}.codigo_rastreamento WHERE CODIGO = q.ID_OBJETO) ELSE '' END`;

/** Lista da tela (situacao, objeto, busca, offset, limit). */
async function listar(empresaId, q = {}) {
    const onde = ["q.API = 'COMMERCEPLUS'", 'q.EMPRESA_ID = :empresa'];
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
    return consultar(`${SELECT()} WHERE API = 'COMMERCEPLUS' AND EMPRESA_ID = :empresa AND ID IN (:ids)`, { empresa: Number(empresaId), ids });
}

/** Exclui as linhas escolhidas na tela (nota, XML e rastreio excluídos não voltam pela varredura). */
async function excluir(linhas) {
    await require('./retorno').aoExcluir(linhas);
    await executar(`DELETE FROM ${B('principal')}.pendencias_integracao WHERE API = 'COMMERCEPLUS' AND ID IN (:ids)`, { ids: linhas.map((l) => Number(l.id)) });
}

/** Rotina a cada minuto: põe na fila as notas e os rastreios novos e envia a fila das empresas da web. */
async function rotina(empresas = []) {
    for (const conf of empresas) {
        try { await require('./retorno').varrer(conf); } catch (erro) { console.error(`[commerceplus] varredura do retorno (empresa ${conf.empresaId}):`, erro.message); }
    }
    const r = await processar({});
    if (r.processadas) console.log(`[commerceplus] fila: ${r.processadas} pendência(s), ${r.enviadas} enviada(s), ${r.erros} com erro`);
    return r;
}

/** Rotina noturna: conferência das empresas que a ligaram. */
async function rotinaNoturna(empresas) {
    for (const conf of empresas.filter((c) => c.conferenciaNoturna)) {
        try {
            const r = await conferir(conf);
            console.log(`[commerceplus] conferência noturna da empresa ${conf.empresaId}: ${r.estoque} estoque(s) e ${r.preco} preço(s) na fila`);
        } catch (erro) { console.error(`[commerceplus] conferência noturna (empresa ${conf.empresaId}):`, erro.message); }
    }
}

module.exports = {
    API, MAX_TENTATIVAS, ESPERAS_MINUTOS, OBJETOS_WEB, PRIORIDADES, NOMES_OBJETO, processar, conferir, enfileirarProdutos, listar, linhasDaEmpresa, excluir, produtosNoSetor,
    rotina, rotinaNoturna, notificarEsgotadas, situacao, podeTentar, tentativasDe, paraTela, enviarGrupo, lerJson,
};
