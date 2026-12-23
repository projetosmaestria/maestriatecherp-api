const crypto = require('crypto');

const bancoFalso = { linhas: [], consultas: [], query: jest.fn(), transaction: async () => ({ commit: async () => {}, rollback: async () => {} }) };
jest.mock('../../databases/sq_principal', () => ({
    query: (...a) => global.__bancoGateways.query(...a), transaction: (...a) => global.__bancoGateways.transaction(...a),
}));
global.__bancoGateways = bancoFalso;

const http = require('../../services/marketplace/mercado_livre/http');
const contas = require('../../services/marketplace/mercado_livre/contas');
const cripto = require('../../services/marketplace/mercado_livre/cripto');
const conciliacao = require('../../services/marketplace/mercado_livre/conciliacao');
const movimentos = require('../../services/marketplace/mercado_livre/movimentos');
const leitor = require('../../services/marketplace/mercado_livre/leitor_liberacoes');
const relatorio = require('../../services/marketplace/mercado_livre/relatorio_liberacoes');
const tipos = require('../../services/marketplace/mercado_livre/tipos');
const catalogo = require('../../utils/integracoes_catalogo');
const gateways = require('../../services/marketplace/gateways');
const cliente = require('../../services/marketplace/gateways/cliente');
const cron = require('../../services/marketplace/gateways/cron');
const simulador = require('../../demo/gateways_simulado');

// Pagar.me e Mercado Pago na conciliação: tudo contra o simulador, sem rede.
const { config, conexao, conversao } = gateways;
const AGORA = Date.parse('2026-12-20T15:00:00Z');
const CHAVE = crypto.randomBytes(32).toString('base64');
const ENV = { MARKETPLACE_CHAVE_CRIPTOGRAFIA: CHAVE, PAGARME_API_URL: 'http://localhost:3097/core/v5', MERCADO_PAGO_API_URL: 'http://localhost:3097', MULTI_EMPRESA: 'N', DB_PREFIX: 'teste' };
const LIMPAR = ['PAGARME_LIBERADO', 'MERCADO_PAGO_LIBERADO', 'PAGARME_AGENDADO', 'MERCADO_PAGO_AGENDADO'];
const antesEnv = { ...process.env };
let sim;

beforeEach(() => {
    LIMPAR.forEach((k) => { delete process.env[k]; });
    Object.assign(process.env, ENV);
    sim = simulador.criar({ agora: AGORA });
    http.usarTransporte(async (r) => sim.responder(r));
    http.usarEspera(async () => {});
    gateways.usarEspera(async () => {});
    bancoFalso.query.mockReset();
    bancoFalso.query.mockResolvedValue([]);
});
afterEach(() => { http.restaurarTransporte(); http.restaurarEspera(); jest.restoreAllMocks(); });
afterAll(() => { process.env = antesEnv; });

/** Movimentos convertidos → linhas como saem do banco. */
const doBanco = (lista) => lista.map((m, i) => conciliacao.movimentoDaLinha({
    ID: i + 1, GRUPO: m.grupo, TIPO: m.tipo, DESCRICAO: m.descricao, DATA_LIBERACAO: m.dataLiberacao, PEDIDO_EXTERNO: m.pedidoExterno, REFERENCIA_EXTERNA: m.referenciaExterna,
    PAGAMENTO_ID: m.pagamentoId, VALOR_BRUTO: m.valorBruto, VALOR_CREDITO: m.valorCredito, VALOR_DEBITO: m.valorDebito, TARIFA_MARKETPLACE: m.tarifaMarketplace,
    TARIFA_PARCELAMENTO: m.tarifaParcelamento, TARIFA_FRETE: m.tarifaFrete, IMPOSTOS: m.impostos, CUPOM_VENDEDOR: m.cupomVendedor, SITUACAO: 'P',
}));
const pedido = (numero, valores, extra = {}) => ({
    id: 10, numero, numeros: [numero], filial: 1, situacao: 'FI', titulos: valores.map((valor, i) => ({ id: 100 + i, parcela: i + 1, vencimento: `2026-12-${10 + i}`, valor, saldo: valor, baixado: false })), ...extra,
});
const classificar = (movs, pedidos, extra = {}) => conciliacao.agrupar(doBanco(movs)).map((g) => conciliacao.classificarVenda(g, { pedidos, empresaId: 1, plataforma: 'PAGAR.ME', ...extra }));
const daCobranca = (code) => {
    const c = sim.estado.cobrancas.find((x) => x.code === code);
    return conversao.movimentosDaCobranca(c, sim.estado.recebiveis.filter((r) => r.charge_id === c.id));
};

