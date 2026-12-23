/*
 * Tray (sem banco; a loja e o FTP são o simulador demo/tray_simulado.js em porta aleatória de 127.0.0.1):
 * acesso (código, renovação, vencido), cliente HTTP, estoque, preço, cadastro, fotos, fila, vínculos, ligações, conversão
 * dos pedidos, kit, pagamento, pedido de compra, nota e rastreio e as rotas da fila e dos vínculos.
 * Rodar: npx jest test/geral/tray_fila.test.js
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
jest.mock('../../services/integracao/tray/log', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const acesso = require('../../services/integracao/tray/acesso');
const anuncios = require('../../services/integracao/tray/anuncios');
const compra = require('../../services/integracao/tray/compra');
const configuracao = require('../../services/integracao/tray/configuracao');
const http = require('../../services/integracao/tray/cliente_http');
const estoque = require('../../services/integracao/tray/estoque');
const precos = require('../../services/integracao/tray/precos');
const fila = require('../../services/integracao/tray/fila');
const vinculos = require('../../services/integracao/tray/vinculos');
const pagamento = require('../../services/integracao/tray/pagamento');
const conversao = require('../../services/integracao/tray/conversao');
const pedidos = require('../../services/integracao/tray/pedidos');
const catalogo = require('../../services/integracao/tray/catalogo');
const fotos = require('../../services/integracao/tray/fotos');
const retorno = require('../../services/integracao/tray/retorno');
const ligacoes = require('../../services/integracao/tray/ligacoes');
const ctl = require('../../controllers/integracao/tray_fila');
const simulador = require('../../demo/tray_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const AMBIENTE = { TRAY_CONSUMER_KEY: simulador.CONSUMER_KEY, TRAY_CONSUMER_SECRET: simulador.CONSUMER_SECRET, TRAY_CHAVE_CRIPTOGRAFIA: 'ab'.repeat(32) };
const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}/web_api`, acesso: { origem: null, token: '', tokenAte: 0, renovacao: '', renovacaoAte: 0 },
    calculoEstoque: 'ESTOQUE_ATUAL', formulaEstoque: '', integrarEstoque: true, integrarPreco: true, integrarProduto: true, integrarFoto: true, integrarDescricao: true, tabelaPrecoProduto: 1,
    statusPedido: ['A ENVIAR'], statusOrcamento: ['AGUARDANDO PAGAMENTO'], fatorPeso: 1, vinculoSku: 'CODIGO', ...extra,
});
const estado = () => sim.estado().dados;
const chamadas = () => sim.estado().chamadas;
const controle = (rota, corpo = {}) => fetch(`http://127.0.0.1:${porta}/_simulador/${rota}`, { method: 'POST', body: JSON.stringify(corpo) });
/** Autoriza uma configuração em memória e devolve o cliente dela. */
async function cliente(c = conf(), extra = {}) {
    await acesso.autorizar(c, simulador.CODIGO, { env: AMBIENTE, gravar: async () => {} });
    return http.criarCliente(c, { esperar: jest.fn(), pausaMs: 0, env: AMBIENTE, token: async () => sim.estado().acesso.token, ...extra });
}
const pedir = (fn, req) => new Promise((ok) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
    Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
});

beforeEach(async () => {
    jest.clearAllMocks();
    regras.length = 0;
    executadas.length = 0;
    helper.verificarPermissao.mockImplementation(async () => true);
    await controle('reiniciar');
});

