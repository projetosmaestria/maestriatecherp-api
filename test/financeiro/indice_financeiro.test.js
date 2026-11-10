/*
 * Testes do cadastro de índices financeiros (services/financeiro/indice_financeiro.js), sem banco: validação
 * (descrição, meses, percentual, mês repetido), descrição repetida, gravação dos meses (o que sai, muda e entra,
 * com a troca de meses em duas etapas), ATIVO -1/0 como o desktop, exclusão tudo ou nada com os usos, banco sem as
 * tabelas e listagem com o parâmetro de atualização dos títulos.
 * Rodar: npx jest test/financeiro/indice_financeiro
 */
jest.mock('../../databases/sq_financeiro', () => ({
	query: jest.fn(),
	escape: (v) => `'${v}'`,
	transaction: jest.fn(async (trabalho) => trabalho({ id: 't' })),
}));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => () => criar(),
}));

const financeiro = require('../../databases/sq_financeiro');
const indices = require('../../services/financeiro/indice_financeiro');

let regras = [];
let comandos = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const COLUNAS_TODAS = [
	['dp_financeiro', 'indice_financeiro', 'ID'], ['dp_financeiro', 'item_indice_financeiro', 'INDICE_FINANCEIRO_ID'],
	['dp_financeiro', 'ct_receb', 'INDICE_FINANCEIRO_ID'], ['dp_financeiro', 'tip_rece', 'INDICE_FINANCEIRO_ID'],
	['dp_principal', 'locacoes', 'LIG_ID_INDICE_FINANCEIRO'], ['dp_principal', 'reajuste_aluguel', 'LIG_ID_INDICE_FINANCEIRO'],
].map(([esquema, tabela, coluna]) => ({ esquema, tabela, coluna }));

