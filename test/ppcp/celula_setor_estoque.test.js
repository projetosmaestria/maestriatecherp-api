/*
 * PPCP > Cadastros > Células de trabalho: setor de estoque da célula (celulas_trab.ESTOQUE_ID), opcional conforme a coluna
 * existir na base. Sem banco: as consultas são respondidas em memória. Dados fictícios.
 * Rodar: npx jest test/ppcp/celula_setor_estoque
 */
const mockColunas = {};
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `x_${s}`, multiEmpresa: () => true, porEmpresa: (c) => { const o = c(); return () => o; } }));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async (t, c) => !!mockColunas[`${t}.${c}`]) }));

const util = require('../../controllers/ppcp/cadastros/util');
const celulas = require('../../controllers/ppcp/cadastros/celulas');

// Validador mínimo com a mesma regra do motor (controllers/ppcp/cadastros/index.js): vínculo vazio = 0
function validador(body, consultar) {
	const problemas = [];
	return {
		problemas,
		texto: (c) => String(body[c] ?? '').trim(),
		opcao: (c, r, mapa, { padrao } = {}) => (mapa[body[c]] ? body[c] : padrao),
		sn: (c, padrao) => (['S', 'N'].includes(body[c]) ? body[c] : padrao),
		problema: (t) => problemas.push(t),
		async vinculo(c, rotulo, sql) {
			const n = parseInt(body[c], 10) || 0;
			if (!n) return 0;
			const [l] = await consultar(sql, { codigo: n });
			if (!l) problemas.push(`${rotulo}: código ${n} não encontrado`);
			return n;
		},
	};
}
const consultas = [];
const consultar = jest.fn(async (sql, valores) => {
	consultas.push(sql);
	if (/FROM x_principal\.setores WHERE CODIGO = :codigo/.test(sql)) return valores.codigo === 5 ? [{ CODIGO: 5 }] : [];
	if (/FROM x_principal\.setores s/.test(sql)) return [{ valor: 5, texto: 'Bar' }, { valor: 7, texto: 'Antigo (inativo)' }];
	if (/FROM x_producao\.horario WHERE CODIGO = :codigo/.test(sql)) return [{ CODIGO: 1, a: 'S', c: 1 }];
	return [];
});
const corpo = (extra) => ({ nome: 'Bar', tipo: 'I', calendario: 1, tempo_celula: '00:10', ...extra });

async function comColuna(existe) {
	mockColunas['celulas_trab.ESTOQUE_ID'] = existe;
	await util.preparar('celulas_trab', 'ESTOQUE_ID');
}
beforeEach(() => { consultas.length = 0; consultar.mockClear(); });

describe('com a coluna ESTOQUE_ID', () => {
	beforeEach(() => comColuna(true));

	test('lista, junta o setor e oferece os setores no formulário e no filtro avançado', async () => {
		expect(celulas.select()).toMatch(/COALESCE\(c\.ESTOQUE_ID, 0\) setor_estoque, TRIM\(se\.NOME\) nome_setor_estoque/);
		expect(celulas.joins()).toMatch(/LEFT JOIN x_principal\.setores se ON se\.CODIGO = c\.ESTOQUE_ID/);
		expect(celulas.campos().setor_estoque).toMatchObject({ rotulo: 'Setor de estoque', tipo: 'lista', sql: 'c.ESTOQUE_ID' });
		expect(celulas.colunas().setor_estoque).toMatchObject({ dado: 'nome_setor_estoque' });
		expect((await celulas.opcoes({ consultar })).setores_estoque).toHaveLength(2);
		expect((await celulas.opcoesFiltro({ consultar })).setor_estoque).toHaveLength(2);
		expect(celulas.filtros.setor_estoque('5')).toEqual(['c.ESTOQUE_ID = :setor_estoque', { setor_estoque: 5 }]);
		expect(celulas.filtros.setor_estoque('x')).toBeNull();
	});

	test('grava o setor escolhido; vazio grava NULL', async () => {
		let v = validador(corpo({ setor_estoque: 5 }), consultar);
		expect((await celulas.montar(corpo({ setor_estoque: 5 }), { v, consultar, codigoAtual: 9 })).dados.ESTOQUE_ID).toBe(5);
		expect(v.problemas).toEqual([]);
		v = validador(corpo({ setor_estoque: '' }), consultar);
		expect((await celulas.montar(corpo({ setor_estoque: '' }), { v, consultar, codigoAtual: 9 })).dados.ESTOQUE_ID).toBeNull();
	});

	test('setor inexistente é recusado (422 pelo motor)', async () => {
		const v = validador(corpo({ setor_estoque: 999 }), consultar);
		await celulas.montar(corpo({ setor_estoque: 999 }), { v, consultar, codigoAtual: 9 });
		expect(v.problemas).toEqual(['o setor de estoque: código 999 não encontrado']);
	});

	test('o histórico mostra o setor com código e nome', () => {
		expect(celulas.paraLog({ setor_estoque: 5, nome_setor_estoque: 'Bar' }).setor_estoque).toBe('5 - Bar');
		expect(celulas.paraLog({ setor_estoque: 0, nome_setor_estoque: null }).setor_estoque).toBe('');
		expect(celulas.rotulos.setor_estoque).toBe('Setor de estoque');
	});
});

describe('sem a coluna ESTOQUE_ID (base sem o script)', () => {
	beforeEach(() => comColuna(false));

	test('o cadastro segue sem o campo e sem tocar na coluna', async () => {
		expect(celulas.select()).toMatch(/0 setor_estoque, NULL nome_setor_estoque/);
		expect(celulas.joins()).not.toMatch(/setores/);
		expect(celulas.campos().setor_estoque).toBeUndefined();
		const v = validador(corpo({ setor_estoque: 5 }), consultar);
		expect((await celulas.montar(corpo({ setor_estoque: 5 }), { v, consultar, codigoAtual: 9 })).dados).not.toHaveProperty('ESTOQUE_ID');
		expect((await celulas.opcoes({ consultar })).setores_estoque).toEqual([]);
	});
});