describe('Acesso à loja', () => {
    test('o código vira acesso, gravado cifrado e sem aparecer na tela', async () => {
        const gravar = jest.fn(async () => {});
        const c = conf();
        await acesso.autorizar(c, simulador.CODIGO, { env: AMBIENTE, gravar });
        const cred = gravar.mock.calls[0][1];
        expect(cred.access_token).toMatch(/^acesso-ficticio/);
        const cifrado = configuracao.cifrarCredenciais(1, cred, AMBIENTE);
        expect(cifrado).not.toMatch(/ficticio/);
        expect(configuracao.decifrarCredenciais(1, cifrado, AMBIENTE).refresh_token).toBe(cred.refresh_token);
        expect(() => configuracao.decifrarCredenciais(2, cifrado, AMBIENTE)).toThrow(/novo código/);
        const m = configuracao.montar({ ID: 1, EMPRESA_ID: 1, ATIVO: 'S', PROCESSADO_POR: 'WEB', URL: 'http://127.0.0.1:1', CREDENCIAIS_WEB: cifrado }, AMBIENTE);
        expect(configuracao.situacaoAcesso(m)).toBe('valido');
        expect(JSON.stringify(configuracao.paraTela(m, null))).not.toMatch(/ficticio|ficticia/);
    });
    test('código recusado pede outro, sem repetir o código na mensagem', async () => {
        const erro = await acesso.autorizar(conf(), 'codigo-invalido-1', { env: AMBIENTE, gravar: async () => {} }).catch((e) => e);
        expect(erro).toBeInstanceOf(acesso.ErroAcesso);
        expect(erro.message).toMatch(/Gere outro/);
        expect(erro.message).not.toMatch(/codigo-invalido-1/);
    });
    test('empresa do desktop não autoriza pela web e, vencida, não renova', async () => {
        await expect(acesso.autorizar(conf({ processadoPor: 'DESKTOP' }), simulador.CODIGO, { env: AMBIENTE })).rejects.toThrow(/Quem processa/);
        const vencido = conf({ processadoPor: 'DESKTOP', acesso: { origem: 'DESKTOP', token: 'x', tokenAte: 1, renovacao: 'y', renovacaoAte: 0 } });
        expect(configuracao.situacaoAcesso(vencido)).toBe('vencido');
        await expect(acesso.obter(vencido, { env: AMBIENTE })).rejects.toMatchObject({ vencido: true });
        expect(chamadas()).toHaveLength(0);
    });
    test('sem a chave do aplicativo no servidor o motivo é claro', async () => {
        await expect(acesso.autorizar(conf(), simulador.CODIGO, { env: { ...AMBIENTE, TRAY_CONSUMER_KEY: '' }, gravar: async () => {} })).rejects.toMatchObject({ semAplicativo: true });
    });
    test('endereço da loja ganha /web_api uma vez só', () => {
        expect(configuracao.urlBase('https://loja.exemplo.com.br/')).toBe('https://loja.exemplo.com.br/web_api');
        expect(configuracao.urlBase('https://loja.exemplo.com.br/web_api/')).toBe('https://loja.exemplo.com.br/web_api');
    });
});

describe('Cliente HTTP', () => {
    test('endereço externo sem liberação no servidor não é chamado', async () => {
        const buscar = jest.fn();
        const c = http.criarCliente(conf({ urlBase: 'https://loja-externa.exemplo.com.br/web_api' }), { fetch: buscar, env: {}, token: async () => 't' });
        await expect(c.chamar('GET', 'orders')).rejects.toMatchObject({ desligado: true });
        expect(buscar).not.toHaveBeenCalled();
    });
    test('401 renova o acesso uma vez e repete a chamada', async () => {
        const c = conf();
        await acesso.autorizar(c, simulador.CODIGO, { env: AMBIENTE, gravar: async () => {} });
        await controle('config', { vencerAcesso: true });
        const token = jest.fn(async ({ forcar }) => {
            if (forcar) await acesso.autorizar(c, simulador.CODIGO, { env: AMBIENTE, gravar: async () => {} });
            return sim.estado().acesso.token;
        });
        const r = await http.criarCliente(c, { env: AMBIENTE, token }).chamar('GET', 'orders/7001/complete');
        expect(r.Order.id).toBe('7001');
        expect(token.mock.calls.filter(([o]) => o.forcar)).toHaveLength(1);
    });
    test('429 espera o Retry-After e repete; 500 em gravação não é repetido', async () => {
        const esperar = jest.fn();
        const c = await cliente(conf(), { esperar });
        await controle('config', { falhar429: 1 });
        expect((await c.chamar('GET', 'orders/7001')).Order.id).toBe('7001');
        expect(esperar).toHaveBeenCalledWith(1000);
        await controle('config', { falhar500: 1 });
        const antes = chamadas().length;
        await expect(c.chamar('PUT', 'products/501', { corpo: { Product: { stock: 1 } } })).rejects.toMatchObject({ status: 500 });
        expect(chamadas().length - antes).toBe(1);
    });
    test('as listas da loja são abertas, inclusive a das situações', async () => {
        const c = await cliente();
        const { itens } = await c.listarPaginas('orders/statuses', {}, 'OrderStatuses');
        expect(itens).toHaveLength(6);
        expect(itens[1]).toMatchObject({ status: 'A ENVIAR' });
        expect((await c.listarPaginas('orders', {}, 'Orders')).itens[0].id).toBe('7001');
        expect(await require('../../services/integracao/tray/conexao').situacoes(c)).toContainEqual({ id: 4, nome: 'ENVIADO', tipo: 'closed' });
    });
    test('mensagem da loja vem das causas', () => {
        expect(http.mensagemDaLoja({ message: 'Erro', causes: { price: ['inválido'], name: ['vazio'] } })).toBe('inválido; vazio');
        expect(http.mensagemDaLoja({ message: 'Erro' })).toBe('Erro');
    });
});

