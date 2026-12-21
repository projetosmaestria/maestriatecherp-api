const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — fila de envio à Mercos pela web (etapa 3; docs/integracao_mercos/decisoes.md, "Etapa 3"):
 * ${DB_PREFIX}_principal.pendencias_integracao com API = 'MERCOS', no formato do desktop (InserePendenciaIntegracaoMercos,
 * uFuncoesIntegracoes.pas): OBJETO, ID_OBJETO, EMPRESA_ID, PRIORIDADE (posição do objeto + 1), VALOR (código da Mercos
 * na exclusão), tabela_preco_id. Mesmo desenho da fila da Loja Integrada (services/integracao/lojaintegrada/fila.js).
 *
 * Só as empresas com a integração ativa e "Quem processa" = SAX Web; as demais continuam com o desktop, que deixa de
 * enviar estes objetos das empresas da web. O envio olha o ESTADO ATUAL do registro.
 *
 * Objetos enviados pela web: ESTOQUE_PRODUTO (ID_OBJETO = linha de prod_setor) e PRECO_PRODUTO (ID_OBJETO = produto),
 * em lote (estoque_preco.js); STATUS_PEDIDO, NOTA_FISCAL e CONTA_RECEBER (retorno.js); e, desde a etapa 4, os cadastros:
 * PRODUTO, CARACTERISTICA_GRADE, GRUPO_PRODUTO, SUBGRUPO_PRODUTO e TABELA_PRECO (cadastros_produto.js); CLIENTE e as
 * listas do cliente, FORNECEDOR (transportadora), CONDICAO_PAGAMENTO, TIPO_RECEBIMENTO, STATUS e TIPO_PEDIDO
 * (cadastros_venda.js); e, desde a etapa 5, FOTO_PRODUTO e PRECO_PROMOCIONAL (fotos_promocao.js) e
 * ALTERACAO_PEDIDO_VENDA (alteracao_pedido.js) — a web envia tudo o que o desktop enviava. As pendências dos cadastros
 * gravados na web: enfileirar.js; as promoções entram na fila depois do envio do preço do produto (enviarGrupo).
 *
 * Estoque: como o desktop, só vai com a leitura dos pedidos em dia (DATA_ULTIMA_INTEGRACAO_PEDIDO há até
 * MINUTOS_PEDIDOS minutos), para não mandar à Mercos um saldo que ainda não desconta os pedidos dela; senão aguarda.
 *
 * Tentativas: sucesso apaga a linha (se ninguém a renovou durante o envio); erro grava RESULTADO, DATA_INTEGRACAO e
 * CONTEUDO_JSON.tentativas, com nova tentativa depois de 5, 15, 60 e 240 minutos, até MAX_TENTATIVAS (o desktop tentava
 * para sempre); depois fica para o usuário (reenviar 433.11 ou excluir 433.14 na tela da integração). Erro definitivo
 * (sem código da Mercos, status sem vínculo) vai direto para o usuário; "aguardar" não gasta tentativa. Quando uma
 * pendência esgota as tentativas, o sino avisa os usuários com a 433.11 e a empresa liberada, mais os supervisores.
 * Uma rodada por base por vez (trava nomeada GET_LOCK).
 */

