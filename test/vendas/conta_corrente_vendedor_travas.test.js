/*
 * Travas da conta corrente do vendedor no orçamento, no pedido e na OS: frete FOB obrigatório e saldo além do limite
 * (019.34), com a mesma conta do lançamento ao faturar (services/vendas/conta_corrente_vendedor/saldo.js). SQL falso.
 * Rodar: npx jest test/vendas/conta_corrente_vendedor_travas.test.js
 */
const banco = {};
jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'pri', PUB: () => 'pub', moeda: String,
	consultar: jest.fn(async (sql) => {
		if (/\.empresas/.test(sql)) return [banco.empresa];
		if (/\.cad_vend/.test(sql)) return [banco.vendedor];
		if (/\.transacoes/.test(sql)) return banco.transacao ? [banco.transacao] : [];
		if (/transacao_ccv/.test(sql)) return banco.lista;
		if (/tabela_conta_corrente_vendedor/.test(sql)) return banco.tabelas;
		if (/descont_conta_corrente/.test(sql)) return [{ p: banco.forma }];
		return [];
	}),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S' }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]) }));
jest.mock('../../services/vendas/bloqueio_venda/conferencia', () => ({ conferirEtapa: jest.fn() }));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({ estoqueReal: {} }));

const helper = require('../../utils/helper.util');
const travas = require('../../controllers/vendas/pedido_venda_travas');
const saldo = require('../../services/vendas/conta_corrente_vendedor/saldo');

let permitidas;
beforeEach(() => {
	permitidas = [];
	helper.verificarPermissao.mockImplementation(async (c) => permitidas.includes(c));
	Object.assign(banco, {
		empresa: { CCV_VALOR_INFERIOR_TABELA: 'S', CCV_VALIDAR_FRETE_FOB: 'S', CCV_VALOR_MINIMO_ISENCAO_FRETE: 1000, CCV_PERCENTUAL_LIMITE_FRETE: 4 },
		vendedor: { SALDO_CONTA_CORRENTE: -150, LIMITE_CONTA_CORRENTE_NEGATIVO: 100, CALCULO_CONTA_CORRENTE_ATIVA: 'S', GRAVAR_ORCAMENTO_SALDO_NEGATIVO: 'N' },
		transacao: { gera_financeiro: 'S', brinde: 'N' }, lista: [], tabelas: [], forma: 0,
	});
});
const cab = (extra = {}) => ({ FILIAL: 1, VENDEDOR: 7, FORMA_PAGAMENTO: 2, TRANSACAO: 5, FRETE: 'C', VALOR_FRETE: 0, ...extra });
const item = (extra = {}) => ({ produto: 10, quantidade: 10, unitario: 9, preco_tabela: 10, desconto: 0, fator_val: 1, fator_qtde: 1, tabela_preco: 1, ...extra });

describe('frete FOB', () => {
	const conferir = async (c, total, req = { userId: 3 }) => { const erros = []; await travas.freteFob(req, { cab: cab(c), total }, erros); return erros; };
	test('abaixo do valor mínimo exige FOB', async () => {
		expect((await conferir({}, 999.99))[0]).toMatch(/valor mínimo de R\$ 1\.000,00.*FOB/);
		expect(await conferir({}, 1000)).toEqual([]);
	});
	test('o limite é percentual do valor da venda sem o frete', async () => {
		expect(await conferir({ VALOR_FRETE: 80 }, 2080)).toEqual([]); // 4%
		expect((await conferir({ VALOR_FRETE: 100 }, 2100))[0]).toMatch(/passa de 4,00%/); // 5%
	});
	test('FOB, sem frete e transporte próprio são aceitos; terceiros não', async () => {
		for (const FRETE of ['F', 'S', 'R', 'D', '', null]) expect(await conferir({ FRETE }, 10)).toEqual([]);
		for (const FRETE of ['C', 'T']) expect(await conferir({ FRETE }, 10)).toHaveLength(1);
	});
	test('não confere: parâmetro ou conta corrente desligados, vendedor sem o cálculo ou dentro do limite', async () => {
		const casos = [() => { banco.empresa.CCV_VALIDAR_FRETE_FOB = 'N'; }, () => { banco.empresa.CCV_VALIDAR_FRETE_FOB = 'S'; banco.empresa.CCV_VALOR_INFERIOR_TABELA = 'N'; },
			() => { banco.empresa.CCV_VALOR_INFERIOR_TABELA = 'S'; banco.vendedor.CALCULO_CONTA_CORRENTE_ATIVA = 'N'; },
			() => { banco.vendedor.CALCULO_CONTA_CORRENTE_ATIVA = 'S'; banco.vendedor.SALDO_CONTA_CORRENTE = -100; }];
		for (const preparar of casos) { preparar(); expect(await conferir({}, 10)).toEqual([]); }
	});
	test('no aplicativo a mensagem diz onde mudar', async () => {
		expect((await conferir({}, 10, { userId: 3, origemAuditoria: 'APP' }))[0]).toMatch(/SAX Web/);
	});
});

