const { QueryTypes } = require('sequelize');

/*
 * Loja Integrada — nota, situação e rastreio de volta para a loja (etapa 5; levantamento, seções 1.1 e 2.1, defeitos 1 a
 * 3). Toda chamada leva as chaves na query e a URL sem barra dupla (cliente_http.montarUrl). O número do pedido na loja
 * é pedido_lojaintegrada.NUMERO (ou, nos pedidos importados pelo desktop, os dígitos de cad_orca.ID_INTERNA) e o envio é
 * pedido_lojaintegrada.ENVIO_ID (ou cad_orca.LOJA_INTEGRADA_ENVIO_ID).
 *
 * Objetos da fila (pendencias_integracao, API LOJA_INTEGRADA, formato do desktop):
 *   NOTA_FISCAL (11)             ID_OBJETO = cad_nf.CODIGO, só com a NF-e autorizada (SITUACAO_NFE = 'A'; antes disso
 *                                espera sem gastar tentativa). Com "Enviar a nota fiscal": POST integration/pedido/nf
 *                                (multipart: account_key = chave da API, access_key = chave da NF-e, sale_number, url do
 *                                portal da NF-e, date, invoice_number, serie — como o desktop). Depois a situação: "Marcar
 *                                como enviado ao faturar" → pedido_enviado (o desktop criava um rastreio vazio e mandava
 *                                objeto ""; defeito 3); senão a "Situação na loja ao faturar" (vazia = não muda; o desktop
 *                                mandava sempre em_producao).
 *   RASTREIO_TRANSPORTADORA (12) ID_OBJETO = codigo_rastreamento.CODIGO. PUT pedido_envio/{envio} { objeto } e a situação
 *                                pedido_enviado (ou pedido_entregue, com a data de entrega no rastreio).
 *   STATUS_PEDIDO (10)           ID_OBJETO = cad_orca.CODIGO. Cancelado no SAX → PUT situacao/pedido/{numero}
 *                                { codigo: pedido_cancelado } (com "Cancelar na loja"); nunca para o pedido que a própria
 *                                loja cancelou (pedido_lojaintegrada.SITUACAO = 'C' ou RETORNO_SITUACAO já
 *                                pedido_cancelado). Não cancelado (pendência do desktop: orçamento convertido em pedido)
 *                                → pedido_pago, se a loja ainda o tem aguardando pagamento ou em análise.
 *
 * A situação nunca volta atrás: pedido já enviado não recebe a "situação ao faturar", entregue não volta a enviado, e
 * cancelado (na loja ou pelo SAX) não recebe mais nada.
 *
 * Quem gera: o cancelamento da tela de Vendas (aoCancelarPedido, dentro da transação, sem chamar a loja), a varredura
 * da rotina da fila (varrer: notas autorizadas, rastreios e cancelamentos dos pedidos importados pela web ainda não
 * avisados — o faturamento de pedidos é feito também no SAX desktop) e o próprio desktop (InserePendenciaIntegracao
 * LojaIntegrada). O que já foi avisado (ou descartado pelo usuário) fica em pedido_lojaintegrada.RETORNO_* e não volta.
 */

const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const PRIORIDADES = { STATUS_PEDIDO: 10, NOTA_FISCAL: 11, RASTREIO_TRANSPORTADORA: 12 };
const URL_PORTAL_NFE = 'https://www.nfe.fazenda.gov.br/portal/principal.aspx';
const CANCELADOS_NA_LOJA = ['pedido_cancelado', 'pagamento_devolvido'];
const ORDEM = { pedido_pago: 1, pedido_enviado: 3, pedido_entregue: 4, pedido_cancelado: 9 };
const ordem = (codigo) => (codigo ? (ORDEM[codigo] || 2) : 0);

const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });

