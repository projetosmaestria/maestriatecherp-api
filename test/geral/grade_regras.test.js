const regras = require('../../services/geral/grade_regras');

// Dados fictícios (o modelo é o mais usado nas bases: "[GRADE.DESCRIÇÃO] - [COR.VALOR] / [TAMANHO.VALOR]")
const grade = { codigo: 12, descricao: 'Camiseta básica', descr_reduz: 'Cam. básica', descricao_ecommerce: '' };
const caracs = [
	{ descricao: 'COR', descricao_reduzida: 'CR', valor: 'AZUL', valor_reduzido: 'AZ' },
	{ descricao: 'TAMANHO', descricao_reduzida: 'TAM', valor: 'M', valor_reduzido: 'M' },
];

describe('descrição montada das variações (getDescricaoProdutoPersonalizada)', () => {
	test('modelo comum: descrição da grade, cor e tamanho', () => {
		expect(regras.descricaoPersonalizada('[GRADE.DESCRIÇÃO] - [COR.VALOR] / [TAMANHO.VALOR]', { grade, caracteristicas: caracs })).toBe('Camiseta básica - AZUL / M');
	});
	test('todos os marcadores de grade, grupo, subgrupo e característica', () => {
		const modelo = '[GRADE.CÓDIGO]|[GRADE.DESCRIÇÃO REDUZIDA]|[GRUPO.CÓDIGO]|[GRUPO.DESCRIÇÃO]|[GRUPO.DESCRIÇÃO REDUZIDA]|[SUBGRUPO.CÓDIGO]|[SUBGRUPO.DESCRIÇÃO]|[SUBGRUPO.DESCRIÇÃO REDUZIDA]|[COR.DESCRIÇÃO]|[COR.DESCRIÇÃO REDUZIDA]|[COR.VALOR_REDUZIDO]';
		const r = regras.descricaoPersonalizada(modelo, {
			grade, grupo: { codigo: 3, nome: 'Vestuário', nome_reduzido: 'Vest' }, subgrupo: { codigo: 0 }, caracteristicas: caracs,
		});
		expect(r).toBe('12|Cam. básica|3|Vestuário|Vest|0|||COR|CR|AZ');
	});
	test('modelo vazio devolve vazio; espaços nas pontas saem', () => {
		expect(regras.descricaoPersonalizada('', { grade })).toBe('');
		expect(regras.descricaoPersonalizada('  [GRADE.DESCRIÇÃO]  ', { grade })).toBe('Camiseta básica');
	});
	test('marcador de característica sem diferenciar maiúsculas de minúsculas', () => {
		const c = [{ descricao: 'Numeração de calçado', valor: '40' }];
		expect(regras.descricaoPersonalizada('Botina [NUMERAÇÃO DE CALÇADO.VALOR]', { grade, caracteristicas: c })).toBe('Botina 40');
	});
	test('marcador incompleto fica como está (como o desktop)', () => {
		expect(regras.descricaoPersonalizada('[GRADE.DESCRIÇÃO] - [COR.VALOR] / [TAMANHO.VALOR', { grade, caracteristicas: caracs })).toBe('Camiseta básica - AZUL / [TAMANHO.VALOR');
	});
});

