const { QueryTypes } = require('sequelize');

/*
 * Tray — nota e rastreio de volta para a loja (decisão 16). O id do pedido na loja é pedido_tray.NUMERO (ou, nos pedidos
 * importados pelo desktop e ainda não lidos pela web, cad_orca.ID_INTERNA).
 *
 * Objetos da fila (pendencias_integracao, API TRAY, formato e prioridades do desktop):
 *   NOTA_FISCAL (11)             ID_OBJETO = cad_nf.CODIGO, só com a NF-e autorizada (antes disso espera sem gastar
 *                                tentativa). POST /orders/:id/invoices { issue_date, number, serie, value, key, xml_danfe }; o
 *                                código devolvido fica em cad_nf.TRAY_ID. Com "Marcar como enviado ao faturar", em seguida
 *                                PUT /orders/:id { Order: { status_id } }.
 *   RASTREIO_TRANSPORTADORA (12) ID_OBJETO = codigo_rastreamento.CODIGO. PUT /orders/:id { Order: { sending_code,
 *                                sending_date, status_id } }.
 *
 * Quem gera: o próprio desktop e a varredura da rotina da fila (varrer), que acha nos pedidos importados as notas e os
 * rastreios ainda não avisados. Pedido cancelado no SAX não é cancelado na loja (o desktop também não cancelava).
 */

const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const PRIORIDADES = { NOTA_FISCAL: 11, RASTREIO_TRANSPORTADORA: 12 };
const CANCELADO = 'cancel';

const nada = (mensagem) => ({ ok: true, nada: true, mensagem });
const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });

/** Insere (ou renova, se já teve resultado) a pendência na fila, no formato do desktop. */
async function enfileirar({ objeto, idObjeto, empresa }) {
    await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES (:id, :objeto, 'TRAY', NOW(), :empresa, :prioridade, '', 0, '')
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = IF(RESULTADO IS NULL OR RESULTADO = '', DATA_CADASTRO, VALUES(DATA_CADASTRO))`,
    { id: Number(idObjeto), objeto, empresa: Number(empresa), prioridade: PRIORIDADES[objeto] });
}

/** Pedido do SAX + vínculo com a loja. */
async function pedidoDaLoja(codigo) {
    const [l] = await consultar(`SELECT o.CODIGO AS codigo, IFNULL(o.TRAY, 'N') AS marcado, TRIM(IFNULL(o.ID_INTERNA, '')) AS id_interna,
            p.ID AS registro, p.NUMERO AS numero, p.STATUS_LOJA AS status_loja, p.RETORNO_NOTA_ID AS nota_avisada,
            p.RETORNO_RASTREIO_ID AS rastreio_id, p.RETORNO_RASTREIO AS rastreio, p.RETORNO_STATUS AS situacao_enviada
          FROM ${B('principal')}.cad_orca o LEFT JOIN ${B('principal')}.pedido_tray p ON p.PEDIDO_ID = o.CODIGO
         WHERE o.CODIGO = :codigo ORDER BY p.ID DESC LIMIT 1`, { codigo: Number(codigo) || 0 });
    if (!l) return null;
    return { ...l, id: texto(l.numero) || texto(l.id_interna), ligado: Number(l.registro) > 0 || l.marcado === 'S', cancelado: texto(l.status_loja).toLowerCase().includes(CANCELADO) };
}

async function notaFiscal(codigo) {
    const [n] = await consultar(`SELECT n.CODIGO AS codigo, n.PEDIDO AS pedido, n.NUMERO_NF AS numero, TRIM(IFNULL(s.SERIE, n.SERIE)) AS serie, TRIM(n.CHAVE_NFE) AS chave, n.TOTAL_NF AS total,
            DATE_FORMAT(n.DATA_EMISSAO, '%Y-%m-%d') AS emissao, IFNULL(n.TRAY_ID, 0) AS tray, IFNULL(n.SITUACAO_NFE, 'N') AS situacao_nfe, IFNULL(n.CANCELADA, 'N') AS cancelada
          FROM ${B('principal')}.cad_nf n LEFT JOIN ${B('principal')}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL WHERE n.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
    return n || null;
}

async function xmlDaNota(codigo) {
    const [x] = await consultar(`SELECT XML_NFE AS xml FROM ${B('principal')}.xml_fatur WHERE FATUR = :f AND LENGTH(XML_NFE) > 0 ORDER BY CODIGO DESC LIMIT 1`, { f: Number(codigo) });
    if (!x || !x.xml) return '';
    return Buffer.isBuffer(x.xml) ? x.xml.toString('utf8') : String(x.xml);
}

async function rastreio(codigo) {
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(IFNULL(COD_RASTREIO, '')) AS cod, COD_NF AS nf, COD_ORCAMENTO AS orcamento,
            IF(DATA_COLETA > '1900-01-01', DATE_FORMAT(DATA_COLETA, '%Y-%m-%d'), '') AS coleta
          FROM ${B('principal')}.codigo_rastreamento WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return r || null;
}

