/*
 * Alterar tributos do espelho fiscal (services/financeiro/tributos_nota com espelho + rotas /espelho/tributos), sem banco:
 *   - 403 sem a 033.35; recalcular gravando exige também a 382.04; nota fora do espelho ou da empresa: 404;
 *   - só as tabelas _espelho são gravadas: nem faturamento, nem parcelas, nem estoque;
 *   - SPED do mês já gerado: aviso na comparação e 409 (sped_gerado) ao gravar até confirmar_sped;
 *   - mês fiscal fechado (pela data da cópia): abre só para consulta e a gravação responde 409;
 *   - cancelada não muda; autorizada muda PIS, COFINS e créditos; sem IBS/CBS.
 * Rodar: npx jest test/financeiro/tributos_espelho
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = {};
jest.mock('../../databases/sq_principal', () => {
	const m = { query: jest.fn(async () => [[], 1]) };
	m.transaction = jest.fn(async (fn) => { try { const r = await fn({ id: 'tx' }); mockEstado.commit = true; return r; } catch (e) { mockEstado.desfeita = true; throw e; } });
	return m;
});
jest.mock('../../services/fiscal/tributacao/banco', () => ({ PRI: () => 'pri', PUB: () => 'pub', FIN: () => 'fin', consultar: jest.fn(), primeira: jest.fn() }));
jest.mock('../../services/fiscal/tributacao/nota', () => ({ gravarTributos: jest.fn(async () => ({ avisos: [] })) }));
jest.mock('../../services/fiscal/tributacao/ibscbs_digitado', () => ({ ler: jest.fn(), completar: jest.fn(async () => []) }));
jest.mock('../../services/vendas/pedido_impostos', () => ({ linhaIbsCbs: jest.fn(() => ({})) }));
jest.mock('../../services/estoque/movimento', () => ({ atualizarFiscalItemFaturamento: jest.fn() }));
jest.mock('../../services/financeiro/tributos_nota/parcelas', () => ({ planejar: jest.fn(), gravar: jest.fn(), moeda: (v) => Number(v || 0).toFixed(2).replace('.', ',') }));
jest.mock('../../services/contabil/fechamento_fiscal/trava', () => ({
	exigirAberto: jest.fn(async (periodos, acao, criarErro) => { if (mockEstado.fechado) throw criarErro(`Mês fiscal fechado: 11/2026 (empresa 1). Para ${acao}, reabra o mês.`); }),
}));
jest.mock('../../services/contabil/espelho_fiscal', () => {
	const real = jest.requireActual('../../services/contabil/espelho_fiscal');
	return { ErroEspelho: real.ErroEspelho, exigirConfirmacaoSped: real.exigirConfirmacaoSped, descrever: real.descrever, spedGerado: jest.fn(async () => mockEstado.sped), lerNota: jest.fn() };
});
jest.mock('../../controllers/contabil/espelho_fiscal', () => ({ PERMISSAO: {
	corrigir: { codigo: '033.35', caminho: 'Caminho (033.35)', acao: 'corrigir' }, recalcular: { codigo: '382.04', caminho: 'Caminho (382.04)', acao: 'recalcular' },
} }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (c) => !mockEstado.negadas.includes(c)), verificarDecodificarPk: (x) => x }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/financeiro/faturamento_alteracoes', () => ({ _interno: { carregar: jest.fn() } }));
jest.mock('../../controllers/financeiro/faturamento_documentos', () => ({ PERMISSOES: { tributos: { codigo: '033.19', nome: 'Alterar tributos' } } }));

const principal = require('../../databases/sq_principal');
const b = require('../../services/fiscal/tributacao/banco');
const { gravarTributos } = require('../../services/fiscal/tributacao/nota');
const estoque = require('../../services/estoque/movimento');
const parcelas = require('../../services/financeiro/tributos_nota/parcelas');
const espelhoFiscal = require('../../services/contabil/espelho_fiscal');
const trava = require('../../services/contabil/fechamento_fiscal/trava');
const auditoria = require('../../utils/auditoria');
const C = require('../../services/financeiro/tributos_nota/campos');
const servico = require('../../services/financeiro/tributos_nota');
const { espelho: controller } = require('../../controllers/financeiro/faturamento_tributos');

const NOTA = { CODIGO: 10, NUMERO_NF: 154, FILIAL: 1, DATA_SAIDA_ENTRADA: '2026-11-10', SERIE: 1, ORIGEM_SERIE: 'P', TIPO_TRANSACAO: 'V', ENT_SAI: 'S', TRIBUT: 'S', SITUACAO_NFE: 'N', CANCELADA: 'N', TOTAL_NF: 100, QTD_SERVICOS: 0 };
const ITEM = { CODIGO: 501, ITEM: 1, PRODUTO: 146, DESCRICAO: 'Portão', CFOP: '5.102', TOTAL: 100, ENT_SAI: 'S', REGRA_ICMS: 3, TRIBUTO: 77, CST: '000', ALIQ_ICMS: 12, BASE_ICMS: 100, VALOR_ICMS: 12, VALOR_IPI: 0 };
const SQL = () => principal.query.mock.calls.map(([sql]) => sql);

beforeEach(() => {
	jest.clearAllMocks();
	Object.assign(mockEstado, { negadas: [], sped: [], fechado: false, nota: { ...NOTA }, itens: [{ ...ITEM }], somas: [0, 5], commit: false, desfeita: false });
	espelhoFiscal.lerNota.mockResolvedValue({ codigo: 10, numero: 154, filial: 1, data_saida_entrada: '2026-11-10' });
	principal.query.mockImplementation(async (sql, o) => {
		if (sql.startsWith('UPDATE pri.cad_nf_espelho SET')) { const { codigo, ...cols } = o.replacements; Object.assign(mockEstado.nota, cols); }
		return [[], 1];
	});
	b.consultar.mockImplementation(async (sql) => (/FROM pri\.mvto_produtos_espelho p/.test(sql) ? mockEstado.itens.map((i) => ({ ...i })) : []));
	b.primeira.mockImplementation(async (sql) => {
		if (/FROM pri\.cad_nf_espelho nf/.test(sql)) return mockEstado.nota && { ...mockEstado.nota };
		if (/ PARTE FROM pri\.mvto_tributos_espelho/.test(sql)) return { PARTE: mockEstado.somas.shift() };
		if (/FROM pri\.mvto_tributos_espelho/.test(sql)) return Object.fromEntries([...sql.matchAll(/, 2\) (\w+)/g)].map(([, c]) => [c, 5]));
		return null;
	});
});

const chamar = async (acao, corpo = {}) => {
	const r = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(x) { this.body = x; return this; } };
	await controller[acao]({ params: { id: '10' }, body: corpo, userId: 1 }, r);
	return r;
};
const versao = async () => (await servico.ler(10, { espelho: true })).versao;
const ipi = async (extra = {}) => ({ versao: await versao(), itens: [{ item: 1, aliq_ipi: 5, base_ipi: 100, valor_ipi: 5 }], ...extra });

describe('o que pode ser alterado', () => {
	const ver = (nf) => C.editavel({ ...NOTA, ...nf }, { produtos: 1, espelho: true });
	test('cancelada: nada; transmitida: não é barrada; IBS/CBS nunca', () => {
		expect(ver({ CANCELADA: 'S' }).pode).toBe(false);
		expect(ver({ SITUACAO_NFE: 'C' }).pode).toBe(false);
		expect(ver({ SITUACAO_NFE: 'T' })).toMatchObject({ pode: true, so_pis_cofins: false, ibscbs: false });
	});
	test('autorizada: PIS e COFINS; os créditos só na entrada', () => {
		expect(ver({ SITUACAO_NFE: 'A' }).campos).not.toContain('creditar_icms');
		expect(ver({ SITUACAO_NFE: 'A', ENT_SAI: 'E' }).campos).toContain('creditar_icms');
		expect(ver({ SITUACAO_NFE: 'A', ENT_SAI: 'E' }).campos).not.toContain('valor_icms');
	});
});

describe('gravar', () => {
	test('403 sem a 033.35 e 404 fora do espelho', async () => {
		mockEstado.negadas = ['033.35'];
		const r = await chamar('edicao');
		expect(r.statusCode).toBe(403);
		expect(r.body.message).toContain('033.35');
		mockEstado.negadas = [];
		espelhoFiscal.lerNota.mockRejectedValue(new espelhoFiscal.ErroEspelho('nao_encontrado', 'Nota não encontrada no espelho.'));
		expect((await chamar('edicao')).statusCode).toBe(404);
	});
	test('só o espelho muda: sem faturamento, estoque nem parcelas', async () => {
		const r = await chamar('alterar', await ipi());
		expect(r.statusCode).toBe(200);
		expect(mockEstado.nota.TOTAL_NF).toBe(105);
		const alteradas = SQL().filter((s) => /^(UPDATE|INSERT|DELETE)/.test(s));
		expect(alteradas).toHaveLength(3);
		expect(alteradas.every((s) => /^UPDATE pri\.\w+_espelho SET/.test(s))).toBe(true);
		expect(estoque.atualizarFiscalItemFaturamento).not.toHaveBeenCalled();
		expect(parcelas.planejar).not.toHaveBeenCalled();
		expect(auditoria.registrar.mock.calls.map(([, x]) => x.tabela)).toEqual(['cad_nf_espelho']);
	});
	test('SPED do mês gerado: avisa ao comparar, 409 ao gravar e grava com a confirmação', async () => {
		mockEstado.sped = [{ filial: 1, ano: 2026, mes: 11, data: null }];
		const comparado = await chamar('alterar', await ipi({ simular: true }));
		expect(comparado.body.avisos[0]).toContain('11/2026');
		expect(mockEstado.commit).toBe(false);
		mockEstado.nota = { ...NOTA };
		const recusado = await chamar('alterar', await ipi());
		expect(recusado.statusCode).toBe(409);
		expect(recusado.body.tipo).toBe('sped_gerado');
		expect(principal.transaction).toHaveBeenCalledTimes(1);
		mockEstado.somas = [0, 5];
		expect((await chamar('alterar', await ipi({ confirmar_sped: true }))).statusCode).toBe(200);
		expect(mockEstado.commit).toBe(true);
	});
	test('item sem a linha de tributos no espelho: 422 e nada é gravado', async () => {
		mockEstado.itens[0].TRIBUTO = null;
		const r = await chamar('alterar', await ipi());
		expect(r.statusCode).toBe(422);
		expect(r.body.message).toContain('Atualizar do faturamento');
		expect(mockEstado).toMatchObject({ commit: false, desfeita: true });
	});
	test('recalcular: compara com a 033.35; gravar exige a 382.04', async () => {
		mockEstado.negadas = ['382.04'];
		expect((await chamar('recalcular', { versao: await versao() })).statusCode).toBe(200);
		expect(gravarTributos).toHaveBeenCalledWith(10, expect.objectContaining({ espelho: true, ignorarDigitados: true }));
		const r = await chamar('recalcular', { versao: await versao(), gravar: true });
		expect(r.statusCode).toBe(403);
		expect(r.body.message).toContain('382.04');
		expect(gravarTributos).toHaveBeenCalledTimes(1);
	});
});

describe('mês fiscal fechado', () => {
	test('abre só para consulta, com o motivo', async () => {
		mockEstado.fechado = true;
		const r = await chamar('edicao');
		expect(r.statusCode).toBe(200);
		expect(r.body.editavel).toMatchObject({ pode: false, campos: [], recalcular: false });
		expect(r.body.editavel.motivo).toContain('Mês fiscal fechado');
	});
	test.each([['alterar', {}], ['alterar', { simular: true }], ['recalcular', { gravar: true }]])('%s %j: 409 e nada é gravado', async (acao, extra) => {
		const corpo = await ipi(extra);
		mockEstado.fechado = true;
		const r = await chamar(acao, corpo);
		expect(r.statusCode).toBe(409);
		expect(r.body.mes_fechado).toBe(true);
		expect(trava.exigirAberto).toHaveBeenLastCalledWith([{ filial: 1, data: '2026-11-10' }], 'alterar os tributos da nota', expect.any(Function), expect.objectContaining({ id: 'tx' }));
		expect(mockEstado).toMatchObject({ commit: false, desfeita: true });
		expect(principal.query).not.toHaveBeenCalled();
		expect(gravarTributos).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});
