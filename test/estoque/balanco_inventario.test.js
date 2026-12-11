/*
 * Balanços (Compras e Estoque > Estoque > Balanços), sem banco:
 *   - quantidade final (recontagem quando há), conversão de unidade, somar/substituir e lotes;
 *   - diferenças por lote (entradas, saídas, lote novo, lote não contado com saldo ou negativo);
 *   - resumo do encerramento (não contados zerados, divergências, entradas e saídas com valor);
 *   - estorno só do último balanço encerrado pelo SAX Web;
 *   - controller: permissões 088/089/090 e relatórios, leitura de número com vírgula e importação.
 * Rodar: npx jest test/estoque/balanco_inventario
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/movimento', () => ({ movimentarVarios: jest.fn(), estornarVarios: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true) }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const servico = require('../../services/estoque/balanco_inventario');
const controller = require('../../controllers/compra/balanco');

const { quantidadeFinal, paraUnidadeSetor, aplicarLancamento, aplicarLotes, diferencasLotes } = servico._teste;

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

/** Libera só as permissões da lista. */
function permissoes(lista) {
	helper.verificarPermissao.mockImplementation(async (codigo) => lista.includes(codigo));
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
});

describe('regras da contagem', () => {
	test('vale a recontagem quando há; senão a contagem', () => {
		expect(quantidadeFinal({ digit: 10, redigit: 0 })).toBe(10);
		expect(quantidadeFinal({ digit: 10, redigit: 8 })).toBe(8);
		expect(quantidadeFinal({ DIGIT: 3, REDIGIT: 0 })).toBe(3);
		expect(quantidadeFinal({ digit: 0, redigit: 0 })).toBe(0);
	});

	test('converte da unidade escolhida para a unidade do setor', () => {
		expect(paraUnidadeSetor(2, 12, 1)).toBe(24); // 2 caixas de 12 num setor em unidade
		expect(paraUnidadeSetor(24, 1, 12)).toBe(2); // 24 unidades num setor em caixa de 12
		expect(paraUnidadeSetor(5, 0, 0)).toBe(5); // sem fator: 1
	});

	test('somar e substituir; nunca negativo', () => {
		expect(aplicarLancamento(10, 5, 'somar')).toBe(15);
		expect(aplicarLancamento(10, 5, 'substituir')).toBe(5);
		expect(aplicarLancamento(10, -4, 'somar')).toBe(6);
		expect(() => aplicarLancamento(3, -4, 'somar')).toThrow(/negativa/);
		expect(aplicarLancamento(0.1, 0.2, 'somar')).toBe(0.3);
	});

	test('lotes somados por lote, trocados ao substituir e sem os zerados', () => {
		const atuais = [{ lote_serie: 1, quantidade: 5 }, { lote_serie: 2, quantidade: 3 }];
		const somados = aplicarLotes(atuais, [{ lote_serie: 1, quantidade: 2 }, { lote: 'L9', quantidade: 4 }], 'somar');
		expect(somados).toEqual(expect.arrayContaining([
			expect.objectContaining({ lote_serie: 1, quantidade: 7 }), expect.objectContaining({ lote_serie: 2, quantidade: 3 }), expect.objectContaining({ lote: 'L9', quantidade: 4 }),
		]));
		expect(aplicarLotes(atuais, [{ lote_serie: 2, quantidade: 1 }], 'substituir')).toEqual([expect.objectContaining({ lote_serie: 2, quantidade: 1 })]);
		expect(aplicarLotes(atuais, [{ lote_serie: 2, quantidade: -3 }], 'somar')).toEqual([expect.objectContaining({ lote_serie: 1, quantidade: 5 })]);
		expect(() => aplicarLotes(atuais, [{ lote_serie: 2, quantidade: -4 }], 'somar')).toThrow(/negativa/);
	});

	test('diferenças por lote: entrada, saída, lote novo e lotes não contados', () => {
		const atuais = [{ lote_serie: 1, estoque: 10 }, { lote_serie: 2, estoque: 4 }, { lote_serie: 3, estoque: -2 }, { lote_serie: 4, estoque: 0 }];
		const contados = [{ lote_serie: 1, quantidade: 12 }, { lote: 'NOVO', serie: '', validade: '2027-01-31', quantidade: 5 }];
		const { entradas, saidas } = diferencasLotes(atuais, contados);
		expect(entradas).toEqual(expect.arrayContaining([
			{ loteSerie: 1, quantidade: 2 },
			expect.objectContaining({ lote: 'NOVO', quantidade: 5, validade: '2027-01-31' }),
			{ loteSerie: 3, quantidade: 2 },
		]));
		expect(saidas).toEqual([{ loteSerie: 2, quantidade: 4 }]);
	});
});

