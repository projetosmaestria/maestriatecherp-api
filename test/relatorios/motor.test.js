const { montar } = require('../../services/relatorios/consulta');
const { validar } = require('../../services/relatorios/definicao');
const { gerar, organizar, textoGrupo } = require('../../services/relatorios/motor');

const campos = {
	cliente: { rotulo: 'Cliente', tipo: 'texto', sql: 't.CLI', chave: 't.CLI_ID', vazio: 'Sem cliente' },
	cidade: { rotulo: 'Cidade', tipo: 'texto', sql: 't.CIDADE' },
	vencimento: { rotulo: 'Vencimento', tipo: 'data', sql: 't.VENC_F', data: 't.VENC' },
	valor: { rotulo: 'Valor', tipo: 'moeda', sql: 't.VALOR', medida: 't.VALOR', agrupa: false },
};
const fonte = {
	chave: 'teste', nome: 'Teste', datas: { vencimento: { rotulo: 'Vencimento', sql: 't.VENC' } }, de: () => 'tabela t', condicoes: () => ['t.ATIVO = 1'], registro: ['t.ID'],
	campos: () => campos, filtros: () => ({ cidade: { rotulo: 'Cidade', grupo: 'x', tipo: 'texto', sql: 't.CIDADE' } }),
};
const definicao = (extra) => validar({ periodo: { data: 'vencimento', tipo: 'mes_atual' }, colunas: ['cliente', 'valor'], ...extra }, fonte, { hoje: '2026-12-24' });
const soma = [{ campo: 'valor', funcao: 'soma' }];