describe('configuração', () => {
    test('sem LIBERADO só vale o simulador local', () => {
        expect(config.pendencias('PAGAR.ME', { MARKETPLACE_CHAVE_CRIPTOGRAFIA: 'x' })).toEqual(['PAGARME_LIBERADO=S (ou PAGARME_API_URL do simulador local)']);
        expect(config.pendencias('MERCADO_PAGO', { MARKETPLACE_CHAVE_CRIPTOGRAFIA: 'x', MERCADO_PAGO_LIBERADO: 'S' })).toEqual([]);
        expect(config.pendencias('PAGAR.ME', ENV)).toEqual([]);
        expect(config.pendencias('PAGAR.ME', { ...ENV, MARKETPLACE_CHAVE_CRIPTOGRAFIA: '' })).toEqual(['MARKETPLACE_CHAVE_CRIPTOGRAFIA']);
        expect(config.ler('PAGAR.ME', {}).apiUrl).toBe('https://api.pagar.me/core/v5');
    });
    test('sem liberação nada sai para a rede (503)', async () => {
        delete process.env.PAGARME_API_URL;
        const chamou = jest.fn();
        http.usarTransporte(chamou);
        await expect(cliente.recebedores('sk_simulador_loja')).rejects.toMatchObject({ status: 503 });
        expect(chamou).not.toHaveBeenCalled();
    });
    test('busca diária desligada por padrão e com SAX_SEM_CRON', () => {
        expect(cron.ligadas({})).toEqual([]);
        expect(cron.ligadas({ PAGARME_AGENDADO: 'S' })).toEqual(['PAGAR.ME']);
        expect(cron.ligadas({ PAGARME_AGENDADO: 'S', MERCADO_PAGO_AGENDADO: 'S', SAX_SEM_CRON: '1' })).toEqual([]);
    });
    test('cartões da Loja levam à conciliação', () => {
        for (const chave of ['pagarme', 'mercadopago']) expect(catalogo.obter(chave)).toMatchObject({ web: 'informativa', tela: 'financial/marketplace_reconciliation?contas=1' });
    });
});

