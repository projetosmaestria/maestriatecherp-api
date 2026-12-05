/*
 * Testes da transferência de valores entre contas (services/financeiro/transferencia_contas e
 * controllers/financeiro/transferencia_contas.js), sem banco: regras da tela (as do btnTransferirClick do desktop),
 * lançamentos de saída e entrada com os saldos pela rotina única (baixa/conta.js), conciliado na data, contas
 * travadas em ordem, conta caixa/inativa/não liberada, plano não operacional, 403 sem a 125.01, 422 com a lista,
 * auditoria (log_alteracao dos dois lançamentos + log do desktop) e o recibo.
 * Rodar: npx jest test/financeiro/transferencia_contas
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error {
		constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
	}
	const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
	return {
		consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn(),
		FIN: () => 'dp_financeiro', PRI: () => 'dp_principal', PUB: () => 'dp_publico',
		agora: () => ({ data: '2026-12-03', hora: '10:11:12' }), r2,
		moeda: (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
		dataBr: (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''),
		dataValida: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : ''),
		competencia: (d) => `${String(d).slice(5, 7)}/${String(d).slice(0, 4)}`,
		ErroBaixa,
	};
});
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/financeiro/contas_acesso', () => ({
	visivel: jest.fn(async (req, c) => Number(c.codigo) !== 99 && Number(c.filial) === 1),
	condicaoCompleta: jest.fn(async () => ' AND c.FILIAL IN (1) AND c.CODIGO IN (3,5,7)'),
}));

const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const transferencia = require('../../services/financeiro/transferencia_contas');
const regras = require('../../services/financeiro/transferencia_contas/regras');
const controller = require('../../controllers/financeiro/transferencia_contas');

const corpo = (extra = {}) => ({ origem: 3, destino: 5, valor: '1.250,40', data: '2026-12-02', plano: 40, centro: '', historico: '', conciliar: false, ...extra });

describe('regras da tela', () => {
	test('corpo completo: valor em reais, data e conciliado normalizados', () => {
		const { dados, problemas } = regras.normalizar(corpo({ conciliar: 'S', data: '02/12/2026' }));
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ origem: 3, destino: 5, valor: 1250.4, data: '2026-12-02', plano: 40, centro: 0, historico: '', conciliar: true });
	});

	test('lista as exigências do desktop de uma vez, na ordem da tela', () => {
		const { problemas } = regras.normalizar({ valor: '0' });
		expect(problemas).toEqual([
			'Informe a conta de origem.', 'Informe a conta de destino.', 'Informe um valor maior que zero.',
			'Informe uma data da transferência válida.', 'Informe o plano financeiro.',
		]);
	});

	test('contas iguais, data inexistente, valor inválido e histórico longo', () => {
		const { problemas } = regras.normalizar(corpo({ destino: 3, data: '2026-02-30', valor: 'abc', historico: 'x'.repeat(251) }));
		expect(problemas).toEqual(expect.arrayContaining([
			'A conta de destino deve ser diferente da conta de origem.', 'Informe um valor maior que zero.',
			'Informe uma data da transferência válida.', 'O histórico pode ter até 250 caracteres (tem 251).',
		]));
	});

	test('histórico em branco: cada lado diz a outra conta; digitado: o mesmo nos dois', () => {
		const origem = { codigo: 3, nome: 'BANCO A' };
		const destino = { codigo: 5, nome: 'BANCO B' };
		expect(regras.historicos({ historico: '', origem, destino })).toEqual({
			debito: 'Transferência para a conta 5 - BANCO B', credito: 'Transferência da conta 3 - BANCO A',
		});
		expect(regras.historicos({ historico: 'Aporte', origem, destino })).toEqual({ debito: 'Aporte', credito: 'Aporte' });
	});
});

// ------------------------------------------------------------------ banco simulado
let regrasSql = [];
let comandos = [];
const quando = (padrao, resposta) => regrasSql.unshift([padrao, resposta]);
const CONTAS = {
	3: { codigo: 3, nome: 'BANCO A', filial: 1, tipo_conta: 'B', ativa: 'S', saldo_sistema: 5000, saldo_conciliado: 4000 },
	5: { codigo: 5, nome: 'BANCO B', filial: 1, tipo_conta: 'B', ativa: 'S', saldo_sistema: 100, saldo_conciliado: 100 },
	7: { codigo: 7, nome: 'CAIXA LOJA', filial: 1, tipo_conta: 'C', ativa: 'S', saldo_sistema: 0, saldo_conciliado: 0 },
	8: { codigo: 8, nome: 'BANCO ANTIGO', filial: 1, tipo_conta: 'B', ativa: 'N', saldo_sistema: 0, saldo_conciliado: 0 },
	99: { codigo: 99, nome: 'BANCO DE OUTRO', filial: 1, tipo_conta: 'B', ativa: 'S', saldo_sistema: 0, saldo_conciliado: 0 },
};
function prepararBanco() {
	regrasSql = [];
	comandos = [];
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	b.emTransacao.mockImplementation(async (tr, rotina) => rotina('t'));
	const responder = (tipo) => async (sql, repl = {}) => {
		comandos.push({ tipo, sql, repl });
		const regra = regrasSql.find(([padrao]) => padrao.test(sql));
		let resposta = regra ? regra[1] : (tipo === 'inserir' ? 1 : tipo === 'executar' ? 1 : []);
		if (typeof resposta === 'function') resposta = resposta(repl);
		return resposta;
	};
	b.consultar.mockImplementation(responder('consultar'));
	b.executar.mockImplementation(responder('executar'));
	b.inserir.mockImplementation(responder('inserir'));
	quando(/FROM dp_financeiro.ct_mvto c WHERE c.CODIGO = :codigo/, (r) => (CONTAS[r.codigo] ? [CONTAS[r.codigo]] : []));
	quando(/FROM dp_principal.plano_financeiro WHERE CODIGO/, (r) => ({ 40: [{ codigo: 40, nome: 'TRANSFERENCIAS', tipo: 'O', ativo: 'S' }], 41: [{ codigo: 41, nome: 'GRUPO', tipo: 'S', ativo: 'S' }] }[r.codigo] || []));
	quando(/FROM dp_principal.centro_custo WHERE CODIGO/, (r) => ({ 2: [{ codigo: 2, nome: 'ADM', ativo: 'S' }], 6: [{ codigo: 6, nome: 'VELHO', ativo: 'N' }] }[r.codigo] || []));
	let proximo = 900;
	quando(/INSERT INTO dp_financeiro.mv_conta/, () => ++proximo);
}
const sqls = (tipo) => comandos.filter((x) => x.tipo === tipo).map((x) => ({ sql: x.sql.replace(/\s+/g, ' ').trim(), repl: x.repl }));
const visivel = (c) => contasAcesso.visivel(null, c);

describe('gravação', () => {
	beforeEach(prepararBanco);

	test('saída na origem e entrada no destino, saldos do sistema acertados e contas travadas em ordem', async () => {
		const r = await transferencia.transferir(corpo({ origem: 5, destino: 3, historico: 'Aporte' }), { visivel });
		expect(r).toMatchObject({ debito: 901, credito: 902, valor: 1250.4, data: '2026-12-02', conciliado: false });
		const travas = sqls('consultar').filter((x) => /FOR UPDATE/.test(x.sql)).map((x) => x.repl.codigo);
		expect(travas).toEqual([3, 5]);
		const inserts = sqls('inserir');
		expect(inserts.map((x) => [x.repl.conta, x.repl.tipo, x.repl.valor, x.repl.data, x.repl.plano, x.repl.conciliado, x.repl.historico]))
			.toEqual([[5, 'D', 1250.4, '2026-12-02', 40, 'N', 'Aporte'], [3, 'C', 1250.4, '2026-12-02', 40, 'N', 'Aporte']]);
		const saldos = sqls('executar').map((x) => x.sql);
		expect(saldos).toEqual([
			'UPDATE dp_financeiro.ct_mvto SET SALDO_SISTEMA = SALDO_SISTEMA - :valor WHERE CODIGO = :conta',
			'UPDATE dp_financeiro.ct_mvto SET SALDO_SISTEMA = SALDO_SISTEMA + :valor WHERE CODIGO = :conta',
		]);
		expect(r.log).toBe('TRANSFERÊNCIA ENTRE CONTAS - Conta origem: 5/BANCO B; Conta destino: 3/BANCO A; Valor: R$ 1.250,40');
	});

	test('conciliado: os dois lançamentos nascem conciliados na data e o saldo conciliado também muda', async () => {
		await transferencia.transferir(corpo({ conciliar: true, centro: 2 }), { visivel });
		const inserts = sqls('inserir');
		expect(inserts.every((x) => x.repl.conciliado === 'S' && x.repl.conciliacao === '2026-12-02' && x.repl.centro === 2)).toBe(true);
		expect(sqls('executar').filter((x) => /SALDO_CONCILIADO/.test(x.sql))).toHaveLength(2);
	});

	test('conta caixa, inativa ou não liberada; plano não operacional; centro inativo: 422 com tudo e nada gravado', async () => {
		await expect(transferencia.transferir(corpo({ origem: 7, destino: 99, plano: 41, centro: 6 }), { visivel })).rejects.toMatchObject({
			status: 422,
			detalhes: { erros: [
				'A conta de origem (7 - CAIXA LOJA) é do tipo caixa: use as transferências do Resumo de caixa.',
				'Conta de destino 99 não encontrada ou não liberada para você.',
				'O plano financeiro 41 - GRUPO não é operacional.',
				'O centro de custo 6 - VELHO está inativo.',
			] },
		});
		await expect(transferencia.transferir(corpo({ destino: 8 }), { visivel })).rejects.toMatchObject({
			detalhes: { erros: ['A conta de destino (8 - BANCO ANTIGO) está inativa.'] },
		});
		expect(sqls('inserir')).toEqual([]);
		expect(sqls('executar')).toEqual([]);
	});

	test('problemas da tela barram antes do banco', async () => {
		await expect(transferencia.transferir({ origem: 3, destino: 3 }, { visivel })).rejects.toMatchObject({ status: 422 });
		expect(comandos).toEqual([]);
	});

	test('busca de contas: sem caixa, só ativas, com a condição das contas liberadas e o código exato', async () => {
		quando(/FROM dp_financeiro.ct_mvto c WHERE c.TIPO_CONTA/, [CONTAS[3]]);
		quando(/SELECT COUNT\(\*\) AS total FROM dp_financeiro.ct_mvto/, [{ total: 1 }]);
		const r = await transferencia.buscarContas({ texto: '3,', condicao: ' AND c.CODIGO IN (3,5)' });
		expect(r).toEqual({ total: 1, data: [expect.objectContaining({ codigo: 3, tipo_nome: 'Bancária', saldo_sistema: 5000 })] });
		const [contagem] = sqls('consultar');
		expect(contagem.sql).toMatch(/TIPO_CONTA <> 'C' AND IFNULL\(c.ATIVA, 'S'\) <> 'N' AND c.CODIGO IN \(3,5\) AND c.CODIGO = :codigo_exato/);
		expect(contagem.repl).toEqual({ codigo_exato: 3 });
	});

	test('recibo: só quando os dois lançamentos formam a transferência', async () => {
		const mv = { 901: { id: 901, conta: 3, data: '2026-12-02', tipo: 'D', valor: 10, historico: 'Aporte', conciliado: 'N', plano: 40, centro: 0 },
			902: { id: 902, conta: 5, data: '2026-12-02', tipo: 'C', valor: 10, historico: 'Aporte', conciliado: 'N', plano: 40, centro: 0 },
			903: { id: 903, conta: 5, data: '2026-12-01', tipo: 'C', valor: 10, historico: 'Outro', conciliado: 'N', plano: 40, centro: 0 } };
		quando(/FROM dp_financeiro.mv_conta WHERE CODIGO = :id/, (r) => (mv[r.id] ? [mv[r.id]] : []));
		quando(/FROM dp_principal.empresas WHERE FILIAL/, [{ filial: 1, razao_social: 'EMPRESA TESTE LTDA', cnpj: '11.222.333/0001-81', cidade: 'NAVEGANTES', uf: 'SC' }]);
		const r = await transferencia.recibo({ debito: 901, credito: 902 }, { visivel });
		expect(r).toMatchObject({ valor: 10, extenso: 'dez reais', origem: { codigo: 3 }, destino: { codigo: 5 }, plano: { nome: 'TRANSFERENCIAS' }, empresa: { cidade: 'NAVEGANTES' } });
		await expect(transferencia.recibo({ debito: 901, credito: 903 }, { visivel })).rejects.toMatchObject({ status: 404 });
		await expect(transferencia.recibo({ debito: 902, credito: 901 }, { visivel })).rejects.toMatchObject({ status: 404 });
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

	test('sem a 125.01: 403 com o caminho, sem gravar', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.transferir({ userId: 3, body: corpo() }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '125.01', message: expect.stringMatching(/Movimento de contas &gt; 125 - Transferências/) });
		expect(comandos).toEqual([]);
	});

	test('transferência: 201 com os saldos, log de auditoria "I" dos dois lançamentos e o log do desktop', async () => {
		const res = resposta();
		await controller.transferir({ userId: 3, body: corpo() }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toMatchObject({ debito: 901, credito: 902, origem: { codigo: 3 }, destino: { codigo: 5 } });
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'mv_conta', acao: 'I', registroId: 901, depois: expect.objectContaining({ tipo: 'Saída', valor: '1.250,40' }) }));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'mv_conta', acao: 'I', registroId: 902, depois: expect.objectContaining({ tipo: 'Entrada' }) }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/^TRANSFERÊNCIA ENTRE CONTAS - Conta origem: 3\/BANCO A/));
	});

	test('422 chega à tela com a lista em erros e sem auditoria', async () => {
		const res = resposta();
		await controller.transferir({ userId: 3, body: corpo({ destino: 7 }) }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['A conta de destino (7 - CAIXA LOJA) é do tipo caixa: use as transferências do Resumo de caixa.']);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('conta não liberada (outra empresa ou fora de Contas do colaborador): 404', async () => {
		const res = resposta();
		await controller.conta({ userId: 3, params: { codigo: '99' } }, res);
		expect(res.statusCode).toBe(404);
	});

	test('recibo sem os dois lançamentos: 422', async () => {
		const res = resposta();
		await controller.recibo({ userId: 3, query: { debito: '901' } }, res);
		expect(res.statusCode).toBe(422);
	});
});
