const fluxo = require('../../services/financeiro/fluxo_caixa');

describe('Fluxo de caixa: montagem dos dias', () => {
	test('previsto: créditos e débitos do desktop, pedidos fora do total e saldo acumulado a partir dos atrasados', () => {
		const r = fluxo.montar({
			modo: 'previsto',
			saldoInicial: 1000,
			atrasados: { receber: 300, cheques_receb: 50, cartoes: 0, pagar: 500, cheques_emit: 20 },
			porColuna: {
				receber: [{ data: '2026-11-10', valor: 100 }, { data: '2026-11-11', valor: 200.005 }],
				cartoes: [{ data: '2026-11-10', valor: 40 }],
				pedidos_venda: [{ data: '2026-11-10', valor: 999 }],
				pagar: [{ data: '2026-11-11', valor: 150 }],
				cheques_emit: [{ data: '2026-11-12', valor: 30 }],
				pedidos_compra: [{ data: '2026-11-12', valor: 888 }],
			},
		});
		expect(r.atrasados.total_credito).toBe(350);
		expect(r.atrasados.total_debito).toBe(520);
		expect(r.atrasados.saldo).toBe(830);
		expect(r.linhas.map((l) => l.data)).toEqual(['2026-11-10', '2026-11-11', '2026-11-12']);
		expect(r.linhas[0]).toMatchObject({ receber: 100, cartoes: 40, pedidos_venda: 999, total_credito: 140, total_debito: 0, saldo: 970 });
		expect(r.linhas[1]).toMatchObject({ total_credito: 200.01, total_debito: 150, saldo: 1020.01 });
		expect(r.linhas[2]).toMatchObject({ pedidos_compra: 888, total_debito: 30, saldo: 990.01 });
		expect(r.saldo_final).toBe(990.01);
		expect(r.totais).toMatchObject({ receber: 600.01, pedidos_venda: 999, total_credito: 690.01, total_debito: 700, resultado: -9.99 });
	});

	test('realizado: cheques são informativos (já estão no Recebido/Pagos) e cartões entram no crédito', () => {
		const r = fluxo.montar({
			modo: 'realizado',
			saldoInicial: 0,
			atrasados: null,
			porColuna: {
				receber: [{ data: '2025-09-01', valor: 100 }],
				cheques_receb: [{ data: '2025-09-01', valor: 60 }],
				cartoes: [{ data: '2025-09-01', valor: 40 }],
				pagar: [{ data: '2025-09-01', valor: 70 }],
				cheques_emit: [{ data: '2025-09-01', valor: 70 }],
			},
		});
		expect(r.atrasados).toBeNull();
		expect(r.linhas[0]).toMatchObject({ total_credito: 140, total_debito: 70, resultado: 70, saldo: 70 });
		expect(Object.keys(r.linhas[0])).not.toContain('pedidos_venda');
	});

	test('datas vindas do banco como Date viram AAAA-MM-DD', () => {
		const r = fluxo.montar({ modo: 'previsto', saldoInicial: 0, atrasados: null, porColuna: { receber: [{ data: new Date(2026, 10, 9), valor: 5 }] } });
		expect(r.linhas[0].data).toBe('2026-11-09');
	});
});

describe('Fluxo de caixa: filtros', () => {
	const ler = (q, filiaisLiberadas = null, hoje = '2026-11-06') => fluxo.lerFiltros(q, { hoje, filiaisLiberadas });

	test('padrões do desktop: hoje até +15 dias, atrasados ligados e saldo inicial nenhum', () => {
		const f = ler({});
		expect(f).toMatchObject({ modo: 'previsto', ini: '2026-11-06', fim: '2026-11-21', atrasados: 'S', saldo_inicial: 'nenhum', filiais: null, contas: null, pedidos: 'N' });
	});

	test('data inicial antes de hoje desliga os atrasados (DateEdit1Change do desktop) e o realizado não tem atrasados nem pedidos', () => {
		expect(ler({ data_inicial: '2026-11-01', data_final: '2026-11-30' }).atrasados).toBe('N');
		const r = ler({ modo: 'realizado', data_inicial: '2026-11-06', atrasados: 'S', pedidos: 'S', clientes_vencidos: '3' });
		expect(r).toMatchObject({ atrasados: 'N', pedidos: 'N', clientes_vencidos: 0 });
	});

	test('inverte datas trocadas e limita o período a dois anos', () => {
		expect(ler({ data_inicial: '2026-12-31', data_final: '2026-12-01' })).toMatchObject({ ini: '2026-12-01', fim: '2026-12-31' });
		expect(() => ler({ data_inicial: '2024-01-01', data_final: '2026-12-31' })).toThrow();
		try { ler({ data_inicial: '2024-01-01', data_final: '2026-12-31' }); } catch (e) { expect(e.status).toBe(422); }
	});

	test('empresas: sem escolha vale a lista liberada; empresa não liberada é recusada', () => {
		expect(ler({}, [1, 3]).filiais).toEqual([1, 3]);
		expect(ler({}, []).filiais).toEqual([-1]);
		expect(ler({ filiais: '3' }, [1, 3]).filiais).toEqual([3]);
		try { ler({ filiais: '1,2' }, [1, 3]); throw new Error('deveria recusar'); } catch (e) { expect(e.status).toBe(403); }
	});

	test('atividade só vale com projeto; conciliação só no realizado', () => {
		expect(ler({ atividade: '5' }).atividade).toBe(0);
		expect(ler({ projeto: '2', atividade: '5' })).toMatchObject({ projeto: 2, atividade: 5 });
		expect(ler({ conciliacao: 'conciliados' }).conciliacao).toBe('todos');
		expect(ler({ modo: 'realizado', data_inicial: '2026-10-01', conciliacao: 'conciliados' }).conciliacao).toBe('conciliados');
	});

	test('contas vazias = todas; lista = só as escolhidas', () => {
		expect(ler({ contas: '' }).contas).toBeNull();
		expect(ler({ contas: '19,40,x' }).contas).toEqual([19, 40]);
	});
});

describe('Fluxo de caixa: data prevista do título a receber', () => {
	test('usa a regra de compensação do tipo de recebimento (U = úteis, C = corridos, sem regra = vencimento)', () => {
		const sql = fluxo.sqlDataPrevista();
		expect(sql).toContain("WHEN 'U'");
		expect(sql).toContain("WHEN 'C'");
		expect(sql).toMatch(/ELSE cr\.VENCIMENTO END$/);
	});
});
