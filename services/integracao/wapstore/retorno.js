const { QueryTypes } = require('sequelize');

/*
 * Wapstore — nota, rastreio, entrega e postagem reversa de volta para a loja (decisão 14), todos por
 * PUT /orders/<número>/status. O número é pedido_wapstore.NUMERO (ou, nos pedidos importados pelo desktop e ainda não lidos
 * pela web, cad_orca.ID_INTERNA).
 *
 * Objetos da fila (pendencias_integracao, API WAPSTORE, formato e prioridades do desktop):
 *   NOTA_FISCAL (12)               ID_OBJETO = cad_nf.CODIGO, só com a NF-e autorizada (antes disso espera sem gastar
 *                                  tentativa): situação 6 (faturado) com chave, número, série e os endereços do PDF e do XML
 *   RASTREIO_TRANSPORTADORA (13)   ID_OBJETO = codigo_rastreamento.CODIGO: situação 7 (enviado) com o código; com a data da
 *                                  entrega, situação 4 (entregue)
 *   POSTAGEM_REVERSA (14)          ID_OBJETO = postagem_reversa_correios.ID: situação 7 com o e-ticket
 *
 * Endereço do PDF e do XML: rota pública da API da própria empresa (API_URL_PUBLICA + /cnpj/<cnpj> + /nfe/<chave>/pdf|xml).
 * O desktop usava um endereço IP fixo no fonte.
 *
 * Quem gera: o próprio desktop e a varredura da rotina da fila (varrer), que acha nos pedidos importados o que ainda não foi
 * avisado.
 */

const FATURADO = '6';
const ENVIADO = 7;
const ENTREGUE = 4;
const PRIORIDADES = { NOTA_FISCAL: 12, RASTREIO_TRANSPORTADORA: 13, POSTAGEM_REVERSA: 14 };
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const nada = (mensagem) => ({ ok: true, nada: true, mensagem });
const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });
const agora = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 19).replace('T', ' ');

/** Insere (ou renova, se já teve resultado) a pendência na fila, no formato do desktop. */
async function enfileirar({ objeto, idObjeto, empresa }) {
    await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES (:id, :objeto, 'WAPSTORE', NOW(), :empresa, :prioridade, '', 0, '')
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = IF(RESULTADO IS NULL OR RESULTADO = '', DATA_CADASTRO, VALUES(DATA_CADASTRO))`,
    { id: Number(idObjeto), objeto, empresa: Number(empresa), prioridade: PRIORIDADES[objeto] });
}

/** Pedido do SAX + vínculo com a loja. */
async function pedidoDaLoja(conf, codigo) {
    const [l] = await consultar(`SELECT o.CODIGO AS codigo, IFNULL(o.WAPSTORE, 'N') AS marcado, TRIM(IFNULL(o.ID_INTERNA, '')) AS id_interna, p.ID AS registro, p.NUMERO AS numero, p.SITUACAO AS situacao, p.STATUS_LOJA AS status_loja,
            p.RETORNO_NOTA_ID AS nota_avisada, p.RETORNO_RASTREIO_ID AS rastreio_id, p.RETORNO_RASTREIO AS rastreio, p.RETORNO_REVERSA_ID AS reversa_id, p.RETORNO_STATUS AS situacao_enviada
          FROM ${B('principal')}.cad_orca o LEFT JOIN ${B('principal')}.pedido_wapstore p ON p.PEDIDO_ID = o.CODIGO WHERE o.CODIGO = :codigo ORDER BY p.ID DESC LIMIT 1`, { codigo: Number(codigo) || 0 });
    if (!l) return null;
    const cancelado = l.situacao === 'C' || (!!conf.statusCancelado && Number(l.status_loja) === conf.statusCancelado);
    return { ...l, id: texto(l.numero) || texto(l.id_interna), ligado: Number(l.registro) > 0 || l.marcado === 'S', cancelado };
}

async function notaFiscal(codigo) {
    const [n] = await consultar(`SELECT n.CODIGO AS codigo, n.PEDIDO AS pedido, n.NUMERO_NF AS numero, TRIM(IFNULL(s.SERIE, n.SERIE)) AS serie, TRIM(IFNULL(n.CHAVE_NFE, '')) AS chave,
            IFNULL(n.SITUACAO_NFE, 'N') AS situacao_nfe, IFNULL(n.CANCELADA, 'N') AS cancelada
          FROM ${B('principal')}.cad_nf n LEFT JOIN ${B('principal')}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL WHERE n.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
    return n || null;
}

