const { QueryTypes } = require('sequelize');

/*
 * Wapstore — fila de envio à loja pela web: ${DB_PREFIX}_principal.pendencias_integracao com API = 'WAPSTORE', no formato e
 * com as prioridades do desktop (InserePendenciaIntegracaoWapstore, uFuncoesIntegracoes.pas):
 *   GRUPO_PRODUTO (1), SUBGRUPO_PRODUTO (2), CARACTERISTICA_GRADE (3), MARCA_PRODUTO (4)   catalogo.js
 *   GRADE (5), PRODUTO (6), PADRONIZADO (9)                      ID_OBJETO = grade, produto, kit   catalogo.js
 *   ESTOQUE_PRODUTO (7), PRECO_PRODUTO (8)                       ID_OBJETO = produto               estoque.js, precos.js
 *   FOTO_PRODUTO (0), FOTO_GRADE (0), FOTO_PADRONIZADO (10)      ID_OBJETO = produto, grade, kit   fotos.js
 *   ESTOQUE_PADRONIZADO (11)                                     a loja calcula pelos itens: só sai da fila
 *   NOTA_FISCAL (12), RASTREIO_TRANSPORTADORA (13), POSTAGEM_REVERSA (14)                  retorno.js
 *   STATUS_PEDIDO (15), CATEGORIA_PRODUTO                        o desktop consultava a loja: só saem da fila
 *   PEDIDO_CANCELADO_FILA (16)                                   ID_OBJETO = número da loja        DELETE /orders/queue/<n>
 *
 * Só as empresas com a integração ligada e PROCESSADO_POR = 'WEB' (as demais continuam com o desktop). O envio olha o
 * ESTADO ATUAL do registro: várias mudanças viram um envio só. Outro objeto fica parado como "não enviado pela integração"
 * para o usuário excluir.
 *
 * Tentativas: sucesso apaga a linha (só se ninguém a renovou durante o envio: DATA_CADASTRO igual à lida); erro grava
 * RESULTADO e DATA_INTEGRACAO e conta em CONTEUDO_JSON.tentativas, com nova tentativa automática depois de 5, 15, 60 e
 * 240 minutos, até MAX_TENTATIVAS (o desktop tentava para sempre); depois fica para o usuário (reenviar 433.35 ou excluir
 * 433.37 na tela da integração). Erro definitivo (cadastro ou configuração faltando) vai direto para o usuário. Acesso
 * recusado, limite de chamadas e chamadas desligadas esperam sem gastar tentativa. Quando uma pendência esgota as
 * tentativas, o sino avisa (avisos.js). Uma pendência que o SAX renova depois do erro volta a ter as 5 tentativas. Uma
 * rodada por base por vez (trava nomeada GET_LOCK).
 */

const API = 'WAPSTORE';
const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const POR_RODADA = 300;
const PRIORIDADES = {
    FOTO_PRODUTO: 0, FOTO_GRADE: 0, GRUPO_PRODUTO: 1, SUBGRUPO_PRODUTO: 2, CARACTERISTICA_GRADE: 3, MARCA_PRODUTO: 4, GRADE: 5, PRODUTO: 6, ESTOQUE_PRODUTO: 7, PRECO_PRODUTO: 8,
    PADRONIZADO: 9, FOTO_PADRONIZADO: 10, ESTOQUE_PADRONIZADO: 11, NOTA_FISCAL: 12, RASTREIO_TRANSPORTADORA: 13, POSTAGEM_REVERSA: 14, STATUS_PEDIDO: 15, PEDIDO_CANCELADO_FILA: 16, CATEGORIA_PRODUTO: 17,
};
// Ordem do envio dentro da rodada: o cadastro antes das fotos (na fila do desktop as fotos são prioridade 0)
const ORDEM = { ...PRIORIDADES, FOTO_PRODUTO: 9.5, FOTO_GRADE: 9.5 };
const OBJETOS_WEB = Object.keys(PRIORIDADES);
const SEMPRE = ['NOTA_FISCAL', 'RASTREIO_TRANSPORTADORA', 'POSTAGEM_REVERSA']; // vão na frente
const NOMES_OBJETO = {
    GRUPO_PRODUTO: 'Grupo de produtos', SUBGRUPO_PRODUTO: 'Subgrupo de produtos', CARACTERISTICA_GRADE: 'Característica da grade', MARCA_PRODUTO: 'Marca', GRADE: 'Cadastro da grade',
    PRODUTO: 'Cadastro do produto', PADRONIZADO: 'Cadastro do kit', ESTOQUE_PRODUTO: 'Estoque do produto', PRECO_PRODUTO: 'Preço do produto', FOTO_PRODUTO: 'Fotos do produto', FOTO_GRADE: 'Fotos da grade',
    FOTO_PADRONIZADO: 'Fotos do kit', ESTOQUE_PADRONIZADO: 'Estoque do kit', NOTA_FISCAL: 'Nota fiscal', RASTREIO_TRANSPORTADORA: 'Rastreio', POSTAGEM_REVERSA: 'Postagem reversa',
    STATUS_PEDIDO: 'Situação do pedido', PEDIDO_CANCELADO_FILA: 'Pedido cancelado na fila da loja', CATEGORIA_PRODUTO: 'Categoria',
};

