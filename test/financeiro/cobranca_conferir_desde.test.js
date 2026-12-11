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

jest.mock('../../services/financeiro/cobranca_bancaria/comum', () => {
	const real = jest.requireActual('../../services/financeiro/cobranca_bancaria/comum');
	return { ...real, b: { ...real.b, consultar: jest.fn(async () => []) }, T: { ...real.T, receber: () => 'fin.ct_receb' } };
});

const convenios = require('../../services/financeiro/cobranca_bancaria/convenio');
const eventos = require('../../services/financeiro/cobranca_bancaria/eventos');
const cresol = require('../../services/financeiro/cobranca_bancaria/bancos/cresol');
const { b } = require('../../services/financeiro/cobranca_bancaria/comum');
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

describe('conferência por título (Cresol)', () => {
	beforeEach(() => jest.clearAllMocks());

	// Caso da estefani: boleto 464 registrado em 14/10, vencido em 07/12 e pago; a listagem por dt_processamento não o trazia
	const abertos = [
		{ titulo: 39035, bloqueto: '0900000000464-5', id_banco: '44510001', vencimento: '2026-12-07' },
		{ titulo: 39036, bloqueto: '0900000000465-3', id_banco: '44510002', vencimento: '2026-12-20' },
	];
	const respostas = {
		44510001: { id: '44510001', nossoNumero: '00000000464', status: 'LIQUIDADO', valorNominal: 100, ocorrencias: [{ tipo: 'C', dtOcorrencia: '2026-12-05', dtCredito: '2026-12-08', valor: 100 }, { tipo: 'D', valor: 0.6 }] },
		44510002: { id: '44510002', nossoNumero: '00000000465', status: 'EM_ABERTO', valorNominal: 100, ocorrencias: [] },
	};
	function apiPorId({ falha = null } = {}) {
		const api = {
			listarMovimentos: jest.fn(async () => []),
			consultar: jest.fn(async (nn, { idBanco }) => {
				if (falha && falha[idBanco]) throw falha[idBanco];
				return respostas[idBanco] || null;
			}),
		};
		convenios.cliente.mockResolvedValue({ api, perfil: cresol });
		b.consultar.mockResolvedValue(abertos);
		return api;
	}

	test('a Cresol consulta por título', () => expect(cresol.capacidades.conferenciaPorTitulo).toBe(true));

	test('consulta cada boleto em aberto pelo id e grava a liquidação', async () => {
		const api = apiPorId();
		const r = await conferencia.conferir({ id: 3, tipo: 36, conferido_ate: somarDias(hoje(), -1) });
		expect(api.listarMovimentos).not.toHaveBeenCalled();
		expect(api.consultar).toHaveBeenCalledTimes(2);
		expect(api.consultar).toHaveBeenCalledWith(464, { idBanco: '44510001' });
		expect(eventos.gravar).toHaveBeenCalledTimes(1);
		expect(eventos.gravar.mock.calls[0][1]).toMatchObject({ tipo: 'LIQUIDACAO', nossoNumero: 464, valorPago: 100, dataOcorrencia: '2026-12-05', tarifa: 0.6 });
		expect(r).toMatchObject({ consultados: 2, eventos: 1, completo: true });
		expect(convenios.anotar).toHaveBeenCalledWith(3, expect.objectContaining({ ULTIMA_MENSAGEM: expect.stringContaining('2 boleto(s) consultado(s)') }));
	});

	test('de hora em hora só os que vencem logo; a completa consulta todos', async () => {
		apiPorId();
		await conferencia.conferir({ id: 3, tipo: 36 });
		expect(b.consultar.mock.calls[0][0]).toMatch(/VENCIMENTO <= :limite/);
		expect(b.consultar.mock.calls[0][1]).toMatchObject({ tipo: 36, limite: somarDias(hoje(), conferencia.VENCIMENTO_ATE_DIAS) });
		b.consultar.mockClear();
		await conferencia.conferir({ id: 3, tipo: 36 }, { completa: true });
		expect(b.consultar.mock.calls[0][0]).not.toMatch(/:limite/);
	});

	test('só títulos em aberto, com boleto e id no banco, sem baixados no banco nem agrupados', async () => {
		apiPorId();
		await conferencia.conferir({ id: 3, tipo: 36 });
		const sql = b.consultar.mock.calls[0][0];
		expect(sql).toMatch(/IFNULL\(R\.VALOR_PAGO, 0\) = 0/);
		expect(sql).toMatch(/BAIXADO_API/);
		expect(sql).toMatch(/AGRUP_DESTINO/);
		expect(sql).toMatch(/R\.CRESOL_ID/);
		expect(sql).toMatch(/R\.BOLETO_API_ID/);
	});

	test('banco fora do ar: para, não avança o conferido até e tenta na próxima', async () => {
		const erro = Object.assign(new Error('Cresol fora do ar'), { transitorio: true });
		const api = apiPorId({ falha: { 44510001: erro } });
		const conferidoAte = somarDias(hoje(), -3);
		const r = await conferencia.conferir({ id: 3, tipo: 36, conferido_ate: conferidoAte });
		expect(api.consultar).toHaveBeenCalledTimes(1);
		expect(r.completo).toBe(false);
		expect(convenios.anotar).toHaveBeenCalledWith(3, expect.objectContaining({ CONFERIDO_ATE: conferidoAte }));
	});

	test('erro de um boleto não impede os demais', async () => {
		const api = apiPorId({ falha: { 44510002: Object.assign(new Error('400'), { transitorio: false }) } });
		const r = await conferencia.conferir({ id: 3, tipo: 36 });
		expect(api.consultar).toHaveBeenCalledTimes(2);
		expect(r).toMatchObject({ erros: 1, eventos: 1, completo: true });
	});

	test('mesmo id em dois títulos é consultado uma vez', async () => {
		const api = apiPorId();
		b.consultar.mockResolvedValue([abertos[0], { ...abertos[0], titulo: 50000 }]);
		await conferencia.conferir({ id: 3, tipo: 36 });
		expect(api.consultar).toHaveBeenCalledTimes(1);
	});
});