describe('credencial', () => {
    test('recusa chave pública e formatos errados', () => {
        expect(conexao.problemaDaChave('PAGAR.ME', 'pk_abc')).toMatch(/pública/);
        expect(conexao.problemaDaChave('PAGAR.ME', 'abc')).toMatch(/sk_/);
        expect(conexao.problemaDaChave('PAGAR.ME', 'sk_abc')).toBe('');
        expect(conexao.problemaDaChave('MERCADO_PAGO', 'APP_USR-12345678-1234-1234-1234-123456789abc')).toMatch(/public key/);
        expect(conexao.problemaDaChave('MERCADO_PAGO', 'APP_USR-123-456-abc-789')).toBe('');
        expect(conexao.problemaDaChave('MERCADO_PAGO', '')).toMatch(/Informe/);
    });
    test('Pagar.me: um recebedor entra direto; com dois, pede a escolha', async () => {
        const gravar = jest.spyOn(contas, 'gravarConexao').mockResolvedValue({ id: 5, novo: true, antes: null });
        const base = { empresaId: 1, plataforma: 'PAGAR.ME', apelido: 'Loja' };
        await conexao.conectar({ ...base, token: 'sk_simulador_loja' });
        expect(gravar.mock.calls[0][0]).toMatchObject({ plataforma: 'PAGAR.ME', externo: { id: simulador.RECEBEDOR.id }, token: { acesso: 'sk_simulador_loja', expiraEm: null } });
        await expect(conexao.conectar({ ...base, token: 'sk_simulador_dois' })).rejects.toMatchObject({ status: 409, detalhes: { codigo: 'recebedores' } });
        await conexao.conectar({ ...base, token: 'sk_simulador_dois', recebedor: simulador.OUTRO.id });
        expect(gravar.mock.calls[1][0].externo.id).toBe(simulador.OUTRO.id);
        await expect(conexao.conectar({ ...base, token: 'sk_simulador_dois', recebedor: 're_de_outra' })).rejects.toMatchObject({ status: 422 });
    });
    test('credencial recusada: mensagem sem a chave', async () => {
        const erro = await conexao.conectar({ empresaId: 1, plataforma: 'PAGAR.ME', apelido: 'x', token: 'sk_segredo_errado' }).catch((e) => e);
        expect(erro).toMatchObject({ status: 409, codigo: 'credencial' });
        expect(erro.message).not.toContain('sk_segredo_errado');
    });
    test('usar a do desktop: lê da tabela da empresa; sem ela, 404', async () => {
        jest.spyOn(contas, 'gravarConexao').mockResolvedValue({ id: 5, novo: true, antes: null });
        await expect(conexao.conectar({ empresaId: 1, plataforma: 'PAGAR.ME', apelido: 'x', usarDesktop: true })).rejects.toMatchObject({ status: 404 });
        bancoFalso.query.mockResolvedValue([{ valor: 'sk_simulador_loja' }]);
        await conexao.conectar({ empresaId: 1, plataforma: 'PAGAR.ME', apelido: 'x', usarDesktop: true });
        expect(contas.gravarConexao.mock.calls[0][0].token.acesso).toBe('sk_simulador_loja');
        expect(bancoFalso.query.mock.calls.every(([sql]) => /^\s*SELECT/.test(sql))).toBe(true); // o desktop só é lido
    });
    test('Mercado Pago: identifica a conta, configura o relatório e barra a mesma carteira do Mercado Livre', async () => {
        jest.spyOn(contas, 'gravarConexao').mockResolvedValue({ id: 6, novo: true, antes: null });
        const dados = { empresaId: 1, plataforma: 'MERCADO_PAGO', apelido: 'x', token: simulador.ACESSO_MP };
        const r = await conexao.conectar(dados);
        expect(r.avisos).toEqual([]);
        expect(contas.gravarConexao.mock.calls[0][0].externo).toEqual({ id: '5550001112', apelido: 'LOJA_EXEMPLO' });
        expect(sim.estado.configuracao.columns.length).toBeGreaterThan(10);
        bancoFalso.query.mockResolvedValue([{ empresa_id: 2 }]);
        await expect(conexao.conectar(dados)).rejects.toMatchObject({ status: 409 });
    });
    test('conta por chave não renova: devolve a chave e exige outra quando recusada', async () => {
        const ctx = contas.contexto('PAGAR.ME', 're_1');
        const linha = { PLATAFORMA: 'PAGAR.ME', USUARIO_EXTERNO_ID: 're_1', ACCESS_TOKEN: cripto.cifrar('sk_x', ctx, ENV), REFRESH_TOKEN: null, SITUACAO: 'A' };
        const renovar = jest.fn();
        expect(await contas.renovarSeNecessario(linha, { env: ENV, renovar })).toEqual({ acesso: 'sk_x', gravar: null });
        expect(linha.ACCESS_TOKEN).not.toContain('sk_x');
        await expect(contas.renovarSeNecessario({ ...linha, SITUACAO: 'R' }, { env: ENV, renovar })).rejects.toMatchObject({ status: 409 });
        expect(renovar).not.toHaveBeenCalled();
    });
});

