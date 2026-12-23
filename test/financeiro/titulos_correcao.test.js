/*
 * Juros, índice e atualização monetária dos títulos (controllers/financeiro/titulos_correcao.js e
 * services/financeiro/titulo_moeda.js), sem banco: contas da cotação, sinal do lançamento, permissões, bloqueios, valor
 * alterado depois de abrir a janela, diferença na conta e auditoria.
 * Rodar: npx jest test/financeiro/titulos_correcao.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return { ...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub', consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir, __falso: falso };
});
jest.mock('../../databases/sq_financeiro', () => ({ transaction: jest.fn(async (rotina) => rotina('T')) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (v) => v === 'S', verificarCodificarPk: (v) => v, verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/financeiro/baixa/boleto_registrado', () => ({ situacao: jest.fn(async () => new Map()) }));
jest.mock('../../services/financeiro/lancamento_conta', () => ({ lancar: jest.fn(async (p) => ({ id: 900, tipo: p.tipo, conta: { codigo: 4, nome: 'Banco' }, log: 'LOG' })) }));
jest.mock('../../services/financeiro/contas_acesso', () => ({ visivel: jest.fn(async () => true) }));
jest.mock('../../services/financeiro/rateio', () => ({ recalcular: jest.fn(async () => null) }));
jest.mock('../../services/financeiro/teto_gastos', () => {
	class ErroTetoGastos extends Error { constructor(b) { super('teto'); this.bloqueios = b; this.mensagem = 'Acima do teto de gastos.'; } }
	return { conferir: jest.fn(async () => []), doTitulo: (t) => t, ErroTetoGastos };
});
const mockRota = jest.fn();
jest.mock('../../controllers/financeiro/contas_receber', () => ({ LOG: { tabela: 'ct_receb', entidade: 'Conta a receber', rotulos: {} }, tituloDaRota: (...a) => mockRota('R', ...a) }));
jest.mock('../../controllers/financeiro/contas_pagar', () => ({ _cadastro: { LOG: { tabela: 'ct_pagar', entidade: 'Conta a pagar', rotulos: {} } }, CAMINHO_PERMISSAO: 'Pagamentos' }));
jest.mock('../../controllers/financeiro/contas_pagar_acoes', () => ({ tituloDaRota: (...a) => mockRota('P', ...a) }));

const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const boleto = require('../../services/financeiro/baixa/boleto_registrado');
const conta = require('../../services/financeiro/lancamento_conta');
const teto = require('../../services/financeiro/teto_gastos');
const moeda = require('../../services/financeiro/titulo_moeda');
const c = require('../../controllers/financeiro/titulos_correcao');

const falso = b.__falso;
const LINHA = { CODIGO: 10, DOCUMENTO: 'EXP 1', VALOR: 1000, VENCIMENTO: '2026-11-20', VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', AGRUP_DESTINO: 0, DEPART: 3, EM_REMESSA: 'N' };
let linha; let moedaTitulo;
const chamar = async (fn, { body = {}, query = {}, ...extra } = {}) => {
	const res = { statusCode: 200, corpo: null, headersSent: false, status(s) { this.statusCode = s; return this; }, json(x) { this.corpo = x; this.headersSent = true; return this; } };
	await fn({ userId: 5, supervisor: 'N', restrito: false, params: { id: 10 }, body, query, ...extra }, res);
	return res;
};
beforeEach(() => {
	jest.clearAllMocks();
	falso.limpar();
	helper.verificarPermissao.mockImplementation(async () => true);
	boleto.situacao.mockImplementation(async () => new Map());
	teto.conferir.mockImplementation(async () => []);
	linha = { ...LINHA };
	moedaTitulo = { valor: 1000, moeda: 1, cotacao: 5, convertido: 200, nome: 'Dólar', simbolo: 'USD' };
	mockRota.mockImplementation(async (tipo, req, res) => { if (linha) return tipo === 'R' ? { codigo: 10 } : linha; res.status(404).json({ message: 'Título não encontrado.' }); return null; });
	falso.quando(/SELECT \* FROM fin\.ct_/, () => [linha]);
	falso.quando(/LEFT JOIN pri\.moedas M/, () => [moedaTitulo]);
	falso.quando(/FROM pri\.indice_moeda/, [{ valor: '5.50', data: '2026-12-22 09:00' }]);
});
const alterou = () => falso.gravados(/UPDATE fin\.ct_(receb|pagar) SET VALOR = :valor, indice_moeda/);

describe('regras da cotação', () => {
	test('lê o número da tela e refaz o valor', () => {
		expect([moeda.lerNumero('5,4217'), moeda.lerNumero('1.234,56'), moeda.lerNumero('5.42'), moeda.lerNumero('x'), moeda.lerNumero('-5')]).toEqual([5.4217, 1234.56, 5.42, NaN, NaN]);
		expect(moeda.calcular({ valor: 1000, convertido: 200 }, '5,5')).toEqual({ cotacao: 5.5, valor: 1100, diferenca: 100 });
		expect(moeda.calcular({ valor: 1000, convertido: 200 }, '4,9')).toMatchObject({ diferenca: -20 });
		for (const x of ['', '0', 'abc', '1000']) expect(moeda.calcular({ valor: 1, convertido: 1 }, x).erro).toMatch(/cotação/);
		expect(moeda.calcular({ valor: 1, convertido: 99999999 }, 5).erro).toMatch(/fora do permitido/);
	});
	test('a receber que diminui e a pagar que aumenta saem da conta', () => {
		expect([moeda.tipoLancamento('R', -1), moeda.tipoLancamento('R', 1), moeda.tipoLancamento('P', 1), moeda.tipoLancamento('P', -1)]).toEqual(['D', 'C', 'D', 'C']);
	});
});

describe.each([['receber', 'R', '102.32'], ['pagar', 'P', '143.08']])('atualização monetária a %s', (lado, tipo, codigo) => {
	const { previa, gravar } = c[lado];
	test('prévia pela última cotação cadastrada; ?cotacao= usa outra; não grava', async () => {
		const r = await chamar(previa);
		expect(r.corpo).toMatchObject({ impedimento: '', moeda: { cotacao_atual: { valor: 5.5 }, cotacao_titulo: 5 }, calculo: { valor: 1100, diferenca: 100 } });
		expect((await chamar(previa, { query: { cotacao: '5,1' } })).corpo.calculo.valor).toBe(1020);
		expect(falso.estado.gravacoes).toEqual([]);
	});
	test('sem a permissão: 403 com o código; título não visível: 404', async () => {
		helper.verificarPermissao.mockImplementation(async (x) => x !== codigo);
		for (const fn of [previa, gravar]) {
			const r = await chamar(fn, { body: { cotacao: 5.5 } });
			expect([r.statusCode, r.corpo.permissao]).toEqual([403, codigo]);
		}
		expect((await chamar(previa, { supervisor: 'S' })).statusCode).toBe(200);
		helper.verificarPermissao.mockImplementation(async () => true);
		linha = null;
		expect((await chamar(gravar, { body: { cotacao: 5.5 } })).statusCode).toBe(404);
		expect(alterou()).toEqual([]);
	});
	test('grava valor e cotação, com histórico, sem lançar na conta quando não marcado', async () => {
		const r = await chamar(gravar, { body: { cotacao: '5,5', valor_atual: 1000, conta: 4, plano: 8 } });
		expect(r.corpo).toMatchObject({ valor: 1100, cotacao: 5.5, diferenca: 100, lancamento: null });
		expect(alterou()[0].repl).toEqual({ valor: 1100, cotacao: 5.5, codigo: 10 });
		expect(conta.lancar).not.toHaveBeenCalled();
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ registroId: 10, acao: 'A', antes: { valor: 1000, cotacao: 5 }, depois: { valor: 1100, cotacao: 5.5 } });
	});
	test('com a diferença na conta: lançamento na mesma transação e com o sinal do lado', async () => {
		const r = await chamar(gravar, { body: { cotacao: '5,5', lancar: true, conta: 4, plano: 8 } });
		expect(r.corpo.lancamento).toEqual({ codigo: 900, conta: 4, tipo: tipo === 'R' ? 'C' : 'D' });
		expect(conta.lancar.mock.calls[0][0]).toMatchObject({ conta: 4, plano: 8, centro: 3, valor: 100 });
		expect(conta.lancar.mock.calls[0][1].transacao).toBe('T');
		conta.lancar.mockImplementationOnce(async () => { throw new b.ErroBaixa(422, 'Informe a conta.'); });
		expect(await chamar(gravar, { body: { cotacao: '5,5', lancar: true } })).toMatchObject({ statusCode: 422, corpo: { message: 'Informe a conta.' } });
	});
	test('valor mudou depois de abrir (409), mesma cotação, cotação inválida e diferença zero na conta (422)', async () => {
		expect((await chamar(gravar, { body: { cotacao: 5.5, valor_atual: 990 } })).statusCode).toBe(409);
		expect((await chamar(gravar, { body: { cotacao: 5 } })).statusCode).toBe(422);
		expect((await chamar(gravar, { body: { cotacao: 'x' } })).statusCode).toBe(422);
		moedaTitulo.cotacao = null;
		expect((await chamar(gravar, { body: { cotacao: 5, lancar: true, conta: 4, plano: 8 } })).statusCode).toBe(422);
		expect(alterou()).toEqual([]);
	});
	test('baixado, agrupado, de repasse, sem moeda e sem valor na moeda: 409', async () => {
		for (const [mudar, texto] of [[{ VALOR_PAGO: 10 }, /estorne/], [{ AGRUP_DESTINO: 7 }, /agrupado/], [{ REPASSE_FINANCEIRO_PROJETOS_ID: 2 }, /repasse/]]) {
			linha = { ...LINHA, ...mudar };
			expect(await chamar(gravar, { body: { cotacao: 5.5 } })).toMatchObject({ statusCode: 409, corpo: { message: expect.stringMatching(texto) } });
			expect((await chamar(previa)).corpo.impedimento).toMatch(texto);
		}
		linha = { ...LINHA };
		moedaTitulo.convertido = 0;
		expect((await chamar(gravar, { body: { cotacao: 5.5 } })).statusCode).toBe(409);
		moedaTitulo.moeda = null;
		expect((await chamar(previa)).statusCode).toBe(409);
		expect(alterou()).toEqual([]);
	});
});

test('a receber descontado, com boleto registrado ou em remessa: 409', async () => {
	linha = { ...LINHA, CONTA_DESCONTO: 8 };
	expect((await chamar(c.receber.gravar, { body: { cotacao: 5.5 } })).corpo.message).toMatch(/descontado/);
	linha = { ...LINHA, EM_REMESSA: 'S' };
	expect((await chamar(c.receber.gravar, { body: { cotacao: 5.5 } })).corpo.message).toMatch(/boleto registrado/);
	linha = { ...LINHA };
	boleto.situacao.mockImplementation(async () => new Map([[10, {}]]));
	expect((await chamar(c.receber.gravar, { body: { cotacao: 5.5 } })).statusCode).toBe(409);
	expect(alterou()).toEqual([]);
});

test('a pagar em remessa do banco: 409; acima do teto de gastos: 403, só quando aumenta', async () => {
	teto.conferir.mockImplementation(async () => ['Centro 3']);
	expect((await chamar(c.pagar.gravar, { body: { cotacao: 4.9 } })).statusCode).toBe(200);
	expect(await chamar(c.pagar.gravar, { body: { cotacao: 5.5 } })).toMatchObject({ statusCode: 403, corpo: { teto_gastos: true } });
	falso.quando(/FROM fin\.pagamento_titulo/, [{ c: 10 }]);
	expect((await chamar(c.pagar.gravar, { body: { cotacao: 4.9 } })).corpo.message).toMatch(/remessa/);
	expect(alterou()).toHaveLength(1);
});

describe('juros e índice', () => {
	beforeEach(() => {
		falso.quando(/FROM fin\.ct_receb WHERE CODIGO = :codigo/, () => [{ codigo: 10, valor: 1000, valor_pago: 0, data_pagamento: '0000-00-00', desconto: 5, juros: 0, multa: 0, acrescimo: 0, tipo_recebimento: 1, vencimento: '2026-11-20', agrup_destino: 0 }]);
		falso.quando(/SELECT \* FROM fin\.ct_/, () => [linha]);
		falso.quando(/FROM fin\.tip_rece WHERE CODIGO IN/, [{ codigo: 1, nome: 'Boleto', juros: 0.1, multa: 2, carencia: 0, tipo_juros: 'S', uteis: 'N' }]);
	});
	test('juros na data: atraso, juros, multa e total; data inválida 422; recebido 409; nada gravado', async () => {
		const r = await chamar(c.juros, { query: { data: '2026-11-30' } });
		expect(r.corpo).toMatchObject({ dias_atraso: 10, juros: 10, multa: 20, total: 1025, correcao: null, regra: { juros_dia: 0.1, multa: 2 } });
		expect((await chamar(c.juros, { query: { data: '2026-02-31' } })).statusCode).toBe(422);
		linha = { ...LINHA, VALOR_PAGO: 1 };
		expect((await chamar(c.juros)).statusCode).toBe(409);
		expect(falso.estado.gravacoes).toEqual([]);
	});
	test('simulação: 102.29, parâmetro ligado e título com índice', async () => {
		helper.verificarPermissao.mockImplementation(async (x) => x !== '102.29');
		expect((await chamar(c.simularIndice)).corpo.permissao).toBe('102.29');
		helper.verificarPermissao.mockImplementation(async () => true);
		expect((await chamar(c.simularIndice)).corpo.message).toMatch(/desligada/);
		falso.quando(/ATUALIZAR_TITULOS_INDICE_FINAN/, [{ v: 'S' }]);
		expect((await chamar(c.simularIndice)).corpo.message).toMatch(/não tem índice/);
		falso.quando(/JOIN fin\.indice_financeiro I/, [{ codigo: 10, indice: 3, nome: 'IGP-M', forma: 'SIMPLES', valor: 1000, vencimento: '2026-10-20' }]);
		falso.quando(/FROM fin\.item_indice_financeiro/, [{ indice: 3, mes: '2026-11-01', percentual: 1 }]);
		expect((await chamar(c.simularIndice)).corpo).toMatchObject({ indice: 'IGP-M', forma: 'Simples', original: 1000, corrigido: 1010, diferenca: 10, ultimo_mes: '2026-11-01' });
	});
	test('ver o gravado: 102.30, só recebido, e sem cálculo devolve null', async () => {
		helper.verificarPermissao.mockImplementation(async (x) => x !== '102.30');
		expect((await chamar(c.verIndice)).corpo.permissao).toBe('102.30');
		helper.verificarPermissao.mockImplementation(async () => true);
		expect((await chamar(c.verIndice)).statusCode).toBe(409);
		linha = { ...LINHA, VALOR_PAGO: 1000, DATA_PGTO: '2026-12-01' };
		expect((await chamar(c.verIndice)).corpo).toMatchObject({ titulo: { valor_pago: 1000 }, calculo: null });
	});
});

describe('demonstrativo da atualização', () => {
	const indice = require('../../services/financeiro/indice_titulo');
	const juros = require('../../services/financeiro/baixa/juros');
	const titulo = require('../../services/financeiro/baixa/titulo');
	const MESES = [{ mes: '11/2026', percentual: 1 }];
	afterEach(() => jest.restoreAllMocks());
	const preparar = () => {
		jest.spyOn(indice, 'ligado').mockResolvedValue(true);
		jest.spyOn(indice, 'doTitulos').mockResolvedValue(new Map([[10, { nome: 'IGPM', forma: 'SIMPLES' }]]));
	};
	test('em aberto: do original ao total, com honorários e desconto', async () => {
		preparar();
		Object.assign(linha, { VALOR_HONORARIO_CONTRATADO: 50, DESCONTO: 5, ACRESCIMO: 0 });
		jest.spyOn(indice, 'calcular').mockReturnValue({ original: 1000, corrigido: 1010, meses: MESES });
		jest.spyOn(indice, 'corrigir').mockResolvedValue(undefined);
		jest.spyOn(titulo, 'ler').mockResolvedValue({ tipo_recebimento: 2 });
		jest.spyOn(juros, 'regras').mockResolvedValue(new Map([[2, { juros: 0.03, multa: 2 }]]));
		jest.spyOn(juros, 'sugestao').mockReturnValue({ juros: 9.7, multa: 20.2, dias_atraso: 32 });
		const r = await chamar(c.demonstrativo);
		expect(r.statusCode).toBe(200);
		expect(r.corpo).toMatchObject({ recebido: false, indice: 'IGPM', dias_atraso: 32, total: 1084.9, valores: { original: 1000, correcao: 10, corrigido: 1010, honorarios: 50 } });
		expect(helper.verificarPermissao).toHaveBeenCalledWith('102.29', 5);
	});
	test('recebido: usa o que foi gravado na baixa (102.30)', async () => {
		preparar();
		Object.assign(linha, { VALOR_PAGO: 1040, DATA_PGTO: '2026-12-10', JUROS: 10, VALOR_MULTA: 20 });
		jest.spyOn(indice, 'gravado').mockResolvedValue({ original: 1000, corrigido: 1010, meses: MESES, forma: 'SIMPLES' });
		const r = await chamar(c.demonstrativo);
		expect(r.corpo).toMatchObject({ recebido: true, data: '2026-12-10', total: 1040, valor_pago: 1040, juros_dia: null });
		expect(helper.verificarPermissao).toHaveBeenCalledWith('102.30', 5);
	});
	test('índice desligado ou título sem índice: 409', async () => {
		jest.spyOn(indice, 'ligado').mockResolvedValue(false);
		jest.spyOn(indice, 'doTitulos').mockResolvedValue(new Map());
		expect((await chamar(c.demonstrativo)).statusCode).toBe(409);
		indice.ligado.mockResolvedValue(true);
		expect(await chamar(c.demonstrativo)).toMatchObject({ statusCode: 409, corpo: { message: expect.stringMatching(/não tem índice/) } });
	});
});
