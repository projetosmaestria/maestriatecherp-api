const { QueryTypes } = require('sequelize');

/*
 * Magento 2 — situação do pedido de volta para a loja (etapa 5; levantamento, decisão 9). Sempre pelo entity_id do pedido
 * na loja (pedido_magento2.ENTITY_ID, ou cad_orca.MAGENTO2_ID nos pedidos importados pelo desktop), nunca pelo increment_id
 * (defeito 5/6 do desktop). Caminhos conferidos no webapi.xml do Magento 2.4 (Magento_Sales).
 *
 * Objetos da fila (pendencias_integracao, API MAGENTO2, formato do desktop):
 *   NOTA_FISCAL (13)          ID_OBJETO = cad_nf.CODIGO, só com a NF-e autorizada (SITUACAO_NFE = 'A'). Comentário com a nota (POST /V1/orders/{id}/comments, com o status
 *                             configurado), a fatura (POST /V1/order/{id}/invoice) se "enviar fatura" e o pedido estiver
 *                             todo faturado no SAX (FI) e a loja ainda não tiver faturado, e, com "atualizar para enviado
 *                             ao faturar" (coluna do desktop), o envio com o número da nota como rastreio, como o desktop.
 *   RASTREIO_TRANSPORTADORA (14) ID_OBJETO = codigo_rastreamento.CODIGO. Envio (POST /V1/order/{id}/ship) com o código e a
 *                             transportadora; pedido já enviado → o rastreio entra no envio existente (POST /V1/shipment/track).
 *   RASTREIO_TRANSPORTADORA_ENTREGUE ID_OBJETO = codigo_rastreamento.CODIGO: comentário de entregue.
 *   STATUS_PEDIDO (15)        ID_OBJETO = cad_orca.CODIGO cancelado no SAX → POST /V1/orders/{id}/cancel. Pedido faturado na
 *                             loja não pode ser cancelado por aí (é reembolso na loja): pendência para o usuário.
 *
 * Quem gera: o cancelamento da tela de Vendas (aoCancelarPedido, dentro da transação, sem chamar a loja) e a varredura
 * (varrer) da rotina da fila, que acha nos pedidos importados pela web as notas, rastreios e cancelamentos ainda não
 * avisados — o faturamento de pedidos de venda é feito no SAX desktop, que só enfileira pedidos importados por ele.
 * O que já foi avisado (ou descartado pelo usuário) fica marcado em pedido_magento2.RETORNO_* para não voltar à fila.
 */

const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const PRIORIDADES = { NOTA_FISCAL: 13, RASTREIO_TRANSPORTADORA: 14, RASTREIO_TRANSPORTADORA_ENTREGUE: 14, STATUS_PEDIDO: 15 };
const dataBr = (d) => (d && texto(d).slice(0, 10) > '1900-01-01' ? texto(d).slice(0, 10).split('-').reverse().join('/') : '');

/** Resultado que não gasta tentativa (espera algo mudar no SAX, ex.: NF-e ainda não autorizada). */
const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
/** Erro que não adianta repetir sozinho (precisa do usuário). */
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });

