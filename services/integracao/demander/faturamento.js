const { QueryTypes } = require('sequelize');
const configuracao = require('./configuracao');

/*
 * Demander — faturamento automático dos pedidos importados pelo SAX Web (etapa 3, decisões de 19/12/2026 em
 * docs/integracao_demander/decisoes.md). Regras do desktop (uIntegracaoDemander.pas, bloco "Faturar", e
 * uFaturamentoPedidoDEMANDER.pas) com as correções aprovadas:
 *
 *   - Só fatura o pedido que o SAX Web importou como pedido aprovado (novo com status de pedido ou orçamento aprovado
 *     pela Demander); pedidos que o desktop importou não são faturados aqui.
 *   - Vale a linha de "Faturamento por empresa" da EMPRESA DO PEDIDO (o desktop usava a primeira linha da lista);
 *     sem linha da empresa, não fatura.
 *   - Fatura pelo serviço único (services/vendas/faturar_pedido, o mesmo de Vendas > Pedidos > Faturar): saldo inteiro,
 *     tudo ou nada, conferência de crédito — a rotina nunca libera crédito (não manda liberar_credito).
 *   - FATURAR_TRANSMITIR: transmite pelo mesmo caminho do Gerenciador de faturamentos (SysNF quando a empresa está
 *     habilitada; senão o serviço do desktop). Nota pendente na SEFAZ (P) nunca é reenviada.
 *   - FATURAR_RECEBER: o desktop da Demander não trata; vale como FATURAR.
 *   - Falha: o pedido continua importado; a situação vai para pedido_demander.FATURAMENTO e o aviso para
 *     aviso_pedido_fulfillment / aviso_nota_fiscal_fulfillment (API DEMANDER), como o desktop. Sem nova tentativa
 *     automática: "Faturar agora" e "Transmitir agora" na tela. Com "Avisar o faturamento de pedidos fulfillment",
 *     a falha da rotina vira notificação no sino para quem tem 433.94.
 *
 *   FATURAMENTO  FATURADO · TRANSMITIDO · TRANSMISSAO_PENDENTE · ERRO_FATURAMENTO · ERRO_TRANSMISSAO (NULL = não faturado)
 */

const SITUACOES_FATURAMENTO = {
    FATURADO: 'Faturado', TRANSMITIDO: 'Transmitido', TRANSMISSAO_PENDENTE: 'Transmissão pendente',
    ERRO_FATURAMENTO: 'Erro ao faturar', ERRO_TRANSMISSAO: 'Erro ao transmitir',
};
const MODELOS_FISCAIS = ['55', '65'];
const PERMISSAO_AVISO = '433.94';
const LINK_TELA = 'param/integracoes/demander/pedidos';

class ErroFaturamentoDemander extends Error {
    constructor(mensagem, status = 409) { super(mensagem); this.status = status; }
}

const texto = (v) => String(v ?? '').trim();
const n = (v) => Number(v) || 0;
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const prefixo = () => require('../../../utils/banco_empresa').prefixo();
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const faturarPedido = () => require('../../vendas/faturar_pedido');
const auditoria = () => require('../../../utils/auditoria');
const emAndamento = new Set();

/**
 * Requisição da rotina: sem usuário. `restrito` só dispensa a restrição de transações por vendedor (a da linha de
 * faturamento vale para a integração); a liberação de crédito exige a permissão do usuário e nunca é pedida aqui.
 */
const reqRotina = () => ({ userId: 0, headers: {}, origemAuditoria: 'SAXWEB DEMANDER', restrito: true });

/** Ação efetiva da linha de faturamento (FATURAR_RECEBER vale como FATURAR, decisão 5). */
const acaoEfetiva = (linha) => (linha && linha.faturar === 'FATURAR_TRANSMITIR' ? 'FATURAR_TRANSMITIR' : 'FATURAR');

/** Linha de "Faturamento por empresa" da empresa do pedido (decisão 2). */
async function linhaDaEmpresa(conf) {
    const linhas = await configuracao.faturamentos(conf.id);
    return linhas.find((l) => l.empresa_id === n(conf.empresaId)) || null;
}

async function lerRegistro(id) {
    const [l] = await consultar(`SELECT p.ID, p.EMPRESA_ID, p.NUMERO, p.PEDIDO_ID, p.SITUACAO, p.FATURAMENTO, p.NOTA_ID,
            o.SITUACAO AS PEDIDO_SITUACAO, o.VENDEDOR AS PEDIDO_VENDEDOR
        FROM ${B('principal')}.pedido_demander p LEFT JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID WHERE p.ID = :id`, { id: n(id) });
    return l || null;
}

async function marcar(id, campos) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_demander SET ${sets.join(', ')}, DATA_FATURAMENTO = NOW(), DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id: n(id) });
}