/** Insere (ou renova) a pendência na fila, no formato do desktop. */
async function enfileirar({ objeto, idObjeto, empresa, valor = '' }, transaction = null) {
    await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES (:id, :objeto, 'LOJA_INTEGRADA', NOW(), :empresa, :prioridade, :valor, 0, '')
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = IF(RESULTADO IS NULL OR RESULTADO = '', DATA_CADASTRO, VALUES(DATA_CADASTRO))`,
    { id: Number(idObjeto), objeto, empresa: Number(empresa), prioridade: PRIORIDADES[objeto] || 1, valor: String(valor || '') }, transaction);
}

// ------------------------------------------------------------------------------------------------ leitura

/** Pedido do SAX + vínculo com a loja. */
async function pedidoDaLoja(codigo) {
    const [l] = await consultar(`SELECT o.CODIGO AS codigo, o.SITUACAO AS situacao, o.FILIAL AS filial, IFNULL(o.LOJA_INTEGRADA, 'N') AS loja,
            TRIM(o.ID_INTERNA) AS id_interna, IFNULL(o.LOJA_INTEGRADA_ENVIO_ID, 0) AS envio_orca,
            p.ID AS registro, p.EMPRESA_ID AS empresa, p.NUMERO AS numero, p.ENVIO_ID AS envio, p.SITUACAO AS situacao_registro,
            p.SITUACAO_LOJA AS situacao_loja, p.RETORNO_NOTA_ID AS nota_avisada, p.RETORNO_RASTREIO_ID AS rastreio_id,
            p.RETORNO_RASTREIO AS rastreio, p.RETORNO_SITUACAO AS situacao_enviada
          FROM ${B('principal')}.cad_orca o
          LEFT JOIN ${B('principal')}.pedido_lojaintegrada p ON p.PEDIDO_ID = o.CODIGO
         WHERE o.CODIGO = :codigo ORDER BY p.ID DESC LIMIT 1`, { codigo: Number(codigo) || 0 });
    if (!l) return null;
    const numero = Number(l.numero) || Number(texto(l.id_interna).replace(/\D/g, '')) || 0;
    const envio = Number(l.envio) || Number(l.envio_orca) || 0;
    const ligado = l.loja === 'S' || Number(l.registro) > 0;
    const canceladoNaLoja = l.situacao_registro === 'C' || CANCELADOS_NA_LOJA.includes(texto(l.situacao_loja));
    return { ...l, numero, envio, ligado, canceladoNaLoja };
}

async function notaFiscal(codigo) {
    const [n] = await consultar(`SELECT n.CODIGO AS codigo, n.PEDIDO AS pedido, n.NUMERO_NF AS numero, TRIM(IFNULL(s.SERIE, n.SERIE)) AS serie,
            TRIM(n.CHAVE_NFE) AS chave, IFNULL(n.SITUACAO_NFE, 'N') AS situacao_nfe, IFNULL(n.CANCELADA, 'N') AS cancelada,
            CONCAT(DATE_FORMAT(n.DATA_EMISSAO, '%Y-%m-%d'), ' ', IFNULL(TIME_FORMAT(n.HORA_SAIDA_ENTRADA, '%H:%i:%s'), '00:00:00')) AS emissao
          FROM ${B('principal')}.cad_nf n LEFT JOIN ${B('principal')}.series s ON s.CODIGO = n.SERIE
         WHERE n.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
    return n || null;
}

async function rastreio(idRastreio) {
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(COD_RASTREIO) AS cod, COD_NF AS nf, COD_ORCAMENTO AS orcamento,
            IF(DATA_ENTREGA > '1900-01-01', DATE_FORMAT(DATA_ENTREGA, '%Y-%m-%d'), NULL) AS entrega
          FROM ${B('principal')}.codigo_rastreamento WHERE CODIGO = :c`, { c: Number(idRastreio) || 0 });
    return r || null;
}

async function marcarRetorno(ped, campos) {
    if (!Number(ped && ped.registro)) return;
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_lojaintegrada SET ${sets.join(', ')}, RETORNO_DATA = NOW() WHERE ID = :id`, { ...campos, id: Number(ped.registro) });
    Object.entries(campos).forEach(([k, v]) => {
        const nome = { RETORNO_NOTA_ID: 'nota_avisada', RETORNO_RASTREIO_ID: 'rastreio_id', RETORNO_RASTREIO: 'rastreio', RETORNO_SITUACAO: 'situacao_enviada' }[k];
        if (nome) ped[nome] = v;
    });
}

