/*
 * Testes de Contábil > Plano contábil (services/contabil/plano_contabil.js e controllers/contabil/plano_contabil.js), sem
 * banco: código no padrão 00.00.000.000.0000.0000 (normalização, problemas, conta superior e ajuste de estrutura),
 * cadastro barrado com o plano idêntico ao plano financeiro (409, sem gravar), 403 sem a permissão (064 e 174),
 * sincronização só com o plano idêntico e a cópia a partir do plano financeiro só com o módulo Contábil liberado.
 * Rodar: npx jest test/contabil/plano_contabil
 */
const mockEstado = { identico: 'S', contabil: true, permissoes: new Set(['064.01', '064.02', '064.03', '064.06', '174.01']) };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async () => []),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/parametros_cliente', () => ({ sistema: jest.fn(async () => ({ PLANO_IDENTICO: mockEstado.identico })) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async (m) => m === 'contabil' && mockEstado.contabil) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/plano_contabil');
const controller = require('../../controllers/contabil/plano_contabil');

function resposta() {
	const res = { statusCode: 200 };
	res.status = jest.fn((c) => { res.statusCode = c; return res; });
	res.json = jest.fn((b) => { res.body = b; return res; });
	return res;
}
const req = (extra = {}) => ({ userId: 1, params: {}, query: {}, body: {}, ...extra });

beforeEach(() => {
	mockEstado.identico = 'S';
	mockEstado.contabil = true;
	mockEstado.permissoes = new Set(['064.01', '064.02', '064.03', '064.06', '174.01']);
	principal.query.mockClear();
	auditoria.registrar.mockClear();
	auditoria.registrarLote.mockClear();
});

describe('código no padrão 00.00.000.000.0000.0000', () => {
	test('só números no tamanho de um nível viram o código com pontos', () => {
		expect(servico.normalizarCodigo('0101001')).toBe('01.01.001');
		expect(servico.normalizarCodigo('01')).toBe('01');
		expect(servico.normalizarCodigo(' 01.01.001 ')).toBe('01.01.001');
		// 6 dígitos não fecham um nível: fica como digitado e a validação aponta o problema
		expect(servico.normalizarCodigo('010100')).toBe('010100');
	});

	test('problemas do código', () => {
		expect(servico.problemasDoCodigo('01.01.001.001.0001.0001')).toEqual([]);
		expect(servico.problemasDoCodigo('')[0]).toMatch(/Informe o código/);
		expect(servico.problemasDoCodigo('01.A1')[0]).toMatch(/só números separados por ponto/);
		expect(servico.problemasDoCodigo('01.1')[0]).toMatch(/2º grupo do código tem 2 dígito/);
		expect(servico.problemasDoCodigo('01.01.001.001.0001.0001.01')[0]).toMatch(/no máximo 6 níveis/);
	});

	test('conta superior é o código sem o último grupo', () => {
		expect(servico.codigoPai('01.01.001')).toBe('01.01');
		expect(servico.codigoPai('01')).toBe('');
	});

	test('ajustar estrutura completa os grupos com zeros e avisa o que não dá para ajustar', () => {
		expect(servico.ajustarCodigo('1.1.01.001')).toEqual({ novo: '01.01.001.001', avisos: [] });
		expect(servico.ajustarCodigo('01.01.001').novo).toBe('01.01.001');
		expect(servico.ajustarCodigo('01.0001').avisos).toEqual(['o 2º grupo tem mais de 2 dígito(s)']);
		expect(servico.ajustarCodigo('1.1.1.1.1.1.1').avisos).toContain('mais de 6 níveis');
		expect(servico.ajustarCodigo('1.X').avisos).toContain('tem letras ou outros caracteres');
	});

	test('conta do plano financeiro como fica no plano contábil (mapeamento do desktop)', () => {
		const c = servico.contaDoFinanceiro({ CODIGO: 7, NOME: ' Receitas financeiras ', TIPO: 'T', SUPERIOR: 1, COD_CONTABIL: '01.02', TIPO_CONTA: 'r', ATIVO: 'S', COD_RELACIONAL: '', ID_CONTA_TITULAR: 1, RECEITA_DESPESA: 'R' });
		expect(c).toEqual({ codigo: 7, nome: 'Receitas financeiras', ana_sin: 'S', nivel: 1, cod: '01.02', tipo_conta: 'R', ativa: 'S', cod_relacional: '0', titular: 1, deb_cre: 'C' });
		expect(servico.contaDoFinanceiro({ CODIGO: 8, TIPO: 'O', RECEITA_DESPESA: 'D', TIPO_CONTA: 'X', ATIVO: 'N' })).toMatchObject({ ana_sin: 'A', deb_cre: 'D', tipo_conta: 'A', ativa: 'N' });
	});
});