/** Texto do erro do faturamento: a mensagem e a lista de problemas (crédito, cadastro, estoque...). */
function textoDoErro(erro) {
    const lista = Array.isArray(erro && erro.erros) ? erro.erros.map(texto).filter(Boolean) : [];
    const base = texto(erro && erro.message) || 'Erro ao faturar';
    const juntos = lista.length && !lista.includes(base) ? `${base} ${lista.join(' · ')}` : (lista.join(' · ') || base);
    return juntos.slice(0, 5000);
}

// ------------------------------------------------------------------------------------------------- avisos

async function avisoPedido(pedidoId, usuarioId, mensagem) {
    if (!n(usuarioId) || !n(pedidoId)) return;
    await executar(`INSERT INTO ${B('principal')}.aviso_pedido_fulfillment (DATA, PEDIDO_ID, USUARIO_ID, API, MENSAGEM, CONCLUIDO)
        VALUES (NOW(), :pedido, :usuario, 'DEMANDER', :mensagem, 'N')`, { pedido: n(pedidoId), usuario: n(usuarioId), mensagem: texto(mensagem).slice(0, 5000) })
        .catch((e) => console.error('[demander] aviso de pedido fulfillment:', e.message));
}

async function avisoNota(notaId, usuarioId, mensagem) {
    if (!n(usuarioId) || !n(notaId)) return;
    await executar(`INSERT INTO ${B('principal')}.aviso_nota_fiscal_fulfillment (DATA, NOTA_FISCAL_ID, USUARIO_ID, API, MENSAGEM, CONCLUIDO)
        VALUES (NOW(), :nota, :usuario, 'DEMANDER', :mensagem, 'N')`, { nota: n(notaId), usuario: n(usuarioId), mensagem: texto(mensagem).slice(0, 5000) })
        .catch((e) => console.error('[demander] aviso de nota fulfillment:', e.message));
}

async function usuariosComPermissao(codigo) {
    const linhas = await consultar(`SELECT DISTINCT p.VENDEDOR AS usuario FROM ${B('principal')}.permissoes p JOIN ${B('publico')}.cad_vend v ON v.CODIGO = p.VENDEDOR
        WHERE p.OPCOES = :codigo AND v.ATIVO = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'`, { codigo }).catch(() => []);
    return linhas.map((l) => n(l.usuario)).filter((x) => x > 0);
}

/** Sino para quem tem 433.94 (só a rotina e só com "Avisar o faturamento de pedidos fulfillment"). */
async function notificar(conf, registro, titulo, mensagem) {
    if (!conf.avisoFaturamento) return 0;
    const notificacao = require('../../../utils/notificacao');
    const usuarios = await usuariosComPermissao(PERMISSAO_AVISO);
    for (const u of usuarios) {
        await notificacao.criar(u, {
            tipo: 'DEMANDER', titulo, mensagem, link: LINK_TELA, registroTabela: 'pedido_demander', registroId: registro.ID, situacao: 'E',
        }).catch(() => {});
    }
    return usuarios.length;
}

// ------------------------------------------------------------------------------------------------- transmissão

/**
 * Transmite a nota pelo caminho do Gerenciador de faturamentos (controllers/financeiro/faturamentos.js transmitir):
 * SysNF quando a empresa emite o documento por ele; senão o serviço do desktop. Devolve { situacao, mensagem }.
 */
async function transmitirNota(notaId, req) {
    const roteador = require('../../fiscal/sysnf/roteador');
    const doc = await roteador.documento(notaId);
    if (!doc) throw new ErroFaturamentoDemander('Nota fiscal não encontrada.', 404);
    if (!doc.tipo || doc.tipo === 'nfse') throw new ErroFaturamentoDemander('A série desta nota não é de NF-e ou NFC-e: não há o que transmitir.', 422);
    if (doc.situacao === 'A') return { situacao: 'A', mensagem: `${doc.nome || 'Nota'} já autorizada.` };
    if (doc.situacao === 'P') return { situacao: 'P', mensagem: `${doc.nome || 'A nota'} está pendente na SEFAZ: use "consultar situação" no Gerenciador de faturamentos (não é reenviada).` };
    if (doc.usa_sysnf) {
        const sysnf = require('../../fiscal/sysnf');
        const servico = sysnf[doc.tipo];
        try {
            const r = await servico.emitir(notaId);
            await auditoria().registrar(req, {
                tabela: 'cad_nf', entidade: `${doc.nome} (SysNF)`, registroId: notaId, acao: 'A',
                antes: { situacao: 'não emitida' }, depois: { situacao: 'autorizada', numero: r.numero, chave_acesso: r.chave_acesso },
                descricao: `${doc.nome} ${r.numero} emitida pelo SysNF pela integração Demander (faturamento ${notaId})`,
            }).catch(() => {});
            return { situacao: r.situacao || 'A', mensagem: r.mensagem || `${doc.nome} autorizada.` };
        } catch (e) {
            if (e && e.situacao === 'P') return { situacao: 'P', mensagem: e.message };
            const extra = e && Array.isArray(e.erros) && e.erros.length ? ` ${e.erros.join(' · ')}` : '';
            throw new ErroFaturamentoDemander(`${e && e.message ? e.message : 'Erro na emissão pelo SysNF'}${extra}`, 422);
        }
    }
    const r = await require('../../financeiro/faturamento').transmitir({ nota_fiscal_id: notaId, xml: false, pdf: false, email: false });
    if (!r) throw new ErroFaturamentoDemander('O serviço de transmissão do MaestriaTech desktop não respondeu.', 502);
    if (r.erro) throw new ErroFaturamentoDemander(texto(r.mensagem) || 'O serviço do MaestriaTech desktop não transmitiu a nota.', 422);
    const depois = await roteador.documento(notaId);
    if (depois && depois.situacao === 'P') return { situacao: 'P', mensagem: depois.motivo || 'Transmissão pendente na SEFAZ.' };
    return { situacao: 'A', mensagem: texto(r.mensagem) || 'Nota transmitida.' };
}

