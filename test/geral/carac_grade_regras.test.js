/*
 * Regras puras do cadastro de características de grade (services/geral/carac_grade_regras.js) e o catálogo de filtros e
 * colunas da listagem (controllers/geral/carac_grade_filtros.js), sem banco.
 * Rodar: npx jest test/geral/carac_grade_regras
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));

const r = require('../../services/geral/carac_grade_regras');
const f = require('../../controllers/geral/carac_grade_filtros');
const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');

const ctx = (extra = {}) => ({ outras: [{ codigo: 2, descricao: 'Tamanho', ordem: 1 }], proximaOrdem: 2, atuais: [], produtos: new Map([[10, { descricao: 'Tecido' }]]), ...extra });

describe('validar', () => {
	test('textos como o usuário digitou; ordem vazia ou 0 vai para o fim da lista', () => {
		const { dados, valores, problemas } = r.validar({ descricao: ' Cor ', ordem: '', valores: [{ valor: 'Azul marinho ', valor_reduzido: 'Az' }] }, ctx());
		expect(problemas).toEqual([]);
		expect(dados.descricao).toBe('Cor');
		expect(dados.ordem).toBe(2);
		expect(valores[0].valor).toBe('Azul marinho');
		expect(r.validar({ descricao: 'Cor', ordem: 0, valores: [{ valor: 'A' }] }, ctx()).dados.ordem).toBe(2);
	});

	test('junta todos os problemas numa lista', () => {
		const { problemas } = r.validar({ descricao: '', ordem: 'x', valores: [{ valor: '' }, { valor: 'X'.repeat(41), id_externo: '12345678901' }] }, ctx());
		expect(problemas).toEqual(expect.arrayContaining([
			'Informe a descrição', 'Ordem: informe um número inteiro de 1 a 99999', 'Valor 1: informe o texto',
			`Valor ${'X'.repeat(41)}: até 40 caracteres`, `Valor ${'X'.repeat(41)}: ID externo com até 10 caracteres`,
		]));
	});

	test('descrição repetida sem diferenciar maiúsculas nem acentos', () => {
		const { problemas } = r.validar({ descricao: 'TAMANHÓ', ordem: 3, valores: [{ valor: 'P' }] }, ctx());
		expect(problemas[0]).toMatch(/Já existe a característica Tamanho/);
	});

	test('ordem única entre as características', () => {
		const { problemas } = r.validar({ descricao: 'Cor', ordem: 1, valores: [{ valor: 'P' }] }, ctx());
		expect(problemas[0]).toMatch(/A ordem 1 já é usada pela característica Tamanho/);
	});

	test('valor repetido sem diferenciar maiúsculas nem acentos (ÚNICO = UNICO)', () => {
		const { problemas } = r.validar({ descricao: 'Cor', valores: [{ valor: 'Único' }, { valor: 'unico' }] }, ctx());
		expect(problemas).toEqual(['Valor repetido: Único e unico']);
	});

	test('código de valor de outra característica é recusado', () => {
		const { problemas } = r.validar({ descricao: 'Cor', valores: [{ codigo: 99, valor: 'A' }] }, ctx({ atuais: [{ codigo: 1 }] }));
		expect(problemas).toEqual(['Valor A: não pertence a esta característica']);
	});

	test('estrutura: produto existente, sem repetir, quantidade maior que zero', () => {
		const { valores, problemas } = r.validar({ descricao: 'Cor', valores: [{ valor: 'A', estrutura: [
			{ subproduto: 10, quantidade: '1,5', perda: '0,1' }, { subproduto: 10, quantidade: 1 }, { subproduto: 77, quantidade: 0 },
		] }] }, ctx());
		expect(valores[0].estrutura[0]).toEqual({ subproduto: 10, quantidade: 1.5, perda: 0.1 });
		expect(problemas).toEqual([
			'Valor A, subproduto 2: o produto 10 já está na estrutura',
			'Valor A, subproduto 3: o produto 77 não existe',
			'Valor A, subproduto 3: informe a quantidade (maior que zero)',
		]);
	});

	test('integrações: campos ausentes ficam como estão; tipo do XPlug validado', () => {
		const sem = r.validar({ descricao: 'Cor', valores: [{ valor: 'A' }] }, ctx()).dados;
		expect(sem.site).toBeUndefined();
		expect(sem.tipo_xplug).toBeUndefined();
		const com = r.validar({ descricao: 'Cor', site: 'S', caracteristica_visual: false, tipo_xplug: 'cor', valores: [{ valor: 'A' }] }, ctx()).dados;
		expect(com).toMatchObject({ site: 'S', caracteristica_visual: 'N', tipo_xplug: 'COR' });
		expect(r.validar({ descricao: 'Cor', tipo_xplug: 'XYZ', valores: [{ valor: 'A' }] }, ctx()).problemas).toEqual(['Tipo no Xkey Marketplace inválido']);
	});
});

describe('planejarValores', () => {
	const atuais = [
		{ codigo: 1, item: 1, valor: 'Azul', valor_reduzido: 'AZ' },
		{ codigo: 2, item: 2, valor: 'Verde', valor_reduzido: 'VD' },
		{ codigo: 3, item: 3, valor: 'Rosa', valor_reduzido: '' },
	];

	test('mantém o código, troca a posição, renomeia e inclui', () => {
		const p = r.planejarValores(atuais, [
			{ codigo: 2, valor: 'Verde', valor_reduzido: 'VD' },
			{ codigo: 1, valor: 'Azul royal', valor_reduzido: 'AR' },
			{ codigo: 0, valor: 'Preto', valor_reduzido: '' },
		]);
		expect(p.removidos.map((x) => x.codigo)).toEqual([3]);
		expect(p.renomeados).toEqual([{ codigo: 1, de: 'Azul', para: 'Azul royal', deOriginal: 'Azul' }]);
		expect(p.reduzidos).toEqual([1]);
		expect(p.itens).toEqual([{ codigo: 2, de: 2, para: 1 }, { codigo: 1, de: 1, para: 2 }]);
		expect(p.incluidos).toEqual([expect.objectContaining({ valor: 'Preto', item: 3 })]);
	});

	test('troca de textos entre dois valores (A <-> B) vira dois renomeados', () => {
		const p = r.planejarValores(atuais.slice(0, 2), [{ codigo: 1, valor: 'Verde', valor_reduzido: 'AZ' }, { codigo: 2, valor: 'Azul', valor_reduzido: 'VD' }]);
		expect(p.renomeados.map((x) => [x.de, x.para])).toEqual([['Azul', 'Verde'], ['Verde', 'Azul']]);
	});
});

describe('marcadores do modelo de nome', () => {
	test('troca o nome nos marcadores sem diferenciar maiúsculas', () => {
		expect(r.trocarMarcadores('[GRADE.DESCRIÇÃO] [cor.VALOR]-[COR.VALOR_REDUZIDO] [TAMANHO.VALOR]', 'Cor', 'Cores')).toEqual({
			modelo: '[GRADE.DESCRIÇÃO] [CORES.VALOR]-[CORES.VALOR_REDUZIDO] [TAMANHO.VALOR]', trocou: true,
		});
	});

	test('só mudar maiúscula/minúscula não troca nada; texto sem o marcador fica igual', () => {
		expect(r.trocarMarcadores('[COR.VALOR]', 'Cor', 'COR').trocou).toBe(false);
		expect(r.trocarMarcadores('COR AZUL [TAMANHO.VALOR]', 'Cor', 'Cores')).toEqual({ modelo: 'COR AZUL [TAMANHO.VALOR]', trocou: false });
	});

	test('nome com caracteres especiais de expressão regular', () => {
		expect(r.trocarMarcadores('[A+B (x).VALOR]', 'A+B (x)', 'AB').modelo).toBe('[AB.VALOR]');
	});

	test('usaMarcador', () => {
		expect(r.usaMarcador('[cor.valor_reduzido]', 'Cor', ['VALOR_REDUZIDO'])).toBe(true);
		expect(r.usaMarcador('[COR.VALOR]', 'Cor', ['VALOR_REDUZIDO'])).toBe(false);
		expect(r.usaMarcador('[COR.DESCRIÇÃO REDUZIDA]', 'Cor', ['DESCRIÇÃO'])).toBe(true);
	});
});

test('combinações repetidas numa grade depois da troca', () => {
	const repetidas = r.combinacoesRepetidas([
		{ grade: 1, produto: 10, valores: { 1: 'Azul', 2: 'P' } },
		{ grade: 1, produto: 11, valores: { 2: 'P', 1: 'AZUL' } },
		{ grade: 2, produto: 20, valores: { 1: 'Azul', 2: 'P' } },
	]);
	expect(repetidas).toEqual([{ grade: 1, combinacao: 'Azul / P', produtos: [10, 11] }]);
});

describe('catálogos da listagem', () => {
	test('colunas padrão: característica, valores e grades', () => {
		expect(colunasGrid.colunasPadrao(f.colunas())).toEqual(['caracteristica', 'valores', 'qtd_grades']);
		expect(colunasGrid.colunasValidas(f.colunas(), 'site,xyz')).toEqual(['caracteristica', 'site']);
	});

	test('filtros prontos compilam pelo catálogo; campo fora do catálogo é recusado', () => {
		for (const a of f.ATALHOS) expect(compilar(a.definicao, f.campos()).sql).toBeTruthy();
		expect(f.ATALHOS.map((a) => a.nome)).toEqual(expect.arrayContaining(['Sem uso', 'Com valores sem uso']));
		expect(() => compilar({ op: 'E', itens: [{ campo: 'c.CODIGO; DROP', operador: 'igual', valor: 1 }] }, f.campos())).toThrow();
	});

	test('estrutura do item lida no banco principal do cliente', () => {
		expect(f.campos().tem_estrutura.sql).toContain('x_principal.estrutura_item_caracteristica');
	});
});
