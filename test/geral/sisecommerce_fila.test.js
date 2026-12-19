/*
 * SIS eCommerce (sem banco; a loja é o simulador demo/sisecommerce_simulado.js em porta aleatória de 127.0.0.1):
 * estoque (cálculo por opção — "Estoque atual" não cai na fórmula customizada —, formato PUT produtos/{id_sku}, inteiro,
 * negativo vira 0), preço (promoção marcada na validade, formato da loja), fila (situações, prioridades, objeto sem
 * envio), gancho do preço (só a tabela da integração), vínculos (validação, grade aplicada aos produtos), pedidos
 * (status → AI/EA, pagamento e de-para, IPI do padronizado, leitura paginada da loja) e as rotas da fila e dos vínculos.
 * Rodar: npx jest test/geral/sisecommerce_fila.test.js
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
jest.mock('../../services/integracao/sisecommerce/log', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const http = require('../../services/integracao/sisecommerce/cliente_http');
const estoque = require('../../services/integracao/sisecommerce/estoque');
const precos = require('../../services/integracao/sisecommerce/precos');
const fila = require('../../services/integracao/sisecommerce/fila');
const vinculos = require('../../services/integracao/sisecommerce/vinculos');
const pagamento = require('../../services/integracao/sisecommerce/pagamento');
const conversao = require('../../services/integracao/sisecommerce/conversao');
const pedidos = require('../../services/integracao/sisecommerce/pedidos');
const extensoes = require('../../services/precos/extensoes');
const ctl = require('../../controllers/integracao/sisecommerce_fila');
const simulador = require('../../demo/sisecommerce_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}`, apelidoLoja: simulador.APELIDO, token: simulador.TOKEN,
    calculoEstoque: 'ESTOQUE_ATUAL', formulaEstoque: '', integrarEstoque: true, integrarPreco: true, tabelaPrecoProduto: 1, statusPedido: 2, statusOrcamento: 1, ...extra,
});
const cliente = (c) => http.criarCliente(c, { esperar: jest.fn(), pausaMs: 0, env: { SISECOMMERCE_LIBERADO: 'S' } });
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

describe('Estoque', () => {
    test('"Estoque atual" usa o saldo do setor, não a fórmula customizada (defeito do desktop); customizada vazia é erro', () => {
        expect(estoque.formulaDoCalculo(conf({ formulaEstoque: 'funProdVenda' }))).toBe('funEstoqueAtual');
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_REAL' }))).toBeNull();
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO', formulaEstoque: '+funEstoqueAtual' }))).toBe('+funEstoqueAtual');
        expect(() => estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO' }))).toThrow(/fórmula/);
    });

    test('soma os setores, trunca, negativo vira 0 e manda PUT produtos/{id} no formato da loja a cada código', async () => {
        const ligados = new Map([[101, { ids: ['501', '601'] }], [102, { ids: ['502'] }]]);
        const estoqueReal = jest.fn(async (p, s) => (p === 101 ? (s === 1 ? 3.7 : 2) : -5));
        const r = await estoque.enviar(conf(), cliente(conf()), [101, 102, 103], { setores: [1, 2], ligados, estoqueReal });
        expect(estado().produtos['501']).toEqual({ qtd: 5 });
        expect(estado().produtos['601']).toEqual({ qtd: 5 });
        expect(estado().produtos['502']).toEqual({ qtd: 0 });
        expect(r.get(103)).toMatchObject({ ok: true, nada: true });
        expect(chamadas().filter((c) => c.metodo === 'PUT')).toHaveLength(3);
        expect(estoqueReal).toHaveBeenCalledWith(101, 1, 1, 'S', 'funEstoqueAtual');
    });

    test('código numérico vai como número no id_sku; texto vai como texto', () => {
        expect(estoque.idSku('501')).toBe(501);
        expect(estoque.idSku('ABC-1')).toBe('ABC-1');
    });

    test('sem setor na integração: erro de configuração (não zera a loja)', async () => {
        await expect(estoque.enviar(conf(), cliente(conf()), [101], { setores: [] })).rejects.toMatchObject({ configuracao: true });
        expect(chamadas()).toHaveLength(0);
    });

    test('código que não existe na loja: definitivo; com outro código válido, parcial (nova tentativa)', async () => {
        const so404 = await estoque.enviar(conf(), cliente(conf()), [101], { setores: [1], ligados: new Map([[101, { ids: ['990001'] }]]), estoqueReal: async () => 1 });
        expect(so404.get(101)).toMatchObject({ ok: false, definitivo: true });
        const parcial = await estoque.enviar(conf(), cliente(conf()), [101], { setores: [1], ligados: new Map([[101, { ids: ['501', '990001'] }]]), estoqueReal: async () => 1 });
        expect(parcial.get(101)).toMatchObject({ ok: false, definitivo: false });
        expect(estado().produtos['501'].qtd).toBe(1);
    });

    test('endereço externo sem liberação no servidor não é chamado (local sempre é)', async () => {
        const c = http.criarCliente(conf({ urlBase: 'https://loja-externa.exemplo.com.br/api' }), { esperar: jest.fn(), pausaMs: 0, env: {} });
        await expect(c.chamar('GET', 'pedidos')).rejects.toMatchObject({ desligado: true });
        expect(chamadas()).toHaveLength(0);
    });
});

describe('Preço', () => {
    const ctx = (linha, produto = {}) => ({ produto: { codigo: 101, indexado: false, ...produto }, indice: 0, linhas: [{ TABELA: 1, PRECO: 50, PROMOCAO: 0, PROMOCIONAL_MARCADO: 'N', VALID_PROM: null, ...linha }] });

    test('promoção marcada, menor que o preço e na validade vai como preço; sem validade também vale', () => {
        expect(precos.montar(ctx({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-31' }), 1, { hoje: '2026-12-17' })).toMatchObject({ preco: 45, cheio: 50, promocao: true });
        expect(precos.montar(ctx({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S' }), 1).preco).toBe(45);
    });
    test('promoção vencida, desmarcada ou maior que o preço: vai o preço da tabela', () => {
        expect(precos.montar(ctx({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-01' }), 1, { hoje: '2026-12-17' }).preco).toBe(50);
        expect(precos.montar(ctx({ PROMOCAO: 45 }), 1).preco).toBe(50);
        expect(precos.montar(ctx({ PROMOCAO: 55, PROMOCIONAL_MARCADO: 'S' }), 1).preco).toBe(50);
    });
    test('preço zerado ou sem linha na tabela é problema', () => {
        expect(precos.montar(ctx({ PRECO: 0 }), 1).problema).toMatch(/zerado/);
        expect(precos.montar(ctx({}), 2).problema).toMatch(/tabela 2/);
    });
    test('envia PUT produtos/{id} com { produtos: [{ id_sku, preco }] }; sem tabela na integração = erro de configuração', async () => {
        const ligados = new Map([[101, { ids: ['501'] }], [102, { ids: [] }]]);
        const r = await precos.enviar(conf(), cliente(conf()), [101, 102], { ligados, contexto: async () => new Map([[101, ctx({})]]) });
        expect(estado().produtos['501']).toEqual({ preco: 50 });
        expect(r.get(102)).toMatchObject({ ok: true, nada: true });
        await expect(precos.enviar(conf({ tabelaPrecoProduto: null }), cliente(conf()), [101], { ligados })).rejects.toMatchObject({ configuracao: true });
    });
});

describe('Fila', () => {
    const linha = (extra = {}) => ({ id: 1, objeto: 'ESTOQUE_PRODUTO', id_objeto: 101, empresa: 1, data_cadastro: '2026-12-17 10:00:00', resultado: '', conteudo: '', ...extra });
    test('situação: aguardando, com erro, esgotada (5 tentativas ou definitivo), não enviado; renovada zera as tentativas', () => {
        expect(fila.situacao(linha())).toBe('aguardando');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-17 10:00:00', tentativas: 2 }) }))).toBe('com_erro');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-17 10:00:00', tentativas: 5 }) }))).toBe('esgotada');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-17 10:00:00', tentativas: 5, definitivo: true }) }))).toBe('esgotada');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-16 10:00:00', tentativas: 5 }) }))).toBe('com_erro');
        expect(fila.situacao(linha({ objeto: 'PRODUTO' }))).toBe('nao_enviado');
    });
    test('envio desligado: nada a enviar; objeto que a integração não envia: definitivo', async () => {
        const r = await fila.enviarGrupo(conf({ integrarEstoque: false }), cliente(conf()), 'ESTOQUE_PRODUTO', [linha(), linha({ id: 2, id_objeto: 102 })]);
        expect(r.every((x) => x.r.ok && x.r.nada)).toBe(true);
        const p = await fila.enviarGrupo(conf(), cliente(conf()), 'PRODUTO', [linha({ objeto: 'PRODUTO' })]);
        expect(p[0].r).toMatchObject({ ok: false, definitivo: true });
        expect(chamadas()).toHaveLength(0);
    });
    test('pôr na fila: estoque com prioridade 2 e preço com prioridade 1 (como o desktop), ID_OBJETO = produto', async () => {
        const r = await fila.enfileirarProdutos(conf(), [101, 101, 102]);
        expect(r).toEqual({ estoque: 2, preco: 2 });
        const sqls = executadas.filter((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql)).map((e) => e.sql);
        expect(sqls[0]).toMatch(/\(101, 'ESTOQUE_PRODUTO', 'SISECOMMERCE', NOW\(\), 1, 2, '', 0, ''\)/);
        expect(sqls[1]).toMatch(/\(102, 'PRECO_PRODUTO', 'SISECOMMERCE', NOW\(\), 1, 1, '', 0, ''\)/);
        executadas.length = 0;
        expect(await fila.enfileirarProdutos(conf({ tabelaPrecoProduto: null }), [101])).toEqual({ estoque: 1, preco: 0 });
    });
});

describe('Gancho do serviço de preços', () => {
    test('preço da tabela da integração gera PRECO_PRODUTO (prioridade 1) só do produto marcado; custo não vai à SIS', async () => {
        regras.push([/information_schema\.TABLES/, (r) => (String(r.banco).endsWith('publico') ? [{ t: 'produto_sisecommerce_filial' }] : [{ t: 'integracao_sisecommerce' }])],
            [/INSERT INTO teste_principal\.pendencias_integracao/, [{ affectedRows: 1 }]]);
        const tx = { sequelize: require('../../databases/sq_principal') };
        await extensoes.aoGravarPreco({ produto: 101, tabelas: [1], origem: 'RA', transaction: tx });
        const ins = executadas.find((e) => /'SISECOMMERCE'/.test(e.sql));
        expect(ins.sql).toMatch(/'PRECO_PRODUTO', 'SISECOMMERCE', NOW\(\), i\.EMPRESA_ID, 1/);
        expect(ins.sql).toMatch(/i\.TABELA_PRECO_PRODUTO_ID IN \(:tabelas\)/);
        expect(ins.sql).toMatch(/INTEGRAR_SISECOMMERCE = 'S'/);
        expect(ins.transaction).toBe(tx);
        executadas.length = 0;
        await extensoes.aoGravarCusto({ produto: 101, custo: 10, transaction: tx });
        expect(executadas.find((e) => /'SISECOMMERCE'/.test(e.sql))).toBeUndefined();
    });
});

describe('Vínculos', () => {
    test('validação: empresa liberada, S/N, prazo 0–999, códigos sem repetição', () => {
        const { empresas, erros } = vinculos.validar({ empresas: [{ empresa_id: 1, integrar: 's', prazo_adicional: '', codigos: [' 501 ', '502'] }] }, [1]);
        expect(erros).toEqual([]);
        expect(empresas).toEqual([{ empresa: 1, integrar: 'S', prazo_adicional: 0, codigos: ['501', '502'] }]);
        const r = vinculos.validar({ empresas: [{ empresa_id: 2, integrar: 'S' }, { empresa_id: 1, integrar: 'X', prazo_adicional: 1000, codigos: ['501', '501', '', 'a b'] }] }, [1]);
        expect(r.erros.join('|')).toMatch(/Empresa 2: sem a integração/);
        expect(r.erros.join('|')).toMatch(/informe se integra/);
        expect(r.erros.join('|')).toMatch(/prazo adicional/);
        expect(r.erros.join('|')).toMatch(/501 está repetido/);
        expect(r.erros.join('|')).toMatch(/código da loja vazio/);
        expect(r.erros.join('|')).toMatch(/caracteres inválidos/);
        expect(vinculos.validar({}, [1]).erros).toHaveLength(1);
    });
    test('grade: "aplicar aos produtos" marca os produtos da grade em cada empresa, na transação', async () => {
        regras.push([/SELECT CODIGO AS c FROM teste_publico\.cad_prod WHERE GRADE = :g/, [{ c: 201 }, { c: 202 }]]);
        expect(await vinculos.marcarProdutosDaGrade(20, [{ empresa: 1, integrar: 'S' }], 'TX')).toBe(2);
        const upd = executadas.find((e) => /UPDATE teste_publico\.produto_sisecommerce_filial/.test(e.sql));
        expect(upd.repl).toMatchObject({ integrar: 'S', produtos: [201, 202], empresa: 1 });
        expect(upd.transaction).toBe('TX');
        expect(executadas.some((e) => /INSERT INTO teste_publico\.produto_sisecommerce_filial/.test(e.sql) && /NOT EXISTS/.test(e.sql))).toBe(true);
    });
});

describe('Pedidos', () => {
    test('situação: status dos pedidos → AI, dos orçamentos → EA, outro status não entra', () => {
        const c = conf();
        expect(conversao.situacaoSax(pagamento.situacaoDaLoja({ status_codigo: 2 }, c))).toBe('AI');
        expect(conversao.situacaoSax(pagamento.situacaoDaLoja({ status_codigo: 1 }, c))).toBe('EA');
        expect(conversao.situacaoSax(pagamento.situacaoDaLoja({ status_codigo: 9 }, c))).toBeNull();
    });

    test('pagamento: de-para da forma com as parcelas da loja; sem de-para entra com o tipo padrão e pendência', () => {
        const p = simulador.montarPedido(9001, { pagamento: 11, parcelas: 3, descontos: 8 });
        const regrasPg = { depara: { 11: { tipo_recebimento_id: 5, forma_pagamento_id: 0 } }, tipoPadrao: 9, tipos: { 5: { cartao: true, dias_compensacao: 30 } }, formas: {} };
        const r = pagamento.calcular(p, regrasPg, { hoje: '2026-12-19', pago: true });
        expect(r).toMatchObject({ tipo_recebimento_id: 5, sem_depara: false, quantidade: 3, desconto: 8, frete: 19.9, acrescimo: 0, pendencias: [] });
        expect(r.parcelas.reduce((s, x) => s + x.valor, 0)).toBeCloseTo(p.totais.total, 2);
        const sem = pagamento.calcular(simulador.montarPedido(9002, { pagamento: 13 }), regrasPg, { hoje: '2026-12-19' });
        expect(sem.tipo_recebimento_id).toBe(9);
        expect(sem.pendencias[0]).toMatch(/sem de-para \(13 - Boleto/);
        expect(pagamento.calcular(simulador.montarPedido(9002, { pagamento: 13 }), { depara: {} }).pendencias).toHaveLength(2);
    });

    test('IPI do padronizado: preço da loja já com IPI é dividido pela alíquota (A) ou descontado (V)', () => {
        const itensPedido = [{ sequencia: 1, quantidade: 2, unitario: 110 }, { sequencia: 2, quantidade: 1, unitario: 50 }, { sequencia: 3, quantidade: 1, unitario: 30 }];
        const imp = { produtos: new Map([[1, { colunas: { ALIQ_VAL_IPI: 10, TIPO_TRIBUT_IPI: 'A' } }], [2, { colunas: { ALIQ_VAL_IPI: 5, TIPO_TRIBUT_IPI: 'V' } }], [3, { colunas: { ALIQ_VAL_IPI: 0 } }]]) };
        expect(pedidos.tirarIpiDosPrecos(itensPedido, imp)).toBe(true);
        expect(itensPedido[0]).toMatchObject({ unitario: 100, bruto: 200 });
        expect(itensPedido[1].unitario).toBe(45);
        expect(itensPedido[2].unitario).toBe(30);
    });

    test('leitura da loja: orçamentos e pedidos, todas as páginas, sem repetir e só do status pedido', async () => {
        const resumo = { mensagens: [] };
        const lidos = await pedidos.lerDaLoja(conf(), cliente(conf()), resumo);
        expect(lidos.map((p) => p.id).sort()).toEqual(['9001', '9002', '9003', '9004']);
        expect(lidos.find((p) => p.id === '9002').status_codigo).toBe(1);
        expect(chamadas().filter((c) => c.metodo === 'GET').length).toBeGreaterThanOrEqual(4);
        expect(resumo.mensagens).toEqual([]);
    });

    test('conversão: cliente sem telefone de preenchimento e observação com canal, envio e cupom', () => {
        const p = simulador.montarPedido(9001, { cupom: 'VENDEDORA10', canal: 'marketplace' });
        const d = conversao.documentoDoPedido(p);
        expect(d.documento).toHaveLength(11);
        expect(conversao.telefone('00000000000')).toBe('');
        expect(conversao.dadosCliente(p, d.documento).nome).toBe('Marina Fictícia Alves');
        expect(conversao.observacao(p)).toMatch(/canal: Marketplace Fictício.*envio: Correios PAC[\s\S]*MKT-16001[\s\S]*Cupom: VENDEDORA10/);
    });
});

describe('Rotas', () => {
    const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

    test('403 sem as permissões (consultar 1014.01/315.01, enviar 433.71, excluir 433.73, vincular 1014.03/315.03/433.71)', async () => {
        negar('1014.01', '315.01', '433.71', '433.73', '1014.03', '315.03');
        expect((await pedir(ctl.listar, { params: { id: '1' } })).status).toBe(403);
        expect((await pedir(ctl.reenviar, { params: { id: '1' }, body: { ids: [1] } })).status).toBe(403);
        expect((await pedir(ctl.enviar, { params: { id: '1' } })).status).toBe(403);
        expect((await pedir(ctl.conferir, { params: { id: '1' } })).status).toBe(403);
        const ex = await pedir(ctl.excluir, { params: { id: '1' }, body: { ids: [1] } });
        expect(ex.status).toBe(403);
        expect(ex.corpo.message).toMatch(/433\.73/);
        expect((await pedir(ctl.vinculos, { params: { tipo: 'produto', id: '101' } })).status).toBe(403);
        expect((await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: {} })).status).toBe(403);
        expect((await pedir(ctl.enviarVinculo, { params: { tipo: 'produto', id: '101' } })).status).toBe(403);
        expect(executadas.filter((e) => /DELETE|INSERT|UPDATE/.test(e.sql))).toHaveLength(0);
    });

    test('empresa não liberada: 404; reenviar sem ids: 422; pendência que sumiu: 404 sem excluir', async () => {
        expect((await pedir(ctl.listar, { params: { id: '2' } })).status).toBe(404);
        expect((await pedir(ctl.reenviar, { params: { id: '1' }, body: {} })).status).toBe(422);
        expect((await pedir(ctl.excluir, { params: { id: '1' }, body: { ids: [1, 2] } })).status).toBe(404);
        expect(executadas.filter((e) => /DELETE/.test(e.sql))).toHaveLength(0);
    });

    test('excluir: tudo ou nada e auditoria de cada uma', async () => {
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'SISECOMMERCE' AND EMPRESA_ID = :empresa AND ID IN/,
            [{ id: 1, objeto: 'ESTOQUE_PRODUTO', id_objeto: 101, empresa: 1, data_cadastro: '2026-12-17 10:00:00', resultado: 'erro', conteudo: '' }]]);
        const r = await pedir(ctl.excluir, { params: { id: '1' }, body: { ids: [1] } });
        expect(r.status).toBe(200);
        expect(executadas.some((e) => /DELETE FROM teste_principal\.pendencias_integracao WHERE API = 'SISECOMMERCE'/.test(e.sql))).toBe(true);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'pendencias_integracao', acao: 'E', registroId: 1 }));
    });

    test('vínculos: tipo inválido 404; código de outro produto na mesma empresa 422 sem gravar; gravação com auditoria no produto', async () => {
        expect((await pedir(ctl.vinculos, { params: { tipo: 'marca', id: '1' } })).status).toBe(404);
        regras.push([/FROM teste_publico\.cad_prod WHERE CODIGO = :id/, [{ codigo: 101, descricao: 'Camiseta', ativo: 'S', grade: 0 }]],
            [/FROM teste_principal\.integracao_sisecommerce i LEFT JOIN/, [{ empresa: 1, ativo: 1, web: 1, nome: 'Loja' }, { empresa: 2, ativo: 1, web: 1, nome: 'Outra' }]],
            [/FROM teste_publico\.produto_sisecommerce_ids i LEFT JOIN/, [{ registro: 102, codigo: '502', descricao: 'Calça' }]]);
        const r = await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: { empresas: [{ empresa_id: 1, integrar: 'S', codigos: ['501', '502'] }] } });
        expect(r.status).toBe(422);
        expect(r.corpo.usados).toEqual([{ empresa: 1, codigo: '502', registro: 102, descricao: 'Calça' }]);
        expect(executadas.filter((e) => /DELETE|INSERT|UPDATE/.test(e.sql))).toHaveLength(0);
        const outra = await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: { empresas: [{ empresa_id: 2, integrar: 'S', codigos: ['501'] }] } });
        expect(outra.status).toBe(422);
        regras.splice(2, 1);
        const ok = await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: { empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: 2, codigos: ['501'] }] } });
        expect(ok.status).toBe(200);
        expect(executadas.some((e) => /INSERT INTO teste_publico\.produto_sisecommerce_ids/.test(e.sql) && e.transaction === 'TX')).toBe(true);
        expect(executadas.some((e) => /DELETE FROM teste_publico\.produto_sisecommerce_ids WHERE PRODUTO_ID = :id AND EMPRESA_ID = :empresa/.test(e.sql) && e.repl.empresa === 1)).toBe(true);
        expect(executadas.some((e) => /DELETE FROM teste_publico\.produto_sisecommerce_ids/.test(e.sql) && e.repl.empresa === 2)).toBe(false);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_prod', registroId: 101, acao: 'A' }));
    });

    test('enviar agora: padronizado 422; sem empresa marcada 409', async () => {
        expect((await pedir(ctl.enviarVinculo, { params: { tipo: 'padronizado', id: '5' } })).status).toBe(422);
        regras.push([/FROM teste_publico\.cad_prod WHERE CODIGO = :id/, [{ codigo: 101, descricao: 'Camiseta', ativo: 'S', grade: 0 }]],
            [/FROM teste_principal\.integracao_sisecommerce i LEFT JOIN/, [{ empresa: 1, ativo: 1, web: 1, nome: 'Loja' }]]);
        expect((await pedir(ctl.enviarVinculo, { params: { tipo: 'produto', id: '101' } })).status).toBe(409);
    });
});
