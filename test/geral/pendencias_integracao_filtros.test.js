/*
 * Pendências de integração — filtro avançado e colunas da grid (sem banco e sem rede):
 *   controllers/geral/pendencias_integracao_filtros.js   catálogos CAMPOS/COLUNAS e filtros prontos
 *   controllers/geral/pendencias_integracao.js           avancado (422 se inválido), somente_total=1, ordem pelas colunas,
 *                                                        GET /filtros (403 sem permissão)
 * Rodar: npx jest test/geral/pendencias_integracao_filtros.test.js
 */
const mockExecutadas = [];
let mockResposta = () => [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, o = {}) => { mockExecutadas.push({ sql, repl: o.replacements || {} }); return mockResposta(sql); }),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, banco: (n) => `teste_${n}`, prefixo: () => 'teste',
	porEmpresa: (f) => { const o = f(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, col) => ` AND ${col} IN (1)`) }));
jest.mock('../../services/financeiro/projuris/fila', () => ({ processar: jest.fn() }));

const helper = require('../../utils/helper.util');
const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const f = require('../../controllers/geral/pendencias_integracao_filtros');
const pendencias = require('../../controllers/geral/pendencias_integracao');

function pedir(fn, req) {
	return new Promise((ok) => {
		const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
		Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
	});
}

beforeEach(() => {
	mockExecutadas.length = 0;
	mockResposta = (sql) => (/COUNT\(\*\)/.test(sql) ? [{ total: 4 }] : []);
	helper.verificarPermissao.mockImplementation(async () => true);
});

describe('Catálogos', () => {
	test('todos os filtros prontos compilam pelo catálogo', () => {
		for (const a of f.ATALHOS) expect(compilar(a.definicao, f.campos()).sql).toBeTruthy();
	});

	test('colunas padrão repetem a grid anterior, com o registro fixo', () => {
		expect(colunasGrid.colunasPadrao(f.colunas())).toEqual(['integracao', 'registro', 'empresa', 'data_cadastro', 'situacao', 'data_integracao', 'mensagem']);
		expect(colunasGrid.colunasValidas(f.colunas(), 'valor,xyz')).toEqual(['registro', 'valor']);
	});

	test('toda coluna ordenável tem ordenação na listagem', () => {
		const { ORDEM } = pendencias._interno;
		for (const c of Object.values(f.colunas())) if (c.ordem) expect(ORDEM[c.ordem]).toBeTruthy();
	});

	test('campo fora do catálogo é recusado', () => {
		expect(() => compilar({ op: 'E', itens: [{ campo: 'p.ID; DROP', operador: 'igual', valor: 1 }] }, f.campos())).toThrow();
	});
});

describe('Listagem', () => {
	test('avancado entra no WHERE com os valores como parâmetros, junto da filial liberada', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'integracao', operador: 'em', valor: ['PROJURIS'] }, { campo: 'mensagem', operador: 'contem', valor: "x' OR 1=1" }] });
		const r = await pedir(pendencias.listar, { query: { avancado, somente_total: '1' } });
		expect(r).toEqual({ status: 200, corpo: { total: 4 } });
		expect(mockExecutadas).toHaveLength(1);
		const { sql, repl } = mockExecutadas[0];
		expect(sql).toContain('p.API IN (:fa0)');
		expect(sql).toContain('p.EMPRESA_ID IN (1)');
		expect(sql).not.toContain('OR 1=1');
		expect(repl.fa0).toEqual(['PROJURIS']);
	});

	test('filtro avançado inválido: 422 com a mensagem', async () => {
		const r = await pedir(pendencias.listar, { query: { avancado: '{"op":"E","itens":[{"campo":"xx","operador":"em","valor":[1]}]}' } });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toMatch(/desconhecido/);
	});

	test('ordem por coluna do catálogo (cliente) usa a expressão da listagem', async () => {
		await pedir(pendencias.listar, { query: { ordem: '[{"campo":"cliente","ordem":"asc"}]' } });
		expect(mockExecutadas[1].sql).toMatch(/ORDER BY IFNULL\(NULLIF\(TRIM\(cl\.APELIDO\), ''\), cl\.NOME\) ASC/);
	});
});

describe('GET /pendencias_integracao/filtros', () => {
	test('sem 433.108, 433.112 e 1014.01: 403', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const r = await pedir(pendencias.filtros, {});
		expect(r.status).toBe(403);
	});

	test('listas com as integrações, tipos e empresas que têm pendências (ProJuris sempre)', async () => {
		mockResposta = (sql) => {
			if (/DISTINCT p\.API/.test(sql)) return [{ api: 'MERCOS' }];
			if (/DISTINCT p\.OBJETO/.test(sql)) return [{ objeto: 'PRODUTO' }];
			if (/DISTINCT p\.EMPRESA_ID/.test(sql)) return [{ empresa: 1, nome: 'Matriz' }];
			return [];
		};
		const r = await pedir(pendencias.filtros, {});
		expect(r.status).toBe(200);
		const campo = (c) => r.corpo.campos.find((x) => x.campo === c);
		expect(campo('integracao').opcoes.map((o) => o.valor)).toEqual(['PROJURIS', 'DATAFRETE', 'MERCOS']);
		expect(campo('objeto').opcoes.map((o) => o.texto)).toEqual(['Título a receber', 'Produto']);
		expect(campo('empresa').opcoes).toEqual([{ valor: 1, texto: '1 - Matriz' }]);
		expect(mockExecutadas.every((e) => e.sql.includes('IN (1)'))).toBe(true);
		expect(r.corpo.atalhos.length).toBeGreaterThan(0);
	});
});