/** Insere (ou renova) a pendência na fila, no formato do desktop. */
async function enfileirar({ objeto, idObjeto, empresa, valor = '' }, transaction = null) {
    await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES (:id, :objeto, 'MAGENTO2', NOW(), :empresa, :prioridade, :valor, 0, '')
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = IF(RESULTADO IS NULL OR RESULTADO = '', DATA_CADASTRO, VALUES(DATA_CADASTRO))`,
    { id: Number(idObjeto), objeto, empresa: Number(empresa), prioridade: PRIORIDADES[objeto] || 1, valor: String(valor || '') }, transaction);
}

// ------------------------------------------------------------------------------------------------ leitura

/** Pedido do SAX + vínculo com a loja. */
async function pedidoDaLoja(codigo) {
    const [l] = await consultar(`SELECT o.CODIGO AS codigo, o.SITUACAO AS situacao, o.FILIAL AS filial, IFNULL(o.MAGENTO2, 'N') AS magento2,
            IFNULL(o.MAGENTO2_ID, 0) AS magento2_id, TRIM(o.ID_INTERNA) AS id_interna,
            p.ID AS registro, p.EMPRESA_ID AS empresa, p.ENTITY_ID AS entity_id, p.INCREMENT_ID AS increment_id, p.RETORNO_FATURA_ID AS fatura,
            p.RETORNO_ENVIO_ID AS envio, p.RETORNO_NOTA_ID AS nota_avisada, p.RETORNO_RASTREIO AS rastreio
          FROM ${B('principal')}.cad_orca o
          LEFT JOIN ${B('principal')}.pedido_magento2 p ON p.PEDIDO_ID = o.CODIGO
         WHERE o.CODIGO = :codigo ORDER BY p.ID DESC LIMIT 1`, { codigo: Number(codigo) || 0 });
    if (!l) return null;
    const entity = Number(l.entity_id) || Number(l.magento2_id) || 0;
    return { ...l, entity, numeroLoja: l.increment_id || l.id_interna || String(entity) };
}

async function notaFiscal(codigo) {
    const [n] = await consultar(`SELECT n.CODIGO AS codigo, n.PEDIDO AS pedido, n.NUMERO_NF AS numero, n.SERIE AS serie, TRIM(n.CHAVE_NFE) AS chave,
            IFNULL(n.SITUACAO_NFE, 'N') AS situacao_nfe, IFNULL(n.CANCELADA, 'N') AS cancelada, n.TRANSPORTADORA AS transportadora,
            DATE_FORMAT(n.DATA_EMISSAO, '%Y-%m-%d') AS emissao
          FROM ${B('principal')}.cad_nf n WHERE n.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
    return n || null;
}

async function nomeTransportadora(codigo) {
    if (!(Number(codigo) > 0)) return '';
    const [f] = await consultar(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) AS nome FROM ${B('publico')}.cad_forn WHERE CODIGO = :c`, { c: Number(codigo) });
    return f ? texto(f.nome) : '';
}

async function marcarRetorno(registro, campos) {
    if (!Number(registro)) return;
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_magento2 SET ${sets.join(', ')}, RETORNO_DATA = NOW() WHERE ID = :id`, { ...campos, id: Number(registro) });
}

const faturadoNaLoja = (o) => Number(o && o.total_invoiced) >= Number(o && o.grand_total) - 0.01 && Number(o && o.grand_total) > 0;
const encerradoNaLoja = (o) => ['canceled', 'closed'].includes(texto(o && o.state));

// ------------------------------------------------------------------------------------------------ envios

/** Envio (ship) com rastreio; se o pedido já tem envio, o rastreio entra nele. Devolve { envioId, mensagem }. */
async function enviarRastreio(conf, http, ped, { codigo, transportadora }) {
    const track = { track_number: String(codigo).slice(0, 60), title: transportadora || 'Transportadora', carrier_code: 'custom' };
    let envioId = texto(ped.envio);
    if (!envioId) {
        const ordem = await http.chamar('GET', `orders/${ped.entity}`);
        if (encerradoNaLoja(ordem)) return { envioId: '', mensagem: `pedido ${ordem.state === 'canceled' ? 'cancelado' : 'encerrado'} na loja: rastreio não enviado` };
        const envios = await http.chamar('GET', 'shipments', { query: require('./cliente_http').searchCriteria({ filtros: [[{ campo: 'order_id', valor: ped.entity }]], pageSize: 5 }) }).catch(() => null);
        const existente = envios && Array.isArray(envios.items) && envios.items[0];
        if (existente) envioId = String(existente.entity_id);
    }
    if (envioId) {
        await http.chamar('POST', 'shipment/track', { corpo: { entity: { order_id: ped.entity, parent_id: Number(envioId), ...track } } });
        return { envioId, mensagem: `rastreio ${track.track_number} acrescentado ao envio ${envioId} da loja` };
    }
    const id = await http.chamar('POST', `order/${ped.entity}/ship`, {
        corpo: { notify: !!conf.notificarCliente, appendComment: false, tracks: [track] },
    });
    return { envioId: texto(id), mensagem: `envio criado na loja com o rastreio ${track.track_number}${transportadora ? ` (${transportadora})` : ''}` };
}

