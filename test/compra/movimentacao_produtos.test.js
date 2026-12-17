/*
 * Testes da Movimentação de produtos (services/estoque/movimentacao_produtos.js e controllers/compra/movimentacao_produtos.js),
 * sem banco: filtros (SQL e validação), saldo anterior pelo estoque atual, saldo acumulado só com o que mexeu no estoque,
 * unidade exibida, custos só com 009.11, responsável de cada movimento, nome dos documentos internos, sintético, lista
 * sem agrupar, limite da exportação, permissão 059.01 e a dica do índice de data (services/estoque/indice_data_mvto.js).
 * Rodar: npx jest test/compra/movimentacao_produtos
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S', verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../controllers/compra/planilha_estoque', () => ({
	setoresLiberados: jest.fn(), casasDecimais: jest.fn(async () => ({ quantidade: 3, unitario: 2 })),
}));
jest.mock('../../controllers/compra/planilha_estoque_filtros', () => ({
	listas: jest.fn(async () => ({ grupo: [{ valor: 1, texto: 'Fixação' }], subgrupo: [], marca: [], categoria: [] })),
}));
jest.mock('../../controllers/compra/extrato_produtos', () => ({
	PERMISSAO: { codigo: '059.01', item: '059 - Movimentação de produtos/séries/lotes &gt; Acessar' },
	transacoesESeries: jest.fn(async () => ({ transacoes: [{ valor: '1:5', texto: 'Venda' }], series: [] })),
}));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({
	TIPOS: { F: 'Faturamento', A: 'Acerto de estoque', P: 'Produção (acabado)', PU: 'Produção (utilizado)' },
	documentos: jest.fn(async (linhas) => {
		for (const l of linhas) {
			if (l.tipo === 'F') l.documento = { tipo: 'nota', codigo: l.chave, texto: `NF ${l.chave}` };
			else if (l.tipo === 'A') l.documento = { tipo: 'acerto', codigo: l.item, texto: `Acerto nº ${l.item}` };
			else l.documento = { tipo: 'outro', codigo: l.chave, texto: `Chave ${l.chave}` };
			l.participante = l.tipo === 'F' ? 'Cliente: Cliente Teste' : '';
		}
	}),
	lotesDosMovimentos: jest.fn(async () => new Map([[102, [{ lote_serie: 9, lote: 'L-01', serie: '', quantidade: 30 }]]])),
	cadastro: {
		cadastroProdutos: jest.fn(async (codigos) => new Map(codigos.map((c) => [c, {
			codigo: c, descricao: c === 10 ? 'Parafuso' : 'Porca', referencia: `REF-${c}`, codigo_barras: '', unidade: 'UN',
			unidade_saida: c === 10 ? 'CX|10' : 'UN|1',
		}]))),
		unidadeExibida: (c, escolha) => {
			if (escolha !== 'saida') return { sigla: c.unidade, fator: 1 };
			const [sigla, fator] = c.unidade_saida.split('|');
			return { sigla, fator: Number(fator) };
		},
	},
}));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const planilha = require('../../controllers/compra/planilha_estoque');
const servico = require('../../services/estoque/movimentacao_produtos');
const controller = require('../../controllers/compra/movimentacao_produtos');
const { consultarComIndiceDeData } = require('../../services/estoque/indice_data_mvto');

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
	setor: 1, setor_nome: 'Loja', filial: 1, produto: 10, quantidade: 0, custo_medio: 0, ult_custo: 0, vendedor: 0,
	transacao_nome: '', lote_montagem: 0, ...extra,
});

/*
 * Base fictícia (setor 1, empresa 1):
 *   10 Parafuso (padrão de saída CX com 10): estoque atual 150 UN; no período entrou 100 (compra, custo médio 2 e último
 *      2,5 por UN), saiu 30 (venda do vendedor 4) e uma nota de 20 que não mexeu no estoque (X)
 *      -> saldo anterior 150 − (100 − 30) = 80 UN = 8 CX; no fim do período 150 UN = 15 CX.
 *   11 Porca (UN): estoque 5; acerto de entrada 5 (usuário 6 em ace_hist) e produção 3 do lote de montagem 77 (usuário 8)
 *      e uma produção do PPCP (chave 900, sem lote de montagem) -> saldo anterior 5 − 5 − 3 + 2 = −1.
 */
