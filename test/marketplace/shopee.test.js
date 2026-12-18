const crypto = require('crypto');
const http = require('../../services/marketplace/mercado_livre/http');
const estado = require('../../services/marketplace/mercado_livre/estado');
const contas = require('../../services/marketplace/mercado_livre/contas');
const cripto = require('../../services/marketplace/mercado_livre/cripto');
const conciliacao = require('../../services/marketplace/mercado_livre/conciliacao');
const movimentos = require('../../services/marketplace/mercado_livre/movimentos');
const cliente = require('../../services/marketplace/shopee/cliente');
const config = require('../../services/marketplace/shopee/config');
const oauth = require('../../services/marketplace/shopee/oauth');
const repasses = require('../../services/marketplace/shopee/repasses');
const conversao = require('../../services/marketplace/shopee/conversao');
const simulador = require('../../demo/shopee_simulado');

// Conciliação Shopee (chamado 52493): tudo contra dados fictícios e o simulador local; nada sai para a rede.
const env = {
    SHOPEE_PARTNER_ID: String(simulador.PARTNER_ID),
    SHOPEE_PARTNER_KEY: simulador.PARTNER_KEY,
    SHOPEE_REDIRECT_URI: 'https://api.exemplo.com.br/conciliacao_marketplace/shopee/retorno',
    MARKETPLACE_CHAVE_CRIPTOGRAFIA: crypto.randomBytes(32).toString('base64'),
    MARKETPLACE_INSTALACAO: 'central',
};
const DADOS = { cnpj: '00000000000191', empresaId: 2, usuarioId: 7, apelido: 'Loja Shopee', retorno: 'https://saxweb.exemplo.com.br/financial/x' };

describe('configuração', () => {
    test('sem SHOPEE_LIBERADO só vale o simulador local', () => {
        expect(config.pendencias({ ...env, SHOPEE_API_URL: 'https://partner.shopeemobile.com' })).toContain('SHOPEE_LIBERADO=S (ou SHOPEE_API_URL do simulador local)');
        expect(config.pendencias({ ...env, SHOPEE_API_URL: 'http://127.0.0.1:3096' })).toEqual([]);
        expect(config.pendencias({ ...env, SHOPEE_LIBERADO: 'S' })).toEqual([]);
        expect(config.pendencias({})).toEqual(expect.arrayContaining(['SHOPEE_PARTNER_ID', 'SHOPEE_PARTNER_KEY', 'SHOPEE_REDIRECT_URI', 'MARKETPLACE_CHAVE_CRIPTOGRAFIA']));
    });

    test('rotina só com SHOPEE_AGENDADO=S e nunca com SAX_SEM_CRON', () => {
        expect(config.ler({ SHOPEE_AGENDADO: 'S' }).agendado).toBe(true);
        expect(config.ler({ SHOPEE_AGENDADO: 'S', SAX_SEM_CRON: '1' }).agendado).toBe(false);
        expect(config.ler({}).agendado).toBe(false);
    });

    test('retorno de outra instalação vai para o /shopee/retorno dela', () => {
        const c = config.ler({ MARKETPLACE_INSTALACOES: 'cli=https://api.cli.exemplo.com.br/conciliacao_marketplace/mercado_livre/retorno' });
        expect(c.instalacoes.cli).toBe('https://api.cli.exemplo.com.br/conciliacao_marketplace/shopee/retorno');
    });
});

describe('assinatura', () => {
    test('pública e da loja (HMAC-SHA256 hex da Partner Key)', () => {
        const h = (base) => crypto.createHmac('sha256', 'k').update(base).digest('hex');
        expect(cliente.assinar({ partnerId: 1, partnerKey: 'k', caminho: '/api/v2/auth/token/get', timestamp: 1700000000 })).toBe(h('1/api/v2/auth/token/get1700000000'));
        expect(cliente.assinar({ partnerId: 1, partnerKey: 'k', caminho: '/api/v2/payment/get_escrow_list', timestamp: 1700000000, acesso: 'abc', shopId: 9 }))
            .toBe(h('1/api/v2/payment/get_escrow_list1700000000abc9'));
    });

    test('link de autorização leva o state no retorno e assina sem a loja', () => {
        const agora = Date.parse('2026-12-18T12:00:00Z');
        const { url, state } = oauth.urlAutorizacao(DADOS, { agora, env: { ...env, SHOPEE_LIBERADO: 'S' } });
        const u = new URL(url);
        expect(u.pathname).toBe('/api/v2/shop/auth_partner');
        expect(u.searchParams.get('access_token')).toBeNull();
        expect(u.searchParams.get('sign')).toBe(cliente.assinar({ partnerId: env.SHOPEE_PARTNER_ID, partnerKey: env.SHOPEE_PARTNER_KEY, caminho: '/api/v2/shop/auth_partner', timestamp: agora / 1000 }));
        expect(new URL(u.searchParams.get('redirect')).searchParams.get('state')).toBe(state);
        expect(estado.conferir(state, { agora, env })).toMatchObject({ empresaId: 2, usuarioId: 7, instalacao: 'central' });
    });

    test('sem configuração: 503 com o que falta, sem revelar valores', () => {
        expect(() => oauth.urlAutorizacao(DADOS, { env: {} })).toThrow(expect.objectContaining({ status: 503 }));
    });
});

