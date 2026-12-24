/*
 * Compras e Estoque > Montagem > Necessidades de montagem, sem banco:
 *   - a conta pura (services/compras/necessidade_montagem.js): não faturado como o desktop, "livre" sem as partes tratadas
 *     item a item, estoque consumido uma vez por produto da previsão mais antiga para a mais nova, já em lote do item,
 *     montando sem pedido, mínimo do setor, opção sem estoque e a sugestão de "Montar";
 *   - o endpoint (controllers/compra/necessidade_montagem.js): 403 com o caminho sem a 335.01, a lista calculada com os
 *     filtros de exibição (que não mudam a conta), a prévia com a composição do pedido (comp_orca).
 * Rodar: npx jest test/compra/necessidade_montagem
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S' }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true) }));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({
	comum: { lerFiltros: jest.fn(async () => ({ setores: [2, 3] })) },
	estoqueReal: { lerFormula: jest.fn(), calcularPosicao: jest.fn() },
}));

const nm = require('../../services/compras/necessidade_montagem');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const movimentacao = require('../../controllers/compra/movimentacao_estoque');
const controller = require('../../controllers/compra/necessidade_montagem');
const filtrosMontagem = require('../../controllers/compra/necessidade_montagem_filtros');
const { avaliador } = require('../../utils/filtro_avancado_memoria');

const FORMULA = {
	componentes: [
		{ chave: 'estoque_geral', sinal: 1, ativo: true },
		{ chave: 'compra', sinal: 1, ativo: true },
		{ chave: 'montagem', sinal: 1, ativo: true },
		{ chave: 'venda', sinal: -1, ativo: true },
		{ chave: 'orcamento', sinal: -1, ativo: false },
	],
};

describe('conta pura', () => {
	test('não faturado: máximo(separada; quantidade − movimentada) × fator', () => {
		expect(nm.naoFaturado({ quantidade: 10, qtde_mov: 4, qtde_separada: 0, fator: 1 })).toBe(6);
		expect(nm.naoFaturado({ quantidade: 10, qtde_mov: 4, qtde_separada: 8, fator: 1 })).toBe(8);
		expect(nm.naoFaturado({ quantidade: 2, qtde_mov: 0, qtde_separada: 0, fator: 12 })).toBe(24);
	});

	test('livre: devolve o pedido de venda e tira a montagem quando a fórmula as tem', () => {
		const r = nm.livre({ estoque_geral: 10, compra: 2, montagem: 3, venda: 7 }, FORMULA);
		expect(r.estoque_real).toBe(8); // 10 + 2 + 3 − 7
		expect(r.livre).toBe(12); // 10 + 2 (a montagem e os pedidos entram item a item)
		const semVenda = nm.livre({ estoque_geral: 10, venda: 7 }, { componentes: [{ chave: 'estoque_geral', sinal: 1, ativo: true }] });
		expect(semVenda).toMatchObject({ estoque_real: 10, livre: 10 });
		const comOrc = nm.livre({ estoque_geral: 5, orcamento: 2 }, { componentes: [{ chave: 'estoque_geral', sinal: 1, ativo: true }, { chave: 'orcamento', sinal: -1, ativo: true }] }, { orcamentos: true });
		expect(comOrc).toMatchObject({ estoque_real: 3, livre: 5 });
	});

	test('estoque consumido uma vez, da previsão mais antiga para a mais nova (sem previsão por último)', () => {
		const r = nm.distribuir([
			{ pedido: 30, sequencia: 1, previsao: null, data_pedido: '2026-11-01', nao_faturado: 4, em_lote: 0 },
			{ pedido: 20, sequencia: 1, previsao: '2026-11-25', data_pedido: '2026-11-02', nao_faturado: 5, em_lote: 0 },
			{ pedido: 10, sequencia: 2, previsao: '2026-11-20', data_pedido: '2026-11-03', nao_faturado: 3, em_lote: 0 },
		], { livre: 6, montando_livre: 0, minimo: 0 });
		expect(r.itens.map((i) => [i.pedido, i.disponivel, i.necessidade])).toEqual([[10, 6, 0], [20, 3, 2], [30, 0, 4]]);
		expect(r.saldo_final).toBe(-6);
	});

	test('já em lote do item, montando sem pedido e mínimo', () => {
		const r = nm.distribuir([{ pedido: 1, sequencia: 1, previsao: '2026-11-20', nao_faturado: 10, em_lote: 4 }], { livre: 1, montando_livre: 2, minimo: 2 });
		expect(r.itens[0]).toMatchObject({ falta: 6, disponivel: 1, necessidade: 5 });
		const semEstoque = nm.distribuir([{ pedido: 1, sequencia: 1, nao_faturado: 10, em_lote: 4 }], { livre: 100 }, { considerar: false });
		expect(semEstoque.itens[0]).toMatchObject({ falta: 6, disponivel: null, necessidade: 6 });
	});

	test('calcular: lote do item conta só para ele; lote de outro pedido entra como montando livre; setor a setor', () => {
		const itens = [
			{ pedido: 100, sequencia: 1, produto: 7, setor: 2, previsao: '2026-11-20', nao_faturado: 5 },
			{ pedido: 101, sequencia: 1, produto: 7, setor: 2, previsao: '2026-11-21', nao_faturado: 5 },
			{ pedido: 102, sequencia: 1, produto: 7, setor: 3, previsao: '2026-11-19', nao_faturado: 2 },
		];
		const lotes = [
			{ produto: 7, setor: 2, pedido: 100, sequencia: 1, resto: 2 },
			{ produto: 7, setor: 2, pedido: 0, sequencia: 0, resto: 1 },
			{ produto: 7, setor: 2, pedido: 999, sequencia: 1, resto: 1 }, // pedido que não está na conta: montando livre
		];
		const pos = { 2: { estoque_geral: 3, montagem: 4, venda: 10 }, 3: { estoque_geral: 10, venda: 2 } };
		const r = nm.calcular({ itens, lotes, posicao: (s) => pos[s], formula: FORMULA, minimos: (s) => ({ produto: 1, setor: s === 3 ? 5 : 0 }) });
		// setor 2: livre = 3 (estoque) ; montando 4 (2 do pedido 100 + 2 livres); mínimo 1 → saldo 3 + 2 − 1 = 4
		expect(r.get('100:1')).toMatchObject({ em_lote: 2, falta: 3, estoque_real: -3, livre: 3, montando: 4, montando_livre: 2, minimo: 1, disponivel: 4, necessidade: 0 });
		expect(r.get('101:1')).toMatchObject({ em_lote: 0, falta: 5, disponivel: 1, necessidade: 4 });
		// setor 3: livre 10, mínimo do setor 5 → saldo 5
		expect(r.get('102:1')).toMatchObject({ minimo: 5, minimo_origem: 'setor', disponivel: 5, necessidade: 0 });
	});

	test('sugerir montar: para cima nas casas; inteira quando não fracionável', () => {
		expect(nm.sugerirMontar(2.0001, { casas: 2 })).toBe(2.01);
		expect(nm.sugerirMontar(2.2, { casas: 3, fracionavel: false })).toBe(3);
		expect(nm.sugerirMontar(0)).toBe(0);
		expect(nm.sugerirMontar(4, { casas: 0 })).toBe(4);
	});
});

/* ------------------------------------------------------------------ endpoint */

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

