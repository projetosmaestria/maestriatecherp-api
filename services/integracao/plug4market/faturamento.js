const { QueryTypes } = require('sequelize');

/*
 * Xkey Marketplace (Plug4Market) — faturamento automático dos pedidos importados pela web (etapa 5, 19/12/2026; decisões em
 * docs/xkey_marketplace/README.md, "Etapa 5"). Como o desktop (uIntegracaoPlug4Market, depois de salvar o pedido): procura a
 * linha do "Faturamento por canal" (faturamento_pedido_plug4market, TFaturamentoPedidoPlug4Market.CreateCanalVenda) pelo canal
 * do pedido, pelo fulfillment (pedido OrderType 1 com "Importar pedidos fulfillment faturados") e, nas linhas com "Buscar a
 * empresa pelo CNPJ do emitente", pela empresa do CNPJ emitente do XML que o marketplace mandou. Achou:
 *   - separação completa (SIT_SEPAR 'I' e QTDE_SEPARADA = quantidade, como o desktop) e a empresa da linha no pedido;
 *   - fatura pelo serviço único do SAX Web (services/vendas/faturar_pedido, modo integração: aceita o fulfillment, sem bloqueio
 *     de venda, como usuário do sistema), com a transação, a série e o plano da linha e o número da nota do marketplace;
 *   - FATURAR_RECEBER: a nota recebe a chave, o protocolo, o ambiente e a data de emissão do XML do marketplace, fica
 *     autorizada e o XML vai para xml_fatur (o desktop consultava a SEFAZ com o certificado); sem o XML, só a chave e um aviso;
 *   - FATURAR_TRANSMITIR: transmite pelo mesmo caminho do Gerenciador de faturamentos (SysNF quando a empresa usa; senão o
 *     serviço do desktop).
 * Falha não desfaz o pedido importado (decisão 8): vira aviso em principal.aviso_pedido_fulfillment ou
 * aviso_nota_fiscal_fulfillment (os mesmos do desktop), pendência na linha de pedido_plug4market e, com "Avisar o faturamento
 * fulfillment", notificação no sino de quem tem a 433.75. "Reprocessar" tenta o faturamento de novo.
 * A nota que veio do marketplace (pedido já faturado lá) não volta para ele: RETORNO_NOTA_ID marca a nota como avisada.
 */

const API = 'PLUG4MARKET';
const STATUS_FATURADOS = ['INVOICED', 'SHIPPED', 'COMPLETED'];
const FULFILLMENT_DO_CANAL = { 4: 'MAGALU_FULFILLMENT', 6: 'B2W_FULFILLMENT', 7: 'MERCADOLIVRE_FULFILLMENT' };
const PERMISSAO_AVISO = '433.75';

const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').replace(/\u0000/g, '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB PLUG4MARKET' };
/** XML só com ASCII (letras acentuadas viram &#225;), como o desktop e o SysNF guardam em xml_fatur. */
const xmlAscii = (x) => [...String(x ?? '')].map((c) => (c.codePointAt(0) < 128 ? c : `&#${c.codePointAt(0)};`)).join('');

const faturadoNoMarketplace = (status) => STATUS_FATURADOS.includes(texto(status).toUpperCase());
const tipoPedido = (pedido) => n(pedido && (pedido.OrderType ?? pedido.orderType));
/** Pedido fulfillment para o faturamento (a linha com FULFILLMENT = 'S'): OrderType 1 com "Importar pedidos fulfillment faturados". */
const ehFulfillment = (conf, pedido) => !!(conf.flags.sincronizar_fulfillment && tipoPedido(pedido) === 1);

