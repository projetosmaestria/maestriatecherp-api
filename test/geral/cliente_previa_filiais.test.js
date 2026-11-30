/*
 * Clientes: prévia (GET /cliente/:id/resumo) e Mais ações > Produtos/Serviços comprados (GET /cliente/:id/compras)
 * só com o movimento das empresas (filiais) liberadas ao usuário (utils/filiais_usuario.js). O cadastro é
 * compartilhado e não é filtrado; a última compra, o financeiro e as compras sim. Supervisor / todas as empresas:
 * datas do cadastro e sem condição de empresa. Sem banco: as consultas são registradas. Dados fictícios.
 * Rodar: npx jest test/geral/cliente_previa_filiais
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockSqls = [];
const mockConsulta = jest.fn(async (sql) => {
	const texto = String(sql).replace(/\s+/g, ' ').trim();
	mockSqls.push(texto);
	if (texto.includes('FROM cad_clie c')) return [{ codigo: 10, nome: 'Cliente Fictício', vendedor_id: 5, ultima_compra: '2026-10-01', valor_ult_compra: 100, primeira_compra: '2025-01-01', credito: 50, credito_liberado: 0 }];
	if (/FROM cad_clie WHERE CODIGO/.test(texto)) return [{ codigo: 10, nome: 'Cliente Fictício', apelido: '', vendedor: 5 }];
	if (texto.includes('ultima,') && texto.includes('valor_ultima')) return [{ ultima: '2026-08-15', primeira: '2025-03-02', valor_ultima: 77.5 }];
	if (texto.includes('ct_receb')) return [{ a_receber: 120, titulos: 2, vencido: 20, titulos_vencidos: 1, vencido_desde: '2026-01-10' }];
	if (/COUNT\((DISTINCT m\.(PRODUTO|SERVICO)|\*)\) total/.test(texto)) return [{ total: 0 }];
	return [];
});
jest.mock('../../databases/sq_publico', () => ({ query: (...a) => mockConsulta(...a), escape: (v) => `'${v}'`, define: jest.fn(() => ({})) }));
jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockConsulta(...a), define: jest.fn(() => ({})) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(), condicao: jest.fn(), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/projuris_campo', () => ({ permitido: async () => () => true }));
jest.mock('../../services/geral/cliente', () => ({}));
jest.mock('../../models/geral/cliente', () => ({}));
jest.mock('../../models/geral/cliente_contato', () => ({}));
jest.mock('../../models/geral/cliente_subregiao', () => ({}));
jest.mock('../../controllers/geral/cliente_cadastro', () => ({ ROTULOS: {} }));
jest.mock('../../services/integracao/xkeychat_vinculos', () => ({}));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => ({ permitido: true, todos: true, restritoAoProprio: false })),
	condicaoAcesso: jest.fn(() => ''),
}));

const filiais = require('../../utils/filiais_usuario');
const cliente = require('../../controllers/geral/cliente');
const acoes = require('../../controllers/geral/cliente_acoes');

function liberar(lista) {
	filiais.permitidas.mockResolvedValue(lista);
	filiais.condicao.mockImplementation(async (req, coluna) => (lista === null ? '' : lista.length ? ` AND ${coluna} IN (${lista.join(',')})` : ' AND 1 = 0'));
}
const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (s) => { r.statusCode = s; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};
const req = (extra = {}) => ({ userId: 5, tipo: 'F', supervisor: 'N', query: {}, params: { id: '10' }, ...extra });
const movimento = () => mockSqls.filter((s) => /cad_nf|ct_receb/.test(s));

beforeEach(() => { mockSqls.length = 0; jest.clearAllMocks(); });

describe('prévia do cliente', () => {
	test('empresas liberadas: última compra das notas dessas empresas e financeiro filtrado', async () => {
		liberar([1, 3]);
		const res = resposta();
		await cliente.resumo(req(), res);
		expect(res.statusCode).toBe(200);
		const sqls = movimento();
		expect(sqls.length).toBe(2);
		expect(sqls.find((s) => s.includes('cad_nf'))).toContain('AND nf.FILIAL IN (1,3)');
		expect(sqls.find((s) => s.includes('ct_receb'))).toContain('AND cr.FILIAL IN (1,3)');
		expect(res.corpo.compras).toEqual({ ultima: '2026-08-15', valor_ultima: 77.5, primeira: '2025-03-02' });
		expect(res.corpo.filiais).toEqual([1, 3]);
		// O cadastro (compartilhado) não é filtrado
		expect(mockSqls.find((s) => s.includes('FROM cad_clie c'))).not.toMatch(/FILIAL/);
	});

	test('sem empresa liberada: nada de movimento', async () => {
		liberar([]);
		const res = resposta();
		await cliente.resumo(req(), res);
		for (const s of movimento()) expect(s).toContain('AND 1 = 0');
	});

	test('supervisor / todas as empresas: datas do cadastro e sem condição de empresa', async () => {
		liberar(null);
		const res = resposta();
		await cliente.resumo(req({ supervisor: 'S' }), res);
		expect(res.corpo.compras).toEqual({ ultima: '2026-10-01', valor_ultima: 100, primeira: '2025-01-01' });
		expect(res.corpo.filiais).toBeNull();
		expect(mockSqls.some((s) => s.includes('cad_nf'))).toBe(false);
		for (const s of movimento()) expect(s).not.toMatch(/FILIAL IN|1 = 0/);
	});
});

describe('Mais ações > produtos e serviços comprados', () => {
	test.each([['produtos'], ['servicos']])('%s: só as notas das empresas liberadas', async (tipo) => {
		liberar([2]);
		for (const agrupar of ['1', '0']) {
			mockSqls.length = 0;
			const res = resposta();
			await acoes.compras(req({ query: { tipo, agrupar } }), res);
			expect(res.statusCode).toBe(200);
			const sqls = movimento();
			expect(sqls.length).toBe(2);
			for (const s of sqls) expect(s).toContain('AND nf.FILIAL IN (2)');
			expect(res.corpo.filiais).toEqual([2]);
		}
	});

	test('todas as empresas: sem condição', async () => {
		liberar(null);
		const res = resposta();
		await acoes.compras(req({ query: { tipo: 'produtos' } }), res);
		for (const s of movimento()) expect(s).not.toMatch(/FILIAL IN|1 = 0/);
		expect(res.corpo.filiais).toBeNull();
	});
});