describe('Pagar.me: conversão', () => {
    test('à vista: bruto, tarifa e líquido em reais, no dia do pagamento', () => {
        expect(daCobranca('LV-2001')).toEqual([expect.objectContaining({
            tipo: 'venda', grupo: 'LV-2001', pedidoExterno: 'LV-2001', dataLiberacao: '2026-12-11 00:00:00', valorBruto: 200, valorCredito: 192.02, valorDebito: 0, tarifaMarketplace: -7.98,
        })]);
    });
    test('datas: sem hora vale o dia; com hora converte para Brasília', () => {
        expect(conversao.dataDoPagamento('2026-12-11T00:00:00Z')).toBe('2026-12-11 00:00:00');
        expect(conversao.dataDoPagamento('2026-12-11T01:30:00Z')).toBe('2026-12-10 22:30:00');
        expect(conversao.dataDoPagamento('')).toBeNull();
    });
    test('grupo das parcelas: por dia e só as seguidas', () => {
        expect(conversao.faixas([4, 1, 2])).toEqual([[1, 2], [4, 4]]);
        expect(daCobranca('LV-2002')[0].grupo).toBe('LV-2002|1-1/3');
        expect(new Set(daCobranca('LV-2003').map((m) => m.grupo))).toEqual(new Set(['LV-2003|1-3/3']));
        expect(conversao.lerGrupo('LV-2003|1-3/3')).toEqual({ numero: 'LV-2003', parcelas: { inicio: 1, fim: 3, total: 3 } });
        expect(conversao.lerGrupo('LV-2001')).toEqual({ numero: 'LV-2001', parcelas: null });
    });
    test('estorno de uma parcela entra na venda em que ela foi recebida', () => {
        const c = { id: 'ch_9', code: 'LV-9', last_transaction: { installments: 3 } };
        const estorno = { id: 1, type: 'refund', amount: -6000, fee: -239, installment: 2, payment_date: '2026-12-15T00:00:00Z' };
        expect(conversao.movimentosDaCobranca(c, [estorno], { anteriores: ['LV-9|1-3/3'] })[0].grupo).toBe('LV-9|1-3/3');
        expect(conversao.movimentosDaCobranca(c, [estorno])[0].grupo).toBe('LV-9|2-2/3');
    });
    test('código que não cabe na coluna não é cortado: a venda fica com o código da cobrança', () => {
        const m = conversao.movimentosDaCobranca({ id: 'ch_1', code: 'x'.repeat(31) }, [{ id: 1, amount: 100, payment_date: '2026-12-15' }])[0];
        expect(m).toMatchObject({ grupo: 'ch_1', pedidoExterno: '' });
    });
});