const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');
const B = (nome) => bancoEmpresa().banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB WAPSTORE' };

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

/** A rotina pode tentar agora? manual = sempre, exceto objeto que a integração não envia; semEspera ("Enviar a fila") = sem o intervalo entre tentativas. */
function podeTentar(p, { manual = false, semEspera = false, agora = Date.now() } = {}) {
    const s = situacao(p);
    if (s === 'nao_enviado') return false;
    if (manual) return true;
    if (s === 'esgotada') return false;
    if (semEspera || !texto(p.resultado)) return true;
    const c = lerJson(p.conteudo);
    // Posta de novo na fila depois do último resultado: algo mudou no SAX
    if (c.cadastro && texto(c.cadastro) !== texto(p.data_cadastro)) return true;
    const ultima = p.data_integracao ? Date.parse(`${texto(p.data_integracao).replace(' ', 'T')}`) : 0;
    const espera = c.aguardar ? 15 : ESPERAS_MINUTOS[Math.max(0, Math.min(ESPERAS_MINUTOS.length - 1, tentativasDe(p) - 1))];
    return !ultima || agora - ultima >= espera * 60000;
}

/** Trava nomeada por base: uma rodada da fila por vez (rotina e botões). */
async function comTrava(trabalho) {
    const nome = `${bancoEmpresa().prefixo()}_saxweb_wapstore_fila`;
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
            await require('../../../utils/auditoria').logDesktop(reqSistema(req), '5', `O OBJETO ${p.objeto} - ID: ${p.id_objeto} -Wapstore- FOI INTEGRADO COM SUCESSO (MaestriaTech): ${r.mensagem}`.slice(0, 1000)).catch(() => {});
        }
        return false;
    }
    const anterior = tentativasDe(p);
    const conteudo = {
        origem: 'SAXWEB', cadastro: p.data_cadastro, tentativas: r.aguardar ? Math.min(anterior, MAX_TENTATIVAS - 1) : (r.definitivo ? MAX_TENTATIVAS : anterior + 1),
        ...(r.aguardar ? { aguardar: true } : {}), ...(r.definitivo ? { definitivo: true } : {}),
    };
    await executar(`UPDATE ${B('principal')}.pendencias_integracao SET RESULTADO = :resultado, DATA_INTEGRACAO = NOW(), ID_USUARIO = :usuario, CONTEUDO_JSON = :json
        WHERE ID = :id`, { resultado: String(r.mensagem || 'erro').slice(0, 2000), usuario: req && Number(req.userId) > 0 ? Number(req.userId) : null, json: JSON.stringify(conteudo), id: p.id });
    return !r.aguardar && anterior < MAX_TENTATIVAS && conteudo.tentativas >= MAX_TENTATIVAS;
}