async function rastreio(codigo) {
    const data = (c) => `IF(${c} > '1900-01-01', DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s'), '')`;
    const [r] = await consultar(`SELECT CODIGO AS codigo, REPLACE(TRIM(IFNULL(COD_RASTREIO, '')), ' ', '') AS cod, COD_NF AS nf, COD_ORCAMENTO AS orcamento, ${data('DATA_COLETA')} AS coleta, ${data('DATA_ENTREGA')} AS entrega
          FROM ${B('principal')}.codigo_rastreamento WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return r || null;
}

async function marcarRetorno(ped, campos) {
    if (!Number(ped.registro)) return;
    await executar(`UPDATE ${B('principal')}.pedido_wapstore SET ${Object.keys(campos).map((k) => `${k} = :${k}`).join(', ')}, RETORNO_DATA = NOW() WHERE ID = :id`, { ...campos, id: Number(ped.registro) });
}

/** Endereço público da API desta empresa, ou ''. */
function basePublica() {
    const bancoEmpresa = require('../../../utils/banco_empresa');
    let url = '';
    try { url = bancoEmpresa.config('API_URL_PUBLICA') || ''; } catch (e) { url = process.env.API_URL_PUBLICA || ''; }
    url = texto(url).replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(url)) return '';
    let cnpj = '';
    try { cnpj = texto(bancoEmpresa.atual().cnpj).replace(/[^0-9A-Za-z]/g, ''); } catch (e) { cnpj = ''; }
    return `${url}${cnpj ? `/cnpj/${cnpj}` : ''}`;
}

/** Corpos (puros). */
const corpoNota = (nota, base, quando) => ({
    dataOcorrencia: quando, nfeChave: nota.chave, nfeNumero: String(nota.numero), nfeSerie: texto(nota.serie),
    ...(base ? { nfeUrl: `${base}/nfe/${nota.chave}/pdf`, nfeXml: `${base}/nfe/${nota.chave}/xml` } : {}), email: true, sms: true, status: FATURADO,
});
const corpoRastreio = (r, quando) => ({
    dataOcorrencia: r.coleta || quando, ...(r.cod ? { codigoRastreio: r.cod, linkRastreio: `https://www.linkcorreios.com.br/${encodeURIComponent(r.cod)}` } : {}), email: true, sms: true, status: ENVIADO,
});
const corpoEntrega = (r) => ({ dataOcorrencia: r.entrega, email: true, sms: true, status: ENTREGUE });
const corpoReversa = (ticket, quando) => ({ dataOcorrencia: quando, email: true, sms: true, codigoLogisticaReversa: ticket, status: ENVIADO });

const mudar = (http, ped, corpo) => http.chamar('PUT', `orders/${encodeURIComponent(ped.id)}/status`, { corpo });

async function processarNota(conf, http, idNota) {
    if (!conf.integrarNota) return nada('envio da nota desligado na integração');
    const nota = await notaFiscal(idNota);
    if (!nota) return nada('nota fiscal excluída: nada a enviar');
    const ped = await pedidoDaLoja(conf, nota.pedido);
    if (!ped || !ped.ligado) return nada('a nota não é de pedido da Wapstore: nada a enviar');
    if (nota.cancelada === 'S' || nota.situacao_nfe === 'C') return nada(`nota ${nota.numero} cancelada: nada enviado à loja`);
    if (nota.situacao_nfe !== 'A') return aguardar(`aguardando a autorização da NF-e ${nota.numero} para enviar a nota`);
    if (!ped.id) return definitivo(`o pedido ${ped.codigo} não tem o número do pedido na loja`);
    if (ped.cancelado) { await marcarRetorno(ped, { RETORNO_NOTA_ID: Number(nota.codigo) }); return nada(`pedido ${ped.id} cancelado na loja: nota não informada`); }
    const partes = [];
    if (Number(ped.nota_avisada) < Number(nota.codigo)) {
        if (!/^[0-9A-Z]{44}$/i.test(nota.chave)) return definitivo(`a NF-e ${nota.numero} não tem a chave de acesso (44 posições)`);
        const base = basePublica();
        await mudar(http, ped, corpoNota(nota, base, agora()));
        await marcarRetorno(ped, { RETORNO_NOTA_ID: Number(nota.codigo), ...(ped.situacao_enviada ? {} : { RETORNO_STATUS: 'nota' }) });
        partes.push(`nota ${nota.numero} informada${base ? '' : ' sem o endereço do PDF e do XML (falta API_URL_PUBLICA no servidor da API)'}`);
    }
    // "Marcar como enviado ao faturar": só se o rastreio ainda não fez isso
    if (conf.enviadoAoFaturar && !['enviado', 'entregue'].includes(ped.situacao_enviada)) {
        await mudar(http, ped, corpoRastreio({ cod: '', coleta: '' }, agora()));
        await marcarRetorno(ped, { RETORNO_STATUS: 'enviado' });
        partes.push('marcado como enviado');
    }
    return partes.length ? { ok: true, mensagem: `pedido ${ped.id}: ${partes.join(' e ')}` } : nada(`pedido ${ped.id}: nota ${nota.numero} já informada`);
}

