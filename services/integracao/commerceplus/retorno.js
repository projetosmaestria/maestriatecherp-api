const { QueryTypes } = require('sequelize');

/*
 * Commerceplus — nota, XML e rastreio de volta para a loja (decisão 13). O id do pedido na loja é
 * pedido_commerceplus.NUMERO (ou, nos pedidos importados pelo desktop e ainda não lidos pela web, cad_orca.ID_INTERNA).
 *
 * Objetos da fila (pendencias_integracao, API COMMERCEPLUS, formato e prioridades do desktop):
 *   NOTA_FISCAL (13)             ID_OBJETO = cad_nf.CODIGO, só com a NF-e autorizada (antes disso espera sem gastar
 *                                tentativa). PUT /v1/pedidos/:id { situacao: "preparando", chavenfe, numnfe, serienfe }.
 *   XML_NOTA_FISCAL (14)         ID_OBJETO = cad_nf.CODIGO, só com "Enviar o XML da nota" ligado. PUT /v1/pedidos/xmlnfe/:id
 *                                { xmlnfe }. O desktop tinha o envio pronto, mas nunca o punha na fila.
 *   RASTREIO_TRANSPORTADORA (15) ID_OBJETO = codigo_rastreamento.CODIGO. PUT /v1/pedidos/:id { situacao: "enviado", ou
 *                                "entregue" com a data de entrega, codigorastreamento }, depois da nota informada.
 *
 * A situação nunca volta atrás (preparando → enviado → entregue). Quem gera: o próprio desktop e a varredura da rotina da
 * fila (varrer), que acha nos pedidos importados as notas e os rastreios ainda não avisados. Pedido cancelado no SAX não é
 * cancelado na loja (o desktop também não cancelava).
 */

const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const PRIORIDADES = { NOTA_FISCAL: 13, XML_NOTA_FISCAL: 14, RASTREIO_TRANSPORTADORA: 15 };
const ORDEM = { preparando: 1, enviado: 2, entregue: 3 };
const ordem = (s) => ORDEM[texto(s)] || 0;

const nada = (mensagem) => ({ ok: true, nada: true, mensagem });
const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });

/** Insere (ou renova, se já teve resultado) a pendência na fila, no formato do desktop. */
async function enfileirar({ objeto, idObjeto, empresa }) {
    await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES (:id, :objeto, 'COMMERCEPLUS', NOW(), :empresa, :prioridade, '', 0, '')
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = IF(RESULTADO IS NULL OR RESULTADO = '', DATA_CADASTRO, VALUES(DATA_CADASTRO))`,
    { id: Number(idObjeto), objeto, empresa: Number(empresa), prioridade: PRIORIDADES[objeto] });
}

/** Pedido do SAX + vínculo com a loja. */
async function pedidoDaLoja(codigo) {
    const [l] = await consultar(`SELECT o.CODIGO AS codigo, IFNULL(o.COMMERCEPLUS, 'N') AS marcado, TRIM(IFNULL(o.ID_INTERNA, '')) AS id_interna,
            p.ID AS registro, p.NUMERO AS numero, p.STATUS_LOJA AS status_loja, p.RETORNO_NOTA_ID AS nota_avisada, p.RETORNO_XML_NOTA_ID AS xml_avisado,
            p.RETORNO_RASTREIO_ID AS rastreio_id, p.RETORNO_RASTREIO AS rastreio, p.RETORNO_STATUS AS situacao_enviada
          FROM ${B('principal')}.cad_orca o LEFT JOIN ${B('principal')}.pedido_commerceplus p ON p.PEDIDO_ID = o.CODIGO
         WHERE o.CODIGO = :codigo ORDER BY p.ID DESC LIMIT 1`, { codigo: Number(codigo) || 0 });
    if (!l) return null;
    const cancelado = /cancel|reprov|recus|estorn|devolv/i.test(texto(l.status_loja));
    return { ...l, id: texto(l.numero) || texto(l.id_interna), ligado: Number(l.registro) > 0 || l.marcado === 'S', cancelado };
}

async function notaFiscal(codigo) {
    const [n] = await consultar(`SELECT n.CODIGO AS codigo, n.PEDIDO AS pedido, n.NUMERO_NF AS numero, TRIM(IFNULL(s.SERIE, n.SERIE)) AS serie, TRIM(n.CHAVE_NFE) AS chave,
            IFNULL(n.SITUACAO_NFE, 'N') AS situacao_nfe, IFNULL(n.CANCELADA, 'N') AS cancelada
          FROM ${B('principal')}.cad_nf n LEFT JOIN ${B('principal')}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL WHERE n.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
    return n || null;
}

