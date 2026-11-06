/*
 * Utilitários de recálculo (Financeiro > Utilitários do desktop), sem banco: conferência dos créditos de clientes e
 * fornecedores e dos saldos das contas movimento, e o recálculo em lote (só grava quem mudou). Banco falso:
 * test/financeiro/banco_falso.js. Rodar: npx jest test/financeiro/recalculos
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), __falso: falso,
	};
});

const b = require('../../services/financeiro/baixa/banco');
const credito = require('../../services/financeiro/baixa/credito');
const fornecedor = require('../../services/financeiro/baixa/credito_fornecedor');
const conta = require('../../services/financeiro/baixa/conta');

const falso = b.__falso;
beforeEach(() => falso.limpar());

describe('créditos de clientes', () => {
	test('conferência: diferença e o liberado que vai baixar até o saldo', async () => {
		falso.quando(/FROM pub\.cad_clie c\s+LEFT JOIN/, [{ codigo: 7, nome: 'Cliente A', credito: '150.00', liberado: '150.00', soma: '100.00', lancamentos: 3 }]);
		falso.quando(/SELECT COUNT\(\*\) AS qtd FROM pub\.cad_clie/, [{ qtd: 10749 }]);
		const r = await credito.divergencias();
		expect(r).toEqual({ conferidos: 10749, data: [{ codigo: 7, nome: 'Cliente A', credito: 150, liberado: 150, soma: 100, novo_liberado: 100, diferenca: 50, lancamentos: 3 }] });
	});
	test('recálculo em lote grava cada cliente e devolve só os que mudaram', async () => {
		const saldos = { 7: { credito: 150, liberado: 150 }, 8: { credito: 20, liberado: 0 } };
		const somas = { 7: 100, 8: 20 };
		falso.quando(/FROM pub\.cad_clie WHERE CODIGO = :cliente/, (r) => (saldos[r.cliente] ? [{ codigo: r.cliente, nome: `Cliente ${r.cliente}`, ...saldos[r.cliente] }] : []));
		falso.quando(/FROM fin\.cred_clie WHERE CLIENTE = :cliente/, (r) => [{ total: somas[r.cliente] }]);
		falso.executar.mockImplementation(async (sql, repl) => {
			falso.estado.gravacoes.push({ sql, repl });
			if (/UPDATE pub\.cad_clie SET CREDITO/.test(sql)) saldos[repl.cliente] = { credito: repl.total, liberado: Math.min(saldos[repl.cliente].liberado, Math.max(repl.total, 0)) };
			return 1;
		});
		const r = await credito.recalcularVarios([8, 7, 7, 99]);
		expect(r.map((x) => [x.antes.codigo, x.antes.credito, x.depois.credito, x.depois.liberado])).toEqual([[7, 150, 100, 100]]);
		expect(falso.gravados(/UPDATE pub\.cad_clie SET CREDITO/)).toHaveLength(2);
	});
});

describe('créditos de fornecedores', () => {
	test('conferência', async () => {
		falso.quando(/FROM pub\.cad_forn f\s+LEFT JOIN/, [{ codigo: 31, nome: 'Fornecedor', fantasia: 'Forn', credito: '0.00', soma: '-12.50', lancamentos: 2 }]);
		falso.quando(/SELECT COUNT\(\*\) AS qtd FROM pub\.cad_forn/, [{ qtd: 5 }]);
		const r = await fornecedor.divergencias();
		expect(r.data[0]).toMatchObject({ codigo: 31, credito: 0, soma: -12.5, diferenca: 12.5 });
	});
});

describe('saldos das contas movimento', () => {
	test('conferência com as empresas liberadas', async () => {
		falso.quando(/FROM fin\.ct_mvto c LEFT JOIN/, (r, sql) => {
			expect(sql).toMatch(/AND c\.FILIAL IN \(1\)/);
			return [{ codigo: 3, nome: 'Banco', filial: 1, tipo_conta: 'B', ativa: 'S', saldo_sistema: '1000.00', saldo_conciliado: '900.00', soma_sistema: '1000.00', soma_conciliado: '950.00', lancamentos: 40 }];
		});
		falso.quando(/SELECT COUNT\(\*\) AS qtd FROM fin\.ct_mvto c/, [{ qtd: 4 }]);
		const r = await conta.divergenciasSaldos({ escopo: ' AND c.FILIAL IN (1)' });
		expect(r.conferidos).toBe(4);
		expect(r.data[0]).toMatchObject({ codigo: 3, diferenca_sistema: 0, diferenca_conciliado: -50 });
	});
	test('recálculo grava sistema e conciliado pela soma e ignora conta sem diferença', async () => {
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta FOR UPDATE/, (r) => ({ 3: [{ codigo: 3, nome: 'Banco', sistema: '1000.00', conciliado: '900.00' }], 4: [{ codigo: 4, nome: 'Caixa', sistema: '10.00', conciliado: '10.00' }] }[r.conta] || []));
		falso.quando(/FROM fin\.mv_conta WHERE CONTA = :conta GROUP BY CONTA/, (r) => ({ 3: [{ sistema: '1000.00', conciliado: '950.00' }], 4: [{ sistema: '10.00', conciliado: '10.00' }] }[r.conta] || []));
		const r = await conta.recalcularSaldos([4, 3, 77]);
		expect(r).toEqual([{ codigo: 3, nome: 'Banco', antes: { saldo_sistema: 1000, saldo_conciliado: 900 }, depois: { saldo_sistema: 1000, saldo_conciliado: 950 } }]);
		const [upd] = falso.gravados(/UPDATE fin\.ct_mvto SET SALDO_SISTEMA/);
		expect(upd.repl).toEqual({ sistema: 1000, conciliado: 950, conta: 3 });
		expect(falso.gravados(/UPDATE/)).toHaveLength(1);
	});
	test('conta sem lançamentos fica com saldo zero', async () => {
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta FOR UPDATE/, [{ codigo: 9, nome: 'Antiga', sistema: '5.00', conciliado: '0.00' }]);
		const r = await conta.recalcularSaldos([9]);
		expect(r[0].depois).toEqual({ saldo_sistema: 0, saldo_conciliado: 0 });
	});
});