async function processarRastreio(conf, http, idRastreio) {
    const c = await rastreio(idRastreio);
    if (!c) return nada('rastreio excluído: nada a enviar');
    const nota = Number(c.nf) ? await notaFiscal(c.nf) : null;
    const ped = await pedidoDaLoja(conf, Number(c.orcamento) || (nota && nota.pedido));
    if (!ped || !ped.ligado) return nada('o rastreio não é de pedido da Wapstore: nada a enviar');
    if (!ped.id) return definitivo(`o pedido ${ped.codigo} não tem o número do pedido na loja`);
    const visto = { RETORNO_RASTREIO_ID: Number(c.codigo), RETORNO_RASTREIO: c.cod.slice(0, 60) };
    if (ped.cancelado) { await marcarRetorno(ped, visto); return nada(`pedido ${ped.id} cancelado na loja: rastreio não enviado`); }
    const partes = [];
    const jaFoi = Number(ped.rastreio_id) === Number(c.codigo) && texto(ped.rastreio) === visto.RETORNO_RASTREIO;
    // O desktop cria um rastreio em branco para marcar o pedido como enviado
    if (!jaFoi && (c.cod || (conf.enviadoAoFaturar && !['enviado', 'entregue'].includes(ped.situacao_enviada)))) {
        await mudar(http, ped, corpoRastreio(c, agora()));
        await marcarRetorno(ped, { ...visto, RETORNO_STATUS: 'enviado' });
        partes.push(c.cod ? `rastreio ${c.cod} informado` : 'marcado como enviado');
    }
    if (c.entrega && ped.situacao_enviada !== 'entregue') {
        await mudar(http, ped, corpoEntrega(c));
        await marcarRetorno(ped, { ...visto, RETORNO_STATUS: 'entregue' });
        partes.push('marcado como entregue');
    }
    return partes.length ? { ok: true, mensagem: `pedido ${ped.id}: ${partes.join(' e ')}` } : nada(`pedido ${ped.id}: ${c.cod ? 'rastreio já informado' : 'rastreio sem código: nada enviado'}`);
}

async function processarReversa(conf, http, idReversa) {
    if (!conf.integrarReversa) return nada('envio da postagem reversa desligado na integração');
    const [r] = await consultar(`SELECT r.ID AS id, TRIM(IFNULL(r.E_TICKET, '')) AS ticket, n.PEDIDO AS pedido FROM ${B('principal')}.postagem_reversa_correios r LEFT JOIN ${B('principal')}.cad_nf n ON n.CODIGO = r.NOTA_FISCAL_ID WHERE r.ID = :id`, { id: Number(idReversa) || 0 });
    if (!r) return nada('postagem reversa excluída: nada a enviar');
    const ped = await pedidoDaLoja(conf, r.pedido);
    if (!ped || !ped.ligado) return nada('a postagem reversa não é de pedido da Wapstore: nada a enviar');
    if (!r.ticket) return aguardar('postagem reversa ainda sem o código dos Correios (e-ticket)');
    if (!ped.id) return definitivo(`o pedido ${ped.codigo} não tem o número do pedido na loja`);
    if (Number(ped.reversa_id) >= Number(r.id)) return nada(`pedido ${ped.id}: postagem reversa já informada`);
    await mudar(http, ped, corpoReversa(r.ticket, agora()));
    await marcarRetorno(ped, { RETORNO_REVERSA_ID: Number(r.id), RETORNO_STATUS: 'reversa' });
    return { ok: true, mensagem: `pedido ${ped.id}: postagem reversa ${r.ticket} informada` };
}

