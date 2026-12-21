const { QueryTypes } = require('sequelize');

/*
 * Xkey Marketplace (Plug4Market) — situação do pedido de volta para o marketplace (etapa 3), como o desktop
 * (uIntegracaoPlug4Market: integrarConfirmacaoPedido, integrarNotaFiscal, integrarRastreioNotaFiscal,
 * integrarRastreioNotaFiscalEntregue). Sempre pelo id do pedido na Plug4Market (cad_orca.PLUG4MARKET_ID).
 *
 * Objetos da fila (pendencias_integracao, API PLUG4MARKET, prioridades do desktop — InserePendenciaIntegracaoPlug4Market):
 *   STATUS_PEDIDO (10)        ID_OBJETO = cad_orca.CODIGO: POST /orders/{id}/confirm { orderIdStore: código do pedido no
 *                             SAX } — avisa que o pedido entrou no SAX (o marketplace marca integratedStore).
 *   NOTA_FISCAL (11)          ID_OBJETO = cad_nf.CODIGO: POST /orders/{id}/invoice { nfeSerialNumber, nfeNumber,
 *                             nfeAccessKey, xml, nfeDate }. SÓ NOTA AUTORIZADA (SITUACAO_NFE = 'A', decisão aprovada): a
 *                             nota ainda não autorizada espera sem gastar tentativa; a cancelada não vai. Nos canais com
 *                             etiqueta e com "imprimir/recuperar a etiqueta ao faturar", a web busca a etiqueta
 *                             (GET /orders/{id}/label) e grava em principal.etiqueta_nf_plug4market, onde o desktop lê
 *                             (o desktop deixou de buscá-la nas empresas processadas pela web). Etiqueta ainda não
 *                             disponível: a nota já enviada não vai de novo; a etiqueta é buscada de novo (sem gastar
 *                             tentativa da fila) até MAX_TENTATIVAS_ETIQUETA vezes.
 *   RASTREIO_TRANSPORTADORA (12) ID_OBJETO = codigo_rastreamento.CODIGO: POST /orders/{id}/shipment { trackingNumber,
 *                             shippingCarrier (nome fantasia da transportadora da nota), trackingUrl (site de rastreio da
 *                             transportadora) }.
 *   RASTREIO_TRANSPORTADORA_ENTREGUE (13) mesmo ID: POST /orders/{id}/delivered { deliveredAt } — só com a data de entrega
 *                             informada no rastreio (sem ela, espera sem gastar tentativa).
 *
 * Quem gera: o SAX desktop (faturamento, rastreio) para os pedidos dele e, para os pedidos importados pela web
 * (pedido_plug4market), a varredura da rodada (varrer), que acha o que ainda não foi avisado. O que já foi avisado (ou
 * excluído da fila pelo usuário) fica marcado em pedido_plug4market.RETORNO_* para não voltar à fila.
 */

const API = 'PLUG4MARKET';
const PRIORIDADES = {
    PRODUTO: 1, PRECO_PRODUTO: 2, ESTOQUE_PRODUTO: 3, FOTO_PRODUTO: 4, ANUNCIO_PRODUTO: 5, PADRONIZADO: 6, ESTOQUE_PADRONIZADO: 7,
    FOTO_PADRONIZADO: 8, ANUNCIO_PADRONIZADO: 9, STATUS_PEDIDO: 10, NOTA_FISCAL: 11, RASTREIO_TRANSPORTADORA: 12, RASTREIO_TRANSPORTADORA_ENTREGUE: 13,
};
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const valida = (d) => !!d && texto(d).slice(0, 10) > '1900-01-01';

/** Resultado que não gasta tentativa (espera algo mudar no SAX, ex.: NF-e ainda não autorizada). */
const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
/** Erro que não adianta repetir sozinho (precisa do usuário). */
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });

