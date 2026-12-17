/*
 * Análise por centro de custo (GET /analise_centro_custo, controllers/financeiro/analise_centro_custo.js e
 * services/financeiro/analise_centro_custo.js), sem banco: permissões 375.01/386.01 por natureza, validação do período
 * e das listas, condições (data, competência, situação, filtros por parte do rateio, visibilidade), rateio pelo valor
 * das linhas, grupos com o resultado, analítico com subtotais e busca.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), escape: (v) => `'${String(v).replace(/'/g, "''")}'` }));
jest.mock('../../utils/helper.util', () => ({ ehSupervisor: (s) => s === 'S', verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => true) }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => ({ todos: true })),
	condicaoAcesso: jest.fn(() => ''),
}));
jest.mock('../../controllers/financeiro/relatorio_pagamentos', () => ({
	SQL_PAGO: '(IFNULL(ct_pagar.VALOR_PAGO, 0) > 0)',
	acessoPagamentos: jest.fn(async () => ({ regras: [], aviso: null })),
}));
const db = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const modulos = require('../../utils/modulos_cliente');
const receber = require('../../controllers/financeiro/contas_receber');
const pagamentos = require('../../controllers/financeiro/relatorio_pagamentos');
const analise = require('../../services/financeiro/analise_centro_custo');
const ctrl = require('../../controllers/financeiro/analise_centro_custo');

const { cache, listaDeCodigos } = ctrl._interno;
const semEspacos = (s) => String(s).replace(/\s+/g, ' ').trim();
const PERIODO = { data_inicial: '2026-01-01', data_final: '2026-03-31' };

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

async function chamar(fn, query, req = {}) {
	const res = resposta();
	await fn({ query, userId: 7, ...req }, res);
	return res;
}

const titulo = (o) => ({
	codigo: 1, rateio_id: null, filial: 1, documento: 'DOC', parcela: 1, pessoa: 10, plano_financeiro: 5, centro_custo: 1, projeto: 0, atividade: 0,
	competencia: '01/2026', data_lancamento: '2026-01-05', vencimento: '2026-01-10', data_pagamento: null, data_perdido: null,
	valor: '100', valor_pago: '0', baixado: 0, ...o,
});

const RECEBER = [
	titulo({ codigo: 1, documento: 'NF 1', valor: '1000', valor_pago: '1000', baixado: 1, data_pagamento: '2026-01-10' }),
	titulo({ codigo: 2, documento: 'NF 2', valor: '500', centro_custo: 2 }),
];
// Título 30 com rateio: linhas 301 (centro 1, 60) e 302 (centro 2, 40); o 31 sem centro de custo
const PAGAR = [
	titulo({ codigo: 30, rateio_id: 301, pessoa: 20, documento: 'CT 30', valor: '100', centro_custo: 0 }),
	titulo({ codigo: 30, rateio_id: 302, pessoa: 20, documento: 'CT 30', valor: '100', centro_custo: 0 }),
	titulo({ codigo: 31, pessoa: 21, documento: 'BOL 31', valor: '200', valor_pago: '200', baixado: 1, centro_custo: 0, data_pagamento: '2026-01-15' }),
];
const RATEIO = [
	{ id: 301, titulo: 30, plano: 0, centro: 1, projeto: 0, atividade: 0, valor: '60', percentual: '60.001', centro_nome: 'Matriz' },
	{ id: 302, titulo: 30, plano: 0, centro: 2, projeto: 0, atividade: 0, valor: '40', percentual: '39.999', centro_nome: 'Filial Sul' },
];

function mockBanco({ receberLinhas = RECEBER, pagarLinhas = PAGAR, rateio = RATEIO } = {}) {
	db.query.mockImplementation(async (sql) => {
		const s = semEspacos(sql);
		if (s.includes('FROM teste_principal.parametros')) return [{ v: 'R' }];
		if (s.includes('ct_rateio ra ')) return rateio;
		if (s.includes('ct_receb ct_receb')) return receberLinhas.map((l) => ({ ...l }));
		if (s.includes('ct_pagar ct_pagar')) return pagarLinhas.map((l) => ({ ...l }));
		if (s.includes('cad_clie')) return [{ codigo: 10, razao: 'Cliente Alfa Ltda', fantasia: 'Alfa' }];
		if (s.includes('cad_forn')) return [{ codigo: 20, razao: 'Fornecedor Beta Ltda', fantasia: 'Beta' }, { codigo: 21, razao: 'Energia Gama', fantasia: '' }];
		if (s.includes('centro_custo')) return [{ codigo: 1, nome: 'Matriz' }, { codigo: 2, nome: 'Filial Sul' }];
		if (s.includes('plano_financeiro')) return [{ codigo: 5, nome: 'Vendas' }];
		if (s.includes('empresas')) return [{ codigo: 1, nome: 'Empresa Um' }];
		return [];
	});
}

const sqlDe = (trecho) => db.query.mock.calls.map(([sql, o]) => ({ sql: semEspacos(sql), repl: (o && o.replacements) || {} })).find((c) => c.sql.includes(trecho));

beforeEach(() => {
	jest.clearAllMocks();
	cache.clear();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.permitidas.mockResolvedValue(null);
	modulos.ativo.mockResolvedValue(true);
	receber.condicaoAcesso.mockReturnValue('');
	pagamentos.acessoPagamentos.mockResolvedValue({ regras: [], aviso: null });
	mockBanco();
});

describe('permissões e validação', () => {
	test('sem 375.01 e sem 386.01: 403 nas opções e na análise', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		expect((await chamar(ctrl.opcoes, {})).statusCode).toBe(403);
		const r = await chamar(ctrl.listar, PERIODO);
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toContain('375.01');
		expect(db.query).not.toHaveBeenCalled();
	});

	test('só com 386.01: vê só os pagamentos, sem o resultado', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => p === '386.01');
		const op = await chamar(ctrl.opcoes, {});
		expect(op.corpo.naturezas.map((x) => x.valor)).toEqual(['pagamentos']);
		const r = await chamar(ctrl.listar, { ...PERIODO, tipo: 'sintetico' });
		expect(r.corpo.naturezas).toEqual(['pagamentos']);
		expect(r.corpo.resumo.recebimentos).toBeUndefined();
		expect(r.corpo.resumo.resultado).toBeNull();
		expect(sqlDe('ct_receb ct_receb')).toBeUndefined();
	});

	test('pedir só a natureza sem permissão: 422', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => p === '386.01');
		const r = await chamar(ctrl.listar, { ...PERIODO, naturezas: 'recebimentos' });
		expect(r.statusCode).toBe(422);
	});

	test.each([
		[{}, 'data inicial'],
		[{ data_inicial: '2026-02-01', data_final: '2026-01-01' }, 'anterior'],
		[{ data_inicial: '2020-01-01', data_final: '2025-01-01' }, '5 anos'],
	])('período inválido %j: 422', async (q, texto) => {
		const r = await chamar(ctrl.listar, q);
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toContain(texto);
	});

	test('empresa não liberada: 403', async () => {
		filiais.permitidas.mockResolvedValue([1]);
		const r = await chamar(ctrl.listar, { ...PERIODO, filial: '2' });
		expect(r.statusCode).toBe(403);
	});

	test('listas de códigos: só inteiros positivos, sem repetidos, até 200', () => {
		expect(listaDeCodigos('3,abc,3,0,-1,7')).toEqual([3, 7]);
		expect(listaDeCodigos(Array.from({ length: 201 }, (_, i) => i + 1).join(','))).toBeNull();
	});

	test('sem o módulo de projetos: agrupar por projeto vira centro de custo e o filtro de projeto é ignorado', async () => {
		modulos.ativo.mockResolvedValue(false);
		const r = await chamar(ctrl.listar, { ...PERIODO, agrupar: 'projeto', projetos: '4' });
		expect(r.corpo.agrupar).toBe('centro_custo');
		expect(sqlDe('ct_receb ct_receb').sql).not.toContain(':projetos');
	});
});

describe('condições da consulta', () => {
	const ctx = (o = {}) => ({ filiais: null, tipoData: 'lancamento', ini: '2026-01-01', fim: '2026-03-31', situacao: 'todas', filtros: { planos: [], centros: [], projetos: [] }, ...o });

	test('lançamento: período na data, só títulos não agrupados em outro', () => {
		const { cond, repl } = analise.condicoes('recebimentos', ctx(), []);
		const texto = cond.join(' AND ');
		expect(texto).toContain('ct_receb.DATA_LANCAMENTO BETWEEN :ini AND :fim');
		expect(texto).toContain('IFNULL(ct_receb.AGRUP_DESTINO, 0) = 0');
		expect(repl).toEqual({ ini: '2026-01-01', fim: '2026-03-31' });
	});

	test('competência: os meses do período em MM/AAAA', () => {
		const { cond, repl } = analise.condicoes('pagamentos', ctx({ tipoData: 'competencia', ini: '2025-11-15', fim: '2026-02-03' }), []);
		expect(cond).toContain('ct_pagar.COMPETENCIA IN (:competencias)');
		expect(repl.competencias).toEqual(['11/2025', '12/2025', '01/2026', '02/2026']);
	});

	test('situação: baixados e pendentes pela regra de cada natureza', () => {
		expect(analise.condicoes('recebimentos', ctx({ situacao: 'baixados' }), []).cond.join(' ')).toContain('ct_receb.VALOR_PAGO, 0) > 0');
		expect(analise.condicoes('pagamentos', ctx({ situacao: 'pendentes' }), []).cond).toContain('NOT (IFNULL(ct_pagar.VALOR_PAGO, 0) > 0)');
	});

	test('plano, centro e projeto valem para a parte do rateio; empresas e visibilidade entram', () => {
		const { cond, repl } = analise.condicoes('pagamentos', ctx({ filiais: [1, 3], filtros: { planos: [5], centros: [1, 2], projetos: [9] } }), ['ct_pagar.FORNECEDOR IN (1)']);
		const texto = cond.join(' AND ');
		expect(texto).toContain('ct_pagar.FILIAL IN (1,3)');
		expect(texto).toContain('IFNULL(IF(rta.ID IS NULL, ct_pagar.DEPART, IFNULL(rta.CENTROCUSTO_ID, 0)), 0) IN (:centros)');
		expect(texto).toContain('rta.PLANO_ID) , 0) IN (:planos)'.replace(' ,', ','));
		expect(texto).toContain('ct_pagar.FORNECEDOR IN (1)');
		expect(repl).toMatchObject({ planos: [5], centros: [1, 2], projetos: [9] });
	});
});

describe('análise', () => {
	test('sintético por centro de custo: rateio pelo valor das linhas, resultado e o "(Sem centro de custo)" no fim', async () => {
		const r = await chamar(ctrl.listar, { ...PERIODO, tipo: 'sintetico' });
		expect(r.statusCode).toBe(200);
		const { resumo, data } = r.corpo;
		expect(resumo.recebimentos).toEqual({ titulos: 2, valor: 1500, valor_pago: 1000, em_aberto: 500 });
		expect(resumo.pagamentos).toEqual({ titulos: 2, valor: 300, valor_pago: 200, em_aberto: 100 });
		expect(resumo.resultado).toEqual({ previsto: 1200, realizado: 800 });
		expect(data.map((g) => g.nome)).toEqual(['Filial Sul', 'Matriz', '(Sem centro de custo)']);
		const matriz = data.find((g) => g.nome === 'Matriz');
		// 60 exatos (as linhas fecham o valor do título): sem o arredondamento do percentual 60,001
		expect(matriz.pagamentos.valor).toBe(60);
		expect(matriz.recebimentos.valor).toBe(1000);
		expect(matriz.resultado.previsto).toBe(940);
		expect(matriz.com_rateio).toBe(true);
		expect(data.find((g) => g.nome === 'Filial Sul').pagamentos.valor).toBe(40);
	});

	test('analítico: recebimentos antes dos pagamentos, linhas únicas por parte e subtotais da página', async () => {
		const r = await chamar(ctrl.listar, { ...PERIODO, limit: '50' });
		const { data, subtotais, total } = r.corpo;
		expect(total).toBe(5);
		expect(data.map((t) => t.linha)).toEqual(['R2', 'R1', 'P30-2', 'P30-1', 'P31']);
		expect(new Set(data.map((t) => t.linha)).size).toBe(5);
		expect(data[2]).toMatchObject({ natureza: 'pagamentos', pessoa_nome: 'Fornecedor Beta Ltda', centro_custo_nome: 'Filial Sul', valor: 40, rateio_percentual: 40 });
		expect(data[1]).toMatchObject({ situacao: 'baixado', plano_financeiro_nome: 'Vendas', empresa_nome: '1 - Empresa Um' });
		expect(data[4].pessoa_nome).toBe('Energia Gama');
		expect(subtotais['pagamentos|']).toMatchObject({ nome: '(Sem centro de custo)', valor: 200 });
		expect(subtotais['recebimentos|1']).toMatchObject({ nome: 'Matriz', valor: 1000 });
	});

	test('nome fantasia em destaque e busca pelo texto refazem os totais', async () => {
		const r = await chamar(ctrl.listar, { ...PERIODO, nome: 'F', texto: 'beta' });
		expect(r.corpo.data.map((t) => t.pessoa_nome)).toEqual(['Beta', 'Beta']);
		expect(r.corpo.resumo.pagamentos.valor).toBe(100);
		expect(r.corpo.resumo.recebimentos.valor).toBe(0);
	});

	test('filtro de centro: só as partes do rateio que atendem entram', async () => {
		mockBanco({ receberLinhas: [], pagarLinhas: [PAGAR[0]] });
		const r = await chamar(ctrl.listar, { ...PERIODO, centros: '1', tipo: 'sintetico' });
		expect(sqlDe('ct_pagar ct_pagar').repl.centros).toEqual([1]);
		expect(r.corpo.data).toHaveLength(1);
		expect(r.corpo.data[0]).toMatchObject({ nome: 'Matriz' });
		expect(r.corpo.data[0].pagamentos.valor).toBe(60);
	});

	test('acima do limite de títulos: 422', async () => {
		const rt = require('../../services/financeiro/relatorio_titulos');
		db.query.mockImplementation(async (sql) => (semEspacos(sql).includes('ct_receb ct_receb') ? { length: rt.LIMITE_LINHAS + 1 } : []));
		const r = await chamar(ctrl.listar, PERIODO);
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toContain('passa de');
	});

	test('cache: a segunda chamada com os mesmos filtros não consulta de novo', async () => {
		await chamar(ctrl.listar, PERIODO);
		const chamadas = db.query.mock.calls.length;
		await chamar(ctrl.listar, { ...PERIODO, offset: '2' });
		expect(db.query.mock.calls.length).toBe(chamadas + 1); // só o parâmetro EXIBIR_NOME_CLI_FOR
	});
});