const API = 'MERCOS';
const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const POR_RODADA = 2000;
const MINUTOS_PEDIDOS = 15;
const OBJETOS_WEB = [
    'ESTOQUE_PRODUTO', 'PRECO_PRODUTO', 'STATUS_PEDIDO', 'NOTA_FISCAL', 'CONTA_RECEBER',
    // etapa 4: cadastros
    'FORNECEDOR', 'TABELA_PRECO', 'TIPO_RECEBIMENTO', 'CONDICAO_PAGAMENTO', 'CLIENTE', 'TABELA_PRECO_CLIENTE', 'VENDEDOR_USUARIO_CLIENTE',
    'CONDICAO_PAGAMENTO_CLIENTE', 'CARACTERISTICA_GRADE', 'GRUPO_PRODUTO', 'SUBGRUPO_PRODUTO', 'PRODUTO', 'TIPO_PEDIDO', 'STATUS',
    // etapa 5: fotos, promoção e alteração do pedido
    'FOTO_PRODUTO', 'PRECO_PROMOCIONAL', 'ALTERACAO_PEDIDO_VENDA',
];
const NOMES_OBJETO = {
    ESTOQUE_PRODUTO: 'Estoque do produto', PRECO_PRODUTO: 'Preço do produto', STATUS_PEDIDO: 'Situação do pedido', NOTA_FISCAL: 'Nota fiscal (faturamento)',
    CONTA_RECEBER: 'Título vencido', PRODUTO: 'Produto', FOTO_PRODUTO: 'Fotos do produto', CLIENTE: 'Cliente', FORNECEDOR: 'Fornecedor', TABELA_PRECO: 'Tabela de preço',
    PRECO_PROMOCIONAL: 'Preço promocional', GRUPO_PRODUTO: 'Grupo', SUBGRUPO_PRODUTO: 'Subgrupo', CARACTERISTICA_GRADE: 'Característica da grade',
    TIPO_RECEBIMENTO: 'Tipo de recebimento', CONDICAO_PAGAMENTO: 'Condição de pagamento', TIPO_PEDIDO: 'Tipo de pedido', STATUS: 'Status',
    ALTERACAO_PEDIDO_VENDA: 'Alteração do pedido', TABELA_PRECO_CLIENTE: 'Tabelas de preço do cliente', VENDEDOR_USUARIO_CLIENTE: 'Vendedor do cliente',
    CONDICAO_PAGAMENTO_CLIENTE: 'Condições de pagamento do cliente',
};

const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');
const B = (nome) => bancoEmpresa().banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB MERCOS' };

function lerJson(v) {
    try { const o = JSON.parse(texto(v) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
}

/** Tentativas que valem para a linha (zeradas se o SAX renovou a pendência depois da última tentativa). */
function tentativasDe(p) {
    const c = lerJson(p.conteudo);
    if (!c.cadastro || texto(c.cadastro) !== texto(p.data_cadastro)) return 0;
    return Number(c.tentativas) || 0;
}

/** Situação da linha: aguardando | com_erro | esgotada | desktop (objeto que a web ainda não envia). */
function situacao(p) {
    if (!OBJETOS_WEB.includes(p.objeto)) return 'desktop';
    const c = lerJson(p.conteudo);
    if (!texto(p.resultado) || (c.aguardar && texto(c.cadastro) === texto(p.data_cadastro))) return 'aguardando';
    if (c.definitivo && texto(c.cadastro) === texto(p.data_cadastro)) return 'esgotada';
    if (tentativasDe(p) >= MAX_TENTATIVAS) return 'esgotada';
    return 'com_erro';
}

/** A rotina pode tentar agora? (manual = sempre, exceto objeto do desktop) */
function podeTentar(p, { manual = false, agora = Date.now() } = {}) {
    const s = situacao(p);
    if (s === 'desktop') return false;
    if (manual) return true;
    if (s === 'esgotada') return false;
    if (!texto(p.resultado)) return true;
    const c = lerJson(p.conteudo);
    const ultima = p.data_integracao ? Date.parse(texto(p.data_integracao).replace(' ', 'T')) : 0;
    const espera = c.aguardar ? 5 : ESPERAS_MINUTOS[Math.max(0, Math.min(ESPERAS_MINUTOS.length - 1, tentativasDe(p) - 1))];
    return !ultima || agora - ultima >= espera * 60000;
}

/** Trava nomeada por base: uma rodada da fila por vez (rotina e botões). */
async function comTrava(trabalho) {
    const nome = `${bancoEmpresa().prefixo()}_saxweb_mercos_fila`;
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
    tabela_preco_id AS tabela, RESULTADO AS resultado, CONVERT(CONTEUDO_JSON USING utf8) AS conteudo, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d %H:%i:%s') AS data_cadastro,
    IF(DATA_INTEGRACAO > '1900-01-01', DATE_FORMAT(DATA_INTEGRACAO, '%Y-%m-%d %H:%i:%s'), NULL) AS data_integracao, ID_USUARIO AS usuario
    FROM ${B('principal')}.pendencias_integracao`;

/** Grava o resultado de uma linha. Devolve true quando a pendência acabou de esgotar as tentativas. */
async function registrar(p, r, req) {
    if (r.ok) {
        await executar(`DELETE FROM ${B('principal')}.pendencias_integracao WHERE ID = :id AND DATA_CADASTRO = :cadastro`, { id: p.id, cadastro: p.data_cadastro });
        if (!r.nada) {
            await require('../../../utils/auditoria').logDesktop(reqSistema(req), '5', `O OBJETO ${p.objeto} - ID: ${p.id_objeto} -Mercos- FOI INTEGRADO COM SUCESSO (MaestriaTech): ${r.mensagem}`.slice(0, 1000)).catch(() => {});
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

/** Avisa no sino (usuários com a 433.11 e a empresa liberada, mais os supervisores). Falha aqui só vai para o console. */
async function notificarEsgotadas(empresa, linhas) {
    if (!linhas.length) return 0;
    try {
        const usuarios = await consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${B('publico')}.cad_vend v
            WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
              AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${B('principal')}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = '433.11')
                AND EXISTS (SELECT 1 FROM ${B('principal')}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`, { empresa: Number(empresa) });
        if (!usuarios.length) return 0;
        const notificacao = require('../../../utils/notificacao');
        const lista = linhas.slice(0, 10).map((l) => `- ${NOMES_OBJETO[l.p.objeto] || l.p.objeto} ${l.p.id_objeto}: ${l.r.mensagem}`).join('\n');
        const titulo = `Mercos: ${linhas.length} envio(s) à Mercos com erro (empresa ${empresa})`;
        let total = 0;
        for (const { usuario } of usuarios) {
            await notificacao.criar(usuario, {
                tipo: 'MERCOS_FILA', titulo, link: `param/integracoes/mercos/${Number(empresa)}`, registroTabela: 'pendencias_integracao', registroId: String(linhas[0].p.id),
                mensagem: `${linhas.length} pendência(s) da fila de envio à Mercos esgotaram as tentativas automáticas e esperam você reenviar ou excluir (Parâmetros > Integrações > Mercos > Fila de envio à Mercos):\n${lista}${linhas.length > 10 ? `\n... e mais ${linhas.length - 10}` : ''}`,
            });
            total += 1;
        }
        return total;
    } catch (erro) {
        console.error(`[mercos] notificação da fila (empresa ${empresa}):`, erro.message);
        return 0;
    }
}

