/*
 * Solicitações pelo aplicativo (requisição e transferência entre setores criadas em aberto) e a lista "Minhas
 * solicitações" (GET /requisicoes/minhas, os dois tipos), sem banco:
 *   - transferência pelo app (canal APP ou header x-origem): data de hoje, sem pedido, sem lotes (a exigência fica no
 *     efetuar, com 422 claro), saldo só como aviso (sem 403/409), OP com a mesma regra da web; a web continua exigindo
 *     lotes e conferindo o saldo;
 *   - requisição pelo app: unidade padrão (fator 1), requerente trocado, origem APP na auditoria;
 *   - minhas: os dois tipos com o campo tipo, filtro por tipo, visibilidade de cada tipo e 053.01 ou 053.02.
 * Rodar: npx jest test/estoque/solicitacoes_app
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/movimento', () => ({ movimentarVarios: jest.fn(), reservarLotesMovint: jest.fn(async () => ({ lotes: [], avisos: [] })) }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true) }));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({
	estoqueReal: {
		lerFormula: jest.fn(async () => ({ componentes: [{ chave: 'transferencia_saida', sinal: -1, ativo: true }] })),
		calcularPosicao: jest.fn(async () => new Map()),
	},
}));

const estoque = require('../../services/estoque/movimento');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { estoqueReal } = require('../../controllers/compra/movimentacao_estoque');
const transf = require('../../controllers/compra/transferencia_setores');
const requisicoes = require('../../controllers/compra/requisicoes');

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

const UNIDADES = [
	{ CODIGO: 10, PRODUTO: 50, ITEM: 1, SIGLA: 'UN', DESCRICAO: 'Unidade', FATOR_QTDE: 1, FATOR_VAL: 1, PADR_ENT: 'N', PADR_SAI: 'S', FRACIONAVEL: 'N' },
	{ CODIGO: 11, PRODUTO: 50, ITEM: 2, SIGLA: 'CX', DESCRICAO: 'Caixa', FATOR_QTDE: 12, FATOR_VAL: 12, PADR_ENT: 'S', PADR_SAI: 'N', FRACIONAVEL: 'S' },
	{ CODIGO: 20, PRODUTO: 60, ITEM: 1, SIGLA: 'UN', DESCRICAO: 'Unidade', FATOR_QTDE: 1, FATOR_VAL: 1, PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: 'S' },
];
const PRODUTOS = [
	{ codigo: 50, descricao: 'Parafuso', ativo: 'S', controla_lote: 'N', marca: 1, grupo: 2, custo_medio: 1, indexado: 'N' },
	{ codigo: 60, descricao: 'Tinta', ativo: 'S', controla_lote: 'S', marca: 1, grupo: 2, custo_medio: 10, indexado: 'N' },
];
const SETORES = [{ codigo: 1, nome: 'Loja', filial: 1, ativo: 'S' }, { codigo: 2, nome: 'Depósito', filial: 1, ativo: 'S' }];

function banco(extra = []) {
	const regras = [
		...extra,
		[/FROM `teste_publico`\.cad_prod p WHERE p\.CODIGO IN/, (r) => PRODUTOS.filter((p) => r.lista.includes(p.codigo))],
		[/FROM `teste_publico`\.unid_prod WHERE PRODUTO IN/, (r) => UNIDADES.filter((u) => r.ids.includes(u.PRODUTO))],
		[/INDICE FROM/, [{ INDICE: 0 }]],
		[/FROM `teste_publico`\.cad_vend WHERE CODIGO = :c/, (r) => [{ CODIGO: r.c, NOME: 'Bruno', ATIVO: 'S' }]],
		[/FROM `teste_principal`\.setores s WHERE 1 = 1/, SETORES],
		[/FROM `teste_principal`\.setores WHERE CODIGO IN/, SETORES],
		[/FROM `teste_principal`\.setores WHERE CODIGO = :c/, [{ codigo: 2, nome: 'Obra', filial: 1, ativo: 'S' }]],
		[/DECIMAL_PROD_QTDE/, [{ d: 2 }]],
	];
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ');
		for (const [re, fn] of regras) if (re.test(s)) return typeof fn === 'function' ? fn(opcoes.replacements || {}) : fn;
		return [];
	});
}

/** Transação falsa: guarda os INSERTs do serviço (cabeçalho e itens). */
function transacao() {
	const st = { inserts: [] };
	const query = jest.fn(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ').trim();
		if (/^INSERT/.test(s)) { st.inserts.push({ sql: s, r: opcoes.replacements || {} }); return [88]; }
		return [{}];
	});
	principal.transaction.mockImplementation(async (fn) => fn({ sequelize: { query } }));
	return st;
}

