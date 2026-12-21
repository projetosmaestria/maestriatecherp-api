const { QueryTypes } = require('sequelize');

/*
 * Datafrete — envio das notas fiscais à Datafrete (POST <URL>/cotacao), pela fila do SAX desktop
 * (${DB_PREFIX}_principal.pendencias_integracao com API = 'DATAFRETE' e OBJETO = 'NOTA_FISCAL';
 * InserePendenciaIntegracaoDatafrete e TIntegracaoDatafrete.integrarNotaFiscal do desktop).
 *
 * Quem entra na fila: a nota autorizada (pelo SAX Web, services/fiscal/sysnf/nfe.js, ou pelo desktop) cuja cotação
 * Datafrete existe (na nota ou no pedido de origem). O desktop grava uma linha por empresa com a integração ligada; a web
 * grava uma só (a empresa da nota, se ligada; senão a única ligada; senão a primeira). Na hora de enviar, as linhas da
 * mesma nota viram um envio só, com a configuração da empresa da nota (ou da linha).
 *
 * Corpo (igual ao desktop): { token, cod_tabela (Código no Datafrete da transportadora da nota), pedido, serie_documento,
 * cotacao_id }. Sucesso = codigo_retorno 1: apaga as linhas da nota. Erro: RESULTADO, DATA_INTEGRACAO e tentativas em
 * CONTEUDO_JSON, com nova tentativa automática depois de 5, 15, 60 e 240 minutos até MAX_TENTATIVAS; depois só pela tela
 * de pendências (reenviar 433.47, excluir 433.48). Erro definitivo (nota sem transportadora com código Datafrete, sem
 * cotação, empresa sem integração) vai direto para o usuário. Nota ainda não autorizada: aguarda, sem gastar tentativa.
 *
 * Rotina automática (cron.js, só com DATAFRETE_AGENDADO=S): só as pendências dos últimos DIAS_AUTOMATICO dias (bases com
 * milhares de pendências antigas, nunca enviadas pelo desktop, não são despejadas na Datafrete); as antigas ficam para o
 * usuário reenviar ou excluir na tela.
 */

const API = 'DATAFRETE';
const OBJETO = 'NOTA_FISCAL';
const PRIORIDADE = 1;
const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const DIAS_AUTOMATICO = 30;
const POR_RODADA = 100;

const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');
const B = (nome) => bancoEmpresa().banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB DATAFRETE' };

