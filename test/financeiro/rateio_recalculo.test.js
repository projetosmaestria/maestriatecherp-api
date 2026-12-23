/* Recalcular o rateio de títulos a pagar (services/financeiro/rateio_recalculo.js). Rodar: npx jest test/financeiro/rateio_recalculo */
const { criar } = require('./banco_falso');
const mockFalso = criar();
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	return { ...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub', consultar: (...a) => mockFalso.consultar(...a), executar: (...a) => mockFalso.executar(...a), inserir: (...a) => mockFalso.inserir(...a), emTransacao: (t, f) => f(t || {}) };
});
const r = require('../../services/financeiro/rateio_recalculo');

const linha = (id, percentual, valor) => ({ id, plano: 1, centro: 0, projeto: 0, atividade: 0, percentual, valor });
function base(tit, linhas) {
	mockFalso.limpar();
	mockFalso.quando(/FROM fin\.ct_pagar WHERE CODIGO/, (p) => (tit[p.codigo] ? [{ codigo: p.codigo, documento: `D${p.codigo}`, valor_pago: 0, agrup_destino: 0, ...tit[p.codigo] }] : []));
	mockFalso.quando(/FROM fin\.ct_rateio r/, (p) => linhas[p.codigo] || []);
}

test('prévia: percentual sobre o valor, centavos na última, sem gravar; vale para pago', async () => {
	base({ 1: { valor: 100, valor_pago: 100 } }, { 1: [linha(1, 33.333, 30), linha(2, 33.333, 30), linha(3, 33.334, 30)] });
	const p = await r.previa(1);
	expect(p.linhas.map((l) => l.valor_novo)).toEqual([33.33, 33.33, 33.34]);
	expect(p).toMatchObject({ motivo: '', muda: true, soma: 90, diferenca: 10, titulo: { pago: true } });
	expect(mockFalso.estado.gravacoes).toHaveLength(0);
});

test('motivos: agrupado, sem rateio, percentual zerado ou que não soma 100%', () => {
	expect(r.motivo({ valor: 10, agrup_destino: 5 }, [linha(1, 100, 1)])).toMatch(/agrupado/);
	expect(r.motivo({ valor: 10 }, [])).toMatch(/não tem rateio/);
	expect(r.motivo({ valor: 10 }, [linha(1, 100, 1), linha(2, 0, 1)])).toMatch(/sem percentual/);
	expect(r.motivo({ valor: 10 }, [linha(1, 60, 1), linha(2, 30, 1)])).toMatch(/90%/);
	expect(r.motivo({ valor: 10 }, [linha(1, 33.33, 1), linha(2, 66.66, 1)])).toBe('');
});

test('aplicar: tudo ou nada, só grava o que muda e devolve o log de cada título', async () => {
	base({ 1: { valor: 100 }, 2: { valor: 50 } }, { 1: [linha(1, 50, 40), linha(2, 50, 40)], 2: [linha(3, 100, 50)] });
	const f = await r.aplicar([1, 2, 1]);
	expect(f.map((x) => x.codigo)).toEqual([1]);
	expect(f[0].log).toMatchObject({ registroId: 1, tabela: 'ct_pagar' });
	expect(mockFalso.gravados(/UPDATE fin\.ct_rateio/).map((g) => g.repl.valor)).toEqual([50, 50]);
	expect(mockFalso.gravados(/mv_conta_rateio/)).toHaveLength(0);
	base({ 1: { valor: 100 }, 2: { valor: 50, agrup_destino: 9 } }, { 1: [linha(1, 100, 40)], 2: [linha(3, 100, 50)] });
	await expect(r.aplicar([1, 2])).rejects.toMatchObject({ status: 409, detalhes: { impedem: [expect.objectContaining({ codigo: 2 })] } });
});

test('limites: lista vazia e mais de 300', async () => {
	await expect(r.aplicar([])).rejects.toMatchObject({ status: 422 });
	await expect(r.aplicar(Array.from({ length: 301 }, (_, i) => i + 1))).rejects.toMatchObject({ status: 422 });
});

test('divergentes: só os visíveis ao usuário, com o motivo de quem não pode', async () => {
	mockFalso.limpar();
	mockFalso.quando(/AS menor|r\.menor/, (p) => (p.codigos || []).map((c) => ({ codigo: c, documento: 'x', valor: 100, soma: 90, percentual: c === 3 ? 80 : 100, menor: 10, linhas: 2 })));
	mockFalso.quando(/^SELECT t\.CODIGO AS codigo FROM/, [{ codigo: 3 }, { codigo: 2 }, { codigo: 1 }]);
	const d = await r.divergentes({ visiveis: async (l) => l.filter((c) => c !== 2) });
	expect(d.total).toBe(2);
	expect(d.data.map((x) => x.codigo)).toEqual([3, 1]);
	expect(d.data[0]).toMatchObject({ diferenca: 10, motivo: expect.stringMatching(/80%/) });
	expect(d.data[1].motivo).toBe('');
});
