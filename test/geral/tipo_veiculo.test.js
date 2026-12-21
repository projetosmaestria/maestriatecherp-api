/*
 * Testes dos tipos de veículo (services/geral/tipo_veiculo), sem banco: normalização do que a tela manda e o catálogo
 * da grid/filtro avançado (com e sem a coluna VALOR_KM). O fluxo gravado (novo, repetido, alteração, exclusão, tipo em
 * uso) foi testado no banco real com tipos TESTE.
 * Rodar: npx jest test/geral/tipo_veiculo
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const o = f(); return () => o; } }));

const regras = require('../../services/geral/tipo_veiculo/regras');
const catalogo = require('../../services/geral/tipo_veiculo/catalogo');
const { compilar } = require('../../utils/filtro_avancado');

describe('normalizar', () => {
	test('descrição em maiúsculas, sem espaços repetidos; valor por km com 2 casas', () => {
		expect(regras.normalizar({ descricao: '  carreta   ls ', valor_km: '17,505' })).toEqual({ DESCRICAO: 'CARRETA LS', VALOR_KM: 17.51, ATIVO: 'S' });
	});

	test('valor por km vazio vale zero, como no desktop', () => {
		expect(regras.normalizar({ descricao: 'TOCO' }).VALOR_KM).toBe(0);
		expect(regras.normalizar({ descricao: 'TOCO', valor_km: 13.5 }).VALOR_KM).toBe(13.5);
	});

	test('descrição obrigatória e até 50 caracteres', () => {
		expect(() => regras.normalizar({ descricao: ' ' })).toThrow('Informe a descrição');
		expect(() => regras.normalizar({ descricao: 'X'.repeat(51) })).toThrow('até 50');
	});

	test('ativo: padrão S; N, false ou "n" desativam', () => {
		expect(regras.normalizar({ descricao: 'VANDERLEIA', ativo: 'N' }).ATIVO).toBe('N');
		expect(regras.normalizar({ descricao: 'VANDERLEIA', ativo: false }).ATIVO).toBe('N');
		expect(regras.normalizar({ descricao: 'VANDERLEIA', ativo: true }).ATIVO).toBe('S');
		expect(regras.normalizar({ descricao: 'VANDERLEIA', ativo: 's' }).ATIVO).toBe('S');
	});

	test('valor por km negativo ou inválido é recusado; junta os problemas', () => {
		expect(() => regras.normalizar({ descricao: 'TRUCK', valor_km: '-1' })).toThrow('valor por km');
		try {
			regras.normalizar({ descricao: '', valor_km: 'abc' });
			throw new Error('não recusou');
		} catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes.length).toBe(2);
		}
	});
});

describe('catálogo', () => {
	test('colunas padrão; sem VALOR_KM a coluna sai', () => {
		const padrao = (c) => Object.keys(c).filter((k) => c[k].padrao);
		expect(padrao(catalogo.colunas())).toEqual(['codigo', 'descricao', 'valor_km', 'uso']);
		expect(padrao(catalogo.colunas({ ...catalogo.COMPLETO, valorKm: false }))).toEqual(['codigo', 'descricao', 'uso']);
		expect(catalogo.campos({ ...catalogo.COMPLETO, valorKm: false }).valor_km).toBeUndefined();
	});

	test('Ativo: coluna opcional e campo do filtro; sem a coluna no banco, saem', () => {
		expect(catalogo.colunas().ativo).toMatchObject({ tipo: 'sn', dado: 'ativo' });
		expect(catalogo.colunas().ativo.padrao).toBeFalsy();
		expect(catalogo.campos().ativo.tipo).toBe('sn');
		expect(catalogo.colunas({ ...catalogo.COMPLETO, ativo: false }).ativo).toBeUndefined();
		expect(catalogo.campos({ ...catalogo.COMPLETO, ativo: false }).ativo).toBeUndefined();
	});

	test('banco antigo: o uso só olha as tabelas que existem', () => {
		const antigo = { valorKm: false, veiculos: true, previsoes: false, cargas: false };
		const c = catalogo.campos(antigo);
		expect(Object.keys(c)).toEqual(['codigo', 'descricao', 'veiculos', 'em_uso']);
		expect(c.em_uso.sql).not.toContain('previsao_viagem_orcamento');
		expect(catalogo.EM_USO({})).toBe('FALSE');
	});

	test('filtro avançado: em uso olha veículos, previsões e cargas', () => {
		const sql = compilar({ op: 'E', itens: [{ campo: 'em_uso', operador: 'sim' }] }, catalogo.campos(), { permitido: () => true }).sql;
		['cad_veic', 'previsao_viagem_orcamento', 'carga_produto_tipoveiculo'].forEach((t) => expect(sql).toContain(t));
	});

	test('atalhos usam só campos do catálogo', () => {
		const campos = catalogo.campos();
		catalogo.ATALHOS.forEach((a) => a.definicao.itens.forEach((i) => expect(campos[i.campo]).toBeDefined()));
	});
});