describe('resumo do encerramento', () => {
	const item = (x) => ({ unidade: { fator: 1 }, custo: 2, contado: true, divergente: false, diferenca: 0, saldo: 0, ...x });

	test('conta não contados zerados, divergências, entradas e saídas', () => {
		const r = servico.resumir([
			item({ produto: 1, diferenca: 3, saldo: 7 }),
			item({ produto: 2, diferenca: -2, saldo: 5, unidade: { fator: 12 } }),
			item({ produto: 3, contado: false, saldo: 4, diferenca: -4 }),
			item({ produto: 4, contado: false, saldo: 0 }),
			item({ produto: 5, divergente: true }),
			item({ produto: 6, aviso_lotes: 'saldo diferente', descricao: 'Lote' }),
		]);
		expect(r).toMatchObject({ itens: 6, contados: 4, nao_contados: 2, zerados: 1, divergentes: 1, com_diferenca: 3, entradas: 1, saidas: 2 });
		expect(r.valor_entradas).toBe(6);
		expect(r.valor_saidas).toBe(2 * 2 * 12 + 4 * 2);
		expect(r.valor_zerados).toBe(8);
		expect(r.avisos).toHaveLength(1);
	});
});

describe('estorno', () => {
	const b = { codigo: 50, situacao: 'E', setor: 1, data_encerramento: '2026-12-01', hora_encerramento: '10:00:00' };
	const amb = (respostas) => ({ PRI: '`teste_principal`', q: jest.fn(async () => respostas.shift() || []) });

	test('só balanço encerrado', async () => {
		expect(await servico.impedimentoEstorno(amb([]), { ...b, situacao: 'A' })).toMatch(/não está encerrado/);
	});
	test('só o último encerrado do setor', async () => {
		expect(await servico.impedimentoEstorno(amb([[{ CODIGO: 51 }]]), b)).toMatch(/balanço 51 foi encerrado depois/);
	});
	test('sem outro aberto no setor', async () => {
		expect(await servico.impedimentoEstorno(amb([[], [{ CODIGO: 52 }]]), b)).toMatch(/balanço 52 aberto/);
	});
	test('encerrado pelo desktop (movimento sem log) não é estornado', async () => {
		expect(await servico.impedimentoEstorno(amb([[], [], [{ n: 0 }], [{ n: 8 }]]), b)).toMatch(/SAX desktop/);
	});
	test('encerrado pelo MaestriaTech pode', async () => {
		expect(await servico.impedimentoEstorno(amb([[], [], [{ n: 8 }], [{ n: 8 }]]), b)).toBeNull();
	});
});

