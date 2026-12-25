process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'demo';

const mockPermissao = jest.fn();
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: (...a) => mockPermissao(...a) }));
const mockFiliais = jest.fn();
jest.mock('../../utils/filiais_usuario', () => ({
	...jest.requireActual('../../utils/filiais_usuario'), permitidas: () => mockFiliais(), condicao: async (req, coluna) => ` AND ${coluna} IN (${(await mockFiliais()).join(',') || 0})`,
}));

const controller = require('../../controllers/compra/movimentacao_estoque');
const fonte = require('../../services/relatorios/fontes').obter('estoque_movimentos');
const { validar } = require('../../services/relatorios/definicao');
const { catalogoPublico } = require('../../utils/filtro_avancado');

const req = { userId: 4 };
const setores = jest.spyOn(controller.comum, 'setoresDoUsuario');

beforeEach(() => {
	mockPermissao.mockReset().mockResolvedValue(true);
	mockFiliais.mockReset().mockResolvedValue([1]);
	setores.mockReset().mockResolvedValue(null);
});

describe('acesso', () => {
	test('sem a 051.01 é negado', async () => {
		mockPermissao.mockImplementation(async (codigo) => codigo !== '051.01');
		const r = await fonte.acesso(req);
		expect(r.permissao).toBe('051.01');
		expect(r.onde).toBeUndefined();
	});
	test('só os setores das empresas liberadas e os vinculados ao colaborador', async () => {
		expect((await fonte.acesso(req)).onde).toEqual(['s.FILIAL IN (1)']);
		setores.mockResolvedValue([3, 5]);
		expect((await fonte.acesso(req)).onde).toEqual(['s.FILIAL IN (1)', 's.CODIGO IN (3,5)']);
	});
	test('sem empresa liberada, avisa', async () => {
		mockFiliais.mockResolvedValue([]);
		expect((await fonte.acesso(req)).aviso).toContain('Nenhuma empresa');
	});
});

describe('campos e condições', () => {
	test('só o que mexeu no estoque: sem cancelado, sem quantidade zero e com setor', () => {
		const onde = fonte.condicoes().join(' AND ');
		expect(onde).toContain("IFNULL(m.CANCELADA, 'N') = 'N'");
		expect(onde).toContain("IN ('E', 'S')");
		expect(onde).toContain('m.QUANTIDADE <> 0');
		expect(fonte.de()).toMatch(/\n\s*JOIN \S+\.setores s/);
	});
	test('todo campo de custo, na coluna e no filtro, pede a 009.11', () => {
		const deCusto = Object.values(fonte.campos()).filter((x) => /CUSTO/.test(x.sql));
		expect(deCusto).toHaveLength(4);
		expect(deCusto.every((x) => x.permissao === '009.11')).toBe(true);
		const semPermissao = catalogoPublico(fonte.filtros(), (k, x) => !x.permissao).map((x) => x.campo);
		for (const k of ['sem_custo', 'custo_mvto', 'valor_total', 'custo_produto']) expect(semPermissao).not.toContain(k);
	});
	test('as junções do documento só entram quando um campo pede', () => {
		expect(fonte.de()).not.toMatch(/cad_nf|movinterno|ace_hist/);
		expect(fonte.de(new Set(['acerto']))).toContain('ace_hist');
		for (const [k, x] of Object.entries(fonte.campos())) {
			const usa = { nota: /\bn\./, interno: /\bi\./, acerto: /\bah\./ };
			for (const [juncao, regra] of Object.entries(usa)) if (regra.test(`${x.sql} ${x.chave || ''}`)) expect([k, x.precisa]).toEqual([k, juncao]);
		}
	});
	test('nenhum filtro depende dos setores escolhidos na tela', () => {
		for (const x of Object.values(fonte.filtros())) expect(String(x.sql)).not.toContain(':setores');
	});
	test('custo unitário não soma', () => {
		expect(() => validar({ periodo: { data: 'data', tipo: 'mes_atual' }, grupos: [{ campo: 'tipo' }], totais: [{ campo: 'custo_medio', funcao: 'soma' }] }, fonte, { hoje: '2026-12-24' })).toThrow(/não pode ser somado/);
	});
});