function resultadoDoErro(erro) {
    if (erro && erro.configuracao) return { ok: false, definitivo: true, mensagem: `Não enviado: ${erro.message}.` };
    return { ok: false, mensagem: `Erro ao enviar: ${erro && erro.message ? erro.message : erro}` };
}

/** Leitura dos pedidos em dia? (estoque só vai com ela; sem importação de pedidos ligada, não precisa) */
function pedidosEmDia(conf, agora = Date.now()) {
    const v = conf.valores || {};
    if (String(v.importar_pedidos).toUpperCase() !== 'S' && String(v.importar_orcamentos).toUpperCase() !== 'S') return true;
    if (!conf.ultimaImportacao) return false;
    return agora - Date.parse(conf.ultimaImportacao.replace(' ', 'T')) <= MINUTOS_PEDIDOS * 60000;
}

/** Envia um grupo de linhas da mesma empresa e do mesmo objeto. Devolve [{ p, r }]. */
async function enviarGrupo(conf, cliente, objeto, linhas, opcoes = {}) {
    const ep = require('./estoque_preco');
    if (objeto === 'ESTOQUE_PRODUTO' || objeto === 'PRECO_PRODUTO') {
        const estoque = objeto === 'ESTOQUE_PRODUTO';
        if (estoque && !pedidosEmDia(conf, opcoes.agora)) {
            return linhas.map((p) => ({ p, r: { ok: false, aguardar: true, mensagem: 'Aguardando a leitura dos pedidos da Mercos (o estoque só vai com os pedidos dela lidos há pouco)' } }));
        }
        const produtoDe = estoque ? await ep.produtosDasLinhas(linhas.map((p) => p.id_objeto)) : null;
        const produto = (p) => (estoque ? produtoDe.get(Number(p.id_objeto)) || 0 : Number(p.id_objeto));
        const produtos = [...new Set(linhas.map(produto).filter((x) => x > 0))];
        let mapa = new Map();
        try {
            if (produtos.length) mapa = await (estoque ? ep.enviarEstoque : ep.enviarPreco)(conf, cliente, produtos, opcoes);
        } catch (erro) {
            return linhas.map((p) => ({ p, r: resultadoDoErro(erro) }));
        }
        // Preço enviado: a promoção dos produtos (tabelas "Site" com promoção marcada ou já criada) entra na fila
        if (!estoque && !opcoes.semPromocoes) {
            const enviados = produtos.filter((x) => { const r = mapa.get(x); return r && r.ok && !r.nada; });
            if (enviados.length) await require('./fotos_promocao').enfileirarPromocoes(conf.empresaId, enviados);
        }
        return linhas.map((p) => {
            const cod = produto(p);
            if (!cod) return { p, r: { ok: true, nada: true, mensagem: 'linha de estoque excluída: nada a enviar' } };
            return { p, r: mapa.get(cod) || { ok: false, mensagem: 'sem resultado' } };
        });
    }
    const retorno = require('./retorno');
    const fn = {
        STATUS_PEDIDO: retorno.processarStatus, NOTA_FISCAL: retorno.processarNota, CONTA_RECEBER: retorno.processarTitulo,
        ...require('./cadastros_produto').PROCESSADORES, ...require('./cadastros_venda').PROCESSADORES,
        ...require('./fotos_promocao').PROCESSADORES, ...require('./alteracao_pedido').PROCESSADORES,
    }[objeto];
    if (!fn) return linhas.map((p) => ({ p, r: { ok: false, definitivo: true, mensagem: `Envio de ${NOMES_OBJETO[objeto] || objeto} não disponível no MaestriaTech.` } }));
    const saida = [];
    for (const p of linhas) {
        let r;
        try { r = await fn(conf, cliente, Number(p.id_objeto), p); } catch (erro) { r = resultadoDoErro(erro); }
        saida.push({ p, r });
    }
    return saida;
}

