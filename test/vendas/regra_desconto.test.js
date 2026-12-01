/*
 * Testes das regras de desconto (services/vendas/regra_desconto), sem banco: normalização do que a tela manda
 * (desconto, quantidade, validade, aplicação nos produtos e nas empresas), conflito entre regras, prioridade e o
 * catálogo da grid/filtro avançado. O fluxo gravado (nova, conflito, alteração, conferência das listas, exclusão) foi
 * testado no banco real com regras TESTE.
 * Rodar: npx jest test/vendas/regra_desconto
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '' }));

const regras = require('../../services/vendas/regra_desconto/regras');
const catalogo = require('../../services/vendas/regra_desconto/catalogo');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({ descricao: 'LEVE 3', tipo_desconto: 'PERCENTUAL', valor_desconto: '5,5', tipo_quantidade: 'ACIMA', quantidade: '2', produtos: { tipo: 'G' }, ...extra });

describe('normalizar', () => {
	test('converte a tela nas colunas; produtos gerais e todas as empresas', () => {
		const n = regras.normalizar(base());
		expect(n.colunas).toMatchObject({
			DESCRICAO: 'LEVE 3', APLICACAO_PRODUTO: 'G', SUBAPLICACAO_PRODUTO: 'P', TIPO_DESCONTO: 'PERCENTUAL', VALOR_DESCONTO: 5.5, QUANTIDADE_PRODUTOS: 2,
			TIPO_QUANTIDADE_PRODUTOS: 'ACIMA', APLICAR_PRODUTOS: 'TODOS', VALIDADE_DESCONTO: 'INDEFINIDA', DATA_VALIDADE_DESCONTO: null, APLICACAO_EMPRESA: 'GERAL',
			TIPO_PRODUTO: 'NNNNNNNNNN', GRUPO_ID: 0,
		});
		expect(n.itens).toEqual([]);
		expect(n.empresas).toEqual([]);
	});

	test('descrição e valor obrigatórios; percentual até 100', () => {
		expect(() => regras.normalizar(base({ descricao: ' ' }))).toThrow('Informe a descrição');
		expect(() => regras.normalizar(base({ valor_desconto: '0' }))).toThrow('maior que zero');
		expect(() => regras.normalizar(base({ valor_desconto: '120' }))).toThrow('até 100%');
		expect(regras.normalizar(base({ tipo_desconto: 'VALOR', valor_desconto: '120' })).colunas.VALOR_DESCONTO).toBe(120);
	});

	test('quantidade inteira; "a cada" pede ao menos 1', () => {
		expect(() => regras.normalizar(base({ quantidade: '2,5' }))).toThrow('número inteiro');
		expect(() => regras.normalizar(base({ quantidade: '1000' }))).toThrow('número inteiro');
		expect(() => regras.normalizar(base({ tipo_quantidade: 'CADA', quantidade: '0' }))).toThrow('pelo menos 1');
		expect(regras.normalizar(base({ quantidade: '' })).colunas.QUANTIDADE_PRODUTOS).toBe(0);
	});

	test('validade definida exige data válida; indefinida grava sem data', () => {
		expect(() => regras.normalizar(base({ validade: 'DEFINIDA', data_validade: '31/02/2026' }))).toThrow('data de validade');
		expect(regras.normalizar(base({ validade: 'DEFINIDA', data_validade: '31/12/2026' })).colunas.DATA_VALIDADE_DESCONTO).toBe('2026-12-31');
		expect(regras.normalizar(base({ validade: 'INDEFINIDA', data_validade: '2026-12-31' })).colunas.DATA_VALIDADE_DESCONTO).toBeNull();
	});

	test('específica: lista escolhida, itens sem repetir; vazia é recusada', () => {
		const n = regras.normalizar(base({ produtos: { tipo: 'E', lista: 'M', itens: [{ codigo: 3 }, { codigo: 3 }, 7] } }));
		expect(n.colunas).toMatchObject({ APLICACAO_PRODUTO: 'E', SUBAPLICACAO_PRODUTO: 'M' });
		expect(n.itens).toEqual([{ codigo: 3, aux: 0 }, { codigo: 7, aux: 0 }]);
		expect(() => regras.normalizar(base({ produtos: { tipo: 'E', lista: 'P', itens: [] } }))).toThrow('ao menos um item');
	});

	test('subgrupos levam o grupo (AUX)', () => {
		expect(regras.normalizar(base({ produtos: { tipo: 'E', lista: 'S', itens: [{ codigo: 2, aux: 5 }, { codigo: 2, aux: 6 }] } })).itens)
			.toEqual([{ codigo: 2, aux: 5 }, { codigo: 2, aux: 6 }]);
		expect(() => regras.normalizar(base({ produtos: { tipo: 'E', lista: 'S', itens: [{ codigo: 2 }] } }))).toThrow('grupo de cada subgrupo');
	});

	test('condicional: filtros e tipos de produto; sem tipo é recusada', () => {
		const tipos = Array(10).fill(false);
		tipos[8] = true;
		const n = regras.normalizar(base({ produtos: { tipo: 'C', condicional: { grupo: 4, subgrupo: 2, marca: 9, tipos } } }));
		expect(n.colunas).toMatchObject({ APLICACAO_PRODUTO: 'C', GRUPO_ID: 4, SUBGRUPO_ID: 2, MARCA_ID: 9, TIPO_PRODUTO: 'NNNNNNNNSN' });
		expect(() => regras.normalizar(base({ produtos: { tipo: 'C', condicional: { tipos: [] } } }))).toThrow('tipo de produto');
		expect(() => regras.normalizar(base({ produtos: { tipo: 'C', condicional: { subgrupo: 2, tipos } } }))).toThrow('grupo do subgrupo');
	});

	test('filtros da condicional são zerados nas outras aplicações', () => {
		expect(regras.normalizar(base({ produtos: { tipo: 'G', condicional: { grupo: 4, tipos: [true] } } })).colunas).toMatchObject({ GRUPO_ID: 0, TIPO_PRODUTO: 'NNNNNNNNNN' });
	});

	test('empresas específicas exigem a lista', () => {
		expect(regras.normalizar(base({ empresas: { tipo: 'ESPECIFICO', itens: [{ codigo: 1 }, 2, 2] } })).empresas).toEqual([1, 2]);
		expect(() => regras.normalizar(base({ empresas: { tipo: 'ESPECIFICO', itens: [] } }))).toThrow('ao menos uma empresa');
	});

	test('junta todos os problemas', () => {
		try {
			regras.normalizar({ descricao: '', valor_desconto: '', produtos: { tipo: 'E', itens: [] } });
			throw new Error('não recusou');
		} catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes.length).toBe(3);
		}
	});
});

describe('conflito', () => {
	const regra = (extra = {}, produtos = { tipo: 'G' }) => regras.normalizar(base({ produtos, ...extra }));
	const gravada = (r) => ({ colunas: { ...r.colunas, VALOR_DESCONTO: String(r.colunas.VALOR_DESCONTO.toFixed(2)) }, itens: r.itens, empresas: r.empresas });

	test('gerais iguais conflitam (o banco devolve o decimal como texto)', () => {
		expect(regras.conflito(regra(), gravada(regra()))).toEqual(['a mesma aplicação geral']);
	});

	test('valor ou quantidade diferente não conflita, como no desktop', () => {
		expect(regras.conflito(regra({ valor_desconto: '6' }), gravada(regra()))).toEqual([]);
		expect(regras.conflito(regra({ quantidade: '3' }), gravada(regra()))).toEqual([]);
	});

	test('específicas só conflitam com item em comum', () => {
		const a = regra({}, { tipo: 'E', lista: 'P', itens: [1, 2] });
		expect(regras.conflito(a, gravada(regra({}, { tipo: 'E', lista: 'P', itens: [3] })))).toEqual([]);
		expect(regras.conflito(a, gravada(regra({}, { tipo: 'E', lista: 'P', itens: [2, 9] })))).toEqual(['produtos']);
		expect(regras.conflito(a, gravada(regra({}, { tipo: 'E', lista: 'G', itens: [2] })))).toEqual([]);
	});

	test('condicionais: mesmos filtros e algum tipo em comum', () => {
		const t = (...i) => Array.from({ length: 10 }, (_, k) => i.includes(k));
		const a = regra({}, { tipo: 'C', condicional: { grupo: 1, tipos: t(0, 8) } });
		expect(regras.conflito(a, gravada(regra({}, { tipo: 'C', condicional: { grupo: 1, tipos: t(8) } })))).toEqual(['as mesmas condições de produto']);
		expect(regras.conflito(a, gravada(regra({}, { tipo: 'C', condicional: { grupo: 1, tipos: t(3) } })))).toEqual([]);
		expect(regras.conflito(a, gravada(regra({}, { tipo: 'C', condicional: { grupo: 2, tipos: t(8) } })))).toEqual([]);
	});

	test('por empresa: só com empresa em comum', () => {
		const a = regra({ empresas: { tipo: 'ESPECIFICO', itens: [1] } });
		expect(regras.conflito(a, gravada(regra({ empresas: { tipo: 'ESPECIFICO', itens: [2] } })))).toEqual([]);
		expect(regras.conflito(a, gravada(regra({ empresas: { tipo: 'ESPECIFICO', itens: [2, 1] } })))).toEqual(['empresas']);
		expect(regras.conflito(a, gravada(regra()))).toEqual([]);
	});

	test('validade: mesma data conflita (Date do banco), outra não; não aplicável nunca', () => {
		const a = regra({ validade: 'DEFINIDA', data_validade: '2026-12-31' });
		expect(regras.conflito(a, { ...gravada(a), colunas: { ...gravada(a).colunas, DATA_VALIDADE_DESCONTO: new Date('2026-12-31T00:00:00Z') } })).toEqual(['a mesma aplicação geral']);
		expect(regras.conflito(a, gravada(regra({ validade: 'DEFINIDA', data_validade: '2027-01-31' })))).toEqual([]);
		expect(regras.conflito(regra({}, { tipo: 'N' }), gravada(regra({}, { tipo: 'N' })))).toEqual([]);
	});
});

describe('prioridade e catálogo', () => {
	test('prioridade como a listagem do desktop', () => {
		expect(['E', 'C', 'G', 'N'].map((a) => regras.prioridade({ APLICACAO_PRODUTO: a }))).toEqual([1, 2, 3, 4]);
	});

	test('colunas padrão e ordenação', () => {
		const c = catalogo.colunas();
		expect(Object.keys(c).filter((k) => c[k].padrao)).toEqual(['prioridade', 'codigo', 'descricao', 'desconto', 'quantidade', 'produtos', 'empresas', 'validade']);
		expect(catalogo.ORDENACOES().validade[0]).toContain('9999-12-31');
	});

	test('filtro avançado: validade, empresa e produto na lista', () => {
		const sql = (itens) => compilar({ op: 'E', itens }, catalogo.campos(), { permitido: () => true }).sql;
		expect(sql([{ campo: 'situacao_validade', operador: 'em', valor: ['E'] }])).toContain('CURDATE()');
		expect(sql([{ campo: 'empresa', operador: 'em', valor: ['2'] }])).toContain('empresas_regra_desconto');
		expect(sql([{ campo: 'produto', operador: 'em', valor: ['10'] }])).toContain("SUBAPLICACAO_PRODUTO = 'P'");
	});

	test('atalhos usam só campos do catálogo', () => {
		const campos = catalogo.campos();
		catalogo.ATALHOS.forEach((a) => a.definicao.itens.forEach((i) => expect(campos[i.campo]).toBeDefined()));
	});
});

describe('empresas (filiais) liberadas ao usuário', () => {
	const consulta = require('../../services/vendas/regra_desconto/consulta');
	const { aplicarFiliais } = require('../../services/vendas/regra_desconto/gravacao');
	const gravadaCom = (tipo, empresas) => ({ colunas: { APLICACAO_EMPRESA: tipo }, itens: [], empresas });

	test('condição da listagem: todas, nenhuma e algumas', () => {
		expect(consulta.condicaoFiliais(null)).toBe('');
		expect(consulta.condicaoFiliais([])).toBe("NOT IFNULL(r.APLICACAO_EMPRESA, 'GERAL') = 'ESPECIFICO'");
		const sql = consulta.condicaoFiliais([1, 3]);
		expect(sql).toContain("NOT IFNULL(r.APLICACAO_EMPRESA, 'GERAL') = 'ESPECIFICO' OR EXISTS");
		expect(sql).toContain('fe.EMPRESA_ID IN (1,3)');
	});

	test('a condição entra no WHERE da listagem e da contagem', () => {
		expect(consulta.condicoes({}, [2]).where).toContain('fe.EMPRESA_ID IN (2)');
		expect(consulta.condicoes({}, null).where).toBe('1 = 1');
	});

	test('visível: regra de todas as empresas sempre; específica só com empresa liberada', () => {
		expect(consulta.visivel(gravadaCom('GERAL', []), [])).toBe(true);
		expect(consulta.visivel(gravadaCom(null, []), [])).toBe(true);
		expect(consulta.visivel(gravadaCom('ESPECIFICO', [1, 2]), [2])).toBe(true);
		expect(consulta.visivel(gravadaCom('ESPECIFICO', [1, 2]), [3])).toBe(false);
		expect(consulta.visivel(gravadaCom('ESPECIFICO', [1]), null)).toBe(true);
		expect(consulta.visivel(null, null)).toBe(false);
	});

	test('separa empresas liberadas e ocultas (códigos ou objetos)', () => {
		expect(consulta.separarEmpresas([1, 2, 3], [2])).toEqual({ liberadas: [2], ocultas: [1, 3] });
		expect(consulta.separarEmpresas([{ codigo: 1 }, { codigo: 2 }], [1]).ocultas).toEqual([{ codigo: 2 }]);
		expect(consulta.separarEmpresas([1, 2], null)).toEqual({ liberadas: [1, 2], ocultas: [] });
	});

	test('gravar: só inclui empresa liberada e mantém as ocultas que a regra já tinha', () => {
		const nova = regras.normalizar(base({ empresas: { tipo: 'ESPECIFICO', itens: [2] } }));
		aplicarFiliais(nova, gravadaCom('ESPECIFICO', [1, 2, 5]), [2, 3]);
		expect(nova.empresas.sort()).toEqual([1, 2, 5]);

		const outra = regras.normalizar(base({ empresas: { tipo: 'ESPECIFICO', itens: [2, 4] } }));
		expect(() => aplicarFiliais(outra, null, [2])).toThrow('Empresas: 4 não liberada(s)');

		const geral = regras.normalizar(base());
		aplicarFiliais(geral, gravadaCom('ESPECIFICO', [1]), [2]);
		expect(geral.empresas).toEqual([]);

		const semFiltro = regras.normalizar(base({ empresas: { tipo: 'ESPECIFICO', itens: [9] } }));
		aplicarFiliais(semFiltro, null, null);
		expect(semFiltro.empresas).toEqual([9]);
	});
});
