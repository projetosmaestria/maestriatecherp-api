/*
 * Testes de Contábil e Escrita > Inventário > Inventários (services/contabil/inventario.js, inventario_custo.js e
 * controllers/contabil/inventario.js), sem banco:
 *   - cálculo da geração (porte de TCAD.CustoInventario e TCAD.DespProdFatur): custo de aquisição com desconto, IPI,
 *     ICMS, ICMS-ST, PIS/COFINS e despesas; rateio das despesas das notas que referenciam a compra; custo médio
 *     (média ponderada, estoque zerado volta ao custo da compra) e último custo; arredondamento para longe do zero;
 *   - geração: validações (lista completa), bloqueios (409), itens só com quantidade ≠ 0, custo × multiplicador, tudo
 *     na transação (X → A);
 *   - itens (DigitInvent): quantidade > 0, unidade não fracionável, produto inexistente, produto indexado × índice
 *     (0 vale 1), inventário encerrado;
 *   - exclusão tudo ou nada (409 com os encerrados, 404), encerrar com negativos (409), reabrir com outro aberto (409),
 *     diferenças do K280 pela rotina única de estoque;
 *   - controller: permissões 096 (403 com o caminho), empresa não liberada (404) e auditoria.
 * Rodar: npx jest test/contabil/inventario
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = {
	executados: [], liberadas: null,
	permissoes: new Set(['096.01', '096.02', '096.03', '096.04', '096.05', '096.06', '096.07', '096.08', '096.09']),
};

jest.mock('../../databases/sq_principal', () => {
	const m = { query: jest.fn(), escape: (v) => `'${String(v).replace(/'/g, "\\'")}'` };
	m.transaction = jest.fn(async (fn) => fn({ id: 'tx', sequelize: m }));
	return m;
});
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async (req, coluna) => (mockEstado.liberadas ? ` AND ${coluna} IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => {
	const cache = new Map();
	return {
		banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo',
		porEmpresa: (criar) => () => { if (!cache.has(criar)) cache.set(criar, criar()); return cache.get(criar); },
	};
});
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/estoque/integracoes', () => ({ avisar: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const custo = require('../../services/contabil/inventario_custo');
const servico = require('../../services/contabil/inventario');
const controller = require('../../controllers/contabil/inventario');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();

// Cada consulta devolve a primeira resposta cuja expressão casa com o SQL (na ordem cadastrada)
function responder(regras) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const texto = espaco(sql);
		mockEstado.executados.push({ sql: texto, replacements: opcoes.replacements, transaction: opcoes.transaction });
		for (const [expressao, resposta] of regras) {
			if (expressao.test(texto)) return typeof resposta === 'function' ? resposta(texto, opcoes.replacements || {}) : resposta;
		}
		return opcoes.type === 'INSERT' ? [0, 1] : [];
	});
}
const gravacoes = () => mockEstado.executados.filter((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql));

// Inventário como o SELECT_BASE devolve
const invBanco = (dados = {}) => ({
	id: 7, codigo_banco: 7, numero: 7, filial: 1, empresa: 'Empresa Demo', data_cadastro: '2026-01-05', data_inicial: '2025-07-01',
	data_final: '2025-12-31', situacao: 'A', tipo_custo: 'M', itens: 3, valor_total: 1234.5, negativos: 0, ...dados,
});

/** Regras comuns: inventários por ID (respeitando as empresas liberadas), totais, índice e o anterior. */
const regrasBase = ({ inventarios = [invBanco()], indice = 0, extras = [] } = {}) => [
	...extras,
	[/FROM inventarios i LEFT JOIN empresas e ON e\.FILIAL = i\.FILIAL WHERE i\.ID = :id/, (t, r) => inventarios
		.filter((i) => i.id === r.id && (!mockEstado.liberadas || mockEstado.liberadas.includes(i.filial)))],
	[/FROM inventarios WHERE ID = :id FOR UPDATE/, (t, r) => inventarios.filter((i) => i.id === r.id).map((i) => ({ situacao: i.situacao, codigo: i.numero }))],
	[/^SELECT COUNT\(\*\) itens, COALESCE\(SUM\(QUANTIDADE \* CUSTO_DIGIT\)/, [{ itens: 3, valor_total: 1234.5, negativos: 0, zerados: 1, positivos: 2 }]],
	[/^SELECT COUNT\(\*\) qtd FROM mvto_produtos WHERE TIPO = 'I'/, [{ qtd: 0 }]],
	[/SELECT INDICE indice FROM parametros/, [{ indice }]],
	[/FROM inventarios WHERE ID <> :id AND CODIGO = :numero/, []],
];

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}
const req = (dados = {}) => ({ userId: 1, query: {}, params: {}, body: {}, ...dados });

