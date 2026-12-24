/*
 * Situação da SEFAZ (NF-e e NFC-e) pelo SysNF (services/fiscal/sysnf/sefaz_situacao.js): cliente HTTP de verdade contra o SysNF
 * simulado do demo; o banco é simulado e nada sai da máquina. Rodar: npx jest test/fiscal/sysnf_sefaz_situacao
 */
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
const mockDb = { empresas: [], semColunas: false };
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	consultar: jest.fn(async (sql) => {
		if (mockDb.semColunas && /SYSNF_/.test(sql)) throw new Error("Unknown column 'SYSNF_TIPOS' in 'field list'");
		return mockDb.empresas.map((e) => ({ ...e, usa_sysnf: mockDb.semColunas ? 0 : e.usa_sysnf }));
	}),
}));
const mockConfig = {};
jest.mock('../../services/fiscal/sysnf/parametros', () => ({ ler: jest.fn(async (filial) => ({ filial, ...mockConfig, emite: (t) => mockConfig.tipos.includes(t) })) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ' AND FILIAL IN (2)') }));
const mockPermissao = jest.fn(async () => true);
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: (...a) => mockPermissao(...a) }));
jest.mock('../../controllers/fiscal/sysnf_nfse', () => ({
	comuns: {
		PERMISSAO: { codigo: '033.20' },
		negar: (res, acao) => { res.status(403).json({ message: `sem permissão para ${acao}` }); return null; },
		responderErro: (res, e) => res.status(e.status || 500).json({ message: e.message }),
	},
}));

const b = require('../../services/fiscal/sysnf/banco');
const { situacao, interpretar, limparGuardadas } = require('../../services/fiscal/sysnf/sefaz_situacao');
const controller = require('../../controllers/fiscal/sysnf_sefaz');
const sim = require('../../demo/sysnf_simulado').criar();

beforeAll(async () => { mockConfig.url = `http://127.0.0.1:${await sim.ouvir(0)}`; });
afterAll(() => sim.fechar());
beforeEach(() => {
	limparGuardadas();
	sim.chamadas.length = 0;
	Object.assign(sim.conf, { sefaz: {}, sysnf_antigo: false, previsao_retorno: null });
	Object.assign(mockConfig, { cnpj: '11222333000181', token: 'app', tokenEmitente: 'emit', tipos: ['nfe', 'nfce'] });
	Object.assign(mockDb, { semColunas: false, empresas: [{ filial: 1, nome: 'Matriz', uf: 'PR', usa_sysnf: 0 }, { filial: 2, nome: 'Loja', uf: 'SP', usa_sysnf: 1 }] });
	mockPermissao.mockResolvedValue(true);
	b.consultar.mockClear();
});
const doc = (r, tipo) => r.documentos.find((d) => d.tipo === tipo);

test('sem empresa informada usa a primeira com o SysNF e consulta NF-e e NFC-e separadas', async () => {
	const r = await situacao();
	expect(r).toMatchObject({ filial: 2, empresa: 'Loja', uf: 'SP', usa_sysnf: true });
	expect(r.documentos.map((d) => [d.nome, d.situacao, d.cstat, d.ambiente])).toEqual([['NF-e', 'operando', '107', 'homologacao'], ['NFC-e', 'operando', '107', 'homologacao']]);
	expect(sim.chamadas.map((c) => c.caminho).sort()).toEqual(['nfce', 'nfe'].map((m) => `/api/v1/sefaz/status?uf=SP&cnpj=11222333000181&modelo=${m}`));
});

test('NF-e parada e NFC-e no ar; sem previsão; previsão de retorno', async () => {
	Object.assign(sim.conf, { sefaz: { nfe: '108' }, previsao_retorno: '2026-12-23T18:00:00-03:00' });
	let r = await situacao(2);
	expect(doc(r, 'nfe')).toMatchObject({ situacao: 'paralisada', cstat: '108', previsao_retorno: '2026-12-23T18:00:00-03:00' });
	expect(doc(r, 'nfce').situacao).toBe('operando');
	limparGuardadas();
	sim.conf.sefaz = { nfce: '109' };
	r = await situacao(2);
	expect(doc(r, 'nfce').mensagem).toMatch(/sem previsão/);
});

