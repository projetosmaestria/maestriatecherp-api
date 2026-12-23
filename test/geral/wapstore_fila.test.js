/*
 * Wapstore (sem banco; a loja é o simulador demo/wapstore_simulado.js em porta aleatória de 127.0.0.1): acesso, cliente HTTP,
 * conversão do pedido, pagamento, estoque, preço, fotos, fila, vínculos, ligações, nota e rastreio e as rotas da fila.
 * Rodar: npx jest test/geral/wapstore_fila.test.js
 */
const mockRegras = [];
const mockExecutadas = [];
const mockResponder = (sql, o = {}) => {
    mockExecutadas.push({ sql, repl: o.replacements || {} });
    const r = mockRegras.find(([p]) => p.test(sql));
    if (!r) return [];
    return typeof r[1] === 'function' ? r[1](o.replacements || {}, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => (typeof fn === 'function' ? fn('TX') : { commit: async () => {} })),
    query: jest.fn(async (sql, o = {}) => mockResponder(sql, o)),
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../utils/helper.util', () => ({
    ...jest.requireActual('../../utils/helper.util'),
    verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1) }));
jest.mock('../../services/integracao/wapstore/log', () => ({ registrar: jest.fn() }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1 })) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const P = '../../services/integracao/wapstore/';
const acesso = require(`${P}acesso`);
const configuracao = require(`${P}configuracao`);
const http = require(`${P}cliente_http`);
const conversao = require(`${P}conversao`);
const pagamento = require(`${P}pagamento`);
const itens = require(`${P}itens`);
const estoque = require(`${P}estoque`);
const precos = require(`${P}precos`);
const fotos = require(`${P}fotos`);
const fila = require(`${P}fila`);
const vinculos = require(`${P}vinculos`);
const ligacoes = require(`${P}ligacoes`);
const retorno = require(`${P}retorno`);
const ctl = require('../../controllers/integracao/wapstore_fila');
const { listaDeCategorias } = require('../../controllers/integracao/wapstore');
const simulador = require('../../demo/wapstore_simulado');

const { S, FORMAS } = simulador;
let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const AMBIENTE = { WAPSTORE_CHAVE_CRIPTOGRAFIA: 'ab'.repeat(32) };
const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}`, formatoAcesso: 'CORPO',
    acesso: { apiKey: simulador.API_KEY, secretKey: simulador.SECRET_KEY, token: '', tokenAte: 0, tokenDesktop: '', tokenDesktopAte: 0, recusadoEm: 0 },
    statusPedido: S.APROVADO, statusOrcamento: S.AGUARDANDO, statusCancelado: S.CANCELADO, calculoEstoque: 'ESTOQUE_ATUAL', formulaEstoque: '', formatoProduto: 'SKU', codigoEstoque: 'IDENTIFICACAO_1',
    integrarEstoque: true, integrarPreco: true, integrarFoto: true, integrarProduto: true, tabelaPreco: 1, ...extra,
});
const semBanco = () => ({ env: AMBIENTE, comTrava: async (c, f) => f(), reler: async () => null, gravar: jest.fn(async () => {}), recusar: jest.fn(async () => {}), registrarLog: jest.fn() });
const cliente = (c = conf(), extra = {}) => http.criarCliente(c, { esperar: jest.fn(), pausaMs: 0, env: AMBIENTE, token: (o) => acesso.obter(c, { ...o, ...semBanco() }), ...extra });
const estado = () => sim.estado().dados;
const chamadas = () => sim.estado().chamadas;
const controle = (rota, corpo = {}) => fetch(`http://127.0.0.1:${porta}/_simulador/${rota}`, { method: 'POST', body: JSON.stringify(corpo) });
const pedir = (fn, req) => new Promise((ok) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
    Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
});
const artigo = (extra = {}) => ({ codigo: 101, integrar: true, ativo: true, wapstore: 501, sku: 'WAP-501', outro: '', grade: 0, reserva: { tipo: '', saldo: 0 }, atributo: '', ...extra });

beforeEach(async () => {
    jest.clearAllMocks();
    mockRegras.length = 0;
    mockExecutadas.length = 0;
    helper.verificarPermissao.mockImplementation(async () => true);
    await controle('reiniciar');
});