/** Valor de uma tag do XML, opcionalmente dentro de um grupo (ex.: emit/CNPJ). */
function tag(xml, nome, grupo = null) {
    let base = String(xml || '');
    if (grupo) {
        const g = base.match(new RegExp(`<(?:\\w+:)?${grupo}[\\s>][\\s\\S]*?</(?:\\w+:)?${grupo}>`));
        if (!g) return '';
        base = g[0];
    }
    const m = base.match(new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${nome}>`));
    return m ? texto(m[1]) : '';
}

/**
 * Data ISO → { data: 'AAAA-MM-DD', hora: 'HH:MM:SS' }: com fuso escrito (-03:00), a hora como está (a da nota); em UTC
 * (terminada em Z, como o nfeDate da Plug4Market), convertida para o horário de Brasília.
 */
function dataHora(v) {
    const t = texto(v);
    const m = t.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)/);
    if (!m) return null;
    if (/Z$/i.test(t)) {
        const d = new Date(t);
        if (Number.isNaN(d.getTime())) return null;
        const local = new Date(d.getTime() - 3 * 3600000).toISOString();
        return { data: local.slice(0, 10), hora: local.slice(11, 19) };
    }
    return { data: m[1], hora: m[2].length === 5 ? `${m[2]}:00` : m[2] };
}

/**
 * Nota que o marketplace emitiu (invoices[0]): chave, número, data, XML e o que o XML traz (CNPJ emitente, protocolo, ambiente).
 * null quando o pedido não tem nota.
 */
function notaDoMarketplace(pedido) {
    const lista = Array.isArray(pedido && pedido.invoices) ? pedido.invoices : [];
    const i = lista[0];
    if (!i || typeof i !== 'object') return null;
    const xml = texto(i.xml);
    const idInf = (xml.match(/Id="NFe(\d{44})"/) || [])[1] || '';
    const chave = so(i.nfeAccessKey).length === 44 ? so(i.nfeAccessKey) : (so(tag(xml, 'chNFe')).length === 44 ? so(tag(xml, 'chNFe')) : idInf);
    const numero = n(so(i.nfeNumber)) || n(tag(xml, 'nNF', 'ide'));
    const emissao = dataHora(tag(xml, 'dhEmi', 'ide')) || dataHora(i.nfeDate);
    return {
        chave, numero, emissao, xml,
        serie: texto(i.nfeSerialNumber) || tag(xml, 'serie', 'ide'),
        cnpjEmitente: so(tag(xml, 'CNPJ', 'emit')),
        protocolo: so(tag(xml, 'nProt', 'infProt')),
        ambiente: n(tag(xml, 'tpAmb', 'infProt')) || n(tag(xml, 'tpAmb', 'ide')) || 0,
    };
}

/** Empresa (principal.empresas.FILIAL) do CNPJ, sem diferenciar a formatação. 0 quando não acha. */
async function empresaDoCnpj(cnpj) {
    if (so(cnpj).length !== 14) return 0;
    const [e] = await consultar(`SELECT FILIAL AS filial FROM ${B('principal')}.empresas
        WHERE REPLACE(REPLACE(REPLACE(REPLACE(IFNULL(CNPJ, ''), '.', ''), '/', ''), '-', ''), ' ', '') = :cnpj ORDER BY FILIAL LIMIT 1`, { cnpj: so(cnpj) });
    return e ? n(e.filial) : 0;
}

/**
 * Linha do "Faturamento por canal" do pedido (como o desktop): canal do marketplace, fulfillment S/N e, nas linhas com
 * "Buscar a empresa pelo CNPJ do emitente", só a da empresa emitente. Com mais de uma, a da empresa do CNPJ e depois a da
 * empresa do pedido (o desktop pegava a primeira).
 */
async function regraDoCanal(conf, { canal, fulfillment, empresaEmitente = 0, filialPedido = 0 }) {
    if (!conf.id || !n(canal)) return null;
    const buscar = await require('./configuracao').temBuscarCnpj();
    const colBuscar = buscar ? "IF(f.BUSCAR_CNPJ_EMPRESA = 'S', 'S', 'N')" : "'N'";
    const [r] = await consultar(`SELECT f.ID AS id, f.EMPRESA_ID AS empresa, f.TRANSACAO_ID AS transacao, f.SERIE_ID AS serie,
            NULLIF(f.PLANO_FINANCEIRO_ID, 0) AS plano, f.FATURAR_PEDIDOS AS faturar, ${colBuscar} AS buscar_cnpj, TRIM(c.DESCRICAO) AS canal_nome
          FROM ${B('principal')}.faturamento_pedido_plug4market f
          JOIN ${B('principal')}.canais_vendas_plug4market c ON c.ID = f.CANAL_VENDA_ID
         WHERE f.INTEGRACAO_PLUG4MARKET_ID = :integracao AND c.CANAL_VENDA_ID = :canal AND f.FULFILLMENT = :fulfillment
           AND ((${colBuscar} = 'S' AND f.EMPRESA_ID = :emitente) OR ${colBuscar} <> 'S')
         ORDER BY (${colBuscar} = 'S') DESC, (f.EMPRESA_ID = :filial) DESC, f.ID LIMIT 1`,
    { integracao: conf.id, canal: n(canal), fulfillment: fulfillment ? 'S' : 'N', emitente: n(empresaEmitente), filial: n(filialPedido) });
    if (!r) return null;
    return { id: n(r.id), empresa: n(r.empresa), transacao: n(r.transacao), serie: n(r.serie), plano: n(r.plano), faturar: texto(r.faturar) || 'FATURAR', buscarCnpj: r.buscar_cnpj === 'S', canalNome: texto(r.canal_nome) };
}

/** O canal tem linha no "Faturamento por canal" que só vale para a empresa do CNPJ emitente? */
async function linhaSoDoEmitente(conf, { canal, fulfillment }) {
    if (!conf.id || !n(canal) || !(await require('./configuracao').temBuscarCnpj())) return false;
    const [r] = await consultar(`SELECT 1 AS x FROM ${B('principal')}.faturamento_pedido_plug4market f
          JOIN ${B('principal')}.canais_vendas_plug4market c ON c.ID = f.CANAL_VENDA_ID
         WHERE f.INTEGRACAO_PLUG4MARKET_ID = :integracao AND c.CANAL_VENDA_ID = :canal AND f.FULFILLMENT = :fulfillment
           AND f.BUSCAR_CNPJ_EMPRESA = 'S' LIMIT 1`, { integracao: conf.id, canal: n(canal), fulfillment: fulfillment ? 'S' : 'N' });
    return !!r;
}

// ------------------------------------------------------------------------------------------------- avisos

/** Quem recebe o aviso no sino: supervisores e quem tem a 433.75 com a empresa liberada (como os avisos do DF-e). */
async function destinatarios(empresa) {
    const linhas = await consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${B('publico')}.cad_vend v
        WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
          AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${B('principal')}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = :perm)
            AND EXISTS (SELECT 1 FROM ${B('principal')}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`,
    { perm: PERMISSAO_AVISO, empresa: n(empresa) });
    return linhas.map((l) => n(l.usuario)).filter(Boolean);
}