async function xmlDaNota(codigo) {
    const [x] = await consultar(`SELECT XML_NFE AS xml FROM ${B('principal')}.xml_fatur WHERE FATUR = :f AND LENGTH(XML_NFE) > 0 ORDER BY CODIGO DESC LIMIT 1`, { f: Number(codigo) });
    if (!x || !x.xml) return '';
    return Buffer.isBuffer(x.xml) ? x.xml.toString('utf8') : String(x.xml);
}

async function rastreio(codigo) {
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(IFNULL(COD_RASTREIO, '')) AS cod, COD_NF AS nf, COD_ORCAMENTO AS orcamento, IF(DATA_ENTREGA > '1900-01-01', 'S', 'N') AS entregue
          FROM ${B('principal')}.codigo_rastreamento WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return r || null;
}

async function marcarRetorno(ped, campos) {
    if (!Number(ped.registro)) return;
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_commerceplus SET ${sets.join(', ')}, RETORNO_DATA = NOW() WHERE ID = :id`, { ...campos, id: Number(ped.registro) });
}

/** Conferências comuns da nota e do XML. Devolve { nota, ped } ou { r: resultado }. */
async function lerNota(idNota, oque) {
    const nota = await notaFiscal(idNota);
    if (!nota) return { r: nada('nota fiscal excluída: nada a enviar') };
    const ped = await pedidoDaLoja(nota.pedido);
    if (!ped || !ped.ligado) return { r: nada('a nota não é de pedido da Commerceplus: nada a enviar') };
    if (nota.cancelada === 'S' || nota.situacao_nfe === 'C') return { r: nada(`nota ${nota.numero} cancelada: nada enviado à loja`) };
    if (nota.situacao_nfe !== 'A') return { r: aguardar(`aguardando a autorização da NF-e ${nota.numero} para enviar ${oque}`) };
    if (!ped.id) return { r: definitivo(`o pedido ${ped.codigo} não tem o número do pedido na loja`) };
    return { nota, ped };
}

/** NOTA_FISCAL: número, série e chave no pedido da loja. */
async function processarNota(conf, http, idNota) {
    const { nota, ped, r } = await lerNota(idNota, 'a nota');
    if (r) return r;
    if (Number(ped.nota_avisada) >= Number(nota.codigo)) return nada(`pedido ${ped.id}: nota ${nota.numero} já informada`);
    if (ped.cancelado) {
        await marcarRetorno(ped, { RETORNO_NOTA_ID: Number(nota.codigo) });
        return nada(`pedido ${ped.id} cancelado na loja: nota não informada`);
    }
    if (!/^[0-9A-Z]{44}$/i.test(texto(nota.chave))) return definitivo(`a NF-e ${nota.numero} não tem a chave de acesso (44 posições)`);
    // Pedido que já foi enviado na loja (nota trocada): a situação não volta para "preparando"
    const situacao = ordem(ped.situacao_enviada) > ORDEM.preparando ? texto(ped.situacao_enviada) : 'preparando';
    await http.chamar('PUT', `v1/pedidos/${encodeURIComponent(ped.id)}`, { corpo: { situacao, chavenfe: nota.chave, numnfe: String(nota.numero), serienfe: texto(nota.serie) } });
    await marcarRetorno(ped, { RETORNO_NOTA_ID: Number(nota.codigo), RETORNO_STATUS: situacao });
    if (conf.enviarXml) await enfileirar({ objeto: 'XML_NOTA_FISCAL', idObjeto: nota.codigo, empresa: conf.empresaId });
    return { ok: true, mensagem: `pedido ${ped.id}: nota ${nota.numero} informada` };
}

/** XML_NOTA_FISCAL: XML autorizado, só com a opção ligada. */
async function processarXml(conf, http, idNota) {
    if (!conf.enviarXml) return nada('envio do XML desligado na integração');
    const { nota, ped, r } = await lerNota(idNota, 'o XML');
    if (r) return r;
    if (Number(ped.xml_avisado) >= Number(nota.codigo)) return nada(`XML da nota ${nota.numero} já enviado`);
    if (ped.cancelado) return nada(`pedido ${ped.id} cancelado na loja: XML não enviado`);
    if (Number(ped.registro) && Number(ped.nota_avisada) < Number(nota.codigo)) return aguardar(`aguardando a nota ${nota.numero} ser informada à loja para enviar o XML`);
    const xml = await xmlDaNota(nota.codigo);
    if (!xml) return aguardar(`XML autorizado da NF-e ${nota.numero} ainda não gravado`);
    await http.chamar('PUT', `v1/pedidos/xmlnfe/${encodeURIComponent(ped.id)}`, { corpo: { xmlnfe: xml } });
    await marcarRetorno(ped, { RETORNO_XML_NOTA_ID: Number(nota.codigo) });
    return { ok: true, mensagem: `pedido ${ped.id}: XML da nota ${nota.numero} enviado` };
}

/** RASTREIO_TRANSPORTADORA: enviado ou, com a data de entrega, entregue. */
async function processarRastreio(conf, http, idRastreio) {
    const c = await rastreio(idRastreio);
    if (!c) return nada('rastreio excluído: nada a enviar');
    const nota = Number(c.nf) ? await notaFiscal(c.nf) : null;
    const ped = await pedidoDaLoja(Number(c.orcamento) || (nota && nota.pedido));
    if (!ped || !ped.ligado) return nada('o rastreio não é de pedido da Commerceplus: nada a enviar');
    if (!c.cod && c.entregue !== 'S') return nada('rastreio sem código: nada enviado (volta à fila quando o código for informado)');
    if (!ped.id) return definitivo(`o pedido ${ped.codigo} não tem o número do pedido na loja`);
    const visto = { RETORNO_RASTREIO_ID: Number(c.codigo), RETORNO_RASTREIO: c.cod.slice(0, 60) };
    if (ped.cancelado) { await marcarRetorno(ped, visto); return nada(`pedido ${ped.id} cancelado na loja: rastreio não enviado`); }
    if (Number(ped.registro) && !Number(ped.nota_avisada)) return aguardar(`aguardando a nota do pedido ${ped.id} ser informada à loja para enviar o rastreio`);
    const situacao = c.entregue === 'S' || ordem(ped.situacao_enviada) === ORDEM.entregue ? 'entregue' : 'enviado';
    const mesmo = Number(ped.rastreio_id) === Number(c.codigo) && texto(ped.rastreio) === visto.RETORNO_RASTREIO;
    if (mesmo && ordem(situacao) <= ordem(ped.situacao_enviada)) return nada(`pedido ${ped.id}: rastreio já informado`);
    await http.chamar('PUT', `v1/pedidos/${encodeURIComponent(ped.id)}`, { corpo: { situacao, codigorastreamento: c.cod } });
    await marcarRetorno(ped, { ...visto, RETORNO_STATUS: situacao });
    return { ok: true, mensagem: `pedido ${ped.id}: ${situacao}${c.cod ? ` com o rastreio ${c.cod}` : ''}` };
}

/** Varredura (rotina da fila): notas, XML e rastreios dos pedidos importados ainda não avisados. Devolve { notas, xmls, rastreios }. */
async function varrer(conf) {
    const r = { notas: 0, xmls: 0, rastreios: 0 };
    const e = { empresa: conf.empresaId };
    const naoCancelado = "IFNULL(p.STATUS_LOJA, '') NOT REGEXP 'cancel|reprov|recus|estorn|devolv'";
    const semPendencia = (objeto, campo) => `NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'COMMERCEPLUS' AND q.OBJETO = '${objeto}' AND q.ID_OBJETO = ${campo} AND q.EMPRESA_ID = p.EMPRESA_ID)`;
    const autorizada = "IFNULL(n.CANCELADA, 'N') <> 'S' AND n.SITUACAO_NFE = 'A'";
    const por = async (objeto, linhas) => { for (const l of linhas) await enfileirar({ objeto, idObjeto: l.id, empresa: conf.empresaId }); return linhas.length; };
    r.notas = await por('NOTA_FISCAL', await consultar(`SELECT n.CODIGO AS id FROM ${B('principal')}.pedido_commerceplus p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND n.CODIGO > IFNULL(p.RETORNO_NOTA_ID, 0) AND ${autorizada} AND ${naoCancelado}
           AND ${semPendencia('NOTA_FISCAL', 'n.CODIGO')} ORDER BY n.CODIGO LIMIT 200`, e));
    if (conf.enviarXml) {
        r.xmls = await por('XML_NOTA_FISCAL', await consultar(`SELECT n.CODIGO AS id FROM ${B('principal')}.pedido_commerceplus p JOIN ${B('principal')}.cad_nf n ON n.CODIGO = p.RETORNO_NOTA_ID
             WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND n.CODIGO > IFNULL(p.RETORNO_XML_NOTA_ID, 0) AND ${autorizada} AND ${naoCancelado}
               AND p.RETORNO_DATA >= DATE_SUB(NOW(), INTERVAL 7 DAY) AND ${semPendencia('XML_NOTA_FISCAL', 'n.CODIGO')} ORDER BY n.CODIGO LIMIT 200`, e));
    }
    r.rastreios = await por('RASTREIO_TRANSPORTADORA', await consultar(`SELECT DISTINCT c.CODIGO AS id FROM ${B('principal')}.pedido_commerceplus p
          JOIN ${B('principal')}.codigo_rastreamento c ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND IFNULL(p.RETORNO_NOTA_ID, 0) > 0
           AND (TRIM(IFNULL(c.COD_RASTREIO, '')) <> '' OR c.DATA_ENTREGA > '1900-01-01') AND ${naoCancelado}
           AND (c.CODIGO > IFNULL(p.RETORNO_RASTREIO_ID, 0)
             OR (c.CODIGO = p.RETORNO_RASTREIO_ID AND LEFT(TRIM(IFNULL(c.COD_RASTREIO, '')), 60) <> IFNULL(p.RETORNO_RASTREIO, ''))
             OR (c.CODIGO = p.RETORNO_RASTREIO_ID AND c.DATA_ENTREGA > '1900-01-01' AND IFNULL(p.RETORNO_STATUS, '') <> 'entregue'))
           AND ${semPendencia('RASTREIO_TRANSPORTADORA', 'c.CODIGO')} ORDER BY c.CODIGO LIMIT 200`, e));
    return r;
}

/** Pendência excluída pelo usuário: marca o pedido como avisado, para a varredura não a pôr de volta na fila. */
async function aoExcluir(linhas) {
    const COLUNAS = { NOTA_FISCAL: 'RETORNO_NOTA_ID', XML_NOTA_FISCAL: 'RETORNO_XML_NOTA_ID' };
    for (const l of linhas) {
        if (COLUNAS[l.objeto]) {
            const c = COLUNAS[l.objeto];
            await executar(`UPDATE ${B('principal')}.pedido_commerceplus p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
                SET p.${c} = GREATEST(IFNULL(p.${c}, 0), n.CODIGO) WHERE n.CODIGO = :id`, { id: Number(l.id_objeto) });
        } else if (l.objeto === 'RASTREIO_TRANSPORTADORA') {
            await executar(`UPDATE ${B('principal')}.pedido_commerceplus p JOIN ${B('principal')}.codigo_rastreamento c
                  ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
                SET p.RETORNO_RASTREIO_ID = c.CODIGO, p.RETORNO_RASTREIO = LEFT(TRIM(IFNULL(c.COD_RASTREIO, '')), 60),
                    p.RETORNO_STATUS = IF(c.DATA_ENTREGA > '1900-01-01', 'entregue', p.RETORNO_STATUS) WHERE c.CODIGO = :id`, { id: Number(l.id_objeto) });
        }
    }
}

module.exports = { processarNota, processarXml, processarRastreio, varrer, aoExcluir, enfileirar, pedidoDaLoja, PRIORIDADES };
