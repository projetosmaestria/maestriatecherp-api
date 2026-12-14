/*
 * Lead de origem da oportunidade (decisão 14 dos leads; controllers/crm/oportunidade.js), sem banco: a oportunidade
 * criada a partir de um lead exige o lead convertido e o cliente do lead, grava crm_oportunidade.LEAD_ORIGEM_ID, passa
 * as tarefas abertas do lead para a oportunidade (na transação) e o GET devolve lead_origem { id, nome }.
 * Rodar: npx jest test/crm/lead_oportunidade.test.js
 */

const mockGravacoes = [];
let mockRotas = [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		if (!/^\s*SELECT/i.test(sql)) {
			mockGravacoes.push({ sql, repl: opcoes.replacements || {} });
			return opcoes.type === 'INSERT' ? [99, 1] : [[], 1];
		}
		const r = mockRotas.find(([padrao]) => padrao.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](opcoes.replacements || {}, sql) : r[1];
	}),
	transaction: jest.fn(async (fn) => fn({ tx: true })),
	escape: (v) => `'${v}'`,
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste_lead_op' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
}));
jest.mock('../../controllers/crm/oportunidade_tarefas', () => ({
	contar: jest.fn(async () => 0),
	excluir: jest.fn(async () => ({ quantidade: 0, concluir: async () => {} })),
	resumoDeVarias: jest.fn(async () => ({})),
	transferirAbertas: jest.fn(async () => 2),
}));

const auditoria = require('../../utils/auditoria');
const tarefasCrm = require('../../controllers/crm/oportunidade_tarefas');
const op = require('../../controllers/crm/oportunidade');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const gravou = (padrao) => mockGravacoes.filter((g) => padrao.test(g.sql));

const FASES = [{ fase: 31, descricao: 'Primeiro contato', cor: 0, encerra: 'N' }];
const oportunidade = {
	codigo: 99, descricao: 'Oportunidade do lead', observacao: '', descricao_gravada: 'Oportunidade do lead', observacao_gravada: null, probabilidade: 'QUENTE',
	cliente: 200, cliente_nome: 'Cliente do lead', colaborador: 3, estrategia: 5, empresa: 1, fase: 31, status: 1, evento: 2,
	data_inicio: '2026-12-12', data_termino: '2026-12-12', total_produtos: 0, total_servicos: 0, total: 0, encerrada: 'N',
};
// Leads: 20 convertido no cliente 200; 21 não convertido; 22 de outro colaborador sem a 191.11 (não visível: fora da regra)
const LEADS = { 20: { convertido: 1, clientes: [{ codigo: 200, nome: 'Cliente do lead' }] }, 21: { convertido: 0, clientes: [] } };

beforeEach(() => {
	jest.clearAllMocks();
	mockGravacoes.length = 0;
	mockRotas = [
		[/o\.DESCRICAO descricao_gravada/, (r) => (Number(r.id) === 99 ? [{ ...oportunidade }] : [])],
		[/FROM principal\.crm_estrategia_fase f LEFT JOIN publico\.cad_status st/, () => FASES.map((f) => ({ ...f }))],
		[/information_schema\.COLUMNS/, (r) => (r.tabela === 'crm_oportunidade' ? [{ c: 'LEAD_ORIGEM_ID' }] : [])],
		[/FROM publico\.cad_clie WHERE CODIGO = :cliente/, (r) => [{ CODIGO: r.cliente, ativo: 'S' }]],
		[/FROM publico\.cad_vend WHERE CODIGO = :(colaborador|pedido|id|usuario)/, (r) => [{ CODIGO: r.colaborador || r.pedido || r.id || r.usuario, ativo: 'S' }]],
		[/FROM principal\.crm_estrategia WHERE ID_ESTRATEGIA = :pedido/, [{ id: 5, empresa: 1, ativo: 'S' }]],
		[/FROM principal\.crm_eventos WHERE id = :evento/, (r) => [{ id: r.evento, ativo: 1 }]],
		[/COALESCE\(SITUACAO_INTERNA, 0\) <> 1 ORDER BY ID LIMIT 1/, [{ id: 1 }]],
		[/SELECT l\.ID_LEAD id, TRIM\(l\.DESCRICAO\) nome, NULLIF/, (r) => (LEADS[r.id] ? [{ id: Number(r.id), nome: `Lead ${r.id}`, estrategia: 5, empresa: 1 }] : [])],
		[/SELECT ID_LEAD id, UPPER\(COALESCE\(SITUACAO/, (r) => (LEADS[r.id] ? [{ id: Number(r.id), marcado: LEADS[r.id].convertido }] : [])],
		[/FROM publico\.cad_clie c WHERE c\.LIG_ID_LEAD = :id/, (r) => (LEADS[r.id] ? LEADS[r.id].clientes : [])],
		[/SELECT o\.LEAD_ORIGEM_ID id, TRIM\(l\.DESCRICAO\) nome/, [{ id: 20, nome: 'Lead 20' }]],
	];
});

const corpo = (extra = {}) => ({ cliente: 200, estrategia: 5, evento: 2, descricao: 'Oportunidade do lead', ...extra });

test('com lead convertido: grava LEAD_ORIGEM_ID e passa as tarefas abertas do lead na mesma transação', async () => {
	const res = await pedir(op.create, { body: corpo({ lead_origem: 20 }) });
	expect(res.statusCode).toBe(201);
	expect(gravou(/INSERT INTO principal\.crm_oportunidade \(/)[0].repl.LEAD_ORIGEM_ID).toBe(20);
	expect(tarefasCrm.transferirAbertas).toHaveBeenCalledWith(20, 99, { tx: true });
	expect(res.corpo.lead_origem).toEqual({ id: 20, nome: 'Lead 20' });
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ depois: expect.objectContaining({ lead_origem: '20 - Lead 20' }) }));
});

test('lead não convertido, cliente diferente do cliente do lead ou lead não visível: 422 e nada gravado', async () => {
	const naoConvertido = await pedir(op.create, { body: corpo({ lead_origem: 21 }) });
	expect(naoConvertido.statusCode).toBe(422);
	expect(naoConvertido.corpo.message).toContain('ainda não foi convertido');
	const outroCliente = await pedir(op.create, { body: corpo({ lead_origem: 20, cliente: 201 }) });
	expect(outroCliente.statusCode).toBe(422);
	expect(outroCliente.corpo.message).toContain('precisa ser o cliente do lead 20 (200 - Cliente do lead)');
	expect((await pedir(op.create, { body: corpo({ lead_origem: 22 }) })).statusCode).toBe(422);
	expect(mockGravacoes).toHaveLength(0);
	expect(tarefasCrm.transferirAbertas).not.toHaveBeenCalled();
});

test('sem lead_origem: nada de tarefas do lead', async () => {
	const res = await pedir(op.create, { body: corpo() });
	expect(res.statusCode).toBe(201);
	expect(gravou(/INSERT INTO principal\.crm_oportunidade \(/)[0].repl.LEAD_ORIGEM_ID).toBeUndefined();
	expect(tarefasCrm.transferirAbertas).not.toHaveBeenCalled();
});

test('GET devolve o lead de origem', async () => {
	const res = await pedir(op.read, { params: { id: 99 } });
	expect(res.corpo.lead_origem).toEqual({ id: 20, nome: 'Lead 20' });
});
