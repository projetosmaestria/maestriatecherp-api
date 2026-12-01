/*
 * Magento 2 — cliente HTTP, assinatura OAuth, configuração (cifra) e "Testar conexão" contra o simulador
 * (demo/magento2_simulado.js, porta aleatória em 127.0.0.1). Sem banco: o log das chamadas é simulado.
 * Rodar: npx jest test/geral/magento2_cliente.test.js
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));

const oauth = require('../../services/integracao/magento2/oauth');
const http = require('../../services/integracao/magento2/cliente_http');
const configuracao = require('../../services/integracao/magento2/configuracao');
const log = require('../../services/integracao/magento2/log');
const { testarConexao } = require('../../services/integracao/magento2/conexao');
const simulador = require('../../demo/magento2_simulado');

const CHAVE = 'a'.repeat(64);
const ENV = { MAGENTO2_CHAVE_CRIPTOGRAFIA: CHAVE };

/** Resposta falsa do fetch. */
const resposta = (status, corpo, cabecalhos = {}) => ({
    ok: status >= 200 && status < 300, status, headers: { get: (k) => cabecalhos[String(k).toLowerCase()] ?? null },
    text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)),
});
const confBearer = (extra = {}) => ({ empresaId: 1, urlRest: 'http://127.0.0.1:9/rest/V1', autenticacao: 'BEARER', token: 'tok-ficticio', oauth: {}, ...extra });

