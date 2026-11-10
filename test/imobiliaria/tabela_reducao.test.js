/*
 * Testes do cadastro da tabela de isenção e redução do IR mensal (services/imobiliaria/tabela_reducao.js), sem banco:
 * validação (vigência, valor e índice, 1 ou 2 faixas contínuas começando em zero, desconto simplificado), vigência
 * sobreposta, gravação das faixas numeradas pela posição, listagem com busca e situação e exclusão tudo ou nada.
 * Rodar: npx jest test/imobiliaria/tabela_reducao
 */
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${v}'`,
	transaction: jest.fn(async (fn) => fn('trx')),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0' }));

const principal = require('../../databases/sq_principal');
const tabelas = require('../../services/imobiliaria/tabela_reducao');

/** Respostas do banco: a primeira regra cujo padrão casa com o SQL. */
let regras = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const sqls = () => principal.query.mock.calls.map(([sql, opcoes]) => ({ sql: sql.replace(/\s+/g, ' '), r: (opcoes && opcoes.replacements) || {} }));
beforeEach(() => {
	regras = [];
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = regra[1];
		if (resposta instanceof Error) throw resposta;
		return typeof resposta === 'function' ? resposta(opcoes.replacements || {}) : resposta;
	});
});

// Tabela de 2026 da Lei 15.270/2025: redução total até 5.000,00 e parcial até 7.350,00
const VALIDA = () => ({
	data_vigencia_inicial: '2026-01-01',
	data_vigencia_final: '2026-12-31',
	valor_reducao: '978,62',
	indice_reducao: '0,133145',
	faixas: [
		{ renda_inicial: 0, renda_final: '5000', desconto_simplificado: '607.20' },
		{ renda_inicial: '5000.01', renda_final: '7.350,00', desconto_simplificado: 607.2 },
	],
});
const erros = async (corpo) => {
	try {
		await tabelas.validar(corpo);
	} catch (e) {
		return e.detalhes.erros;
	}
	return [];
};

describe('validação', () => {
	test('tabela da lei é aceita e normalizada (centavos, 6 casas no índice, faixa pela posição)', async () => {
		const dados = await tabelas.validar(VALIDA());
		expect(dados).toEqual({
			data_vigencia_inicial: '2026-01-01',
			data_vigencia_final: '2026-12-31',
			valor_reducao: 978.62,
			indice_reducao: 0.133145,
			faixas: [
				{ faixa: 1, renda_inicial: 0, renda_final: 5000, desconto_simplificado: 607.2 },
				{ faixa: 2, renda_inicial: 5000.01, renda_final: 7350, desconto_simplificado: 607.2 },
			],
		});
	});

	test('campos obrigatórios: todos os problemas numa resposta só', async () => {
		expect(await erros({})).toEqual([
			'Informe a data inicial da vigência.',
			'Informe a data final da vigência.',
			'Informe o valor da redução (maior que zero).',
			'Informe o índice de redução (maior que zero).',
			'Inclua ao menos uma faixa.',
		]);
	});

	test('vigência invertida e índice fora de 0 a 1', async () => {
		const lista = await erros({ ...VALIDA(), data_vigencia_inicial: '2026-12-31', data_vigencia_final: '2026-01-01', indice_reducao: 1 });
		expect(lista).toContain('A data final da vigência deve ser igual ou posterior à data inicial.');
		expect(lista).toContain('O índice de redução deve ser menor que 1 (ex.: 0,133145).');
		expect(await erros({ ...VALIDA(), indice_reducao: '0,0000001' })).toEqual(['O índice de redução tem no máximo 6 casas decimais (ex.: 0,133145).']);
	});

	test('no máximo 2 faixas', async () => {
		const corpo = VALIDA();
		corpo.faixas.push({ renda_inicial: 7350.01, renda_final: 9000, desconto_simplificado: 607.2 });
		expect(await erros(corpo)).toEqual([expect.stringMatching(/no máximo 2 faixas/)]);
	});

	test('faixas contínuas, 1ª começando em zero, renda final maior e desconto simplificado', async () => {
		const corpo = VALIDA();
		corpo.faixas = [
			{ renda_inicial: 10, renda_final: 5000, desconto_simplificado: 0 },
			{ renda_inicial: 5100, renda_final: 5050, desconto_simplificado: 607.2 },
		];
		expect(await erros(corpo)).toEqual([
			'Faixa 1: informe o desconto simplificado (maior que zero).',
			'Faixa 1: a renda inicial deve ser zero (a faixa cobre a renda desde o início).',
			'Faixa 2: a renda final deve ser maior que a renda inicial.',
			'Faixa 2: a renda inicial deve ser 5.000,01 (0,01 depois do fim da faixa 1).',
		]);
	});

	test('uma faixa só é aceita', async () => {
		const corpo = VALIDA();
		corpo.faixas = [corpo.faixas[0]];
		expect(await erros(corpo)).toEqual([]);
	});

	test('vigência que coincide com outra tabela (ignorando a própria)', async () => {
		quando(/FROM tabela_reducao WHERE ID <> :codigo/, (r) => (r.codigo === 3 ? [] : [{ codigo: 3, inicial: '2026-06-01', final: '2027-05-31' }]));
		expect(await erros(VALIDA())).toEqual([expect.stringMatching(/coincide com a da tabela 3 \(01\/06\/2026 a 31\/05\/2027\)/)]);
		await expect(tabelas.validar(VALIDA(), { codigoAtual: 3 })).resolves.toBeTruthy();
	});
});