const MOVIMENTOS = [
	mov({ codigo: 101, chave: 5001, quantidade: 100, custo_medio: 2, ult_custo: 2.5 }),
	mov({ codigo: 102, chave: 5002, ent_sai_mov: 'S', ent_sai: 'S', data: '2026-12-05', quantidade: 30, custo_medio: 2, vendedor: 4 }),
	mov({ codigo: 103, chave: 5003, ent_sai_mov: 'X', ent_sai: 'S', data: '2026-12-06', quantidade: 20, custo_medio: 2 }),
	mov({ codigo: 201, tipo: 'A', item: 33, produto: 11, quantidade: 5, custo_medio: 1.2 }),
	mov({ codigo: 202, tipo: 'P', chave: 77, lote_montagem: 77, produto: 11, quantidade: 3 }),
	mov({ codigo: 203, tipo: 'PU', chave: 900, produto: 11, ent_sai_mov: 'S', ent_sai: 'S', quantidade: 2 }),
];
const SQLS = [];
function prepararBanco({ movimentos = MOVIMENTOS } = {}) {
	SQLS.length = 0;
	db.query.mockImplementation(async (sql, opcoes) => {
		SQLS.push(sql);
		const r = (opcoes && opcoes.replacements) || {};
		const daPagina = (lista) => lista.filter((m) => !r.pagina_produtos || r.pagina_produtos.includes(m.produto));
		if (sql.includes('COUNT(*) movimentos FROM') || sql.includes('produto, COUNT(*) movimentos')) {
			return [{ produto: 10, movimentos: 3 }, { produto: 11, movimentos: 3 }];
		}
		if (sql.includes('SELECT COUNT(*) movimentos,')) return [{ movimentos: movimentos.length, custo_entradas: 206, custo_saidas: 60 }];
		if (sql.includes('m.CHAVE_MVTO chave')) return daPagina(movimentos).map((m) => ({ ...m }));
		if (sql.includes('custo_entradas') && sql.includes('pagina_produtos')) {
			return [{ produto: 10, entradas: 100, custo_entradas: 200, saidas: 30, custo_saidas: 60 }];
		}
		if (sql.includes('prod_setor')) return [{ produto: 10, estoque: 150 }, { produto: 11, estoque: 5 }];
		if (sql.includes('desde_inicio')) return [{ produto: 10, periodo: 70, desde_inicio: 70 }, { produto: 11, periodo: 6, desde_inicio: 6 }];
		if (sql.includes('ace_hist')) return [{ id: 33, usuario: 6 }];
		if (sql.includes('cad_lote')) return [{ id: 77, usuario: 8 }];
		if (sql.includes('cad_vend')) return [{ codigo: 4, nome: 'ANA' }, { codigo: 6, nome: 'BRUNO' }, { codigo: 8, nome: 'CAIO' }];
		if (sql.includes('lotes_series')) return [{ codigo: 9 }];
		if (sql.includes('parametros')) return [{ c: 'L' }];
		if (sql.includes('empresas')) return [{ codigo: 1, nome: 'Empresa Teste' }];
		return [];
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	planilha.setoresLiberados.mockImplementation(async () => [
		{ codigo: 1, nome: 'Loja', filial: 1, empresa: 'Empresa Teste', compoe_atual: true, ativo: true },
		{ codigo: 2, nome: 'Depósito', filial: 1, empresa: 'Empresa Teste', compoe_atual: false, ativo: true },
	]);
	prepararBanco();
});

describe('montarFiltro', () => {
	const base = { ...PERIODO, setores: [1], situacao: 'normal', estoque: 'movimentou', lotes: false, situacao_lote: 'ativo' };

	test('padrão: período, setores, sem cancelados e só o que mexeu no estoque', () => {
		const { where, repl } = servico.montarFiltro(base);
		expect(where).toContain('m.DATA_MVTO BETWEEN :data_inicial AND :data_final');
		expect(where).toContain("m.CANCELADA = 'N'");
		expect(where).toContain("m.ENT_SAI IN ('E', 'S')");
		expect(repl).toMatchObject({ data_inicial: '2026-12-01', setores: [1] });
	});

	test('movimento faturamento inclui o produto de origem; transação restringe à nota', () => {
		const { where, repl } = servico.montarFiltro({ ...base, movimento: 'faturamento', transacao: { filial: 1, codigo: 5 } });
		expect(repl.tipos).toEqual(['F', 'ORIGEM']);
		expect(where).toContain("m.TIPO IN ('F', 'ORIGEM') AND n.CODIGO IS NOT NULL");
		expect(repl).toMatchObject({ transacao: 5, transacao_filial: 1 });
	});

	test('fornecedor pela relação do cadastro ou pelo último fornecedor; lote por EXISTS', () => {
		const { where, repl } = servico.montarFiltro({ ...base, fornecedor: 3, lote: 'L-01', lotes: true });
		expect(where).toMatch(/p\.ULT_FORNECEDOR = :fornecedor OR m\.PRODUTO IN \(SELECT fp\.PRODUTO FROM dp_principal\.for_prod/);
		expect(where).toMatch(/EXISTS \(SELECT 1 FROM dp_principal\.mvto_lotes_series/);
		expect(where).toContain("ls.ATIVO <> 'N'");
		expect(repl).toMatchObject({ fornecedor: 3, lote: 'L-01' });
	});
});

describe('lerFiltros', () => {
	const ler = (query) => controller.lerFiltros({ query, userId: 7 });

	test('padrões do desktop e setores liberados', async () => {
		const f = await ler(PERIODO);
		expect(f).toMatchObject({ agrupar: 'analitico', ordem: 'descricao', unidade: 'saida', situacao: 'normal', estoque: 'movimentou', setores: [1, 2] });
	});

	test.each([
		[{}, 'Informe a data inicial'],
		[{ data_inicial: '2026-12-10', data_final: '2026-12-01' }, 'não pode ser depois'],
		[{ data_inicial: '2023-01-01', data_final: '2026-12-01' }, 'até 2 anos'],
		[{ ...PERIODO, movimento: 'xyz' }, 'Movimento inválido'],
		[{ ...PERIODO, movimento: 'acerto', transacao: '1:5' }, 'só para o movimento Faturamento'],
	])('rejeita %j', async (query, mensagem) => {
		await expect(ler(query)).rejects.toMatchObject({ status: 422, message: expect.stringContaining(mensagem) });
	});

	test('setor de empresa não liberada: 403', async () => {
		await expect(ler({ ...PERIODO, setor: '9' })).rejects.toMatchObject({ status: 403 });
	});
});

describe('montagem', () => {
	test('linha na unidade exibida com custo só quando pode ver custos', () => {
		const m = mov({ codigo: 1, quantidade: 100, custo_medio: 2, ult_custo: 2.5 });
		const com = servico.linhaDoMovimento(m, { fator: 10, custo: 'ultimo', verCustos: true }).linha;
		expect(com).toMatchObject({ quantidade: 10, entrada: 10, custo_unitario: 25, custo_total: 250 });
		const sem = servico.linhaDoMovimento(m, { fator: 10, custo: 'medio', verCustos: false }).linha;
		expect(sem).not.toHaveProperty('custo_unitario');
	});

	test('saldo acumulado ignora o que não mexeu no estoque', () => {
		const produto = servico.montarProdutoAnalitico({ produto: 10 }, MOVIMENTOS.slice(0, 3), {
			fator: 10, verCustos: false, saldo: { anterior: 80, fim_periodo: 150, atual: 150 },
		});
		expect(produto.saldo_anterior).toBe(8);
		expect(produto.movimentos.map((l) => l.saldo)).toEqual([18, 15, 15]);
		expect(produto.movimentos[2].movimenta_estoque).toBe(false);
		expect(produto.totais).toMatchObject({ saldo: 15, saldo_fim_periodo: 15, estoque_atual: 15 });
	});

	test('sintético com custo unitário médio das entradas e saídas', () => {
		const linha = servico.montarLinhaSintetica({ produto: 10 }, {
			fator: 10, verCustos: true, totais: { entradas: 100, custo_entradas: 200, saidas: 30, custo_saidas: 60 },
		});
		expect(linha).toMatchObject({ entradas: 10, saidas: 3, saldo: 7, custo_unitario_entradas: 20, custo_entradas: 200, custo_unitario_saidas: 20 });
	});
});

describe('GET /movimentacao_produtos', () => {
	test('sem 059.01: 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '059.01');
		const res = await chamar(controller.index, PERIODO);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('059.01');
	});

	test('analítico: saldo anterior pelo estoque atual, responsável e documento de cada movimento', async () => {
		const res = await chamar(controller.index, PERIODO);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(2);
		expect(res.corpo.totais).toMatchObject({ produtos: 2, movimentos: 6, custo_entradas: 206, custo_saidas: 60 });
		const [parafuso, porca] = res.corpo.data;
		expect(parafuso).toMatchObject({ descricao: 'Parafuso', unidade: 'CX', saldo_anterior: 8 });
		expect(parafuso).not.toHaveProperty('fator');
		expect(parafuso.movimentos[1]).toMatchObject({ responsavel: 'ANA', documento: { texto: 'NF 5002' } });
		expect(porca.saldo_anterior).toBe(-1);
		expect(porca.movimentos.map((l) => [l.responsavel, l.documento.texto])).toEqual([
			['BRUNO', 'Acerto nº 33'], ['CAIO', 'Lote de montagem nº 77'], ['', 'Produção nº 900'],
		]);
		expect(porca.totais).toMatchObject({ saldo: 5, estoque_atual: 5 });
	});

	test('sem 009.11 não mostra custos nem os totais de custo', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '009.11');
		const res = await chamar(controller.index, PERIODO);
		expect(res.corpo.contexto.ver_custos).toBe(false);
		expect(res.corpo.totais).not.toHaveProperty('custo_entradas');
		expect(res.corpo.data[0].movimentos[0]).not.toHaveProperty('custo_unitario');
		expect(SQLS.some((s) => s.includes('SELECT COUNT(*) movimentos,'))).toBe(false);
	});

	test('sem agrupar: total de movimentos e uma linha por movimento com o produto e os lotes', async () => {
		const res = await chamar(controller.index, { ...PERIODO, agrupar: 'nenhum', lotes: 'S' });
		expect(res.corpo.total).toBe(6);
		expect(res.corpo.data).toHaveLength(6);
		expect(res.corpo.data[1]).toMatchObject({ descricao: 'Parafuso', quantidade: 3, lotes: [{ lote: 'L-01', quantidade: 3 }] });
	});

	test('sintético: uma linha por produto da página', async () => {
		const res = await chamar(controller.index, { ...PERIODO, agrupar: 'sintetico', limit: '1' });
		expect(res.corpo.total).toBe(2);
		expect(res.corpo.data).toEqual([expect.objectContaining({ produto: 10, entradas: 10, saidas: 3, custo_entradas: 200 })]);
	});

	test('exportação acima do limite pede um filtro menor', async () => {
		db.query.mockImplementation(async (sql) => (sql.includes('produto, COUNT(*) movimentos')
			? [{ produto: 10, movimentos: controller.LIMITE_EXPORTACAO_MOVIMENTOS + 1 }] : []));
		const res = await chamar(controller.index, { ...PERIODO, limit: '-1' });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/Exporte no máximo/);
	});

	test('consultas do filtro inteiro usam o índice de data; com produto, não', async () => {
		await chamar(controller.index, PERIODO);
		expect(SQLS.find((s) => s.includes('produto, COUNT(*) movimentos'))).toContain('FORCE INDEX (DATA_MVTO)');
		SQLS.length = 0;
		await chamar(controller.index, { ...PERIODO, produto: '10' });
		expect(SQLS.find((s) => s.includes('produto, COUNT(*) movimentos'))).not.toContain('FORCE INDEX');
	});
});