describe('Assinatura OAuth 1.0a', () => {
    test('confere com o vetor conhecido (documentação do Twitter, HMAC-SHA1)', () => {
        const r = oauth.assinar('POST', 'https://api.twitter.com/1.1/statuses/update.json?include_entities=true', {
            consumerKey: 'xvz1evFS4wEEPTGEFPHBog', consumerSecret: 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw',
            accessToken: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb', tokenSecret: 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE',
        }, { metodoAssinatura: 'HMAC-SHA1', nonce: 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg', timestamp: 1318622958, formulario: { status: 'Hello Ladies + Gentlemen, a signed OAuth request!' } });
        expect(r.assinatura).toBe('hCtSmYh+iHYCEqBWrE7C7hYmtUk=');
        expect(r.base.startsWith('POST&https%3A%2F%2Fapi.twitter.com%2F1.1%2Fstatuses%2Fupdate.json&include_entities%3Dtrue%26oauth_consumer_key')).toBe(true);
    });

    test('HMAC-SHA256 por padrão, com a query do searchCriteria na base e conferida pelo simulador', () => {
        const url = 'http://127.0.0.1:3094/rest/V1/orders?searchCriteria%5BpageSize%5D=10&searchCriteria%5BcurrentPage%5D=1';
        const r = oauth.assinar('GET', url, simulador.CHAVES_OAUTH, { nonce: 'n1', timestamp: 1700000000 });
        expect(r.cabecalho).toMatch(/^OAuth .*oauth_signature_method="HMAC-SHA256"/);
        expect(r.base).toContain('searchCriteria%255BpageSize%255D%3D10');
        expect(oauth.conferir('GET', url, r.cabecalho, simulador.CHAVES_OAUTH)).toBe(true);
        expect(oauth.conferir('GET', url, r.cabecalho, { ...simulador.CHAVES_OAUTH, tokenSecret: 'outro' })).toBe(false);
    });
});

describe('Cliente HTTP', () => {
    test('Bearer no cabeçalho e JSON devolvido; o log não leva o token', async () => {
        const fetch = jest.fn(async () => resposta(200, [{ id: 1 }]));
        const registrarLog = jest.fn();
        const c = http.criarCliente(confBearer(), { fetch, registrarLog, esperar: jest.fn() });
        await expect(c.chamar('GET', 'store/websites')).resolves.toEqual([{ id: 1 }]);
        expect(fetch.mock.calls[0][0]).toBe('http://127.0.0.1:9/rest/V1/store/websites');
        expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer tok-ficticio');
        expect(JSON.stringify(registrarLog.mock.calls)).not.toContain('tok-ficticio');
        expect(registrarLog).toHaveBeenCalledWith(expect.objectContaining({ metodo: 'GET', caminho: 'store/websites', status: 200, tentativa: 1 }));
    });

    test('OAuth: cabeçalho assinado em cada chamada', async () => {
        const fetch = jest.fn(async () => resposta(200, {}));
        const c = http.criarCliente(confBearer({ autenticacao: 'OAUTH', token: '', oauth: simulador.CHAVES_OAUTH }), { fetch, registrarLog: jest.fn() });
        await c.chamar('GET', 'orders/5');
        expect(fetch.mock.calls[0][1].headers.Authorization).toMatch(/^OAuth oauth_consumer_key="consumidor-ficticio-magento2"/);
    });

    test('429: espera o Retry-After e repete (também em gravação)', async () => {
        const fetch = jest.fn()
            .mockResolvedValueOnce(resposta(429, { message: 'Too Many Requests' }, { 'retry-after': '2' }))
            .mockResolvedValueOnce(resposta(200, true));
        const esperar = jest.fn(async () => {});
        const c = http.criarCliente(confBearer(), { fetch, esperar, registrarLog: jest.fn() });
        await expect(c.chamar('POST', 'orders/1/comments', { corpo: { statusHistory: { comment: 'x' } } })).resolves.toBe(true);
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(esperar).toHaveBeenCalledWith(2000);
    });

    test('5xx e erro de rede: consulta repete com espera crescente até 4 tentativas', async () => {
        const fetch = jest.fn()
            .mockResolvedValueOnce(resposta(503, { message: 'Service Unavailable' }))
            .mockRejectedValueOnce(Object.assign(new Error('socket'), { code: 'ECONNRESET' }))
            .mockResolvedValueOnce(resposta(502, {}))
            .mockResolvedValueOnce(resposta(200, { ok: 1 }));
        const esperar = jest.fn(async () => {});
        const c = http.criarCliente(confBearer(), { fetch, esperar, registrarLog: jest.fn() });
        await expect(c.chamar('GET', 'orders')).resolves.toEqual({ ok: 1 });
        expect(esperar.mock.calls.map((x) => x[0])).toEqual([1000, 2000, 4000]);
    });

    test('5xx em gravação não é repetido (poderia gravar duas vezes)', async () => {
        const fetch = jest.fn(async () => resposta(500, { message: 'Erro %1', parameters: ['interno'] }));
        const c = http.criarCliente(confBearer(), { fetch, esperar: jest.fn(), registrarLog: jest.fn() });
        await expect(c.chamar('POST', 'order/1/invoice', { corpo: {} })).rejects.toMatchObject({ status: 500, message: expect.stringContaining('Erro interno') });
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    test('desiste depois das tentativas e não repete 4xx', async () => {
        const fetch = jest.fn(async () => resposta(503, {}));
        const c = http.criarCliente(confBearer(), { fetch, esperar: jest.fn(), registrarLog: jest.fn() });
        await expect(c.chamar('GET', 'orders')).rejects.toMatchObject({ status: 503 });
        expect(fetch).toHaveBeenCalledTimes(http.TENTATIVAS);
        const f404 = jest.fn(async () => resposta(404, { message: 'nao existe' }));
        await expect(http.criarCliente(confBearer(), { fetch: f404, registrarLog: jest.fn() }).chamar('GET', 'orders/9')).rejects.toMatchObject({ status: 404 });
        expect(f404).toHaveBeenCalledTimes(1);
    });

    test('401 explica a opção do token como Bearer (2.4.4+) sem mostrar o token', async () => {
        const fetch = jest.fn(async () => resposta(401, { message: "The consumer isn't authorized" }));
        const c = http.criarCliente(confBearer(), { fetch, registrarLog: jest.fn() });
        const erro = await c.chamar('GET', 'store/websites').catch((e) => e);
        expect(erro.status).toBe(401);
        expect(erro.message).toMatch(/Bearer/);
        expect(erro.message).not.toContain('tok-ficticio');
    });

    test('trava: loja fora da máquina só com MAGENTO2_LIBERADO=S', async () => {
        const fetch = jest.fn(async () => resposta(200, {}));
        const conf = confBearer({ urlRest: 'https://loja.exemplo.com.br/rest/V1' });
        await expect(http.criarCliente(conf, { fetch, env: {} }).chamar('GET', 'store/websites')).rejects.toMatchObject({ desligado: true });
        expect(fetch).not.toHaveBeenCalled();
        await expect(http.criarCliente(conf, { fetch, env: { MAGENTO2_LIBERADO: 'S' }, registrarLog: jest.fn() }).chamar('GET', 'store/websites')).resolves.toEqual({});
    });

    test('paginação: junta as páginas pelo total_count e para na página incompleta', async () => {
        const todos = Array.from({ length: 5 }, (_, i) => ({ entity_id: i + 1 }));
        const fetch = jest.fn(async (url) => {
            const u = new URL(url);
            const tam = Number(u.searchParams.get('searchCriteria[pageSize]'));
            const pag = Number(u.searchParams.get('searchCriteria[currentPage]'));
            return resposta(200, { items: todos.slice((pag - 1) * tam, pag * tam), total_count: todos.length });
        });
        const c = http.criarCliente(confBearer(), { fetch, registrarLog: jest.fn() });
        const r = await c.listarTodos('orders', { filtros: [[{ campo: 'updated_at', valor: '2026-11-01 00:00:00', condicao: 'gteq' }]] }, { porPagina: 2 });
        expect(r.items.map((x) => x.entity_id)).toEqual([1, 2, 3, 4, 5]);
        expect(r.total_count).toBe(5);
        expect(fetch).toHaveBeenCalledTimes(3);
        expect(decodeURIComponent(fetch.mock.calls[0][0])).toContain('searchCriteria[filter_groups][0][filters][0][condition_type]=gteq');
    });

    test('searchCriteria: grupos (E), condições no grupo (OU) e ordem', () => {
        const q = http.searchCriteria({ filtros: [[{ campo: 'status', valor: 'processing' }, { campo: 'status', valor: 'pending' }], [{ campo: 'store_id', valor: [1, 2], condicao: 'in' }]], ordem: [{ campo: 'updated_at' }], pageSize: 50, currentPage: 3 });
        expect(q['searchCriteria[filter_groups][0][filters][1][value]']).toBe('pending');
        expect(q['searchCriteria[filter_groups][1][filters][0][value]']).toBe('1,2');
        expect(q['searchCriteria[sortOrders][0][direction]']).toBe('ASC');
        expect(q['searchCriteria[currentPage]']).toBe('3');
    });
});

describe('Log das chamadas', () => {
    test('mascara token, e-mail e documento; rota sem a query', () => {
        const t = log.mascarar('Bearer abc123 cliente maria@exemplo.com cpf 123.456.789-09 token=xyz');
        expect(t).not.toMatch(/abc123|maria@exemplo|456\.789|xyz/);
        expect(log.rotaDoLog('orders?searchCriteria[x]=fulano@exemplo.com')).toBe('orders?…');
    });
});

describe('Configuração', () => {
    test('URL da API REST a partir do que o desktop grava', () => {
        expect(configuracao.urlRest('https://loja.exemplo/')).toBe('https://loja.exemplo/rest/V1');
        expect(configuracao.urlRest('https://loja.exemplo/rest')).toBe('https://loja.exemplo/rest/V1');
        expect(configuracao.urlRest('https://loja.exemplo/rest/default/V1/')).toBe('https://loja.exemplo/rest/default/V1');
    });

    test('segredos cifrados presos à empresa; a tela só vê "possui"', () => {
        const cifrado = configuracao.cifrarCredenciais(1, { token: 'segredo-1', consumer_key: '' }, ENV);
        expect(cifrado).not.toContain('segredo-1');
        expect(configuracao.decifrarCredenciais(1, cifrado, ENV)).toEqual({ token: 'segredo-1' });
        expect(() => configuracao.decifrarCredenciais(2, cifrado, ENV)).toThrow(configuracao.ErroConfiguracao);
        const conf = configuracao.montar({ ID: 1, EMPRESA_ID: 1, ATIVO: 'S', URL: 'http://127.0.0.1:1', AUTENTICACAO: 'BEARER', CREDENCIAIS_WEB: cifrado }, ENV);
        expect(conf.token).toBe('segredo-1');
        const tela = configuracao.paraTela(conf, {});
        expect(JSON.stringify(tela)).not.toContain('segredo-1');
        expect(tela).toMatchObject({ possui_token: true, acesso_completo: true, token_do_desktop: false });
    });

    test('sem credenciais da web vale o token do desktop como Bearer', () => {
        const conf = configuracao.montar({ ID: 1, EMPRESA_ID: 3, ATIVO: 'S', URL: 'https://loja.exemplo', TOKEN: 'Bearer tokdesk', AUTENTICACAO: null }, ENV);
        expect(conf).toMatchObject({ token: 'tokdesk', tokenDoDesktop: true, autenticacao: 'BEARER', modoEstoque: 'LEGADO', processadoPor: 'DESKTOP' });
    });

    test('sem chave de criptografia no servidor: erro claro ao gravar', () => {
        expect(() => configuracao.cifrarCredenciais(1, { token: 'x' }, {})).toThrow(/MAGENTO2_CHAVE_CRIPTOGRAFIA/);
    });
});

describe('Testar conexão contra o simulador', () => {
    let sim; let porta;
    beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
    afterAll(() => sim.fechar());
    const opcoes = { registrarLog: jest.fn(), env: {} };

    test('Bearer: sites, lojas e fontes do MSI', async () => {
        const conf = { ...confBearer(), urlRest: `http://127.0.0.1:${porta}/rest/V1`, token: simulador.TOKEN, websiteId: 1 };
        const r = await testarConexao(conf, opcoes);
        expect(r).toMatchObject({ ok: true, msi: true, avisos: [] });
        expect(r.websites).toEqual([expect.objectContaining({ id: 1, codigo: 'base' })]);
        expect(r.lojas[0]).toMatchObject({ codigo: 'default', moeda: 'BRL' });
        expect(r.fontes.map((f) => f.codigo)).toContain('cd_curitiba');
    });

    test('OAuth 1.0a com loja no caminho (/rest/default/V1)', async () => {
        const conf = { empresaId: 2, urlRest: `http://127.0.0.1:${porta}/rest/default/V1`, autenticacao: 'OAUTH', token: '', oauth: simulador.CHAVES_OAUTH };
        await expect(testarConexao(conf, opcoes)).resolves.toMatchObject({ ok: true });
    });

    test('token errado: etapa autenticação; loja sem MSI: sem fontes', async () => {
        const errado = await testarConexao({ ...confBearer(), urlRest: `http://127.0.0.1:${porta}/rest/V1`, token: 'outro' }, opcoes);
        expect(errado).toMatchObject({ ok: false, etapa: 'autenticacao', status: 401 });
        await fetch(`http://127.0.0.1:${porta}/_simulador/config`, { method: 'POST', body: JSON.stringify({ msi: false }) });
        const semMsi = await testarConexao({ ...confBearer(), urlRest: `http://127.0.0.1:${porta}/rest/V1`, token: simulador.TOKEN }, opcoes);
        expect(semMsi).toMatchObject({ ok: true, msi: false, fontes: [] });
    });

    test('pedidos paginados do simulador pelo updated_at', async () => {
        const c = http.criarCliente({ ...confBearer(), urlRest: `http://127.0.0.1:${porta}/rest/V1`, token: simulador.TOKEN }, opcoes);
        const r = await c.listarTodos('orders', { filtros: [[{ campo: 'updated_at', valor: '2000-01-01 00:00:00', condicao: 'gteq' }]], ordem: [{ campo: 'updated_at' }] }, { porPagina: 7 });
        expect(r.items).toHaveLength(30);
        expect(new Set(r.items.map((p) => p.entity_id)).size).toBe(30);
        expect(r.paginas).toBe(5);
    });

    test('sem acesso completo ou servidor travado: não chama a loja', async () => {
        await expect(testarConexao({ ...confBearer(), token: '' }, opcoes)).resolves.toMatchObject({ ok: false, etapa: 'acesso' });
        await expect(testarConexao({ ...confBearer(), urlRest: 'https://loja.exemplo/rest/V1' }, opcoes)).resolves.toMatchObject({ ok: false, etapa: 'servidor' });
    });
});

describe('Agendador', () => {
    const cron = require('../../services/integracao/magento2/cron');
    test('só liga com MAGENTO2_AGENDADO=S e nunca com SAX_SEM_CRON; pedidos a cada 5 minutos', () => {
        expect(cron.ligado({})).toBe(false);
        expect(cron.ligado({ MAGENTO2_AGENDADO: 'S', SAX_SEM_CRON: '1' })).toBe(false);
        expect(cron.ligado({ MAGENTO2_AGENDADO: 'S' })).toBe(true);
        expect(cron.TAREFAS.map((t) => [t.nome, t.quando])).toEqual([['pedidos', '*/5 * * * *'], ['fila', '* * * * *'], ['conferencia', '30 2 * * *']]);
        expect(cron.iniciarCron({ env: { MAGENTO2_AGENDADO: 'S', SAX_SEM_CRON: '1' } })).toEqual([]);
    });
});
