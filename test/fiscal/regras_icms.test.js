/*
 * Regra de ICMS (services/fiscal/tributacao/regras/icms.js), sem banco: filtro e prioridades da escolha (função pura
 * `escolher`), padrões sem regra, troca do PPB na justificativa, alíquota mensal do Simples e a busca com o banco
 * simulado. Rodar: npx jest test/fiscal
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => 'teste_publico', PRI: () => 'teste_principal', FIN: () => 'teste_financeiro',
	consultar: jest.fn(), primeira: jest.fn(),
}));

const banco = require('../../services/fiscal/tributacao/banco');
const icms = require('../../services/fiscal/tributacao/regras/icms');
const { montarCabecalho } = require('../../services/fiscal/tributacao/contexto');

const EMPRESA = { FILIAL: 1, ESTADO: 'PR', SUFRAMA: '', ATIV_EMPR: 'I', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 4106902, INDICADOR_PRESENCA: 0, FRETE: 'C', TIPO_DESC_TRIBUT: 'E', REGIME_TRIBUT_SERVICO: 'N' };
const CLIENTE = { CODIGO: 10, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'R', REGIME_TRIBUT: 'N', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 3550308, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: -1, FRETE: 'C' };
const TRANSACAO = { ID: 5, CODIGO: 18, TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N' };
const PRODUTO = { codigo: 100, grupo: 7, subgrupo: 2, marca: 3, classFiscal: 55, tipo: 0, origem: '0', cest: '01.001.00', ppb: '12345' };

const ctxVenda = (extra = {}) => montarCabecalho({ empresa: EMPRESA, parceiro: { ...CLIENTE, ...extra }, tipoParceiro: 'C', transacao: TRANSACAO });
const entrada = (ctx = ctxVenda(), produto = PRODUTO, op = {}) => icms.montarEntrada(ctx, { produto }, op);

/** Linha de regras_icms com os padrões das colunas e as marcas do SQL ligadas. */
const regra = (CODIGO, campos = {}) => ({
	CODIGO, DESCRICAO: `Regra ${CODIGO}`, TIPO_TRANS: '*', UF_EMIT: '*', REGIME_EMIT: 'N', SUFR_EMIT: '*', ATIV_EMIT: '*', UF_DEST: '*',
	CONSUM_FINAL: '*', CONTRIB: '*', SUFR_DEST: '*', ATIV_DEST: '*', APLIC_LOCAL: 'G', APLIC_PROD: 'G', SUBAPLIC_PROD: 'C', GRUPO: 0,
	SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 0, TIPO_PROD: 'SSSSSSSSSS', TRAT_TRIBUT: '00', IND_ALIQ_ECF: '', ALIQ_ICMS: '12.00',
	REC_ICMS: '0.00', INCID_ICMS: '100.00', DIFER: '0.00', JUST_ICMS: null, ALIQ_SUBST: '0.00', INCID_SUBST: '0.00', MARG_SUBST: '0.00',
	ALIQ_SUBTR: '0.00', INCID_SUBTR: '0.00', APLIC_MVA: 'A', JUST_SUBST: null, CTM: null, APLIC_TRANS: 'G', ORIGEM_CST: '*',
	CREDITAR_ICMS: 'S', CREDITAR_ICMSST: 'S', REGIME_DEST: '*', FILIAL: 0, USAR_REGRA_MESAL: null, APLIC_ATIVIDADE: 'G',
	SOMAR_TOTAL_IPI_BASE_ICMSST: 'N', ALIQUOTA_DIFAL: '0.00', CALCULAR_ALIQUOTA_DIFAL: 'N', SUBTRAI_DESCONTO_BASE_ICMS: 'S',
	BASE_CALCULO_ALIQUOTA_DIFAL: 'UNICA', INVERTER_DESTINATARIO_EMITENTE: 'N', INCIDENCIA_DIFAL: '100.00', SOMA_PIS_BASE_ICMS: 'N',
	SOMA_COFINS_BASE_ICMS: 'N', SOMA_II_BASE_ICMS: 'N', CALCULO_IMPORTACAO_BASE_ICMS: 'N', SOMA_FRETE_BASE_ICMS: 'S',
	DADOS_ADICIONAIS: null, ALIQUOTA_ICMS_MONOFASICO: null, USAR_DESONERACAO: 'N', SOMAR_IPI_BASE_ICMS_PRESUMIDO: 'N',
	BASE_CALCULO_ALIQUOTA_ICMSST: 'UNICA', SOMAR_FCP_BASE_CALCULO_ICMSST: 'N', CALCULO_IMPORTACAO_TOTAL_NF: 'N',
	UF_DESTINO_OK: 1, UF_ORIGEM_OK: 1, LOCAL_OK: 0, TRANSACAO_OK: 0, PRODUTO_OK: 0, CLASSIFICACAO_OK: 0, CEST_OK: 0, GRUPO_OK: 0,
	ATIVIDADE_OK: 0, PAUTA_ITEM: null,
	...campos,
});
const id = (l) => (l ? l.CODIGO : 0);

