/*
 * Financiamentos e empréstimos (services/financeiro/emprestimo.js e controllers/financeiro/emprestimo.js), sem banco:
 * permissões (124.01, supervisor e acesso restrito), validação completa (422), filial não liberada (404), conta não
 * liberada (403), gatilho SQLSTATE 45000 (409), lançamentos em mv_conta (crédito + juros C/D na conta caixa padrão),
 * parcelas em aberto em ct_pagar, auditoria registrada e regras de cálculo/divisão.
 * Rodar: npx jest test/financeiro/emprestimo.test.js
 */

jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real,
		FIN: () => 'fin',
		PRI: () => 'pri',
		PUB: () => 'pub',
		consultar: falso.consultar,
		executar: falso.executar,
		inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'),
		agora: () => ({ data: '2026-11-24', hora: '14:00:00' }),
		__falso: falso,
	};
});

jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));

jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));

jest.mock('../../utils/filiais_usuario', () => ({
	liberada: jest.fn(async (_req, filial) => Number(filial) === 1),
}));

jest.mock('../../services/financeiro/contas_acesso', () => ({
	MENSAGEM: 'Conta movimento não liberada para você (Cadastros > Colaboradores > Contas do colaborador).',
	liberada: jest.fn(async () => true),
}));

const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const servico = require('../../services/financeiro/emprestimo');
const controller = require('../../controllers/financeiro/emprestimo');

const falso = b.__falso;

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.send = (j) => { res.corpo = j; return res; };
	return res;
};

const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 7, supervisor: 'N', restrito: false, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};

const pedidoValido = (extra = {}) => ({
	plano_financeiro: 10,
	centro_custo: 2,
	documento: 'Emp-2026',
	valor_credito: 1000,
	valor_pagar: 1120,
	conta_destino: 5,
	plano_juros: 11,
	centro_custo_juros: 3,
	filial: 1,
	fornecedor: 25,
	tipo_pagamento: 4,
	competencia: '11/2026',
	data_lancamento: '2026-11-24',
	historico: '',
	parcelas: [
		{ parcela: 1, documento: 'Emp-2026-01/02', valor: 560, vencimento: '2026-12-24' },
		{ parcela: 2, documento: 'Emp-2026-02/02', valor: 560, vencimento: '2027-01-23' },
	],
	...extra,
});

function configurarCadastrosPadrao() {
	falso.quando(/FROM pri\.empresas WHERE FILIAL = :f/, [{ codigo: 1, nome: 'Matriz', conta: 9 }]);
	falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :c/, [{ codigo: 25, razao_social: 'Banco Exemplo S/A', fantasia: 'Banco Exemplo' }]);
	falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ codigo: 5, nome: 'Conta Corrente Principal', tipo: 'B', filial: 1, ativa: 'S' }]);
	falso.quando(/FROM pri\.plano_financeiro WHERE CODIGO = :c/, (r) => {
		if (r.c === 10) return [{ codigo: 10, nome: 'Empréstimos bancários', tipo: 'O' }];
		if (r.c === 11) return [{ codigo: 11, nome: 'Juros passivos', tipo: 'O' }];
		if (r.c === 99) return [{ codigo: 99, nome: 'Despesas Financeiras', tipo: 'T' }];
		return [];
	});
	falso.quando(/FROM pri\.centro_custo WHERE CODIGO = :c/, (r) => ([2, 3].includes(r.c) ? [{ codigo: r.c }] : []));
	falso.quando(/FROM fin\.tip_rece WHERE CODIGO = :c/, [{ codigo: 4, nome: 'Boleto bancário', ativo: 'S' }]);
	falso.quando(/FROM fin\.conta_vendedor WHERE PADRAO = 'S'/, [{ conta: 8 }]);
}

beforeEach(() => {
	jest.clearAllMocks();
	falso.limpar();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.liberada.mockImplementation(async (_req, filial) => Number(filial) === 1);
	contasAcesso.liberada.mockImplementation(async () => true);
	configurarCadastrosPadrao();
});

