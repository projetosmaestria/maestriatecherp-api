/*
 * Testes do cadastro de feriados (services/financeiro/feriado.js), sem banco: validação (empresa liberada, descrição,
 * período), período repetido, gravação com os booleanos do desktop ('True'/'False'), feriado do Pedagógico alterado e
 * excluído com o recálculo das turmas afetadas, exclusão tudo ou nada, empresas liberadas e banco sem o _pedagogico.
 * Rodar: npx jest test/financeiro/feriado
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `\`dp_${sufixo}\``, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => () => criar(),
}));

jest.mock('../../services/pedagogia/pre_pauta', () => ({ recalcularAfetadas: jest.fn(async () => ({ turmas: [], avisos: [] })) }));

const principal = require('../../databases/sq_principal');
const prePauta = require('../../services/pedagogia/pre_pauta');
const feriados = require('../../services/financeiro/feriado');

let regras = [];
let gravacoes = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	gravacoes = [];
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) {
			gravacoes.push({ sql, valores: opcoes.replacements || {} });
			return /^\s*INSERT/i.test(sql) ? [55, 1] : undefined;
		}
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES FROM `dp_pedagogico`/, [{ t: 'feriado' }, { t: 'turma' }]);
	quando(/FROM `dp_principal`\.empresas WHERE FILIAL = :filial/, (r) => ([1, 2].includes(r.filial) ? [{ FILIAL: r.filial }] : []));
	quando(/usuario_filial/, [{ f: 1 }]);
});

const SUPERVISOR = { supervisor: 'S' };
const USUARIO = { userId: 7 };
const FERIADO = (codigo, extra = {}) => ({
	codigo, filial: 1, empresa: 'MATRIZ', cidade: 'MARINGA', descricao: 'Natal', data_inicial: '2026-12-25', data_final: '2026-12-25',
	dias: 1, administrativo: 'S', pedagogico: 'N', ativo: 'S', turma_id: 0, turma: '', somente_desktop: 'N', data_cadastro: '2026-11-09', data_alteracao: '', ...extra,
});
const prepararFeriados = (lista) => quando(/WHERE f\.ID_FERIADO = :codigo/, (r) => lista.filter((f) => f.codigo === r.codigo));
const VALIDO = { filial: 1, descricao: ' Natal ', data_inicial: '2026-12-25', data_final: '2026-12-25', administrativo: 'S', ativo: 'S' };

describe('leitura dos dados', () => {
	test('limpa a descrição sem mudar maiúsculas e lê os S/N', () => {
		const { dados, problemas } = feriados.lerDados({ ...VALIDO, administrativo: true, ativo: 'N' });
		expect(problemas).toEqual([]);
		expect(dados).toEqual({ filial: 1, descricao: 'Natal', data_inicial: '2026-12-25', data_final: '2026-12-25', administrativo: 'S', pedagogico: null, ativo: 'N' });
		expect(feriados.lerDados({ ...VALIDO, pedagogico: 'S' }).dados.pedagogico).toBe('S');
	});

	test('ativo vale S quando não vem', () => {
		expect(feriados.lerDados({ ...VALIDO, ativo: undefined }).dados.ativo).toBe('S');
	});

	test('obrigatórios, tamanho e período invertido', () => {
		expect(feriados.lerDados({}).problemas).toEqual([
			'Informe a empresa.', 'Informe a descrição do feriado.', 'Informe o período inicial.', 'Informe o período final.',
		]);
		expect(feriados.lerDados({ ...VALIDO, descricao: 'x'.repeat(101) }).problemas).toEqual(['A descrição deve ter até 100 caracteres.']);
		expect(feriados.lerDados({ ...VALIDO, data_inicial: '2026-12-26' }).problemas).toEqual(['O período final não pode ser antes do inicial.']);
		expect(feriados.lerDados({ ...VALIDO, data_final: '2026-02-30' }).problemas).toEqual(['Informe o período final.']);
	});
});

describe('validação no banco', () => {
	test('empresa inexistente ou não liberada', async () => {
		await expect(feriados.validar({ ...VALIDO, filial: 9 }, SUPERVISOR)).rejects.toMatchObject({ tipo: 'invalido', message: 'Empresa 9 não encontrada.' });
		await expect(feriados.validar({ ...VALIDO, filial: 2 }, USUARIO)).rejects.toMatchObject({ tipo: 'invalido', message: 'A empresa 2 não está liberada para você.' });
	});

	test('mesmo período na mesma empresa (sem turma) não repete', async () => {
		quando(/PERIODO_INICIAL = :inicio AND f\.PERIODO_FINAL = :fim/, (r) => (r.codigo === 3 ? [] : [{ codigo: 3, descricao: 'Natal' }]));
		await expect(feriados.validar(VALIDO, SUPERVISOR)).rejects.toMatchObject({
			tipo: 'invalido', message: 'Já existe o feriado "Natal" do dia 25/12/2026 nesta empresa (código 3).',
		});
		await expect(feriados.validar(VALIDO, SUPERVISOR, 3)).resolves.toMatchObject({ descricao: 'Natal' });
	});

	test('banco sem o _pedagogico responde sem_tabela', async () => {
		const erro = new Error('Unknown database');
		erro.original = { code: 'ER_BAD_DB_ERROR' };
		quando(/SHOW TABLES FROM `dp_pedagogico`/, erro);
		await expect(feriados.listar({}, { permitido: () => true, req: SUPERVISOR })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});
});

describe('gravação', () => {
	test('inclui com os textos True/False do desktop, sem turma e não pedagógico', async () => {
		prepararFeriados([FERIADO(55)]);
		const novo = await feriados.incluir({ ...VALIDO, administrativo: 'N' }, SUPERVISOR);
		expect(novo.codigo).toBe(55);
		const [insert] = gravacoes;
		expect(insert.sql).toMatch(/INSERT INTO `dp_pedagogico`\.feriado/);
		expect(insert.sql).toMatch(/VALUES \(:filial, :descricao, :pedagogico, :administrativo, :data_inicial, :data_final, 'False', :ativo, :hoje, NULL, 0, 0\)/);
		expect(insert.valores).toMatchObject({ filial: 1, descricao: 'Natal', pedagogico: 'False', administrativo: 'False', ativo: 'True' });
	});

	test('altera e grava a data de alteração; devolve antes e depois', async () => {
		const leituras = [FERIADO(4), FERIADO(4, { descricao: 'Natal (meio período)', ativo: 'N' })];
		quando(/WHERE f\.ID_FERIADO = :codigo/, () => [leituras.length > 1 ? leituras.shift() : leituras[0]]);
		const { antes, depois } = await feriados.alterar('4', { ...VALIDO, descricao: 'Natal (meio período)', ativo: 'N' }, SUPERVISOR);
		expect(antes.descricao).toBe('Natal');
		expect(depois).toMatchObject({ descricao: 'Natal (meio período)', ativo: 'N' });
		const update = gravacoes.find((g) => /^\s*UPDATE/.test(g.sql));
		expect(update.sql).toMatch(/DATA_ALTERACAO = :hoje WHERE ID_FERIADO = :codigo/);
		expect(update.valores).toMatchObject({ codigo: 4, descricao: 'Natal (meio período)', ativo: 'False', administrativo: 'True', pedagogico: null });
	});

	test('feriado do Pedagógico (turma ou pedagógico) é alterado e recalcula as turmas do antes e do depois', async () => {
		const leituras = [FERIADO(5, { turma_id: 12, turma: 'TEENS 1', pedagogico: 'S' }), FERIADO(5, { turma_id: 12, turma: 'TEENS 1', pedagogico: 'S', data_inicial: '2026-12-24', data_final: '2026-12-24' })];
		quando(/WHERE f\.ID_FERIADO = :codigo/, () => [leituras.length > 1 ? leituras.shift() : leituras[0]]);
		prePauta.recalcularAfetadas.mockResolvedValueOnce({ turmas: [{ codigo: 12, descricao: 'TEENS 1' }], avisos: [] });
		const r = await feriados.alterar('5', { ...VALIDO, data_inicial: '2026-12-24', data_final: '2026-12-24', pedagogico: 'S' }, SUPERVISOR);
		expect(r.recalculo.turmas).toHaveLength(1);
		const update = gravacoes.find((g) => /^\s*UPDATE/.test(g.sql));
		expect(update.valores.pedagogico).toBe('True');
		const [lista] = prePauta.recalcularAfetadas.mock.calls[0];
		expect(lista.map((f) => [f.turma, f.inicio, f.pedagogico])).toEqual([[12, '2026-12-25', true], [12, '2026-12-24', true]]);
	});

	test('feriado de empresa não liberada não é encontrado', async () => {
		quando(/WHERE f\.ID_FERIADO = :codigo AND f\.LIG_ID_EMPRESA IN \(1\)/, []);
		await expect(feriados.ler(4, USUARIO)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('exclusão', () => {
	test('feriado do Pedagógico é excluído e recalcula a turma', async () => {
		prepararFeriados([FERIADO(1), FERIADO(2, { descricao: 'Férias', turma_id: 9, turma: 'KIDS', pedagogico: 'S' })]);
		const excluidos = await feriados.excluir('1,2', SUPERVISOR);
		expect(excluidos.map((f) => f.codigo)).toEqual([1, 2]);
		expect(excluidos.recalculo).toEqual({ turmas: [], avisos: [] });
		expect(prePauta.recalcularAfetadas.mock.calls[0][0].map((f) => f.turma)).toEqual([0, 9]);
	});

	test('código inexistente: nada é excluído', async () => {
		prepararFeriados([FERIADO(1)]);
		await expect(feriados.excluir('1,3', SUPERVISOR)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(gravacoes).toEqual([]);
	});

	test('exclui os administrativos e devolve os registros para o log', async () => {
		prepararFeriados([FERIADO(1), FERIADO(2)]);
		const excluidos = await feriados.excluir('1,2,2', SUPERVISOR);
		expect(excluidos.map((f) => f.codigo)).toEqual([1, 2]);
		expect(gravacoes[0].sql).toMatch(/DELETE FROM `dp_pedagogico`\.feriado WHERE ID_FERIADO IN \(:codigos\)/);
		expect(gravacoes[0].valores).toEqual({ codigos: [1, 2] });
	});
});

describe('listagem', () => {
	test('padrão: só ativos, empresas liberadas e período inicial mais recente primeiro', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 2 }]);
		await feriados.listar({}, { permitido: () => true, req: USUARIO });
		const sqlLista = principal.query.mock.calls.map(([sql]) => sql).find((s) => /ORDER BY/.test(s));
		expect(sqlLista).toMatch(/IF\(UPPER\(f\.SITUACAO\) = 'FALSE', 'N', 'S'\) = 'S'/);
		expect(sqlLista).toMatch(/AND f\.LIG_ID_EMPRESA IN \(1\)/);
		expect(sqlLista).toMatch(/ORDER BY f\.PERIODO_INICIAL DESC, f\.ID_FERIADO DESC/);
	});

	test('período sobreposto, tipo pedagógico e total', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 4 }]);
		const r = await feriados.listar({ data_inicial: '2026-01-01', data_final: '2026-12-31', tipo: 'pedagogicos', situacao: 'todos', somente_total: '1' },
			{ permitido: () => true, req: SUPERVISOR });
		expect(r).toEqual({ total: 4 });
		const [sql, { replacements }] = principal.query.mock.calls.find(([s]) => /COUNT/.test(s));
		expect(sql).toMatch(/f\.PERIODO_FINAL >= :dataInicial AND f\.PERIODO_INICIAL <= :dataFinal/);
		expect(sql).toMatch(/UPPER\(f\.TIPO_PEDAGOGICO\) = 'TRUE', 'S', 'N'\) = 'S'/);
		expect(sql).not.toMatch(/SITUACAO\) = 'FALSE', 'N', 'S'\) =/);
		expect(replacements).toMatchObject({ dataInicial: '2026-01-01', dataFinal: '2026-12-31' });
	});

	test('filtro avançado inválido responde 422 (invalido)', async () => {
		await expect(feriados.listar({ avancado: '{"op":"E","itens":[{"campo":"xyz","operador":"igual","valor":1}]}' }, { permitido: () => true, req: SUPERVISOR }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('empresas liberadas', () => {
	test('usuário comum só recebe as liberadas', async () => {
		quando(/FROM `dp_principal`\.empresas e WHERE 1 = 1/, () => [{ filial: '1', nome: 'MATRIZ', cidade: 'MARINGA', uf: 'PR' }]);
		const lista = await feriados.empresas(USUARIO);
		expect(lista).toEqual([{ filial: 1, nome: 'MATRIZ', cidade: 'MARINGA', uf: 'PR' }]);
		const sql = principal.query.mock.calls.map(([s]) => s).find((s) => /FROM `dp_principal`\.empresas e/.test(s));
		expect(sql).toMatch(/AND e\.FILIAL IN \(1\)/);
	});
});
