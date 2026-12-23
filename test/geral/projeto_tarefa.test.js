/*
 * Testes de Projetos > Tarefas, sem banco: catálogos do filtro avançado e das colunas, condições da listagem, ordem,
 * direitos (responsável, auxiliar, criador, gerente, 1045.06), lista de pessoas e as regras de montarDados (marco,
 * efeitos da situação, datas, tarefa-mãe, dependências e ciclo).
 * Rodar: npx jest test/geral/projeto_tarefa
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));

const db = require('../../databases/sq_publico');
const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const F = require('../../controllers/geral/projeto_tarefa_filtros');
const { _interno: T } = require('../../controllers/geral/projeto_tarefa');

const AC = { eu: 5, todos: true, outros: false, alterar: true };
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Banco simulado: projetos 6 (ativo) e 9 (inativo); tarefas 1 (projeto 6), 2 (subtarefa de 1), 3 (subtarefa de 2), 7 (marco);
// colaboradores 2, 3 (ativos) e 8 (inativo); dependências 2 → 10 → 11
const TAREFAS = {
	1: { id: 1, projeto_id: 6, atividade_id: 3, tipo: 'T', pai_id: null, nivel: 1 },
	2: { id: 2, projeto_id: 6, atividade_id: 3, tipo: 'T', pai_id: 1, nivel: 2 },
	3: { id: 3, projeto_id: 6, atividade_id: 3, tipo: 'T', pai_id: 2, nivel: 3 },
	7: { id: 7, projeto_id: 6, atividade_id: null, tipo: 'M', pai_id: null, nivel: 1 },
	10: { id: 10, projeto_id: 6, tipo: 'T', pai_id: null, nivel: 1 },
	11: { id: 11, projeto_id: 6, tipo: 'T', pai_id: null, nivel: 1 },
	20: { id: 20, projeto_id: 12, tipo: 'T', pai_id: null, nivel: 1 },
};
beforeEach(() => {
	jest.clearAllMocks();
	db.query.mockImplementation(async (sql, { replacements: r = {} } = {}) => {
		if (/FROM dp_publico\.projeto WHERE ID_PROJETO/.test(sql)) return { 6: [{ id: 6, ativo: 'S' }], 9: [{ id: 9, ativo: 'N' }] }[r.projeto] || [];
		if (/FROM dp_publico\.cad_vend WHERE CODIGO IN/.test(sql)) {
			return r.codigos.filter((c) => [2, 3, 8].includes(c)).map((c) => ({ codigo: c, ativo: c === 8 ? 'N' : 'S' }));
		}
		if (/projeto_atividades WHERE ID_ATIVIDADE/.test(sql)) return { 3: [{ projeto: 6 }], 4: [{ projeto: 7 }] }[r.atividade] || [];
		if (/WHERE t\.ID = :pai/.test(sql)) return TAREFAS[r.pai] ? [TAREFAS[r.pai]] : [];
		if (/SELECT PAI_ID pai FROM/.test(sql)) return [{ pai: (TAREFAS[r.pai] || {}).pai_id || null }];
		if (/WHERE t\.ID IN \(:codigos\)/.test(sql)) {
			return r.codigos.filter((c) => TAREFAS[c]).map((c) => ({ ...TAREFAS[c], avo_id: (TAREFAS[TAREFAS[c].pai_id] || {}).pai_id || null }));
		}
		if (/d\.PREDECESSORA_ID pred, d\.TAREFA_ID suc/.test(sql)) return [{ pred: 2, suc: 10 }, { pred: 10, suc: 11 }];
		if (/prof FROM DUAL/.test(sql)) return [{ prof: 0 }];
		return [];
	});
});

describe('catálogos', () => {
	test('campos e colunas válidos; padrão e coluna fixa', () => {
		for (const c of Object.values(F.campos())) {
			expect(['texto', 'numero', 'data', 'lista', 'sn']).toContain(c.tipo);
			expect(typeof c.sql).toBe('string');
		}
		const colunas = F.colunas();
		expect(colunas.tarefa.fixa).toBeTruthy();
		const padrao = colunasGrid.colunasPadrao(colunas);
		expect(padrao).toEqual(expect.arrayContaining(['tarefa', 'responsavel', 'situacao', 'fim_previsto']));
		expect(colunasGrid.colunasValidas(colunas, 'predecessoras,interessados,inexistente')).toEqual(expect.arrayContaining(['tarefa', 'predecessoras', 'interessados']));
		expect(colunasGrid.colunasValidas(colunas, 'inexistente')).not.toContain('inexistente');
	});

	test('filtro avançado compila situação e responsável', () => {
		const { sql } = compilar({ op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E', 'I'] }] }, F.campos());
		expect(sql).toContain('t.SITUACAO');
	});

	test('tarefas sem atividade ficam depois das fases na ordem da estrutura', () => {
		expect(F.ESTRUTURA).toContain('COALESCE(NULLIF(t.ATIVIDADE_ID, 0), 9999999999)');
	});
});

describe('listagem', () => {
	test('busca por código exato (12*) e por palavras', () => {
		const exato = T.condicoes({ texto: '12*' }, 5);
		expect(exato.where).toContain('t.ID = :codigo_exato');
		expect(exato.repl.codigo_exato).toBe(12);
		const palavras = T.condicoes({ texto: 'quadro 50%' }, 5);
		expect(palavras.repl.t0).toBe('%quadro%');
		expect(palavras.repl.t1).toBe('%50\\%%');
	});

	test('Minhas tarefas usa o próprio usuário', () => {
		const c = T.condicoes({ minhas: '1' }, 5);
		expect(Object.values(c.repl)).toContain(5);
	});

	test('ordem: campo conhecido, coluna extra escolhida ou a estrutura', () => {
		expect(T.ordemPedida(JSON.stringify([{ campo: 'prioridade', ordem: 'desc' }]), [])).toBe('t.PRIORIDADE DESC, estrutura ASC');
		expect(T.ordemPedida(JSON.stringify([{ campo: 'interessados', ordem: 'asc' }]), ['interessados'])).toBe('`col_interessados` ASC, estrutura ASC');
		expect(T.ordemPedida('{"campo":"DROP TABLE"}', [])).toBe('estrutura ASC');
		expect(T.ordemPedida('não é json', [])).toBe('estrutura ASC');
		// Quadro e calendário: prazo e depois a prioridade mais alta
		expect(T.ordemPedida(JSON.stringify([{ campo: 'prazo_prioridade', ordem: 'asc' }]), [])).toBe("COALESCE(t.FIM_PREVISTO, '9999-12-31') ASC, t.PRIORIDADE DESC, t.ID ASC");
	});

	test('visões quadro e calendário', () => {
		const q = T.condicoes({ visao: 'quadro' }, 5);
		expect(q.where.join(' ')).toContain('INTERVAL 30 DAY');
		const cal = T.condicoes({ periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31' }, 5);
		expect(cal.where).toEqual(expect.arrayContaining(['t.FIM_PREVISTO IS NOT NULL', 't.FIM_PREVISTO >= :periodo_inicio', 'COALESCE(t.INICIO_PREVISTO, t.FIM_PREVISTO) <= :periodo_fim']));
		expect(cal.repl).toMatchObject({ periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31' });
		// Data inválida não entra (nada de texto da tela no SQL)
		const invalido = T.condicoes({ periodo_inicio: "2026-12-01' OR 1=1", periodo_fim: 'ontem' }, 5);
		expect(invalido.repl.periodo_fim).toBeUndefined();
		expect(invalido.where.join(' ')).not.toContain('OR 1=1');
	});
});

describe('direitos', () => {
	const tarefa = { responsavel_id: 2, usuario_id: 3, gerente_id: 4, auxiliares: [{ codigo: 6 }], interessados: [{ codigo: 7 }] };
	const ac = (eu, extra = {}) => ({ eu, todos: false, outros: false, alterar: true, ...extra });

	test('responsável, criador e gerente alteram e concluem; auxiliar só altera; interessado só vê', () => {
		expect(T.direitos(tarefa, ac(2))).toEqual({ alterar: true, concluir: true, situacao: true });
		expect(T.direitos(tarefa, ac(3))).toEqual({ alterar: true, concluir: true, situacao: true });
		expect(T.direitos(tarefa, ac(4))).toEqual({ alterar: true, concluir: true, situacao: true });
		expect(T.direitos(tarefa, ac(6))).toEqual({ alterar: true, concluir: false, situacao: true });
		expect(T.direitos(tarefa, ac(7))).toEqual({ alterar: false, concluir: false, situacao: false });
	});

	test('sem 1045.03 ninguém altera; com 1045.06 altera qualquer tarefa', () => {
		expect(T.direitos(tarefa, ac(2, { alterar: false }))).toEqual({ alterar: false, concluir: false, situacao: false });
		expect(T.direitos(tarefa, ac(99, { outros: true }))).toEqual({ alterar: true, concluir: true, situacao: true });
	});

	test('papéis', () => {
		expect([...T.papeis(tarefa, 6)]).toEqual(['A']);
		expect([...T.papeis({ ...tarefa, responsavel_id: 3 }, 3)].sort()).toEqual(['C', 'R']);
	});
});

describe('lista de pessoas', () => {
	test('aceita números e objetos, sem repetir e sem códigos inválidos', () => {
		expect(T.listaPessoas(undefined)).toBeUndefined();
		expect(T.listaPessoas([3, { colaborador_id: 3, horas_alocadas: '4,5' }, { codigo: 2 }, 0, 'x', -1])).toEqual([
			{ codigo: 3, horas: 4.5 }, { codigo: 2, horas: null },
		]);
	});
});

describe('montarDados', () => {
	const base = { titulo: 'Passar cabos', projeto_id: 6 };

	test('tarefa simples: valores padrão', async () => {
		const r = await T.montarDados(base, null, AC);
		expect(r.problemas).toEqual([]);
		expect(r.dados).toMatchObject({ PROJETO_ID: 6, TIPO: 'T', PRIORIDADE: 2, SITUACAO: 'A', PERCENTUAL: 0, PAI_ID: null });
	});

	test('obrigatórios, projeto inativo, datas invertidas e % fora da faixa', async () => {
		const r = await T.montarDados({ titulo: ' ', projeto_id: 9, inicio_previsto: '2026-12-20', fim_previsto: '2026-12-10', percentual: 120 }, null, AC);
		expect(r.problemas).toEqual(expect.arrayContaining([
			'Informe o título', 'Projeto 9 está inativo', 'O fim previsto não pode ser antes do início previsto', 'Concluído: informe de 0 a 100%',
		]));
	});

	test('início ou fim real depois de hoje', async () => {
		const r = await T.montarDados({ ...base, inicio_real: '2999-01-01' }, null, AC);
		expect(r.problemas).toContain('O início real não pode ser depois de hoje');
	});

	test('marco: um dia só, sem horas, 0% ou 100%', async () => {
		const r = await T.montarDados({ ...base, tipo: 'M', fim_previsto: '2026-12-22', horas_previstas: 8, percentual: 40 }, null, AC);
		expect(r.problemas).toEqual([]);
		expect(r.dados).toMatchObject({ TIPO: 'M', INICIO_PREVISTO: '2026-12-22', FIM_PREVISTO: '2026-12-22', HORAS_PREVISTAS: null, PERCENTUAL: 0 });
		const sem = await T.montarDados({ ...base, tipo: 'M' }, null, AC);
		expect(sem.problemas).toContain('Informe a data do marco');
	});

	test('em andamento preenche o início real; concluída o fim real e 100%', async () => {
		const andamento = await T.montarDados({ ...base, situacao: 'E' }, null, AC);
		expect(andamento.dados.INICIO_REAL).toBe(hoje());
		const concluida = await T.montarDados({ ...base, situacao: 'C' }, null, AC);
		expect(concluida.dados).toMatchObject({ FIM_REAL: hoje(), INICIO_REAL: hoje(), PERCENTUAL: 100 });
	});

	test('reabrir tira o fim real da conclusão', async () => {
		const atual = { id: 5, projeto_id: 6, atividade_id: 3, pai_id: null, tipo: 'T', titulo: 'X', situacao: 'C', fim_real: '2026-12-01', inicio_real: '2026-11-20', percentual: 100, responsavel_id: 0, prioridade: 2, auxiliares: [], interessados: [], qtd_subtarefas: 0 };
		const r = await T.montarDados({ situacao: 'E' }, atual, AC);
		expect(r.dados.FIM_REAL).toBeNull();
		expect(r.dados.PERCENTUAL).toBe(0);
	});

	test('não conclui com subtarefa aberta; tarefa-mãe não recebe previsto, horas e % (vêm das subtarefas)', async () => {
		const atual = { id: 1, projeto_id: 6, atividade_id: 3, pai_id: null, tipo: 'T', titulo: 'Mãe', situacao: 'E', percentual: 25, responsavel_id: 0, prioridade: 2, auxiliares: [], interessados: [], qtd_subtarefas: 2, qtd_subtarefas_abertas: 1 };
		const r = await T.montarDados({ situacao: 'C' }, atual, AC);
		expect(r.problemas[0]).toMatch(/Conclua ou cancele as 1 subtarefa/);
		const ok = await T.montarDados({ titulo: 'Mãe nova', fim_previsto: '2027-01-01' }, atual, AC);
		expect(ok.dados).not.toHaveProperty('FIM_PREVISTO');
		expect(ok.dados).not.toHaveProperty('PERCENTUAL');
	});

	test('tarefa-mãe: projeto e atividade vêm dela; marco não tem subtarefas; limite de 3 níveis', async () => {
		const sub = await T.montarDados({ titulo: 'Sub', pai_id: 1, projeto_id: 99 }, null, AC);
		expect(sub.problemas).toEqual([]);
		expect(sub.dados).toMatchObject({ PROJETO_ID: 6, ATIVIDADE_ID: 3, PAI_ID: 1 });
		expect((await T.montarDados({ titulo: 'Sub', pai_id: 7 }, null, AC)).problemas[0]).toMatch(/marco não pode ter subtarefas/);
		expect((await T.montarDados({ titulo: 'Sub', pai_id: 3 }, null, AC)).problemas).toContain('Limite de 3 níveis: a tarefa-mãe escolhida já está no nível 3');
	});

	test('atividade de outro projeto', async () => {
		const r = await T.montarDados({ ...base, atividade_id: 4 }, null, AC);
		expect(r.problemas).toContain('A atividade 4 é de outro projeto');
	});

	test('pessoas: inativo e não encontrado; o responsável sai das listas', async () => {
		const r = await T.montarDados({ ...base, responsavel_id: 2, auxiliares: [{ colaborador_id: 2 }, { colaborador_id: 8 }], interessados: [99, 2] }, null, AC);
		expect(r.problemas).toEqual(expect.arrayContaining(['Auxiliares: colaborador 8 está inativo', 'Interessados: colaborador 99 não encontrado']));
		expect(r.auxiliares.map((p) => p.codigo)).toEqual([8]);
		expect(r.interessados.map((p) => p.codigo)).toEqual([99]);
	});

	test('dependências: outro projeto, a própria mãe e tipo inválido', async () => {
		const r = await T.montarDados({ titulo: 'Sub', pai_id: 2, dependencias: [{ predecessora_id: 20 }, { predecessora_id: 1 }, { predecessora_id: 10, tipo: 'XX' }] }, null, AC);
		expect(r.problemas).toEqual(expect.arrayContaining([
			'A predecessora 20 é de outro projeto', 'A predecessora 1 é a tarefa-mãe desta tarefa', 'Predecessora 10: tipo inválido',
		]));
	});

	test('dependências: ciclo (2 → 10 → 11; a 2 não pode depender da 11)', async () => {
		const atual = { id: 2, projeto_id: 6, atividade_id: 3, pai_id: 1, tipo: 'T', titulo: 'Quadro', situacao: 'A', percentual: 0, responsavel_id: 0, prioridade: 2, auxiliares: [], interessados: [], qtd_subtarefas: 0 };
		const r = await T.montarDados({ dependencias: [{ predecessora_id: 11, tipo: 'TI', defasagem_dias: 2 }] }, atual, AC);
		expect(r.problemas).toContain('A predecessora 11 já vem depois desta tarefa (as dependências formariam um ciclo)');
	});
});