async function marcarRetorno(ped, campos) {
    if (!Number(ped.registro)) return;
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_tray SET ${sets.join(', ')}, RETORNO_DATA = NOW() WHERE ID = :id`, { ...campos, id: Number(ped.registro) });
}

/** Corpo da nota (puro). O XML vai numa linha só, com aspas simples, como o desktop. */
const corpoNota = (nota, xml) => ({
    issue_date: nota.emissao, number: String(nota.numero), serie: texto(nota.serie), value: Math.round((Number(nota.total) || 0) * 100) / 100, key: nota.chave,
    xml_danfe: String(xml || '').replace(/^\uFEFF/, '').trim().replace(/"/g, "'").replace(/[\r\n]/g, ''),
});

/** Corpo do rastreio (puro). */
function corpoRastreio(conf, r) {
    return { Order: { ...(r.cod ? { sending_code: r.cod } : {}), ...(r.coleta ? { sending_date: r.coleta } : {}), ...(conf.statusEnviado ? { status_id: Number(conf.statusEnviado) } : {}) } };
}

/** NOTA_FISCAL: nota no pedido da loja e, se escolhido, o pedido como enviado. */
async function processarNota(conf, http, idNota) {
    const nota = await notaFiscal(idNota);
    if (!nota) return nada('nota fiscal excluída: nada a enviar');
    const ped = await pedidoDaLoja(nota.pedido);
    if (!ped || !ped.ligado) return nada('a nota não é de pedido da Tray: nada a enviar');
    if (nota.cancelada === 'S' || nota.situacao_nfe === 'C') return nada(`nota ${nota.numero} cancelada: nada enviado à loja`);
    if (nota.situacao_nfe !== 'A') return aguardar(`aguardando a autorização da NF-e ${nota.numero} para enviar a nota`);
    if (!ped.id) return definitivo(`o pedido ${ped.codigo} não tem o número do pedido na loja`);
    if (ped.cancelado) {
        await marcarRetorno(ped, { RETORNO_NOTA_ID: Number(nota.codigo) });
        return nada(`pedido ${ped.id} cancelado na loja: nota não informada`);
    }
    const caminho = `orders/${encodeURIComponent(ped.id)}`;
    const partes = [];
    // A nota já aceita não é enviada de novo quando só o passo seguinte falhou (nem a que o desktop enviou)
    if (Number(ped.nota_avisada) < Number(nota.codigo)) {
        if (!Number(nota.tray)) {
            if (!/^[0-9A-Z]{44}$/i.test(texto(nota.chave))) return definitivo(`a NF-e ${nota.numero} não tem a chave de acesso (44 posições)`);
            const xml = await xmlDaNota(nota.codigo);
            if (!xml) return aguardar(`XML autorizado da NF-e ${nota.numero} ainda não gravado`);
            const r = await http.chamar('POST', `${caminho}/invoices`, { corpo: corpoNota(nota, xml) });
            const id = Number(r && (r.id || (r.Invoice && r.Invoice.id))) || 0;
            if (id) await executar(`UPDATE ${B('principal')}.cad_nf SET TRAY_ID = :id WHERE CODIGO = :c`, { id, c: Number(nota.codigo) });
            partes.push(`nota ${nota.numero} informada`);
        }
        await marcarRetorno(ped, { RETORNO_NOTA_ID: Number(nota.codigo), ...(ped.situacao_enviada ? {} : { RETORNO_STATUS: 'nota' }) });
    }
    if (conf.enviadoAoFaturar && conf.statusEnviado && ped.situacao_enviada !== 'enviado') {
        await http.chamar('PUT', caminho, { corpo: { Order: { status_id: Number(conf.statusEnviado) } } });
        await marcarRetorno(ped, { RETORNO_STATUS: 'enviado' });
        partes.push('marcado como enviado');
    }
    return partes.length ? { ok: true, mensagem: `pedido ${ped.id}: ${partes.join(' e ')}` } : nada(`pedido ${ped.id}: nota ${nota.numero} já informada`);
}

/** RASTREIO_TRANSPORTADORA: código, data da coleta e situação de enviado. */
async function processarRastreio(conf, http, idRastreio) {
    const c = await rastreio(idRastreio);
    if (!c) return nada('rastreio excluído: nada a enviar');
    const nota = Number(c.nf) ? await notaFiscal(c.nf) : null;
    const ped = await pedidoDaLoja(Number(c.orcamento) || (nota && nota.pedido));
    if (!ped || !ped.ligado) return nada('o rastreio não é de pedido da Tray: nada a enviar');
    if (!ped.id) return definitivo(`o pedido ${ped.codigo} não tem o número do pedido na loja`);
    // O desktop cria um rastreio em branco para marcar o pedido como enviado ao faturar
    if (!c.cod && !(conf.enviadoAoFaturar && conf.statusEnviado)) return nada('rastreio sem código: nada enviado (volta à fila quando o código for informado)');
    const visto = { RETORNO_RASTREIO_ID: Number(c.codigo), RETORNO_RASTREIO: c.cod.slice(0, 60) };
    if (ped.cancelado) { await marcarRetorno(ped, visto); return nada(`pedido ${ped.id} cancelado na loja: rastreio não enviado`); }
    if (Number(ped.rastreio_id) === Number(c.codigo) && texto(ped.rastreio) === visto.RETORNO_RASTREIO) return nada(`pedido ${ped.id}: rastreio já informado`);
    if (!c.cod && ped.situacao_enviada === 'enviado') { await marcarRetorno(ped, visto); return nada(`pedido ${ped.id}: já marcado como enviado`); }
    await http.chamar('PUT', `orders/${encodeURIComponent(ped.id)}`, { corpo: corpoRastreio(conf, c) });
    await marcarRetorno(ped, { ...visto, ...(conf.statusEnviado ? { RETORNO_STATUS: 'enviado' } : {}) });
    return { ok: true, mensagem: `pedido ${ped.id}: ${c.cod ? `rastreio ${c.cod} informado` : 'marcado como enviado'}` };
}

/** Varredura (rotina da fila): notas e rastreios dos pedidos importados ainda não avisados. Devolve { notas, rastreios }. */
async function varrer(conf) {
    const r = { notas: 0, rastreios: 0 };
    const e = { empresa: conf.empresaId };
    const naoCancelado = `IFNULL(p.STATUS_LOJA, '') NOT LIKE '%${CANCELADO}%'`;
    const semPendencia = (objeto, campo) => `NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'TRAY' AND q.OBJETO = '${objeto}' AND q.ID_OBJETO = ${campo} AND q.EMPRESA_ID = p.EMPRESA_ID)`;
    const por = async (objeto, linhas) => { for (const l of linhas) await enfileirar({ objeto, idObjeto: l.id, empresa: conf.empresaId }); return linhas.length; };
    r.notas = await por('NOTA_FISCAL', await consultar(`SELECT n.CODIGO AS id FROM ${B('principal')}.pedido_tray p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND n.CODIGO > IFNULL(p.RETORNO_NOTA_ID, 0) AND IFNULL(n.CANCELADA, 'N') <> 'S' AND n.SITUACAO_NFE = 'A'
           AND ${naoCancelado} AND ${semPendencia('NOTA_FISCAL', 'n.CODIGO')} ORDER BY n.CODIGO LIMIT 200`, e));
    r.rastreios = await por('RASTREIO_TRANSPORTADORA', await consultar(`SELECT DISTINCT c.CODIGO AS id FROM ${B('principal')}.pedido_tray p
          JOIN ${B('principal')}.codigo_rastreamento c ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND TRIM(IFNULL(c.COD_RASTREIO, '')) <> '' AND ${naoCancelado}
           AND (c.CODIGO > IFNULL(p.RETORNO_RASTREIO_ID, 0) OR (c.CODIGO = p.RETORNO_RASTREIO_ID AND LEFT(TRIM(c.COD_RASTREIO), 60) <> IFNULL(p.RETORNO_RASTREIO, '')))
           AND ${semPendencia('RASTREIO_TRANSPORTADORA', 'c.CODIGO')} ORDER BY c.CODIGO LIMIT 200`, e));
    return r;
}

/** Pendência excluída pelo usuário: marca o pedido como avisado, para a varredura não a pôr de volta na fila. */
async function aoExcluir(linhas) {
    for (const l of linhas) {
        if (l.objeto === 'NOTA_FISCAL') {
            await executar(`UPDATE ${B('principal')}.pedido_tray p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
                SET p.RETORNO_NOTA_ID = GREATEST(IFNULL(p.RETORNO_NOTA_ID, 0), n.CODIGO) WHERE n.CODIGO = :id`, { id: Number(l.id_objeto) });
        } else if (l.objeto === 'RASTREIO_TRANSPORTADORA') {
            await executar(`UPDATE ${B('principal')}.pedido_tray p JOIN ${B('principal')}.codigo_rastreamento c
                  ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
                SET p.RETORNO_RASTREIO_ID = c.CODIGO, p.RETORNO_RASTREIO = LEFT(TRIM(IFNULL(c.COD_RASTREIO, '')), 60) WHERE c.CODIGO = :id`, { id: Number(l.id_objeto) });
        }
    }
}

module.exports = { processarNota, processarRastreio, varrer, aoExcluir, enfileirar, pedidoDaLoja, corpoNota, corpoRastreio, PRIORIDADES };
