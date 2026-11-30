/*
 * Xkey Marketplace (Plug4Market) — etapa 1, sem banco e sem rede externa: o "marketplace" é o simulador
 * demo/plug4market_simulado.js em porta aleatória de 127.0.0.1.
 *   cliente HTTP: login → token da loja → cache; refresh; 401 → renova e repete; refresh recusado → login; 429 (status
 *   e corpo) → espera o Retry-After; limite de 100 por minuto por loja; trava de produção (PLUG4MARKET_LIBERADO);
 *   erros legíveis (usuário/senha, loja não liberada); teste de conexão;
 *   configuração: cifra das credenciais e do token, fórmula do estoque, nada de segredo na tela.
 * Rodar: npx jest test/geral/plug4market_cliente.test.js
 */
jest.mock('../../services/integracao/plug4market/log', () => ({ registrar: jest.fn(), mascarar: jest.requireActual('../../services/integracao/plug4market/log').mascarar }));

const http = require('../../services/integracao/plug4market/cliente_http');
const configuracao = require('../../services/integracao/plug4market/configuracao');
const { testarConexao } = require('../../services/integracao/plug4market/conexao');
const { mascarar } = require('../../services/integracao/plug4market/log');
const simulador = require('../../demo/plug4market_simulado');

const CHAVE = 'c'.repeat(64);
let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });
beforeEach(async () => { await fetch(`http://127.0.0.1:${porta}/_simulador/reiniciar`, { method: 'POST' }); });

