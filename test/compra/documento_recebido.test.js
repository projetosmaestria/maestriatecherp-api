/*
 * Lançar a entrada a partir de Documentos recebidos (services/compra/documento_recebido), sem banco: quando o documento
 * pode ser lançado, leitura do CT-e, CFOP, conferência, colunas da nota, gravação em lote e ligação com a nota.
 * Rodar: npx jest test/compra/documento_recebido
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
const mockConsultar = jest.fn(async () => []);
const mockExecutar = jest.fn(async () => 1);
const mockInserir = jest.fn(async () => 900);
jest.mock('../../services/contabil/fechamento_fiscal/trava_documentos', () => require('../utils/mock_trava_fiscal'));
jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'pri', PUB: () => 'pub', FIN: () => 'fin', consultar: (...a) => mockConsultar(...a), executar: (...a) => mockExecutar(...a), emTransacao: (t, f) => f({ t: 1 }),
}));
jest.mock('../../services/vendas/nota_saida_nucleo/colunas', () => ({ inserir: (...a) => mockInserir(...a) }));
class MockTeto extends Error {}
jest.mock('../../services/financeiro/teto_gastos', () => ({ exigir: jest.fn(async () => {}), ErroTetoGastos: MockTeto }));
jest.mock('../../services/compras/conemb/consulta', () => ({
	planos: async () => [{ codigo: 13 }], centrosCusto: async () => [{ codigo: 2 }], tiposPagamento: async () => [{ codigo: 5 }], fornecedor: async (c) => ({ codigo: c, endereco: { cidade: 'Curitiba', estado: 'PR' } }),
}));
jest.mock('../../services/fiscal/dfe/consulta', () => ({ lerDocumentos: jest.fn(), lerDocumento: jest.fn() }));
jest.mock('../../services/compra/xml_nota/conferencia', () => ({
	notaComAChave: jest.fn(async () => null), fornecedoresDoDocumento: jest.fn(async (d) => (d === '44556677000188' ? [{ codigo: 70, nome: 'Rota', ativo: true }] : [])), relacaoCfop: jest.fn(async () => new Map()),
}));
jest.mock('../../services/compra/documento_recebido/xml', () => ({ xmlDoDocumento: jest.fn(), SEM_XML: { NFE: 'sem xml nfe', CTE: 'sem xml cte' } }));
jest.mock('../../services/financeiro/nota_nucleo', () => ({ hojeLocal: () => ({ data: '2026-12-22', hora: '10:00:00' }), dataIso: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null) }));
const mockSql = { consultar: jest.fn(async () => []), executar: jest.fn(async () => {}) };
jest.mock('../../services/compra/xml_nota/banco', () => ({ PRI: () => 'pri', consultar: (...a) => mockSql.consultar(...a), executar: (...a) => mockSql.executar(...a) }));

const travaFiscal = require('../utils/mock_trava_fiscal');
afterEach(() => { travaFiscal.estado.fechado = false; });
const regras = require('../../services/compra/documento_recebido/regras');
const cte = require('../../services/compra/documento_recebido/cte');
const recebido = require('../../services/compra/documento_recebido');
const vinculo = require('../../services/compra/documento_recebido/vinculo');
const consulta = require('../../services/fiscal/dfe/consulta');
const conferencia = require('../../services/compra/xml_nota/conferencia');
const teto = require('../../services/financeiro/teto_gastos');
const { xmlDoDocumento } = require('../../services/compra/documento_recebido/xml');

const CHAVE = '41261244556677000188570010000005001123456780';
const NFE = '41261211222333000181550010000010001123456789';
const EMPRESA = '11222333000181';
const xmlCte = ({ toma = '3', cfop = '6353', tipo = '0', rec = '150.40' } = {}) => `<?xml version="1.0"?><cteProc><CTe><infCte Id="CTe${CHAVE}" versao="4.00"><ide><cCT>12345678</cCT><CFOP>${cfop}</CFOP><serie>1</serie><nCT>500</nCT>
<dhEmi>2026-12-10T10:00:00-03:00</dhEmi><tpCTe>${tipo}</tpCTe><xMunIni>São Paulo</xMunIni><UFIni>SP</UFIni><xMunFim>Curitiba</xMunFim><UFFim>PR</UFFim><toma3><toma>${toma}</toma></toma3></ide>
<emit><CNPJ>44556677000188</CNPJ><xNome>Rota</xNome></emit><rem><CNPJ>14807050000190</CNPJ><xNome>Brilho</xNome></rem><dest><CNPJ>${EMPRESA}</CNPJ><xNome>Comercial Exemplo</xNome></dest>
<vPrest><vTPrest>160.40</vTPrest><vRec>${rec}</vRec><Comp><xNome>FRETE PESO</xNome><vComp>140.40</vComp></Comp><Comp><xNome>PEDAGIO</xNome><vComp>10.00</vComp></Comp></vPrest>
<imp><ICMS><ICMS00><CST>00</CST><vBC>150.40</vBC><pICMS>12.00</pICMS><vICMS>18.05</vICMS></ICMS00></ICMS></imp>
<infCTeNorm><infCarga><vCarga>3000.00</vCarga><proPred>Elétricos</proPred><infQ><cUnid>01</cUnid><tpMed>PESO REAL</tpMed><qCarga>16.0000</qCarga></infQ></infCarga><infDoc><infNFe><chave>${NFE}</chave></infNFe></infDoc>
<infModal><rodo><RNTRC>123</RNTRC></rodo></infModal></infCTeNorm></infCte></CTe><protCTe><infProt><nProt>241260000000500</nProt></infProt></protCTe></cteProc>`;

const doc = (extra = {}) => ({ id: 1, tipo: 'CTE', empresa: 1, empresa_nome: '01 - Demo', chave: CHAVE, numero: '500', emitente: 'Rota', situacao: 'A', situacao_manifesto: 0, valor: 150.4, nota_lancada: null, ...extra });
const DADOS = { transacao: 12, serie: 40, plano: 13, tipo_pagamento: 5, entrada: '2026-12-22', vencimento: '2027-01-10' };
let transacaoBanco;

beforeEach(() => {
	jest.clearAllMocks();
	transacaoBanco = { CODIGO: 12, NOME: 'Frete', GERA_FINANCEIRO: 'S', CREDITAR_TRIBUTO: 'N', CENTRO_CUSTO: 13, SERIE1: 40, CFOP01: 19 };
	mockConsultar.mockImplementation(async (sql) => {
		if (/transacoes T/.test(sql)) return [transacaoBanco];
		if (/pri\.series/.test(sql)) return [{ codigo: 40, nome: 'TR', serie: '1' }];
		if (/regras_cfop/.test(sql)) return [{ codigo: 19, cfop: '353', descricao: 'Transporte' }];
		if (/SELECT CNPJ/.test(sql)) return [{ CNPJ: '11.222.333/0001-81' }];
		if (/MIN\(CODIGO\)/.test(sql)) return [{ codigo: 77 }];
		return [];
	});
	consulta.lerDocumentos.mockImplementation(async (r, ids) => ids.map((id) => doc({ id })));
	xmlDoDocumento.mockResolvedValue(xmlCte());
});

describe('regras', () => {
	test('quando o documento não pode ser lançado', () => {
		expect(regras.motivoParaNaoLancar({ tipo: 'NFE', situacao: 'A', situacao_manifesto: 2 })).toBe('');
		expect(regras.motivoParaNaoLancar({ tipo: 'NFE', situacao: 'C' })).toMatch(/A NF-e foi cancelada/);
		expect(regras.motivoParaNaoLancar({ tipo: 'CTE', situacao: 'C' })).toMatch(/O CT-e foi cancelado/);
		expect(regras.motivoParaNaoLancar({ tipo: 'NFE', situacao: 'A', situacao_manifesto: 3 })).toMatch(/desconhecimento/);
		expect(regras.motivoParaNaoLancar({ tipo: 'NFE', situacao: 'A', situacao_manifesto: 4 })).toMatch(/não realizada/);
		expect(regras.motivoParaNaoLancar({ tipo: 'CTE', situacao: 'A', situacao_manifesto: 3 })).toMatch(/desacordo/);
	});
	test('leitura do CT-e', () => {
		expect(regras.lerCte(xmlCte())).toMatchObject({
			chave: CHAVE, numero: 500, codigo_numerico: '12345678', emissao: '2026-12-10', cfop: '6353', origem: 'São Paulo-SP', destino: 'Curitiba-PR',
			tomador: { papel: 'dest', documento: EMPRESA }, valor_prestacao: 160.4, valor_receber: 150.4, icms: { cst: '00', base: 150.4, aliquota: 12, valor: 18.05 },
			carga: { valor: 3000, medidas: [{ unidade: 'KG', tipo: 'PESO REAL', quantidade: 16 }] }, documentos: [NFE], rntrc: '123',
		});
		expect(() => regras.lerCte('<nfeProc/>')).toThrow(/não é de um CT-e/);
		expect(() => regras.lerCte('nada')).toThrow(regras.ErroLancamento);
	});
	test('valor da nota é o valor a receber; zerado, o da prestação', () => {
		expect(regras.valorFrete(regras.lerCte(xmlCte()))).toBe(150.4);
		expect(regras.valorFrete(regras.lerCte(xmlCte({ rec: '0.00' })))).toBe(160.4);
	});
	test('CFOP: relação da transação, depois o escolhido, depois o do CT-e; o primeiro dígito é o do CT-e', () => {
		expect(regras.cfopDoFrete('6353', new Map([[353, '352']]), '356')).toBe('2.352');
		expect(regras.cfopDoFrete('5353', new Map(), '1.356')).toBe('1.356');
		expect(regras.cfopDoFrete('7358', new Map())).toBe('3.358');
		expect(regras.cfopDoFrete('', new Map())).toBe('');
	});
	test('colunas da nota: ICMS só quando a transação credita', () => {
		const montar = (credita) => regras.colunasNota({
			c: regras.lerCte(xmlCte()), dados: { ...DADOS, empresa: 1 }, transacao: { codigo: 12, gera_financeiro: true, credita_icms: credita }, serie: { codigo: 40 },
			emitente: { codigo: 70, endereco: {} }, remetente: { codigo: 4 }, destinatario: null, cfop: '2.353', usuarioId: 9, agora: '2026-12-22 10:00:00',
		});
		expect(montar(false)).toMatchObject({ NUMERO_NF: 500, CTE_NUMERO: '12345678', TOTAL_NF: 150.4, VALOR_FRETE: 150.4, BASE_ICMS: 0, VALOR_ICMS: 0, TRAT_TRIBUT: '000', CST_CTE: '00', FRETE: 'F', ID_REMETENTE: 4, ID_DESTINATARIO_CLIENTE: 0, PRAZO_MEDIO: 19, COMPETENCIA: '12/2026', SITUACAO_NFE: 'N' });
		expect(montar(true)).toMatchObject({ BASE_ICMS: 150.4, VALOR_ICMS: 18.05 });
	});
	test('mvto_cte: componentes e medidas numerados em grupos separados', () => {
		expect(regras.movimentos(regras.lerCte(xmlCte()), 0).map((m) => [m.TIPO, m.ITEM, m.PRODUTO])).toEqual([['S', 1, 'FRETE PESO'], ['S', 2, 'PEDAGIO'], ['P', 1, 'PESO REAL']]);
	});
});

describe('CT-e', () => {
	test('conferir: valor, CFOP e transação única já escolhida, sem gravar', async () => {
		const r = await cte.conferir({ userId: 9 }, { ids: [1] });
		expect(r).toMatchObject({ empresa: 1, transacao: 12, documentos: [{ id: 1, valor: 150.4, cfop: '2.353', fornecedor: { codigo: 70 }, erros: [], confirmar: '' }] });
		expect(r.documentos[0].avisos).toHaveLength(2); // remetente e destinatário sem cadastro só avisam
		expect(mockInserir).not.toHaveBeenCalled();
	});
	test('lançar: nota, componentes, título, referência à NF-e e o documento marcado', async () => {
		const r = await cte.lancar({ userId: 9 }, { ids: [1], dados: DADOS });
		expect(r).toMatchObject({ lancados: 1, resultados: [{ ok: true, nota: 900, valor: 150.4, referenciadas: 1, titulo: { documento: 'TR-000000500/01-01', valor: '150.40', vencimento: '2027-01-10' } }] });
		expect(mockInserir.mock.calls.map((c) => c[2])).toEqual(['cad_nf', 'mvto_cte', 'mvto_cte', 'mvto_cte', 'ct_pagar']);
		expect(teto.exigir).toHaveBeenCalledTimes(1);
		expect(mockExecutar.mock.calls[0][1]).toEqual({ nota: 900, referenciada: 77 });
		expect(mockExecutar.mock.calls[1][0]).toMatch(/UPDATE pri\.nfe_destinadas SET NOTA_FISCAL_CTE_ID/);
	});
	test('entrada em mês fiscal fechado: o CT-e não é lançado', async () => {
		travaFiscal.estado.fechado = true;
		transacaoBanco.GERA_FINANCEIRO = 'N';
		const r = await cte.lancar({ userId: 9 }, { ids: [1], dados: { transacao: 12, serie: 40, entrada: '2026-12-22' } });
		expect(r.lancados).toBe(0);
		expect(JSON.stringify(r)).toMatch(/Mês fiscal fechado/);
		expect(mockInserir).not.toHaveBeenCalled();
	});
	test('transação sem financeiro: sem título e sem exigir plano e vencimento', async () => {
		transacaoBanco.GERA_FINANCEIRO = 'N';
		const r = await cte.lancar({ userId: 9 }, { ids: [1], dados: { transacao: 12, serie: 40, entrada: '2026-12-22' } });
		expect(r.lancados).toBe(1);
		expect(mockInserir.mock.calls.some((c) => c[2] === 'ct_pagar')).toBe(false);
	});
	test('dados com problema: 422 com a lista e nada gravado', async () => {
		await expect(cte.lancar({ userId: 9 }, { ids: [1], dados: { transacao: 12, serie: 1, entrada: '2026-12-23', vencimento: '2026-12-01' } })).rejects.toMatchObject({ status: 422, erros: expect.arrayContaining([
			expect.stringMatching(/modelo 57/), expect.stringMatching(/data de entrada/), expect.stringMatching(/plano financeiro/), expect.stringMatching(/tipo de pagamento/), expect.stringMatching(/vencimento/)]) });
		expect(mockInserir).not.toHaveBeenCalled();
	});
	test('frete pago por outra empresa só entra confirmado', async () => {
		xmlDoDocumento.mockResolvedValue(xmlCte({ toma: '0' }));
		const r = await cte.lancar({ userId: 9 }, { ids: [1], dados: DADOS });
		expect(r.resultados[0]).toMatchObject({ ok: false, mensagem: expect.stringMatching(/Quem paga este frete é Brilho/) });
		expect((await cte.lancar({ userId: 9 }, { ids: [1], dados: DADOS, confirmados: [1] })).lancados).toBe(1);
	});
	test('o que tem problema não impede os outros', async () => {
		consulta.lerDocumentos.mockResolvedValue([doc({ situacao: 'C' }), doc({ id: 2 }), doc({ id: 3, nota_lancada: 55 })]);
		const r = await cte.lancar({ userId: 9 }, { ids: [1, 2, 3], dados: DADOS });
		expect(r.lancados).toBe(1);
		expect(r.resultados.map((x) => x.ok)).toEqual([false, true, false]);
	});
	test('documento de fora (Qive): usa o XML e a chave dele, trava a série e liga o documento recebido, se houver', async () => {
		const deFora = (extra = {}) => async () => [doc({ id: CHAVE, chave: CHAVE, externo: true, xml: xmlCte({ toma: '0' }), ...extra })];
		const r = await cte.lancar({ userId: 9 }, { ids: [CHAVE], dados: DADOS, confirmados: [CHAVE] }, deFora());
		expect(r).toMatchObject({ lancados: 1, resultados: [{ id: CHAVE, ok: true, nota: 900 }] });
		expect(xmlDoDocumento).not.toHaveBeenCalled();
		expect(mockConsultar.mock.calls.some(([sql]) => /pri\.series WHERE CODIGO = :serie FOR UPDATE/.test(sql))).toBe(true);
		expect(mockSql.executar.mock.calls.some(([sql, v]) => /UPDATE pri\.nfe_destinadas/.test(sql) && v.chave === CHAVE && v.nota === 900)).toBe(true);
		const comMotivo = await cte.lancar({ userId: 9 }, { ids: [CHAVE], dados: DADOS }, deFora({ motivo: 'O CT-e não está autorizado pela SEFAZ.' }));
		expect(comMotivo.resultados[0]).toMatchObject({ ok: false, mensagem: expect.stringMatching(/não está autorizado/) });
	});
	test('lançado por outro usuário no meio do caminho: não grava a segunda nota', async () => {
		const antes = mockConsultar.getMockImplementation();
		mockConsultar.mockImplementation(async (sql, ...a) => (/FOR UPDATE/.test(sql) ? [{ nota: 88 }] : antes(sql, ...a)));
		const r = await cte.lancar({ userId: 9 }, { ids: [1], dados: DADOS });
		expect(r.resultados[0]).toMatchObject({ ok: false, mensagem: expect.stringMatching(/88/) });
		expect(mockInserir).not.toHaveBeenCalled();
	});
	test('seleção: vazia, com NF-e, de duas empresas ou com documento não liberado', async () => {
		await expect(cte.conferir({}, { ids: [] })).rejects.toMatchObject({ status: 422 });
		consulta.lerDocumentos.mockResolvedValueOnce([doc({ tipo: 'NFE' })]);
		await expect(cte.conferir({}, { ids: [1] })).rejects.toThrow(/só CT-e/);
		consulta.lerDocumentos.mockResolvedValueOnce([doc(), doc({ id: 2, empresa: 2 })]);
		await expect(cte.conferir({}, { ids: [1, 2] })).rejects.toThrow(/uma empresa/);
		consulta.lerDocumentos.mockResolvedValueOnce([doc()]);
		await expect(cte.conferir({}, { ids: [1, 2] })).rejects.toMatchObject({ status: 404 });
	});
	test('transportadora sem cadastro ou nota com a mesma chave: não lança', async () => {
		conferencia.fornecedoresDoDocumento.mockResolvedValueOnce([]);
		expect((await cte.conferir({}, { ids: [1] })).documentos[0].erros[0]).toMatch(/não está cadastrada como fornecedor/);
		conferencia.notaComAChave.mockResolvedValueOnce({ CODIGO: 5, NUMERO_NF: 500 });
		expect((await cte.conferir({}, { ids: [1] })).documentos[0]).toMatchObject({ nota: 5, erros: [expect.stringMatching(/Já lançado/)] });
	});
});

describe('NF-e', () => {
	const nfe = (extra) => consulta.lerDocumento.mockResolvedValueOnce(doc({ tipo: 'NFE', situacao_manifesto: 1, ...extra }));
	test('devolve o XML gravado', async () => {
		nfe();
		xmlDoDocumento.mockResolvedValueOnce('<nfeProc/>');
		expect(await recebido.entradaDaNfe({}, 1)).toMatchObject({ id: 1, empresa: 1, xml: '<nfeProc/>' });
	});
	test('já lançada, cancelada, sem XML completo ou CT-e', async () => {
		nfe({ nota_lancada: 3 });
		await expect(recebido.entradaDaNfe({}, 1)).rejects.toMatchObject({ status: 409, nota: 3 });
		nfe({ situacao: 'C' });
		await expect(recebido.entradaDaNfe({}, 1)).rejects.toMatchObject({ status: 422 });
		nfe();
		xmlDoDocumento.mockResolvedValueOnce(null);
		await expect(recebido.entradaDaNfe({}, 1)).rejects.toMatchObject({ status: 409, message: 'sem xml nfe' });
		nfe({ tipo: 'CTE' });
		await expect(recebido.entradaDaNfe({}, 1)).rejects.toMatchObject({ status: 422 });
	});
});

describe('ligação com a nota', () => {
	test('motivo pela chave; sem o documento ou sem a tabela, pode lançar', async () => {
		mockSql.consultar.mockResolvedValueOnce([{ S: 'A', M: 3 }]);
		expect(await vinculo.motivoDaChave(NFE, 1)).toMatch(/desconhecimento/);
		expect(await vinculo.motivoDaChave(NFE, 1)).toBe('');
		mockSql.consultar.mockRejectedValueOnce(new Error("Table 'x' doesn't exist"));
		expect(await vinculo.motivoDaChave(NFE, 1)).toBe('');
		mockSql.consultar.mockRejectedValueOnce(new Error('conexão perdida'));
		await expect(vinculo.motivoDaChave(NFE, 1)).rejects.toThrow('conexão');
	});
	test('excluir a nota solta o documento com nulo', async () => {
		await vinculo.soltar(900);
		const [marca, solta] = mockSql.executar.mock.calls.map(([sql]) => sql);
		expect(marca).toMatch(/IMPORTOU_XML = 'N'.*TIPO_NFE = 'NFE' AND NOT EXISTS/);
		expect(solta).toMatch(/NOTA_FISCAL_CTE_ID = NULL/);
	});

	test('sem a tabela de XML do MaestriaTech, a nota ainda solta o documento', async () => {
		mockSql.executar.mockRejectedValueOnce(new Error("Table 'pri.dfe_documento_xml' doesn't exist"));
		await vinculo.soltar(900);
		expect(mockSql.executar.mock.calls.map(([sql]) => sql).pop()).toMatch(/NOTA_FISCAL_CTE_ID = NULL/);
	});
});
