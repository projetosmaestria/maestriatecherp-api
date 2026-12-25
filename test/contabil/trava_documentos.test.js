/*
 * Trava do mês fiscal fechado nas notas e no CT-e (services/contabil/fechamento_fiscal/trava_documentos.js) e nos pontos que
 * conferem antes de chamar a SEFAZ, sem banco. Rodar: npx jest test/contabil/trava_documentos
 */
const mockEstado = { fechados: [], notas: [], ctes: [], series: [], semTabela: false, cab: null };
const mockSqls = [];
const mockResponder = async (sql, repl = {}) => {
	mockSqls.push(sql);
	if (/FROM teste_principal\.fiscal_fechamento/.test(sql)) {
		if (mockEstado.semTabela) throw new Error("Table 'teste_principal.fiscal_fechamento' doesn't exist");
		const pedidos = Object.keys(repl).filter((k) => /^f\d+$/.test(k)).map((k) => [repl[k], repl[`d${k.slice(1)}`].slice(0, 7), repl[`a${k.slice(1)}`].slice(0, 7)]);
		return mockEstado.fechados.filter(([f, m]) => pedidos.some(([pf, de, ate]) => pf === f && m >= de && m <= ate)).map(([filial, mes]) => ({ filial, mes, situacao: 'FECHADO' }));
	}
	if (/DATE_FORMAT\(N\.DATA_SAIDA_ENTRADA[\s\S]+cad_nf N JOIN/.test(sql)) return mockEstado.notas.filter((x) => repl.ids.includes(x.codigo));
	if (/DATE_FORMAT\(N\.DATA_SAIDA_ENTRADA[\s\S]+cad_cte N JOIN/.test(sql)) return mockEstado.ctes.filter((x) => repl.ids.includes(x.codigo));
	if (/GERAR = 'S'/.test(sql) && /\.series WHERE/.test(sql)) return mockEstado.series.filter((x) => repl.series.includes(x.serie));
	if (/CODIGO <> :c LIMIT 1/.test(sql)) return []; // chave repetida em outra nota
	if (/cad_nf/.test(sql) && mockEstado.cab) return [mockEstado.cab];
	return [];
};
jest.mock('../../services/fiscal/dfe/banco', () => ({
	consultar: jest.fn((s, r) => mockResponder(s, r)), executar: jest.fn(async (s, r) => { await mockResponder(s, r); return 1; }), emTransacao: jest.fn((t, f) => f('tx')),
}));
jest.mock('../../databases/sq_principal', () => {
	const m = { query: jest.fn(async (s, o) => mockResponder(s, (o && o.replacements) || {})), escape: (v) => `'${v}'` };
	m.transaction = jest.fn((f) => f({ id: 'tx' }));
	return m;
});
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', banco: (s) => `teste_${s}` }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarDecodificarPk: (v) => v, verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ visivel: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../services/estoque/movimento', () => ({ alterarDataFaturamento: jest.fn(async () => {}), alterarCustoItemFaturamento: jest.fn(async () => {}) }));

const trava = require('../../services/contabil/fechamento_fiscal/trava_documentos');
const alteracoes = require('../../controllers/financeiro/faturamento_alteracoes');
const auditoria = require('../../utils/auditoria');

beforeEach(() => {
	jest.clearAllMocks();
	mockSqls.length = 0;
	Object.assign(mockEstado, {
		fechados: [[1, '2026-11']], semTabela: false, cab: null,
		notas: [{ codigo: 10, filial: 1, data: '2026-11-09' }, { codigo: 11, filial: 1, data: '2026-12-02' }, { codigo: 12, filial: 2, data: '2026-11-09' }],
		ctes: [{ codigo: 5, filial: 1, data: '2026-11-30' }],
		series: [{ serie: 3, filial: 1 }, { serie: 3, filial: 2 }],
	});
});

describe('documento gravado', () => {
	test('nota de mês fechado é recusada com 409 e o caminho para reabrir', async () => {
		await expect(trava.exigirNotas(10, 'excluir a nota')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/11\/2026 \(empresa 1\)\. Para excluir a nota, reabra .*Conferência do mês/) });
	});
	test('outro mês, outra empresa e nota fora do livro fiscal passam', async () => {
		await trava.exigirNotas([11, 12, 99], 'excluir a nota');
		await trava.exigirNotas([], 'excluir a nota');
		const sql = mockSqls.find((s) => /cad_nf N JOIN/.test(s));
		expect(sql).toMatch(/S\.GERAR = 'S'/);
		expect(sql).toMatch(/N\.ERRO_GRAV <> 'S'/);
	});
	test('uma nota travada recusa o lote inteiro, com o erro da rotina', async () => {
		await expect(trava.exigirNotas([11, 10], 'excluir a nota', (m) => Object.assign(new Error(m), { tipo: 'em_uso' }), 'tx')).rejects.toMatchObject({ tipo: 'em_uso' });
		expect(mockSqls.some((s) => /LOCK IN SHARE MODE/.test(s))).toBe(true);
	});
	test('CT-e e motivos por documento', async () => {
		await expect(trava.exigirCtes(5, 'alterar o CT-e')).rejects.toMatchObject({ status: 409 });
		const m = await trava.motivosNotas([10, 11, 12]);
		expect([...m.keys()]).toEqual([10]);
		expect(m.get(10)).toMatch(/mês fiscal 11\/2026 fechado/);
	});
	test('sem as tabelas do fechamento, nada é travado', async () => {
		mockEstado.semTabela = true;
		await trava.exigirNotas(10, 'excluir a nota');
		await trava.exigirNovos({ filial: 1, serie: 3, data: '2026-11-09' }, 'incluir a nota');
	});
});