describe('Acesso à loja', () => {
    test('chaves cifradas por empresa e nunca na tela', () => {
        const cifrado = configuracao.cifrarCredenciais(1, { api_key: simulador.API_KEY, secret_key: simulador.SECRET_KEY }, AMBIENTE);
        expect(cifrado).not.toMatch(/fictici/);
        expect(configuracao.decifrarCredenciais(1, cifrado, AMBIENTE).secret_key).toBe(simulador.SECRET_KEY);
        expect(() => configuracao.decifrarCredenciais(2, cifrado, AMBIENTE)).toThrow(/chave da API/);
        const m = configuracao.montar({ ID: 1, EMPRESA_ID: 1, ATIVO: 'S', PROCESSADO_POR: 'WEB', URL: 'http://127.0.0.1:1', CREDENCIAIS_WEB: cifrado }, AMBIENTE);
        expect(JSON.stringify(configuracao.paraTela(m, null))).not.toMatch(/fictici/);
    });
    test('as chaves viram acesso nos dois formatos e o acesso válido é reaproveitado', async () => {
        for (const formatoAcesso of ['CORPO', 'CABECALHO']) {
            const c = conf({ formatoAcesso });
            const o = semBanco();
            const t = await acesso.obter(c, o);
            expect(t).toMatch(/^acesso-ficticio/);
            expect(o.gravar).toHaveBeenCalledTimes(1);
            expect(await acesso.obter(c, semBanco())).toBe(t);
        }
        expect(chamadas().filter((x) => x.rota === 'auth')).toHaveLength(2);
    });
    test('chaves recusadas: marca a recusa e a rotina para de insistir por 30 minutos; o usuário pode', async () => {
        await controle('config', { recusarChaves: true });
        const c = conf();
        const o = semBanco();
        await expect(acesso.obter(c, o)).rejects.toMatchObject({ recusado: true });
        expect(o.recusar).toHaveBeenCalledTimes(1);
        const antes = chamadas().length;
        await expect(acesso.obter(c, semBanco())).rejects.toMatchObject({ recusado: true });
        expect(chamadas().length).toBe(antes);
        await expect(acesso.obter(c, { ...semBanco(), insistir: true })).rejects.toMatchObject({ recusado: true });
        expect(chamadas().length).toBe(antes + 1);
    });
    test('outra rotina renovou enquanto esperava: usa o acesso dela', async () => {
        const c = conf();
        const nova = conf({ acesso: { ...c.acesso, token: 'da-outra-rotina', tokenAte: Date.now() + 1200000 } });
        expect(await acesso.obter(c, { ...semBanco(), reler: async () => nova })).toBe('da-outra-rotina');
        expect(chamadas()).toHaveLength(0);
    });
});

describe('Cliente HTTP', () => {
    test('endereço externo sem liberação no servidor não é chamado', async () => {
        const buscar = jest.fn();
        const c = http.criarCliente(conf({ urlBase: 'https://loja-externa.exemplo.com.br' }), { fetch: buscar, env: {}, token: async () => 't' });
        await expect(c.chamar('GET', 'orders')).rejects.toMatchObject({ desligado: true });
        expect(buscar).not.toHaveBeenCalled();
    });
    test('401 renova o acesso uma vez; 429 espera; 500 em gravação não é repetido', async () => {
        const esperar = jest.fn();
        const c = cliente(conf(), { esperar });
        await c.chamar('GET', 'statuses');
        await controle('config', { vencerAcesso: true });
        expect((await c.chamar('GET', 'orders/8001')).numeroPedido).toBe(8001);
        expect(chamadas().filter((x) => x.rota === 'auth')).toHaveLength(2);
        await controle('config', { falhar429: 1 });
        await c.chamar('GET', 'orders/8001');
        expect(esperar).toHaveBeenCalled();
        await controle('config', { falhar500: 1 });
        const antes = chamadas().length;
        await expect(c.chamar('PUT', 'products/501', { corpo: { nome: 'X' } })).rejects.toMatchObject({ status: 500 });
        expect(chamadas().length - antes).toBe(1);
    });
    test('200 com texto solto não é tratado como sucesso', async () => {
        const c = http.criarCliente(conf(), { env: AMBIENTE, token: async () => 't', registrarLog: jest.fn(), fetch: async () => ({ ok: true, status: 200, text: async () => 'Pedido bloqueado' }) });
        await expect(c.chamar('PUT', 'orders/1/status', { corpo: {} })).rejects.toMatchObject({ status: 422, mensagemLoja: 'Pedido bloqueado' });
    });
    test('categorias com o caminho; pai em círculo não trava', () => {
        const l = listaDeCategorias([{ id: 1, nome: 'A', idCategoriaPai: 2 }, { id: 2, nome: 'B', idCategoriaPai: 1 }, { id: 3, nome: 'C', idCategoriaPai: 0 }]);
        expect(l).toHaveLength(3);
        expect(l.find((x) => x.id === 3).caminho).toBe('C');
    });
});