beforeEach(() => {
	jest.clearAllMocks();
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['096.01', '096.02', '096.03', '096.04', '096.05', '096.06', '096.07', '096.08', '096.09']);
});

/* ------------------------------------------------------------------ cálculo do custo (CustoInventario) */

// Compra sem impostos nem despesas (custo de aquisição = valor unitário)
const compra = (dados = {}) => ({
	nota: 500, chave: 500, item: 1, tipo_transacao: 'C', ent_sai: 'E', quantidade: 1, valor_unitario: 0, valor_desconto: 0,
	tipo_tribut_ipi: 'V', aliq_val_ipi: 0, cst: '000', aliq_icms: 0, inci_icms: 0, rec_icms: 0, difer: 0, aliq_subst: 0,
	incid_subst: 0, pauta_subst: 0, marg_subst: 0, aplic_mva: 'A', aliq_subtr: 0, incid_subtr: 0, aliq_cofins: 0, aliq_pis: 0,
	outras_desp: 0, frete: 0, seguro: 0, valor_produto: 0, valor_nota: 0, tipo_desc_tribut: 'I', regime_tribut: 'S', ...dados,
});
const venda = (dados = {}) => ({ nota: 600, chave: 600, item: 1, tipo_transacao: 'V', ent_sai: 'S', quantidade: 1, ...dados });

describe('custo de aquisição da compra', () => {
	test('desconto, IPI sobre o custo líquido, ICMS do regime normal, PIS/COFINS, outras despesas e frete por unidade', () => {
		const m = compra({
			quantidade: 10, valor_unitario: 100, valor_desconto: 50, tipo_tribut_ipi: 'A', aliq_val_ipi: 10, inci_icms: 100, aliq_icms: 12,
			aliq_cofins: 7.6, aliq_pis: 1.65, regime_tribut: 'N', outras_desp: 20, frete: 30,
		});
		// 95 (100 − desconto 5) − COFINS 7,22 − PIS 1,57 (1,5675 arredondado para longe do zero) − ICMS 11,40 + IPI 9,50 + outras 2 + frete 3
		expect(custo.custoAquisicao(m)).toBeCloseTo(89.31, 6);
		// Simples nacional: sem o crédito de ICMS
		expect(custo.custoAquisicao({ ...m, regime_tribut: 'S' })).toBeCloseTo(100.71, 6);
		// IPI sobre o custo da compra (empresa com TIPO_DESC_TRIBUT diferente de I) e IPI em valor
		expect(custo.custoAquisicao({ ...m, tipo_desc_tribut: 'C' })).toBeCloseTo(89.81, 6);
		expect(custo.custoAquisicao({ ...m, tipo_tribut_ipi: 'V', aliq_val_ipi: 4 })).toBeCloseTo(83.81, 6);
	});

	test('ICMS-ST com MVA somada, fora do CST 60 e do CSOSN 500', () => {
		const m = compra({
			quantidade: 1, valor_unitario: 100, cst: '010', aliq_subst: 18, incid_subst: 100, marg_subst: 40, aplic_mva: 'A',
			incid_subtr: 100, aliq_subtr: 12, inci_icms: 100, aliq_icms: 12, regime_tribut: 'N',
		});
		// ST = 18% de (100 + MVA 40) − ICMS próprio 12 = 13,20; custo = 100 − ICMS 12 + ST 13,20
		expect(custo.custoAquisicao(m)).toBeCloseTo(101.2, 6);
		expect(custo.custoAquisicao({ ...m, cst: '060' })).toBeCloseTo(88, 6);
		expect(custo.custoAquisicao({ ...m, cst: '0500' })).toBeCloseTo(88, 6);
		// MVA não somada (APLIC_MVA diferente de A): a base é só o valor agregado
		expect(custo.custoAquisicao({ ...m, aplic_mva: 'N' })).toBeCloseTo(100 - 12 + (7.2 - 12), 6);
		// Pauta: base = pauta + IPI
		expect(custo.custoAquisicao({ ...m, pauta_subst: 50, marg_subst: 0 })).toBeCloseTo(100 - 12 + (9 - 12), 6);
	});

	test('despesas das notas que referenciam a compra rateadas pelo valor do item', () => {
		// Conhecimento 900 (frete 150, outras 30) referencia 3 notas que somam 3.000; esta nota vale 1.000 e o item 400
		const d = custo.despesasReferenciadas({
			valorProduto: 400, valorNota: 1000, referenciadores: [{ referenciador: 900, frete: 150, seguro: 0, outras: 30 }], totais: new Map([[900, 3000]]),
		});
		expect(d.frete).toBeCloseTo(20, 9);
		expect(d.outras).toBeCloseTo(4, 9);
		expect(d.seguro).toBe(0);
		// Referenciador sem total ou nota sem valor: nada
		expect(custo.despesasReferenciadas({ valorProduto: 400, valorNota: 0, referenciadores: [{ referenciador: 900, frete: 150 }], totais: new Map([[900, 3000]]) }).frete).toBe(0);
		expect(custo.despesasReferenciadas({ valorProduto: 400, valorNota: 1000, referenciadores: [{ referenciador: 901, frete: 150 }] }).frete).toBe(0);
		// Despesas por unidade no custo de aquisição
		expect(custo.custoAquisicao(compra({ quantidade: 4, valor_unitario: 100 }), { frete: 20, seguro: 0, outras: 4 })).toBeCloseTo(106, 9);
	});
});