describe('cálculos e geração de parcelas (puros)', () => {
	test('divide parcelas fechando diferença de centavos na última e calcula prazo médio', () => {
		const lista = servico.gerarParcelas({ documento: 'CTR 100', total: 100, quantidade: 3, dias_primeira: 10, intervalo: 30, hoje: '2026-11-01' });
		expect(lista).toEqual([
			{ parcela: 1, documento: 'CTR 100-01/03', valor: 33.33, vencimento: '2026-11-11' },
			{ parcela: 2, documento: 'CTR 100-02/03', valor: 33.33, vencimento: '2026-12-11' },
			{ parcela: 3, documento: 'CTR 100-03/03', valor: 33.34, vencimento: '2027-01-10' },
		]);
		expect(servico.prazoMedio(lista, '2026-11-01')).toBe(40);
	});

	test('trunca base do documento longo preservando o sufixo -01/0N dentro de 30 caracteres', () => {
		const doc = servico.documentoParcela('CONTRATO-FINANCIAMENTO-EXTENSO-2026', 1, 12);
		expect(doc.length).toBeLessThanOrEqual(30);
		expect(doc.endsWith('-01/12')).toBe(true);
	});
});

describe('permissão (403)', () => {
	test('GET /emprestimo/parcelas sem 124.01: 403 citando 124.01', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const r = await pedir(controller.parcelas, { query: { documento: 'DOC', total: '100', quantidade: '2' } });
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toMatch(/124\.01/);
	});

	test('POST /emprestimo sem 124.01: 403 com caminho, nada gravado nem auditado', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const r = await pedir(controller.efetuar, { body: pedidoValido() });
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toMatch(/124\.01/);
		expect(falso.estado.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('supervisor e acesso restrito passam mesmo sem permissão vinculada', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const rSup = await pedir(controller.parcelas, { supervisor: 'S', query: { documento: 'A', total: '10', quantidade: '1' } });
		const rRes = await pedir(controller.parcelas, { restrito: true, query: { documento: 'A', total: '10', quantidade: '1' } });
		expect(rSup.statusCode).toBe(200);
		expect(rRes.statusCode).toBe(200);
	});
});

describe('validação (422)', () => {
	test('campos obrigatórios ausentes ou inválidos: 422 listando todos os problemas', async () => {
		const r = await pedir(controller.efetuar, { body: { valor_credito: 0, valor_pagar: 0, competencia: '13/2026', parcelas: [] } });
		expect(r.statusCode).toBe(422);
		expect(Array.isArray(r.corpo.erros)).toBe(true);
		expect(r.corpo.erros.length).toBeGreaterThanOrEqual(8);
		expect(falso.estado.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('soma das parcelas diferente do valor a pagar: 422', async () => {
		const r = await pedir(controller.efetuar, {
			body: pedidoValido({
				parcelas: [
					{ parcela: 1, documento: 'Emp-2026-01/02', valor: 500, vencimento: '2026-12-24' },
					{ parcela: 2, documento: 'Emp-2026-02/02', valor: 500, vencimento: '2027-01-23' },
				],
			}),
		});
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/soma das parcelas/i);
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('recusa conta destino tipo Caixa e plano financeiro titular (TIPO = T)', async () => {
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ codigo: 5, nome: 'Caixa Balcão', tipo: 'C', filial: 1, ativa: 'S' }]);
		const r = await pedir(controller.efetuar, { body: pedidoValido({ plano_financeiro: 99 }) });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros.some((e) => /Caixa/i.test(e))).toBe(true);
		expect(r.corpo.erros.some((e) => /operacional/i.test(e))).toBe(true);
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('vínculo inexistente (fornecedor/tipo de pagamento): 422', async () => {
		falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :c/, []);
		falso.quando(/FROM fin\.tip_rece WHERE CODIGO = :c/, []);
		const r = await pedir(controller.efetuar, { body: pedidoValido() });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros.some((e) => /Fornecedor/i.test(e))).toBe(true);
		expect(r.corpo.erros.some((e) => /Tipo de pagamento/i.test(e))).toBe(true);
	});
});

