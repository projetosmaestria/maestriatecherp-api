/*
 * Testes do Controle de Sucata (services/vendas/controle_sucata), sem banco: filtros com os padrões do desktop, escopo
 * do vendedor, condições da lista e do saldo anterior por data, saldo corrido em quantidade, o que cada lançamento
 * permite (com títulos no financeiro) e os dados do lançamento direto. A lista, o detalhe e a gravação foram testados
 * no banco real. Rodar: npx jest test/vendas/controle_sucata
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/controle_sucata/regras');
const catalogo = require('../../services/vendas/controle_sucata/catalogo');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const hoje = new Date(2026, 10, 19);
const usuario = (pode = {}, extra = {}) => ({ codigo: 7, prazo_meses: 0, pode: { outros_vendedores: true, ...pode }, ...extra });
const banco = { PRI: 'pri', PUB: 'pub' };
const f = (q = {}, u = usuario()) => regras.normalizarFiltros(q, { usuario: u, hoje });

describe('filtros', () => {
	test('padrões do desktop: mês atual pelo vencimento, os dois tipos, crédito e débito, todos os aceites', () => {
		expect(f()).toMatchObject({
			data: 'vencimento', de: '2026-11-01', ate: '2026-11-19', vendedor: 0, cliente: 0, aceite: 'todos',
			tipos: ['FATURAMENTO', 'LANCAMENTO_DIRETO'], movimentos: ['CREDITO', 'DEBITO'], qtd_entrada_ate: 9999999.99, valor_saida_de: 0,
		});
	});
	test('sem a 464.10 o vendedor é o próprio usuário; prazo limita a data inicial', () => {
		expect(f({ vendedor: 3 }, usuario({ outros_vendedores: false })).vendedor).toBe(7);
		expect(f({ de: '2024-01-01' }, usuario({}, { prazo_meses: 2 })).de).toBe('2026-09-19');
	});
	test('faixas com vírgula e validações', () => {
		expect(f({ qtd_saida_de: '1.500,5', data: 'faturamento' })).toMatchObject({ qtd_saida_de: 1500.5, data: 'faturamento' });
		expect(falha(() => f({ de: '2026-11-20', ate: '2026-11-01' })).message).toMatch(/maior que a final/);
		expect(falha(() => f({ valor_entrada_de: 'x' })).status).toBe(422);
	});
});

describe('condições', () => {
	test('faixas de valor e quantidade por movimento, período pela data escolhida, sem a linha de saldo anterior', () => {
		const c = regras.condicoes(f(), { banco });
		expect(c.sql).toMatch(/TIPO_DOCUMENTO <> 'SALDO_ANTERIOR'/);
		expect(c.sql).toMatch(/ls.QUANTIDADE BETWEEN :qtd_entrada_de AND :qtd_entrada_ate/);
		expect(c.sql).toMatch(/ls.DATA_VENCIMENTO_ALTERADO BETWEEN :de AND :ate/);
		expect(c.params.aceite).toBeUndefined();
		expect(regras.condicoes(f({ data: 'lancamento', aceite: 'N' }), { banco })).toMatchObject({ params: { aceite: 'N' } });
		expect(regras.condicoes(f({ data: 'lancamento' }), { banco }).sql).toMatch(/DATE\(ls.DATA_LANCAMENTO\) BETWEEN/);
	});
	test('texto só por parâmetro; saldo anterior pela mesma data, cliente, vendedor e empresa', () => {
		const c = regras.condicoes(f({ texto: "o'neil" }), { banco });
		expect(c.sql).not.toMatch(/o'neil/);
		expect(c.params.texto).toBe("%o'neil%");
		const a = regras.condicoesSaldoAnterior(f({ cliente: 9, vendedor: 3, empresa: 2, data: 'faturamento' }));
		expect(a.sql).toMatch(/ls.DATA_FATURAMENTO < :de/);
		expect(a.params).toEqual({ de: '2026-11-01', cliente: 9, vendedor: 3, empresa: 2 });
		expect(a.sql).not.toMatch(/ACEITE/);
	});
});

test('saldo corrido em quantidade, com os totais de quantidade e valor', () => {
	expect(regras.saldoCorrido(10, [
		{ movimento: 'CREDITO', quantidade: 100, valor: 250 }, { movimento: 'DEBITO', quantidade: 30.5, valor: 76.25 },
	])).toEqual({ saldos: [110, 79.5], qtd_creditos: 100, qtd_debitos: 30.5, valor_creditos: 250, valor_debitos: 76.25, final: 79.5 });
});

test('relatório por cliente: saldo anterior e saldo corrido de cada cliente, na ordem recebida', () => {
	const r = regras.saldoPorCliente([
		{ cliente: 7, cliente_nome: 'Alfa', movimento: 'DEBITO', quantidade: 147.5, valor: 147.5 },
		{ cliente: 7, cliente_nome: 'Alfa', movimento: 'CREDITO', quantidade: 147.5, valor: 147.5 },
		{ cliente: 3, cliente_nome: 'Beta', movimento: 'CREDITO', quantidade: 10, valor: 20 },
	], new Map([[3, 5]]));
	expect(r.saldos).toEqual([-147.5, 0, 15]);
	expect(r.grupos).toEqual([
		{ cliente: 7, nome: 'Alfa', linhas: 2, saldo_anterior: 0, qtd_creditos: 147.5, qtd_debitos: 147.5, valor_creditos: 147.5, valor_debitos: 147.5, saldo_final: 0 },
		{ cliente: 3, nome: 'Beta', linhas: 1, saldo_anterior: 5, qtd_creditos: 10, qtd_debitos: 0, valor_creditos: 20, valor_debitos: 0, saldo_final: 15 },
	]);
	expect(regras.saldoPorCliente([])).toEqual({ saldos: [], grupos: [] });
});

describe('o que o lançamento permite', () => {
	const l = (x) => ({ tipo_documento: 'LANCAMENTO_DIRETO', aceite: 'N', titulos: 0, titulos_baixados: 0, ...x });
	test('direto sem financeiro: alterar, excluir, aceitar e o vencimento', () => {
		expect(regras.situacao(l())).toEqual({ alterar: true, excluir: true, alterar_vencimento: true, aceitar: true, estornar_aceite: false });
		expect(regras.situacao(l({ aceite: 'S' }))).toEqual({ alterar: true, excluir: false, alterar_vencimento: true, aceitar: false, estornar_aceite: true });
	});
	test('com conta a pagar/receber: não altera nem exclui; baixada: nem o vencimento', () => {
		expect(regras.situacao(l({ titulos: 1 }))).toMatchObject({ alterar: false, excluir: false, alterar_vencimento: true });
		expect(regras.motivoRecusa('alterar', l({ titulos: 1 }))).toMatch(/exclua o título no financeiro/);
		expect(regras.situacao(l({ titulos: 1, titulos_baixados: 1 })).alterar_vencimento).toBe(false);
		expect(regras.motivoRecusa('alterar_vencimento', l({ titulos: 1, titulos_baixados: 1 }))).toMatch(/baixado/);
	});
	test('faturamento: só o vencimento', () => {
		expect(regras.situacao(l({ tipo_documento: 'FATURAMENTO', aceite: 'S' }))).toEqual({ alterar: false, excluir: false, alterar_vencimento: true, aceitar: false, estornar_aceite: false });
		expect(regras.motivoRecusa('aceitar', l({ tipo_documento: 'FATURAMENTO' }))).toMatch(/lançamentos diretos/);
	});
});

describe('lançamento direto', () => {
	test('obrigatórios do desktop numa mensagem só', () => {
		expect(falha(() => regras.normalizarLancamento({})).message)
			.toBe('Informe a empresa, a descrição, débito ou crédito, o valor (maior que zero), a quantidade (maior que zero), o cliente, a data do lançamento, o vencimento.');
	});
	test('normaliza números com vírgula, cotação e textos', () => {
		expect(regras.normalizarLancamento({
			empresa: '1', cliente: '9', vendedor: '', movimento: 'debito', quantidade: '120,5', valor: '301,25', valor_cotacao: '2,50',
			utilizar_cotacao: 'S', data: '2026-11-19', vencimento: '2026-12-19', descricao: ' Retirada ', observacao: '',
		})).toEqual({
			empresa: 1, cliente: 9, vendedor: 0, movimento: 'DEBITO', quantidade: 120.5, valor: 301.25, valor_cotacao: 2.5, utilizar_cotacao: true,
			data: '2026-11-19', vencimento: '2026-12-19', descricao: 'Retirada', observacao: '',
		});
	});
});

test('só a data ordena; seleção', () => {
	expect(Object.values(catalogo.colunas()).filter((c) => c.ordem).map((c) => c.ordem)).toEqual(['data']);
	expect(regras.codigos('2,2,5')).toEqual([2, 5]);
	expect(regras.direcao({ ordem: '[{"campo":"data","ordem":"desc"}]' })).toBe('desc');
});
