/**
 * Exclusão de título a receber com boleto registrado no banco (chamado 52462, estefani): boleto Cresol registrado pelo
 * SAX desktop continuava "Em Aberto" no banco depois da exclusão no SAX Web. Agora a baixa é pedida ao banco antes.
 * Rodar: npx jest test/financeiro/cobranca_exclusao_boleto.test.js
 */
jest.mock('../../services/financeiro/cobranca_bancaria/convenio', () => ({
	ativoDoTipo: jest.fn(), ler: jest.fn(async (tipo) => ({ tipo })), cliente: jest.fn(),
}));
jest.mock('../../services/financeiro/cobranca_bancaria/registro', () => ({
	NO_BANCO: "('ENVIADO','REGISTRADO')", baixarAgora: jest.fn(), sincronizar: jest.fn(async () => ({})), agendarProcessamento: jest.fn(),
}));
jest.mock('../../services/financeiro/cobranca_bancaria/comum', () => {
	const real = jest.requireActual('../../services/financeiro/cobranca_bancaria/comum');
	return {
		...real,
		b: { ...real.b, consultar: jest.fn(), executar: jest.fn(async () => 1) },
		T: { ...real.T, receber: () => 'fin.ct_receb', titulo: () => 'fin.cobranca_titulo' },
	};
});

const convenios = require('../../services/financeiro/cobranca_bancaria/convenio');
const registro = require('../../services/financeiro/cobranca_bancaria/registro');
const { b } = require('../../services/financeiro/cobranca_bancaria/comum');
const exclusao = require('../../services/financeiro/cobranca_bancaria/exclusao');

const CRESOL = { id: 1, tipo: 8, banco: '133', canal: 'API', ativo: true };

/** Respostas do banco de dados na ordem das consultas: títulos registrados, boletos do motor, id do banco... */
function banco(titulos, { motor = [], idBanco = {} } = {}) {
	b.consultar.mockImplementation(async (sql, p) => {
		if (/FROM fin\.ct_receb R WHERE R\.CODIGO IN/.test(sql)) return titulos;
		if (/cobranca_titulo/.test(sql)) return motor.map((c) => ({ c }));
		if (/CRESOL_ID/.test(sql)) return [{ id: idBanco[p.c] || null }];
		return [];
	});
}

beforeEach(() => jest.clearAllMocks());

describe('analisar', () => {
	test('sem boleto registrado: nada a fazer', async () => {
		banco([]);
		const r = await exclusao.analisar([10, 11]);
		expect(r).toEqual({ registrados: [], motor: [], baixar: [], impedem: [] });
	});

	test('boleto Cresol do desktop com convênio ativo: baixa pela API com o CRESOL_ID', async () => {
		banco([{ codigo: 10, documento: 'PRO.0015349-1', tipo: 8, bloqueto: '123', boleto_api_id: null }], { idBanco: { 10: 'abc-1' } });
		convenios.ativoDoTipo.mockResolvedValue(CRESOL);
		const r = await exclusao.analisar([10]);
		expect(r.impedem).toEqual([]);
		expect(r.baixar).toHaveLength(1);
		expect(r.baixar[0]).toMatchObject({ codigo: 10, idBanco: 'abc-1' });
	});

	test('boleto do motor do SAX Web: fica para a varredura', async () => {
		banco([{ codigo: 10, documento: 'X', tipo: 8, bloqueto: '123' }], { motor: [10] });
		const r = await exclusao.analisar([10]);
		expect(r.motor.map((x) => x.codigo)).toEqual([10]);
		expect(r.baixar).toEqual([]);
		expect(convenios.ativoDoTipo).not.toHaveBeenCalled();
	});

	test('impede: tipo sem cobrança pelo SAX Web, remessa por arquivo e Cresol sem o id do banco', async () => {
		banco([
			{ codigo: 1, documento: 'A', tipo: 5, bloqueto: '1' },
			{ codigo: 2, documento: 'B', tipo: 36, bloqueto: '2' },
			{ codigo: 3, documento: 'C', tipo: 8, bloqueto: '3' },
		]);
		convenios.ativoDoTipo.mockImplementation(async (tipo) => (tipo === 5 ? null : tipo === 36 ? { ...CRESOL, tipo: 36, canal: 'CNAB240' } : CRESOL));
		const r = await exclusao.analisar([1, 2, 3]);
		expect(r.baixar).toEqual([]);
		expect(r.impedem.map((x) => x.codigo)).toEqual([1, 2, 3]);
		expect(r.impedem[0].motivo).toMatch(/sem a cobrança pelo SAX Web/);
		expect(r.impedem[1].motivo).toMatch(/arquivo de remessa/);
		expect(r.impedem[2].motivo).toMatch(/sem a identificação do banco/);
	});
});

