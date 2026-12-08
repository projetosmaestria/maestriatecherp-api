/*
 * Testes de Projetos > Horas, sem banco: leitura de horário e duração, direitos sobre um lançamento (próprio, de outra
 * pessoa, aprovado, mês fechado, aprovar as próprias), semana (segunda-feira e chave da linha), catálogos de filtro e
 * colunas (custo só com 1046.04) e as regras de montar() (colaborador, tarefa, marco, tarefa-mãe, data futura, horário,
 * sobreposição, limite do dia e mês fechado).
 * Rodar: npx jest test/geral/projeto_apontamento
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, transaction: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/parametros_web', () => ({ ler: jest.fn(async () => ({})) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));

const db = require('../../databases/sq_publico');
const { compilar } = require('../../utils/filtro_avancado');
const F = require('../../controllers/geral/projeto_apontamento_filtros');
const { _interno: A } = require('../../controllers/geral/projeto_apontamento');

const hoje = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 10);
const ontem = () => {
	const d = new Date(`${hoje()}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() - 1);
	return d.toISOString().slice(0, 10);
};
const AC = { eu: 2, todosProjetos: true, supervisor: false, proprias: true, outros: false, aprovar: false, custo: false, reabrir: false, verTodos: false };
const PAR = { aprovacao: false, limiteMinutos: 0 };

// Banco simulado: tarefa 4 (projeto 12, atividade 21), tarefa 2 (mãe), 9 (marco), 11 (cancelada); colaboradores 2 e 3
// ativos, 8 inativo; projeto 12 ativo; mês fechado em FECHADOS; lançamentos do dia em OUTROS
let FECHADOS = [];
let OUTROS = [];
const TAREFAS = {
	4: { id: 4, projeto_id: 12, atividade_id: 21, tipo: 'T', situacao: 'E', titulo: 'Cabeamento' },
	2: { id: 2, projeto_id: 12, atividade_id: 21, tipo: 'T', situacao: 'E', titulo: 'Instalações elétricas' },
	9: { id: 9, projeto_id: 12, atividade_id: 22, tipo: 'M', situacao: 'A', titulo: 'Inauguração' },
	11: { id: 11, projeto_id: 12, atividade_id: 21, tipo: 'T', situacao: 'X', titulo: 'Gerador' },
};
beforeEach(() => {
	FECHADOS = [];
	OUTROS = [];
	db.query.mockReset();
	db.query.mockImplementation(async (sql, { replacements: r = {} } = {}) => {
		if (/FROM dp_publico\.cad_vend WHERE CODIGO = :colaborador/.test(sql)) {
			return [2, 3, 8].includes(r.colaborador) ? [{ codigo: r.colaborador, nome: `Pessoa ${r.colaborador}`, ativo: r.colaborador === 8 ? 'N' : 'S' }] : [];
		}
		if (/FROM dp_publico\.projeto_tarefa WHERE ID = :tarefaId/.test(sql)) return TAREFAS[r.tarefaId] ? [TAREFAS[r.tarefaId]] : [];
		if (/WHERE PAI_ID = :tarefaId/.test(sql)) return r.tarefaId === 2 ? [{ tem: 1 }] : [];
		if (/FROM dp_publico\.projeto WHERE ID_PROJETO = :projetoId/.test(sql)) return r.projetoId === 12 ? [{ id: 12, nome: 'Lojas', ativo: 'S' }] : [];
		if (/FROM dp_publico\.projeto_atividades WHERE ID_ATIVIDADE/.test(sql)) return r.atividadeId === 21 && r.projetoId === 12 ? [{ ok: 1 }] : [];
		if (/projeto_periodo_fechado WHERE MES IN/.test(sql)) return r.meses.filter((m) => FECHADOS.includes(m)).map((mes) => ({ mes }));
		if (/a\.COLABORADOR_ID = :colaborador AND a\.DATA = :data/.test(sql)) return OUTROS;
		return [];
	});
});

describe('horário e duração', () => {
	test('hora', () => {
		expect(A.hora('08:30')).toBe(510);
		expect(A.hora('0830')).toBe(510);
		expect(A.hora('8:05')).toBe(485);
		expect(A.hora('')).toBeNull();
		expect(A.hora('24:00')).toBeNaN();
		expect(A.hora('8h')).toBeNaN();
	});
	test('duração em vários formatos', () => {
		expect(A.duracao({ minutos: 45 })).toBe(45);
		expect(A.duracao({ duracao: '1:30' })).toBe(90);
		expect(A.duracao({ duracao: '1h30' })).toBe(90);
		expect(A.duracao({ duracao: '2h' })).toBe(120);
		expect(A.duracao({ duracao: '1,5' })).toBe(90);
		expect(A.duracao({ duracao: '0.25' })).toBe(15);
		expect(A.duracao({ duracao: '40m' })).toBe(40);
		expect(A.duracao({ duracao: '' })).toBeNull();
		expect(A.duracao({ duracao: 'abc' })).toBeNaN();
	});
	test('texto das horas', () => {
		expect(A.horasTexto(90)).toBe('1h30');
		expect(A.horasTexto(120)).toBe('2h');
		expect(A.horasTexto(5)).toBe('0h05');
	});
});

describe('semana', () => {
	test('segunda-feira da semana', () => {
		expect(A.segundaDe('2026-12-08')).toBe('2026-12-07'); // terça
		expect(A.segundaDe('2026-12-13')).toBe('2026-12-07'); // domingo
		expect(A.segundaDe('2026-12-07')).toBe('2026-12-07');
		expect(A.somarDias('2026-12-28', 6)).toBe('2027-01-03');
	});
	test('chave da linha', () => {
		expect(A.chaveLinha({ projeto_id: 12, atividade_id: null, tarefa_id: 4 })).toBe('12-0-4');
	});
});

describe('direitos sobre o lançamento', () => {
	const lanc = (extra = {}) => ({ id: 1, colaborador_id: 2, usuario_id: 2, data: '2026-12-07', situacao: 'L', ...extra });
	test('o próprio altera e exclui; não aprova as próprias', () => {
		const d = A.direitosDe(lanc(), { ...AC, aprovar: true }, PAR, new Set());
		expect(d.pode_alterar).toBe(true);
		expect(d.pode_excluir).toBe(true);
		expect(d.pode_aprovar).toBe(false);
	});
	test('o supervisor aprova as próprias', () => {
		expect(A.direitosDe(lanc(), { ...AC, aprovar: true, supervisor: true }, PAR, new Set()).pode_aprovar).toBe(true);
	});
	test('de outra pessoa só com 1046.02', () => {
		const l = lanc({ colaborador_id: 3, usuario_id: 3 });
		expect(A.direitosDe(l, AC, PAR, new Set()).pode_alterar).toBe(false);
		expect(A.direitosDe(l, { ...AC, outros: true }, PAR, new Set()).pode_alterar).toBe(true);
	});
	test('aprovado não muda; o aprovador pode voltar', () => {
		const d = A.direitosDe(lanc({ colaborador_id: 3, situacao: 'A' }), { ...AC, outros: true, aprovar: true }, PAR, new Set());
		expect(d.pode_alterar).toBe(false);
		expect(d.pode_aprovar).toBe(false);
		expect(d.pode_voltar).toBe(true);
	});
	test('mês fechado bloqueia tudo', () => {
		const d = A.direitosDe(lanc({ colaborador_id: 3 }), { ...AC, outros: true, aprovar: true }, PAR, new Set(['2026-12']));
		expect(d).toMatchObject({ pode_alterar: false, pode_excluir: false, pode_aprovar: false, pode_rejeitar: false, pode_voltar: false, mes_fechado: true });
	});
});

describe('catálogos', () => {
	test('custo só com 1046.04', async () => {
		const helper = require('../../utils/helper.util');
		const espiao = jest.spyOn(helper, 'verificarPermissao').mockResolvedValue(false);
		const sem = await F.permitido({ userId: 2 });
		expect(sem('custo', F.campos().custo)).toBe(false);
		expect(sem('horas', F.campos().horas)).toBe(true);
		espiao.mockResolvedValue(true);
		const com = await F.permitido({ userId: 2 });
		expect(com('custo', F.colunas().custo)).toBe(true);
		espiao.mockRestore();
	});
	test('colunas e campos alinhados (cada coluna tem dado ou sql)', () => {
		for (const [chave, c] of Object.entries(F.colunas())) expect(c.dado || c.sql).toBeTruthy();
		expect(F.colunas().data.fixa).toBe(true);
		expect(F.colunas().horas.fixa).toBe(true);
	});
	test('filtro avançado compila os atalhos', () => {
		for (const def of [
			{ op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['L'] }] },
			{ op: 'E', itens: [{ campo: 'tarefa', operador: 'vazio' }] },
			{ op: 'E', itens: [{ campo: 'horas', operador: 'maior', valor: 8 }] },
		]) {
			expect(compilar(JSON.stringify(def), F.campos()).sql).toBeTruthy();
		}
	});
});

describe('montar (regras do lançamento)', () => {
	const montar = (body, ac = AC, par = PAR, atual = null) => A.montar(body, atual, ac, par);
	test('lançamento válido na tarefa: projeto e atividade vêm dela', async () => {
		const { problemas, dados } = await montar({ tarefa_id: 4, data: ontem(), inicio: '08:00', fim: '10:30', descricao: 'Cabos' });
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ PROJETO_ID: 12, ATIVIDADE_ID: 21, TAREFA_ID: 4, COLABORADOR_ID: 2, MINUTOS: 150, INICIO: '08:00:00', FIM: '10:30:00', FATURAVEL: 'S', ORIGEM: 'M' });
	});
	test('direto na atividade (sem tarefa)', async () => {
		const { problemas, dados } = await montar({ projeto_id: 12, atividade_id: 21, data: ontem(), duracao: '1,5' });
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ PROJETO_ID: 12, ATIVIDADE_ID: 21, TAREFA_ID: null, MINUTOS: 90, INICIO: null });
	});
	test('atividade de outro projeto', async () => {
		const { problemas } = await montar({ projeto_id: 12, atividade_id: 99, data: ontem(), duracao: '1' });
		expect(problemas.join()).toMatch(/não é do projeto/);
	});
	test('para outra pessoa sem 1046.02', async () => {
		const { problemas } = await montar({ colaborador_id: 3, tarefa_id: 4, data: ontem(), duracao: '1' });
		expect(problemas.join()).toMatch(/1046\.02/);
		expect((await montar({ colaborador_id: 3, tarefa_id: 4, data: ontem(), duracao: '1' }, { ...AC, outros: true })).problemas).toEqual([]);
	});
	test('colaborador inativo', async () => {
		const { problemas } = await montar({ colaborador_id: 8, tarefa_id: 4, data: ontem(), duracao: '1' }, { ...AC, outros: true });
		expect(problemas.join()).toMatch(/inativo/);
	});
	test('marco, tarefa-mãe e cancelada', async () => {
		expect((await montar({ tarefa_id: 9, data: ontem(), duracao: '1' })).problemas.join()).toMatch(/marco/);
		expect((await montar({ tarefa_id: 2, data: ontem(), duracao: '1' })).problemas.join()).toMatch(/subtarefas/);
		expect((await montar({ tarefa_id: 11, data: ontem(), duracao: '1' })).problemas.join()).toMatch(/cancelada/);
	});
	test('data futura, sem duração e horário só com início', async () => {
		expect((await montar({ tarefa_id: 4, data: '2099-01-01', duracao: '1' })).problemas.join()).toMatch(/futura/);
		expect((await montar({ tarefa_id: 4, data: ontem() })).problemas.join()).toMatch(/duração ou o início e o fim/);
		expect((await montar({ tarefa_id: 4, data: ontem(), inicio: '08:00' })).problemas.join()).toMatch(/início e o fim/);
		expect((await montar({ tarefa_id: 4, data: ontem(), inicio: '10:00', fim: '09:00' })).problemas.join()).toMatch(/depois do início/);
		expect((await montar({ tarefa_id: 4, data: ontem(), duracao: '25' })).problemas.join()).toMatch(/24 horas/);
	});
	test('horário sobreposto com outro lançamento da pessoa', async () => {
		OUTROS = [{ id: 7, inicio: '09:00', fim: '11:00', minutos: 120, nome_tarefa: 'Iluminação' }];
		expect((await montar({ tarefa_id: 4, data: ontem(), inicio: '10:30', fim: '12:00' })).problemas.join()).toMatch(/sobreposto com o lançamento 7/);
		expect((await montar({ tarefa_id: 4, data: ontem(), inicio: '11:00', fim: '12:00' })).problemas).toEqual([]);
	});
	test('limite de horas no dia', async () => {
		OUTROS = [{ id: 7, inicio: null, fim: null, minutos: 420 }];
		const par = { aprovacao: false, limiteMinutos: 480 };
		expect((await montar({ tarefa_id: 4, data: ontem(), duracao: '1' }, AC, par)).problemas).toEqual([]);
		expect((await montar({ tarefa_id: 4, data: ontem(), duracao: '1:30' }, AC, par)).problemas.join()).toMatch(/máximo de 8h por dia/);
	});
	test('mês fechado', async () => {
		FECHADOS = [ontem().slice(0, 7)];
		expect((await montar({ tarefa_id: 4, data: ontem(), duracao: '1' })).problemas.join()).toMatch(/está fechado.*1046\.05/);
	});
	test('alteração: o que não vem fica como está', async () => {
		const atual = { id: 5, colaborador_id: 2, tarefa_id: 4, projeto_id: 12, atividade_id: 21, data: ontem(), inicio: null, fim: null, minutos: 60, descricao: 'Antes', faturavel: 'N', origem: 'S' };
		const { problemas, dados } = await montar({ descricao: 'Depois' }, AC, PAR, atual);
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ MINUTOS: 60, DESCRICAO: 'Depois', FATURAVEL: 'N', ORIGEM: 'S', TAREFA_ID: 4 });
	});
});
