/*
 * Etapa 6 (6A–6C) do cálculo de impostos, sem banco: transação do pedido (parâmetro da empresa, lista e validação —
 * services/fiscal/tributacao/transacao_venda.js) e mapeamento do cálculo para as colunas que a gravação do pedido grava
 * (services/vendas/pedido_impostos.js). A gravação de ponta a ponta fica no teste contra o demo
 * (test/integracao/pedido_venda_impostos.dourado.js). Rodar: npx jest test/fiscal
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => 'teste_publico', PRI: () => 'teste_principal', FIN: () => 'teste_financeiro',
	consultar: jest.fn(), primeira: jest.fn(),
}));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), permitidas: jest.fn(), condicao: jest.fn(), where: jest.fn() }));

const banco = require('../../services/fiscal/tributacao/banco');
const transacaoVenda = require('../../services/fiscal/tributacao/transacao_venda');
const imp = require('../../services/vendas/pedido_impostos');
const { calcular } = require('../../services/fiscal/tributacao/calcular');
const regraIcms = require('../../services/fiscal/tributacao/regras/icms');
const regraIpi = require('../../services/fiscal/tributacao/regras/ipi');
const regraFcp = require('../../services/fiscal/tributacao/regras/fcp');
const regraCofins = require('../../services/fiscal/tributacao/regras/cofins');
const regraIbsCbs = require('../../services/fiscal/tributacao/regras/ibscbs');

beforeEach(() => { banco.consultar.mockReset(); banco.primeira.mockReset(); });

describe('transação do pedido (decisões 4 a 6)', () => {
	test('resolver: parâmetro > informada no novo; a edição mantém a gravada (troca só com o parâmetro vazio)', () => {
		expect(transacaoVenda.resolver({ parametro: 34, informada: 2 })).toEqual({ codigo: 34, origem: 'parametro' });
		expect(transacaoVenda.resolver({ parametro: 0, informada: 2 })).toEqual({ codigo: 2, origem: 'informada' });
		expect(transacaoVenda.resolver({})).toEqual({ codigo: 0, origem: '' });
		expect(transacaoVenda.resolver({ parametro: 34, informada: 2, gravada: 6, edicao: true })).toEqual({ codigo: 6, origem: 'gravada' });
		expect(transacaoVenda.resolver({ parametro: 0, informada: 2, gravada: 6, edicao: true })).toEqual({ codigo: 2, origem: 'informada' });
		expect(transacaoVenda.resolver({ parametro: 0, informada: 0, gravada: 6, edicao: true })).toEqual({ codigo: 6, origem: 'gravada' });
		// Orçamento antigo (desktop grava 0): na edição vale como novo
		expect(transacaoVenda.resolver({ parametro: 34, gravada: 0, edicao: true })).toEqual({ codigo: 34, origem: 'parametro' });
	});

	test('parâmetro: lido de empresa_parametros; coluna inexistente (script não aplicado) = vazio', async () => {
		banco.primeira.mockResolvedValueOnce({ transacao_venda: 34 });
		expect(await transacaoVenda.codigoDoParametro(1)).toBe(34);
		banco.primeira.mockRejectedValueOnce(new Error("Unknown column 'transacao_venda' in 'field list'"));
		expect(await transacaoVenda.codigoDoParametro(1)).toBe(0);
		banco.primeira.mockRejectedValueOnce(new Error('Operation timeout'));
		await expect(transacaoVenda.codigoDoParametro(1)).rejects.toThrow('Operation timeout');
		expect(await transacaoVenda.codigoDoParametro(0)).toBe(0);
	});

	test('lista: restrita às liberadas ao vendedor (sem nenhuma, nenhuma); supervisor e acesso restrito veem todas', async () => {
		banco.consultar.mockImplementation(async (sql) => {
			if (/transacoes_vendedor/.test(sql)) return [];
			return [{ CODIGO: 2, NOME: 'VENDA', TIPO: 'V', TRIBUT: 'S' }, { CODIGO: 34, NOME: 'REMESSA', TIPO: 'O', TRIBUT: 'N' }];
		});
		expect(await transacaoVenda.listar({ userId: 3, supervisor: 'N' }, 1)).toEqual([]);
		const todas = await transacaoVenda.listar({ userId: 1, supervisor: 'S' }, 1);
		expect(todas.map((t) => [t.codigo, t.tipo_nome, t.tributa])).toEqual([[2, 'Venda', true], [34, 'Outras saídas', false]]);
		expect(await transacaoVenda.listar({ userId: 9, restrito: true }, 1)).toHaveLength(2);
		const sql = banco.consultar.mock.calls.find(([s]) => /FROM teste_principal.transacoes t/.test(s))[0];
		expect(sql).toMatch(/ENT_SAI = 'S' AND t.CLI_FOR = 'C' AND COALESCE\(t.ATIVA, 'S'\) = 'S' AND t.TIPO IN \('V', 'O', 'T'\)/);
		expect(sql).not.toMatch(/TRIBUT =/); // sem filtrar TRIBUT (decisão 4)
		banco.consultar.mockImplementation(async (sql2, p) => (/transacoes_vendedor/.test(sql2) ? [{ c: 2 }] : [{ CODIGO: 2, NOME: 'VENDA', TIPO: 'V', TRIBUT: 'S' }].filter((t) => p.liberadas.includes(t.CODIGO))));
		expect((await transacaoVenda.listar({ userId: 3, supervisor: 'N' }, 1)).map((t) => t.codigo)).toEqual([2]);
	});

	test('validar: inexistente, que não serve (entrada/inativa) e não liberada ao vendedor', async () => {
		banco.primeira.mockResolvedValueOnce(null);
		expect(await transacaoVenda.validar({ codigo: 99, filial: 1 })).toEqual(['A transação 99 não existe na empresa 1.']);
		banco.primeira.mockResolvedValueOnce({ CODIGO: 4, NOME: 'DEVOLUÇÃO DE VENDA', TIPO: 'D', VALIDA: 0 });
		expect((await transacaoVenda.validar({ codigo: 4, filial: 1 }))[0]).toMatch(/não serve para orçamentos e pedidos/);
		banco.primeira.mockResolvedValue({ CODIGO: 2, NOME: 'VENDA', TIPO: 'V', VALIDA: 1 });
		banco.consultar.mockResolvedValue([{ c: 6 }]);
		expect((await transacaoVenda.validar({ codigo: 2, filial: 1, req: { userId: 3, supervisor: 'N' } }))[0]).toMatch(/não está liberada para você/);
		expect(await transacaoVenda.validar({ codigo: 2, filial: 1, req: { userId: 3, supervisor: 'N' }, conferirVendedor: false })).toEqual([]);
		expect(await transacaoVenda.validar({ codigo: 2, filial: 1, req: { userId: 1, supervisor: 'S' } })).toEqual([]);
		expect(await transacaoVenda.validar({ codigo: 0, filial: 1 })).toEqual([]);
	});
});

describe('presença e consumidor final (decisão 10)', () => {
	test('presença: código da NF-e na tela, índice do desktop no banco (9 ↔ 6)', () => {
		expect(imp.presencaDoCorpo(9)).toEqual({ nfe: 9, indice: 6 });
		expect(imp.presencaDoCorpo('6')).toEqual({ nfe: 9, indice: 6 }); // índice do desktop também aceito
		expect(imp.presencaDoCorpo(1)).toEqual({ nfe: 1, indice: 1 });
		expect([imp.presencaDoCorpo(-1), imp.presencaDoCorpo(''), imp.presencaDoCorpo(undefined)]).toEqual([null, null, null]);
		expect(imp.presencaDoCorpo(7)).toBe(false);
		expect([imp.presencaParaTela(6), imp.presencaParaTela(1), imp.presencaParaTela(null)]).toEqual([9, 1, null]);
	});
	test('consumidor final: S/N ou booleano; vazio = o do cadastro', () => {
		expect([imp.consumidorDoCorpo('s'), imp.consumidorDoCorpo(false), imp.consumidorDoCorpo(true), imp.consumidorDoCorpo('')]).toEqual(['S', 'N', 'S', null]);
		expect(imp.consumidorDoCorpo('X')).toBe(false);
	});
});

describe('entrada do cálculo a partir do pedido', () => {
	test('itens por sequência, desconto do item, despesas do cabeçalho, frete em código da NF-e, caixas de retenção', () => {
		const e = imp.entradaDoCalculo({
			filial: 1, cliente: 10, transacao: 2, consumidorFinal: 'S', presenca: 9, frete: 'F', data: '2026-11-11',
			despesas: { frete: 30, seguro: 0, outras: 5 },
			produtos: [{ sequencia: 3, produto: 100, quantidade: 2, unitario: 50, desconto: 10.004 }],
			servicos: [{ sequencia: 1, servico: 39, quantidade: 1, unitario: 200, desconto: 0 }],
			subtrair: { inss: true, irrf: false },
		});
		expect(e).toEqual({
			empresa_id: 1, cliente_id: 10, transacao: 2, consumidor_final: 'S', presenca: 9, frete: 1, data_emissao: '2026-11-11',
			produtos: [{ sequencia: 3, produto: 100, quantidade: 2, valor_unitario: 50, desconto: 10 }],
			servicos: [{ sequencia: 1, servico: 39, quantidade: 1, valor_unitario: 200, desconto: 0, status: 'A' }],
			cabecalho: { frete: 30, seguro: 0, outras: 5 },
			servico: { subtrair: { inss: 'S', irrf: 'N' } },
		});
		// Sem transação (orçamento em aberto) nem presença: ficam de fora (parâmetro/padrões do cliente e da empresa)
		const s = imp.entradaDoCalculo({ filial: 1, cliente: 10, transacao: 0, presenca: null, produtos: [], servicos: [] });
		expect(s).not.toHaveProperty('transacao');
		expect(s).not.toHaveProperty('presenca');
		expect(s).not.toHaveProperty('cabecalho');
		expect(s).not.toHaveProperty('tributos');
		// Caixa "Tributos" desmarcada (TRIBUTOS = 'N'): vai ao cálculo (ponto 14 do fiscal)
		expect(imp.entradaDoCalculo({ filial: 1, cliente: 10, produtos: [], servicos: [], tributos: false })).toMatchObject({ tributos: 'N' });
		expect(imp.entradaDoCalculo({ filial: 1, cliente: 10, produtos: [], servicos: [], tributos: true })).not.toHaveProperty('tributos');
	});
	test('formato antigo (/pedido/imposto) repassa a caixa quando informada', () => {
		const { converterEntrada } = require('../../services/fiscal/tributacao/pedido_antigo');
		expect(converterEntrada({ filial_id: 1, cliente_id: 10, produtos: [], tributos: 'n' }).entrada.tributos).toBe('N');
		expect(converterEntrada({ filial_id: 1, cliente_id: 10, produtos: [] }).entrada).not.toHaveProperty('tributos');
	});
});

describe('colunas gravadas a partir do cálculo (decisões 11 e 12)', () => {
	const EMPRESA = { FILIAL: 1, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'I', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 3550308, INDICADOR_PRESENCA: 0, FRETE: 'C', TIPO_DESC_TRIBUT: 'E', REGIME_TRIBUT_SERVICO: '' };
	const CLIENTE = { CODIGO: 10, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'R', REGIME_TRIBUT: 'N', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 3550308, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: -1, FRETE: 'C' };
	const VENDA = { ID: 1, CODIGO: 18, NOME: 'VENDA', TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', SOMAR_FRETE_DEVOLUCAO: 'N' };
	const regras = () => ({
		icms: {
			...regraIcms.semRegra('0'), regraId: 7, tratamento: '10', cst: '010', aliquota: 18, incidencia: 100, aliquotaSt: 18, margemSt: 40,
			incidenciaSt: 100, justificativa: 'Regra de ST do teste', calcularDifal: true, aliquotaDifal: 18, baseCalculoSt: 'DUPLA_1', somarFcpBaseSt: true,
		},
		ipi: { ...regraIpi.SEM_REGRA, regraId: 2, cst: '50', aliquota: 0, fretePorDentro: true, classeEnquadramento: 'A1', enquadramento: '999' },
		fcp: { ...regraFcp.SEM_REGRA, regraId: 5, aliquota: 2, baseAliquota: 'BASE_ICMSST_DIFAL', somarTotalNota: true },
		cofins: { ...regraCofins.semRegra(), regraId: 4, cstPis: '01', cstCofins: '01', aliquotaPis: 1.65, aliquotaCofins: 7.6, indiceIncidenciaPis: 1, indiceIncidenciaCofins: 2, ipiNaBasePis: false },
		cfop: { regraId: 9, cfop: '5.401' },
		ibscbs: { ...regraIbsCbs.SEM_REGRA, regraId: 3, situacaoTributaria: '000', classificacaoTributariaCodigo: '000001', aliquotaIbsEstadual: 0.1, aliquotaCbs: 0.9 },
	});
	beforeEach(() => {
		banco.primeira.mockImplementation(async (sql, p) => {
			if (/\.empresas WHERE FILIAL/.test(sql)) return EMPRESA;
			if (/cad_clie WHERE CODIGO/.test(sql)) return CLIENTE;
			if (/\.transacoes WHERE FILIAL/.test(sql)) return p.codigo === 18 ? VENDA : null;
			return null;
		});
		banco.consultar.mockImplementation(async (sql) => (/cad_prod/.test(sql) ? [{ CODIGO: 100, GRUPO: 1, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 5, TIPO: 0, ORIGEM: '0', CEST: '', PPB: '' }] : []));
	});

	test('pro_orca: regras, CST, alíquotas e indicadores da regra; IPI com alíquota 0 grava 0 (erro 3); IBS/CBS', async () => {
		const entrada = imp.entradaDoCalculo({
			filial: 1, cliente: 10, transacao: 18, despesas: { frete: 20 },
			produtos: [{ sequencia: 5, produto: 100, quantidade: 10, unitario: 50, desconto: 0 }], servicos: [],
		});
		const r = await calcular(entrada, { incluirRegras: true, regras: new Map([[100, regras()]]), parametros: { calculoDifal: 'REGRA', vendaEstadualPresencial: false } });
		const it = r.produtos.itens[0];
		expect(it.sequencia).toBe(5);
		expect(it.regras.icms.regraId).toBe(7); // incluirRegras
		const c = imp.colunasProduto(it);
		expect(c).toMatchObject({
			REGRA_ICMS: 7, CST: '010', ALIQ_ICMS: 18, INCI_ICMS: 100, JUST_ICMS: 'Regra de ST do teste', BASE_ICMS: it.icms.base, VALOR_ICMS: it.icms.valor,
			ALIQ_SUBST: 18, MARG_SUBST: 40, INCID_SUBST: 100, APLIC_MVA: 'A', BASE_CALCULO_ALIQUOTA_ICMSST: 'DUPLA_1', SOMAR_FCP_BASE_CALCULO_ICMSST: 'S',
			CALCULAR_ALIQUOTA_DIFAL: 'S', REGRA_IPI: 2, CST_IPI: '50', ALIQ_VAL_IPI: 0, FRETE_IPI: 'S', CLASSE_ENQUADRAMENTO_LEGAL_IPI: 'A1',
			ENQUADRAMENTO_LEGAL_IPI: '999', REGRA_FCP: 5, ALIQ_FCP: 2, BASE_ALIQUOTA_FCP: 'BASE_ICMSST_DIFAL', SOMAR_FCP_TOTAL_NOTA_FISCAL: 'S',
			REGRA_COFINS: 4, CST_PIS: '01', ALIQ_PIS: 1.65, ALIQ_COFINS: 7.6, INCIDENCIA_PIS: 1, INCIDENCIA_COFINS: 2, INCIDENCIA_IPI_PIS: 'N',
			INCIDENCIA_IPI_COFINS: 'S', FRETE: 20,
		});
		expect(Object.values(c).some((v) => v === undefined)).toBe(false);
		const ib = imp.linhaIbsCbs(it.ibscbs);
		expect(ib).toMatchObject({ REGRA_IBSCBS_ID: 3, SITUACAO_TRIBUTARIA_IBSCBS: '000', CLASSIFICACAO_TRIBUTARIA_IBSCBS: '000001', ALIQUOTA_CBS: 0.9 });
		expect(ib.VALOR_CBS).toBe(it.ibscbs.cbs.valor);

		// Cabeçalho e total geral: ST e FCP-ST (somado) entram no total, como o desktop
		const cab = imp.cabecalhoImpostos(r);
		const t = r.produtos.totais;
		expect(cab).toMatchObject({ VALOR_ICMS_SUB: t.icmsSt, BASE_ICMS_SUB: t.baseIcmsSt, VALOR_FCPST: t.fcpSt, BASE_FCPST: t.baseFcpSt, TOTAL_IPI: 0, PIS_SUBTR: 0 });
		expect(t.icmsSt).toBeGreaterThan(0);
		const total = imp.totalGeral({ resultado: r, despesas: { frete: 20 }, acrescimo: 3.5, temProdutos: true });
		expect(total).toBe(Math.round((500 + 20 + t.icmsSt + t.fcpStSomadoTotal + 3.5) * 100) / 100);
	});

	test('caixa "Tributos" desmarcada: ICMS, ST, FCP e PIS/COFINS zerados, IBS/CBS pela regra e gravado (ponto 14 do fiscal)', async () => {
		const entrada = imp.entradaDoCalculo({
			filial: 1, cliente: 10, transacao: 18, despesas: { frete: 20 }, tributos: false,
			produtos: [{ sequencia: 5, produto: 100, quantidade: 10, unitario: 50, desconto: 0 }], servicos: [],
		});
		const r = await calcular(entrada, { incluirRegras: true, regras: new Map([[100, regras()]]), parametros: { calculoDifal: 'REGRA', vendaEstadualPresencial: false } });
		const it = r.produtos.itens[0];
		expect(r.avisos).toEqual([]);
		expect([it.icms.valor, it.icmsSt.valor, it.fcpSt.valor, it.ipi.valor, it.pis.valor, it.cofins.valor]).toEqual([0, 0, 0, 0, 0, 0]);
		const c = imp.colunasProduto(it);
		expect(c).toMatchObject({ REGRA_ICMS: 0, VALOR_ICMS: 0, ALIQ_SUBST: 0, REGRA_COFINS: 0, FRETE: 20 });
		// IBS/CBS: base = 500 + 20 de frete − 0 de ICMS; 0,9 % de CBS
		const ib = imp.linhaIbsCbs(it.ibscbs);
		expect(ib).toMatchObject({ REGRA_IBSCBS_ID: 3, SITUACAO_TRIBUTARIA_IBSCBS: '000', ALIQUOTA_CBS: 0.9 });
		expect(ib.VALOR_CBS).toBeGreaterThan(0);
		expect(imp.cabecalhoImpostos(r)).toMatchObject({ VALOR_ICMS_SUB: 0, VALOR_FCPST: 0, TOTAL_IPI: 0 });
		// Total: produtos + frete (sem ST/FCP-ST), como o total sem cálculo
		expect(imp.totalGeral({ resultado: r, despesas: { frete: 20 }, acrescimo: 0, temProdutos: true })).toBe(520);
	});

	test('tributos inválido na entrada do POST /fiscal/impostos: 422', async () => {
		await expect(calcular({ empresa_id: 1, cliente_id: 10, transacao: 18, tributos: 'X', produtos: [{ produto: 100, quantidade: 1, valor_unitario: 1 }] }))
			.rejects.toMatchObject({ detalhes: expect.arrayContaining(['Tributos inválido (use S ou N)']) });
	});

	test('sem regra: IBS/CBS com CST 000 e regra nula (como o desktop); item sem impostos zerado', () => {
		expect(imp.linhaIbsCbs(null)).toMatchObject({ REGRA_IBSCBS_ID: null, SITUACAO_TRIBUTARIA_IBSCBS: '000', SITUACAO_TRIBUTARIA_REGULAR_ID: '000', VALOR_BASE_CALCULO: 0 });
		expect(imp.colunasProdutoSemImpostos()).toMatchObject({ REGRA_ICMS: 0, ALIQ_ICMS: 0, CST_PIS: '99', CLASSE_ENQUADRAMENTO_LEGAL_IPI: null, FRETE: 0 });
		expect(imp.colunasServico({})).toEqual({
			REGRA_ISSQN: 0, ALIQ_ISSQN: 0, RETER_ISSQN: 'N', REGRA_COFINS: 0, CST_PIS: '99', CST_COFINS: '99', ALIQ_PIS: 0, ALIQ_COFINS: 0, ALIQ_CSLL: 0,
			JUST_PISPASEP: '', JUST_COFINS: '', JUST_CSLL: '',
		});
	});

	test('total geral sem cálculo (pedido sem itens) e pedido só de serviços (frete somado fora do cálculo)', () => {
		const itens = { TOTAL_PRODUTOS: 100, TOTAL_SERVICOS: 50, DESC_PROD: 10, DESC_SERV: 0 };
		expect(imp.totalGeral({ totaisItens: itens, despesas: { frete: 5, seguro: 1, outras: 2 }, acrescimo: 1 })).toBe(149);
		const r = { total: { total: 190 } };
		expect(imp.totalGeral({ resultado: r, despesas: { frete: 10 }, temProdutos: false })).toBe(200);
		expect(imp.totalGeral({ resultado: r, despesas: { frete: 10 }, temProdutos: true })).toBe(190);
	});
});
