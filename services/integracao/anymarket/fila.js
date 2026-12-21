const { QueryTypes } = require('sequelize');

/*
 * AnyMarket — fila de envio pela web (decisões 1 e 11): ${DB_PREFIX}_principal.pendencias_integracao com API = 'ANYMARKET',
 * no mesmo formato do desktop (InserePendenciaIntegracaoAnyMarket, uFuncoesIntegracoes.pas): OBJETO, ID_OBJETO,
 * EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id = 0. Mesmo desenho da fila da Loja Integrada.
 *
 * Só as empresas com a integração ligada e PROCESSADO_POR = 'WEB' (as demais continuam com o desktop). O envio olha o
 * ESTADO ATUAL do registro (estoque e preço de agora, nota e pedido de agora): várias mudanças viram um envio só.
 *
 * Objetos enviados pela web (prioridades do desktop): catálogo (etapa 2, catalogo.js) SETOR_ESTOQUE 0, MARCA_PRODUTO 5,
 * CATEGORIA_PRODUTO 6, GRUPO_PRODUTO 7, SUBGRUPO_PRODUTO 8, PRODUTO 9, FOTO_PRODUTO 13, GRADE 14 e FOTO_GRADE 15;
 * PRECO_PRODUTO 11 (ID_OBJETO = produto, precos.js), ESTOQUE_PRODUTO 12 (ID_OBJETO = linha de prod_setor, estoque.js),
 * STATUS_PEDIDO 17, XML_NOTA_FISCAL 18, NOTA_FISCAL 19 e RASTREIO_TRANSPORTADORA 20 (retorno.js). Objeto que a
 * integração não envia fica parado, marcado "não enviado" (a tela permite excluir).
 *
 * Tentativas: sucesso apaga a linha (só se ninguém a renovou durante o envio: DATA_CADASTRO igual à lida); erro grava
 * RESULTADO e DATA_INTEGRACAO e conta em CONTEUDO_JSON.tentativas, com nova tentativa automática depois de 5, 15, 60 e
 * 240 minutos, até MAX_TENTATIVAS (o desktop tentava para sempre); depois fica para o usuário (reenviar 433.50 ou excluir
 * 433.52 na tela da integração). Erro definitivo (código que não existe na AnyMarket, tabela de preço não configurada)
 * vai direto para o usuário. "Aguardar" (NF-e ainda não autorizada) não gasta tentativa. Quando uma pendência esgota as
 * tentativas, o sino avisa (uma notificação por empresa por rodada) os usuários com a 433.50 e a empresa liberada, mais
 * os supervisores. Uma rodada por base por vez (trava nomeada GET_LOCK).
 */

const API = 'ANYMARKET';
const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const POR_RODADA = 300;
const OBJETOS_CATALOGO = ['SETOR_ESTOQUE', 'MARCA_PRODUTO', 'CATEGORIA_PRODUTO', 'GRUPO_PRODUTO', 'SUBGRUPO_PRODUTO', 'PRODUTO', 'FOTO_PRODUTO', 'GRADE', 'FOTO_GRADE'];
const OBJETOS_WEB = [...OBJETOS_CATALOGO, 'PRECO_PRODUTO', 'ESTOQUE_PRODUTO', 'STATUS_PEDIDO', 'XML_NOTA_FISCAL', 'NOTA_FISCAL', 'RASTREIO_TRANSPORTADORA'];
const PRIORIDADES = {
    SETOR_ESTOQUE: 0, MARCA_PRODUTO: 5, CATEGORIA_PRODUTO: 6, GRUPO_PRODUTO: 7, SUBGRUPO_PRODUTO: 8, PRODUTO: 9, PRECO_PRODUTO: 11, ESTOQUE_PRODUTO: 12,
    FOTO_PRODUTO: 13, GRADE: 14, FOTO_GRADE: 15, STATUS_PEDIDO: 17, XML_NOTA_FISCAL: 18, NOTA_FISCAL: 19, RASTREIO_TRANSPORTADORA: 20,
};
const NOMES_OBJETO = {
    ESTOQUE_PRODUTO: 'Estoque do produto', PRECO_PRODUTO: 'Preço do produto', NOTA_FISCAL: 'Nota fiscal (faturado)', XML_NOTA_FISCAL: 'XML da nota fiscal',
    RASTREIO_TRANSPORTADORA: 'Rastreio (enviado/entregue)', STATUS_PEDIDO: 'Situação do pedido (cancelado)', PRODUTO: 'Produto', FOTO_PRODUTO: 'Fotos do produto',
    MARCA_PRODUTO: 'Marca', CATEGORIA_PRODUTO: 'Categoria', GRUPO_PRODUTO: 'Grupo', SUBGRUPO_PRODUTO: 'Subgrupo', GRADE: 'Grade', FOTO_GRADE: 'Fotos da grade',
    SETOR_ESTOQUE: 'Setor de estoque',
};

