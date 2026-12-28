/*
 * Rastro da NF-e a partir dos lotes do item de saída (services/financeiro/rastreabilidade_nfe.js), compatível com o
 * SAX desktop (NFe.pas lê mvto_produtos_rastreabilidade com left join por NOTA_FISCAL_ID/ITEM: uma linha por item).
 * Rodar: npx jest test/financeiro/rastreabilidade_nfe
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const { montarRastro, lerDigitado, descrever, gravarDoItem } = require('../../services/financeiro/rastreabilidade_nfe');

describe('montarRastro', () => {
	test('um lote com fabricação e validade: uma linha com a quantidade do item', () => {
		expect(montarRastro({ lotes: [{ lote: 'L-01', fabricacao: '2026-01-10', validade: '2027-01-10' }], quantidade: 12.5 }))
			.toEqual({ linha: { numeroLote: 'L-01', quantidade: 12.5, fabricacao: '2026-01-10', validade: '2027-01-10' }, aviso: '' });
	});
	test('séries do mesmo lote contam como um lote', () => {
		const r = montarRastro({ lotes: [{ lote: 'L1', serie: 'S1', fabricacao: '2026-01-10', validade: '2027-01-10' }, { lote: 'l1', serie: 'S2', fabricacao: '2026-01-10', validade: '2027-01-10' }], quantidade: 2 });
		expect(r.linha).toMatchObject({ numeroLote: 'L1', quantidade: 2 });
	});
	test('mais de um lote: nada e aviso de como informar', () => {
		const r = montarRastro({ lotes: [{ lote: 'A', fabricacao: '2026-01-10', validade: '2027-01-10' }, { lote: 'B', fabricacao: '2026-01-10', validade: '2027-01-10' }], quantidade: 2, rotulo: 'Item 1' });
		expect(r.linha).toBeNull();
		expect(r.aviso).toMatch(/Item 1 saiu de 2 lotes .* um rastro por item: informe a rastreabilidade do item antes de gravar/);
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

describe('lerDigitado', () => {
	const ok = { lote: ' L-9 ', fabricacao: '2026-01-10', validade: '2027-01-10' };
	test('sem quantidade vale a do item; com quantidade, a digitada (3 casas)', () => {
		expect(lerDigitado(ok, { quantidade: 12 })).toEqual({ linha: { numeroLote: 'L-9', quantidade: 12, fabricacao: '2026-01-10', validade: '2027-01-10' }, erros: [], avisos: [] });
		expect(lerDigitado({ ...ok, quantidade: '1,2345' }, { quantidade: 12 }).linha.quantidade).toBe(1.235);
	});
	test('nada digitado: sem linha e sem erro, mesmo com o parâmetro desligado', () => {
		for (const v of [undefined, null, {}, { lote: ' ', quantidade: 3 }]) expect(lerDigitado(v, { ligado: false })).toEqual({ linha: null, erros: [], avisos: [] });
	});
	test('parâmetro desligado: recusa', () => {
		expect(lerDigitado(ok, { quantidade: 1, ligado: false, rotulo: 'Item 2' }).erros).toEqual([expect.stringMatching(/^Item 2: .*Informar rastreabilidade nas vendas/)]);
	});
	test('lista todos os problemas', () => {
		expect(lerDigitado({ lote: 'X'.repeat(21), fabricacao: '2026-02-30', quantidade: 0 }, { quantidade: 5 }).erros).toHaveLength(4);
		expect(lerDigitado({ ...ok, validade: '2025-12-31' }, { quantidade: 1 }).erros).toEqual([expect.stringMatching(/anterior à fabricação/)]);
		expect(lerDigitado({ ...ok, lote: '' }, { quantidade: 1 }).erros).toEqual([expect.stringMatching(/número do lote/)]);
		expect(lerDigitado({ ...ok, quantidade: 'abc' }, { quantidade: 1 }).erros).toEqual([expect.stringMatching(/maior que zero/)]);
		expect(lerDigitado([ok], { quantidade: 1 }).erros).toHaveLength(1);
	});
	test('quantidade maior que a do item: grava e avisa', () => {
		const r = lerDigitado({ ...ok, quantidade: 6 }, { quantidade: 5 });
		expect(r.linha.quantidade).toBe(6);
		expect(r.avisos).toEqual([expect.stringMatching(/ficou com 6 e o item tem 5/)]);
	});
	test('texto do log', () => {
		expect(descrever([{ numero: 1, rastro: null }, { numero: 2, rastro: lerDigitado(ok, { quantidade: 1.5 }).linha }])).toBe('Item 2: lote L-9, 1,5, fabricação 10/01/2026, validade 10/01/2027');
	});
});

describe('gravarDoItem', () => {
	test('digitado: vale no lugar dos lotes, também sem lote e sem movimentar o estoque', async () => {
		const t = transacao({ lotes: [] });
		const digitado = { numeroLote: 'D1', quantidade: 4, fabricacao: '2026-01-10', validade: '2027-01-10' };
		expect(await gravarDoItem({ nota: 10, item: 3, entSai: 'X', quantidade: 4, lotes: [{ lote_serie: 7 }, { lote_serie: 8 }], digitado }, t)).toEqual({ gravado: true, aviso: '' });
		expect(t.inserts).toEqual([{ nota: 10, item: 3, numero: 'D1', quantidade: 4, fabricacao: '2026-01-10', validade: '2027-01-10' }]);
		expect(t.query).toHaveBeenCalledTimes(1);
	});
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

describe('lotesParaNota (corpo da NF-e/NFC-e do SysNF)', () => {
	const { lotesParaNota, conferirDatas } = require('../../services/financeiro/rastreabilidade_nfe');
	const l = (x = {}) => ({ lote: 'A', quantidade: '2.0000000', fabricacao: '2026-01-10', validade: '2027-01-10', ...x });

	test('todos os lotes do item, com a quantidade de cada um', () => {
		expect(lotesParaNota({ lotes: [l(), l({ lote: 'B', quantidade: 0.33349 })] })).toEqual({ aviso: '',
			lotes: [l({ quantidade: 2 }), l({ lote: 'B', quantidade: 0.333 })] });
	});
	test('séries do mesmo lote somam', () => {
		expect(lotesParaNota({ lotes: [l({ quantidade: 1 }), l({ lote: 'a ', quantidade: 1 })] }).lotes).toEqual([l({ quantidade: 2 })]);
	});
	test('a linha gravada na nota vale no lugar dos lotes', () => {
		expect(lotesParaNota({ linha: l({ lote: 'DIG' }), lotes: [l(), l({ lote: 'B' })] }).lotes).toEqual([l({ lote: 'DIG', quantidade: 2 })]);
	});
	test('sem lote ou só série: nada e sem aviso', () => {
		expect(lotesParaNota({})).toEqual({ lotes: [], aviso: '' });
		expect(lotesParaNota({ lotes: [l({ lote: '' })] })).toEqual({ lotes: [], aviso: '' });
	});
	test('faltando dado em um lote, o item inteiro vai sem e avisa', () => {
		const casos = [[l({ validade: null }), /lote A não tem a data de validade/], [l({ fabricacao: '', validade: '' }), /fabricação e validade/],
			[l({ lote: '' }), /série sem número de lote/], [l({ lote: 'X'.repeat(21) }), /mais de 20/], [l({ quantidade: 0.0004 }), /menor que 0,001/]];
		for (const [ruim, msg] of casos) {
			const r = lotesParaNota({ lotes: [l({ lote: 'OK' }), ruim], rotulo: 'Item 1' });
			expect(r.lotes).toEqual([]);
			expect(r.aviso).toMatch(/^Item 1 vai sem a rastreabilidade/);
			expect(r.aviso).toMatch(msg);
		}
		expect(lotesParaNota({ lotes: Array.from({ length: 501 }, (_, i) => l({ lote: `L${i}` })) }).aviso).toMatch(/até 500/);
	});
	test('datas recusadas pela SEFAZ (870 e 877)', () => {
		expect(conferirDatas([l(), l({ validade: '2026-01-10' })], { hoje: '2026-01-10' })).toEqual([]);
		expect(conferirDatas([l({ validade: '2026-01-09' })], { rotulo: 'Item 1', hoje: '2026-12-25' })).toEqual([expect.stringMatching(/^Item 1: a validade do lote A é anterior/)]);
		expect(conferirDatas([l({ fabricacao: '2026-12-26', validade: '2027-12-26' })], { hoje: '2026-12-25' })).toEqual([expect.stringMatching(/futura/)]);
		expect(conferirDatas(undefined)).toEqual([]);
	});
});

describe('aviso de vários lotes ao gravar', () => {
	const lotes = [{ CODIGO: 7, LOTE: 'A', SERIE: '', FABRIC: '2026-01-10', VALID: '2027-01-10' }, { CODIGO: 8, LOTE: 'B', SERIE: '', FABRIC: '2026-01-10', VALID: '2027-01-10' }];
	const gravar = async (nota, cadastro = lotes) => {
		const consultas = [];
		const query = jest.fn(async (sql) => {
			consultas.push(sql);
			if (/INFORMAR_RASTREABILIDADE_VENDAS/.test(sql)) return [{ v: 'S' }];
			if (/lotes_series/.test(sql)) return cadastro;
			if (/SYSNF_URL/.test(sql)) { if (nota === 'erro') throw new Error('sem a coluna'); return [nota]; }
			throw new Error(`não prevista: ${sql}`);
		});
		const r = await gravarDoItem({ nota: 10, item: 1, entSai: 'S', quantidade: 2, lotes: [{ lote_serie: 7 }, { lote_serie: 8 }] }, { transaction: { sequelize: { query } } });
		return { ...r, sysnf: consultas.filter((s) => /SYSNF_URL/.test(s)).length };
	};
	test('nota que sai pelo SysNF: sem aviso (a nota leva todos)', async () => {
		expect(await gravar({ MODELO: '65', URL: 'https://x', TIPOS: 'nfse,nfce' })).toEqual({ gravado: false, aviso: '', sysnf: 1 });
	});
	test('fora do SysNF, ou base sem as colunas: mantém o aviso', async () => {
		for (const nota of [{ MODELO: '55', URL: 'https://x', TIPOS: 'nfce' }, { MODELO: '65', URL: '', TIPOS: 'nfce' }, 'erro']) {
			expect((await gravar(nota)).aviso).toMatch(/saiu de 2 lotes/);
		}
	});
	test('lote sem data: avisa também no SysNF', async () => {
		const r = await gravar({ MODELO: '65', URL: 'https://x', TIPOS: 'nfce' }, [lotes[0], { ...lotes[1], VALID: null }]);
		expect(r.aviso).not.toBe('');
	});
});