const posicao = (real) => estoqueReal.calcularPosicao.mockImplementation(async () => new Map([[50, { estoque_atual: real, estoque_real: real, componentes: {} }], [60, { estoque_atual: real, estoque_real: real, componentes: {} }]]));

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.condicao.mockImplementation(async () => '');
});

describe('transferência pelo aplicativo', () => {
	const corpo = (extra = {}) => ({
		canal: 'APP', origem: 1, destino: 2, historico: 'Reposição pedida no app', data_mov: '2020-01-01', pedido: 5,
		itens: [{ produto: 50, quantidade: 3 }, { produto: 60, quantidade: 2, lotes: [{ lote_serie_id: 4, quantidade: 2 }] }], ...extra,
	});

	test('cria em aberto com a data de hoje, sem pedido e sem lotes; saldo insuficiente só avisa (com a 053.07 negada)', async () => {
		banco();
		posicao(0);
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.07');
		const st = transacao();
		const req = { userId: 1, headers: {}, body: corpo() };
		const res = resposta();
		await transf.criar(req, res);
		expect(res.statusCode).toBe(201);
		expect(req.origemAuditoria).toBe('APP');
		const cab = st.inserts.find((i) => /INTO `teste_principal`\.movinterno/.test(i.sql));
		const d = new Date();
		const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
		expect(cab.r).toMatchObject({ tipo: 'T', origem: 1, destino: 2, pedido: 0, data: hoje });
		const itens = st.inserts.filter((i) => /INTO `teste_principal`\.prod_movint/.test(i.sql)).map((i) => i.r);
		expect(itens.map((i) => [i.produto, i.unidade, i.quantidade])).toEqual([[50, 'UN', 3], [60, 'UN', 2]]);
		expect(estoque.reservarLotesMovint.mock.calls[0][0].itens).toEqual([]); // sem lotes: escolhidos no SAX Web
		expect(res.corpo.avisos.join(' ')).toMatch(/Estoque insuficiente hoje/);
		expect(res.corpo.avisos.join(' ')).toMatch(/Controla lote\/série .*60 - Tinta/);
		expect(auditoria.registrar.mock.calls[0][1].descricao).toMatch(/pelo aplicativo/);
	});

	test('o header x-origem: APP também marca o aplicativo; o campo origem do corpo continua sendo o setor', async () => {
		banco();
		posicao(100);
		transacao();
		const req = { userId: 1, headers: { 'x-origem': 'APP' }, body: { ...corpo(), canal: undefined } };
		const res = resposta();
		await transf.criar(req, res);
		expect(res.statusCode).toBe(201);
		expect(req.origemAuditoria).toBe('APP');
	});

	test('a OP segue a regra da web: sem a 053.12 é obrigatória', async () => {
		banco();
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.12');
		const res = resposta();
		await transf.criar({ userId: 1, headers: {}, body: corpo() }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/ordem de produção: ela é obrigatória/);
	});

	test('na web continua igual: lote obrigatório ao gravar e saldo insuficiente bloqueado sem a 053.07', async () => {
		banco();
		let res = resposta();
		await transf.criar({ userId: 1, headers: {}, body: { ...corpo({ canal: undefined, pedido: 0 }), itens: [{ produto: 60, quantidade: 2 }] } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/controla lote\/série; escolha os lotes/);
		posicao(0);
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.07');
		res = resposta();
		await transf.criar({ userId: 1, headers: {}, body: { ...corpo({ canal: undefined, pedido: 0 }), itens: [{ produto: 50, quantidade: 3 }] } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('053.07');
	});

	test('efetuar a transferência sem os lotes: 422 dizendo para alterar e escolher os lotes', async () => {
		const problemas = [];
		banco();
		await transf._teste.conferirItens({ userId: 1 }, { itens: [{ produto: 60, quantidade: 2, unidade: 'UN', lotes: [] }], casas: 7, producao: 0, codigo: 7, problemas, contexto: 'efetuar' });
		expect(problemas[0]).toMatch(/altere a transferência e escolha os lotes da quantidade 2 no setor de origem antes de efetuar/);
	});

	test('consultas de apoio do app (setores, OP) aceitam só a 053.02', async () => {
		banco([[/COUNT\(\*\) total/, [{ total: 0 }]]]);
		helper.verificarPermissao.mockImplementation(async (c) => c === '053.02');
		for (const fn of ['setores', 'ops']) {
			const res = resposta();
			await transf[fn]({ userId: 1, query: {} }, res);
			expect(res.statusCode).toBe(200);
		}
		helper.verificarPermissao.mockImplementation(async () => false);
		const res = resposta();
		await transf.ops({ userId: 1, query: {} }, res);
		expect(res.statusCode).toBe(403);
	});
});

describe('requisição pelo aplicativo', () => {
	test('unidade padrão (fator 1), requerente trocado, sem setor da baixa; auditoria com o aplicativo', async () => {
		banco();
		const st = transacao();
		const req = { userId: 1, headers: {}, body: { canal: 'APP', requerente: 3, setor_requisitante: 2, historico: 'Material da obra', itens: [{ produto: 50, quantidade: 4 }] } };
		const res = resposta();
		await requisicoes.criar(req, res);
		expect(res.statusCode).toBe(201);
		expect(req.origemAuditoria).toBe('APP');
		expect(st.inserts.find((i) => /INTO `teste_principal`\.movinterno/.test(i.sql)).r).toMatchObject({ tipo: 'Q', requerente: 3, destino: 2, origem: 0 });
		expect(st.inserts.find((i) => /INTO `teste_principal`\.prod_movint/.test(i.sql)).r).toMatchObject({ produto: 50, unidade: 'UN', quantidade: 4 });
		expect(auditoria.registrar.mock.calls[0][1].descricao).toMatch(/pelo aplicativo/);
	});
});

describe('minhas solicitações (os dois tipos)', () => {
	test('devolve requisições e transferências com o tipo; filtra por tipo; visibilidade de cada tipo', async () => {
		filiais.condicao.mockImplementation(async (req, coluna) => ` AND ${coluna} IN (1)`);
		principal.query.mockImplementation(async (sql) => {
			if (/COUNT\(\*\) total/.test(sql)) return [{ total: 2 }];
			return [
				{ codigo: 11, tipo_mov: 'Q', situacao: 'R', requerente: 8, itens: 1, criada_por_mim: 0, produtos: '50 - Parafuso (4 UN)' },
				{ codigo: 10, tipo_mov: 'T', situacao: 'A', requerente: 3, itens: 2, criada_por_mim: 1, producao: 1001 },
			];
		});
		const res = resposta();
		await requisicoes.minhas({ userId: 8, query: { tipo: 'T', limit: '500' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ total: 2, limit: 100 });
		expect(res.corpo.data.map((d) => [d.codigo, d.tipo, d.situacao_texto, d.sou_requerente, d.criada_por_mim])).toEqual([
			[11, 'requisicao', 'Aguardando entrada de saldo', true, false], [10, 'transferencia', 'Em aberto', false, true],
		]);
		const sql = principal.query.mock.calls[0][0];
		expect(sql).toMatch(/r\.TIPO_MOV = :tipo/);
		expect(principal.query.mock.calls[0][1].replacements).toMatchObject({ tipo: 'T', usuario_logado: 8 });
		expect(sql).toMatch(/\(r\.TIPO_MOV = 'Q' AND sd\.FILIAL IN \(1\) AND \(IFNULL\(r\.ORIGEM, 0\) = 0 OR so\.FILIAL IN \(1\)\)\) OR \(r\.TIPO_MOV = 'T' AND so\.FILIAL IN \(1\) AND sd\.FILIAL IN \(1\)\)/);
	});

	test('sem tipo traz os dois; detalhe de uma que não é do usuário: 404', async () => {
		principal.query.mockImplementation(async (sql) => (/COUNT\(\*\) total/.test(sql) ? [{ total: 0 }] : []));
		let res = resposta();
		await requisicoes.minhas({ userId: 8, query: {} }, res);
		expect(principal.query.mock.calls[0][0]).not.toMatch(/TIPO_MOV = :tipo/);
		res = resposta();
		await requisicoes.minha({ userId: 8, params: { codigo: 10 } }, res);
		expect(res.statusCode).toBe(404);
		expect(principal.query.mock.calls.pop()[0]).toMatch(/REQUERENTE = :usuario_logado OR EXISTS/);
	});
});
