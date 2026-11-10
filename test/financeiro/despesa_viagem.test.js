/*
 * Testes do cadastro de despesas de viagem (services/financeiro/despesa_viagem.js), sem banco: validação
 * (descrição, tamanho, valor, ativo), descrição repetida, listagem (busca, situação, ordem), exclusão tudo ou
 * nada com as solicitações de viagem e banco sem as tabelas.
 * Rodar: npx jest test/financeiro/despesa_viagem
 */
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const financeiro = require('../../databases/sq_financeiro');
const despesas = require('../../services/financeiro/despesa_viagem');

let regras = [];
let chamadas = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	chamadas = [];
	jest.clearAllMocks();
	financeiro.query.mockImplementation(async (sql, opcoes = {}) => {
		chamadas.push({ sql, repl: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE 'despesas_viagem'/, [{ t: 'despesas_viagem' }]);
	quando(/SHOW TABLES LIKE 'item_solicitacao_viagem'/, [{ t: 'item_solicitacao_viagem' }]);
});

const DESPESA = (codigo, descricao, ativo = 'S') => ({ codigo, descricao, valor: '100.00', ativo });
const prepararDespesas = (lista) => quando(/FROM despesas_viagem d WHERE d\.ID = :codigo/, (r) => lista.filter((d) => d.codigo === r.codigo));

describe('leitura dos dados', () => {
	test('descrição como digitada (sem maiúsculas forçadas), valor com vírgula e ativo padrão S', () => {
		const { dados, problemas } = despesas.lerDados({ descricao: '  Diária   de viagem ', valor: '1.234,56' });
		expect(problemas).toEqual([]);
		expect(dados).toEqual({ descricao: 'Diária de viagem', valor: 1234.56, ativo: 'S' });
	});

	test('valor vazio vale zero; ativo N mantido', () => {
		expect(despesas.lerDados({ descricao: 'Pedágio', valor: '', ativo: 'N' }).dados).toEqual({ descricao: 'Pedágio', valor: 0, ativo: 'N' });
	});

	test('descrição obrigatória, tamanho e valor negativo', () => {
		expect(despesas.lerDados({ descricao: '', valor: -1 }).problemas).toEqual([
			'Informe a descrição da despesa.',
			'Informe o valor da despesa, zero ou maior.',
		]);
		expect(despesas.lerDados({ descricao: 'x'.repeat(201), valor: 'abc' }).problemas).toEqual([
			'A descrição deve ter até 200 caracteres.',
			'Informe o valor da despesa, zero ou maior.',
		]);
	});
});

describe('gravação', () => {
	test('descrição repetida (sem diferenciar maiúsculas) responde inválido com o código e a situação', async () => {
		quando(/UPPER\(TRIM\(DESCRICAO\)\)/, [{ codigo: 7, ativo: 'N' }]);
		await expect(despesas.incluir({ descricao: 'alimentação', valor: 10 })).rejects.toMatchObject({
			tipo: 'invalido',
			message: 'Já existe a despesa "alimentação" (código 7, inativa).',
		});
	});

	test('inclui com o ativo escolhido e devolve o registro', async () => {
		quando(/INSERT INTO despesas_viagem/, [12, 1]);
		prepararDespesas([DESPESA(12, 'Hospedagem', 'N')]);
		const nova = await despesas.incluir({ descricao: 'Hospedagem', valor: '150', ativo: 'N' });
		expect(nova).toEqual({ codigo: 12, descricao: 'Hospedagem', valor: 100, ativo: 'N' });
		const insert = chamadas.find((c) => /INSERT/.test(c.sql));
		expect(insert.repl).toEqual({ descricao: 'Hospedagem', valor: 150, ativo: 'N' });
	});

	test('alterar não reativa sozinho: grava o ativo enviado', async () => {
		prepararDespesas([DESPESA(3, 'Combustível', 'N')]);
		await despesas.alterar('3', { descricao: 'Combustível', valor: 0, ativo: 'N' });
		const update = chamadas.find((c) => /UPDATE despesas_viagem/.test(c.sql));
		expect(update.repl).toMatchObject({ codigo: 3, ativo: 'N', valor: 0 });
		// A conferência de repetida ignora o próprio registro
		const repetida = chamadas.find((c) => /UPPER\(TRIM/.test(c.sql));
		expect(repetida.repl.codigo).toBe(3);
	});

	test('alterar despesa inexistente responde não encontrado', async () => {
		await expect(despesas.alterar('99', { descricao: 'X' })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('listagem', () => {
	test('busca por palavras e código, situação ativa e ordem padrão pela descrição', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY/, [DESPESA(5, 'Alimentação')]);
		const r = await despesas.listar({ texto: '5', ativo: 'S' }, { permitido: () => true });
		expect(r).toEqual({ total: 1, data: [{ codigo: 5, descricao: 'Alimentação', valor: 100, ativo: 'S' }] });
		const lista = chamadas.find((c) => /ORDER BY/.test(c.sql));
		expect(lista.sql).toMatch(/\(\(d\.DESCRICAO LIKE :palavra0\) OR d\.ID = :codigoTexto\)/);
		expect(lista.sql).toMatch(/IFNULL\(d\.ATIVO, 'S'\) <> 'N'/);
		expect(lista.sql).toMatch(/ORDER BY d\.DESCRICAO ASC, d\.ID ASC/);
		expect(lista.repl).toEqual({ palavra0: '%5%', codigoTexto: 5 });
	});

	test('coluna extra de solicitações, ordenada por ela', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY/, [{ ...DESPESA(5, 'Alimentação'), col_solicitacoes: '3' }]);
		const r = await despesas.listar({ colunas: 'descricao,solicitacoes', ordem: '[{"campo":"solicitacoes","ordem":"desc"}]' }, { permitido: () => true });
		expect(r.data[0].col_solicitacoes).toBe(3);
		const lista = chamadas.find((c) => /ORDER BY/.test(c.sql));
		expect(lista.sql).toMatch(/item_solicitacao_viagem i WHERE i\.DESPESAS_VIAGEM_ID = d\.ID\) col_solicitacoes/);
		expect(lista.sql).toMatch(/ORDER BY col_solicitacoes DESC/);
	});

	test('filtro avançado inválido responde inválido; somente_total só conta', async () => {
		await expect(despesas.listar({ avancado: '{"op":"E","itens":[{"campo":"xyz","operador":"igual","valor":1}]}' }, { permitido: () => true }))
			.rejects.toMatchObject({ tipo: 'invalido' });
		quando(/SELECT COUNT\(\*\) total/, [{ total: 4 }]);
		expect(await despesas.listar({ somente_total: '1', avancado: '{"op":"E","itens":[{"campo":"ativo","operador":"nao"}]}' }, { permitido: () => true }))
			.toEqual({ total: 4 });
	});
});

describe('exclusão', () => {
	test('tudo ou nada: despesa em solicitação de viagem bloqueia todas', async () => {
		prepararDespesas([DESPESA(1, 'Alimentação'), DESPESA(2, 'Hospedagem')]);
		quando(/FROM item_solicitacao_viagem/, [{ codigo: 2, qtd: 3 }]);
		await expect(despesas.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [{ codigo: 2, nome: 'Hospedagem', usos: ['3 solicitação(ões) de viagem'] }] },
		});
		expect(chamadas.some((c) => /DELETE/.test(c.sql))).toBe(false);
	});

	test('sem uso exclui e devolve os registros para o log', async () => {
		prepararDespesas([DESPESA(1, 'Alimentação')]);
		const excluidas = await despesas.excluir('1');
		expect(excluidas.map((d) => d.descricao)).toEqual(['Alimentação']);
		expect(chamadas.find((c) => /DELETE FROM despesas_viagem/.test(c.sql)).repl).toEqual({ codigos: [1] });
	});

	test('código inexistente não exclui nada', async () => {
		prepararDespesas([DESPESA(1, 'Alimentação')]);
		await expect(despesas.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('banco sem as tabelas', () => {
	test('sem despesas_viagem: aviso claro', async () => {
		quando(/SHOW TABLES LIKE 'despesas_viagem'/, []);
		await expect(despesas.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('sem item_solicitacao_viagem: exclui sem conferir uso e a coluna vira 0', async () => {
		quando(/SHOW TABLES LIKE 'item_solicitacao_viagem'/, []);
		prepararDespesas([DESPESA(1, 'Alimentação')]);
		await despesas.excluir('1');
		expect(chamadas.some((c) => /FROM item_solicitacao_viagem/.test(c.sql))).toBe(false);
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		await despesas.listar({ colunas: 'solicitacoes' }, { permitido: () => true });
		expect(chamadas.find((c) => /ORDER BY/.test(c.sql)).sql).toMatch(/, 0 col_solicitacoes/);
	});
});
