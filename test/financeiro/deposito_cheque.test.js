/*
 * Testes da gravação dos depósitos de cheques (services/financeiro/deposito_cheque/gravacao.js), sem banco, com o
 * banco falso de test/financeiro/banco_falso.js: conferência dos cheques por leitura atual e marcação só de cheque
 * livre (dois depósitos ao mesmo tempo com o mesmo cheque), estorno com lançamento conciliado e CHAVE_MVTO.
 * Rodar: npx jest test/financeiro/deposito_cheque.test.js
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
		emTransacao: (t, rotina) => rotina(t || 'T'),
		__falso: falso,
	};
});

const b = require('../../services/financeiro/baixa/banco');
const gravacao = require('../../services/financeiro/deposito_cheque/gravacao');

const falso = b.__falso;
const ACESSO = { usuario: 7, todos: false, filiais: [1] };
const DADOS = { data_deposito: '2026-12-01', conta: 20, plano: 30, filial: 1, historico: 'Depósito de teste', cheques: [101, 102] };

/** Conta, plano e empresa válidos; cheques 101 e 102 em carteira, livres e visíveis. */
function prepararCadastro({ cheques = [{ codigo: 101, numero: '000101', situacao: 'C', valor: 100 }, { codigo: 102, numero: '000102', situacao: 'C', valor: 50 }], vinculos = [] } = {}) {
	falso.quando(/FROM fin\.ct_mvto/, (r) => [{ codigo: 20, CODIGO: 20, nome: 'Banco', NOME: 'Banco', tipo: 'B', TIPO_CONTA: 'B', ativo: 'S', ATIVO: 'S', filial: 1 }]);
	falso.quando(/conta_vendedor/, [{ conta: 20, CONTA: 20 }]);
	falso.quando(/plano_financeiro/, [{ codigo: 30, CODIGO: 30, nome: 'Plano', NOME: 'Plano', operacional: 'S', OPERACIONAL: 'S', ativo: 'S', ATIVO: 'S', tipo: 'C' }]);
	falso.quando(/FROM pri\.empresas WHERE FILIAL = :f/, (r) => [{ filial: r.f }]);
	falso.quando(/FROM fin\.cheques WHERE CODIGO IN \(:codigos\) FOR UPDATE/, cheques);
	falso.quando(/FROM fin\.depos_cheques WHERE CHEQUE IN \(:codigos\) LOCK IN SHARE MODE/, vinculos);
	falso.quando(/FROM fin\.cheques ch WHERE ch\.CODIGO IN \(:codigos\) AND/, cheques.map((c) => ({ codigo: c.codigo })));
}

beforeEach(() => falso.limpar());

describe('conferência dos cheques (leitura atual)', () => {
	test('cheques lidos com FOR UPDATE e vínculos com LOCK IN SHARE MODE; cheque em outro depósito é recusado (422)', async () => {
		const chequeConta = require('../../services/financeiro/cheque_recebido/consulta');
		const conta = jest.spyOn(chequeConta, 'conta').mockResolvedValue({ codigo: 20, nome: 'Banco' });
		prepararCadastro({ vinculos: [{ cheque: 102, deposito: 9 }] });
		await expect(gravacao.conferir('T', DADOS, ACESSO)).rejects.toMatchObject({ status: 422, detalhes: expect.arrayContaining(['Cheque nº 000102: já está no depósito 9.']) });
		const sqls = falso.consultar.mock.calls.map((c) => c[0]);
		expect(sqls.some((s) => /FROM fin\.cheques WHERE CODIGO IN \(:codigos\) FOR UPDATE/.test(s))).toBe(true);
		expect(sqls.some((s) => /FROM fin\.depos_cheques WHERE CHEQUE IN \(:codigos\) LOCK IN SHARE MODE/.test(s))).toBe(true);
		conta.mockRestore();
	});
});

