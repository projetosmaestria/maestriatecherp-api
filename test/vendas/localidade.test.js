/*
 * Testes das localidades (services/vendas/localidade), sem banco e sem internet: conferência da tela, chave interna,
 * plano da conferência com o IBGE e a busca na lista oficial (simulada). O fluxo gravado (nova, repetida, alteração,
 * exclusão em uso, conferência aplicada) foi testado no banco real.
 * Rodar: npx jest test/vendas/localidade
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x' }));

const regras = require('../../services/vendas/localidade/regras');
const ibge = require('../../services/vendas/localidade/ibge');
const catalogo = require('../../services/vendas/localidade/catalogo');
const { compilar } = require('../../utils/filtro_avancado');

const OFICIAIS = [
	{ 'municipio-id': 4314548, 'municipio-nome': 'Pinto Bandeira', 'UF-sigla': 'RS' },
	{ 'municipio-id': 4314902, 'municipio-nome': 'Porto Alegre', 'UF-sigla': 'RS' },
	{ 'municipio-id': 2306306, 'municipio-nome': 'Itapajé', 'UF-sigla': 'CE' },
	{ 'municipio-id': 4115200, 'municipio-nome': 'Maringá', 'UF-sigla': 'PR' },
	...Array.from({ length: 5000 }, (_, i) => ({ 'municipio-id': 5300000 + i, 'municipio-nome': `Cidade ${i}`, 'UF-sigla': 'DF' })),
];

describe('conferência da tela', () => {
	test('nova: nome em maiúsculas, IBGE com 7 dígitos começando pelo estado, chave interna tirada do IBGE', () => {
		expect(regras.normalizar({ nome: ' pinto  bandeira ', ibge: '4314548', localidade: 'CAPITAL', distancia_km: '1.250,5' }, { novo: true, ufCodigo: '43' }))
			.toEqual({ NOME: 'PINTO BANDEIRA', CODIGO_IBGE: '4314548', UF: '43', CODIGO: '1454', DIGITO: '8', CAPITAL_INTERIOR: 'CAPITAL', DISTANCIA_KM: 1250.5 });
	});
	test('todos os problemas de uma vez; o exterior não é recadastrado', () => {
		expect(() => regras.normalizar({ nome: '', ibge: '4314548' }, { novo: true, ufCodigo: '42' })).toThrow('Informe o nome. O código IBGE de um município deste estado começa por 42.');
		expect(() => regras.normalizar({ nome: 'X', ibge: '9999999' }, { novo: true, ufCodigo: '99' })).toThrow('exterior');
		expect(() => regras.normalizar({ nome: 'X', ibge: '123' }, { novo: true, ufCodigo: '43' })).toThrow('7 dígitos');
	});
	test('alteração: só localidade e distância; sem a coluna de distância ela não vai', () => {
		expect(regras.normalizar({ nome: 'IGNORADO', localidade: 'X', distancia_km: '' }, { novo: false })).toEqual({ CAPITAL_INTERIOR: 'INTERIOR', DISTANCIA_KM: null });
		expect(regras.normalizar({ distancia_km: '10' }, { novo: false, temDistancia: false })).toEqual({ CAPITAL_INTERIOR: 'INTERIOR' });
		expect(() => regras.normalizar({ distancia_km: '-1' }, { novo: false })).toThrow('distância');
	});
});

describe('conferência com o IBGE', () => {
	const locais = [
		{ ID: 1, NOME: 'PORTO ALEGRE', CODIGO_IBGE: '4314902', CAPITAL_INTERIOR: 'INTERIOR', SIGLA: 'RS' },
		{ ID: 2, NOME: 'ITAPAGÉ', CODIGO_IBGE: '2306306', CAPITAL_INTERIOR: 'INTERIOR', SIGLA: 'CE' },
		{ ID: 3, NOME: 'MARINGA', CODIGO_IBGE: '4115200', CAPITAL_INTERIOR: 'CAPITAL', SIGLA: 'PR' },
		{ ID: 4, NOME: 'EXTERIOR', CODIGO_IBGE: '9999999', CAPITAL_INTERIOR: 'INTERIOR', SIGLA: 'EX' },
		{ ID: 5, NOME: 'ROÇAS NOVAS', CODIGO_IBGE: '0', CAPITAL_INTERIOR: 'INTERIOR', SIGLA: '' },
	];
	const oficiais = OFICIAIS.slice(0, 4).map((m) => ({ ibge: String(m['municipio-id']), nome: m['municipio-nome'], uf: m['UF-sigla'] }));

	test('faltam, nomes (com "só grafia"), capitais e códigos desconhecidos; o exterior fica de fora', () => {
		const p = regras.planejarConferencia(locais, oficiais);
		expect(p.faltam).toEqual([{ ibge: '4314548', nome: 'PINTO BANDEIRA', uf: 'RS', capital: false }]);
		expect(p.nomes).toEqual([
			{ id: 2, ibge: '2306306', uf: 'CE', atual: 'ITAPAGÉ', oficial: 'ITAPAJÉ', so_grafia: false },
			{ id: 3, ibge: '4115200', uf: 'PR', atual: 'MARINGA', oficial: 'MARINGÁ', so_grafia: true },
		]);
		expect(p.capitais).toEqual([
			{ id: 1, ibge: '4314902', uf: 'RS', nome: 'PORTO ALEGRE', para: 'CAPITAL' },
			{ id: 3, ibge: '4115200', uf: 'PR', nome: 'MARINGA', para: 'INTERIOR' },
		]);
		expect(p.fora_ibge).toEqual([{ id: 5, nome: 'ROÇAS NOVAS', ibge: '0', uf: '' }]);
	});
});

describe('lista do IBGE', () => {
	beforeEach(() => ibge.limparCache());
	test('busca por UF e palavras sem acento; guarda em memória', async () => {
		const obter = jest.fn().mockResolvedValue(OFICIAIS);
		expect(await ibge.buscar('CE', 'itapaje', { obter })).toEqual([{ ibge: '2306306', nome: 'ITAPAJÉ', uf: 'CE', capital: false }]);
		expect((await ibge.buscar('RS', 'porto', { obter }))[0]).toMatchObject({ nome: 'PORTO ALEGRE', capital: true });
		expect(obter).toHaveBeenCalledTimes(1);
	});
	test('sem internet ou lista incompleta: 503', async () => {
		await expect(ibge.lista({ obter: () => Promise.reject(new Error('offline')) })).rejects.toMatchObject({ status: 503 });
		await expect(ibge.lista({ obter: () => Promise.resolve(OFICIAIS.slice(0, 10)) })).rejects.toMatchObject({ status: 503 });
	});
});

describe('catálogo', () => {
	test('toda coluna que ordena tem a expressão; os filtros prontos compilam; sem a coluna, a distância some', () => {
		for (const c of Object.values(catalogo.colunas())) if (c.ordem) expect(catalogo.ORDENACOES[c.ordem]).toBeDefined();
		for (const a of catalogo.ATALHOS) expect(compilar(a.definicao, catalogo.campos()).sql).toBeTruthy();
		expect(catalogo.campos({ distancia: false }).distancia_km).toBeUndefined();
		expect(catalogo.colunas({ distancia: false }).distancia_km).toBeUndefined();
	});
});
