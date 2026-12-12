/*
 * Corrigir nota do espelho fiscal (services/contabil/espelho_fiscal_correcao.js + PUT do controller), sem banco:
 *   - 403 sem a 033.35, com o caminho;
 *   - nota cancelada e campos fora do permitido (NF-e própria autorizada só PIS/COFINS e créditos): 422;
 *   - totais refeitos pela soma dos itens só nos impostos alterados; total da nota com a diferença do IPI e da ST;
 *   - 409 com SPED gerado até confirmar; log campo a campo.
 * Rodar: npx jest test/contabil/espelho_fiscal_correcao
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = { cab: null, permissoes: new Set(['033.35']), sped: [] };

jest.mock('../../databases/sq_principal', () => {
	const m = { query: jest.fn() };
	m.transaction = jest.fn(async (fn) => fn({ id: 'tx' }));
	return m;
});
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo',
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../controllers/financeiro/faturamento_documentos', () => ({ _interno: { lerTributos: jest.fn() } }));
jest.mock('../../services/contabil/espelho_fiscal', () => {
	class ErroEspelho extends Error { constructor(tipo, m, d) { super(m); this.tipo = tipo; this.detalhes = d; } }
	return {
		ErroEspelho,
		lerNota: jest.fn(async (req, codigo) => ({ codigo: Number(codigo), numero: 8171, filial: 1 })),
		descrever: (nota) => `Nota ${nota.numero}`,
		spedGerado: jest.fn(async () => mockEstado.sped),
		exigirConfirmacaoSped: (gerados, confirmado) => {
			if (gerados.length && !confirmado) throw new ErroEspelho('sped_gerado', 'SPED gerado. Confirma?', { confirmar: 'confirmar_sped' });
		},
	};
});

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const controller = require('../../controllers/contabil/espelho_fiscal');

const CAB = {
	CODIGO: 10, FILIAL: 1, CHAVE_NFE: '', TRANSACAO: 5, DATA_EMISSAO: '2026-08-01', DATA_SAIDA_ENTRADA: '2026-08-02', NUMERO_NF: 8171,
	CANCELADA: 'N', SITUACAO_NFE: 'N', TOTAL_NF: 100, BASE_ICMS: 0, VALOR_ICMS: 0, BASE_ICMS_SUB: 0, VALOR_ICMS_SUB: 0, BASE_IPI: 0, VALOR_IPI: 0,
	PIS_DEST: 0, COFINS_DEST: 0, ENT_SAI: 'E', ORIGEM_SERIE: 'T', MODELO: '55', SERIE: '1',
};
const ITEM = {
	ITEM: 1, CFOP: '1.102', CST: '000', CST_IPI: '49', CST_PIS: '50', CST_COFINS: '50', INCI_ICMS: 100, ALIQ_ICMS: 12, ALIQ_SUBST: 0,
	ALIQ_VAL_IPI: 0, ALIQ_PIS: 1.65, ALIQ_COFINS: 7.6, CREDITAR_ICMS: 'S', CREDITAR_ICMSST: 'N', CREDITAR_IPI: 'N', TRIB: 77,
	BASE_ICMS: 100, VALOR_ICMS: 12, BASE_SUBST: 0, VALOR_SUBST: 0, BASE_IPI: 0, VALOR_IPI: 0, BASE_PIS: 100, VALOR_PIS: 1.65, BASE_COFINS: 100, VALOR_COFINS: 7.6,
};

function resposta() {
	const res = { statusCode: 200, body: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (b) => { res.body = b; return res; };
	return res;
}
const put = async (corpo) => { const res = resposta(); await controller.corrigir({ params: { codigo: '10' }, body: corpo, userId: 1 }, res); return res; };
const sqls = () => principal.query.mock.calls.map(([sql]) => sql);

beforeEach(() => {
	mockEstado.cab = { ...CAB };
	mockEstado.permissoes = new Set(['033.35']);
	mockEstado.sped = [];
	auditoria.registrar.mockClear();
	principal.query.mockReset();
	principal.query.mockImplementation(async (sql, opcoes) => {
		if (/FROM demo_principal\.cad_nf_espelho N/.test(sql)) return [mockEstado.cab];
		if (/FROM demo_principal\.mvto_produtos_espelho p/.test(sql)) return [{ ...ITEM }];
		if (/FROM demo_principal\.transacoes WHERE/.test(sql)) return opcoes.replacements.transacao === 6 ? [{ CODIGO: 6 }] : [];
		if (/^SELECT ROUND/.test(sql.trim())) {
			// soma dos itens depois da gravação: ICMS 20, IPI 3
			const r = {};
			if (/BASE_ICMS,/.test(sql) || /BASE_ICMS$/.test(sql)) Object.assign(r, { BASE_ICMS: 100, VALOR_ICMS: 20 });
			if (/VALOR_IPI/.test(sql)) Object.assign(r, { BASE_IPI: 100, VALOR_IPI: 3 });
			return [r];
		}
		if (/^UPDATE/.test(sql.trim())) return [{}, 1];
		throw new Error(`SQL inesperado: ${sql}`);
	});
});

test('403 sem a 033.35, com o caminho', async () => {
	mockEstado.permissoes = new Set();
	const res = await put({ itens: [{ item: 1, valor_icms: 20 }] });
	expect(res.statusCode).toBe(403);
	expect(res.body.message).toMatch(/033 - Gerenciador de faturamentos/);
	expect(principal.query).not.toHaveBeenCalled();
});

test('nota cancelada não é corrigida', async () => {
	mockEstado.cab.CANCELADA = 'S';
	const res = await put({ itens: [{ item: 1, valor_icms: 20 }] });
	expect(res.statusCode).toBe(422);
	expect(res.body.message).toMatch(/cancelada/);
});

test('NF-e própria autorizada: ICMS bloqueado, PIS liberado', async () => {
	Object.assign(mockEstado.cab, { ORIGEM_SERIE: 'P', SITUACAO_NFE: 'A', ENT_SAI: 'S' });
	const bloqueado = await put({ itens: [{ item: 1, valor_icms: 20 }] });
	expect(bloqueado.statusCode).toBe(422);
	expect(bloqueado.body.message).toMatch(/só PIS\/COFINS/);
	const liberado = await put({ itens: [{ item: 1, aliq_pis: 0.65 }] });
	expect(liberado.statusCode).toBe(200);
	expect(sqls().some((s) => /UPDATE demo_principal\.mvto_produtos_espelho SET ALIQ_PIS = :p_ALIQ_PIS, REGRA_COFINS = :p_REGRA_COFINS/.test(s))).toBe(true);
});

test('valida tudo e responde a lista dos problemas', async () => {
	const res = await put({ nota: { transacao: 99, chave: '123' }, itens: [{ item: 1, aliq_icms: 150, cfop: 'x' }, { item: 9 }] });
	expect(res.statusCode).toBe(422);
	expect(res.body.erros).toEqual(expect.arrayContaining([
		expect.stringMatching(/^Chave de acesso/), expect.stringMatching(/^Transação/), expect.stringMatching(/Alíquota do ICMS com valor inválido/),
		expect.stringMatching(/CFOP inválido/), expect.stringMatching(/^Item 9: não existe/),
	]));
	expect(sqls().some((s) => /^UPDATE/.test(s.trim()))).toBe(false);
});

test('cabeçalho só nas entradas', async () => {
	mockEstado.cab.ENT_SAI = 'S';
	const res = await put({ nota: { transacao: 6 } });
	expect(res.statusCode).toBe(422);
	expect(res.body.message).toMatch(/só são corrigidas nas notas de entrada/);
});

test('totais pela soma dos itens só nos impostos alterados e total da nota com a diferença do IPI', async () => {
	const res = await put({ itens: [{ item: 1, valor_icms: 20, valor_ipi: 3 }], nota: { transacao: 6 } });
	expect(res.statusCode).toBe(200);
	const total = sqls().find((s) => /UPDATE demo_principal\.cad_nf_espelho/.test(s));
	expect(total).toMatch(/TRANSACAO = :n_TRANSACAO/);
	expect(total).toMatch(/VALOR_ICMS = :n_VALOR_ICMS/);
	expect(total).toMatch(/VALOR_IPI = :n_VALOR_IPI/);
	expect(total).toMatch(/TOTAL_NF = :n_TOTAL_NF/);
	expect(total).not.toMatch(/PIS_DEST|COFINS_DEST|VALOR_ICMS_SUB/);
	const [, opcoes] = principal.query.mock.calls.find(([s]) => /UPDATE demo_principal\.cad_nf_espelho/.test(s));
	expect(opcoes.replacements).toMatchObject({ n_VALOR_ICMS: 20, n_VALOR_IPI: 3, n_TOTAL_NF: 103, n_TRANSACAO: 6 });
	// item alterado à mão fica sem regra
	expect(sqls().find((s) => /UPDATE demo_principal\.mvto_produtos_espelho/.test(s))).toBeUndefined();
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
		tabela: 'cad_nf_espelho', registroId: 10, acao: 'A',
		antes: expect.objectContaining({ item_1_valor_icms: '12,00', total_nf: '100,00' }),
		depois: expect.objectContaining({ item_1_valor_icms: '20,00', total_nf: '103,00', transacao: '6' }),
		rotulos: expect.objectContaining({ item_1_valor_icms: 'Item 1 · Valor do ICMS' }),
	}));
});

test('mês com SPED gerado: 409 até confirmar', async () => {
	mockEstado.sped = [{ filial: 1, ano: 2026, mes: 8, data: '2026-09-08' }];
	const res = await put({ itens: [{ item: 1, valor_icms: 20 }] });
	expect(res.statusCode).toBe(409);
	expect(res.body.confirmar).toBe('confirmar_sped');
	const ok = await put({ itens: [{ item: 1, valor_icms: 20 }], confirmar_sped: true });
	expect(ok.statusCode).toBe(200);
});

test('nada mudou: não grava nem registra log', async () => {
	const res = await put({ itens: [{ item: 1, valor_icms: 12 }] });
	expect(res.body.alterados).toBe(0);
	expect(auditoria.registrar).not.toHaveBeenCalled();
	expect(sqls().some((s) => /^UPDATE/.test(s.trim()))).toBe(false);
});