describe('custo do inventário', () => {
	test('custo médio: parte do inventário anterior, média a cada compra, estoque zerado volta ao custo da compra', () => {
		const r = custo.custoInventario({
			tipo: 'M', estoqueInicial: 10, custoInicial: 50,
			movimentos: [
				venda({ quantidade: 4 }),
				compra({ chave: 501, quantidade: 6, valor_unitario: 80 }),
				venda({ chave: 601, quantidade: 12 }),
				compra({ chave: 502, quantidade: 2, valor_unitario: 90 }),
			],
		});
		// (50 × 6 + 80 × 6) / 12 = 65; depois da venda de 12 o estoque fica 0 e a compra seguinte vale 90
		expect(r.custos.map((c) => c.custo)).toEqual([50, 65, 65, 90]);
		expect(r.custos.map((c) => c.chave)).toEqual([600, 501, 601, 502]);
		expect(r.custo).toBe(90);
	});

	test('último custo: o da última compra; sem compra, zero', () => {
		expect(custo.custoInventario({ tipo: 'U', estoqueInicial: 10, custoInicial: 50, movimentos: [compra({ quantidade: 3, valor_unitario: 42.1234567 })] }).custo).toBe(42.123457);
		expect(custo.custoInventario({ tipo: 'U', estoqueInicial: 10, custoInicial: 50, movimentos: [] }).custo).toBe(0);
	});

	test('arredondamento em 6 casas para longe do zero (RoundDecimal do desktop)', () => {
		expect(custo.custoInventario({ tipo: 'M', custoInicial: 1.0000005 }).custo).toBe(1.000001);
		expect(custo.custoInventario({ tipo: 'M', estoqueInicial: 3, custoInicial: 10, movimentos: [compra({ quantidade: 3, valor_unitario: 10.0000015 })] }).custo).toBe(10.000001);
	});
});

/* ------------------------------------------------------------------ listagem e preparação */

describe('listagem', () => {
	test('busca rápida: número, data e texto (empresa ou situação)', () => {
		expect(servico.condicaoTexto('12').repl).toEqual({ busca_num: 12 });
		expect(servico.condicaoTexto('31/12/2025').repl).toEqual({ busca_data: '2025-12-31' });
		expect(servico.condicaoTexto('aberto').sql).toContain("WHEN 'A' THEN 'Aberto'");
		expect(servico.condicaoTexto('50%').repl).toEqual({ busca_texto: '%50\\%%' });
		expect(servico.condicaoTexto(' ')).toBeNull();
	});

	test('situações separadas por vírgula, período da data final e empresas liberadas', async () => {
		mockEstado.liberadas = [1, 2];
		responder([[/^SELECT COUNT\(\*\) total FROM inventarios i/, [{ total: 1 }]], [/FROM inventarios i LEFT JOIN empresas e/, [invBanco()]]]);
		const r = await servico.listar(req(), { situacao: 'A,x,Z', data_inicial: '2025-01-01', data_final: '2025-12-31' }, { permitido: () => true });
		expect(r.total).toBe(1);
		expect(r.data[0]).toMatchObject({ id: 7, codigo: 7, situacao: 'A', situacao_nome: 'Aberto', tipo_custo_nome: 'Custo médio', valor_total: 1234.5 });
		const contagem = mockEstado.executados[0];
		expect(contagem.sql).toContain('i.SITUACAO IN (:situacoes)');
		expect(contagem.sql).toContain('i.FILIAL IN (1,2)');
		expect(contagem.replacements).toMatchObject({ situacoes: ['A', 'X'], data_inicial: '2025-01-01', data_final: '2025-12-31' });
	});
});

