const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');

/*
 * AnyMarket — nota, XML, rastreio e cancelamento de volta para a AnyMarket (decisão 1, etapa 1). O id do pedido na
 * AnyMarket é pedido_anymarket.ANYMARKET_ID (ou, nos pedidos importados pelo desktop, cad_orca.ID_INTERNA).
 *
 * Objetos da fila (pendencias_integracao, API ANYMARKET, formato e prioridades do desktop):
 *   NOTA_FISCAL (19)             ID_OBJETO = cad_nf.CODIGO, só com a NF-e autorizada (SITUACAO_NFE = 'A'; antes disso
 *                                espera sem gastar tentativa). PUT /v2/orders/{id} { status: INVOICED, invoice: { series,
 *                                number, accessKey, date } } com a data/hora de emissão real da NF-e (dhEmi do XML, com o
 *                                fuso dele; sem XML, a data/hora gravada na nota com -03:00). Com "Atualizar pedido para
 *                                ENVIADO ao faturar": em seguida PAID_WAITING_DELIVERY com o número da nota como rastreio
 *                                (o desktop criava um rastreio no SAX para isso; aqui só a AnyMarket é avisada).
 *   XML_NOTA_FISCAL (18)         ID_OBJETO = cad_nf.CODIGO. PUT /v2/orders/{id}/nfe com o XML autorizado (application/xml),
 *                                só nos pedidos com cad_orca.INTEGRAR_XML = 'S' (metadata.needInvoiceXML) e depois da nota
 *                                informada (senão espera). 422/400 da AnyMarket ("XML já enviado", "pedido não faturado")
 *                                viram erro definitivo com a mensagem dela.
 *   RASTREIO_TRANSPORTADORA (20) ID_OBJETO = codigo_rastreamento.CODIGO. Sem entrega: PAID_WAITING_DELIVERY + tracking
 *                                { number, carrier, carrierDocument, url, date, shippedDate, estimateDate }; com a data de
 *                                entrega: CONCLUDED + tracking.deliveredDate.
 *   STATUS_PEDIDO (17)           ID_OBJETO = cad_orca.CODIGO. Cancelado no SAX → PUT /v2/orders/{id} { status: CANCELED };
 *                                nunca para o pedido que a própria AnyMarket cancelou.
 *
 * O status nunca volta atrás (faturado → enviado → concluído; cancelado não recebe mais nada). Quem gera: o
 * cancelamento da tela de Vendas (aoCancelarPedido), a varredura da rotina da fila (varrer: notas autorizadas, XML,
 * rastreios e cancelamentos dos pedidos ainda não avisados — o faturamento também é feito no SAX desktop), o CONEMB,
 * o OCOREN e a expedição da web e o próprio desktop.
 */

const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const PRIORIDADES = { STATUS_PEDIDO: 17, XML_NOTA_FISCAL: 18, NOTA_FISCAL: 19, RASTREIO_TRANSPORTADORA: 20 };
const ORDEM = { INVOICED: 2, PAID_WAITING_DELIVERY: 3, CONCLUDED: 4, CANCELED: 9 };
const ordem = (s) => (s ? (ORDEM[s] || 1) : 0);

const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });

/** Insere (ou renova) a pendência na fila, no formato do desktop. */
async function enfileirar({ objeto, idObjeto, empresa, valor = '' }, transaction = null) {
    await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES (:id, :objeto, 'ANYMARKET', NOW(), :empresa, :prioridade, :valor, 0, '')
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = IF(RESULTADO IS NULL OR RESULTADO = '', DATA_CADASTRO, VALUES(DATA_CADASTRO))`,
    { id: Number(idObjeto), objeto, empresa: Number(empresa), prioridade: PRIORIDADES[objeto] || 1, valor: String(valor || '') }, transaction);
}

// ------------------------------------------------------------------------------------------------ leitura

/** Pedido do SAX + vínculo com a AnyMarket. */
async function pedidoDaAnyMarket(codigo) {
    const [l] = await consultar(`SELECT o.CODIGO AS codigo, o.SITUACAO AS situacao, o.FILIAL AS filial, IFNULL(o.ANYMARKET, 'N') AS anymarket,
            TRIM(o.ID_INTERNA) AS id_interna, IFNULL(o.INTEGRAR_XML, 'N') AS integrar_xml,
            DATE_FORMAT(o.PREVISAO_ENTREGA, '%Y-%m-%d') AS previsao,
            p.ID AS registro, p.ANYMARKET_ID AS anymarket_id, p.SITUACAO AS situacao_registro, p.STATUS_ANYMARKET AS status_anymarket,
            p.RETORNO_NOTA_ID AS nota_avisada, p.RETORNO_XML_NOTA_ID AS xml_avisado, p.RETORNO_RASTREIO_ID AS rastreio_id,
            p.RETORNO_RASTREIO AS rastreio, p.RETORNO_STATUS AS status_enviado
          FROM ${B('principal')}.cad_orca o
          LEFT JOIN ${B('principal')}.pedido_anymarket p ON p.PEDIDO_ID = o.CODIGO
         WHERE o.CODIGO = :codigo ORDER BY p.ID DESC LIMIT 1`, { codigo: Number(codigo) || 0 });
    if (!l) return null;
    const id = Number(l.anymarket_id) || Number(texto(l.id_interna).replace(/\D/g, '')) || 0;
    const ligado = l.anymarket === 'S' || Number(l.registro) > 0;
    const canceladoNaAnyMarket = l.situacao_registro === 'CANCELADO' || texto(l.status_anymarket) === 'CANCELED';
    return { ...l, id, ligado, canceladoNaAnyMarket };
}

async function notaFiscal(codigo) {
    const [n] = await consultar(`SELECT n.CODIGO AS codigo, n.PEDIDO AS pedido, n.NUMERO_NF AS numero, TRIM(IFNULL(s.SERIE, n.SERIE)) AS serie,
            TRIM(n.CHAVE_NFE) AS chave, IFNULL(n.SITUACAO_NFE, 'N') AS situacao_nfe, IFNULL(n.CANCELADA, 'N') AS cancelada, n.TRANSPORTADORA AS transportadora,
            IF(n.DATA_HORA_CONTINGENCIA > '1900-01-01', DATE_FORMAT(n.DATA_HORA_CONTINGENCIA, '%Y-%m-%d %H:%i:%s'),
               CONCAT(DATE_FORMAT(n.DATA_EMISSAO, '%Y-%m-%d'), ' ', IFNULL(TIME_FORMAT(n.HORA_SAIDA_ENTRADA, '%H:%i:%s'), '00:00:00'))) AS emissao,
            CONCAT(DATE_FORMAT(IFNULL(n.DATA_SAIDA_ENTRADA, n.DATA_EMISSAO), '%Y-%m-%d'), ' ', IFNULL(TIME_FORMAT(n.HORA_SAIDA_ENTRADA, '%H:%i:%s'), '00:00:00')) AS saida
          FROM ${B('principal')}.cad_nf n LEFT JOIN ${B('principal')}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL
         WHERE n.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
    return n || null;
}

/** XML autorizado da nota (xml_fatur), '' sem XML. */
async function xmlDaNota(codigo) {
    const [x] = await consultar(`SELECT XML_NFE AS xml FROM ${B('principal')}.xml_fatur WHERE FATUR = :f AND LENGTH(XML_NFE) > 0 ORDER BY CODIGO DESC LIMIT 1`, { f: Number(codigo) }).catch(() => []);
    if (!x || !x.xml) return '';
    return Buffer.isBuffer(x.xml) ? x.xml.toString('utf8') : String(x.xml);
}

/** Data/hora de emissão no formato da AnyMarket: dhEmi do XML (com o fuso dele) ou a da nota com -03:00. */
function dataEmissao(nota, xml) {
    const m = String(xml || '').match(/<dhEmi>\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2})\s*<\/dhEmi>/);
    return m ? m[1] : conversao.isoBrasilia(nota.emissao);
}

async function transportadora(codigo) {
    if (!(Number(codigo) > 0)) return { nome: '', documento: '', site: '' };
    const [f] = await consultar(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) AS nome, TRIM(IFNULL(CNPJ, '')) AS documento,
            TRIM(IFNULL(SITE_RASTREIO, '')) AS site FROM ${B('publico')}.cad_forn WHERE CODIGO = :c`, { c: Number(codigo) }).catch(() => []);
    return f ? { nome: texto(f.nome), documento: texto(f.documento).replace(/\D/g, ''), site: texto(f.site) } : { nome: '', documento: '', site: '' };
}

async function rastreio(idRastreio) {
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(COD_RASTREIO) AS cod, COD_NF AS nf, COD_ORCAMENTO AS orcamento,
            IF(DATA_ENTREGA > '1900-01-01', DATE_FORMAT(DATA_ENTREGA, '%Y-%m-%d %H:%i:%s'), NULL) AS entrega,
            IF(DATA_COLETA > '1900-01-01', DATE_FORMAT(DATA_COLETA, '%Y-%m-%d %H:%i:%s'), NULL) AS coleta,
            IF(DATA_PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(DATA_PREVISAO_ENTREGA, '%Y-%m-%d %H:%i:%s'), NULL) AS previsao
          FROM ${B('principal')}.codigo_rastreamento WHERE CODIGO = :c`, { c: Number(idRastreio) || 0 });
    return r || null;
}

