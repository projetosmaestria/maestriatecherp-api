/*
 * Testes dos cenários (services/financeiro/cenario), sem banco, com o banco falso de test/financeiro/banco_falso.js:
 * soma das sintéticas (receita soma, despesa subtrai, só contas abaixo pelo código com ponto), totais por mês, valores
 * digitados, regra de repetição (sem teto × com teto), empresa liberada e exclusão tudo ou nada.
 * Rodar: npx jest test/financeiro/cenario.test.js
 */
jest.mock('../../utils/banco_empresa', () => ({
	banco: (n) => ({ financeiro: 'fin', principal: 'pri', publico: 'pub' }[n] || `x_${n}`), prefixo: () => 'x', multiEmpresa: () => false, config: () => '',
	chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; },
}));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: async () => true }));
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'),
		__falso: falso,
	};
});

const b = require('../../services/financeiro/baixa/banco');
const consulta = require('../../services/financeiro/cenario/consulta');
const gravacao = require('../../services/financeiro/cenario/gravacao');

const falso = b.__falso;
const TODAS = { usuario: 1, todos: true, filiais: null };
const SO_EMPRESA_1 = { usuario: 7, todos: false, filiais: [1] };
const zeros = () => Array(12).fill(0);
const conta = (cod, extra) => ({ conta: Number(cod.replace(/\D/g, '')), cod_contabil: cod, nome: cod, sintetica: false, receita_despesa: '', resultado: true, meses: zeros(), ...extra });

beforeEach(() => falso.limpar());

describe('soma das sintéticas e totais', () => {
	test('receita soma, despesa subtrai, e só entram as contas abaixo pelo código com ponto', () => {
		const contas = [
			conta('03', { sintetica: true }),
			conta('03.01', { receita_despesa: 'R', meses: [100, ...Array(11).fill(0)] }),
			conta('03.02', { receita_despesa: 'D', meses: [30, ...Array(11).fill(0)] }),
			conta('03.03', { receita_despesa: 'D', resultado: false, meses: [999, ...Array(11).fill(0)] }),
			conta('030', { sintetica: true }),
			conta('030.01', { receita_despesa: 'R', meses: [7, ...Array(11).fill(0)] }),
		];
		consulta.somarSinteticas(contas);
		expect(contas[0].meses[0]).toBe(70);
		expect(contas[4].meses[0]).toBe(7);
		const t = consulta.totais(contas);
		expect(t.meses[0]).toEqual({ mes: 1, receita: 107, despesa: 1029, resultado: -922 });
	});
});

describe('valores digitados', () => {
	test.each([['1.500,50', 1500.5], ['2500.75', 2500.75], [1200, 1200], ['', 0], [null, 0], ['-10,5', -10.5]])('%p vira %p', (v, esperado) => {
		expect(gravacao.valorMes(v)).toBe(esperado);
	});
	test('texto que não é número é recusado', () => {
		expect(Number.isNaN(gravacao.valorMes('abc'))).toBe(true);
	});
});

describe('validação e repetição', () => {
	const base = () => {
		falso.quando(/FROM pri\.empresas WHERE FILIAL = :f/, (r) => (r.f <= 3 ? [{ FILIAL: r.f }] : []));
		falso.quando(/FROM pri\.centro_custo WHERE CODIGO = :c/, (r) => [{ CODIGO: r.c }]);
	};

	test('sem teto: recusa outro cenário da mesma empresa, ano e centro de custo', async () => {
		base();
		falso.quando(/TETO_GASTOS = 'N' AND FILIAL = :filial AND ANO = :ano\s+AND LIG_ID_CENTROCUSTO = :centro/, [{ CODIGO: 9, NOME: 'Orçamento' }]);
		const { erros } = await gravacao.validar({ nome: 'Novo', ano: 2027, filial: 1, centro: 5 }, TODAS);
		expect(erros).toEqual(['Já existe o cenário 9 - Orçamento para a mesma empresa, ano e centro de custo.']);
	});

	test('com teto: confere só entre os cenários de teto (o desktop conferia o grupo errado)', async () => {
		base();
		falso.quando(/TETO_GASTOS = 'N'/, [{ CODIGO: 9, NOME: 'Orçamento sem teto' }]);
		const { erros } = await gravacao.validar({ nome: 'Teto', ano: 2027, filial: 1, centro: 5, teto_gastos: 'S' }, TODAS);
		expect(erros).toEqual([]);
		falso.quando(/TETO_GASTOS = 'S'/, [{ CODIGO: 11, NOME: 'Teto 2027' }]);
		const segunda = await gravacao.validar({ nome: 'Teto', ano: 2027, filial: 1, centro: 5, teto_gastos: 'S' }, TODAS);
		expect(segunda.erros[0]).toMatch(/teto de gastos 11 - Teto 2027/);
	});

	test('todos os problemas numa lista: descrição, ano, empresa não liberada e atividade sem projeto', async () => {
		base();
		const { erros } = await gravacao.validar({ nome: '', ano: 1990, filial: 2, atividade: 4 }, SO_EMPRESA_1, { comProjetos: true });
		expect(erros).toEqual([
			'Informe a descrição do cenário.',
			'Informe o ano do cenário (entre 2000 e 2100).',
			'A empresa 2 não está liberada para você.',
			'Escolha o projeto antes da atividade.',
		]);
	});

	test('cenário de todas as empresas só com centro, projeto ou atividade', async () => {
		base();
		const { erros } = await gravacao.validar({ nome: 'Geral', ano: 2027, filial: 0 }, TODAS);
		expect(erros[0]).toMatch(/Informe a empresa/);
	});

	test('sem o módulo de projetos, projeto e atividade são ignorados', async () => {
		base();
		const { dados } = await gravacao.validar({ nome: 'X', ano: 2027, filial: 1, projeto: 5, atividade: 6 }, TODAS, { comProjetos: false });
		expect(dados.projeto).toBe(0);
		expect(dados.atividade).toBe(0);
	});
});

