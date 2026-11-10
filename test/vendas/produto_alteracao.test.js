const r = require('../../services/vendas/produto_alteracao/regras');

/* Regras puras da Alteração dinâmica de produtos: descrição pelo modelo, de → para e bloqueios. */

const produto = (extra = {}) => ({
	codigo: 10, descricao: 'CAMISA BASICA', descr_reduz: 'CAMISA', grupo: 1, grupo_nome: 'ROUPAS', subgrupo: 2, subgrupo_nome: 'CAMISAS',
	marca: 0, marca_nome: null, categoria: 0, modelo: 0, class_fiscal: 5, class_fiscal_nome: '6109', cest: null, ativo: 'S',
	compra_automatica: 'N', fornecedor_compra_automatica: 0, ...extra,
});

describe('descrição pelo modelo', () => {
	const dados = {
		produto: { codigo: 10, descricao: 'CAMISA BASICA' },
		grade: { codigo: 7, descricao: 'CAMISA POLO', descricao_reduzida: 'POLO' },
		grupo: { codigo: 1, descricao: 'ROUPAS', descricao_reduzida: 'ROUP' },
		subgrupo: null,
		caracteristicas: { COR: { descricao: 'COR', descricao_reduzida: 'CR', valor: 'AZUL', valor_reduzido: 'AZ' }, TAMANHO: { descricao: 'TAMANHO', valor: 'M' } },
	};

	test('troca as variáveis com e sem acento, em qualquer caixa', () => {
		expect(r.montarDescricao('[GRADE.DESCRIÇÃO] [cor.valor] [TAMANHO.VALOR]', dados)).toEqual({ descricao: 'CAMISA POLO AZUL M', faltando: [] });
		expect(r.montarDescricao('[GRADE.DESCRICAO REDUZIDA]-[COR.VALOR_REDUZIDO] [GRADE.CÓDIGO]', dados).descricao).toBe('POLO-AZ 7');
	});

	test('DESCRIÇÃO da característica é a descrição, não a reduzida (o desktop trocava)', () => {
		expect(r.montarDescricao('[COR.DESCRIÇÃO] [COR.DESCRIÇÃO REDUZIDA]', dados).descricao).toBe('COR CR');
	});

	test('variável sem valor fica na lista de faltando e sai da descrição', () => {
		expect(r.montarDescricao('[GRADE.DESCRIÇÃO] [SUBGRUPO.DESCRIÇÃO] [MATERIAL.VALOR]', dados)).toEqual({ descricao: 'CAMISA POLO', faltando: ['SUBGRUPO.DESCRIÇÃO', 'MATERIAL.VALOR'] });
	});

	test('lista as variáveis e marca as desconhecidas', () => {
		expect(r.variaveisDoModelo('[COR.VALOR] [GRADE.XPTO]').map((v) => v.propriedade)).toEqual(['valor', null]);
	});
});

