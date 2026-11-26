/*
 * Testes da Importação de Produtos (services/vendas/importacao_produtos/regras e a conferência de permissões), sem
 * banco. A prévia e a importação foram testadas no aguia com a planilha modelo da wiki (importação em transação desfeita).
 * Rodar: npx jest test/vendas/importacao_produtos
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/importacao_produtos/regras');
const { conferirPermissoes } = require('../../services/vendas/importacao_produtos/gravacao');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
// linha do modelo da wiki (A..O)
const modelo = ['Abracadeira c/ borracha 10mm', 'Abracadeira', 513, 'BAP10', 24310, 'un', 'Unidade', 'Acessorios', 'Abracadeiras', 'FX', 8, '7326.90.90', 0, 1.99, '6,42'];

describe('números e NCM', () => {
	test('formato brasileiro e NCM com 8 dígitos', () => {
		expect(regras.numero('1.234,56')).toBe(1234.56);
		expect(regras.numero(1.76)).toBe(1.76);
		expect(regras.numero('')).toBe(0);
		expect(regras.formatarNcm('73269090')).toBe('7326.90.90');
		expect(regras.formatarNcm('7326.90.90')).toBe('7326.90.90');
		expect(regras.formatarNcm('')).toBe('');
		expect(regras.formatarNcm('7326')).toBeNull();
	});
});

describe('normalizarLinha', () => {
	test('linha do modelo: maiúsculas, códigos como texto e o tipo de produto', () => {
		const l = regras.normalizarLinha(modelo, 3);
		expect(l).toMatchObject({
			linha: 3, descricao: 'ABRACADEIRA C/ BORRACHA 10MM', identificacao1: '513', codigo_barras: '24310', unidade: 'UN', grupo: 'ACESSORIOS',
			subgrupo: 'ABRACADEIRAS', marca: 'FX', tipo: 8, tipo_nome: 'Produto para revenda', ncm: '7326.90.90', custo: 1.99, preco: 6.42, erros: [],
		});
	});
	test('sem unidade, sem grupo, tipo e NCM inválidos: erros (o desktop criava cadastro em branco)', () => {
		const l = regras.normalizarLinha(['X', '', '', '', '', '', '', '', '', '', '15', '12'], 4);
		expect(l.erros).toEqual(['sem unidade', 'sem grupo', 'tipo de produto "15" inválido (use 0 a 11)', 'NCM "12" inválido (8 dígitos)']);
	});
});

describe('lerLinhas', () => {
	test('ignora linha sem a coluna A (legenda do modelo) e acusa descrição repetida', () => {
		const linhas = regras.lerLinhas({ linhas: [modelo, [null, null, null, null, null, null, null, null, null, null, "3 = 'Material'"], modelo], numeros: [2, 3, 4] });
		expect(linhas).toHaveLength(2);
		expect(linhas[1].erros).toEqual(['descrição repetida na planilha (linha 2)']);
	});
	test('planilha vazia ou grande demais: 422', () => {
		expect(falha(() => regras.lerLinhas({ linhas: [] })).status).toBe(422);
		expect(falha(() => regras.lerLinhas({ linhas: new Array(5001).fill(modelo) })).message).toMatch(/até 5000/);
	});
});

describe('conferirPermissoes', () => {
	test('só exige grupo/subgrupo/marca quando a planilha cria', () => {
		const nada = { grupos: [], subgrupos: [], marcas: [], unidades: [{ sigla: 'UN' }] };
		expect(() => conferirPermissoes(nada, {})).not.toThrow();
		const e = falha(() => conferirPermissoes({ ...nada, marcas: [{ nome: 'FX' }] }, { grupo: true, subgrupo: true }));
		expect(e.status).toBe(403);
		expect(e.message).toMatch(/010\.02/);
	});
});
