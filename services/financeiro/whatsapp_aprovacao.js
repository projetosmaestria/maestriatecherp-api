const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const xkeychat = require('../integracao/xkeychat');
const ContasPagarService = require('./contas_pagar');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Confirmação do faturamento de entrada lançado pelo aplicativo pelo WhatsApp do fornecedor (XKEYchat).
 *
 * 1. enviar(): depois do POST /faturamentos com origem APP, manda a mensagem ao fornecedor e registra
 *    o envio em whatsapp_aprovacao_pagamento (ENVIADO ou FALHA com o motivo).
 * 2. processarWebhook(): evento MESSAGE_RECEIVED do XKEYchat. Confirma a mensagem na API do XKEYchat e,
 *    se a resposta for "sim", aprova os títulos do faturamento, acrescenta ao HISTORICO e grava a auditoria.
 */

const P = () => bancoEmpresa.prefixo();
const T_ENVIO = () => `${P()}_principal.whatsapp_aprovacao_pagamento`;
const T_PROCESSADA = () => `${P()}_principal.whatsapp_mensagem_processada`;

const MARCADORES = ['{fornecedor}', '{empresa}', '{numero_nf}', '{valor_total}', '{parcelas}', '{chave_pix}'];

const MENSAGEM_PADRAO = [
    'Olá, {fornecedor}!',
    'Esta é uma mensagem de teste de envio de faturamento da {empresa}.',
    '',
    'Lançamos o faturamento nº {numero_nf}, no valor total de {valor_total}.',
    'Parcelas:',
    '{parcelas}',
    '',
    'Chave PIX cadastrada para o pagamento: {chave_pix}',
    '',
    'Os dados estão corretos? Responda SIM para confirmar e liberar o pagamento.',
].join('\n');

const AGRADECIMENTO = 'Obrigado! Confirmação recebida: o pagamento do faturamento nº {numero_nf} foi liberado.';

const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });

function agoraLocal() {
    return ContasPagarService.agoraLocal();
}