describe('filial não liberada (404) e conta não liberada (403)', () => {
	test('empresa não liberada ao usuário: 404 sem gravar nem auditar', async () => {
		const r = await pedir(controller.efetuar, { body: pedidoValido({ filial: 2 }) });
		expect(r.statusCode).toBe(404);
		expect(falso.estado.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('conta movimento de filial não liberada: 404', async () => {
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ codigo: 5, nome: 'Conta Filial 2', tipo: 'B', filial: 2, ativa: 'S' }]);
		const r = await pedir(controller.efetuar, { body: pedidoValido() });
		expect(r.statusCode).toBe(404);
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('conta movimento fora de conta_vendedor: 403', async () => {
		contasAcesso.liberada.mockResolvedValue(false);
		const r = await pedir(controller.efetuar, { body: pedidoValido() });
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toMatch(/Contas do colaborador/);
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
});

describe('bloqueio de gatilho no banco (409)', () => {
	test('SQLSTATE 45000 ao inserir ct_pagar devolve 409 com a mensagem do gatilho', async () => {
		falso.inserir.mockImplementationOnce(async () => 101) // crédito
			.mockImplementationOnce(async () => 102) // juros C
			.mockImplementationOnce(async () => 103) // juros D
			.mockImplementationOnce(async () => {
				const err = new Error('Bloqueado por gatilho');
				err.original = { sqlState: '45000', sqlMessage: 'Operação bloqueada pela política financeira.' };
				throw err;
			});
		const r = await pedir(controller.efetuar, { body: pedidoValido() });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.message).toBe('Operação bloqueada pela política financeira.');
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

describe('efetivação e auditoria', () => {
	test('lança crédito na conta destino (atualizando SALDO_SISTEMA), juros C+D na conta caixa padrão (sem mexer no saldo), gera parcelas em aberto e audita', async () => {
		const r = await pedir(controller.efetuar, { body: pedidoValido() });
		expect(r.statusCode).toBe(201);
		expect(r.corpo.valor_credito).toBe(1000);
		expect(r.corpo.valor_juros).toBe(120);
		expect(r.corpo.valor_pagar).toBe(1120);
		expect(r.corpo.conta_caixa_juros).toBe(8);
		expect(r.corpo.lancamentos_juros).toHaveLength(2);
		expect(r.corpo.parcelas).toHaveLength(2);

		// 3 lançamentos em mv_conta: 1 crédito na conta 5 + 2 (C e D) de juros na conta caixa 8
		const mvs = falso.gravados(/INSERT INTO fin\.mv_conta/);
		expect(mvs).toHaveLength(3);
		expect(mvs[0].repl).toMatchObject({ conta: 5, tipo: 'C', valor: 1000, plano: 10, centro: 2, conciliado: 'N' });
		expect(mvs[0].repl.historico).toMatch(/^Empréstimo - Documento: Emp-2026/);
		expect(mvs[1].repl).toMatchObject({ conta: 8, tipo: 'C', valor: 120, plano: 11, centro: 3 });
		expect(mvs[2].repl).toMatchObject({ conta: 8, tipo: 'D', valor: 120, plano: 11, centro: 3 });

		// Só 1 atualização de saldo (SALDO_SISTEMA da conta destino 5); juros não mexem em saldo
		const saldos = falso.gravados(/UPDATE fin\.ct_mvto SET SALDO_SISTEMA/);
		expect(saldos).toHaveLength(1);
		expect(saldos[0].repl).toEqual({ valor: 1000, conta: 5 });

		// 2 parcelas em ct_pagar, em aberto, preservando maiúsculas/minúsculas do documento e histórico padrão
		const pagars = falso.gravados(/INSERT INTO fin\.ct_pagar/);
		expect(pagars).toHaveLength(2);
		expect(pagars[0].repl).toMatchObject({
			filial: 1, documento: 'Emp-2026-01/02', fornecedor: 25, valor: 560, data: '2026-12-24',
			plano: 10, centro: 2, tipoPagamento: 4, competencia: '11/2026', parcela: 1, valorPago: 0, dataPgto: '0000-00-00',
		});
		// inserirPagar normaliza o histórico em ASCII (b.ascii) para a coluna do desktop
		expect(pagars[0].repl.historico).toMatch(/Referente a parcela de Emprestimo - Documento: Emp-2026/);

		// Auditoria: 1 mv_conta + 2 ct_pagar
		expect(auditoria.registrar).toHaveBeenCalledTimes(3);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'mv_conta', acao: 'I' }));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ct_pagar', acao: 'I' }));
	});

	test('sem juros (valor_pagar = valor_credito): não lança par de juros e usa fallback de empresas.CONTA_CAIXA quando há juros sem conta padrão no colaborador', async () => {
		const rSemJuros = await pedir(controller.efetuar, {
			body: pedidoValido({
				valor_credito: 1000,
				valor_pagar: 1000,
				parcelas: [{ parcela: 1, documento: 'Emp-2026-01/01', valor: 1000, vencimento: '2026-12-24' }],
			}),
		});
		expect(rSemJuros.statusCode).toBe(201);
		expect(rSemJuros.corpo.lancamentos_juros).toEqual([]);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)).toHaveLength(1);

		falso.limpar();
		configurarCadastrosPadrao();
		falso.quando(/FROM fin\.conta_vendedor WHERE PADRAO = 'S'/, []);
		const rFallback = await pedir(controller.efetuar, { body: pedidoValido() });
		expect(rFallback.statusCode).toBe(201);
		expect(rFallback.corpo.conta_caixa_juros).toBe(9);
	});
});