describe('de → para', () => {
	test('só lista o que muda', () => {
		const a = { grupo: { codigo: 1, rotulo: 'ROUPAS (1)' }, marca: { codigo: 3, rotulo: 'XKEY (3)' }, ativo: 'S' };
		const { mudancas, bloqueios } = r.mudancasDo(produto(), a, {});
		expect(bloqueios).toEqual([]);
		expect(mudancas).toEqual([{ campo: 'marca', rotulo: 'Marca', de: 'Sem marca', para: 'XKEY (3)' }]);
	});

	test('troca só o grupo: subgrupo que não existe no grupo novo fica sem', () => {
		const { mudancas } = r.mudancasDo(produto(), { grupo: { codigo: 9, rotulo: 'CALÇADOS (9)' } }, { subgrupoValido: false });
		expect(mudancas.map((m) => [m.campo, m.para])).toEqual([['grupo', 'CALÇADOS (9)'], ['subgrupo', 'Sem subgrupo (não existe no grupo novo)']]);
	});

	test('subgrupo de outro grupo bloqueia o produto', () => {
		const { bloqueios } = r.mudancasDo(produto(), { subgrupo: { codigo: 5, rotulo: 'X' } }, { subgrupoValido: false });
		expect(bloqueios[0]).toMatch(/não pertence ao grupo 1/);
	});

	test('NCM novo com CEST fora da lista: bloqueia ou limpa com a opção', () => {
		const p = produto({ cest: '0100100' });
		const ncm = { codigo: 8, rotulo: '6110 (8)', ncm: '6110' };
		expect(r.mudancasDo(p, { class_fiscal: ncm }, { cestInvalido: true }).bloqueios[0]).toMatch(/CEST 0100100/);
		const limpar = r.mudancasDo(p, { class_fiscal: { ...ncm, limparCest: true } }, { cestInvalido: true });
		expect(limpar.bloqueios).toEqual([]);
		expect(limpar.mudancas.map((m) => m.campo)).toEqual(['class_fiscal', 'cest']);
	});

	test('estrutura: o próprio produto e o ciclo bloqueiam; incluir o que já tem é ignorado', () => {
		const est = { acao: 'inserir', subproduto: 10, rotulo: '10 - X', quantidadeTexto: '1 UN' };
		expect(r.mudancasDo(produto(), { estrutura: est }, {}).bloqueios[0]).toMatch(/dele mesmo/);
		const outro = { ...est, subproduto: 20, rotulo: '20 - Y' };
		expect(r.mudancasDo(produto(), { estrutura: outro }, { ciclo: [20, 15, 10] }).bloqueios[0]).toMatch(/20 › 15 › 10/);
		expect(r.mudancasDo(produto(), { estrutura: outro }, { temComponente: true }).mudancas).toEqual([]);
		expect(r.mudancasDo(produto(), { estrutura: { ...outro, acao: 'remover' } }, { temComponente: false }).mudancas).toEqual([]);
	});

	test('descrição: igual é ignorada, longa ou com variável faltando bloqueia', () => {
		const a = { descricao: { modelo: 'x' } };
		expect(r.mudancasDo(produto(), a, { descricao: 'CAMISA BASICA', descricaoFaltando: [] }).mudancas).toEqual([]);
		expect(r.mudancasDo(produto(), a, { descricao: 'A'.repeat(151), descricaoFaltando: [] }).bloqueios[0]).toMatch(/151 caracteres/);
		expect(r.mudancasDo(produto(), a, { descricao: 'CAMISA', descricaoFaltando: ['COR.VALOR'] }).bloqueios[0]).toMatch(/\[COR.VALOR\]/);
	});

	test('compra automática compara a marca e o fornecedor', () => {
		const a = { compra_automatica: { habilitar: 'S', fornecedor: 4, rotulo: 'FORN (4)' } };
		expect(r.mudancasDo(produto(), a, {}).mudancas.map((m) => m.campo)).toEqual(['compra_automatica', 'fornecedor_compra_automatica']);
		expect(r.mudancasDo(produto({ compra_automatica: 'S', fornecedor_compra_automatica: 4 }), a, {}).mudancas).toEqual([]);
	});

	test('cross-docking: sem cadastro na filial sempre muda; igual não muda', () => {
		const c = { integrar: 'S', site_ativo: 'N', sincronizar: 'ESTOQUE_ATUAL', saldo: 'CALCULADO', saldo_fixo: 0, prazo_adicional: null, tipo_estoque: null, centros: [1] };
		expect(r.mudancasDo(produto(), { cross_docking: c }, { precode: null }).mudancas[0].de).toBe('Sem cadastro na filial');
		const atual = { ...c, prazo_adicional: null, tipo_estoque: 'AUTOMATICO', centros: [1] };
		expect(r.mudancasDo(produto(), { cross_docking: c }, { precode: atual }).mudancas).toEqual([]);
	});
});

test('listaCodigos aceita lista ou texto e descarta inválidos e repetidos', () => {
	expect(r.listaCodigos('3,3, 5,x,-1,0')).toEqual([3, 5]);
	expect(r.listaCodigos([7, '8'])).toEqual([7, 8]);
});
