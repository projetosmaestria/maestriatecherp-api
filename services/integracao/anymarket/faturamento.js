const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');

/*
 * AnyMarket — faturamento automático do pedido Full (etapa 3, 21/12/2026; decisões em docs/integracao_anymarket/decisoes.md,
 * "Etapa 3"). Como o desktop (uIntegracaoAnyMarket.pas, depois de gravar o pedido, l. 4713-4905), com os defeitos dele
 * corrigidos:
 *   - vale para o pedido Full (fulfillment com INVOICED/PAID_WAITING_DELIVERY/CONCLUDED) da Magalu e do Mercado Livre, com
 *     "Importar os pedidos do Full" e "Faturar o Full automaticamente" (MAGALU_FULFILLMENT, que o desktop gravava e não lia);
 *   - transação, série e plano do "Faturamento do Full" (*_MAGALU_FULFILLMENT_ID, os mesmos para os dois marketplaces, como
 *     o desktop), na empresa da integração;
 *   - fatura pelo serviço único do SAX Web (services/vendas/faturar_pedido, modo integração: aceita o fulfillment, sem a
 *     conferência de crédito, como usuário do sistema), numa transação;
 *   - com a chave da nota (invoice.accessKey): a nota leva o número, a chave e a data do marketplace, não é transmitida, e o
 *     XML vem do invoiceLink (fica autorizada, com protocolo e ambiente do XML, e o XML vai para xml_fatur); sem o XML, só a
 *     chave e o aviso "XML pendente" ("Reprocessar" tenta baixar de novo);
 *   - sem a chave: transmite pelo caminho do Gerenciador de faturamentos (SysNF quando a empresa usa; senão o serviço do
 *     desktop);
 *   - nota em dobro: antes de faturar confere pedidos_nf, cad_nf.PEDIDO (nota de saída) e a chave; achou, não fatura de
 *     novo, só liga a nota à linha da AnyMarket;
 *   - falha não desfaz o pedido importado: aviso em aviso_pedido_fulfillment / aviso_nota_fiscal_fulfillment (API ANYMARKET;
 *     o desktop gravava aiPrecode no aviso de transmissão), pendência "Faturamento do Full" na linha de pedido_anymarket e,
 *     com "Avisar o faturamento do Full" (AVISO_FATURAMENTO_MAGALU), notificação no sino de quem tem a 433.51.
 * A nota que o marketplace emitiu não volta para a AnyMarket (RETORNO_NOTA_ID/RETORNO_XML_NOTA_ID marcam a nota como
 * avisada); a nota que o SAX emitiu volta como qualquer outra (retorno.js).
 */

const API = 'ANYMARKET';
const PERMISSAO_AVISO = '433.51';
const PREFIXO_PENDENCIA = 'Faturamento do Full';
const SITUACOES_FATURAVEIS = ['AI', 'AP', 'FP'];

const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').replace(/\u0000/g, '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB ANYMARKET' };
/** XML só com ASCII (letras acentuadas viram &#225;), como o desktop e o SysNF guardam em xml_fatur. */
const xmlAscii = (x) => [...String(x ?? '')].map((c) => (c.codePointAt(0) < 128 ? c : `&#${c.codePointAt(0)};`)).join('');
const temXml = (x) => /<NFe[\s>]|<nfeProc[\s>]/.test(String(x || ''));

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
 * (terminada em Z), convertida para o horário de Brasília. Sem hora, 00:00:00.
 */
function dataHora(v) {
    const t = texto(v);
    const m = t.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2})?))?/);
    if (!m) return null;
    if (m[2] && /Z$/i.test(t)) {
        const d = new Date(t);
        if (Number.isNaN(d.getTime())) return null;
        const local = new Date(d.getTime() - 3 * 3600000).toISOString();
        return { data: local.slice(0, 10), hora: local.slice(11, 19) };
    }
    const hora = m[2] ? (m[2].length === 5 ? `${m[2]}:00` : m[2]) : '00:00:00';
    return { data: m[1], hora };
}

/** O pedido é um Full que esta etapa fatura (decisão 1)? Magalu ou Mercado Livre, Full faturado/enviado/concluído. */
function aplicavel(conf, pedido) {
    if (!conf || !conf.importarFulfillment || !conf.faturarFull || !conversao.ehFull(pedido)) return false;
    if (!conversao.STATUS_FULL.includes(texto(pedido.status).toUpperCase())) return false;
    const mp = conversao.marketplace(pedido);
    return conversao.ehMagalu(mp) || conversao.ehMercadoLivre(mp);
}