/** Avisa no sino que pendências da empresa esgotaram as tentativas. */
async function notificarEsgotadas(empresa, linhas) {
    if (!linhas.length) return 0;
    const lista = linhas.slice(0, 10).map((l) => `- ${NOMES_OBJETO[l.p.objeto] || l.p.objeto} ${l.p.produto || l.p.id_objeto}: ${l.r.mensagem}`).join('\n');
    return require('./avisos').avisar(empresa, {
        tipo: 'WAPSTORE_FILA', titulo: `Wapstore: ${linhas.length} envio(s) à loja com erro (empresa ${empresa})`, registroTabela: 'pendencias_integracao', registroId: String(linhas[0].p.id),
        mensagem: `${linhas.length} pendência(s) da fila de envio à Wapstore precisam de você: corrija o motivo e reenvie, ou exclua (Parâmetros > Integrações > Wapstore > Fila de envio à loja):\n${lista}${linhas.length > 10 ? `\n... e mais ${linhas.length - 10}` : ''}`,
    });
}

function resultadoDoErro(erro) {
    const { ErroWapstore } = require('./cliente_http');
    const { ErroAcesso } = require('./acesso');
    // Acesso vencido, chamadas desligadas e limite de chamadas não são problema da pendência: ela espera sem gastar tentativa
    if (erro instanceof ErroAcesso || (erro && (erro.configuracao || erro.desligado || erro.status === 429))) return { ok: false, aguardar: true, mensagem: `Não enviado: ${erro.message}.` };
    if (erro && erro.definitivo) return { ok: false, definitivo: true, mensagem: `Não enviado: ${erro.message}.` };
    if (erro instanceof ErroWapstore) return { ok: false, mensagem: `Não enviado: ${erro.message}.` };
    return { ok: false, mensagem: `Erro ao enviar: ${erro && erro.message ? erro.message : erro}` };
}

const LIGADO = {
    GRUPO_PRODUTO: ['integrarProduto', 'cadastro'], SUBGRUPO_PRODUTO: ['integrarProduto', 'cadastro'], MARCA_PRODUTO: ['integrarProduto', 'cadastro'], CARACTERISTICA_GRADE: ['integrarGrade', 'grades'],
    GRADE: ['integrarGrade', 'grades'], PRODUTO: ['integrarProduto', 'cadastro'], PADRONIZADO: ['integrarKit', 'kits'], FOTO_PRODUTO: ['integrarFoto', 'fotos'], FOTO_GRADE: ['integrarFoto', 'fotos'],
    FOTO_PADRONIZADO: ['integrarFoto', 'fotos'], ESTOQUE_PRODUTO: ['integrarEstoque', 'estoque'], PRECO_PRODUTO: ['integrarPreco', 'preço'],
};
const soSai = (mensagem) => async () => ({ ok: true, nada: true, mensagem });
const UM_A_UM = {
    GRUPO_PRODUTO: (conf, http, id) => require('./catalogo').enviarGrupo(conf, http, id),
    SUBGRUPO_PRODUTO: (conf, http, id) => require('./catalogo').enviarSubgrupo(conf, http, id),
    CARACTERISTICA_GRADE: (conf, http, id) => require('./catalogo').enviarCaracteristica(conf, http, id),
    MARCA_PRODUTO: (conf, http, id) => require('./catalogo').enviarMarca(conf, http, id),
    GRADE: (conf, http, id) => require('./catalogo').enviarGrade(conf, http, id),
    PRODUTO: (conf, http, id) => require('./catalogo').enviarProduto(conf, http, id),
    PADRONIZADO: (conf, http, id) => require('./catalogo').enviarKit(conf, http, id),
    FOTO_PRODUTO: (conf, http, id) => require('./fotos').enviar(conf, http, 'produto', id),
    FOTO_GRADE: (conf, http, id) => require('./fotos').enviar(conf, http, 'grade', id),
    FOTO_PADRONIZADO: (conf, http, id) => require('./fotos').enviar(conf, http, 'padronizado', id),
    NOTA_FISCAL: (conf, http, id) => require('./retorno').processarNota(conf, http, id),
    RASTREIO_TRANSPORTADORA: (conf, http, id) => require('./retorno').processarRastreio(conf, http, id),
    POSTAGEM_REVERSA: (conf, http, id) => require('./retorno').processarReversa(conf, http, id),
    PEDIDO_CANCELADO_FILA: async (conf, http, id) => {
        try { await http.chamar('DELETE', `orders/queue/${id}`, { textoOk: true }); } catch (erro) { if (erro.status !== 404) throw erro; }
        return { ok: true, mensagem: `pedido ${id} retirado da fila da loja` };
    },
    ESTOQUE_PADRONIZADO: soSai('a loja calcula o estoque do kit pelos produtos dele: nada a enviar'),
    STATUS_PEDIDO: soSai('a situação final é conferida pela rotina dos pedidos: nada a enviar'),
    CATEGORIA_PRODUTO: soSai('as categorias vão com o produto: nada a enviar'),
};
const EM_LOTE = {
    ESTOQUE_PRODUTO: (conf, http, ids) => require('./estoque').enviar(conf, http, ids),
    PRECO_PRODUTO: (conf, http, ids) => require('./precos').enviar(conf, http, ids),
};
const DE_PRODUTO = ['PRODUTO', 'FOTO_PRODUTO', 'ESTOQUE_PRODUTO', 'PRECO_PRODUTO'];

