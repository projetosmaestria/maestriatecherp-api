/*
 * Integração da baixa de título a receber gerado por agrupamento/desmembramento (receber.baixarAgrupamento e o estorno
 * que desfaz os originadores; titulo.js: grupo novo = MAX(AGRUP_DESTINO) + 1, rateio de VALOR/VALOR_PAGO/JUROS/DESCONTO
 * pela proporção do VALOR de cada originador com a última parte levando os centavos, originadores com PARCIAL = 'S',
 * AGRUP_DESTINO = grupo novo e VALOR_ORIGINAL, restante dos originadores no grupo antigo, regra bContinue, vínculos
 * copiados com o mesmo COD_BAIXA). Os agrupamentos são montados como o desktop grava (cenario.agrupar, igual ao
 * agrupamentos() de demo/dados/baixa_especies.js).
 */
const api = require('./api');
const inv = require('./invariantes');
const { U, CONTA, TIPO, hoje, novoCliente, novoTitulo, agrupar } = require('./banco/cenario');
const { T } = require('./banco/conexao');
const { ciclo, baixar, estornar, esperarStatus, semViolacoes } = require('./ciclo');

const F = (t) => T('financeiro', t);
const HOJE = hoje();
const um = async (sql, v) => (await inv.ler(sql, v))[0];
const titulos = (codigos) => inv.ler(`SELECT * FROM ${F('ct_receb')} WHERE CODIGO IN (?) ORDER BY CODIGO`, [codigos]);
const doGrupo = (grupo) => inv.ler(`SELECT * FROM ${F('ct_receb')} WHERE AGRUP_DESTINO = ? ORDER BY CODIGO`, [grupo]);
const soma = (lista, col) => inv.r2(lista.reduce((s, x) => s + Number(x[col]), 0));

// Diferenças que o estorno do título gerado deixa de propósito, como o desktop (u_consultaReceber.pas): o título gerado
// e os originadores ficam no grupo novo (AGRUP_ORIGEM/AGRUP_DESTINO renumerados), os originadores continuam marcados
// PARCIAL = 'S' com VALOR_ORIGINAL/ID_INTERNA da baixa e, quando a baixa dividiu um originador (desmembramento ou parcial),
// o originador fica com o VALOR da parte e o título com o restante continua existindo.
const COLUNAS_GRUPO = new Set(['AGRUP_ORIGEM', 'AGRUP_DESTINO', 'PARCIAL', 'VALOR_ORIGINAL', 'ID_INTERNA']);
const toleraGrupo = (d) => d.tabela === 'ct_receb' && d.tipo === 'alterado' && COLUNAS_GRUPO.has(d.coluna);
const toleraDivisao = (d) => toleraGrupo(d) || (d.tabela === 'ct_receb' && (d.tipo === 'incluido' || (d.tipo === 'alterado' && d.coluna === 'VALOR')));

