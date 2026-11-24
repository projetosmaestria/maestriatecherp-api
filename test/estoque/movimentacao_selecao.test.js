/*
 * Compras > Movimentação de estoque: seleção na grid (controllers/compra/movimentacao_estoque.js), sem banco.
 *  - produtos=1,2,3: vários produtos no painel e nas duas listagens ("Ver movimentações (n)" da tela);
 *  - codigos=a,b,c: só os registros marcados (exportar selecionados) — códigos de produto na posição por
 *    produto e o código da linha de mvto_produtos nas movimentações; combinados com os demais filtros;
 *  - valores inválidos são descartados (nada de texto no SQL).
 * Rodar: npx jest test/estoque/movimentacao_selecao
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: () => true, verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));

const principal = require('../../databases/sq_principal');
const controller = require('../../controllers/compra/movimentacao_estoque');

const res = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};

// Quatro produtos no setor 1; o banco simulado respeita o filtro de produto (= :produto e IN (:produtos))
const ESTOQUE = [{ produto: 1, qtd: 10 }, { produto: 2, qtd: -5 }, { produto: 3, qtd: 4 }, { produto: 4, qtd: 7 }];
const CADASTRO = [1, 2, 3, 4].map((codigo) => ({
	codigo, descricao: `Produto ${codigo}`, referencia: '', outro_cod: '', codigo_barras: '', ativo: 'S', estoque_min: 0, estoque_max: 0, custo_medio: 1, grupo_nome: 'G', unidade: 'UN',
}));
const MOVIMENTOS = [
	{ codigo: 101, produto: 1 }, { codigo: 102, produto: 2 }, { codigo: 103, produto: 3 }, { codigo: 104, produto: 1 },
];
const sqls = [];

/** Aplica, como o banco faria, as condições de produto e de código que o controller pôs no SQL. */
function filtrar(lista, sql, r, campoProduto = 'produto') {
	return lista.filter((l) => {
		if (/PRODUTO = :produto\b/.test(sql) && r.produto && l[campoProduto] !== r.produto) return false;
		if (/PRODUTO IN \(:produtos\)/.test(sql) && !r.produtos.includes(l[campoProduto])) return false;
		if (/m\.CODIGO IN \(:codigos\)/.test(sql) && !r.codigos.includes(l.codigo)) return false;
		return true;
	});
}

beforeEach(() => {
	sqls.length = 0;
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const r = opcoes.replacements || {};
		sqls.push({ sql, r });
		if (/FROM `teste_publico`\.cad_vend/.test(sql)) return [{ supervisor: 'S' }];
		if (/SELECT CODIGO codigo FROM `teste_principal`\.setores/.test(sql)) return [{ codigo: 1 }];
		if (/FORMULA_ESTOQUE_REAL/.test(sql)) return [{ formula: '+funEstoqueGeral' }];
		if (/FROM `teste_principal`\.prod_setor ps/.test(sql) && /GROUP BY ps\.PRODUTO/.test(sql)) return filtrar(ESTOQUE, sql, r);
		if (/venda_quantidade/.test(sql)) return [];
		if (/MAX\(m\.DATA_MVTO\)/.test(sql)) return [];
		if (/FROM `teste_publico`\.cad_prod p/.test(sql)) return CADASTRO.filter((c) => !r.codigos || r.codigos.includes(c.codigo));
		if (/SELECT COUNT\(\*\) total/.test(sql)) return [{ total: filtrar(MOVIMENTOS, sql, r).length }];
		if (/m\.CODIGO codigo, m\.CHAVE_MVTO chave/.test(sql)) {
			return filtrar(MOVIMENTOS, sql, r).map((m) => ({ ...m, chave: m.codigo, item: 1, tipo: 'A', ent_sai: 'E', data: '2026-11-10', hora: '10:00', quantidade: 1, quantidade_mov: 1, fator_qtde: 1, unidade_mov: 'UN', setor: 1, setor_nome: 'Loja', filial: 1 }));
		}
		return [];
	});
});

const posicao = (query) => {
	const r = res();
	return controller.produtos({ query: { setor: '1', situacao: 'todos', ativo: '', ...query }, userId: 1 }, r).then(() => r);
};
const movimentos = (query) => {
	const r = res();
	return controller.movimentos({ query: { setor: '1', ...query }, userId: 1 }, r).then(() => r);
};
const codigosDe = (r) => r.corpo.data.map((l) => l.produto).sort();

