/*
 * Parâmetros de comissão no catálogo (utils/parametros_catalogo.js, assunto Comissões) e a validação ao gravar
 * (controllers/parametro/parametros_sistema.js): opções da liberação conforme "Comissão gerada por" (por faturamento o
 * "Manual" é gravado como ACC, como no desktop), combinações que o desktop não grava (422) e os dois níveis
 * (sistema e empresa). Sem banco.
 * Rodar: npx jest test/vendas/comissao_parametros.test.js
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({
	sistema: jest.fn(async () => ({ TIPO_PGTO_COMIS: 'F', LIBER_COMIS: 'AP', PERIODO_COMISSAO_FAIXA_VALORES: 'DATA_LANCAMENTO' })),
	colunasExistentes: jest.fn(async (t, lista) => lista), empresaDoLogin: jest.fn(async () => null),
}));
jest.mock('../../utils/parametros_web', () => ({ ehWeb: () => false, ler: jest.fn(async () => ({})), existe: jest.fn(async () => true), gravar: jest.fn() }));

const { ASSUNTOS, todos, problemasDeComissao } = require('../../utils/parametros_catalogo');
const principal = require('../../databases/sq_principal');
const parametrosSistema = require('../../controllers/parametro/parametros_sistema');

function pedir(fn, req) {
	return new Promise((resolve) => {
		const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(corpo) { resolve({ status: this.statusCode, corpo }); return this; } };
		fn({ userId: 1, supervisor: 'S', headers: {}, body: {}, params: {}, ...req }, res);
	});
}

describe('catálogo, assunto Comissões', () => {
	const c = ASSUNTOS.comissoes;
	test('12 parâmetros do sistema e 2 da empresa; DIAS_VISTA e COMPART_COMIS_PED ficam de fora', () => {
		expect(Object.keys(c.sistema)).toEqual(['TIPO_PGTO_COMIS', 'LIBER_COMIS', 'LIBERAR_COMIS_REPASSE', 'BASE_COMIS', 'COMISSAO_VALOR_BRUTO_ITEM', 'COMIS_ORC',
			'BASE_COMPART', 'BASE_PEDIDO_COMPART', 'COMISSAO_PEDIDO_FATURAMENTO', 'LIMIT_COMIS', 'COMISSAO_POR_FAIXA_DE_VALOR', 'PERIODO_COMISSAO_FAIXA_VALORES']);
		expect(Object.keys(c.empresa)).toEqual(['COBRANCA_FRETE', 'REC_PADRAO']);
		expect(todos('sistema').DIAS_VISTA).toBeUndefined();
		expect(todos('sistema').COMPART_COMIS_PED).toBeUndefined();
	});
	test('liberação: por faturamento tem 4 opções e o "Manual" é o ACC; por parcela, as 5', () => {
		const lib = todos('sistema').LIBER_COMIS;
		expect(lib.opcoesPor.campo).toBe('TIPO_PGTO_COMIS');
		expect(Object.keys(lib.opcoesPor.valores.F)).toEqual(['AF', 'AP', 'AC', 'ACC']);
		expect(lib.opcoesPor.valores.F.ACC).toMatch(/Manual/);
		expect(Object.keys(lib.opcoesPor.valores.P)).toEqual(['AF', 'AP', 'AC', 'ACC', 'M']);
		// A gravação aceita todos os códigos; a combinação é conferida à parte
		expect(Object.keys(lib.opcoes)).toEqual(['AF', 'AP', 'AC', 'ACC', 'M']);
	});
	test('mês da faixa: pagamento e vencimento só por parcela', () => {
		const p = todos('sistema').PERIODO_COMISSAO_FAIXA_VALORES;
		expect(Object.keys(p.opcoesPor.valores.F)).toEqual(['DATA_LANCAMENTO', 'DATA_LIBERACAO']);
	});
	test('parâmetros de cálculo explicam que valem no cálculo do SAX desktop', () => {
		for (const k of ['BASE_COMIS', 'BASE_COMPART', 'COMIS_ORC', 'COMISSAO_POR_FAIXA_DE_VALOR']) expect(c.sistema[k].ajuda).toMatch(/SAX desktop/);
		expect(c.empresa.REC_PADRAO.ajuda).toMatch(/Gerenciador de comissões/);
	});
});

describe('combinações que o desktop não grava (422)', () => {
	test('por faturamento + "M" e por faturamento + mês pelo pagamento/vencimento', () => {
		expect(problemasDeComissao({ TIPO_PGTO_COMIS: 'F', LIBER_COMIS: 'M' })).toHaveLength(1);
		expect(problemasDeComissao({ TIPO_PGTO_COMIS: 'F', LIBER_COMIS: 'ACC', PERIODO_COMISSAO_FAIXA_VALORES: 'DATA_PAGAMENTO' })).toHaveLength(1);
	});
	test('combinações válidas não reclamam', () => {
		expect(problemasDeComissao({ TIPO_PGTO_COMIS: 'F', LIBER_COMIS: 'ACC', PERIODO_COMISSAO_FAIXA_VALORES: 'DATA_LIBERACAO' })).toEqual([]);
		expect(problemasDeComissao({ TIPO_PGTO_COMIS: 'P', LIBER_COMIS: 'M', PERIODO_COMISSAO_FAIXA_VALORES: 'DATA_VENCIMENTO' })).toEqual([]);
	});
});

describe('Parâmetros do sistema > gravar', () => {
	beforeEach(() => jest.clearAllMocks());
	test('"M" com a comissão por faturamento gravada: 422 e nada gravado', async () => {
		const r = await pedir(parametrosSistema.gravarSistema, { body: { LIBER_COMIS: 'M' } });
		expect(r.status).toBe(422);
		expect(r.corpo.erros.join()).toMatch(/ACC/);
		expect(principal.query.mock.calls.some(([sql]) => /UPDATE parametros/.test(sql))).toBe(false);
	});
	test('trocar para por parcela junto com "M": aceito', async () => {
		const r = await pedir(parametrosSistema.gravarSistema, { body: { TIPO_PGTO_COMIS: 'P', LIBER_COMIS: 'M' } });
		expect(r.status).toBe(200);
		expect(principal.query.mock.calls.some(([sql]) => /UPDATE parametros SET TIPO_PGTO_COMIS = :TIPO_PGTO_COMIS, LIBER_COMIS = :LIBER_COMIS/.test(sql))).toBe(true);
	});
});