describe('documento novo', () => {
	test('a data de saída ou entrada decide o mês', async () => {
		await expect(trava.exigirNovos({ filial: 1, serie: 3, data: '2026-11-30' }, 'incluir a nota')).rejects.toMatchObject({ status: 409 });
		await trava.exigirNovos({ filial: 1, serie: 3, data: '2026-12-01' }, 'incluir a nota');
		await trava.exigirNovos({ filial: 2, serie: 3, data: '2026-11-30' }, 'incluir a nota');
	});
	test('série que não gera livro fiscal passa', async () => {
		await trava.exigirNovos({ filial: 1, serie: 8, data: '2026-11-30' }, 'incluir a nota');
	});
	test('no lote, basta um do mês fechado', async () => {
		await expect(trava.exigirNovos([{ filial: 1, serie: 3, data: '2026-12-01' }, { filial: 1, serie: 3, data: '2026-11-02' }], 'importar')).rejects.toMatchObject({ status: 409 });
	});
});

describe('alterações do Gerenciador de faturamentos', () => {
	const chamar = async (metodo, id, body, params = {}) => {
		const n = mockEstado.notas.find((x) => x.codigo === id);
		mockEstado.cab = {
			codigo: id, filial: n.filial, serie: 3, numero_nf: 1, cli_for: 'C', cancelada: 'N', erro_grav: 'N', situacao_nfe: 'N', situacao_nfse: 'N', chave_nfe: '', ent_sai: 'S',
			data_saida: n.data, data_emissao: n.data, observacoes: '', centro_custo: 0, depart: 0, peso_bruto: 0, peso_liquido: 0, quantidade_volumes: 0,
		};
		const res = { codigo: 200, status(c) { this.codigo = c; return this; }, json(c) { this.corpo = c; return this; } };
		await alteracoes[metodo]({ params: { id, ...params }, body, userId: 7 }, res);
		return res;
	};
	const gravou = () => mockSqls.some((s) => /UPDATE teste_principal\.cad_nf SET/.test(s));

	test('observação de nota de mês fechado: 409, sem gravar nem registrar', async () => {
		const r = await chamar('alterarDados', 10, { observacoes: 'nova' });
		expect(r.codigo).toBe(409);
		expect(r.corpo.message).toMatch(/Mês fiscal fechado: 11\/2026/);
		expect(gravou()).toBe(false);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('não dá para passar nota de mês aberto para o mês fechado', async () => {
		const r = await chamar('alterarDados', 11, { data_saida: '2026-11-20' });
		expect(r.codigo).toBe(409);
		expect(gravou()).toBe(false);
	});
	test('peso junto com o projeto trava; só o projeto passa', async () => {
		expect((await chamar('alterarDados', 10, { peso_bruto: 5 })).codigo).toBe(409);
		const r = await chamar('alterarDados', 10, { atividade: 4 });
		expect(r.codigo).toBe(200);
	});
	test('a tela recebe o aviso do mês fechado', async () => {
		expect((await chamar('dados', 10)).corpo.travas.mes_fechado).toMatch(/Só o plano financeiro/);
		expect((await chamar('dados', 11)).corpo.travas.mes_fechado).toBe('');
	});
	test('chave da NF-e trava', async () => {
		const base = '4126110000000000000055001000000001100000001';
		const soma = [...base].reverse().reduce((t, c, i) => t + Number(c) * (2 + (i % 8)), 0);
		const dv = soma % 11 < 2 ? 0 : 11 - (soma % 11);
		const r = await chamar('alterarChave', 10, { chave_nfe: `${base}${dv}` });
		expect(r.corpo.message).toMatch(/Para alterar a chave da NF-e/);
		expect(r.codigo).toBe(409);
		expect(gravou()).toBe(false);
	});
});