/**
 * Aviso de falha no faturamento (decisão 7): na tabela de avisos do desktop (do pedido ou da nota) e, com "Avisar o
 * faturamento fulfillment", no sino. Nunca lança: aviso que não grava vai só para o console.
 */
async function avisar(conf, { pedido = 0, nota = 0, numero = '', mensagem, req = null, criar = null }) {
    const usuario = n(req && req.userId) || null;
    const msg = texto(mensagem).slice(0, 60000);
    try {
        if (nota) {
            await executar(`INSERT INTO ${B('principal')}.aviso_nota_fiscal_fulfillment (DATA, NOTA_FISCAL_ID, USUARIO_ID, API, MENSAGEM, CONCLUIDO)
                VALUES (NOW(), :nota, :usuario, '${API}', :msg, 'N')`, { nota: n(nota), usuario, msg });
        } else if (pedido) {
            await executar(`INSERT INTO ${B('principal')}.aviso_pedido_fulfillment (DATA, PEDIDO_ID, USUARIO_ID, API, MENSAGEM, CONCLUIDO)
                VALUES (NOW(), :pedido, :usuario, '${API}', :msg, 'N')`, { pedido: n(pedido), usuario, msg });
        }
    } catch (e) { console.error('[plug4market] aviso do faturamento não gravado:', e.message); }
    if (!conf.flags.aviso_faturamento_fulfillment) return;
    try {
        const notificacao = criar ? { criar } : require('../../../utils/notificacao');
        for (const u of await destinatarios(conf.empresaId)) {
            await notificacao.criar(u, {
                tipo: 'PLUG4MARKET_FATURAMENTO', titulo: `MaestriaTech Marketplace: faturamento do pedido ${numero || pedido} não concluído`,
                mensagem: `${msg}\n\nConfira em Integrações > MaestriaTech Marketplace > Pedidos (com pendência) e use "Reprocessar" depois de corrigir.`,
                link: `param/integracoes/xkey-marketplace/pedidos?empresa=${n(conf.empresaId)}&pendencia=1`,
                registroTabela: nota ? 'cad_nf' : 'cad_orca', registroId: String(nota || pedido),
            });
        }
    } catch (e) { console.error('[plug4market] aviso do faturamento no sino:', e.message); }
}