const ITENS = [
	{ pedido: 500, sequencia: 1, produto: 147, complemento: '', nao_faturado: 4, setor: 2, filial: 1, cliente: 9, vendedor: 3, situacao: 'AI', destacar: 'N', id_interna: null, transportadora: 0, previsao: '2026-11-20', data_pedido: '2026-11-10', data_cadastro: '2026-11-10', descricao: 'Quadro montado', referencia: '', tipo_produto: 7, estoque_min: 0, controla_lote: 'N', cliente_nome: 'Cliente A', cliente_razao: 'Cliente A Ltda', vendedor_nome: 'Ana', transportadora_nome: null, pronta_entrega: 'N', cidade: 'Itajaí', uf: 'SC', grupo: 6, grupo_nome: 'Elétrica', subgrupo: 2, marca: 0 },
	{ pedido: 501, sequencia: 2, produto: 147, complemento: 'azul', nao_faturado: 3, setor: 2, filial: 1, cliente: 10, vendedor: 3, situacao: 'FP', destacar: 'S', id_interna: 'X-1', transportadora: 0, previsao: '2026-11-22', data_pedido: '2026-11-11', data_cadastro: '2026-11-11', descricao: 'Quadro montado', referencia: '', tipo_produto: 7, estoque_min: 0, controla_lote: 'N', cliente_nome: 'Cliente B', cliente_razao: 'Cliente B SA', vendedor_nome: 'Ana', transportadora_nome: null, pronta_entrega: 'S', cidade: 'Lages', uf: 'SC', grupo: 6, grupo_nome: 'Elétrica', subgrupo: 3, marca: 0 },
];

