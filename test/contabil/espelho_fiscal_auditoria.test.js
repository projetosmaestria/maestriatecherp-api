/*
 * Auditoria do espelho fiscal (services/contabil/espelho_fiscal_auditoria.js), sem banco:
 *   - chave de acesso: dígito verificador, tamanho, modelo, número e série (só nas saídas);
 *   - auditar: período e empresas validados (422), regras pedidas, problemas agrupados por nota e contagem por regra.
 * Rodar: npx jest test/contabil/espelho_fiscal_auditoria
 */
process.env.MULTI_EMPRESA = 'N';

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo',
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));
jest.mock('../../services/contabil/espelho_fiscal', () => {
	class ErroEspelho extends Error { constructor(tipo, m) { super(m); this.tipo = tipo; } }
	return {
		ErroEspelho,
		lerFiltrosAcao: jest.fn(async (req, q) => {
			if (q.mes !== '2026-08') throw new ErroEspelho('invalido', 'Informe o mês.');
			return { filiais: [1], inicio: '2026-08-01', fim: '2026-08-31' };
		}),
		listar: jest.fn(async (req, q) => ({ data: String(q.ids).split(',').map((c) => ({ codigo: Number(c), numero: Number(c) * 10 })) })),
	};
});

const principal = require('../../databases/sq_principal');
const espelho = require('../../services/contabil/espelho_fiscal');
const { auditar, problemaChave, digitoChave } = require('../../services/contabil/espelho_fiscal_auditoria');

const CHAVE = '41260850271989000146550010000123451000007628'; // modelo 55, série 1, número 12345

describe('chave de acesso', () => {
	test('dígito verificador pelo módulo 11', () => {
		expect(digitoChave(CHAVE.slice(0, 43))).toBe(8);
	});
	test('chave certa não tem problema', () => {
		expect(problemaChave({ chave: CHAVE, modelo: '55', serie: '1', numero: 12345, ent_sai: 'S' })).toBe('');
	});
	test('sem chave, tamanho e dígito errados', () => {
		expect(problemaChave({ chave: '', modelo: '55' })).toBe('sem chave de acesso');
		expect(problemaChave({ chave: CHAVE.slice(0, 40), modelo: '55' })).toMatch(/40 caracteres/);
		expect(problemaChave({ chave: `${CHAVE.slice(0, 43)}1`, modelo: '55' })).toBe('dígito verificador errado');
	});
	test('modelo e número diferentes da nota; série só nas saídas', () => {
		expect(problemaChave({ chave: CHAVE, modelo: '57', serie: '1', numero: 999, ent_sai: 'E' })).toBe('modelo 55 na chave, número 12345 na chave, diferente da nota');
		expect(problemaChave({ chave: CHAVE, modelo: '55', serie: '2', numero: 12345, ent_sai: 'E' })).toBe('');
		expect(problemaChave({ chave: CHAVE, modelo: '55', serie: '2', numero: 12345, ent_sai: 'S' })).toBe('série 1 na chave, diferente da nota');
	});
});

describe('auditar', () => {
	beforeEach(() => {
		principal.query.mockReset();
		principal.query.mockImplementation(async (sql) => {
			if (/SUM\(P\.TOTAL\)/.test(sql)) return [{ codigo: 7, nota_produtos: 100, produtos: 100, nota_base_icms: 100, base_icms: 50, nota_icms: 12, icms: 12.04, nota_ipi: 0, ipi: 0 }];
			if (/JOIN demo_principal\.cad_nf O/.test(sql)) return [{ codigo: 8, espelho: 'N', faturamento: 'C' }];
			if (/MODELO\) IN/.test(sql)) return [{ codigo: 7, chave: '', modelo: '55', serie: '1', numero: 1, ent_sai: 'S' }, { codigo: 9, chave: CHAVE, modelo: '55', serie: '1', numero: 12345, ent_sai: 'S' }];
			if (/NOT IN \('1', '2', '3'\)/.test(sql)) return [];
			if (/REGIME_TRIBUT/.test(sql)) return [{ codigo: 10, regime: 'S', csts: '000' }];
			if (/NOT EXISTS/.test(sql)) return [];
			throw new Error(`SQL inesperado: ${sql}`);
		});
	});

	test('agrupa os problemas por nota e conta por regra', async () => {
		const r = await auditar({}, { mes: '2026-08' });
		expect(r.total).toBe(3);
		expect(Object.fromEntries(r.regras.map((x) => [x.chave, x.notas]))).toEqual({ totais: 1, situacao: 1, chave: 1, cfop: 0, cst: 1, sem_itens: 0 });
		const nota7 = r.notas.find((n) => n.codigo === 7);
		expect(nota7.numero).toBe(70);
		expect(nota7.problemas.map((p) => p.texto)).toEqual(['Base do ICMS: nota 100,00 · itens 50,00', 'sem chave de acesso']);
		expect(r.notas.find((n) => n.codigo === 10).problemas[0].texto).toMatch(/Simples Nacional/);
		// a busca dos dados das notas passa pelas empresas liberadas da listagem
		expect(espelho.listar).toHaveBeenCalledWith({}, expect.objectContaining({ ids: '7,8,10', limit: 0 }), expect.any(Object));
	});

	test('só as regras pedidas', async () => {
		const r = await auditar({}, { mes: '2026-08', regras: 'cst,inexistente' });
		expect(r.regras.map((x) => x.chave)).toEqual(['cst']);
		expect(principal.query).toHaveBeenCalledTimes(1);
	});

	test('todas as consultas filtram empresas e período', async () => {
		await auditar({}, { mes: '2026-08' });
		principal.query.mock.calls.forEach(([sql, opcoes]) => {
			expect(sql).toMatch(/N\.FILIAL IN \(:filiais\) AND N\.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim/);
			expect(opcoes.replacements).toEqual({ filiais: [1], inicio: '2026-08-01', fim: '2026-08-31' });
		});
	});

	test('período inválido: erro do serviço (422 no controller)', async () => {
		await expect(auditar({}, { mes: 'x' })).rejects.toMatchObject({ tipo: 'invalido' });
	});
});