function moeda(valor) {
    return 'R$ ' + (parseFloat(valor) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function dataBr(iso) {
    return String(iso || '').substring(0, 10).split('-').reverse().join('/');
}

/** 55 + DDD + número, só dígitos; null se não for um telefone brasileiro válido. */
function normalizarTelefone(valor) {
    let d = String(valor || '').replace(/\D/g, '');
    if (!d || /^0+$/.test(d)) return null;
    d = d.replace(/^0+/, '');
    if (d.length === 10 || d.length === 11) d = '55' + d;
    if (!/^55\d{10,11}$/.test(d)) return null;
    if (/^55(\d)\1+$/.test(d) || /^5500/.test(d)) return null;
    return d;
}

function telefoneDoFornecedor(fornecedor) {
    return normalizarTelefone(fornecedor && fornecedor.CELULAR) || normalizarTelefone(fornecedor && fornecedor.TELEFONE);
}

/** Texto de resposta comparável: minúsculo, sem acento, pontuação, emoji ou espaço. */
function normalizarResposta(texto) {
    return String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function classificarResposta(texto) {
    const t = normalizarResposta(texto);
    if (t === 'sim' || t === 's') return 'SIM';
    if (t === 'nao' || t === 'n') return 'NAO';
    return 'OUTRO';
}

function montarTexto(modelo, dados) {
    const texto = String(modelo || '').trim() ? String(modelo) : MENSAGEM_PADRAO;
    const valores = {
        '{fornecedor}': dados.fornecedor || '',
        '{empresa}': dados.empresa || '',
        '{numero_nf}': dados.numero_nf || '',
        '{valor_total}': moeda(dados.valor_total),
        '{parcelas}': (dados.parcelas || []).map((p, i, todas) => `${i + 1}/${todas.length} - vence ${dataBr(p.vencimento)} - ${moeda(p.valor)}`).join('\n') || 'sem parcelas',
        '{chave_pix}': dados.chave_pix || 'não cadastrada',
    };
    return texto.replace(/\{(fornecedor|empresa|numero_nf|valor_total|parcelas|chave_pix)\}/g, (m) => valores[m]);
}

/** Exemplo preenchido para a pré-visualização da tela de parâmetros. */
function previa(modelo) {
    return montarTexto(modelo, {
        fornecedor: 'Fornecedor Exemplo Ltda', empresa: 'Sua Empresa', numero_nf: '1234', valor_total: 1500,
        parcelas: [{ vencimento: '2026-11-30', valor: 750 }, { vencimento: '2026-12-30', valor: 750 }],
        chave_pix: '12.345.678/0001-90',
    });
}

async function parametros(empresaId) {
    const [linha] = await consultar(`
        SELECT whatsapp_faturamento_entrada, mensagem_whatsapp_faturamento
          FROM ${P()}_principal.empresa_parametros WHERE empresa_id = :empresaId
    `, { empresaId });
    return linha || { whatsapp_faturamento_entrada: 'N', mensagem_whatsapp_faturamento: null };
}

/** O envio vai acontecer? { ok, motivo } — usado na resposta do POST /faturamentos. */
async function podeEnviar(empresaId) {
    const param = await parametros(empresaId);
    if (param.whatsapp_faturamento_entrada !== 'S') return { ok: false, motivo: 'Envio de WhatsApp desligado nos parâmetros da empresa.' };
    const conf = await xkeychat.configuracao(empresaId);
    if (!conf) return { ok: false, motivo: 'Integração MaestriaTech Chat não cadastrada para a empresa.' };
    if (!conf.ativo) return { ok: false, motivo: 'Integração MaestriaTech Chat inativa para a empresa.' };
    if (!conf.tokenConfigurado) return { ok: false, motivo: 'Integração MaestriaTech Chat sem token.' };
    return { ok: true, modelo: param.mensagem_whatsapp_faturamento };
}

async function dadosDaNota(nfId) {
    const [nf] = await consultar(`
        SELECT n.CODIGO, n.FILIAL, n.NUMERO_NF, n.TOTAL_NF, n.CODIGO_CLI_FOR, n.CLI_FOR,
               COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL) AS EMPRESA,
               f.CODIGO AS FORN_CODIGO, IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), f.RAZAO_SOCIAL) AS FORNECEDOR,
               f.CELULAR, f.TELEFONE, f.CHAVE_PIX
          FROM ${P()}_principal.cad_nf n
          LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = n.FILIAL
          LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = n.CODIGO_CLI_FOR AND n.CLI_FOR = 'F'
         WHERE n.CODIGO = :nfId
    `, { nfId });
    if (!nf) return null;
    const parcelas = await consultar(`
        SELECT CODIGO, PARCELA, VALOR, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS VENCIMENTO
          FROM ${P()}_financeiro.ct_pagar WHERE CHAVE_MVTO = :nfId ORDER BY PARCELA, CODIGO
    `, { nfId });
    return { nf, parcelas };
}

async function registrarEnvio(dados) {
    const [id] = await db_principal.query(`
        INSERT INTO ${T_ENVIO()}
            (EMPRESA_ID, NF_ID, FORNECEDOR_ID, TELEFONE, MENSAGEM_ID, SESSION_ID, TEXTO_ENVIADO, STATUS, ERRO, DATA_ENVIO, USUARIO_ID)
        VALUES (:empresaId, :nfId, :fornecedorId, :telefone, :mensagemId, :sessionId, :texto, :status, :erro, :data, :usuarioId)
    `, {
        type: QueryTypes.INSERT,
        replacements: {
            mensagemId: null, sessionId: null, erro: null, telefone: '', texto: null, ...dados,
            erro: dados.erro ? String(dados.erro).slice(0, 500) : null, data: agoraLocal(),
        },
    });
    return id;
}

/**
 * Envia a mensagem de confirmação do faturamento ao fornecedor. Nunca lança erro: falhas ficam
 * registradas com STATUS = 'FALHA' e o motivo.
 */
async function enviar({ nfId, empresaId, usuarioId, modelo }) {
    const base = { empresaId: Number(empresaId) || 0, nfId: Number(nfId), fornecedorId: 0, usuarioId: Number(usuarioId) || 0 };
    try {
        const dados = await dadosDaNota(nfId);
        if (!dados) return null;
        const { nf, parcelas } = dados;
        base.fornecedorId = Number(nf.FORN_CODIGO) || 0;
        if (modelo === undefined) modelo = (await parametros(empresaId)).mensagem_whatsapp_faturamento;
        const texto = montarTexto(modelo, {
            fornecedor: nf.FORNECEDOR, empresa: nf.EMPRESA, numero_nf: String(nf.NUMERO_NF),
            valor_total: nf.TOTAL_NF, parcelas: parcelas.map((p) => ({ vencimento: p.VENCIMENTO, valor: p.VALOR })),
            chave_pix: String(nf.CHAVE_PIX || '').trim(),
        });
        const telefone = telefoneDoFornecedor(nf);
        if (!nf.FORN_CODIGO) return registrarEnvio({ ...base, texto, status: 'FALHA', erro: 'Faturamento sem fornecedor.' });
        if (!telefone) {
            return registrarEnvio({ ...base, texto, status: 'FALHA', erro: 'Fornecedor sem celular/telefone válido no cadastro.' });
        }
        try {
            const enviado = await xkeychat.enviarTexto({ empresaId, telefone, texto });
            if (!enviado.id) throw new xkeychat.ErroXkeychat(`O MaestriaTech Chat não devolveu o id da mensagem${enviado.failedReason ? `: ${enviado.failedReason}` : ''}.`);
            if (enviado.status === 'FAILED') throw new xkeychat.ErroXkeychat(`O MaestriaTech Chat recusou o envio: ${enviado.failedReason || 'FAILED'}`);
            return registrarEnvio({ ...base, telefone, texto, status: 'ENVIADO', mensagemId: enviado.id, sessionId: enviado.sessionId });
        } catch (erro) {
            return registrarEnvio({ ...base, telefone, texto, status: 'FALHA', erro: erro.message || String(erro) });
        }
    } catch (erro) {
        console.error('WhatsApp faturamento: erro ao enviar', nfId, erro);
        try { return await registrarEnvio({ ...base, status: 'FALHA', erro: erro.message || String(erro) }); } catch (e) { return null; }
    }
}

/** Envios de um faturamento (tela de visualização). */
async function envios(nfId) {
    return consultar(`
        SELECT ID AS id, STATUS AS status, TELEFONE AS telefone, ERRO AS erro, RESPOSTA AS resposta,
               DATE_FORMAT(DATA_ENVIO, '%Y-%m-%d %H:%i:%s') AS data_envio,
               DATE_FORMAT(DATA_RESPOSTA, '%Y-%m-%d %H:%i:%s') AS data_resposta
          FROM ${T_ENVIO()} WHERE NF_ID = :nfId ORDER BY ID DESC
    `, { nfId });
}

/* ---------------------------------------------------------------- webhook ---- */

/** Empresa dona da chave do webhook (ou null). */
async function empresaDaChave(chave) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(chave || ''))) return null;
    const [linha] = await consultar(`SELECT empresa_id FROM ${P()}_principal.empresa_parametros WHERE whatsapp_webhook_chave = :chave`, { chave });
    return linha ? Number(linha.empresa_id) : null;
}