describe('marcação só de cheque livre', () => {
	test('novo: UPDATE muda menos cheques do que os escolhidos (outro depósito levou um) → 409 e nenhum vínculo gravado', async () => {
		const chequeConta = require('../../services/financeiro/cheque_recebido/consulta');
		const conta = jest.spyOn(chequeConta, 'conta').mockResolvedValue({ codigo: 20, nome: 'Banco' });
		prepararCadastro();
		// O UPDATE dos cheques (SITUACAO = 'C' e fora de depósito) só muda 1 dos 2 (o banco falso devolve 1 linha afetada)
		await expect(gravacao.novo(DADOS, ACESSO)).rejects.toMatchObject({ status: 409 });
		const marcacao = falso.gravados(/UPDATE fin\.cheques ch SET ch\.SITUACAO = 'D'/);
		expect(marcacao).toHaveLength(1);
		expect(marcacao[0].sql).toMatch(/AND ch\.SITUACAO = 'C' AND NOT EXISTS \(SELECT 1 FROM fin\.depos_cheques X WHERE X\.CHEQUE = ch\.CODIGO\)/);
		expect(falso.gravados(/INSERT INTO fin\.depos_cheques/)).toHaveLength(0);
		conta.mockRestore();
	});

	test('novo: todos os cheques marcados → grava os vínculos', async () => {
		const chequeConta = require('../../services/financeiro/cheque_recebido/consulta');
		const conta = jest.spyOn(chequeConta, 'conta').mockResolvedValue({ codigo: 20, nome: 'Banco' });
		prepararCadastro();
		falso.executar.mockImplementation(async (sql, repl) => {
			falso.estado.gravacoes.push({ sql, repl: repl || {} });
			return /UPDATE fin\.cheques ch SET ch\.SITUACAO = 'D'/.test(sql) ? 2 : 1;
		});
		await gravacao.novo(DADOS, ACESSO).catch(() => null); // a leitura final do depósito não é simulada
		expect(falso.gravados(/INSERT INTO fin\.depos_cheques/)).toHaveLength(2);
		conta.mockRestore();
		falso.executar.mockImplementation(async (sql, repl) => { falso.estado.gravacoes.push({ sql, repl: repl || {} }); return 1; });
	});
});

describe('estorno', () => {
	/** Depósito 5 efetuado com os cheques 101 (lançamento 801) e 102 (lançamento 802). */
	function prepararDeposito({ conciliado802 = 'N', existe802 = true } = {}) {
		falso.quando(/FROM fin\.depositos D WHERE D\.CODIGO = :codigo FOR UPDATE/, [{ codigo: 5, situacao: 'D', filial: 1, data_deposito: '2026-12-01', valor_total: 150, conta: 20, plano: 30, centro: 0, historico: 'Dep' }]);
		falso.quando(/WHERE D\.CODIGO = :codigo AND/, [{ codigo: 5, situacao: 'D', filial: 1, data_deposito: '2026-12-01', valor_total: 150, conta: 20, plano: 30, plano_nome: 'Plano', centro: 0, historico: 'Dep', cheques: 2 }]);
		falso.quando(/FROM fin\.depos_cheques dc JOIN fin\.cheques ch ON ch\.CODIGO = dc\.CHEQUE\s+WHERE dc\.DEPOSITO = :codigo ORDER BY ch\.VENCIMENTO, ch\.CODIGO FOR UPDATE/, [
			{ codigo: 101, numero: '000101', situacao: 'D', valor: 100, cliente: 0, chave_mvto: 801 },
			{ codigo: 102, numero: '000102', situacao: 'D', valor: 50, cliente: 0, chave_mvto: 802 },
		]);
		const mvs = [{ mv_id: 801, mv_conciliado: 'N', mv_valor: 100, mv_conta: 20 }, ...(existe802 ? [{ mv_id: 802, mv_conciliado: conciliado802, mv_valor: 50, mv_conta: 20 }] : [])];
		falso.quando(/FROM fin\.mv_conta WHERE CODIGO IN \(:chaves\) FOR UPDATE/, mvs);
		falso.quando(/FROM fin\.mv_conta WHERE CODIGO IN \(:ids\) FOR UPDATE/, (r) => mvs.filter((m) => r.ids.includes(m.mv_id)).map((m) => ({ id: m.mv_id, conciliado: m.mv_conciliado })));
		falso.quando(/FROM fin\.mv_conta WHERE CODIGO = :id FOR UPDATE/, (r) => mvs.filter((m) => m.mv_id === r.id).map((m) => ({ id: m.mv_id, conta: 20, tipo: 'C', valor: m.mv_valor, conciliado: m.mv_conciliado })));
	}

	test('lançamento conciliado lido na trava → 409 e nada excluído', async () => {
		prepararDeposito({ conciliado802: 'S' });
		await expect(gravacao.estornar(5, ACESSO)).rejects.toMatchObject({ status: 409 });
		expect(falso.gravados(/DELETE FROM fin\.mv_conta/)).toHaveLength(0);
	});

	test('CHAVE_MVTO zerado em todos os cheques que ficam, inclusive o do lançamento que não existe mais', async () => {
		prepararDeposito({ existe802: false });
		await gravacao.estornar(5, ACESSO).catch(() => null);
		expect(falso.gravados(/DELETE FROM fin\.mv_conta WHERE/)).toHaveLength(1);
		const zerar = falso.gravados(/UPDATE fin\.cheques SET CHAVE_MVTO = 0 WHERE CODIGO IN/);
		expect(zerar).toHaveLength(1);
		expect(zerar[0].repl.c).toEqual([101, 102]);
	});
});
