/*
 * Testes do Relatório extrato de produtos (services/estoque/extrato_produtos.js e controllers/compra/extrato_produtos.js),
 * sem banco: filtros (SQL e validação), saldo anterior pelo estoque atual, saldo acumulado só com o que mexeu no estoque,
 * unidade exibida, custo das entradas (médio/último, 009.11), valor de venda e financeiro real, pedidos a entregar,
 * fornecedor das entradas (474.01), mapa, paginação, limite da exportação e permissão 059.01.
 * Rodar: npx jest test/compra/extrato_produtos
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S', verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../controllers/compra/planilha_estoque', () => ({
	setoresLiberados: jest.fn(), casasDecimais: jest.fn(async () => ({ quantidade: 3, unitario: 2 })),
}));
jest.mock('../../controllers/compra/planilha_estoque_filtros', () => ({
	listas: jest.fn(async () => ({ grupo: [{ valor: 1, texto: 'Fixação' }], subgrupo: [{ valor: '1:5', texto: 'Fixação › Parafusos' }], marca: [] })),
}));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({
	TIPOS: { F: 'Faturamento', A: 'Acerto de estoque', T: 'Transferência' },
	documentos: jest.fn(async (linhas) => {
		for (const l of linhas) {
			l.documento = { tipo: l.tipo === 'F' ? 'nota' : 'acerto', codigo: l.chave || l.item, texto: l.tipo === 'F' ? `NF ${l.chave}` : `Acerto nº ${l.item}` };
			l.participante = l.tipo === 'F' ? (l.ent_sai === 'E' ? 'Fornecedor: Fornecedor Teste' : 'Cliente: Cliente Teste') : 'Ajuste de inventário';
		}
	}),
	cadastro: {
		cadastroProdutos: jest.fn(async (codigos) => new Map(codigos.map((c) => [c, {
			codigo: c, descricao: c === 10 ? 'Parafuso' : 'Porca', referencia: `REF-${c}`, codigo_barras: '', unidade: 'UN',
			unidade_entrada: c === 10 ? 'CX|10' : 'UN|1', unidade_saida: 'UN|1',
		}]))),
		unidadeExibida: (c, escolha) => {
			const t = escolha === 'entrada' ? c.unidade_entrada : escolha === 'saida' ? c.unidade_saida : null;
			if (!t) return { sigla: c.unidade, fator: 1 };
			const [sigla, fator] = t.split('|');
			return { sigla, fator: Number(fator) };
		},
	},
}));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const planilha = require('../../controllers/compra/planilha_estoque');
const servico = require('../../services/estoque/extrato_produtos');
const controller = require('../../controllers/compra/extrato_produtos');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const chamar = async (fn, query) => { const res = resposta(); await fn({ query, userId: 7 }, res); return res; };
const PERIODO = { data_inicial: '2026-12-01', data_final: '2026-12-15' };

const mov = (extra) => ({
	codigo: 1, chave: 0, item: 0, tipo: 'F', ent_sai_mov: 'E', ent_sai: 'E', cancelada: 'N', data: '2026-12-02', hora: '10:00',
	setor: 1, produto: 10, quantidade: 0, custo_medio: 0, ult_custo: 0, valor_unitario: 0, cfop: '', pedido: 0, transacao_nome: '', ...extra,
});

/*
 * Base fictícia (setor 1, empresa 1):
 *   10 Parafuso (padrão de entrada CX com 10): estoque atual 150 UN; no período entrou 100 (compra, custo médio 2 e
 *      último 2,5 por UN), saiu 30 (venda a 5 por UN, pedido 700) e uma nota de 20 que não mexeu no estoque (X, mesmo
 *      pedido) -> saldo anterior 150 − (100 − 30) = 80 UN = 8 CX. Nota do pedido 700 que gerou financeiro: 6 por UN.
 *      Pedido de venda 900 a entregar 40 UN.
 *   11 Porca (UN): estoque 5; acerto de entrada 5 -> saldo anterior 0.
 */
