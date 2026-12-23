/*
 * API Distribuidor (sem banco; o distribuidor é o simulador demo/distribuidor_simulado.js em porta aleatória de 127.0.0.1):
 * cliente HTTP (token, renovação, recusa, repetição, trava), cifra, conversão do pedido, pagamento, leitura, situações,
 * envio dos produtos, fila, vínculos, ganchos e rotas (permissões, empresa liberada).
 * Rodar: npx jest test/geral/distribuidor.test.js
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
jest.mock('../../utils/filiais_usuario', () => ({
    liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: jest.fn(async () => '1 = 1'), doUsuario: jest.fn(async () => [1]),
}));
jest.mock('../../services/integracao/distribuidor/log', () => ({ ...jest.requireActual('../../services/integracao/distribuidor/log'), registrar: jest.fn() }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1 })) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));

const helper = require('../../utils/helper.util');
const notificacao = require('../../utils/notificacao');
const logChamadas = require('../../services/integracao/distribuidor/log');
const http = require('../../services/integracao/distribuidor/cliente_http');
const configuracao = require('../../services/integracao/distribuidor/configuracao');
const conversao = require('../../services/integracao/distribuidor/conversao');
const pagamento = require('../../services/integracao/distribuidor/pagamento');
const pedidos = require('../../services/integracao/distribuidor/pedidos');
const produtos = require('../../services/integracao/distribuidor/produtos');
const fila = require('../../services/integracao/distribuidor/fila');
const { testarConexao } = require('../../services/integracao/distribuidor/conexao');
const enfileirar = require('../../services/integracao/distribuidor/enfileirar');
const ctl = require('../../controllers/integracao/distribuidor');
const ctlPedidos = require('../../controllers/integracao/distribuidor_pedidos');
const ctlFila = require('../../controllers/integracao/distribuidor_fila');
const simulador = require('../../demo/distribuidor_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', url: `http://127.0.0.1:${porta}`, urlBase: `http://127.0.0.1:${porta}`, usuario: simulador.USUARIO, senha: simulador.SENHA,
    identificador: simulador.IDENTIFICADOR, token: '', sku: 'CODIGO', situacaoPedido: 'ORCAMENTO', produtoComissao: 0, vendedorPadrao: 2, setorPedido: 1, tipoRecebimentoPadrao: 9, formaPagamentoPadrao: 1,
    statusCancelados: ['9'], enviarProdutos: true, tabelaPrecoProduto: 1, calculoEstoque: 'ESTOQUE_ATUAL', formulaEstoque: '', setoresEstoque: [1, 2], ultimaLeitura: null, ...extra,
});
const gravarToken = jest.fn(async () => {});
const esperar = jest.fn(async () => {});
const cliente = (c, extra = {}) => http.criarCliente(c, { esperar, gravarToken, env: {}, ...extra });
const chamadas = (rota) => sim.estado().chamadas.filter((c) => !rota || c.rota === rota);
const controle = (rota, corpo = {}) => fetch(`http://127.0.0.1:${porta}/_simulador/${rota}`, { method: 'POST', body: JSON.stringify(corpo) });
const pedir = (fn, req) => new Promise((ok) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
    Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
});
const hoje = () => simulador.montarPedido(1).pedido.data.slice(0, 10);

beforeEach(async () => {
    jest.clearAllMocks();
    regras.length = 0;
    executadas.length = 0;
    helper.verificarPermissao.mockImplementation(async () => true);
    await controle('reiniciar');
});

describe('Cliente HTTP', () => {
    test('pede o token uma vez, guarda e usa nas chamadas seguintes', async () => {
        const c = cliente(conf());
        expect((await c.pedidosDaData(hoje())).map((p) => p.pedido.id)).toEqual([5005, 5006, 5007]);
        await c.pedidosDaData(hoje());
        expect(chamadas('auth/getToken')).toHaveLength(1);
        expect(gravarToken).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/^token-ficticio-/));
    });
    test('token vencido é renovado uma vez e a chamada é refeita', async () => {
        const c = cliente(conf({ token: 'token-antigo' }));
        expect(await c.pedidosDaData(hoje())).toHaveLength(3);
        expect(chamadas('auth/getToken')).toHaveLength(1);
        expect(chamadas('api/getPedidos')).toHaveLength(2);
    });
    test('token recusado mesmo depois de renovado não entra em laço', async () => {
        const fetch = jest.fn(async (url) => (/getToken/.test(url) ? { ok: true, status: 200, text: async () => '{"erro":false,"retorno":"x"}' } : { ok: false, status: 401, text: async () => '{}' }));
        await expect(cliente(conf(), { fetch }).pedidosDaData(hoje())).rejects.toMatchObject({ acesso: true });
        expect(fetch).toHaveBeenCalledTimes(2);
    });
    test('acesso errado: mensagem sem a senha e sem o identificador', async () => {
        const erro = await cliente(conf({ senha: 'outra-senha' })).pedidosDaData(hoje()).catch((e) => e);
        expect(erro).toMatchObject({ acesso: true });
        expect(erro.message).not.toMatch(/outra-senha|identificador-ficticio/);
        expect(JSON.stringify(logChamadas.registrar.mock.calls)).not.toMatch(/outra-senha|identificador-ficticio|token-ficticio/);
    });
    test('500 na leitura é repetido; no envio de produto não', async () => {
        await controle('config', { falhar500: 2 });
        expect(await cliente(conf()).pedidosDaData(hoje())).toHaveLength(3);
        const c = cliente(conf());
        await c.renovarToken();
        await controle('config', { falhar500: 1 });
        const antes = chamadas('api/cadastroProdutos').length;
        await expect(c.enviarProdutos([{ id_produto: '1' }])).rejects.toMatchObject({ status: 500 });
        expect(chamadas('api/cadastroProdutos').length - antes).toBe(1);
    });
    test('endereço de fora sem a liberação do servidor não é chamado', async () => {
        const fetch = jest.fn();
        await expect(cliente(conf({ urlBase: 'https://api.exemplo.com.br' }), { fetch }).pedidosDaData(hoje())).rejects.toMatchObject({ desligado: true });
        expect(fetch).not.toHaveBeenCalled();
        expect(http.chamadaPermitida('http://127.0.0.1.exemplo.com.br', {})).toBe(false);
        expect(http.chamadaPermitida('https://api.exemplo.com.br', { DISTRIBUIDOR_LIBERADO: 'S' })).toBe(true);
    });
    test('resposta que não é lista de pedidos é erro, não "nenhum pedido"; sem "dados" é vazio', async () => {
        const com = (texto) => cliente(conf({ token: 't' }), { fetch: async () => ({ ok: true, status: 200, text: async () => texto }) });
        await expect(com('<html>').pedidosDaData(hoje())).rejects.toMatchObject({ formato: true });
        await expect(com('{"dados":"erro"}').pedidosDaData(hoje())).rejects.toMatchObject({ formato: true });
        expect(await com('{"erro":false}').pedidosDaData(hoje())).toEqual([]);
    });
    test('testar conexão: formas e status vistos hoje; acesso incompleto e recusado', async () => {
        expect(await testarConexao(conf(), { gravarToken, esperar, env: {} })).toMatchObject({ ok: true, pedidos: 3, formas: [4, 88], status: ['2', '9'] });
        expect(await testarConexao(conf({ senha: '' }), {})).toMatchObject({ ok: false, etapa: 'acesso' });
        expect(await testarConexao(conf({ senha: 'x' }), { gravarToken, esperar, env: {} })).toMatchObject({ ok: false, etapa: 'autenticacao' });
    });
});

describe('Acesso cifrado', () => {
    const env = { DISTRIBUIDOR_CHAVE_CRIPTOGRAFIA: 'a'.repeat(64) };
    test('cifra por empresa: não é legível e não abre em outra empresa', () => {
        const c = configuracao.cifrarCredenciais(1, { usuario: 'u', senha: 'segredo', identificador: 'i' }, env);
        expect(String(c)).not.toMatch(/segredo/);
        expect(configuracao.decifrarCredenciais(1, c, env)).toMatchObject({ senha: 'segredo', identificador: 'i' });
        let outro = null;
        try { outro = configuracao.decifrarCredenciais(2, c, env); } catch (e) { outro = null; }
        expect(outro && outro.senha).toBeFalsy();
    });
    test('a tela recebe só "possui"', () => {
        const t = configuracao.paraTela(configuracao.montar({ ID: 1, EMPRESA_ID: 1, ATIVO: 'S', USUARIO: 'u', SENHA: 'segredo', IDENTIFICADOR: 'ident' }, env), {});
        expect(JSON.stringify(t)).not.toMatch(/segredo|"ident"/);
        expect(t).toMatchObject({ possui_senha: true, possui_identificador: true, processado_por: 'DESKTOP' });
    });
});

describe('Conversão do pedido', () => {
    const p = (o) => simulador.montarPedido(5100, o);
    test('lê todos os grupos, inclusive novos, sem repetir itens (o desktop conhecia 9 e repetia)', () => {
        const i = conversao.itens(p({ itens: { modulos: [{ id_item: 1, quantidade: '2', valor: '10,50' }], grupo_novo: [{ id_item: 'A2', quantidade: 1, valor: 5 }], vazio: null } }));
        expect(i).toEqual([{ grupo: 'modulos', codigo: '1', quantidade: 2, unitario: 10.5 }, { grupo: 'grupo_novo', codigo: 'A2', quantidade: 1, unitario: 5 }]);
        expect(conversao.itens({})).toEqual([]);
    });
    test('totais com frete, desconto e comissão', () => {
        const t = conversao.totais(p({ comissao_integrador: 15, valor_desconto: 5, valor_frete: 20, itens: { modulos: [{ id_item: 1, quantidade: 3, valor: 10 }] } }));
        expect(t).toMatchObject({ produtos: 30, comissao: 15, frete: 20, desconto: 5, total: 60, calculado: 60 });
    });
    test('cancelado pelo motivo ou pelo status configurado', () => {
        expect(conversao.cancelado(p({ motivo_cancelamento: 'x' }))).toBe(true);
        expect(conversao.cancelado(p({ motivo_cancelamento: 'NULL', status: 2 }), conf())).toBe(false);
        expect(conversao.cancelado(p({ status: 9 }), conf())).toBe(true);
        expect(conversao.cancelado(p({ status: 9 }), conf({ statusCancelados: [] }))).toBe(false);
    });
    test('entrega sem cidade usa o endereço do cliente; "NULL" vale vazio; frete FOB', () => {
        expect(conversao.entrega(p({ endereco: { cidade_codigo: 0, endereco: 'Outra' } })).endereco).not.toBe('Outra');
        expect(conversao.entrega(p({ endereco: { endereco: 'Outra' } }))).toMatchObject({ endereco: 'Outra', complemento: '' });
        expect([conversao.frete(p({ modalidade_frete: 'FOB' })), conversao.frete(p({ modalidade_frete: 'CIF' }))]).toEqual(['F', 'C']);
    });
    test('assinatura muda com item, valor, forma e entrega; não com o status nem com a ordem dos itens', () => {
        const itens = [{ id_item: 1, quantidade: 1, valor: 10 }, { id_item: 2, quantidade: 1, valor: 10 }];
        const a = conversao.assinatura(p({ itens: { modulos: itens } }));
        expect(conversao.assinatura(p({ status: 9, itens: { modulos: [...itens].reverse() } }))).toBe(a);
        [{ forma_pagamento: 1 }, { valor_frete: 1 }, { observacoes: 'x' }, { endereco: { numero_endereco: '9' } }].forEach((o) => expect(conversao.assinatura(p({ itens: { modulos: itens }, ...o }))).not.toBe(a));
        expect(conversao.assinatura(p({ itens: { modulos: [itens[0]] } }))).not.toBe(a);
    });
    test('documento inválido e integrador sem CNPJ', () => {
        expect(conversao.documentoDoPedido(p({ cliente: { documento: '111.111.111-11' } }))).toMatchObject({ documento: '', invalido: '11111111111' });
        expect(conversao.integrador(p({ cnpj_empresa: 'NULL' }))).toBeNull();
        expect(conversao.integrador(p({}))).toMatchObject({ valido: true });
    });
});

describe('Pagamento', () => {
    const regrasPg = (o = {}) => ({
        ligacoes: new Map([[3, { forma: 7, tipo: 5 }]]), formas: new Map([[4, { NUM_PARCELAS: 3, INTERVALO: 30, DIAS_ENTRADA: 30 }], [7, { NUM_PARCELAS: 1, INTERVALO: 0, DIAS_ENTRADA: 0 }]]), tipoPadrao: 9, formaPadrao: 1, cobrancaFrete: 0, ...o,
    });
    test('ligação → mesmo código → forma padrão com aviso', () => {
        expect(pagamento.resolver(3, regrasPg())).toEqual({ forma: 7, tipo: 5, avisos: [] });
        expect(pagamento.resolver(4, regrasPg())).toEqual({ forma: 4, tipo: 9, avisos: [] });
        expect(pagamento.resolver(88, regrasPg())).toMatchObject({ forma: 1, tipo: 9, avisos: [expect.stringMatching(/88.*forma padrão/)] });
        expect(pagamento.resolver(0, regrasPg({ formaPadrao: 0 }))).toMatchObject({ forma: 0, avisos: [expect.stringMatching(/escolha a forma/)] });
    });
    test('parcelas fecham com o total', () => {
        const l = pagamento.parcelas({ total: 100, forma: 4, tipo: 9, base: '2026-12-23' }, regrasPg());
        expect(l).toHaveLength(3);
        expect(Math.round(l.reduce((s, x) => s + x.valor, 0) * 100)).toBe(10000);
        expect(l.every((x) => x.tipo_receb === 9)).toBe(true);
        expect(pagamento.parcelas({ total: 50, forma: 0, tipo: 9, base: '2026-12-23' }, regrasPg())).toHaveLength(1);
    });
});

describe('Leitura dos pedidos', () => {
    test('datas: hoje e os 3 dias anteriores; desde a última leitura, até 30 dias', () => {
        expect(pedidos.datasDaLeitura(null, '2026-12-23')).toEqual(['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23']);
        expect(pedidos.datasDaLeitura('2026-12-23 10:00:00', '2026-12-23')).toHaveLength(4);
        expect(pedidos.datasDaLeitura('2026-12-13 10:00:00', '2026-12-23')[0]).toBe('2026-12-13');
        expect(pedidos.datasDaLeitura('2025-01-01', '2026-12-23')).toHaveLength(31);
        expect(pedidos.datasDaLeitura('2027-01-05', '2026-12-23')).toHaveLength(4);
    });
    test('sem mudança: importado, descartado, esperando nova tentativa ou esgotado não é processado de novo', () => {
        const p = simulador.montarPedido(5100);
        const reg = (o) => ({ ASSINATURA_LIDA: conversao.assinatura(p), STATUS_DISTRIBUIDOR: '2', CANCELADO: 'N', SITUACAO: 'I', TENTATIVAS: 0, PODE_TENTAR: 'N', ...o });
        expect(pedidos.semMudanca(reg(), p, conf())).toBe(true);
        expect(pedidos.semMudanca(reg({ ASSINATURA_LIDA: 'outra' }), p, conf())).toBe(false);
        expect(pedidos.semMudanca(reg({ SITUACAO: 'E' }), p, conf())).toBe(true);
        expect(pedidos.semMudanca(reg({ SITUACAO: 'E', PODE_TENTAR: 'S', TENTATIVAS: 2 }), p, conf())).toBe(false);
        expect(pedidos.semMudanca(reg({ SITUACAO: 'E', PODE_TENTAR: 'S', TENTATIVAS: 5 }), p, conf())).toBe(true);
        expect(pedidos.semMudanca(reg({ SITUACAO: 'P' }), p, conf())).toBe(false);
        expect(pedidos.semMudanca(reg(), p, conf(), true)).toBe(false);
        expect(pedidos.semMudanca(null, p, conf())).toBe(false);
    });
    test('importação interrompida no meio não avança a última leitura; na primeira data, é erro', async () => {
        let n = 0;
        const falha = { pedidosDaData: async () => { n += 1; if (n > 1) throw new Error('caiu'); return []; } };
        const r = await pedidos.importar(conf(), { http: falha });
        expect(r.mensagens[0]).toMatch(/Leitura interrompida/);
        expect(executadas.some((e) => /ULTIMA_LEITURA/.test(e.sql))).toBe(false);
        await expect(pedidos.importar(conf(), { http: { pedidosDaData: async () => { throw new Error('caiu'); } } })).rejects.toThrow('caiu');
        await pedidos.importar(conf(), { http: { pedidosDaData: async () => [] } });
        expect(executadas.some((e) => /ULTIMA_LEITURA = :inicio/.test(e.sql))).toBe(true);
    });
    test('integração desligada ou do desktop não importa', async () => {
        await expect(pedidos.importar(conf({ ativo: false }), { http: {} })).rejects.toMatchObject({ status: 409 });
        await expect(pedidos.importar(conf({ processadoPor: 'DESKTOP' }), { http: {} })).rejects.toThrow(/SAX desktop/);
    });
    test('produtos: não encontrado e repetido impedem; repetido com um só ativo resolve', async () => {
        regras.push([/FROM teste_publico\.cad_prod/, [{ produto: 10, codigo: 'AB1', ativo: 'S' }, { produto: 11, codigo: 'ab1', ativo: 'N' }, { produto: 12, codigo: 'X', ativo: 'S' }, { produto: 13, codigo: 'X', ativo: 'S' }]]);
        const item = (codigo, quantidade = 1) => ({ grupo: 'g', codigo, quantidade, unitario: 1 });
        const r = await pedidos.produtosDosItens(conf({ sku: 'IDENTIFICACAO_1' }), [item('AB1'), item('X'), item('nada'), item('AB1', 0)]);
        expect(r.linhas).toEqual([{ produto: 10, quantidade: 1, unitario: 1 }]);
        expect(r.problemas.join('|')).toMatch(/Mais de um produto[\s\S]*Produto não encontrado: item nada[\s\S]*sem quantidade/);
    });
    test('código que não é número não é procurado como código do MaestriaTech', async () => {
        const r = await pedidos.produtosDosItens(conf(), [{ grupo: '', codigo: '1 OR 1', quantidade: 1, unitario: 1 }]);
        expect(r.problemas).toHaveLength(1);
        expect(executadas).toHaveLength(0);
    });
    test('vendedor: único ativo com o e-mail; nenhum ou repetido = padrão com aviso', async () => {
        const linhas = [{ codigo: 5 }];
        regras.push([/cad_vend/, () => linhas]);
        expect(await pedidos.vendedorDoPedido(conf(), 'a@b.c')).toEqual({ codigo: 5 });
        linhas.push({ codigo: 6 });
        expect(await pedidos.vendedorDoPedido(conf(), 'a@b.c')).toMatchObject({ codigo: 2, aviso: expect.stringMatching(/Mais de um/) });
        linhas.length = 0;
        expect(await pedidos.vendedorDoPedido(conf(), 'a@b.c')).toMatchObject({ codigo: 2, aviso: expect.stringMatching(/Nenhum/) });
        expect(await pedidos.vendedorDoPedido(conf(), '')).toMatchObject({ codigo: 2 });
    });
});

describe('Produtos e fila', () => {
    const preco = (valor) => async () => new Map([[1, { produto: { codigo: 1, indexado: false }, indice: 0, linhas: [{ TABELA: 1, PRECO: valor, PROMOCAO: 0, PROMOCIONAL_MARCADO: 'N', VALID_PROM: null }] }]]);
    const contexto = (valor) => async () => (await preco(valor)()).get(1);
    const produto = (o = {}) => regras.push([/FROM teste_publico\.produto_distribuidor v JOIN/, [{ codigo: 1, descricao: 'Cimento "forte"', identificacao1: '', identificacao2: 'X2', ativo: 'S', vinculo: 'S', ...o }]]);
    const estoqueReal = async (p, s) => (s === 1 ? 7.9 : 5);
    test('envia nome, preço da tabela e a soma do estoque dos setores (o desktop mandava 10 fixo)', async () => {
        produto();
        expect(await produtos.enviar(conf(), cliente(conf()), 1, { contexto: contexto(41.23), estoqueReal })).toMatchObject({ ok: true });
        expect(sim.estado().dados.produtos['1']).toEqual({ id_produto: '1', nome: 'Cimento "forte"', ativo: 1, quantidade_estoque: 12, tabelas_preco: [{ id_tabela_preco: 0, valor: 41.23 }] });
    });
    test('inativo no MaestriaTech sai da venda, mesmo sem preço; ativo sem preço não é enviado', async () => {
        produto({ ativo: 'N' });
        expect(await produtos.enviar(conf(), cliente(conf()), 1, { contexto: contexto(0), estoqueReal })).toMatchObject({ ok: true });
        expect(sim.estado().dados.produtos['1'].ativo).toBe(0);
        regras.length = 0; produto();
        expect(await produtos.enviar(conf(), cliente(conf()), 1, { contexto: contexto(0), estoqueReal })).toMatchObject({ ok: false, mensagem: expect.stringMatching(/preço/i) });
    });
    test('sem vínculo não há o que enviar; sem setor ou sem a identificação escolhida, não envia', async () => {
        expect(await produtos.enviar(conf(), {}, 1)).toMatchObject({ ok: true, nada: true });
        produto();
        await expect(produtos.enviar(conf({ setoresEstoque: [] }), {}, 1)).rejects.toMatchObject({ configuracao: true });
        expect(await produtos.enviar(conf({ sku: 'IDENTIFICACAO_1' }), {}, 1)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/identificação 1/) });
    });
    test('vínculos: valida empresa e situação; vazio apaga só o da empresa', async () => {
        expect(produtos.validar({ empresas: [{ empresa_id: 1, situacao: 's' }] }, [1])).toEqual({ empresas: [{ empresa: 1, situacao: 'S' }], erros: [] });
        expect(produtos.validar({ empresas: [{ empresa_id: 2, situacao: 'S' }, { empresa_id: 1, situacao: 'X' }] }, [1]).erros).toHaveLength(2);
        await produtos.gravar(5, [{ empresa: 1, situacao: '' }], 'TX');
        expect(executadas[0].sql).toMatch(/DELETE[\s\S]*EMPRESA_ID = :empresa/);
        expect(executadas[0].transaction).toBe('TX');
    });
    const linha = (extra = {}) => ({ id: 1, objeto: 'PRODUTO', id_objeto: 1, empresa: 1, data_cadastro: '2026-12-17 10:00:00', resultado: '', conteudo: '', ...extra });
    const tentou = (tentativas, extra = {}) => linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-17 10:00:00', tentativas, ...extra }) });
    test('situação da pendência e novas tentativas', () => {
        expect([linha(), tentou(2), tentou(5), tentou(1, { definitivo: true }), linha({ objeto: 'PRECO' })].map(fila.situacao)).toEqual(['aguardando', 'com_erro', 'esgotada', 'esgotada', 'nao_enviado']);
        expect(fila.podeTentar(tentou(5))).toBe(false);
        expect(fila.podeTentar(tentou(5), { manual: true })).toBe(true);
        expect(fila.podeTentar(linha({ objeto: 'PRECO' }), { manual: true })).toBe(false);
    });
    test('a quinta falha avisa no sino quem pode reenviar', async () => {
        produto();
        regras.push([/GET_LOCK/, [{ ok: 1 }]], [/FROM teste_principal\.pendencias_integracao WHERE API/, [tentou(4, {})]], [/1069\.03/, [{ usuario: 7 }]]);
        const r = await fila.processar({ configuracoes: () => conf(), http: () => ({ enviarProdutos: async () => { throw new http.ErroDistribuidor('recusou', 200); } }), manual: true });
        expect(r).toMatchObject({ processadas: 1, erros: 1 });
        // O preço vem do serviço de preços (sem banco aqui dá erro antes do envio); o que importa é a pendência esgotar e avisar
        expect(notificacao.criar).toHaveBeenCalledTimes(1);
        expect(notificacao.criar.mock.calls[0][1]).toMatchObject({ tipo: 'DISTRIBUIDOR_FILA' });
    });
    test('gravar o produto põe na fila só o que tem vínculo, nas empresas que enviam pela web', async () => {
        await enfileirar.produto(5);
        const s = executadas[0].sql;
        expect(s).toMatch(/produto_distribuidor v ON v\.EMPRESA_ID = i\.EMPRESA_ID/);
        expect(s).toMatch(/PROCESSADO_POR = 'WEB' AND i\.INTEGRAR_PRODUTO = 'S'/);
    });
});

describe('Rotas', () => {
    test('sem permissão: 403 com o caminho; empresa não liberada: 404', async () => {
        helper.verificarPermissao.mockImplementation(async () => false);
        expect(await pedir(ctl.obter, { params: { id: '1' } })).toMatchObject({ status: 403, corpo: { permissao: '1014.01' } });
        expect(await pedir(ctlPedidos.listar, {})).toMatchObject({ status: 403, corpo: { permissao: '1069.01' } });
        expect(await pedir(ctlPedidos.sincronizar, { params: { id: '1' } })).toMatchObject({ status: 403, corpo: { permissao: '1069.02' } });
        expect(await pedir(ctlPedidos.descartar, { body: { ids: [1] } })).toMatchObject({ status: 403, corpo: { permissao: '1069.04' } });
        expect(await pedir(ctlFila.enviar, { params: { id: '1' } })).toMatchObject({ status: 403, corpo: { permissao: '1069.03' } });
        helper.verificarPermissao.mockImplementation(async () => true);
        expect((await pedir(ctl.obter, { params: { id: '2' } })).status).toBe(404);
        expect((await pedir(ctlPedidos.sincronizar, { params: { id: '2' } })).status).toBe(404);
        expect((await pedir(ctlFila.listar, { params: { id: '2' } })).status).toBe(404);
    });
});
