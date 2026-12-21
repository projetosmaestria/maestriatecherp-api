/*
 * Compras > Movimentação de estoque: filtro avançado, colunas configuráveis e gráficos opcionais do painel
 * (controllers/compra/movimentacao_estoque.js e movimentacao_estoque_filtros.js), sem banco.
 *  - filtro inválido responde 422; campos de custo sem a 009.11 também (e vêm bloqueados no catálogo);
 *  - colunas fora do catálogo são ignoradas e as de custo não entram no SELECT sem a permissão;
 *  - campos calculados (estoque atual, último movimento...) filtram depois do cálculo: total, página e
 *    somente_total batem; cadastro e calculado misturados num grupo "qualquer uma".
 * Rodar: npx jest test/estoque/movimentacao_filtros
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: () => true, verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const controller = require('../../controllers/compra/movimentacao_estoque');
const filtros = require('../../controllers/compra/movimentacao_estoque_filtros');
const colunasGrid = require('../../utils/colunas_grid');

const res = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};
const json = (o) => JSON.stringify(o);

// Três produtos no setor 1: 1 com 10, 2 com −5 e 3 zerado (cadastrado no setor); só o 1 controla lote
const ESTOQUE = [{ produto: 1, qtd: 10 }, { produto: 2, qtd: -5 }, { produto: 3, qtd: 0 }];
const CADASTRO = [
	{ codigo: 1, descricao: 'Chapa azul', referencia: '', outro_cod: '', codigo_barras: '', ativo: 'S', estoque_min: 20, estoque_max: 50, custo_medio: 2, grupo_nome: 'CHAPA', unidade: 'UN' },
	{ codigo: 2, descricao: 'Parafuso', referencia: '', outro_cod: '', codigo_barras: '', ativo: 'S', estoque_min: 0, estoque_max: 0, custo_medio: 1, grupo_nome: 'FIXAÇÃO', unidade: 'UN' },
	{ codigo: 3, descricao: 'Chapa verde', referencia: '', outro_cod: '', codigo_barras: '', ativo: 'S', estoque_min: 0, estoque_max: 0, custo_medio: 3, grupo_nome: 'CHAPA', unidade: 'UN' },
];
const LOTE = new Set([1]);
const ULTIMO = { 1: '2026-10-05', 2: '2020-01-10' }; // 3 sem movimento
const sqls = [];

beforeEach(() => {
	sqls.length = 0;
	helper.verificarPermissao.mockImplementation(async () => true);
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const r = opcoes.replacements || {};
		sqls.push({ sql, r });
		if (/FROM `teste_publico`\.cad_vend/.test(sql)) return [{ supervisor: 'S' }];
		if (/SELECT CODIGO codigo FROM `teste_principal`\.setores/.test(sql)) return [{ codigo: 1 }];
		if (/FORMULA_ESTOQUE_REAL/.test(sql)) return [{ formula: '+funEstoqueGeral' }];
		if (/FROM `teste_principal`\.prod_setor ps/.test(sql) && /GROUP BY ps\.PRODUTO/.test(sql)) return ESTOQUE;
		if (/venda_quantidade/.test(sql)) return [{ produto: 1, venda_quantidade: 0, venda_custo: 0, entradas: 4, saidas: 1, movimentos: 2, liquido_periodo: 3, liquido_depois: 0 }];
		if (/MAX\(m\.DATA_MVTO\)/.test(sql)) return Object.entries(ULTIMO).map(([produto, ultimo]) => ({ produto: Number(produto), ultimo }));
		// Filtro avançado do cadastro: simula as condições usadas nos testes
		if (/SELECT p\.CODIGO codigo FROM `teste_publico`\.cad_prod p WHERE p\.CODIGO IN \(:codigos\) AND/.test(sql)) {
			return r.codigos.filter((c) => {
				if (/p\.CONTR_LOTE_SERIE = 'S'/.test(sql)) return LOTE.has(c);
				if (/p\.DESCRICAO LIKE/.test(sql)) return /chapa/i.test(CADASTRO.find((x) => x.codigo === c).descricao);
				return true;
			}).map((codigo) => ({ codigo }));
		}
		if (/SELECT p\.CODIGO codigo, /.test(sql) && /col_/.test(sql)) return r.codigos.map((codigo) => ({ codigo, col_marca: `Marca ${codigo}`, col_ult_custo: '9.5' }));
		if (/FROM `teste_publico`\.cad_prod p/.test(sql)) return CADASTRO;
		if (/SELECT COUNT\(\*\) total/.test(sql)) return [{ total: 7 }];
		if (/m\.CODIGO codigo, m\.CHAVE_MVTO chave/.test(sql)) return [];
		return [];
	});
});

const posicao = (query) => {
	const r = res();
	return controller.produtos({ query: { setor: '1', situacao: 'todos', ativo: '', ...query }, userId: 1 }, r).then(() => r);
};

describe('filtro avançado inválido: 422', () => {
	test('campo desconhecido, JSON quebrado e valor faltando', async () => {
		let r = await posicao({ avancado: json({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/Campo de filtro desconhecido/);
		r = await posicao({ avancado: '{quebrado' });
		expect(r.statusCode).toBe(422);
		r = await posicao({ avancado: json({ op: 'E', itens: [{ campo: 'estoque_atual', operador: 'maior' }] }) });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/Informe o valor de "Estoque atual"/);
	});

	test('movimentações: operador que não vale para o campo', async () => {
		const r = res();
		await controller.movimentos({ query: { setor: '1', avancado: json({ op: 'E', itens: [{ campo: 'data_mvto', operador: 'contem', valor: 'x' }] }) }, userId: 1 }, r);
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/Operador inválido/);
	});
});

describe('permissão de custos (009.11)', () => {
	beforeEach(() => helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '009.11'));

	test('filtrar por custo sem a permissão: 422 nas duas grids', async () => {
		const r = await posicao({ avancado: json({ op: 'E', itens: [{ campo: 'valor_estoque', operador: 'maior', valor: 0 }] }) });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/permissão para filtrar por "Valor do estoque"/);
		const m = res();
		await controller.movimentos({ query: { setor: '1', avancado: json({ op: 'E', itens: [{ campo: 'valor_total', operador: 'maior', valor: 0 }] }) }, userId: 1 }, m);
		expect(m.statusCode).toBe(422);
	});

	test('o catálogo mostra os campos de custo, mas bloqueados (cadeado na tela)', async () => {
		const pode = await filtros.permitido({ userId: 1 });
		const lista = filtros.catalogoComBloqueio(filtros.camposPosicao(), pode);
		const porCampo = Object.fromEntries(lista.map((c) => [c.campo, c]));
		['custo_medio', 'custo_venda', 'valor_estoque', 'ult_custo'].forEach((c) => expect(porCampo[c].bloqueado).toMatch(/009\.11/));
		expect(porCampo.estoque_atual.bloqueado).toBeUndefined();
		// Nenhum SQL vai para a tela
		expect(lista.some((c) => 'sql' in c || 'calculado' in c)).toBe(false);
	});

	test('coluna de custo escolhida não entra no SELECT nem volta na linha', async () => {
		const r = await posicao({ colunas: 'produto,marca,ult_custo' });
		expect(r.statusCode).toBe(200);
		const extra = sqls.find((s) => /SELECT p\.CODIGO codigo, /.test(s.sql) && /col_/.test(s.sql));
		expect(extra.sql).toContain('`col_marca`');
		expect(extra.sql).not.toContain('col_ult_custo');
		expect(r.corpo.data[0].custo_medio).toBeUndefined();
		expect(r.corpo.data[0].col_marca).toMatch(/^Marca /);
	});
});

describe('colunas escolhidas', () => {
	test('chaves fora do catálogo são ignoradas e a fixa sempre entra', () => {
		const catalogo = filtros.colunasPosicao();
		expect(colunasGrid.colunasValidas(catalogo, 'marca,xx;DROP,estoque_atual,marca')).toEqual(['produto', 'marca', 'estoque_atual']);
		expect(colunasGrid.colunasValidas(filtros.colunasMovimentos(), 'zzz')).toEqual(['produto']);
	});

	test('a listagem não monta SQL de coluna desconhecida e ordena pela coluna do cadastro', async () => {
		const r = await posicao({ colunas: 'produto,inexistente,marca', ordem: json([{ campo: 'marca', ordem: 'desc' }]) });
		expect(r.statusCode).toBe(200);
		const extra = sqls.filter((s) => /col_/.test(s.sql));
		expect(extra.every((s) => !/inexistente/.test(s.sql))).toBe(true);
		expect(r.corpo.data.map((p) => p.produto)).toEqual([3, 2, 1]); // Marca 3 > Marca 2 > Marca 1
	});

	test('movimentações: coluna com SQL vai para o SELECT e pode ordenar', async () => {
		const r = res();
		await controller.movimentos({ query: { setor: '1', colunas: 'data,produto,grupo,xx', ordem: json([{ campo: 'grupo', ordem: 'asc' }]) }, userId: 1 }, r);
		expect(r.statusCode).toBe(200);
		const sql = sqls.find((s) => /m\.CODIGO codigo, m\.CHAVE_MVTO chave/.test(s.sql)).sql;
		expect(sql).toContain('`col_grupo`');
		expect(sql).toMatch(/ORDER BY `col_grupo` ASC/);
		expect(sql).not.toContain('xx');
	});

	test('preço de venda, preço promocional e engenharia nas duas grids e no filtro avançado (chamado 52506)', async () => {
		for (const catalogo of [filtros.colunasPosicao(), filtros.colunasMovimentos()]) {
			expect(catalogo.preco_venda).toMatchObject({ tipo: 'moeda' });
			expect(catalogo.preco_promocional).toMatchObject({ tipo: 'moeda' });
			expect(catalogo.engenharia).toMatchObject({ tipo: 'texto' });
			// Tabela de preços padrão; a promoção só em vigor; engenharia = componentes da estrutura (com_prod)
			expect(catalogo.preco_venda.sql).toMatch(/pt\.PRECO FROM `teste_publico`\.prod_tabprecos pt[\s\S]*tp\.PADRAO = 'S'/);
			expect(catalogo.preco_promocional.sql).toMatch(/pt\.PROMOCAO > 0 AND \(pt\.VALID_PROM IS NULL OR pt\.VALID_PROM < '1900-01-01' OR pt\.VALID_PROM >= CURDATE\(\)\)/);
			expect(catalogo.engenharia.sql).toMatch(/FROM `teste_publico`\.com_prod ce JOIN `teste_publico`\.cad_prod c ON c\.CODIGO = ce\.SUBPRODUTO WHERE ce\.PRODUTO = p\.CODIGO/);
		}
		for (const campos of [filtros.camposPosicao(), filtros.camposMovimentos()]) {
			expect(Object.keys(campos)).toEqual(expect.arrayContaining(['preco_venda', 'preco_promocional', 'tem_engenharia', 'usa_componente']));
		}
		const r = await posicao({ colunas: 'produto,preco_venda,preco_promocional,engenharia' });
		expect(r.statusCode).toBe(200);
		const extra = sqls.find((s) => /SELECT p\.CODIGO codigo, /.test(s.sql) && /col_/.test(s.sql)).sql;
		expect(extra).toEqual(expect.stringContaining('`col_preco_venda`'));
		expect(extra).toEqual(expect.stringContaining('`col_engenharia`'));
	});

	test('catálogo do painel: padrão = painel original, gráficos novos fora do padrão', () => {
		const padrao = colunasGrid.colunasPadrao(filtros.itensPainel());
		expect(padrao).toHaveLength(14);
		expect(padrao).toEqual(expect.arrayContaining(['pos_valor_estoque', 'graf_periodo', 'graf_tipos']));
		expect(padrao).not.toEqual(expect.arrayContaining(['graf_mais_movimentados']));
		expect(colunasGrid.colunasValidas(filtros.itensPainel(), 'graf_saidas_grupo,qualquer')).toEqual(['graf_saidas_grupo']);
	});
});

describe('campos calculados: filtram depois do cálculo e o total bate', () => {
	test('estoque atual > 0: total, página e somente_total iguais à situação "positivo"', async () => {
		const definicao = json({ op: 'E', itens: [{ campo: 'estoque_atual', operador: 'maior', valor: 0 }] });
		const r = await posicao({ avancado: definicao, limit: 1 });
		expect(r.corpo.total).toBe(1);
		expect(r.corpo.data.map((p) => p.produto)).toEqual([1]);
		const t = await posicao({ avancado: definicao, somente_total: '1' });
		expect(t.corpo).toEqual({ total: 1 });
		const s = await posicao({ situacao: 'positivo' });
		expect(s.corpo.total).toBe(t.corpo.total);
	});

	test('exportação (limit=-1) traz a mesma lista do total', async () => {
		const definicao = json({ op: 'E', itens: [{ campo: 'estoque_atual', operador: 'menor_igual', valor: 0 }] });
		const r = await posicao({ avancado: definicao, limit: -1 });
		expect(r.corpo.total).toBe(2);
		expect(r.corpo.data.map((p) => p.produto).sort()).toEqual([2, 3]);
	});

	test('cadastro (SQL) e calculado no mesmo grupo "qualquer uma"', async () => {
		// controla lote (só o 1) OU estoque negativo (só o 2)
		const definicao = json({ op: 'OU', itens: [{ campo: 'contr_lote_serie', operador: 'sim' }, { campo: 'estoque_atual', operador: 'menor', valor: 0 }] });
		const r = await posicao({ avancado: definicao, somente_total: '1' });
		expect(r.corpo.total).toBe(2);
		const lista = await posicao({ avancado: definicao });
		expect(lista.corpo.data.map((p) => p.produto).sort()).toEqual([1, 2]);
	});

	test('só cadastro: uma consulta com o filtro inteiro', async () => {
		const definicao = json({ op: 'E', itens: [{ campo: 'descricao', operador: 'contem', valor: 'chapa' }] });
		const r = await posicao({ avancado: definicao });
		expect(r.corpo.data.map((p) => p.produto).sort()).toEqual([1, 3]);
		const consultas = sqls.filter((s) => /WHERE p\.CODIGO IN \(:codigos\) AND/.test(s.sql));
		expect(consultas).toHaveLength(1);
		expect(consultas[0].r.fa0).toBe('%chapa%');
	});

	test('último movimento há mais de 180 dias ou sem movimento: datas lidas para todos antes de filtrar', async () => {
		const definicao = json({ op: 'OU', itens: [{ campo: 'ultimo_movimento', operador: 'mais_de_dias', valor: 180 }, { campo: 'ultimo_movimento', operador: 'vazio' }] });
		const r = await posicao({ avancado: definicao, somente_total: '1' });
		expect(r.corpo.total).toBe(2); // o 2 (2020) e o 3 (sem movimento)
		expect(sqls.some((s) => /MAX\(m\.DATA_MVTO\)/.test(s.sql))).toBe(true);
	});

	test('estoque abaixo do mínimo pelo atalho (mínimo > 0) com grupo aninhado', async () => {
		const definicao = json({ op: 'E', itens: [{ campo: 'estoque_min', operador: 'maior', valor: 0 }, { op: 'OU', itens: [{ campo: 'estoque_atual', operador: 'menor', valor: 20 }] }] });
		const r = await posicao({ avancado: definicao });
		expect(r.corpo.data.map((p) => p.produto)).toEqual([1]);
	});
});

describe('movimentações: filtro avançado no SQL e contagem', () => {
	test('condições do movimento e do produto no WHERE, com parâmetros', async () => {
		const r = res();
		const definicao = json({ op: 'E', itens: [{ campo: 'tipo_mvto', operador: 'em', valor: ['F'] }, { campo: 'grupo', operador: 'em', valor: [32] }] });
		await controller.movimentos({ query: { setor: '1', avancado: definicao, somente_total: '1' }, userId: 1 }, r);
		expect(r.corpo).toEqual({ total: 7 });
		const contagem = sqls.find((s) => /SELECT COUNT\(\*\) total/.test(s.sql));
		expect(contagem.sql).toContain('(m.TIPO IN (:fa0))');
		expect(contagem.sql).toContain('(p.GRUPO IN (:fa1))');
		expect(contagem.r).toMatchObject({ fa0: ['F'], fa1: [32] });
	});
});

describe('gráficos opcionais do painel', () => {
	test('só calculados quando pedidos; valores só com custos', async () => {
		principal.query.mockImplementation(async (sql) => {
			if (/SELECT CODIGO codigo FROM `teste_principal`\.setores/.test(sql)) return [{ codigo: 1 }];
			if (/GROUP BY ps\.SETOR/.test(sql)) return [{ setor: 1, nome: 'Almoxarifado', quantidade: 10, valor: 20 }, { setor: 2, nome: 'Loja', quantidade: 30, valor: 5 }];
			if (/GROUP BY p\.GRUPO/.test(sql)) return [{ grupo: 3, nome: 'CHAPA', saidas: 4, valor: 8, movimentos: 2 }];
			return [];
		});
		let r = res();
		await controller.resumo({ query: { setor: '1' }, userId: 1 }, r);
		expect(r.corpo.posicao.por_setor).toBeNull();
		expect(r.corpo.periodo.saidas_por_grupo).toBeNull();

		r = res();
		await controller.resumo({ query: { setor: '1', graficos: 'valor_setor,saidas_grupo' }, userId: 1 }, r);
		expect(r.corpo.posicao.por_setor.map((s) => s.setor)).toEqual([1, 2]); // pelo valor
		expect(r.corpo.periodo.saidas_por_grupo[0]).toMatchObject({ nome: 'CHAPA', saidas: 4, valor: 8 });

		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '009.11');
		r = res();
		await controller.resumo({ query: { setor: '1', graficos: 'valor_setor,saidas_grupo' }, userId: 1 }, r);
		expect(r.corpo.posicao.por_setor.map((s) => s.setor)).toEqual([2, 1]); // pela quantidade
		expect(r.corpo.posicao.por_setor.every((s) => s.valor === null)).toBe(true);
		expect(r.corpo.periodo.saidas_por_grupo[0].valor).toBeNull();
	});
});

describe('casas decimais da quantidade (DECIMAL_PROD_QTDE da empresa)', () => {
	test('empresa filtrada na tela: casas dela; sem o parâmetro, 3', async () => {
		const padrao = principal.query.getMockImplementation();
		let casas = 2;
		principal.query.mockImplementation(async (sql, opcoes) => {
			if (/SELECT DECIMAL_PROD_QTDE casas FROM `teste_principal`\.empresas WHERE FILIAL = :filial/.test(sql)) return casas === null ? [] : [{ casas }];
			return padrao(sql, opcoes);
		});
		let r = await posicao({ filial: '1' });
		expect(r.corpo.casas_quantidade).toBe(2);
		const m = res();
		await controller.movimentos({ query: { filial: '1', setor: '1' }, userId: 1 }, m);
		expect(m.corpo.casas_quantidade).toBe(2);
		casas = 9;
		r = await posicao({ filial: '1' });
		expect(r.corpo.casas_quantidade).toBe(7);
		casas = null;
		r = await posicao({ filial: '1' });
		expect(r.corpo.casas_quantidade).toBe(3);
	});
});