describe('situação das vendas', () => {
    test('à vista: conciliável, com o motor conferindo o líquido', () => {
        const [v] = classificar(daCobranca('LV-2001'), [pedido('LV-2001', [200])]);
        expect(v).toMatchObject({ situacao: 'CONCILIAVEL', valor_titulo: 200, liquido: 192.02, despesas: { comissao: 7.98 } });
    });
    test('cada parcela baixa o título dela', () => {
        const p = pedido('LV-2002', [100, 100, 100]);
        const [v] = classificar(daCobranca('LV-2002'), [p]);
        expect(v).toMatchObject({ situacao: 'CONCILIAVEL', numero: 'LV-2002', parcelas: { inicio: 1, fim: 1, total: 3 } });
        expect(v.baixas.map((b) => b.tituloId)).toEqual([100]);
        expect(v.titulos.map((t) => t.id)).toEqual([100]); // a tela mostra só o título da parcela
        const segunda = daCobranca('LV-2002').map((m) => ({ ...m, grupo: 'LV-2002|2-2/3' }));
        expect(classificar(segunda, [p])[0].baixas.map((b) => b.tituloId)).toEqual([101]); // mesmo com a 1ª ainda aberta
        const paga = pedido('LV-2002', [100, 100, 100]);
        Object.assign(paga.titulos[1], { baixado: true, saldo: 0 });
        expect(classificar(segunda, [paga])[0].situacao).toBe('JA_BAIXADA');
    });
    test('antecipada: as três parcelas num recebimento só, com a taxa de antecipação separada', () => {
        const [v] = classificar(daCobranca('LV-2003'), [pedido('LV-2003', [60, 60, 60])]);
        expect(v).toMatchObject({ situacao: 'CONCILIAVEL', valor_titulo: 180, despesas: { comissao: 7.17, parcelamento: 5.7 } });
        expect(v.baixas).toHaveLength(3);
        expect(classificar(daCobranca('LV-2003'), [pedido('LV-2003', [180])])[0].situacao).toBe('CONCILIAVEL');
    });
    test('uma parcela contra um título único: o usuário decide, sem baixa parcial nem desconto', () => {
        const [v] = classificar(daCobranca('LV-2004'), [pedido('LV-2004', [240])]);
        expect(v).toMatchObject({ situacao: 'DIFERENCA', acoes: ['vincular', 'avulso', 'ignorar'], baixas: [] });
        const g = conciliacao.agrupar(doBanco(daCobranca('LV-2004')).map((m) => ({ ...m, titulosVinculados: [100], aceitarDiferenca: true })))[0];
        const manual = conciliacao.classificarVenda(g, { pedidos: [], titulosManuais: new Map([[g.chave, pedido('x', [240]).titulos]]), empresaId: 1, plataforma: 'PAGAR.ME' });
        expect(manual.situacao).toBe('DIFERENCA'); // "aceitar diferença" daria as próximas parcelas como desconto
        expect(manual.acoes).not.toContain('aceitar_diferenca');
        const certo = conciliacao.classificarVenda(g, { pedidos: [], titulosManuais: new Map([[g.chave, pedido('x', [120]).titulos]]), empresaId: 1, plataforma: 'PAGAR.ME' });
        expect(certo.situacao).toBe('CONCILIAVEL');
    });
    test('estorno, contestação, sem pedido e diferença', () => {
        const [e] = classificar(daCobranca('LV-2005'), [pedido('LV-2005', [120])]);
        expect(e).toMatchObject({ situacao: 'DEVOLVIDA', liquido: 0, baixas: [] });
        expect(e.motivo).toContain('no Pagar.me é zero');
        expect(e.motivo).not.toContain('Mercado');
        expect(classificar(daCobranca('LV-2007'), [pedido('LV-2007', [90])])[0]).toMatchObject({ situacao: 'DEVOLUCAO_PARCIAL', liquido: -3.59 });
        expect(classificar(daCobranca('LV-2006'), [])[0].situacao).toBe('SEM_PEDIDO');
        expect(classificar(daCobranca('LV-2008'), [pedido('LV-2008', [149])])[0]).toMatchObject({ situacao: 'DIFERENCA', diferenca: 1 });
    });
    test('parâmetros e rótulos do Pagar.me', () => {
        expect(conciliacao.tiposParametro('PAGAR.ME')).toEqual(['comissao', 'parcelamento', 'venda', 'devolucao', 'outro']);
        expect(conciliacao.tiposParametro('MERCADO_PAGO')).toContain('cupom');
        expect(tipos.rotulo('parcelamento', 'PAGAR.ME')).toBe('Taxa de antecipação do Pagar.me');
        expect(tipos.rotulo('parcelamento', 'MERCADO_LIVRE')).toBe('Custo do parcelamento sem juros');
    });
});

