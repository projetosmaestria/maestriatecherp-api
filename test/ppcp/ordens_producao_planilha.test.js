/*
 * PPCP > Ordens de produção > Exportar > Planilha diária de controle (controllers/ppcp/ordens_producao_planilha.js) e a
 * célula de trabalho na grid e no filtro avançado. Sem banco: confere os parâmetros, os totais e o SQL montado.
 * Rodar: npx jest test/ppcp/ordens_producao_planilha
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn() }));
jest.mock('../../utils/visibilidade_producao', () => ({ condicao: jest.fn(async () => ' AND p.FILIAL IN (1)') }));

const db = require('../../databases/sq_producao');
const visibilidade = require('../../utils/visibilidade_producao');
const { planilhaDiaria, lerParametros, totalizar } = require('../../controllers/ppcp/ordens_producao_planilha');
const filtros = require('../../controllers/ppcp/ordens_producao_filtros');
const { compilar } = require('../../utils/filtro_avancado');

const PERIODO = { data_inicial: '2026-12-01', data_final: '2026-12-22' };
async function chamar(query) {
	const res = { codigo: 200, status(c) { this.codigo = c; return this; }, json(d) { this.corpo = d; return this; } };
	await planilhaDiaria({ query, userId: 7 }, res);
	return res;
}

beforeEach(() => db.query.mockReset().mockResolvedValue([]));

describe('Parâmetros da janela', () => {
	test('previsão é a data padrão e a célula é opcional', () => {
		expect(lerParametros(PERIODO)).toMatchObject({ erros: [], tipo: 'previsao', celula: null });
	});
	test.each([
		[{}, /data inicial e a data final/],
		[{ data_inicial: '2026-02-31', data_final: '2026-03-01' }, /data inicial e a data final/],
		[{ data_inicial: '2026-12-22', data_final: '2026-12-01' }, /não pode ser maior/],
		[{ ...PERIODO, tipo_data: 'constructor' }, /Tipo de data/],
		[{ ...PERIODO, celula: '1 OR 1' }, /Célula/],
		[{ ...PERIODO, celula: '0' }, /Célula/],
	])('recusa %j', async (query, mensagem) => {
		const res = await chamar(query);
		expect(res.codigo).toBe(422);
		expect(res.corpo.message).toMatch(mensagem);
		expect(db.query).not.toHaveBeenCalled();
	});
});

describe('Consulta', () => {
	test.each([['previsao', 'p.PREVISAO'], ['inicio', 'p.INICIO'], ['termino', 'p.TERMINO']])('período e ordem por %s', async (tipo, coluna) => {
		await chamar({ ...PERIODO, tipo_data: tipo });
		const [sql, { replacements }] = db.query.mock.calls[0];
		expect(sql).toContain(`${coluna} >= :periodoInicial`);
		expect(sql).toContain(`ORDER BY ${coluna} DESC`);
		expect(replacements).toMatchObject({ periodoInicial: '2026-12-01', periodoFinal: '2026-12-22' });
	});
	test('aplica a visibilidade do usuário e ignora a situação da tela', async () => {
		await chamar({ ...PERIODO, situacao: 'abertas' });
		expect(visibilidade.condicao).toHaveBeenCalledWith(expect.anything(), 'p', { proprias: true });
		expect(db.query.mock.calls[0][0]).toContain('p.FILIAL IN (1)');
		expect(db.query.mock.calls[0][0]).not.toContain("p.SITUACAO = 'A'");
	});
	test('com célula, só as ordens dela e só o nome dela', async () => {
		await chamar({ ...PERIODO, celula: '3' });
		const [sql, { replacements }] = db.query.mock.calls[0];
		expect(sql).toContain('oc.COD_CELULA_TER = :celula');
		expect(sql).not.toContain('GROUP_CONCAT(DISTINCT TRIM(ce.NOME)');
		expect(replacements.celula).toBe(3);
	});
	test('quantidade do pedido e, sem ela no vínculo, a da ordem', async () => {
		db.query.mockResolvedValue([
			{ codigo: 2, unidade: 'UN', quantidade_ordem: '8.0', quantidade_pedido: '5.0' },
			{ codigo: 2, unidade: 'UN', quantidade_ordem: '8.0', quantidade_pedido: '3.0' },
			{ codigo: 1, unidade: 'KG', quantidade_ordem: '2.5', quantidade_pedido: null },
		]);
		const { corpo } = await chamar(PERIODO);
		expect(corpo.data.map((r) => r.quantidade)).toEqual([5, 3, 2.5]);
		expect(corpo).toMatchObject({ total: 3, ordens: 2, unidades: [{ unidade: 'KG', quantidade: 2.5 }, { unidade: 'UN', quantidade: 8 }] });
	});
	test('filtro avançado inválido responde 422', async () => {
		expect((await chamar({ ...PERIODO, avancado: '{"op":"E","itens":[{"campo":"nao_existe","operador":"igual","valor":1}]}' })).codigo).toBe(422);
	});
});

test('totais sem erro de arredondamento', () => {
	expect(totalizar([{ codigo: 1, quantidade_ordem: 0.1 }, { codigo: 2, quantidade_ordem: 0.2 }])).toEqual({ ordens: 2, unidades: [{ unidade: '', quantidade: 0.3 }] });
});

describe('Célula de trabalho na listagem', () => {
	test('entra na grid e no filtro avançado, no mesmo assunto', () => {
		expect(filtros.colunas().celulas).toMatchObject({ rotulo: 'Célula de trabalho', grupo: 'Andamento', tipo: 'texto' });
		expect(filtros.campos().celula).toMatchObject({ rotulo: 'Célula de trabalho', grupo: 'Andamento', tipo: 'lista' });
	});
	test('o filtro procura nas operações da ordem', () => {
		const { sql } = compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'celula', operador: 'em', valor: ['3'] }] }), filtros.campos(), { permitido: () => true });
		expect(sql).toMatch(/operacao_producao o WHERE o\.PRODUCAO = p\.CODIGO AND o\.COD_CELULA_TER IN/);
	});
});