describe('GET /movimentacao_produtos/opcoes', () => {
	test('listas, padrões e nome do controle de lote', async () => {
		const res = await chamar(controller.opcoes, {});
		expect(res.statusCode).toBe(200);
		expect(res.corpo.controle_lote).toBe('Lote');
		expect(res.corpo.movimentos.map((m) => m.valor)).toContain('faturamento');
		expect(res.corpo.padroes).toMatchObject({ agrupar: 'analitico', unidade: 'saida', situacao_lote: 'ativo' });
		expect(res.corpo.permissoes.custos).toBe(true);
	});
});

describe('consultarComIndiceDeData', () => {
	test('base sem o índice (erro 1176) repete sem a dica; outros erros sobem', async () => {
		const consultar = jest.fn()
			.mockRejectedValueOnce({ original: { errno: 1176 } })
			.mockResolvedValueOnce(['ok']);
		await expect(consultarComIndiceDeData(consultar, (dica) => `SELECT 1 FROM t${dica}`, {})).resolves.toEqual(['ok']);
		expect(consultar.mock.calls.map((c) => c[0])).toEqual(['SELECT 1 FROM t FORCE INDEX (DATA_MVTO)', 'SELECT 1 FROM t']);
		const falha = jest.fn().mockRejectedValue({ errno: 1064 });
		await expect(consultarComIndiceDeData(falha, () => 'x', {})).rejects.toEqual({ errno: 1064 });
	});
});