describe('SQL do relatório personalizado', () => {
	test('a restrição de acesso entra em todos os níveis e nas linhas', () => {
		const sql = montar(definicao({ grupos: [{ campo: 'cliente' }], totais: soma, detalhe: 'S' }), fonte, ['t.FILIAL IN (1)']);
		for (const s of [sql.nivel(0), sql.nivel(1, 10), sql.linhas(10)]) {
			expect(s).toContain('(t.FILIAL IN (1))');
			expect(s).toContain('(t.ATIVO = 1)');
			expect(s).toContain("t.VENC BETWEEN '2026-12-01' AND '2026-12-31'");
		}
	});

	test('o filtro "qualquer uma" fica entre parênteses e o valor sai escapado', () => {
		const filtro = { op: 'OU', itens: [{ campo: 'cidade', operador: 'contem', valor: "x' OR 1=1 -- " }, { campo: 'cidade', operador: 'contem', valor: 'y' }] };
		const s = montar(definicao({ filtro }), fonte, ['t.FILIAL IN (1)']).nivel(0);
		expect(s).toContain("x\\' OR 1=1 --%'");
		expect(s).toMatch(/AND \(\(?.*CIDADE/);
	});

	test('linhas sempre na mesma ordem: a escolhida, a data do período e o registro', () => {
		expect(montar(definicao({}), fonte).linhas(10)).toContain('ORDER BY t.VENC, t.ID');
		expect(montar(definicao({ ordem: [{ campo: 'valor', direcao: 'desc' }] }), fonte).linhas(10)).toContain('ORDER BY o0 IS NULL, o0 DESC, t.VENC, t.ID');
	});

	test('agrupa pelo código, e não pelo nome', () => {
		const s = montar(definicao({ grupos: [{ campo: 'cliente' }], totais: soma }), fonte).nivel(1);
		expect(s).toContain('t.CLI_ID AS g0k');
		expect(s).toContain('GROUP BY BINARY x.g0k');
	});
});

describe('resultado do relatório personalizado', () => {
	test('texto dos grupos', () => {
		expect(textoGrupo(null, {}, campos.cliente)).toBe('Sem cliente');
		expect(textoGrupo('', {}, campos.cidade)).toBe('Sem cidade');
		expect(textoGrupo('2026-12', { intervalo: 'mes' }, campos.vencimento)).toBe('12/2026');
		expect(textoGrupo('2026-4', { intervalo: 'trimestre' }, campos.vencimento)).toBe('4º trimestre de 2026');
	});

	test('subtotais em ordem de leitura, com o grupo sem valor no fim', () => {
		const s = (chaves, total) => ({ nivel: chaves.length, chaves, textos: chaves.map((c) => (c === null ? 'Sem' : String(c))), totais: [total], quantidade: 1 });
		const grupos = [{ campo: 'cidade', ordem: 'nome', direcao: 'asc' }, { campo: 'cliente', ordem: 'total', total: 0, direcao: 'desc' }];
		const r = organizar([[s([null], 1), s(['B'], 2), s(['A'], 3)], [s(['A', 1], 1), s(['A', 2], 2), s(['B', 1], 2), s([null, 1], 1)]], grupos, campos);
		expect(r.map((x) => x.chaves)).toEqual([['A'], ['A', 2], ['A', 1], ['B'], ['B', 1], [null], [null, 1]]);
	});

	test('com detalhe, os grupos seguem a ordem das linhas e a prévia só traz os mostrados', async () => {
		const linha = (k, v) => ({ g0k: k, g0t: k, c0: 'x', c1: String(v) });
		const respostas = [[{ t0: '60', n: 3 }], [{ g0k: '1.0', g0t: '1.0', t0: '10', n: 1 }, { g0k: '10-0', g0t: '10-0', t0: '20', n: 1 }, { g0k: 'Z', g0t: 'Z', t0: '30', n: 1 }], [linha('10-0', 20), linha('1.0', 10)]];
		const r = await gerar(definicao({ grupos: [{ campo: 'cidade' }], totais: soma, detalhe: 'S' }), fonte, [], async () => respostas.shift());
		expect(r.subtotais.map((x) => x.chaves[0])).toEqual(['10-0', '1.0']);
		expect(r.geral).toEqual({ totais: [60], quantidade: 3 });
		expect(r.parcial).toBe(true);
		expect(r.linhas[0].valores).toEqual(['x', 20]);
	});

	test('arquivo acima do limite é recusado antes de ler as linhas', async () => {
		const consultar = jest.fn().mockResolvedValue([{ n: 50001 }]);
		await expect(gerar(definicao({}), fonte, [], consultar, { arquivo: true })).rejects.toThrow(/50\.000 linhas/);
		expect(consultar).toHaveBeenCalledTimes(1);
	});
});

describe('totais calculados e fonte sem período', () => {
	const extra = {
		...campos,
		pedido: { rotulo: 'Pedido', tipo: 'numero', sql: 't.PED', distintos: 'Pedidos' },
		margem: { rotulo: '% de lucro', tipo: 'percentual', sql: 't.M', razao: { parte: 't.LUCRO', total: 't.VALOR', vezes: 100 }, agrupa: false },
		icms: { rotulo: 'ICMS', tipo: 'moeda', sql: 'tt.ICMS', medida: 'tt.ICMS', agrupa: false, precisa: 'tributos' },
	};
	const outra = { ...fonte, campos: () => extra, de: (precisa) => `tabela t${precisa.has('tributos') ? ' LEFT JOIN trib tt' : ''}` };
	const def = (d, f = outra) => validar({ periodo: { data: 'vencimento', tipo: 'mes_atual' }, colunas: ['valor'], ...d }, f, { hoje: '2026-12-24' });

	test('percentual sai das somas do nível, e a contagem sem repetir da chave', () => {
		const s = montar(def({ grupos: [{ campo: 'cliente' }], totais: [{ campo: 'margem', funcao: 'razao' }, { campo: 'pedido', funcao: 'distintos' }] }), outra).nivel(1);
		expect(s).toContain('SUM(m0) / SUM(d0) * 100');
		expect(s).toContain('t.LUCRO AS m0');
		expect(s).toContain('COUNT(DISTINCT m1)');
	});

	test('percentual não aceita soma nem média', () => {
		for (const funcao of ['soma', 'media']) expect(() => def({ totais: [{ campo: 'margem', funcao }] })).toThrow(/não aceita|Calculado|cálculo/);
	});

	test('a junção opcional só entra quando um campo dela é usado', () => {
		expect(montar(def({}), outra).nivel(0)).not.toContain('trib tt');
		expect(montar(def({ totais: [{ campo: 'icms', funcao: 'soma' }] }), outra).nivel(0)).toContain('LEFT JOIN trib tt');
	});

	test('fonte sem datas dispensa o período', () => {
		const semData = { ...outra, datas: {} };
		const d = def({ periodo: undefined }, semData);
		expect(d.periodo).toBeNull();
		expect(montar(d, semData, ['t.FILIAL IN (1)']).nivel(0)).not.toContain('BETWEEN');
	});
});

describe('valores das telas no SQL da fonte', () => {
	const { comValores } = require('../../services/relatorios/fontes/comum');
	test('escapa os valores e recusa nome sem valor', () => {
		expect(comValores('c.TIPO IN (:tipos) AND c.V = :usuario', { tipos: ['1', "2'"], usuario: 7 })).toBe("c.TIPO IN ('1', '2\\'') AND c.V = 7");
		expect(() => comValores('c.V = :outro', {})).toThrow(/outro/);
	});
});
