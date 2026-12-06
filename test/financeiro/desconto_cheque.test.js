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
	falso.quando(/FROM fin\.cheques WHERE CODIGO IN \(:codigos\) FOR UPDATE/, lista);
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
		expect(sqls.some((s) => /FROM fin\.cheques WHERE CODIGO IN \(:codigos\) FOR UPDATE/.test(s))).toBe(true);
		expect(sqls.some((s) => /FROM fin\.sai_desc[\s\S]*LOCK IN SHARE MODE/.test(s))).toBe(true);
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