test('sem resposta da SEFAZ e resposta fora do esperado', async () => {
	sim.conf.sefaz = { nfe: 'sem_resposta', nfce: '280' };
	const r = await situacao(2);
	expect(doc(r, 'nfe')).toMatchObject({ situacao: 'sem_resposta', motivo: 'Tempo esgotado ao falar com a SEFAZ' });
	expect(doc(r, 'nfce')).toMatchObject({ situacao: 'recusada', cstat: '280' });
});

test('SysNF antigo: a resposta da NFC-e nunca aparece como se fosse da NF-e', async () => {
	sim.conf.sysnf_antigo = true;
	const r = await situacao(2);
	expect(doc(r, 'nfe')).toMatchObject({ situacao: 'nao_consultada', codigo: 'sysnf_desatualizado' });
	expect(doc(r, 'nfe').cstat).toBeUndefined();
	expect(doc(r, 'nfce').situacao).toBe('operando');
	expect(interpretar({ sucesso: false, dados: { cStat: '108' } }, 'nfe').situacao).toBe('nao_consultada');
});

test('a resposta da SEFAZ vale por 1 minuto; a falta de resposta não é guardada', async () => {
	let t = 1000000;
	const agora = () => t;
	sim.conf.sefaz = { nfe: 'sem_resposta' };
	const primeira = await situacao(2, { agora });
	sim.conf.sefaz = { nfce: '109' };
	t += 30000;
	const segunda = await situacao(2, { agora });
	expect(sim.chamadas).toHaveLength(3); // nfe, nfce e nfe de novo
	expect(doc(segunda, 'nfe').situacao).toBe('operando');
	expect(doc(segunda, 'nfce')).toEqual(doc(primeira, 'nfce'));
	t += 31000;
	expect(doc(await situacao(2, { agora }), 'nfce').situacao).toBe('paralisada');
});

test('SysNF fora do ar ou sem token vira "não consultada", sem expor token', async () => {
	mockConfig.tokenEmitente = '';
	let r = await situacao(2);
	expect(doc(r, 'nfe')).toMatchObject({ situacao: 'nao_consultada', codigo: 'sysnf_sem_token_emitente' });
	mockConfig.tokenEmitente = 'segredo-emit';
	r = await situacao(2, { http: async () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); } });
	expect(doc(r, 'nfe')).toMatchObject({ situacao: 'nao_consultada', codigo: 'sysnf_sem_resposta' });
	expect(JSON.stringify(r)).not.toContain('segredo');
});

test('só os documentos habilitados; empresa sem SysNF, base sem as colunas, empresa não liberada e sem UF', async () => {
	mockConfig.tipos = ['nfce'];
	expect((await situacao(2)).documentos.map((d) => d.tipo)).toEqual(['nfce']);
	sim.chamadas.length = 0;
	expect(await situacao(1)).toMatchObject({ usa_sysnf: false, documentos: [], mensagem: expect.stringMatching(/ativá-lo/) });
	mockDb.semColunas = true;
	expect((await situacao()).usa_sysnf).toBe(false);
	mockDb.semColunas = false;
	await expect(situacao(9)).rejects.toMatchObject({ status: 404 });
	mockDb.empresas = [{ filial: 2, nome: 'Loja', uf: '', usa_sysnf: 1 }];
	await expect(situacao(2)).rejects.toMatchObject({ status: 422 });
	mockDb.empresas = [];
	await expect(situacao()).rejects.toMatchObject({ status: 404 });
	expect(sim.chamadas).toHaveLength(0);
});

describe('rota', () => {
	const resposta = () => { const r = { codigo: 200 }; r.status = (c) => { r.codigo = c; return r; }; r.json = (j) => { r.corpo = j; return r; }; return r; };
	test('confere a permissão, a empresa e as empresas liberadas', async () => {
		mockPermissao.mockResolvedValueOnce(false);
		let res = resposta();
		await controller.situacao({ userId: 3, query: {} }, res);
		expect(res.codigo).toBe(403);
		res = resposta();
		await controller.situacao({ userId: 3, query: { filial: '1 OR 1=1' } }, res);
		expect(res.codigo).toBe(422);
		expect(b.consultar).not.toHaveBeenCalled();
		res = resposta();
		await controller.situacao({ userId: 3, query: { filial: '2' } }, res);
		expect(res.codigo).toBe(200);
		expect(b.consultar.mock.calls[0][0]).toContain("SITUACAO = 'A' AND FILIAL IN (2)");
	});
});
