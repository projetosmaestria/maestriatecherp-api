/*
 * Tarefas dos leads do CRM sobre a tarefa de projeto (decisão 13 dos leads; controllers/crm/oportunidade_tarefas.js e
 * controllers/geral/projeto_tarefa.js), sem banco: dono 'L' com as permissões do lead (191.01 ver, 191.03 criar e
 * alterar; 403 com o caminho do 191), lead fora da visibilidade (404), lead=N na tarefa e no resumo, e a passagem das
 * tarefas abertas do lead convertido para a oportunidade (transferirAbertas).
 * Rodar: npx jest test/crm/lead_tarefas
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), transaction: jest.fn(async (fn) => fn('tx')), escape: (v) => `'${v}'` }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), transaction: jest.fn(async (fn) => fn('tx')) }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));
jest.mock('../../services/geral/projeto_anexos', () => ({ apagar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`) }));
jest.mock('../../controllers/crm/lead_regras', () => ({
	leadVisivel: jest.fn(async (req, id) => (Number(id) === 20 ? { id: 20, nome: 'Construtora Exemplo', estrategia: 5, empresa: 1 } : null)),
	condicaoVisibilidade: jest.fn(async (req, a) => ` AND ${a}.lig_id_responsavel = 5`),
}));
const mockPermissoes = new Set();
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
}));

const publico = require('../../databases/sq_publico');
const principal = require('../../databases/sq_principal');
const tarefa = require('../../controllers/geral/projeto_tarefa');
const CRM = require('../../controllers/crm/oportunidade_tarefas');

const resposta = () => {
	const res = { statusCode: 200, corpo: undefined };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((c) => { res.corpo = c; return res; });
	res.send = jest.fn((c) => { res.corpo = c; return res; });
	return res;
};
const req = (extra = {}) => ({ userId: 5, supervisor: 'N', query: {}, params: {}, body: {}, ...extra });
const permitir = (...codigos) => { mockPermissoes.clear(); codigos.forEach((c) => mockPermissoes.add(c)); };

function banco(sql) {
	if (/information_schema\.COLUMNS[\s\S]*CRM_TIPO/.test(sql)) return [{ qtd: 2 }];
	if (/SELECT COUNT\(\*\) qtd FROM dp_publico\.projeto_tarefa t WHERE t\.CRM_TIPO = 'L'/.test(sql)) return [{ qtd: 2 }];
	if (/SELECT t\.CRM_ID op/.test(sql)) return [{ op: 20, codigo: 70, titulo: 'Ligar para a construtora', prazo: '2026-12-01', atrasada: 1 }];
	// Tarefas do lead 20: 1 aberta com a subtarefa 2 (concluída); 3 concluída com a subtarefa 4 (aberta)
	if (/SELECT t\.ID id, t\.PAI_ID pai, t\.SITUACAO situacao FROM dp_publico\.projeto_tarefa t/.test(sql)) {
		return [{ id: 1, pai: null, situacao: 'A' }, { id: 2, pai: 1, situacao: 'C' }, { id: 3, pai: null, situacao: 'C' }, { id: 4, pai: 3, situacao: 'A' }];
	}
	return [];
}

beforeEach(() => {
	jest.clearAllMocks();
	publico.query.mockImplementation(async (sql) => banco(sql));
	principal.query.mockImplementation(async (sql) => banco(sql));
	mockPermissoes.clear();
});

test('registro do lead: rótulo e link da tela de leads; lead que o usuário não vê: null', async () => {
	expect(await CRM.registro(req(), 'L', 20)).toMatchObject({ tipo: 'L', id: 20, rotulo: 'Lead nº 20 — Construtora Exemplo', link: 'crm/leads/view/20' });
	expect(await CRM.registro(req(), 'L', 21)).toBeNull();
});

test('resumo das tarefas do lead: 403 sem 191.01 (caminho do 191), 404 lead não visível, link de nova tarefa com lead=N', async () => {
	permitir('190.01', '190.03');
	let res = resposta();
	await tarefa.crmResumo(req({ params: { tipo: 'L', id: '20' } }), res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo.message).toContain('191.01');
	expect(res.corpo.message).toContain('191 - CRM Lista de Leads');

	permitir('191.01');
	res = resposta();
	await tarefa.crmResumo(req({ params: { tipo: 'L', id: '21' } }), res);
	expect(res.statusCode).toBe(404);

	res = resposta();
	await tarefa.crmResumo(req({ params: { tipo: 'L', id: '20' } }), res);
	expect(res.statusCode).toBe(200);
	expect(res.corpo).toMatchObject({
		total: 2, tarefas_abertas: 1, tarefas_atrasadas: 1, pode_criar: false,
		nova_tarefa: 'project/tasks/create?lead=20&voltar=crm%2Fleads%2Fview%2F20',
	});
});

test('criar tarefa do lead: 403 sem 191.03 (mesmo com a 190.03), 404 lead não visível', async () => {
	permitir('190.03', '191.01');
	let res = resposta();
	await tarefa.create(req({ body: { lead: 20, titulo: 'Visitar', responsavel_id: 5 } }), res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo.message).toContain('191.03');

	permitir('191.03');
	res = resposta();
	await tarefa.create(req({ body: { lead: 21, titulo: 'Visitar', responsavel_id: 5 } }), res);
	expect(res.statusCode).toBe(404);
});

test('lead=N na listagem e no corpo é o mesmo que crm_tipo=L&crm_id=N', () => {
	const T = tarefa._interno;
	expect(T.donoDoCorpo({ lead: '20' })).toEqual({ tipo: 'L', id: 20 });
	const { where, repl } = T.condicoes({ lead: '20' }, 5);
	expect(where.join(' ')).toContain('t.CRM_TIPO = :crm_tipo');
	expect(repl).toMatchObject({ crm_tipo: 'L', crm_id: 20 });
});

test('visibilidade das tarefas do CRM por dono: só os tipos que o usuário pode consultar', async () => {
	const soLead = await CRM.condicaoRegistrosVisiveis(req(), 't', { O: { consultar: false }, L: { consultar: true } });
	expect(soLead).toContain("t.CRM_TIPO = 'L'");
	expect(soLead).not.toContain("t.CRM_TIPO = 'O'");
	expect(soLead).toContain('lv.lig_id_responsavel = 5');
	expect(await CRM.condicaoRegistrosVisiveis(req(), 't', { O: { consultar: false }, L: { consultar: false } })).toBe('1 = 0');
});

test('transferirAbertas: a tarefa aberta de 1º nível vai com as subtarefas; a concluída fica no lead (com as dela)', async () => {
	const qtd = await CRM.transferirAbertas(20, 99, 'tx');
	expect(qtd).toBe(2);
	const [sql, opcoes] = principal.query.mock.calls.find(([s]) => /^UPDATE/.test(s));
	expect(sql).toContain("SET CRM_TIPO = 'O', CRM_ID = :op");
	expect(opcoes.replacements).toEqual({ op: 99, ids: [1, 2] });
	expect(opcoes.transaction).toBe('tx');
});

test('contar e resumoDeVarias pelo tipo do dono', async () => {
	expect(await CRM.contar([20], undefined, 'L')).toBe(2);
	expect((await CRM.resumoDeVarias([20], undefined, 'L'))[20]).toMatchObject({ tarefas_abertas: 1, tarefas_atrasadas: 1 });
});
