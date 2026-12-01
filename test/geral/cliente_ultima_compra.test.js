/*
 * "Última compra (cadastro)" na prévia do cliente (GET /cliente/:id/resumo) e no Relatório de clientes
 * (GET /cliente/relatorio): 477.01 para ver a data e, para o vendedor que vê clientes de outros vendedores, 477.02
 * para a data dos clientes dos outros — a mesma regra de utils/compras_cliente.js usada pelo catálogo de clientes
 * (docs/clientes/reativacao.md). Sem banco.
 * Rodar: npx jest test/geral/cliente_ultima_compra.test.js
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockPermissoes = new Set();
let mockRotear = () => [];

jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql) => mockRotear(String(sql).replace(/\s+/g, ' '))),
	escape: (v) => `'${v}'`,
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => null), condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/projuris_campo', () => ({ permitido: async () => () => true }));
jest.mock('../../services/geral/cliente', () => ({}));
jest.mock('../../models/geral/cliente', () => ({}));
jest.mock('../../models/geral/cliente_contato', () => ({}));
jest.mock('../../models/geral/cliente_subregiao', () => ({}));
jest.mock('../../controllers/geral/cliente_cadastro', () => ({ ROTULOS: {} }));
jest.mock('../../services/integracao/xkeychat_vinculos', () => ({}));
jest.mock('../../controllers/financeiro/contas_receber', () => ({ acessoRecebimentos: async () => ({ permitido: false }), condicaoAcesso: () => '' }));

const cliente = require('../../controllers/geral/cliente');
const relatorio = require('../../controllers/geral/cliente_relatorio');

const req = (extra = {}) => ({ userId: 5, tipo: 'V', supervisor: 'N', query: {}, params: {}, ...extra });
const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (s) => { r.statusCode = s; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};

beforeEach(() => mockPermissoes.clear());

describe('prévia do cliente: bloco de compras', () => {
	const prever = async (vendedorDoCliente, r = req()) => {
		mockRotear = (sql) => {
			if (sql.includes('FROM cad_clie c')) return [{ codigo: 10, vendedor_id: vendedorDoCliente, ultima_compra: '2026-10-01', valor_ult_compra: 100, primeira_compra: '2025-01-01' }];
			return [];
		};
		const res = resposta();
		await cliente.resumo({ ...r, params: { id: '10' } }, res);
		return res;
	};

	test('sem a 477.01: cadeado com o caminho da 477.01, mesmo no cliente do próprio vendedor', async () => {
		const res = await prever(5);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.compras.bloqueado).toBe(true);
		expect(res.corpo.compras.mensagem).toContain('477.01');
	});

	test('com a 477.01: vê os próprios; cliente de outro vendedor (com 001.18 e 001.22) exige a 477.02', async () => {
		mockPermissoes.add('477.01');
		expect((await prever(5)).corpo.compras).toMatchObject({ ultima: '2026-10-01', valor_ultima: 100 });
		mockPermissoes.add('001.18'); mockPermissoes.add('001.22');
		const outro = await prever(9);
		expect(outro.corpo.compras.bloqueado).toBe(true);
		expect(outro.corpo.compras.mensagem).toContain('477.02');
		mockPermissoes.add('477.02');
		expect((await prever(9)).corpo.compras.ultima).toBe('2026-10-01');
	});

	test('supervisor vê sempre', async () => {
		expect((await prever(9, req({ supervisor: 'S' }))).corpo.compras.ultima).toBe('2026-10-01');
	});
});

describe('Relatório de clientes: coluna Última compra', () => {
	const emitir = async (r = req()) => {
		mockRotear = (sql) => {
			if (sql.includes('COUNT(*)')) return [{ total: 2 }];
			if (sql.includes('cad_clie.ULTIMA_COMPRA ultima_compra')) {
				return [
					{ codigo: 1, nome: 'A', vendedor_id: 5, ultima_compra: '2026-10-01', primeira_compra: '2025-01-01' },
					{ codigo: 2, nome: 'B', vendedor_id: 9, ultima_compra: '2026-09-01', primeira_compra: '2025-02-01' },
				];
			}
			return [];
		};
		const res = resposta();
		await relatorio.index(r, res);
		return res;
	};

	test('sem a 477.01: todas as datas bloqueadas', async () => {
		mockPermissoes.add('001.05');
		const res = await emitir();
		expect(res.statusCode).toBe(200);
		expect(res.corpo.data.map((c) => [c.ultima_compra, c.ultima_compra_bloqueada])).toEqual([[null, 'S'], [null, 'S']]);
		// A primeira compra continua (a 477 do desktop é só a da última)
		expect(res.corpo.data[0].primeira_compra).toBe('2025-01-01');
	});

	test('com a 477.01 e 001.18, sem a 477.02: só a data dos próprios clientes', async () => {
		['001.05', '477.01', '001.18'].forEach((p) => mockPermissoes.add(p));
		const res = await emitir();
		expect(res.corpo.data.map((c) => [c.ultima_compra, c.ultima_compra_bloqueada])).toEqual([['2026-10-01', 'N'], [null, 'S']]);
	});

	test('quem não é vendedor só precisa da 477.01', async () => {
		['001.05', '477.01'].forEach((p) => mockPermissoes.add(p));
		const res = await emitir(req({ tipo: 'F' }));
		expect(res.corpo.data.every((c) => c.ultima_compra_bloqueada === 'N')).toBe(true);
	});
});