describe('busca no Pagar.me', () => {
    const conta = { id: 7, empresa_id: 1, plataforma: 'PAGAR.ME', situacao: 'A', manual: 'N', usuario_externo_id: simulador.RECEBEDOR.id };
    let gravados;
    beforeEach(() => {
        gravados = [];
        jest.spyOn(contas, 'acessoValido').mockResolvedValue('sk_simulador_loja');
        jest.spyOn(contas, 'marcar').mockResolvedValue();
        jest.spyOn(movimentos, 'gravar').mockImplementation(async ({ movimentos: l }) => { gravados.push(...l); return { total: l.length, novos: l.length, existentes: 0 }; });
        bancoFalso.query.mockImplementation(async (sql, o) => (/PAGAMENTO_ID AS id/.test(sql)
            ? gravados.filter((m) => o.replacements.ids.includes(m.pagamentoId)).map((m) => ({ id: m.pagamentoId })) : []));
    });
    const buscar = (extra = {}) => gateways.sincronizar({ conta, inicio: '2026-12-10', fim: '2026-12-20', agora: AGORA, ...extra });

    test('traz tudo uma vez só: buscar de novo não consulta as cobranças nem duplica', async () => {
        expect(await buscar()).toMatchObject({ novos: 12, existentes: 0, incompleto: false });
        const consultas = () => sim.estado.chamadas.filter((c) => c.caminho.includes('/charges/')).length;
        const antes = consultas();
        expect(await buscar()).toMatchObject({ novos: 0, existentes: 12, incompleto: false });
        expect(consultas()).toBe(antes);
    });
    test('created_since vai sempre: a parcela de uma venda de 11 meses atrás aparece', async () => {
        const antiga = sim.estado.recebiveis.find((r) => r.id === 9001);
        antiga.created_at = '2026-01-20T10:00:00Z';
        await buscar();
        expect(gravados.map((m) => m.pagamentoId)).toContain('9001');
    });
    test('segue o cursor das páginas', async () => {
        sim.estado.paginaMaxima = 1;
        expect((await buscar()).novos).toBe(12);
    });
    test('sem tempo devolve o dia para continuar e a chamada seguinte termina', async () => {
        const r = await buscar({ limiteMs: 0 });
        expect(r).toMatchObject({ incompleto: true, continuar: '2026-12-10', novos: 0 });
        expect((await buscar({ continuar: r.continuar })).incompleto).toBe(false);
        // Um continuar inválido recomeça do início do período
        expect((await buscar({ continuar: 'x' })).total).toBe(12);
    });
    test('cobrança apagada no Pagar.me não trava a busca', async () => {
        sim.estado.cobrancas.shift();
        expect((await buscar()).novos).toBe(12);
        expect(gravados.find((m) => m.pagamentoId === '9001')).toMatchObject({ pedidoExterno: '', grupo: 'ch_simulador0001' });
    });
    test('chave recusada marca a conta para receber outra', async () => {
        contas.acessoValido.mockResolvedValue('sk_revogada');
        await expect(buscar()).rejects.toMatchObject({ status: 409, codigo: 'credencial' });
        expect(contas.marcar).toHaveBeenCalledWith(7, expect.objectContaining({ SITUACAO: 'R' }));
    });
    test('limite de consultas: avisa sem marcar a credencial', async () => {
        sim.estado.limitar = 10;
        await expect(buscar()).rejects.toMatchObject({ status: 503 });
        expect(contas.marcar.mock.calls[0][1].SITUACAO).toBeUndefined();
    });
    test('período e conta inválidos', async () => {
        await expect(buscar({ inicio: '2026-08-01' })).rejects.toThrow('92 dias');
        await expect(buscar({ fim: '2026-12-21' })).rejects.toThrow('depois de hoje');
        await expect(buscar({ inicio: '2026-02-30' })).rejects.toThrow('AAAA-MM-DD');
        await expect(buscar({ conta: { ...conta, plataforma: 'MERCADO_LIVRE' } })).rejects.toMatchObject({ status: 409 });
        await expect(buscar({ conta: { ...conta, manual: 'S' } })).rejects.toMatchObject({ status: 409 });
        await expect(buscar({ conta: { ...conta, situacao: 'R' } })).rejects.toMatchObject({ status: 409 });
    });
});

