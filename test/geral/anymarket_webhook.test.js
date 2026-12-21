/*
 * AnyMarket — etapa 4: notificações em tempo real (webhook), sem banco. A AnyMarket é o simulador
 * demo/anymarket_simulado.js em porta aleatória de 127.0.0.1; o SAX que recebe é um express com a rota pública real.
 *   endereço (HTTPS ou a própria máquina, com o CNPJ), ativar/atualizar/recriar/desativar a regra na AnyMarket, códigos
 *   cifrados com o token, identificação (chave desconhecida 404, código errado 401), resposta antes de processar,
 *   notificação ignorada (desktop, outro tipo, sem id), fila sem repetir o pedido, trava por pedido, 403 sem permissão e
 *   o caminho completo: pedido criado na AnyMarket → notificação → pedido lido e processado.
 * Rodar: npx jest test/geral/anymarket_webhook.test.js
 */
process.env.ANYMARKET_CHAVE_CRIPTOGRAFIA = 'b'.repeat(64);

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
    ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', atual: () => ({ cnpj: '' }),
}));
jest.mock('../../utils/helper.util', () => ({
    ...jest.requireActual('../../utils/helper.util'),
    verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1), permitidas: jest.fn(async () => [1]) }));
jest.mock('../../services/integracao/anymarket/log', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1 })) }));

const express = require('express');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const configuracao = require('../../services/integracao/anymarket/configuracao');
const webhook = require('../../services/integracao/anymarket/webhook');
const pedidos = require('../../services/integracao/anymarket/pedidos');
const ctl = require('../../controllers/integracao/anymarket_webhook');
const simulador = require('../../demo/anymarket_simulado');

let sim;
let porta;
let sax;
let portaSax;
let linhaDb;
const ENV_ANTES = process.env.API_URL_PUBLICA;

beforeAll(async () => {
    sim = simulador.criar();
    porta = await sim.ouvir(0);
    const app = express();
    app.use(express.json());
    app.post('/integracao/anymarket/webhook/:chave', (req, res) => ctl.receber(req, res));
    await new Promise((ok) => { sax = app.listen(0, '127.0.0.1', ok); });
    portaSax = sax.address().port;
});
afterAll(async () => {
    await sim.fechar();
    await new Promise((ok) => sax.close(ok));
    process.env.API_URL_PUBLICA = ENV_ANTES;
});

const LINHA = () => ({
    ID: 10, EMPRESA_ID: 1, ATIVO: 'S', PROCESSADO_POR: 'WEB', URL: `http://127.0.0.1:${porta}`, TOKEN: '',
    CREDENCIAIS_WEB: configuracao.cifrarCredenciais(1, { token: simulador.TOKEN }), SINCRONIZAR_PEDIDOS: 'S', SINCRONIZAR_PEDIDOS_FULFILLMENT: 'N',
});
const credenciais = () => configuracao.decifrarCredenciais(1, linhaDb.CREDENCIAIS_WEB);
const conf = async () => configuracao.configuracao(1);
const estado = () => sim.estado().dados;
const sqls = (re) => executadas.filter((e) => re.test(e.sql));
const resposta = () => {
    const r = { statusCode: 200, corpo: null };
    r.status = (c) => { r.statusCode = c; return r; };
    r.json = (b) => { r.corpo = b; return r; };
    return r;
};

beforeEach(async () => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
    regras.length = 0;
    executadas.length = 0;
    webhook._interno.cacheChaves.clear();
    webhook._interno.filas.clear();
    process.env.API_URL_PUBLICA = `http://127.0.0.1:${portaSax}`;
    await fetch(`http://127.0.0.1:${porta}/_simulador/reiniciar`, { method: 'POST' });
    linhaDb = LINHA();
    regras.push([/information_schema\.COLUMNS/, [{ n: 0 }]]);
    regras.push([/FROM teste_principal\.integracao_anymarket_setor_est|FROM teste_principal\.vendedores_sax_anymarket/, []]);
    regras.push([/SELECT EMPRESA_ID, CREDENCIAIS_WEB FROM teste_principal\.integracao_anymarket/, () => [linhaDb]]);
    regras.push([/FROM teste_principal\.integracao_anymarket\s/, () => [linhaDb]]);
    regras.push([/UPDATE teste_principal\.integracao_anymarket SET CREDENCIAIS_WEB/, (r) => { linhaDb.CREDENCIAIS_WEB = r.c; return [[], 1]; }]);
});

