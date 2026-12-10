/**
 * Conferência da cobrança registrada: "conferir a partir de" e primeira conferência olhando 30 dias para trás.
 * Caso real (estefani, 10/12/2026): a primeira conferência olhava só 2 dias e, depois dela, CONFERIDO_ATE só avança;
 * um boleto pago antes desse período nunca era baixado.
 */
jest.mock('../../services/financeiro/cobranca_bancaria/convenio', () => ({ cliente: jest.fn(), anotar: jest.fn(async () => {}) }));
jest.mock('../../services/financeiro/cobranca_bancaria/eventos', () => ({
	gravar: jest.fn(async () => true),
	processar: jest.fn(async () => ({ baixados: 0, ignorados: 0, erros: 0 })),
}));

const convenios = require('../../services/financeiro/cobranca_bancaria/convenio');
const conferencia = require('../../services/financeiro/cobranca_bancaria/conferencia');
const { hoje, somarDias } = require('../../services/financeiro/cobranca_bancaria/comum');

function apiCresol() {
	const api = { listarMovimentos: jest.fn(async () => []) };
	convenios.cliente.mockResolvedValue({ api, perfil: { traduzirMovimento: () => null } });
	return api;
}

describe('validarDesde', () => {
	const ate = '2026-12-10';
	test('sem data devolve vazio', () => expect(conferencia.validarDesde('', ate)).toBe(''));
	test('aceita até 31 dias para trás', () => expect(conferencia.validarDesde('2026-11-09', ate)).toBe('2026-11-09'));
	test('recusa mais de 31 dias', () => expect(() => conferencia.validarDesde('2026-11-08', ate)).toThrow(/31 dias/));
	test('recusa data futura', () => expect(() => conferencia.validarDesde('2026-12-11', ate)).toThrow(/futura/));
	test('recusa data inválida', () => expect(() => conferencia.validarDesde('10/12/2026', ate)).toThrow(/data válida/));
	test('erro é 422', () => {
		try { conferencia.validarDesde('xx', ate); } catch (e) { expect(e.status).toBe(422); }
	});
});

describe('inicioConferencia', () => {
	const ate = '2026-12-10';
	test('primeira conferência olha 30 dias para trás', () => {
		expect(conferencia.inicioConferencia({}, ate)).toBe('2026-11-10');
	});
	test('segue de onde parou', () => {
		expect(conferencia.inicioConferencia({ conferido_ate: '2026-12-09' }, ate)).toBe('2026-12-09');
	});
	test('"registrar a partir de" vale na primeira conferência', () => {
		expect(conferencia.inicioConferencia({ registrar_a_partir_de: '2026-12-01' }, ate)).toBe('2026-12-01');
	});
	test('data pedida na tela passa por cima do conferido até', () => {
		expect(conferencia.inicioConferencia({ conferido_ate: '2026-12-09' }, ate, '2026-11-15')).toBe('2026-11-15');
	});
});

describe('conferir', () => {
	beforeEach(() => jest.clearAllMocks());

	test('com "conferir a partir de", a Cresol é consultada desde a data pedida', async () => {
		const api = apiCresol();
		const desde = somarDias(hoje(), -20);
		const r = await conferencia.conferir({ id: 3, conferido_ate: somarDias(hoje(), -1) }, { desde });
		expect(api.listarMovimentos).toHaveBeenCalledWith(desde, hoje());
		expect(r.desde).toBe(desde);
	});

	test('sem data pedida segue do conferido até', async () => {
		const api = apiCresol();
		await conferencia.conferir({ id: 3, conferido_ate: somarDias(hoje(), -1) });
		expect(api.listarMovimentos).toHaveBeenCalledWith(somarDias(hoje(), -1), hoje());
	});

	test('primeira conferência consulta os últimos 30 dias', async () => {
		const api = apiCresol();
		await conferencia.conferir({ id: 3 });
		expect(api.listarMovimentos).toHaveBeenCalledWith(somarDias(hoje(), -30), hoje());
	});

	test('conferir de novo um período antigo não faz o conferido até voltar', async () => {
		apiCresol();
		const conferidoAte = somarDias(hoje(), -1);
		await conferencia.conferir({ id: 3, conferido_ate: conferidoAte }, { desde: somarDias(hoje(), -20) });
		expect(convenios.anotar).toHaveBeenCalledWith(3, expect.objectContaining({ CONFERIDO_ATE: conferidoAte }));
	});

	test('data além de 31 dias é recusada antes de chamar o banco', async () => {
		const api = apiCresol();
		await expect(conferencia.conferir({ id: 3 }, { desde: somarDias(hoje(), -40) })).rejects.toMatchObject({ status: 422 });
		expect(api.listarMovimentos).not.toHaveBeenCalled();
	});
});