describe('preparar a geração', () => {
	test('sem inventário anterior: pede a data inicial (data final − 1 ano)', async () => {
		responder([[/FROM inventarios WHERE FILIAL = :filial ORDER BY DATA_FINAL DESC/, []]]);
		const r = await servico.preparar(req(), { filial: '1', data_final: '2024-02-29' });
		expect(r).toEqual({ anterior: null, data_inicial: '2023-02-28', pede_data_inicial: true, bloqueios: [] });
	});

	test('com anterior encerrado: data inicial = data final dele + 1; bloqueia aberto, com erro e data final anterior', async () => {
		responder([[/FROM inventarios WHERE FILIAL = :filial ORDER BY DATA_FINAL DESC/, [
			{ id: 9, codigo: 0, situacao: 'X', data_final: '2025-12-31' },
			{ id: 6, codigo: 6, situacao: 'A', data_final: '2025-06-30' },
		]]]);
		const r = await servico.preparar(req(), { filial: '1', data_final: '2025-11-30' });
		expect(r.anterior).toEqual({ id: 9, codigo: 9, data_final: '2025-12-31' });
		expect(r.data_inicial).toBe('2026-01-01');
		expect(r.pede_data_inicial).toBe(false);
		expect(r.bloqueios).toHaveLength(3);
		expect(r.bloqueios[0]).toContain('O inventário código 6, desta empresa, está aberto');
		expect(r.bloqueios[1]).toContain('com erro na geração (data final 31/12/2025)');
		expect(r.bloqueios[2]).toContain('data final igual ou posterior a 30/11/2025');
	});

	test('empresa não liberada: 422', async () => {
		mockEstado.liberadas = [2];
		await expect(servico.preparar(req(), { filial: '1' })).rejects.toMatchObject({ tipo: 'invalido' });
	});
});

/* ------------------------------------------------------------------ geração */