/** Nota do marketplace (invoice do pedido, como o desktop lia): { numero, serie, chave, data, link } ou null. */
function notaDoMarketplace(pedido) {
    const i = pedido && pedido.invoice;
    if (!i || typeof i !== 'object') return null;
    const chave = so(i.accessKey).length === 44 ? so(i.accessKey) : '';
    const numero = n(so(i.number));
    const link = texto(i.invoiceLink);
    if (!chave && !numero && !link) return null;
    return { chave, numero, serie: texto(i.series), data: dataHora(i.date), link };
}

/** Dados que o XML da nota traz (protocolo, ambiente, emissão, chave). */
function dadosDoXml(xml) {
    const idInf = (String(xml || '').match(/Id="NFe(\d{44})"/) || [])[1] || '';
    return {
        chave: so(tag(xml, 'chNFe')).length === 44 ? so(tag(xml, 'chNFe')) : idInf,
        numero: n(tag(xml, 'nNF', 'ide')),
        protocolo: so(tag(xml, 'nProt', 'infProt')),
        ambiente: n(tag(xml, 'tpAmb', 'infProt')) || n(tag(xml, 'tpAmb', 'ide')) || 0,
        emissao: dataHora(tag(xml, 'dhEmi', 'ide')),
    };
}

/**
 * Nota de saída que o pedido já tem (decisão 7): ligada por pedidos_nf, pela coluna PEDIDO da nota de saída (faturamento
 * que parou no meio) ou pela mesma chave. Nota cancelada não conta. null quando não há.
 */
async function notaExistente(codigo, chave = '') {
    const [l] = await consultar(`SELECT n.CODIGO AS codigo, n.NUMERO_NF AS numero, TRIM(IFNULL(n.CHAVE_NFE, '')) AS chave, IFNULL(n.SITUACAO_NFE, '') AS situacao_nfe
          FROM ${B('principal')}.cad_nf n
         WHERE IFNULL(n.CANCELADA, 'N') <> 'S' AND IFNULL(n.SITUACAO_NFE, '') <> 'C'
           AND ((n.CLI_FOR = 'C' AND (n.PEDIDO = :codigo
                 OR n.CODIGO IN (SELECT x.NF FROM ${B('principal')}.pedidos_nf x WHERE x.PEDIDO = :codigo AND x.COMP_VEND = 'V')))
             OR (:chave <> '' AND n.CHAVE_NFE = :chave))
         ORDER BY n.CODIGO DESC LIMIT 1`, { codigo: n(codigo), chave: so(chave).length === 44 ? so(chave) : '' });
    return l ? { codigo: n(l.codigo), numero: n(l.numero), chave: texto(l.chave), situacaoNfe: texto(l.situacao_nfe) } : null;
}

// ------------------------------------------------------------------------------------------------- avisos