/** Insere (ou renova) a pendência na fila, no formato do desktop (VALOR '' e tabela 0). */
async function enfileirar({ objeto, idObjeto, empresa }, transaction = null) {
    await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES (:id, :objeto, '${API}', NOW(), :empresa, :prioridade, '', 0, '')
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = IF(RESULTADO IS NULL OR RESULTADO = '', DATA_CADASTRO, VALUES(DATA_CADASTRO))`,
    { id: Number(idObjeto), objeto, empresa: Number(empresa), prioridade: PRIORIDADES[objeto] || 1 }, transaction);
}

// ------------------------------------------------------------------------------------------------ leitura

/** Pedido do SAX + vínculo com o marketplace. */
async function pedidoDoMarketplace(codigo) {
    const [l] = await consultar(`SELECT o.CODIGO AS codigo, o.SITUACAO AS situacao, o.FILIAL AS filial, IFNULL(o.PLUG4MARKET, 'N') AS plug4market,
            TRIM(IFNULL(o.PLUG4MARKET_ID, '')) AS plug4market_id, IFNULL(o.CANAL_VENDA_PLUG4MARKET_ID, 0) AS canal, TRIM(o.ID_INTERNA) AS id_interna,
            p.ID AS registro, p.RETORNO_NOTA_ID AS nota_avisada
          FROM ${B('principal')}.cad_orca o
          LEFT JOIN ${B('principal')}.pedido_plug4market p ON p.PEDIDO_ID = o.CODIGO
         WHERE o.CODIGO = :codigo ORDER BY p.ID DESC LIMIT 1`, { codigo: Number(codigo) || 0 });
    if (!l) return null;
    return { ...l, numero: l.id_interna || l.plug4market_id };
}

async function notaFiscal(codigo) {
    // PEDIDO só vale em nota de venda (cliente): na de entrada é o pedido de compra, que pode ter o mesmo código
    const [n] = await consultar(`SELECT n.CODIGO AS codigo, IF(n.CLI_FOR = 'C', n.PEDIDO, 0) AS pedido, n.NUMERO_NF AS numero, TRIM(IFNULL(s.SERIE, n.SERIE)) AS serie, TRIM(n.CHAVE_NFE) AS chave,
            IFNULL(n.SITUACAO_NFE, 'N') AS situacao_nfe, IFNULL(n.CANCELADA, 'N') AS cancelada, n.TRANSPORTADORA AS transportadora, n.FILIAL AS filial,
            DATE_FORMAT(n.DATA_HORA_CONTINGENCIA, '%Y-%m-%dT%H:%i:%sZ') AS data_hora, DATE_FORMAT(n.DATA_EMISSAO, '%Y-%m-%d') AS emissao
          FROM ${B('principal')}.cad_nf n LEFT JOIN ${B('principal')}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL
         WHERE n.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
    return n || null;
}

async function xmlDaNota(codigo) {
    const [x] = await consultar(`SELECT XML_NFE AS xml FROM ${B('principal')}.xml_fatur WHERE FATUR = :f AND LENGTH(XML_NFE) > 0 ORDER BY CODIGO DESC LIMIT 1`, { f: Number(codigo) }).catch(() => []);
    if (!x || !x.xml) return '';
    return Buffer.isBuffer(x.xml) ? x.xml.toString('utf8') : String(x.xml);
}

async function transportadora(codigo) {
    if (!(Number(codigo) > 0)) return { nome: '', site: '' };
    const [f] = await consultar(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) AS nome, TRIM(IFNULL(SITE_RASTREIO, '')) AS site
        FROM ${B('publico')}.cad_forn WHERE CODIGO = :c`, { c: Number(codigo) });
    return f ? { nome: texto(f.nome), site: texto(f.site) } : { nome: '', site: '' };
}

async function rastreio(id) {
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(COD_RASTREIO) AS cod, COD_NF AS nf, COD_ORCAMENTO AS orcamento,
            DATE_FORMAT(DATA_ENTREGA, '%Y-%m-%dT%H:%i:%sZ') AS entrega FROM ${B('principal')}.codigo_rastreamento WHERE CODIGO = :c`, { c: Number(id) || 0 });
    return r || null;
}

