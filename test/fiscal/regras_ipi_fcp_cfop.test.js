/*
 * Testes das regras de IPI/II, FCP e CFOP do serviço de tributação (services/fiscal/tributacao/regras): parâmetros da
 * busca, prioridade entre as regras candidatas, padrões sem regra e montagem do CFOP. Sem banco (o banco é simulado).
 * Rodar: npx jest test/fiscal
 */
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => 'teste_publico',
	PRI: () => 'teste_principal',
	FIN: () => 'teste_financeiro',
	consultar: jest.fn(),
	primeira: jest.fn(),
}));

const banco = require('../../services/fiscal/tributacao/banco');
const ipi = require('../../services/fiscal/tributacao/regras/ipi');
const fcp = require('../../services/fiscal/tributacao/regras/fcp');
const cfop = require('../../services/fiscal/tributacao/regras/cfop');
const { montarCabecalho } = require('../../services/fiscal/tributacao/contexto');

const empresa = {
	FILIAL: 1, ESTADO: 'SC', SUFRAMA: '', ATIV_EMPR: 'I', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 4209102,
	INDICADOR_PRESENCA: 0, FRETE: 'C', TIPO_DESC_TRIBUT: 'E', REGIME_TRIBUT_SERVICO: '',
};
const cliente = (uf, extra = {}) => ({
	CODIGO: 10, ESTADO: uf, SUFRAMA: '', ATIV_EMPR: 'R', REGIME_TRIBUT: 'S', CONTRIB: 'S', FIS_JUR: 'J',
	COD_CIDADE_IBGE: 4106902, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: -1, FRETE: '', ...extra,
});
const venda = { ID: 7, CODIGO: 5, TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N' };
const produto = { codigo: 123, grupo: 4, subgrupo: 2, marca: 9, classFiscal: 55, tipo: 3, origem: '1', cest: '', ppb: '' };
const ctxVenda = (uf = 'PR', extra = {}, opcoes = {}) => montarCabecalho({
	empresa, parceiro: cliente(uf, extra), tipoParceiro: 'C', transacao: venda, ...opcoes,
});

beforeEach(() => {
	banco.consultar.mockReset();
	banco.primeira.mockReset();
});

describe('regra de IPI/II', () => {
	test('parâmetros como o desktop: UF do destino (sem a efetiva), localidade IBGE, tipo + 1, domínio N/I', () => {
		const p = ipi.parametros(ctxVenda('PR'), { produto });
		expect(p).toMatchObject({
			entSai: 'S', dominio: 'N', filial: 1, tipoTrans: 'V', regimeEmit: 'N', sufrEmit: 'N', ativEmit: 'I',
			regimeDest: 'S', consumidorFinal: 'N', ativDest: 'R', ufDestino: 'PR', localidade: 4106902, codTransacao: 5,
			produto: 123, grupo: 4, subgrupo: 2, marca: 9, classe: 55, origemProduto: 1, posicaoTipo: 4,
		});
		expect(ipi.parametros(ctxVenda('EX'), { produto }).dominio).toBe('I');
		// consumidor final presencial sem frete: o IPI continua com a UF do destinatário
		const cf = ctxVenda('PR', { CONSUMIDOR_FINAL: 'S' }, { presenca: 1, frete: 9 });
		expect(cf.ufDestinoEfetiva).toBe('SC');
		expect(ipi.parametros(cf, { produto }).ufDestino).toBe('PR');
	});

	test('prioridade: transação específica > produto específico > subaplicação > localidade > valores específicos', () => {
		const base = { APLIC_TRANS: 'G', APLIC_PROD: 'G', SUBAPLIC_PROD: 'C', APLIC_LOCAL: 'G', DOMINIO: '*', TIPO_TRANS: '*', GRUPO: 0, FILIAL: 0 };
		const linhas = [
			{ ...base, CODIGO: 1, APLIC_PROD: 'E', SUBAPLIC_PROD: 'P' },
			{ ...base, CODIGO: 2, APLIC_TRANS: 'E' },
			{ ...base, CODIGO: 3, TIPO_TRANS: 'V' },
		];
		expect(ipi.escolher(linhas).CODIGO).toBe(2);
		expect(ipi.escolher(linhas.slice(0, 1).concat(linhas.slice(2))).CODIGO).toBe(1);
		expect(ipi.escolher([{ ...base, CODIGO: 4, SUBAPLIC_PROD: 'G' }, { ...base, CODIGO: 5, SUBAPLIC_PROD: 'P' }]).CODIGO).toBe(5);
		expect(ipi.escolher([{ ...base, CODIGO: 6 }, { ...base, CODIGO: 7, APLIC_LOCAL: 'E' }]).CODIGO).toBe(7);
		expect(ipi.escolher([{ ...base, CODIGO: 8 }, { ...base, CODIGO: 9, TIPO_TRANS: 'V' }]).CODIGO).toBe(9);
		expect(ipi.escolher([{ ...base, CODIGO: 10 }, { ...base, CODIGO: 11, FILIAL: 1 }]).CODIGO).toBe(11);
		// empate total: menor código
		expect(ipi.escolher([{ ...base, CODIGO: 13 }, { ...base, CODIGO: 12 }]).CODIGO).toBe(12);
		expect(ipi.escolher([])).toBeNull();
	});

	test('sem regra devolve os padrões do desktop', async () => {
		banco.consultar.mockResolvedValue([]);
		const r = await ipi.buscar(ctxVenda(), { produto });
		expect(r).toEqual({
			regraId: 0, credito: 'S', cst: '', tipoTributacao: 'A', aliquota: 0, fretePorDentro: false,
			subtrairDescontoBase: false, justificativa: '', tec: 0, classeEnquadramento: '', enquadramento: '',
			iiIncideTotalProdutos: true,
		});
		const [sql, valores] = banco.consultar.mock.calls[0];
		expect(sql).toContain('teste_publico.regras_ipi_ii');
		expect(sql).toContain("(r.APLIC_TRANS = 'N' AND :codTransacao = 0)");
		expect(valores.codTransacao).toBe(5);
	});

	test('regra encontrada: campos convertidos e vazios com padrão', async () => {
		banco.consultar.mockResolvedValue([{
			CODIGO: 14, APLIC_TRANS: 'E', APLIC_PROD: 'G', SUBAPLIC_PROD: 'P', APLIC_LOCAL: 'G', CREDITAR_IPI: '', CST_IPI: '50',
			TIPO_TRIBUT_IPI: 'V', ALIQ_VAL_IPI: '1.2500000', FRETE_BASE: 'S', SUBTRAI_DESCONTO_BASE_IPI: 'S', JUST_IPI: null,
			TEC: null, CLASSE_ENQ: '', ENQ_LEGAL: '999', II_INCIDE_TOTAL_PRODUTOS: 'N',
		}]);
		const r = await ipi.buscar(ctxVenda(), { produto });
		expect(r).toEqual({
			regraId: 14, credito: 'S', cst: '50', tipoTributacao: 'V', aliquota: 1.25, fretePorDentro: true,
			subtrairDescontoBase: true, justificativa: '', tec: 0, classeEnquadramento: '', enquadramento: '999',
			iiIncideTotalProdutos: false,
		});
	});
});

describe('regra de FCP', () => {
	test('parâmetros: UF do destinatário ou a informada, contribuinte, consumidor final e atividade', () => {
		const p = fcp.parametros(ctxVenda('PR'), { produto });
		expect(p).toMatchObject({ tipoTrans: 'V', ufDestino: 'PR', contribuinte: 'S', consumidorFinal: 'N', atividade: 'R', posicaoTipo: 4 });
		expect(fcp.parametros(ctxVenda('PR'), { produto, ufDestino: 'RJ' }).ufDestino).toBe('RJ');
	});

	test('SQL filtra o TIPO dos itens (decisão 11) e lê o banco público', async () => {
		banco.consultar.mockResolvedValue([]);
		await fcp.buscar(ctxVenda(), { produto });
		const [sql] = banco.consultar.mock.calls[0];
		expect(sql).toContain('teste_publico.regras_fcp');
		expect(sql.match(/i\.TIPO = 'P'/g)).toHaveLength(3);
	});

	test('prioridade: produto específico > UF específica > grupo > atividade', () => {
		const base = { APLIC_PROD: 'G', SUBAPLIC_PROD: 'C', TIPO_TRANS: '*', UF_DEST: '*', GRUPO: 0, CONSUMIDOR_FINAL: '*', CONTRIBUINTE: '*', ATIVIDADE_EMPRESA: '*' };
		expect(fcp.escolher([{ ...base, CODIGO: 1, UF_DEST: 'PR' }, { ...base, CODIGO: 2, APLIC_PROD: 'E', SUBAPLIC_PROD: 'G' }]).CODIGO).toBe(2);
		expect(fcp.escolher([{ ...base, CODIGO: 1, GRUPO: 4 }, { ...base, CODIGO: 2, UF_DEST: 'PR' }]).CODIGO).toBe(2);
		expect(fcp.escolher([{ ...base, CODIGO: 1, CONTRIBUINTE: 'S' }, { ...base, CODIGO: 2, GRUPO: 4 }]).CODIGO).toBe(2);
		expect(fcp.escolher([{ ...base, CODIGO: 1 }, { ...base, CODIGO: 2, ATIVIDADE_EMPRESA: 'R' }]).CODIGO).toBe(2);
	});

	test('sem regra e com regra', () => {
		expect(fcp.montar(null)).toEqual({ regraId: 0, aliquota: 0, baseAliquota: 'BASE_ICMS', somarTotalNota: false });
		expect(fcp.montar({ CODIGO: 3, ALIQUOTA: '2.00', BASE_ALIQUOTA: 'BASE_ICMSST_DIFAL', SOMAR_TOTAL_NOTA: 'S' }))
			.toEqual({ regraId: 3, aliquota: 2, baseAliquota: 'BASE_ICMSST_DIFAL', somarTotalNota: true });
		expect(fcp.montar({ CODIGO: 4, ALIQUOTA: 1, BASE_ALIQUOTA: null, SOMAR_TOTAL_NOTA: 'N' }).baseAliquota).toBe('BASE_ICMS');
	});
});

describe('regra de CFOP', () => {
	test('montagem do CFOP: 1º dígito por sentido e domínio', () => {
		expect(cfop.montarCfop('S', 'SC', 'SC', '102')).toBe('5102');
		expect(cfop.montarCfop('S', 'SC', 'PR', '102')).toBe('6102');
		expect(cfop.montarCfop('S', 'SC', 'EX', '101')).toBe('7101');
		expect(cfop.montarCfop('E', 'PR', 'SC', '202')).toBe('2202');
		expect(cfop.montarCfop('E', 'SC', 'SC', '949')).toBe('1949');
		expect(cfop.montarCfop('E', 'EX', 'SC', '102')).toBe('3102');
		expect(cfop.montarCfop('S', 'SC', 'SC', '')).toBe('');
		expect(cfop.formatar('6949')).toBe('6.949');
		expect(cfop.dominio('SC', 'PR')).toBe('I');
		expect(cfop.dominio('SC', 'SC')).toBe('E');
		expect(cfop.dominio('EX', 'SC')).toBe('N');
	});

	test('lista de regras da transação: só códigos > 0, sem repetir', () => {
		expect(cfop.codigosDaTransacao({ CFOP01: 12, CFOP02: 0, CFOP03: '30', CFOP04: 12, CFOP05: null })).toEqual([12, 30]);
		expect(cfop.codigosDaTransacao(null)).toEqual([]);
	});

	test('transação inexistente ou sem CFOP: vazio, sem consultar regras', async () => {
		banco.primeira.mockResolvedValueOnce(null);
		expect(await cfop.buscar(ctxVenda(), { produto })).toEqual({ regraId: 0, cfop: '', cfopFormatado: '' });
		banco.primeira.mockResolvedValueOnce({ ENT_SAI: 'S', CFOP01: 0, CFOP02: 0 });
		expect(await cfop.buscar(ctxVenda(), { produto })).toEqual({ regraId: 0, cfop: '', cfopFormatado: '' });
		expect(banco.consultar).not.toHaveBeenCalled();
	});

	test('usa a UF efetiva: consumidor final presencial sem frete vira operação interna', async () => {
		const ctx = ctxVenda('PR', { CONSUMIDOR_FINAL: 'S' }, { presenca: 1, frete: 9 });
		banco.primeira.mockResolvedValueOnce({ ENT_SAI: 'S', CFOP01: 40, CFOP02: 41 });
		banco.consultar.mockResolvedValueOnce([{ CODIGO: 40, CFOP: '102', APLIC_PROD: 'G', APLIC_SERV: 'N', SUBAPLIC_PROD: 'P', SUBAPLIC_SERV: 'S' }]);
		const r = await cfop.buscar(ctx, { produto });
		expect(r).toEqual({ regraId: 40, cfop: '5102', cfopFormatado: '5.102' });
		const [sql, valores] = banco.consultar.mock.calls[0];
		expect(valores).toMatchObject({ entSai: 'S', codigos: [40, 41], dominio: 'E', st: 'N', prodServ: 123, posicaoTipo: 4 });
		expect(sql).toContain('teste_principal.for_prod');
		expect(sql).not.toContain('APLIC_SERV = \'G\'');
	});

	test('serviço busca o grupo em cad_serv e usa os itens de serviço; item sem cadastro só regras N/N', async () => {
		banco.primeira.mockResolvedValueOnce({ ENT_SAI: 'S', CFOP01: 50 }).mockResolvedValueOnce({ CODIGO: 8, GRUPO: 3 });
		banco.consultar.mockResolvedValueOnce([{ CODIGO: 50, CFOP: '933', APLIC_PROD: 'N', APLIC_SERV: 'G' }]);
		expect((await cfop.buscar(ctxVenda('PR'), { servico: 8 })).cfop).toBe('6933');
		let [sql, valores] = banco.consultar.mock.calls[0];
		expect(sql).toContain("i.PROD_SERV = 'S'");
		expect(valores).toMatchObject({ prodServ: 8, grupo: 3 });

		banco.primeira.mockResolvedValueOnce({ ENT_SAI: 'S', CFOP01: 50 });
		banco.consultar.mockResolvedValueOnce([]);
		expect((await cfop.buscar(ctxVenda('PR'), {})).cfop).toBe('');
		[sql] = banco.consultar.mock.calls[1];
		expect(sql).toContain("r.APLIC_PROD = 'N' AND r.APLIC_SERV = 'N'");
	});

	test('prioridade: produto específico > condicional > geral; depois ST, domínio, grupo, fornecedor e CFOP', () => {
		const base = { APLIC_PROD: 'G', APLIC_SERV: 'N', SUBAPLIC_PROD: 'P', SUBAPLIC_SERV: 'S', SUBST_TRIBUT: '*', DOMINIO: '*', ATIV_EMIT: '*', CONTRIB: '*', ATIV_DEST: '*', SUFR_DEST: '*', GRUPO: 0, FORNECEDOR: 0 };
		expect(cfop.escolher([{ ...base, CODIGO: 1, CFOP: '102' }, { ...base, CODIGO: 2, CFOP: '403', APLIC_PROD: 'C' }]).CODIGO).toBe(2);
		expect(cfop.escolher([{ ...base, CODIGO: 1, CFOP: '102', DOMINIO: 'E' }, { ...base, CODIGO: 2, CFOP: '405', SUBST_TRIBUT: 'S' }]).CODIGO).toBe(2);
		expect(cfop.escolher([{ ...base, CODIGO: 1, CFOP: '102', GRUPO: 4 }, { ...base, CODIGO: 2, CFOP: '101', FORNECEDOR: 9 }]).CODIGO).toBe(1);
		expect(cfop.escolher([{ ...base, CODIGO: 1, CFOP: '949' }, { ...base, CODIGO: 2, CFOP: '102' }]).CODIGO).toBe(2);
		// geral em serviço ('G') vem antes de 'N' (não se aplica) no desempate de serviço
		expect(cfop.escolher([{ ...base, CODIGO: 1, CFOP: '101' }, { ...base, CODIGO: 2, CFOP: '102', APLIC_SERV: 'G' }]).CODIGO).toBe(2);
	});
});
