/*
 * Transferir plano financeiro: regras puras (services/financeiro/transferir_plano/regras.js) e gravação do serviço com
 * o banco simulado (trava, 409, teto de gastos, UPDATE só do plano).
 * Rodar: npx jest test/financeiro/transferir_plano.test.js
 */
const estado = { regras: [], gravacoes: [], consultas: [], afetadas: null };
jest.mock('../../services/financeiro/baixa/banco', () => ({
	FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
	consultar: jest.fn(async (sql, repl) => {
		estado.consultas.push(sql);
		const r = estado.regras.find(([p]) => p.test(sql));
		return r ? (typeof r[1] === 'function' ? r[1](sql, repl) : r[1]) : [];
	}),
	executar: jest.fn(async (sql, repl) => {
		estado.gravacoes.push({ sql, repl });
		return estado.afetadas === null ? sql.match(/IN \(([\d,]+)\)/)[1].split(',').length : estado.afetadas;
	}),
	emTransacao: (t, rotina) => rotina({ id: 'T' }),
}));
jest.mock('../../services/financeiro/contas_acesso', () => ({ permitidas: jest.fn(async () => [3]), condicaoCompleta: jest.fn(async () => ' AND c.CODIGO IN (3)') }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]) }));
jest.mock('../../services/financeiro/teto_gastos', () => ({
	conferir: jest.fn(async () => []), doTitulo: (x) => x,
	ErroTetoGastos: class extends Error { constructor(b) { super(); this.mensagem = b.join('<br>'); } },
}));
const tetoGastos = require('../../services/financeiro/teto_gastos');
const regras = require('../../services/financeiro/transferir_plano/regras');
const servico = require('../../services/financeiro/transferir_plano');

const CORPO = { origem: 10, destino: 20, data_inicial: '2026-12-01', data_final: '2026-12-31' };
const pedidoDe = (extra = {}) => regras.lerPedido({ ...CORPO, ...extra }).pedido;
const titulo = (tipo, codigo, extra = {}) => ({ tipo, codigo, valor: 100, rateios: 0, documento: `D${codigo}`, ...extra });
const lanc = (codigo, extra = {}) => ({ tipo: 'L', codigo, valor: 100, rateios: 0, direto: true, liberado: true, natureza: 'D', ...extra });
const lig = (lancamento, tipo, t, plano = 10) => ({ lancamento, tipo, titulo: t, plano });
const decidir = (x) => regras.decidir({ titulos: [], lancamentos: [], ligacoes: [], pedido: pedidoDe(), ...x });
const de = (r, chave) => r.itens.find((i) => i.chave === chave);

describe('pedido', () => {
	test('padrões: os três tipos, todos os registros e título junto do lançamento', () => {
		const { pedido, problemas } = regras.lerPedido(CORPO);
		expect(problemas).toEqual([]);
		expect(pedido).toMatchObject({ tipos: ['R', 'P', 'L'], receber: 'todos', pagar: 'todos', conciliacao: 'todos', natureza: 'todos', junto: true });
	});
	test('lista todos os problemas de uma vez', () => {
		expect(regras.lerPedido({ tipos: [] }).problemas).toHaveLength(4);
		expect(regras.lerPedido({ ...CORPO, destino: 10 }).problemas[0]).toMatch(/diferente/);
		expect(regras.lerPedido({ ...CORPO, data_final: '2026-11-01' }).problemas[0]).toMatch(/anterior/);
		expect(regras.lerPedido({ ...CORPO, data_inicial: '2026-02-30' }).problemas[0]).toMatch(/período/);
		expect(regras.lerPedido({ ...CORPO, natureza: "D' OR 1" }).problemas[0]).toMatch(/inválida/);
	});
});

describe('planos', () => {
	const plano = (x = {}) => ({ codigo: 1, nome: 'Plano', ativo: 'S', tipo: 'O', receita_despesa: 'D', ...x });
	test('destino inativo ou titular não vale; origem inativa vale', () => {
		expect(regras.conferirPlanos(pedidoDe(), plano({ ativo: 'N' }), plano()).problemas).toEqual([]);
		expect(regras.conferirPlanos(pedidoDe(), plano(), plano({ ativo: 'N' })).problemas[0]).toMatch(/inativo/);
		expect(regras.conferirPlanos(pedidoDe(), plano(), plano({ tipo: 'T' })).problemas[0]).toMatch(/titular/);
		expect(regras.conferirPlanos(pedidoDe(), null, plano()).problemas[0]).toMatch(/não existe/);
	});
	test('receita para despesa só avisa', () => {
		const r = regras.conferirPlanos(pedidoDe(), plano({ receita_despesa: 'R' }), plano());
		expect(r.problemas).toEqual([]);
		expect(r.avisos).toHaveLength(1);
	});
});