/** Mensagem do evento: o content pode ser a própria mensagem ou trazê-la em message / lastMessage. */
function extrairMensagem(content) {
    if (!content || typeof content !== 'object') return null;
    const candidatos = [content.message, content.lastMessage, content];
    const msg = candidatos.find((c) => c && typeof c === 'object' && c.id && (c.text !== undefined || c.direction || c.sessionId)) || null;
    if (!msg) return null;
    const contato = content.contact || msg.contact || (content.session && content.session.contact) || {};
    return {
        id: String(msg.id),
        sessionId: msg.sessionId || content.sessionId || (content.session && content.session.id) || (content.lastMessage ? content.id : null) || null,
        direction: msg.direction || null,
        text: msg.text ?? null,
        telefone: normalizarTelefone(contato.phonenumber || contato.phoneNumber || msg.from || ''),
    };
}

const PENDENTES = "('ENVIADO','RESPONDIDO','RECUSADO')";

async function envioPendente(empresaId, msg) {
    if (msg.sessionId) {
        const [porSessao] = await consultar(`
            SELECT * FROM ${T_ENVIO()} WHERE EMPRESA_ID = :empresaId AND SESSION_ID = :sessao AND STATUS IN ${PENDENTES}
             ORDER BY ID DESC LIMIT 1
        `, { empresaId, sessao: String(msg.sessionId) });
        if (porSessao) return porSessao;
    }
    if (msg.telefone) {
        const [porTelefone] = await consultar(`
            SELECT * FROM ${T_ENVIO()} WHERE EMPRESA_ID = :empresaId AND TELEFONE = :telefone AND STATUS IN ${PENDENTES}
             ORDER BY ID DESC LIMIT 1
        `, { empresaId, telefone: msg.telefone });
        if (porTelefone) return porTelefone;
    }
    return null;
}

/** Marca a mensagem como processada; false se já tinha sido (idempotência). */
async function reivindicar(mensagemId, empresaId) {
    const [, meta] = await executar(`INSERT IGNORE INTO ${T_PROCESSADA()} (MENSAGEM_ID, EMPRESA_ID, DATA_HORA) VALUES (:id, :empresaId, :data)`,
        { id: mensagemId, empresaId, data: agoraLocal() });
    const afetadas = typeof meta === 'number' ? meta : (meta && meta.affectedRows);
    return afetadas === undefined ? true : afetadas > 0;
}