/** NOTA_FISCAL: comentário, fatura e (opcional) envio com o número da nota. */
async function processarNota(conf, http, idNota) {
    const nota = await notaFiscal(idNota);
    if (!nota) return { ok: true, nada: true, mensagem: 'nota fiscal excluída: nada a enviar' };
    const ped = await pedidoDaLoja(nota.pedido);
    if (!ped || ped.magento2 !== 'S') return { ok: true, nada: true, mensagem: 'a nota não é de pedido da loja Magento 2: nada a enviar' };
    if (!ped.entity) return definitivo(`o pedido ${ped.codigo} não tem o identificador do pedido na loja (entity_id)`);
    if (nota.cancelada === 'S' || nota.situacao_nfe === 'C') return { ok: true, nada: true, mensagem: `nota ${nota.numero} cancelada: nada enviado à loja` };
    // Só nota autorizada é avisada (decisão de 20/11/2026): o desktop avisava também a não transmitida (situação N)
    if (nota.situacao_nfe !== 'A') return aguardar(`aguardando a autorização da NF-e ${nota.numero} para avisar a loja`);
    const partes = [];
    const ordem = await http.chamar('GET', `orders/${ped.entity}`);
    if (encerradoNaLoja(ordem)) {
        await marcarRetorno(ped.registro, { RETORNO_NOTA_ID: Math.max(Number(ped.nota_avisada) || 0, Number(nota.codigo)) });
        return { ok: true, mensagem: `pedido ${ped.numeroLoja} ${ordem.state === 'canceled' ? 'cancelado' : 'encerrado'} na loja: nota não avisada` };
    }
    if (conf.comentarioFaturado) {
        const comentario = `Pedido faturado: nota fiscal ${nota.numero}${nota.serie ? ` série ${nota.serie}` : ''}${nota.emissao ? ` emitida em ${dataBr(nota.emissao)}` : ''}${nota.chave ? `. Chave de acesso: ${nota.chave}` : ''}.`;
        await http.chamar('POST', `orders/${ped.entity}/comments`, {
            corpo: { statusHistory: { comment: comentario, is_customer_notified: conf.notificarCliente ? 1 : 0, is_visible_on_front: 1, parent_id: ped.entity, ...(conf.statusFaturado ? { status: conf.statusFaturado } : {}) } },
        });
        partes.push(`comentário${conf.statusFaturado ? ` com o status "${conf.statusFaturado}"` : ''}`);
    }
    let faturaId = texto(ped.fatura);
    const pedidoFaturado = ped.situacao === 'FI' || ped.situacao === 'BM';
    if (conf.enviarFatura && !faturaId) {
        if (!pedidoFaturado) partes.push('fatura na loja só quando o pedido estiver todo faturado no MaestriaTech');
        else if (faturadoNaLoja(ordem)) { faturaId = 'loja'; partes.push('a loja já tinha a fatura'); }
        else {
            const id = await http.chamar('POST', `order/${ped.entity}/invoice`, { corpo: { capture: false, notify: !!conf.notificarCliente } });
            faturaId = texto(id) || 'criada';
            partes.push(`fatura ${faturaId} criada na loja`);
        }
    }
    let envioId = texto(ped.envio);
    if (conf.enviadoAoFaturar && conf.enviarRastreio && !envioId && pedidoFaturado) {
        const [r] = await consultar(`SELECT TRIM(COD_RASTREIO) AS codigo FROM ${B('principal')}.codigo_rastreamento WHERE COD_NF = :nf AND TRIM(COD_RASTREIO) <> '' ORDER BY CODIGO DESC LIMIT 1`, { nf: nota.codigo });
        const e = await enviarRastreio(conf, http, ped, { codigo: (r && r.codigo) || String(nota.numero), transportadora: await nomeTransportadora(nota.transportadora) });
        envioId = e.envioId;
        partes.push(e.mensagem);
    }
    await marcarRetorno(ped.registro, {
        RETORNO_NOTA_ID: Math.max(Number(ped.nota_avisada) || 0, Number(nota.codigo)), RETORNO_FATURA_ID: faturaId || null, RETORNO_ENVIO_ID: envioId || null,
    });
    return { ok: true, mensagem: `nota ${nota.numero} do pedido ${ped.numeroLoja}: ${partes.join('; ') || 'nada a enviar (comentário e fatura desligados)'}` };
}

