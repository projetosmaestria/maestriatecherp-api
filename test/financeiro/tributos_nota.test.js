/*
 * Gerenciador de faturamentos > Alterar tributos (services/financeiro/tributos_nota + controller), sem banco:
 *   - 403 sem a 033.19, com o caminho; 409 se a nota mudou depois de aberta;
 *   - o que pode ser alterado em cada situação (autorizada só PIS/COFINS, transmitida nada, complemento só totais);
 *   - totais e total da nota pela diferença; nota autorizada não muda o total;
 *   - parcelas: refeitas, recusadas (recebida, boleto, remessa) com a alteração inteira, aviso no contas a pagar;
 *   - mês fiscal fechado: abre só para consulta e a gravação responde 409 sem gravar nada;
 *   - recalcular pelas regras sem gravar desfaz a transação.
 * Rodar: npx jest test/financeiro/tributos_nota
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = {};
jest.mock('../../databases/sq_principal', () => {
	const m = { query: jest.fn(async () => [[], 1]) };
	m.transaction = jest.fn(async (fn) => {
		try { const r = await fn({ id: 'tx', sequelize: m }); mockEstado.commit = true; return r; } catch (e) { mockEstado.desfeita = true; throw e; }
	});
	return m;
});
jest.mock('../../services/fiscal/tributacao/banco', () => ({ PRI: () => 'pri', PUB: () => 'pub', FIN: () => 'fin', consultar: jest.fn(), primeira: jest.fn() }));
jest.mock('../../services/fiscal/tributacao/nota', () => ({ gravarTributos: jest.fn() }));
jest.mock('../../services/fiscal/tributacao/ibscbs_digitado', () => ({ ler: jest.fn(), completar: jest.fn(async () => []) }));
jest.mock('../../services/vendas/pedido_impostos', () => ({ linhaIbsCbs: jest.fn(() => ({})) }));
jest.mock('../../services/estoque/movimento', () => ({ atualizarFiscalItemFaturamento: jest.fn(async () => {}) }));
jest.mock('../../services/contabil/fechamento_fiscal/trava_documentos', () => require('../utils/mock_trava_fiscal'));
jest.mock('../../services/financeiro/rateio', () => ({ recalcular: jest.fn(async () => null) }));
jest.mock('../../services/financeiro/cobranca_bancaria', () => ({ situacaoDosTitulos: jest.fn(async () => mockEstado.boletos) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => mockEstado.permissao) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/financeiro/faturamento_alteracoes', () => ({ _interno: { carregar: jest.fn(async () => ({ codigo: 10, numero_nf: 154 })) } }));
jest.mock('../../controllers/financeiro/faturamento_documentos', () => ({ PERMISSOES: { tributos: { codigo: '033.19', nome: 'Alterar tributos' } } }));

const principal = require('../../databases/sq_principal');
const b = require('../../services/fiscal/tributacao/banco');
const { gravarTributos } = require('../../services/fiscal/tributacao/nota');
const estoque = require('../../services/estoque/movimento');
const auditoria = require('../../utils/auditoria');
const C = require('../../services/financeiro/tributos_nota/campos');
const P = require('../../services/financeiro/tributos_nota/parcelas');
const servico = require('../../services/financeiro/tributos_nota');
const controller = require('../../controllers/financeiro/faturamento_tributos');
const trava = require('../../services/contabil/fechamento_fiscal/trava_documentos');

const NOTA = {
	CODIGO: 10, NUMERO_NF: 154, FILIAL: 1, SERIE: 1, SERIE_NOME: 'NF', ORIGEM_SERIE: 'P', TIPO_TRANSACAO: 'V', ENT_SAI: 'S', TRIBUT: 'S', TR_TOTAL_NF: 'A', GERA_CREDITO: 'NAO_GERAR',
	COBRANCA_FRETE: 0, CLI_FOR: 'C', CODIGO_CLI_FOR: 7, SITUACAO_NFE: 'N', SITUACAO_NFSE: 'N', CANCELADA: 'N', ERRO_GRAV: 'N', TOTAL_NF: 100, TOTAL_PRODUTOS: 100, VALOR_IPI: 0, QTD_SERVICOS: 0,
};
const ITEM = {
	CODIGO: 501, ITEM: 1, PRODUTO: 146, DESCRICAO: 'Portão', CFOP: '5.102', TOTAL: 100, VALOR_DESCONTO: 0, ENT_SAI: 'S', REGRA_ICMS: 3, TRIBUTO: 77, CST: '000', INCI_ICMS: 100, ALIQ_ICMS: 12,
	BASE_ICMS: 100, VALOR_ICMS: 12, CST_IPI: '50', TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 0, BASE_IPI: 0, VALOR_IPI: 0, CST_PIS: '01', ALIQ_PIS: 1.65, BASE_PIS: 100, VALOR_PIS: 1.65,
	CST_COFINS: '01', ALIQ_COFINS: 7.6, BASE_COFINS: 100, VALOR_COFINS: 7.6,
};
const TITULO = { CODIGO: 900, DOCUMENTO: 'NF-154/01', PARCELA: 1, VALOR: 100, VALOR_PAGO: 0, PAGO_EM: '', PARCIAL: 'N', EM_REMESSA: 'N', NUM_BLOQUETO: '', BOLETO_API: 0, CONTA_DESCONTO: 0, AGRUP_DESTINO: 0, MOEDA_ID: 0 };

const gravados = (tabela) => principal.query.mock.calls.filter(([sql]) => sql.startsWith(`UPDATE ${tabela}`)).map(([, o]) => o.replacements);

beforeEach(() => {
	Object.assign(mockEstado, { permissao: true, nota: { ...NOTA }, itens: [{ ...ITEM }], titulos: [], somas: [0, 0], boletos: new Map(), commit: false, desfeita: false });
	[principal.query, auditoria.registrar, estoque.atualizarFiscalItemFaturamento, gravarTributos].forEach((m) => m.mockClear());
	// cad_nf acompanha o UPDATE, como no banco
	principal.query.mockImplementation(async (sql, o) => {
		if (sql.startsWith('UPDATE pri.cad_nf SET')) { const { codigo, ...cols } = o.replacements; Object.assign(mockEstado.nota, cols); }
		return [[], 1];
	});
	b.consultar.mockImplementation(async (sql) => {
		if (/FROM pri\.mvto_produtos p/.test(sql)) return mockEstado.itens.map((i) => ({ ...i }));
		if (/FROM fin\.ct_receb/.test(sql)) return mockEstado.titulos;
		if (/FROM fin\.ct_pagar/.test(sql)) return [{ QTD: 2, VALOR: 100 }];
		return [];
	});
	b.primeira.mockImplementation(async (sql) => {
		if (/FROM pri\.cad_nf nf/.test(sql)) return { ...mockEstado.nota };
		if (/ PARTE FROM/.test(sql)) return { PARTE: mockEstado.somas.shift() };
		if (/FROM pri\.mvto_tributos/.test(sql)) return Object.fromEntries([...sql.matchAll(/, 2\) (\w+)/g)].map(([, c]) => [c, 5]));
		return null;
	});
});

const res = () => { const r = { statusCode: 200 }; r.status = (c) => { r.statusCode = c; return r; }; r.json = (x) => { r.body = x; return r; }; return r; };
const put = async (corpo) => { const r = res(); await controller.alterar({ params: { id: '10' }, body: corpo, userId: 1 }, r); return r; };
const versao = async () => (await servico.ler(10)).versao;

describe('o que pode ser alterado', () => {
	const ver = (nf, q = { produtos: 1 }) => C.editavel({ ...NOTA, ...nf }, q);
	test('nota não transmitida: todos os campos e recálculo', () => {
		expect(ver({})).toMatchObject({ pode: true, so_pis_cofins: false, ibscbs: true, recalcular: true });
		expect(ver({}).campos).not.toContain('creditar_icms');
		expect(ver({ ENT_SAI: 'E' }).campos).toContain('creditar_icms');
	});
	test.each([['A'], ['D'], ['C']])('NF-e %s: só PIS e COFINS', (s) => {
		const e = ver({ SITUACAO_NFE: s });
		expect(e).toMatchObject({ pode: true, so_pis_cofins: true, ibscbs: false, recalcular: false });
		expect(e.campos.every((k) => C.CAMPOS[k].grupo === 'pis_cofins')).toBe(true);
	});
	test('nota própria cancelada: só PIS e COFINS; de terceiros: nada', () => {
		expect(ver({ CANCELADA: 'S' }).so_pis_cofins).toBe(true);
		expect(ver({ CANCELADA: 'S', ORIGEM_SERIE: 'T' }).pode).toBe(false);
	});
	test.each([['T'], ['P']])('NF-e %s: bloqueada até a resposta da SEFAZ', (s) => {
		expect(ver({ SITUACAO_NFE: s })).toMatchObject({ pode: false, campos: [] });
		expect(ver({ SITUACAO_NFE: s, ORIGEM_SERIE: 'T' }).pode).toBe(true);
	});
	test('complemento: só os totais (H só ICMS); sem recálculo com serviços ou transação sem tributos', () => {
		expect(ver({ TIPO_TRANSACAO: 'L' }, {}).totais).toContain('valor_ipi');
		expect(ver({ TIPO_TRANSACAO: 'H' }, {}).totais).not.toContain('valor_ipi');
		expect(ver({}, { produtos: 1, servicos: 1 }).recalcular).toBe(false);
		expect(ver({ TRIBUT: 'N' }).recalcular).toBe(false);
	});
});

describe('parcelas', () => {
	test('mantém a regra da empresa ou a proporção, com os centavos na última', () => {
		expect(P.novosValores([50, 50], 100, 110)).toEqual([55, 55]);
		expect(P.novosValores([70, 30], 100, 110.01)).toEqual([77.01, 33]);
	});
	test.each([
		[{ VALOR_PAGO: 1 }, 'recebido'], [{ PARCIAL: 'S' }, 'parcial'], [{ EM_REMESSA: 'S' }, 'remessa'], [{ NUM_BLOQUETO: '12' }, 'boleto'], [{ BOLETO_API: 1 }, 'boleto'], [{ BOLETO_WEB: 'REGISTRADO' }, 'boleto'],
	])('título com %j impede', (x, motivo) => expect(P.motivoDoTitulo({ ...TITULO, ...x })).toContain(motivo));
	test('título em aberto não impede', () => expect(P.motivoDoTitulo(TITULO)).toBe(''));
});

describe('gravar', () => {
	test('403 sem a 033.19, com o caminho', async () => {
		mockEstado.permissao = false;
		const r = await put({});
		expect(r.statusCode).toBe(403);
		expect(r.body.message).toContain('033.19');
		expect(principal.transaction).not.toHaveBeenCalled();
	});
	test('409 se a nota mudou depois de aberta', async () => {
		const v = await versao();
		mockEstado.itens[0].VALOR_ICMS = 13;
		const r = await put({ versao: v, itens: [{ item: 1, valor_ipi: 5 }] });
		expect(r.statusCode).toBe(409);
		expect(r.body.recarregar).toBe(true);
	});
	test('IPI digitado: item sem regra, total da nota e parcela acompanham', async () => {
		mockEstado.titulos = [{ ...TITULO }];
		mockEstado.somas = [0, 5];
		const r = await put({ versao: await versao(), itens: [{ item: 1, aliq_ipi: 5, base_ipi: 100, valor_ipi: 5, aliq_icms: 12 }] });
		expect(r.statusCode).toBe(200);
		expect(estoque.atualizarFiscalItemFaturamento.mock.calls[0][0].campos).toEqual({ ALIQ_VAL_IPI: 5, REGRA_IPI: 0 });
		expect(gravados('pri.mvto_tributos')[0]).toMatchObject({ BASE_IPI: 100, VALOR_IPI: 5, item: 1 });
		expect(gravados('pri.cad_nf')[0]).toMatchObject({ BASE_IPI: 5, VALOR_IPI: 5, TOTAL_NF: 105 });
		expect(gravados('pri.cad_nf')[0]).not.toHaveProperty('VALOR_ICMS');
		expect(gravados('fin.ct_receb')[0]).toMatchObject({ valor: 105, codigo: 900 });
		expect(auditoria.registrar.mock.calls.map(([, x]) => x.tabela)).toEqual(['cad_nf', 'ct_receb']);
	});
	test('parcela com boleto: 409 e nada é gravado', async () => {
		mockEstado.titulos = [{ ...TITULO }];
		mockEstado.boletos = new Map([[900, { situacao: 'REGISTRADO' }]]);
		mockEstado.somas = [0, 5];
		const r = await put({ versao: await versao(), itens: [{ item: 1, valor_ipi: 5 }] });
		expect(r.statusCode).toBe(409);
		expect(r.body.message).toContain('tem boleto');
		expect(mockEstado).toMatchObject({ commit: false, desfeita: true });
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('simular: informa o impedimento das parcelas, não grava nem registra', async () => {
		mockEstado.titulos = [{ ...TITULO, VALOR_PAGO: 100 }];
		mockEstado.somas = [0, 5];
		const r = await put({ simular: true, versao: await versao(), itens: [{ item: 1, valor_ipi: 5 }] });
		expect(r.statusCode).toBe(200);
		expect(r.body.impedimento).toContain('já foi recebido');
		expect(r.body.diferencas.totais.map((x) => x.campo)).toContain('total_nf');
		expect(mockEstado).toMatchObject({ commit: false, desfeita: true });
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('entrada com contas a pagar: grava e avisa a diferença', async () => {
		Object.assign(mockEstado.nota, { CLI_FOR: 'F', ENT_SAI: 'E', ORIGEM_SERIE: 'T' });
		mockEstado.somas = [0, 5];
		const r = await put({ versao: await versao(), itens: [{ item: 1, valor_ipi: 5 }] });
		expect(r.statusCode).toBe(200);
		expect(r.body.avisos.join(' ')).toContain('Os títulos não mudam');
	});
	test('NF-e autorizada: PIS muda no item e na nota, o total não; outro imposto é recusado', async () => {
		mockEstado.nota.SITUACAO_NFE = 'A';
		mockEstado.somas = [0, 9];
		expect((await put({ versao: await versao(), itens: [{ item: 1, valor_ipi: 5 }] })).statusCode).toBe(422);
		mockEstado.somas = [0, 9];
		const r = await put({ versao: await versao(), itens: [{ item: 1, valor_pis: 2 }] });
		expect(r.statusCode).toBe(200);
		expect(gravados('pri.mvto_tributos')[0]).toMatchObject({ VALOR_PIS: 2 });
		expect(gravados('pri.cad_nf')[0]).toMatchObject({ PIS_DEST: 5, COFINS_DEST: 5 });
		expect(gravados('pri.cad_nf')[0]).not.toHaveProperty('TOTAL_NF');
	});
	test('valores inválidos: 422 com a lista', async () => {
		const r = await put({ versao: await versao(), itens: [{ item: 1, aliq_icms: 120, cst: '1' }, { item: 9 }] });
		expect(r.statusCode).toBe(422);
		expect(r.body.erros).toHaveLength(3);
	});
	test('nada mudou: não grava nem registra', async () => {
		const r = await put({ versao: await versao(), itens: [{ item: 1, aliq_icms: 12 }] });
		expect(r.body.message).toBe('Nada foi alterado.');
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('complemento: total digitado muda a nota', async () => {
		Object.assign(mockEstado.nota, { TIPO_TRANSACAO: 'L' });
		mockEstado.itens = [];
		const r = await put({ versao: await versao(), totais: { valor_ipi: 8 } });
		expect(r.statusCode).toBe(200);
		expect(gravados('pri.cad_nf')[0]).toMatchObject({ VALOR_IPI: 8, TOTAL_NF: 108 });
	});
});

describe('calcular e recalcular', () => {
	test('calcular devolve só os impostos que dependem do que mudou', async () => {
		gravarTributos.mockResolvedValue({ avisos: ['Sem regra de ICMS'], previsto: { produtos: [{ item: 1, colunas: {}, tributos: { VALOR_PIS: 2, BASE_PIS: 100, VALOR_ICMS: 99 } }] } });
		const r = await servico.calcular(10, { itens: [{ item: 1, aliq_pis: 2 }] });
		expect(r.itens[0].valores).toEqual({ base_pis: 100, valor_pis: 2 });
		expect(r.avisos).toEqual([]);
		expect(gravarTributos.mock.calls[0][1]).toMatchObject({ somenteCalcular: true });
		expect(principal.transaction).not.toHaveBeenCalled();
	});
	test('recalcular sem gravar desfaz a transação e não registra', async () => {
		gravarTributos.mockImplementation(async () => { mockEstado.itens[0].VALOR_ICMS = 18; return { avisos: [] }; });
		const r = res();
		const v = await versao();
		principal.transaction.mockClear();
		await controller.recalcular({ params: { id: '10' }, body: { versao: v }, userId: 1 }, r);
		expect(r.statusCode).toBe(200);
		expect(r.body.diferencas.itens[0].mudancas[0]).toMatchObject({ campo: 'valor_icms', antes: 'R$ 12,00', depois: 'R$ 18,00' });
		expect(gravarTributos.mock.calls[0][1]).toMatchObject({ ignorarDigitados: true });
		expect(mockEstado).toMatchObject({ desfeita: true, commit: false });
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

describe('mês fiscal fechado', () => {
	afterEach(() => { trava.estado.fechado = false; });
	test('a nota abre só para consulta, com o motivo', async () => {
		trava.estado.fechado = true;
		const { editavel, itens } = await servico.ler(10);
		expect(editavel).toMatchObject({ pode: false, campos: [], recalcular: false });
		expect(editavel.motivo).toContain('Mês fiscal fechado');
		expect(itens).toHaveLength(1);
	});
	test.each([['alterar', {}], ['alterar', { simular: true }], ['recalcular', { gravar: true }], ['recalcular', {}]])('%s %j: 409 e nada é gravado', async (acao, extra) => {
		const v = await versao();
		trava.estado.fechado = true; // o mês foi fechado com a tela aberta
		const r = res();
		await controller[acao]({ params: { id: '10' }, body: { versao: v, itens: [{ item: 1, aliq_pis: 2 }], ...extra }, userId: 1 }, r);
		expect(r.statusCode).toBe(409);
		expect(r.body).toMatchObject({ mes_fechado: true, message: expect.stringContaining('reabra o mês') });
		expect(mockEstado).toMatchObject({ desfeita: true, commit: false });
		expect(principal.query).not.toHaveBeenCalled();
		expect(gravarTributos).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('a conferência é feita dentro da transação da gravação', async () => {
		const v = await versao();
		const exigir = jest.spyOn(trava, 'exigirNotas');
		await put({ versao: v, itens: [{ item: 1, aliq_pis: 2 }] });
		expect(exigir).toHaveBeenCalledWith(10, 'alterar os tributos da nota', undefined, expect.objectContaining({ id: 'tx' }));
		exigir.mockRestore();
	});
});