beforeEach(() => {
	regras = [];
	comandos = [];
	jest.clearAllMocks();
	financeiro.query.mockImplementation(async (sql, opcoes = {}) => {
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) comandos.push({ sql: sql.replace(/\s+/g, ' ').trim(), repl: opcoes.replacements });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return /^\s*INSERT/i.test(sql) ? [99, 1] : [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/information_schema\.COLUMNS/, COLUNAS_TODAS);
});

const INDICE = (codigo, descricao, meses = []) => ({ codigo, descricao, data_cadastro: '2026-11-01', ativo: 'S', meses });
const prepararIndices = (lista) => {
	quando(/FROM indice_financeiro i WHERE i\.ID = :codigo/, (r) => lista.filter((i) => i.codigo === r.codigo).map(({ meses, ...cab }) => cab));
	quando(/FROM item_indice_financeiro\s+WHERE INDICE_FINANCEIRO_ID = :codigo/, (r) => (lista.find((i) => i.codigo === r.codigo) || { meses: [] }).meses);
};

describe('leitura dos dados', () => {
	test('descrição como digitada, ativo padrão S, mês no formato AAAA-MM e percentual com vírgula', () => {
		const { dados, problemas } = indices.lerDados({ descricao: ' IGP-M Fgv ', meses: [{ mes: '2026-10', valor: '0,45' }, { mes: '2026-11-01', valor: -1.234 }] });
		expect(problemas).toEqual([]);
		expect(dados).toEqual({ descricao: 'IGP-M Fgv', ativo: 'S', meses: [{ codigo: 0, mes: '2026-10', valor: 0.45 }, { codigo: 0, mes: '2026-11', valor: -1.23 }] });
	});

	test('descrição obrigatória e até 50; mês e percentual inválidos; mês repetido', () => {
		expect(indices.lerDados({ descricao: '' }).problemas).toEqual(['Informe a descrição do índice.']);
		expect(indices.lerDados({ descricao: 'x'.repeat(51) }).problemas).toEqual(['A descrição deve ter até 50 caracteres.']);
		const { problemas } = indices.lerDados({
			descricao: 'IPCA',
			meses: [{ mes: '', valor: 1 }, { mes: '2026-13', valor: 1 }, { mes: '2026-01', valor: 101 }, { mes: '2026-02', valor: '' },
				{ mes: '2026-03', valor: 0 }, { mes: '2026-03', valor: 1 }],
		});
		expect(problemas).toEqual([
			'Informe o mês (mm/aaaa) nas linhas 1, 2 dos índices mensais.',
			'Informe o percentual entre -100 e 100 em: 01/2026, 02/2026.',
			'Mês repetido nos índices mensais: 03/2026. Cada mês aparece uma vez.',
		]);
	});

	test('ativo desmarcado', () => {
		expect(indices.lerDados({ descricao: 'A', ativo: false }).dados.ativo).toBe('N');
		expect(indices.lerDados({ descricao: 'A', ativo: 'N' }).dados.ativo).toBe('N');
		expect(indices.lerDados({ descricao: 'A', ativo: 'S' }).dados.ativo).toBe('S');
	});
});

describe('validação no banco', () => {
	test('descrição repetida sem diferenciar maiúsculas', async () => {
		quando(/UPPER\(TRIM\(DESCRICAO\)\) = UPPER\(:descricao\)/, (r) => (r.codigo !== 7 ? [{ codigo: 7 }] : []));
		await expect(indices.validar({ descricao: 'igp-m' })).rejects.toMatchObject({ tipo: 'invalido', message: 'Já existe o índice "igp-m" (código 7).' });
		await expect(indices.validar({ descricao: 'igp-m' }, 7)).resolves.toMatchObject({ descricao: 'igp-m' });
	});

	test('banco sem as tabelas responde sem_tabela', async () => {
		quando(/information_schema\.COLUMNS/, COLUNAS_TODAS.filter((c) => c.tabela !== 'item_indice_financeiro'));
		await expect(indices.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});
});

describe('gravação', () => {
	test('inclusão grava ATIVO -1, data de hoje e os meses no dia 1, numa transação', async () => {
		prepararIndices([INDICE(99, 'IGP-M')]);
		await indices.incluir({ descricao: 'IGP-M', meses: [{ mes: '2026-10', valor: 0.45 }] });
		expect(financeiro.transaction).toHaveBeenCalledTimes(1);
		expect(comandos[0].sql).toMatch(/^INSERT INTO indice_financeiro/);
		expect(comandos[0].repl).toMatchObject({ descricao: 'IGP-M', ativo: -1 });
		expect(comandos[0].repl.data).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(comandos[1].repl).toEqual({ mes: '2026-10-01', valor: 0.45, codigo: 99 });
	});

	test('inativo grava 0', async () => {
		prepararIndices([INDICE(99, 'IGP-M')]);
		await indices.incluir({ descricao: 'IGP-M', ativo: 'N' });
		expect(comandos[0].repl.ativo).toBe(0);
	});

	test('plano dos meses: remove, altera, inclui; código de outro índice entra como novo', () => {
		const atuais = [{ codigo: 1, mes: '2026-09', valor: 0.1 }, { codigo: 2, mes: '2026-10', valor: 0.2 }, { codigo: 3, mes: '2026-11', valor: 0.3 }];
		const plano = indices.planejarMeses(atuais, [
			{ codigo: 1, mes: '2026-09', valor: 0.1 }, { codigo: 2, mes: '2026-10', valor: 0.25 }, { codigo: 0, mes: '2026-12', valor: 1 }, { codigo: 50, mes: '2027-01', valor: 2 },
		]);
		expect(plano.removidos).toEqual([3]);
		expect(plano.alterados.map((m) => m.codigo)).toEqual([2]);
		expect(plano.incluidos.map((m) => m.mes)).toEqual(['2026-12', '2027-01']);
	});

	test('alteração com meses trocados entre linhas passa por um mês provisório', async () => {
		prepararIndices([INDICE(5, 'IPCA', [{ codigo: 1, mes: '2026-11', valor: 0.3 }, { codigo: 2, mes: '2026-10', valor: 0.2 }])]);
		const { antes } = await indices.alterar('5', { descricao: 'IPCA', meses: [{ codigo: 1, mes: '2026-10', valor: 0.3 }, { codigo: 2, mes: '2026-11', valor: 0.2 }] });
		expect(antes.descricao).toBe('IPCA');
		const sqls = comandos.map((c) => c.sql);
		expect(sqls[0]).toMatch(/^UPDATE indice_financeiro SET DESCRICAO/);
		expect(sqls.filter((s) => /DATE_ADD\('1000-01-01'/.test(s))).toHaveLength(2);
		const finais = comandos.filter((c) => /SET MES_REFERENCIA = :mes/.test(c.sql)).map((c) => c.repl);
		expect(finais).toEqual([{ mes: '2026-10-01', valor: 0.3, id: 1, codigo: 5 }, { mes: '2026-11-01', valor: 0.2, id: 2, codigo: 5 }]);
		expect(sqls.some((s) => /^DELETE/.test(s))).toBe(false);
	});

	test('mês repetido barrado pelo índice único vira 422', async () => {
		prepararIndices([INDICE(5, 'IPCA')]);
		quando(/^\s*INSERT INTO item_indice_financeiro/, Object.assign(new Error('dup'), { original: { code: 'ER_DUP_ENTRY' } }));
		await expect(indices.alterar('5', { descricao: 'IPCA', meses: [{ mes: '2026-10', valor: 1 }] })).rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('meses para o log', () => {
		expect(indices.mesesParaLog([{ mes: '2026-11', valor: 0.45 }, { mes: '2026-10', valor: -1 }])).toBe('11/2026: 0,45%; 10/2026: -1,00%');
	});
});

describe('exclusão', () => {
	test('tudo ou nada: índice em uso bloqueia todos, com a contagem de cada uso', async () => {
		prepararIndices([INDICE(1, 'IGP-DI'), INDICE(2, 'GERAL 1')]);
		quando(/FROM dp_principal\.locacoes WHERE LIG_ID_INDICE_FINANCEIRO IN/, [{ codigo: 1, qtd: 2570 }]);
		quando(/FROM dp_financeiro\.ct_receb WHERE INDICE_FINANCEIRO_ID IN/, [{ codigo: 1, qtd: 1 }]);
		const erro = await indices.excluir('1,2').catch((e) => e);
		expect(erro.tipo).toBe('em_uso');
		expect(erro.detalhes.bloqueados).toEqual([{ codigo: 1, descricao: 'IGP-DI', usos: ['1 título a receber', '2.570 locações'] }]);
		expect(comandos).toEqual([]);
	});

	test('tabela de uso ausente no banco é ignorada; exclui meses e cabeçalho', async () => {
		quando(/information_schema\.COLUMNS/, COLUNAS_TODAS.filter((c) => !['locacoes', 'reajuste_aluguel'].includes(c.tabela)));
		prepararIndices([INDICE(2, 'GERAL 1')]);
		const excluidos = await indices.excluir('2');
		expect(excluidos.map((e) => e.descricao)).toEqual(['GERAL 1']);
		const consultas = financeiro.query.mock.calls.map(([sql]) => sql);
		expect(consultas.some((s) => /locacoes WHERE/.test(s))).toBe(false);
		expect(comandos.map((c) => c.sql)).toEqual([
			'DELETE FROM item_indice_financeiro WHERE INDICE_FINANCEIRO_ID IN (:codigos)',
			'DELETE FROM indice_financeiro WHERE ID IN (:codigos)',
		]);
	});

	test('código inexistente: nada é excluído', async () => {
		prepararIndices([INDICE(1, 'IGP-DI')]);
		await expect(indices.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(comandos).toEqual([]);
	});
});

describe('listagem', () => {
	test('situação, busca, colunas de uso ausentes viram 0 e o parâmetro de atualização dos títulos', async () => {
		quando(/information_schema\.COLUMNS/, COLUNAS_TODAS.filter((c) => c.tabela !== 'ct_receb'));
		quando(/SELECT COUNT\(\*\) total FROM indice_financeiro/, [{ total: 1 }]);
		quando(/FROM dp_principal\.parametros/, [{ ATUALIZAR_TITULOS_INDICE_FINAN: 'N' }]);
		quando(/FROM indice_financeiro i\s+WHERE[\s\S]*ORDER BY/, [{ codigo: 1, descricao: 'IGP-DI', data_cadastro: '2018-11-13', ativo: 'S', col_titulos: '0', col_qtd_meses: '3' }]);
		const r = await indices.listar({ situacao: 'ativos', texto: 'igp', colunas: 'titulos,qtd_meses', ordem: '[{"campo":"qtd_meses","ordem":"desc"}]' }, { permitido: () => true });
		expect(r).toEqual({ total: 1, parametro_atualizar_titulos: 'N', data: [{ codigo: 1, descricao: 'IGP-DI', data_cadastro: '2018-11-13', ativo: 'S', col_titulos: 0, col_qtd_meses: 3 }] });
		const sql = financeiro.query.mock.calls.map(([s]) => s).find((s) => /ORDER BY/.test(s));
		expect(sql).toMatch(/i\.ATIVO <> 0/);
		expect(sql).toMatch(/i\.DESCRICAO LIKE :palavra0/);
		expect(sql).toMatch(/, 0 col_titulos/);
		expect(sql).toMatch(/ORDER BY col_qtd_meses DESC/);
	});

	test('filtro avançado inválido vira 422', async () => {
		await expect(indices.listar({ avancado: '{"op":"E","itens":[{"campo":"xx","operador":"igual","valor":1}]}' }, { permitido: () => true }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('log da alteração', () => {
	test('meses no log só com o que mudou (alterado, incluído e removido)', () => {
		jest.isolateModules(() => {
			jest.doMock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
			const { paraLogAlteracao } = require('../../controllers/financeiro/indice_financeiro');
			const antes = { descricao: 'IGP-M', ativo: 'S', data_cadastro: '2025-12-02', meses: [{ mes: '2026-10', valor: 0.83 }, { mes: '2026-09', valor: 0.2 }, { mes: '2026-08', valor: 0.1 }] };
			const depois = { descricao: 'IGP-M', ativo: 'S', data_cadastro: '2025-12-02', meses: [{ mes: '2026-11', valor: 0.45 }, { mes: '2026-10', valor: 0.38 }, { mes: '2026-09', valor: 0.2 }] };
			const log = paraLogAlteracao(antes, depois);
			expect(log.antes.meses).toBe('10/2026: 0,83%; 08/2026: 0,10%');
			expect(log.depois.meses).toBe('11/2026: 0,45%; 10/2026: 0,38%');
			expect(log.depois.descricao).toBe('IGP-M');
		});
	});
});