describe('baixarNoBanco', () => {
	test('pede a baixa e marca BAIXADO_API; falha do banco volta na lista', async () => {
		const api = { baixar: jest.fn(async (nn, { idBanco }) => { if (idBanco === 'ruim') throw new Error('Título já liquidado'); }) };
		convenios.cliente.mockResolvedValue({ api, perfil: { lerNossoNumero: (t) => Number(t) } });
		const r = await exclusao.baixarNoBanco([
			{ codigo: 10, documento: 'A', bloqueto: '123', idBanco: 'abc', convenio: CRESOL },
			{ codigo: 11, documento: 'B', bloqueto: '124', idBanco: 'ruim', convenio: CRESOL },
		]);
		expect(api.baixar).toHaveBeenCalledWith(123, { idBanco: 'abc' });
		expect(r.baixados).toEqual([10]);
		expect(r.falhas).toEqual([{ codigo: 11, documento: 'B', motivo: 'Título já liquidado' }]);
		expect(b.executar).toHaveBeenCalledTimes(1);
		expect(b.executar.mock.calls[0][0]).toMatch(/BAIXADO_API = 'S'/);
		expect(convenios.cliente).toHaveBeenCalledTimes(1); // um cliente por convênio
	});
});

describe('baixarMotorNoBanco', () => {
	test('separa baixados, recusados pelo banco e cobrança por arquivo de remessa', async () => {
		registro.baixarAgora.mockImplementation(async (c) => {
			if (c === 2) throw Object.assign(new Error('Título liquidado'), { transitorio: false });
			return c === 3 ? { remessa: true } : { baixado: true };
		});
		const r = await exclusao.baixarMotorNoBanco([{ codigo: 1 }, { codigo: 2, documento: 'B' }, { codigo: 3 }, { codigo: 4 }], 7);
		expect(registro.baixarAgora).toHaveBeenCalledWith(1, 7);
		expect(r.baixados).toEqual([1, 4]);
		expect(r.falhas).toEqual([{ codigo: 2, documento: 'B', motivo: 'Título liquidado' }]);
		expect(r.remessa).toEqual([{ codigo: 3 }]);
	});

	test('banco fora do ar: para no primeiro título', async () => {
		registro.baixarAgora.mockRejectedValue(Object.assign(new Error('Banco indisponível'), { transitorio: true }));
		const r = await exclusao.baixarMotorNoBanco([{ codigo: 1 }, { codigo: 2 }], 7);
		expect(registro.baixarAgora).toHaveBeenCalledTimes(1);
		expect(r.falhas).toHaveLength(1);
	});
});

describe('baixarDoMotor', () => {
	test('roda a varredura do convênio e agenda a fila', async () => {
		convenios.ativoDoTipo.mockResolvedValue(CRESOL);
		await exclusao.baixarDoMotor([{ codigo: 1, tipo: 8 }, { codigo: 2, tipo: 8 }]);
		expect(registro.sincronizar).toHaveBeenCalledTimes(1);
		expect(registro.agendarProcessamento).toHaveBeenCalled();
	});
});