function conf(extra = {}) {
    return {
        empresaId: 1, cnpjEmpresa: simulador.LOJAS[0], processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}`,
        usuario: simulador.USUARIO, senha: simulador.SENHA, tokenWeb: null, validadeTokenWeb: null,
        tokenDesktop: { accessToken: '', refreshToken: '', validade: null }, ...extra,
    };
}
function opcoes(extra = {}) {
    const esperas = [];
    return {
        esperas,
        o: {
            cache: new Map(), janelas: new Map(), esperar: async (ms) => { esperas.push(ms); }, salvarToken: jest.fn(async () => {}),
            env: { PLUG4MARKET_CNPJ_SOFTWARE_HOUSE: '99888777000166' }, registrarLog: jest.fn(), ...extra,
        },
    };
}
const rotasChamadas = () => sim.estado().chamadas.map((c) => `${c.metodo} ${c.rota}`);

describe('Cliente HTTP', () => {
    test('login, token da loja pelo CNPJ e cache: a 2ª chamada não faz login de novo', async () => {
        const { o } = opcoes();
        const c = http.criarCliente(conf(), o);
        const r = await c.chamar('GET', 'orders', { query: { status: 'APPROVED', _page: 1 } });
        expect(Array.isArray(r.data)).toBe(true);
        expect(r.data.length).toBeGreaterThan(0);
        await c.chamar('GET', 'orders', { query: { status: 'CREATED', _page: 1 } });
        const rotas = rotasChamadas();
        expect(rotas.filter((x) => x === 'POST auth/login')).toHaveLength(1);
        expect(rotas.filter((x) => /software-houses\/99888777000166\/token$/.test(x))).toHaveLength(1);
        expect(c.origemDoToken()).toBe('memoria');
        // Empresa processada pela web: o token obtido é gravado (cifrado, pela configuracao)
        expect(o.salvarToken).toHaveBeenCalledTimes(1);
        const [empresa, token, validade] = o.salvarToken.mock.calls[0];
        expect(empresa).toBe(1);
        expect(token.accessToken).toMatch(/^loja-/);
        expect(validade.getTime()).toBeGreaterThan(Date.now() + 22 * 3600000);
    });

    test('token vencido em memória: renova pelo refresh token (sem login)', async () => {
        let agora = Date.now();
        const { o } = opcoes({ agora: () => agora });
        const c = http.criarCliente(conf(), o);
        await c.chamar('GET', 'orders', { query: { _page: 1 } });
        agora += 24 * 3600000;
        await c.chamar('GET', 'orders', { query: { _page: 1 } });
        const rotas = rotasChamadas();
        expect(rotas.filter((x) => x === 'POST auth/login')).toHaveLength(1);
        expect(rotas.filter((x) => x === 'POST auth/refresh')).toHaveLength(1);
        expect(c.origemDoToken()).toBe('refresh');
    });

    test('401 numa chamada: renova o token e repete uma vez', async () => {
        const { o } = opcoes();
        const c = http.criarCliente(conf(), o);
        await c.chamar('GET', 'orders', { query: { _page: 1 } });
        sim.expirarTokens();
        const r = await c.chamar('GET', 'orders/P4M-1003');
        expect(r.id).toBe('P4M-1003');
        expect(rotasChamadas().filter((x) => x === 'POST auth/refresh')).toHaveLength(1);
    });

    test('refresh recusado (gravado antigo): cai no login', async () => {
        const { o } = opcoes();
        const c = http.criarCliente(conf({ tokenWeb: { accessToken: 'velho', refreshToken: 'refresh-que-nao-existe' }, validadeTokenWeb: new Date(Date.now() - 1000) }), o);
        await c.chamar('GET', 'orders', { query: { _page: 1 } });
        const rotas = rotasChamadas();
        expect(rotas.indexOf('POST auth/refresh')).toBeLessThan(rotas.indexOf('POST auth/login'));
        expect(c.origemDoToken()).toBe('login');
    });

    test('desktop processando: não usa o refresh token do desktop nem grava o token', async () => {
        const { o } = opcoes();
        const c = http.criarCliente(conf({ processadoPor: 'DESKTOP', tokenDesktop: { accessToken: 'x', refreshToken: 'refresh-do-desktop', validade: null } }), o);
        await c.chamar('GET', 'orders', { query: { _page: 1 } });
        expect(rotasChamadas()).not.toContain('POST auth/refresh');
        expect(o.salvarToken).not.toHaveBeenCalled();
    });

    test('429 no status: espera o Retry-After e repete', async () => {
        const { o, esperas } = opcoes();
        const c = http.criarCliente(conf(), o);
        await c.token();
        sim.configurar({ falhar429: 2 });
        const r = await c.chamar('GET', 'orders', { query: { _page: 1 } });
        expect(r.data).toBeDefined();
        expect(esperas).toEqual([1000, 1000]);
    });

    test('429 no corpo (200 com { status: 429 }): espera 60 s e repete; PUT também é repetido', async () => {
        const { o, esperas } = opcoes();
        const c = http.criarCliente(conf(), o);
        await c.token();
        sim.configurar({ corpo429: 1 });
        const p = await c.chamar('PUT', 'products/P4M-ARG-001', { corpo: { productId: 'P4M-ARG-001', stock: 7, crossDockingDays: 0 } });
        expect(p.stock).toBe(7);
        expect(esperas).toEqual([60000]);
    });

    test('429 que não passa: erro legível depois das tentativas', async () => {
        const { o } = opcoes();
        const c = http.criarCliente(conf(), o);
        await c.token();
        sim.configurar({ falhar429: 10 });
        await expect(c.chamar('GET', 'orders')).rejects.toMatchObject({ status: 429, message: expect.stringContaining('excesso de requisições') });
    });

    test('5xx: repete só consulta (GET); gravação sobe o erro', async () => {
        const { o } = opcoes();
        const c = http.criarCliente(conf(), o);
        await c.token();
        sim.configurar({ falhar500: 1 });
        await expect(c.chamar('GET', 'orders')).resolves.toBeDefined();
        sim.configurar({ falhar500: 1 });
        await expect(c.chamar('POST', 'orders/P4M-1003/confirm', { corpo: { orderIdStore: '1' } })).rejects.toMatchObject({ status: 500 });
    });

    test('erro da API vira mensagem legível (400 do simulador)', async () => {
        const { o } = opcoes();
        const c = http.criarCliente(conf(), o);
        await expect(c.chamar('POST', 'orders/P4M-1003/invoice', { corpo: { nfeNumber: 1, nfeAccessKey: '123' } }))
            .rejects.toMatchObject({ status: 400, message: 'a Xkey Marketplace respondeu 400: nfeAccessKey deve ter 44 dígitos' });
    });

    test('usuário ou senha errados: etapa login, sem a senha na mensagem', async () => {
        const { o } = opcoes();
        const c = http.criarCliente(conf({ senha: 'errada-123' }), o);
        const erro = await c.token().catch((e) => e);
        expect(erro).toBeInstanceOf(http.ErroPlug4Market);
        expect(erro.etapa).toBe('login');
        expect(erro.message).not.toContain('errada-123');
    });

    test('loja (CNPJ) não liberada: etapa loja', async () => {
        const { o } = opcoes();
        const erro = await http.criarCliente(conf({ cnpjEmpresa: '00000000000191' }), o).token().catch((e) => e);
        expect(erro.etapa).toBe('loja');
        expect(erro.status).toBe(404);
    });

    test('produção bloqueada sem PLUG4MARKET_LIBERADO=S (nenhuma chamada sai)', async () => {
        const fetchFalso = jest.fn();
        const c = http.criarCliente(conf({ urlBase: http.URL_PRODUCAO }), { fetch: fetchFalso, env: {}, cache: new Map() });
        await expect(c.chamar('GET', 'orders')).rejects.toMatchObject({ desligado: true });
        expect(fetchFalso).not.toHaveBeenCalled();
        expect(http.chamadaPermitida(http.URL_PRODUCAO, {})).toBe(false);
        expect(http.chamadaPermitida(http.URL_PRODUCAO, { PLUG4MARKET_LIBERADO: 'S' })).toBe(true);
        expect(http.chamadaPermitida('http://localhost:3093', {})).toBe(true);
    });

    test('limite de 100 por minuto por loja: a 101ª espera abrir vaga; outra loja não espera', async () => {
        let agora = 1000000;
        const esperas = [];
        const mapa = new Map();
        const esperar = async (ms) => { esperas.push(ms); agora += ms; };
        for (let i = 0; i < 100; i += 1) await http.aguardarVaga('loja-a', { agora: () => agora, esperar, mapa });
        expect(esperas).toHaveLength(0);
        await http.aguardarVaga('loja-b', { agora: () => agora, esperar, mapa });
        expect(esperas).toHaveLength(0);
        await http.aguardarVaga('loja-a', { agora: () => agora, esperar, mapa });
        expect(esperas).toHaveLength(1);
        expect(esperas[0]).toBeGreaterThanOrEqual(60000);
    });

    test('log mascara token, senha e e-mail', () => {
        const t = mascarar('{"accessToken":"abc.def","password":"segredo","login":"fulano@exemplo.com"} Bearer xyz');
        expect(t).not.toMatch(/abc\.def|segredo|fulano@|xyz/);
    });
});

describe('Teste de conexão', () => {
    test('ok no simulador: token por login e pedidos lidos', async () => {
        const { o } = opcoes();
        const r = await testarConexao(conf(), { ...o, forcarLogin: true, persistir: false });
        expect(r.ok).toBe(true);
        expect(r.token.origem).toBe('login');
        expect(r.pedidos_na_pagina).toBe(3);
        expect(o.salvarToken).not.toHaveBeenCalled();
    });
    test('sem usuário/senha: etapa acesso, sem chamada', async () => {
        const r = await testarConexao(conf({ usuario: '', senha: '' }), opcoes().o);
        expect(r).toMatchObject({ ok: false, etapa: 'acesso' });
        expect(rotasChamadas()).toHaveLength(0);
    });
    test('servidor sem liberação para produção', async () => {
        const r = await testarConexao(conf({ urlBase: http.URL_PRODUCAO }), { ...opcoes().o, env: {} });
        expect(r).toMatchObject({ ok: false, etapa: 'servidor' });
    });
    test('senha errada: etapa login com mensagem para o usuário', async () => {
        const r = await testarConexao(conf({ senha: 'x' }), { ...opcoes().o, forcarLogin: true });
        expect(r).toMatchObject({ ok: false, etapa: 'login' });
        expect(r.motivo).toMatch(/^A Xkey Marketplace recusou o usuário ou a senha\.$/);
    });
});

describe('Configuração', () => {
    const env = { PLUG4MARKET_CHAVE_CRIPTOGRAFIA: CHAVE };
    test('credenciais cifradas: abrem só na mesma empresa e com a chave', () => {
        const cif = configuracao.cifrarCredenciais(1, { usuario: 'u@x', senha: 's3nh@' }, env);
        expect(cif).not.toContain('s3nh@');
        expect(configuracao.decifrarCredenciais(1, cif, env)).toEqual({ usuario: 'u@x', senha: 's3nh@' });
        expect(() => configuracao.decifrarCredenciais(2, cif, env)).toThrow(configuracao.ErroConfiguracao);
        expect(() => configuracao.decifrarCredenciais(1, cif, { PLUG4MARKET_CHAVE_CRIPTOGRAFIA: 'd'.repeat(64) })).toThrow(/chave de criptografia diferente/);
        expect(() => configuracao.cifrarCredenciais(1, { senha: 'x' }, {})).toThrow(/PLUG4MARKET_CHAVE_CRIPTOGRAFIA/);
        expect(configuracao.cifrarCredenciais(1, {}, env)).toBeNull();
    });
    test('token da loja cifrado; chave errada → null (a web obtém outro)', () => {
        const cif = configuracao.cifrarToken(3, { accessToken: 'a1', refreshToken: 'r1' }, env);
        expect(configuracao.decifrarToken(3, cif, env)).toEqual({ accessToken: 'a1', refreshToken: 'r1' });
        expect(configuracao.decifrarToken(4, cif, env)).toBeNull();
    });
    test('fórmula do estoque: parcelas ↔ texto do desktop', () => {
        const f = configuracao.formulaDasParcelas(['pedido_venda', 'estoque_geral', 'transferencia']);
        expect(f).toBe('+funEstoqueGeral-funProdVenda+funMvtoTransferenciaEnt-funMvtoTransferenciaSai');
        expect(configuracao.parcelasDaFormula(f)).toEqual(['estoque_geral', 'pedido_venda', 'transferencia']);
        expect(configuracao.parcelasDaFormula('funEstoqueAtual - funProdVenda')).toEqual(['estoque_geral', 'pedido_venda']);
        expect(configuracao.formulaValida(f)).toBe(true);
        expect(configuracao.formulaValida('+funEstoqueGeral;DROP')).toBe(false);
        expect(configuracao.formulaValida('+funInventada')).toBe(false);
    });
    test('montar + paraTela: senha e tokens nunca vão para a tela; padrões do desktop', () => {
        process.env.PLUG4MARKET_CHAVE_CRIPTOGRAFIA = CHAVE;
        const l = {
            ID: 5, EMPRESA_ID: 1, ATIVO: 'S', URL: 'http://127.0.0.1:3093/', PROCESSADO_POR: 'WEB', CNPJ_EMPRESA: '11.222.333/0001-81',
            CREDENCIAIS_WEB: configuracao.cifrarCredenciais(1, { usuario: 'u@x', senha: 'SENHA-SECRETA' }),
            TOKEN_WEB: configuracao.cifrarToken(1, { accessToken: 'TOKEN-SECRETO', refreshToken: 'REFRESH-SECRETO' }), VALIDADE_TOKEN_WEB: '2099-01-01 00:00:00',
            TOKEN: 'TOKEN-DESKTOP', REFRESH_TOKEN: 'REFRESH-DESKTOP', SENHA: 'SENHA-DESKTOP', SENHA_SERVIDOR_FTP: 'FTP-SECRETO',
            SKU_PRODUTO: 'IDENTIFICACAO_1', INTEGRAR_ESTOQUE: null, TABELA_PRECO_PEDIDO_ID: 0,
        };
        const c = configuracao.montar(l);
        expect(c.urlBase).toBe('http://127.0.0.1:3093');
        expect(c.cnpjEmpresa).toBe('11222333000181');
        expect(c.senha).toBe('SENHA-SECRETA');
        expect(c.credenciaisDoDesktop).toBe(false);
        const t = configuracao.paraTela(c);
        const json = JSON.stringify(t);
        for (const s of ['SENHA-SECRETA', 'TOKEN-SECRETO', 'REFRESH-SECRETO', 'TOKEN-DESKTOP', 'REFRESH-DESKTOP', 'SENHA-DESKTOP', 'FTP-SECRETO']) expect(json).not.toContain(s);
        expect(t).toMatchObject({ possui_senha: true, usuario: 'u@x', sku_produto: 'IDENTIFICACAO_1', integrar_estoque: 'S', tabela_preco_pedido_id: null, fotos_origem: 'FTP', ftp_possui_senha: true });
        expect(t.token.web).toMatchObject({ possui: true, vencido: false });
        expect(t.token.desktop).toMatchObject({ possui: true });
        delete process.env.PLUG4MARKET_CHAVE_CRIPTOGRAFIA;
    });
    test('sem credenciais da web: valem USUARIO/SENHA do desktop', () => {
        const c = configuracao.montar({ EMPRESA_ID: 1, URL: 'http://x', USUARIO: 'antigo', SENHA: 'senha-antiga' });
        expect(c).toMatchObject({ usuario: 'antigo', senha: 'senha-antiga', credenciaisDoDesktop: true });
        expect(configuracao.acessoCompleto(c)).toBe(true);
        expect(configuracao.acessoCompleto(configuracao.montar({ EMPRESA_ID: 1, URL: 'http://x' }))).toBe(false);
    });
});