async function marcarRetorno(registro, campos) {
    if (!Number(registro)) return;
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_plug4market SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id: Number(registro) });
}

const naoEhDoMarketplace = (ped) => !ped || ped.plug4market !== 'S' || !ped.plug4market_id;
const caminho = (ped, acao) => `orders/${encodeURIComponent(ped.plug4market_id)}/${acao}`;
const cancelado = (erro) => /cancelad/i.test(String(erro && erro.message));

// ------------------------------------------------------------------------------------------------ envios

/** STATUS_PEDIDO: confirma a importação do pedido no marketplace. */
async function processarConfirmacao(conf, http, codigo) {
    const ped = await pedidoDoMarketplace(codigo);
    if (naoEhDoMarketplace(ped)) return { ok: true, nada: true, mensagem: 'não é pedido do MaestriaTech Marketplace: nada a enviar' };
    try {
        await http.chamar('POST', caminho(ped, 'confirm'), { corpo: { orderIdStore: String(ped.codigo) } });
    } catch (erro) {
        if (erro.status === 404) return definitivo(`o pedido ${ped.numero} não existe mais no MaestriaTech Marketplace`);
        throw erro;
    }
    await marcarRetorno(ped.registro, { RETORNO_CONFIRMADO: new Date() });
    return { ok: true, mensagem: `pedido ${ped.numero}: importação confirmada no MaestriaTech Marketplace (pedido ${ped.codigo} no MaestriaTech)` };
}

// ------------------------------------------------------------------------------------------------ etiqueta

// Canais em que o marketplace gera a etiqueta de envio (TPedido.getImprimeEtiquetaPlug4Market do desktop): Amazon,
// Via Marketplace, Magazine Luiza, B2W, Mercado Livre, Shopee, Netshoes e Olist
const CANAIS_COM_ETIQUETA = [1, 2, 4, 6, 7, 26, 5, 36];
const MAX_TENTATIVAS_ETIQUETA = 8;
// Textos que o desktop procura no PDF (ou no corpo) para saber que a etiqueta veio com erro/ainda não disponível
const ETIQUETA_COM_ERRO = /Erro ao gerar|Ocorreu um erro|"statusCode"\s*:\s*(400|429)|Tente novamente em alguns minutos/i;

/** A etiqueta desta nota deve ser buscada? (canal com etiqueta + "imprimir" ou "recuperar a etiqueta ao faturar") */
function pedeEtiqueta(conf, ped) {
    const f = conf.flags || {};
    return CANAIS_COM_ETIQUETA.includes(Number(ped.canal)) && !!(f.recuperar_etiqueta_ao_faturar || f.imprimir_etiqueta_ao_faturar);
}

async function etiquetaGravada(nota) {
    const [e] = await consultar(`SELECT ID AS id FROM ${B('principal')}.etiqueta_nf_plug4market WHERE NOTA_FISCAL_ID = :nota ORDER BY ID DESC LIMIT 1`, { nota: Number(nota) });
    return e ? Number(e.id) : 0;
}

/**
 * Busca a etiqueta (GET /orders/{id}/label, PDF) e grava onde o desktop lê: principal.etiqueta_nf_plug4market
 * (NOTA_FISCAL_ID = cad_nf.CODIGO, ETIQUETA = o PDF inteiro, mediumblob) — a mesma linha que o getEtiqueta do desktop grava
 * e que o faturamento (EtiqFatur) e o rastreamento imprimem. Uma linha por nota (atualiza a existente). Etiqueta com erro
 * ou ainda não disponível não é gravada (o desktop apaga a linha nesse caso). Devolve { ok, mensagem }.
 */