function banco({ comp = [], engenharia = true } = {}) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ').trim();
		const r = opcoes.replacements || {};
		if (/FROM `teste_principal`\.setores s LEFT JOIN `teste_principal`\.empresas e/.test(s)) return [{ codigo: 2, nome: 'Montagem', filial: 1, ativo: 'S', est_atual: 'X', empresa: 'Matriz' }, { codigo: 3, nome: 'Depósito', filial: 1, ativo: 'S', est_atual: '', empresa: 'Matriz' }];
		if (/FROM `teste_principal`\.cad_orca O JOIN `teste_principal`\.pro_orca PO/.test(s)) return ITENS.filter((i) => r.setores.includes(i.setor) || (/O\.SETOR = 0/.test(s) && i.setor === 0));
		if (/FROM `teste_principal`\.pro_lote PL JOIN `teste_principal`\.cad_lote L ON L\.CODIGO = PL\.LOTE WHERE L\.SITUACAO = 'A' AND PL\.PRODUTO IN/.test(s)) return [{ lote: 1, item: 1, produto: 147, setor: 2, pedido: 500, sequencia: 1, resto: 1 }];
		if (/PL\.CRIAR_MONTAGEM = 'S'/.test(s)) return [{ lote: 40, pedido: 501, produto: 147, quantidade: 3 }];
		if (/FROM `teste_principal`\.prod_setor/.test(s)) return [];
		if (/FROM `teste_publico`\.cad_prod p WHERE p\.CODIGO IN \(:lista\)/.test(s)) return r.lista.map((c) => ({ codigo: c, descricao: c === 147 ? 'Quadro montado' : `Componente ${c}`, referencia: '', ativo: 'S', controla_lote: 'N', custo_medio: 0, unidade: 'UN', fracionavel: 'S' }));
		if (/FROM `teste_principal`\.empresas WHERE FILIAL = :filial/.test(s)) return [{ casas: 2, separar: 'N' }];
		if (/SELECT po\.ORCAMENTO pedido, po\.SEQUENCIA sequencia, po\.PRODUTO produto FROM `teste_principal`\.pro_orca po/.test(s)) return [{ pedido: 500, sequencia: 1, produto: 147 }];
		if (/^SELECT DISTINCT PRODUTO produto FROM `teste_publico`\.com_prod/.test(s)) return engenharia ? [{ produto: 147 }] : [];
		if (/^SELECT DISTINCT ORCAMENTO pedido, SEQUENCIA sequencia FROM `teste_principal`\.comp_orca/.test(s)) return comp.map(({ pedido, sequencia }) => ({ pedido, sequencia }));
		if (/FROM `teste_principal`\.comp_orca co JOIN/.test(s)) return comp;
		if (/FROM `teste_publico`\.com_prod c WHERE c\.PRODUTO IN/.test(s)) return [{ produto: 147, seq: 1, subproduto: 15, quantidade: 2 }];
		if (/FROM `teste_principal`\.pro_lote PL JOIN `teste_principal`\.cad_lote L ON L\.CODIGO = PL\.LOTE LEFT JOIN `teste_principal`\.setores s/.test(s)) return [{ lote: 1, setor: 2, setor_nome: 'Montagem', data_abertura: '2026-11-15', item: 1, qtde: 1, produzido: 0, pedido: 500, sequencia: 1 }];
		throw new Error(`consulta inesperada: ${s.slice(0, 200)}`);
	});
}

