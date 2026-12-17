/*
 * Testes da Movimentação de produtos por intervalo (services/estoque/movimentacao_intervalos.js e
 * controllers/compra/movimentacao_intervalos.js), sem banco: intervalos (padrão, ordem, sobreposição), filtro SQL,
 * transações por empresa liberada, unidade exibida, estoque atual dos setores que compõem o estoque e permissão 030.01.
 * Rodar: npx jest test/compra/movimentacao_intervalos
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S', verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../controllers/compra/planilha_estoque', () => ({
	setoresLiberados: jest.fn(), casasDecimais: jest.fn(async () => ({ quantidade: 3, unitario: 2 })),
}));
jest.mock('../../controllers/compra/planilha_estoque_filtros', () => ({
	listas: jest.fn(async () => ({ grupo: [], subgrupo: [], marca: [], categoria: [] })),
}));
jest.mock('../../controllers/compra/extrato_produtos', () => ({
	transacoesESeries: jest.fn(async () => ({ transacoes: [{ valor: '1:5', filial: 1, codigo: 5, nome: 'Venda' }], series: [] })),
}));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({
	cadastro: {
		cadastroProdutos: jest.fn(async (codigos) => new Map(codigos.map((c) => [c, { codigo: c, descricao: c === 10 ? 'Parafuso' : 'Porca', unidade: 'UN' }]))),
		unidadeExibida: (c, escolha) => (escolha === 'saida' && c.codigo === 10 ? { sigla: 'CX', fator: 10 } : { sigla: c.unidade, fator: 1 }),
	},
}));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const planilha = require('../../controllers/compra/planilha_estoque');
const servico = require('../../services/estoque/movimentacao_intervalos');
const controller = require('../../controllers/compra/movimentacao_intervalos');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const chamar = async (fn, query) => { const res = resposta(); await fn({ query, userId: 7 }, res); return res; };
const INTERVALOS = '2026-10-01:2026-10-31,2026-11-01:2026-11-30';

/*
 * Base fictícia (empresa 1: setor 1 compõe o estoque atual, setor 2 não):
 *   10 Parafuso: outubro entrou 100 e saiu 40, novembro saiu 20; estoque atual 40 (setor 1).
 *   11 Porca: só novembro, entrou 5.
 */
const SQLS = [];
beforeEach(() => {
	jest.clearAllMocks();
	SQLS.length = 0;
	helper.verificarPermissao.mockImplementation(async () => true);
	planilha.setoresLiberados.mockImplementation(async () => [
		{ codigo: 1, nome: 'Loja', filial: 1, compoe_atual: true },
		{ codigo: 2, nome: 'Trânsito', filial: 1, compoe_atual: false },
	]);
	db.query.mockImplementation(async (sql, opcoes) => {
		SQLS.push({ sql, repl: (opcoes && opcoes.replacements) || {} });
		if (sql.includes('pagina_produtos')) return [{ produto: 10, e0: 100, s0: 40, e1: 0, s1: 20 }, { produto: 11, e0: 0, s0: 0, e1: 5, s1: 0 }];
		if (sql.includes('SELECT m.PRODUTO produto')) return [{ produto: 10 }, { produto: 11 }];
		if (sql.includes('SUM(IF(m.DATA_MVTO')) return [{ e0: 100, s0: 40, e1: 5, s1: 20 }];
		if (sql.includes('prod_setor')) return [{ produto: 10, estoque: 40 }];
		if (sql.includes('empresas')) return [{ codigo: 1, nome: 'Empresa Teste' }];
		return [];
	});
});