describe('saldo além do limite', () => {
	const conferir = async ({ req = { userId: 3 }, corpo = {}, itens = [item()], credito = 0, c = {}, ...o } = {}) => {
		const erros = [];
		const conf = travas.nova(corpo);
		const carregar = jest.fn(async () => ({ itens, credito }));
		await travas.limiteVendedor(req, conf, { cab: cab(c), produtos: 90, carregar, ...o }, erros);
		return { erros: erros.join(' '), chaves: conf.confirmar.map((x) => x.chave), log: conf.log.join(' '), carregar };
	};
	const livre = { erros: '', chaves: [], log: '' };

	test('ao gravar barra quem não é supervisor, mesmo com a 019.34', async () => {
		permitidas = ['019.34'];
		expect((await conferir()).erros).toMatch(/Só um supervisor grava/);
	});
	test('o valor do saldo só aparece para quem pode vê-lo', async () => {
		expect((await conferir()).erros).not.toMatch(/R\$/);
		expect((await conferir({ req: { userId: 7 } })).erros).toMatch(/-R\$ 160,00.*R\$ 100,00/);
		permitidas = ['464.10'];
		expect((await conferir()).erros).toMatch(/-R\$ 160,00/);
	});
	test('supervisor confirma e fica no log', async () => {
		const req = { userId: 3, supervisor: 'S' };
		expect((await conferir({ req })).chaves).toEqual(['limite_vendedor']);
		const r = await conferir({ req, corpo: { confirmacoes: ['limite_vendedor'] } });
		expect(r).toMatchObject({ erros: '', chaves: [] });
		expect(r.log).toMatch(/gravado.*160,00.*100,00/);
	});
	test('vendedor liberado no cadastro grava sem perguntar, mas não finaliza sem a 019.34', async () => {
		banco.vendedor.GRAVAR_ORCAMENTO_SALDO_NEGATIVO = 'S';
		const r = await conferir();
		expect(r).toMatchObject({ erros: '', chaves: [] });
		expect(r.log).toMatch(/gravado/);
		expect((await conferir({ finalizar: true })).erros).toMatch(/019\.34/);
	});
	test('finalizar pela lista: 019.34 confirma; sem ela, recusa', async () => {
		const o = { gravando: false, finalizar: true };
		expect((await conferir(o)).erros).toMatch(/019\.34.*aprovação do crédito/);
		permitidas = ['019.34'];
		expect((await conferir(o)).chaves).toEqual(['limite_vendedor']);
		expect((await conferir({ ...o, corpo: { confirmacoes: ['limite_vendedor'] } })).log).toMatch(/finalizado/);
	});
	test('a confirmação enviada sem a permissão não libera', async () => {
		expect((await conferir({ gravando: false, finalizar: true, corpo: { confirmacoes: ['limite_vendedor'] } })).erros).toMatch(/019\.34/);
	});
	test('passa: venda sem débito, dentro do limite, crédito que cobre e frete lançado', async () => {
		expect(await conferir({ itens: [item({ unitario: 10 })] })).toMatchObject(livre);
		expect(await conferir({ credito: 10 })).toMatchObject(livre);
		banco.empresa.CCV_FRETE = 'S';
		expect(await conferir({ c: { VALOR_FRETE: 10 } })).toMatchObject(livre);
		banco.empresa.CCV_FRETE = 'N';
		expect((await conferir({ c: { VALOR_FRETE: 10 } })).erros).not.toBe('');
		banco.vendedor.SALDO_CONTA_CORRENTE = -90;
		expect(await conferir()).toMatchObject(livre); // -100 = o limite
	});
	test('crédito parcial não basta e o retirado é avisado', async () => {
		expect((await conferir({ credito: 5, retirado: 0 })).erros).not.toBe('');
		expect((await conferir({ retirado: 10 })).erros).toMatch(/crédito de R\$ 10,00.*deixa de valer/);
	});
	test('conta desligada ou vendedor sem o cálculo: nem lê os itens', async () => {
		banco.vendedor.CALCULO_CONTA_CORRENTE_ATIVA = 'N';
		const r = await conferir();
		expect(r).toMatchObject(livre);
		expect(r.carregar).not.toHaveBeenCalled();
	});
	test('item reprovado, de tabela fora da lista e transação que não lança ficam fora', async () => {
		expect(await conferir({ itens: [item({ aprovado: 'R' })] })).toMatchObject(livre);
		banco.empresa.CCV_UTILIZAR_TABELAS_PRECO = 'S'; banco.tabelas = [{ id: 9 }];
		expect(await conferir()).toMatchObject(livre);
		banco.empresa.CCV_UTILIZAR_TABELAS_PRECO = 'N'; banco.empresa.UTILIZAR_TODAS_TRANSACOES_CCV = 'N';
		expect(await conferir()).toMatchObject(livre);
		banco.lista = [{ ID: 1 }];
		expect((await conferir()).erros).not.toBe('');
	});
});

describe('conta igual à do lançamento', () => {
	const mov = async (dados) => saldo.movimento(await saldo.contexto({ filial: 1, vendedor: 7, forma: 2, transacao: 5 }), { itens: [item()], ...dados });
	test('diferenças, frete (sem o seguro) e desconto da forma de pagamento', async () => {
		Object.assign(banco.empresa, { CCV_FRETE: 'S', CCV_EXIBIR_FRETE_PEDIDO: 'N' });
		banco.forma = 2;
		expect(await mov({ frete: 3, produtos: 100 })).toEqual({ venda: -10, frete: 3, pedido: -7, desconto_forma: 2 });
	});
	test('sem financeiro não há desconto da forma; brinde é débito do valor inteiro', async () => {
		banco.forma = 2;
		banco.transacao = { gera_financeiro: 'N', brinde: 'S' };
		expect(await mov({ produtos: 100 })).toMatchObject({ pedido: 0, desconto_forma: 0 });
		banco.empresa.CCV_BRINDES = 'S';
		expect(await mov({ produtos: 100 })).toMatchObject({ pedido: -90, desconto_forma: 0 });
	});
	test('unidade de venda com fator', async () => {
		expect((await mov({ itens: [item({ quantidade: 24, fator_qtde: 12, fator_val: 12 })] })).venda).toBe(-24);
	});
});
