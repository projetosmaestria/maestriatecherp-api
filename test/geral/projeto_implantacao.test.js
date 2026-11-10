// Datas da implantação do projeto (VT, survey, projeto concluído): só entram no catálogo da listagem quando a base
// já tem as colunas do script_projeto_vt_survey.sql; sem elas a tela funciona como antes.
// Banco único (legado): a empresa vem do .env, sem login
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn() }));
const dbPublico = require('../../databases/sq_publico');

const IMPLANTACAO = ['visita_tecnica', 'survey', 'projeto_concluido'];

function carregar() {
	jest.resetModules();
	jest.doMock('../../databases/sq_publico', () => dbPublico);
	return require('../../controllers/geral/projeto_filtros');
}

describe('Projetos (obras): datas de VT, survey e projeto', () => {
	afterEach(() => dbPublico.query.mockReset());

	test('base com as colunas: campos e colunas entram no catálogo', async () => {
		dbPublico.query.mockResolvedValue([{ Field: 'DATA_PROJETO' }]);
		const f = carregar();
		expect(await f.temDatasImplantacao()).toBe(true);
		const campos = await f.camposDisponiveis();
		const colunas = await f.colunasDisponiveis();
		IMPLANTACAO.forEach((c) => {
			expect(campos[c]).toMatchObject({ grupo: 'Implantação', tipo: 'data' });
			expect(colunas[c]).toMatchObject({ grupo: 'Implantação', tipo: 'data' });
		});
	});

	test('base sem as colunas: os três saem do catálogo e o restante continua', async () => {
		dbPublico.query.mockResolvedValue([]);
		const f = carregar();
		expect(await f.temDatasImplantacao()).toBe(false);
		const campos = await f.camposDisponiveis();
		const colunas = await f.colunasDisponiveis();
		IMPLANTACAO.forEach((c) => {
			expect(campos[c]).toBeUndefined();
			expect(colunas[c]).toBeUndefined();
		});
		expect(campos.descricao).toBeDefined();
		expect(colunas.projeto).toBeDefined();
	});

	test('falha ao conferir não fica guardada como "sem colunas"', async () => {
		dbPublico.query.mockRejectedValueOnce(new Error('conexão perdida')).mockResolvedValue([{ Field: 'DATA_PROJETO' }]);
		const f = carregar();
		jest.spyOn(console, 'error').mockImplementation(() => {});
		expect(await f.temDatasImplantacao()).toBe(false);
		expect(await f.temDatasImplantacao()).toBe(true);
		console.error.mockRestore();
	});

	test('catálogo: o filtro pronto de pendências só aparece com as colunas', async () => {
		const res = { json: jest.fn(), status: jest.fn(() => res) };
		dbPublico.query.mockResolvedValue([]);
		await carregar().catalogo({}, res);
		const sem = res.json.mock.calls[0][0];
		expect(sem.atalhos.some((a) => /VT, survey/.test(a.nome))).toBe(false);
		expect(sem.atalhos.every((a) => a.implantacao === undefined)).toBe(true);

		res.json.mockClear();
		dbPublico.query.mockResolvedValue([{ Field: 'DATA_PROJETO' }]);
		await carregar().catalogo({}, res);
		expect(res.json.mock.calls[0][0].atalhos.some((a) => /VT, survey/.test(a.nome))).toBe(true);
	});
});
