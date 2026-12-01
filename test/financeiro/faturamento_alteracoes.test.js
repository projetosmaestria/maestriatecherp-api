/*
 * Alterações do Gerenciador de faturamentos (controllers/financeiro/faturamento_alteracoes.js e
 * services/financeiro/faturamento_alteracoes.js), sem banco: chave da NF-e, CFOP, itens com ST, CFOP da nota,
 * redistribuição da comissão ao excluir um vendedor, e as rotas barrando sem permissão, nota não visível,
 * nota com erro de gravação e NF-e autorizada.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(async (fn) => fn({})) }));
jest.mock('../../utils/helper.util', () => ({ ehSupervisor: (s) => s === 'S', verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ visivel: jest.fn(async () => true) }));
const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const acoes = require('../../controllers/financeiro/faturamento_acoes');
const regras = require('../../services/financeiro/faturamento_alteracoes');
const alt = require('../../controllers/financeiro/faturamento_alteracoes');

function resposta() {
	const res = { statusCode: 200, corpo: null, headersSent: false };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; res.headersSent = true; return res; };
	return res;
}

const NOTA = { codigo: 10, filial: 1, numero_nf: 55, cli_for: 'C', codigo_cli_for: 7, vend1: 3, cancelada: 'N', erro_grav: 'N', situacao_nfe: 'N', situacao_nfse: 'N', chave_nfe: '', ent_sai: 'S' };

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	acoes.visivel.mockResolvedValue(true);
});

describe('regras', () => {
	test('chave da NF-e: 44 dígitos e dígito verificador', () => {
		// Chave de exemplo com DV calculado (43 dígitos + DV)
		const base = '4126110000000000000155001000000123100000001';
		let soma = 0; let peso = 2;
		for (let i = base.length - 1; i >= 0; i--) { soma += Number(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
		const resto = soma % 11; const dv = resto < 2 ? 0 : 11 - resto;
		expect(regras.chaveNfeValida(base + dv)).toEqual({ valida: true, chave: base + dv });
		expect(regras.chaveNfeValida(base + ((dv + 1) % 10)).valida).toBe(false);
		expect(regras.chaveNfeValida('123').valida).toBe(false);
		expect(regras.chaveNfeValida(`${base.slice(0, 20)} ${base.slice(20)}${dv}`).valida).toBe(true);
	});

	test('CFOP: formato e primeiro dígito coerente com entrada/saída', () => {
		expect(regras.cfopValido('5102', 'S')).toEqual({ valido: true, cfop: '5.102' });
		expect(regras.cfopValido('6.108', 'S').cfop).toBe('6.108');
		expect(regras.cfopValido('1.102', 'S').valido).toBe(false);
		expect(regras.cfopValido('2.102', 'E').valido).toBe(true);
		expect(regras.cfopValido('5.10', 'S').valido).toBe(false);
	});

	test('item com ST e CFOP da nota', () => {
		expect(regras.itemComSt({ aliq_subst: 18 })).toBe(true);
		expect(regras.itemComSt({ cst: '060' })).toBe(true);
		expect(regras.itemComSt({ cst: '0500' })).toBe(true);
		expect(regras.itemComSt({ cst: '000', aliq_subst: 0 })).toBe(false);
		expect(regras.cfopsDaNota(['5.405', '5.102', '5.405'], ['5.933', '5.102'])).toBe('5.405/5.102/5.933');
	});

	test('redistribui a comissão pelo total dos que ficam (sem perder valor)', () => {
		const linhas = [
			{ codigo: 1, vend: 3, base: 100, comissao: 50, item: 1 },
			{ codigo: 2, vend: 4, base: 100, comissao: 50, item: 1 },
			{ codigo: 3, vend: 3, base: 200, comissao: 20, item: 2 },
			{ codigo: 4, vend: 4, base: 200, comissao: 10, item: 2 },
			{ codigo: 5, vend: 5, base: 200, comissao: 30, item: 2 },
		];
		const r = regras.redistribuirComissao(linhas, 3, (l) => String(l.item), false);
		const por = Object.fromEntries(r.map((x) => [x.codigo, x]));
		expect(por[2].comissao).toBe(100);
		expect(por[4].comissao).toBeCloseTo(15, 6);
		expect(por[5].comissao).toBeCloseTo(45, 6);
		expect(por[2].base).toBe(100);
		const comBase = regras.redistribuirComissao(linhas, 3, (l) => String(l.item), true);
		expect(comBase.find((x) => x.codigo === 2).base).toBe(200);
	});

	test('outros zerados recebem em partes iguais; sem outro na chave nada muda', () => {
		const r = regras.redistribuirComissao([
			{ codigo: 1, vend: 3, base: 0, comissao: 30, item: 1 },
			{ codigo: 2, vend: 4, base: 0, comissao: 0, item: 1 },
			{ codigo: 3, vend: 5, base: 0, comissao: 0, item: 1 },
			{ codigo: 4, vend: 3, base: 0, comissao: 9, item: 9 },
		], 3, (l) => String(l.item), false);
		expect(r.map((x) => x.comissao).sort()).toEqual([15, 15]);
	});

	test('datas do rastreamento', () => {
		expect(regras.dataHora('2026-11-29T10:30')).toBe('2026-11-29 10:30:00');
		expect(regras.dataHora('2026-11-29')).toBe('2026-11-29 00:00:00');
		expect(regras.dataHora('')).toBeNull();
		expect(regras.dataHora('29/11/2026')).toBeUndefined();
	});
});

describe('rotas', () => {
	const notaNoBanco = (extra = {}) => db.query.mockImplementation(async (sql) => (/FROM teste_principal\.cad_nf nf\s+LEFT JOIN teste_principal\.transacoes/.test(sql) ? [{ ...NOTA, ...extra }] : []));

	test('sem 033.15 o CFOP do produto responde 403 com o caminho', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await alt.alterarCfop({ params: { id: '10', item: '1' }, body: { tipo: 'P', cfop: '5.102' }, userId: 2 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('033.15');
	});

	test('nota não visível responde 404', async () => {
		notaNoBanco();
		acoes.visivel.mockResolvedValue(false);
		const res = resposta();
		await alt.alterarCusto({ params: { id: '10', item: '1' }, body: { tipo: 'P', custo: 5 }, userId: 2 }, res);
		expect(res.statusCode).toBe(404);
	});

	test('nota com erro de gravação responde 422', async () => {
		notaNoBanco({ erro_grav: 'S' });
		const res = resposta();
		await alt.alterarCusto({ params: { id: '10', item: '1' }, body: { tipo: 'P', custo: 5 }, userId: 2 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('excluído e refeito');
	});

	test('NF-e autorizada bloqueia o CFOP', async () => {
		notaNoBanco({ situacao_nfe: 'A' });
		const res = resposta();
		await alt.alterarCfop({ params: { id: '10', item: '1' }, body: { tipo: 'P', cfop: '5.102' }, userId: 2 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('SEFAZ');
	});

	test('chave inválida responde 422; NF-e transmitida não deixa trocar a chave', async () => {
		notaNoBanco();
		const res = resposta();
		await alt.alterarChave({ params: { id: '10' }, body: { chave_nfe: '123' }, userId: 2 }, res);
		expect(res.statusCode).toBe(422);
		notaNoBanco({ situacao_nfe: 'A' });
		const res2 = resposta();
		await alt.alterarChave({ params: { id: '10' }, body: { chave_nfe: '4126110000000000000155001000000123100000001' }, userId: 2 }, res2);
		expect(res2.statusCode).toBe(422);
		expect(res2.corpo.message).toContain('transmitida');
	});

	test('excluir o único vendedor responde 422', async () => {
		db.query.mockImplementation(async (sql) => {
			if (/LEFT JOIN teste_principal\.transacoes/.test(sql)) return [NOTA];
			if (/FROM teste_principal\.vend_nf vn/.test(sql)) return [{ vendedor: 3, seq: 1, nome: 'Ana', comissao_paga: 0 }];
			return [];
		});
		const res = resposta();
		await alt.excluirVendedor({ params: { id: '10', vendedor: '3' }, userId: 2 }, res);
		expect(res.statusCode).toBe(422);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('alterar vendedor com comissão paga responde 409', async () => {
		db.query.mockImplementation(async (sql) => {
			if (/LEFT JOIN teste_principal\.transacoes/.test(sql)) return [NOTA];
			if (/FROM teste_principal\.vend_nf vn/.test(sql)) return [{ vendedor: 3, seq: 1, nome: 'Ana', comissao_paga: 10 }];
			return [];
		});
		const res = resposta();
		await alt.alterarVendedor({ params: { id: '10', vendedor: '3' }, body: { novo: 4 }, userId: 2 }, res);
		expect(res.statusCode).toBe(409);
	});
});

describe('comissão sem destino', () => {
	test('soma a comissão do excluído que não tem outro vendedor na mesma chave', () => {
		const linhas = [
			{ codigo: 1, vend: 3, comissao: 13.42, item: 1 },
			{ codigo: 2, vend: 3, comissao: 5, item: 2 },
			{ codigo: 3, vend: 4, comissao: 1, item: 2 },
		];
		expect(regras.comissaoSemDestino(linhas, 3, (l) => String(l.item))).toBe(13.42);
	});
});