async function liberar(mensagemId) {
    await executar(`DELETE FROM ${T_PROCESSADA()} WHERE MENSAGEM_ID = :id`, { id: mensagemId }).catch(() => {});
}

function reqSintetico(usuarioId) {
    // Auditoria em nome de quem lançou o faturamento, com origem identificável no log
    return { userId: usuarioId, headers: {}, ip: 'XKEYchat', origemAuditoria: 'WHATSAPP' };
}

const ROTULOS = { liberado_pagamento: 'Pagamento aprovado', data_aprovacao: 'Data da aprovação', aprovador: 'Aprovador', historico: 'Histórico' };

async function aprovarTitulos(envio, textoResposta, mensagemId) {
    const telefone = envio.TELEFONE;
    const quando = agoraLocal();
    const historico = `Pagamento liberado pelo WhatsApp do fornecedor (${telefone}) em ${dataBr(quando)} ${quando.substring(11, 16)} - resposta: "${ContasPagarService.ascii(textoResposta).trim().slice(0, 200)}"`;
    const lerTitulos = (transaction) => consultar(`
        SELECT CODIGO, DOCUMENTO, LIBERADO_PAGAMENTO, APROVADOR_ID, DATE_FORMAT(DATA_APROVACAO, '%Y-%m-%d %H:%i:%s') AS DATA_APROVACAO,
               CONVERT(HISTORICO USING utf8) AS HISTORICO
          FROM ${P()}_financeiro.ct_pagar WHERE CHAVE_MVTO = :nfId ORDER BY PARCELA, CODIGO
    `, { nfId: envio.NF_ID }, transaction);

    let antes = [];
    let depois = [];
    let jaAprovado = false;
    await db_principal.transaction(async (transaction) => {
        const [atual] = await consultar(`SELECT STATUS FROM ${T_ENVIO()} WHERE ID = :id FOR UPDATE`, { id: envio.ID }, transaction);
        if (!atual || atual.STATUS === 'APROVADO') { jaAprovado = true; return; }
        antes = await lerTitulos(transaction);
        // Títulos na aprovação por alçada não são liberados pelo fornecedor: seguem a cadeia de aprovação
        const naAlcada = antes.length ? await consultar(`SELECT PAGAR_ID FROM ${P()}_financeiro.aprovacao_titulo WHERE PAGAR_ID IN (:c)`, { c: antes.map((t) => t.CODIGO) }, transaction).catch(() => []) : [];
        const foraDaAlcada = new Set(antes.map((t) => t.CODIGO).filter((c) => !naAlcada.some((a) => Number(a.PAGAR_ID) === Number(c))));
        const pendentes = antes.filter((t) => t.LIBERADO_PAGAMENTO !== 'S' && foraDaAlcada.has(t.CODIGO)).map((t) => t.CODIGO);
        await ContasPagarService.aprovar({ codigos: pendentes, aprovado: true, usuarioId: envio.USUARIO_ID, historico, transaction });
        await executar(`
            UPDATE ${T_ENVIO()} SET STATUS = 'APROVADO', RESPOSTA = :resposta, RESPOSTA_MENSAGEM_ID = :mensagemId, DATA_RESPOSTA = :data
             WHERE ID = :id
        `, { id: envio.ID, resposta: String(textoResposta || '').slice(0, 1000), mensagemId, data: quando }, transaction);
        depois = await lerTitulos(transaction);
    });
    if (jaAprovado) return { status: 'JA_APROVADO' };

    const req = reqSintetico(envio.USUARIO_ID);
    for (const novo of depois) {
        const velho = antes.find((t) => t.CODIGO === novo.CODIGO);
        if (!velho || velho.LIBERADO_PAGAMENTO === 'S') continue;
        await auditoria.registrar(req, {
            tabela: 'ct_pagar', entidade: 'Conta a pagar', registroId: novo.CODIGO, acao: 'A', rotulos: ROTULOS,
            antes: { liberado_pagamento: velho.LIBERADO_PAGAMENTO, data_aprovacao: velho.DATA_APROVACAO || '', aprovador: velho.APROVADOR_ID || '', historico: velho.HISTORICO || '' },
            depois: { liberado_pagamento: novo.LIBERADO_PAGAMENTO, data_aprovacao: novo.DATA_APROVACAO || '', aprovador: novo.APROVADOR_ID || '', historico: novo.HISTORICO || '' },
            descricao: `doc. ${novo.DOCUMENTO} - liberado pelo WhatsApp do fornecedor (${telefone})`,
        });
    }

    // Agradecimento (opcional): falha aqui não desfaz a aprovação
    try {
        const [nf] = await consultar(`SELECT NUMERO_NF FROM ${P()}_principal.cad_nf WHERE CODIGO = :id`, { id: envio.NF_ID });
        const texto = AGRADECIMENTO.replace('{numero_nf}', nf ? String(nf.NUMERO_NF) : '');
        await xkeychat.enviarTexto({ empresaId: envio.EMPRESA_ID, telefone, texto, sessionId: envio.SESSION_ID || undefined });
    } catch (erro) {
        console.warn('WhatsApp faturamento: agradecimento não enviado', envio.ID, erro.message);
    }
    return { status: 'APROVADO', titulos: depois.length };
}