describe('geração do inventário', () => {
	test('validação com a lista completa', async () => {
		responder([]);
		await expect(servico.validarGeracao(req(), { multiplicador: '0', data_final: '2099-01-01', tipo_custo: 'Z' })).rejects.toMatchObject({
			tipo: 'invalido',
			detalhes: {
				erros: [
					'Escolha a empresa.', 'A data final não pode ser posterior à data de hoje.', 'Marque ao menos um tipo de produto.',
					'Escolha o custo base: custo médio ou último custo.', 'Informe um multiplicador maior que zero.',
				],
			},
		});
	});

	const regrasGeracao = (inventarios = []) => regrasBase({
		inventarios: [invBanco({ id: 77, numero: 77, codigo_banco: 77, data_inicial: '2025-01-01', data_final: '2025-12-31' })],
		extras: [
			[/SELECT FILIAL FROM empresas WHERE FILIAL = :filial/, (t, r) => [{ FILIAL: r.filial }]],
			[/FROM inventarios WHERE FILIAL = :filial ORDER BY DATA_FINAL DESC, ID DESC FOR UPDATE/, inventarios],
			[/^INSERT INTO inventarios/, [77, 1]],
			[/FROM demo_publico\.regras_cfop/, [{ cfop: '102', ent_sai: 'E' }, { cfop: '102', ent_sai: 'S' }]],
			[/SUM\(IF\(T\.ENT_SAI = 'E', M\.QUANTIDADE, -M\.QUANTIDADE\)\) quantidade/, [{ produto: 101, quantidade: 10 }, { produto: 102, quantidade: 0 }, { produto: 103, quantidade: -2 }]],
			[/SELECT P\.CODIGO produto, 0 qtde_ant, 0 custo_ant/, [{ produto: 101 }, { produto: 102 }, { produto: 103 }]],
			[/^SELECT N\.CODIGO nota/, [
				compra({ produto: 101, nota: 500, chave: 500, quantidade: 10, valor_unitario: 12.5 }),
				venda({ produto: 103, quantidade: 2 }),
			]],
			[/FROM fatur_refer FR/, []],
		],
	});

	test('itens só com quantidade diferente de zero, custo × multiplicador, X → A na mesma transação', async () => {
		responder(regrasGeracao());
		const res = resposta();
		await controller.create(req({ body: { filial: 1, data_final: '2025-12-31', data_inicial: '2025-01-01', tipos: [1, 7, 8], tipo_custo: 'M', multiplicador: '2' } }), res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toMatchObject({ id: 77, codigo: 77 });
		const g = gravacoes();
		expect(g.map((x) => x.sql.split(' (')[0].split(' SET')[0])).toEqual([
			'INSERT INTO inventarios', 'INSERT INTO mvto_custo_inventario', 'INSERT INTO itens_inventario', 'UPDATE inventarios',
		]);
		expect(g[3].sql).toBe("UPDATE inventarios SET SITUACAO = 'A', CODIGO = :id WHERE ID = :id");
		expect(g[0].sql).toContain("VALUES (0, :filial, :data_cadastro, :data_inicial, :data_final, 'X', :tipo_custo)");
		expect(g[0].replacements).toMatchObject({ filial: 1, data_inicial: '2025-01-01', data_final: '2025-12-31', tipo_custo: 'M' });
		// 101: 10 × custo 12,50 × 2; 102 (zero) fica de fora; 103 (−2, sem compra) com custo 0
		expect(g[2].replacements).toEqual([1, 77, 101, 10, 25, 25, 1, 77, 103, -2, 0, 0]);
		// Custo fiscal de cada movimento percorrido (antes do multiplicador)
		expect(g[1].replacements).toEqual([1, 101, 500, 1, 12.5, 'M', 1, 103, 600, 1, 0, 'M']);
		expect(g[1].sql).toContain('ON DUPLICATE KEY UPDATE CUSTO_FISCAL = VALUES(CUSTO_FISCAL)');
		expect(g[3].replacements).toEqual({ id: 77 });
		expect(g.every((x) => x.transaction && x.transaction.id === 'tx')).toBe(true);
		// CFOP do inventário e a mesma regra de notas do desktop
		const soma = mockEstado.executados.find((e) => /SUM\(IF\(T\.ENT_SAI/.test(e.sql));
		expect(soma.sql).toContain("M.TIPO IN ('F', 'I')");
		expect(soma.sql).toContain("S.GERAR = 'S'");
		expect(soma.replacements).toMatchObject({ cfops_e: ['102'], cfops_s: ['102'], tipos: [1, 7, 8] });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'inventarios', entidade: 'Inventário', registroId: 77, acao: 'I',
			depois: expect.objectContaining({ tipos: 'Matéria-prima, Produto acabado, Produto para revenda', multiplicador: '2' }),
		}));
	});

	test('inventário aberto na empresa: 409 e nada gravado', async () => {
		responder(regrasGeracao([{ id: 6, codigo: 6, situacao: 'A', data_final: '2025-06-30' }]));
		const res = resposta();
		await controller.create(req({ body: { filial: 1, data_final: '2025-12-31', tipos: [1] } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toContain('O inventário código 6, desta empresa, está aberto');
		expect(gravacoes()).toEqual([]);
	});

	test('sem anterior e sem data inicial: 422', async () => {
		responder(regrasGeracao());
		const res = resposta();
		await controller.create(req({ body: { filial: 1, data_final: '2025-12-31', tipos: [1] } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('informe a data inicial');
	});

	test('sem a permissão 096.02: 403 com o caminho', async () => {
		mockEstado.permissoes.delete('096.02');
		responder([]);
		const res = resposta();
		await controller.create(req({ body: {} }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('096.02');
		expect(res.corpo.message).toContain('Aba Contábil e Escrita &gt; Escrita Fiscal &gt; 096 - Inventários &gt; Marcar Novo (096.02)');
	});
});

/* ------------------------------------------------------------------ itens */

describe('itens do inventário', () => {
	const regrasItem = ({ inventario = invBanco(), produto = { codigo: 101, descricao: 'Parafuso', ult_custo: 3, indexado: 'N', fracionavel: 'S' }, atual = null, indice = 0 } = {}) => regrasBase({
		inventarios: [inventario], indice,
		extras: [
			[/FROM demo_publico\.cad_prod p WHERE p\.CODIGO = :produto/, () => (produto ? [produto] : [])],
			[/FROM itens_inventario WHERE FILIAL = :filial AND INVENTARIO = :numero AND PRODUTO = :produto FOR UPDATE/, () => (atual ? [atual] : [])],
		],
	});

	test('quantidade zero, produto inexistente e unidade não fracionável: 422', async () => {
		responder(regrasItem({ produto: null }));
		await expect(servico.gravarItem(req(), 7, 999, { quantidade: '0', custo: '1' })).rejects.toMatchObject({
			tipo: 'invalido',
			detalhes: { erros: ['Informe uma quantidade maior que zero (para tirar o produto do inventário, use Remover).', 'O produto 999 não existe no cadastro.'] },
		});
		responder(regrasItem({ produto: { codigo: 101, descricao: 'Parafuso', ult_custo: 3, indexado: 'N', fracionavel: 'N' } }));
		await expect(servico.gravarItem(req(), 7, 101, { quantidade: '2,5', custo: '1' })).rejects.toMatchObject({
			detalhes: { erros: ['A unidade do produto 101 não é fracionável: informe a quantidade sem casas decimais.'] },
		});
		expect(gravacoes()).toEqual([]);
	});

	test('inclusão do produto indexado: custo × índice e custo médio = último custo × índice', async () => {
		responder(regrasItem({ produto: { codigo: 101, descricao: 'Parafuso', ult_custo: 3, indexado: 'S', fracionavel: 'S' }, indice: 5 }));
		const res = resposta();
		await controller.gravarItem(req({ params: { id: '7', produto: '101' }, body: { quantidade: '1.234,5', custo: '10' } }), res);
		expect(res.statusCode).toBe(201);
		const [ins] = gravacoes();
		expect(ins.sql).toContain('INSERT INTO itens_inventario');
		expect(ins.replacements).toMatchObject({ filial: 1, numero: 7, produto: 101, quantidade: 1234.5, custo_medio: 15, custo: 50 });
		expect(res.corpo.item).toMatchObject({ custo: 10, custo_digit: 50, total: 61725 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			acao: 'A', rotulos: expect.objectContaining({ produto_101: 'Produto 101 - Parafuso' }),
			depois: { produto_101: 'quantidade 1.234,5; custo 50,00' },
		}));
	});

	test('alteração com índice 0: grava o custo sem correção e mantém o custo médio', async () => {
		responder(regrasItem({ produto: { codigo: 101, descricao: 'Parafuso', ult_custo: 3, indexado: 'S', fracionavel: 'S' }, atual: { quantidade: 5, custo_digit: 9, custo_medio: 8 } }));
		const r = await servico.gravarItem(req(), 7, 101, { quantidade: 6, custo: 10 });
		const [up] = gravacoes();
		expect(up.sql).toContain('UPDATE itens_inventario SET QUANTIDADE = :quantidade, CUSTO_DIGIT = :custo');
		expect(up.replacements).toMatchObject({ quantidade: 6, custo: 10 });
		expect(r.log.antes.produto_101).toBe('quantidade 5; custo 9,00');
	});

	test('inventário encerrado: os itens não mudam (422)', async () => {
		responder(regrasItem({ inventario: invBanco({ situacao: 'E' }) }));
		await expect(servico.gravarItem(req(), 7, 101, { quantidade: 1, custo: 1 })).rejects.toMatchObject({ tipo: 'invalido' });
		await expect(servico.removerItens(req(), 7, '101')).rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('listagem dos itens: custo digitado = gravado ÷ índice no indexado', async () => {
		responder(regrasBase({
			indice: 4,
			extras: [
				[/^SELECT COUNT\(\*\) total, COALESCE\(SUM\(it\.QUANTIDADE \* it\.CUSTO_DIGIT\), 0\) valor_total/, [{ total: 2, valor_total: 260 }]],
				[/^SELECT it\.PRODUTO produto, TRIM\(p\.DESCRICAO\) descricao, TRIM\(p\.REFERENCIA\)/, [
					{ produto: 101, descricao: 'Parafuso', indexado: 'S', fracionavel: 'N', quantidade: 5, custo_digit: 40, custo_medio: 36, existe: 'S' },
					{ produto: 102, descricao: null, indexado: 'N', quantidade: 2, custo_digit: 30, existe: 'N' },
				]],
			],
		}));
		const r = await servico.itens(req(), 7, { estoque: 'positivo', texto: '101', ordem: 'total' });
		expect(r.total).toBe(2);
		expect(r.valor_total).toBe(260);
		expect(r.data[0]).toMatchObject({ produto: 101, indexado: true, fracionavel: false, custo: 10, custo_digit: 40, total: 200 });
		expect(r.data[1]).toMatchObject({ descricao: '(produto excluído do cadastro)', custo: 30, total: 60 });
		const lista = mockEstado.executados.find((e) => /^SELECT it\.PRODUTO produto, TRIM/.test(e.sql));
		expect(lista.sql).toContain('it.QUANTIDADE > 0');
		expect(lista.sql).toContain('ORDER BY (it.QUANTIDADE * it.CUSTO_DIGIT) DESC, it.PRODUTO ASC');
		expect(lista.replacements).toMatchObject({ filial: 1, numero: 7, busca_codigo: 101 });
	});
});

/* ------------------------------------------------------------------ exclusão, encerrar e reabrir */

describe('exclusão', () => {
	test('tudo ou nada: com um encerrado, 409 listando e nada é excluído', async () => {
		responder(regrasBase({ inventarios: [invBanco(), invBanco({ id: 8, numero: 8, situacao: 'E' })] }));
		const res = resposta();
		await controller.delete(req({ params: { ids: '7,8' } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados).toEqual([expect.objectContaining({ id: 8, codigo: 8, usos: ['encerrado'] })]);
		expect(gravacoes()).toEqual([]);
	});

	test('inventário inexistente ou de empresa não liberada: 404', async () => {
		mockEstado.liberadas = [2];
		responder(regrasBase());
		const res = resposta();
		await controller.delete(req({ params: { ids: '7' } }), res);
		expect(res.statusCode).toBe(404);
	});

	test('apaga itens, diferenças do K280 (pela rotina de estoque) e o inventário pelo ID', async () => {
		responder(regrasBase({ inventarios: [invBanco({ id: 9, numero: 9, codigo_banco: 0, situacao: 'X' })] }));
		const res = resposta();
		await controller.delete(req({ params: { ids: '9' } }), res);
		expect(res.statusCode).toBe(200);
		const g = gravacoes();
		expect(g.map((x) => x.sql)).toEqual([
			'DELETE FROM itens_inventario WHERE FILIAL = :filial AND INVENTARIO = :numero',
			"DELETE FROM demo_principal.mvto_produtos WHERE TIPO = 'I' AND CHAVE_MVTO = :codigo",
			'DELETE FROM inventarios WHERE ID = :id',
		]);
		expect(g[0].replacements).toEqual({ filial: 1, numero: 9 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 9 }));
	});

	test('número repetido em outra empresa: as diferenças do K280 ficam (são do outro)', async () => {
		responder(regrasBase({ extras: [[/FROM inventarios WHERE ID <> :id AND CODIGO = :numero/, [{ id: 3, filial: 2 }]]] }));
		await servico.excluir(req(), '7');
		expect(gravacoes().map((x) => x.sql)).toEqual([
			'DELETE FROM itens_inventario WHERE FILIAL = :filial AND INVENTARIO = :numero',
			'DELETE FROM inventarios WHERE ID = :id',
		]);
	});
});

describe('encerrar e reabrir', () => {
	test('encerrar com itens negativos: 409 com a contagem', async () => {
		responder(regrasBase({ extras: [[/QUANTIDADE < 0$/, [{ negativos: 3 }]]] }));
		const res = resposta();
		await controller.encerrar(req({ params: { id: '7' } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo).toMatchObject({ negativos: 3 });
		expect(gravacoes()).toEqual([]);
	});

	test('encerrar o aberto sem negativos', async () => {
		responder(regrasBase({ extras: [[/QUANTIDADE < 0$/, [{ negativos: 0 }]]] }));
		const res = resposta();
		await controller.encerrar(req({ params: { id: '7' } }), res);
		expect(res.statusCode).toBe(200);
		expect(gravacoes()[0]).toMatchObject({ sql: 'UPDATE inventarios SET SITUACAO = :nova WHERE ID = :id', replacements: { nova: 'E', id: 7 } });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ antes: { situacao: 'Aberto' } }));
	});

	test('reabrir: aberto ou com erro (422) e outro aberto na empresa (409)', async () => {
		responder(regrasBase());
		await expect(servico.reabrir(req(), 7)).rejects.toMatchObject({ tipo: 'invalido' });
		responder(regrasBase({ inventarios: [invBanco({ situacao: 'X' })] }));
		await expect(servico.reabrir(req(), 7)).rejects.toMatchObject({ tipo: 'invalido' });
		responder(regrasBase({ inventarios: [invBanco({ situacao: 'E' })], extras: [[/SITUACAO = 'A' AND ID <> :id/, [{ codigo: 12 }]]] }));
		await expect(servico.reabrir(req(), 7)).rejects.toMatchObject({ tipo: 'em_uso', message: expect.stringContaining('O inventário código 12') });
	});

	test('corrigir custos e zerar negativos só no aberto', async () => {
		responder(regrasBase({ inventarios: [invBanco({ situacao: 'E' })] }));
		const res = resposta();
		await controller.corrigirCustos(req({ params: { id: '7' } }), res);
		expect(res.statusCode).toBe(422);
		responder(regrasBase({
			indice: 2,
			extras: [
				[/^SELECT COUNT\(\*\) qtd FROM itens_inventario it JOIN/, [{ qtd: 3 }]],
				[/AND it\.QUANTIDADE < 0 ORDER BY it\.PRODUTO FOR UPDATE/, [{ produto: 103, descricao: 'Arruela', quantidade: -2 }]],
			],
		}));
		const r = await servico.corrigirCustos(req(), 7);
		expect(r.itens).toBe(3);
		const up = gravacoes()[0];
		expect(up.sql).toContain("ROUND(IF(p.INDEXADO = 'S', p.ULT_CUSTO * :indice, p.ULT_CUSTO), 5)");
		expect(up.replacements).toMatchObject({ indice: 2, filial: 1, numero: 7 });
		const z = await servico.zerarNegativos(req(), 7);
		expect(z.itens).toBe(1);
		expect(z.log.depois).toEqual({ produto_103: 'quantidade 0' });
	});
});

/* ------------------------------------------------------------------ diferenças do K280 */

describe('diferenças do bloco K280', () => {
	const encerrado = invBanco({ situacao: 'E' });

	test('só no encerrado e com inventário anterior', async () => {
		responder(regrasBase());
		await expect(servico.diferencasK280(req(), 7)).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('precisa estar encerrado') });
		responder(regrasBase({ inventarios: [encerrado] }));
		await expect(servico.diferencasK280(req(), 7)).rejects.toMatchObject({ message: expect.stringContaining('Não há inventário anterior') });
	});

	test('grava as diferenças (saída e entrada) com a data final do anterior, pela rotina de estoque', async () => {
		responder(regrasBase({
			inventarios: [encerrado],
			extras: [
				[/AND i\.SITUACAO <> 'X' AND i\.DATA_FINAL < :data_final/, [{ id: 4, numero: 4, data_final: '2025-06-30' }]],
				[/^SELECT a\.PRODUTO produto, a\.QUANTIDADE quantidade/, [
					{ produto: 101, quantidade: 10, item_unid: 1, sigla: 'UN', fator_val: 1, fator_qtde: 1 },
					{ produto: 102, quantidade: 5, item_unid: 1, sigla: 'UN', fator_val: 1, fator_qtde: 1 },
					{ produto: 103, quantidade: 3, item_unid: 2, sigla: 'CX', fator_val: 12, fator_qtde: 12 },
				]],
				[/WHERE FILIAL = :filial AND INVENTARIO = :anterior AND PRODUTO IN/, [{ produto: 101, quantidade: 12 }, { produto: 102, quantidade: 5 }]],
			],
		}));
		const res = resposta();
		await controller.diferencasK280(req({ params: { id: '7' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ gravadas: 2, apagadas: 0, anterior: { codigo: 4, data_final: '2025-06-30' } });
		const g = gravacoes();
		expect(g[0]).toMatchObject({ sql: "DELETE FROM demo_principal.mvto_produtos WHERE TIPO = 'I' AND CHAVE_MVTO = :codigo", replacements: { codigo: 7 } });
		expect(g[1].sql).toContain('INSERT INTO demo_principal.mvto_produtos (CHAVE_MVTO, ITEM, TIPO, ENT_SAI, MOV_SALDO, PRODUTO');
		const v = g[1].replacements;
		expect(v).toHaveLength(34);
		expect(v.slice(0, 13)).toEqual([7, 1, 'I', 'S', 'N', 101, 0, 'UN', 1, 1, 1, 2, '2025-06-30']);
		expect(v.slice(17, 30)).toEqual([7, 2, 'I', 'E', 'N', 103, 0, 'CX', 2, 12, 12, 3, '2025-06-30']);
		expect([v[14], v[15], v[16]]).toEqual([0, 0, 1]);
		// Só produtos de matéria-prima, acabado e revenda com a unidade padrão de entrada
		const atuais = mockEstado.executados.find((e) => /^SELECT a\.PRODUTO produto/.test(e.sql));
		expect(atuais.replacements).toMatchObject({ tipos: [1, 7, 8] });
		expect(atuais.sql).toContain("u.PADR_ENT = 'S'");
	});

	test('sem a 096.06: 403', async () => {
		mockEstado.permissoes.delete('096.06');
		responder([]);
		const res = resposta();
		await controller.diferencasK280(req({ params: { id: '7' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('096.06');
	});
});

/* ------------------------------------------------------------------ leitura */

describe('leitura', () => {
	test('empresa não liberada: 404', async () => {
		mockEstado.liberadas = [2];
		responder(regrasBase());
		const res = resposta();
		await controller.read(req({ params: { id: '7' } }), res);
		expect(res.statusCode).toBe(404);
	});

	test('cabeçalho com os totais e o livro com a empresa', async () => {
		responder(regrasBase({
			extras: [
				[/FROM empresas e WHERE FILIAL = :filial/, [{ filial: 1, razao_social: 'Empresa Demo Ltda', nome: 'Empresa Demo', cnpj: '11.222.333/0001-81', ie: '123', endereco: 'Rua A', numero: '10', bairro: 'Centro', cidade: 'Maringá', uf: 'PR', qtde: 3, unit: null }]],
				[/^SELECT it\.PRODUTO produto, TRIM\(p\.DESCRICAO\) descricao, TRIM\(cf\.NCM\) ncm/, [{ produto: 101, descricao: 'Parafuso', quantidade: 4, custo: 2.5, grupo: 1 }]],
			],
		}));
		const r = await servico.ler(req(), 7);
		expect(r).toMatchObject({ id: 7, codigo: 7, itens: 3, zerados: 1, diferencas_k280: 0, bloqueio: null });
		const l = await servico.livro(req(), 7, { estoque: 'positivo', separar_grupo: 'S', ordem: 'codigo' });
		expect(l.empresa).toMatchObject({ cidade_uf: 'Maringá/PR', endereco_completo: 'Rua A, 10 - Centro', ie: '123', casas_qtde: 3, casas_unit: 2 });
		expect(l.itens[0]).toMatchObject({ produto: 101, total: 10 });
		expect(l.total).toBe(10);
		const sql = mockEstado.executados.find((e) => /TRIM\(cf\.NCM\) ncm/.test(e.sql)).sql;
		expect(sql).toContain('it.QUANTIDADE > 0');
		expect(sql).toContain('ORDER BY p.GRUPO, p.SUBGRUPO, it.PRODUTO');
	});
});
