/*
 * Shopping > Ordens de faturamento, o cálculo: coeficiente, quota dos proprietários, acerto de centavos do desktop, crédito
 * que abate, agrupamento das notas, itens só do box da nota e impostos.
 * Rodar: npx jest test/imobiliaria/shp_ordem_calculo
 */
const calc = require('../../services/imobiliaria/shp_ordem_calculo');

const locado = (box, coeficiente, locacao = 1, agrupar = false) => ({ box, nome: `B-${box}`, coeficiente, locacao: { codigo: locacao, locatario: 50 + locacao, cliente: 50 + locacao, agrupar }, socios: [] });
const vago = (box, coeficiente, socios = [{ codigo: 7, nome: 'Dono', quota: 100, cliente: 70 }]) => ({ box, nome: `B-${box}`, coeficiente, locacao: null, socios });
const previa = (valor, boxes, extras) => calc.calcularPrevia({ valor, servico: 1, boxes, extras });
const extra = (id, box, valor, deb_cre = 'D') => ({ id, box, valor, deb_cre, servico: 9 });
const centavosDe = (linhas, campo) => linhas.reduce((t, l) => t + calc.cent(l[campo]), 0);

describe('rateio', () => {
	test('locado cobra do locatário; vago cobra de cada proprietário pela quota, e o último fecha a conta', () => {
		const r = previa(1000.01, [locado(1, 0.5), vago(2, 0.5, [{ codigo: 7, quota: 33.33, cliente: 70 }, { codigo: 8, quota: 66.67, cliente: 80 }])]);
		expect(r.linhas.map((l) => [l.box, l.cliente, l.quota])).toEqual([[1, 51, 100], [2, 70, 33.33], [2, 80, 66.67]]);
		expect(centavosDe(r.linhas.slice(1), 'calculado')).toBe(calc.cent(1000.01 * 0.5));
		expect(r.pendencias).toEqual([]);
	});

	test('centavos que faltam vão de 1 em 1 para proprietário único, da menor cobrança para a maior', () => {
		// 3 x 33,33 = 99,99: falta 1 centavo
		const r = previa(100, [vago(1, 0.3333), vago(2, 0.3333), vago(3, 0.3334)].map((b) => ({ ...b, coeficiente: b.box === 3 ? 0.33334 : 0.33333 })));
		expect(r.diferenca).toBe(0);
		expect(r.total_calculado).toBe(100);
		expect(r.linhas.map((l) => l.calculado)).toEqual([33.34, 33.33, 33.33]);
		expect(r.linhas[0].itens[0].valor).toBe(33.34);
	});

	test('diferença que o acerto não alcança aparece inteira: locatário não recebe centavo a mais', () => {
		const r = previa(100, [locado(1, 0.33333), locado(2, 0.33333, 2), locado(3, 0.33334, 3)]);
		expect(r.linhas.map((l) => l.calculado)).toEqual([33.33, 33.33, 33.33]);
		expect(r.diferenca).toBe(0.01);
	});

	test('coeficientes que não somam 100% e quota incompleta só avisam', () => {
		const r = previa(1000, [locado(1, 0.4), vago(2, 0.5, [{ codigo: 7, quota: 90, cliente: 70 }])]);
		expect(r.avisos).toEqual([{ tipo: 'coeficiente', soma: 0.9 }, { tipo: 'quota', box: 2, nome: 'B-2', soma: 90 }]);
		expect(r.pendencias).toEqual([]);
		expect(r.diferenca).toBe(100);
	});

	test('pendências: proprietário sem cliente, locatário que não existe e box sem dono', () => {
		const semCliente = { ...locado(3, 0.2), locacao: { codigo: 4, locatario: 9, cliente: 0, agrupar: false } };
		const r = previa(1000, [vago(1, 0.4, [{ codigo: 7, nome: 'Dono', quota: 100, cliente: 0 }]), vago(2, 0.4, []), semCliente]);
		expect(r.pendencias.map((p) => [p.tipo, p.box])).toEqual([['sem_cliente', 1], ['sem_dono', 2], ['locatario', 3]]);
	});
});