describe('Mercado Pago', () => {
    const conta = { id: 8, empresa_id: 1, plataforma: 'MERCADO_PAGO', situacao: 'A', manual: 'N', usuario_externo_id: '5550001112' };
    const lidos = () => leitor.lerArquivo(Buffer.from(simulador.relatorioMercadoPago(sim.dia, '2026-12-10', '2026-12-20')), 'x.csv');

    test('pedido vem da referência da loja, não do número interno do Mercado Pago', () => {
        const r = lidos();
        expect(r.conferencia.confere).toBe(true);
        expect(r.movimentos[0]).toMatchObject({ tipo: 'venda', grupo: '880001' }); // leitura do Mercado Livre
        const l = conversao.ajustarMercadoPago(r.movimentos);
        expect(l.map((m) => [m.tipo, m.grupo])).toEqual([
            ['venda', 'LV-3001'], ['venda', 'LV-3002'], ['venda', 'LV-3003'], ['venda', 'LV-3004'], ['devolucao', 'LV-3004'], ['credito_avulso', ''], ['saque', ''],
        ]);
        const v = classificar(l, [pedido('LV-3001', [180])], { plataforma: 'MERCADO_PAGO' });
        expect(v.find((x) => x.numero === 'LV-3001')).toMatchObject({ situacao: 'CONCILIAVEL', despesas: { comissao: 8.98 } });
        expect(v.find((x) => x.numero === 'LV-3004').situacao).toBe('DEVOLVIDA');
    });
    test('pagamento só com a referência (sem pedido interno) também é venda; cobrança do Mercado Livre não', () => {
        const base = { descricao: 'payment', pedidoExterno: '', grupo: '' };
        expect(conversao.ajustarMercadoPago([{ ...base, tipo: 'outro', referenciaExterna: 'LV-1' }])[0]).toMatchObject({ tipo: 'venda', grupo: 'LV-1' });
        expect(conversao.ajustarMercadoPago([{ ...base, tipo: 'cobranca', referenciaExterna: 'MELIPAYMENTS-1' }])[0]).toMatchObject({ tipo: 'cobranca', grupo: '' });
        expect(conversao.ajustarMercadoPago([{ ...base, tipo: 'outro', referenciaExterna: 'r'.repeat(41), pagamentoId: '77' }])[0].grupo).toBe('77');
    });

    describe('busca do relatório', () => {
        let importar;
        beforeEach(() => {
            jest.spyOn(contas, 'acessoValido').mockResolvedValue(simulador.ACESSO_MP);
            jest.spyOn(contas, 'marcar').mockResolvedValue();
            importar = jest.spyOn(conciliacao, 'importar').mockResolvedValue({ total: 7, novos: 7, existentes: 0, avisos: [] });
        });
        const buscar = (extra = {}) => gateways.sincronizar({ conta, inicio: '2026-12-10', fim: '2026-12-19', agora: AGORA, ...extra });
        const pedidos = () => sim.estado.chamadas.filter((c) => c.metodo === 'POST').length;

        test('pede, espera ficar pronto e importa; de novo, reaproveita o mesmo relatório', async () => {
            expect(await buscar()).toMatchObject({ novos: 7, incompleto: false });
            expect(importar.mock.calls[0][1]).toMatchObject({ origem: 'API', confirmarOutraConta: true });
            await buscar();
            expect(pedidos()).toBe(1);
        });
        test('demorou: devolve o momento do pedido e continua sem pedir outro', async () => {
            const r = await buscar({ limiteMs: 0 });
            expect(r).toMatchObject({ incompleto: true });
            expect(r.continuar).toMatch(/^\d{13}$/);
            expect(await buscar({ continuar: r.continuar })).toMatchObject({ incompleto: false, novos: 7 });
            expect(pedidos()).toBe(1);
        });
        test('período com hoje não reaproveita relatório velho', () => {
            const p = { inicio: '2026-12-10', fim: '2026-12-20' };
            const item = { inicio: '2026-12-10T03:00:00Z', fim: '2026-12-20T12:00:00Z', criadoEm: '2026-12-20T12:00:00Z', situacao: '' };
            expect(gateways.relatorioDoPeriodo([item], p, AGORA - 15 * 60000)).toBeNull();
            expect(gateways.relatorioDoPeriodo([item], p, AGORA - 4 * 3600000)).toBe(item);
            expect(gateways.relatorioDoPeriodo([{ ...item, situacao: 'pending' }], p, 0)).toBeNull();
        });
        test('período sem liberação não é erro; mais de 31 dias, sim', async () => {
            importar.mockRejectedValue(new conciliacao.ErroConciliacao(422, 'O arquivo não tem nenhum movimento.'));
            expect((await buscar()).avisos[0]).toMatch(/nenhuma liberação/);
            await expect(buscar({ inicio: '2026-11-01' })).rejects.toThrow('31 dias');
        });
        test('o relatório continua valendo para o Mercado Livre sem limite próprio de tempo', async () => {
            await relatorio.criar(simulador.ACESSO_MP, { inicio: '2026-12-10', fim: '2026-12-11' });
            expect(pedidos()).toBe(1);
        });
    });
});
