/*
 * Testes do cadastro de cotações de sucata (services/financeiro/cotacao_sucata.js), sem banco:
 * validação (data, valor com vírgula, zero e negativo), data repetida (inclusive pelo índice único),
 * listagem (busca, período, ordem), cotação vigente, exclusão e banco sem a tabela.
 * Rodar: npx jest test/financeiro/cotacao_sucata
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const principal = require('../../databases/sq_principal');
const cotacoes = require('../../services/financeiro/cotacao_sucata');

let regras = [];
let chamadas = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	chamadas = [];
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		chamadas.push({ sql, repl: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE 'cotacao_sucata'/, [{ t: 'cotacao_sucata' }]);
});

const COTACAO = (codigo, data, valor) => ({ codigo, data, valor, vigente: 'N' });
const prepararCotacoes = (lista) => quando(/FROM cotacao_sucata c WHERE c\.ID = :codigo/, (r) => lista.filter((c) => c.codigo === r.codigo));

describe('leitura dos dados', () => {
	test('data e valor com vírgula ou número', () => {
		expect(cotacoes.lerDados({ data: '2026-11-09', valor: '1.234,567' })).toEqual({ dados: { data: '2026-11-09', valor: 1234.57 }, problemas: [] });
		expect(cotacoes.lerDados({ data: '2026-11-09', valor: 5.25 }).dados.valor).toBe(5.25);
	});

	test('data obrigatória e válida; valor maior que zero', () => {
		expect(cotacoes.lerDados({ data: '', valor: '0' }).problemas).toEqual(['Informe a data da cotação.', 'Informe o valor da cotação, maior que zero.']);
		expect(cotacoes.lerDados({ data: '2026-02-30', valor: '-1' }).problemas).toHaveLength(2);
		expect(cotacoes.lerDados({ data: '2026-11-09', valor: 'abc' }).problemas).toEqual(['Informe o valor da cotação, maior que zero.']);
	});
});

describe('gravação', () => {
	test('data repetida: 422 com o código da cotação existente', async () => {
		quando(/WHERE DATA = :data AND ID <> :codigo/, [{ codigo: 7 }]);
		await expect(cotacoes.incluir({ data: '2026-11-09', valor: 5 })).rejects.toMatchObject({
			tipo: 'invalido', message: expect.stringContaining('Já existe a cotação do dia 09/11/2026 (código 7)'),
		});
		expect(chamadas.some((c) => /INSERT INTO cotacao_sucata/.test(c.sql))).toBe(false);
	});

	test('inclui e devolve o registro gravado', async () => {
		quando(/INSERT INTO cotacao_sucata/, [12, 1]);
		prepararCotacoes([COTACAO(12, '2026-11-09', 5)]);
		const nova = await cotacoes.incluir({ data: '2026-11-09', valor: '5,00' });
		expect(nova).toMatchObject({ codigo: 12, data: '2026-11-09', valor: 5 });
		expect(chamadas.find((c) => /INSERT/.test(c.sql)).repl).toEqual({ data: '2026-11-09', valor: 5 });
	});

	test('gravação simultânea barrada pelo índice único vira 422', async () => {
		const erro = Object.assign(new Error('Duplicate entry'), { original: { code: 'ER_DUP_ENTRY' } });
		quando(/INSERT INTO cotacao_sucata/, erro);
		await expect(cotacoes.incluir({ data: '2026-11-09', valor: 5 })).rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('alterar confere a data repetida sem contar a própria cotação', async () => {
		prepararCotacoes([COTACAO(3, '2026-11-01', 4)]);
		const { antes } = await cotacoes.alterar('3', { data: '2026-11-02', valor: 4.5 });
		expect(antes).toMatchObject({ codigo: 3, valor: 4 });
		expect(chamadas.find((c) => /WHERE DATA = :data AND ID <> :codigo/.test(c.sql)).repl).toEqual({ data: '2026-11-02', codigo: 3 });
		expect(chamadas.find((c) => /UPDATE cotacao_sucata/.test(c.sql)).repl).toEqual({ data: '2026-11-02', valor: 4.5, codigo: 3 });
	});

	test('alterar cotação inexistente: 404', async () => {
		await expect(cotacoes.alterar('99', { data: '2026-11-02', valor: 1 })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('listagem e vigente', () => {
	test('busca por texto e código, período e ordem padrão da mais recente', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY/, [{ codigo: 5, data: '2026-11-05', valor: '5.00', vigente: 'S' }]);
		const r = await cotacoes.listar({ texto: '5', data_inicial: '2026-11-01', data_final: '2026-11-30' }, { permitido: () => true });
		expect(r).toEqual({ total: 1, data: [{ codigo: 5, data: '2026-11-05', valor: 5, vigente: 'S' }] });
		const lista = chamadas.find((c) => /ORDER BY/.test(c.sql));
		expect(lista.sql).toMatch(/c\.ID = :codigoTexto/);
		expect(lista.sql).toMatch(/ORDER BY c\.DATA DESC, c\.ID DESC/);
		expect(lista.repl).toMatchObject({ texto: '%5%', codigoTexto: 5, dataInicial: '2026-11-01', dataFinal: '2026-11-30' });
	});

	test('ordem pedida e colunas extras do catálogo', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		await cotacoes.listar({ ordem: '[{"campo":"valor","ordem":"asc"}]', colunas: 'variacao,inexistente' }, { permitido: () => true });
		const lista = chamadas.find((c) => /ORDER BY/.test(c.sql));
		expect(lista.sql).toMatch(/col_variacao/);
		expect(lista.sql).not.toMatch(/col_inexistente/);
		expect(lista.sql).toMatch(/ORDER BY c\.VALOR ASC/);
	});

	test('somente o total', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 4 }]);
		expect(await cotacoes.listar({ somente_total: '1' }, { permitido: () => true })).toEqual({ total: 4 });
	});

	test('filtro avançado inválido: 422', async () => {
		await expect(cotacoes.listar({ avancado: '{"op":"E","itens":[{"campo":"xyz","operador":"igual","valor":1}]}' }, { permitido: () => true }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('vigente numa data: maior data até ela; sem cotação, nulo', async () => {
		quando(/WHERE c\.DATA <= :data/, [{ codigo: 2, data: '2026-10-01', valor: '3.10', vigente: 'N' }]);
		expect(await cotacoes.vigente('2026-10-15')).toEqual({ codigo: 2, data: '2026-10-01', valor: 3.1, vigente: 'N' });
		expect(await cotacoes.vigente('xx')).toBeNull();
		expect(chamadas.some((c) => /c\.DATA <= CURDATE\(\)/.test(c.sql))).toBe(true);
	});
});

describe('exclusão', () => {
	test('exclui as encontradas e devolve os registros para o log', async () => {
		prepararCotacoes([COTACAO(1, '2026-11-01', 4), COTACAO(2, '2026-11-02', 5)]);
		const excluidas = await cotacoes.excluir('1,2,2');
		expect(excluidas.map((c) => c.codigo)).toEqual([1, 2]);
		expect(chamadas.find((c) => /DELETE FROM cotacao_sucata/.test(c.sql)).repl).toEqual({ codigos: [1, 2] });
	});

	test('código inexistente: nada é excluído', async () => {
		prepararCotacoes([COTACAO(1, '2026-11-01', 4)]);
		await expect(cotacoes.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(chamadas.some((c) => /DELETE/.test(c.sql))).toBe(false);
	});
});

test('banco sem a tabela: aviso claro (409)', async () => {
	regras = [];
	await expect(cotacoes.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
});