/** Transmite e grava o resultado na linha. Devolve { resultado, mensagem }. */
async function transmitirRegistro(conf, registro, notaId, { req, automatico, usuarioAviso }) {
    try {
        const t = await transmitirNota(notaId, req);
        if (t.situacao === 'P') {
            await marcar(registro.ID, { FATURAMENTO: 'TRANSMISSAO_PENDENTE', FATURAMENTO_MENSAGEM: t.mensagem });
            return { resultado: 'transmissao_pendente', nota_id: notaId, mensagem: t.mensagem };
        }
        await marcar(registro.ID, { FATURAMENTO: 'TRANSMITIDO', FATURAMENTO_MENSAGEM: null });
        return { resultado: 'transmitido', nota_id: notaId, mensagem: t.mensagem };
    } catch (erro) {
        const mensagem = `Não foi possível transmitir a nota fiscal: ${textoDoErro(erro)}`.slice(0, 5000);
        await marcar(registro.ID, { FATURAMENTO: 'ERRO_TRANSMISSAO', FATURAMENTO_MENSAGEM: mensagem });
        await avisoNota(notaId, usuarioAviso, mensagem);
        if (automatico) await notificar(conf, registro, `Demander: nota do pedido ${registro.NUMERO} não transmitida`, mensagem);
        return { resultado: 'erro_transmissao', nota_id: notaId, mensagem };
    }
}

// ------------------------------------------------------------------------------------------------- faturar

/**
 * Fatura (e, com FATURAR_TRANSMITIR, transmite) o pedido de uma linha de pedido_demander.
 * opcoes: { req (usuário da tela; sem ele, a rotina), automatico }.
 * Devolve { resultado: sem_faturamento | faturado | transmitido | transmissao_pendente | erro_faturamento | erro_transmissao, ... }.
 * Na tela (automatico = false), o que impede tentar (sem pedido, já faturado, sem linha) lança ErroFaturamentoDemander.
 */