const MOVIMENTOS = [
	mov({ codigo: 101, chave: 5001, quantidade: 100, custo_medio: 2, ult_custo: 2.5, cfop: '1.102' }),
	mov({ codigo: 102, chave: 5002, ent_sai_mov: 'S', ent_sai: 'S', data: '2026-12-05', quantidade: 30, valor_unitario: 5, pedido: 700, cfop: '5.102' }),
	mov({ codigo: 103, chave: 5003, ent_sai_mov: 'X', ent_sai: 'S', data: '2026-12-06', quantidade: 20, valor_unitario: 1, pedido: 700 }),
	mov({ codigo: 201, tipo: 'A', item: 33, produto: 11, quantidade: 5, custo_medio: 1.2, ult_custo: 1.2 }),
];
function prepararBanco({ movimentos = MOVIMENTOS } = {}) {
	db.query.mockImplementation(async (sql) => {
		if (sql.includes('COUNT(*) movimentos')) return [
			{ filial: 1, setor: 1, setor_nome: 'Loja', produto: 10, grupo: 1, subgrupo: 5, movimentos: 3 },
			{ filial: 1, setor: 1, setor_nome: 'Loja', produto: 11, grupo: 1, subgrupo: 6, movimentos: 1 },
		];
		if (sql.includes('m.CHAVE_MVTO chave')) return movimentos.map((m) => ({ ...m }));
		if (sql.includes('FROM dp_principal.prod_setor')) return [{ setor: 1, produto: 10, estoque: 150 }, { setor: 1, produto: 11, estoque: 5 }];
		if (sql.includes('desde_inicio')) return [{ setor: 1, produto: 10, periodo: 70, desde_inicio: 70 }, { setor: 1, produto: 11, periodo: 5, desde_inicio: 5 }];
		if (sql.includes('GERA_FINANCEIRO')) return [{ pedido: 700, produto: 10, ent_sai: 'S', quantidade: 50, valor: 300 }];
		if (sql.includes('dp_principal.cad_orca')) return [{ setor: 1, produto: 10, pedido: 900, data: '2026-12-10', cliente: 3, cliente_nome: 'Cliente Teste', vendedor: 2, quantidade: 40 }];
		if (sql.includes('subgrupo_nome')) return [
			{ produto: 10, grupo_nome: 'Fixação', subgrupo_nome: 'Parafusos', marca_nome: 'Marca A', custo_medio: 2, ult_custo: 2.5 },
			{ produto: 11, grupo_nome: 'Fixação', subgrupo_nome: 'Porcas', marca_nome: '', custo_medio: 1.2, ult_custo: 1.2 },
		];
		if (sql.includes('compra_quantidade')) return [
			{ setor: 1, produto: 10, entradas: 100, saidas: 50, liquido: 70, compra_quantidade: 100, compra_custo_medio: 200, compra_ult_custo: 250 },
			{ setor: 1, produto: 11, entradas: 5, saidas: 0, liquido: 5, compra_quantidade: 0, compra_custo_medio: 0, compra_ult_custo: 0 },
		];
		if (sql.includes('GROUP BY m.SETOR, m.PRODUTO, n.PEDIDO')) return [
			{ setor: 1, produto: 10, pedido: 700, quantidade: 30, valor: 150 }, { setor: 1, produto: 10, pedido: 0, quantidade: 10, valor: 70 },
		];
		if (sql.includes(') ultima')) return [{ ultima: `20261202${String(101).padStart(12, '0')}` }];
		if (sql.includes('WHERE m.CODIGO IN')) return [{ produto: 10, data: '2026-12-02', ult_custo: 2.5 }];
		if (sql.includes('prod_tabprecos')) return [{ produto: 10, preco: 7 }];
		throw new Error(`consulta inesperada: ${sql.slice(0, 80)}`);
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	planilha.setoresLiberados.mockResolvedValue([
		{ codigo: 1, nome: 'Loja', filial: 1, empresa: 'Matriz', ativo: true },
		{ codigo: 5, nome: 'Depósito', filial: 2, empresa: 'Filial', ativo: true },
	]);
	prepararBanco();
});

describe('filtros (SQL)', () => {
	const base = { ...PERIODO, setores: [1], situacao: 'normal', estoque: 'movimentou' };
	test('período, setores, situação normal e só o que movimentou estoque por padrão', () => {
		const { where, repl } = servico.montarFiltro(base);
		expect(where).toContain('m.DATA_MVTO BETWEEN :data_inicial AND :data_final');
		expect(where).toContain("m.CANCELADA = 'N'");
		expect(where).toContain("m.ENT_SAI IN ('E', 'S')");
		expect(where).not.toContain("m.TIPO = 'F'");
		expect(repl).toMatchObject({ setores: [1], data_inicial: '2026-12-01' });
	});
	test('entrada/saída pela direção efetiva (a nota que não movimentou vale a transação) e CFOP sem ponto', () => {
		const { where, repl } = servico.montarFiltro({ ...base, ent_sai: 'S', cfop: '5102', estoque: 'ambos', situacao: 'todas' });
		expect(where).toContain("IF(m.ENT_SAI = 'X', COALESCE(t.ENT_SAI, ''), m.ENT_SAI) = :ent_sai");
		expect(where).toContain("REPLACE(m.CFOP, '.', '') = :cfop");
		expect(where).not.toContain('m.CANCELADA');
		expect(repl).toMatchObject({ ent_sai: 'S', cfop: '5102' });
	});
	test('filtros da nota (transação, série, vendedor, cliente, fornecedor) restringem ao faturamento', () => {
		const { where, repl } = servico.montarFiltro({ ...base, transacao: { filial: 1, codigo: 4 }, cliente: 3 });
		expect(where).toContain("m.TIPO = 'F'");
		expect(where).toContain('n.FILIAL = :transacao_filial AND n.TRANSACAO = :transacao');
		expect(where).toContain("n.CLI_FOR = 'C' AND n.CODIGO_CLI_FOR = :cliente");
		expect(repl).toMatchObject({ transacao: 4, transacao_filial: 1, cliente: 3 });
	});
});

describe('validação dos filtros', () => {
	const ler = (query) => controller.lerFiltros({ query, userId: 7 });
	test('período obrigatório e coerente', async () => {
		await expect(ler({})).rejects.toMatchObject({ status: 422 });
		await expect(ler({ data_inicial: '2026-02-30', data_final: '2026-03-01' })).rejects.toMatchObject({ status: 422 });
		await expect(ler({ data_inicial: '2026-12-15', data_final: '2026-12-01' })).rejects.toThrow('data inicial');
	});
	test('opções inválidas recusadas', async () => {
		await expect(ler({ ...PERIODO, tipo: 'ZZ' })).rejects.toThrow('Tipo de movimento');
		await expect(ler({ ...PERIODO, modo: 'grafico' })).rejects.toMatchObject({ status: 422 });
		await expect(ler({ ...PERIODO, cfop: '51' })).rejects.toThrow('CFOP');
		await expect(ler({ ...PERIODO, transacao: '4' })).rejects.toThrow('Transação');
	});
	test('padrões, subgrupo grupo:subgrupo e setores liberados', async () => {
		const f = await ler({ ...PERIODO, subgrupo: '1:5', transacao: '1:4' });
		expect(f).toMatchObject({ modo: 'extrato', unidade: 'entrada', situacao: 'normal', estoque: 'movimentou', custo: 'medio', grupo: 1, subgrupo: 5, transacao: { filial: 1, codigo: 4 }, setores: [1, 5] });
		expect((await ler({ ...PERIODO, setor: '5' })).setores).toEqual([5]);
		await expect(ler({ ...PERIODO, setor: '9' })).rejects.toMatchObject({ status: 403 });
	});
	test('filtrar fornecedor pede a 474.01', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => p !== '474.01');
		await expect(ler({ ...PERIODO, fornecedor: '8' })).rejects.toMatchObject({ status: 403 });
	});
});