describe('escolha da regra (filtro)', () => {
	test('"*" é indiferente e o valor diferente exclui', () => {
		const e = entrada();
		expect(id(icms.escolher([regra(1, { UF_EMIT: 'SP' })], e))).toBe(0);
		expect(id(icms.escolher([regra(1, { UF_EMIT: 'PR' })], e))).toBe(1);
		expect(id(icms.escolher([regra(1, { TIPO_TRANS: 'C' })], e))).toBe(0);
		expect(id(icms.escolher([regra(1, { REGIME_EMIT: 'S' })], e))).toBe(0);
		expect(id(icms.escolher([regra(1, { CONTRIB: 'N' })], e))).toBe(0);
		expect(id(icms.escolher([regra(1, { FILIAL: 2 })], e))).toBe(0);
	});
	test('origem da mercadoria pela lista "0;1;"', () => {
		expect(id(icms.escolher([regra(1, { ORIGEM_CST: '1;2;' })], entrada()))).toBe(0);
		expect(id(icms.escolher([regra(1, { ORIGEM_CST: '0;1;' })], entrada()))).toBe(1);
	});
	test('UF do destino pela lista de UFs da regra (marca do SQL)', () => {
		expect(id(icms.escolher([regra(1, { UF_DESTINO_OK: 0 })], entrada()))).toBe(0);
	});
	test('decisão 12: "N" nos campos de aplicação não se aplica', () => {
		for (const c of ['APLIC_LOCAL', 'APLIC_TRANS', 'APLIC_PROD', 'APLIC_ATIVIDADE']) {
			expect(id(icms.escolher([regra(1, { [c]: 'N' })], entrada()))).toBe(0);
		}
	});
	test('específica: só casa com o item marcado pelo SQL (TIPO filtrado)', () => {
		const e = entrada();
		expect(id(icms.escolher([regra(1, { APLIC_TRANS: 'E' })], e))).toBe(0);
		expect(id(icms.escolher([regra(1, { APLIC_TRANS: 'E', TRANSACAO_OK: 1 })], e))).toBe(1);
		expect(id(icms.escolher([regra(1, { APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', GRUPO_OK: 1 })], e))).toBe(0);
		expect(id(icms.escolher([regra(1, { APLIC_PROD: 'E', SUBAPLIC_PROD: 'G', GRUPO_OK: 1 })], e))).toBe(1);
		expect(id(icms.escolher([regra(1, { APLIC_PROD: 'E', SUBAPLIC_PROD: 'N', CEST_OK: 1 })], e))).toBe(1);
		expect(id(icms.escolher([regra(1, { APLIC_ATIVIDADE: 'E' })], e))).toBe(0);
		expect(id(icms.escolher([regra(1, { APLIC_ATIVIDADE: 'E', ATIVIDADE_OK: 1 })], e))).toBe(1);
	});
	test('condicional: grupo/subgrupo/marca/classificação e posição do tipo do produto', () => {
		const e = entrada(ctxVenda(), { ...PRODUTO, tipo: 3 });
		expect(id(icms.escolher([regra(1, { APLIC_PROD: 'C', GRUPO: 7, CLASS_FISCAL: 55 })], e))).toBe(1);
		expect(id(icms.escolher([regra(1, { APLIC_PROD: 'C', GRUPO: 8 })], e))).toBe(0);
		expect(id(icms.escolher([regra(1, { APLIC_PROD: 'C', TIPO_PROD: 'SSSNSSSSSS' })], e))).toBe(0);
		expect(id(icms.escolher([regra(1, { APLIC_PROD: 'C', TIPO_PROD: 'NNNSNNNNNN' })], e))).toBe(1);
	});
	test('condicional: tipo 10 e 11 (mão de obra, máquina) não casam, como o desktop (antes caíam na posição do tipo 9)', () => {
		[10, 11].forEach((tipo) => {
			const e = entrada(ctxVenda(), { ...PRODUTO, tipo });
			expect(e.tipoProduto).toBe(tipo);
			expect(id(icms.escolher([regra(1, { APLIC_PROD: 'C', TIPO_PROD: 'NNNNNNNNNS' })], e))).toBe(0);
			expect(id(icms.escolher([regra(1, { APLIC_PROD: 'C', TIPO_PROD: 'SSSSSSSSSS' })], e))).toBe(0);
		});
	});
	test('inverter destinatário/emitente troca os papéis e não filtra o consumidor final', () => {
		const e = entrada(ctxVenda({ CONSUMIDOR_FINAL: 'S' }));
		const inv = { INVERTER_DESTINATARIO_EMITENTE: 'S', UF_EMIT: 'SP', ATIV_EMIT: 'R', ATIV_DEST: 'I', CONSUM_FINAL: 'N' };
		expect(id(icms.escolher([regra(1, inv)], e))).toBe(1);
		expect(id(icms.escolher([regra(1, { ...inv, UF_ORIGEM_OK: 0 })], e))).toBe(0);
		expect(id(icms.escolher([regra(1, { ...inv, INVERTER_DESTINATARIO_EMITENTE: 'N' })], e))).toBe(0);
	});
	test('consumidor final presencial sem frete usa a UF da origem', () => {
		const ctx = montarCabecalho({ empresa: EMPRESA, parceiro: { ...CLIENTE, CONSUMIDOR_FINAL: 'S' }, tipoParceiro: 'C', transacao: TRANSACAO, presenca: 1, frete: 9 });
		expect(icms.montarEntrada(ctx, { produto: PRODUTO }).ufDestino).toBe('PR');
		expect(icms.montarEntrada(ctxVenda(), { produto: PRODUTO }).ufDestino).toBe('SP');
	});
	test('devolução: só o tipo de transação exato', () => {
		const e = entrada(ctxVenda(), PRODUTO, { devolucao: true });
		e.tipoTransacao = 'D';
		expect(id(icms.escolher([regra(1, { TIPO_TRANS: '*' }), regra(2, { TIPO_TRANS: 'D' })], e))).toBe(2);
		expect(id(icms.escolher([regra(1, { TIPO_TRANS: '*' })], e))).toBe(0);
	});
});

describe('escolha da regra (prioridades)', () => {
	const e = entrada();
	test('transação específica antes da geral, mesmo com produto específico na geral', () => {
		const linhas = [regra(1, { APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', PRODUTO_OK: 1 }), regra(2, { APLIC_TRANS: 'E', TRANSACAO_OK: 1 })];
		expect(id(icms.escolher(linhas, e))).toBe(2);
	});
	test('produto: específica > condicional > geral; sub: produto > classificação > grupo > CEST', () => {
		expect(id(icms.escolher([regra(1), regra(2, { APLIC_PROD: 'C' }), regra(3, { APLIC_PROD: 'E', SUBAPLIC_PROD: 'N', CEST_OK: 1 })], e))).toBe(3);
		expect(id(icms.escolher([regra(1), regra(2, { APLIC_PROD: 'C' })], e))).toBe(2);
		const especificas = [
			regra(4, { APLIC_PROD: 'E', SUBAPLIC_PROD: 'N', CEST_OK: 1 }),
			regra(3, { APLIC_PROD: 'E', SUBAPLIC_PROD: 'G', GRUPO_OK: 1 }),
			regra(2, { APLIC_PROD: 'E', SUBAPLIC_PROD: 'C', CLASSIFICACAO_OK: 1 }),
		];
		expect(id(icms.escolher(especificas, e))).toBe(2);
		expect(id(icms.escolher([...especificas, regra(9, { APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', PRODUTO_OK: 1 })], e))).toBe(9);
	});
	test('localidade e atividade específicas antes das gerais', () => {
		expect(id(icms.escolher([regra(1), regra(2, { APLIC_LOCAL: 'E', LOCAL_OK: 1 })], e))).toBe(2);
		expect(id(icms.escolher([regra(1), regra(2, { APLIC_ATIVIDADE: 'E', ATIVIDADE_OK: 1 })], e))).toBe(2);
	});
	test('valor específico antes do "*" (tipo, UF, origem) e UF_DEST do cabeçalho só ordena', () => {
		expect(id(icms.escolher([regra(1), regra(2, { TIPO_TRANS: 'V' })], e))).toBe(2);
		expect(id(icms.escolher([regra(1), regra(2, { UF_EMIT: 'PR' })], e))).toBe(2);
		expect(id(icms.escolher([regra(1), regra(2, { ORIGEM_CST: '0;' })], e))).toBe(2);
		expect(id(icms.escolher([regra(1, { UF_DEST: '' }), regra(2, { UF_DEST: 'MG' })], e))).toBe(2);
	});
	test('grupo e filial específicos; empate total fica com o menor código', () => {
		expect(id(icms.escolher([regra(1, { APLIC_PROD: 'C' }), regra(2, { APLIC_PROD: 'C', GRUPO: 7 })], e))).toBe(2);
		expect(id(icms.escolher([regra(1), regra(2, { FILIAL: 1 })], e))).toBe(2);
		expect(id(icms.escolher([regra(5), regra(3)], e))).toBe(3);
	});
});

describe('resultado e padrões', () => {
	beforeEach(() => { banco.consultar.mockReset(); banco.primeira.mockReset(); });

	test('sem regra: padrões do desktop com o recolhimento zerado', async () => {
		banco.consultar.mockResolvedValue([]);
		const r = await icms.buscar(ctxVenda(), { produto: PRODUTO });
		expect(r).toMatchObject({
			regraId: 0, cst: '', origem: '0', aliquota: 0, recolhimento: 0, incidencia: 0, creditoIcms: 'S', creditoIcmsSt: 'S',
			aplicacaoMva: 'A', pautaSt: 0, calcularDifal: false, incidenciaDifal: 100, baseDifal: 'UNICA', baseCalculoSt: 'UNICA',
			somarFcpBaseSt: false, somarFreteBaseIcms: true, usarDesoneracao: false,
		});
	});

	test('com regra: CST = origem + tratamento, pauta do item, DIFAL e opções', async () => {
		banco.consultar.mockResolvedValue([regra(7, {
			TRAT_TRIBUT: '10', ALIQ_ICMS: '18.00', REC_ICMS: '1.50', ALIQ_SUBST: '18.00', MARG_SUBST: '40.00', APLIC_PROD: 'E',
			SUBAPLIC_PROD: 'P', PRODUTO_OK: 1, PAUTA_ITEM: '3.2500000', CALCULAR_ALIQUOTA_DIFAL: 'S', ALIQUOTA_DIFAL: '18.00',
			BASE_CALCULO_ALIQUOTA_DIFAL: 'DUPLA', INCIDENCIA_DIFAL: null, BASE_CALCULO_ALIQUOTA_ICMSST: 'DUPLA_2', CREDITAR_ICMS: '',
			JUST_ICMS: 'PPB »A0[08] fim', USAR_DESONERACAO: 'S', CTM: 'm',
		})]);
		const r = await icms.buscar(ctxVenda(), { produto: { ...PRODUTO, origem: '2' } });
		expect(r).toMatchObject({
			regraId: 7, cst: '210', aliquota: 18, recolhimento: 1.5, aliquotaSt: 18, margemSt: 40, pautaSt: 3.25, calcularDifal: true,
			aliquotaDifal: 18, baseDifal: 'DUPLA', incidenciaDifal: 100, baseCalculoSt: 'DUPLA_2', creditoIcms: 'S',
			justificativa: 'PPB 12345    fim', usarDesoneracao: true, ctm: 'M', aliquotaSimplesMensal: false,
		});
		const [sql, rep] = banco.consultar.mock.calls[0];
		expect(sql).toContain("i.TIPO = 'P' AND i.COD_ITEM = :produto");
		expect(sql).toContain("i.TIPO = 'T' AND i.COD_ITEM = :codigoTransacao AND i.FILIAL IN (0, :empresa)");
		expect(sql).toContain("ri.TIPO_TRANS IN ('*', :tipoTransacao)");
		expect(rep).toMatchObject({ codigoTransacao: 18, empresa: 1, produto: 100, cest: 100100, ufDestino: 'SP', cliente: 10, tipoTransacao: 'V' });
	});

	test('pauta só na regra específica por produto com ST', async () => {
		banco.consultar.mockResolvedValue([regra(7, { ALIQ_SUBST: '0.00', APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', PRODUTO_OK: 1, PAUTA_ITEM: '3' })]);
		expect((await icms.buscar(ctxVenda(), { produto: PRODUTO })).pautaSt).toBe(0);
	});

	test('monofásico só no tratamento 61, com qualquer origem', async () => {
		banco.consultar.mockResolvedValue([regra(8, { TRAT_TRIBUT: '61', ALIQUOTA_ICMS_MONOFASICO: '1.4700' })]);
		const r = await icms.buscar(ctxVenda(), { produto: { ...PRODUTO, origem: '1' } });
		expect(r.cst).toBe('161');
		expect(r.monofasico).toEqual({ aplica: true, aliquota: 1.47 });
		banco.consultar.mockResolvedValue([regra(8, { TRAT_TRIBUT: '00', ALIQUOTA_ICMS_MONOFASICO: '1.4700' })]);
		expect((await icms.buscar(ctxVenda(), { produto: PRODUTO })).monofasico).toEqual({ aplica: false, aliquota: 0 });
	});

	test('Simples mensal: regra com REGIME_EMIT S e USAR_REGRA_MESAL 1 usa a alíquota do mês', async () => {
		banco.consultar.mockResolvedValue([regra(9, { REGIME_EMIT: 'S', USAR_REGRA_MESAL: 1, ALIQ_ICMS: '0.00' })]);
		banco.primeira.mockResolvedValue({ ALIQUOTA: '2.56' });
		const ctx = montarCabecalho({ empresa: { ...EMPRESA, REGIME_TRIBUT: 'S' }, parceiro: CLIENTE, tipoParceiro: 'C', transacao: TRANSACAO });
		const r = await icms.buscar(ctx, { produto: PRODUTO }, { data: '2026-03-15' });
		expect(r).toMatchObject({ aliquota: 2.56, aliquotaSimplesMensal: true });
		expect(banco.primeira.mock.calls[0][1]).toEqual({ filial: 1, anoMes: 202603 });
		expect(banco.primeira.mock.calls[0][0]).toContain('<= :anoMes');
	});

	test('aliquotaSimples sem registro = 0', async () => {
		banco.primeira.mockResolvedValue(null);
		expect(await icms.aliquotaSimples(1, new Date(2026, 10, 10))).toBe(0);
		expect(banco.primeira.mock.calls[0][1]).toEqual({ filial: 1, anoMes: 202611 });
	});

	test('devolução: tipo exato no SQL e desoneração desligada', async () => {
		banco.consultar.mockResolvedValue([regra(3, { TIPO_TRANS: 'D', REGIME_EMIT: 'S', USAR_DESONERACAO: 'S' })]);
		const ctx = montarCabecalho({ empresa: EMPRESA, parceiro: { CODIGO: 20, ESTADO: 'PR', REGIME_TRIBUT: 'S', CONTRIB: 'S', FIS_JUR: 'J', PARA_CONSUMO: 'N' }, tipoParceiro: 'F', transacao: { ...TRANSACAO, TIPO: 'D' } });
		expect(icms.usaRegraDevolucao(ctx)).toBe(true);
		const r = await icms.buscarDevolucao(ctx, { produto: PRODUTO });
		expect(r).toMatchObject({ regraId: 3, usarDesoneracao: false });
		expect(banco.consultar.mock.calls[0][0]).toContain('ri.TIPO_TRANS = :tipoTransacao');
	});

	test('troca do PPB sem largura remove 8 caracteres', () => {
		expect(icms.trocarPpb('A »A0xxxxx B', '999')).toBe('A 999 B');
		expect(icms.trocarPpb(null, '1')).toBe('');
	});
});