async function buscarEtiqueta(http, ped, nota) {
    let r;
    try {
        r = await http.chamar('GET', caminho(ped, 'label'), { binario: true });
    } catch (erro) {
        return { ok: false, mensagem: `etiqueta ainda não disponível no marketplace (${erro.message})` };
    }
    const buffer = r && r.buffer ? r.buffer : Buffer.alloc(0);
    const conteudo = buffer.toString('latin1');
    if (!buffer.length || ETIQUETA_COM_ERRO.test(conteudo)) return { ok: false, mensagem: 'etiqueta ainda não disponível no marketplace' };
    const existente = await etiquetaGravada(nota.codigo);
    if (existente) await executar(`UPDATE ${B('principal')}.etiqueta_nf_plug4market SET ETIQUETA = :etiqueta WHERE ID = :id`, { etiqueta: buffer, id: existente });
    else await executar(`INSERT INTO ${B('principal')}.etiqueta_nf_plug4market (NOTA_FISCAL_ID, ETIQUETA) VALUES (:nota, :etiqueta)`, { nota: Number(nota.codigo), etiqueta: buffer });
    return { ok: true, mensagem: `etiqueta gravada (${Math.max(1, Math.round(buffer.length / 1024))} KB)` };
}

/**
 * NOTA_FISCAL: nota autorizada do pedido e, nos canais com etiqueta, a etiqueta de envio. p = a pendência (CONTEUDO_JSON
 * guarda nota_enviada para, numa nova tentativa só da etiqueta, não mandar a nota de novo).
 */
async function processarNota(conf, http, idNota, p = null) {
    const nota = await notaFiscal(idNota);
    if (!nota) return { ok: true, nada: true, mensagem: 'nota fiscal excluída: nada a enviar' };
    const ped = await pedidoDoMarketplace(nota.pedido);
    if (naoEhDoMarketplace(ped)) return { ok: true, nada: true, mensagem: 'a nota não é de pedido do MaestriaTech Marketplace: nada a enviar' };
    if (nota.cancelada === 'S' || nota.situacao_nfe === 'C') return { ok: true, nada: true, mensagem: `nota ${nota.numero} cancelada: nada enviado ao marketplace` };
    if (nota.situacao_nfe !== 'A') return aguardar(`aguardando a autorização da NF-e ${nota.numero} para avisar o marketplace`);
    if (!/^\d{44}$/.test(texto(nota.chave))) return definitivo(`a NF-e ${nota.numero} está autorizada mas sem a chave de acesso de 44 dígitos`);
    const anterior = p ? lerConteudo(p.conteudo) : {};
    const jaEnviada = !!anterior.nota_enviada && texto(anterior.cadastro) === texto(p && p.data_cadastro);
    let xml = '';
    if (!jaEnviada) {
        xml = await xmlDaNota(nota.codigo);
        const nfeDate = valida(nota.data_hora) ? nota.data_hora : (nota.emissao ? `${nota.emissao}T00:00:00Z` : null);
        try {
            await http.chamar('POST', caminho(ped, 'invoice'), {
                corpo: { nfeSerialNumber: texto(nota.serie), nfeNumber: Number(nota.numero) || texto(nota.numero), nfeAccessKey: texto(nota.chave), xml, nfeDate },
            });
        } catch (erro) {
            if (cancelado(erro)) {
                await marcarRetorno(ped.registro, { RETORNO_NOTA_ID: Math.max(Number(ped.nota_avisada) || 0, Number(nota.codigo)) });
                return definitivo(`o pedido ${ped.numero} está cancelado no MaestriaTech Marketplace: a nota ${nota.numero} não foi aceita`);
            }
            throw erro;
        }
        await marcarRetorno(ped.registro, { RETORNO_NOTA_ID: Math.max(Number(ped.nota_avisada) || 0, Number(nota.codigo)) });
    }
    const partes = [jaEnviada ? `nota ${nota.numero} já enviada` : `nota ${nota.numero} do pedido ${ped.numero} enviada ao MaestriaTech Marketplace${xml ? '' : ' (sem o XML, que não foi encontrado)'}`];
    if (pedeEtiqueta(conf, ped) && !(await etiquetaGravada(nota.codigo))) {
        const e = await buscarEtiqueta(http, ped, nota);
        if (!e.ok) {
            const tentativas = (Number(anterior.etiqueta_tentativas) || 0) + 1;
            if (tentativas >= MAX_TENTATIVAS_ETIQUETA) {
                return { ...definitivo(`${partes[0]}; ${e.mensagem} depois de ${tentativas} tentativas: busque a etiqueta no painel do marketplace e exclua esta pendência`), conteudo: { nota_enviada: true, etiqueta_tentativas: tentativas } };
            }
            return { ...aguardar(`${partes[0]}; ${e.mensagem}: nova tentativa em alguns minutos`), conteudo: { nota_enviada: true, etiqueta_tentativas: tentativas } };
        }
        partes.push(e.mensagem);
    }
    return { ok: true, mensagem: partes.join('; ') };
}