/**
 * Processa a fila. opcoes: { empresaId, ids (escolhidas na tela), manual (tela: tenta também as esgotadas), req,
 * cliente (testes: cliente Mercos falso), configuracoes (testes), agora }. Devolve { processadas, enviadas, erros, itens }.
 */
async function processar({ empresaId = 0, ids = [], manual = false, req = null, cliente = null, configuracoes = null, agora } = {}) {
    return comTrava(async () => {
        const filtros = ["API = 'MERCOS'", 'OBJETO IN (:objetos)'];
        const repl = { objetos: OBJETOS_WEB };
        if (Number(empresaId) > 0) { filtros.push('EMPRESA_ID = :empresa'); repl.empresa = Number(empresaId); }
        const lista = (ids || []).map(Number).filter((x) => x > 0);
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
            if (!podeTentar(p, { manual, agora })) continue;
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
        const prioridade = require('./enfileirar').PRIORIDADES;
        const ordem = [...grupos.values()].sort((a, b) => (prioridade[a.objeto] || 99) - (prioridade[b.objeto] || 99));
        const http = cliente || require('./cliente').criarCliente();
        const esgotadas = new Map();
        for (const g of ordem) {
            const resultados = await enviarGrupo(g.conf, http, g.objeto, g.linhas, { agora });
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

// ------------------------------------------------------------------------------------------------ tela

function paraTela(p) {
    const s = situacao(p);
    return {
        id: Number(p.id), objeto: p.objeto, objeto_nome: NOMES_OBJETO[p.objeto] || p.objeto, id_objeto: Number(p.id_objeto), empresa: Number(p.empresa),
        prioridade: Number(p.prioridade) || 0, valor: texto(p.valor), resultado: texto(p.resultado), data_cadastro: p.data_cadastro, data_integracao: p.data_integracao,
        tentativas: s === 'desktop' ? 0 : tentativasDe(p), situacao: s, descricao: texto(p.descricao), produto_id: Number(p.produto_id) || null,
        situacao_nome: { aguardando: 'Aguardando envio', com_erro: 'Com erro (nova tentativa automática)', esgotada: 'Com erro (aguarda você)', desktop: 'Enviado pelo MaestriaTech desktop' }[s],
        pode_reenviar: s !== 'desktop',
    };
}

const DESCRICAO = () => `CASE
    WHEN q.OBJETO = 'ESTOQUE_PRODUTO' THEN CONVERT((SELECT CONCAT(TRIM(cp.DESCRICAO), ' (setor ', ps.SETOR, ')') FROM ${B('principal')}.prod_setor ps JOIN ${B('publico')}.cad_prod cp ON cp.CODIGO = ps.PRODUTO WHERE ps.CODIGO = q.ID_OBJETO) USING utf8)
    WHEN q.OBJETO IN ('PRECO_PRODUTO', 'PRODUTO', 'FOTO_PRODUTO') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_prod WHERE CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    WHEN q.OBJETO = 'PRECO_PROMOCIONAL' THEN CONVERT(CONCAT(IFNULL(CONVERT((SELECT TRIM(DESCRICAO) FROM ${B('publico')}.cad_prod WHERE CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8)), IFNULL(CONVERT((SELECT CONCAT(' (tabela ', TRIM(t.DESCRICAO), ')') FROM ${B('publico')}.tab_precos t WHERE t.CODIGO = q.tabela_preco_id) USING utf8), CONVERT('' USING utf8))) USING utf8)
    WHEN q.OBJETO = 'NOTA_FISCAL' THEN CONVERT((SELECT CONCAT(IF(q.VALOR <> '', 'Exclusão da nota ', 'Nota '), n.NUMERO_NF, ' do pedido ', n.PEDIDO) FROM ${B('principal')}.cad_nf n WHERE n.CODIGO = q.ID_OBJETO) USING utf8)
    WHEN q.OBJETO IN ('STATUS_PEDIDO', 'ALTERACAO_PEDIDO_VENDA') THEN CONVERT(CONCAT('Pedido ', q.ID_OBJETO) USING utf8)
    WHEN q.OBJETO = 'CONTA_RECEBER' THEN CONVERT((SELECT CONCAT('Título ', r.CODIGO, ' (documento ', TRIM(r.DOCUMENTO), ')') FROM ${B('financeiro')}.ct_receb r WHERE r.CODIGO = q.ID_OBJETO) USING utf8)
    WHEN q.OBJETO IN ('CLIENTE', 'TABELA_PRECO_CLIENTE', 'VENDEDOR_USUARIO_CLIENTE', 'CONDICAO_PAGAMENTO_CLIENTE') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT TRIM(c.NOME) FROM ${B('publico')}.cad_clie c WHERE c.CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    WHEN q.OBJETO IN ('FORNECEDOR') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) FROM ${B('publico')}.cad_forn f WHERE f.CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    WHEN q.OBJETO IN ('TABELA_PRECO') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT TRIM(t.DESCRICAO) FROM ${B('publico')}.tab_precos t WHERE t.CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    WHEN q.OBJETO IN ('CONDICAO_PAGAMENTO') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT TRIM(f.DESCRICAO) FROM ${B('publico')}.cad_fpgt f WHERE f.CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    WHEN q.OBJETO IN ('TIPO_RECEBIMENTO') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT TRIM(t.NOME) FROM ${B('financeiro')}.tip_rece t WHERE t.CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    WHEN q.OBJETO IN ('STATUS') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT TRIM(t.DESCRICAO) FROM ${B('publico')}.cad_status t WHERE t.CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    WHEN q.OBJETO IN ('TIPO_PEDIDO') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT TRIM(t.TIPO) FROM ${B('publico')}.tipos_pedidos t WHERE t.CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    WHEN q.OBJETO IN ('GRUPO_PRODUTO') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT TRIM(g.NOME) FROM ${B('publico')}.cad_pgru g WHERE g.CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    WHEN q.OBJETO IN ('SUBGRUPO_PRODUTO') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT TRIM(g.DESCRICAO) FROM ${B('publico')}.subgrupos g WHERE g.ID = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    WHEN q.OBJETO IN ('CARACTERISTICA_GRADE') THEN CONVERT(CONCAT(IF(q.VALOR <> '', 'Exclusão: ', ''), IFNULL(CONVERT((SELECT TRIM(g.DESCRICAO) FROM ${B('publico')}.carac_grade g WHERE g.CODIGO = q.ID_OBJETO) USING utf8), CONVERT(CONCAT('código ', q.ID_OBJETO) USING utf8))) USING utf8)
    ELSE '' END`;
const PRODUTO = () => `CASE WHEN q.OBJETO = 'ESTOQUE_PRODUTO' THEN (SELECT ps.PRODUTO FROM ${B('principal')}.prod_setor ps WHERE ps.CODIGO = q.ID_OBJETO)
    WHEN q.OBJETO IN ('PRECO_PRODUTO', 'PRECO_PROMOCIONAL', 'PRODUTO', 'FOTO_PRODUTO') THEN q.ID_OBJETO ELSE NULL END`;

/** Lista da tela (situacao, objeto, busca, offset, limit). */
async function listar(empresaId, q = {}) {
    const onde = ["q.API = 'MERCOS'", 'q.EMPRESA_ID = :empresa'];
    const repl = { empresa: Number(empresaId) };
    if (texto(q.objeto)) { onde.push('q.OBJETO = :objeto'); repl.objeto = texto(q.objeto).toUpperCase(); }
    if (texto(q.busca)) {
        onde.push(`(CAST(q.ID_OBJETO AS CHAR) = :exato OR CAST(${PRODUTO()} AS CHAR) = :exato OR q.RESULTADO LIKE :busca OR ${DESCRICAO()} LIKE :busca)`);
        repl.exato = texto(q.busca); repl.busca = `%${texto(q.busca)}%`;
    }
    const linhas = await consultar(`SELECT q.ID AS id, q.OBJETO AS objeto, q.ID_OBJETO AS id_objeto, q.EMPRESA_ID AS empresa, q.PRIORIDADE AS prioridade, q.VALOR AS valor,
            q.RESULTADO AS resultado, CONVERT(q.CONTEUDO_JSON USING utf8) AS conteudo, DATE_FORMAT(q.DATA_CADASTRO, '%Y-%m-%d %H:%i:%s') AS data_cadastro,
            IF(q.DATA_INTEGRACAO > '1900-01-01', DATE_FORMAT(q.DATA_INTEGRACAO, '%Y-%m-%d %H:%i:%s'), NULL) AS data_integracao, ${DESCRICAO()} AS descricao, ${PRODUTO()} AS produto_id
          FROM ${B('principal')}.pendencias_integracao q WHERE ${onde.join(' AND ')} ORDER BY q.PRIORIDADE, q.DATA_CADASTRO, q.ID LIMIT 5000`, repl);
    let lista = linhas.map(paraTela);
    const situacoes = texto(q.situacao).split(',').map(texto).filter(Boolean);
    const contagem = { total: lista.length, aguardando: 0, com_erro: 0, esgotada: 0, desktop: 0 };
    lista.forEach((l) => { contagem[l.situacao] += 1; });
    if (situacoes.length) lista = lista.filter((l) => situacoes.includes(l.situacao));
    const total = lista.length;
    const inicio = Math.max(0, Number(q.offset) || 0);
    const limite = Math.min(500, Math.max(1, Number(q.limit) || 50));
    return { total, contagem, data: lista.slice(inicio, inicio + limite) };
}

async function linhasDaEmpresa(empresaId, ids) {
    return consultar(`${SELECT()} WHERE API = 'MERCOS' AND EMPRESA_ID = :empresa AND ID IN (:ids)`, { empresa: Number(empresaId), ids });
}

async function excluir(linhas) {
    if (!linhas.length) return;
    await executar(`DELETE FROM ${B('principal')}.pendencias_integracao WHERE API = 'MERCOS' AND ID IN (:ids)`, { ids: linhas.map((l) => Number(l.id)) });
}

/** Rodada da rotina (a cada 5 minutos, depois da leitura dos pedidos): varredura das notas e envio da fila. */
async function rotina(empresas) {
    for (const conf of empresas) {
        try { await require('./retorno').varrerNotas(conf); } catch (erro) { console.error(`[mercos] varredura das notas (empresa ${conf.empresaId}):`, erro.message); }
    }
    const r = await processar({});
    if (r.processadas) console.log(`[mercos] fila: ${r.processadas} pendência(s), ${r.enviadas} enviada(s), ${r.erros} com erro`);
    return r;
}

/** Rotina diária: títulos vencidos de cada empresa da web. */
async function rotinaTitulos(empresas) {
    for (const conf of empresas) {
        try {
            const r = await require('./retorno').varrerTitulos(conf);
            if (r.vencidos || r.pagos) console.log(`[mercos] títulos da empresa ${conf.empresaId}: ${r.vencidos} vencido(s) e ${r.pagos} pago(s) na fila`);
        } catch (erro) { console.error(`[mercos] títulos vencidos (empresa ${conf.empresaId}):`, erro.message); }
    }
}

module.exports = {
    API, MAX_TENTATIVAS, ESPERAS_MINUTOS, OBJETOS_WEB, NOMES_OBJETO, MINUTOS_PEDIDOS, processar, listar, linhasDaEmpresa, excluir, rotina, rotinaTitulos,
    notificarEsgotadas, situacao, podeTentar, tentativasDe, paraTela, enviarGrupo, pedidosEmDia, lerJson, registrar,
};