describe('janelas de 15 dias', () => {
    test('período maior é dividido e cobre do início ao fim do dia (Brasília)', () => {
        const j = repasses.janelas('2026-11-01', '2026-12-10');
        expect(j).toHaveLength(3);
        expect(j[0][0]).toBe(Date.parse('2026-11-01T00:00:00-03:00') / 1000);
        expect(j[2][1]).toBe(Date.parse('2026-12-10T23:59:59-03:00') / 1000);
        for (const [de, ate] of j) expect(ate - de).toBeLessThan(15 * 24 * 3600);
    });
});

describe('conversão do repasse', () => {
    const oi = simulador.pedidoExemplo('X', 0).order_income;

    test('exemplo do levantamento: bruto 99,90, Pix como desconto, taxa de serviço em movimento próprio', () => {
        const lista = conversao.movimentosDoPedido({ order_sn: 'P1', escrow_release_time: 1765000000 }, { order_sn: 'P1', order_income: oi });
        expect(lista.map((m) => m.tipo)).toEqual(['venda', 'taxa_servico']);
        const [venda, taxa] = lista;
        expect(venda).toMatchObject({ grupo: 'P1', pedidoExterno: 'P1', valorBruto: 99.9, cupomVendedor: -4.99, tarifaMarketplace: -9.85, valorCredito: 85.06 });
        expect(taxa).toMatchObject({ grupo: 'P1', valorDebito: 15.15 });
        expect(venda.dados.conferencia).toMatchObject({ total_global: 94.91, liberado: 69.91, pago_comprador: 94.91 });
        expect(venda.dataLiberacao).toBe(conversao.dataLocal(1765000000));
    });

    test('devolução vira movimento do pedido e o líquido do pedido é o liberado', () => {
        const lista = conversao.movimentosDoPedido({ order_sn: 'P2', escrow_release_time: 1765000000 }, { order_sn: 'P2', order_income: { ...oi, escrow_amount: 0, seller_return_refund: -69.91 } });
        expect(lista.map((m) => m.tipo)).toEqual(['venda', 'taxa_servico', 'devolucao']);
        const liquido = lista.reduce((s, m) => s + (m.valorCredito || 0) - (m.valorDebito || 0), 0);
        expect(Math.round(liquido * 100) / 100).toBe(0);
    });

    test('chaves estáveis: o mesmo repasse buscado de novo não duplica', () => {
        const a = movimentos.prepararMovimentos(conversao.movimentosDoPedido({ order_sn: 'P1', escrow_release_time: 1765000000 }, { order_sn: 'P1', order_income: oi }));
        const b = movimentos.prepararMovimentos(conversao.movimentosDoPedido({ order_sn: 'P1', escrow_release_time: 1765000000 }, { order_sn: 'P1', order_income: oi }));
        expect(a.map((m) => m.chave)).toEqual(b.map((m) => m.chave));
        expect(new Set(a.map((m) => m.chave)).size).toBe(a.length);
    });

    test('carteira: saque criado/cancelado e ajustes; liberação e saque concluído ficam de fora', () => {
        const lista = conversao.movimentosDaCarteira([
            { transaction_id: 1, transaction_type: 201, amount: -150, create_time: 1765000000, withdrawal_id: 9 },
            { transaction_id: 2, transaction_type: 202, amount: -150, create_time: 1765000100, withdrawal_id: 9 },
            { transaction_id: 3, transaction_type: 203, amount: 150, create_time: 1765000200, withdrawal_id: 9 },
            { transaction_id: 4, transaction_type: 101, amount: 69.91, create_time: 1765000300, order_sn: 'P1' },
            { transaction_id: 5, transaction_type: 450, amount: -12.5, create_time: 1765000400, description: 'Ajuste de frete' },
        ]);
        expect(lista.map((m) => [m.tipo, m.valorCredito, m.valorDebito, m.grupo])).toEqual([
            ['saque', 0, 150, ''], ['saque', 150, 0, ''], ['ajuste', 0, 12.5, ''],
        ]);
    });
});

