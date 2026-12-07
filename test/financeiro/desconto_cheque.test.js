/*
 * Descontos de cheques (services/financeiro/desconto_cheque e controllers/financeiro/desconto_cheque.js) e o
 * cancelamento do desconto do cheque (cheque_recebido), sem banco:
 *   - controller: 403 sem a função da 128 (nada gravado, sem auditoria), 404 fora das empresas liberadas, auditoria do
 *     desconto e de cada cheque, 422/409 do serviço com a lista;
 *   - gravação (banco falso): 422 com a lista de problemas, 409 com cheque em outro desconto (leitura atual) e quando a
 *     marcação muda menos cheques que os escolhidos (dois descontos ao mesmo tempo), FORNECEDOR/CLIENTE nulos;
 *   - o que a situação permite: estorno recusado com lançamento conciliado, cheque cancelado ou entrada movimentada;
 *     estorno do cancelamento recusado com substituto;
 *   - cálculo: dias (+2 abaixo de R$ 300,00, +1 nos demais), juros pelo % mensal, prazo médio e totais.
 * Rodar: npx jest test/financeiro/desconto_cheque.test.js
 */
jest.mock('../../utils/banco_empresa', () => ({
	banco: (n) => ({ financeiro: 'fin', principal: 'pri', publico: 'pub' }[n] || `x_${n}`), prefixo: () => 'x', multiEmpresa: () => false, config: () => '',
	chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; },
}));
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), comTravaCodBaixa: (trabalho) => trabalho(),
		agora: () => ({ data: '2026-12-06', hora: '10:00:00' }),
		__falso: falso,
	};
});
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, ehSupervisor: () => false,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]), condicao: jest.fn(async (req, col) => ` AND ${col} IN (1)`),
}));
jest.mock('../../services/financeiro/desconto_cheque', () => ({
	...jest.requireActual('../../services/financeiro/desconto_cheque'),
	ler: jest.fn(), novo: jest.fn(), alterar: jest.fn(), efetuar: jest.fn(), estornar: jest.fn(), excluir: jest.fn(),
	cancelar: jest.fn(), estornarCancelamento: jest.fn(), previaCancelamento: jest.fn(),
}));

const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/financeiro/desconto_cheque');
const controller = require('../../controllers/financeiro/desconto_cheque');
const gravacao = require('../../services/financeiro/desconto_cheque/gravacao');
const consulta = require('../../services/financeiro/desconto_cheque/consulta');
const calc = require('../../services/financeiro/desconto_cheque/calculo');
const regrasCheque = require('../../services/financeiro/cheque_recebido/regras');
const chequeConsulta = require('../../services/financeiro/cheque_recebido/consulta');
const chequeController = require('../../controllers/financeiro/cheque_recebido');

const falso = b.__falso;
const ACESSO = { usuario: 7, todos: false, filiais: [1] };

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 5, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

/** Desconto como consulta.ler devolve (só o que o controller usa). */
const desconto = (x = {}) => ({
	codigo: 3, situacao: 'A', situacao_texto: 'Aberto', data_desconto: '2026-12-05', conta: 8, conta_nome: 'Bradesco', empresa: '001 - Matriz',
	fornecedor: 0, cliente: 0, iof: 0, tarifas: 0, dinheiro: 900, historico: 'Desconto', totais: { cheques: 1000, juros: 100 },
	cheques_lista: [{ codigo: 12, numero: '000912', situacao: 'T', situacao_texto: 'Descontado', conta_desconto: 8, valor_juros: 100, lancamento: null, cancelado: false }],
	entradas: [], ...x,
});

beforeEach(() => {
	jest.clearAllMocks();
	falso.limpar();
	helper.verificarPermissao.mockImplementation(async () => true);
	falso.executar.mockImplementation(async (sql, repl) => { falso.estado.gravacoes.push({ sql, repl: repl || {} }); return 1; });
});

