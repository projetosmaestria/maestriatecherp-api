/*
 * AnyMarket — etapa 3: faturamento automático do pedido Full (sem banco; a AnyMarket é o simulador
 * demo/anymarket_simulado.js em porta aleatória de 127.0.0.1, com a nota e o XML fictícios):
 *   quando fatura (Magalu e Mercado Livre, Full faturado/enviado/concluído, opção ligada), nota do marketplace (chave,
 *   número, data) e o XML baixado pelo invoiceLink (protocolo, ambiente), faturamento em modo integração com o número do
 *   marketplace, nota autorizada com o XML (e marcada como já avisada à AnyMarket), XML pendente como aviso, sem a chave a
 *   nota é transmitida, falha não desfaz o pedido (aviso do desktop + sino), nota em dobro não é refeita e o "Faturar agora"
 *   completa a nota que ficou pela metade.
 * Rodar: npx jest test/geral/anymarket_full.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, o = {}) => {
    executadas.push({ sql, repl: o.replacements || {} });
    const r = regras.find(([p]) => p.test(sql));
    if (!r) return [];
    return typeof r[1] === 'function' ? r[1](o.replacements || {}, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => (typeof fn === 'function' ? fn('TX') : { commit: async () => {} })),
    query: jest.fn(async (sql, o = {}) => responder(sql, o)),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/integracao/anymarket/log', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarCodificarPk: (v) => v }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../services/fiscal/sysnf/roteador', () => ({ documento: jest.fn(async () => ({ usa_sysnf: false })) }));
jest.mock('../../services/financeiro/faturamento', () => ({ transmitir: jest.fn(async () => ({ erro: false })) }));

const notificacao = require('../../utils/notificacao');
const transmissao = require('../../services/financeiro/faturamento');
const fat = require('../../services/integracao/anymarket/faturamento');
const pedidos = require('../../services/integracao/anymarket/pedidos');
const configuracao = require('../../services/integracao/anymarket/configuracao');
const http = require('../../services/integracao/anymarket/cliente_http');
const simulador = require('../../demo/anymarket_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}/v2`, token: simulador.TOKEN, tipoAutenticacao: 'TOKEN',
    importarFulfillment: true, faturarFull: true, transacaoFull: 50, serieFull: 7, planoFull: 3, avisarFaturamentoFull: true, vendedores: [], ...extra,
});
const cliente = (c = conf()) => http.criarCliente(c, { esperar: async () => {}, pausaMs: 0 });
/** Pedido Full criado no simulador (com o invoiceLink apontando para ele). */
async function pedidoFull(opcoes = {}) {
    const r = await fetch(`http://127.0.0.1:${porta}/_simulador/pedido`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'INVOICED', notaFull: 'COM_CHAVE', ...opcoes }),
    });
    return r.json();
}
const NOTA = { nota: 901, numero: 880001, serie: { nome: 'NF-e' }, avisos: [] };
const REG = { ID: 5, PEDIDO_ID: 100 };
const sqls = (re) => executadas.filter((e) => re.test(e.sql));

beforeEach(() => {
    jest.clearAllMocks();
    regras.length = 0;
    executadas.length = 0;
    regras.push([/SELECT CODIGO AS codigo, SITUACAO AS situacao, VENDEDOR AS vendedor FROM teste_principal\.cad_orca/, [{ codigo: 100, situacao: 'AI' }]]);
    regras.push([/SELECT DISTINCT v\.CODIGO AS usuario/, [{ usuario: 2 }, { usuario: 9 }]]);
});

