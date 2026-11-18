/*
 * Testes dos itens da NBS (services/geral/item_servico_nbs), sem banco: código NBS (formato oficial a partir dos dígitos,
 * níveis e níveis acima), conferência do que a tela manda, o log e o catálogo da grid/filtro avançado.
 * Rodar: npx jest test/geral/item_servico_nbs
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/geral/item_servico_nbs/regras');
const catalogo = require('../../services/geral/item_servico_nbs/catalogo');
const { paraLog } = require('../../controllers/geral/item_servico_nbs');
const { compilar } = require('../../utils/filtro_avancado');

describe('código NBS', () => {
	test('formato oficial a partir dos dígitos, em cada nível', () => {
		expect(['1', '101', '10101', '101011', '1010111', '10401111', '101011100'].map(regras.codigoNbs)).toEqual(['1', '1.01', '1.0101', '1.0101.1', '1.0101.11', '1.0401.11.1', '1.0101.11.00']);
		expect(regras.codigoNbs('1.0101.11.00')).toBe('1.0101.11.00');
		expect(regras.codigoNbs(' 1.01.01.11.00 ')).toBe('1.0101.11.00');
	});

	test('quantidade de dígitos fora dos níveis ou letras: inválido', () => {
		expect(['', '12', '1234', '1234567890', '1.0A01', '1-0101'].map(regras.codigoNbs)).toEqual(['', '', '', '', '', '']);
	});

	test('nível e níveis acima', () => {
		expect(regras.nivel('1.0101.11.00')).toEqual({ digitos: 9, nome: 'Item' });
		expect(regras.nivel('1.01').nome).toBe('Capítulo');
		expect(regras.nivel('1.01.0')).toBeNull();
		expect(regras.ancestrais('1.0401.11.11')).toEqual(['1', '104', '10401', '104011', '1040111', '10401111']);
		expect(regras.ancestrais('1')).toEqual([]);
	});
});

describe('normalizar', () => {
	test('novo: código no formato oficial e descrição sem espaços sobrando', () => {
		expect(regras.normalizar({ codigo_servico_nbs: '101011100', descricao: '  Serviços  de construção ' })).toEqual({ CODIGO_SERVICO_NBS: '1.0101.11.00', DESCRICAO: 'Serviços de construção' });
	});

	test('alteração: só a descrição (o código não muda, como no desktop)', () => {
		expect(regras.normalizar({ codigo_servico_nbs: 'x', descricao: 'Nova' }, { novo: false })).toEqual({ DESCRICAO: 'Nova' });
	});

	test('código inválido, descrição vazia ou maior que a coluna', () => {
		expect(() => regras.normalizar({ codigo_servico_nbs: '12', descricao: 'x' })).toThrow('1, 3, 5, 6, 7, 8 ou 9 dígitos');
		expect(() => regras.normalizar({ codigo_servico_nbs: '1', descricao: ' ' })).toThrow('Informe a descrição');
		expect(() => regras.normalizar({ codigo_servico_nbs: '1', descricao: 'x'.repeat(11) }, { tamanhoDescricao: 10 })).toThrow('vai até 10 caracteres');
	});
});

test('log: código e descrição', () => {
	expect(paraLog({ id: 3, codigo_servico_nbs: '1.01', descricao: 'X', usos: [] })).toEqual({ codigo_servico_nbs: '1.01', descricao: 'X' });
	expect(paraLog(null)).toBeNull();
});

test('catálogo: o nível pelos dígitos, colunas e filtros prontos compilam', () => {
	expect(catalogo.NIVEL).toContain("WHEN 9 THEN '9'");
	const campos = catalogo.campos();
	for (const a of catalogo.ATALHOS) expect(() => compilar(JSON.stringify(a.definicao), campos, { permitido: () => true })).not.toThrow();
	expect(catalogo.opcoesFiltro().nivel.map((o) => o.valor)).toEqual(['1', '3', '5', '6', '7', '8', '9', '0']);
	expect(Object.keys(catalogo.colunas())).toEqual(['codigo_nbs', 'descricao', 'nivel', 'id']);
});