describe('motor de conciliação com os movimentos da Shopee', () => {
    const oi = simulador.pedidoExemplo('X', 0).order_income;
    const grupoDe = (order_income) => {
        const lista = conversao.movimentosDoPedido({ order_sn: 'P1', escrow_release_time: 1765000000 }, { order_sn: 'P1', order_income })
            .map((m, i) => ({
                id: i + 1, grupo: m.grupo, tipo: m.tipo, descricao: m.descricao, data: m.dataLiberacao, pedidoExterno: m.pedidoExterno,
                valorBruto: m.valorBruto || 0, valorCredito: m.valorCredito || 0, valorDebito: m.valorDebito || 0,
                tarifaMarketplace: m.tarifaMarketplace || 0, tarifaParcelamento: 0, tarifaFrete: m.tarifaFrete || 0, impostos: m.impostos || 0,
                cupomVendedor: m.cupomVendedor || 0, situacao: 'P', titulosVinculados: [], aceitarDiferenca: false,
            }));
        return { chave: 'P1', numero: 'P1', movimentos: lista };
    };
    const pedido = (valorTitulo) => [{
        id: 10, numero: 'P1', filial: 1, situacao: 'FA', titulos: [{ id: 501, valor: valorTitulo, saldo: valorTitulo, baixado: false, filial: 1 }],
    }];

    test('título pelo Total global (94,91): baixa pelo título com comissão e taxa de serviço como despesas', () => {
        const v = conciliacao.classificarVenda(grupoDe(oi), { pedidos: pedido(94.91), empresaId: 1, tolerancia: 0.05 });
        expect(v.situacao).toBe('CONCILIAVEL');
        expect(v.valor_titulo).toBe(94.91);
        expect(v.despesas).toMatchObject({ comissao: 9.85, taxa_servico: 15.15 });
        expect(v.liquido).toBe(69.91);
    });

    test('título pelo Valor Total (99,90): baixa pelo preço cheio e o Pix vira despesa', () => {
        const v = conciliacao.classificarVenda(grupoDe(oi), { pedidos: pedido(99.9), empresaId: 1, tolerancia: 0.05, descontoComoDespesa: true });
        expect(v.situacao).toBe('CONCILIAVEL');
        expect(v.valor_titulo).toBe(99.9);
        expect(v.despesas).toMatchObject({ comissao: 9.85, taxa_servico: 15.15, cupom: 4.99 });
    });

    test('devolução total: Devolvida, sem baixa, com a taxa de serviço no parâmetro dela', () => {
        const v = conciliacao.classificarVenda(grupoDe({ ...oi, escrow_amount: 0, seller_return_refund: -69.91 }), { pedidos: pedido(94.91), empresaId: 1, tolerancia: 0.05 });
        expect(v.situacao).toBe('DEVOLVIDA');
        expect(v.acoes).toContain('conciliar_devolucao');
        expect(v.lancamentos_devolucao.map((x) => [x.natureza, x.parametro, x.valor])).toEqual([
            ['C', 'venda', 85.06], ['D', 'taxa_servico', 15.15], ['D', 'devolucao', 69.91],
        ]);
    });

    test('parâmetros e rótulos da conta da Shopee', () => {
        expect(conciliacao.tiposParametro('SHOPEE')).toEqual(expect.arrayContaining(['comissao', 'taxa_servico', 'afiliados', 'cupom', 'ajuste']));
        expect(conciliacao.tiposParametro('MERCADO_LIVRE')).not.toContain('taxa_servico');
    });
});