describe('Endereço', () => {
    test('precisa do endereço público em HTTPS (ou a própria máquina, para o demo) e leva o CNPJ quando há várias empresas', () => {
        expect(webhook.disponibilidade({}).disponivel).toBe(false);
        expect(webhook.disponibilidade({ API_URL_PUBLICA: 'http://api.cliente.com.br' }).motivo).toMatch(/HTTPS/);
        expect(webhook.disponibilidade({ API_URL_PUBLICA: 'https://api.xkey.com.br/' }).disponivel).toBe(true);
        expect(webhook.endereco('a'.repeat(32), '12.345.678/0001-90', { API_URL_PUBLICA: 'https://api.xkey.com.br/' }))
            .toBe(`https://api.xkey.com.br/cnpj/12345678000190/integracao/anymarket/webhook/${'a'.repeat(32)}`);
        expect(webhook.endereco('a'.repeat(32), '', { API_URL_PUBLICA: 'https://api.xkey.com.br' })).toBe(`https://api.xkey.com.br/integracao/anymarket/webhook/${'a'.repeat(32)}`);
    });
});

describe('Regra na AnyMarket', () => {
    test('ativar cadastra a regra PUSH de pedidos com o código no cabeçalho e guarda tudo cifrado com o token', async () => {
        const r = await webhook.ativar(await conf());
        const [regra] = estado().regras;
        expect(regra).toMatchObject({ name: webhook.NOME_REGRA, notificationEngine: 'PUSH', urlNotification: r.url, authentication: { type: 'HEADER', name: webhook.CABECALHO } });
        expect(regra.notifications[0]).toMatchObject({ notificationType: 'ORDER', fulfillment: false });
        expect(regra.notifications[0].eventTypes).toEqual(expect.arrayContaining(['PAID_WAITING_SHIP', 'CANCELED', 'INVOICED']));
        const c = credenciais();
        expect(c.token).toBe(simulador.TOKEN);
        expect(c.webhook_chave).toMatch(/^[a-f0-9]{32}$/);
        expect(regra.authentication.token).toBe(c.webhook_token);
        expect(c.webhook_regra).toBe(String(regra.id));
        expect(r.url).toBe(`http://127.0.0.1:${portaSax}/integracao/anymarket/webhook/${c.webhook_chave}`);
        expect(linhaDb.CREDENCIAIS_WEB).not.toContain(c.webhook_token);
        expect(configuracao.paraTela(await conf(), linhaDb)).toMatchObject({ webhook_ativo: true, possui_token: true });
    });

    test('ativar de novo atualiza a mesma regra (com o Full conforme a configuração) e recria a que foi apagada lá', async () => {
        await webhook.ativar(await conf());
        const id = estado().regras[0].id;
        linhaDb.SINCRONIZAR_PEDIDOS_FULFILLMENT = 'S';
        await webhook.ativar(await conf());
        expect(estado().regras).toHaveLength(1);
        expect(estado().regras[0]).toMatchObject({ id, notifications: [expect.objectContaining({ fulfillment: true })] });
        await fetch(`http://127.0.0.1:${porta}/v2/callbacks/rules/${id}`, { method: 'DELETE', headers: { gumgaToken: simulador.TOKEN } });
        expect((await webhook.situacao(await conf())).na_anymarket).toBe(false);
        await webhook.ativar(await conf());
        expect(estado().regras).toHaveLength(1);
        expect(String(estado().regras[0].id)).toBe(credenciais().webhook_regra);
        expect((await webhook.situacao(await conf())).na_anymarket).toBe(true);
    });

    test('não ativa sem endereço em HTTPS, com a integração do desktop ou desligada', async () => {
        process.env.API_URL_PUBLICA = 'http://api.cliente.com.br';
        await expect(webhook.ativar(await conf())).rejects.toThrow(/HTTPS/);
        process.env.API_URL_PUBLICA = `http://127.0.0.1:${portaSax}`;
        linhaDb.PROCESSADO_POR = null;
        await expect(webhook.ativar(await conf())).rejects.toThrow(/processada pelo SAX Web/);
        linhaDb.PROCESSADO_POR = 'WEB'; linhaDb.ATIVO = 'N';
        await expect(webhook.ativar(await conf())).rejects.toThrow(/ligada/);
        expect(estado().regras).toHaveLength(0);
    });

    test('desativar apaga a regra lá e os códigos aqui; o token continua', async () => {
        await webhook.ativar(await conf());
        expect(await webhook.desativar(await conf())).toEqual({ ativo: false });
        expect(estado().regras).toHaveLength(0);
        expect(credenciais()).toEqual({ token: simulador.TOKEN });
        // a regra que já não existe lá não impede
        await webhook.ativar(await conf());
        estado().regras.length = 0;
        await expect(webhook.desativar(await conf())).resolves.toEqual({ ativo: false });
    });

    test('ativar e desativar pela tela: 403 sem permissão, log da troca e situação sem segredos', async () => {
        helper.verificarPermissao.mockResolvedValue(false);
        let res = resposta();
        await ctl.ativar({ params: { id: '1' }, userId: 7 }, res);
        expect(res.statusCode).toBe(403);
        expect(res.corpo.message).toMatch(/1014\.03/);
        helper.verificarPermissao.mockResolvedValue(true);
        res = resposta();
        await ctl.ativar({ params: { id: '1' }, userId: 7 }, res);
        expect(res.statusCode).toBe(200);
        expect(res.corpo.data).toMatchObject({ ativo: true, disponivel: true });
        expect(JSON.stringify(res.corpo)).not.toContain(credenciais().webhook_token);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ antes: { webhook: 'Desativadas' }, depois: { webhook: 'Ativas' } }));
        res = resposta();
        await ctl.situacao({ params: { id: '2' }, userId: 7 }, res);
        expect(res.statusCode).toBe(404);
        res = resposta();
        await ctl.desativar({ params: { id: '1' }, userId: 7 }, res);
        expect(res.corpo.data.ativo).toBe(false);
    });
});

