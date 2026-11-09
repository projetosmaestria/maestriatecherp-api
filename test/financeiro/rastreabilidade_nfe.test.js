/*
 * Rastro da NF-e a partir dos lotes do item de saída (services/financeiro/rastreabilidade_nfe.js), compatível com o
 * SAX desktop (NFe.pas lê mvto_produtos_rastreabilidade com left join por NOTA_FISCAL_ID/ITEM: uma linha por item).
 * Rodar: npx jest test/financeiro/rastreabilidade_nfe
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const { montarRastro, gravarDoItem } = require('../../services/financeiro/rastreabilidade_nfe');

describe('montarRastro', () => {
	test('um lote com fabricação e validade: uma linha com a quantidade do item', () => {
		expect(montarRastro({ lotes: [{ lote: 'L-01', fabricacao: '2026-01-10', validade: '2027-01-10' }], quantidade: 12.5 }))
			.toEqual({ linha: { numeroLote: 'L-01', quantidade: 12.5, fabricacao: '2026-01-10', validade: '2027-01-10' }, aviso: '' });
	});
	test('séries do mesmo lote contam como um lote', () => {
		const r = montarRastro({ lotes: [{ lote: 'L1', serie: 'S1', fabricacao: '2026-01-10', validade: '2027-01-10' }, { lote: 'l1', serie: 'S2', fabricacao: '2026-01-10', validade: '2027-01-10' }], quantidade: 2 });
		expect(r.linha).toMatchObject({ numeroLote: 'L1', quantidade: 2 });
	});
	test('mais de um lote: nada e aviso para informar pelo desktop', () => {
		const r = montarRastro({ lotes: [{ lote: 'A', fabricacao: '2026-01-10', validade: '2027-01-10' }, { lote: 'B', fabricacao: '2026-01-10', validade: '2027-01-10' }], quantidade: 2, rotulo: 'Item 1' });
		expect(r.linha).toBeNull();
		expect(r.aviso).toMatch(/Item 1 saiu de 2 lotes .* um rastro por item: informe o rastro pelo SAX desktop/);
	});
	test('sem fabricação ou validade: aviso (a NF-e exige as duas datas)', () => {
		const r = montarRastro({ lotes: [{ lote: 'A', fabricacao: '0000-00-00', validade: '2027-01-10' }], quantidade: 1 });
		expect(r.linha).toBeNull();
		expect(r.aviso).toMatch(/não tem fabricação no cadastro/);
	});
	test('lote com mais de 20 caracteres: aviso', () => {
		expect(montarRastro({ lotes: [{ lote: 'X'.repeat(21), fabricacao: '2026-01-10', validade: '2027-01-10' }], quantidade: 1 }).aviso).toMatch(/mais de 20 caracteres/);
	});
	test('só série (sem número de lote): nada e sem aviso', () => {
		expect(montarRastro({ lotes: [{ lote: '', serie: 'S1' }], quantidade: 1 })).toEqual({ linha: null, aviso: '' });
	});
});

function transacao({ parametro = 'S', lotes = [] } = {}) {
	const inserts = [];
	const query = jest.fn(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ');
		if (/INFORMAR_RASTREABILIDADE_VENDAS/.test(s)) return [{ v: parametro }];
		if (/FROM teste_publico\.lotes_series WHERE CODIGO IN/.test(s)) return lotes.filter((l) => opcoes.replacements.ids.includes(l.CODIGO));
		if (/INSERT INTO teste_principal\.mvto_produtos_rastreabilidade/.test(s)) { inserts.push(opcoes.replacements); return []; }
		throw new Error(`consulta inesperada: ${s.slice(0, 120)}`);
	});
	return { transaction: { sequelize: { query } }, inserts, query };
}

describe('gravarDoItem', () => {
	const lote = { CODIGO: 7, LOTE: 'L7', SERIE: '', FABRIC: '2026-02-01', VALID: '2027-02-01' };

	test('saída com o parâmetro ligado: grava uma linha do item', async () => {
		const t = transacao({ lotes: [lote] });
		const r = await gravarDoItem({ nota: 10, item: 2, entSai: 'S', quantidade: 3, lotes: [{ lote_serie: 7, quantidade: 3 }] }, t);
		expect(r).toEqual({ gravado: true, aviso: '' });
		expect(t.inserts).toEqual([{ nota: 10, item: 2, numero: 'L7', quantidade: 3, fabricacao: '2026-02-01', validade: '2027-02-01' }]);
	});
	test('parâmetro desligado ou entrada: nada', async () => {
		const t = transacao({ parametro: 'N', lotes: [lote] });
		expect(await gravarDoItem({ nota: 10, item: 1, entSai: 'S', quantidade: 1, lotes: [{ lote_serie: 7 }] }, t)).toEqual({ gravado: false, aviso: '' });
		const e = transacao({ lotes: [lote] });
		expect(await gravarDoItem({ nota: 10, item: 1, entSai: 'E', quantidade: 1, lotes: [{ lote_serie: 7 }] }, e)).toEqual({ gravado: false, aviso: '' });
		expect(e.query).not.toHaveBeenCalled();
		expect([...t.inserts, ...e.inserts]).toEqual([]);
	});
	test('dois lotes: não grava e devolve o aviso', async () => {
		const t = transacao({ lotes: [lote, { ...lote, CODIGO: 8, LOTE: 'L8' }] });
		const r = await gravarDoItem({ nota: 10, item: 1, entSai: 'S', quantidade: 2, lotes: [{ lote_serie: 7 }, { lote_serie: 8 }], rotulo: 'Item 1' }, t);
		expect(r.gravado).toBe(false);
		expect(r.aviso).toMatch(/saiu de 2 lotes/);
		expect(t.inserts).toEqual([]);
	});
});