const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');
const B = (nome) => bancoEmpresa().banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB ANYMARKET' };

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
    // Renovada pelo SAX depois da última tentativa (cadastro alterado, "Enviar agora", produto ligado): vai já
    if (!c.aguardar && c.cadastro && texto(c.cadastro) !== texto(p.data_cadastro)) return true;
    const ultima = p.data_integracao ? Date.parse(`${texto(p.data_integracao).replace(' ', 'T')}`) : 0;
    const espera = c.aguardar ? 15 : ESPERAS_MINUTOS[Math.max(0, Math.min(ESPERAS_MINUTOS.length - 1, tentativasDe(p) - 1))];
    return !ultima || agora - ultima >= espera * 60000;
}

/** Trava nomeada por base: uma rodada da fila por vez (rotina e botões). */
async function comTrava(trabalho) {
    const nome = `${bancoEmpresa().prefixo()}_saxweb_anymarket_fila`;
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
            await require('../../../utils/auditoria').logDesktop(reqSistema(req), '5', `O OBJETO ${p.objeto} - ID: ${p.id_objeto} -AnyMarket- FOI INTEGRADO COM SUCESSO (MaestriaTech): ${r.mensagem}`.slice(0, 1000)).catch(() => {});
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
 * Avisa no sino que pendências da empresa esgotaram as tentativas: usuários ativos com a 433.50 (Integrar Objetos
 * AnyMarket) e a empresa liberada (usuario_filial), mais os supervisores. Falha aqui só vai para o console.
 */
async function notificarEsgotadas(empresa, linhas) {
    if (!linhas.length) return 0;
    try {
        const usuarios = await consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${B('publico')}.cad_vend v
            WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
              AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${B('principal')}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = '433.50')
                AND EXISTS (SELECT 1 FROM ${B('principal')}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`, { empresa: Number(empresa) });
        if (!usuarios.length) return 0;
        const notificacao = require('../../../utils/notificacao');
        const lista = linhas.slice(0, 10).map((l) => `- ${NOMES_OBJETO[l.p.objeto] || l.p.objeto} ${l.p.id_objeto}: ${l.r.mensagem}`).join('\n');
        const titulo = `AnyMarket: ${linhas.length} envio(s) com erro (empresa ${empresa})`;
        let n = 0;
        for (const { usuario } of usuarios) {
            await notificacao.criar(usuario, {
                tipo: 'ANYMARKET_FILA', titulo, link: `param/integracoes/anymarket/${Number(empresa)}`, registroTabela: 'pendencias_integracao', registroId: String(linhas[0].p.id),
                mensagem: `${linhas.length} pendência(s) da fila de envio à AnyMarket esgotaram as tentativas automáticas e esperam você reenviar ou excluir (Parâmetros > Integrações > AnyMarket > Fila de envio):\n${lista}${linhas.length > 10 ? `\n... e mais ${linhas.length - 10}` : ''}`,
            });
            n += 1;
        }
        return n;
    } catch (erro) {
        console.error(`[anymarket] notificação da fila (empresa ${empresa}):`, erro.message);
        return 0;
    }
}

function resultadoDoErro(erro) {
    const { ErroAnyMarket } = require('./cliente_http');
    if (erro && (erro.definitivo || erro.configuracao)) return { ok: false, definitivo: true, mensagem: `Não enviado: ${erro.message}.` };
    if (erro instanceof ErroAnyMarket) return { ok: false, mensagem: `Não enviado: ${erro.message}.` };
    return { ok: false, mensagem: `Erro ao enviar: ${erro && erro.message ? erro.message : erro}` };
}

/** Envia um grupo de linhas da mesma empresa e do mesmo objeto. Devolve [{ p, r }]. rodada: catálogos da rodada (testes: dados, opcoesCatalogo). */
async function enviarGrupo(conf, http, objeto, linhas, rodada = {}) {
    if (OBJETOS_CATALOGO.includes(objeto)) {
        rodada.catalogos = rodada.catalogos || new Map();
        if (!rodada.catalogos.has(conf.empresaId)) rodada.catalogos.set(conf.empresaId, require('./catalogo').criarCatalogo(conf, http, rodada.dados || undefined, rodada.opcoesCatalogo || {}));
        const catalogo = rodada.catalogos.get(conf.empresaId);
        const saida = [];
        for (const p of linhas) {
            let r;
            try { r = await catalogo.processar(objeto, Number(p.id_objeto)); } catch (erro) { r = resultadoDoErro(erro); }
            saida.push({ p, r });
        }
        return saida;
    }
    if (objeto === 'ESTOQUE_PRODUTO' || objeto === 'PRECO_PRODUTO') {
        const estoque = objeto === 'ESTOQUE_PRODUTO';
        const ligado = estoque ? conf.integrarEstoque : conf.integrarPreco;
        if (!ligado) return linhas.map((p) => ({ p, r: { ok: true, nada: true, mensagem: `envio de ${estoque ? 'estoque' : 'preço'} desligado na integração` } }));
        // Estoque: ID_OBJETO = linha de prod_setor (formato do desktop) → produto
        const produtoDe = estoque ? await require('./estoque').produtosDasLinhas(linhas.map((p) => p.id_objeto)) : null;
        const produto = (p) => (estoque ? produtoDe.get(Number(p.id_objeto)) || 0 : Number(p.id_objeto));
        const produtos = [...new Set(linhas.map(produto).filter((n) => n > 0))];
        let mapa = new Map();
        try {
            if (produtos.length) mapa = await require(estoque ? './estoque' : './precos').enviar(conf, http, produtos, { rodada });
        } catch (erro) {
            return linhas.map((p) => ({ p, r: resultadoDoErro(erro) }));
        }
        return linhas.map((p) => {
            const cod = produto(p);
            if (!cod) return { p, r: { ok: true, nada: true, mensagem: 'linha de estoque excluída: nada a enviar' } };
            return { p, r: mapa.get(cod) || { ok: false, mensagem: 'sem resultado' } };
        });
    }
    const retorno = require('./retorno');
    const fn = { NOTA_FISCAL: retorno.processarNota, XML_NOTA_FISCAL: retorno.processarXml, RASTREIO_TRANSPORTADORA: retorno.processarRastreio, STATUS_PEDIDO: retorno.processarStatus }[objeto];
    const saida = [];
    for (const p of linhas) {
        let r;
        try { r = await fn(conf, http, Number(p.id_objeto), p); } catch (erro) { r = resultadoDoErro(erro); }
        saida.push({ p, r });
    }
    return saida;
}

/**
 * Processa a fila. opcoes: { empresaId, ids (escolhidas na tela), manual (tela: tenta também as esgotadas), req,
 * http (testes: conf → cliente), configuracoes (testes) }. Devolve { processadas, enviadas, erros, itens }.
 */
async function processar({ empresaId = 0, ids = [], manual = false, req = null, http = null, configuracoes = null, rodada = {} } = {}) {
    return comTrava(async () => {
        const filtros = ["API = 'ANYMARKET'", 'OBJETO IN (:objetos)'];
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
            const resultados = await enviarGrupo(g.conf, clientes.get(g.conf.empresaId), g.objeto, g.linhas, rodada);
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
 * agora" do produto). Estoque no formato do desktop (ID_OBJETO = VALOR = linha de prod_setor). Devolve { estoque, preco }.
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
            const linhas = await require('./estoque').linhasParaFila(conf, lote);
            await inserir([...linhas.values()].map((ps) => `(${Number(ps)}, 'ESTOQUE_PRODUTO', 'ANYMARKET', NOW(), ${empresa}, ${PRIORIDADES.ESTOQUE_PRODUTO}, '', 0, '')`));
            r.estoque += linhas.size;
        }
        if (preco && conf.integrarPreco) {
            await inserir(lote.map((p) => `(${p}, 'PRECO_PRODUTO', 'ANYMARKET', NOW(), ${empresa}, ${PRIORIDADES.PRECO_PRODUTO}, '', 0, '')`));
            r.preco += lote.length;
        }
    }
    return r;
}

/**
 * "Enviar estoque e preço de todos" na tela: enfileira estoque e preço de todos os produtos ligados da empresa. A rotina
 * da fila envia nos minutos seguintes.
 */
async function conferir(conf) {
    const produtos = [...(await require('./estoque').ligados(conf.empresaId)).keys()];
    return enfileirarProdutos(conf, produtos);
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

const DESCRICAO = () => `CASE
    WHEN q.OBJETO = 'ESTOQUE_PRODUTO' THEN (SELECT CONCAT(TRIM(cp.DESCRICAO), ' (setor ', ps.SETOR, ')') FROM ${B('principal')}.prod_setor ps JOIN ${B('publico')}.cad_prod cp ON cp.CODIGO = ps.PRODUTO WHERE ps.CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO IN ('PRECO_PRODUTO', 'PRODUTO', 'FOTO_PRODUTO') THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_prod WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO IN ('GRADE', 'FOTO_GRADE') THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.grades WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'MARCA_PRODUTO' THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_pmar WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'CATEGORIA_PRODUTO' THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_categ WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'GRUPO_PRODUTO' THEN (SELECT TRIM(NOME) FROM ${B('publico')}.cad_pgru WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'SUBGRUPO_PRODUTO' THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.subgrupos WHERE ID = q.ID_OBJETO)
    WHEN q.OBJETO = 'SETOR_ESTOQUE' THEN (SELECT TRIM(NOME) FROM ${B('principal')}.setores WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO IN ('NOTA_FISCAL', 'XML_NOTA_FISCAL') THEN (SELECT CONCAT('Nota ', n.NUMERO_NF, ' do pedido ', n.PEDIDO) FROM ${B('principal')}.cad_nf n WHERE n.CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'RASTREIO_TRANSPORTADORA' THEN (SELECT CONCAT('Rastreio ', TRIM(c.COD_RASTREIO)) FROM ${B('principal')}.codigo_rastreamento c WHERE c.CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'STATUS_PEDIDO' THEN CONCAT('Pedido ', q.ID_OBJETO)
    ELSE '' END`;
const PRODUTO = () => `CASE WHEN q.OBJETO = 'ESTOQUE_PRODUTO' THEN (SELECT ps.PRODUTO FROM ${B('principal')}.prod_setor ps WHERE ps.CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO IN ('PRECO_PRODUTO', 'PRODUTO', 'FOTO_PRODUTO') THEN q.ID_OBJETO ELSE NULL END`;

/** Lista da tela (situacao, objeto, busca, offset, limit). */
async function listar(empresaId, q = {}) {
    const onde = ["q.API = 'ANYMARKET'", 'q.EMPRESA_ID = :empresa'];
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
    return consultar(`${SELECT()} WHERE API = 'ANYMARKET' AND EMPRESA_ID = :empresa AND ID IN (:ids)`, { empresa: Number(empresaId), ids });
}

/** Exclui as linhas (as de retorno ficam marcadas como avisadas, para a varredura não as pôr de volta). */
async function excluir(linhas) {
    await require('./retorno').aoExcluir(linhas);
    await executar(`DELETE FROM ${B('principal')}.pendencias_integracao WHERE API = 'ANYMARKET' AND ID IN (:ids)`, { ids: linhas.map((l) => Number(l.id)) });
}

/** Rotina a cada minuto: varredura do retorno e envio da fila de cada empresa da web. */
async function rotina(empresas) {
    for (const conf of empresas) {
        try { await require('./retorno').varrer(conf); } catch (erro) { console.error(`[anymarket] varredura do retorno (empresa ${conf.empresaId}):`, erro.message); }
    }
    const r = await processar({});
    if (r.processadas) console.log(`[anymarket] fila: ${r.processadas} pendência(s), ${r.enviadas} enviada(s), ${r.erros} com erro`);
    return r;
}

module.exports = {
    API, MAX_TENTATIVAS, ESPERAS_MINUTOS, OBJETOS_WEB, PRIORIDADES, NOMES_OBJETO, processar, conferir, enfileirarProdutos, listar, linhasDaEmpresa, excluir,
    rotina, notificarEsgotadas, OBJETOS_CATALOGO, situacao, podeTentar, tentativasDe, paraTela, enviarGrupo, lerJson,
};