describe('Recebimento', () => {
    const postar = (chave, corpo, token) => fetch(`http://127.0.0.1:${portaSax}/integracao/anymarket/webhook/${chave}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { [webhook.CABECALHO]: token } : {}) }, body: JSON.stringify(corpo),
    });

    test('chave desconhecida 404, código errado 401; o certo responde 200 antes de processar', async () => {
        // pedido criado antes de ativar: a AnyMarket não avisa; a notificação é postada pelo teste
        const p = (await (await fetch(`http://127.0.0.1:${porta}/_simulador/pedido`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json());
        await webhook.ativar(await conf());
        const { webhook_chave: chave, webhook_token: token } = credenciais();
        let liberar;
        const processar = jest.spyOn(pedidos, 'processarPedido').mockImplementation(() => new Promise((ok) => { liberar = () => ok({ resultado: 'importado' }); }));
        expect((await postar('f'.repeat(32), { type: 'ORDER', content: { id: p.id } }, token)).status).toBe(404);
        expect((await postar(chave, { type: 'ORDER', content: { id: p.id } }, 'errado')).status).toBe(401);
        expect((await postar(chave, { type: 'ORDER', content: { id: p.id } })).status).toBe(401);
        const r = await postar(chave, { type: 'ORDER', event: 'PAID_WAITING_SHIP', content: { id: String(p.id) } }, token);
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ recebido: true });
        await new Promise((ok) => setTimeout(ok, 50));
        expect(processar).toHaveBeenCalledTimes(1);
        liberar();
        await webhook.aguardar(1);
        expect(processar.mock.calls[0][1]).toMatchObject({ id: p.id, status: 'PAID_WAITING_SHIP' });
    });

    test('pedido novo ganha a linha "Aguardando" para a rotina retomar; desktop, outro tipo e sem id são ignorados', async () => {
        const processar = jest.spyOn(pedidos, 'processarPedido').mockResolvedValue({ resultado: 'importado' });
        const c = await conf();
        c.webhook = { chave: 'x', token: 'y', regra: '1' };
        expect(await webhook.notificacao({ ...c, processadoPor: 'DESKTOP' }, { type: 'ORDER', content: { id: 1 } })).toMatchObject({ resultado: 'ignorado', motivo: /desktop/ });
        expect(await webhook.notificacao({ ...c, ativo: false }, { type: 'ORDER', content: { id: 1 } })).toMatchObject({ resultado: 'ignorado' });
        expect(await webhook.notificacao(c, { type: 'PRODUCT', content: { id: 1 } })).toMatchObject({ resultado: 'ignorado', motivo: /PRODUCT/ });
        expect(await webhook.notificacao(c, { type: 'ORDER', content: {} })).toMatchObject({ resultado: 'ignorado' });
        expect(sqls(/INSERT INTO teste_principal\.pedido_anymarket/)).toHaveLength(0);
        expect(await webhook.notificacao(c, { type: 'ORDER', content: { id: '99' } })).toEqual({ resultado: 'na_fila', id: 99 });
        const [ins] = sqls(/INSERT INTO teste_principal\.pedido_anymarket/);
        expect(ins.sql).toMatch(/'AGUARDANDO'/);
        expect(ins.sql).toMatch(/ON DUPLICATE KEY UPDATE ID = ID/);
        expect(ins.repl).toMatchObject({ empresa: 1, id: 99 });
        await webhook.aguardar(1);
        // 99 não existe no simulador: a linha que só tinha a notificação é descartada
        expect(processar).not.toHaveBeenCalled();
        expect(sqls(/SET SITUACAO = 'DESCARTADO'.*STATUS_ANYMARKET IS NULL/s)).toHaveLength(1);
    });

    test('a mesma notificação repetida enquanto o pedido espera a vez não é lida duas vezes', async () => {
        const processar = jest.spyOn(pedidos, 'processarPedido').mockResolvedValue({ resultado: 'importado' });
        const p = await (await fetch(`http://127.0.0.1:${porta}/_simulador/pedido`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
        const c = await conf();
        await Promise.all([1, 2, 3].map(() => webhook.notificacao(c, { type: 'ORDER', content: { id: p.id } })));
        await webhook.aguardar(1);
        expect(processar).toHaveBeenCalledTimes(1);
    });

    test('a rotina de 5 minutos retoma a notificação que não chegou a ler o pedido', async () => {
        jest.spyOn(pedidos, 'processarPedido');
        regras.unshift([/SELECT ANYMARKET_ID AS id, FEED_TOKEN AS token FROM teste_principal\.pedido_anymarket/, []]);
        await pedidos.importar({ ...(await conf()), importarPagos: true }, { http: { chamar: async () => [] } }).catch(() => null);
        const [q] = sqls(/SELECT ANYMARKET_ID AS id, FEED_TOKEN AS token/);
        expect(q.sql).toMatch(/SITUACAO = 'AGUARDANDO' AND STATUS_ANYMARKET IS NULL AND DATA_ATUALIZACAO < NOW\(\) - INTERVAL 2 MINUTE/);
    });

    test('caminho completo: pedido criado na AnyMarket → notificação → pedido lido e processado pela mesma rotina', async () => {
        const processar = jest.spyOn(pedidos, 'processarPedido').mockResolvedValue({ resultado: 'importado' });
        await webhook.ativar(await conf());
        const p = await (await fetch(`http://127.0.0.1:${porta}/_simulador/pedido`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'PENDING' }) })).json();
        await webhook.aguardar(1);
        expect(estado().notificacoes).toEqual([expect.objectContaining({ pedido: p.id, evento: 'PENDING', status: 200 })]);
        expect(processar).toHaveBeenCalledWith(expect.objectContaining({ empresaId: 1 }), expect.objectContaining({ id: p.id, status: 'PENDING' }), expect.anything());
        // pedido pago: nova notificação, novo processamento
        await fetch(`http://127.0.0.1:${porta}/_simulador/pedido/${p.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'PAID_WAITING_SHIP' }) });
        await webhook.aguardar(1);
        expect(processar).toHaveBeenCalledTimes(2);
        expect(processar.mock.calls[1][1].status).toBe('PAID_WAITING_SHIP');
        // pedido Full sem "Importar os pedidos do Full": a regra não manda
        await fetch(`http://127.0.0.1:${porta}/_simulador/pedido`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fulfillment: true, status: 'INVOICED' }) });
        expect(estado().notificacoes).toHaveLength(2);
    });
});

