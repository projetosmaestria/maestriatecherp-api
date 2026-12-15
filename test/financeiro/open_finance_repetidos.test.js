/*
 * Cadastros repetidos no Open Finance: a limpeza desliga o extrato (PUT /account/{hash} { statementActived: false }) só
 * dos outros cadastros da mesma conta bancária no pagador, nunca do hash usado por uma conta movimento nem de um cadastro
 * com a conexão do banco ativa. Belka, 15/12/2026: a mesma conta 5 vezes na TecnoSpeed.
 * Sem banco e sem rede (modelos e fetch simulados). Rodar: npx jest test/financeiro/open_finance_repetidos
 */

jest.mock('../../models/financeiro/contas_movimento', () => ({ findAll: jest.fn() }));
jest.mock('../../models/parametro/empresa', () => ({ findAll: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ config: jest.fn(() => '') }));
jest.mock('../../services/financeiro/open_finance_service', () => ({
	urlBase: () => 'https://tec',
	cabecalhos: (p) => ({ payercpfcnpj: p, 'User-Agent': 'MaestriaTech/1.0' }),
	interpretarErroProvedor: () => ({ motivo: 'recusado' }),
}));

const contasMovimento = require('../../models/financeiro/contas_movimento');
const Filial = require('../../models/parametro/empresa');
const bancoEmpresa = require('../../utils/banco_empresa');
const repetidos = require('../../services/financeiro/open_finance_repetidos');

const resposta = (status, corpo) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(corpo) });
const cad = (hash, extra = {}) => ({ accountHash: hash, bankCode: '237', agency: '272', accountNumber: '9511', ...extra });

let detalhes;
let puts;
beforeEach(() => {
	jest.clearAllMocks();
	bancoEmpresa.config.mockReturnValue('');
	contasMovimento.findAll.mockResolvedValue([
		{ codigo: 1, nome: 'BRADESCO', filial: 1, banco: '237', agencia: '272-2', conta: '0009511-7', open_finance: 1, openfinance_hash: 'EMUSO1' },
		{ codigo: 2, nome: 'BRADESCO ANTIGA', filial: 1, banco: '237', agencia: '272-2', conta: '0009511-7', open_finance: 0, openfinance_hash: 'OUTRACM' },
	]);
	Filial.findAll.mockResolvedValue([{ codigo: 1, cnpj: '09.419.550/0001-14' }]);
	detalhes = {
		REP1: { accounts: cad('REP1', { statementActived: true }) },
		REP2: { accounts: cad('REP2', { statementActived: true }) },
		ATIVA: { accounts: cad('ATIVA', { statementActived: true, statusOpenfinance: 'ATIVO' }) },
		DESL: { accounts: cad('DESL', { statementActived: false }) },
	};
	puts = [];
	global.fetch = jest.fn(async (url, op) => {
		const caminho = url.replace('https://tec', '');
		if (op.method === 'GET' && caminho === '/account') {
			return resposta(200, { accounts: [cad('EMUSO1'), cad('REP1'), cad('REP2'), cad('ATIVA'), cad('DESL'), cad('OUTRACM'), cad('OUTRA', { accountNumber: '1234' })] });
		}
		const hash = decodeURIComponent(caminho.replace('/account/', ''));
		if (op.method === 'GET') return detalhes[hash] ? resposta(200, detalhes[hash]) : resposta(404, {});
		if (op.method === 'PUT') { puts.push({ hash, corpo: JSON.parse(op.body), pagador: op.headers.payercpfcnpj }); return resposta(200, {}); }
		return resposta(404, {});
	});
});

describe('open_finance_repetidos', () => {
	test('analisar: marca só os repetidos sem conexão ativa e com o extrato ligado, sem alterar nada', async () => {
		const r = await repetidos.analisar();
		expect(r.contas).toHaveLength(1);
		const porHash = Object.fromEntries(r.contas[0].repetidos.map((x) => [x.hash, x]));
		expect(Object.keys(porHash).sort()).toEqual(['ATIVA', 'DESL', 'OUTRACM', 'REP1', 'REP2']);
		expect(porHash.REP1.desligar).toBe(true);
		expect(porHash.REP2.desligar).toBe(true);
		expect(porHash.ATIVA).toMatchObject({ desligar: false, conexao_ativa: true });
		expect(porHash.DESL).toMatchObject({ desligar: false, motivo: 'Já desligado.' });
		expect(porHash.OUTRACM).toMatchObject({ desligar: false, motivo: expect.stringContaining('outra conta movimento') });
		expect(r.total_desligar).toBe(2);
		expect(puts).toHaveLength(0);
	});

	test('limpar: desliga o extrato só dos marcados, no pagador da conta', async () => {
		const r = await repetidos.limpar();
		expect(puts.map((p) => p.hash).sort()).toEqual(['REP1', 'REP2']);
		expect(puts.every((p) => p.corpo.statementActived === false && Object.keys(p.corpo).length === 1 && p.pagador === '09419550000114')).toBe(true);
		expect(r.desligados).toBe(2);
	});

	test('limpar: recusa da TecnoSpeed num cadastro fica no motivo e não para os outros', async () => {
		global.fetch.mockImplementation(async (url, op) => {
			const caminho = url.replace('https://tec', '');
			if (op.method === 'GET' && caminho === '/account') return resposta(200, { accounts: [cad('EMUSO1'), cad('REP1'), cad('REP2')] });
			const hash = caminho.replace('/account/', '');
			if (op.method === 'GET') return resposta(200, detalhes[hash]);
			if (hash === 'REP1') return resposta(422, { message: 'erro' });
			puts.push({ hash });
			return resposta(200, {});
		});
		const r = await repetidos.limpar();
		const itens = r.contas[0].repetidos;
		expect(itens.find((x) => x.hash === 'REP1')).toMatchObject({ desligado: false, motivo: expect.stringContaining('Não foi possível desligar') });
		expect(itens.find((x) => x.hash === 'REP2')).toMatchObject({ desligado: true });
		expect(r.desligados).toBe(1);
	});

	test('pagador recusado na lista: vai em falhas e a análise segue', async () => {
		global.fetch.mockImplementation(async () => resposta(401, { message: 'token' }));
		const r = await repetidos.analisar();
		expect(r.falhas).toEqual([{ pagador: '09419550000114', erro: expect.stringContaining('401') }]);
		expect(r.contas).toEqual([]);
	});

	test('ambiente simulado: não chama a TecnoSpeed', async () => {
		bancoEmpresa.config.mockReturnValue('S');
		await expect(repetidos.limpar()).resolves.toMatchObject({ simulado: true, desligados: 0 });
		expect(global.fetch).not.toHaveBeenCalled();
	});

	test('semHashes: a resposta não leva o hash inteiro', async () => {
		const r = repetidos.semHashes(await repetidos.analisar());
		expect(JSON.stringify(r)).not.toContain('REP1"');
		expect(r.contas[0].repetidos[0]).toHaveProperty('mascara');
	});
});