describe('Pedido e pagamento', () => {
    const pedido = (o = {}) => simulador.montarPedido(8100, o);
    const regras = { depara: [{ forma: FORMAS.cartao, canal: '', tipo_recebimento_id: 5 }, { forma: FORMAS.cartao, canal: 'Loja B', tipo_recebimento_id: 6 }], tipoPadrao: 1, tipos: { 5: { cartao: true, dias_compensacao: 0 }, 6: {}, 1: {} }, formas: {} };
    test('situação conforme a escolhida na configuração', () => {
        const de = (status) => conversao.situacaoDaLoja(pedido({ status }), conf());
        expect([de(S.APROVADO), de(S.AGUARDANDO), de(S.CANCELADO), de(S.ENVIADO)]).toEqual(['pago', 'aguardando', 'cancelado', 'outra']);
        expect(conversao.situacaoDaLoja({}, conf({ statusCancelado: null }))).toBe('outra');
    });
    test('CPF que perdeu os zeros da frente é completado; inválido não vira cliente', () => {
        expect(conversao.documentoDoPedido({ cliente: { cpfCnpj: 111111111 } }).documento).toBe('');
        expect(conversao.documentoDoPedido({ cliente: { cpfCnpj: 191 } }).documento).toBe('');
        expect(conversao.documentoDoPedido({ cliente: { cpfCnpj: Number('01234567890') } }).documento).toBe('01234567890');
        expect(conversao.documentoDoPedido(pedido()).documento).toHaveLength(11);
    });
    test('parcelas da loja fecham com o total com frete', () => {
        const r = pagamento.calcular(pedido({ parcelas: 3, valorFrete: 20, itens: [{ id: 1, sku: 'A', nome: 'A', quantidade: 1, valor: 80 }] }), regras, { hoje: '2026-12-23', pago: true });
        expect(r).toMatchObject({ tipo_recebimento_id: 5, total: 100, frete: 20, quantidade: 3, pendencias: [] });
        expect(r.parcelas.reduce((s, x) => Math.round((s + x.valor) * 100) / 100, 0)).toBe(100);
    });
    test('a ligação da loja do canal vale antes da geral; sem ligação usa o padrão e avisa; sem padrão não entra', () => {
        expect(pagamento.calcular(pedido({ canalLoja: 'loja b' }), regras, { hoje: '2026-12-23' }).tipo_recebimento_id).toBe(6);
        const s = pagamento.calcular(pedido({ forma: FORMAS.boleto }), regras, { hoje: '2026-12-23' });
        expect(s.tipo_recebimento_id).toBe(1);
        expect(s.pendencias[0]).toMatch(/tipo padrão/);
        expect(pagamento.calcular(pedido(), {}, { hoje: '2026-12-23' }).pendencias).toEqual([pagamento.PENDENCIA_SEM_TIPO]);
    });
    test('diferença do total vira desconto ou acréscimo; vale que cobre tudo não gera parcela', () => {
        const base = { itens: [{ id: 1, quantidade: 1, valor: 100, tipo: 'simples' }] };
        expect(pagamento.totais({ ...base, valores: { frete: 10, descontoCupom: 5, subtotal: 100, totalPedido: 108, total: 108 } })).toMatchObject({ total: 108, desconto: 5, acrescimo: 3 });
        expect(pagamento.totais({ ...base, valores: { frete: 10, descontoCupom: 5, subtotal: 100, totalPedido: 100, total: 100 } })).toMatchObject({ total: 100, desconto: 10, acrescimo: 0 });
        const vale = { ...base, valores: { frete: 10, descontoAdicional: 100, subtotal: 100, totalPedido: 110, total: 0 }, pagamento: [{ gateway: FORMAS.cartao, quantidadeParcelas: 1 }] };
        expect(pagamento.calcular(vale, regras, { hoje: '2026-12-23' })).toMatchObject({ total: 0, parcelas: [] });
        expect(pagamento.totais({ ...base, valores: { frete: 10, subtotal: 100, totalPedido: 110, total: 110 } }, { freteZerado: true })).toMatchObject({ total: 100, frete: 0 });
    });
    test('kit: quantidade dos itens multiplicada só quando a conta só fecha assim', () => {
        const kit = (quantidade, q) => conversao.itens({ itens: [{ id: 700, tipo: 'lista', quantidade, valor: 50, itens: [{ id: 1, quantidade: q, valor: 50 }] }] })[0].filhos[0].quantidade;
        expect(kit(2, 1)).toBe(2);
        expect(kit(2, 2)).toBe(2);
    });
});