async function marcarRetorno(ped, campos) {
    if (!Number(ped && ped.registro)) return;
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_anymarket SET ${sets.join(', ')}, RETORNO_DATA = NOW() WHERE ID = :id`, { ...campos, id: Number(ped.registro) });
    Object.entries(campos).forEach(([k, v]) => {
        const nome = {
            RETORNO_NOTA_ID: 'nota_avisada', RETORNO_XML_NOTA_ID: 'xml_avisado', RETORNO_RASTREIO_ID: 'rastreio_id', RETORNO_RASTREIO: 'rastreio', RETORNO_STATUS: 'status_enviado',
        }[k];
        if (nome) ped[nome] = v;
    });
}

/** PUT /v2/orders/{id} com um novo status, sem voltar atrás. Devolve true quando enviou. */
async function mudarStatus(http, ped, status, extra = {}) {
    const atual = texto(ped.status_enviado);
    if (atual === 'CANCELED' || ped.canceladoNaAnyMarket) return false;
    if (status !== 'CANCELED' && ordem(status) <= ordem(atual)) return false;
    try {
        await http.chamar('PUT', `orders/${ped.id}`, { corpo: { status, ...extra } });
    } catch (erro) {
        if ([400, 422].includes(erro.status)) {
            const e = new Error(`a AnyMarket recusou o status ${status} do pedido ${ped.id}: ${erro.message}`);
            e.definitivo = true;
            throw e;
        }
        throw erro;
    }
    await marcarRetorno(ped, { RETORNO_STATUS: status });
    return true;
}

// ------------------------------------------------------------------------------------------------ envios

/** NOTA_FISCAL: pedido faturado (INVOICED) na AnyMarket e, com a opção, enviado. */
async function processarNota(conf, http, idNota) {
    const nota = await notaFiscal(idNota);
    if (!nota) return { ok: true, nada: true, mensagem: 'nota fiscal excluída: nada a enviar' };
    const ped = await pedidoDaAnyMarket(nota.pedido);
    if (!ped || !ped.ligado) return { ok: true, nada: true, mensagem: 'a nota não é de pedido da AnyMarket: nada a enviar' };
    if (!ped.id) return definitivo(`o pedido ${ped.codigo} não tem o id do pedido na AnyMarket`);
    if (nota.cancelada === 'S' || nota.situacao_nfe === 'C') return { ok: true, nada: true, mensagem: `nota ${nota.numero} cancelada: nada enviado à AnyMarket` };
    if (nota.situacao_nfe !== 'A') return aguardar(`aguardando a autorização da NF-e ${nota.numero} para avisar a AnyMarket`);
    const jaAvisada = Number(ped.nota_avisada) >= Number(nota.codigo);
    if (ped.canceladoNaAnyMarket) {
        if (!jaAvisada) await marcarRetorno(ped, { RETORNO_NOTA_ID: Number(nota.codigo) });
        return { ok: true, nada: true, mensagem: `pedido ${ped.id} cancelado na AnyMarket: nota não avisada` };
    }
    const partes = [];
    if (!jaAvisada) {
        if (!/^\d{44}$/.test(texto(nota.chave))) return definitivo(`a NF-e ${nota.numero} não tem a chave de acesso (44 números)`);
        const xml = await xmlDaNota(nota.codigo);
        const invoice = { series: texto(nota.serie), number: String(nota.numero), accessKey: nota.chave, date: dataEmissao(nota, xml) };
        // INVOICED pode ser reenviado para trocar a nota (nota cancelada e emitida de novo): não passa por mudarStatus
        if (texto(ped.status_enviado) !== 'CANCELED') {
            try {
                await http.chamar('PUT', `orders/${ped.id}`, { corpo: { status: 'INVOICED', invoice } });
            } catch (erro) {
                if ([400, 422].includes(erro.status)) return definitivo(`a AnyMarket recusou a nota ${nota.numero} do pedido ${ped.id}: ${erro.message}`);
                throw erro;
            }
        }
        await marcarRetorno(ped, { RETORNO_NOTA_ID: Number(nota.codigo), ...(ordem(texto(ped.status_enviado)) < ordem('INVOICED') ? { RETORNO_STATUS: 'INVOICED' } : {}) });
        partes.push(`nota ${nota.numero} informada (faturado)`);
        if (ped.integrar_xml === 'S') await enfileirar({ objeto: 'XML_NOTA_FISCAL', idObjeto: nota.codigo, empresa: conf.empresaId });
    }
    if (conf.enviadoAoFaturar) {
        const t = await transportadora(nota.transportadora);
        const tracking = {
            number: String(nota.numero), carrier: t.nome || undefined, carrierDocument: t.documento || undefined, url: t.site || undefined,
            date: conversao.isoBrasilia(nota.saida), shippedDate: conversao.isoBrasilia(nota.saida),
            ...(ped.previsao ? { estimateDate: conversao.isoBrasilia(ped.previsao) } : {}),
        };
        if (await mudarStatus(http, ped, 'PAID_WAITING_DELIVERY', { tracking })) partes.push('enviado (número da nota como rastreio)');
    }
    return { ok: true, nada: !partes.length, mensagem: `pedido ${ped.id}: ${partes.join('; ') || 'nota já informada'}` };
}

/** XML_NOTA_FISCAL: XML autorizado no pedido (só quando o marketplace pede: INTEGRAR_XML). */
async function processarXml(conf, http, idNota) {
    const nota = await notaFiscal(idNota);
    if (!nota) return { ok: true, nada: true, mensagem: 'nota fiscal excluída: nada a enviar' };
    const ped = await pedidoDaAnyMarket(nota.pedido);
    if (!ped || !ped.ligado) return { ok: true, nada: true, mensagem: 'a nota não é de pedido da AnyMarket: nada a enviar' };
    if (ped.integrar_xml !== 'S') return { ok: true, nada: true, mensagem: `o marketplace do pedido ${ped.id || ped.codigo} não pede o XML: nada enviado` };
    if (nota.cancelada === 'S' || nota.situacao_nfe === 'C') return { ok: true, nada: true, mensagem: `nota ${nota.numero} cancelada: XML não enviado` };
    if (nota.situacao_nfe !== 'A') return aguardar(`aguardando a autorização da NF-e ${nota.numero} para enviar o XML`);
    if (!ped.id) return definitivo(`o pedido ${ped.codigo} não tem o id do pedido na AnyMarket`);
    if (ped.canceladoNaAnyMarket) return { ok: true, nada: true, mensagem: `pedido ${ped.id} cancelado na AnyMarket: XML não enviado` };
    if (Number(ped.xml_avisado) >= Number(nota.codigo)) return { ok: true, nada: true, mensagem: `XML da nota ${nota.numero} já enviado` };
    if (Number(ped.nota_avisada) < Number(nota.codigo)) return aguardar(`aguardando a nota ${nota.numero} ser informada à AnyMarket para enviar o XML`);
    const xml = await xmlDaNota(nota.codigo);
    if (!xml) return aguardar(`XML autorizado da NF-e ${nota.numero} ainda não gravado`);
    try {
        await http.chamar('PUT', `orders/${ped.id}/nfe`, { xml });
    } catch (erro) {
        if ([400, 422].includes(erro.status)) return definitivo(`a AnyMarket recusou o XML da nota ${nota.numero}: ${erro.message}`);
        throw erro;
    }
    await marcarRetorno(ped, { RETORNO_XML_NOTA_ID: Number(nota.codigo) });
    return { ok: true, mensagem: `pedido ${ped.id}: XML da nota ${nota.numero} enviado` };
}

/** RASTREIO_TRANSPORTADORA: enviado (PAID_WAITING_DELIVERY + tracking) ou concluído (CONCLUDED + entrega). */
async function processarRastreio(conf, http, idRastreio) {
    const r = await rastreio(idRastreio);
    if (!r) return { ok: true, nada: true, mensagem: 'rastreio excluído: nada a enviar' };
    const nota = Number(r.nf) ? await notaFiscal(r.nf) : null;
    const ped = await pedidoDaAnyMarket(Number(r.orcamento) || (nota && nota.pedido));
    if (!ped || !ped.ligado) return { ok: true, nada: true, mensagem: 'o rastreio não é de pedido da AnyMarket: nada a enviar' };
    if (!r.cod && !r.entrega) return { ok: true, nada: true, mensagem: 'rastreio sem código: nada enviado (volta à fila quando o código for informado)' };
    if (ped.canceladoNaAnyMarket || texto(ped.status_enviado) === 'CANCELED') {
        await marcarRetorno(ped, { RETORNO_RASTREIO_ID: r.codigo, RETORNO_RASTREIO: texto(r.cod).slice(0, 60) });
        return { ok: true, nada: true, mensagem: `pedido ${ped.id} cancelado: rastreio não enviado` };
    }
    if (!ped.id) return definitivo(`o pedido ${ped.codigo} não tem o id do pedido na AnyMarket`);
    if (ordem(texto(ped.status_enviado)) < ordem('INVOICED')) return aguardar(`aguardando a nota do pedido ${ped.id} ser informada à AnyMarket para enviar o rastreio`);
    const t = await transportadora(nota && nota.transportadora);
    const partes = [];
    const tracking = {
        number: texto(r.cod) || undefined, carrier: t.nome || undefined, carrierDocument: t.documento || undefined, url: t.site || undefined,
        ...(nota ? { date: conversao.isoBrasilia(nota.saida) } : {}),
    };
    const novoCodigo = Number(ped.rastreio_id) !== Number(r.codigo) || texto(ped.rastreio) !== texto(r.cod).slice(0, 60);
    if (ordem(texto(ped.status_enviado)) < ordem('PAID_WAITING_DELIVERY') || novoCodigo) {
        // Coleta antes da emissão (como o desktop): vale 1 minuto depois da emissão
        let coleta = r.coleta || (nota && nota.saida) || null;
        if (nota && coleta && coleta < nota.emissao) coleta = nota.emissao;
        const enviado = { ...tracking, ...(coleta ? { shippedDate: conversao.isoBrasilia(coleta) } : {}), ...(r.previsao || ped.previsao ? { estimateDate: conversao.isoBrasilia(r.previsao || ped.previsao) } : {}) };
        if (ordem(texto(ped.status_enviado)) < ordem('PAID_WAITING_DELIVERY')) {
            if (await mudarStatus(http, ped, 'PAID_WAITING_DELIVERY', { tracking: enviado })) partes.push(`enviado com o rastreio ${r.cod}`);
        } else if (ordem(texto(ped.status_enviado)) < ordem('CONCLUDED')) {
            // Código de rastreio trocado depois de enviado: reenvia o status com o novo código
            await http.chamar('PUT', `orders/${ped.id}`, { corpo: { status: 'PAID_WAITING_DELIVERY', tracking: enviado } });
            partes.push(`rastreio trocado para ${r.cod}`);
        }
        await marcarRetorno(ped, { RETORNO_RASTREIO_ID: r.codigo, RETORNO_RASTREIO: texto(r.cod).slice(0, 60) });
    }
    if (r.entrega && await mudarStatus(http, ped, 'CONCLUDED', { tracking: { ...tracking, deliveredDate: conversao.isoBrasilia(r.entrega) } })) partes.push('concluído (entregue)');
    return { ok: true, nada: !partes.length, mensagem: `pedido ${ped.id}: ${partes.join('; ') || 'rastreio e status já informados'}` };
}

/** STATUS_PEDIDO: cancelado no SAX → CANCELED na AnyMarket. */
async function processarStatus(conf, http, codigo) {
    const ped = await pedidoDaAnyMarket(codigo);
    if (!ped || !ped.ligado) return { ok: true, nada: true, mensagem: 'não é pedido da AnyMarket: nada a enviar' };
    if (!ped.id) return definitivo(`o pedido ${ped.codigo} não tem o id do pedido na AnyMarket`);
    if (ped.canceladoNaAnyMarket) return { ok: true, nada: true, mensagem: `pedido ${ped.id} cancelado na própria AnyMarket: nada a devolver` };
    if (ped.situacao !== 'CA') return { ok: true, nada: true, mensagem: `o pedido ${ped.codigo} não está cancelado no MaestriaTech: nada enviado` };
    if (texto(ped.status_enviado) === 'CANCELED') return { ok: true, nada: true, mensagem: `pedido ${ped.id} já cancelado na AnyMarket` };
    await mudarStatus(http, ped, 'CANCELED', { cancelDetails: 'Cancelado no MaestriaTech' });
    return { ok: true, mensagem: `pedido ${ped.id} cancelado na AnyMarket` };
}

// ------------------------------------------------------------------------------------------------ geração

/**
 * Chamado pelo cancelamento da tela de Vendas DENTRO da transação: pedido importado da AnyMarket por empresa processada
 * pela web ganha a pendência STATUS_PEDIDO. Nunca chama a AnyMarket; falha só vai para o console.
 */
async function aoCancelarPedido(codigo, transaction) {
    try {
        const [l] = await consultar(`SELECT p.EMPRESA_ID AS empresa FROM ${B('principal')}.pedido_anymarket p
            JOIN ${B('principal')}.integracao_anymarket i ON i.EMPRESA_ID = p.EMPRESA_ID AND i.ATIVO = 'S' AND i.PROCESSADO_POR = 'WEB'
           WHERE p.PEDIDO_ID = :codigo AND p.SITUACAO = 'IMPORTADO' AND IFNULL(p.RETORNO_STATUS, '') <> 'CANCELED'
             AND IFNULL(p.STATUS_ANYMARKET, '') <> 'CANCELED' LIMIT 1`, { codigo: Number(codigo) }, transaction);
        if (!l) return false;
        await enfileirar({ objeto: 'STATUS_PEDIDO', idObjeto: codigo, empresa: l.empresa }, transaction);
        return true;
    } catch (erro) {
        if (!/doesn't exist|Unknown column/i.test(erro.message)) console.error(`[anymarket] pendência do cancelamento do pedido ${codigo}:`, erro.message);
        return false;
    }
}

/**
 * Varredura (rotina da fila, a cada minuto, e "Enviar agora"): notas autorizadas, XML, rastreios e cancelamentos dos
 * pedidos ainda não avisados à AnyMarket. Devolve { notas, xmls, rastreios, cancelamentos } enfileirados.
 */
async function varrer(conf) {
    const r = { notas: 0, xmls: 0, rastreios: 0, cancelamentos: 0 };
    const e = { empresa: conf.empresaId };
    const naoCancelado = "IFNULL(p.STATUS_ANYMARKET, '') <> 'CANCELED' AND IFNULL(p.RETORNO_STATUS, '') <> 'CANCELED'";
    const semPendencia = (objeto, campo) => `NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'ANYMARKET' AND q.OBJETO = '${objeto}' AND q.ID_OBJETO = ${campo} AND q.EMPRESA_ID = p.EMPRESA_ID)`;
    const notas = await consultar(`SELECT n.CODIGO AS nota FROM ${B('principal')}.pedido_anymarket p
          JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'IMPORTADO' AND p.PEDIDO_ID > 0 AND n.CODIGO > IFNULL(p.RETORNO_NOTA_ID, 0)
           AND IFNULL(n.CANCELADA, 'N') <> 'S' AND n.SITUACAO_NFE = 'A' AND ${naoCancelado} AND ${semPendencia('NOTA_FISCAL', 'n.CODIGO')}
         ORDER BY n.CODIGO LIMIT 200`, e);
    for (const n of notas) { await enfileirar({ objeto: 'NOTA_FISCAL', idObjeto: n.nota, empresa: conf.empresaId }); r.notas += 1; }
    const xmls = await consultar(`SELECT n.CODIGO AS nota FROM ${B('principal')}.pedido_anymarket p
          JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID AND o.INTEGRAR_XML = 'S'
          JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID AND n.CODIGO = p.RETORNO_NOTA_ID
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'IMPORTADO' AND n.CODIGO > IFNULL(p.RETORNO_XML_NOTA_ID, 0)
           AND IFNULL(n.CANCELADA, 'N') <> 'S' AND n.SITUACAO_NFE = 'A' AND ${naoCancelado} AND ${semPendencia('XML_NOTA_FISCAL', 'n.CODIGO')}
         ORDER BY n.CODIGO LIMIT 200`, e);
    for (const n of xmls) { await enfileirar({ objeto: 'XML_NOTA_FISCAL', idObjeto: n.nota, empresa: conf.empresaId }); r.xmls += 1; }
    const rastreios = await consultar(`SELECT DISTINCT c.CODIGO AS id FROM ${B('principal')}.pedido_anymarket p
          JOIN ${B('principal')}.codigo_rastreamento c ON c.COD_ORCAMENTO = p.PEDIDO_ID
            OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'IMPORTADO' AND p.PEDIDO_ID > 0 AND IFNULL(p.RETORNO_NOTA_ID, 0) > 0
           AND (TRIM(c.COD_RASTREIO) <> '' OR c.DATA_ENTREGA > '1900-01-01') AND ${naoCancelado}
           AND (c.CODIGO > IFNULL(p.RETORNO_RASTREIO_ID, 0)
             OR (c.CODIGO = p.RETORNO_RASTREIO_ID AND LEFT(TRIM(c.COD_RASTREIO), 60) <> IFNULL(p.RETORNO_RASTREIO, ''))
             OR (c.CODIGO = p.RETORNO_RASTREIO_ID AND c.DATA_ENTREGA > '1900-01-01' AND IFNULL(p.RETORNO_STATUS, '') <> 'CONCLUDED'))
           AND ${semPendencia('RASTREIO_TRANSPORTADORA', 'c.CODIGO')}
         ORDER BY c.CODIGO LIMIT 200`, e);
    for (const x of rastreios) { await enfileirar({ objeto: 'RASTREIO_TRANSPORTADORA', idObjeto: x.id, empresa: conf.empresaId }); r.rastreios += 1; }
    const cancelados = await consultar(`SELECT p.PEDIDO_ID AS pedido FROM ${B('principal')}.pedido_anymarket p
          JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID AND o.SITUACAO = 'CA'
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'IMPORTADO' AND ${naoCancelado} AND ${semPendencia('STATUS_PEDIDO', 'p.PEDIDO_ID')}
         LIMIT 200`, e);
    for (const c of cancelados) { await enfileirar({ objeto: 'STATUS_PEDIDO', idObjeto: c.pedido, empresa: conf.empresaId }); r.cancelamentos += 1; }
    return r;
}

/** Pendência de retorno excluída pelo usuário: marca o pedido como avisado, para a varredura não pôr de volta na fila. */
async function aoExcluir(linhas) {
    for (const l of linhas) {
        try {
            if (l.objeto === 'NOTA_FISCAL') {
                await executar(`UPDATE ${B('principal')}.pedido_anymarket p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
                    SET p.RETORNO_NOTA_ID = GREATEST(IFNULL(p.RETORNO_NOTA_ID, 0), n.CODIGO) WHERE n.CODIGO = :id`, { id: l.id_objeto });
            } else if (l.objeto === 'XML_NOTA_FISCAL') {
                await executar(`UPDATE ${B('principal')}.pedido_anymarket p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
                    SET p.RETORNO_XML_NOTA_ID = GREATEST(IFNULL(p.RETORNO_XML_NOTA_ID, 0), n.CODIGO) WHERE n.CODIGO = :id`, { id: l.id_objeto });
            } else if (l.objeto === 'RASTREIO_TRANSPORTADORA') {
                await executar(`UPDATE ${B('principal')}.pedido_anymarket p JOIN ${B('principal')}.codigo_rastreamento c
                      ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
                    SET p.RETORNO_RASTREIO_ID = c.CODIGO, p.RETORNO_RASTREIO = LEFT(TRIM(c.COD_RASTREIO), 60),
                        p.RETORNO_STATUS = IF(c.DATA_ENTREGA > '1900-01-01' AND IFNULL(p.RETORNO_STATUS, '') <> 'CANCELED', 'CONCLUDED', p.RETORNO_STATUS)
                    WHERE c.CODIGO = :id`, { id: l.id_objeto });
            } else if (l.objeto === 'STATUS_PEDIDO') {
                await executar(`UPDATE ${B('principal')}.pedido_anymarket p JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID AND o.SITUACAO = 'CA'
                    SET p.RETORNO_STATUS = 'CANCELED' WHERE p.PEDIDO_ID = :id`, { id: l.id_objeto });
            }
        } catch (erro) {
            console.error('[anymarket] marcar retorno excluído:', erro.message);
        }
    }
}

module.exports = {
    processarNota, processarXml, processarRastreio, processarStatus, mudarStatus, aoCancelarPedido, varrer, aoExcluir, enfileirar, pedidoDaAnyMarket,
    dataEmissao, PRIORIDADES,
};
