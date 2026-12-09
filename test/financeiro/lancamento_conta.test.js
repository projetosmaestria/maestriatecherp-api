/*
 * Testes do novo lançamento em conta movimento (services/financeiro/lancamento_conta e
 * controllers/financeiro/lancamento_conta.js), sem banco: regras da tela (as do btnGravarClick do CADMOVCONTAS.pas),
 * permissões 120.02/.06/.11/.12, lançamento direto com competência, projeto/atividade e saldos pela rotina única
 * (baixa/conta.js), conciliado na data (saldo conciliado também), histórico padrão = nome do plano, conta
 * caixa/inativa/não liberada, plano não operacional, 403 com o caminho, 422 com a lista e a auditoria.
 * Rodar: npx jest test/financeiro/lancamento_conta
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error {
		constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
	}
	const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
	return {
		consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn(),
		FIN: () => 'dp_financeiro', PRI: () => 'dp_principal', PUB: () => 'dp_publico',
		agora: () => ({ data: '2026-12-07', hora: '10:11:12' }), r2,
		moeda: (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
		dataBr: (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''),
		dataValida: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : ''),
		competencia: (d) => `${String(d).slice(5, 7)}/${String(d).slice(0, 4)}`,
		ErroBaixa,
	};
});
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => true) }));
jest.mock('../../services/financeiro/contas_acesso', () => ({
	visivel: jest.fn(async (req, c) => Number(c.codigo) !== 99 && Number(c.filial) === 1),
	condicaoCompleta: jest.fn(async () => ' AND c.FILIAL IN (1) AND c.CODIGO IN (3,5,7)'),
}));

const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const modulos = require('../../utils/modulos_cliente');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const lancamento = require('../../services/financeiro/lancamento_conta');
const regras = require('../../services/financeiro/lancamento_conta/regras');
const controller = require('../../controllers/financeiro/lancamento_conta');

const TODAS = { alterarData: true, conciliar: true, mesesAnteriores: true };
const corpo = (extra = {}) => ({ conta: 3, tipo: 'C', valor: '1.250,40', data: '2026-12-07', competencia: '', plano: 40, centro: '', historico: '', conciliar: false, ...extra });

describe('regras da tela', () => {
	test('corpo completo: valor em reais, competência da data e tipo normalizados', () => {
		const { dados, problemas } = regras.normalizar(corpo({ tipo: 'd', data: '02/12/2026', conciliar: 'S' }));
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ conta: 3, tipo: 'D', valor: 1250.4, data: '2026-12-02', competencia: '12/2026', plano: 40, centro: 0, conciliar: true });
	});

	test('lista as exigências do desktop de uma vez, na ordem da tela', () => {
		const { problemas } = regras.normalizar({ valor: '0' });
		expect(problemas).toEqual([
			'Informe a conta movimento.', 'Escolha se o lançamento é de crédito (entrada) ou débito (saída).', 'Informe um valor maior que zero.',
			'Informe uma data do lançamento válida.', 'Informe uma competência válida (MM/AAAA).', 'Informe o plano financeiro.',
		]);
	});

	test('competência digitada, inválida e atividade sem projeto', () => {
		expect(regras.normalizar(corpo({ competencia: '1/2027' })).dados.competencia).toBe('01/2027');
		expect(regras.normalizar(corpo({ competencia: '2027-03' })).dados.competencia).toBe('03/2027');
		expect(regras.normalizar(corpo({ competencia: '13/2026', atividade: 4, historico: 'x'.repeat(251) })).problemas).toEqual([
			'Informe uma competência válida (MM/AAAA).', 'Escolha o projeto da atividade.', 'O histórico pode ter até 250 caracteres (tem 251).',
		]);
	});

	test('mês anterior e texto do log do desktop', () => {
		expect(regras.mesAnterior('2026-11-30', '2026-12-07')).toBe(true);
		expect(regras.mesAnterior('2026-12-01', '2026-12-07')).toBe(false);
		expect(regras.textoLog({ id: 901, tipo: 'C', conta: 3, valor: 1250.4, data: '2026-12-02' }))
			.toBe('MOVIMENTO DE CONTAS 901/C, conta = 3, valor = (125040/100), data movimento = 02/12/2026');
	});
});

// ------------------------------------------------------------------ banco simulado
let regrasSql = [];
let comandos = [];
const quando = (padrao, resposta) => regrasSql.unshift([padrao, resposta]);
const CONTAS = {
	3: { codigo: 3, nome: 'BANCO A', filial: 1, tipo_conta: 'B', ativa: 'S', saldo_sistema: 5000, saldo_conciliado: 4000 },
	7: { codigo: 7, nome: 'CAIXA LOJA', filial: 1, tipo_conta: 'C', ativa: 'S', saldo_sistema: 0, saldo_conciliado: 0 },
	8: { codigo: 8, nome: 'BANCO ANTIGO', filial: 1, tipo_conta: 'B', ativa: 'N', saldo_sistema: 0, saldo_conciliado: 0 },
	99: { codigo: 99, nome: 'BANCO DE OUTRO', filial: 1, tipo_conta: 'B', ativa: 'S', saldo_sistema: 0, saldo_conciliado: 0 },
};
function prepararBanco() {
	regrasSql = [];
	comandos = [];
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	modulos.ativo.mockResolvedValue(true);
	b.emTransacao.mockImplementation(async (tr, rotina) => rotina('t'));
	const responder = (tipo) => async (sql, repl = {}) => {
		comandos.push({ tipo, sql, repl });
		const regra = regrasSql.find(([padrao]) => padrao.test(sql));
		let resposta = regra ? regra[1] : (tipo === 'consultar' ? [] : 1);
		if (typeof resposta === 'function') resposta = resposta(repl);
		return resposta;
	};
	b.consultar.mockImplementation(responder('consultar'));
	b.executar.mockImplementation(responder('executar'));
	b.inserir.mockImplementation(responder('inserir'));
	quando(/FROM dp_financeiro.ct_mvto c WHERE c.CODIGO = :codigo/, (r) => (CONTAS[r.codigo] ? [CONTAS[r.codigo]] : []));
	quando(/FROM dp_principal.plano_financeiro WHERE CODIGO/, (r) => ({ 40: [{ codigo: 40, nome: 'TARIFAS BANCARIAS', tipo: 'O', ativo: 'S' }], 41: [{ codigo: 41, nome: 'GRUPO', tipo: 'S', ativo: 'S' }] }[r.codigo] || []));
	quando(/FROM dp_principal.centro_custo WHERE CODIGO/, (r) => ({ 2: [{ codigo: 2, nome: 'ADM', ativo: 'S' }], 6: [{ codigo: 6, nome: 'VELHO', ativo: 'N' }] }[r.codigo] || []));
	quando(/FROM dp_publico.projeto WHERE ID_PROJETO/, (r) => (r.p === 10 ? [{ codigo: 10, nome: 'OBRA TESTE' }] : []));
	quando(/FROM dp_publico.projeto_atividades/, (r) => (r.a === 4 && r.p === 10 ? [{ codigo: 4, nome: 'FUNDACAO' }] : []));
	quando(/INSERT INTO dp_financeiro.mv_conta/, () => 901);
}
const sqls = (tipo) => comandos.filter((x) => x.tipo === tipo).map((x) => ({ sql: x.sql.replace(/\s+/g, ' ').trim(), repl: x.repl }));
const visivel = (c) => contasAcesso.visivel(null, c);

describe('gravação', () => {
	beforeEach(prepararBanco);

	test('crédito direto: mv_conta com LANCAMENTO_DIRETO, competência, histórico = nome do plano e saldo do sistema', async () => {
		const r = await lancamento.lancar(corpo(), { visivel, permissoes: TODAS });
		expect(r).toMatchObject({ id: 901, tipo: 'C', valor: 1250.4, data: '2026-12-07', competencia: '12/2026', conciliado: false, historico: 'TARIFAS BANCARIAS' });
		expect(sqls('consultar').filter((x) => /FOR UPDATE/.test(x.sql)).map((x) => x.repl.codigo)).toEqual([3]);
		const [ins] = sqls('inserir');
		expect(ins.sql).toMatch(/, LANCAMENTO_DIRETO, COMPETENCIA\)/);
		expect(ins.repl).toMatchObject({ conta: 3, tipo: 'C', valor: 1250.4, data: '2026-12-07', plano: 40, centro: 0, conciliado: 'N', x_LANCAMENTO_DIRETO: 'S', x_COMPETENCIA: '12/2026', historico: 'TARIFAS BANCARIAS' });
		expect(sqls('executar').map((x) => x.sql)).toEqual(['UPDATE dp_financeiro.ct_mvto SET SALDO_SISTEMA = SALDO_SISTEMA + :valor WHERE CODIGO = :conta']);
		expect(r.log).toBe('MOVIMENTO DE CONTAS 901/C, conta = 3, valor = (125040/100), data movimento = 07/12/2026');
	});

	test('débito conciliado com centro, projeto e atividade: conciliado na data e os dois saldos acertados', async () => {
		const r = await lancamento.lancar(corpo({ tipo: 'D', conciliar: true, centro: 2, projeto: 10, atividade: 4, historico: 'Tarifa', competencia: '11/2026' }), { visivel, permissoes: TODAS, projetos: true });
		expect(r).toMatchObject({ conciliado: true, historico: 'Tarifa', competencia: '11/2026', projeto: { nome: 'OBRA TESTE' }, atividade: { nome: 'FUNDACAO' } });
		expect(sqls('inserir')[0].repl).toMatchObject({ tipo: 'D', conciliado: 'S', conciliacao: '2026-12-07', centro: 2, x_ID_PROJETO: 10, x_ID_ATIVIDADE: 4, x_COMPETENCIA: '11/2026' });
		expect(sqls('executar').map((x) => x.sql)).toEqual([
			'UPDATE dp_financeiro.ct_mvto SET SALDO_SISTEMA = SALDO_SISTEMA - :valor WHERE CODIGO = :conta',
			'UPDATE dp_financeiro.ct_mvto SET SALDO_CONCILIADO = SALDO_CONCILIADO - :valor WHERE CODIGO = :conta',
		]);
	});

	test('conta caixa ou não liberada, plano não operacional, centro inativo, projeto errado: 422 com tudo e nada gravado', async () => {
		await expect(lancamento.lancar(corpo({ conta: 7, plano: 41, centro: 6, projeto: 10, atividade: 5 }), { visivel, permissoes: TODAS, projetos: true })).rejects.toMatchObject({
			status: 422,
			detalhes: { erros: [
				'A conta 7 - CAIXA LOJA é do tipo caixa: use os lançamentos do Resumo de caixa.',
				'O plano financeiro 41 - GRUPO não é operacional.',
				'O centro de custo 6 - VELHO está inativo.',
				'A atividade 5 não é do projeto 10.',
			] },
		});
		await expect(lancamento.lancar(corpo({ conta: 99 }), { visivel, permissoes: TODAS })).rejects.toMatchObject({ detalhes: { erros: ['Conta movimento 99 não encontrada ou não liberada para você.'] } });
		await expect(lancamento.lancar(corpo({ conta: 8 }), { visivel, permissoes: TODAS })).rejects.toMatchObject({ detalhes: { erros: ['A conta 8 - BANCO ANTIGO está inativa.'] } });
		await expect(lancamento.lancar(corpo({ projeto: 10 }), { visivel, permissoes: TODAS, projetos: false })).rejects.toMatchObject({ detalhes: { erros: [expect.stringMatching(/módulo de projetos não está ativo/)] } });
		expect(sqls('inserir')).toEqual([]);
		expect(sqls('executar')).toEqual([]);
	});

	test('permissões do conteúdo: data diferente de hoje (120.11), conciliar (120.06) e mês anterior (120.12), antes do banco', async () => {
		const sem = { alterarData: false, conciliar: false, mesesAnteriores: false };
		await expect(lancamento.lancar(corpo({ data: '2026-12-06' }), { visivel, permissoes: sem })).rejects.toMatchObject({ status: 403, detalhes: { permissao: '120.11' } });
		await expect(lancamento.lancar(corpo({ conciliar: true }), { visivel, permissoes: sem })).rejects.toMatchObject({ status: 403, detalhes: { permissao: '120.06' } });
		await expect(lancamento.lancar(corpo({ conciliar: true, data: '2026-11-30' }), { visivel, permissoes: { ...TODAS, mesesAnteriores: false } }))
			.rejects.toMatchObject({ status: 422, detalhes: { permissao: '120.12', erros: ['A data de conciliação não pode ser de mês anterior ao atual.'] } });
		expect(comandos).toEqual([]);
		await expect(lancamento.lancar(corpo({ data: '2026-11-30' }), { visivel, permissoes: { ...TODAS, mesesAnteriores: false } })).resolves.toMatchObject({ id: 901 });
	});

	test('opções: hoje, competência e permissões da tela', () => {
		expect(lancamento.opcoes({ permissoes: { alterarData: true, conciliar: false, mesesAnteriores: false }, projetos: true })).toMatchObject({
			hoje: '2026-12-07', competencia: '12/2026', projetos: true, permissoes: { alterar_data: true, conciliar: false, meses_anteriores: false },
		});
	});
});

describe('controller', () => {
	beforeEach(prepararBanco);
	const resposta = () => {
		const res = { statusCode: 200, corpo: null };
		res.status = jest.fn((s) => { res.statusCode = s; return res; });
		res.json = jest.fn((c) => { res.corpo = c; return res; });
		return res;
	};

	test('sem a 120.02: 403 com o caminho, sem gravar', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.lancar({ userId: 3, body: corpo() }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '120.02', message: expect.stringMatching(/120 - Conciliação \/ Lançamentos &gt; Marcar Novo \(120.02\)/) });
		expect(comandos).toEqual([]);
	});

	test('sem a 120.11: 403 com o caminho da função', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '120.11');
		const res = resposta();
		await controller.lancar({ userId: 3, body: corpo({ data: '2026-12-01' }) }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '120.11', message: expect.stringMatching(/Marcar Altera data da Conciliação\/Lançamento ao incluir \(120.11\)/) });
	});

	test('lançamento: 201 com o saldo novo, log de auditoria "I" e o log do desktop', async () => {
		const res = resposta();
		await controller.lancar({ userId: 3, body: corpo({ centro: 2 }) }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toMatchObject({ message: 'Lançamento gerado com sucesso!', id: 901, conta: { codigo: 3 }, centro: { codigo: 2 } });
		expect(res.corpo.log).toBeUndefined();
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'mv_conta', acao: 'I', registroId: 901, depois: expect.objectContaining({ tipo: 'Crédito', valor: '1.250,40', competencia: '12/2026', centro: '2 - ADM' }),
		}));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', 'MOVIMENTO DE CONTAS 901/C, conta = 3, valor = (125040/100), data movimento = 07/12/2026');
	});

	test('opções: permissões conferidas e módulo de projetos', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '120.12');
		modulos.ativo.mockResolvedValue(false);
		const res = resposta();
		await controller.opcoes({ userId: 3 }, res);
		expect(res.corpo).toMatchObject({ projetos: false, permissoes: { alterar_data: true, conciliar: true, meses_anteriores: false } });
	});

	test('422 chega à tela com a lista em erros e sem auditoria; conta não liberada: 404', async () => {
		let res = resposta();
		await controller.lancar({ userId: 3, body: corpo({ conta: 7 }) }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['A conta 7 - CAIXA LOJA é do tipo caixa: use os lançamentos do Resumo de caixa.']);
		expect(auditoria.registrar).not.toHaveBeenCalled();
		res = resposta();
		await controller.conta({ userId: 3, params: { codigo: '99' } }, res);
		expect(res.statusCode).toBe(404);
	});
});