describe('Conversão do pedido', () => {
    const pedido = (o = {}) => simulador.montarPedido(7100, o);
    test('situação da loja conforme as listas escolhidas; cancelado só fora delas', () => {
        expect(conversao.situacaoDaLoja({ status: 'a enviar' }, conf())).toBe('pago');
        expect(conversao.situacaoDaLoja({ status: 'AGUARDANDO PAGAMENTO' }, conf())).toBe('aguardando');
        expect(conversao.situacaoDaLoja({ status: 'CANCELADO AUTOMATICAMENTE' }, conf())).toBe('cancelado');
        expect(conversao.situacaoDaLoja({ status: 'ENVIADO' }, conf())).toBe('outra');
        expect([conversao.situacaoSax('pago'), conversao.situacaoSax('aguardando'), conversao.situacaoSax('outra')]).toEqual(['AI', 'EA', null]);
    });
    test('documento inválido não vira cliente; endereço de entrega é o do tipo 1', () => {
        expect(conversao.documentoDoPedido({ Customer: { cpf: '111.111.111-11' } })).toEqual({ documento: '', invalido: '11111111111' });
        expect(conversao.documentoDoPedido(pedido()).documento).toHaveLength(11);
        expect(conversao.entrega(pedido({ entrega: { address: 'Rua da Entrega' } })).endereco).toBe('Rua da Entrega');
        expect(conversao.dadosCliente(pedido({ entrega: { address: 'Rua da Entrega' } }), conversao.documentoDoPedido(pedido()).documento).endereco).not.toBe('Rua da Entrega');
    });
    test('no Mercado Livre o envio é o modo de envio dele', () => {
        expect(conversao.envio({ shipment: 'PAC', MlOrder: [{ MlOrder: { shipping_mode: 'me2' } }], shipment_value: '10,50' })).toEqual({ codigo: 'me2', nome: 'me2', valor: 10.5 });
        expect(conversao.numeroMarketplace(pedido({ marketplace: 'MKT-1' }))).toBe('MKT-1');
    });
    test('itens: variação "0" não é variação', () => {
        expect(conversao.itens(pedido({ itens: [{ product_id: 5, variant_id: 0, name: 'A', price: 2, quantity: 3 }] }))[0]).toMatchObject({ posicao: 1, produto_loja: '5', variacao: '', quantidade: 3, unitario: 2 });
    });
});

