/*
 * Tarefas ligadas a títulos a receber ('R') e a pagar ('G') — docs/promessas_tarefas/01_levantamento.md, sem banco:
 * permissões 102.01/102.28 e 115.01/115.19, título fora da visibilidade (404), o responsável conclui sem a permissão,
 * uma tarefa por título (tudo ou nada, até 100), título e descrição padrão e a confirmação da exclusão do título.
 * Rodar: npx jest test/financeiro/titulo_tarefas
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), transaction: jest.fn(async (fn) => fn('tx')), escape: (v) => `'${v}'` }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));
jest.mock('../../services/geral/projeto_anexos', () => ({ apagar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`) }));
jest.mock('../../controllers/crm/lead_regras', () => ({ leadVisivel: jest.fn(async () => null), condicaoVisibilidade: jest.fn(async () => '') }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => ({ permitido: true })), condicaoAcesso: jest.fn((acesso, a) => ` AND ${a}.VENDEDOR IN (5)`),
}));
jest.mock('../../controllers/financeiro/contas_pagar', () => ({ condicaoOrigem: jest.fn(async (req, a) => `IFNULL(${a}.CHAVE_MVTO, 0) = 0`) }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ condicao: jest.fn(async (req, c) => ` AND ${c} NOT IN (9)`) }));
jest.mock('../../utils/aprovacao_pagar', () => ({ condicao: jest.fn(async (req, c) => `${c.liberado} = 'S'`) }));
jest.mock('../../services/financeiro/alcada/motor', () => ({ titulosDoAprovador: jest.fn(async () => [77]) }));
const mockPermissoes = new Set();
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));

const publico = require('../../databases/sq_publico');
const auditoria = require('../../utils/auditoria');
const tarefa = require('../../controllers/geral/projeto_tarefa');
const CRM = require('../../controllers/crm/oportunidade_tarefas');
const T = require('../../services/financeiro/titulo_tarefas');

const resposta = () => {
	const res = { statusCode: 200, corpo: undefined };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((c) => { res.corpo = c; return res; });
	res.send = jest.fn((c) => { res.corpo = c; return res; });
	return res;
};
const req = (extra = {}) => ({ userId: 5, supervisor: 'N', query: {}, params: {}, body: {}, ...extra });
const permitir = (...codigos) => { mockPermissoes.clear(); codigos.forEach((c) => mockPermissoes.add(c)); };
const TITULOS = {
	10: { codigo: 10, documento: 'NF 120/1', empresa: 1, vencimento: '2026-12-10', historico: 'Venda de móveis', pessoa: 'Padaria Exemplo' },
	11: { codigo: 11, documento: '', empresa: 1, vencimento: null, historico: '', pessoa: 'Mercado Exemplo' },
};
// Tarefa 50: do recebimento 10; tarefa 51: do recebimento 12 (que não existe mais)
const tarefaDe = (id, responsavel, crmId = 10) => ({
	id, titulo: 'Recebimento NF 120/1', projeto_id: null, crm_tipo: 'R', crm_id: crmId, tipo: 'T', situacao: 'A', prioridade: 2, responsavel_id: responsavel, usuario_id: 8, versao: 1, percentual: 0,
});
let tarefas = {};
let inseridas = [];
let qtdTarefas = 0;
function banco(sql, o = {}) {
	const r = o.replacements || {};
	if (/information_schema\.COLUMNS[\s\S]*CRM_TIPO/.test(sql)) return [{ qtd: 2 }];
	if (/FROM dp_financeiro\.ct_(receb|pagar) tt WHERE tt\.CODIGO IN \(:lista\)/.test(sql)) return r.lista.filter((c) => TITULOS[c]).map((c) => ({ ...TITULOS[c] }));
	if (/SELECT tt\.CODIGO codigo FROM dp_financeiro\.ct_receb/.test(sql)) return TITULOS[r.codigo] ? [{ codigo: r.codigo }] : [];
	if (/SELECT COUNT\(\*\) qtd FROM dp_publico\.projeto_tarefa/.test(sql)) return [{ qtd: qtdTarefas }];
	if (/INSERT INTO dp_publico\.projeto_tarefa \(/.test(sql)) { inseridas.push(r); const id = 100 + inseridas.length; tarefas[id] = { ...tarefaDe(id, r.RESPONSAVEL_ID, r.CRM_ID), titulo: r.TITULO }; return [id, 1]; }
	if (/proxima FROM dp_publico\.projeto_tarefa/.test(sql)) return [{ proxima: 1 }];
	if (/FROM dp_publico\.projeto_tarefa t [\s\S]*WHERE t\.ID = :codigo/.test(sql)) return tarefas[r.codigo] ? [{ ...tarefas[r.codigo] }] : [];
	if (/^UPDATE dp_publico\.projeto_tarefa SET/.test(sql.trim())) return [undefined, 1];
	if (/FROM dp_publico\.cad_vend/.test(sql)) return [{ codigo: 6, nome: 'Ana', apelido: 'Ana', ativo: 'S' }];
	return [];
}
beforeEach(() => {
	jest.clearAllMocks();
	mockPermissoes.clear();
	tarefas = { 50: tarefaDe(50, 5), 51: tarefaDe(51, 5, 12), 52: tarefaDe(52, 6) };
	inseridas = [];
	qtdTarefas = 0;
	publico.query.mockImplementation(async (sql, o) => banco(sql, o));
	jest.spyOn(console, 'log').mockImplementation(() => {});
});

describe('visibilidade do título', () => {
	test('recebimento: empresa e regra do contas a receber', async () => {
		expect(await T.condicaoVisiveis(req(), 'R', 'tt')).toBe('tt.FILIAL IN (1) AND tt.VENDEDOR IN (5)');
	});
	test('pagamento: empresa, lista de fornecedores, origem e aprovação (com a cadeia do aprovador)', async () => {
		expect(await T.condicaoVisiveis(req(), 'G', 'tt')).toBe("tt.FILIAL IN (1) AND tt.FORNECEDOR NOT IN (9) AND IFNULL(tt.CHAVE_MVTO, 0) = 0 AND (tt.LIBERADO_PAGAMENTO = 'S' OR tt.CODIGO IN (77))");
	});
	test('na listagem de tarefas só entram os donos que o usuário consulta', async () => {
		const sql = await CRM.condicaoRegistrosVisiveis(req(), 't', { R: { consultar: true }, G: { consultar: false } });
		expect(sql).toContain("t.CRM_TIPO = 'R' AND t.CRM_ID IN (SELECT tv.CODIGO FROM dp_financeiro.ct_receb tv WHERE tv.FILIAL IN (1)");
		expect(sql).not.toContain('ct_pagar');
	});
	test('registro: rótulo, link da tela e o padrão da tarefa; título que o usuário não vê: null', async () => {
		expect(await CRM.registro(req(), 'R', 10)).toMatchObject({
			rotulo: 'Recebimento nº 10 — NF 120/1 · Padaria Exemplo', link: 'financial/receipts/view/10', padrao: { titulo: 'Recebimento NF 120/1', descricao: 'Venda de móveis' },
		});
		expect(await CRM.registro(req(), 'G', 11)).toMatchObject({ link: 'financial/payments/view/11', padrao: { titulo: 'Pagamento 11', descricao: '' } });
		expect(await CRM.registro(req(), 'R', 99)).toBeNull();
	});
});

describe('permissões', () => {
	test('lista das tarefas do título: 403 sem 102.01, 404 com o título fora da visibilidade', async () => {
		let res = resposta();
		await tarefa.index(req({ query: { recebimento: '10' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('102.01');
		permitir('102.01');
		res = resposta();
		await tarefa.index(req({ query: { recebimento: '99' } }), res);
		expect(res.statusCode).toBe(404);
	});
	test('sem 102.28 o responsável conclui, mas não altera nem exclui', async () => {
		let res = resposta();
		await tarefa.situacao(req({ params: { id: '50' }, body: { situacao: 'C' } }), res);
		expect(res.statusCode).toBe(200);
		res = resposta();
		await tarefa.update(req({ params: { id: '50' }, body: { titulo: 'Outro' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('102.28');
		res = resposta();
		await tarefa.delete(req({ params: { id: '50' } }), res);
		expect(res.statusCode).toBe(403);
	});
	test('quem não é o responsável precisa da 102.28 para mudar a situação', async () => {
		const res = resposta();
		await tarefa.situacao(req({ params: { id: '52' }, body: { situacao: 'E' } }), res);
		expect(res.statusCode).toBe(403);
	});
	test('título excluído fora do MaestriaTech: quem participa e tem a 102.28 ainda exclui a tarefa', async () => {
		permitir('102.28');
		const res = resposta();
		await tarefa.delete(req({ params: { id: '51' } }), res);
		expect(res.statusCode).toBe(200);
	});
});

describe('uma tarefa por título', () => {
	const criar = async (body) => { const res = resposta(); await tarefa.criarDosTitulos(req({ body }), res); return res; };
	test('sem 102.28: 403; tipo inválido, nenhum título e mais de 100: 422', async () => {
		permitir('102.01');
		expect((await criar({ tipo: 'R', titulos: [10] })).statusCode).toBe(403);
		permitir('102.01', '102.28');
		expect((await criar({ tipo: 'O', titulos: [10] })).statusCode).toBe(422);
		expect((await criar({ tipo: 'R', titulos: [] })).statusCode).toBe(422);
		expect((await criar({ tipo: 'R', titulos: Array.from({ length: 101 }, (v, i) => i + 1) })).statusCode).toBe(422);
		expect(inseridas).toHaveLength(0);
	});
	test('título que o usuário não vê: 404 e nenhuma tarefa', async () => {
		permitir('102.01', '102.28');
		const res = await criar({ tipo: 'R', titulos: [10, 99] });
		expect(res.statusCode).toBe(404);
		expect(res.corpo.message).toContain('99');
		expect(inseridas).toHaveLength(0);
	});
	test('grava uma por título, com o título padrão, o texto e o histórico', async () => {
		permitir('102.01', '102.28');
		const res = await criar({ tipo: 'R', titulos: [10, '11', 10], responsavel_id: 6, fim_previsto: '2026-12-30', prioridade: 3, descricao: 'Ligar para o cliente' });
		expect(res.statusCode).toBe(201);
		expect(res.corpo.tarefas).toEqual([101, 102]);
		expect(inseridas).toHaveLength(2);
		expect(inseridas[0]).toMatchObject({ CRM_TIPO: 'R', CRM_ID: 10, PROJETO_ID: null, TITULO: 'Recebimento NF 120/1', DESCRICAO: 'Ligar para o cliente\n\nVenda de móveis', RESPONSAVEL_ID: 6, FIM_PREVISTO: '2026-12-30', PRIORIDADE: 3 });
		expect(inseridas[1]).toMatchObject({ CRM_ID: 11, TITULO: 'Recebimento 11', DESCRICAO: 'Ligar para o cliente' });
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	});
	test('dado inválido: 422 e nada gravado', async () => {
		permitir('115.01', '115.19');
		const res = await criar({ tipo: 'G', titulos: [10], inicio_previsto: '2026-12-30', fim_previsto: '2026-12-01' });
		expect(res.statusCode).toBe(422);
		expect(inseridas).toHaveLength(0);
	});
});

test('exclusão do título com tarefas pede confirmação; com ?tarefas=1 ou sem tarefas, segue', async () => {
	expect(await CRM.confirmacaoDaExclusao(req(), 'R', [10])).toBeNull();
	qtdTarefas = 3;
	expect(await CRM.confirmacaoDaExclusao(req(), 'R', [10, 11])).toMatchObject({ codigo: 'confirmar_tarefas', quantidade: 3, message: expect.stringContaining('Há 3 tarefas ligadas a estes títulos') });
	expect(await CRM.confirmacaoDaExclusao(req({ query: { tarefas: '1' } }), 'R', [10])).toBeNull();
});