describe('controller: 403 sem a permissão (nada gravado, sem auditoria)', () => {
	test.each([
		['consultar', '128.01', controller.index, () => servico.ler],
		['novo', '128.02', controller.create, () => servico.novo],
		['alterar', '128.03', controller.update, () => servico.alterar],
		['efetuar', '128.04', controller.efetuar, () => servico.efetuar],
		['estornar', '128.05', controller.estornar, () => servico.estornar],
		['excluir', '128.06', controller.delete, () => servico.excluir],
	])('%s sem %s → 403 com o caminho', async (_nome, codigo, fn, rotina) => {
		negar(codigo);
		const res = await pedir(fn, { params: { id: '3' }, body: {} });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe(codigo);
		expect(res.corpo.message).toMatch(/128 - Descontos/);
		expect(rotina()).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('Salvar e efetuar sem 128.04 → 403 mesmo com 128.02', async () => {
		negar('128.04');
		const res = await pedir(controller.create, { body: { efetuar: true } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('128.04');
		expect(servico.novo).not.toHaveBeenCalled();
	});
});

describe('cheque recebido: cancelar desconto e estornar o cancelamento exigem 103.08', () => {
	test.each([
		['cancelar desconto', chequeController.cancelarDesconto, () => servico.cancelar],
		['estornar cancelamento', chequeController.estornarCancelamento, () => servico.estornarCancelamento],
		['valores iniciais do cancelamento', chequeController.previaCancelamento, () => servico.previaCancelamento],
	])('%s sem 103.08 → 403 com o caminho (nada gravado)', async (_nome, fn, rotina) => {
		negar('103.08');
		const res = await pedir(fn, { params: { id: '12' }, body: { alinea: 11 } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('103.08');
		expect(res.corpo.message).toMatch(/103 - Cheques recebidos/);
		expect(rotina()).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('422 do cancelamento chega com a lista', async () => {
		servico.cancelar.mockRejectedValue(new b.ErroBaixa(422, 'Confira os dados do cancelamento.', ['Informe a conta do débito.', 'Informe a alínea da devolução.']));
		const res = await pedir(chequeController.cancelarDesconto, { params: { id: '12' }, body: {} });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Informe a conta do débito.', 'Informe a alínea da devolução.']);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

describe('controller: leitura, auditoria e erros do serviço', () => {
	test('desconto de empresa não liberada → 404', async () => {
		servico.ler.mockResolvedValue(null);
		const res = await pedir(controller.read, { params: { id: '99' } });
		expect(res.statusCode).toBe(404);
	});

	test('novo grava a auditoria do desconto (desc_cheques) e de cada cheque', async () => {
		servico.novo.mockResolvedValue({ depois: desconto(), efeitos: { cheques_incluidos: [12], cheques_retirados: [] } });
		const res = await pedir(controller.create, { body: { historico: 'x' } });
		expect(res.statusCode).toBe(201);
		const chamadas = auditoria.registrar.mock.calls.map((c) => c[1]);
		expect(chamadas.find((c) => c.tabela === 'desc_cheques')).toMatchObject({ acao: 'I', registroId: 3, entidade: 'Desconto de cheques' });
		expect(chamadas.find((c) => c.tabela === 'cheques')).toMatchObject({ acao: 'A', registroId: 12, antes: { situacao: 'Em carteira' }, depois: { situacao: 'Descontado' } });
	});

	test('422 do serviço chega com a lista', async () => {
		servico.novo.mockRejectedValue(new b.ErroBaixa(422, 'Confira os dados do desconto.', ['Informe a conta.', 'Informe o histórico.']));
		const res = await pedir(controller.create, { body: {} });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Informe a conta.', 'Informe o histórico.']);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('409 do estorno chega com a mensagem', async () => {
		servico.estornar.mockRejectedValue(new b.ErroBaixa(409, 'Um lançamento deste desconto já está conciliado na conta: desfaça a conciliação antes de estornar.'));
		const res = await pedir(controller.estornar, { params: { id: '3' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/conciliado/);
	});
});

/** Conta, planos, empresa, centro e fornecedor válidos; cheques em carteira, livres e visíveis. */
function prepararCadastro({ cheques, ativos = [], depositos = [], retroativo = 'S' } = {}) {
	const lista = cheques || [
		{ codigo: 101, numero: '000101', situacao: 'C', valor: 1000, vencimento: '2027-01-05', filial: 0 },
		{ codigo: 102, numero: '000102', situacao: 'C', valor: 200, vencimento: '2027-01-05', filial: 0 },
	];
	falso.quando(/FROM pri\.empresas WHERE FILIAL = :f/, (r) => [{ filial: r.f }]);
	falso.quando(/FROM pri\.plano_financeiro WHERE CODIGO = :plano/, (r) => [{ codigo: r.plano, nome: 'Plano' }]);
	falso.quando(/FROM pri\.centro_custo/, [{ CODIGO: 3 }]);
	falso.quando(/FROM pub\.cad_forn/, [{ CODIGO: 34 }]);
	falso.quando(/FROM pub\.cad_clie/, [{ CODIGO: 7 }]);
	falso.quando(/DESCONTAR_CHEQUE_RETROATIVO/, [{ v: retroativo }]);
	falso.quando(/FROM fin\.cheques WHERE CODIGO IN \(:codigos\) ORDER BY CODIGO FOR UPDATE/, lista);
	falso.quando(/FROM fin\.sai_desc\s+WHERE COD_CHEQUE IN \(:codigos\)[\s\S]*LOCK IN SHARE MODE/, ativos);
	falso.quando(/FROM fin\.depos_cheques WHERE CHEQUE IN \(:codigos\) LOCK IN SHARE MODE/, depositos);
	falso.quando(/FROM fin\.cheques ch WHERE ch\.CODIGO IN \(:codigos\) AND/, lista.map((c) => ({ codigo: c.codigo })));
}
const DADOS = {
	data_desconto: '2026-12-05', filial: 1, conta: 8, plano_dinheiro: 42, plano_juros: 37, fornecedor: 34, centro: 3, historico: 'Desconto de teste',
	cheques: [{ codigo: 101, valor_juros: 30 }, { codigo: 102, valor_juros: 6 }],
};

describe('gravação: conferência e marcação', () => {
	let conta;
	beforeEach(() => { conta = jest.spyOn(chequeConsulta, 'conta').mockResolvedValue({ codigo: 8, nome: 'Bradesco' }); });
	afterEach(() => conta.mockRestore());

	test('422 com todos os problemas de uma vez', async () => {
		prepararCadastro();
		conta.mockResolvedValue(null);
		const erro = await gravacao.conferir('T', { ...DADOS, historico: '', plano_dinheiro: 0, fornecedor: 0, cheques: [{ codigo: 101, valor_juros: 2000 }], valor_iof: 5 }, ACESSO)
			.catch((e) => e);
		expect(erro.status).toBe(422);
		expect(erro.detalhes).toEqual(expect.arrayContaining([
			'Informe o histórico.',
			expect.stringMatching(/^Informe a conta do desconto/),
			expect.stringMatching(/os juros \(2\.000,00\) passam do valor do cheque/),
			'Informe o plano financeiro do dinheiro (crédito dos cheques na conta).',
			'Informe o plano financeiro do IOF.',
			expect.stringMatching(/^Informe o fornecedor/),
		]));
	});

	test('cheque em outro desconto ativo (leitura atual, LOCK IN SHARE MODE) → 409', async () => {
		prepararCadastro({ ativos: [{ cheque: 102, desconto: 9 }] });
		await expect(gravacao.conferir('T', DADOS, ACESSO)).rejects.toMatchObject({ status: 409, detalhes: expect.arrayContaining(['Cheque nº 000102: já está no desconto 9.']) });
		const sqls = falso.consultar.mock.calls.map((c) => c[0]);
		expect(sqls.some((s) => /FROM fin\.cheques WHERE CODIGO IN \(:codigos\) ORDER BY CODIGO FOR UPDATE/.test(s))).toBe(true);
		expect(sqls.some((s) => /FROM fin\.sai_desc[\s\S]*LOCK IN SHARE MODE/.test(s))).toBe(true);
		// Ordem das travas: sai_desc antes de cheques (a mesma do efetuar e do cancelamento)
		expect(sqls.findIndex((s) => /FROM fin\.sai_desc[\s\S]*LOCK IN SHARE MODE/.test(s))).toBeLessThan(sqls.findIndex((s) => /FROM fin\.cheques WHERE CODIGO IN \(:codigos\) ORDER BY CODIGO FOR UPDATE/.test(s)));
	});

	test('parâmetro de data retroativa desligado: vencimento até a data do desconto → 422', async () => {
		prepararCadastro({ retroativo: 'N', cheques: [{ codigo: 101, numero: '000101', situacao: 'C', valor: 1000, vencimento: '2026-12-05', filial: 0 }] });
		await expect(gravacao.conferir('T', { ...DADOS, cheques: [{ codigo: 101, valor_juros: 0 }] }, ACESSO))
			.rejects.toMatchObject({ status: 422, detalhes: [expect.stringMatching(/até a data do desconto/)] });
	});

	test('cheque de outra empresa (FILIAL_DEPOSITO) → 422', async () => {
		prepararCadastro({ cheques: [{ codigo: 101, numero: '000101', situacao: 'C', valor: 1000, vencimento: '2027-01-05', filial: 2 }] });
		await expect(gravacao.conferir('T', { ...DADOS, cheques: [{ codigo: 101, valor_juros: 0 }] }, ACESSO))
			.rejects.toMatchObject({ status: 422, detalhes: [expect.stringMatching(/é da empresa 2/)] });
	});

	test('dois descontos ao mesmo tempo: a marcação muda menos cheques que os escolhidos → 409 e nada vinculado', async () => {
		prepararCadastro();
		await expect(gravacao.incluir('T', DADOS, ACESSO)).rejects.toMatchObject({ status: 409 });
		const marcacao = falso.gravados(/UPDATE fin\.cheques ch SET ch\.SITUACAO = 'T'/);
		expect(marcacao).toHaveLength(1);
		expect(marcacao[0].sql).toMatch(/ch\.SITUACAO = 'C'[\s\S]*NOT EXISTS \(SELECT 1 FROM fin\.sai_desc X/);
		expect(falso.gravados(/INSERT INTO fin\.sai_desc/)).toHaveLength(0);
	});

	test('novo: FORNECEDOR e CLIENTE nulos sem encargos/entradas e VALOR_JUROS = soma dos juros', async () => {
		prepararCadastro();
		falso.executar.mockImplementation(async (sql, repl) => {
			falso.estado.gravacoes.push({ sql, repl: repl || {} });
			return /UPDATE fin\.cheques ch SET ch\.SITUACAO = 'T'/.test(sql) ? 2 : 1;
		});
		await gravacao.incluir('T', { ...DADOS, cheques: [{ codigo: 101, valor_juros: 0 }, { codigo: 102, valor_juros: 0 }], fornecedor: 34 }, ACESSO);
		const [cab] = falso.gravados(/INSERT INTO fin\.desc_cheques/);
		expect(cab.repl).toMatchObject({ fornecedor: null, cliente: null, juros: 0, dinheiro: 1200 });
		expect(falso.gravados(/INSERT INTO fin\.sai_desc/)).toHaveLength(2);

		falso.estado.gravacoes = [];
		await gravacao.incluir('T', DADOS, ACESSO);
		const [cab2] = falso.gravados(/INSERT INTO fin\.desc_cheques/);
		expect(cab2.repl).toMatchObject({ fornecedor: 34, cliente: null, juros: 36, dinheiro: 1164 });
	});
});

describe('o que a situação permite', () => {
	const base = (x = {}) => ({ situacao: 'D', cheques_lista: [{ codigo: 1, cancelado: false, lancamento: { conciliado: false } }], entradas: [], pagamentos: [], movimento: null, ...x });

	test('estorno recusado com lançamento conciliado, cheque cancelado ou entrada movimentada (409 pelo motivo)', () => {
		expect(consulta.acoes(base({ cheques_lista: [{ codigo: 1, cancelado: false, lancamento: { conciliado: true } }] })).estornar).toMatchObject({ pode: false, motivo: expect.stringMatching(/conciliad/) });
		expect(consulta.acoes(base({ pagamentos: [{ conciliado: true }] })).estornar.pode).toBe(false);
		expect(consulta.acoes(base({ cheques_lista: [{ codigo: 1, cancelado: true }] })).estornar).toMatchObject({ pode: false, motivo: expect.stringMatching(/estorne o cancelamento/) });
		expect(consulta.acoes(base({ entradas: [{ numero: '880417', movimentado: true }] })).estornar).toMatchObject({ pode: false, motivo: expect.stringMatching(/880417/) });
		expect(consulta.acoes(base()).estornar.pode).toBe(true);
		expect(consulta.acoes(base()).alterar.pode).toBe(false);
	});

	test('cheque: cancelar desconto só descontado em desconto efetuado; estorno do cancelamento recusado com substituto', () => {
		const ch = (x) => ({ situacao: 'C', origem: '', ...x });
		expect(regrasCheque.acoes(ch({ situacao: 'T', desconto: { codigo: 3, situacao: 'D' } })).cancelar_desconto.pode).toBe(true);
		expect(regrasCheque.acoes(ch({ situacao: 'T', desconto: { codigo: 3, situacao: 'A' } })).cancelar_desconto).toMatchObject({ pode: false, motivo: expect.stringMatching(/tirá-lo do desconto/) });
		expect(regrasCheque.acoes(ch({ situacao: 'S', receb_subst: 50, desconto_cancelado: { codigo: 3, situacao: 'D' } })).estornar_cancelamento)
			.toMatchObject({ pode: false, motivo: expect.stringMatching(/Desfazer substituição/) });
		expect(regrasCheque.acoes(ch({ desconto_cancelado: { codigo: 3, situacao: 'D' } })).estornar_cancelamento.pode).toBe(true);
	});
});

describe('cálculo', () => {
	test('dias: vencimento − data do desconto, +2 abaixo de R$ 300,00 e +1 nos demais', () => {
		expect(calc.dias({ vencimento: '2026-12-15', valor: 299.99 }, '2026-12-05')).toBe(12);
		expect(calc.dias({ vencimento: '2026-12-15', valor: 300 }, '2026-12-05')).toBe(11);
		expect(calc.dias({ vencimento: '2026-12-15', valor: 1000 }, '2026-12-05')).toBe(11);
	});

	test('juros pelo % mensal, limitado ao valor do cheque', () => {
		// 3% ao mês por 31 dias (30 + 1 de compensação) = 3,1% de R$ 1.000,00
		expect(calc.jurosPeloMensal({ vencimento: '2027-01-04', valor: 1000 }, 3, '2026-12-05')).toEqual({ percentual: 3.1, juros: 31 });
		expect(calc.jurosPeloMensal({ vencimento: '2036-12-05', valor: 100 }, 10, '2026-12-05').juros).toBe(100);
	});

	test('totais: líquido, dinheiro, prazo médio ponderado e taxa mensal', () => {
		const cheques = [{ vencimento: '2027-01-04', valor: 1000, valor_juros: 31 }, { vencimento: '2026-12-15', valor: 200, valor_juros: 4 }];
		const t = calc.totais(cheques, { iof: 5, tarifas: 10, entrada: 300 }, '2026-12-05');
		expect(t).toMatchObject({ cheques: 1200, juros: 35, encargos: 50, liquido: 1150, entrada: 300, dinheiro: 850 });
		// (1000 × 31 + 200 × 12) ÷ 1200 = 27,83 dias
		expect(t.prazo_medio).toBe(27.83);
		expect(t.taxa_mensal).toBeCloseTo((35 / 1200) / 27.83 * 30 * 100, 3);
	});
});

/*
 * Efetuar, estornar e cancelar com valores: extrato em memória (baixa.conta, pagamentos gerados e comissão simulados)
 * para conferir que o saldo da conta fecha em todos os caminhos.
 */
describe('saldo da conta: efetuar, estornar e cancelar com valores', () => {
	const baixa = require('../../services/financeiro/baixa');
	const efetivacao = require('../../services/financeiro/desconto_cheque/efetivacao');
	const cancelamento = require('../../services/financeiro/desconto_cheque/cancelamento');
	const gCheque = require('../../services/financeiro/cheque_recebido/gravacao');
	const ocorrencias = require('../../services/financeiro/cheque_recebido/ocorrencias');
	const caixa = require('../../services/financeiro/caixa_balcao');
	let extrato;
	let proximo;
	let pagamentos;
	const saldo = () => b.r2([...extrato.values()].reduce((s, l) => s + (l.tipo === 'C' ? l.valor : -l.valor), 0));
	const espioes = [];
	const espiar = (obj, nome, fn) => espioes.push(jest.spyOn(obj, nome).mockImplementation(fn));

	beforeEach(() => {
		extrato = new Map();
		proximo = 1;
		pagamentos = new Map();
		espiar(baixa.conta, 'lancar', async (t, l) => { const id = proximo++; extrato.set(id, { ...l, id }); return id; });
		espiar(baixa.conta, 'excluir', async (t, id) => { const l = extrato.get(id); extrato.delete(id); return l || null; });
		espiar(baixa.conta, 'ler', async (t, id) => (extrato.has(id) ? { ...extrato.get(id), conciliado: 'N' } : null));
		espiar(baixa, 'gerarPagamentoBaixado', async (t, logs, p) => {
			const id = proximo++;
			extrato.set(id, { conta: p.conta, tipo: 'D', valor: p.valor, id });
			pagamentos.set(900 + id, id);
			logs.push(['1', `PAGAMENTO ${900 + id}`]);
			return 900 + id;
		});
		espiar(baixa, 'excluirPagamentoGerado', async (t, codigo) => { extrato.delete(pagamentos.get(codigo)); pagamentos.delete(codigo); });
		espiar(baixa.titulo, 'vinculosConta', async (t, tipo, codigo) => (pagamentos.has(codigo) ? [{ lancamento: pagamentos.get(codigo) }] : []));
		espiar(baixa.comissao, 'liberarNoRepasse', async () => {});
		espiar(baixa.comissao, 'bloquearNoEstornoRepasse', async () => {});
		espiar(chequeConsulta, 'conta', async (codigo) => ({ codigo, nome: 'Bradesco', tipo: 'B' }));
		espiar(chequeConsulta, 'ler', async (codigo) => ({ codigo, numero: String(codigo), situacao: 'C' }));
		espiar(caixa, 'planoValido', async (t, plano) => ({ codigo: Number(plano) }));
		espiar(ocorrencias, 'gerarSubstitutos', async () => ({}));
	});
	afterEach(() => { while (espioes.length) espioes.pop().mockRestore(); });

	const cheques = () => [
		{ codigo: 1, numero: '000001', situacao: 'T', valor: 1000, valor_juros: 20, vencimento: '2027-01-05', cancelado: false, chave_mvto: 0, lancamento: null },
		{ codigo: 2, numero: '000002', situacao: 'T', valor: 500, valor_juros: 10, vencimento: '2027-01-05', cancelado: false, chave_mvto: 0, lancamento: null },
	];
	const aberto = (x = {}) => ({
		codigo: 3, situacao: 'A', filial: 1, data_desconto: '2026-12-05', conta: 8, conta_nome: 'Bradesco', conta_tipo: 'B', plano_dinheiro: 42,
		plano_dinheiro_nome: 'Plano', plano_juros: 37, plano_iof: 36, plano_tarifas: 36, centro: 3, fornecedor: 34, cliente: 7, historico: 'Desconto',
		iof: 5, tarifas: 10, entradas: [], pagamentos: [], movimento: null, movimento_id: 0,
		acoes: { efetuar: { pode: true }, estornar: { pode: true } }, cheques_lista: cheques(), ...x,
	});
	/** Desconto como consulta.ler devolveria depois de efetuar (créditos por cheque ou crédito único). */
	function efetuado(d, ef, chaves = {}) {
		const lista = d.cheques_lista.map((c) => {
			const chave = chaves[c.codigo] ?? (ef.lancamentos.find((l) => l.cheque === c.codigo) || {}).lancamento ?? 0;
			return { ...c, chave_mvto: chave, lancamento: chave && extrato.has(chave) ? { id: chave, conciliado: false } : null };
		});
		const pg = Object.entries(ef.pagamentos).filter(([, v]) => v).map(([tipo, codigo]) => ({ tipo: tipo.toUpperCase(), codigo, existe: true }));
		return {
			...d, situacao: 'D', cheques_lista: lista, pagamentos: pg, movimento_id: ef.movimento, movimento: ef.movimento && extrato.has(ef.movimento) ? { id: ef.movimento } : null,
			entradas: d.entradas.map((e, i) => ({ ...e, cheque: (ef.cheques_criados[i] || {}).codigo || 0, cheque_existe: true })),
		};
	}

	test('crédito por cheque: efetuar lança 1.500 − 45 de encargos e o estorno volta ao saldo inicial', async () => {
		const d = aberto();
		const ef = await efetivacao.efetuar('T', d, ACESSO);
		expect(ef.lancamentos.map((l) => l.valor)).toEqual([1000, 500]);
		expect(saldo()).toBe(1455); // 1.500 − juros 30 − IOF 5 − tarifas 10
		expect(falso.gravados(/UPDATE fin\.cheques SET CHAVE_MVTO = :id/).map((g) => g.repl)).toEqual([{ id: 1, c: 1 }, { id: 2, c: 2 }]);
		await efetivacao.estornar('T', efetuado(d, ef));
		expect(saldo()).toBe(0);
		expect(extrato.size).toBe(0);
	});

	test('crédito único (cheques de entrada): crédito de 1.500 − 300 e o estorno volta ao saldo inicial', async () => {
		const d = aberto({ entradas: [{ id: 70, numero: '777', banco: '001', agencia: '1', conta: '2', valor: 300, vencimento: '2027-02-01', emitente: 'X' }] });
		const ef = await efetivacao.efetuar('T', d, ACESSO);
		expect(ef.lancamentos).toEqual([{ cheque: 0, numero: '', lancamento: 1, valor: 1200 }]);
		expect(ef.cheques_criados).toHaveLength(1);
		expect(saldo()).toBe(1155);
		await efetivacao.estornar('T', efetuado(d, ef));
		expect(saldo()).toBe(0);
		expect(falso.gravados(/DELETE FROM fin\.cheques WHERE CODIGO IN \(:criados\)/)).toHaveLength(1);
	});

	test('desconto antigo (crédito por cheque sem CHAVE_MVTO): débito de estorno de cada cheque', async () => {
		extrato.set(99, { tipo: 'C', valor: 1500, id: 99 }); // crédito antigo, não ligado aos cheques
		proximo = 100;
		const d = efetuado(aberto({ iof: 0, tarifas: 0 }), { lancamentos: [], pagamentos: {}, movimento: 0, cheques_criados: [] }, { 1: 0, 2: 0 });
		const ef = await efetivacao.estornar('T', d);
		expect(ef.debitos.map((x) => x.valor)).toEqual([1000, 500]);
		expect(saldo()).toBe(0);
	});

	test('CHAVE_MVTO apontando para lançamento excluído fora do desconto → 409 com o cheque, sem débito de estorno', async () => {
		const d = efetuado(aberto({ iof: 0, tarifas: 0 }), { lancamentos: [], pagamentos: {}, movimento: 0, cheques_criados: [] }, { 1: 555, 2: 0 });
		await expect(efetivacao.estornar('T', d)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/nº 000001 \(lançamento 555\) foi excluído da conta fora do desconto/) });
		expect(baixa.conta.lancar).not.toHaveBeenCalled();
	});

	test('crédito único: um lançamento ligado ao cheque (crédito avulso de estorno de cancelamento) não é excluído', async () => {
		extrato.set(10, { tipo: 'C', valor: 1200, id: 10 });
		extrato.set(11, { tipo: 'D', valor: 1000, id: 11 }); // débito do cancelamento
		extrato.set(12, { tipo: 'C', valor: 1000, id: 12 }); // crédito do estorno do cancelamento (gravado no cheque por engano)
		const d = efetuado(aberto({ iof: 0, tarifas: 0, entradas: [{ id: 70, numero: '777', valor: 300 }] }),
			{ lancamentos: [], pagamentos: {}, movimento: 10, cheques_criados: [{ codigo: 13 }] }, { 1: 12, 2: 0 });
		await efetivacao.estornar('T', d);
		expect(extrato.has(12)).toBe(true);
		expect(saldo()).toBe(0);
	});

	/** Banco falso do cancelamento: desconto efetuado `d`, linha do sai_desc e o cheque 1. */
	function prepararCancelamento(d, { dataCancel = null, movimentoPosterior = {} } = {}) {
		falso.quando(/SELECT S\.COD_DESC AS desconto FROM fin\.sai_desc S/, [{ desconto: d.codigo }]);
		falso.quando(/FROM fin\.desc_cheques D WHERE D\.CODIGO = :d/, [{
			codigo: d.codigo, situacao: 'D', filial: d.filial, conta: d.conta, plano_dinheiro: d.plano_dinheiro, plano_juros: d.plano_juros, movimento: d.movimento_id,
			centro: d.centro, fornecedor: d.fornecedor, historico: d.historico, data_desconto: d.data_desconto, data_efetivacao: d.data_desconto,
		}]);
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :c/, [{ nome: 'Bradesco', agencia: '1', numero: '2' }]);
		falso.quando(/FROM fin\.sai_desc WHERE COD_DESC = :d AND COD_CHEQUE = :c/, () => [{ id: 50, juros: 20, data_cancel: dataCancel }]);
		falso.quando(/FROM pri\.centro_custo/, [{ CODIGO: 3 }]);
		falso.quando(/FROM pub\.cad_forn/, [{ CODIGO: 34, nome: 'Banco' }]);
		falso.quando(/DATA_ULT_DEVOL > '1900-01-01', DATA_ULT_DEVOL/, [{ devolucao: movimentoPosterior.devolucao || dataCancel }]);
		falso.quando(/FROM fin\.sai_desc WHERE COD_CHEQUE = :c AND CODIGO > :id/, movimentoPosterior.desconto ? [{ desconto: movimentoPosterior.desconto }] : []);
		falso.quando(/FROM fin\.depos_cheques X JOIN fin\.depositos D/, movimentoPosterior.deposito ? [{ deposito: movimentoPosterior.deposito }] : []);
	}
	const chequeDescontado = (x = {}) => ({ codigo: 1, numero: '000001', valor: 1000, situacao: 'T', acoes: { cancelar_desconto: { pode: true }, estornar_cancelamento: { pode: true } },
		desconto: { codigo: 3 }, desconto_cancelado: { codigo: 3 }, cod_desc_juros: 0, ...x });
	const CANCELAR = { data: '2026-12-06', conta: 8, plano: 42, juros: 12.5, plano_juros: 37, centro: 3, historico: 'Devolvido', alinea: 11, recebimento: null, pagamento: null };

	test.each([
		['crédito por cheque', []],
		['crédito único (cheques de entrada)', [{ id: 70, numero: '777', banco: '001', agencia: '1', conta: '2', valor: 300, vencimento: '2027-02-01', emitente: 'X' }]],
	])('%s: efetuar → cancelar → estornar o cancelamento → estornar o desconto fecha o saldo', async (_nome, entradas) => {
		const d = aberto({ entradas });
		const ef = await efetivacao.efetuar('T', d, ACESSO);
		const depoisDeEfetuar = saldo();
		prepararCancelamento(efetuado(d, ef));
		const espiaoCheque = jest.spyOn(gCheque, 'exigirCheque').mockResolvedValue(chequeDescontado());
		espioes.push(espiaoCheque);
		const canc = await cancelamento.cancelar(1, CANCELAR, ACESSO);
		expect(saldo()).toBe(b.r2(depoisDeEfetuar - 1000 - 12.5));
		expect(canc.efeitos.logs.length).toBeGreaterThan(0);

		falso.limpar();
		falso.executar.mockImplementation(async (sql, repl) => { falso.estado.gravacoes.push({ sql, repl: repl || {} }); return 1; });
		prepararCancelamento(efetuado(d, ef), { dataCancel: '2026-12-06' });
		espiaoCheque.mockResolvedValue(chequeDescontado({ situacao: 'C', cod_desc_juros: canc.efeitos.juros.pagamento }));
		const est = await cancelamento.estornarCancelamento(1, { data: '2026-12-06' }, ACESSO);
		expect(saldo()).toBe(depoisDeEfetuar);
		const [volta] = falso.gravados(/UPDATE fin\.cheques SET SITUACAO = 'T'/);
		// Crédito único: o crédito novo fica avulso (CHAVE_MVTO 0); por cheque: fica no cheque
		expect(volta.repl.mv).toBe(entradas.length ? 0 : est.efeitos.credito.lancamento);

		await efetivacao.estornar('T', efetuado(d, ef, { 1: volta.repl.mv }));
		expect(saldo()).toBe(0);
	});

	test('cancelar com conta diferente da conta do desconto → 422', async () => {
		const d = efetuado(aberto(), { lancamentos: [], pagamentos: {}, movimento: 0, cheques_criados: [] });
		prepararCancelamento(d);
		espioes.push(jest.spyOn(gCheque, 'exigirCheque').mockResolvedValue(chequeDescontado()));
		await expect(cancelamento.cancelar(1, { ...CANCELAR, conta: 4 }, ACESSO))
			.rejects.toMatchObject({ status: 422, detalhes: expect.arrayContaining([expect.stringMatching(/sai da conta do desconto/)]) });
		expect(extrato.size).toBe(0);
	});

	test('cancelar ou estornar o cancelamento de desconto de empresa não liberada → 404', async () => {
		const d = efetuado(aberto({ filial: 2 }), { lancamentos: [], pagamentos: {}, movimento: 0, cheques_criados: [] });
		prepararCancelamento(d, { dataCancel: '2026-12-06' });
		espioes.push(jest.spyOn(gCheque, 'exigirCheque').mockResolvedValue(chequeDescontado()));
		await expect(cancelamento.cancelar(1, CANCELAR, ACESSO)).rejects.toMatchObject({ status: 404 });
		await expect(cancelamento.estornarCancelamento(1, {}, ACESSO)).rejects.toMatchObject({ status: 404 });
	});

	test.each([
		['nova devolução depois do cancelamento', { devolucao: '2026-12-05' }, /outra devolução/],
		['outro desconto depois do cancelamento', { desconto: 8 }, /entrou no desconto 8/],
		['depósito depois do cancelamento', { deposito: 5 }, /entrou no depósito 5/],
	])('estorno do cancelamento recusado: %s → 409', async (_nome, movimentoPosterior, mensagem) => {
		const d = efetuado(aberto(), { lancamentos: [], pagamentos: {}, movimento: 0, cheques_criados: [] });
		prepararCancelamento(d, { dataCancel: '2026-12-03', movimentoPosterior });
		espioes.push(jest.spyOn(gCheque, 'exigirCheque').mockResolvedValue(chequeDescontado({ situacao: 'C' })));
		await expect(cancelamento.estornarCancelamento(1, { data: '2026-12-06' }, ACESSO)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(mensagem) });
		expect(extrato.size).toBe(0);
	});

	test('estorno do cancelamento com data anterior ao cancelamento → 422', async () => {
		const d = efetuado(aberto(), { lancamentos: [], pagamentos: {}, movimento: 0, cheques_criados: [] });
		prepararCancelamento(d, { dataCancel: '2026-12-06' });
		espioes.push(jest.spyOn(gCheque, 'exigirCheque').mockResolvedValue(chequeDescontado({ situacao: 'C' })));
		await expect(cancelamento.estornarCancelamento(1, { data: '2026-12-05' }, ACESSO)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/anterior ao cancelamento/) });
	});

	test('efetuar com a conta do desconto inativa ou não liberada → 422', async () => {
		chequeConsulta.conta.mockResolvedValue(null);
		await expect(efetivacao.efetuar('T', aberto(), ACESSO)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/não está mais ativa/) });
		expect(extrato.size).toBe(0);
	});
});

describe('concorrência', () => {
	test('deadlock do MySQL vira 409 "outro usuário gravou ao mesmo tempo"', async () => {
		const deadlock = Object.assign(new Error('Deadlock found'), { parent: { code: 'ER_LOCK_DEADLOCK', errno: 1213 } });
		expect(servico.ehConcorrencia(deadlock)).toBe(true);
		expect(servico.ehConcorrencia(new Error('outro'))).toBe(false);
		const gravar = jest.spyOn(gravacao, 'excluir').mockRejectedValue(deadlock);
		await expect(jest.requireActual('../../services/financeiro/desconto_cheque').excluir([3], ACESSO)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/ao mesmo tempo/) });
		gravar.mockRestore();
	});

	test('excluir: lista em ordem crescente e 404 para desconto inexistente ou de empresa não liberada (nada excluído)', async () => {
		const ler = jest.spyOn(consulta, 'ler').mockImplementation(async (codigo) => (codigo === 9 ? null : { codigo, acoes: { excluir: { pode: true } }, cheques_lista: [] }));
		await expect(gravacao.excluir('T', [9, 2], ACESSO)).rejects.toMatchObject({ status: 404 });
		expect(ler.mock.calls.map((c) => c[0])).toEqual([2, 9]);
		expect(falso.gravados(/DELETE FROM fin\.desc_cheques/)).toHaveLength(0);
		ler.mockRestore();
	});
});