describe('extras', () => {
	test('débito soma e crédito abate no mesmo box', () => {
		const r = previa(1000, [locado(1, 0.5), locado(2, 0.5, 2)], [extra(10, 1, 30.5), extra(11, 1, 10, 'C')]);
		expect(r.linhas[0]).toMatchObject({ calculado: 500, extra: 20.5, total: 520.5 });
		expect(r.linhas[0].itens.map((i) => i.valor)).toEqual([500, 30.5, -10]);
		expect(r.extras).toEqual([10, 11]);
	});

	test.each([[500], [700]])('crédito de %s, igual ou maior que a cobrança: box fora, extra continua em aberto e não vira diferença', (credito) => {
		const r = previa(1000, [locado(1, 0.5), locado(2, 0.5, 2)], [extra(11, 1, credito, 'C')]);
		expect(r.linhas.map((l) => l.box)).toEqual([2]);
		expect(r.extras).toEqual([]);
		expect(r.diferenca).toBe(0);
		expect(r.avisos).toEqual([{ tipo: 'credito', box: 1, nome: 'B-1', debitos: 500, creditos: credito }]);
	});

	test('box de coeficiente zero só entra quando tem extra', () => {
		const boxes = [locado(1, 1), locado(2, 0, 2)];
		expect(previa(100, boxes).linhas).toHaveLength(1);
		expect(previa(100, boxes, [extra(1, 2, 15)]).linhas[1]).toMatchObject({ box: 2, calculado: 0, extra: 15 });
	});
});

describe('notas', () => {
	test('agrupa só a locação marcada; cada nota leva só os itens dos seus boxes', () => {
		const r = previa(1000, [locado(1, 0.25, 1, true), locado(2, 0.25, 1, true), locado(3, 0.25, 2), locado(4, 0.25, 2)]);
		const notas = calc.montarNotas(r.linhas);
		expect(notas.map((n) => [n.boxes, n.total, n.agrupada])).toEqual([[[1, 2], 500, true], [[3], 250, false], [[4], 250, false]]);
		expect(notas[1].itens.map((i) => i.box)).toEqual([3]);
	});

	test('crédito vira desconto dos itens do box e a nota fecha no centavo, sem item negativo', () => {
		const itens = calc.itensDaNota([{ box: 1, itens: [{ servico: 1, valor: 10.01 }, { servico: 2, valor: 20.02 }, { servico: 3, valor: -7.77 }] }]);
		expect(itens).toHaveLength(2);
		expect(itens.every((i) => i.desconto >= 0 && i.total >= 0)).toBe(true);
		expect(centavosDe(itens, 'desconto')).toBe(777);
		expect(centavosDe(itens, 'total')).toBe(3003 - 777);
	});

	test('impostos: nada sem tributação; IRRF retido só do regime normal para pessoa jurídica', () => {
		const p = { tributa: true, regime: 'N', pessoa: 'J', iss: 5, inss: 11, irrf: 1.5 };
		expect(calc.impostosDaNota(1000, p)).toEqual({ iss: 50, inss: 110, irrf: 15, total_nf: 985 });
		expect(calc.impostosDaNota(1000, { ...p, pessoa: 'F' })).toMatchObject({ irrf: 0, total_nf: 1000 });
		expect(calc.impostosDaNota(1000, { ...p, regime: 'S' })).toMatchObject({ irrf: 0, total_nf: 1000 });
		expect(calc.impostosDaNota(1000, { ...p, tributa: false })).toEqual({ iss: 0, inss: 0, irrf: 0, total_nf: 1000 });
	});

	test('assinatura: ignora a ordem das linhas e acusa mudança de valor ou de cliente', () => {
		const { linhas } = previa(1000, [locado(1, 0.5), locado(2, 0.5, 2)]);
		expect(calc.assinatura([...linhas].reverse())).toBe(calc.assinatura(linhas));
		expect(calc.assinatura(linhas.map((l) => ({ ...l, cliente: 1 })))).not.toBe(calc.assinatura(linhas));
		expect(calc.assinatura(linhas.map((l, i) => (i ? l : { ...l, extra: 0.01 })))).not.toBe(calc.assinatura(linhas));
	});
});