function lerJson(v) {
    try { const o = JSON.parse(texto(Buffer.isBuffer(v) ? v.toString('utf8') : v) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
}

/** Tentativas que valem para a linha (zeradas se a pendência foi renovada depois da última tentativa). */
function tentativasDe(p) {
    const c = lerJson(p.conteudo);
    if (!c.cadastro || texto(c.cadastro) !== texto(p.data_cadastro)) return 0;
    return Number(c.tentativas) || 0;
}

/** aguardando | com_erro | esgotada */
function situacao(p) {
    const c = lerJson(p.conteudo);
    if (!texto(p.resultado) || c.aguardar) return 'aguardando';
    if (c.definitivo && texto(c.cadastro) === texto(p.data_cadastro)) return 'esgotada';
    if (tentativasDe(p) >= MAX_TENTATIVAS) return 'esgotada';
    return 'com_erro';
}

/** A rotina automática pode tentar agora? (manual = sempre) */
function podeTentar(p, { manual = false, agora = Date.now() } = {}) {
    if (manual) return true;
    if (situacao(p) === 'esgotada') return false;
    const cadastro = p.data_cadastro ? Date.parse(`${texto(p.data_cadastro).replace(' ', 'T')}`) : 0;
    if (cadastro && agora - cadastro > DIAS_AUTOMATICO * 86400000) return false;
    if (!texto(p.resultado)) return true;
    const c = lerJson(p.conteudo);
    const ultima = p.data_integracao ? Date.parse(`${texto(p.data_integracao).replace(' ', 'T')}`) : 0;
    const espera = c.aguardar ? 15 : ESPERAS_MINUTOS[Math.max(0, Math.min(ESPERAS_MINUTOS.length - 1, tentativasDe(p) - 1))];
    return !ultima || agora - ultima >= espera * 60000;
}

/** Trava nomeada por base: uma rodada da fila por vez (rotina e botões). */
async function comTrava(trabalho) {
    const nome = `${bancoEmpresa().prefixo()}_saxweb_datafrete_fila`;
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

const SELECT = () => `SELECT ID AS id, OBJETO AS objeto, ID_OBJETO AS id_objeto, EMPRESA_ID AS empresa, VALOR AS valor, RESULTADO AS resultado,
    CONTEUDO_JSON AS conteudo, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d %H:%i:%s') AS data_cadastro,
    IF(DATA_INTEGRACAO > '1900-01-01', DATE_FORMAT(DATA_INTEGRACAO, '%Y-%m-%d %H:%i:%s'), NULL) AS data_integracao
    FROM ${B('principal')}.pendencias_integracao`;

/** Nota com o que o envio precisa (null se não existe). */
async function nota(id) {
    const [n] = await consultar(`
        SELECT nf.CODIGO codigo, nf.FILIAL filial, nf.NUMERO_NF numero, nf.PEDIDO pedido, nf.SITUACAO_NFE situacao_nfe, TRIM(s.SERIE) serie,
               TRIM(nf.COTACAO_DATAFRETE_ID) cotacao_nf, TRIM(o.COTACAO_DATAFRETE_ID) cotacao_pedido,
               nf.TRANSPORTADORA transportadora, f.DATAFRETE_ID datafrete_id, TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)) transportadora_nome
          FROM ${B('principal')}.cad_nf nf
          LEFT JOIN ${B('principal')}.series s ON s.CODIGO = nf.SERIE
          LEFT JOIN ${B('principal')}.cad_orca o ON o.CODIGO = nf.PEDIDO
          LEFT JOIN ${B('publico')}.cad_forn f ON f.CODIGO = nf.TRANSPORTADORA
         WHERE nf.CODIGO = :id`, { id: Number(id) || 0 });
    return n || null;
}

const cotacaoDa = (n) => texto(n.cotacao_nf) || texto(n.cotacao_pedido);

/** Empresa cuja configuração envia a nota: a da nota, se ligada; senão a única ligada; senão a da linha / a primeira. */
function escolherConfiguracao(ativas, filial, empresaLinha) {
    return ativas.find((c) => c.empresaId === Number(filial)) || (ativas.length === 1 ? ativas[0] : null)
        || ativas.find((c) => c.empresaId === Number(empresaLinha)) || ativas[0] || null;
}

/**
 * Enfileira a nota (depois da autorização), como InserePendenciaIntegracaoDatafrete do desktop: só com a integração
 * ligada e com cotação Datafrete na nota ou no pedido. Nunca lança erro (não atrapalha a emissão). Devolve true se entrou.
 */
async function enfileirarNota(id) {
    try {
        const ativas = await require('./configuracao').ativas();
        if (!ativas.length) return false;
        const n = await nota(id);
        if (!n || !cotacaoDa(n)) return false;
        const conf = escolherConfiguracao(ativas, n.filial, 0);
        await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (OBJETO, ID_OBJETO, DATA_CADASTRO, ID_USUARIO, API, RESULTADO, PRIORIDADE, EMPRESA_ID, VALOR, tabela_preco_id, CONTEUDO_JSON)
            VALUES (:objeto, :id, NOW(), NULL, :api, NULL, :prioridade, :empresa, '', 0, :json)
            ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO), RESULTADO = NULL, CONTEUDO_JSON = VALUES(CONTEUDO_JSON)`, {
            objeto: OBJETO, id: Number(n.codigo), api: API, prioridade: PRIORIDADE, empresa: conf.empresaId, json: JSON.stringify({ origem: 'SAXWEB' }),
        });
        return true;
    } catch (erro) {
        console.error(`[datafrete] nota ${id} não entrou na fila de envio:`, erro.message);
        return false;
    }
}

/** Envia uma nota. Devolve { ok, mensagem, aguardar?, definitivo? }. */
async function enviarNota(id, conf, { http = null } = {}) {
    const calculo = require('./calculo');
    const cliente = http || require('./cliente_http');
    const n = await nota(id);
    if (!n) return { ok: true, nada: true, mensagem: 'nota excluída: nada a enviar' };
    if (texto(n.situacao_nfe) === 'C') return { ok: true, nada: true, mensagem: 'nota cancelada: nada a enviar' };
    if (texto(n.situacao_nfe) && texto(n.situacao_nfe) !== 'A') return { ok: false, aguardar: true, mensagem: 'Aguardando a autorização da nota.' };
    const cotacaoId = cotacaoDa(n);
    if (!cotacaoId) return { ok: false, definitivo: true, mensagem: 'Não enviado: a nota e o pedido não têm cotação Datafrete.' };
    if (!(Number(n.datafrete_id) > 0)) {
        return {
            ok: false, definitivo: true,
            mensagem: Number(n.transportadora) > 0
                ? `Não enviado: a transportadora ${n.transportadora} - ${texto(n.transportadora_nome)} está sem o "Código no Datafrete" (Cadastros > Fornecedores).`
                : 'Não enviado: a nota está sem transportadora.',
        };
    }
    if (!conf || !conf.url || !conf.token) return { ok: false, definitivo: true, mensagem: 'Não enviado: a integração Datafrete está desligada ou sem URL/token.' };
    const corpo = calculo.corpoNota({ token: conf.token, codTabela: n.datafrete_id, pedidoId: n.pedido, serie: n.serie, cotacaoId });
    try {
        const r = await cliente.enviarNota(conf, corpo);
        const json = r.json || {};
        if (Number(json.codigo_retorno) === 1) return { ok: true, mensagem: `nota ${n.numero} enviada (cotação ${cotacaoId})` };
        const msg = json.mensagem || json.message || json.erro || JSON.stringify(json);
        return { ok: false, mensagem: `A Datafrete não aceitou a nota ${n.numero}: ${require('./cliente_http').mascarar(typeof msg === 'string' ? msg : JSON.stringify(msg), conf.token)}` };
    } catch (erro) {
        if (erro && erro.codigo === 'nao_liberado') return { ok: false, aguardar: true, mensagem: erro.message };
        return { ok: false, mensagem: `Erro ao enviar: ${erro && erro.message ? erro.message : erro}` };
    }
}

/** Grava o resultado de uma linha. Devolve true quando ela acabou de esgotar as tentativas. */
async function registrar(p, r, req) {
    if (r.ok) {
        await executar(`DELETE FROM ${B('principal')}.pendencias_integracao WHERE API = :api AND OBJETO = :objeto AND ID_OBJETO = :id`, { api: API, objeto: OBJETO, id: Number(p.id_objeto) });
        if (!r.nada) {
            await require('../../../utils/auditoria').logDesktop(reqSistema(req), '5', `O OBJETO ${p.objeto} - ID: ${p.id_objeto} -Datafrete- FOI INTEGRADO COM SUCESSO (MaestriaTech): ${r.mensagem}`.slice(0, 1000)).catch(() => {});
        }
        return false;
    }
    const anterior = tentativasDe(p);
    const conteudo = {
        origem: 'SAXWEB', cadastro: p.data_cadastro, tentativas: r.aguardar ? anterior : (r.definitivo ? MAX_TENTATIVAS : anterior + 1),
        ...(r.aguardar ? { aguardar: true } : {}), ...(r.definitivo ? { definitivo: true } : {}),
    };
    await executar(`UPDATE ${B('principal')}.pendencias_integracao SET RESULTADO = :resultado, DATA_INTEGRACAO = NOW(), ID_USUARIO = :usuario, CONTEUDO_JSON = :json
        WHERE API = :api AND OBJETO = :objeto AND ID_OBJETO = :id`, {
        resultado: String(r.mensagem || 'erro').slice(0, 2000), usuario: req && Number(req.userId) > 0 ? Number(req.userId) : null, json: JSON.stringify(conteudo),
        api: API, objeto: OBJETO, id: Number(p.id_objeto),
    });
    return !r.aguardar && anterior < MAX_TENTATIVAS && conteudo.tentativas >= MAX_TENTATIVAS;
}

/** Sino de quem tem a 433.47 (e a empresa liberada) e dos supervisores quando notas esgotam as tentativas. */
async function notificarEsgotadas(empresa, linhas) {
    if (!linhas.length) return 0;
    try {
        const usuarios = await consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${B('publico')}.cad_vend v
            WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
              AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${B('principal')}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = '433.47')
                AND EXISTS (SELECT 1 FROM ${B('principal')}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`, { empresa: Number(empresa) });
        if (!usuarios.length) return 0;
        const notificacao = require('../../../utils/notificacao');
        const lista = linhas.slice(0, 10).map((l) => `- Nota ${l.p.id_objeto}: ${l.r.mensagem}`).join('\n');
        let n = 0;
        for (const { usuario } of usuarios) {
            await notificacao.criar(usuario, {
                tipo: 'DATAFRETE_FILA', titulo: `Datafrete: ${linhas.length} nota(s) não enviada(s) (empresa ${empresa})`, link: 'param/integracoes/pendencias',
                registroTabela: 'pendencias_integracao', registroId: String(linhas[0].p.id),
                mensagem: `${linhas.length} nota(s) não foram enviadas à Datafrete depois das tentativas automáticas e esperam você reenviar ou excluir (Parâmetros > Integrações > Pendências de integração):\n${lista}${linhas.length > 10 ? `\n... e mais ${linhas.length - 10}` : ''}`,
            });
            n += 1;
        }
        return n;
    } catch (erro) {
        console.error(`[datafrete] notificação da fila (empresa ${empresa}):`, erro.message);
        return 0;
    }
}

/**
 * Processa a fila. opcoes: { ids (linhas escolhidas na tela), manual (tela: tenta também as esgotadas e as antigas), req,
 * http (testes: cliente com enviarNota), configuracoes (testes: lista das ligadas) }. Devolve { processadas, enviadas, erros, itens }.
 */
async function processar({ ids = [], manual = false, req = null, http = null, configuracoes = null } = {}) {
    return comTrava(async () => {
        const filtros = ['API = :api', 'OBJETO = :objeto'];
        const repl = { api: API, objeto: OBJETO };
        const lista = (ids || []).map(Number).filter((n) => n > 0);
        if (lista.length) { filtros.push('ID IN (:ids)'); repl.ids = lista; }
        if (!manual) filtros.push(`DATA_CADASTRO >= DATE_SUB(NOW(), INTERVAL ${DIAS_AUTOMATICO} DAY)`);
        const pendencias = await consultar(`${SELECT()} WHERE ${filtros.join(' AND ')} ORDER BY PRIORIDADE, DATA_CADASTRO, ID LIMIT ${POR_RODADA * 3}`, repl);
        const resumo = { processadas: 0, enviadas: 0, erros: 0, itens: [] };
        const ativas = configuracoes || await require('./configuracao').ativas();
        // Uma nota por vez, mesmo com várias linhas (o desktop grava uma por empresa ligada)
        const porNota = new Map();
        for (const p of pendencias) {
            if (!podeTentar(p, { manual })) continue;
            if (!porNota.has(Number(p.id_objeto))) porNota.set(Number(p.id_objeto), p);
        }
        const esgotadas = new Map();
        for (const p of [...porNota.values()].slice(0, POR_RODADA)) {
            const n = await nota(p.id_objeto).catch(() => null);
            const conf = escolherConfiguracao(ativas, n ? n.filial : 0, p.empresa);
            let r;
            try { r = await enviarNota(p.id_objeto, conf, { http }); } catch (erro) { r = { ok: false, mensagem: `Erro ao enviar: ${erro.message}` }; }
            resumo.processadas += 1;
            if (r.ok) resumo.enviadas += 1; else resumo.erros += 1;
            if (await registrar(p, r, req)) {
                const e = Number(p.empresa) || 0;
                if (!esgotadas.has(e)) esgotadas.set(e, []);
                esgotadas.get(e).push({ p, r });
            }
            resumo.itens.push({ id: Number(p.id), objeto: p.objeto, id_objeto: Number(p.id_objeto), empresa: Number(p.empresa), ok: !!r.ok, aguardar: !!r.aguardar, mensagem: r.mensagem });
        }
        // Linhas escolhidas na tela que são a mesma nota de outra já enviada agora: mesmo resultado
        if (lista.length) {
            for (const p of pendencias) {
                if (resumo.itens.some((i) => i.id === Number(p.id))) continue;
                const irma = resumo.itens.find((i) => i.id_objeto === Number(p.id_objeto));
                if (irma) resumo.itens.push({ ...irma, id: Number(p.id), empresa: Number(p.empresa) });
            }
        }
        if (!manual) for (const [empresa, linhas] of esgotadas) resumo.notificados = (resumo.notificados || 0) + await notificarEsgotadas(empresa, linhas);
        return resumo;
    });
}

/** Rotina a cada minuto (cron.js). */
async function rotina() {
    const r = await processar({});
    if (r.processadas) console.log(`[datafrete] fila: ${r.processadas} nota(s), ${r.enviadas} enviada(s), ${r.erros} com erro`);
    return r;
}

/** Definição para a tela de Pendências de integração (utils/modulos_pendencias.js). */
const pendencias = {
    api: API,
    nome: 'Datafrete',
    embutida: true,
    objetos: { NOTA_FISCAL: 'Nota fiscal (envio da cotação)' },
    permissoes: {
        consultar: ['433.47', '433.48'], reprocessar: ['433.47'], excluir: ['433.48'],
        caminho: 'Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech',
    },
    reprocessar: async (req, linhas) => {
        const r = await processar({ ids: linhas.map((l) => Number(l.id)), manual: true, req });
        if (r.ocupado) return { enviadas: 0, erros: 0, itens: [], message: 'A fila da Datafrete está sendo enviada agora pela rotina automática. Tente de novo em instantes.' };
        return r;
    },
};

module.exports = {
    API, OBJETO, MAX_TENTATIVAS, ESPERAS_MINUTOS, DIAS_AUTOMATICO, enfileirarNota, enviarNota, processar, rotina, situacao, podeTentar, tentativasDe,
    escolherConfiguracao, notificarEsgotadas, pendencias,
};