describe('textos da variação por TIPO_IDENTIFICACAO (salvarProdutos)', () => {
	test('sem modelo: "<descrição> - <valor>/<valor>"', () => {
		const r = regras.textosVariacao({ tipo: 0, modelo: '', grade, caracteristicas: caracs });
		expect(r).toMatchObject({ descricao: 'Camiseta básica - AZUL/M', num_original: null, outro_cod: null, descricao_ecommerce: null, longa: false });
	});
	test('tipo 0 com modelo: o modelo vai na descrição', () => {
		expect(regras.textosVariacao({ tipo: 0, modelo: '[GRADE.DESCRIÇÃO] [COR.VALOR_REDUZIDO]', grade, caracteristicas: caracs }).descricao).toBe('Camiseta básica AZ');
	});
	test('tipos 1 e 2: descrição padrão e o modelo na identificação', () => {
		const r1 = regras.textosVariacao({ tipo: 1, modelo: 'REF-[COR.VALOR_REDUZIDO]-[TAMANHO.VALOR]', grade, caracteristicas: caracs });
		expect(r1).toMatchObject({ descricao: 'Camiseta básica - AZUL/M', num_original: 'REF-AZ-M', outro_cod: null });
		const r2 = regras.textosVariacao({ tipo: 2, modelo: 'X[GRADE.CÓDIGO]', grade, caracteristicas: caracs });
		expect(r2).toMatchObject({ outro_cod: 'X12', num_original: null });
	});
	test('e-commerce com texto na grade recebe os valores', () => {
		expect(regras.textosVariacao({ tipo: 0, grade: { ...grade, descricao_ecommerce: 'Camiseta 100% algodão' }, caracteristicas: caracs }).descricao_ecommerce).toBe('Camiseta 100% algodão - AZUL/M');
	});
	test('descrição maior que o campo é cortada e avisada', () => {
		const r = regras.textosVariacao({ tipo: 0, grade: { ...grade, descricao: 'x'.repeat(149) }, caracteristicas: caracs });
		expect(r.descricao).toHaveLength(150);
		expect(r.longa).toBe(true);
	});
	test('tipo inicial pelo parâmetro COMPOSICAO_DESCRICAO_PROD_GRADE', () => {
		expect(regras.tipoIdentificacaoPadrao('IDENTIFICACAO1')).toBe(1);
		expect(regras.tipoIdentificacaoPadrao('identificacao2')).toBe(2);
		expect(regras.tipoIdentificacaoPadrao('DESCRICAO_PRODUTO')).toBe(0);
		expect(regras.tipoIdentificacaoPadrao(null)).toBe(0);
	});
});

describe('códigos de barras', () => {
	test('unidade automática: 990 + grade com 5 dígitos + fator com (QTDE_CARAC_BAR - 7) dígitos', () => {
		expect(regras.codigoBarrasUnidade(12, 6, 13)).toBe('99000012000006');
		expect(regras.codigoBarrasUnidade(12, 1.5, 10)).toBe('99000012001');
		// Espacos do desktop: passou do tamanho, ficam os dígitos da direita; tamanho ≤ 0 não leva o fator
		expect(regras.codigoBarrasUnidade(1234567, 12, 9)).toBe('9903456712');
		expect(regras.codigoBarrasUnidade(5, 12, 7)).toBe('99000005');
	});
	test('variação sem código: código do produto com 6 dígitos', () => {
		expect(regras.codigoBarrasVariacao(26700)).toBe('026700');
		expect(regras.codigoBarrasVariacao(1234567)).toBe('1234567');
	});
});

describe('duplicidade e características técnicas', () => {
	test('comparação sem diferenciar maiúsculas de minúsculas', () => {
		expect(regras.chaveTexto('  Camiseta Básica ')).toBe(regras.chaveTexto('CAMISETA BÁSICA'));
	});
	test('CARAC_DESCR "I": características na descrição da grade nova', () => {
		expect(regras.descricaoComCaracteristicas('Parafuso', [{ valor: '10', unidade: 'MM' }, { valor: '', unidade: 'G' }, { valor: '3', unidade: 'UND' }])).toBe('Parafuso - 10MM x 3UND');
		expect(regras.descricaoComCaracteristicas('Parafuso', [])).toBe('Parafuso');
	});
	test('marcadores para a tela', () => {
		const m = regras.marcadores([{ descricao: 'Cor' }]);
		expect(m.map((g) => g.grupo)).toEqual(['GRADE', 'GRUPO', 'SUBGRUPO', 'COR']);
		expect(m[3].itens.map((i) => i.marcador)).toContain('[COR.VALOR_REDUZIDO]');
	});
});