describe('intervalos', () => {
	test('padrão do desktop: mês atual e os três anteriores, do mais antigo ao atual', () => {
		expect(servico.intervalosPadrao('2026-02-17')).toEqual([
			{ inicio: '2025-11-01', fim: '2025-11-30' }, { inicio: '2025-12-01', fim: '2025-12-31' },
			{ inicio: '2026-01-01', fim: '2026-01-31' }, { inicio: '2026-02-01', fim: '2026-02-28' },
		]);
	});

	test.each([
		['', 'ao menos um intervalo'],
		['2026-10-31:2026-10-01', 'data inicial é depois da final'],
		['2026-10-01:2026-10-31,2026-10-15:2026-11-30', 'sem sobreposição'],
		['2026-10-01', 'Datas do 1º intervalo inválidas'],
		[Array.from({ length: 7 }, (_, i) => `2026-0${i + 1}-01:2026-0${i + 1}-10`).join(','), 'no máximo 6'],
	])('rejeita %s', (valor, mensagem) => {
		expect(() => controller.lerIntervalos(valor)).toThrow(expect.objectContaining({ status: 422, message: expect.stringContaining(mensagem) }));
	});
});

describe('montarFiltro', () => {
	test('faturamento que mexeu no estoque, num dos intervalos; nota só com transação', () => {
		const f = { intervalos: controller.lerIntervalos(INTERVALOS), setores: [1], transacoes: [{ filial: 1, codigo: 5 }] };
		const { where, repl } = servico.montarFiltro(f);
		expect(where).toContain("m.TIPO = 'F' AND m.ENT_SAI IN ('E', 'S') AND m.CANCELADA = 'N'");
		expect(where).toContain('(m.DATA_MVTO BETWEEN :ini0 AND :fim0 OR m.DATA_MVTO BETWEEN :ini1 AND :fim1)');
		expect(where).toContain('(n.FILIAL = :tf0 AND n.TRANSACAO = :tc0)');
		expect(repl).toMatchObject({ inicio: '2026-10-01', fim: '2026-11-30', tf0: 1, tc0: 5 });
	});
});

describe('GET /movimentacao_intervalos', () => {
	test('sem 030.01: 403', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const res = await chamar(controller.index, { intervalos: INTERVALOS });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('030.01');
	});

	test('entradas e saídas por intervalo, saldo e estoque atual só dos setores que compõem o estoque', async () => {
		const res = await chamar(controller.index, { intervalos: INTERVALOS });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(2);
		expect(res.corpo.data[0]).toMatchObject({
			descricao: 'Parafuso', unidade: 'UN', intervalos: [{ entradas: 100, saidas: 40 }, { entradas: 0, saidas: 20 }],
			entradas: 100, saidas: 60, saldo: 40, estoque_atual: 40,
		});
		expect(res.corpo.data[1]).toMatchObject({ saldo: 5, estoque_atual: 0 });
		expect(res.corpo.totais_base).toMatchObject({ entradas: 105, saidas: 60, saldo: 45 });
		expect(SQLS.find((c) => c.sql.includes('prod_setor')).repl.setores).toEqual([1]);
		expect(SQLS.find((c) => c.sql.includes('SELECT m.PRODUTO produto')).sql).toContain('FORCE INDEX (DATA_MVTO)');
		expect(SQLS.some((c) => c.sql.includes('cad_nf'))).toBe(false);
	});

	test('unidade de saída divide pelo fator do produto', async () => {
		const res = await chamar(controller.index, { intervalos: INTERVALOS, unidade: 'saida' });
		expect(res.corpo.data[0]).toMatchObject({ unidade: 'CX', entradas: 10, saidas: 6, estoque_atual: 4 });
	});

	test('transação de empresa não liberada: 403', async () => {
		const res = await chamar(controller.index, { intervalos: INTERVALOS, transacoes: '9:5' });
		expect(res.statusCode).toBe(403);
	});
});

describe('GET /movimentacao_intervalos/opcoes', () => {
	test('intervalos padrão e limites', async () => {
		const res = await chamar(controller.opcoes, {});
		expect(res.statusCode).toBe(200);
		expect(res.corpo.padroes.intervalos).toHaveLength(4);
		expect(res.corpo.limites.intervalos).toBe(6);
		expect(res.corpo.identificacoes.map((i) => i.valor)).toEqual(['descricao', 'codigo', 'codigo_barras', 'referencia']);
	});
});