describe('Kit, pagamento e parcelas', () => {
    test('kit rateado pelo valor de cada item, fechando com o da loja', () => {
        const l = pedidos.ratearKit({ quantidade: 2, unitario: 100, nome: 'Kit' }, [{ produto: 1, quantidade: 3, total: 10 }, { produto: 2, quantidade: 1, total: 20 }], 9);
        expect(l.map((x) => x.bruto)).toEqual([66.67, 133.33]);
        expect(l.map((x) => x.quantidade)).toEqual([6, 2]);
        expect(Math.round(l.reduce((s, x) => s + x.quantidade * x.unitario, 0) * 100) / 100).toBe(200);
        expect(pedidos.ratearKit({ quantidade: 1, unitario: 10, nome: 'K' }, [{ produto: 1, quantidade: 1, total: 0 }, { produto: 2, quantidade: 1, total: 0 }], 9).map((x) => x.bruto)).toEqual([5, 5]);
    });
    test('parcelas da loja fecham com o total com frete; sem ligação usa o tipo padrão e avisa', () => {
        const p = simulador.montarPedido(7001, { parcelas: 3, valorFrete: 20, itens: [{ product_id: 1, name: 'A', price: 80, quantity: 1 }] });
        const r = pagamento.calcular(p, { depara: { [simulador.FORMAS.cartao.toUpperCase()]: { tipo_recebimento_id: 5 } }, tipoPadrao: 1, tipos: { 5: { cartao: true, dias_compensacao: 0 } }, formas: {} }, { hoje: '2026-12-23', pago: true });
        expect(r).toMatchObject({ tipo_recebimento_id: 5, total: 100, frete: 20, quantidade: 3, pendencias: [] });
        expect(r.parcelas.reduce((s, x) => Math.round((s + x.valor) * 100) / 100, 0)).toBe(100);
        const s = pagamento.calcular(p, { depara: {}, tipoPadrao: 1, tipos: { 1: {} }, formas: {} }, { hoje: '2026-12-23', pago: true });
        expect(s.tipo_recebimento_id).toBe(1);
        expect(s.pendencias[0]).toMatch(/tipo padrão/);
        expect(pagamento.calcular(p, {}, { hoje: '2026-12-23' }).pendencias).toEqual([pagamento.PENDENCIA_SEM_TIPO]);
    });
    test('juros ou desconto da forma de pagamento viram acréscimo ou desconto', () => {
        const base = { ProductsSold: [{ ProductsSold: { price: '100', quantity: '1' } }], shipment_value: '10', taxes: '0', discount: '5' };
        expect(pagamento.totais({ ...base, total: '108' })).toMatchObject({ total: 108, desconto: 5, acrescimo: 3 });
        expect(pagamento.totais({ ...base, total: '100' })).toMatchObject({ total: 100, desconto: 10, acrescimo: 0 });
    });
    test('conferência dos cancelados: do último dia lido até hoje, no máximo 7 dias', () => {
        expect(pedidos.diasDosCancelados('2026-12-22', '2026-12-23')).toEqual(['2026-12-22', '2026-12-23']);
        expect(pedidos.diasDosCancelados('2026-01-01', '2026-12-23')).toHaveLength(7);
    });
});

describe('Pedido de compra automático', () => {
    test('agrupa por fornecedor, só o que tem compra automática', () => {
        const g = compra.porFornecedor([
            { produto: 1, unidade: 0, quantidade: 1, custo: 10, automatica: 'S', fornecedor: 7 }, { produto: 1, unidade: 0, quantidade: 2, custo: 10, automatica: 'S', fornecedor: 7 },
            { produto: 2, unidade: 0, quantidade: 1, custo: 5, automatica: 'N', fornecedor: 7 }, { produto: 3, unidade: 0, quantidade: 1, custo: 5, automatica: 'S', fornecedor: 0 },
        ]);
        expect([...g.keys()]).toEqual([7]);
        expect(g.get(7)).toEqual([{ produto: 1, item_unidade: 0, quantidade: 3, unitario: 10 }]);
    });
    test('parcelas somam o total e o mês curto não pula', () => {
        const p = compra.parcelas(100, { parcelas: 3, entrada: 0, intervalo: 30 }, '2026-12-31');
        expect(p.map((x) => x.valor)).toEqual([33.33, 33.33, 33.34]);
        expect(p.map((x) => x.vencimento)).toEqual(['2026-12-31', '2027-01-31', '2027-02-28']);
    });
});

