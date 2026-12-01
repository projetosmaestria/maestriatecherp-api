/*
 * Magento 2 — etapas 3, 4 e 5 (sem banco; a loja é o simulador demo/magento2_simulado.js em porta aleatória de 127.0.0.1):
 *   estoque (cálculo por setor e por opção — defeito 7 —, is_in_stock pelo saldo, MSI × legado), preço (base, promoção com
 *   datas reais, grupos por POST sem apagar os outros — defeito 9 —, código do grupo), fila (tentativas, espera, esgotada,
 *   renovação, grupos por objeto), retorno (nota → comentário + fatura + envio, NF-e pendente, cancelamento, entity_id),
 *   gancho do preço (services/precos/extensoes.js), cancelamento da tela de Vendas e as rotas da fila (403/404/422/409/auditoria).
 * Rodar: npx jest test/geral/magento2_fila.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, o = {}) => {
    executadas.push({ sql, repl: o.replacements || {}, transaction: o.transaction });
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
jest.mock('../../utils/helper.util', () => ({
    ...jest.requireActual('../../utils/helper.util'),
    verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1) }));
jest.mock('../../services/integracao/magento2/log', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));

const helper = require('../../utils/helper.util');
const notificacao = require('../../utils/notificacao');
const auditoria = require('../../utils/auditoria');
const http = require('../../services/integracao/magento2/cliente_http');
const estoque = require('../../services/integracao/magento2/estoque');
const precos = require('../../services/integracao/magento2/precos');
const fila = require('../../services/integracao/magento2/fila');
const retorno = require('../../services/integracao/magento2/retorno');
const extensoes = require('../../services/precos/extensoes');
const filaCtl = require('../../controllers/integracao/magento2_fila');
const simulador = require('../../demo/magento2_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlRest: `http://127.0.0.1:${porta}/rest/V1`, autenticacao: 'BEARER', token: simulador.TOKEN, oauth: {},
    modoEstoque: 'LEGADO', fonteEstoque: '', calculoEstoque: 'ESTOQUE_ATUAL', formulaEstoque: '', integrarEstoque: true, integrarPreco: true,
    enviarFatura: true, comentarioFaturado: true, statusFaturado: '', notificarCliente: true, enviarRastreio: true, enviadoAoFaturar: false, enviarCancelamento: true,
    ...extra,
});
const cliente = (c) => http.criarCliente(c, { esperar: jest.fn() });
const estado = () => sim.estado().dados;
const chamadas = () => sim.estado().chamadas;
const pedir = (fn, req) => new Promise((ok) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
    Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
});

beforeEach(async () => {
    jest.clearAllMocks();
    regras.length = 0;
    executadas.length = 0;
    helper.verificarPermissao.mockImplementation(async () => true);
    await fetch(`http://127.0.0.1:${porta}/_simulador/reiniciar`, { method: 'POST' });
});

// ------------------------------------------------------------------------------------------------ estoque

describe('Estoque', () => {
    const skus = new Map([[101, ['MAG-CAM-001']], [102, ['MAG-CAL-002']], [103, []]]);

    test('"Estoque atual" usa o saldo do setor (funEstoqueAtual), não a fórmula customizada (defeito 7 do desktop)', () => {
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_ATUAL', formulaEstoque: 'funProdVenda' }))).toBe('funEstoqueAtual');
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_REAL' }))).toBeNull();
        // MSI: a loja já reserva os pedidos dela; o estoque real os descontaria de novo → saldo atual (decisão de 20/11/2026)
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_REAL', modoEstoque: 'MSI' }))).toBe('funEstoqueAtual');
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO', modoEstoque: 'MSI', formulaEstoque: 'funEstoqueAtual - funProdVenda' }))).toBe('funEstoqueAtual - funProdVenda');
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO', formulaEstoque: 'funEstoqueAtual - funProdVenda' }))).toBe('funEstoqueAtual - funProdVenda');
        expect(() => estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO', formulaEstoque: '' }))).toThrow(/fórmula de estoque customizada/);
    });

    test('legado: soma dos setores pela rotina de estoque, negativo vira 0 e is_in_stock pelo saldo', async () => {
        const estoqueReal = jest.fn(async (produto, setor, empresa, entSai, formula) => {
            expect(formula).toBe('funEstoqueAtual');
            expect(empresa).toBe(1);
            return produto === 101 ? (setor === 1 ? 4 : 3.5) : (setor === 1 ? -2 : 1);
        });
        const r = await estoque.enviar(conf(), cliente(conf()), [101, 102, 103], { skus, setores: [1, 2], estoqueReal });
        expect(estoqueReal).toHaveBeenCalledTimes(4);
        expect(estado().estoque['MAG-CAM-001']).toMatchObject({ qty: 7.5, is_in_stock: true });
        expect(estado().estoque['MAG-CAL-002']).toMatchObject({ qty: 0, is_in_stock: false });
        expect(r.get(101)).toMatchObject({ ok: true, quantidade: 7.5 });
        expect(r.get(103)).toMatchObject({ ok: true, nada: true });
    });

    test('MSI: source-items na fonte configurada, em lote, com status pelo saldo', async () => {
        const c = conf({ modoEstoque: 'MSI', fonteEstoque: 'cd_curitiba' });
        await estoque.enviar(c, cliente(c), [101, 102], { skus, setores: [1], estoqueReal: async (p) => (p === 101 ? 9 : 0) });
        const itens = estado().itensFonte.filter((i) => i.source_code === 'cd_curitiba');
        expect(itens).toEqual(expect.arrayContaining([
            expect.objectContaining({ sku: 'MAG-CAM-001', quantity: 9, status: 1 }), expect.objectContaining({ sku: 'MAG-CAL-002', quantity: 0, status: 0 }),
        ]));
        expect(chamadas().filter((x) => x.rota === 'inventory/source-items')).toHaveLength(1);
    });

    test('sem setor de estoque nada é enviado (não zera a loja): erro de configuração', async () => {
        await expect(estoque.enviar(conf(), cliente(conf()), [101], { skus, setores: [] })).rejects.toMatchObject({ configuracao: true });
        expect(chamadas()).toHaveLength(0);
    });

    test('SKU que não existe na loja é erro só daquele produto', async () => {
        const r = await estoque.enviar(conf(), cliente(conf()), [101, 104], { skus: new Map([[101, ['MAG-CAM-001']], [104, ['NAO-EXISTE']]]), setores: [1], estoqueReal: async () => 2 });
        expect(r.get(101).ok).toBe(true);
        expect(r.get(104)).toMatchObject({ ok: false });
        expect(r.get(104).mensagem).toMatch(/NAO-EXISTE/);
    });
});

// ------------------------------------------------------------------------------------------------ preço

describe('Preço', () => {
    const ctx = (linhas, extra = {}) => ({ produto: { codigo: 101, indexado: false }, indice: 0, linhas, ...extra });
    const linha = (tabela, preco, extra = {}) => ({ TABELA: tabela, PRECO: preco, PROMOCAO: 0, VALID_PROM: '1899-12-30', PROMOCIONAL_MARCADO: 'N', ...extra });

    test('promoção marcada e dentro da validade vira special_price com a data final; vencida não vai', () => {
        const ativa = precos.montar(ctx([linha(1, 100, { PROMOCAO: 80, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-31' })]), ['A'], { base: 1, grupos: [] }, { hoje: '2026-11-20' });
        expect(ativa.base).toEqual([{ sku: 'A', price: 100, store_id: 0 }]);
        expect(ativa.especiais).toEqual([{ sku: 'A', price: 80, store_id: 0, price_to: '2026-12-31 23:59:59' }]);
        const vencida = precos.montar(ctx([linha(1, 100, { PROMOCAO: 80, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-11-01' })]), ['A'], { base: 1, grupos: [] }, { hoje: '2026-11-20' });
        expect(vencida.especiais).toEqual([]);
        expect(vencida.semPromocao).toBe(true);
    });

    test('produto indexado: preço pelo índice do serviço de preços; preço zerado não é enviado', () => {
        const m = precos.montar(ctx([linha(1, 10)], { produto: { indexado: true }, indice: 5.5 }), ['A'], { base: 1, grupos: [] });
        expect(m.base[0].price).toBe(55);
        expect(precos.montar(ctx([linha(1, 0)]), ['A'], { base: 1, grupos: [] }).problemas[0]).toMatch(/zerado/);
        expect(precos.montar(ctx([]), ['A'], { base: 1, grupos: [] }).problemas[0]).toMatch(/não tem preço na tabela 1/);
    });

    test('envio: base em lote, promoção, grupo pelo código (número vira código) e tier-prices por POST sem apagar os outros', async () => {
        const c = conf();
        estado().precosGrupo.push({ sku: 'MAG-CAM-001', price: 40, price_type: 'fixed', website_id: 0, customer_group: 'Retailer', quantity: 10 });
        const contexto = async () => new Map([[101, ctx([linha(1, 70, { PROMOCAO: 59.9, PROMOCIONAL_MARCADO: 'S' }), linha(2, 65)])]]);
        const r = await precos.enviar(c, cliente(c), [101], { skus: new Map([[101, ['MAG-CAM-001']]]), tabelas: [{ tabela: 1, grupo: '' }, { tabela: 2, grupo: '2' }], contexto, hoje: '2026-11-20' });
        expect(r.get(101)).toMatchObject({ ok: true });
        expect(estado().produtos.find((p) => p.sku === 'MAG-CAM-001').price).toBe(70);
        expect(estado().especiais).toEqual([expect.objectContaining({ sku: 'MAG-CAM-001', price: 59.9, price_from: '2026-11-20 00:00:00' })]);
        expect(estado().precosGrupo).toEqual(expect.arrayContaining([
            expect.objectContaining({ customer_group: 'Retailer', quantity: 10 }), expect.objectContaining({ customer_group: 'Wholesale', price: 65, quantity: 1 }),
        ]));
        expect(chamadas().some((x) => x.rota === 'products/tier-prices' && x.metodo === 'PUT')).toBe(false);
        expect(chamadas().some((x) => x.rota === 'customerGroups/2')).toBe(true);

        // 2º envio no dia seguinte, mesma promoção: a data inicial não muda (o desktop punha "agora" a cada envio)
        await precos.enviar(c, cliente(c), [101], { skus: new Map([[101, ['MAG-CAM-001']]]), tabelas: [{ tabela: 1, grupo: '' }], contexto, hoje: '2026-11-21' });
        expect(estado().especiais).toEqual([expect.objectContaining({ price_from: '2026-11-20 00:00:00' })]);

        // promoção desmarcada no SAX: a da loja é removida
        const semPromo = async () => new Map([[101, ctx([linha(1, 70)])]]);
        await precos.enviar(c, cliente(c), [101], { skus: new Map([[101, ['MAG-CAM-001']]]), tabelas: [{ tabela: 1, grupo: '' }], contexto: semPromo, hoje: '2026-11-22' });
        expect(estado().especiais).toEqual([]);
    });

    test('grupo que não existe na loja e SKU recusado viram mensagem; sem tabela é erro de configuração', async () => {
        const c = conf();
        const contexto = async () => new Map([[101, ctx([linha(1, 70)])], [105, ctx([linha(1, 30)])]]);
        const r = await precos.enviar(c, cliente(c), [101, 105], { skus: new Map([[101, ['MAG-CAM-001']], [105, ['NAO-EXISTE']]]), tabelas: [{ tabela: 1, grupo: '' }, { tabela: 1, grupo: '99' }], contexto });
        expect(r.get(101).mensagem).toMatch(/grupo de cliente 99 não existe/);
        expect(r.get(105)).toMatchObject({ ok: false });
        await expect(precos.enviar(c, cliente(c), [101], { tabelas: [], contexto })).rejects.toMatchObject({ configuracao: true });
    });
});

// ------------------------------------------------------------------------------------------------ fila

describe('Fila: tentativas', () => {
    const p = (extra = {}) => ({ id: 1, objeto: 'ESTOQUE_PRODUTO', id_objeto: 5, empresa: 1, data_cadastro: '2026-11-20 10:00:00', resultado: null, conteudo: '', data_integracao: null, ...extra });
    const json = (o) => JSON.stringify({ cadastro: '2026-11-20 10:00:00', ...o });

    test('sem erro tenta já; com erro espera 5, 15, 60, 240 min; depois de 5 fica para o usuário', () => {
        const agora = Date.parse('2026-11-20T12:00:00');
        expect(fila.podeTentar(p(), { agora })).toBe(true);
        const comErro = (n, min) => p({ resultado: 'x', conteudo: json({ tentativas: n }), data_integracao: new Date(agora - min * 60000).toISOString().slice(0, 19).replace('T', ' ') });
        const local = (n, min) => { const d = new Date(agora - min * 60000); const z = (x) => String(x).padStart(2, '0'); return p({ resultado: 'x', conteudo: json({ tentativas: n }), data_integracao: `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:00` }); };
        expect(comErro).toBeDefined();
        expect(fila.podeTentar(local(1, 4), { agora })).toBe(false);
        expect(fila.podeTentar(local(1, 6), { agora })).toBe(true);
        expect(fila.podeTentar(local(2, 14), { agora })).toBe(false);
        expect(fila.podeTentar(local(4, 241), { agora })).toBe(true);
        expect(fila.situacao(local(5, 999))).toBe('esgotada');
        expect(fila.podeTentar(local(5, 999), { agora })).toBe(false);
        expect(fila.podeTentar(local(5, 999), { agora, manual: true })).toBe(true);
    });

    test('pendência renovada pelo SAX depois do erro volta a ter as 5 tentativas; só o padronizado não é enviado pela web', () => {
        expect(fila.tentativasDe(p({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-11-19 08:00:00', tentativas: 5 }) }))).toBe(0);
        expect(fila.situacao(p({ objeto: 'PRODUTO' }))).toBe('aguardando'); // catálogo pela web desde a etapa 6
        expect(fila.situacao(p({ objeto: 'PADRONIZADO' }))).toBe('catalogo');
        expect(fila.podeTentar(p({ objeto: 'FOTO_PADRONIZADO' }), { manual: true })).toBe(false);
        expect(fila.situacao(p({ resultado: 'aguardando NF-e', conteudo: json({ aguardar: true, tentativas: 0 }) }))).toBe('aguardando');
    });

    test('processar: agrupa por empresa e objeto, apaga o enviado (se não renovado) e conta o erro; empresa do desktop fica intocada', async () => {
        regras.push([/GET_LOCK/, [{ ok: 1 }]], [/FROM teste_principal\.pendencias_integracao WHERE API = 'MAGENTO2'/, [
            p({ id: 1, id_objeto: 101 }), p({ id: 2, id_objeto: 102 }), p({ id: 3, objeto: 'ESTOQUE_PRODUTO', id_objeto: 103, empresa: 2 }),
        ]]);
        const enviar = jest.spyOn(estoque, 'enviar').mockImplementation(async (c, h, produtos) => new Map(produtos.map((x) => [x, x === 101 ? { ok: true, mensagem: 'ok' } : { ok: false, mensagem: 'recusado' }])));
        const r = await fila.processar({ configuracoes: (e) => (e === 1 ? conf() : conf({ empresaId: 2, processadoPor: 'DESKTOP' })), http: () => ({}) });
        expect(enviar).toHaveBeenCalledTimes(1);
        expect(enviar.mock.calls[0][2]).toEqual([101, 102]);
        expect(r).toMatchObject({ processadas: 2, enviadas: 1, erros: 1 });
        const apagou = executadas.find((e) => /DELETE FROM teste_principal\.pendencias_integracao WHERE ID = :id AND DATA_CADASTRO = :cadastro/.test(e.sql));
        expect(apagou.repl).toEqual({ id: 1, cadastro: '2026-11-20 10:00:00' });
        const erro = executadas.find((e) => /UPDATE teste_principal\.pendencias_integracao SET RESULTADO/.test(e.sql));
        expect(erro.repl.id).toBe(2);
        expect(JSON.parse(erro.repl.json)).toMatchObject({ tentativas: 1, cadastro: '2026-11-20 10:00:00' });
        expect(executadas.some((e) => e.repl && e.repl.id === 3)).toBe(false);
        enviar.mockRestore();
    });

    test('esgotou as tentativas: uma notificação por empresa por rodada para quem tem a 433.68 e a empresa (e supervisores), sem repetir', async () => {
        const json5 = (n) => JSON.stringify({ cadastro: '2026-11-20 10:00:00', tentativas: n });
        regras.push([/GET_LOCK/, [{ ok: 1 }]], [/FROM teste_principal\.pendencias_integracao WHERE API = 'MAGENTO2'/, [
            p({ id: 1, id_objeto: 101, resultado: 'x', conteudo: json5(4) }), p({ id: 2, id_objeto: 102, resultado: 'x', conteudo: json5(4) }),
            p({ id: 3, id_objeto: 103, resultado: 'x', conteudo: json5(1) }),
        ]], [/FROM teste_publico\.cad_vend v/, [{ usuario: 5 }, { usuario: 9 }]]);
        const enviar = jest.spyOn(estoque, 'enviar').mockImplementation(async (c, h, produtos) => new Map(produtos.map((x) => [x, { ok: false, mensagem: `recusado ${x}` }])));
        const r = await fila.processar({ manual: true, configuracoes: () => conf(), http: () => ({}) });
        expect(r.notificados).toBe(2);
        expect(notificacao.criar).toHaveBeenCalledTimes(2);
        const [usuario, dados] = notificacao.criar.mock.calls[0];
        expect(usuario).toBe(5);
        expect(dados).toMatchObject({ tipo: 'MAGENTO2_FILA', link: 'param/integracoes/magento2/1' });
        expect(dados.titulo).toMatch(/2 envio\(s\)/);
        expect(dados.mensagem).toMatch(/recusado 101/);
        expect(dados.mensagem).not.toMatch(/recusado 103/);
        const sqlUsuarios = executadas.find((e) => /FROM teste_publico\.cad_vend v/.test(e.sql));
        expect(sqlUsuarios.sql).toMatch(/OPCOES = '433\.68'/);
        expect(sqlUsuarios.sql).toMatch(/usuario_filial/);
        expect(sqlUsuarios.sql).toMatch(/SUPERVISOR = 'S'/);
        expect(sqlUsuarios.repl).toEqual({ empresa: 1 });

        // Já esgotada e reenviada à mão com erro de novo: não avisa outra vez
        notificacao.criar.mockClear();
        regras.splice(1, 1, [/FROM teste_principal\.pendencias_integracao WHERE API = 'MAGENTO2'/, [p({ id: 1, id_objeto: 101, resultado: 'x', conteudo: json5(5) })]]);
        await fila.processar({ manual: true, configuracoes: () => conf(), http: () => ({}) });
        expect(notificacao.criar).not.toHaveBeenCalled();
        enviar.mockRestore();
    });

    test('erro de configuração (sem setor) vai direto para o usuário', async () => {
        regras.push([/GET_LOCK/, [{ ok: 1 }]], [/FROM teste_principal\.pendencias_integracao WHERE API = 'MAGENTO2'/, [p({ id: 9, id_objeto: 101 })]],
            [/integracao_magento2_setor_est/, []]);
        await fila.processar({ configuracoes: () => conf(), http: () => ({}) });
        const erro = executadas.find((e) => /SET RESULTADO/.test(e.sql));
        expect(JSON.parse(erro.repl.json)).toMatchObject({ tentativas: fila.MAX_TENTATIVAS, definitivo: true });
        expect(erro.repl.resultado).toMatch(/setor de estoque/);
    });
});

// ------------------------------------------------------------------------------------------------ retorno

describe('Retorno à loja (entity_id)', () => {
    const ENTITY = 1003;
    const pedidoSax = (extra = {}) => [/FROM teste_principal\.cad_orca o\s+LEFT JOIN teste_principal\.pedido_magento2/, [{
        codigo: 500, situacao: 'FI', filial: 1, magento2: 'S', magento2_id: ENTITY, id_interna: '100000103', registro: 77, empresa: 1, entity_id: ENTITY,
        increment_id: '100000103', fatura: null, envio: null, nota_avisada: null, rastreio: null, ...extra,
    }]];
    const nota = (extra = {}) => [/FROM teste_principal\.cad_nf n WHERE n\.CODIGO = :codigo/, [{ codigo: 900, pedido: 500, numero: 1234, serie: 1, chave: '4126', situacao_nfe: 'A', cancelada: 'N', transportadora: 0, emissao: '2026-11-20', ...extra }]];

    test('nota: comentário pelo entity_id, fatura quando todo faturado e envio com o número da nota; marca o pedido', async () => {
        regras.push(pedidoSax(), nota(), [/codigo_rastreamento WHERE COD_NF/, []]);
        const c = conf({ enviadoAoFaturar: true, statusFaturado: 'faturado' });
        const r = await retorno.processarNota(c, cliente(c), 900);
        expect(r.ok).toBe(true);
        const s = await (await fetch(`http://127.0.0.1:${porta}/_simulador/pedido/${ENTITY}/situacao`)).json();
        expect(s.status_histories[0].comment).toMatch(/nota fiscal 1234/);
        expect(s.total_invoiced).toBeGreaterThan(0);
        expect(s.envios[0].tracks[0]).toMatchObject({ track_number: '1234', carrier_code: 'custom' });
        expect(chamadas().every((x) => !x.rota.includes('100000103'))).toBe(true);
        const marca = executadas.find((e) => /UPDATE teste_principal\.pedido_magento2 SET RETORNO_NOTA_ID/.test(e.sql));
        expect(marca.repl).toMatchObject({ id: 77, RETORNO_NOTA_ID: 900 });
        expect(marca.repl.RETORNO_FATURA_ID).toBeTruthy();
    });

    test('loja que já faturou (gateway) não recebe outra fatura; faturamento parcial só comenta; NF-e não autorizada aguarda', async () => {
        await fetch(`http://127.0.0.1:${porta}/_simulador/pedido/${ENTITY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ total_invoiced: 99999 }) });
        regras.push(pedidoSax(), nota());
        const r = await retorno.processarNota(conf(), cliente(conf()), 900);
        expect(r.mensagem).toMatch(/já tinha a fatura/);
        expect(chamadas().some((x) => /invoice$/.test(x.rota))).toBe(false);
        regras.length = 0;
        regras.push(pedidoSax({ situacao: 'FP' }), nota());
        expect((await retorno.processarNota(conf(), cliente(conf()), 900)).mensagem).toMatch(/todo faturado/);
        regras.length = 0;
        regras.push(pedidoSax(), nota({ situacao_nfe: 'T' }));
        expect(await retorno.processarNota(conf(), cliente(conf()), 900)).toMatchObject({ ok: false, aguardar: true });
        // Nota não transmitida (N) também espera: só a autorizada é avisada (decisão de 20/11/2026)
        regras.length = 0;
        regras.push(pedidoSax(), nota({ situacao_nfe: 'N' }));
        expect(await retorno.processarNota(conf(), cliente(conf()), 900)).toMatchObject({ ok: false, aguardar: true });
    });

    test('rastreio: cria o envio e, se já existe, acrescenta o código ao envio', async () => {
        regras.push(pedidoSax(), nota({ transportadora: 3 }), [/FROM teste_principal\.codigo_rastreamento WHERE CODIGO/, [{ codigo: 40, cod: 'BR123', nf: 900, orcamento: 500 }]],
            [/cad_forn WHERE CODIGO/, [{ nome: 'Transportes Exemplo' }]]);
        const r = await retorno.processarRastreio(conf(), cliente(conf()), 40);
        expect(r.mensagem).toMatch(/envio criado/);
        const envio = estado().envios[0];
        expect(envio.tracks[0]).toMatchObject({ track_number: 'BR123', title: 'Transportes Exemplo' });
        regras.splice(0, 1, pedidoSax({ envio: String(envio.entity_id) }));
        regras.splice(2, 1, [/FROM teste_principal\.codigo_rastreamento WHERE CODIGO/, [{ codigo: 41, cod: 'BR999', nf: 900, orcamento: 500 }]]);
        const r2 = await retorno.processarRastreio(conf(), cliente(conf()), 41);
        expect(r2.mensagem).toMatch(/acrescentado/);
        expect(estado().envios[0].tracks.map((t) => t.track_number)).toEqual(['BR123', 'BR999']);
    });

    test('cancelamento: POST orders/{entity_id}/cancel; faturado na loja vira pendência definitiva', async () => {
        regras.push(pedidoSax({ situacao: 'CA' }));
        expect((await retorno.processarCancelamento(conf(), cliente(conf()), 500)).ok).toBe(true);
        expect(estado().pedidos.find((x) => x.entity_id === ENTITY).state).toBe('canceled');
        expect(chamadas().some((x) => x.metodo === 'POST' && x.rota === `orders/${ENTITY}/cancel`)).toBe(true);
        await fetch(`http://127.0.0.1:${porta}/_simulador/reiniciar`, { method: 'POST' });
        await fetch(`http://127.0.0.1:${porta}/_simulador/pedido/${ENTITY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ total_invoiced: 10 }) });
        expect(await retorno.processarCancelamento(conf(), cliente(conf()), 500)).toMatchObject({ ok: false, definitivo: true });
    });

    test('cancelamento da tela de Vendas grava a pendência STATUS_PEDIDO na transação do cancelamento, sem chamar a loja', async () => {
        regras.push([/FROM teste_principal\.pedido_magento2 p\s+JOIN teste_principal\.integracao_magento2/, [{ empresa: 1 }]]);
        expect(await retorno.aoCancelarPedido(500, 'TX-CANCEL')).toBe(true);
        const ins = executadas.find((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql));
        expect(ins.repl).toMatchObject({ id: 500, objeto: 'STATUS_PEDIDO', empresa: 1, prioridade: 15 });
        expect(ins.transaction).toBe('TX-CANCEL');
        expect(chamadas()).toHaveLength(0);
        regras.length = 0;
        expect(await retorno.aoCancelarPedido(501, 'TX')).toBe(false);
    });

    test('varredura enfileira notas, rastreios e cancelamentos ainda não avisados', async () => {
        regras.push([/JOIN teste_principal\.cad_nf n ON n\.PEDIDO = p\.PEDIDO_ID/, [{ nota: 900 }]], [/JOIN teste_principal\.codigo_rastreamento c/, [{ id: 40 }]],
            [/o\.SITUACAO = 'CA'/, [{ pedido: 501 }]]);
        expect(await retorno.varrer(conf())).toEqual({ notas: 1, rastreios: 1, cancelamentos: 1 });
        expect(executadas.find((e) => /JOIN teste_principal\.cad_nf n ON n\.PEDIDO = p\.PEDIDO_ID/.test(e.sql)).sql).toMatch(/n\.SITUACAO_NFE = 'A'/);
        const objetos = executadas.filter((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql)).map((e) => [e.repl.objeto, e.repl.id]);
        expect(objetos).toEqual([['NOTA_FISCAL', 900], ['RASTREIO_TRANSPORTADORA', 40], ['STATUS_PEDIDO', 501]]);
    });
});

// ------------------------------------------------------------------------------------------------ preço: gancho

describe('Gancho do serviço de preços', () => {
    test('preço gravado gera PRECO_PRODUTO (prioridade 6) só para as tabelas da integração, na transação de quem gravou', async () => {
        regras.push([/information_schema\.TABLES/, [{ t: 'integracao_magento2' }, { t: 'integracao_magento2_tabela_preco' }]], [/INSERT INTO teste_principal\.pendencias_integracao/, [{ affectedRows: 1 }]]);
        const tx = { sequelize: require('../../databases/sq_principal') };
        await extensoes.aoGravarPreco({ produto: 101, tabelas: [1, 1, 2], origem: 'RA', transaction: tx });
        const ins = executadas.find((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql));
        expect(ins.sql).toMatch(/'PRECO_PRODUTO', 'MAGENTO2', NOW\(\), i\.EMPRESA_ID, 6/);
        expect(ins.sql).toMatch(/INTEGRAR_PRECO, 'S'\) <> 'N'/);
        expect(ins.repl).toEqual({ produto: 101, grade: 0, tabelas: [1, 2] });
        expect(ins.sql).toMatch(/p\.CODIGO = :produto/);
        expect(ins.transaction).toBe(tx);
    });

    test('preço de grade (etapa 6): põe na fila o preço de cada variação da grade marcada', async () => {
        regras.push([/information_schema\.TABLES/, [{ t: 'integracao_magento2' }, { t: 'integracao_magento2_tabela_preco' }]], [/INSERT INTO teste_principal\.pendencias_integracao/, [{ affectedRows: 3 }]]);
        const n = await extensoes.aoGravarPreco({ grade: 40, tabelas: [1], origem: 'G', transaction: { sequelize: require('../../databases/sq_principal') } });
        const ins = executadas.find((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql));
        expect(n).toBe(3);
        expect(ins.sql).toMatch(/p\.GRADE = :grade/);
        expect(ins.sql).toMatch(/grade_magento2_filial gf WHERE gf\.GRADE_ID = p\.GRADE/);
        expect(ins.repl).toMatchObject({ grade: 40, tabelas: [1] });
    });

    test('falha ao gravar a pendência não interrompe a gravação do preço', async () => {
        const db = require('../../databases/sq_principal');
        db.query.mockImplementationOnce(async () => { throw new Error('tabela travada'); });
        const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
        await expect(extensoes.aoGravarPreco({ produto: 101, tabelas: [1], transaction: null })).resolves.toBe(0);
        erro.mockRestore();
        expect(await extensoes.aoGravarPreco({ grade: 3, tabelas: [1] })).toBe(0);
    });
});

// ------------------------------------------------------------------------------------------------ rotas da fila

describe('Rotas da fila', () => {
    const linhaFila = (extra = {}) => ({ id: 1, objeto: 'ESTOQUE_PRODUTO', id_objeto: 101, empresa: 1, data_cadastro: '2026-11-20 10:00:00', resultado: 'erro', conteudo: '', ...extra });
    const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

    test('403 sem as permissões (consultar 1014.01/315.01, enviar 433.68, excluir 433.70), sem gravar', async () => {
        negar('1014.01', '315.01', '433.68', '433.70');
        expect((await pedir(filaCtl.listar, { params: { id: '1' } })).status).toBe(403);
        const r = await pedir(filaCtl.reenviar, { params: { id: '1' }, body: { ids: [1] } });
        expect(r.status).toBe(403);
        expect(r.corpo.message).toMatch(/433\.68/);
        expect((await pedir(filaCtl.excluir, { params: { id: '1' }, body: { ids: [1] } })).corpo.message).toMatch(/433\.70/);
        expect((await pedir(filaCtl.conferir, { params: { id: '1' } })).status).toBe(403);
        expect(executadas.some((e) => /^\s*(INSERT|UPDATE|DELETE)/i.test(e.sql))).toBe(false);
        expect(auditoria.registrar).not.toHaveBeenCalled();
    });

    test('404 empresa não liberada; 422 sem pendências escolhidas', async () => {
        expect((await pedir(filaCtl.listar, { params: { id: '2' } })).status).toBe(404);
        expect((await pedir(filaCtl.excluir, { params: { id: '2' }, body: { ids: [1] } })).status).toBe(404);
        const r = await pedir(filaCtl.reenviar, { params: { id: '1' }, body: { ids: [] } });
        expect(r.status).toBe(422);
        expect(r.corpo.erros).toHaveLength(1);
    });

    test('reenviar pendência de serviço padronizado (ainda do desktop): 409 e nada é enviado', async () => {
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'MAGENTO2' AND EMPRESA_ID = :empresa AND ID IN/, [linhaFila({ objeto: 'FOTO_PADRONIZADO' })]]);
        const r = await pedir(filaCtl.reenviar, { params: { id: '1' }, body: { ids: [1] } });
        expect(r.status).toBe(409);
        expect(r.corpo.message).toMatch(/padronizado/);
    });

    test('excluir: tudo ou nada (404 se uma sumiu) e auditoria de cada uma; nota excluída fica marcada como avisada', async () => {
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'MAGENTO2' AND EMPRESA_ID = :empresa AND ID IN/, [linhaFila()]]);
        expect((await pedir(filaCtl.excluir, { params: { id: '1' }, body: { ids: [1, 2] } })).status).toBe(404);
        expect(executadas.some((e) => /DELETE/.test(e.sql))).toBe(false);
        regras.length = 0;
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'MAGENTO2' AND EMPRESA_ID = :empresa AND ID IN/, [linhaFila(), linhaFila({ id: 2, objeto: 'NOTA_FISCAL', id_objeto: 900 })]]);
        const r = await pedir(filaCtl.excluir, { params: { id: '1' }, body: { ids: [1, 2] } });
        expect(r.status).toBe(200);
        expect(executadas.some((e) => /SET p\.RETORNO_NOTA_ID/.test(e.sql) && e.repl.id === 900)).toBe(true);
        expect(executadas.some((e) => /DELETE FROM teste_principal\.pendencias_integracao WHERE API = 'MAGENTO2' AND ID IN/.test(e.sql))).toBe(true);
        expect(auditoria.registrar).toHaveBeenCalledTimes(2);
        expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'pendencias_integracao', acao: 'E', registroId: 1, depois: null });
        expect(auditoria.registrar.mock.calls[0][1].rotulos).toBeDefined();
    });

    test('empresa processada pelo desktop: enviar responde 409', async () => {
        regras.push([/FROM teste_principal\.integracao_magento2\s+WHERE EMPRESA_ID/, [{ ID: 10, EMPRESA_ID: 1, ATIVO: 'S', PROCESSADO_POR: null, URL: 'http://127.0.0.1:1' }]]);
        expect((await pedir(filaCtl.enviar, { params: { id: '1' } })).status).toBe(409);
    });
});