// ------------------------------------------------------------------------------------------------- faturamento

/** Separação completa e a empresa da linha no pedido, antes de faturar (o desktop marcava a separação igual). */
async function prepararPedido(codigo, empresa) {
    await db().transaction(async (t) => {
        await executar(`UPDATE ${B('principal')}.pro_orca SET QTDE_SEPARADA = GREATEST(0, QUANTIDADE - IFNULL(QTDE_MOV, 0))
            WHERE ORCAMENTO = :codigo AND IFNULL(APROVADO, 'A') <> 'R'`, { codigo }, t);
        await executar(`UPDATE ${B('principal')}.cad_orca SET SIT_SEPAR = 'I'${empresa ? ', FILIAL = :empresa' : ''} WHERE CODIGO = :codigo`, { codigo, empresa }, t);
    });
}

/** Grava os dados da nota do marketplace no faturamento (FATURAR_RECEBER). Devolve a lista de avisos. */
async function receberNota(notaId, nf) {
    const avisos = [];
    // Colunas que o SysNF e o faturamento já gravam em cad_nf (todas as bases têm)
    const valores = {};
    if (nf.chave) Object.assign(valores, { CHAVE_NFE: nf.chave, SITUACAO_NFE: 'A', EMISSAO_NFE: 1, ULT_MOTIVO_NFE: 'Nota emitida pelo marketplace (MaestriaTech Marketplace)' });
    if (nf.protocolo) valores.PROTOCOLO_NFE = n(nf.protocolo);
    if (nf.ambiente) valores.AMBIENTE_NFE = nf.ambiente;
    if (nf.emissao) Object.assign(valores, { DATA_EMISSAO: nf.emissao.data, DATA_SAIDA_ENTRADA: nf.emissao.data, HORA_SAIDA_ENTRADA: nf.emissao.hora });
    await db().transaction(async (t) => {
        const sets = Object.keys(valores);
        if (sets.length) await executar(`UPDATE ${B('principal')}.cad_nf SET ${sets.map((k) => `${k} = :${k}`).join(', ')} WHERE CODIGO = :__nota`, { ...valores, __nota: n(notaId) }, t);
        if (/<NFe|<nfeProc/.test(nf.xml)) {
            const [x] = await consultar(`SELECT CODIGO FROM ${B('principal')}.xml_fatur WHERE FATUR = :f ORDER BY CODIGO DESC LIMIT 1`, { f: n(notaId) }, t);
            if (x) await executar(`UPDATE ${B('principal')}.xml_fatur SET XML_NFE = :xml WHERE CODIGO = :c`, { xml: xmlAscii(nf.xml), c: n(x.CODIGO) }, t);
            else await executar(`INSERT INTO ${B('principal')}.xml_fatur (FATUR, XML_NFE) VALUES (:f, :xml)`, { f: n(notaId), xml: xmlAscii(nf.xml) }, t);
        }
    });
    if (!nf.chave) avisos.push('O marketplace não informou a chave de acesso da nota: grave a chave e o XML da nota pelo MaestriaTech desktop (Recuperar XML) ou informe-os no faturamento');
    else if (!/<NFe|<nfeProc/.test(nf.xml)) avisos.push(`XML pendente: o marketplace informou a chave ${nf.chave}, mas não mandou o XML da nota; recupere o XML pelo MaestriaTech desktop`);
    return avisos;
}