/**
 * Muda a situação do pedido na loja, sem voltar atrás. Devolve a mensagem (ou '' quando não precisou).
 */
async function mudarSituacao(http, ped, codigo) {
    if (!codigo) return '';
    const atual = texto(ped.situacao_enviada);
    if (atual === 'pedido_cancelado' || ped.canceladoNaLoja) return '';
    if (codigo !== 'pedido_cancelado' && ordem(codigo) <= ordem(atual)) return '';
    try {
        await http.chamar('PUT', `situacao/pedido/${ped.numero}`, { corpo: { codigo } });
    } catch (erro) {
        if (erro.status === 400) {
            const e = new Error(`a loja recusou a situação "${codigo}" do pedido ${ped.numero}: ${erro.message}. Confira o código da situação na tela da integração`);
            e.definitivo = true;
            throw e;
        }
        throw erro;
    }
    await marcarRetorno(ped, { RETORNO_SITUACAO: codigo });
    return `situação "${codigo}" na loja`;
}

// ------------------------------------------------------------------------------------------------ envios

/** NOTA_FISCAL: nota no pedido da loja e a situação ao faturar. */
async function processarNota(conf, http, idNota) {
    const nota = await notaFiscal(idNota);
    if (!nota) return { ok: true, nada: true, mensagem: 'nota fiscal excluída: nada a enviar' };
    const ped = await pedidoDaLoja(nota.pedido);
    if (!ped || !ped.ligado) return { ok: true, nada: true, mensagem: 'a nota não é de pedido da Loja Integrada: nada a enviar' };
    if (!ped.numero) return definitivo(`o pedido ${ped.codigo} não tem o número do pedido na loja`);
    if (nota.cancelada === 'S' || nota.situacao_nfe === 'C') return { ok: true, nada: true, mensagem: `nota ${nota.numero} cancelada: nada enviado à loja` };
    if (nota.situacao_nfe !== 'A') return aguardar(`aguardando a autorização da NF-e ${nota.numero} para avisar a loja`);
    const jaAvisada = Number(ped.nota_avisada) >= Number(nota.codigo);
    if (ped.canceladoNaLoja) {
        if (!jaAvisada) await marcarRetorno(ped, { RETORNO_NOTA_ID: Number(nota.codigo) });
        return { ok: true, nada: true, mensagem: `pedido ${ped.numero} cancelado na loja: nota não avisada` };
    }
    const partes = [];
    if (conf.enviarNota && !jaAvisada) {
        if (!/^\d{44}$/.test(texto(nota.chave))) return definitivo(`a NF-e ${nota.numero} não tem a chave de acesso (44 números)`);
        await http.chamar('POST', 'integration/pedido/nf', {
            formulario: {
                account_key: conf.chaveApi, access_key: nota.chave, sale_number: String(ped.numero), url: URL_PORTAL_NFE,
                date: nota.emissao, invoice_number: String(nota.numero), serie: texto(nota.serie),
            },
        });
        partes.push(`nota ${nota.numero} informada no pedido`);
    }
    // A nota fica marcada antes da situação: se a situação falhar, a nova tentativa não manda a nota de novo
    if (!jaAvisada) await marcarRetorno(ped, { RETORNO_NOTA_ID: Number(nota.codigo) });
    const s = await mudarSituacao(http, ped, conf.enviadoAoFaturar ? 'pedido_enviado' : texto(conf.situacaoFaturado));
    if (s) partes.push(s);
    return { ok: true, nada: !partes.length, mensagem: `pedido ${ped.numero}: ${partes.join('; ') || 'nada a enviar (nota já informada ou envio desligado)'}` };
}