/** Varredura (rotina da fila): o que falta avisar dos pedidos importados. Devolve { notas, rastreios, reversas }. */
async function varrer(conf) {
    const r = { notas: 0, rastreios: 0, reversas: 0 };
    const e = { empresa: conf.empresaId, cancelado: String(conf.statusCancelado || '-') };
    const base = `p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND IFNULL(p.STATUS_LOJA, '') <> :cancelado`;
    const semPendencia = (objeto, campo) => `NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'WAPSTORE' AND q.OBJETO = '${objeto}' AND q.ID_OBJETO = ${campo} AND q.EMPRESA_ID = p.EMPRESA_ID)`;
    const por = async (objeto, linhas) => { for (const l of linhas) await enfileirar({ objeto, idObjeto: l.id, empresa: conf.empresaId }); return linhas.length; };
    if (conf.integrarNota) {
        r.notas = await por('NOTA_FISCAL', await consultar(`SELECT n.CODIGO AS id FROM ${B('principal')}.pedido_wapstore p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
             WHERE ${base} AND n.CODIGO > IFNULL(p.RETORNO_NOTA_ID, 0) AND IFNULL(n.CANCELADA, 'N') <> 'S' AND n.SITUACAO_NFE = 'A' AND ${semPendencia('NOTA_FISCAL', 'n.CODIGO')} ORDER BY n.CODIGO LIMIT 200`, e));
    }
    r.rastreios = await por('RASTREIO_TRANSPORTADORA', await consultar(`SELECT DISTINCT c.CODIGO AS id FROM ${B('principal')}.pedido_wapstore p
          JOIN ${B('principal')}.codigo_rastreamento c ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
         WHERE ${base} AND ((TRIM(IFNULL(c.COD_RASTREIO, '')) <> '' AND (c.CODIGO > IFNULL(p.RETORNO_RASTREIO_ID, 0) OR (c.CODIGO = p.RETORNO_RASTREIO_ID AND LEFT(REPLACE(TRIM(c.COD_RASTREIO), ' ', ''), 60) <> IFNULL(p.RETORNO_RASTREIO, ''))))
             OR (c.DATA_ENTREGA > '1900-01-01' AND IFNULL(p.RETORNO_STATUS, '') NOT IN ('entregue', 'reversa')))
           AND ${semPendencia('RASTREIO_TRANSPORTADORA', 'c.CODIGO')} ORDER BY c.CODIGO LIMIT 200`, e));
    if (conf.integrarReversa) {
        r.reversas = await por('POSTAGEM_REVERSA', await consultar(`SELECT r.ID AS id FROM ${B('principal')}.pedido_wapstore p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID
              JOIN ${B('principal')}.postagem_reversa_correios r ON r.NOTA_FISCAL_ID = n.CODIGO
             WHERE ${base} AND r.ID > IFNULL(p.RETORNO_REVERSA_ID, 0) AND TRIM(IFNULL(r.E_TICKET, '')) <> '' AND ${semPendencia('POSTAGEM_REVERSA', 'r.ID')} ORDER BY r.ID LIMIT 200`, e));
    }
    return r;
}

/** Pendência excluída pelo usuário: marca o pedido como avisado, para a varredura não a pôr de volta na fila. */
async function aoExcluir(linhas) {
    const T = `${B('principal')}.pedido_wapstore`;
    for (const l of linhas) {
        const id = Number(l.id_objeto);
        if (l.objeto === 'NOTA_FISCAL') {
            await executar(`UPDATE ${T} p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID SET p.RETORNO_NOTA_ID = GREATEST(IFNULL(p.RETORNO_NOTA_ID, 0), n.CODIGO) WHERE n.CODIGO = :id`, { id });
        } else if (l.objeto === 'RASTREIO_TRANSPORTADORA') {
            await executar(`UPDATE ${T} p JOIN ${B('principal')}.codigo_rastreamento c ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID)
                SET p.RETORNO_RASTREIO_ID = c.CODIGO, p.RETORNO_RASTREIO = LEFT(REPLACE(TRIM(IFNULL(c.COD_RASTREIO, '')), ' ', ''), 60), p.RETORNO_STATUS = IF(c.DATA_ENTREGA > '1900-01-01', 'entregue', p.RETORNO_STATUS) WHERE c.CODIGO = :id`, { id });
        } else if (l.objeto === 'POSTAGEM_REVERSA') {
            await executar(`UPDATE ${T} p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID JOIN ${B('principal')}.postagem_reversa_correios r ON r.NOTA_FISCAL_ID = n.CODIGO
                SET p.RETORNO_REVERSA_ID = GREATEST(IFNULL(p.RETORNO_REVERSA_ID, 0), r.ID) WHERE r.ID = :id`, { id });
        }
    }
}

module.exports = { processarNota, processarRastreio, processarReversa, varrer, aoExcluir, enfileirar, pedidoDaLoja, basePublica, corpoNota, corpoRastreio, corpoEntrega, corpoReversa, PRIORIDADES };