describe('Estoque e preço', () => {
    test('"Estoque atual" usa o saldo do setor; customizada vazia é erro', () => {
        expect(estoque.formulaDoCalculo(conf({ formulaEstoque: 'funProdVenda' }))).toBe('funEstoqueAtual');
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_REAL' }))).toBeNull();
        expect(() => estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO' }))).toThrow(/fórmula/);
    });
    test('saldo fixo vale sempre; margem desconta e não fica negativo', () => {
        expect(estoque.quantidade({ fixo: true, valorFixo: 10, margem: 3 }, 2)).toBe(10);
        expect(estoque.quantidade({ fixo: false, valorFixo: 10, margem: 3 }, 5.9)).toBe(2);
        expect(estoque.quantidade({ fixo: false, margem: 3 }, 1)).toBe(0);
    });
    test('kit: o item que limita define o saldo', async () => {
        const saldos = { 1: 10, 2: 3 };
        const r = await estoque.saldoDoKit(conf(), 9, [1], { itens: [{ produto: 1, quantidade: 2 }, { produto: 2, quantidade: 1 }], estoqueReal: async (p) => saldos[p] });
        expect(r).toBe(3);
    });
    test('sem setor na integração é erro de configuração (não zera a loja)', async () => {
        await expect(estoque.enviar(conf(), await cliente(), [101], { setores: [], ligados: new Map([[101, { codigo: 101, integrar: true, fixo: false, margem: 0, codigos: ['501'], alvos: [{ id: '501' }] }]]) })).rejects.toMatchObject({ configuracao: true });
    });
    const ctx = (l = {}) => ({ produto: { codigo: 101, indexado: false, custo: 20 }, indice: 0, linhas: [{ TABELA: 1, PRECO: 50, PROMOCAO: 0, PROMOCIONAL_MARCADO: 'N', VALID_PROM: null, ...l }] });
    test('promoção com validade é enviada (o desktop nunca enviava) e a vencida é encerrada', () => {
        const m = precos.montar(ctx({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-31' }), 1, { hoje: '2026-12-23' });
        expect(precos.campos(m, { hoje: '2026-12-23', ontem: '2026-12-22' })).toEqual({ price: 50, cost_price: 20, promotional_price: 45, start_promotion: '2026-12-23', end_promotion: '2026-12-31' });
        const v = precos.montar(ctx({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-01' }), 1, { hoje: '2026-12-23' });
        expect(precos.campos(v, { hoje: '2026-12-23', ontem: '2026-12-22' })).toMatchObject({ promotional_price: 0, end_promotion: '2026-12-22' });
    });
    test('preço zerado ou fora da tabela é problema, nunca vai zero', () => {
        expect(precos.montar(ctx({ PRECO: 0 }), 1).problema).toMatch(/zerado/);
        expect(precos.montar(ctx(), 2).problema).toMatch(/tabela 2/);
        expect(() => precos.exigirTabela(conf({ tabelaPrecoProduto: null }))).toThrow();
    });
});

describe('Anúncios, cadastro e fotos', () => {
    test('código de variação e pai da grade; dois pais sem agrupador não chutam', () => {
        expect(anuncios.alvosDe({ tipo: 'TRAY_ID', codigos: [5] })).toEqual([{ id: '5', variacao: false, pai: '', tipo: 'TRAY_ID' }]);
        expect(anuncios.alvosDe({ tipo: 'VARIACAO_ID', codigos: [6], pais: ['9'] })[0]).toMatchObject({ variacao: true, pai: '9' });
        expect(anuncios.alvosDe({ tipo: 'VARIACAO_ID', codigos: [6], pais: ['9', '10'] })[0].pai).toBe('');
        expect(anuncios.alvosDe({ tipo: 'VARIACAO_ID', codigos: [6], pais: ['9', '10'], agrupador: '10' })[0].pai).toBe('10');
    });
    test('medida da característica e categoria com o grupo como pai', () => {
        expect([catalogo.medida('12,5 cm'), catalogo.medida('1.234,5'), catalogo.medida('')]).toEqual([12.5, 1234.5, 0]);
        expect(catalogo.corpoCategoria({ nome: 'Pisos' }, 33).Category).toMatchObject({ name: 'Pisos', parent_id: 33 });
    });
    test('fotos: até 15, as que sobraram na loja são apagadas e só os arquivos nossos saem do FTP', () => {
        expect(Object.keys(fotos.corpo(Array.from({ length: 20 }, (_, i) => `u${i}`)).Images)).toHaveLength(15);
        expect(fotos.corpo(['u1'], 3).Images).toEqual({ picture_source_1: 'u1', picture_source_2: ' ', picture_source_3: ' ' });
        const a = `p1-${'a'.repeat(16)}.jpg`;
        expect(fotos.antigos([a, `p12-${'b'.repeat(16)}.jpg`, 'logo-p1.jpg'], [`p1-${'c'.repeat(16)}.jpg`])).toEqual([a]);
    });
    test('foto grande é reduzida ao tamanho aceito', async () => {
        const sharp = require('sharp');
        const r = await fotos.paraLoja(await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#123456' } }).png().toBuffer());
        const m = await sharp(r).metadata();
        expect(m.format).toBe('jpeg');
        expect(Math.max(m.width, m.height)).toBeLessThanOrEqual(fotos.MAX_LADO);
        expect(r.length).toBeLessThanOrEqual(fotos.MAX_BYTES);
    });
    test('endereço público das fotos é a rota sem login da API, com a empresa', () => {
        process.env.TRAY_URL_FOTOS = 'https://api.exemplo.com.br/';
        try { expect(fotos.basePublica()).toMatch(/^https:\/\/api\.exemplo\.com\.br(\/cnpj\/\w+)?\/integracao\/tray\/foto$/); } finally { delete process.env.TRAY_URL_FOTOS; }
    });
    test('nome de foto fora do formato não é procurado', async () => {
        expect(await fotos.arquivo('../../.env')).toBeNull();
        expect(executadas).toHaveLength(0);
    });
});

describe('Nota e rastreio', () => {
    test('rastreio leva o código, a data e a situação de enviado', () => {
        expect(retorno.corpoRastreio(conf({ statusEnviado: 4 }), { cod: 'X1', coleta: '2026-12-23' })).toEqual({ Order: { sending_code: 'X1', sending_date: '2026-12-23', status_id: 4 } });
        expect(retorno.corpoRastreio(conf(), { cod: 'X1' })).toEqual({ Order: { sending_code: 'X1' } });
    });
});

describe('Vínculos', () => {
    const um = (e, tipo) => vinculos.validar({ empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', ...e }] }, [1], tipo);
    test('códigos só com números, sem repetir; empresa sem a integração é recusada', () => {
        expect(um({ codigos: ['0501', '502'] }).empresas[0].codigos).toEqual(['501', '502']);
        expect(um({ codigos: ['501', '0501'] }).erros[0]).toMatch(/repetido/);
        expect(um({ codigos: ['ABC'] }).erros[0]).toMatch(/inválido/);
        expect(vinculos.validar({ empresas: [{ empresa_id: 2, integrar: 'S' }] }, [1]).erros[0]).toMatch(/Empresa 2/);
    });
    test('saldo fixo e margem inválidos são recusados', () => {
        expect(um({ codigos: [], saldo: 'FIXO', valor_fixo: -1 }).erros[0]).toMatch(/saldo fixo/);
        expect(um({ codigos: [], margem: 'x' }).erros[0]).toMatch(/margem/);
    });
});

describe('Canais e formas de entrega', () => {
    test('a mesma forma de entrega não fica em duas transportadoras', () => {
        const r = ligacoes.validar({ envios: [{ forma_envio: 'PAC', fornecedor: 1 }, { forma_envio: 'pac', fornecedor: 2 }] });
        expect(r.problemas).toHaveLength(1);
        expect(ligacoes.validar({}).canais).toBeNull();
    });
});

describe('Rotas da fila e dos vínculos', () => {
    test('sem permissão responde 403 com o caminho', async () => {
        helper.verificarPermissao.mockImplementation(async () => false);
        for (const [fn, req] of [[ctl.enviar, { params: { id: 1 } }], [ctl.excluir, { params: { id: 1 }, body: { ids: [1] } }], [ctl.salvarVinculos, { params: { tipo: 'produto', id: 1 } }]]) {
            const r = await pedir(fn, req);
            expect(r.status).toBe(403);
            expect(r.corpo.message).toMatch(/Permissões|permissão/);
        }
        expect(auditoria.registrar).not.toHaveBeenCalled();
    });
    test('empresa não liberada responde 404', async () => {
        expect((await pedir(ctl.listar, { params: { id: 2 } })).status).toBe(404);
    });
    test('prioridade: preço e estoque do kit na frente e nota/rastreio no fim da ordem do cadastro', () => {
        expect(fila.PRIORIDADES.GRUPO_PRODUTO).toBeLessThan(fila.PRIORIDADES.PRODUTO);
    });
});
