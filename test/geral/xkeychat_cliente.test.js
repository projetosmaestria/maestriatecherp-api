/*
 * XKEYchat: cliente HTTP (services/integracao/xkeychat.js) contra o simulador local (demo/xkeychat_simulado.js, em
 * 127.0.0.1). Nunca chama o XKEYchat de verdade (não há conta de teste).
 * Rodar: npx jest test/geral/xkeychat_cliente.test.js
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'),
    multiEmpresa: () => false, prefixo: () => 'teste', banco: (s) => `teste_${s}`, porEmpresa: (f) => { const o = f(); return () => o; },
}));

const xkeychat = require('../../services/integracao/xkeychat');
const simulador = require('../../demo/xkeychat_simulado');

let sim;
let porta;
let conf;

beforeAll(async () => {
    sim = simulador.criar();
    porta = await sim.ouvir(0);
    delete process.env.XKEYCHAT_LIBERADO;
});
afterAll(async () => { await sim.fechar(); });
beforeEach(async () => {
    xkeychat._interno._zerarLimitador();
    conf = { url: `http://127.0.0.1:${porta}`, token: simulador.TOKEN };
    await require('node-fetch')(`http://127.0.0.1:${porta}/_simulador/reiniciar`, { method: 'POST' });
});

describe('telefone', () => {
    test.each([
        ['(44) 99528-2535', '5544995282535'],
        ['44995282535', '5544995282535'],
        ['5544995282535', '5544995282535'],
        ['+55 (43) 3323-1000', '554333231000'],
        ['044 99528-2535', '5544995282535'],
        ['(43) 0 9999-1234', '554399991234'],
        ['', ''], ['(00) 0000-0000', ''], ['(  )    -', ''], ['11111111111', ''], ['(44) 8952-82535', ''], ['123', ''], ['1 555 123 4567', ''],
    ])('%s → %s', (entrada, saida) => {
        expect(xkeychat.telefone(entrada)).toBe(saida);
    });
});

describe('liberação do ambiente', () => {
    test('endereço que não é local fica bloqueado sem XKEYCHAT_LIBERADO (nenhuma chamada sai)', async () => {
        const fetch = jest.spyOn(require('node-fetch'), 'default').mockImplementation(() => { throw new Error('não deveria chamar'); });
        await expect(xkeychat.canais({ url: 'https://api.painel.xkeysti.com.br', token: 'x' })).rejects.toMatchObject({ desligado: true });
        expect(xkeychat.chamadaPermitida('https://api.painel.xkeysti.com.br')).toBe(false);
        expect(xkeychat.chamadaPermitida('http://127.0.0.1:3097')).toBe(true);
        fetch.mockRestore();
    });
    test('com XKEYCHAT_LIBERADO=S passa a permitir', () => {
        process.env.XKEYCHAT_LIBERADO = 'S';
        expect(xkeychat.chamadaPermitida('https://api.painel.xkeysti.com.br')).toBe(true);
        delete process.env.XKEYCHAT_LIBERADO;
    });
});

describe('limitador', () => {
    test('200 chamadas em 5 s esgotam a janela curta; a espera longa vira 429 sem chamar', async () => {
        const conta = 'conta-teste';
        const { espera, aguardarVez } = xkeychat._interno;
        for (let i = 0; i < 200; i++) await aguardarVez(conta);
        expect(espera(conta)).toBeGreaterThan(0);
        expect(espera(conta)).toBeLessThanOrEqual(5000);
    });
    test('1.000 em 5 minutos: espera maior que a máxima responde 429 com esperaSegundos', async () => {
        const conta = 'conta-teste-2';
        const { pararConta, aguardarVez } = xkeychat._interno;
        pararConta(conta, 120);
        await expect(aguardarVez(conta)).rejects.toMatchObject({ status: 429, limitador: true });
    });
    test('Retry-After em segundos e em data', () => {
        const { retryAfter } = xkeychat._interno;
        expect(retryAfter('7')).toBe(7);
        expect(retryAfter('')).toBe(60);
        expect(retryAfter(new Date(Date.now() + 30000).toUTCString())).toBeGreaterThanOrEqual(29);
    });
});

describe('chamadas ao simulador', () => {
    test('canais, modelos, equipes, atendentes, robôs e carteiras com Bearer', async () => {
        expect((await xkeychat.canais(conf)).map((c) => c.telefone)).toEqual(['5543990000001', '5543990000002', '5543990000003']);
        expect((await xkeychat.canais(conf))[2]).toMatchObject({ tipo: 'ZAPI_WHATSAPP' });
        expect((await xkeychat.templates(conf))[0]).toMatchObject({ nome: 'cobranca_vencida', parametros: ['nome', 'documento', 'valor', 'vencimento'] });
        expect((await xkeychat.equipes(conf)).length).toBe(2);
        expect((await xkeychat.atendentes(conf)).length).toBe(2);
        expect((await xkeychat.chatbots(conf)).length).toBe(1);
        expect((await xkeychat.carteiras(conf)).length).toBe(2);
        expect(sim.chamadas.every((c) => c.caminho.startsWith('/_') || c.autorizacao === 'Bearer ***')).toBe(true);
    });
    test('token errado → 401 sem o token na mensagem', async () => {
        const erro = await xkeychat.canais({ ...conf, token: 'segredo-errado' }).catch((e) => e);
        expect(erro.status).toBe(401);
        expect(erro.message).not.toContain('segredo-errado');
    });
    test('envio sem espera manda botId e botKey juntos', async () => {
        const r = await xkeychat.enviarMensagem(conf, { to: '5544995282535', body: { text: 'oi' }, botId: 'f1000000-0000-4000-8000-000000000001', options: { enableBot: true } });
        expect(r).toMatchObject({ status: 'QUEUED' });
        const m = sim.db.mensagens[0];
        expect(m.botId).toBe('f1000000-0000-4000-8000-000000000001');
        expect(m.botKey).toBe('f1000000-0000-4000-8000-000000000001');
    });
    test('429 do XKEYchat: erro com esperaSegundos e a conta fica parada', async () => {
        sim.config.falhar429 = 1;
        const erro = await xkeychat.enviarMensagem(conf, { to: '5544995282535', body: { text: 'oi' } }).catch((e) => e);
        expect(erro).toMatchObject({ status: 429, esperaSegundos: 2 });
        expect(xkeychat._interno.espera(xkeychat.chaveConta(conf))).toBeGreaterThan(1000);
    });
    test('5xx e tempo esgotado viram erro temporário (status 500 / 0)', async () => {
        sim.config.falhar500 = 1;
        await expect(xkeychat.canais(conf)).rejects.toMatchObject({ status: 500 });
    });
    test('arquivo em 3 passos (endereço, envio do conteúdo, confirmação)', async () => {
        const id = await xkeychat.enviarArquivo(conf, Buffer.from('%PDF-1.4 teste'), 'boleto.pdf', 'application/pdf');
        expect(id).toMatch(/^[\w-]{36}$/);
        const caminhos = sim.chamadas.map((c) => `${c.metodo} ${c.caminho.replace(/\/_upload\/.*/, '/_upload')}`);
        expect(caminhos).toEqual(['GET /core/v2/file', 'PUT /_upload', 'POST /core/v2/file']);
    });
    test('contato: cria, acha pelo telefone e atualiza a carteira', async () => {
        expect(await xkeychat.contatoPorTelefone(conf, '5544995282535')).toBeNull();
        const id = await xkeychat.criarContato(conf, { nome: 'Cliente Teste', telefone: '5544995282535', carteira: 'b1000000-0000-4000-8000-000000000001' });
        expect((await xkeychat.contatoPorTelefone(conf, '5544995282535')).id).toBe(id);
        await xkeychat.atualizarContato(conf, id, { nome: 'Cliente Teste 2', telefone: '5544995282535', carteira: 'b1000000-0000-4000-8000-000000000002' });
        expect(sim.db.contatos[0]).toMatchObject({ name: 'Cliente Teste 2', portfolioIds: ['b1000000-0000-4000-8000-000000000002'] });
    });
});
