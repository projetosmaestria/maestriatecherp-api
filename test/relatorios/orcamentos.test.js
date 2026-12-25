process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'demo';

const mockPermissao = jest.fn();
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: (...a) => mockPermissao(...a) }));
jest.mock('../../utils/filiais_usuario', () => ({ ...jest.requireActual('../../utils/filiais_usuario'), permitidas: async () => [1] }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({ ...jest.requireActual('../../controllers/vendas/pedido_venda_parametros'), visibilidade: async () => ' AND c.FILIAL IN (1)' }));

const fontes = require('../../services/relatorios/fontes');
const { validar } = require('../../services/relatorios/definicao');

const orcamentos = fontes.obter('orcamentos');
const itens = fontes.obter('orcamentos_itens');
const conversao = fontes.obter('orcamentos_conversao');
const req = { userId: 4 };
/** Só as permissões da lista. */
const com = (...codigos) => mockPermissao.mockImplementation(async (codigo) => codigos.includes(codigo));

beforeEach(() => mockPermissao.mockReset().mockResolvedValue(true));

describe('acesso', () => {
	test.each([
		['orçamentos sem a 017.03', orcamentos, [], '017.03'],
		['itens sem a 026.01', itens, ['017.03'], '026.01'],
		['itens sem a 017.03', itens, ['026.01'], '017.03'],
		['conversão sem a 017.03', conversao, ['019.03'], '017.03'],
		['conversão sem a 019.03', conversao, ['017.03'], '019.03'],
		['conversão só com pedidos de OS', conversao, ['017.03', '019.04'], '019.03'],
	])('%s é negado', async (_, fonte, codigos, falta) => {
		com(...codigos);
		const r = await fonte.acesso(req);
		expect(r.permissao).toBe(falta);
		expect(r.negado).toContain(falta);
		expect(r.onde).toBeUndefined();
	});
	test.each([['orcamentos', orcamentos], ['itens', itens]])('%s: só a fase da tela, sem OS nem contrato, nas empresas liberadas', async (_, fonte) => {
		const onde = (await fonte.acesso(req)).onde.join(' AND ');
		expect(onde).toContain("c.TIPO IN ('1', '2')");
		expect(onde).toContain("c.SITUACAO IN ('EA', 'RE')");
		expect(onde).toContain('c.FILIAL IN (1)');
		expect(onde).not.toContain("'AI'");
	});
	test('sem a 017.13, só os orçamentos do próprio colaborador', async () => {
		com('017.03');
		expect((await orcamentos.acesso(req)).onde.join(' ')).toContain('c.VENDEDOR = 4');
	});
	test('conversão: cada fase segue a permissão "de outros vendedores" da própria tela', async () => {
		com('017.03', '017.13', '019.03');
		const [onde] = (await conversao.acesso(req)).onde;
		const [abertos, convertidos] = onde.split(') OR (c.TIPO');
		expect(abertos).not.toContain('c.VENDEDOR = 4');
		expect(convertidos).toContain('c.VENDEDOR = 4');
		expect(onde).not.toContain("'3'");
	});
	test('custo e margem pedem também a 017.42', async () => {
		com('017.03', '026.01', '009.11');
		const { permitido } = await itens.acesso(req);
		expect(['custo', 'margem_valor', 'margem', 'total'].map((k) => permitido(k))).toEqual([false, false, false, true]);
		com('017.03', '026.01', '009.11', '017.42');
		expect((await itens.acesso(req)).permitido('margem')).toBe(true);
	});
});

describe('campos e condições', () => {
	test('cancelados só quando o relatório pede', () => {
		expect(orcamentos.condicoes()).toEqual(["c.SITUACAO <> 'CA'"]);
		expect(orcamentos.condicoes({ incluir_cancelados: 'S' })).toEqual([]);
	});
	test('venda direta fica fora da conversão até o relatório pedir', () => {
		expect(conversao.condicoes()[0]).toMatch(/^NOT .*c\.DATA_PEDIDO <= c\.DATA_CADASTRO/);
		expect(conversao.condicoes({ incluir_vendas_diretas: 'S' })).toEqual([]);
	});
	test('todo campo de custo do item tem a 009.11 e está na regra da 017.42', () => {
		const deCusto = Object.entries(itens.campos()).filter(([, x]) => x.grupo === 'Custo e margem');
		expect(deCusto.map(([k]) => k)).toEqual(['custo', 'margem_valor', 'margem']);
		expect(deCusto.every(([, x]) => x.permissao === '009.11')).toBe(true);
	});
	test('os itens não oferecem o total do orçamento nem o que só existe no pedido', () => {
		const c = itens.campos();
		for (const k of ['total_geral', 'saldo', 'faturada', 'data_pedido']) expect(c[k]).toBeUndefined();
	});
	test('conversão: dias não somam e as taxas saem das somas', () => {
		const h = { hoje: '2026-12-24' };
		const base = { periodo: { data: 'data_cadastro', tipo: 'mes_atual' }, grupos: [{ campo: 'vendedor' }] };
		expect(() => validar({ ...base, totais: [{ campo: 'dias_ate_pedido', funcao: 'soma' }] }, conversao, h)).toThrow(/não pode ser somado/);
		expect(validar({ ...base, totais: [{ campo: 'taxa_valor', funcao: 'razao' }] }, conversao, h).definicao.totais).toHaveLength(1);
	});
	test('não muda os campos do assunto Pedidos', () => {
		expect(fontes.obter('pedidos').campos().pedido.rotulo).toBe('Número do pedido');
		expect(fontes.obter('pedidos_itens').filtros().pedido.rotulo).toBe('Número do pedido/orçamento');
	});
});
