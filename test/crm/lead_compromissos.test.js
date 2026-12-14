/*
 * CRM e BI > Leads, etapa 5 (controllers/crm/lead_compromissos.js e o bloco do relatório), sem banco: compromissos da
 * Agenda ligados ao lead (GET /crm_lead/:id/compromissos, 191.01 + lead visível; 403 e 404), só a linha principal do
 * grupo (os envolvidos são cópias), próximos e anteriores, deVarios para a prévia e o relatório, e a 191.06 no
 * POST /agenda quando o compromisso vem do lead (origem=lead).
 * Rodar: npx jest test/crm/lead_compromissos.test.js
 */

let mockRotas = [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		const r = mockRotas.find(([padrao]) => padrao.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](opcoes.replacements || {}, sql) : r[1];
	}),
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarPermissao: jest.fn(async () => true) }));
let mockNegadas = [];
jest.mock('../../controllers/crm/lead_regras', () => ({
	semPermissao: jest.fn(async (req, res, funcao) => {
		if (!mockNegadas.includes(funcao)) return false;
		res.status(403).json({ message: `Sem a permissão 191.${funcao}` });
		return true;
	}),
	condicaoVisibilidade: jest.fn(async () => ' AND l.LIG_ID_VENDEDOR = 3'),
}));

// POST /agenda: a tela (578) liberada; o serviço da Agenda simulado
jest.mock('../../controllers/vendas/rota_tela', () => ({
	criarTela: () => ({ rota: (contexto, opcoes, executar) => (req, res) => executar(req, res, { codigo: 3, pode: { novo: true, outros: true } }) }),
}));
const mockIncluir = jest.fn(async () => ({ id: 55, dados: { responsavel: 3, envolvidos: [] } }));
jest.mock('../../services/vendas/agenda', () => ({
	tabelas: { PERMISSOES: {}, NOMES_PERMISSOES: {} },
	gravacao: { incluir: (...a) => mockIncluir(...a) },
	consulta: { detalhe: jest.fn(async () => ({ id: 55, assunto: 'Visita', envolvidos: [] })) },
	google: { servico: { sincronizarDepois: jest.fn() }, seguranca: {} },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const agenda = require('../../controllers/vendas/agenda');
const compromissos = require('../../controllers/crm/lead_compromissos');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, params = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params, body: {}, headers: {} }, res);
	return res;
};
const sqls = () => principal.query.mock.calls.map(([s]) => s);

const COMPROMISSO = (id, lead, inicio) => ({
	id, lead, assunto: `Visita ${id}`, local: 'Escritório', inicio, fim: inicio, responsavel: 4, responsavel_nome: 'Paula',
});

beforeEach(() => {
	jest.clearAllMocks();
	mockNegadas = [];
	mockRotas = [];
});

describe('GET /crm_lead/:id/compromissos', () => {
	test('sem a 191.01: 403 e nada é consultado', async () => {
		mockNegadas = ['01'];
		const res = await pedir(compromissos.compromissos, { id: '7' });
		expect(res.statusCode).toBe(403);
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('lead não visível para o usuário (ou inexistente): 404', async () => {
		const res = await pedir(compromissos.compromissos, { id: '7' });
		expect(res.statusCode).toBe(404);
		expect(sqls()[0]).toContain('AND l.LIG_ID_VENDEDOR = 3');
	});

	test('próximos e anteriores, só a linha principal do grupo, com a quantidade de anteriores', async () => {
		mockRotas = [
			[/crm_lead l WHERE l\.ID_LEAD = :id/, [{ codigo: 7 }]],
			[/>= NOW\(\)\s+ORDER BY a\.inicio_compromisso, a\.ID_AGENDA LIMIT 100/, [COMPROMISSO(31, 7, '2026-12-20T09:00')]],
			[/< NOW\(\)\s+ORDER BY a\.inicio_compromisso DESC/, [COMPROMISSO(20, 7, '2026-11-02T14:00')]],
			[/SUM\(GREATEST/, [{ anteriores: '12' }]],
		];
		const res = await pedir(compromissos.compromissos, { id: '7' });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.proximos).toEqual([{ id: 31, lead: 7, assunto: 'Visita 31', local: 'Escritório', inicio: '2026-12-20T09:00', fim: '2026-12-20T09:00', responsavel: 4, responsavel_nome: 'Paula' }]);
		expect(res.corpo.anteriores.map((c) => c.id)).toEqual([20]);
		expect(res.corpo.total_anteriores).toBe(12);
		// Os envolvidos (cópias com LIG_ID_AGENDA = pai) não aparecem de novo
		sqls().filter((s) => /agenda a/.test(s)).forEach((s) => expect(s).toContain(compromissos.PRINCIPAL));
	});
});

describe('deVarios (prévia e relatório)', () => {
	test('agrupa por lead, respeita o limite por lead e pede só os futuros quando pedido', async () => {
		mockRotas = [[/agenda a/, [COMPROMISSO(1, 7, '2026-12-20T09:00'), COMPROMISSO(2, 7, '2026-12-21T09:00'), COMPROMISSO(3, 8, '2026-12-22T09:00')]]];
		const r = await compromissos.deVarios([7, 8, 7, 0], { futuros: true, limitePorLead: 1 });
		expect(Object.keys(r)).toEqual(['7', '8']);
		expect(r[7].map((c) => c.id)).toEqual([1]);
		const [sql, opcoes] = principal.query.mock.calls[0];
		expect(sql).toContain('>= NOW()');
		expect(opcoes.replacements.lista).toEqual([7, 8]);
	});

	test('sem leads não consulta', async () => {
		expect(await compromissos.deVarios([])).toEqual({});
		expect(principal.query).not.toHaveBeenCalled();
	});
});

describe('POST /agenda vindo do lead (191.06 Criar Compromissos)', () => {
	const gravar = async (body) => { const res = resposta(); await agenda.novo({ userId: 3, body, params: {}, query: {} }, res); return res; };

	test('origem=lead sem a 191.06: 403 e nada é gravado', async () => {
		mockNegadas = ['06'];
		const res = await gravar({ origem: 'lead', lead: 7, assunto: 'Visita' });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('191.06');
		expect(mockIncluir).not.toHaveBeenCalled();
	});

	test('com a 191.06 grava; sem origem=lead a 191.06 não é conferida (a Agenda continua com a 578)', async () => {
		let res = await gravar({ origem: 'lead', lead: 7, assunto: 'Visita' });
		expect(res.statusCode).toBe(201);
		mockNegadas = ['06'];
		res = await gravar({ lead: 7, assunto: 'Visita' });
		expect(res.statusCode).toBe(201);
		expect(mockIncluir).toHaveBeenCalledTimes(2);
	});
});