/** Erro que vale para a loja inteira (acesso, chamadas desligadas, rede, limite): o resto do grupo não é tentado agora. */
const paraTudo = (erro) => !!(erro && !erro.definitivo && (erro instanceof require('./acesso').ErroAcesso || erro.configuracao || erro.desligado || erro.rede || erro.status === 429));

/** Envia um grupo de linhas da mesma empresa e do mesmo objeto. Devolve [{ p, r }]. */
async function enviarGrupo(conf, http, objeto, linhas) {
    const l = LIGADO[objeto];
    if (l && !conf[l[0]]) return linhas.map((p) => ({ p, r: { ok: true, nada: true, mensagem: `envio de ${l[1]} desligado na integração` } }));
    if (DE_PRODUTO.includes(objeto)) linhas.forEach((p) => { p.produto = Number(p.id_objeto) || 0; });
    const ids = [...new Set(linhas.map((p) => Number(p.id_objeto)).filter((n) => n > 0))];
    let mapa = new Map();
    if (EM_LOTE[objeto]) {
        try { if (ids.length) mapa = await EM_LOTE[objeto](conf, http, ids); } catch (erro) { return linhas.map((p) => ({ p, r: resultadoDoErro(erro) })); }
    } else if (UM_A_UM[objeto]) {
        for (const id of ids) {
            try { mapa.set(id, await UM_A_UM[objeto](conf, http, id)); } catch (erro) {
                mapa.set(id, resultadoDoErro(erro));
                if (paraTudo(erro)) { ids.filter((x) => !mapa.has(x)).forEach((x) => mapa.set(x, resultadoDoErro(erro))); break; }
            }
        }
    } else return linhas.map((p) => ({ p, r: { ok: false, definitivo: true, mensagem: 'Objeto não enviado pela integração Wapstore' } }));
    return linhas.map((p) => ({ p, r: mapa.get(Number(p.id_objeto)) || { ok: true, nada: true, mensagem: 'registro não encontrado no MaestriaTech: nada a enviar' } }));
}

/**
 * Processa a fila. opcoes: { empresaId, ids (escolhidas na tela), manual (tela: tenta também as esgotadas), semEspera, req,
 * http (testes: conf → cliente), configuracoes (testes) }. Devolve { processadas, enviadas, erros, itens }.
 */