describe('montagem do extrato (sem banco)', () => {
	const ctx = (extra = {}) => ({ fator: 10, saldo: { anterior: 80, atual: 150, fim_periodo: 150 }, custo: 'medio', verCustos: true, reais: null, ...extra });
	const bloco = { setor: 1, produto: 10 };
	const movs = MOVIMENTOS.filter((m) => m.produto === 10);

	test('saldo anterior e acumulado na unidade exibida; nota que não mexeu no estoque não muda o saldo', () => {
		const b = servico.montarBlocoExtrato(bloco, movs, ctx());
		expect(b.saldo_anterior).toBe(8);
		expect(b.movimentos.map((m) => m.saldo)).toEqual([18, 15, 15]);
		expect(b.movimentos[2]).toMatchObject({ movimenta_estoque: false, saida: 2 });
		expect(b.totais).toMatchObject({ movimentos: 3, entradas: 10, saidas: 5, saldo: 15, saldo_fim_periodo: 15, estoque_atual: 15 });
	});
	test('movimento cancelado aparece sem mudar o saldo', () => {
		const b = servico.montarBlocoExtrato(bloco, [mov({ quantidade: 50, cancelada: 'S' })], ctx());
		expect(b.movimentos[0]).toMatchObject({ cancelada: true, movimenta_estoque: false, entrada: 5, saldo: 8 });
	});
	test('custo da entrada (médio ou último) por unidade exibida, só com a 009.11', () => {
		const medio = servico.montarBlocoExtrato(bloco, movs, ctx()).movimentos[0];
		expect(medio).toMatchObject({ valor_unitario: 20, valor_total: 200 });
		expect(servico.montarBlocoExtrato(bloco, movs, ctx({ custo: 'ultimo' })).movimentos[0]).toMatchObject({ valor_unitario: 25, valor_total: 250 });
		expect(servico.montarBlocoExtrato(bloco, movs, ctx({ verCustos: false })).movimentos[0].valor_unitario).toBeUndefined();
	});
	test('valor de venda da saída de faturamento e o financeiro real do pedido', () => {
		expect(servico.montarBlocoExtrato(bloco, movs, ctx()).movimentos[1]).toMatchObject({ valor_unitario: 50, valor_total: 150, financeiro_real: false });
		const reais = new Map([['700:10:S', 6]]);
		expect(servico.montarBlocoExtrato(bloco, movs, ctx({ reais })).movimentos[1]).toMatchObject({ valor_unitario: 60, valor_total: 180, financeiro_real: true });
	});
	test('pedidos a entregar baixam o saldo projetado', () => {
		const b = servico.montarBlocoExtrato(bloco, movs, ctx({ pedidos: [{ pedido: 900, quantidade: 40 }] }));
		expect(b.pedidos[0]).toMatchObject({ pedido: 900, quantidade: 4, saldo: 11 });
		expect(b.totais).toMatchObject({ pedidos: 4, saldo_projetado: 11, saldo: 15 });
	});
});