const req = (extra = {}) => ({ userId: 7, params: {}, query: {}, body: {}, ...extra });

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	movimentacao.estoqueReal.lerFormula.mockResolvedValue({ texto: '+funEstoqueGeral-funProdVenda', componentes: FORMULA.componentes });
	// setor 2: estoque 2, pedidos 7 reservados (a fórmula subtrai) → real −5, livre 2
	movimentacao.estoqueReal.calcularPosicao.mockResolvedValue(new Map([
		[147, { componentes: { estoque_geral: 2, venda: 7, montagem: 1 }, estoque_real: -4 }],
		[15, { componentes: { estoque_geral: 3 }, estoque_real: 3 }],
	]));
});

describe('GET /necessidade_montagem', () => {
	test('sem a 335.01: 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '335.01');
		const res = resposta();
		await controller.index(req(), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Montagem &gt; 335 - Necessidades de montagem &gt; Marcar Acessar \(335\.01\)/);
	});

	test('lista calculada: lote do item desconta, estoque consumido por previsão; filtros de exibição não mudam a conta', async () => {
		banco();
		const res = resposta();
		await controller.index(req({ query: { setor: '2', limit: '-1' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(2);
		const [a, b] = res.corpo.data;
		// 500/1: não faturado 4, em lote 1 → falta 3; livre 2 (estoque) + montando livre 0 → disponível 2, necessidade 1
		expect(a).toMatchObject({ chave: '500:1', nao_faturado: 4, em_lote: 1, falta: 3, livre: 2, montando: 1, disponivel: 2, necessidade: 1, montar: 1, unidade: 'UN', casas: 2 });
		// 501/2: o saldo acabou no item anterior
		expect(b).toMatchObject({ chave: '501:2', falta: 3, disponivel: 0, necessidade: 3 });
		expect(res.corpo.totais).toMatchObject({ necessidade: 4, com_necessidade: 2 });

		const so = resposta();
		await controller.index(req({ query: { setor: '2', cliente: '10' } }), so);
		expect(so.corpo.data).toHaveLength(1);
		expect(so.corpo.data[0]).toMatchObject({ chave: '501:2', disponivel: 0, necessidade: 3 }); // o pedido 500, escondido, consumiu o estoque
		const destacados = resposta();
		await controller.index(req({ query: { setor: '2', destacados: 'S', situacao: 'parcial' } }), destacados);
		expect(destacados.corpo.data.map((l) => l.chave)).toEqual(['501:2']);
	});

	test('sem considerar o estoque: necessidade = falta do item', async () => {
		banco();
		const res = resposta();
		await controller.index(req({ query: { setor: '2', considerar: 'N' } }), res);
		expect(res.corpo.data.map((l) => [l.chave, l.necessidade, l.estoque_real])).toEqual([['500:1', 3, null], ['501:2', 3, null]]);
		expect(movimentacao.estoqueReal.calcularPosicao).not.toHaveBeenCalled();
	});
});

describe('filtro avançado, colunas e selos', () => {
	const listar = async (query) => { const res = resposta(); await controller.index(req({ query: { setor: '2', recalcular: '1', ...query } }), res); return res; };
	const filtro = (...itens) => JSON.stringify({ op: 'E', itens });

	test('só esconde linhas: o pedido escondido continua consumindo o estoque', async () => {
		banco();
		const r = await listar({ avancado: filtro({ campo: 'cidade', operador: 'igual', valor: 'lages' }) });
		expect(r.corpo.total).toBe(1);
		expect(r.corpo.data[0]).toMatchObject({ chave: '501:2', disponivel: 0, necessidade: 3 }); // igual à lista completa
		const total = await listar({ somente_total: '1', avancado: filtro({ campo: 'pronta_entrega', operador: 'sim' }) });
		expect(total.corpo).toEqual({ total: 1 });
		const sub = await listar({ avancado: filtro({ campo: 'subgrupo', operador: 'em', valor: ['6:2'] }) });
		expect(sub.corpo.data.map((l) => l.chave)).toEqual(['500:1']);
	});

	test('filtro inválido: 422; colunas: só as do catálogo, com as fixas; ordem por coluna opcional', async () => {
		banco();
		const ruim = await listar({ avancado: filtro({ campo: 'senha', operador: 'igual', valor: 'x' }) });
		expect(ruim.statusCode).toBe(422);
		const r = await listar({ colunas: 'cidade_uf,nada,pedido', ordem: JSON.stringify([{ campo: 'cidade_uf', ordem: 'desc' }]) });
		expect(r.corpo.colunas).toEqual(['produto', 'montar', 'cidade_uf', 'pedido']);
		expect(r.corpo.data.map((l) => l.cidade_uf)).toEqual(['Lages/SC', 'Itajaí/SC']);
	});

	test('composição: da engenharia, personalizada no pedido ou nenhuma', async () => {
		banco({ comp: [{ pedido: 500, sequencia: 1, seq: 1, subproduto: 15, quantidade: 8, total_item: 4 }], engenharia: false });
		const r = await listar({});
		expect(r.corpo.data.map((l) => [l.chave, l.tem_composicao, l.composicao_personalizada])).toEqual([['500:1', 'S', 'S'], ['501:2', 'N', 'N']]);
		banco();
		const e = await listar({ avancado: filtro({ campo: 'tem_composicao', operador: 'nao' }) });
		expect(e.corpo.total).toBe(0);
	});

	test('catálogo coerente: toda coluna tem dado na linha e ordem conhecida; todo campo e filtro pronto avaliam', async () => {
		banco();
		const linha = (await listar({})).corpo.data[0];
		for (const [chave, c] of Object.entries(filtrosMontagem.colunas())) {
			expect([chave, c.dado in linha]).toEqual([chave, true]);
			if (c.ordem) expect([chave, typeof filtrosMontagem.ORDENS[c.ordem]]).toEqual([chave, 'function']);
		}
		for (const [chave, c] of Object.entries(filtrosMontagem.campos())) expect([chave, c.valor(linha) !== undefined]).toEqual([chave, true]);
		for (const a of filtrosMontagem.ATALHOS) expect(typeof avaliador(a.definicao, filtrosMontagem.campos())(linha)).toBe('boolean');
	});
});

describe('GET /necessidade_montagem/item/:pedido/:sequencia', () => {
	test('composição personalizada do pedido (comp_orca, total do item ÷ quantidade) × montar, com o estoque no setor', async () => {
		// comp_orca do item 500/1: 8 do componente 15 para o item de 4 unidades → 2 por unidade
		banco({ comp: [{ pedido: 500, sequencia: 1, seq: 1, subproduto: 15, quantidade: 8, total_item: 4 }] });
		const res = resposta();
		await controller.previa(req({ params: { pedido: '500', sequencia: '1' }, query: { setor: '2', montar: '3' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.composicao_origem).toBe('pedido');
		expect(res.corpo.composicao).toEqual([expect.objectContaining({ subproduto: 15, por_unidade: 2, quantidade: 6, estoque: 3, falta: 3 })]);
		expect(res.corpo.lotes_abertos[0]).toMatchObject({ lote: 1, deste_item: true });
		expect(res.corpo.passos.map((p) => p.rotulo)).toContain('Disponível para este item');
	});

	test('sem comp_orca: a engenharia; item fora da conta: 404', async () => {
		banco();
		const res = resposta();
		await controller.previa(req({ params: { pedido: '500', sequencia: '1' }, query: { setor: '2' } }), res);
		expect(res.corpo.composicao_origem).toBe('engenharia');
		expect(res.corpo.composicao[0]).toMatchObject({ subproduto: 15, quantidade: 2 }); // 2 por unidade × montar 1
		const nada = resposta();
		await controller.previa(req({ params: { pedido: '999', sequencia: '1' }, query: { setor: '2' } }), nada);
		expect(nada.statusCode).toBe(404);
	});
});
