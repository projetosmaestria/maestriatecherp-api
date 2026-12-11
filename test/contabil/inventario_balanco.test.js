/*
 * Testes do inventário a partir de balanços encerrados (services/contabil/inventario_balanco.js e as rotas
 * /contabil_inventario/balancos de controllers/contabil/inventario.js), sem banco:
 *   - regras puras: quantidade que valeu no encerramento (recontagem quando há) × fator da unidade do setor, soma dos
 *     balanços e custo médio ponderado; retroativo desfaz entradas e saídas;
 *   - validação com a lista completa (balanço aberto, de outra empresa, dois do mesmo setor, data depois do
 *     encerramento, custo e multiplicador); empresa não liberada (404);
 *   - geração: itens só com quantidade ≠ 0, custo do balanço × multiplicador, X → A na mesma transação; retroativo com
 *     as notas do setor do balanço; custo fiscal pela rotina da geração; bloqueios (409);
 *   - controller: 096.02 e 088.01 (403 com o caminho) e auditoria com a origem.
 * Rodar: npx jest test/contabil/inventario_balanco
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = { executados: [], liberadas: null, permissoes: new Set(['096.01', '096.02', '088.01']) };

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
const servico = require('../../services/contabil/inventario_balanco');
const controller = require('../../controllers/contabil/inventario');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();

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

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}
const req = (dados = {}) => ({ userId: 1, query: {}, params: {}, body: {}, ...dados });

// Balanços como lerBalancos devolve
const bal = (dados = {}) => ({ codigo: 12, situacao: 'E', setor: 3, setor_nome: 'Depósito', filial: 1, data_encerramento: '2026-11-30', contados: 2, ...dados });

const regras = ({ balancos = [bal()], itens = {}, inventarios = [], unidades = [], movimentos = [], repetidos = [], extras = [] } = {}) => [
	...extras,
	[/GROUP BY SETOR, PRODUTO HAVING COUNT\(DISTINCT BALANCO\) > 1/, repetidos],
	[/FROM balancos b LEFT JOIN setores s ON s\.CODIGO = b\.SETOR WHERE b\.CODIGO IN \(:codigos\)/, (t, r) => balancos.filter((b) => r.codigos.includes(b.codigo))],
	[/FROM inventarios WHERE FILIAL = :filial ORDER BY DATA_FINAL DESC, ID DESC/, inventarios],
	[/FROM itens_balanco WHERE BALANCO = :balanco/, (t, r) => itens[r.balanco] || []],
	[/FROM `demo_principal`\.prod_setor ps/, unidades],
	[/FROM `demo_publico`\.unid_prod WHERE PRODUTO IN/, []],
	[/FROM demo_publico\.regras_cfop/, [{ cfop: '102', ent_sai: 'E' }, { cfop: '102', ent_sai: 'S' }]],
	[/^SELECT M\.PRODUTO produto, SUM\(IF\(T\.ENT_SAI = 'E', 1, -1\)/, (t, r) => movimentos.filter((m) => m.setor === r.setor && r.produtos.includes(m.produto)).map(({ produto, saldo }) => ({ produto, saldo }))],
	[/^INSERT INTO inventarios/, [90, 1]],
	[/FROM inventarios i LEFT JOIN empresas e ON e\.FILIAL = i\.FILIAL WHERE i\.ID = :id/, [{
		id: 90, codigo_banco: 90, numero: 90, filial: 1, empresa: 'Empresa Demo', data_cadastro: '2026-12-10', data_inicial: '2026-01-01',
		data_final: '2026-11-30', situacao: 'A', tipo_custo: 'M', itens: 2, valor_total: 100, negativos: 0,
	}]],
];

beforeEach(() => {
	jest.clearAllMocks();
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['096.01', '096.02', '088.01']);
});

describe('regras puras', () => {
	test('quantidade que valeu (recontagem quando há) × fator do setor, soma por produto e custo médio ponderado', () => {
		const r = servico.somarBalancos([
			{ produto: 101, digit: 5, redigit: 0, custo: 10, fator: 1 },
			{ produto: 101, digit: 9, redigit: 2, custo: 16, fator: 12 }, // recontagem 2 caixas de 12 = 24
			{ produto: 102, digit: 3, redigit: 0, custo: 7, fator: 1 },
		]);
		expect(r.get(101).quantidade).toBe(29);
		expect(r.get(101).custo).toBeCloseTo((5 * 10 + 24 * 16) / 29, 6);
		expect(r.get(102)).toEqual({ quantidade: 3, custo: 7 });
	});

	test('retroativo: entrada depois da data final subtrai, saída soma; produto não contado com nota entra', () => {
		const base = new Map([[101, { quantidade: 10, custo: 5 }], [103, { quantidade: 0, custo: 7 }]]);
		const r = servico.desfazerMovimentos(base, new Map([[101, 4], [103, -2]]));
		expect(r.get(101)).toEqual({ quantidade: 6, custo: 5 });
		expect(r.get(103)).toEqual({ quantidade: 2, custo: 7 });
		expect(base.get(101).quantidade).toBe(10);
	});

	test('códigos dos balanços: lista ou texto, sem repetição', () => {
		expect(servico.lerCodigos('12, 13,12,x')).toEqual([12, 13]);
		expect(servico.lerCodigos([4, '5'])).toEqual([4, 5]);
	});
});

describe('validação', () => {
	test('lista completa: aberto, outra empresa, produto em dois balanços do setor, data depois do encerramento, custo e multiplicador', async () => {
		responder(regras({
			balancos: [
				bal({ codigo: 12 }), bal({ codigo: 13, situacao: 'A', data_encerramento: null }),
				bal({ codigo: 14, setor: 4, filial: 2 }), bal({ codigo: 15, data_encerramento: '2026-11-20' }),
			],
			repetidos: [{ setor: 3, setor_nome: 'Depósito', produto: 101, descricao: 'Cimento CP II 50 kg', balancos: '12, 15' }],
		}));
		await expect(servico.validar(req(), { balancos: [12, 13, 14, 15, 99], data_final: '2026-11-25', tipo_custo: 'Z', multiplicador: '0' }))
			.rejects.toMatchObject({
				tipo: 'invalido',
				detalhes: {
					erros: [
						'Balanço(s) 99 não encontrado(s).',
						'Só balanço encerrado gera inventário: 13 não está(ão) encerrado(s).',
						'Os balanços são de empresas diferentes (1, 2): o inventário é de uma empresa só.',
						'Há produto em mais de um balanço do mesmo setor (Depósito), que contaria duas vezes: 101 - Cimento CP II 50 kg (balanços 12, 15). Escolha só um desses balanços.',
						'A data final não pode ser posterior ao encerramento do balanço (20/11/2026).',
						'Escolha o custo: custo do balanço, custo médio fiscal ou último custo fiscal.',
						'Informe um multiplicador maior que zero.',
					],
				},
			});
	});

	test('sem balanço: 422', async () => {
		responder(regras());
		await expect(servico.validar(req(), { data_final: '2026-11-30' })).rejects.toMatchObject({ detalhes: { erros: ['Escolha ao menos um balanço encerrado.'] } });
	});

	test('empresa do balanço não liberada: 404 e nada gravado', async () => {
		mockEstado.liberadas = [2];
		responder(regras());
		const res = resposta();
		await controller.criarDeBalancos(req({ body: { balancos: [12], data_final: '2026-11-30' } }), res);
		expect(res.statusCode).toBe(404);
		expect(gravacoes()).toEqual([]);
	});
});

describe('geração', () => {
	const itensPadrao = {
		12: [{ produto: 101, digit: 5, redigit: 8, custo: 10 }, { produto: 102, digit: 0, redigit: 0, custo: 3 }, { produto: 105, digit: 0, redigit: 0, custo: 4 }],
		13: [{ produto: 101, digit: 2, redigit: 0, custo: 16 }, { produto: 104, digit: 1, redigit: 0, custo: 6 }],
	};
	const doisSetores = [bal({ codigo: 12, setor: 3 }), bal({ codigo: 13, setor: 5, setor_nome: 'Loja' })];
	const anterior = [{ id: 77, codigo: 77, situacao: 'E', data_final: '2025-12-31' }];

	test('soma dos setores, só quantidade ≠ 0, custo do balanço × multiplicador, X → A na mesma transação e auditoria', async () => {
		responder(regras({ balancos: doisSetores, itens: itensPadrao, inventarios: anterior, unidades: [{ produto: 104, id: 9, sigla: 'CX', item: 2, fator: 6, fator_val: 6, fracionavel: 'N' }] }));
		const res = resposta();
		await controller.criarDeBalancos(req({ body: { balancos: '12,13', data_final: '2026-11-30', multiplicador: '1,5' } }), res);
		expect(res.statusCode).toBe(201);
		const g = gravacoes();
		expect(g.map((x) => x.sql.split(' (')[0].split(' SET')[0])).toEqual(['INSERT INTO inventarios', 'INSERT INTO itens_inventario', 'UPDATE inventarios']);
		expect(g[0].replacements).toMatchObject({ filial: 1, data_inicial: '2026-01-01', data_final: '2026-11-30', tipo_custo: 'M' });
		// 101: 8 (recontagem) + 2 = 10, custo (8×10 + 2×16)/10 = 11,2 × 1,5; 102 (zero) fora; 104: 1 caixa de 6, custo 6 × 1,5
		expect(g[1].replacements).toEqual([1, 90, 101, 10, 16.8, 16.8, 1, 90, 104, 6, 9, 9]);
		expect(g.every((x) => x.transaction && x.transaction.id === 'tx')).toBe(true);
		// Mesmo setor em dois balanços: conferido se há produto repetido
		expect(mockEstado.executados.some((e) => /HAVING COUNT\(DISTINCT BALANCO\) > 1/.test(e.sql))).toBe(true);
		// Sem retroativo: nenhuma nota consultada
		expect(mockEstado.executados.some((e) => /SUM\(IF\(T\.ENT_SAI = 'E', 1, -1\)/.test(e.sql))).toBe(false);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'inventarios', registroId: 90, acao: 'I',
			depois: expect.objectContaining({ origem: 'Balanço(s) 12, 13', custos: 'Custo do balanço', multiplicador: '1,5' }),
			rotulos: expect.objectContaining({ origem: 'Origem' }),
		}));
	});

	test('retroativo: desfaz as notas do setor de cada balanço entre a data final e o encerramento', async () => {
		responder(regras({
			balancos: doisSetores, itens: itensPadrao, inventarios: anterior,
			movimentos: [{ setor: 3, produto: 101, saldo: 4 }, { setor: 3, produto: 105, saldo: -3 }, { setor: 9, produto: 104, saldo: 50 }],
		}));
		const res = resposta();
		await controller.criarDeBalancos(req({ body: { balancos: [12, 13], data_final: '2026-11-15' } }), res);
		expect(res.statusCode).toBe(201);
		const notas = mockEstado.executados.filter((e) => /SUM\(IF\(T\.ENT_SAI = 'E', 1, -1\)/.test(e.sql));
		expect(notas.map((e) => e.replacements.setor)).toEqual([3, 5]);
		expect(notas.map((e) => e.replacements.produtos)).toEqual([[101, 102, 105], [101, 104]]);
		expect(notas[0].replacements).toMatchObject({ filial: 1, de: '2026-11-15', ate: '2026-11-30' });
		expect(notas[0].sql).toContain("T.TIPO <> 'I' AND M.TIPO = 'F' AND M.CANCELADA = 'N'");
		expect(notas[0].sql).toContain('N.DATA_SAIDA_ENTRADA > :de AND N.DATA_SAIDA_ENTRADA <= :ate');
		// mvto_produtos.QUANTIDADE já está na unidade base: não multiplica de novo pelo fator da nota
		expect(notas[0].sql).toContain("SUM(IF(T.ENT_SAI = 'E', 1, -1) * M.QUANTIDADE) saldo");
		expect(notas[0].sql).not.toMatch(/FATOR_QTDE/);
		const itens = gravacoes().find((x) => /^INSERT INTO itens_inventario/.test(x.sql)).replacements;
		// 101: 10 − 4 = 6 (custo 11,2); 104: 1 (o movimento é de outro setor); 105: não contado, saída de 3 depois da data (custo do balanço 4)
		expect(itens).toEqual([1, 90, 101, 6, 11.2, 11.2, 1, 90, 104, 1, 6, 6, 1, 90, 105, 3, 4, 4]);
		expect(auditoria.registrar.mock.calls[0][1].depois.origem).toBe('Balanço(s) 12, 13 (retroativo à data final)');
	});

	test('custo médio fiscal: pela rotina da geração, do inventário anterior até a data final', async () => {
		responder(regras({
			itens: { 12: [{ produto: 101, digit: 4, redigit: 0, custo: 10 }] }, inventarios: anterior,
			extras: [
				[/SELECT PRODUTO produto, QUANTIDADE qtde_ant, CUSTO_DIGIT custo_ant FROM itens_inventario/, [{ produto: 101, qtde_ant: 2, custo_ant: 8 }]],
				[/^SELECT N\.CODIGO nota/, []],
			],
		}));
		const res = resposta();
		await controller.criarDeBalancos(req({ body: { balancos: [12], data_final: '2026-11-30', tipo_custo: 'M' } }), res);
		expect(res.statusCode).toBe(201);
		const custo = mockEstado.executados.find((e) => /^SELECT N\.CODIGO nota/.test(e.sql));
		expect(custo.replacements).toMatchObject({ filial: 1, inicio: '2026-01-01', fim: '2026-11-30', produtos: [101] });
		const itens = gravacoes().find((x) => /^INSERT INTO itens_inventario/.test(x.sql)).replacements;
		// Sem compra no período: fica o custo digitado do inventário anterior
		expect(itens).toEqual([1, 90, 101, 4, 8, 8]);
	});

	test('inventário aberto na empresa: 409 e nada gravado', async () => {
		responder(regras({ itens: itensPadrao, inventarios: [{ id: 80, codigo: 80, situacao: 'A', data_final: '2026-06-30' }] }));
		const res = resposta();
		await controller.criarDeBalancos(req({ body: { balancos: [12], data_final: '2026-11-30' } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toContain('está aberto');
		expect(gravacoes()).toEqual([]);
	});

	test('balanço sem produto contado: 422', async () => {
		responder(regras({ itens: { 12: [] }, inventarios: anterior }));
		const res = resposta();
		await controller.criarDeBalancos(req({ body: { balancos: [12], data_final: '2026-11-30' } }), res);
		expect(res.statusCode).toBe(422);
		expect(gravacoes()).toEqual([]);
	});
});

describe('permissões e preparação', () => {
	test('sem 096.02: 403 com o caminho de Inventários', async () => {
		mockEstado.permissoes = new Set(['088.01']);
		responder(regras());
		const res = resposta();
		await controller.criarDeBalancos(req({ body: { balancos: [12], data_final: '2026-11-30' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '096.02' });
		expect(res.corpo.message).toContain('096 - Inventários');
	});

	test('sem 088.01: 403 com o caminho de Balanços (gerar e listar)', async () => {
		mockEstado.permissoes = new Set(['096.02']);
		responder(regras());
		for (const [acao, dados] of [['criarDeBalancos', { body: { balancos: [12] } }], ['listarBalancos', { query: { filial: 1 } }]]) {
			const res = resposta();
			await controller[acao](req(dados), res);
			expect(res.statusCode).toBe(403);
			expect(res.corpo).toMatchObject({ permissao: '088.01' });
			expect(res.corpo.message).toContain('088 - Balanços');
		}
	});

	test('preparar: data sugerida = encerramento mais antigo, retroativo e bloqueios da geração', async () => {
		responder(regras({
			balancos: [bal({ codigo: 12, data_encerramento: '2026-11-30' }), bal({ codigo: 13, setor: 5, data_encerramento: '2026-11-20' })],
			inventarios: [{ id: 77, codigo: 77, situacao: 'E', data_final: '2025-12-31' }],
			extras: [[/SELECT TRIM\(NOME_REDUZ\) nome FROM empresas/, [{ nome: 'Empresa Demo' }]]],
		}));
		const r = await servico.preparar(req(), { balancos: '12,13' });
		expect(r).toMatchObject({ filial: 1, empresa: 'Empresa Demo', data_sugerida: '2026-11-20', data_maxima: '2026-11-20', retroativo: true, data_inicial: '2026-01-01', bloqueios: [] });
		const r2 = await servico.preparar(req(), { balancos: '12' });
		expect(r2).toMatchObject({ data_sugerida: '2026-11-30', retroativo: false });
	});
});