function lerConteudo(v) {
    try { const o = JSON.parse(texto(Buffer.isBuffer(v) ? v.toString('utf8') : v) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
}

async function pedidoDoRastreio(r) {
    const nota = Number(r.nf) ? await notaFiscal(r.nf) : null;
    const ped = await pedidoDoMarketplace((nota && nota.pedido) || Number(r.orcamento));
    return { nota, ped };
}

/** RASTREIO_TRANSPORTADORA: envio com o código de rastreio. */
async function processarRastreio(conf, http, id) {
    const r = await rastreio(id);
    if (!r) return { ok: true, nada: true, mensagem: 'rastreio excluído: nada a enviar' };
    const { nota, ped } = await pedidoDoRastreio(r);
    if (naoEhDoMarketplace(ped)) return { ok: true, nada: true, mensagem: 'o rastreio não é de pedido do MaestriaTech Marketplace: nada a enviar' };
    if (!r.cod) return { ok: true, nada: true, mensagem: 'rastreio sem código: nada enviado (volta à fila quando o código for informado)' };
    const t = await transportadora(nota && nota.transportadora);
    try {
        await http.chamar('POST', caminho(ped, 'shipment'), { corpo: { trackingNumber: r.cod, shippingCarrier: t.nome, trackingUrl: t.site } });
    } catch (erro) {
        if (erro.status === 400 && /faturad|INVOICED/i.test(erro.message)) return aguardar(`o pedido ${ped.numero} ainda não está faturado no MaestriaTech Marketplace: o rastreio vai depois da nota`);
        if (cancelado(erro)) return definitivo(`o pedido ${ped.numero} está cancelado no MaestriaTech Marketplace: rastreio não aceito`);
        throw erro;
    }
    await marcarRetorno(ped.registro, { RETORNO_RASTREIO_ID: r.codigo, RETORNO_RASTREIO: r.cod.slice(0, 60) });
    return { ok: true, mensagem: `pedido ${ped.numero}: rastreio ${r.cod}${t.nome ? ` (${t.nome})` : ''} enviado` };
}

/** RASTREIO_TRANSPORTADORA_ENTREGUE: pedido entregue (com a data de entrega do rastreio). */
async function processarEntregue(conf, http, id) {
    const r = await rastreio(id);
    if (!r) return { ok: true, nada: true, mensagem: 'rastreio excluído: nada a enviar' };
    const { ped } = await pedidoDoRastreio(r);
    if (naoEhDoMarketplace(ped)) return { ok: true, nada: true, mensagem: 'o rastreio não é de pedido do MaestriaTech Marketplace: nada a enviar' };
    if (!valida(r.entrega)) return aguardar('aguardando a data de entrega no rastreio para avisar o marketplace');
    try {
        await http.chamar('POST', caminho(ped, 'delivered'), { corpo: { deliveredAt: r.entrega } });
    } catch (erro) {
        if (erro.status === 400 && /enviado|SHIPPED/i.test(erro.message)) return aguardar(`o pedido ${ped.numero} ainda não está enviado no MaestriaTech Marketplace: a entrega vai depois do rastreio`);
        if (cancelado(erro)) return definitivo(`o pedido ${ped.numero} está cancelado no MaestriaTech Marketplace: entrega não aceita`);
        throw erro;
    }
    await marcarRetorno(ped.registro, { RETORNO_ENTREGUE: new Date() });
    return { ok: true, mensagem: `pedido ${ped.numero}: entrega em ${r.entrega.slice(8, 10)}/${r.entrega.slice(5, 7)}/${r.entrega.slice(0, 4)} enviada` };
}

// ------------------------------------------------------------------------------------------------ varredura

/**
 * Varredura (início de cada rodada da fila): nos pedidos importados pela web, a confirmação, as notas autorizadas, os
 * rastreios e as entregas ainda não avisados ao marketplace. Devolve { confirmacoes, notas, rastreios, entregas }.
 */
async function varrer(conf) {
    const r = { confirmacoes: 0, notas: 0, rastreios: 0, entregas: 0 };
    const e = { empresa: conf.empresaId };
    const naFila = (objeto, campo) => `NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = '${API}' AND q.OBJETO = '${objeto}' AND q.ID_OBJETO = ${campo} AND q.EMPRESA_ID = p.EMPRESA_ID)`;
    const confirmar = await consultar(`SELECT p.PEDIDO_ID AS id FROM ${B('principal')}.pedido_plug4market p
        WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND p.RETORNO_CONFIRMADO IS NULL AND ${naFila('STATUS_PEDIDO', 'p.PEDIDO_ID')} LIMIT 200`, e);
    for (const x of confirmar) { await enfileirar({ objeto: 'STATUS_PEDIDO', idObjeto: x.id, empresa: conf.empresaId }); r.confirmacoes += 1; }
    const notas = await consultar(`SELECT n.CODIGO AS id FROM ${B('principal')}.pedido_plug4market p
          JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID AND n.CLI_FOR = 'C'
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND n.CODIGO > IFNULL(p.RETORNO_NOTA_ID, 0)
           AND IFNULL(n.CANCELADA, 'N') <> 'S' AND n.SITUACAO_NFE = 'A' AND ${naFila('NOTA_FISCAL', 'n.CODIGO')}
         ORDER BY n.CODIGO LIMIT 200`, e);
    for (const x of notas) { await enfileirar({ objeto: 'NOTA_FISCAL', idObjeto: x.id, empresa: conf.empresaId }); r.notas += 1; }
    const rastreios = await consultar(`SELECT DISTINCT c.CODIGO AS id, IF(c.DATA_ENTREGA > '1900-01-01', 1, 0) AS entregue, IF(c.CODIGO = IFNULL(p.RETORNO_RASTREIO_ID, 0), 1, 0) AS avisado,
            IF(p.RETORNO_ENTREGUE IS NULL, 0, 1) AS entrega_avisada
          FROM ${B('principal')}.pedido_plug4market p
          JOIN ${B('principal')}.codigo_rastreamento c ON c.COD_ORCAMENTO = p.PEDIDO_ID
            OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID AND n.CLI_FOR = 'C')
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND p.PEDIDO_ID > 0 AND TRIM(c.COD_RASTREIO) <> ''
           AND (c.CODIGO > IFNULL(p.RETORNO_RASTREIO_ID, 0) OR (c.CODIGO = p.RETORNO_RASTREIO_ID AND (TRIM(c.COD_RASTREIO) <> IFNULL(p.RETORNO_RASTREIO, '')
                OR (c.DATA_ENTREGA > '1900-01-01' AND p.RETORNO_ENTREGUE IS NULL))))
         ORDER BY c.CODIGO LIMIT 200`, e);
    for (const x of rastreios) {
        const [ja] = await consultar(`SELECT RETORNO_RASTREIO AS r FROM ${B('principal')}.pedido_plug4market WHERE EMPRESA_ID = :empresa AND RETORNO_RASTREIO_ID = :id LIMIT 1`, { ...e, id: x.id });
        const [c] = await consultar(`SELECT TRIM(COD_RASTREIO) AS cod FROM ${B('principal')}.codigo_rastreamento WHERE CODIGO = :id`, { id: x.id });
        if (!(Number(x.avisado) && ja && c && texto(ja.r) === texto(c.cod))) { await enfileirar({ objeto: 'RASTREIO_TRANSPORTADORA', idObjeto: x.id, empresa: conf.empresaId }); r.rastreios += 1; }
        if (Number(x.entregue) && !Number(x.entrega_avisada)) { await enfileirar({ objeto: 'RASTREIO_TRANSPORTADORA_ENTREGUE', idObjeto: x.id, empresa: conf.empresaId }); r.entregas += 1; }
    }
    return r;
}

/** Pendência de retorno excluída pelo usuário: marca o pedido como avisado, para a varredura não pôr de volta na fila. */
async function aoExcluir(linhas) {
    for (const l of linhas) {
        try {
            if (l.objeto === 'NOTA_FISCAL') {
                await executar(`UPDATE ${B('principal')}.pedido_plug4market p JOIN ${B('principal')}.cad_nf n ON n.PEDIDO = p.PEDIDO_ID AND n.CLI_FOR = 'C'
                    SET p.RETORNO_NOTA_ID = GREATEST(IFNULL(p.RETORNO_NOTA_ID, 0), n.CODIGO) WHERE n.CODIGO = :id`, { id: l.id_objeto });
            } else if (l.objeto === 'RASTREIO_TRANSPORTADORA') {
                await executar(`UPDATE ${B('principal')}.pedido_plug4market p JOIN ${B('principal')}.codigo_rastreamento c
                      ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID AND n.CLI_FOR = 'C')
                    SET p.RETORNO_RASTREIO_ID = c.CODIGO, p.RETORNO_RASTREIO = LEFT(TRIM(c.COD_RASTREIO), 60) WHERE c.CODIGO = :id`, { id: l.id_objeto });
            } else if (l.objeto === 'RASTREIO_TRANSPORTADORA_ENTREGUE') {
                await executar(`UPDATE ${B('principal')}.pedido_plug4market p JOIN ${B('principal')}.codigo_rastreamento c
                      ON c.COD_ORCAMENTO = p.PEDIDO_ID OR c.COD_NF IN (SELECT n.CODIGO FROM ${B('principal')}.cad_nf n WHERE n.PEDIDO = p.PEDIDO_ID AND n.CLI_FOR = 'C')
                    SET p.RETORNO_ENTREGUE = NOW() WHERE c.CODIGO = :id AND p.RETORNO_ENTREGUE IS NULL`, { id: l.id_objeto });
            } else if (l.objeto === 'STATUS_PEDIDO') {
                await executar(`UPDATE ${B('principal')}.pedido_plug4market SET RETORNO_CONFIRMADO = NOW() WHERE PEDIDO_ID = :id AND RETORNO_CONFIRMADO IS NULL`, { id: l.id_objeto });
            }
        } catch (erro) {
            console.error('[plug4market] marcar retorno excluído:', erro.message);
        }
    }
}

module.exports = {
    API, PRIORIDADES, CANAIS_COM_ETIQUETA, MAX_TENTATIVAS_ETIQUETA, pedeEtiqueta, buscarEtiqueta, enfileirar, pedidoDoMarketplace, processarConfirmacao, processarNota, processarRastreio, processarEntregue, varrer, aoExcluir,
    aguardar, definitivo,
};