describe('vários produtos (produtos=1,2,3)', () => {
	test('posição por produto: só os produtos pedidos, com IN (:produtos) no SQL', async () => {
		const r = await posicao({ produtos: '1,3' });
		expect(r.statusCode).toBe(200);
		expect(codigosDe(r)).toEqual([1, 3]);
		expect(r.corpo.total).toBe(2);
		const estoque = sqls.find((s) => /FROM `teste_principal`\.prod_setor ps/.test(s.sql) && /GROUP BY ps\.PRODUTO/.test(s.sql));
		expect(estoque.sql).toMatch(/ps\.PRODUTO IN \(:produtos\)/);
		expect(estoque.r.produtos).toEqual([1, 3]);
	});

	test('movimentações: m.PRODUTO IN (:produtos) na contagem e na lista', async () => {
		const r = await movimentos({ produtos: '1,2' });
		expect(r.corpo.total).toBe(3);
		expect(r.corpo.data.map((m) => m.codigo)).toEqual([101, 102, 104]);
		const contagem = sqls.find((s) => /SELECT COUNT\(\*\) total/.test(s.sql));
		expect(contagem.sql).toMatch(/m\.PRODUTO IN \(:produtos\)/);
	});

	test('valores inválidos e repetidos são descartados; nada de texto no SQL', async () => {
		const r = await movimentos({ produtos: "1,1,abc,2;DROP TABLE x,-3, 2 " });
		const contagem = sqls.find((s) => /SELECT COUNT\(\*\) total/.test(s.sql));
		expect(contagem.r.produtos).toEqual([1, 2]);
		expect(contagem.sql).not.toMatch(/DROP/);
		expect(r.corpo.total).toBe(3);
	});

	test('sem produtos: nenhuma condição de lista no SQL', async () => {
		await movimentos({});
		const contagem = sqls.find((s) => /SELECT COUNT\(\*\) total/.test(s.sql));
		expect(contagem.sql).not.toMatch(/IN \(:produtos\)/);
		expect(contagem.sql).not.toMatch(/IN \(:codigos\)/);
	});

	test('painel (resumo) também filtra pelos produtos', async () => {
		const r = res();
		await controller.resumo({ query: { setor: '1', produtos: '4' }, userId: 1 }, r);
		expect(r.statusCode).toBe(200);
		expect(r.corpo.posicao.estoque_atual).toBe(7);
	});
});

describe('registros marcados (codigos=...)', () => {
	test('posição por produto: só os produtos marcados', async () => {
		const r = await posicao({ codigos: '2,4', limit: '-1' });
		expect(codigosDe(r)).toEqual([2, 4]);
		expect(r.corpo.total).toBe(2);
	});

	test('posição: marcados combinados com produtos (interseção); sem interseção, nenhum produto', async () => {
		let r = await posicao({ produtos: '1,2,3', codigos: '3,4' });
		expect(codigosDe(r)).toEqual([3]);
		r = await posicao({ produtos: '1', codigos: '4' });
		expect(r.corpo.total).toBe(0);
		expect(r.corpo.data).toEqual([]);
	});

	test('posição: códigos só inválidos não liberam a lista inteira', async () => {
		const r = await posicao({ codigos: 'x,y' });
		// nenhum código válido = sem restrição (mesmo que não mandar o parâmetro)
		expect(r.corpo.total).toBe(4);
	});

	test('movimentações: só as linhas marcadas (m.CODIGO), também na contagem', async () => {
		const r = await movimentos({ codigos: '102,104', limit: '-1' });
		expect(r.corpo.data.map((m) => m.codigo)).toEqual([102, 104]);
		expect(r.corpo.total).toBe(2);
		const t = res();
		await controller.movimentos({ query: { setor: '1', codigos: '103', somente_total: '1' }, userId: 1 }, t);
		expect(t.corpo).toEqual({ total: 1 });
	});

	test('movimentações: marcadas dentro dos demais filtros (produto)', async () => {
		const r = await movimentos({ codigos: '101,102,104', produto: '1' });
		expect(r.corpo.data.map((m) => m.codigo)).toEqual([101, 104]);
	});

	test('limite de 5.000 códigos por consulta', async () => {
		const muitos = Array.from({ length: 6000 }, (_, i) => i + 1).join(',');
		await movimentos({ codigos: muitos });
		const contagem = sqls.find((s) => /SELECT COUNT\(\*\) total/.test(s.sql));
		expect(contagem.r.codigos).toHaveLength(5000);
	});
});