describe('cadastro com o plano idêntico ao plano financeiro', () => {
	test('incluir, alterar e excluir respondem 409 sem gravar nada', async () => {
		for (const [handler, extra] of [['create', { body: { cod_contabil: '06', nome: 'Nova' } }], ['update', { params: { id: 3 }, body: { nome: 'X' } }], ['delete', { params: { id: 3 } }]]) {
			const res = resposta();
			await controller[handler](req(extra), res);
			expect(res.statusCode).toBe(409);
			expect(res.body.message).toBe(servico.MSG_IDENTICO);
		}
		const gravacoes = principal.query.mock.calls.filter(([sql]) => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql));
		expect(gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('sincronizar só vale com o plano idêntico', async () => {
		mockEstado.identico = 'N';
		const res = resposta();
		await controller.sincronizar(req({ query: { simular: '1' } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.body.message).toMatch(/Sincronizar só vale com o plano contábil idêntico/);
	});
});

describe('permissões', () => {
	test('403 com o caminho da permissão, sem consultar o banco', async () => {
		mockEstado.permissoes = new Set(['064.01']);
		const casos = [['create', '064.02'], ['update', '064.03'], ['delete', '064.06'], ['atualizarTitular', '064.03'], ['sincronizar', '064.03'], ['ajustarEstrutura', '064.03'], ['gerarIdentico', '174.01']];
		for (const [handler, codigo] of casos) {
			const res = resposta();
			await controller[handler](req({ params: { id: 3 }, query: { simular: '1' } }), res);
			expect(res.statusCode).toBe(403);
			expect(res.body.permissao).toBe(codigo);
			expect(res.body.message).toMatch(/Solicite a um supervisor/);
		}
		expect(principal.query).not.toHaveBeenCalled();
	});
});

describe('cópia a partir do plano financeiro', () => {
	test('sem o módulo Contábil liberado ou sem o plano idêntico, não copia nada', async () => {
		mockEstado.contabil = false;
		expect(await servico.copiarDoFinanceiro([5], { id: 'tx' })).toBeNull();
		expect(await servico.excluirCopiaDoFinanceiro([5], { id: 'tx' })).toBeNull();
		mockEstado.contabil = true;
		mockEstado.identico = 'N';
		expect(await servico.copiarDoFinanceiro([5], { id: 'tx' })).toBeNull();
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('copia a conta nova com as superiores que faltam e liga o plano financeiro à cópia', async () => {
		const financeiro = [
			{ CODIGO: 38, NOME: 'Impostos', TIPO: 'T', SUPERIOR: 0, COD_CONTABIL: '04', TIPO_CONTA: 'R', ATIVO: 'S', COD_RELACIONAL: '0', ID_CONTA_TITULAR: 0, RECEITA_DESPESA: 'D', ID_CODIGO_CONTABIL: null },
			{ CODIGO: 50, NOME: 'ISS', TIPO: 'O', SUPERIOR: 1, COD_CONTABIL: '04.01', TIPO_CONTA: 'R', ATIVO: 'S', COD_RELACIONAL: '0', ID_CONTA_TITULAR: 38, RECEITA_DESPESA: 'D', ID_CODIGO_CONTABIL: null },
		];
		principal.query.mockImplementation(async (sql, opcoes = {}) => {
			if (/JOIN plano_financeiro s/.test(sql)) return [{ codigo: 38 }];
			if (/FROM plano_financeiro WHERE CODIGO IN/.test(sql)) return financeiro.filter((f) => opcoes.replacements.codigos.includes(f.CODIGO));
			return []; // plano contábil ainda sem as contas

		});
		const r = await servico.copiarDoFinanceiro([50], { id: 'tx' });
		expect(r.avisos).toEqual([]);
		expect(r.plano.incluir.map((d) => d.cod)).toEqual(['04', '04.01']);
		expect(r.plano.ligar.map((l) => [l.codigo, l.para])).toEqual([[38, 38], [50, 50]]);
		const insercoes = principal.query.mock.calls.filter(([sql]) => /INSERT INTO plano_contabil/.test(sql));
		expect(insercoes).toHaveLength(2);
		expect(insercoes.every(([, o]) => o.transaction && o.transaction.id === 'tx')).toBe(true);
	});

	test('código contábil já usado por outra conta contábil vira aviso, sem cópia', async () => {
		principal.query.mockImplementation(async (sql) => {
			if (/JOIN plano_financeiro s/.test(sql)) return [];
			if (/FROM plano_financeiro WHERE CODIGO IN/.test(sql)) return [{ CODIGO: 60, NOME: 'Outra', TIPO: 'O', SUPERIOR: 0, COD_CONTABIL: '06', TIPO_CONTA: 'A', ATIVO: 'S', RECEITA_DESPESA: 'D', ID_CODIGO_CONTABIL: 0 }];
			if (/FROM plano_contabil/.test(sql)) return [{ id_plano: 1, codigo: 99, nome: 'Já existe', cod: '06' }];
			return [];
		});
		const r = await servico.copiarDoFinanceiro([60], { id: 'tx' });
		expect(r.plano.incluir).toHaveLength(0);
		expect(r.avisos[0]).toMatch(/06 - Outra não foi copiada.*reduzido 99/);
		// Sem cópia própria, liga à conta contábil de mesmo código
		expect(r.plano.ligar).toEqual([expect.objectContaining({ codigo: 60, para: 99 })]);
	});
});