describe('o que muda', () => {
	test('rateio, descontado e nota sem permissão ficam de fora com o motivo', () => {
		const r = decidir({ titulos: [titulo('R', 1), titulo('R', 2, { rateios: 1 }), titulo('R', 3, { descontado: true }), titulo('R', 4, { nota: true }), titulo('P', 4, { nota: true })], semNota: { R: '141.04' } });
		expect(r.itens.map((i) => i.estado)).toEqual(['muda', 'ignorado', 'ignorado', 'ignorado', 'muda']);
		expect(de(r, 'R-4').motivo).toMatch(/141\.04/);
	});
	test('o lançamento da baixa acompanha o título, mesmo fora dos filtros', () => {
		const r = decidir({ titulos: [titulo('P', 1)], lancamentos: [lanc(9, { direto: false })], ligacoes: [lig(9, 'P', 1)] });
		expect(de(r, 'L-9')).toMatchObject({ estado: 'muda', pelo_titulo: true });
	});
	test('com a opção desligada, só entram os lançamentos dos filtros', () => {
		const r = decidir({ pedido: pedidoDe({ junto: false }), titulos: [titulo('P', 1)], lancamentos: [lanc(8), lanc(9, { direto: false })] });
		expect(r.itens.map((i) => i.chave)).toEqual(['P-1', 'L-8']);
	});
	test('lançamento de vários títulos só muda se todos mudarem ou já estiverem no destino', () => {
		const x = { titulos: [titulo('P', 1), titulo('P', 2)], lancamentos: [lanc(9)] };
		expect(de(decidir({ ...x, ligacoes: [lig(9, 'P', 1), lig(9, 'P', 2)] }), 'L-9').estado).toBe('muda');
		expect(de(decidir({ ...x, ligacoes: [lig(9, 'P', 1), lig(9, 'P', 7, 20)] }), 'L-9').estado).toBe('muda');
		const r = decidir({ ...x, ligacoes: [lig(9, 'P', 1), lig(9, 'P', 7, 33)] });
		expect(de(r, 'L-9').motivo).toMatch(/Pagou 2 títulos e um deles não muda/);
		expect(r.separados).toBe(1);
	});
	test('título desmarcado segura o lançamento dele; recebimento e pagamento de mesmo código não se confundem', () => {
		const r = decidir({ pedido: pedidoDe({ desmarcados: { P: [1] } }), titulos: [titulo('P', 1), titulo('R', 1)], lancamentos: [lanc(8), lanc(9)], ligacoes: [lig(8, 'P', 1), lig(9, 'R', 1)] });
		expect(de(r, 'P-1').estado).toBe('desmarcado');
		expect(de(r, 'L-8').motivo).toMatch(/continua no plano de origem/);
		expect(r.presos).toBe(1);
		expect(de(r, 'L-9').estado).toBe('muda');
	});
	test('conta não liberada e lançamento com rateio ficam de fora', () => {
		const r = decidir({ titulos: [titulo('P', 1)], lancamentos: [lanc(8, { direto: false, liberado: false }), lanc(9, { rateios: 2 })], ligacoes: [lig(8, 'P', 1)] });
		expect(de(r, 'L-8').motivo).toMatch(/não liberada/);
		expect(de(r, 'L-9').motivo).toMatch(/rateio/);
	});
	test('resumo separa entradas e saídas dos lançamentos', () => {
		const r = decidir({ lancamentos: [lanc(1, { natureza: 'C', valor: 30.1 }), lanc(2, { valor: 20.2 }), lanc(3, { rateios: 1 })] });
		expect(regras.resumir(r.itens).L).toMatchObject({ total: 3, mudam: 2, entradas: 30.1, saidas: 20.2, ignorados: 1 });
	});
});

