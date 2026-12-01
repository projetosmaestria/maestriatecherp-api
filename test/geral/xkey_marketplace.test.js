/*
 * Testes dos cadastros do Xkey Marketplace (services/geral/xkey_marketplace), sem banco: normalização pela definição
 * (padrões e obrigatórios do desktop), busca por texto, catálogos gerados (filtro, colunas, formulário) e os usos.
 * A listagem, a gravação e a exclusão foram testadas no banco real. Rodar: npx jest test/geral/xkey_marketplace
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const { definicao, DEFINICOES } = require('../../services/geral/xkey_marketplace/definicoes');
const regras = require('../../services/geral/xkey_marketplace/regras');
const cat = require('../../services/geral/xkey_marketplace/catalogo');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const hoje = new Date(2026, 10, 19);

describe('normalizar', () => {
	test('categoria: padrões do desktop (ativo SIM, data de hoje) e obrigatória a descrição', () => {
		expect(regras.normalizar(definicao('categorias'), { descricao: ' Eletrônicos ' }, { hoje })).toEqual({
			valores: { DESCRICAO: 'Eletrônicos', ATIVO: 'S', PLUG4MARKET_ID: '', DATA_CADASTRO: '2026-11-19' }, referencias: [],
		});
		expect(falha(() => regras.normalizar(definicao('categorias'), {}, { hoje })).message).toBe('Informe descrição.');
		expect(falha(() => regras.normalizar(definicao('categorias'), { descricao: 'x'.repeat(51) }, { hoje })).message).toMatch(/no máximo 50/);
	});
	test('subcategoria: categoria obrigatória vira referência a conferir', () => {
		const r = regras.normalizar(definicao('subcategorias'), { categoria: '3', descricao: 'Fones', ativo: 'N', data_cadastro: '2026-01-02' }, { hoje });
		expect(r.valores).toMatchObject({ CATEGORIA_PLUG4MARKET_ID: 3, ATIVO: 'N', DATA_CADASTRO: '2026-01-02' });
		expect(r.referencias.map((x) => [x.chave, x.valor])).toEqual([['categoria', 3]]);
		expect(falha(() => regras.normalizar(definicao('subcategorias'), { descricao: 'x' }, { hoje })).message).toBe('Informe categoria.');
	});
	test('canal: código obrigatório, tipo de listagem e frete com os padrões do desktop, tabela opcional', () => {
		expect(regras.normalizar(definicao('canais'), { codigo_marketplace: '7', descricao: 'MERCADOLIVRE - PREMIUM', tipo_listagem: 'premium' }, { hoje }).valores).toEqual({
			CANAL_VENDA_ID: 7, DESCRICAO: 'MERCADOLIVRE - PREMIUM', ATIVO: 'S', TIPO_LISTAGEM: 'PREMIUM', TABELA_PRECO_ID: null, IMPORTAR_VALOR_FRETE_PEDIDOS: 'S',
		});
		const e = falha(() => regras.normalizar(definicao('canais'), { codigo_marketplace: 'abc', descricao: '', tipo_listagem: 'XPTO', ativo: 'talvez' }, { hoje }));
		expect(e.message).toBe('Informe descrição. Confira: Código Xkey Marketplace, Ativo, Tipo de listagem (Mercado Livre).');
		expect(falha(() => regras.normalizar(definicao('canais'), { codigo_marketplace: '0', descricao: 'x' }, { hoje })).message).toMatch(/código xkey marketplace/);
	});
});

test('busca: cada palavra precisa aparecer; número também no código; curingas escapados', () => {
	const c = regras.condicoesTexto(definicao('subcategorias'), 'fone 12 50%');
	expect(c.sql).toBe('(x.DESCRICAO LIKE :t0 OR c.DESCRICAO LIKE :t0) AND (x.DESCRICAO LIKE :t1 OR c.DESCRICAO LIKE :t1 OR x.ID = :n1) AND (x.DESCRICAO LIKE :t2 OR c.DESCRICAO LIKE :t2)');
	expect(c.params).toEqual({ t0: '%fone%', t1: '%12%', n1: 12, t2: '%50\\%%' });
	expect(regras.condicoesTexto(definicao('canais'), '7').sql).toMatch(/x.CANAL_VENDA_ID = :n0/);
	expect(regras.condicoesTexto(definicao('canais'), '').sql).toBe('');
});

describe('catálogos', () => {
	test('filtro avançado: campos da definição, opções do tipo de listagem e uso só com as tabelas do banco', () => {
		const def = definicao('canais');
		const campos = cat.campos(def, def.usos().slice(0, 2));
		expect(campos.tipo_listagem).toMatchObject({ tipo: 'lista', valorTexto: true, opcoes: [{ valor: 'NENHUM', rotulo: 'Nenhum' }, { valor: 'CLASSICO', rotulo: 'Clássico' }, { valor: 'PREMIUM', rotulo: 'Premium' }] });
		expect(Object.keys(campos).filter((k) => k.startsWith('uso_'))).toEqual(['uso_integracoes', 'uso_faturamentos']);
		expect(campos.em_uso.sql).toMatch(/integracao_plug4market_canais.*OR.*faturamento_pedido_plug4market/);
		expect(cat.campos(definicao('subcategorias'), []).em_uso).toBeUndefined();
	});
	test('colunas e formulário de cada cadastro; ordem pela referência usa o nome', () => {
		for (const def of Object.values(DEFINICOES)) {
			const col = cat.colunas(def, def.usos());
			expect(col.descricao.fixa).toBe(true);
			expect(Object.keys(cat.ordenacoes(def))).toEqual(['codigo', ...Object.keys(def.campos)]);
		}
		expect(cat.ordenacoes(definicao('subcategorias')).categoria).toBe('c.DESCRICAO');
		expect(cat.formulario(definicao('subcategorias'))[0]).toEqual({ chave: 'categoria', rotulo: 'Categoria', tipo: 'referencia', obrigatorio: true, max: null, ajuda: '', padrao: null, opcoes: null, referencia: 'categorias' });
	});
	test('usos: a categoria pelas subcategorias; o canal pelo ID (não pelo código do marketplace)', () => {
		expect(definicao('categorias').usos().map((u) => u.chave)).toEqual(['subcategorias']);
		expect(definicao('canais').usos().every((u) => /u.CANAL_VENDA_ID = x.ID/.test(u.sql))).toBe(true);
		expect(definicao('canais').permissoes).toEqual({ acessar: '489.01', novo: '489.02', alterar: '489.03', excluir: '489.04' });
		expect(definicao('categorias').permissoes).toBeNull();
	});
});