describe('GET /extrato_produtos', () => {
	test('sem a 059.01: 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => p !== '059.01');
		const res = await chamar(controller.index, PERIODO);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('059 - Movimentação de produtos/séries/lotes');
	});

	test('extrato: blocos com saldo anterior, documentos, financeiro real e pedidos', async () => {
		const res = await chamar(controller.index, { ...PERIODO, pedidos: 'S', financeiro_real: 'S', estoque: 'ambos' });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.totais).toEqual({ blocos: 2, produtos: 2, movimentos: 4 });
		const [parafuso, porca] = res.corpo.data;
		expect(parafuso).toMatchObject({ produto: 10, descricao: 'Parafuso', unidade: 'CX', fator: 10, saldo_anterior: 8, custo_medio_atual: 20, subgrupo_nome: 'Parafusos' });
		expect(parafuso.movimentos[0]).toMatchObject({ documento: { texto: 'NF 5001' }, participante: 'Fornecedor: Fornecedor Teste', saldo: 18 });
		expect(parafuso.movimentos[1]).toMatchObject({ valor_unitario: 60, financeiro_real: true });
		expect(parafuso.pedidos).toHaveLength(1);
		expect(porca).toMatchObject({ unidade: 'UN', saldo_anterior: 0, totais: { saldo: 5, estoque_atual: 5 } });
		expect(porca.movimentos[0]).toMatchObject({ documento: { texto: 'Acerto nº 33' }, valor_unitario: 1.2 });
		expect(res.corpo.contexto).toMatchObject({ modo: 'extrato', ver_custos: true, ver_fornecedor: true });
	});

	test('sem a 474.01 o fornecedor da entrada some; sem a 009.11, os custos', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => !['474.01', '009.11'].includes(p));
		const res = await chamar(controller.index, PERIODO);
		const [parafuso] = res.corpo.data;
		expect(parafuso.movimentos[0].participante).toBe('');
		expect(parafuso.movimentos[1].participante).toBe('Cliente: Cliente Teste');
		expect(parafuso.movimentos[0].valor_unitario).toBeUndefined();
		expect(parafuso.custo_medio_atual).toBeUndefined();
		expect(res.corpo.contexto).toMatchObject({ ver_custos: false, ver_fornecedor: false });
	});

	test('paginação por bloco de setor e produto', async () => {
		const res = await chamar(controller.index, { ...PERIODO, offset: '1', limit: '1' });
		expect(res.corpo.total).toBe(2);
		expect(res.corpo.data.map((b) => b.produto)).toEqual([11]);
	});

	test('exportação acima do limite de movimentos: 422', async () => {
		db.query.mockImplementation(async (sql) => {
			if (sql.includes('COUNT(*) movimentos')) return [{ filial: 1, setor: 1, setor_nome: 'Loja', produto: 10, grupo: 1, subgrupo: 5, movimentos: controller.LIMITE_EXPORTACAO_MOVIMENTOS + 1 }];
			throw new Error('não deveria consultar mais');
		});
		const res = await chamar(controller.index, { ...PERIODO, limit: '-1' });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('Exporte no máximo');
	});

	test('mapa: estoque anterior, entradas, saídas, custos das compras, última entrada e preços', async () => {
		const res = await chamar(controller.index, { ...PERIODO, modo: 'mapa', financeiro_real: 'S' });
		const [parafuso, porca] = res.corpo.data;
		expect(parafuso).toMatchObject({
			saldo_anterior: 8, entradas: 10, saidas: 5, saldo: 15, estoque_atual: 15, ultima_entrada: '2026-12-02',
			custo_medio_compras: 20, ultimo_custo: 25, preco_tabela: 70, financeiro_real: true,
		});
		// (30 × 6 real + 70) / 40 = 6,25 por UN -> 62,5 por CX
		expect(parafuso.preco_medio_venda).toBe(62.5);
		expect(porca).toMatchObject({ saldo_anterior: 0, entradas: 5, saldo: 5, ultima_entrada: null, preco_medio_venda: 0, custo_medio_compras: 0 });
	});
});