async function processar({ empresaId = 0, ids = [], manual = false, semEspera = false, req = null, http = null, configuracoes = null } = {}) {
    return comTrava(async () => {
        const filtros = ["API = 'WAPSTORE'", 'OBJETO IN (:objetos)'];
        const repl = { objetos: OBJETOS_WEB };
        if (Number(empresaId) > 0) { filtros.push('EMPRESA_ID = :empresa'); repl.empresa = Number(empresaId); }
        const lista = (ids || []).map(Number).filter((n) => n > 0);
        if (lista.length) { filtros.push('ID IN (:ids)'); repl.ids = lista; }
        // As que esperam você não ocupam a rodada automática; notas e rastreios vão na frente
        if (!manual) filtros.push(`NOT (IFNULL(CONTEUDO_JSON, '') LIKE '%"tentativas":${MAX_TENTATIVAS}%' AND DATA_INTEGRACAO >= DATA_CADASTRO)`);
        const pendencias = await consultar(`${SELECT()} WHERE ${filtros.join(' AND ')} ORDER BY OBJETO IN ('${SEMPRE.join("', '")}') DESC, PRIORIDADE, DATA_CADASTRO, ID LIMIT ${POR_RODADA}`, repl);
        const resumo = { processadas: 0, enviadas: 0, erros: 0, itens: [] };
        const confs = new Map();
        const confDe = async (e) => {
            if (!confs.has(e)) confs.set(e, configuracoes ? configuracoes(e) : await require('./configuracao').configuracao(e));
            return confs.get(e);
        };
        const grupos = new Map();
        for (const p of pendencias) {
            if (!podeTentar(p, { manual, semEspera })) continue;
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
        const ordem = [...grupos.values()].sort((a, b) => (ORDEM[a.objeto] ?? 99) - (ORDEM[b.objeto] ?? 99));
        const clientes = new Map();
        const esgotadas = new Map();
        for (const g of ordem) {
            if (!clientes.has(g.conf.empresaId)) clientes.set(g.conf.empresaId, http ? http(g.conf) : require('./cliente_http').criarCliente(g.conf, { origem: 'fila', insistir: manual || semEspera }));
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

/** Põe (ou renova) objetos na fila. Devolve quantos. */
async function inserir(empresaId, objeto, ids) {
    const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))];
    for (let k = 0; k < lista.length; k += 500) {
        await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
            VALUES ${lista.slice(k, k + 500).map((id) => `(${id}, '${objeto}', 'WAPSTORE', NOW(), ${Number(empresaId)}, ${PRIORIDADES[objeto]}, '${id}', 0, '')`).join(', ')}
            ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO), RESULTADO = NULL, CONTEUDO_JSON = ''`);
    }
    return lista.length;
}

/**
 * Enfileira cadastro, estoque, preço e/ou fotos de produtos da empresa (conferência noturna, "Enviar estoque e preço de todos",
 * "enviar agora" do produto, pedido importado). Devolve { produto, estoque, preco, foto }.
 */
async function enfileirarProdutos(conf, produtos, { estoque = true, preco = true, cadastro = false, foto = false } = {}) {
    const r = { produto: 0, estoque: 0, preco: 0, foto: 0 };
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const empresa = Number(conf.empresaId);
    if (cadastro && conf.integrarProduto) r.produto = await inserir(empresa, 'PRODUTO', lista);
    if (estoque && conf.integrarEstoque) r.estoque = await inserir(empresa, 'ESTOQUE_PRODUTO', lista);
    if (preco && conf.integrarPreco && conf.tabelaPreco) r.preco = await inserir(empresa, 'PRECO_PRODUTO', lista);
    if (foto && conf.integrarFoto) r.foto = await inserir(empresa, 'FOTO_PRODUTO', lista);
    return r;
}

/**
 * Conferência (noturna, ou "Enviar estoque e preço de todos" na tela): enfileira estoque e preço de todos os produtos
 * marcados que já estão na loja. so: { estoque, preco }.
 */
async function conferir(conf, so = {}) {
    const produtos = [...(await require('./itens').ler(conf, 'produto')).values()].filter((a) => a.wapstore > 0).map((a) => a.codigo);
    const r = await enfileirarProdutos(conf, produtos, so);
    await executar(`UPDATE ${B('principal')}.integracao_wapstore SET ULTIMA_CONFERENCIA = NOW(), ${require('./configuracao').MANTER_VALIDADE} WHERE EMPRESA_ID = :empresa`, { empresa: conf.empresaId });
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

const PRODUTO = () => "IF(q.OBJETO IN ('PRODUTO', 'FOTO_PRODUTO', 'ESTOQUE_PRODUTO', 'PRECO_PRODUTO'), q.ID_OBJETO, NULL)";
const DESCRICAO = () => `CASE WHEN q.OBJETO IN ('PRODUTO', 'FOTO_PRODUTO', 'ESTOQUE_PRODUTO', 'PRECO_PRODUTO') THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_prod WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO IN ('GRADE', 'FOTO_GRADE') THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.grades WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO IN ('PADRONIZADO', 'FOTO_PADRONIZADO', 'ESTOQUE_PADRONIZADO') THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_padr WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'GRUPO_PRODUTO' THEN (SELECT TRIM(NOME) FROM ${B('publico')}.cad_pgru WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'SUBGRUPO_PRODUTO' THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.subgrupos WHERE ID = q.ID_OBJETO)
    WHEN q.OBJETO = 'MARCA_PRODUTO' THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_pmar WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'CARACTERISTICA_GRADE' THEN (SELECT TRIM(DESCRICAO) FROM ${B('publico')}.carac_grade WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'NOTA_FISCAL' THEN (SELECT CONCAT('Nota ', NUMERO_NF, ' - pedido ', PEDIDO) FROM ${B('principal')}.cad_nf WHERE CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO = 'RASTREIO_TRANSPORTADORA' THEN (SELECT CONCAT('Rastreio ', IFNULL(COD_RASTREIO, '')) FROM ${B('principal')}.codigo_rastreamento WHERE CODIGO = q.ID_OBJETO) ELSE '' END`;

/** Lista da tela (situacao, objeto, busca, offset, limit). */
async function listar(empresaId, q = {}) {
    const onde = ["q.API = 'WAPSTORE'", 'q.EMPRESA_ID = :empresa'];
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
    return consultar(`${SELECT()} WHERE API = 'WAPSTORE' AND EMPRESA_ID = :empresa AND ID IN (:ids)`, { empresa: Number(empresaId), ids });
}

/** Exclui as linhas escolhidas na tela (nota, rastreio e reversa excluídos não voltam pela varredura). */
async function excluir(linhas) {
    await require('./retorno').aoExcluir(linhas);
    await executar(`DELETE FROM ${B('principal')}.pendencias_integracao WHERE API = 'WAPSTORE' AND ID IN (:ids)`, { ids: linhas.map((l) => Number(l.id)) });
}

/** Rotina a cada minuto: põe na fila as notas e os rastreios novos e envia a fila das empresas da web. */
async function rotina(empresas = []) {
    for (const conf of empresas) {
        try { await require('./retorno').varrer(conf); } catch (erro) { console.error(`[wapstore] varredura do retorno (empresa ${conf.empresaId}):`, erro.message); }
    }
    const r = await processar({});
    if (r.processadas) console.log(`[wapstore] fila: ${r.processadas} pendência(s), ${r.enviadas} enviada(s), ${r.erros} com erro`);
    return r;
}

/** Rotina noturna: conferência das empresas que a ligaram. */
async function rotinaNoturna(empresas) {
    for (const conf of empresas.filter((c) => c.conferenciaNoturna)) {
        try {
            const r = await conferir(conf);
            console.log(`[wapstore] conferência noturna da empresa ${conf.empresaId}: ${r.estoque} estoque(s) e ${r.preco} preço(s) na fila`);
        } catch (erro) { console.error(`[wapstore] conferência noturna (empresa ${conf.empresaId}):`, erro.message); }
    }
}

module.exports = {
    API, MAX_TENTATIVAS, ESPERAS_MINUTOS, OBJETOS_WEB, PRIORIDADES, NOMES_OBJETO, processar, conferir, enfileirarProdutos, inserir, listar, linhasDaEmpresa, excluir,
    rotina, rotinaNoturna, notificarEsgotadas, situacao, podeTentar, tentativasDe, paraTela, enviarGrupo, lerJson,
};