describe('gravação', () => {
	const PLANOS = { 10: { codigo: 10, nome: 'Antigo', ativo: 'N', tipo: 'O', receita_despesa: 'D' }, 20: { codigo: 20, nome: 'Novo', ativo: 'S', tipo: 'O', receita_despesa: 'D' } };
	const acesso = { R: [], P: ['ct_pagar.FORNECEDOR IN (5)'], filiais: (c) => ` AND ${c} IN (1)`, contas: ' AND c.CODIGO IN (3)', contaLiberada: () => true, semNota: {} };
	const linha = (codigo, extra = {}) => ({ codigo, documento: `D${codigo}`, valor: '100.00', valor_pago: '0.00', data_pagamento: '', data_desconto: '', chave_mvto: 0, agrup_destino: 0, plano: 10, rateios: 0, competencia: '12/2026', ...extra });
	beforeEach(() => {
		Object.assign(estado, { gravacoes: [], consultas: [], afetadas: null });
		tetoGastos.conferir.mockResolvedValue([]);
		estado.regras = [
			[/plano_financeiro/, (sql, r) => [PLANOS[r.codigo]]],
			[/COUNT\(\*\) q/, [{ q: 1 }]],
			[/FOR UPDATE/, []],
			[/LEFT JOIN pub\.cad_forn/, [linha(1), linha(2, { valor_pago: '100.00', data_pagamento: '2026-12-05' })]],
		];
	});
	const pedido = pedidoDe({ tipos: ['P'] });
	const ESPERADO = { R: [], P: [1, 2], L: [], valores: { R: 0, P: 200, L: 0 } };

	test('trava as linhas antes de ler, grava só o plano e respeita a visibilidade', async () => {
		const r = await servico.efetivar({}, pedido, ESPERADO, acesso);
		expect(r.total).toBe(2);
		expect(estado.consultas[0]).toMatch(/ct_pagar WHERE CODIGO IN \(1,2\).*FOR UPDATE/);
		expect(estado.gravacoes).toHaveLength(1);
		expect(estado.gravacoes[0].sql).toMatch(/SET CENTRO_CUSTO = :destino WHERE/);
		expect(estado.consultas.find((s) => /cad_forn/.test(s))).toMatch(/FORNECEDOR IN \(5\) AND ct_pagar\.FILIAL IN \(1\)/);
	});
	test('teto de gastos: só os pagamentos em aberto, no plano de destino', async () => {
		await servico.analisar({}, pedido, acesso);
		const [, lancamentos, opcoes] = tetoGastos.conferir.mock.calls.pop();
		expect(lancamentos).toHaveLength(1);
		expect(lancamentos[0].centro_custo).toBe(20);
		expect(opcoes.ignorar).toEqual([1]);
	});
	test('acima do teto: 403 e nada gravado', async () => {
		tetoGastos.conferir.mockResolvedValue(['Passou do teto']);
		await expect(servico.efetivar({}, pedido, ESPERADO, acesso)).rejects.toMatchObject({ status: 403 });
		expect(estado.gravacoes).toHaveLength(0);
	});
	test.each([
		['registro que saiu', { ...ESPERADO, P: [1, 2, 3] }],
		['registro que entrou', { ...ESPERADO, P: [1] }],
		['valor alterado', { ...ESPERADO, valores: { R: 0, P: 150, L: 0 } }],
	])('409 com %s e nada gravado', async (_, esperado) => {
		await expect(servico.efetivar({}, pedido, esperado, acesso)).rejects.toMatchObject({ status: 409 });
		expect(estado.gravacoes).toHaveLength(0);
	});
	test('linha que mudou durante a gravação desfaz tudo (409)', async () => {
		estado.afetadas = 1;
		await expect(servico.efetivar({}, pedido, ESPERADO, acesso)).rejects.toMatchObject({ status: 409 });
	});
	test('acima de 5.000 registros: 422', async () => {
		estado.regras[1][1] = [{ q: 5001 }];
		await expect(servico.analisar({}, pedido, acesso)).rejects.toMatchObject({ status: 422 });
	});
	test('sem a consulta de pagamentos (acesso nulo) nenhum título é lido', async () => {
		const r = await servico.analisar({}, pedido, { ...acesso, P: null });
		expect(r.itens).toEqual([]);
	});
	test('só o cliente escolhido deixa os pagamentos de fora', async () => {
		const r = await servico.analisar({}, pedidoDe({ tipos: ['P'], cliente: 7 }), acesso);
		expect(r.itens).toEqual([]);
	});
});