/** RASTREIO_TRANSPORTADORA: código de rastreio no envio do pedido e a situação enviado/entregue. */
async function processarRastreio(conf, http, idRastreio) {
    const r = await rastreio(idRastreio);
    if (!r) return { ok: true, nada: true, mensagem: 'rastreio excluído: nada a enviar' };
    const nota = Number(r.nf) ? await notaFiscal(r.nf) : null;
    const ped = await pedidoDaLoja(Number(r.orcamento) || (nota && nota.pedido));
    if (!ped || !ped.ligado) return { ok: true, nada: true, mensagem: 'o rastreio não é de pedido da Loja Integrada: nada a enviar' };
    if (!r.cod) return { ok: true, nada: true, mensagem: 'rastreio sem código: nada enviado (volta à fila quando o código for informado)' };
    if (!conf.enviarRastreio) return { ok: true, nada: true, mensagem: 'envio do rastreio à loja desligado na integração' };
    if (ped.canceladoNaLoja || texto(ped.situacao_enviada) === 'pedido_cancelado') {
        await marcarRetorno(ped, { RETORNO_RASTREIO_ID: r.codigo, RETORNO_RASTREIO: r.cod.slice(0, 60) });
        return { ok: true, nada: true, mensagem: `pedido ${ped.numero} cancelado: rastreio não enviado` };
    }
    if (!ped.numero) return definitivo(`o pedido ${ped.codigo} não tem o número do pedido na loja`);
    if (!ped.envio) return definitivo(`o pedido ${ped.numero} não tem envio na loja (envios[0].id): informe o rastreio no painel da loja e exclua esta pendência`);
    const partes = [];
    if (Number(ped.rastreio_id) !== Number(r.codigo) || texto(ped.rastreio) !== r.cod.slice(0, 60)) {
        await http.chamar('PUT', `pedido_envio/${ped.envio}`, { corpo: { objeto: r.cod } });
        await marcarRetorno(ped, { RETORNO_RASTREIO_ID: r.codigo, RETORNO_RASTREIO: r.cod.slice(0, 60) });
        partes.push(`rastreio ${r.cod} no envio ${ped.envio}`);
    }
    const s = await mudarSituacao(http, ped, r.entrega ? 'pedido_entregue' : 'pedido_enviado');
    if (s) partes.push(s);
    return { ok: true, nada: !partes.length, mensagem: `pedido ${ped.numero}: ${partes.join('; ') || 'rastreio e situação já informados'}` };
}

/** STATUS_PEDIDO: cancelado no SAX → cancelado na loja; orçamento convertido em pedido (desktop) → pedido_pago. */
async function processarStatus(conf, http, codigo) {
    const ped = await pedidoDaLoja(codigo);
    if (!ped || !ped.ligado) return { ok: true, nada: true, mensagem: 'não é pedido da Loja Integrada: nada a enviar' };
    if (!ped.numero) return definitivo(`o pedido ${ped.codigo} não tem o número do pedido na loja`);
    if (ped.canceladoNaLoja) return { ok: true, nada: true, mensagem: `pedido ${ped.numero} cancelado na própria loja: nada a devolver` };
    if (ped.situacao === 'CA') {
        if (texto(ped.situacao_enviada) === 'pedido_cancelado') return { ok: true, nada: true, mensagem: `pedido ${ped.numero} já cancelado na loja` };
        if (!conf.enviarCancelamento) return { ok: true, nada: true, mensagem: 'envio do cancelamento à loja desligado na integração' };
        await mudarSituacao(http, ped, 'pedido_cancelado');
        return { ok: true, mensagem: `pedido ${ped.numero} cancelado na loja` };
    }
    if (ped.situacao !== 'EA' && ['aguardando_pagamento', 'pagamento_em_analise'].includes(texto(ped.situacao_loja))) {
        const s = await mudarSituacao(http, ped, 'pedido_pago');
        return { ok: true, nada: !s, mensagem: `pedido ${ped.numero}: ${s || 'situação já informada'}` };
    }
    return { ok: true, nada: true, mensagem: `o pedido ${ped.codigo} não está cancelado no MaestriaTech: nada enviado` };
}