describe('gravação', () => {
	test('inclusão grava cabeçalho e faixas numeradas, com alíquota zero, numa transação', async () => {
		quando(/INSERT INTO tabela_reducao \(/, [7]);
		quando(/FROM tabela_reducao t WHERE t.ID = :codigo/, [{ codigo: 7, data_vigencia_inicial: '2026-01-01', data_vigencia_final: '2026-12-31', valor_reducao: '978.62', indice_reducao: '0.133145', qtd_faixas: 2 }]);
		quando(/FROM tabela_reducao_faixas WHERE TABELA IN/, [
			{ tabela: 7, faixa: 1, renda_inicial: '0.00', renda_final: '5000.00', desconto_simplificado: '607.20' },
			{ tabela: 7, faixa: 2, renda_inicial: '5000.01', renda_final: '7350.00', desconto_simplificado: '607.20' },
		]);
		const tabela = await tabelas.incluir(VALIDA());
		expect(principal.transaction).toHaveBeenCalledTimes(1);
		const insercoes = sqls().filter((q) => /INSERT INTO tabela_reducao_faixas/.test(q.sql));
		expect(insercoes.map((q) => q.r)).toEqual([
			{ codigo: 7, faixa: 1, renda_inicial: 0, renda_final: 5000, desconto_simplificado: 607.2 },
			{ codigo: 7, faixa: 2, renda_inicial: 5000.01, renda_final: 7350, desconto_simplificado: 607.2 },
		]);
		expect(insercoes[0].sql).toMatch(/ALIQUOTA, DEDUCAO\) VALUES \(:codigo, :faixa, :renda_inicial, :renda_final, 0, :desconto_simplificado\)/);
		expect(tabela).toMatchObject({ codigo: 7, valor_reducao: 978.62, indice_reducao: 0.133145, faixas: [{ faixa: 1 }, { faixa: 2 }] });
	});

	test('alteração de tabela inexistente responde não encontrada', async () => {
		await expect(tabelas.alterar('99', VALIDA())).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('listagem', () => {
	test('busca por ano, situação e página', async () => {
		quando(/SELECT COUNT\(\*\) total FROM tabela_reducao t/, [{ total: 1 }]);
		quando(/SELECT t.ID codigo[\s\S]*FROM tabela_reducao t WHERE/, [{ codigo: 1, data_vigencia_inicial: '2026-01-01', data_vigencia_final: '2026-12-31', valor_reducao: '978.62', indice_reducao: '0.133145', situacao: 'V', qtd_faixas: 2, isencao_ate: '5000.00', reducao_ate: '7350.00', desconto_simplificado: '607.20' }]);
		const r = await tabelas.listar({ texto: '2026', situacao: 'V', limit: '25', offset: '0' }, { permitido: () => true });
		expect(r).toEqual({
			total: 1,
			data: [expect.objectContaining({ codigo: 1, situacao: 'V', situacao_nome: 'Vigente', isencao_ate: 5000, reducao_ate: 7350, desconto_simplificado: 607.2, qtd_faixas: 2 })],
		});
		const contagem = sqls().find((q) => /COUNT\(\*\) total/.test(q.sql));
		expect(contagem.r).toMatchObject({ situacao: 'V', codigo_busca: 2026, ano_inicio: '2026-01-01', ano_fim: '2026-12-31' });
	});

	test('somente_total devolve só a contagem; texto sem sentido não traz nada', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		expect(await tabelas.listar({ texto: 'xyz', somente_total: '1' }, { permitido: () => true })).toEqual({ total: 0 });
		expect(sqls()[0].sql).toMatch(/1 = 0/);
	});
});

describe('exclusão', () => {
	test('exclui qualquer vigência, faixas antes da tabela (chave estrangeira)', async () => {
		quando(/FROM tabela_reducao t WHERE t.ID = :codigo/, (r) => [{ codigo: r.codigo, data_vigencia_inicial: '2020-01-01', data_vigencia_final: '2020-12-31' }]);
		const excluidas = await tabelas.excluir('1,2');
		expect(excluidas).toHaveLength(2);
		const exclusoes = sqls().filter((q) => /^DELETE/.test(q.sql)).map((q) => q.sql);
		expect(exclusoes).toEqual(['DELETE FROM tabela_reducao_faixas WHERE TABELA IN (:codigos)', 'DELETE FROM tabela_reducao WHERE ID IN (:codigos)']);
	});

	test('código inexistente: nada é excluído', async () => {
		quando(/FROM tabela_reducao t WHERE t.ID = :codigo/, (r) => (r.codigo === 1 ? [{ codigo: 1 }] : []));
		await expect(tabelas.excluir('1,5')).rejects.toMatchObject({ tipo: 'nao_encontrado', message: expect.stringMatching(/5\. Nada foi excluído/) });
		expect(sqls().some((q) => /^DELETE/.test(q.sql))).toBe(false);
	});
});
