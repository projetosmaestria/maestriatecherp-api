// Filtros padrão do modelo de DRE (empresas, projetos e centros de custo) e o filtro de vários projetos/empresas no
// DRE Gerencial. Sem banco: as consultas são respondidas por jest.fn conforme o SQL.
const estadoEmpresa = {};
jest.mock('../../utils/banco_empresa', () => ({
	prefixo: () => 'dp',
	banco: (s) => `dp_${s}`,
	config: () => '0',
	porEmpresa: (criar) => () => { if (!estadoEmpresa.v) estadoEmpresa.v = criar(); return estadoEmpresa.v; },
	multiEmpresa: () => false,
}));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));
jest.mock('../../models/financeiro/dre_variavel', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../models/financeiro/dre_modelo', () => ({ findOne: jest.fn(), create: jest.fn(), findAll: jest.fn(), destroy: jest.fn() }));
jest.mock('../../models/financeiro/dre_modelo_bloco', () => ({ destroy: jest.fn(), create: jest.fn() }));
jest.mock('../../models/financeiro/dre_modelo_bloco_conta', () => ({ bulkCreate: jest.fn() }));
jest.mock('../../models/financeiro/dre_modelo_bloco_formula', () => ({ bulkCreate: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));

const financeiro = require('../../databases/sq_financeiro');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const DreModelo = require('../../models/financeiro/dre_modelo');
const fp = require('../../services/financeiro/dre_filtros_padrao');
const calculo = require('../../services/financeiro/dre_calculo');
const cmv = require('../../services/financeiro/dre_cmv');
const dre = require('../../services/financeiro/dre');
const modeloFiltros = require('../../controllers/financeiro/dre_modelo_filtros');

// Cadastros fictícios
const EMPRESAS = { 1: 'Matriz', 2: 'Filial Sul', 3: 'Filial Norte' };
const PROJETOS = { 10: 'Obra Centro', 11: 'Obra Porto' };
const CENTROS = { 5: 'Administrativo', 6: 'Comercial' };

let colunas = true; // a base tem as colunas FILTRO_*
let gravado = { empresas: '3', projetos: '10', centros: null }; // dre_modelo do modelo 7

function responderPrincipal(sql, opcoes = {}) {
	const r = opcoes.replacements || {};
	const lista = (mapa) => (r.codigos || []).filter((c) => mapa[c]).map((c) => ({ codigo: c, nome: mapa[c], ativo: 'S' }));
	if (/FROM `dp_principal`\.empresas/.test(sql)) return lista(EMPRESAS);
	if (/FROM `dp_publico`\.projeto/.test(sql)) return lista(PROJETOS);
	if (/FROM `dp_principal`\.centro_custo/.test(sql)) return lista(CENTROS);
	return [];
}

function responderFinanceiro(sql, opcoes = {}) {
	if (/information_schema\.COLUMNS/.test(sql)) return [{ qtd: colunas ? 3 : 0 }];
	if (/SELECT FILTRO_EMPRESAS empresas/.test(sql)) return colunas ? [{ empresas: gravado.empresas, projetos: gravado.projetos, centros_custo: gravado.centros }] : [];
	if (/^UPDATE `dp_financeiro`\.dre_modelo SET FILTRO_EMPRESAS/.test(sql.trim())) {
		const r = opcoes.replacements;
		gravado = { empresas: r.empresas, projetos: r.projetos, centros: r.centros };
		return [];
	}
	return [];
}

beforeEach(() => {
	delete estadoEmpresa.v; // conferência das colunas de novo a cada teste
	colunas = true;
	gravado = { empresas: '3', projetos: '10', centros: null };
	financeiro.query.mockImplementation(async (sql, o) => responderFinanceiro(sql, o));
	principal.query.mockImplementation(async (sql, o) => responderPrincipal(sql, o));
	jest.spyOn(filiais, 'permitidas').mockResolvedValue([1, 2]); // usuário liberado só nas empresas 1 e 2
});
afterEach(() => jest.restoreAllMocks());

describe('Filtros padrão do modelo: validação e gravação', () => {
	test('lista de códigos aceita texto ou array, sem repetição nem lixo', () => {
		expect(fp.lerLista('3, 1,x,3,0,-2')).toEqual([3, 1]);
		expect(fp.lerLista([2, '2', 5])).toEqual([2, 5]);
		expect(fp.lerLista(null)).toEqual([]);
	});

	test('códigos que não existem: 422 com a lista de cada filtro', async () => {
		const erro = await fp.preparar({}, { empresas: [1, 9], projetos: [10, 99], centros_custo: [5, 77] }, null).catch((e) => e);
		expect(erro).toBeInstanceOf(calculo.ErroDre);
		expect(erro.tipo).toBe('invalido');
		expect(erro.detalhes.erros).toEqual([
			'Filtros padrão: empresa(s) que não existem: 9.',
			'Filtros padrão: projeto(s) que não existem: 99.',
			'Filtros padrão: centro(s) de custo que não existem: 77.',
		]);
	});

	test('nova empresa não liberada ao usuário é recusada', async () => {
		await expect(fp.preparar({}, { empresas: [1, 3] }, { empresas: [], projetos: [], centros_custo: [] })).rejects.toThrow(/não liberada\(s\) para você: 3/);
	});

	test('empresa não liberada que já estava no modelo é mantida (o usuário não a vê)', async () => {
		const prontos = await fp.preparar({}, { empresas: [2], projetos: [11, 10], centros_custo: [] }, { empresas: [3, 1], projetos: [10], centros_custo: [] });
		expect(prontos).toEqual({ empresas: [2, 3], projetos: [11, 10], centros_custo: [] });
		await fp.gravar(7, prontos);
		expect(gravado).toEqual({ empresas: '2,3', projetos: '11,10', centros: null });
	});

	test('supervisor (todas as empresas) grava qualquer empresa que exista; listas vazias gravam NULL', async () => {
		filiais.permitidas.mockResolvedValue(null);
		const prontos = await fp.preparar({}, { empresas: [3], projetos: [], centros_custo: [6] }, null);
		await fp.gravar(7, prontos);
		expect(gravado).toEqual({ empresas: '3', projetos: null, centros: '6' });
		await fp.gravar(7, await fp.preparar({}, null, null));
		expect(gravado).toEqual({ empresas: null, projetos: null, centros: null });
	});

	test('sem filtros_padrao no corpo nada muda; formato inválido é recusado', async () => {
		expect(await fp.preparar({}, undefined, null)).toBeUndefined();
		await expect(fp.preparar({}, [1, 2], null)).rejects.toThrow(/formato inválido/);
	});

	test('auditoria com os nomes, não só os códigos', async () => {
		expect(await fp.paraLog({ empresas: [1, 3], projetos: [10], centros_custo: [] })).toEqual({
			filtro_empresas: '1 - Matriz, 3 - Filial Norte',
			filtro_projetos: '10 - Obra Centro',
			filtro_centros_custo: 'nenhum',
		});
	});
});

describe('Filtros padrão no DRE Gerencial e na tela do modelo', () => {
	test('dashboard: empresa não liberada é ignorada e contada; código que não existe some', async () => {
		gravado = { empresas: '1,3', projetos: '10,99', centros: '6' };
		const r = await fp.paraDashboard({}, 7);
		expect(r.tem_filtros).toBe(true);
		expect(r.empresas).toEqual([{ codigo: 1, nome: 'Matriz', ativo: 'S' }]);
		expect(r.empresas_ignoradas).toBe(1);
		expect(r.projetos.map((p) => p.codigo)).toEqual([10]);
		expect(r.centros_custo.map((c) => c.nome)).toEqual(['Comercial']);
	});

	test('modelo sem filtro padrão: tem_filtros falso (o DRE não mexe nos filtros)', async () => {
		gravado = { empresas: null, projetos: '', centros: null };
		const r = await fp.paraDashboard({}, 7);
		expect(r).toMatchObject({ disponivel: true, tem_filtros: false, empresas: [], projetos: [], centros_custo: [] });
	});

	test('tela do modelo: mostra só as empresas liberadas e conta as demais', async () => {
		const d = await fp.detalhar({}, { empresas: [1, 3], projetos: [], centros_custo: [5] });
		expect(d.empresas.map((e) => e.codigo)).toEqual([1]);
		expect(d.empresas_nao_liberadas).toBe(1);
		expect(d.centros_custo).toEqual([{ codigo: 5, nome: 'Administrativo', ativo: 'S' }]);
	});
});

describe('Filtros padrão: base sem as colunas funciona como antes', () => {
	test('leitura null, gravação ignorada, dashboard indisponível e catálogo sem os campos', async () => {
		colunas = false;
		expect(await fp.temColunas()).toBe(false);
		expect(await fp.ler(7)).toBeNull();
		expect(await fp.preparar({}, { empresas: [1] }, null)).toBeUndefined();
		await fp.gravar(7, undefined);
		expect(financeiro.query.mock.calls.some(([sql]) => /UPDATE/.test(sql))).toBe(false);
		expect(await fp.paraDashboard({}, 7)).toMatchObject({ disponivel: false, tem_filtros: false });
		expect(modeloFiltros.campos().filtro_empresas).toBeUndefined();
		expect(modeloFiltros.colunas().filtros_padrao).toBeUndefined();
	});

	test('com as colunas, o catálogo da grid e do filtro avançado ganha os campos', async () => {
		await fp.temColunas();
		expect(modeloFiltros.campos().filtro_projetos.sql).toMatch(/FILTRO_PROJETOS/);
		expect(modeloFiltros.colunas().filtros_padrao.sql).toMatch(/projeto\(s\)/);
	});
});

describe('Modelos de DRE: PUT grava os filtros padrão com auditoria', () => {
	const controller = require('../../controllers/financeiro/dre_modelo');
	const resposta = () => {
		const res = { statusCode: 200, corpo: null };
		res.status = (s) => { res.statusCode = s; return res; };
		res.json = (c) => { res.corpo = c; return res; };
		return res;
	};

	beforeEach(() => {
		jest.spyOn(helper, 'verificarPermissao').mockResolvedValue(true);
		financeiro.transaction.mockResolvedValue({ commit: jest.fn(), rollback: jest.fn(async () => null) });
		DreModelo.findOne.mockResolvedValue({ nome: 'DRE mensal', update: jest.fn() });
		const original = responderFinanceiro;
		financeiro.query.mockImplementation(async (sql, o) => {
			if (/FROM `dp_financeiro`\.dre_modelo WHERE CODIGO = :codigo/.test(sql) && /NOME nome/.test(sql)) return [{ codigo: 7, nome: 'DRE mensal', descricao: '', ativo: 'S' }];
			return original(sql, o);
		});
		auditoria.registrar.mockClear();
	});

	test('grava, mantém a empresa não liberada e registra antes/depois com os nomes', async () => {
		const res = resposta();
		await controller.update({ params: { id: '7' }, body: { filtros_padrao: { empresas: [1], projetos: [11], centros_custo: [5] } }, userId: 4 }, res);
		expect(res.statusCode).toBe(200);
		expect(gravado).toEqual({ empresas: '1,3', projetos: '11', centros: '5' });
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.antes.filtro_projetos).toBe('10 - Obra Centro');
		expect(log.depois.filtro_empresas).toBe('1 - Matriz, 3 - Filial Norte');
		expect(log.depois.filtro_centros_custo).toBe('5 - Administrativo');
		expect(log.rotulos.filtro_projetos).toBe('Filtro padrão no DRE: projetos');
		expect(res.corpo.data.filtros_padrao.empresas.map((e) => e.codigo)).toEqual([1]);
		expect(res.corpo.data.filtros_padrao.empresas_nao_liberadas).toBe(1);
	});

	test('código inexistente: 422 com a lista e nada gravado', async () => {
		const res = resposta();
		await controller.update({ params: { id: '7' }, body: { filtros_padrao: { empresas: [], projetos: [99], centros_custo: [] } }, userId: 4 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Filtros padrão: projeto(s) que não existem: 99.']);
		expect(gravado).toEqual({ empresas: '3', projetos: '10', centros: null });
	});
});

describe('DRE Gerencial: vários projetos e empresas no cálculo', () => {
	test('projeto e filial aceitam listas; com uma empresa só, ela é a chave dos valores digitados', () => {
		const f = calculo.lerFiltros({ de: '2025-06', projeto: '3, 8,x,3', filial: '2,1' });
		expect(f.projetos).toEqual([3, 8]);
		expect(f.projeto).toBeNull();
		expect(f.empresas).toEqual([2, 1]);
		expect(f.filial).toBeNull();
		const um = calculo.lerFiltros({ de: '2025-06', projeto: '5', filial: '2' });
		expect(um).toMatchObject({ projetos: [5], projeto: 5, empresas: [2], filial: 2 });
	});

	test('SQL dos títulos filtra os projetos do título e do rateio', () => {
		const f = calculo.lerFiltros({ de: '2025-06', projeto: '3,8' });
		const sql = dre.sqlSomaTitulos('ct_pagar', 'PAGAR_ID', f, [1]);
		expect(sql).toMatch(/P\.ID_PROJETO IN \(:projetos\)/);
		expect(sql).toMatch(/ra\.PROJETO_ID IN \(:projetos\)/);
		const sem = dre.sqlSomaTitulos('ct_pagar', 'PAGAR_ID', calculo.lerFiltros({ de: '2025-06' }), [1]);
		expect(sem).not.toMatch(/PROJETO/);
	});

	test('soma dos títulos manda a lista de projetos para a consulta', async () => {
		const chamadas = [];
		// A consulta ao information_schema (tabelas do cartão corporativo) não é soma de títulos
		financeiro.query.mockImplementation(async (sql, o) => { if (!/information_schema/.test(sql)) chamadas.push(o.replacements); return []; });
		await dre.somarTitulos(calculo.lerFiltros({ de: '2025-06', projeto: '3,8' }), [1, 2], [100]);
		expect(chamadas).toHaveLength(2);
		chamadas.forEach((r) => {
			expect(r.projetos).toEqual([3, 8]);
			expect(r.filiais).toEqual([1, 2]);
		});
	});

	test('várias empresas: todas precisam estar liberadas', async () => {
		jest.spyOn(filiais, 'liberada').mockImplementation(async (req, f) => [1, 2].includes(Number(f)));
		await expect(cmv.empresasDaApuracao({}, [1, 2])).resolves.toEqual([1, 2]);
		await expect(cmv.empresasDaApuracao({}, [1, 3, 4])).rejects.toThrow(/As empresas 3, 4 não estão liberadas/);
		await expect(cmv.empresasDaApuracao({}, [])).resolves.toEqual([1, 2]);
	});
});
