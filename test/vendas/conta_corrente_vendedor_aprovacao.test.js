/*
 * Aprovação do pedido pela conta corrente do vendedor (464.11), sem banco: limite de cada item, saldo do pedido, margem,
 * conferência dos créditos, o que retira a aprovação na edição do pedido e as recusas das rotas.
 */
const calculo = require('../../services/vendas/conta_corrente_vendedor/aprovacao_calculo');

let mockDados;
let mockRegistro;
let mockPermitidas;
jest.mock('../../databases/sq_principal', () => ({ transaction: jest.fn(async (rotina) => rotina('T')) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/conta_corrente_vendedor/aprovacao', () => ({
	ler: jest.fn(async () => mockDados), gravar: jest.fn(async () => 1), retirar: jest.fn(async () => 1), observacaoDoLancamento: jest.fn(() => 'obs'),
}));
jest.mock('../../controllers/vendas/pedido_venda_acoes', () => ({
	interno: {
		registroDaRota: jest.fn(async (req, res) => { if (!mockRegistro) { res.status(404).json({ message: 'Registro de venda não encontrado.' }); return null; } return mockRegistro; }),
		nomeRegistro: (r) => `pedido ${r.codigo}`,
	},
}));
jest.mock('../../controllers/vendas/pedido_venda', () => ({
	interno: {
		PERMISSAO: { novo: { caminho: 'Colaboradores &gt; Aba Venda e Faturamento &gt; x' } }, SITUACOES: { CA: 'Cancelado', FI: 'Faturado' }, LOG: { tabela: 'cad_orca', rotulos: {} },
		pode: jest.fn(async (p) => mockPermitidas.includes(p.codigo)),
		semPermissao: (res, acao, p) => res.status(403).json({ message: acao, codigo: p.codigo }),
		entidade: () => 'Pedido de venda', paraLatin1: (t) => String(t), apelidoUsuario: async () => ({ apelido: 'ANA' }), ehContrato: (r) => String(r.tipo) === '4',
	},
}));
const aprovacao = require('../../services/vendas/conta_corrente_vendedor/aprovacao');
const auditoria = require('../../utils/auditoria');
const rota = require('../../controllers/vendas/pedido_venda_conta_corrente');

const bruto = (extra = {}) => ({ id: 1, produto: 10, quantidade: 10, unitario: 9, preco_tabela: 10, desconto: 5, fator_val: 1, fator_qtde: 1, tabela_preco: 1, ...extra });

describe('contas da aprovação', () => {
	test('limite = diferença abaixo da tabela, com o desconto do item', () => {
		expect(calculo.item(bruto())).toMatchObject({ tabela: 100, venda: 85, diferenca: -15, limite: 15, motivo: '' });
	});
	test('item acima da tabela, sem preço de tabela, fora das tabelas da empresa ou faturado não recebe crédito', () => {
		expect(calculo.item(bruto({ unitario: 12, desconto: 0 }))).toMatchObject({ diferenca: 20, limite: 0, motivo: 'acima' });
		expect(calculo.item(bruto({ preco_tabela: 0 }))).toMatchObject({ diferenca: 0, limite: 0, motivo: 'sem_tabela' });
		expect(calculo.item(bruto(), { tabelas: new Set([2]) })).toMatchObject({ diferenca: 0, limite: 0, motivo: 'tabela_fora' });
		expect(calculo.item(bruto({ faturada: 10 }))).toMatchObject({ limite: 0, motivo: 'faturado' });
	});
	test('valor bruto do item: o desconto não entra no débito nem no limite', () => {
		expect(calculo.item(bruto(), { brutoItem: true })).toMatchObject({ diferenca: -10, limite: 10 });
	});
	test('saldo do pedido e margem depois do crédito', () => {
		const itens = [calculo.item(bruto()), calculo.item(bruto({ id: 2, unitario: 10.5, desconto: 0 }))];
		expect(calculo.saldoDoPedido(itens, 3)).toBe(-7);
		expect(calculo.margem(itens, 100, 10)).toBe(45);
		expect(calculo.margem([calculo.item(bruto({ preco_tabela: 0 }))], 10)).toBeNull();
	});
	test('conferência dos créditos: acima do limite, item repetido ou de fora, inválido e tudo zero', () => {
		const itens = [calculo.item(bruto())];
		expect(calculo.conferirCreditos([{ id: 1, valor: 15 }], itens)).toEqual({ creditos: [{ id: 1, valor: 15 }], total: 15, erros: [] });
		expect(calculo.conferirCreditos([{ id: 1, valor: 15.01 }], itens).erros[0]).toMatch(/vai até R\$ 15,00/);
		expect(calculo.conferirCreditos([{ id: 1, valor: 1 }, { id: 1, valor: 1 }], itens).erros).toHaveLength(1);
		expect(calculo.conferirCreditos([{ id: 9, valor: 1 }], itens).erros).toHaveLength(1);
		for (const valor of [-1, 'abc', undefined]) expect(calculo.conferirCreditos([{ id: 1, valor }], itens).erros[0]).toMatch(/inválido/);
		for (const lista of [[], null, [{ id: 1, valor: 0 }]]) expect(calculo.conferirCreditos(lista, itens).erros[0]).toMatch(/ao menos um item/);
	});
	test('edição: só produto, unidade, quantidade, preço ou desconto retiram a aprovação', () => {
		const linha = { sequencia: 1, produto: 10, item_unid: 1, quantidade: 10, unitario: 9.12345, preco_tabela: 10, desconto: 5 };
		expect(calculo.itensMudaram([linha], [{ ...linha, unitario: 9.1235, desconto: 5.01, complemento: 'x' }])).toBe(false);
		for (const m of [{ produto: 11 }, { item_unid: 2 }, { quantidade: 11 }, { unitario: 9.13 }, { preco_tabela: 10.5 }, { desconto: 6 }, { sequencia: 2 }]) {
			expect(calculo.itensMudaram([linha], [{ ...linha, ...m }])).toBe(true);
		}
		expect(calculo.itensMudaram([linha], [linha, { ...linha, sequencia: 2 }])).toBe(true);
	});
});