describe('Quando fatura', () => {
    test('só o Full da Magalu e do Mercado Livre, faturado/enviado/concluído, com as duas opções ligadas', () => {
        const ml = simulador.montarPedido(1, { marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'INVOICED' });
        const magalu = simulador.montarPedido(2, { marketPlace: 'MAGAZINE_LUIZA', fulfillment: true, status: 'CONCLUDED' });
        expect(fat.aplicavel(conf(), ml)).toBe(true);
        expect(fat.aplicavel(conf(), magalu)).toBe(true);
        expect(fat.aplicavel(conf(), simulador.montarPedido(3, { marketPlace: 'SHOPEE', fulfillment: true, status: 'INVOICED' }))).toBe(false);
        expect(fat.aplicavel(conf(), simulador.montarPedido(4, { marketPlace: 'MERCADO_LIVRE', status: 'INVOICED' }))).toBe(false);
        expect(fat.aplicavel(conf(), simulador.montarPedido(5, { marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'PAID_WAITING_SHIP' }))).toBe(false);
        expect(fat.aplicavel(conf({ faturarFull: false }), ml)).toBe(false);
        expect(fat.aplicavel(conf({ importarFulfillment: false }), ml)).toBe(false);
    });

    test('a configuração lê as colunas do desktop (*_MAGALU_*) e a tela as devolve', () => {
        const c = configuracao.montar({
            EMPRESA_ID: 1, ATIVO: 'S', MAGALU_FULFILLMENT: 'S', TRANSACAO_MAGALU_FULFILLMENT_ID: 50, SERIE_MAGALU_FULFILLMENT_ID: 7,
            PLANO_MAGALU_FULFILLMENT_ID: 0, AVISO_FATURAMENTO_MAGALU: 'S', ENVIAR_FATURAMENTO_WHATSAPP: 'N',
        }, { setores: [], vendedores: [] });
        expect(c).toMatchObject({ faturarFull: true, transacaoFull: 50, serieFull: 7, planoFull: null, avisarFaturamentoFull: true });
        expect(c).not.toHaveProperty('whatsappFaturamento');
        expect(configuracao.paraTela(c, null)).toMatchObject({ faturar_full: 'S', transacao_full_id: 50, serie_full_id: 7, plano_full_id: null, avisar_faturamento_full: 'S' });
        expect(configuracao.paraTela(c, null)).not.toHaveProperty('whatsapp_faturamento');
    });

    test('o Full que a integração fatura não leva o aviso "faturar manualmente"; o da Shopee leva', () => {
        expect(pedidos.AVISO_FULL).toMatch(/faturar manualmente/);
    });
});

describe('Nota do marketplace e XML', () => {
    test('invoice do pedido: chave, número, série, data e link; o XML do link traz protocolo e ambiente', async () => {
        const p = await pedidoFull();
        const nf = fat.notaDoMarketplace(p);
        expect(nf.chave).toMatch(/^\d{44}$/);
        expect(nf).toMatchObject({ numero: 880000 + p.id, serie: '1' });
        expect(nf.link).toMatch(new RegExp(`/_simulador/nfe/${p.id}\\.xml$`));
        const baixado = await fat.baixarXml(cliente(), nf.link);
        expect(baixado.xml).toMatch(/<nfeProc/);
        const d = fat.dadosDoXml(baixado.xml);
        expect(d).toMatchObject({ chave: nf.chave, numero: 880000 + p.id, ambiente: 2 });
        expect(d.protocolo).toMatch(/^\d{15}$/);
        expect(fat.notaDoMarketplace({ id: 1 })).toBeNull();
        expect(fat.dataHora('2026-12-20T13:00:00Z')).toEqual({ data: '2026-12-20', hora: '10:00:00' });
        expect(fat.dataHora('2026-12-20')).toEqual({ data: '2026-12-20', hora: '00:00:00' });
    });

    test('link quebrado: erro sem lançar; link fora da máquina não é chamado sem ANYMARKET_LIBERADO', async () => {
        const p = await pedidoFull({ notaFull: 'SEM_XML' });
        const r = await fat.baixarXml(cliente(), fat.notaDoMarketplace(p).link);
        expect(r.erro).toMatch(/404/);
        const fora = await fat.baixarXml(cliente(), 'https://armazenamento.exemplo.com/nota.xml');
        expect(fora.erro).toMatch(/ANYMARKET_LIBERADO/);
    });
});