async function faturar(conf, registroId, { req = null, automatico = true } = {}) {
    const chave = `${prefixo()}:${registroId}`;
    if (emAndamento.has(chave)) throw new ErroFaturamentoDemander('O faturamento deste pedido já está em andamento. Aguarde alguns instantes.');
    emAndamento.add(chave);
    try {
        const registro = await lerRegistro(registroId);
        const parar = (mensagem) => {
            if (automatico) return { resultado: 'sem_faturamento', mensagem };
            throw new ErroFaturamentoDemander(mensagem);
        };
        if (!registro || !n(registro.PEDIDO_ID)) return parar('O pedido da Demander ainda não entrou no MaestriaTech.');
        if (n(registro.NOTA_ID)) return parar(`O pedido ${registro.PEDIDO_ID} já foi faturado pela integração (nota ${registro.NOTA_ID}).`);
        if (!['AI', 'AP'].includes(texto(registro.PEDIDO_SITUACAO))) {
            return parar(`O pedido ${registro.PEDIDO_ID} não está aprovado no MaestriaTech (situação ${texto(registro.PEDIDO_SITUACAO) || 'inexistente'}): só pedido aprovado é faturado.`);
        }
        const linha = await linhaDaEmpresa(conf);
        if (!linha) return parar(`A empresa ${conf.empresaId} não está em "Faturamento por empresa" na tela da integração Demander.`);

        // Sem usuário (rotina, pronta entrega de parâmetro da API sem colaborador) a nota leva o vendedor do pedido:
        // cad_nf.usuario_faturamento_id é obrigatório e precisa ser um colaborador existente
        const reqFaturar = { ...(req || reqRotina()) };
        if (!n(reqFaturar.userId)) reqFaturar.userId = n(registro.PEDIDO_VENDEDOR);
        // Aviso de fulfillment: usuário da tela, ou o vendedor do pedido na rotina (a tabela exige um usuário existente)
        const usuarioAviso = n(req && req.userId) || n(registro.PEDIDO_VENDEDOR);
        if (!n(linha.transacao_id) || !n(linha.serie_id)) {
            const mensagem = `Não foi possível faturar o pedido: informe a transação e a série da empresa ${conf.empresaId} em "Faturamento por empresa" (Integrações > Demander).`;
            await marcar(registro.ID, { FATURAMENTO: 'ERRO_FATURAMENTO', FATURAMENTO_MENSAGEM: mensagem });
            await avisoPedido(registro.PEDIDO_ID, usuarioAviso, mensagem);
            if (automatico) await notificar(conf, registro, `Demander: pedido ${registro.NUMERO} não faturado`, mensagem);
            return { resultado: 'erro_faturamento', mensagem };
        }

        let r;
        try {
            r = await faturarPedido().faturar(n(registro.PEDIDO_ID), {
                transacao: n(linha.transacao_id), serie: n(linha.serie_id), plano: n(linha.plano_financeiro_id) || undefined,
            }, { req: reqFaturar });
        } catch (erro) {
            if (!(erro instanceof faturarPedido().ErroFaturar) && !(erro && erro.status)) console.error(`[demander] faturar pedido ${registro.PEDIDO_ID}:`, erro && erro.message);
            const mensagem = `Não foi possível faturar o pedido: ${textoDoErro(erro)}`.slice(0, 5000);
            await marcar(registro.ID, { FATURAMENTO: 'ERRO_FATURAMENTO', FATURAMENTO_MENSAGEM: mensagem });
            await avisoPedido(registro.PEDIDO_ID, usuarioAviso, mensagem);
            if (automatico) await notificar(conf, registro, `Demander: pedido ${registro.NUMERO} não faturado`, mensagem);
            return { resultado: 'erro_faturamento', mensagem, credito: !!(erro && erro.extra && erro.extra.codigo === 'credito') };
        }

        const avisos = Array.isArray(r.avisos) ? r.avisos.filter(Boolean) : [];
        await marcar(registro.ID, { FATURAMENTO: 'FATURADO', NOTA_ID: n(r.nota), FATURAMENTO_MENSAGEM: avisos.length ? avisos.join('\n').slice(0, 5000) : null });
        await auditoria().logDesktop(reqFaturar, '5', `PEDIDO ${registro.PEDIDO_ID} FATURADO PELA INTEGRACAO DEMANDER (MaestriaTech). NOTA ${r.serie && r.serie.nome}-${r.numero}`).catch(() => {});
        const base = { nota_id: n(r.nota), numero: r.numero, serie: r.serie, avisos };
        const fiscal = r.serie && MODELOS_FISCAIS.includes(texto(r.serie.modelo));
        if (acaoEfetiva(linha) === 'FATURAR_TRANSMITIR' && fiscal) {
            const t = await transmitirRegistro(conf, registro, n(r.nota), { req: reqFaturar, automatico, usuarioAviso });
            return { ...base, ...t };
        }
        return { ...base, resultado: 'faturado', mensagem: `Pedido faturado na nota ${r.serie ? r.serie.nome : ''}-${r.numero}.` };
    } finally {
        emAndamento.delete(chave);
    }
}

/** "Transmitir agora" da tela: a nota já gravada pela integração, com erro na transmissão (ou não transmitida). */
async function transmitir(conf, registroId, { req }) {
    const registro = await lerRegistro(registroId);
    if (!registro || !n(registro.NOTA_ID)) throw new ErroFaturamentoDemander('Este pedido não tem nota gerada pela integração.');
    if (['TRANSMITIDO'].includes(registro.FATURAMENTO)) throw new ErroFaturamentoDemander('A nota deste pedido já foi transmitida.');
    if (registro.FATURAMENTO === 'TRANSMISSAO_PENDENTE') {
        throw new ErroFaturamentoDemander('A transmissão desta nota ficou pendente na SEFAZ: consulte a situação no Gerenciador de faturamentos (ela não é reenviada).');
    }
    return transmitirRegistro(conf, registro, n(registro.NOTA_ID), { req, automatico: false, usuarioAviso: n(req && req.userId) || n(registro.PEDIDO_VENDEDOR) });
}

module.exports = {
    faturar, transmitir, transmitirNota, linhaDaEmpresa, acaoEfetiva, textoDoErro, reqRotina,
    SITUACOES_FATURAMENTO, ErroFaturamentoDemander, MODELOS_FISCAIS,
};