describe('rotas', () => {
	const resposta = () => {
		const res = { headersSent: false, statusCode: 200 };
		res.status = (s) => { res.statusCode = s; return res; };
		res.json = (corpo) => { res.body = corpo; return res; };
		return res;
	};
	const chamar = async (nome, body = {}) => { const res = resposta(); await rota[nome]({ params: { id: '50' }, body, userId: 1 }, res); return res; };
	const credito = { itens: [{ id: 1, valor: 10 }] };
	beforeEach(() => {
		jest.clearAllMocks();
		mockPermitidas = ['464.11'];
		mockRegistro = { codigo: 50, tipo: '1', situacao: 'AI' };
		const itens = [{ ...calculo.item(bruto()), sequencia: 1 }];
		mockDados = { registro: { codigo: 50 }, vendedor: {}, itens, aprovacao: null, custo: 60, avisos: [], faturado: false, saldo: { pedido: -15 }, limite: 15, margem_minima: 0 };
	});
	const aprovada = () => ({ total: 10, usuario_nome: 'Ana', observacao: '', itens: new Map([[1, 10]]) });

	test('sem a 464.11: 403 nas três rotas, nada gravado', async () => {
		mockPermitidas = [];
		for (const nome of ['consultar', 'aprovar', 'retirar']) expect((await chamar(nome, credito)).statusCode).toBe(403);
		expect(aprovacao.gravar).not.toHaveBeenCalled();
		expect(aprovacao.retirar).not.toHaveBeenCalled();
	});
	test('custo e margem só com a 464.13', async () => {
		expect((await chamar('consultar')).body).toMatchObject({ margem: null, pode_gravar: true });
		expect(JSON.stringify((await chamar('consultar')).body)).not.toMatch(/"custo"/);
		mockPermitidas.push('464.13');
		expect((await chamar('consultar')).body.margem).toMatchObject({ custo: 60, antes: 40 });
	});
	test('aprova, grava e registra no log', async () => {
		const res = await chamar('aprovar', credito);
		expect(res.statusCode).toBe(200);
		expect(aprovacao.gravar).toHaveBeenCalledWith('T', expect.objectContaining({ codigo: 50, usuario: 1, creditos: [{ id: 1, valor: 10 }] }));
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});
	test('registro de outra empresa ou vendedor: 404', async () => {
		mockRegistro = null;
		expect((await chamar('aprovar', credito)).statusCode).toBe(404);
	});
	test('cancelado, faturado, contrato ou sem débito: 409', async () => {
		for (const r of [{ situacao: 'CA' }, { situacao: 'FI' }, { tipo: '4' }]) {
			mockRegistro = { codigo: 50, tipo: '1', situacao: 'AI', ...r };
			expect((await chamar('aprovar', credito)).statusCode).toBe(409);
		}
		mockRegistro = { codigo: 50, tipo: '1', situacao: 'AI' };
		mockDados.saldo.pedido = 2;
		expect((await chamar('aprovar', credito)).statusCode).toBe(409);
		expect(aprovacao.gravar).not.toHaveBeenCalled();
	});
	test('margem abaixo da mínima pede confirmação, sem o número para quem não vê a margem', async () => {
		mockDados.margem_minima = 35;
		const res = await chamar('aprovar', credito);
		expect(res.statusCode).toBe(422);
		expect(res.body.codigo).toBe('margem_minima');
		expect(res.body.message).not.toMatch(/\d/);
		expect((await chamar('aprovar', { ...credito, confirmar_margem: true })).statusCode).toBe(200);
	});
	test('faturado em parte: crédito já lançado não muda nem sai; sem crédito, ainda aprova', async () => {
		mockDados.faturado = true;
		expect((await chamar('aprovar', credito)).statusCode).toBe(200);
		mockDados.aprovacao = aprovada();
		expect((await chamar('aprovar', credito)).statusCode).toBe(409);
		expect((await chamar('retirar')).statusCode).toBe(409);
	});
	test('retirar: com aprovação sai e vai para o log; sem ela, 409', async () => {
		expect((await chamar('retirar')).statusCode).toBe(409);
		mockDados.aprovacao = aprovada();
		expect((await chamar('retirar')).statusCode).toBe(200);
		expect(aprovacao.retirar).toHaveBeenCalledWith('T', 50);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});
});
