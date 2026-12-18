/*
 * Loja Integrada — etapas 3, 4 e 5 (sem banco; a loja é o simulador demo/lojaintegrada_simulado.js em porta aleatória de
 * 127.0.0.1): estoque (cálculo por opção — defeito 5 —, formato do desktop, quantidade inteira, prazo adicional), preço
 * (promoção correta — defeito 4 —, custo opcional), fila (tentativas, esgotada, definitivo), retorno (nota multipart,
 * situação sem voltar atrás, cancelamento só do que o SAX cancelou), gancho do preço e do custo, vínculos (validação) e
 * as rotas da fila e dos vínculos (403/404/422/409/auditoria).
 * Rodar: npx jest test/geral/lojaintegrada_fila.test.js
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
jest.mock('../../services/integracao/lojaintegrada/log', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const http = require('../../services/integracao/lojaintegrada/cliente_http');
const estoque = require('../../services/integracao/lojaintegrada/estoque');
const precos = require('../../services/integracao/lojaintegrada/precos');
const fila = require('../../services/integracao/lojaintegrada/fila');
const retorno = require('../../services/integracao/lojaintegrada/retorno');
const vinculos = require('../../services/integracao/lojaintegrada/vinculos');
const extensoes = require('../../services/precos/extensoes');
const ctl = require('../../controllers/integracao/lojaintegrada_fila');
const simulador = require('../../demo/lojaintegrada_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}`, chaveApi: simulador.CHAVE_API, chaveAplicacao: simulador.CHAVE_APLICACAO,
    calculoEstoque: 'ESTOQUE_ATUAL', formulaEstoque: '', integrarEstoque: true, integrarPreco: true, tabelaPrecoProduto: 1, enviarCusto: true,
    enviarNota: true, situacaoFaturado: 'pedido_em_separacao', enviadoAoFaturar: false, enviarRastreio: true, enviarCancelamento: true, ...extra,
});
const cliente = (c) => http.criarCliente(c, { esperar: jest.fn(), pausaMs: 0 });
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
    test('"Estoque atual" usa o saldo do setor, não a fórmula customizada (defeito 5 do desktop); customizada vazia é erro', () => {
        expect(estoque.formulaDoCalculo(conf({ formulaEstoque: 'funProdVenda' }))).toBe('funEstoqueAtual');
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_REAL' }))).toBeNull();
        expect(estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO', formulaEstoque: '+funEstoqueAtual' }))).toBe('+funEstoqueAtual');
        expect(() => estoque.formulaDoCalculo(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO' }))).toThrow(/fórmula/);
    });

    test('soma os setores da integração, trunca, manda o prazo adicional e o mesmo saldo a cada código', async () => {
        const ligados = new Map([[101, { ids: ['501', '601'], prazo: 4 }], [102, { ids: ['502'], prazo: 0 }]]);
        const estoqueReal = jest.fn(async (p, s) => (p === 101 ? (s === 1 ? 3.7 : 2) : -5));
        const r = await estoque.enviar(conf(), cliente(conf()), [101, 102, 103], { setores: [1, 2], ligados, estoqueReal });
        expect(estado().estoque['501']).toEqual({ gerenciado: true, situacao_em_estoque: 4, quantidade: 5 });
        expect(estado().estoque['601'].quantidade).toBe(5);
        expect(estado().estoque['502'].quantidade).toBe(0);
        expect(r.get(103)).toMatchObject({ ok: true, nada: true });
        expect(estoqueReal).toHaveBeenCalledWith(101, 1, 1, 'S', 'funEstoqueAtual');
    });

    test('sem setor na integração: erro de configuração (não zera a loja)', async () => {
        await expect(estoque.enviar(conf(), cliente(conf()), [101], { setores: [] })).rejects.toMatchObject({ configuracao: true });
        expect(chamadas()).toHaveLength(0);
    });

    test('código que não existe na loja: definitivo; com outro código válido, parcial (nova tentativa)', async () => {
        const so404 = await estoque.enviar(conf(), cliente(conf()), [101], { setores: [1], ligados: new Map([[101, { ids: ['990001'], prazo: 0 }]]), estoqueReal: async () => 1 });
        expect(so404.get(101)).toMatchObject({ ok: false, definitivo: true });
        const parcial = await estoque.enviar(conf(), cliente(conf()), [101], { setores: [1], ligados: new Map([[101, { ids: ['501', '990001'], prazo: 0 }]]), estoqueReal: async () => 1 });
        expect(parcial.get(101)).toMatchObject({ ok: false, definitivo: false });
        expect(estado().estoque['501'].quantidade).toBe(1);
    });
});

describe('Preço', () => {
    const ctx = (linha, produto = {}) => ({ produto: { codigo: 101, custo: 10.555, indexado: false, ...produto }, indice: 0, linhas: [{ TABELA: 1, PRECO: 50, PROMOCAO: 0, PROMOCIONAL_MARCADO: 'N', VALID_PROM: null, ...linha }] });

    test('promoção marcada, menor que o cheio e na validade vai em promocional (o desktop mandava o cheio — defeito 4)', () => {
        expect(precos.montar(ctx({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-31' }), 1, { hoje: '2026-12-17' }).corpo).toEqual({ cheio: 50, promocional: 45, custo: 10.56 });
    });
    test('promoção vencida, desmarcada ou maior que o cheio: promocional null (tira da loja)', () => {
        expect(precos.montar(ctx({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-01' }), 1, { hoje: '2026-12-17' }).corpo.promocional).toBeNull();
        expect(precos.montar(ctx({ PROMOCAO: 45 }), 1).corpo.promocional).toBeNull();
        expect(precos.montar(ctx({ PROMOCAO: 55, PROMOCIONAL_MARCADO: 'S' }), 1).corpo.promocional).toBeNull();
    });
    test('custo só com "enviar o custo"; preço zerado ou sem linha na tabela é problema', () => {
        expect(precos.montar(ctx({}), 1, { enviarCusto: false }).corpo).toEqual({ cheio: 50, promocional: null });
        expect(precos.montar(ctx({ PRECO: 0 }), 1).problema).toMatch(/zerado/);
        expect(precos.montar(ctx({}), 2).problema).toMatch(/tabela 2/);
    });
    test('envia PUT produto_preco a cada código; sem tabela na integração = erro de configuração', async () => {
        const ligados = new Map([[101, { ids: ['501'], prazo: 0 }]]);
        await precos.enviar(conf(), cliente(conf()), [101], { ligados, contexto: async () => new Map([[101, ctx({})]]) });
        expect(estado().precos['501']).toEqual({ cheio: 50, promocional: null, custo: 10.56 });
        await expect(precos.enviar(conf({ tabelaPrecoProduto: null }), cliente(conf()), [101], { ligados })).rejects.toMatchObject({ configuracao: true });
    });
});

describe('Fila', () => {
    const linha = (extra = {}) => ({ id: 1, objeto: 'ESTOQUE_PRODUTO', id_objeto: 76, empresa: 1, data_cadastro: '2026-12-17 10:00:00', resultado: '', conteudo: '', ...extra });
    test('situação: aguardando, com erro, esgotada (5 tentativas ou definitivo), não enviado; renovada zera as tentativas', () => {
        expect(fila.situacao(linha())).toBe('aguardando');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-17 10:00:00', tentativas: 2 }) }))).toBe('com_erro');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-17 10:00:00', tentativas: 5 }) }))).toBe('esgotada');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-17 10:00:00', tentativas: 5, definitivo: true }) }))).toBe('esgotada');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-16 10:00:00', tentativas: 5 }) }))).toBe('com_erro');
        expect(fila.situacao(linha({ objeto: 'PRODUTO' }))).toBe('nao_enviado');
    });
    test('estoque: a linha de prod_setor vira o produto; linha excluída = nada a enviar', async () => {
        regras.push([/FROM teste_principal\.prod_setor WHERE CODIGO IN/, [{ linha: 76, produto: 101 }]]);
        const r = await fila.enviarGrupo(conf({ integrarEstoque: false }), cliente(conf()), 'ESTOQUE_PRODUTO', [linha(), linha({ id: 2, id_objeto: 77 })]);
        expect(r.every((x) => x.r.ok && x.r.nada)).toBe(true);
    });
});

describe('Retorno', () => {
    const pedidoNaLoja = async () => (await fetch(`http://127.0.0.1:${porta}/_simulador/pedido`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    const pedidoSax = (numero, extra = {}) => ({ codigo: 501, situacao: 'FI', filial: 1, loja: 'S', id_interna: String(numero), envio_orca: 0, registro: 9, empresa: 1, numero,
        envio: 8000 + numero, situacao_registro: 'I', situacao_loja: 'pedido_pago', nota_avisada: null, rastreio_id: null, rastreio: null, situacao_enviada: null, ...extra });
    const nota = (extra = {}) => ({ codigo: 900, pedido: 501, numero: 1234, serie: '1', chave: '4'.repeat(44), situacao_nfe: 'A', cancelada: 'N', emissao: '2026-12-17 10:00:00', ...extra });

    test('nota autorizada: POST multipart com a chave e a situação ao faturar; nota não autorizada espera sem gastar tentativa', async () => {
        const p = await pedidoNaLoja();
        regras.push([/FROM teste_principal\.cad_nf n LEFT JOIN/, [nota({ situacao_nfe: 'N' })]], [/FROM teste_principal\.cad_orca o/, [pedidoSax(p.numero)]]);
        expect(await retorno.processarNota(conf(), cliente(conf()), 900)).toMatchObject({ ok: false, aguardar: true });
        regras.length = 0;
        regras.push([/FROM teste_principal\.cad_nf n LEFT JOIN/, [nota()]], [/FROM teste_principal\.cad_orca o/, [pedidoSax(p.numero)]]);
        const r = await retorno.processarNota(conf(), cliente(conf()), 900);
        expect(r.ok).toBe(true);
        expect(estado().notas[0]).toMatchObject({ sale_number: p.numero, invoice_number: '1234', serie: '1', access_key: '4'.repeat(44) });
        expect(estado().pedidos[0].situacao.codigo).toBe('pedido_em_separacao');
        expect(chamadas().every((c) => !/\/\//.test(c.rota))).toBe(true);
    });

    test('situação não volta atrás e não vai a pedido cancelado na loja', async () => {
        const p = await pedidoNaLoja();
        regras.push([/FROM teste_principal\.cad_nf n LEFT JOIN/, [nota()]], [/FROM teste_principal\.cad_orca o/, [pedidoSax(p.numero, { situacao_enviada: 'pedido_enviado', nota_avisada: 900 })]]);
        const r = await retorno.processarNota(conf(), cliente(conf()), 900);
        expect(r).toMatchObject({ ok: true, nada: true });
        expect(chamadas()).toHaveLength(0);
        regras.length = 0;
        regras.push([/FROM teste_principal\.cad_orca o/, [pedidoSax(p.numero, { situacao: 'CA', situacao_registro: 'C', situacao_enviada: 'pedido_cancelado' })]]);
        expect(await retorno.processarStatus(conf(), cliente(conf()), 501)).toMatchObject({ ok: true, nada: true });
        expect(chamadas()).toHaveLength(0);
    });

    test('cancelado no MaestriaTech → pedido_cancelado na loja (com a chave na URL); desligado não envia', async () => {
        const p = await pedidoNaLoja();
        regras.push([/FROM teste_principal\.cad_orca o/, [pedidoSax(p.numero, { situacao: 'CA' })]]);
        expect(await retorno.processarStatus(conf({ enviarCancelamento: false }), cliente(conf()), 501)).toMatchObject({ nada: true });
        expect(await retorno.processarStatus(conf(), cliente(conf()), 501)).toMatchObject({ ok: true });
        expect(estado().pedidos[0].situacao.codigo).toBe('pedido_cancelado');
        expect(executadas.some((e) => /SET RETORNO_SITUACAO = :RETORNO_SITUACAO/.test(e.sql) && e.repl.RETORNO_SITUACAO === 'pedido_cancelado')).toBe(true);
    });

    test('rastreio: PUT pedido_envio/{envio} e pedido_enviado; sem envio na loja é definitivo', async () => {
        const p = await pedidoNaLoja();
        regras.push([/FROM teste_principal\.codigo_rastreamento WHERE CODIGO/, [{ codigo: 40, cod: 'BR123', nf: 0, orcamento: 501, entrega: null }]], [/FROM teste_principal\.cad_orca o/, [pedidoSax(p.numero)]]);
        expect(await retorno.processarRastreio(conf(), cliente(conf()), 40)).toMatchObject({ ok: true });
        expect(estado().rastreios[8000 + p.numero]).toBe('BR123');
        expect(estado().pedidos[0].situacao.codigo).toBe('pedido_enviado');
        regras.length = 0;
        regras.push([/FROM teste_principal\.codigo_rastreamento WHERE CODIGO/, [{ codigo: 40, cod: 'BR123', nf: 0, orcamento: 501, entrega: null }]], [/FROM teste_principal\.cad_orca o/, [pedidoSax(p.numero, { envio: 0 })]]);
        expect(await retorno.processarRastreio(conf(), cliente(conf()), 40)).toMatchObject({ ok: false, definitivo: true });
    });

    test('cancelamento da tela de Vendas: pendência STATUS_PEDIDO na transação, sem chamar a loja', async () => {
        regras.push([/FROM teste_principal\.pedido_lojaintegrada p\s+JOIN teste_principal\.integracao_lojaintegrada i/, [{ empresa: 1 }]]);
        expect(await retorno.aoCancelarPedido(501, 'TX')).toBe(true);
        const ins = executadas.find((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql));
        expect(ins.repl).toMatchObject({ objeto: 'STATUS_PEDIDO', id: 501, prioridade: 10 });
        expect(ins.transaction).toBe('TX');
        expect(chamadas()).toHaveLength(0);
    });
});

describe('Gancho do serviço de preços', () => {
    test('preço da tabela da integração gera PRECO_PRODUTO (prioridade 8) só do produto marcado; custo com "enviar o custo"', async () => {
        regras.push([/information_schema\.TABLES/, (r) => (String(r.banco).endsWith('publico') ? [{ t: 'produto_lojaintegrada_filial' }] : [{ t: 'integracao_lojaintegrada' }])],
            [/INSERT INTO teste_principal\.pendencias_integracao/, [{ affectedRows: 1 }]]);
        const tx = { sequelize: require('../../databases/sq_principal') };
        await extensoes.aoGravarPreco({ produto: 101, tabelas: [1], origem: 'RA', transaction: tx });
        const ins = executadas.find((e) => /'LOJA_INTEGRADA'/.test(e.sql));
        expect(ins.sql).toMatch(/'PRECO_PRODUTO', 'LOJA_INTEGRADA', NOW\(\), i\.EMPRESA_ID, 8/);
        expect(ins.sql).toMatch(/i\.TABELA_PRECO_PRODUTO_ID IN \(:tabelas\)/);
        expect(ins.sql).toMatch(/INTEGRAR_LOJAINTEGRADA = 'S'/);
        expect(ins.transaction).toBe(tx);
        executadas.length = 0;
        await extensoes.aoGravarCusto({ produto: 101, custo: 10, transaction: tx });
        expect(executadas.find((e) => /'LOJA_INTEGRADA'/.test(e.sql)).sql).toMatch(/ENVIAR_CUSTO, 'S'\) <> 'N'/);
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
});

describe('Rotas', () => {
    const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

    test('403 sem as permissões (consultar 1014.01/315.01, enviar 433.65, excluir 433.67, vincular 1014.03/315.03/433.65)', async () => {
        negar('1014.01', '315.01', '433.65', '433.67', '1014.03', '315.03');
        expect((await pedir(ctl.listar, { params: { id: '1' } })).status).toBe(403);
        expect((await pedir(ctl.reenviar, { params: { id: '1' }, body: { ids: [1] } })).status).toBe(403);
        expect((await pedir(ctl.enviar, { params: { id: '1' } })).status).toBe(403);
        expect((await pedir(ctl.conferir, { params: { id: '1' } })).status).toBe(403);
        const ex = await pedir(ctl.excluir, { params: { id: '1' }, body: { ids: [1] } });
        expect(ex.status).toBe(403);
        expect(ex.corpo.message).toMatch(/433\.67/);
        expect((await pedir(ctl.vinculos, { params: { tipo: 'produto', id: '101' } })).status).toBe(403);
        expect((await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: {} })).status).toBe(403);
        expect((await pedir(ctl.enviarVinculo, { params: { tipo: 'produto', id: '101' } })).status).toBe(403);
        expect(executadas.filter((e) => /DELETE|INSERT|UPDATE/.test(e.sql))).toHaveLength(0);
    });

    test('empresa não liberada: 404; reenviar sem ids: 422; pendência que sumiu: 404 sem enviar', async () => {
        expect((await pedir(ctl.listar, { params: { id: '2' } })).status).toBe(404);
        expect((await pedir(ctl.reenviar, { params: { id: '1' }, body: {} })).status).toBe(422);
        expect((await pedir(ctl.excluir, { params: { id: '1' }, body: { ids: [1, 2] } })).status).toBe(404);
        expect(executadas.filter((e) => /DELETE/.test(e.sql))).toHaveLength(0);
    });

    test('excluir: tudo ou nada, marca o retorno como avisado e grava a auditoria de cada uma', async () => {
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'LOJA_INTEGRADA' AND EMPRESA_ID = :empresa AND ID IN/,
            [{ id: 1, objeto: 'NOTA_FISCAL', id_objeto: 900, empresa: 1, data_cadastro: '2026-12-17 10:00:00', resultado: 'erro', conteudo: '' }]]);
        const r = await pedir(ctl.excluir, { params: { id: '1' }, body: { ids: [1] } });
        expect(r.status).toBe(200);
        expect(executadas.some((e) => /SET p\.RETORNO_NOTA_ID = GREATEST/.test(e.sql))).toBe(true);
        expect(executadas.some((e) => /DELETE FROM teste_principal\.pendencias_integracao WHERE API = 'LOJA_INTEGRADA'/.test(e.sql))).toBe(true);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'pendencias_integracao', acao: 'E', registroId: 1 }));
    });

    test('vínculos: tipo inválido 404; código de outro produto na mesma empresa 422 sem gravar; gravação com auditoria no produto', async () => {
        expect((await pedir(ctl.vinculos, { params: { tipo: 'marca', id: '1' } })).status).toBe(404);
        regras.push([/FROM teste_publico\.cad_prod WHERE CODIGO = :id/, [{ codigo: 101, descricao: 'Camiseta', ativo: 'S', grade: 0 }]],
            [/FROM teste_principal\.integracao_lojaintegrada i LEFT JOIN/, [{ empresa: 1, ativo: 1, web: 1, nome: 'Loja' }, { empresa: 2, ativo: 1, web: 1, nome: 'Outra' }]],
            [/FROM teste_publico\.produto_lojaintegrada_ids i LEFT JOIN/, [{ registro: 102, codigo: '502', descricao: 'Calça' }]]);
        const r = await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: { empresas: [{ empresa_id: 1, integrar: 'S', codigos: ['501', '502'] }] } });
        expect(r.status).toBe(422);
        expect(r.corpo.usados).toEqual([{ empresa: 1, codigo: '502', registro: 102, descricao: 'Calça' }]);
        expect(executadas.filter((e) => /DELETE|INSERT|UPDATE/.test(e.sql))).toHaveLength(0);
        const outra = await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: { empresas: [{ empresa_id: 2, integrar: 'S', codigos: ['501'] }] } });
        expect(outra.status).toBe(422);
        regras.splice(2, 1);
        const ok = await pedir(ctl.salvarVinculos, { params: { tipo: 'produto', id: '101' }, body: { empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: 2, codigos: ['501'] }] } });
        expect(ok.status).toBe(200);
        expect(executadas.some((e) => /INSERT INTO teste_publico\.produto_lojaintegrada_ids/.test(e.sql) && e.transaction === 'TX')).toBe(true);
        expect(executadas.some((e) => /DELETE FROM teste_publico\.produto_lojaintegrada_ids WHERE PRODUTO_ID = :id AND EMPRESA_ID = :empresa/.test(e.sql) && e.repl.empresa === 1)).toBe(true);
        expect(executadas.some((e) => /DELETE FROM teste_publico\.produto_lojaintegrada_ids/.test(e.sql) && e.repl.empresa === 2)).toBe(false);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_prod', registroId: 101, acao: 'A' }));
    });

    test('enviar agora: padronizado 422; sem empresa marcada 409', async () => {
        expect((await pedir(ctl.enviarVinculo, { params: { tipo: 'padronizado', id: '5' } })).status).toBe(422);
        regras.push([/FROM teste_publico\.cad_prod WHERE CODIGO = :id/, [{ codigo: 101, descricao: 'Camiseta', ativo: 'S', grade: 0 }]],
            [/FROM teste_principal\.integracao_lojaintegrada i LEFT JOIN/, [{ empresa: 1, ativo: 1, web: 1, nome: 'Loja' }]]);
        expect((await pedir(ctl.enviarVinculo, { params: { tipo: 'produto', id: '101' } })).status).toBe(409);
    });
});