describe('visibilidade e exclusão', () => {
	test('cenário de outra empresa não é encontrado; o de todas as empresas é', async () => {
		falso.quando(/WHERE C\.CODIGO = :codigo/, (r) => [{ codigo: r.codigo, nome: 'C', ano: 2027, filial: r.codigo === 1 ? 2 : 0 }]);
		expect(await consulta.cabecalho(1, SO_EMPRESA_1)).toBeNull();
		expect((await consulta.cabecalho(2, SO_EMPRESA_1)).empresa).toBe('');
		expect(consulta.empresasVisiveis(SO_EMPRESA_1)).toBe('(C.FILIAL = 0 OR C.FILIAL IN (1))');
	});

	test('exclusão é tudo ou nada: um cenário não visível barra todos, sem apagar nada', async () => {
		falso.quando(/WHERE C\.CODIGO = :codigo/, (r) => [{ codigo: r.codigo, nome: 'C', ano: 2027, filial: r.codigo === 5 ? 3 : 1 }]);
		await expect(gravacao.excluir([4, 5], SO_EMPRESA_1)).rejects.toMatchObject({ status: 404 });
		expect(falso.gravados(/DELETE/)).toHaveLength(0);
		await gravacao.excluir([4], SO_EMPRESA_1);
		expect(falso.gravados(/DELETE FROM pri\.cenario_previsao WHERE CENARIO IN/)).toHaveLength(1);
		expect(falso.gravados(/DELETE FROM pri\.cenarios WHERE CODIGO IN/)).toHaveLength(1);
	});
});

describe('previsão', () => {
	const previsao = [
		{ id: 1, conta: 1, existe: 1, cod_contabil: '01', nome: 'Receitas', tipo: 'T', receita_despesa: 'R', tipo_conta: 'R', total_result: 'S' },
		{ id: 2, conta: 2, existe: 1, cod_contabil: '01.01', nome: 'Vendas', tipo: 'O', receita_despesa: 'R', tipo_conta: 'R', total_result: 'S', m_jan: 10 },
		{ id: 3, conta: 2, existe: 1, cod_contabil: '01.01', nome: 'Vendas (repetida)', tipo: 'O', receita_despesa: 'R', tipo_conta: 'R', total_result: 'S' },
		{ id: 4, conta: 9, existe: null },
	];

	test('repetida aparece uma vez, órfã só na contagem', async () => {
		falso.quando(/FROM pri\.cenario_previsao CP LEFT JOIN pri\.plano_financeiro/, previsao);
		const p = await consulta.previsao(1);
		expect(p.contas.map((c) => c.id)).toEqual([1, 2]);
		expect(p.orfas).toBe(1);
		expect(p.contas[0].meses[0]).toBe(10);
	});

	test('recusa valor em sintética e grava as analíticas com a soma nas sintéticas', async () => {
		falso.quando(/WHERE C\.CODIGO = :codigo/, [{ codigo: 1, nome: 'C', ano: 2027, filial: 1 }]);
		falso.quando(/FROM pri\.cenario_previsao CP LEFT JOIN pri\.plano_financeiro/, previsao);
		await expect(gravacao.gravarPrevisao(1, [{ conta: 1, meses: zeros() }], TODAS)).rejects.toMatchObject({ status: 422 });
		const { mudancas } = await gravacao.gravarPrevisao(1, [{ conta: 2, meses: ['25,5', ...Array(11).fill(0)] }], TODAS);
		expect(mudancas).toEqual([expect.objectContaining({ conta: 2, antes: [10, ...Array(11).fill(0)], depois: [25.5, ...Array(11).fill(0)] })]);
		const updates = falso.gravados(/UPDATE pri\.cenario_previsao SET VALOR_JAN/);
		expect(updates[0].repl).toMatchObject({ id: 2, v0: 25.5 });
		expect(updates.some((u) => u.repl.id === 1)).toBe(true);
	});

	test('valor acima do limite da coluna é recusado', async () => {
		falso.quando(/WHERE C\.CODIGO = :codigo/, [{ codigo: 1, nome: 'C', ano: 2027, filial: 1 }]);
		falso.quando(/FROM pri\.cenario_previsao CP LEFT JOIN pri\.plano_financeiro/, previsao);
		await expect(gravacao.gravarPrevisao(1, [{ conta: 2, meses: [100000000, ...Array(11).fill(0)] }], TODAS))
			.rejects.toMatchObject({ status: 422, erros: [expect.stringMatching(/99\.999\.999,99/)] });
	});
});