describe('título gerado por agrupamento/desmembramento', () => {
	test('agrupamento 3 → 1, baixa total na conta: originadores pagos pela proporção, soma fecha no centavo; estorno do gerado desfaz tudo', async () => {
		const cliente = await novoCliente();
		const orig = [await novoTitulo({ cliente, valor: 100 }), await novoTitulo({ cliente, valor: 33.33 }), await novoTitulo({ cliente, valor: 66.68 })];
		const { grupo, gerados: [gerado] } = await agrupar({ originadores: orig, gerados: [{ cliente, valor: 200.01 }] });
		const previa = esperarStatus(await api.preparar(U.SUPERVISOR, gerado), 200);
		expect(previa.titulos[0].originadores.map((o) => o.codigo)).toEqual(orig);
		let novo;
		const { diferencas } = await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [gerado], conta: CONTA.BANCO, formas: { dinheiro: 200.01 } },
			conferir: async (r) => {
				const [g] = await titulos([gerado]);
				novo = g.AGRUP_ORIGEM;
				expect(novo).toBeGreaterThan(grupo);
				expect(g).toMatchObject({ VALOR_PAGO: '200.01', DATA_PGTO: HOJE });
				const os = await titulos(orig);
				expect(os.map((o) => [o.VALOR, o.VALOR_PAGO, o.PARCIAL, o.AGRUP_DESTINO, o.DATA_PGTO, o.VALOR_ORIGINAL]))
					.toEqual([['100.00', '100.00', 'S', novo, HOJE, '200.01'], ['33.33', '33.33', 'S', novo, HOJE, '200.01'], ['66.68', '66.68', 'S', novo, HOJE, '200.01']]);
				expect(soma(os, 'VALOR_PAGO')).toBe(200.01);
				expect(await doGrupo(grupo)).toEqual([]); // nada sobrou no grupo antigo
				// Vínculos copiados para os originadores com o mesmo COD_BAIXA
				const v = await inv.ler(`SELECT CT_PAGAR_RECEB t, COD_BAIXA c, MVTO_CONTA m FROM ${F('contas_mvtos')} WHERE CT_PAGAR_RECEB IN (?) ORDER BY CT_PAGAR_RECEB`, [[gerado, ...orig]]);
				expect(v.map((x) => x.t)).toEqual([...orig, gerado].sort((a, b) => a - b));
				expect(new Set(v.map((x) => x.c))).toEqual(new Set([r.cod_baixa]));
				expect(new Set(v.map((x) => x.m)).size).toBe(1);
			},
			tolerar: toleraGrupo,
		});
		const os = await titulos(orig);
		expect(os.map((o) => [o.VALOR_PAGO, o.DATA_PGTO, o.DESCONTO, o.JUROS, o.COD_CAIXA])).toEqual(orig.map(() => ['0.00', '0000-00-00', '0.00', '0.00', 0]));
		expect(diferencas.filter((d) => d.tipo !== 'alterado')).toEqual([]);
	});

	test('agrupamento 3 → 1 com caixa, dinheiro + cheque: vínculos de caixa e de cheque copiados para os originadores', async () => {
		const sessao = await api.caixaAberto(U.JULIANA, CONTA.CAIXA_LOJA, 100);
		const cliente = await novoCliente();
		const orig = [await novoTitulo({ cliente, valor: 50 }), await novoTitulo({ cliente, valor: 70 }), await novoTitulo({ cliente, valor: 80 })];
		const { gerados: [gerado] } = await agrupar({ originadores: orig, gerados: [{ cliente, valor: 200 }] });
		await ciclo({
			usuario: U.JULIANA,
			corpo: { titulos: [gerado], formas: { dinheiro: 100, cheques: [{ banco: '237', agencia: '9', conta: '7-1', numero: `AG${Date.now() % 100000}`, valor: 100, vencimento: hoje(10), emitente: 'Emitente fictício' }] } },
			conferir: async (r) => {
				const cx = await inv.ler(`SELECT DISTINCT CT_PAGAR_RECEB t FROM ${F('caixas_mvtos')} WHERE COD_BAIXA = ?`, [r.cod_baixa]);
				expect(cx.map((x) => x.t).sort((a, b) => a - b)).toEqual([...orig, gerado].sort((a, b) => a - b));
				const ch = await inv.ler(`SELECT CT_PAGAR_RECEB t FROM ${F('contas_cheques')} WHERE COD_BAIXA = ? ORDER BY 1`, [r.cod_baixa]);
				expect(ch.map((x) => x.t)).toEqual([...orig, gerado].sort((a, b) => a - b));
				expect((await titulos([gerado]))[0].COD_CAIXA).toBe(sessao);
			},
			tolerar: toleraGrupo,
		});
	});

	test('desmembramento 1 → 3 com juros e desconto: originador pago pela parte (sem a multa) e o restante fica no grupo antigo', async () => {
		const cliente = await novoCliente();
		const original = await novoTitulo({ cliente, valor: 300, tipo: TIPO.BOLETO });
		const { grupo, gerados } = await agrupar({
			originadores: [original],
			gerados: [{ cliente, valor: 100, tipo: TIPO.BOLETO, vencimento: hoje(-10) }, { cliente, valor: 100, tipo: TIPO.BOLETO, vencimento: hoje(20) }, { cliente, valor: 100, tipo: TIPO.BOLETO, vencimento: hoje(50) }],
		});
		expect(await api.devido(U.SUPERVISOR, gerados[0])).toBe(103); // 100 + juros 1,00 + multa 2,00
		let restante;
		await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [{ codigo: gerados[0], desconto: 1 }], conta: CONTA.BANCO, formas: { dinheiro: 102 } },
			conferir: async () => {
				const [g] = await titulos([gerados[0]]);
				expect(g).toMatchObject({ VALOR_PAGO: '102.00', JUROS: '1.00', VALOR_MULTA: '2.00', DESCONTO: '1.00' });
				const [o] = await titulos([original]);
				// Parte = 300 × 100 / 300 = 100; VALOR_PAGO = 100 − 1 + 1 (sem multa, como o desktop)
				expect(o).toMatchObject({ VALOR: '100.00', VALOR_PAGO: '100.00', JUROS: '1.00', DESCONTO: '1.00', PARCIAL: 'S', DATA_PGTO: HOJE });
				const resto = (await doGrupo(grupo));
				expect(resto.map((x) => [x.VALOR, x.VALOR_PAGO, x.CLIENTE])).toEqual([['200.00', '0.00', cliente]]);
				restante = resto[0].CODIGO;
				// Os outros dois títulos gerados continuam em aberto no grupo antigo
				expect((await titulos(gerados.slice(1))).map((x) => [x.AGRUP_ORIGEM, x.VALOR_PAGO])).toEqual([[grupo, '0.00'], [grupo, '0.00']]);
			},
			tolerar: toleraDivisao,
		});
		const [o] = await titulos([original]);
		expect(o).toMatchObject({ VALOR: '100.00', VALOR_PAGO: '0.00', JUROS: '0.00', DESCONTO: '0.00' });
		expect((await titulos([restante]))[0]).toMatchObject({ VALOR: '200.00', VALOR_PAGO: '0.00' });
	});

	test('parcial do título gerado: gerado e originadores pela parte paga, restantes no grupo antigo', async () => {
		const cliente = await novoCliente();
		const orig = [await novoTitulo({ cliente, valor: 60 }), await novoTitulo({ cliente, valor: 40 })];
		const { grupo, gerados: [gerado] } = await agrupar({ originadores: orig, gerados: [{ cliente, valor: 100 }] });
		const recusa = await api.baixar(U.SUPERVISOR, { titulos: [gerado], conta: CONTA.BANCO, formas: { dinheiro: 30 } });
		expect(recusa.status).toBe(409);
		await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [gerado], conta: CONTA.BANCO, parcial: true, formas: { dinheiro: 30 } },
			conferir: async (r) => {
				const restanteGerado = r.titulos[0].titulo_restante;
				const [g] = await titulos([gerado]);
				expect(g).toMatchObject({ VALOR: '30.00', VALOR_PAGO: '30.00', PARCIAL: 'S' });
				const [rg] = await titulos([restanteGerado]);
				expect(rg).toMatchObject({ VALOR: '70.00', VALOR_PAGO: '0.00', AGRUP_ORIGEM: grupo });
				const os = await titulos(orig);
				expect(os.map((o) => [o.VALOR, o.VALOR_PAGO, o.PARCIAL])).toEqual([['18.00', '18.00', 'S'], ['12.00', '12.00', 'S']]);
				const resto = await doGrupo(grupo);
				expect(resto.map((x) => x.VALOR)).toEqual(['42.00', '28.00']);
				expect(soma(resto, 'VALOR') + soma(os, 'VALOR')).toBe(100);
			},
			tolerar: toleraDivisao,
		});
	});

	test('bContinue: com outro título do grupo agrupado de novo e pago, o restante do originador não é gerado', async () => {
		const cliente = await novoCliente();
		const original = await novoTitulo({ cliente, valor: 200 });
		const { grupo, gerados } = await agrupar({ originadores: [original], gerados: [{ cliente, valor: 100 }, { cliente, valor: 100 }] });
		// O segundo título gerado foi agrupado de novo (segundo agrupamento) e já está pago
		await inv.ler(`UPDATE ${F('ct_receb')} SET AGRUP_DESTINO = 9999, VALOR_PAGO = 100, DATA_PGTO = ? WHERE CODIGO = ?`, [HOJE, gerados[1]]);
		await semViolacoes('depois de montar o segundo agrupamento');
		await ciclo({
			usuario: U.SUPERVISOR, corpo: { titulos: [gerados[0]], conta: CONTA.BANCO, formas: { dinheiro: 100 } },
			conferir: async () => {
				expect(await doGrupo(grupo)).toEqual([]);
				expect((await titulos([original]))[0]).toMatchObject({ VALOR: '100.00', VALOR_PAGO: '100.00' });
			},
			tolerar: toleraDivisao,
		});
	});

	test('originador (título agrupado) não é baixado direto (409)', async () => {
		const cliente = await novoCliente();
		const orig = [await novoTitulo({ cliente, valor: 10 }), await novoTitulo({ cliente, valor: 20 })];
		await agrupar({ originadores: orig, gerados: [{ cliente, valor: 30 }] });
		const r = await api.baixar(U.SUPERVISOR, { titulos: [orig[0]], conta: CONTA.BANCO, formas: { dinheiro: 10 } });
		expect(r.status).toBe(409);
		expect(r.body.message).toMatch(/agrupado ou desmembrado/);
	});

	test('estorno direto do originador é recusado (409) e indica o título gerado', async () => {
		const cliente = await novoCliente();
		const orig = [await novoTitulo({ cliente, valor: 10 }), await novoTitulo({ cliente, valor: 20 })];
		const { gerados: [gerado] } = await agrupar({ originadores: orig, gerados: [{ cliente, valor: 30 }] });
		await baixar(U.SUPERVISOR, { titulos: [gerado], conta: CONTA.BANCO, formas: { dinheiro: 30 } });
		const r = await api.estornar(U.SUPERVISOR, orig[1]);
		expect(r.status).toBe(409);
		expect(r.body.message).toMatch(new RegExp(`título ${gerado}`));
		await estornar(U.SUPERVISOR, gerado);
	});
});

afterAll(() => api.encerrar());