async function rastreio(idRastreio) {
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(COD_RASTREIO) AS cod, COD_NF AS nf, COD_ORCAMENTO AS orcamento,
            DATE_FORMAT(DATA_ENTREGA, '%Y-%m-%d') AS entrega FROM ${B('principal')}.codigo_rastreamento WHERE CODIGO = :c`, { c: Number(idRastreio) || 0 });
    return r || null;
}

/** RASTREIO_TRANSPORTADORA: envio com o código de rastreio. */
async function processarRastreio(conf, http, idRastreio) {
    const r = await rastreio(idRastreio);
    if (!r) return { ok: true, nada: true, mensagem: 'rastreio excluído: nada a enviar' };
    const nota = Number(r.nf) ? await notaFiscal(r.nf) : null;
    const ped = await pedidoDaLoja(Number(r.orcamento) || (nota && nota.pedido));
    if (!ped || ped.magento2 !== 'S') return { ok: true, nada: true, mensagem: 'o rastreio não é de pedido da loja Magento 2: nada a enviar' };
    if (!ped.entity) return definitivo(`o pedido ${ped.codigo} não tem o identificador do pedido na loja (entity_id)`);
    if (!r.cod) return { ok: true, nada: true, mensagem: 'rastreio sem código: nada enviado (volta à fila quando o código for informado)' };
    if (!conf.enviarRastreio) {
        await marcarRetorno(ped.registro, { RETORNO_RASTREIO_ID: r.codigo, RETORNO_RASTREIO: r.cod.slice(0, 60) });
        return { ok: true, nada: true, mensagem: 'envio do rastreio à loja desligado na integração' };
    }
    const e = await enviarRastreio(conf, http, ped, { codigo: r.cod, transportadora: await nomeTransportadora(nota && nota.transportadora) });
    await marcarRetorno(ped.registro, { RETORNO_RASTREIO_ID: r.codigo, RETORNO_RASTREIO: r.cod.slice(0, 60), RETORNO_ENVIO_ID: e.envioId || null });
    return { ok: true, mensagem: `pedido ${ped.numeroLoja}: ${e.mensagem}` };
}

/** RASTREIO_TRANSPORTADORA_ENTREGUE: comentário de entregue (o status "completo" é do próprio Magento). */
async function processarEntregue(conf, http, idRastreio) {
    const r = await rastreio(idRastreio);
    if (!r) return { ok: true, nada: true, mensagem: 'rastreio excluído: nada a enviar' };
    const nota = Number(r.nf) ? await notaFiscal(r.nf) : null;
    const ped = await pedidoDaLoja(Number(r.orcamento) || (nota && nota.pedido));
    if (!ped || ped.magento2 !== 'S' || !ped.entity) return { ok: true, nada: true, mensagem: 'o rastreio não é de pedido da loja Magento 2: nada a enviar' };
    await http.chamar('POST', `orders/${ped.entity}/comments`, {
        corpo: { statusHistory: { comment: `Pedido entregue${dataBr(r.entrega) ? ` em ${dataBr(r.entrega)}` : ''}.`, is_customer_notified: conf.notificarCliente ? 1 : 0, is_visible_on_front: 1, parent_id: ped.entity } },
    });
    return { ok: true, mensagem: `pedido ${ped.numeroLoja}: comentário de entregue enviado` };
}

/** STATUS_PEDIDO: pedido cancelado no SAX → cancela na loja. */
async function processarCancelamento(conf, http, codigo) {
    const ped = await pedidoDaLoja(codigo);
    if (!ped || ped.magento2 !== 'S') return { ok: true, nada: true, mensagem: 'não é pedido da loja Magento 2: nada a enviar' };
    if (ped.situacao !== 'CA') return { ok: true, nada: true, mensagem: `o pedido ${ped.codigo} não está mais cancelado no MaestriaTech: nada enviado` };
    if (!ped.entity) return definitivo(`o pedido ${ped.codigo} não tem o identificador do pedido na loja (entity_id)`);
    if (!conf.enviarCancelamento) {
        await marcarRetorno(ped.registro, { RETORNO_CANCELADO: new Date() });
        return { ok: true, nada: true, mensagem: 'envio do cancelamento à loja desligado na integração' };
    }
    const ordem = await http.chamar('GET', `orders/${ped.entity}`);
    if (encerradoNaLoja(ordem)) {
        await marcarRetorno(ped.registro, { RETORNO_CANCELADO: new Date() });
        return { ok: true, mensagem: `pedido ${ped.numeroLoja} já estava ${ordem.state === 'canceled' ? 'cancelado' : 'encerrado'} na loja` };
    }
    if (Number(ordem.total_invoiced) > 0) {
        return definitivo(`o pedido ${ped.numeroLoja} já foi faturado (pago) na loja: o Magento não cancela pela integração. Faça o reembolso (nota de crédito) na loja e exclua esta pendência`);
    }
    let r;
    try {
        r = await http.chamar('POST', `orders/${ped.entity}/cancel`);
    } catch (erro) {
        if (erro.status === 400) return definitivo(`a loja não permitiu cancelar o pedido ${ped.numeroLoja}: ${erro.message}`);
        throw erro;
    }
    if (r === false) return definitivo(`a loja não permitiu cancelar o pedido ${ped.numeroLoja} (já faturado ou enviado na loja): cancele na loja e exclua esta pendência`);
    await marcarRetorno(ped.registro, { RETORNO_CANCELADO: new Date() });
    return { ok: true, mensagem: `pedido ${ped.numeroLoja} cancelado na loja` };
}

// ------------------------------------------------------------------------------------------------ geração

/**
 * Chamado pelo cancelamento da tela de Vendas DENTRO da transação: pedido importado da loja por empresa processada pela
 * web ganha a pendência STATUS_PEDIDO. Nunca chama a loja; falha só vai para o console.
 */
async function aoCancelarPedido(codigo, transaction) {
    try {
        const [l] = await consultar(`SELECT p.EMPRESA_ID AS empresa FROM ${B('principal')}.pedido_magento2 p
            JOIN ${B('principal')}.integracao_magento2 i ON i.EMPRESA_ID = p.EMPRESA_ID AND i.ATIVO = 'S' AND i.PROCESSADO_POR = 'WEB' AND IFNULL(i.ENVIAR_CANCELAMENTO, 'S') <> 'N'
           WHERE p.PEDIDO_ID = :codigo AND p.SITUACAO = 'I' AND p.RETORNO_CANCELADO IS NULL LIMIT 1`, { codigo: Number(codigo) }, transaction);
        if (!l) return false;
        await enfileirar({ objeto: 'STATUS_PEDIDO', idObjeto: codigo, empresa: l.empresa }, transaction);
        return true;
    } catch (erro) {
        if (!/doesn't exist|Unknown column/i.test(erro.message)) console.error(`[magento2] pendência do cancelamento do pedido ${codigo}:`, erro.message);
        return false;
    }
}

/**
 * Varredura (rotina da fila, a cada minuto): notas, rastreios e cancelamentos dos pedidos importados pela web que ainda
 * não foram avisados à loja. Devolve { notas, rastreios, cancelamentos } enfileirados.
 */
async function varrer(conf) {
    const r = { notas: 0, rastreios: 0, cancelamentos: 0 };
    const e = { empresa: conf.empresaId };
    if (conf.comentarioFaturado || conf.enviarFatura || (conf.enviadoAoFaturar && conf.enviarRastreio)) {
        const notas = await consultar(`SELECT n.CODIGO AS nota FROM ${B('principal')}.pedido_magento2 p
              JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
             WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND n.CODIGO > IFNULL(p.RETORNO_NOTA_ID, 0)
               AND IFNULL(n.CANCELADA, 'N') <> 'S' AND n.SITUACAO_NFE = 'A'
               AND NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'MAGENTO2' AND q.OBJETO = 'NOTA_FISCAL' AND q.ID_OBJETO = n.CODIGO AND q.EMPRESA_ID = p.EMPRESA_ID)
             ORDER BY n.CODIGO LIMIT 200`, e);
        for (const n of notas) { await enfileirar({ objeto: 'NOTA_FISCAL', idObjeto: n.nota, empresa: conf.empresaId, valor: String(n.nota) }); r.notas += 1; }
    }
    if (conf.enviarRastreio) {
        const rastreios = await consultar(`SELECT DISTINCT c.CODIGO AS id FROM ${B('principal')}.pedido_magento2 p
              JOIN ${B('principal')}.codigo_rastreamento c ON c.COD_ORCAMENTO = p.PEDIDO_ID
                OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
             WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND TRIM(c.COD_RASTREIO) <> ''
               AND (c.CODIGO > IFNULL(p.RETORNO_RASTREIO_ID, 0) OR (c.CODIGO = p.RETORNO_RASTREIO_ID AND TRIM(c.COD_RASTREIO) <> IFNULL(p.RETORNO_RASTREIO, '')))
               AND NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'MAGENTO2' AND q.OBJETO = 'RASTREIO_TRANSPORTADORA' AND q.ID_OBJETO = c.CODIGO AND q.EMPRESA_ID = p.EMPRESA_ID)
             ORDER BY c.CODIGO LIMIT 200`, e);
        for (const x of rastreios) { await enfileirar({ objeto: 'RASTREIO_TRANSPORTADORA', idObjeto: x.id, empresa: conf.empresaId }); r.rastreios += 1; }
    }
    if (conf.enviarCancelamento) {
        const cancelados = await consultar(`SELECT p.PEDIDO_ID AS pedido FROM ${B('principal')}.pedido_magento2 p
              JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID AND o.SITUACAO = 'CA'
             WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.RETORNO_CANCELADO IS NULL AND IFNULL(p.STATE_MAGENTO, '') NOT IN ('canceled', 'closed')
               AND NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'MAGENTO2' AND q.OBJETO = 'STATUS_PEDIDO' AND q.ID_OBJETO = p.PEDIDO_ID AND q.EMPRESA_ID = p.EMPRESA_ID)
             LIMIT 200`, e);
        for (const c of cancelados) { await enfileirar({ objeto: 'STATUS_PEDIDO', idObjeto: c.pedido, empresa: conf.empresaId }); r.cancelamentos += 1; }
    }
    return r;
}

/**
 * Pendência de retorno excluída pelo usuário: marca o pedido como avisado, para a varredura não pôr de volta na fila.
 */
async function aoExcluir(linhas) {
    for (const l of linhas) {
        try {
            if (l.objeto === 'NOTA_FISCAL') {
                await executar(`UPDATE ${B('principal')}.pedido_magento2 p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
                    SET p.RETORNO_NOTA_ID = GREATEST(IFNULL(p.RETORNO_NOTA_ID, 0), n.CODIGO) WHERE n.CODIGO = :id`, { id: l.id_objeto });
            } else if (l.objeto === 'RASTREIO_TRANSPORTADORA') {
                await executar(`UPDATE ${B('principal')}.pedido_magento2 p JOIN ${B('principal')}.codigo_rastreamento c
                      ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
                    SET p.RETORNO_RASTREIO_ID = c.CODIGO, p.RETORNO_RASTREIO = LEFT(TRIM(c.COD_RASTREIO), 60) WHERE c.CODIGO = :id`, { id: l.id_objeto });
            } else if (l.objeto === 'STATUS_PEDIDO') {
                await executar(`UPDATE ${B('principal')}.pedido_magento2 SET RETORNO_CANCELADO = NOW() WHERE PEDIDO_ID = :id AND RETORNO_CANCELADO IS NULL`, { id: l.id_objeto });
            }
        } catch (erro) {
            console.error('[magento2] marcar retorno excluído:', erro.message);
        }
    }
}

module.exports = {
    processarNota, processarRastreio, processarEntregue, processarCancelamento, enviarRastreio, aoCancelarPedido, varrer, aoExcluir, enfileirar,
    pedidoDaLoja, PRIORIDADES, faturadoNaLoja,
};