// O simulador responde pelo transporte falso de mercado_livre/http.js: sem rede (com sockets de verdade, o jest em
// paralelo travava a primeira chamada POST)
describe('contra o simulador', () => {
    const sim = simulador.criar();
    const envSim = { ...env, SHOPEE_API_URL: 'http://127.0.0.1:3096' };
    const abrir = (url) => sim.responder({ metodo: 'GET', url });
    beforeAll(() => http.usarEspera(async () => {}));
    afterAll(() => { http.restaurarTransporte(); http.restaurarEspera(); });
    beforeEach(() => {
        sim.reiniciar();
        http.usarTransporte(async (r) => sim.responder(r));
    });

    async function autorizar() {
        const { url } = oauth.urlAutorizacao(DADOS, { env: envSim });
        const r = abrir(url);
        expect(r.status).toBe(302);
        const volta = new URL(r.headers.location);
        expect(estado.conferir(volta.searchParams.get('state'), { env: envSim })).toMatchObject({ empresaId: 2 });
        return oauth.trocarCodigo(volta.searchParams.get('code'), volta.searchParams.get('shop_id'), { env: envSim });
    }

    test('autoriza a loja, lê o nome e renova (a renovação usada deixa de valer)', async () => {
        const token = await autorizar();
        expect(token).toMatchObject({ usuarioExternoId: String(simulador.SHOP_ID) });
        expect(token.renovacao).toBeTruthy();
        expect(await oauth.lojaAtual({ acesso: token.acesso, shopId: token.usuarioExternoId }, { env: envSim })).toEqual({ id: String(simulador.SHOP_ID), apelido: 'Loja Fictícia Shopee' });
        const novo = await oauth.renovar(token.renovacao, { shopId: token.usuarioExternoId, env: envSim });
        expect(novo.acesso).not.toBe(token.acesso);
        await expect(oauth.renovar(token.renovacao, { shopId: token.usuarioExternoId, env: envSim })).rejects.toMatchObject({ reautorizar: true, status: 409 });
    });

    test('código usado de novo é recusado', async () => {
        const { url } = oauth.urlAutorizacao(DADOS, { env: envSim });
        const volta = new URL(abrir(url).headers.location);
        await oauth.trocarCodigo(volta.searchParams.get('code'), volta.searchParams.get('shop_id'), { env: envSim });
        await expect(oauth.trocarCodigo(volta.searchParams.get('code'), volta.searchParams.get('shop_id'), { env: envSim })).rejects.toBeInstanceOf(cliente.ErroShopee);
    });

    test('lê liberações, detalhes e carteira e converte', async () => {
        const token = await autorizar();
        const loja = { acesso: token.acesso, shopId: token.usuarioExternoId };
        const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
        const inicio = new Date(Date.now() - 3 * 3600 * 1000 - 20 * 24 * 3600 * 1000).toISOString().slice(0, 10);
        const lib = await repasses.liberacoes(loja, { inicio, fim: hoje }, { env: envSim });
        expect(lib.map((x) => x.order_sn).sort()).toEqual(['2612010001AAAA', '2612010002BBBB', '2612010003CCCC']);
        const det = await repasses.detalhes(loja, lib.map((x) => x.order_sn), { env: envSim });
        expect(det).toHaveLength(3);
        const cart = await repasses.carteira(loja, { inicio, fim: hoje }, { env: envSim });
        expect(conversao.movimentosDaCarteira(cart).map((m) => m.tipo)).toEqual(['saque', 'ajuste']);
        const terceiro = conversao.movimentosDoPedido(lib.find((x) => x.order_sn === '2612010003CCCC'), det.find((x) => x.order_sn === '2612010003CCCC'));
        expect(terceiro.map((m) => m.tipo)).toEqual(['venda', 'taxa_servico', 'afiliados']);
        // a janela de 20 dias foi dividida em duas consultas de no máximo 15
        expect(sim.estado().chamadas.filter((c) => c.caminho === '/api/v2/payment/get_escrow_list')).toHaveLength(2);
    });

    test('acesso inválido pede renovação; falha 500 é tentada de novo', async () => {
        {
            await expect(repasses.liberacoes({ acesso: 'ac-falso', shopId: simulador.SHOP_ID }, { inicio: '2026-12-01', fim: '2026-12-02' }, { env: envSim }))
                .rejects.toMatchObject({ renovar: true, status: 409 });
            const token = await autorizar();
            sim.estado().falhar500 = 1;
            const lib = await repasses.liberacoes({ acesso: token.acesso, shopId: token.usuarioExternoId }, { inicio: '2026-12-01', fim: '2026-12-02' }, { env: envSim });
            expect(Array.isArray(lib)).toBe(true);
        }
    });

    test('renovação do acesso gravado escolhe a da Shopee pela plataforma da conta', async () => {
        const token = await autorizar();
        const ctx = contas.contexto('SHOPEE', token.usuarioExternoId);
        const linha = {
            PLATAFORMA: 'SHOPEE', USUARIO_EXTERNO_ID: token.usuarioExternoId, SITUACAO: 'A', TOKEN_EXPIRA_EM: '2020-01-01 00:00:00',
            ACCESS_TOKEN: cripto.cifrar(token.acesso, ctx, envSim), REFRESH_TOKEN: cripto.cifrar(token.renovacao, ctx, envSim),
        };
        const r = await contas.renovarSeNecessario(linha, { env: envSim });
        expect(r.acesso).not.toBe(token.acesso);
        expect(cripto.decifrar(r.gravar.REFRESH_TOKEN, ctx, envSim)).not.toBe(token.renovacao);
    });
});
