/*
 * O aplicativo de celular enxerga a trava nova da conferência do SAX Separação pela API (principal.separacao_trava)
 * e continua enxergando o GET_LOCK das estações com a versão antiga. Sem banco (consultas simuladas).
 * Rodar: npx jest test/vendas/separacao_trava_conferencia
 */
const respostas = { trava: [], lock: [{ conexao: null }], sessao: [], app: [] };
jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(),
	query: jest.fn(async (sql) => {
		const s = String(sql);
		if (/separacao_trava/.test(s)) return respostas.trava;
		if (/IS_USED_LOCK/.test(s)) return respostas.lock;
		if (/separacao_sessao/.test(s)) return respostas.sessao;
		if (/DATA_FIM_SEPARACAO IS NULL/.test(s)) return respostas.app;
		return [];
	}),
	QueryTypes: { SELECT: 'SELECT' },
}));
for (const m of ['pedido', 'movimento_pro_orca', 'movimento_pro_orca_hist', 'pedido_item', 'colaborador', 'obs_orc', 'log_status']) {
	jest.mock(`../../models/vendas/${m}`, () => ({}));
}
jest.mock('../../models/parametro/empresa_parametros', () => ({}));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'demo' }));
jest.mock('../../services/estoque/movimento', () => ({}));

const db = require('../../databases/sq_principal');
const servico = require('../../services/vendas/movimento_pro_orca');

beforeEach(() => {
	respostas.trava = []; respostas.lock = [{ conexao: null }]; respostas.sessao = []; respostas.app = [];
	db.query.mockClear();
});

test('trava válida da conferência pela API: o celular vê quem está conferindo e em que estação', async () => {
	respostas.trava = [{ usuario_id: 2, nome: 'Carla', estacao: 'ESTACAO-1', desde: '2026-11-17 15:00:00' }];
	const outro = await servico.separacaoDeOutro(null, 100, 3);
	expect(outro).toMatchObject({ origem: 'SAX_SEPARACAO', usuario_id: 2, nome: 'Carla', estacao: 'ESTACAO-1' });
	expect(db.query.mock.calls.some(([sql]) => /demo_principal\.separacao_trava WHERE ORCAMENTO = \? AND VALIDADE > NOW\(\)/.test(sql))).toBe(true);
});

test('sem trava nova: vale o GET_LOCK da estação com a versão antiga', async () => {
	respostas.lock = [{ conexao: 55 }];
	respostas.sessao = [{ usuario_id: 4, nome: 'Davi', estacao: 'ANTIGA', desde: '2026-11-17 14:00:00' }];
	expect(await servico.separacaoDeOutro(null, 100, 3)).toMatchObject({ origem: 'SAX_SEPARACAO', nome: 'Davi', estacao: 'ANTIGA' });
});

test('base sem a tabela nova (script não aplicado): não quebra e segue para o GET_LOCK', async () => {
	db.query.mockImplementationOnce(async () => []); // separação no app
	db.query.mockImplementationOnce(async () => { throw new Error("Table 'demo_principal.separacao_trava' doesn't exist"); });
	expect(await servico.separacaoDeOutro(null, 100, 3)).toBeNull();
});

test('separação no aplicativo por outro usuário vem antes', async () => {
	respostas.app = [{ usuario_id: 7, desde: '2026-11-17 13:00:00', nome: 'Eva' }];
	respostas.trava = [{ usuario_id: 2, nome: 'Carla', estacao: 'E1', desde: null }];
	expect(await servico.separacaoDeOutro(null, 100, 3)).toMatchObject({ origem: 'APLICATIVO', nome: 'Eva' });
});