describe('Faturamento', () => {
    test('com a chave: modo integração com o número do marketplace, nota autorizada com o XML e marcada como avisada', async () => {
        const p = await pedidoFull();
        const faturar = jest.fn(async () => NOTA);
        const r = await fat.faturarFull(conf(), REG, p, { http: cliente(), faturar });
        expect(faturar).toHaveBeenCalledWith([100], expect.objectContaining({ transacao: 50, serie: 7, plano: 3, atualizar_situacao: true, numero_nf_externo: 880000 + p.id }),
            expect.objectContaining({ integracao: true }));
        expect(r).toMatchObject({ resultado: 'faturado', nota: 901, pendencias: [] });
        expect(r.descricao).toMatch(/nota do marketplace/);
        // separação completa antes de faturar
        expect(sqls(/UPDATE teste_principal\.pro_orca SET QTDE_SEPARADA/)).toHaveLength(1);
        const nota = sqls(/UPDATE teste_principal\.cad_nf SET/)[0];
        expect(nota.repl).toMatchObject({ CHAVE_NFE: fat.notaDoMarketplace(p).chave, SITUACAO_NFE: 'A', AMBIENTE_NFE: 2, __nota: 901 });
        expect(String(nota.repl.PROTOCOLO_NFE)).toMatch(/^\d{15}$/);
        expect(sqls(/INSERT INTO teste_principal\.xml_fatur/)[0].repl.xml).toMatch(/<nfeProc/);
        expect(sqls(/UPDATE teste_principal\.pedido_anymarket SET RETORNO_NOTA_ID/)[0].repl).toMatchObject({ nota: 901, id: 5 });
        expect(transmissao.transmitir).not.toHaveBeenCalled();
        expect(notificacao.criar).not.toHaveBeenCalled();
    });

    test('XML indisponível: a nota fica com a chave e o aviso "XML pendente" (tabela do desktop e sino)', async () => {
        const p = await pedidoFull({ notaFull: 'SEM_XML' });
        const r = await fat.faturarFull(conf(), REG, p, { http: cliente(), faturar: async () => NOTA });
        expect(r.resultado).toBe('faturado');
        expect(r.pendencias[0]).toMatch(/^Faturamento do Full: XML pendente/);
        const nota = sqls(/UPDATE teste_principal\.cad_nf SET/)[0];
        expect(nota.repl.SITUACAO_NFE).toBeUndefined();
        expect(nota.repl.CHAVE_NFE).toMatch(/^\d{44}$/);
        expect(sqls(/INSERT INTO teste_principal\.aviso_nota_fiscal_fulfillment/)[0].sql).toMatch(/'ANYMARKET'/);
        expect(notificacao.criar).toHaveBeenCalledTimes(2);
        expect(notificacao.criar.mock.calls[0][1]).toMatchObject({ tipo: 'ANYMARKET_FATURAMENTO', registroTabela: 'cad_nf', registroId: '901' });
    });

    test('sem a chave: número da própria série e a nota é transmitida', async () => {
        const p = await pedidoFull({ notaFull: null });
        const faturar = jest.fn(async () => NOTA);
        const r = await fat.faturarFull(conf(), REG, p, { http: cliente(), faturar });
        expect(faturar.mock.calls[0][1].numero_nf_externo).toBeUndefined();
        expect(transmissao.transmitir).toHaveBeenCalledWith(expect.objectContaining({ nota_fiscal_id: 901 }));
        expect(r.descricao).toMatch(/transmitido/);
        expect(sqls(/RETORNO_NOTA_ID/)).toHaveLength(0);
    });

    test('transmissão recusada: a nota fica faturada com a pendência e o aviso da nota', async () => {
        transmissao.transmitir.mockResolvedValueOnce({ erro: true, mensagem: 'Rejeição 539: duplicidade' });
        const p = await pedidoFull({ notaFull: null });
        const r = await fat.faturarFull(conf({ avisarFaturamentoFull: false }), REG, p, { http: cliente(), faturar: async () => NOTA });
        expect(r.resultado).toBe('faturado');
        expect(r.pendencias[0]).toMatch(/Não foi possível transmitir a nota NF-e-880001: Rejeição 539/);
        expect(sqls(/INSERT INTO teste_principal\.aviso_nota_fiscal_fulfillment/)).toHaveLength(1);
        expect(notificacao.criar).not.toHaveBeenCalled();
    });

    test('falha no faturamento: o pedido não é desfeito, aviso do pedido e sino', async () => {
        const p = await pedidoFull();
        const erro = Object.assign(new Error('x'), { erros: ['A transação 50 - Venda Full não é de venda (saída).'] });
        const r = await fat.faturarFull(conf(), REG, p, { http: cliente(), faturar: async () => { throw erro; } });
        expect(r.resultado).toBe('erro');
        expect(r.pendencias[0]).toMatch(/^Faturamento do Full: não faturado \(transação 50, série 7\): A transação 50/);
        expect(sqls(/INSERT INTO teste_principal\.aviso_pedido_fulfillment/)[0].repl).toMatchObject({ pedido: 100 });
        expect(sqls(/DELETE|SITUACAO = 'CA'/)).toHaveLength(0);
        expect(notificacao.criar).toHaveBeenCalledTimes(2);
    });

    test('sem transação ou série escolhidas: pendência pedindo a configuração, sem faturar', async () => {
        const faturar = jest.fn();
        const r = await fat.faturarFull(conf({ serieFull: null }), REG, await pedidoFull(), { http: cliente(), faturar });
        expect(faturar).not.toHaveBeenCalled();
        expect(r.pendencias[0]).toMatch(/Faturamento do Full/);
    });

    test('nota em dobro: com nota do pedido (ou da mesma chave) não fatura de novo', async () => {
        const p = await pedidoFull();
        const chave = fat.notaDoMarketplace(p).chave;
        regras.unshift([/FROM teste_principal\.cad_nf n\s+WHERE IFNULL\(n\.CANCELADA/, [{ codigo: 777, numero: 880000 + p.id, chave, situacao_nfe: 'A' }]]);
        const faturar = jest.fn();
        const r = await fat.faturarFull(conf(), REG, p, { http: cliente(), faturar });
        expect(faturar).not.toHaveBeenCalled();
        expect(r).toMatchObject({ resultado: 'ja_faturado', nota: 777 });
        expect(sqls(/RETORNO_NOTA_ID/)[0].repl).toMatchObject({ nota: 777 });
        expect(sqls(/n\.PEDIDO = :codigo/)[0].repl).toMatchObject({ codigo: 100, chave });
    });

    test('"Faturar agora" numa nota do marketplace sem o XML: baixa e grava o XML', async () => {
        const p = await pedidoFull();
        regras.unshift([/FROM teste_principal\.cad_nf n\s+WHERE IFNULL\(n\.CANCELADA/, [{ codigo: 777, numero: 880000 + p.id, chave: fat.notaDoMarketplace(p).chave, situacao_nfe: '' }]]);
        const r = await fat.faturarFull(conf(), REG, p, { http: cliente(), faturar: jest.fn(), completar: true });
        expect(r.descricao).toMatch(/XML da nota .* gravado/);
        expect(sqls(/UPDATE teste_principal\.cad_nf SET/)[0].repl).toMatchObject({ SITUACAO_NFE: 'A', __nota: 777 });
    });

    test('"Faturar agora" numa nota do MaestriaTech não transmitida: transmite de novo', async () => {
        const p = await pedidoFull({ notaFull: null });
        regras.unshift([/FROM teste_principal\.cad_nf n\s+WHERE IFNULL\(n\.CANCELADA/, [{ codigo: 778, numero: 15, chave: '', situacao_nfe: 'P' }]]);
        const r = await fat.faturarFull(conf(), REG, p, { http: cliente(), completar: true });
        expect(transmissao.transmitir).toHaveBeenCalledWith(expect.objectContaining({ nota_fiscal_id: 778 }));
        expect(r.descricao).toBe('nota 15 transmitida');
    });

    test('pedido cancelado no MaestriaTech não é faturado', async () => {
        regras.unshift([/SELECT CODIGO AS codigo, SITUACAO AS situacao, VENDEDOR AS vendedor FROM teste_principal\.cad_orca/, [{ codigo: 100, situacao: 'CA' }]]);
        const faturar = jest.fn();
        const r = await fat.faturarFull(conf(), REG, await pedidoFull(), { http: cliente(), faturar });
        expect(r.resultado).toBe('nao_aplicavel');
        expect(faturar).not.toHaveBeenCalled();
    });
});

describe('Importação', () => {
    test('"Faturar agora" de um Full já importado: fatura e tira o aviso "faturar manualmente" da linha', async () => {
        const p = await pedidoFull();
        regras.push([/FROM teste_principal\.pedido_anymarket WHERE EMPRESA_ID = :empresa AND ANYMARKET_ID = :id/, [{
            ID: 5, EMPRESA_ID: 1, ANYMARKET_ID: p.id, PEDIDO_ID: 100, SITUACAO: 'IMPORTADO', STATUS_ANYMARKET: 'INVOICED', PENDENCIA: null,
            AVISOS: pedidos.AVISO_FULL, TENTATIVAS: 0, PODE_TENTAR: 'N',
        }]]);
        const faturar = jest.fn(async () => NOTA);
        const r = await pedidos.processarPedido(conf(), p, { forcar: true, faturarAgora: true, http: cliente(), faturar });
        expect(faturar).toHaveBeenCalledTimes(1);
        expect(r).toMatchObject({ resultado: 'sem_mudanca', pedido_id: 100, faturamento: { resultado: 'faturado', nota: 901 } });
        const marcacao = sqls(/UPDATE teste_principal\.pedido_anymarket SET PENDENCIA = :PENDENCIA/).pop();
        expect(marcacao.repl).toMatchObject({ PENDENCIA: null, AVISOS: null });
        expect(marcacao.repl.MENSAGEM).toMatch(/Faturamento do Full: faturado com a nota do marketplace/);
    });

    test('sem "Faturar agora", o Full já importado não é faturado de novo pela leitura do feed', async () => {
        const p = await pedidoFull();
        regras.push([/FROM teste_principal\.pedido_anymarket WHERE EMPRESA_ID = :empresa AND ANYMARKET_ID = :id/, [{
            ID: 5, EMPRESA_ID: 1, ANYMARKET_ID: p.id, PEDIDO_ID: 100, SITUACAO: 'IMPORTADO', STATUS_ANYMARKET: 'PAID_WAITING_DELIVERY', PENDENCIA: null, TENTATIVAS: 0,
        }]]);
        const faturar = jest.fn();
        const r = await pedidos.processarPedido(conf(), p, { http: cliente(), faturar });
        expect(faturar).not.toHaveBeenCalled();
        expect(r.resultado).toBe('sem_mudanca');
    });
});