describe('controller', () => {
	test('número da planilha com vírgula e milhar', () => {
		const { numeroTexto } = controller._teste;
		expect(numeroTexto('1,5')).toBe(1.5);
		expect(numeroTexto('1.234,5')).toBe(1234.5);
		expect(numeroTexto('12')).toBe(12);
		expect(numeroTexto(3.25)).toBe(3.25);
		expect(numeroTexto(1.234)).toBe(1.234);
		expect(numeroTexto('1.234')).toBe(1234);
		expect(numeroTexto('2.5')).toBe(2.5);
		expect(Number.isNaN(numeroTexto(''))).toBe(true);
	});

	test('listagem exige 088.01', async () => {
		permissoes([]);
		const res = resposta();
		await controller.index({ query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('088.01');
	});

	test('recontagem exige 090.01 (a contagem não basta)', async () => {
		permissoes(['089.01']);
		const res = resposta();
		await controller.lancar({ params: { id: 1 }, body: { etapa: 'recontagem', produto: 10, quantidade: 1 }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('090.01');
	});

	test('contagem exige 089.01', async () => {
		permissoes(['090.01']);
		const res = resposta();
		await controller.lancar({ params: { id: 1 }, body: { produto: 10, quantidade: 1 }, userId: 1 }, res);
		expect(res.corpo.permissao).toBe('089.01');
	});

	test('encerrar exige 088.03; estornar e excluir exigem 088.04', async () => {
		permissoes(['088.01', '088.02']);
		for (const [f, cod, body] of [['encerrar', '088.03', {}], ['estornar', '088.04', { motivo: 'x' }], ['excluir', '088.04', undefined]]) {
			const res = resposta();
			await controller[f]({ params: { id: 1 }, body, userId: 1 }, res);
			expect([f, res.statusCode, res.corpo.permissao]).toEqual([f, 403, cod]);
		}
	});

	test('cada relatório com a sua permissão', async () => {
		permissoes(['088.05']);
		for (const [tipo, cod] of [['contagem', '091.01'], ['final', '094.01'], ['diferenca', '095.01']]) {
			const res = resposta();
			await controller.relatorio({ params: { id: 1 }, query: { tipo }, userId: 1 }, res);
			expect([tipo, res.statusCode, res.corpo.permissao]).toEqual([tipo, 403, cod]);
		}
		const res = resposta();
		await controller.relatorio({ params: { id: 1 }, query: { tipo: 'xyz' }, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
	});

	test('balanço de empresa não liberada: 404', async () => {
		principal.query.mockResolvedValueOnce([]);
		const res = resposta();
		await controller.resumo({ params: { id: 99 }, query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(404);
	});

	test('estorno sem motivo: 422', async () => {
		principal.query.mockResolvedValueOnce([{ codigo: 1 }]);
		const res = resposta();
		await controller.estornar({ params: { id: 1 }, body: { motivo: '  ' }, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
	});

	test('importação: soma linhas do mesmo produto e separa as que não entram', async () => {
		const { resolverImportacao } = controller._teste;
		principal.query.mockImplementation(async (sql, op) => {
			const t = op.replacements.t;
			if (t === '789') return [{ codigo: 10, descricao: 'Parafuso', item: 1, digit: 2, redigit: 0, controla_lote: 'N' }];
			if (t === '10') return [{ codigo: 10, descricao: 'Parafuso', item: 1, digit: 2, redigit: 0, controla_lote: 'N' }];
			if (t === '20') return [{ codigo: 20, descricao: 'Fora', item: null, controla_lote: 'N' }];
			if (t === '30') return [{ codigo: 30, descricao: 'Lote', item: 3, controla_lote: 'S' }];
			return [];
		});
		const r = await resolverImportacao(1, [
			{ codigo: '789', quantidade: '1,5' }, { codigo: '10', quantidade: 2 }, { codigo: '20', quantidade: 1 },
			{ codigo: '30', quantidade: 1 }, { codigo: '', quantidade: 1 }, { codigo: '10', quantidade: 'abc' }, { codigo: 'zzz', quantidade: 1 },
		]);
		expect(r.encontrados).toEqual([expect.objectContaining({ produto: 10, quantidade: 3.5, linhas: [1, 2], contagem: 2 })]);
		expect(r.problemas.map((p) => p.linha)).toEqual([3, 4, 5, 6, 7]);
		expect(r.problemas[0].motivo).toMatch(/fora deste balanço/);
		expect(r.problemas[1].motivo).toMatch(/lote/);
	});
});