/** Quem recebe o aviso no sino: supervisores e quem tem a 433.51 com a empresa liberada. */
async function destinatarios(empresa) {
    const linhas = await consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${B('publico')}.cad_vend v
        WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
          AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${B('principal')}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = :perm)
            AND EXISTS (SELECT 1 FROM ${B('principal')}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`,
    { perm: PERMISSAO_AVISO, empresa: n(empresa) });
    return linhas.map((l) => n(l.usuario)).filter(Boolean);
}

/**
 * Aviso de falha (decisão 8): na tabela de avisos do desktop (do pedido ou da nota) e, com "Avisar o faturamento do Full",
 * no sino. Nunca lança: aviso que não grava vai só para o console.
 */
async function avisar(conf, { pedido = 0, nota = 0, numero = '', mensagem, req = null, criar = null }) {
    const usuario = n(req && req.userId);
    const msg = texto(mensagem).slice(0, 60000);
    try {
        if (nota) {
            await executar(`INSERT INTO ${B('principal')}.aviso_nota_fiscal_fulfillment (DATA, NOTA_FISCAL_ID, USUARIO_ID, API, MENSAGEM, CONCLUIDO)
                VALUES (NOW(), :nota, :usuario, '${API}', :msg, 'N')`, { nota: n(nota), usuario, msg });
        } else if (pedido) {
            await executar(`INSERT INTO ${B('principal')}.aviso_pedido_fulfillment (DATA, PEDIDO_ID, USUARIO_ID, API, MENSAGEM, CONCLUIDO)
                VALUES (NOW(), :pedido, :usuario, '${API}', :msg, 'N')`, { pedido: n(pedido), usuario, msg });
        }
    } catch (e) { console.error('[anymarket] aviso do faturamento do Full não gravado:', e.message); }
    if (!conf.avisarFaturamentoFull) return;
    try {
        const notificacao = criar ? { criar } : require('../../../utils/notificacao');
        for (const u of await destinatarios(conf.empresaId)) {
            await notificacao.criar(u, {
                tipo: 'ANYMARKET_FATURAMENTO', titulo: `AnyMarket: faturamento do pedido Full ${numero || pedido} não concluído`,
                mensagem: `${msg}\n\nConfira em Integrações > AnyMarket > Pedidos e use "Faturar agora" depois de corrigir.`,
                link: `param/integracoes/anymarket/pedidos?empresa=${n(conf.empresaId)}`,
                registroTabela: nota ? 'cad_nf' : 'cad_orca', registroId: String(nota || pedido),
            });
        }
    } catch (e) { console.error('[anymarket] aviso do faturamento do Full no sino:', e.message); }
}

// ------------------------------------------------------------------------------------------------- etapas

/** Separação completa antes de faturar (o produto já saiu do estoque do marketplace; o desktop também marcava). */
async function prepararPedido(codigo) {
    await db().transaction(async (t) => {
        await executar(`UPDATE ${B('principal')}.pro_orca SET QTDE_SEPARADA = GREATEST(0, QUANTIDADE - IFNULL(QTDE_MOV, 0))
            WHERE ORCAMENTO = :codigo AND IFNULL(APROVADO, 'A') <> 'R'`, { codigo }, t);
        await executar(`UPDATE ${B('principal')}.cad_orca SET SIT_SEPAR = 'I' WHERE CODIGO = :codigo`, { codigo }, t);
    });
}

/** Baixa o XML da nota pelo invoiceLink. Devolve { xml } ou { erro }. */
async function baixarXml(http, link) {
    if (!link) return { erro: 'a AnyMarket não mandou o link do XML da nota (invoiceLink)' };
    if (!http || typeof http.baixar !== 'function') return { erro: 'sem acesso à AnyMarket para baixar o XML' };
    try {
        const xml = await http.baixar(link);
        if (!temXml(xml)) return { erro: 'o link do XML não devolveu uma NF-e' };
        return { xml: String(xml) };
    } catch (e) {
        return { erro: e.message };
    }
}

/**
 * Grava na nota os dados da nota do marketplace (decisão 4): chave, data e, com o XML, protocolo, ambiente, situação
 * autorizada e o XML em xml_fatur. Devolve a lista de avisos (XML pendente).
 */
async function receberNota(notaId, nf, xmlBaixado) {
    const avisos = [];
    const doXml = xmlBaixado && xmlBaixado.xml ? dadosDoXml(xmlBaixado.xml) : null;
    const chave = nf.chave || (doXml && doXml.chave) || '';
    const emissao = (doXml && doXml.emissao) || nf.data;
    const valores = { CHAVE_NFE: chave };
    if (emissao) Object.assign(valores, { DATA_EMISSAO: emissao.data, DATA_SAIDA_ENTRADA: emissao.data, HORA_SAIDA_ENTRADA: emissao.hora });
    if (doXml) {
        Object.assign(valores, { SITUACAO_NFE: 'A', EMISSAO_NFE: 1, ULT_MOTIVO_NFE: 'Nota emitida pelo marketplace (AnyMarket Full)' });
        if (doXml.protocolo) valores.PROTOCOLO_NFE = n(doXml.protocolo);
        if (doXml.ambiente) valores.AMBIENTE_NFE = doXml.ambiente;
    } else {
        valores.ULT_MOTIVO_NFE = 'Nota emitida pelo marketplace (AnyMarket Full): XML pendente';
    }
    await db().transaction(async (t) => {
        const sets = Object.keys(valores);
        await executar(`UPDATE ${B('principal')}.cad_nf SET ${sets.map((k) => `${k} = :${k}`).join(', ')} WHERE CODIGO = :__nota`, { ...valores, __nota: n(notaId) }, t);
        if (doXml) {
            const [x] = await consultar(`SELECT CODIGO FROM ${B('principal')}.xml_fatur WHERE FATUR = :f ORDER BY CODIGO DESC LIMIT 1`, { f: n(notaId) }, t);
            if (x) await executar(`UPDATE ${B('principal')}.xml_fatur SET XML_NFE = :xml WHERE CODIGO = :c`, { xml: xmlAscii(xmlBaixado.xml), c: n(x.CODIGO) }, t);
            else await executar(`INSERT INTO ${B('principal')}.xml_fatur (FATUR, XML_NFE) VALUES (:f, :xml)`, { f: n(notaId), xml: xmlAscii(xmlBaixado.xml) }, t);
        }
    });
    if (!doXml) avisos.push(`XML pendente: a nota tem a chave ${chave} do marketplace, mas o XML não foi baixado (${xmlBaixado && xmlBaixado.erro ? xmlBaixado.erro : 'sem o link'}); use "Faturar agora" para tentar de novo`);
    return avisos;
}

/** Transmite a nota pelo mesmo caminho do Gerenciador de faturamentos (decisão 5). Lança com a mensagem da falha. */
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
            descricao: `${doc.nome} ${r.numero} emitida pelo SysNF no faturamento do Full da AnyMarket (faturamento ${notaId})`,
        }).catch(() => {});
        return r;
    }
    const helper = require('../../../utils/helper.util');
    const r = await require('../../financeiro/faturamento').transmitir({ nota_fiscal_id: helper.verificarCodificarPk(n(notaId)), xml: false, pdf: false, email: false });
    if (!r) throw new Error('o serviço de transmissão do MaestriaTech desktop não respondeu');
    if (r.erro) throw new Error(texto(r.mensagem) || 'transmissão recusada pelo serviço do MaestriaTech desktop');
    return r;
}

/** Marca a nota como já avisada à AnyMarket (nota emitida pelo marketplace não volta para ela). */
async function marcarNotaAvisada(registroId, nota) {
    await executar(`UPDATE ${B('principal')}.pedido_anymarket SET RETORNO_NOTA_ID = GREATEST(IFNULL(RETORNO_NOTA_ID, 0), :nota),
        RETORNO_XML_NOTA_ID = GREATEST(IFNULL(RETORNO_XML_NOTA_ID, 0), :nota) WHERE ID = :id`, { nota: n(nota), id: n(registroId) });
}

/**
 * Fatura o pedido Full importado. registro: linha de pedido_anymarket (ID, PEDIDO_ID). ctx: { req, http (cliente da
 * AnyMarket, para baixar o XML), completar (pelo "Faturar agora": nota já existente e não autorizada baixa o XML ou é
 * transmitida de novo), faturar (injeção nos testes), criarNotificacao }.
 * Devolve { resultado: 'faturado' | 'ja_faturado' | 'nao_aplicavel' | 'erro', nota, numero, descricao, pendencias: [] }.
 */
async function faturarFull(conf, registro, pedido, ctx = {}) {
    const codigo = n(registro && registro.PEDIDO_ID);
    if (!codigo || !aplicavel(conf, pedido)) return { resultado: 'nao_aplicavel', pendencias: [] };
    const nf = notaDoMarketplace(pedido);
    const numeroMp = texto(pedido.marketPlaceNumber) || String(pedido.id);
    const falha = async (mensagem, { nota = 0 } = {}) => {
        const texto2 = `${PREFIXO_PENDENCIA}: ${mensagem}`;
        await avisar(conf, { pedido: nota ? 0 : codigo, nota, numero: numeroMp, mensagem: texto2, req: ctx.req, criar: ctx.criarNotificacao });
        return texto2;
    };
    if (!conf.transacaoFull || !conf.serieFull) {
        return { resultado: 'erro', pendencias: [await falha('escolha a transação e a série em Integrações > AnyMarket > Faturamento do Full')] };
    }
    const [p] = await consultar(`SELECT CODIGO AS codigo, SITUACAO AS situacao, VENDEDOR AS vendedor FROM ${B('principal')}.cad_orca WHERE CODIGO = :codigo`, { codigo });
    if (!p) return { resultado: 'erro', pendencias: [`${PREFIXO_PENDENCIA}: pedido ${codigo} não encontrado no MaestriaTech`] };

    // Nota em dobro (decisão 7): achou nota do pedido ou com a mesma chave, só liga
    const existente = await notaExistente(codigo, nf && nf.chave);
    if (existente) {
        const daNotaDoMarketplace = !!(nf && nf.chave && (existente.chave === nf.chave || !existente.chave));
        if (daNotaDoMarketplace) await marcarNotaAvisada(registro.ID, existente.codigo);
        const base = { resultado: 'ja_faturado', nota: existente.codigo, numero: existente.numero, descricao: `já faturado na nota ${existente.numero}`, pendencias: [] };
        if (existente.situacaoNfe === 'A' || !ctx.completar) return base;
        // "Faturar agora" numa nota que ficou pela metade: baixa o XML que faltou ou transmite de novo (decisões 4, 5 e 8)
        try {
            if (daNotaDoMarketplace) {
                const xml = await baixarXml(ctx.http, nf.link);
                const avisos = await receberNota(existente.codigo, nf, xml);
                for (const a of avisos) base.pendencias.push(await falha(a, { nota: existente.codigo }));
                if (!avisos.length) base.descricao = `XML da nota ${existente.numero} gravado`;
            } else {
                await transmitirNota(existente.codigo, ctx.req);
                base.descricao = `nota ${existente.numero} transmitida`;
            }
        } catch (erro) {
            base.pendencias.push(await falha(`Não foi possível ${daNotaDoMarketplace ? 'gravar os dados da nota do marketplace' : 'transmitir'} a nota ${existente.numero}: ${erro.message}`, { nota: existente.codigo }));
        }
        return base;
    }
    if (texto(p.situacao) === 'CA') return { resultado: 'nao_aplicavel', pendencias: [] };
    if (!SITUACOES_FATURAVEIS.includes(texto(p.situacao))) {
        return { resultado: 'erro', pendencias: [await falha(`o pedido ${codigo} está na situação ${texto(p.situacao) || 'em aberto'} e não pode ser faturado`)] };
    }

    // Sem login (rotina e notificações): o mesmo usuário com que o pedido foi gravado (vendedor ou supervisor)
    const req = ctx.req || { ...reqSistema(null), userId: await require('./pedidos').usuarioDaGravacao(ctx, p.vendedor) };
    const comChave = !!(nf && nf.chave);
    let r;
    try {
        await prepararPedido(codigo);
        const faturar = ctx.faturar || require('../../vendas/faturar_pedido').faturar;
        r = await faturar([codigo], {
            transacao: conf.transacaoFull, serie: conf.serieFull, plano: conf.planoFull || undefined, atualizar_situacao: true,
            // Com a nota emitida pelo marketplace, o número dela (em qualquer série); sem a chave, o número da própria série
            ...(comChave && nf.numero ? { numero_nf_externo: nf.numero } : {}),
        }, { req, integracao: true });
    } catch (erro) {
        const lista = Array.isArray(erro.erros) && erro.erros.length ? erro.erros : [erro.message];
        return { resultado: 'erro', pendencias: [await falha(`não faturado (transação ${conf.transacaoFull}, série ${conf.serieFull}): ${[...new Set(lista)].join(' ')}`)] };
    }
    const descricaoNota = `${texto(r.serie && r.serie.nome)}-${r.numero}`.replace(/^-/, '');
    const pendencias = [];
    let acao = 'faturado';
    try {
        if (comChave) {
            const xml = await baixarXml(ctx.http, nf.link);
            pendencias.push(...await receberNota(r.nota, nf, xml));
            await marcarNotaAvisada(registro.ID, r.nota);
            acao = 'faturado com a nota do marketplace';
        } else {
            await transmitirNota(r.nota, ctx.req);
            acao = 'faturado e transmitido';
        }
    } catch (erro) {
        pendencias.push(`Não foi possível ${comChave ? 'gravar os dados da nota do marketplace' : 'transmitir'} a nota ${descricaoNota}: ${erro.message}`);
    }
    const textos = [];
    for (const msg of pendencias) textos.push(await falha(msg, { nota: n(r.nota) }));
    await require('../../../utils/auditoria').logDesktop(req, '5', `PEDIDO ${codigo} FULFILLMENT FATURADO PELA INTEGRACAO ANYMARKET (MaestriaTech). NOTA ${descricaoNota}`).catch(() => {});
    return { resultado: 'faturado', nota: n(r.nota), numero: r.numero, descricao: `${acao} na nota ${descricaoNota}`, pendencias: textos };
}

module.exports = {
    API, PERMISSAO_AVISO, PREFIXO_PENDENCIA, SITUACOES_FATURAVEIS,
    tag, dataHora, aplicavel, notaDoMarketplace, dadosDoXml, notaExistente, destinatarios, avisar, prepararPedido, baixarXml, receberNota,
    transmitirNota, marcarNotaAvisada, faturarFull,
};