// ------------------------------------------------------------------------------------------------ geração

/**
 * Chamado pelo cancelamento da tela de Vendas DENTRO da transação: pedido importado da loja por empresa processada pela
 * web ganha a pendência STATUS_PEDIDO. Nunca chama a loja; falha só vai para o console.
 */
async function aoCancelarPedido(codigo, transaction) {
    try {
        const [l] = await consultar(`SELECT p.EMPRESA_ID AS empresa FROM ${B('principal')}.pedido_lojaintegrada p
            JOIN ${B('principal')}.integracao_lojaintegrada i ON i.EMPRESA_ID = p.EMPRESA_ID AND i.ATIVO = 'S' AND i.PROCESSADO_POR = 'WEB' AND IFNULL(i.ENVIAR_CANCELAMENTO, 'S') <> 'N'
           WHERE p.PEDIDO_ID = :codigo AND p.SITUACAO = 'I' AND IFNULL(p.RETORNO_SITUACAO, '') <> 'pedido_cancelado'
             AND IFNULL(p.SITUACAO_LOJA, '') NOT IN (:cancelados) LIMIT 1`, { codigo: Number(codigo), cancelados: CANCELADOS_NA_LOJA }, transaction);
        if (!l) return false;
        await enfileirar({ objeto: 'STATUS_PEDIDO', idObjeto: codigo, empresa: l.empresa }, transaction);
        return true;
    } catch (erro) {
        if (!/doesn't exist|Unknown column/i.test(erro.message)) console.error(`[lojaintegrada] pendência do cancelamento do pedido ${codigo}:`, erro.message);
        return false;
    }
}

/**
 * Varredura (rotina da fila, a cada minuto, e "Enviar agora"): notas autorizadas, rastreios e cancelamentos dos pedidos
 * importados pela web ainda não avisados à loja. Devolve { notas, rastreios, cancelamentos } enfileirados.
 */
async function varrer(conf) {
    const r = { notas: 0, rastreios: 0, cancelamentos: 0 };
    const e = { empresa: conf.empresaId, cancelados: CANCELADOS_NA_LOJA };
    if (conf.enviarNota || conf.enviadoAoFaturar || texto(conf.situacaoFaturado)) {
        const notas = await consultar(`SELECT n.CODIGO AS nota FROM ${B('principal')}.pedido_lojaintegrada p
              JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
             WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND n.CODIGO > IFNULL(p.RETORNO_NOTA_ID, 0)
               AND IFNULL(n.CANCELADA, 'N') <> 'S' AND n.SITUACAO_NFE = 'A' AND IFNULL(p.SITUACAO_LOJA, '') NOT IN (:cancelados)
               AND NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'LOJA_INTEGRADA' AND q.OBJETO = 'NOTA_FISCAL' AND q.ID_OBJETO = n.CODIGO AND q.EMPRESA_ID = p.EMPRESA_ID)
             ORDER BY n.CODIGO LIMIT 200`, e);
        for (const n of notas) { await enfileirar({ objeto: 'NOTA_FISCAL', idObjeto: n.nota, empresa: conf.empresaId }); r.notas += 1; }
    }
    if (conf.enviarRastreio) {
        const rastreios = await consultar(`SELECT DISTINCT c.CODIGO AS id FROM ${B('principal')}.pedido_lojaintegrada p
              JOIN ${B('principal')}.codigo_rastreamento c ON c.COD_ORCAMENTO = p.PEDIDO_ID
                OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
             WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND TRIM(c.COD_RASTREIO) <> ''
               AND IFNULL(p.SITUACAO_LOJA, '') NOT IN (:cancelados) AND IFNULL(p.RETORNO_SITUACAO, '') <> 'pedido_cancelado'
               AND (c.CODIGO > IFNULL(p.RETORNO_RASTREIO_ID, 0)
                 OR (c.CODIGO = p.RETORNO_RASTREIO_ID AND LEFT(TRIM(c.COD_RASTREIO), 60) <> IFNULL(p.RETORNO_RASTREIO, ''))
                 OR (c.CODIGO = p.RETORNO_RASTREIO_ID AND c.DATA_ENTREGA > '1900-01-01' AND IFNULL(p.RETORNO_SITUACAO, '') <> 'pedido_entregue'))
               AND NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'LOJA_INTEGRADA' AND q.OBJETO = 'RASTREIO_TRANSPORTADORA' AND q.ID_OBJETO = c.CODIGO AND q.EMPRESA_ID = p.EMPRESA_ID)
             ORDER BY c.CODIGO LIMIT 200`, e);
        for (const x of rastreios) { await enfileirar({ objeto: 'RASTREIO_TRANSPORTADORA', idObjeto: x.id, empresa: conf.empresaId }); r.rastreios += 1; }
    }
    if (conf.enviarCancelamento) {
        const cancelados = await consultar(`SELECT p.PEDIDO_ID AS pedido FROM ${B('principal')}.pedido_lojaintegrada p
              JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID AND o.SITUACAO = 'CA'
             WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND IFNULL(p.RETORNO_SITUACAO, '') <> 'pedido_cancelado'
               AND IFNULL(p.SITUACAO_LOJA, '') NOT IN (:cancelados)
               AND NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'LOJA_INTEGRADA' AND q.OBJETO = 'STATUS_PEDIDO' AND q.ID_OBJETO = p.PEDIDO_ID AND q.EMPRESA_ID = p.EMPRESA_ID)
             LIMIT 200`, e);
        for (const c of cancelados) { await enfileirar({ objeto: 'STATUS_PEDIDO', idObjeto: c.pedido, empresa: conf.empresaId }); r.cancelamentos += 1; }
    }
    return r;
}

/** Pendência de retorno excluída pelo usuário: marca o pedido como avisado, para a varredura não pôr de volta na fila. */
async function aoExcluir(linhas) {
    for (const l of linhas) {
        try {
            if (l.objeto === 'NOTA_FISCAL') {
                await executar(`UPDATE ${B('principal')}.pedido_lojaintegrada p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
                    SET p.RETORNO_NOTA_ID = GREATEST(IFNULL(p.RETORNO_NOTA_ID, 0), n.CODIGO) WHERE n.CODIGO = :id`, { id: l.id_objeto });
            } else if (l.objeto === 'RASTREIO_TRANSPORTADORA') {
                await executar(`UPDATE ${B('principal')}.pedido_lojaintegrada p JOIN ${B('principal')}.codigo_rastreamento c
                      ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
                    SET p.RETORNO_RASTREIO_ID = c.CODIGO, p.RETORNO_RASTREIO = LEFT(TRIM(c.COD_RASTREIO), 60),
                        p.RETORNO_SITUACAO = IF(c.DATA_ENTREGA > '1900-01-01' AND IFNULL(p.RETORNO_SITUACAO, '') <> 'pedido_cancelado', 'pedido_entregue', p.RETORNO_SITUACAO)
                    WHERE c.CODIGO = :id`, { id: l.id_objeto });
            } else if (l.objeto === 'STATUS_PEDIDO') {
                await executar(`UPDATE ${B('principal')}.pedido_lojaintegrada p JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID AND o.SITUACAO = 'CA'
                    SET p.RETORNO_SITUACAO = 'pedido_cancelado' WHERE p.PEDIDO_ID = :id`, { id: l.id_objeto });
            }
        } catch (erro) {
            console.error('[lojaintegrada] marcar retorno excluído:', erro.message);
        }
    }
}

module.exports = {
    processarNota, processarRastreio, processarStatus, mudarSituacao, aoCancelarPedido, varrer, aoExcluir, enfileirar, pedidoDaLoja,
    PRIORIDADES, URL_PORTAL_NFE, CANCELADOS_NA_LOJA,
};
