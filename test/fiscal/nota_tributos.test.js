/*
 * Tributos da nota (services/fiscal/tributacao/nota.js), sem banco: funções puras (CFOP com ponto, item digitado,
 * colunas digitadas com validação, entrada do cálculo a partir da nota gravada, colunas do item, linhas de mvto_tributos,
 * cabeçalho) e o fluxo de gravarTributos com o cálculo simulado (relê, apaga e regrava na mesma transação).
 * Rodar: npx jest test/fiscal/nota_tributos
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockBanco = { nf: null, produtos: [], servicos: [] };
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PRI: () => 'teste_principal', PUB: () => 'teste_publico', FIN: () => 'teste_financeiro',
	primeira: jest.fn(async () => mockBanco.nf),
	consultar: jest.fn(async (sql) => {
		if (/information_schema/.test(sql)) return null; // trocado no teste (todas as colunas existem)
		if (/mvto_produtos(_espelho)? mp/.test(sql)) return mockBanco.produtos;
		if (/mvto_servicos/.test(sql)) return mockBanco.servicos;
		return [];
	}),
}));
jest.mock('../../services/fiscal/tributacao/calcular', () => ({ calcular: jest.fn() }));

const banco = require('../../services/fiscal/tributacao/banco');
const { calcular } = require('../../services/fiscal/tributacao/calcular');
const nota = require('../../services/fiscal/tributacao/nota');

describe('funções puras', () => {
	test('CFOP com ponto; vazio continua vazio', () => {
		expect(nota.cfopComPonto('5949')).toBe('5.949');
		expect(nota.cfopComPonto('5.102')).toBe('5.102');
		expect(nota.cfopComPonto('')).toBe('');
	});

	test('item digitado = regra de ICMS 0 com CST de 3 ou 4 caracteres', () => {
		expect(nota.itemDigitado({ REGRA_ICMS: 0, CST: '000' })).toBe(true);
		expect(nota.itemDigitado({ REGRA_ICMS: 0, CST: '0102' })).toBe(true);
		expect(nota.itemDigitado({ REGRA_ICMS: 3, CST: '000' })).toBe(false);
		expect(nota.itemDigitado({ REGRA_ICMS: 0, CST: '' })).toBe(false);
	});

	test('colunas digitadas: regras zeradas, valores do corpo e incidência 100 por padrão', () => {
		const { colunas, erros } = nota.colunasDigitadas({ cst: '000', aliquota_icms: '12,5', cst_ipi: '50', aliquota_ipi: 5, cst_pis: '01', aliquota_pis: 1.65, cst_cofins: '01', aliquota_cofins: 7.6 });
		expect(erros).toEqual([]);
		expect(colunas).toMatchObject({ REGRA_ICMS: 0, REGRA_IPI: 0, REGRA_COFINS: 0, REGRA_FCP: 0, CST: '000', ALIQ_ICMS: 12.5, INCI_ICMS: 100, CST_IPI: '50', ALIQ_VAL_IPI: 5, TIPO_TRIBUT_IPI: 'A', CST_PIS: '01', ALIQ_COFINS: 7.6 });
	});

	test('colunas digitadas: lista todos os problemas e não devolve colunas', () => {
		const { colunas, erros } = nota.colunasDigitadas({ cst: '0', aliquota_icms: 150, cst_pis: 'x1' }, 'Item 2');
		expect(colunas).toBeNull();
		expect(erros).toEqual(expect.arrayContaining([
			expect.stringMatching(/^Item 2: informe o CST do ICMS/), expect.stringMatching(/aliquota icms inválido/), expect.stringMatching(/CST do PIS inválido/),
		]));
	});

	test('entrada do cálculo: unidade do item (÷/× fator), TOTAL bruto, fornecedor, presença e frete do desktop', () => {
		const e = nota.entradaDaNota(
			{ CODIGO: 9, FILIAL: 1, TRANSACAO: 5, CLI_FOR: 'F', CODIGO_CLI_FOR: 33, DATA_EMISSAO: '2026-12-05', INDICADOR_PRESENCA: 6, FRETE: 'C', VALOR_FRETE: 10, PARA_CONSUMO: 'S' },
			[{ ITEM: 1, PRODUTO: 50, QUANTIDADE: 12, FATOR_QTDE: 6, VALOR_UNITARIO: 2, TOTAL: 24, VALOR_DESCONTO: 4 }],
		);
		expect(e).toMatchObject({ empresa_id: 1, transacao: 5, fornecedor_id: 33, consumidor_final: 'S', data_emissao: '2026-12-05' });
		expect(e.cliente_id).toBeUndefined();
		expect(e.produtos[0]).toMatchObject({ produto: 50, quantidade: 2, valor_unitario: 12, valor_produtos: 24, desconto: 4 });
		expect(e.cabecalho).toMatchObject({ frete: 10 });
		expect(e.servicos).toBeUndefined();
	});

	test('colunas do item: CFOP gravado prevalece; sem ele, o da regra com ponto; digitado só grava as comuns', () => {
		const it = { regras: { cfop: { cfop: '1102' }, icms: {}, ipi: {}, cofins: {} }, frete: 1.5, icms: {}, ipi: {}, pis: {}, cofins: {}, ibscbs: {} };
		expect(nota.colunasItemNota(it, { CFOP: '' }).CFOP).toBe('1.102');
		expect(nota.colunasItemNota(it, { CFOP: '1.556' }).CFOP).toBe('1.556');
		const dig = nota.colunasItemNota(it, {}, true);
		expect(dig).toEqual({ FRETE: 1.5, SEGURO: 0, OUTRAS_DESP: 0, VALOR_DIFAL: 0, BASE_ICMS_MONOFASICO: 0, VALOR_ICMS_MONOFASICO: 0 });
	});

	test('linha de mvto_tributos do produto e do serviço', () => {
		const p = nota.linhaTributoProduto({ icms: { base: 100, valor: 12 }, ipi: { base: 100, valor: 5 }, difal: { base: 100, valor: 3 } }, { chave: 9, item: 1, entSai: 'E', produto: 50 });
		expect(p).toMatchObject({ CHAVE_MVTO: 9, PROD_SERV: 'P', ITEM: 1, ENT_SAI: 'E', PRODUTO: 50, BASE_ICMS: 100, VALOR_ICMS: 12, VALOR_IPI: 5, VL_ICMS_UF_DEST: 3 });
		const s = nota.linhaTributoServico({ iss: { base: 200, valor: 10.1234 } }, { chave: 9, item: 1, entSai: 'S', servico: 7 });
		expect(s).toMatchObject({ PROD_SERV: 'S', PRODUTO: 7, BASE_ISS: 200, VALOR_ISS: 10.1234 });
	});

	test('cabeçalho: TOTAL_NF do cálculo + adicional financeiro; mensagem do crédito do Simples', () => {
		const r = {
			produtos: { totais: { baseIcms: 100, icms: 12, ipi: 5 }, itens: [{ icms: { creditoSimples: { aliquota: 1.25, valor: 1.25 } } }] },
			servicos: { totais: {} }, total: { total: 105 },
		};
		const c = nota.cabecalhoNota(r, { ADIC_FINANCEIRO: 2 }, { produtosBruto: 110, descontoProdutos: 10 });
		expect(c).toMatchObject({ BASE_ICMS: 100, VALOR_ICMS: 12, VALOR_IPI: 5, TOTAL_PRODUTOS: 110, DESC_PROD: 10, TOTAL_NF: 107 });
		expect(c.DADOS5).toMatch(/CRÉDITO DE ICMS NO VALOR DE R\$1,25 COM A ALÍQUOTA DE 1,25 %/);
	});
});

describe('gravarTributos', () => {
	const query = jest.fn(async () => [[], 0]);
	const transaction = { sequelize: { query } };
	const sqls = () => query.mock.calls.map(([sql]) => sql.replace(/\s+/g, ' '));

	beforeEach(() => {
		query.mockClear();
		calcular.mockReset();
		// Todas as colunas existem
		banco.consultar.mockImplementation(async (sql) => {
			if (/information_schema/.test(sql)) return ['CFOP', 'FRETE', 'SEGURO', 'OUTRAS_DESP', 'VALOR_DIFAL', 'CST', 'ALIQ_ICMS', 'CHAVE_MVTO', 'PROD_SERV', 'ITEM', 'ENT_SAI', 'PRODUTO', 'BASE_ICMS', 'VALOR_ICMS', 'TOTAL_NF', 'TOTAL_PRODUTOS', 'DADOS5'].map((c) => ({ c }));
			if (/mvto_produtos(_espelho)? mp/.test(sql)) return mockBanco.produtos;
			if (/mvto_servicos/.test(sql)) return mockBanco.servicos;
			return [];
		});
	});

	test('sem transação: recusa', async () => {
		await expect(nota.gravarTributos(1, {})).rejects.toThrow(/transação/);
	});

	test('relê a nota, calcula com as regras digitadas e regrava itens, mvto_tributos, IBS/CBS e cad_nf', async () => {
		mockBanco.nf = { CODIGO: 9, FILIAL: 1, TRANSACAO: 5, CLI_FOR: 'F', CODIGO_CLI_FOR: 33, ADIC_FINANCEIRO: 0, DADOS5: '' };
		mockBanco.produtos = [
			{ CODIGO: 101, ITEM: 1, PRODUTO: 50, QUANTIDADE: 2, FATOR_QTDE: 1, VALOR_UNITARIO: 50, TOTAL: 100, VALOR_DESCONTO: 0, REGRA_ICMS: 4, CST: '', CFOP: '', ENT_SAI: 'E' },
			{ CODIGO: 102, ITEM: 2, PRODUTO: 51, QUANTIDADE: 1, FATOR_QTDE: 1, VALOR_UNITARIO: 10, TOTAL: 10, VALOR_DESCONTO: 0, REGRA_ICMS: 0, CST: '000', ALIQ_ICMS: 12, INCI_ICMS: 100, CFOP: '1.102', ENT_SAI: 'E' },
		];
		mockBanco.servicos = [];
		const item = (base, valor) => ({ regras: { cfop: { cfop: '1102' } }, icms: { base, valor }, ipi: {}, pis: {}, cofins: {}, ibscbs: {} });
		calcular.mockResolvedValue({
			produtos: { itens: [item(100, 12), item(10, 1.2)], totais: { baseIcms: 110, icms: 13.2 } },
			servicos: null, total: { total: 110 }, avisos: ['aviso do cálculo'],
		});

		const r = await nota.gravarTributos(9, { transaction });

		const [entrada, opcoes] = calcular.mock.calls[0];
		expect(entrada.fornecedor_id).toBe(33);
		expect(opcoes.incluirRegras).toBe(true);
		expect([...opcoes.regrasInformadas.keys()]).toEqual([1]); // só o segundo item é digitado
		expect(opcoes.regrasInformadas.get(1).icms.digitada).toBe(true);

		const s = sqls();
		expect(s[0]).toMatch(/^DELETE FROM teste_principal\.mvto_tributos WHERE CHAVE_MVTO/);
		expect(s.filter((x) => /INSERT INTO teste_principal\.mvto_tributos/.test(x))).toHaveLength(2);
		expect(s.filter((x) => /INSERT INTO teste_principal\.mvto_produtos_ibscbs/.test(x))).toHaveLength(2);
		// item pela regra recebe o CFOP da regra com ponto; o digitado não regrava CST/alíquota
		const upd = query.mock.calls.filter(([sql]) => /UPDATE teste_principal\.mvto_produtos/.test(sql)).map(([, o]) => o.replacements);
		expect(upd[0]).toMatchObject({ v_CFOP: '1.102', w_CODIGO: 101 });
		expect(upd[1]).not.toHaveProperty('v_CST');
		expect(upd[1]).not.toHaveProperty('v_CFOP');
		const cab = query.mock.calls.find(([sql]) => /UPDATE teste_principal\.cad_nf/.test(sql))[1].replacements;
		expect(cab).toMatchObject({ v_BASE_ICMS: 110, v_VALOR_ICMS: 13.2, v_TOTAL_NF: 110, v_TOTAL_PRODUTOS: 110, w_CODIGO: 9 });
		expect(r).toMatchObject({ total: 110, avisos: ['aviso do cálculo'] });
	});

	test('item sem CFOP gravado e sem regra de CFOP: grava e avisa', async () => {
		mockBanco.nf = { CODIGO: 9, FILIAL: 1, TRANSACAO: 5, CLI_FOR: 'F', CODIGO_CLI_FOR: 33 };
		mockBanco.produtos = [{ CODIGO: 101, ITEM: 1, PRODUTO: 50, QUANTIDADE: 1, FATOR_QTDE: 1, VALOR_UNITARIO: 10, TOTAL: 10, REGRA_ICMS: 4, CST: '', CFOP: '', ENT_SAI: 'E' }];
		mockBanco.servicos = [];
		calcular.mockResolvedValue({ produtos: { itens: [{ regras: {}, icms: {}, ipi: {}, pis: {}, cofins: {}, ibscbs: {} }], totais: {} }, total: { total: 10 }, avisos: [] });
		const r = await nota.gravarTributos(9, { transaction });
		expect(r.avisos).toEqual([expect.stringMatching(/^O item 1 ficou sem CFOP/)]);
	});

	test('nota só de serviços com o mapa de impostos dos produtos vazio (nota de saída manual): calcula e grava', async () => {
		mockBanco.nf = { CODIGO: 9, FILIAL: 1, TRANSACAO: 5, CLI_FOR: 'C', CODIGO_CLI_FOR: 33 };
		mockBanco.produtos = [];
		mockBanco.servicos = [{ CODIGO: 201, ITEM: 1, SERVICO: 7, QUANTIDADE: 1, VALOR_UNITARIO: 100, TOTAL: 100, VALOR_DESCONTO: 0 }];
		calcular.mockResolvedValue({ servicos: { itens: [], totais: { servicos: 100 } }, total: { total: 100 }, avisos: [] });
		const r = await nota.gravarTributos(9, { transaction, tributosProdutos: new Map(), tributosServicos: new Map([[1, null]]) });
		expect(calcular.mock.calls[0][0].produtos).toBeUndefined();
		expect(r.total).toBe(100);
	});

	// Espelho fiscal (recálculo, 382.04): tabelas _espelho, linha de tributos atualizada pelo item (CODIGO da origem), sem IBS/CBS
	const preparar = () => {
		mockBanco.nf = { CODIGO: 9, FILIAL: 1, TRANSACAO: 5, CLI_FOR: 'F', CODIGO_CLI_FOR: 33, ADIC_FINANCEIRO: 0, DADOS5: '' };
		mockBanco.produtos = [
			{ CODIGO: 101, ITEM: 1, PRODUTO: 50, QUANTIDADE: 1, FATOR_QTDE: 1, VALOR_UNITARIO: 100, TOTAL: 100, REGRA_ICMS: 4, CST: '', CFOP: '1.102', ENT_SAI: 'E' },
			{ CODIGO: 102, ITEM: 2, PRODUTO: 51, QUANTIDADE: 1, FATOR_QTDE: 1, VALOR_UNITARIO: 10, TOTAL: 10, REGRA_ICMS: 4, CST: '', CFOP: '1.102', ENT_SAI: 'E' },
		];
		mockBanco.servicos = [];
		const item = (base, valor) => ({ regras: { cfop: { cfop: '1102' } }, icms: { base, valor }, ipi: {}, pis: {}, cofins: {}, ibscbs: {} });
		calcular.mockResolvedValue({ produtos: { itens: [item(100, 12), item(10, 1.2)], totais: { baseIcms: 110, icms: 13.2 } }, servicos: null, total: { total: 110 }, avisos: [] });
	};

	test('espelho: lê das tabelas _espelho, atualiza a linha de tributos de cada item e não mexe em IBS/CBS', async () => {
		preparar();
		// item 1 já tem a linha no espelho; o item 2 só no faturamento; nenhum outro
		banco.primeira.mockImplementation(async (sql, repl) => {
			if (/FROM teste_principal\.cad_nf_espelho/.test(sql)) return mockBanco.nf;
			if (/FROM teste_principal\.mvto_tributos_espelho WHERE/.test(sql)) return repl.ITEM === 1 ? { CODIGO: 7001 } : null;
			if (/FROM teste_principal\.mvto_tributos WHERE/.test(sql)) return repl.ITEM === 2 ? { CODIGO: 8002 } : null;
			return null;
		});
		const r = await nota.gravarTributos(9, { transaction, espelho: true });
		expect(banco.primeira.mock.calls[0][0]).toMatch(/FROM teste_principal\.cad_nf_espelho WHERE CODIGO/);
		expect(banco.consultar.mock.calls.some(([sql]) => /FROM teste_principal\.mvto_produtos_espelho mp/.test(sql))).toBe(true);
		const s = sqls();
		expect(s.some((x) => /DELETE/.test(x))).toBe(false);
		expect(s.some((x) => /ibscbs/.test(x))).toBe(false);
		const updTrib = query.mock.calls.find(([sql]) => /UPDATE teste_principal\.mvto_tributos_espelho/.test(sql))[1].replacements;
		expect(updTrib).toMatchObject({ v_BASE_ICMS: 100, v_VALOR_ICMS: 12, w_CODIGO: 7001 });
		expect(updTrib).not.toHaveProperty('v_CHAVE_MVTO');
		const ins = query.mock.calls.find(([sql]) => /INSERT INTO teste_principal\.mvto_tributos_espelho/.test(sql))[1].replacements;
		expect(ins).toMatchObject({ CODIGO: 8002, ITEM: 2, VALOR_ICMS: 1.2 });
		expect(s.some((x) => /UPDATE teste_principal\.mvto_produtos_espelho/.test(x))).toBe(true);
		expect(s.some((x) => /UPDATE teste_principal\.cad_nf_espelho/.test(x))).toBe(true);
		expect(r.avisos).toEqual([]);
		banco.primeira.mockImplementation(async () => mockBanco.nf);
	});

	test('somenteCalcular: não grava (nem exige transação) e devolve as colunas previstas', async () => {
		preparar();
		const r = await nota.gravarTributos(9, { espelho: true, somenteCalcular: true });
		expect(query).not.toHaveBeenCalled();
		expect(r.previsto.produtos).toHaveLength(2);
		expect(r.previsto.produtos[0]).toMatchObject({ item: 1, tributos: { BASE_ICMS: 100, VALOR_ICMS: 12, CHAVE_MVTO: 9 } });
		expect(r.previsto.cabecalho).toMatchObject({ BASE_ICMS: 110, VALOR_ICMS: 13.2, TOTAL_NF: 110 });
	});
});