describe('Estoque e preço', () => {
    test('reserva por quantidade e percentual; nunca negativo', () => {
        expect(estoque.quantidade(10.9, { tipo: 'RESERVA', saldo: 3 })).toBe(7);
        expect(estoque.quantidade(10, { tipo: 'RESERVA_PERCENTUAL', saldo: 25 })).toBe(8);
        expect(estoque.quantidade(-4, {})).toBe(0);
    });
    test('identificação: SKU, código e variação', () => {
        expect(itens.identificador(conf(), artigo())).toEqual({ sku: 'WAP-501' });
        expect(itens.identificador(conf(), artigo(), 'CODIGO')).toEqual({ sku: '101' });
        expect(itens.identificador(conf(), artigo({ sku: '' })).problema).toMatch(/Identificação 1/);
        expect(itens.identificador(conf(), artigo({ sku: '', grade: 5 }))).toEqual({ sku: '101' });
        const c = conf({ formatoProduto: 'ID_MAIS_CARACTERISTICA' });
        expect(itens.identificador(c, artigo({ grade: 5, atributo: '77' }))).toEqual({ idProduto: '501', idAtributoSimples: '77' });
        expect(itens.identificador(c, artigo({ grade: 5 })).problema).toMatch(/característica/);
    });
    test('um produto recusado não segura os outros do lote; fora da loja e sem código só espera o cadastro', async () => {
        const lidos = new Map([[101, artigo()], [102, artigo({ codigo: 102, wapstore: 777, sku: 'NAO-TEM' })], [103, artigo({ codigo: 103, wapstore: 0, sku: 'NOVO' })]]);
        const r = await estoque.enviar(conf(), cliente(), [101, 102, 103], { lidos, setores: [1], estoqueReal: async () => 12 });
        expect(r.get(101)).toMatchObject({ ok: true, quantidade: 12 });
        expect(r.get(102)).toMatchObject({ ok: false });
        expect(r.get(102).mensagem).toMatch(/NAO-TEM/);
        expect(r.get(103)).toMatchObject({ ok: true, nada: true });
        expect(estado().estoque).toEqual({ 'sku:WAP-501': 12 });
    });
    test('sem setor é erro de configuração, nunca estoque zero', async () => {
        await expect(estoque.enviar(conf(), cliente(), [101], { lidos: new Map([[101, artigo()]]), setores: [] })).rejects.toMatchObject({ configuracao: true });
        expect(() => estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO' }))).toThrow(/fórmula/);
    });
    test('preço zerado não vai; sem tabela é erro', () => {
        const ctx = (PRECO) => ({ produto: { codigo: 101, indexado: false, custo: 20 }, indice: 0, linhas: [{ TABELA: 1, PRECO, PROMOCAO: 0, PROMOCIONAL_MARCADO: 'N', VALID_PROM: null }] });
        expect(precos.campos(conf(), ctx(0), { hoje: '2026-12-23' }).problema).toMatch(/zerado/);
        expect(precos.campos(conf(), ctx(50), { hoje: '2026-12-23' }).corpo).toMatchObject({ precoDe: 50, precoPor: 50 });
        expect(() => precos.exigirTabela(conf({ tabelaPreco: null }))).toThrow();
    });
});

describe('Fotos', () => {
    const foto = async () => [{ codigo: 1, seq: 1, foto: await require('sharp')({ create: { width: 20, height: 20, channels: 3, background: '#224466' } }).jpeg().toBuffer() }];
    test('a nova entra antes de apagar as antigas', async () => {
        estado().produtos[501].midias.imagens.push({ id: 90 });
        mockRegras.push([/FROM teste_publico\.cad_prod o/, [{ codigo: 101, integrar: 'S', destacar: 'S', ativo_sax: 'S', wapstore: 501, num_original: 'WAP-501', outro: '', grade: 0 }]]);
        const r = await fotos.enviar(conf(), cliente(), 'produto', 101, { fotos: await foto() });
        expect(r).toMatchObject({ ok: true });
        const rotas = chamadas().map((x) => `${x.metodo} ${x.rota}`);
        expect(rotas.indexOf('POST media/products/501')).toBeLessThan(rotas.indexOf('DELETE media/products'));
        expect(estado().produtos[501].midias.imagens.map((i) => i.id)).toEqual([1]);
    });
    test('envio recusado mantém as fotos da loja', async () => {
        estado().produtos[501].midias.imagens.push({ id: 90 });
        mockRegras.push([/FROM teste_publico\.cad_prod o/, [{ codigo: 101, integrar: 'S', destacar: 'S', ativo_sax: 'S', wapstore: 501, num_original: 'WAP-501', outro: '', grade: 0 }]]);
        const c = cliente();
        await c.chamar('GET', 'statuses');
        const original = c.chamar;
        c.chamar = async (m, r, o) => { if (m === 'POST') throw new http.ErroWapstore('recusada', 422, { mensagemLoja: 'recusada' }); return original(m, r, o); };
        await expect(fotos.enviar(conf(), c, 'produto', 101, { fotos: await foto() })).rejects.toMatchObject({ status: 422 });
        expect(estado().produtos[501].midias.imagens.map((i) => i.id)).toEqual([90]);
    });
});

describe('Fila', () => {
    const linha = (c, extra = {}) => ({ objeto: 'PRODUTO', resultado: 'erro', data_cadastro: '2026-12-23 10:00:00', data_integracao: '2026-12-23 10:01:00', conteudo: JSON.stringify({ cadastro: '2026-12-23 10:00:00', ...c }), ...extra });
    const agora = Date.parse('2026-12-23T10:01:30');
    test('erro espera o intervalo; "Enviar a fila" não espera; esgotada só com a escolha do usuário', () => {
        expect(fila.podeTentar(linha({ tentativas: 1 }), { agora })).toBe(false);
        expect(fila.podeTentar(linha({ tentativas: 1 }), { agora, semEspera: true })).toBe(true);
        const esgotada = linha({ tentativas: fila.MAX_TENTATIVAS });
        expect(fila.situacao(esgotada)).toBe('esgotada');
        expect([fila.podeTentar(esgotada, { agora, semEspera: true }), fila.podeTentar(esgotada, { agora, manual: true })]).toEqual([false, true]);
    });
    test('posta de novo depois do erro, tenta na hora', () => {
        expect(fila.podeTentar(linha({ tentativas: fila.MAX_TENTATIVAS, definitivo: true }, { data_cadastro: '2026-12-23 10:01:10' }), { agora })).toBe(true);
    });
    test('envio desligado na integração sai da fila sem chamar a loja', async () => {
        const [r] = await fila.enviarGrupo(conf({ integrarEstoque: false }), cliente(), 'ESTOQUE_PRODUTO', [{ id: 1, id_objeto: 101 }]);
        expect(r.r).toMatchObject({ ok: true, nada: true });
        expect(chamadas()).toHaveLength(0);
    });
    test('loja recusou o acesso: a pendência espera sem gastar tentativa', async () => {
        await controle('config', { recusarChaves: true });
        mockRegras.push([/FROM teste_publico\.cad_prod o/, [{ codigo: 101, integrar: 'S', destacar: 'S', ativo_sax: 'S', wapstore: 501, num_original: 'WAP-501', outro: '', grade: 0 }]]);
        const r = await fila.enviarGrupo(conf(), cliente(), 'PEDIDO_CANCELADO_FILA', [{ id: 1, id_objeto: 8001 }, { id: 2, id_objeto: 8002 }]);
        expect(r.map((x) => x.r)).toEqual([expect.objectContaining({ ok: false, aguardar: true }), expect.objectContaining({ ok: false, aguardar: true })]);
        expect(chamadas().filter((x) => x.rota === 'auth')).toHaveLength(1);
    });
    test('pedido já fora da fila da loja não é erro', async () => {
        const [r] = await fila.enviarGrupo(conf(), cliente(), 'PEDIDO_CANCELADO_FILA', [{ id: 1, id_objeto: 9999 }]);
        expect(r.r.ok).toBe(true);
    });
});

describe('Vínculos e ligações', () => {
    const um = (e, tipo) => vinculos.validar({ empresas: [{ empresa_id: 1, ...e }] }, [1], tipo);
    test('campo que não veio fica como está', () => {
        const { dados, erros } = vinculos.validar({}, [1]);
        expect(erros).toEqual([]);
        expect(dados).toEqual({ integrar: null, destacar: null, wapstore_id: null, fotos: null, empresas: [] });
    });
    test('uma categoria principal, reserva dentro do limite e empresa com a integração', () => {
        expect(um({ categorias: [{ id: 1 }] }).erros[0]).toMatch(/categoria principal/);
        expect(um({ categorias: [{ id: 1, principal: 'S' }, { id: 2, principal: 'S' }] }).erros[0]).toMatch(/só uma/);
        expect(um({ reserva: 'RESERVA_PERCENTUAL', saldo_reserva: 101 }).erros[0]).toMatch(/100%/);
        expect(um({ reserva: 'RESERVA', saldo_reserva: '' }).erros[0]).toMatch(/quanto reservar/);
        expect(vinculos.validar({ empresas: [{ empresa_id: 2 }] }, [1]).erros[0]).toMatch(/Empresa 2/);
        expect(vinculos.validar({ wapstore_id: 'abc' }, [1]).erros[0]).toMatch(/inválido/);
    });
    test('ligações repetidas ou incompletas são recusadas', () => {
        expect(ligacoes.validar({ canais: [{ chave: 'Loja', alvo: 1 }, { chave: 'loja', alvo: 2 }] }).problemas[0]).toMatch(/repetido/);
        expect(ligacoes.validar({ transportadoras: [{ chave: 11, alvo: 3 }, { chave: 12, alvo: 3 }] }).problemas[0]).toMatch(/duas linhas/);
        expect(ligacoes.validar({ cupons: [{ chave: 'X', alvo: 0 }] }).problemas).toHaveLength(2);
        expect(ligacoes.validar({ pagamentos: [{ chave: 'pix', canal: '', alvo: 1 }, { chave: 'pix', canal: 'Loja B', alvo: 2 }] }).problemas).toEqual([]);
    });
});

describe('Nota, rastreio e reversa', () => {
    test('nota com o endereço da API da empresa; sem ele, só a chave', () => {
        const nota = { chave: '4'.repeat(44), numero: 10, serie: '1' };
        expect(retorno.corpoNota(nota, 'https://api.exemplo.com.br/cnpj/1', 'agora')).toMatchObject({ nfeUrl: `https://api.exemplo.com.br/cnpj/1/nfe/${nota.chave}/pdf`, status: '6' });
        expect(retorno.corpoNota(nota, '', 'agora')).not.toHaveProperty('nfeUrl');
    });
    test('rastreio em branco só marca como enviado; reversa leva o e-ticket', () => {
        expect(retorno.corpoRastreio({ cod: '', coleta: '' }, 'agora')).toEqual({ dataOcorrencia: 'agora', email: true, sms: true, status: 7 });
        expect(retorno.corpoReversa('REV1', 'agora')).toMatchObject({ codigoLogisticaReversa: 'REV1', status: 7 });
    });
});

describe('Rotas', () => {
    test('sem permissão responde 403 e nada é gravado', async () => {
        helper.verificarPermissao.mockImplementation(async () => false);
        for (const [fn, req] of [[ctl.enviar, { params: { id: 1 } }], [ctl.excluir, { params: { id: 1 }, body: { ids: [1] } }], [ctl.salvarVinculos, { params: { tipo: 'produto', id: 1 } }]]) {
            const r = await pedir(fn, req);
            expect(r.status).toBe(403);
            expect(r.corpo.permissao).toBeTruthy();
        }
        expect(auditoria.registrar).not.toHaveBeenCalled();
        expect(mockExecutadas).toHaveLength(0);
    });
    test('empresa não liberada responde 404', async () => {
        expect((await pedir(ctl.listar, { params: { id: 2 } })).status).toBe(404);
    });
});