describe('GET /extrato_produtos/opcoes', () => {
	test('listas, padrões e permissões', async () => {
		db.query.mockImplementation(async (sql) => {
			if (sql.includes('.transacoes')) return [{ filial: 1, codigo: 4, nome: 'VENDA', ent_sai: 'S' }];
			if (sql.includes('.series')) return [{ filial: 1, codigo: 2, nome: 'NE' }];
			if (sql.includes('.empresas')) return [{ codigo: 1, nome: 'Matriz' }];
			throw new Error(`consulta inesperada: ${sql.slice(0, 60)}`);
		});
		helper.verificarPermissao.mockImplementation(async (p) => p !== '474.01');
		const res = await chamar(controller.opcoes, {});
		expect(res.statusCode).toBe(200);
		expect(res.corpo.transacoes[0]).toMatchObject({ valor: '1:4', nome: 'VENDA' });
		expect(res.corpo.tipos[0]).toEqual({ valor: 'F', texto: 'Faturamento' });
		expect(res.corpo.padroes).toMatchObject({ modo: 'extrato', unidade: 'entrada', situacao: 'normal', estoque: 'movimentou' });
		expect(res.corpo.permissoes).toEqual({ custos: true, fornecedor: false });
		expect(res.corpo.subgrupos[0].valor).toBe('1:5');
	});
});