/** Transmite a nota pelo mesmo caminho do Gerenciador de faturamentos (FATURAR_TRANSMITIR). Lança com a mensagem da falha. */
async function transmitirNota(notaId, req) {
    const roteador = require('../../fiscal/sysnf/roteador');
    const doc = await roteador.documento(n(notaId));
    if (doc && doc.usa_sysnf) {
        const sysnf = require('../../fiscal/sysnf');
        const r = await sysnf[doc.tipo].emitir(n(notaId));
        await require('../../../utils/auditoria').registrar(reqSistema(req), {
            tabela: 'cad_nf', entidade: `${doc.nome} (SysNF)`, registroId: n(notaId), acao: 'A',
            antes: { situacao: 'não emitida' }, depois: { situacao: 'autorizada', numero: r.numero, chave_acesso: r.chave_acesso, protocolo: r.protocolo },
            rotulos: { situacao: 'Situação', numero: 'Número', chave_acesso: 'Chave de acesso', protocolo: 'Protocolo' },
            descricao: `${doc.nome} ${r.numero} emitida pelo SysNF no faturamento automático do MaestriaTech Marketplace (faturamento ${notaId})`,
        }).catch(() => {});
        return r;
    }
    const helper = require('../../../utils/helper.util');
    const r = await require('../../financeiro/faturamento').transmitir({ nota_fiscal_id: helper.verificarCodificarPk(n(notaId)), xml: false, pdf: false, email: false });
    if (!r) throw new Error('o serviço de transmissão do MaestriaTech desktop não respondeu');
    if (r.erro) throw new Error(texto(r.mensagem) || 'transmissão recusada pelo serviço do MaestriaTech desktop');
    return r;
}

/**
 * Fatura o pedido importado pela linha do "Faturamento por canal". ctx: { req, nota (notaDoMarketplace), fulfillment,
 * empresaEmitente, numero (do marketplace), faturar (injeção nos testes) }.
 * Devolve { resultado: 'faturado' | 'sem_regra' | 'erro', nota, numero, pendencias: [] }.
 */