/**
 * Trata um evento do webhook do XKEYchat. Devolve o que foi feito (para log/teste); nunca lança erro.
 */
async function processarWebhook(empresaId, corpo) {
    try {
        const evento = String((corpo && (corpo.eventType || corpo.event)) || '').toUpperCase();
        if (evento !== 'MESSAGE_RECEIVED') return { ignorado: `evento ${evento || 'sem tipo'}` };
        const msg = extrairMensagem(corpo.content);
        if (!msg) return { ignorado: 'mensagem não identificada no evento' };
        if (msg.direction && msg.direction !== 'TO_HUB') return { ignorado: 'mensagem não foi enviada pelo contato' };

        if (!(await reivindicar(msg.id, empresaId))) return { ignorado: 'mensagem já processada' };

        const envio = await envioPendente(empresaId, msg);
        if (!envio) return { ignorado: 'nenhum envio pendente para a conversa' };

        // Confirma a mensagem na API do XKEYchat (não confia só no corpo do webhook)
        let confirmada;
        try {
            confirmada = await xkeychat.obterMensagem(empresaId, msg.id);
        } catch (erro) {
            if (erro.status === 404) return { ignorado: 'mensagem não encontrada no MaestriaTech Chat' };
            await liberar(msg.id); // falha temporária: uma nova entrega do webhook pode reprocessar
            return { erro: `não foi possível confirmar a mensagem no MaestriaTech Chat: ${erro.message}` };
        }
        if (!confirmada || String(confirmada.id || msg.id) !== msg.id) return { ignorado: 'mensagem diferente no MaestriaTech Chat' };
        if (confirmada.direction && confirmada.direction !== 'TO_HUB') return { ignorado: 'mensagem não foi enviada pelo contato (MaestriaTech Chat)' };
        const sessaoConfirmada = confirmada.sessionId || msg.sessionId || null;
        if (envio.SESSION_ID && sessaoConfirmada && String(sessaoConfirmada) !== String(envio.SESSION_ID)) {
            return { ignorado: 'mensagem de outra conversa' };
        }
        if (!envio.SESSION_ID && sessaoConfirmada) {
            await executar(`UPDATE ${T_ENVIO()} SET SESSION_ID = :sessao WHERE ID = :id AND SESSION_ID IS NULL`, { sessao: String(sessaoConfirmada), id: envio.ID });
            envio.SESSION_ID = String(sessaoConfirmada);
        }

        const texto = confirmada.text ?? msg.text ?? '';
        const tipo = classificarResposta(texto);
        if (tipo === 'SIM') return { envio: envio.ID, ...(await aprovarTitulos(envio, texto, msg.id)) };

        const status = tipo === 'NAO' ? 'RECUSADO' : 'RESPONDIDO';
        await executar(`
            UPDATE ${T_ENVIO()} SET STATUS = :status, RESPOSTA = :resposta, RESPOSTA_MENSAGEM_ID = :mensagemId, DATA_RESPOSTA = :data
             WHERE ID = :id AND STATUS <> 'APROVADO'
        `, { id: envio.ID, status, resposta: String(texto).slice(0, 1000), mensagemId: msg.id, data: agoraLocal() });
        return { envio: envio.ID, status };
    } catch (erro) {
        console.error('WhatsApp faturamento: erro no webhook', erro);
        return { erro: erro.message || String(erro) };
    }
}

module.exports = {
    MENSAGEM_PADRAO, MARCADORES, montarTexto, previa, podeEnviar, enviar, envios,
    empresaDaChave, processarWebhook, extrairMensagem, classificarResposta, normalizarTelefone,
    // usados pelo termo de entrega dos retrabalhos (services/ppcp/retrabalho_termo.js), que divide o mesmo webhook
    envioPendente, reivindicar, liberar,
};
