/*
 * Testes da Conta Corrente do Vendedor (services/vendas/conta_corrente_vendedor), sem banco: filtros com os padrões do
 * desktop, escopo do vendedor, prazo do usuário, condições da lista, saldo corrido, o que cada lançamento permite e os
 * dados do lançamento direto. A lista, o detalhe e a gravação (com o saldo do vendedor) foram testados no banco real.
 * Rodar: npx jest test/vendas/conta_corrente_vendedor
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/conta_corrente_vendedor/regras');
const catalogo = require('../../services/vendas/conta_corrente_vendedor/catalogo');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const hoje = new Date(2026, 10, 19);
const usuario = (pode = {}, extra = {}) => ({ codigo: 7, departamento: 3, prazo_meses: 0, pode: { outros_vendedores: true, ...pode }, ...extra });
const banco = { PRI: 'pri', PUB: 'pub' };

describe('normalizarFiltros', () => {
	test('padrões do desktop: mês atual pela data do faturamento, todos os tipos, crédito e débito, só aceitos', () => {
		expect(regras.normalizarFiltros({}, { usuario: usuario(), hoje })).toEqual({
			texto: '', empresa: 0, vendedor: 0, data: 'faturamento', de: '2026-11-01', ate: '2026-11-19', data_minima: '',
			numero_faturamento: '', cliente: 0, fornecedor: 0, entrada_de: 0, entrada_ate: 9999999.99, saida_de: 0, saida_ate: 9999999.99,
			tipos: ['FATURAMENTO', 'FRETE', 'DESCONTO', 'CONHECIMENTO_FRETE', 'BRINDE', 'LANCAMENTO_DIRETO'], movimentos: ['CREDITO', 'DEBITO'], aceite: 'S',
		});
	});
	test('sem a 464.10 o vendedor é sempre o próprio usuário', () => {
		expect(regras.normalizarFiltros({ vendedor: 99 }, { usuario: usuario({ outros_vendedores: false }), hoje }).vendedor).toBe(7);
		expect(regras.normalizarFiltros({ vendedor: 99 }, { usuario: usuario(), hoje }).vendedor).toBe(99);
	});
	test('o prazo do usuário (meses) limita a data inicial', () => {
		const f = regras.normalizarFiltros({ de: '2025-01-01', ate: '2026-11-19' }, { usuario: usuario({}, { prazo_meses: 3 }), hoje });
		expect(f).toMatchObject({ de: '2026-08-19', data_minima: '2026-08-19' });
	});
	test('listas, faixas com vírgula e validações', () => {
		const f = regras.normalizarFiltros({ tipos: 'FRETE,XPTO,FRETE', movimentos: 'DEBITO', aceite: 'todos', saida_de: '1.234,50', data: 'lancamento' }, { usuario: usuario(), hoje });
		expect(f).toMatchObject({ tipos: ['FRETE'], movimentos: ['DEBITO'], aceite: 'todos', saida_de: 1234.5, data: 'lancamento' });
		expect(falha(() => regras.normalizarFiltros({ de: '2026-11-20', ate: '2026-11-01' }, { usuario: usuario(), hoje })).message).toMatch(/maior que a final/);
		expect(falha(() => regras.normalizarFiltros({ de: '2026-02-30' }, { usuario: usuario(), hoje })).message).toMatch(/inicial/);
		expect(falha(() => regras.normalizarFiltros({ entrada_de: 'abc' }, { usuario: usuario(), hoje })).status).toBe(422);
	});
});

describe('condicoes', () => {
	const f = (q = {}) => regras.normalizarFiltros(q, { usuario: usuario(), hoje });
	test('padrão: sem a linha de saldo anterior, faixas por movimento, tipos, aceitos e o período pela data do faturamento', () => {
		const c = regras.condicoes(f(), { banco });
		expect(c.sql).toMatch(/TIPO_DOCUMENTO <> 'SALDO_ANTERIOR'/);
		expect(c.sql).toMatch(/TIPO_MOVIMENTO = 'CREDITO' AND lcc.VALOR BETWEEN :entrada_de AND :entrada_ate/);
		expect(c.sql).toMatch(/COALESCE\(lcc.DATA_FATURAMENTO, DATE\(lcc.DATA_LANCAMENTO\)\) BETWEEN :de AND :ate/);
		expect(c.params).toMatchObject({ aceite: 'S', de: '2026-11-01', ate: '2026-11-19' });
		expect(c.sql).not.toMatch(/DEPARTAMENTO_ID/);
	});
	test('todos os vendedores sem a 464.15: só os do departamento do usuário', () => {
		const c = regras.condicoes(f(), { banco, departamento: 3 });
		expect(c.sql).toMatch(/IN \(SELECT CODIGO FROM pub.cad_vend WHERE DEPARTAMENTO_ID = :departamento\)/);
		expect(regras.condicoes(f({ vendedor: 5 }), { banco, departamento: 3 }).sql).not.toMatch(/DEPARTAMENTO_ID/);
	});
	test('texto com parâmetro (sem SQL montado com o texto), nenhum tipo ou movimento = nada', () => {
		const c = regras.condicoes(f({ texto: "d'água" }), { banco });
		expect(c.sql).not.toMatch(/d'água/);
		expect(c.params.texto).toBe("%d'água%");
		expect(c.sql).toMatch(/fatur_refer/);
		expect(regras.condicoes({ ...f(), tipos: [], movimentos: [] }, { banco }).sql).toMatch(/0 = 1/);
		expect(regras.condicoes(f({ aceite: 'todos' }), { banco }).params.aceite).toBeUndefined();
	});
});

describe('saldo', () => {
	test('saldo corrido a partir do saldo anterior, com os totais', () => {
		const r = regras.saldoCorrido(100, [
			{ movimento: 'CREDITO', valor: 50.1 }, { movimento: 'DEBITO', valor: 200 }, { movimento: 'CREDITO', valor: 0.2 },
		]);
		expect(r).toEqual({ saldos: [150.1, -49.9, -49.7], creditos: 50.3, debitos: 200, final: -49.7 });
	});
	test('efeito no saldo do vendedor', () => {
		expect(regras.efeito('CREDITO', 10)).toBe(10);
		expect(regras.efeito('DEBITO', 10)).toBe(-10);
	});
});

describe('o que o lançamento permite', () => {
	const l = (x) => ({ tipo_documento: 'LANCAMENTO_DIRETO', aceite: 'N', verificacao_financeira: 'N', ...x });
	test('não aceito: alterar, excluir e aceitar', () => {
		expect(regras.situacao(l())).toEqual({ alterar: true, excluir: true, aceitar: true, estornar_aceite: false, verificar: false, estornar_verificacao: false });
	});
	test('aceito: estornar o aceite e verificar; verificado: só estornar a verificação', () => {
		expect(regras.situacao(l({ aceite: 'S' }))).toMatchObject({ alterar: false, estornar_aceite: true, verificar: true });
		expect(regras.situacao(l({ aceite: 'S', verificacao_financeira: 'S' }))).toEqual({ alterar: false, excluir: false, aceitar: false, estornar_aceite: false, verificar: false, estornar_verificacao: true });
	});
	test('faturamento e outros documentos: nada; motivos', () => {
		expect(Object.values(regras.situacao(l({ tipo_documento: 'FATURAMENTO' }))).some(Boolean)).toBe(false);
		expect(regras.motivoRecusa('aceitar', l({ tipo_documento: 'FRETE' }))).toMatch(/lançamentos diretos/);
		expect(regras.motivoRecusa('excluir', l({ aceite: 'S' }))).toMatch(/já foi aceito/);
		expect(regras.motivoRecusa('estornar_aceite', l({ aceite: 'S', verificacao_financeira: 'S' }))).toMatch(/verificação/);
		expect(regras.motivoRecusa('verificar', l())).toMatch(/Aceite o lançamento/);
		expect(regras.motivoRecusa('aceitar', l())).toBe('');
	});
});

describe('lançamento direto', () => {
	test('obrigatórios do desktop numa mensagem só', () => {
		expect(falha(() => regras.normalizarLancamento({})).message).toBe('Informe a empresa, a descrição, débito ou crédito, o valor (maior que zero), o vendedor, a data do lançamento.');
		expect(falha(() => regras.normalizarLancamento({ empresa: 1, descricao: 'x', movimento: 'credito', valor: '0', vendedor: 2, data: '2026-11-19' })).message).toMatch(/valor/);
	});
	test('normaliza valor com vírgula, movimento e textos', () => {
		expect(regras.normalizarLancamento({ empresa: '1', vendedor: '2', movimento: 'debito', valor: '1.500,75', data: '2026-11-19', descricao: '  Adiantamento ', observacao: ' obs ' }))
			.toEqual({ empresa: 1, vendedor: 2, movimento: 'DEBITO', valor: 1500.75, data: '2026-11-19', descricao: 'Adiantamento', observacao: 'obs' });
		expect(falha(() => regras.normalizarLancamento({ empresa: 1, descricao: 'x'.repeat(256), movimento: 'CREDITO', valor: 1, vendedor: 2, data: '2026-11-19' })).message).toMatch(/255/);
	});
	test('seleção de lançamentos', () => {
		expect(regras.codigos('3,1,3,x')).toEqual([3, 1]);
		expect(falha(() => regras.codigos([])).message).toMatch(/Selecione/);
	});
});

test('só a data ordena e a direção padrão é a do desktop (crescente)', () => {
	expect(Object.values(catalogo.colunas()).filter((c) => c.ordem).map((c) => c.ordem)).toEqual(['data']);
	expect(regras.direcao({})).toBe('asc');
	expect(regras.direcao({ ordem: '[{"campo":"data","ordem":"desc"}]' })).toBe('desc');
});