async function faturarPedido(conf, codigo, ctx = {}) {
    const [p] = await consultar(`SELECT CODIGO AS codigo, SITUACAO AS situacao, FILIAL AS filial, CANAL_VENDA_PLUG4MARKET_ID AS canal
        FROM ${B('principal')}.cad_orca WHERE CODIGO = :codigo`, { codigo: n(codigo) });
    if (!p) return { resultado: 'erro', pendencias: [`Pedido ${codigo} não encontrado no MaestriaTech`] };
    const regra = await regraDoCanal(conf, { canal: p.canal, fulfillment: !!ctx.fulfillment, empresaEmitente: ctx.empresaEmitente, filialPedido: p.filial });
    if (!regra) {
        // Linha do canal que existe, mas vale só para a empresa do CNPJ emitente (BUSCAR_CNPJ_EMPRESA): o aviso diz o motivo
        const soEmitente = await linhaSoDoEmitente(conf, { canal: p.canal, fulfillment: !!ctx.fulfillment });
        return { resultado: 'sem_regra', motivo: soEmitente ? 'cnpj' : 'sem_linha', pendencias: [] };
    }
    if (!['AI', 'AP', 'FP'].includes(texto(p.situacao))) return { resultado: 'sem_regra', motivo: 'situacao', pendencias: [] };
    const req = reqSistema(ctx.req);
    const nf = ctx.nota || null;
    const pendencias = [];
    let r;
    try {
        await prepararPedido(n(codigo), regra.empresa && regra.empresa !== n(p.filial) ? regra.empresa : 0);
        const faturar = ctx.faturar || require('../../vendas/faturar_pedido').faturar;
        r = await faturar([n(codigo)], {
            transacao: regra.transacao, serie: regra.serie, plano: regra.plano || undefined, atualizar_situacao: true,
            // Só "faturar e receber" grava a nota do marketplace com o número dela; "somente faturar" e "transmitir" usam o número
            // da própria série (a nota do SAX, se transmitida depois, não pode repetir o número da nota do marketplace)
            ...(nf && nf.numero && regra.faturar === 'FATURAR_RECEBER' ? { numero_nf_externo: nf.numero } : {}),
        }, { req, integracao: true });
    } catch (erro) {
        const lista = Array.isArray(erro.erros) && erro.erros.length ? erro.erros : [erro.message];
        const mensagem = `Faturamento não feito (Faturamento por canal${regra.canalNome ? ` ${regra.canalNome}` : ''}, transação ${regra.transacao}, série ${regra.serie}): ${lista.join(' ')}`;
        await avisar(conf, { pedido: n(codigo), numero: ctx.numero, mensagem, req: ctx.req, criar: ctx.criarNotificacao });
        return { resultado: 'erro', pendencias: [mensagem] };
    }
    pendencias.push(...(r.avisos || []).filter((a) => /impost|parcela|total/i.test(a)).slice(0, 2));
    // Nota que o marketplace emitiu não volta para ele (a varredura do retorno pula a nota já marcada)
    if (nf) await executar(`UPDATE ${B('principal')}.pedido_plug4market SET RETORNO_NOTA_ID = GREATEST(IFNULL(RETORNO_NOTA_ID, 0), :nota)
        WHERE PEDIDO_ID = :pedido`, { nota: n(r.nota), pedido: n(codigo) }).catch(() => {});
    const descricaoNota = `${texto(r.serie && r.serie.nome)}-${r.numero}`;
    try {
        if (regra.faturar === 'FATURAR_RECEBER') {
            if (!nf) pendencias.push('O marketplace não mandou a nota deste pedido: grave a chave e o XML da nota pelo MaestriaTech desktop');
            else pendencias.push(...await receberNota(r.nota, nf));
        } else if (regra.faturar === 'FATURAR_TRANSMITIR') {
            await transmitirNota(r.nota, ctx.req);
        }
    } catch (erro) {
        const acao = regra.faturar === 'FATURAR_TRANSMITIR' ? 'transmitir' : 'gravar os dados da nota do marketplace';
        pendencias.push(`Não foi possível ${acao} na nota ${descricaoNota}: ${erro.message}`);
    }
    for (const msg of pendencias.filter((x) => /^(Não foi possível|XML pendente|O marketplace)/.test(x))) {
        await avisar(conf, { nota: n(r.nota), numero: ctx.numero, mensagem: msg, req: ctx.req, criar: ctx.criarNotificacao });
    }
    const falhou = pendencias.some((x) => /^Não foi possível/.test(x));
    const quem = falhou ? 'faturado' : ({ FATURAR_RECEBER: nf ? 'faturado com a nota do marketplace' : 'faturado', FATURAR_TRANSMITIR: 'faturado e transmitido' }[regra.faturar] || 'faturado');
    await require('../../../utils/auditoria').logDesktop(req, '5', `PEDIDO ${codigo} ${regra.faturar === 'FATURAR' ? '' : 'FULFILLMENT '}FATURADO PELA INTEGRACAO MaestriaTech Marketplace (MaestriaTech). NOTA ${descricaoNota}`).catch(() => {});
    return { resultado: 'faturado', nota: n(r.nota), numero: r.numero, descricao: `${quem} na nota ${descricaoNota}`, pendencias };
}

module.exports = {
    STATUS_FATURADOS, FULFILLMENT_DO_CANAL, PERMISSAO_AVISO,
    faturadoNoMarketplace, tipoPedido, ehFulfillment, tag, dataHora, notaDoMarketplace, empresaDoCnpj, regraDoCanal, linhaSoDoEmitente, destinatarios, avisar,
    prepararPedido, receberNota, transmitirNota, faturarPedido,
};
