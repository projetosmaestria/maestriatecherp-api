/*
 * Pendências de integração dos cadastros auxiliares de produtos (services/geral/cadastro_integracoes.js) e catálogos
 * de colunas e filtro avançado das cinco listagens (marca_filtros, grupo_filtros, subgrupo_filtros,
 * categoria_filtros, unidade_medida_filtros), sem banco. Confere as regras do desktop (uFuncoesIntegracoes.pas):
 * só o registro "Site", Wapstore/Tray/Tray Corp só sem o código delas, prioridades, VALOR, a exclusão na Mercos,
 * que falha na fila não derruba a gravação, e que cada campo e coluna dos catálogos compila.
 * Rodar: npx jest test/geral/cadastro_integracoes
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 2 })) }));

const publico = require('../../databases/sq_publico');
const servico = require('../../services/geral/cadastro_integracoes');
const { compilar, OPERADORES } = require('../../utils/filtro_avancado');

// Empresas por integração (a consulta é reconhecida pela tabela/coluna da flag)
let ativas = {};
const FLAGS = {
	MKX: /INTEGRACAO_MKX/, MERCOS: /integracao_mercos/, VIRTUEMART: /INTEGRACAO_VIRTUEMART_ATIVA/, MAGENTO: /INTEGRACAO_MAGENTO_ATIVA/,
	MAGENTO2: /integracao_magento2/, WAPSTORE: /integracao_wapstore/, INTEGRA_COMMERCE: /integracao_integracommerce/,
	ANYMARKET: /integracao_anymarket/, TRAYCORP: /integracao_traycorp/, TRAY: /integracao_tray /, POSCONTROLE: /integracao_poscontrole/,
};
beforeEach(() => {
	jest.clearAllMocks();
	ativas = {};
	publico.query.mockImplementation(async (sql) => {
		for (const [api, re] of Object.entries(FLAGS)) if (re.test(sql + ' ')) return (ativas[api] || []).map((empresa) => ({ empresa }));
		return [];
	});
});
const todas = (...empresas) => Object.keys(FLAGS).forEach((api) => { ativas[api] = empresas; });

describe('pendências ao gravar', () => {
	test('registro sem "Site" não vai para nenhuma integração', async () => {
		todas(1);
		expect(await servico.linhas('GRUPO_PRODUTO', { ID_OBJETO: 5, NO_SITE: 'N' })).toEqual([]);
	});

	test('marca: as sete integrações do desktop, com as prioridades e a Tray Corp com o código em VALOR', async () => {
		todas(1);
		ativas.VIRTUEMART = [2];
		const linhas = await servico.linhas('MARCA_PRODUTO', { ID_OBJETO: 9, NO_SITE: 'S' });
		const mapa = Object.fromEntries(linhas.map((l) => [l.api, l]));
		expect(Object.keys(mapa).sort()).toEqual(['ANYMARKET', 'MAGENTO', 'MAGENTO2', 'MKX', 'TRAYCORP', 'VIRTUEMART', 'WAPSTORE']);
		expect(mapa.MKX.prioridade).toBe(1);
		expect(mapa.WAPSTORE.prioridade).toBe(4);
		expect(mapa.ANYMARKET.prioridade).toBe(5);
		expect(mapa.TRAYCORP).toMatchObject({ prioridade: 4, valor: '9' });
		expect(mapa.VIRTUEMART.empresa).toBe(2);   // empresa do login
		expect(mapa.MKX.valor).toBe('');
	});

	test('grupo: onze integrações (com Mercos, XKEY PDV e Magento 2); Wapstore/Tray/Tray Corp só sem o código delas', async () => {
		todas(1);
		let apis = (await servico.linhas('GRUPO_PRODUTO', { ID_OBJETO: 5, NO_SITE: 'S' })).map((l) => l.api).sort();
		expect(apis).toEqual(['ANYMARKET', 'INTEGRA_COMMERCE', 'MAGENTO', 'MAGENTO2', 'MERCOS', 'MKX', 'POSCONTROLE', 'TRAY', 'TRAYCORP', 'VIRTUEMART', 'WAPSTORE']);
		apis = (await servico.linhas('GRUPO_PRODUTO', { ID_OBJETO: 5, NO_SITE: 'S', WAPSTORE_ID: 3, TRAY_ID: 4, TRAYCORP_ID: 5, INTEGRADO_INTEGRACOMMERCE: 'S' })).map((l) => l.api);
		expect(apis).not.toEqual(expect.arrayContaining(['WAPSTORE']));
		expect(apis).not.toContain('TRAY');
		expect(apis).not.toContain('TRAYCORP');
		expect(apis).not.toContain('INTEGRA_COMMERCE');
	});

	test('subgrupo: pelo ID, sem o XKEY PDV, Mercos na prioridade 12', async () => {
		todas(3);
		const linhas = await servico.linhas('SUBGRUPO_PRODUTO', { ID_OBJETO: 40, NO_SITE: 'S' });
		expect(linhas.map((l) => l.api)).not.toContain('POSCONTROLE');
		expect(linhas.find((l) => l.api === 'MERCOS')).toMatchObject({ prioridade: 12, id: 40, empresa: 3 });
		// Magento 2 (etapa 6 da integração): subcategoria na prioridade 3, pelo ID do subgrupo; grupo na 2
		expect(linhas.find((l) => l.api === 'MAGENTO2')).toMatchObject({ prioridade: 3, id: 40, empresa: 3, objeto: 'SUBGRUPO_PRODUTO' });
		expect((await servico.linhas('GRUPO_PRODUTO', { ID_OBJETO: 5, NO_SITE: 'S' })).find((l) => l.api === 'MAGENTO2')).toMatchObject({ prioridade: 2, id: 5 });
		expect((await servico.linhas('GRUPO_PRODUTO', { ID_OBJETO: 5, NO_SITE: 'N' })).some((l) => l.api === 'MAGENTO2')).toBe(false);
	});

	test('categoria: só a AnyMarket, prioridade 6', async () => {
		todas(1, 2);
		const linhas = await servico.linhas('CATEGORIA_PRODUTO', { ID_OBJETO: 4, NO_SITE: 'S' });
		expect(linhas).toEqual([
			{ objeto: 'CATEGORIA_PRODUTO', api: 'ANYMARKET', prioridade: 6, empresa: 1, id: 4, valor: '' },
			{ objeto: 'CATEGORIA_PRODUTO', api: 'ANYMARKET', prioridade: 6, empresa: 2, id: 4, valor: '' },
		]);
	});

	test('grava em pendencias_integracao renovando a data da que já está na fila', async () => {
		ativas.ANYMARKET = [1];
		expect(await servico.pendencias('CATEGORIA_PRODUTO', { ID_OBJETO: 4, NO_SITE: 'S' })).toBe(1);
		const [sql, opcoes] = publico.query.mock.calls.find(([s]) => /INSERT INTO/.test(s));
		expect(sql).toMatch(/teste_principal\.pendencias_integracao/);
		expect(sql).toMatch(/ON DUPLICATE KEY UPDATE DATA_CADASTRO/);
		expect(opcoes.replacements).toEqual([4, 'CATEGORIA_PRODUTO', 'ANYMARKET', 1, 6, '']);
	});

	test('base sem a tabela da integração: ignorada; erro ao gravar não derruba a gravação do cadastro', async () => {
		publico.query.mockImplementation(async (sql) => {
			if (/integracao_anymarket/.test(sql)) throw Object.assign(new Error('x'), { original: { code: 'ER_NO_SUCH_TABLE' } });
			return [];
		});
		expect(await servico.pendencias('CATEGORIA_PRODUTO', { ID_OBJETO: 4, NO_SITE: 'S' })).toBe(0);
		publico.query.mockImplementation(async () => { throw new Error('banco fora'); });
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		await expect(servico.pendencias('GRUPO_PRODUTO', { ID_OBJETO: 5, NO_SITE: 'S' })).resolves.toBe(0);
		erro.mockRestore();
	});
});

describe('pendências ao excluir', () => {
	test('grupo/subgrupo com código na Mercos: pendência com o código em VALOR, mesmo sem "Site"', async () => {
		ativas.MERCOS = [1];
		expect(await servico.pendenciasExclusao('GRUPO_PRODUTO', { ID_OBJETO: 5, MERCOS_ID: 321 })).toBe(1);
		const [, opcoes] = publico.query.mock.calls.find(([s]) => /INSERT INTO/.test(s));
		expect(opcoes.replacements).toEqual([5, 'GRUPO_PRODUTO', 'MERCOS', 1, 11, '321']);
	});

	test('sem código na Mercos ou outro objeto: nada', async () => {
		ativas.MERCOS = [1];
		expect(await servico.pendenciasExclusao('GRUPO_PRODUTO', { ID_OBJETO: 5, MERCOS_ID: 0 })).toBe(0);
		expect(await servico.pendenciasExclusao('MARCA_PRODUTO', { ID_OBJETO: 5, MERCOS_ID: 9 })).toBe(0);
	});
});

// ---- Catálogos das listagens ----
const CATALOGOS = [
	['marca', require('../../controllers/geral/marca_filtros')],
	['grupo', require('../../controllers/geral/grupo_filtros')],
	['subgrupo', require('../../controllers/geral/subgrupo_filtros')],
	['categoria', require('../../controllers/geral/categoria_filtros')],
	['unidade', require('../../controllers/compra/unidade_medida_filtros')],
];
const VALOR = { texto: 'abc', numero: 1, data: '2026-01-01', lista: ['1'], sn: undefined };

describe.each(CATALOGOS)('catálogo de %s', (_n, f) => {
	test('cada campo do filtro avançado compila com um operador do seu tipo', () => {
		for (const [chave, campo] of Object.entries(f.campos())) {
			const operador = Object.keys(OPERADORES[campo.tipo])[0];
			const r = compilar({ op: 'E', itens: [{ campo: chave, operador, valor: VALOR[campo.tipo] }] }, f.campos());
			expect(r.sql).toBeTruthy();
		}
	});

	test('filtros prontos são válidos', () => {
		for (const a of f.ATALHOS) expect(() => compilar(a.definicao, f.campos())).not.toThrow();
	});

	test('colunas: uma fixa, as padrão com dado e ordem, as opcionais com dado ou sql; nada de código de integração', () => {
		const colunas = f.colunas();
		expect(Object.values(colunas).filter((c) => c.fixa)).toHaveLength(1);
		for (const [chave, c] of Object.entries(colunas)) {
			expect(c.dado || c.sql).toBeTruthy();
			if (c.padrao) expect(c.ordem).toBeTruthy();
			expect(chave).not.toMatch(/_id$|wapstore|vtex|plug4market|poscontrole/);
		}
		expect(Object.keys(f.campos()).join(',')).not.toMatch(/wapstore|vtex|plug4market|poscontrole/);
	});

	test('"sem uso" e as contagens de uso estão no filtro avançado', () => {
		const campos = f.campos();
		expect(campos.sem_uso.tipo).toBe('sn');
		expect(campos.produtos.tipo).toBe('numero');
		expect(campos.produtos_ativos.tipo).toBe('numero');
	});
});

test('colunas padrão aprovadas para cada tela', () => {
	const padrao = (f) => Object.entries(f.colunas()).filter(([, c]) => c.padrao).map(([k]) => k);
	expect(padrao(CATALOGOS[0][1])).toEqual(['codigo', 'descricao', 'produtos', 'ativo']);
	expect(padrao(CATALOGOS[1][1])).toEqual(['codigo', 'nome', 'produtos', 'subgrupos', 'ativo']);
	expect(padrao(CATALOGOS[2][1])).toEqual(['grupo', 'codigo', 'descricao', 'produtos', 'ativo']);
	expect(padrao(CATALOGOS[3][1])).toEqual(['codigo', 'descricao', 'produtos', 'ativo']);
	expect(padrao(CATALOGOS[4][1])).toEqual(['sigla', 'descricao', 'produtos', 'ativo']);
});

test('Produtos tem os campos e colunas usados pelos atalhos "Produtos deste(a) ..."', () => {
	const produtos = require('../../controllers/compra/produto_filtros');
	for (const campo of ['marca', 'grupo', 'subgrupo', 'categoria', 'unidade_medida']) expect(produtos.CAMPOS[campo]).toBeDefined();
	for (const coluna of ['marca', 'grupo', 'categoria', 'unidade_medida']) expect(produtos.COLUNAS[coluna]).toBeDefined();
	const r = compilar({ op: 'E', itens: [{ campo: 'unidade_medida', operador: 'em', valor: ['5'] }] }, produtos.CAMPOS);
	expect(r.sql).toMatch(/um\.CODUNID IN/);
});