describe('Usuário da gravação sem login', () => {
    test('o logado; sem login, o vendedor do pedido; sem vendedor, o primeiro supervisor ativo (o pedido tem chave estrangeira para cad_vend)', async () => {
        regras.unshift([/FROM teste_publico\.cad_vend WHERE SUPERVISOR = 'S'/, [{ codigo: 3 }]]);
        expect(await pedidos.usuarioDaGravacao({ req: { userId: 7 } }, 5)).toBe(7);
        expect(await pedidos.usuarioDaGravacao({}, 5)).toBe(5);
        expect(await pedidos.usuarioDaGravacao({}, 0)).toBe(3);
        expect(sqls(/SUPERVISOR = 'S' AND IFNULL\(ATIVO, 'S'\) = 'S'/)).toHaveLength(1);
    });
});

describe('Trava por pedido', () => {
    test('a notificação e o feed do mesmo pedido não processam juntos', async () => {
        const c = { ...(await conf()), empresaId: 1 };
        const ordem = [];
        let liberar;
        const primeiro = new Promise((ok) => { liberar = ok; });
        regras.unshift([/FROM teste_principal\.pedido_anymarket WHERE EMPRESA_ID = :empresa AND ANYMARKET_ID = :id/, async () => {
            ordem.push('lendo');
            if (ordem.length === 1) await primeiro;
            return [{ ID: 1, SITUACAO: 'IMPORTADO', STATUS_ANYMARKET: 'PAID_WAITING_SHIP', PEDIDO_ID: 5 }];
        }]);
        const pedido = { id: 555, status: 'PAID_WAITING_SHIP', items: [] };
        const a = pedidos.processarPedido(c, pedido);
        const b = pedidos.processarPedido(c, pedido);
        await new Promise((ok) => setTimeout(ok, 30));
        expect(ordem).toEqual(['lendo']);
        liberar();
        await Promise.all([a, b]);
        expect(ordem.length).toBeGreaterThan(1);
    });
});
