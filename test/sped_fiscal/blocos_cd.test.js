/*
 * Testes dos blocos C e D do SPED Fiscal (parte 2b: services/sped_fiscal/espelho.js, blocoC.js, blocoD.js e motor.js),
 * sem banco (o espelho é montado em memória; as consultas do bloco 0 e do espelho respondem por mock):
 *   - C100 (entrada com crédito, IND_FRT, DT_E_S, VL_DOC = soma do C190), C170 e C190 (VL_OPR, VL_RED_BC);
 *   - regras de crédito (sped_fiscal_creditos em memória): ICMS sem crédito sem base/alíquota, ST e IPI sem crédito em
 *     outras despesas ou no valor do item, IPI só com a apuração do IPI;
 *   - saídas (CST sem ICMS, ST só x10/x30/x70, NF-e própria sem C170, C101), NFC-e, canceladas, denegadas, complemento
 *     e avulsa; CSOSN convertido; unidade do documento com o 0220;
 *   - C110/C113, C120, C176, C195/C197 (IND_BENEFICIO no 021), C500/C590/C591;
 *   - D100/D190 (nota de transporte com a regra de crédito, CT-e emitido com o CST real) e D500/D590;
 *   - 2027: VL_DOC com IBS/CBS e VL_OPR sem; motor completo sem erros no escritor; leitura do espelho só com SELECT.
 * Rodar: npx jest test/sped_fiscal/blocos_cd
 */
process.env.MULTI_EMPRESA = 'N';

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo',
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));

const principal = require('../../databases/sq_principal');
const { Referencias } = require('../../services/sped_fiscal/referencias');
const blocoC = require('../../services/sped_fiscal/blocoC');
const blocoD = require('../../services/sped_fiscal/blocoD');
const espelho = require('../../services/sped_fiscal/espelho');
const motor = require('../../services/sped_fiscal/motor');
const leiaute = require('../../services/sped_fiscal/leiaute');

const CHAVE_T = '41260911222333000181550020000012341000012345'; // série 002 na chave
const CHAVE_P = '41260999888777000166550010000005551000005550';

function nota(x = {}) {
	return {
		CODIGO: 1, FILIAL: 1, ID_SERIE: 4, NUMERO_NF: 1234, CHAVE_NFE: CHAVE_T, SITUACAO_NFE: 'A', CANCELADA: 'N', TRANSACAO: 5, CLI_FOR: 'F', CODIGO_CLI_FOR: 8,
		ESTADO_CLI_FOR: 'SP', CFOP: '1.102', FORMA_PAGAMENTO: 2, PRAZO_MEDIO: 30, TOTAL_NF: 0, FRETE: 'F', DATA_EMISSAO: '2026-08-30', DATA_SAIDA_ENTRADA: '2026-09-02',
		TRAT_TRIBUT: '000', MODELO: '55', ORIGEM: 'T', SERIE_CADASTRO: '1', ENT_SAI: 'E', TIPO_TRANS: 'C', itens: [], servicos: [], dis: [], referenciadas: [], ...x,
	};
}
function item(x = {}) {
	return {
		ID_MVTO: 100, CHAVE_MVTO: 1, ITEM: 1, PRODUTO: 10, UNIDADE_XML: 'UN', ITEM_UNID: 2, FATOR_QTDE: 1, QUANTIDADE: 10, VALOR_UNITARIO: 10, VALOR_DESCONTO: 0,
		TOTAL: 100, CFOP: '1.102', CST: '000', CST_IPI: '', ALIQ_ICMS: 12, ALIQ_SUBST: 0, ALIQ_VAL_IPI: 0, CST_PIS: '50', ALIQ_PIS: 1.65, CST_COFINS: '50',
		ALIQ_COFINS: 7.6, OUTRAS_DESP: 0, FRETE: 0, SEGURO: 0, CREDITAR_ICMS: 'S', CREDITAR_ICMSST: 'S', CREDITAR_IPI: 'S',
		CREDITAR_ICMSST_OUTRAS_DESPESAS: 'N', CREDITAR_IPI_OUTRAS_DESPESAS: 'N', SIGLA: 'UN', FATOR_CADASTRO: 1,
		BASE_ICMS: 100, VALOR_ICMS: 12, BASE_SUBST: 0, VALOR_SUBST: 0, BASE_SUBTR: 0, BASE_IPI: 0, VALOR_IPI: 0, BASE_PIS: 100, VALOR_PIS: 1.65,
		BASE_COFINS: 100, VALOR_COFINS: 7.6, VALOR_FCP: 0, VALOR_FCPST: 0, VL_ICMS_UF_DEST: 0, VL_ICMS_UF_REM: 0, VL_FCP_UF_DEST: 0, IBS_CBS: 0, ...x,
	};
}
const dadosCom = (notas, extra = {}) => ({ empresa: { ESTADO: 'PR', REGIME_TRIBUT: 'N', LUCRO: 'R', SPED_SOMAR_ICMSST_AOPRODUTO: 'N', SPED_TRANSPORTADORA: 'N' }, notas, ctes: [], creditos: new Map(), beneficios: new Map(), recuperacao: [], ...extra });
const CTX = { filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', codVer: '020', opcoes: {} };
const regs = (r, reg) => r.registros.filter((x) => x.REG === reg);
const montarC = (notas, opcoes = {}, extra = {}, ctx = CTX) => {
	const ref = new Referencias();
	const r = blocoC.montar({ ...ctx, opcoes }, dadosCom(notas, extra), ref);
	return { ...r, ref };
};

describe('C100, C170 e C190', () => {
	test('entrada de terceiros com crédito: valores, IND_FRT, DT_E_S e VL_DOC = soma dos VL_OPR', () => {
		const n1 = nota({ FRETE: 'R', TOTAL_NF: 230, itens: [
			item({ FRETE: 10 }),
			item({ ITEM: 2, PRODUTO: 11, TOTAL: 120, VALOR_DESCONTO: 20, BASE_ICMS: 100, VALOR_ICMS: 12, ALIQ_ICMS: 12, SIGLA: 'KG' }),
		] });
		const r = montarC([n1]);
		const [c100] = regs(r, 'C100');
		expect(c100).toMatchObject({ IND_OPER: '0', IND_EMIT: '1', COD_PART: 'F8', COD_SIT: '00', SER: '002', CHV_NFE: CHAVE_T, DT_E_S: '2026-09-02', IND_FRT: '3', IND_PGTO: '1' });
		expect(c100.VL_DOC).toBe(210);
		expect(c100).toMatchObject({ VL_MERC: 220, VL_DESC: 20, VL_FRT: 10, VL_BC_ICMS: 200, VL_ICMS: 24, VL_PIS: 3.3, VL_COFINS: 15.2 });
		const c190 = regs(r, 'C190');
		expect(c190).toHaveLength(1);
		expect(c190[0]).toMatchObject({ CST_ICMS: '000', CFOP: '1102', ALIQ_ICMS: 12, VL_OPR: 210, VL_BC_ICMS: 200, VL_ICMS: 24, VL_RED_BC: 0 });
		const c170 = regs(r, 'C170');
		expect(c170.map((x) => x.COD_ITEM)).toEqual(['P10', 'P11']);
		expect(c170[1]).toMatchObject({ QTD: 10, UNID: 'KG', VL_ITEM: 120, VL_DESC: 20, COD_NAT: '5', CST_PIS: '50', CST_IPI: '', VL_IPI: '' });
		expect([...r.ref.participantes.keys()]).toEqual(['F8']);
		expect([...r.ref.naturezas]).toEqual([5]);
		expect(blocoC.indPgto({ FORMA_PAGAMENTO: 1 })).toBe('0');
		expect(blocoC.indPgto({ FORMA_PAGAMENTO: 0 })).toBe('2');
		expect(blocoC.indPgto({ FORMA_PAGAMENTO: 3, PRAZO_MEDIO: 0 })).toBe('0');
	});

	test('VL_RED_BC só com CST x20/x70: parte da base fora da redução', () => {
		const r = montarC([nota({ itens: [item({ CST: '020', BASE_ICMS: 60, VALOR_ICMS: 7.2 }), item({ ITEM: 2, CST: '000' })] })]);
		const c190 = regs(r, 'C190');
		expect(c190.find((g) => g.CST_ICMS === '020')).toMatchObject({ VL_OPR: 100, VL_BC_ICMS: 60, VL_RED_BC: 40 });
		expect(c190.find((g) => g.CST_ICMS === '000').VL_RED_BC).toBe(0);
	});

	test('C170 na unidade do documento: quantidade dividida pelo fator e unidade citada para o 0220', () => {
		const r = montarC([nota({ itens: [item({ SIGLA: 'CX', FATOR_QTDE: 12, QUANTIDADE: 24, UNIDADE_XML: 'CAIXA' })] })]);
		expect(regs(r, 'C170')[0]).toMatchObject({ QTD: 2, UNID: 'CX' });
		expect([...r.ref.itens.get('P10')]).toEqual(['CX']);
		const semCadastro = montarC([nota({ itens: [item({ SIGLA: null, UNIDADE_XML: 'pc', QUANTIDADE: 3 })] })]);
		expect(regs(semCadastro, 'C170')[0]).toMatchObject({ QTD: 3, UNID: 'PC' });
		expect(semCadastro.avisos.some((a) => /unidade do item não encontrada/.test(a.mensagem))).toBe(true);
	});

	test('CST: CSOSN convertido, 2 algarismos completados, vazio vira 090 com aviso', () => {
		expect(blocoC.normalizarCst('0101')).toEqual({ cst: '090', csosn: true });
		expect(blocoC.normalizarCst('0500')).toEqual({ cst: '060', csosn: true });
		expect(blocoC.normalizarCst('1102')).toEqual({ cst: '190', csosn: true });
		expect(blocoC.normalizarCst('90').cst).toBe('090');
		expect(blocoC.normalizarCst('041').cst).toBe('041');
		const r = montarC([nota({ itens: [item({ CST: '' })] })]);
		expect(regs(r, 'C190')[0].CST_ICMS).toBe('090');
		expect(r.avisos.some((a) => /sem CST/.test(a.mensagem))).toBe(true);
	});
});

describe('regras de crédito nas entradas', () => {
	test('regra N/N/N com ST e IPI para outras despesas: sem base, alíquota e imposto; VL_OPR mantido', () => {
		const creditos = new Map([['5|4|1102', { CREDITAR_ICMS: 'N', CREDITAR_ICMSST: 'N', CREDITAR_IPI: 'N', CREDITAR_ICMSST_OUTRAS_DESPESAS: 'S', CREDITAR_IPI_OUTRAS_DESPESAS: 'S' }]]);
		const n1 = nota({ itens: [item({ BASE_SUBST: 150, VALOR_SUBST: 9, ALIQ_SUBST: 18, BASE_IPI: 100, VALOR_IPI: 5, ALIQ_VAL_IPI: 5 })] });
		const r = montarC([n1], { apuracaoIpi: true }, { creditos });
		const c170 = regs(r, 'C170')[0];
		expect(c170).toMatchObject({ VL_ITEM: 100, VL_BC_ICMS: 0, ALIQ_ICMS: 0, VL_ICMS: 0, VL_ICMS_ST: 0, VL_IPI: 0 });
		expect(regs(r, 'C100')[0]).toMatchObject({ VL_OUT_DA: 14, VL_ICMS: 0, VL_ICMS_ST: 0, VL_IPI: 0, VL_DOC: 114 });
		expect(regs(r, 'C190')[0]).toMatchObject({ ALIQ_ICMS: 0, VL_OPR: 114, VL_BC_ICMS: 0 });
	});

	test('ST sem crédito e sem regra de outras despesas entra no valor do item (Guia, informação adicional 3)', () => {
		const r = montarC([nota({ itens: [item({ CREDITAR_ICMSST: 'N', BASE_SUBST: 150, VALOR_SUBST: 9, ALIQ_SUBST: 18 })] })]);
		expect(regs(r, 'C170')[0]).toMatchObject({ VL_ITEM: 109, VL_ICMS_ST: 0 });
		expect(regs(r, 'C100')[0]).toMatchObject({ VL_MERC: 109, VL_ICMS_ST: 0, VL_DOC: 109 });
	});

	test('IPI só creditado com a apuração do IPI; ST creditada fica no C170/C190', () => {
		const it = item({ BASE_IPI: 100, VALOR_IPI: 5, ALIQ_VAL_IPI: 5, CST_IPI: '0', BASE_SUBST: 150, VALOR_SUBST: 9, ALIQ_SUBST: 18 });
		const sem = montarC([nota({ itens: [it] })]);
		expect(regs(sem, 'C170')[0]).toMatchObject({ VL_ITEM: 105, VL_IPI: '', CST_IPI: '', VL_ICMS_ST: 9 });
		const com = montarC([nota({ itens: [it] })], { apuracaoIpi: true });
		expect(regs(com, 'C170')[0]).toMatchObject({ VL_ITEM: 100, VL_IPI: 5, CST_IPI: '49', IND_APUR: '0' });
		expect(regs(com, 'C190')[0]).toMatchObject({ VL_IPI: 5, VL_ICMS_ST: 9, VL_OPR: 114 });
	});

	test('regime de ST: 1.403 sem ICMS; ICMS-ST somado ao produto (parâmetro da empresa, lucro real)', () => {
		const r = montarC([nota({ itens: [item({ CFOP: '1.403', BASE_SUBST: 150, VALOR_SUBST: 9 })] })], { regimeST: true }, {
			empresa: { REGIME_TRIBUT: 'N', LUCRO: 'R', SPED_SOMAR_ICMSST_AOPRODUTO: 'S' },
		});
		expect(regs(r, 'C170')[0]).toMatchObject({ VL_ICMS: 0, VL_BC_ICMS: 0, VL_ITEM: 109, VL_ICMS_ST: 0 });
	});
});

describe('saídas, NFC-e e situações', () => {
	test('saída própria: sem C170, CST 060 sem ICMS, ST só em x10, C101 para consumidor final de outra UF', () => {
		const n1 = nota({ ENT_SAI: 'S', ORIGEM: 'P', CLI_FOR: 'C', CODIGO_CLI_FOR: 1, CHAVE_NFE: CHAVE_P, CONSUMIDOR_FINAL: 'S', CONTRIB: 'N', CFOP: '6.108', FRETE: 'C',
			itens: [
				item({ CFOP: '6.108', CST: '060', VL_ICMS_UF_DEST: 3, VL_FCP_UF_DEST: 1, BASE_SUBST: 10, VALOR_SUBST: 2 }),
				item({ ITEM: 2, CFOP: '6.108', CST: '010', BASE_SUBST: 150, VALOR_SUBST: 9, ALIQ_SUBST: 18 }),
			] });
		const r = montarC([n1]);
		expect(regs(r, 'C170')).toHaveLength(0);
		expect(regs(r, 'C100')[0]).toMatchObject({ IND_OPER: '1', IND_EMIT: '0', COD_PART: 'C1', SER: '1', IND_FRT: '0' });
		expect(regs(r, 'C101')[0]).toEqual({ REG: 'C101', VL_FCP_UF_DEST: 1, VL_ICMS_UF_DEST: 3, VL_ICMS_UF_REM: 0 });
		const c190 = regs(r, 'C190');
		expect(c190.find((g) => g.CST_ICMS === '060')).toMatchObject({ VL_BC_ICMS: 0, VL_ICMS: 0, ALIQ_ICMS: 0, VL_ICMS_ST: 0, VL_OPR: 102 });
		expect(c190.find((g) => g.CST_ICMS === '010')).toMatchObject({ VL_ICMS: 12, VL_ICMS_ST: 9 });
		expect(r.ref.itens.size).toBe(0);
		// C101 desligado ou contribuinte: não sai
		expect(regs(montarC([{ ...n1, itens: n1.itens.map((i) => ({ ...i })) }], { gerarC101: false }), 'C101')).toHaveLength(0);
		expect(regs(montarC([{ ...n1, CONTRIB: 'S', itens: n1.itens.map((i) => ({ ...i })) }]), 'C101')).toHaveLength(0);
	});

	test('NFC-e: sem participante, ST, IPI, PIS e COFINS', () => {
		const r = montarC([nota({ MODELO: '65', ENT_SAI: 'S', ORIGEM: 'P', CLI_FOR: 'C', CODIGO_CLI_FOR: 1, CHAVE_NFE: CHAVE_P, CFOP: '5.102', itens: [item({ CFOP: '5.102' })] })]);
		expect(regs(r, 'C100')[0]).toMatchObject({ COD_MOD: '65', COD_PART: '', VL_ICMS_ST: '', VL_IPI: '', VL_PIS: '', VL_COFINS: '' });
		expect(r.ref.participantes.size).toBe(0);
	});

	test('cancelada própria só com a identificação; cancelada de terceiros e denegada ficam fora', () => {
		const prop = nota({ CODIGO: 2, ENT_SAI: 'S', ORIGEM: 'P', CLI_FOR: 'C', CODIGO_CLI_FOR: 1, SITUACAO_NFE: 'C', CHAVE_NFE: CHAVE_P, CFOP: '5.102', itens: [item({ CFOP: '5.102' })] });
		const terc = nota({ CODIGO: 3, CANCELADA: 'S' });
		const den = nota({ CODIGO: 4, ENT_SAI: 'S', ORIGEM: 'P', SITUACAO_NFE: 'D', CHAVE_NFE: CHAVE_P, CFOP: '5.102' });
		const r = montarC([prop, terc, den]);
		expect(r.registros).toHaveLength(1);
		const c = r.registros[0];
		expect(c).toMatchObject({ REG: 'C100', COD_SIT: '02', IND_OPER: '1', IND_EMIT: '0', COD_MOD: '55', SER: '1', NUM_DOC: 1234, CHV_NFE: CHAVE_P, _dispensar: true });
		expect(c.VL_DOC).toBeUndefined();
		expect(r.ref.participantes.size).toBe(0);
		expect(r.resumo.excluidas).toMatchObject({ 'cancelada de terceiros': 1 });
		expect(Object.keys(r.resumo.excluidas).some((m) => /denegada/.test(m))).toBe(true);
		// período anterior a 2023 com a opção: código 04
		const antigo = montarC([nota({ ...den })], { denegadas: true }, {}, { ...CTX, dtIni: '2022-05-01', dtFin: '2022-05-31' });
		expect(regs(antigo, 'C100')[0]).toMatchObject({ COD_SIT: '04' });
	});

	test('complemento (transação L) com código 06; avulsa pela série da chave com 08 e sem C170', () => {
		const comp = montarC([nota({ TIPO_TRANS: 'L', itens: [], TOTAL_NF: 50, BASE_ICMS: 0, VALOR_ICMS: 50, TRAT_TRIBUT: '90' })]);
		expect(regs(comp, 'C100')[0].COD_SIT).toBe('06');
		expect(regs(comp, 'C190')[0]).toMatchObject({ CST_ICMS: '090', CFOP: '1102', VL_OPR: 50, VL_ICMS: 50 });
		const chave890 = '41260911222333000181558900000012341000012345';
		const av = montarC([nota({ CHAVE_NFE: chave890, itens: [item()] })]);
		expect(regs(av, 'C100')[0]).toMatchObject({ COD_SIT: '08', SER: '890' });
		expect(regs(av, 'C170')).toHaveLength(0);
	});
});

describe('C110/C113, C120, C176, C195/C197', () => {
	test('C110/C113 das notas referenciadas, com o participante no 0150 e o texto no 0450', () => {
		const n1 = nota({ itens: [item()], referenciadas: [{ REFERENCIADOR: 1, REFERENCIADO: 9, CHAVE_NFE: CHAVE_P, DATA_EMISSAO: '2026-08-01', NUMERO_NF: 555, CLI_FOR: 'C', CODIGO_CLI_FOR: 2, ENT_SAI: 'S', ORIGEM: 'P', MODELO: '55', SERIE_CADASTRO: '1' }] });
		expect(regs(montarC([nota({ ...n1 })]), 'C113')).toHaveLength(0);
		const r = montarC([n1], { documentosReferenciados: true });
		expect(regs(r, 'C110')[0]).toMatchObject({ COD_INF: 'DOCREF' });
		expect(regs(r, 'C113')[0]).toMatchObject({ IND_OPER: '1', IND_EMIT: '0', COD_PART: 'C2', COD_MOD: '55', SER: '1', NUM_DOC: 555, DT_DOC: '2026-08-01', CHV_DOCE: CHAVE_P });
		expect(r.ref.participantes.has('C2')).toBe(true);
		expect(r.ref.infComplementares.has('DOCREF')).toBe(true);
	});

	test('C120 por documento de importação, com PIS/COFINS dos itens dele', () => {
		const n1 = nota({ CFOP: '3.102', ORIGEM: 'P', FRETE: 'S', itens: [item({ CFOP: '3.102', CODIGO_DRAWBACK: '' }), item({ ITEM: 2, CFOP: '3.102', CODIGO_DRAWBACK: '20260001' })],
			dis: [{ FATUR: 1, ITEM: 1, DOCUMENTO: '2601234567' }, { FATUR: 1, ITEM: 2, DOCUMENTO: '26BR0000123' }] });
		const r = montarC([n1], { gerarC120: true });
		const c120 = regs(r, 'C120');
		expect(c120).toEqual([
			{ REG: 'C120', COD_DOC_IMP: '0', NUM_DOC_IMP: '2601234567', PIS_IMP: 1.65, COFINS_IMP: 7.6, NUM_ACDRAW: '' },
			{ REG: 'C120', COD_DOC_IMP: '2', NUM_DOC_IMP: '26BR0000123', PIS_IMP: 1.65, COFINS_IMP: 7.6, NUM_ACDRAW: '20260001' },
		]);
		expect(regs(r, 'C170')).toHaveLength(0); // importação própria: sem itens, como o desktop
	});

	test('C176 da recuperação: C170 só do item, motivo preenchido e participante da última entrada no 0150', () => {
		const n1 = nota({ CODIGO: 7, ENT_SAI: 'S', ORIGEM: 'P', CLI_FOR: 'C', CODIGO_CLI_FOR: 1, CHAVE_NFE: CHAVE_P, CFOP: '6.102', itens: [item({ CFOP: '6.102', CST: '060' }), item({ ITEM: 2, CFOP: '6.102', CST: '060' })] });
		const recuperacao = [{ CHAVE_MVTO_SAI: 7, ITEM_SAI: 2, CHAVE_MVTO_ENT: 50, ITEM_ENT: 3, QTDE_ULT_E: 20, VL_UNIT_LIMITE_BC_ICMS_ULT_E: 0, VL_UNIT_ICMS_ULT_E: 1.2,
			ALIQ_ST_ULT_E: 18, VL_UNIT_RES: 0.5, VL_UNIT_BC_ST: 15, DATA_EMISSAO_ULT_E: '2026-07-10', NUM_ULT_E: 900, CHAVE_ULT_E: CHAVE_T, CLI_FOR_ULT_E: 'F',
			COD_CLI_FOR_ULT_E: 9, MODELO_ULT_E: '55', SERIE_ULT_E: '1', VL_UNIT_ULT_E: 10, ALIQ_ICMS_ULT_E: 12, QTD_ITEM_ULT_E: 20, BASE_ICMS_ULT_E: 200 }];
		const r = montarC([n1], {}, { recuperacao });
		expect(regs(r, 'C170').map((x) => x.NUM_ITEM)).toEqual([2]);
		const c176 = regs(r, 'C176')[0];
		expect(c176).toMatchObject({ COD_MOD_ULT_E: '55', NUM_DOC_ULT_E: 900, SER_ULT_E: '002', COD_PART_ULT_E: 'F9', CHAVE_NFE_ULT_E: CHAVE_T, NUM_ITEM_ULT_E: 3,
			VL_UNIT_BC_ICMS_ULT_E: 10, COD_RESP_RET: '1', COD_MOT_RES: '1', CHAVE_NFE_RET: '' });
		expect(r.ref.participantes.has('F9')).toBe(true);
		expect(regs(montarC([nota({ ...n1, itens: n1.itens.map((i) => ({ ...i })) })], { gerarC176: false }, { recuperacao }), 'C176')).toHaveLength(0);
	});

	test('C195/C197 do crédito presumido; IND_BENEFICIO só no leiaute 021 (sem cadastro: 0)', () => {
		const it = item({ CODIGO_CREDITO_PRESUMIDO: 'PR10000001', PERCENTUAL_CREDITO_PRESUMIDO: 3, VALOR_CREDITO_PRESUMIDO: 3 });
		const invalido = item({ ITEM: 2, CODIGO_CREDITO_PRESUMIDO: 'PR810001', VALOR_CREDITO_PRESUMIDO: 1 });
		const r = montarC([nota({ itens: [it, invalido] })], { creditoPresumido: true });
		expect(regs(r, 'C195')).toEqual([{ REG: 'C195', COD_OBS: 'CREDPR', TXT_COMPL: '' }]);
		expect(regs(r, 'C197')).toHaveLength(1);
		expect(regs(r, 'C197')[0]).toMatchObject({ COD_AJ: 'PR10000001', COD_ITEM: 'P10', VL_ICMS: 3, ALIQ_ICMS: 3 });
		expect(regs(r, 'C197')[0].IND_BENEFICIO).toBeUndefined();
		expect(r.avisos.some((a) => a.reg === 'C197')).toBe(true);
		expect(r.ref.observacoes.has('CREDPR')).toBe(true);
		const ctx27 = { ...CTX, dtIni: '2027-01-01', dtFin: '2027-01-31', codVer: '021' };
		const r27 = montarC([nota({ DATA_SAIDA_ENTRADA: '2027-01-05', itens: [{ ...it }] })], { creditoPresumido: true }, { beneficios: new Map([['PR10000001', '1']]) }, ctx27);
		expect(regs(r27, 'C197')[0].IND_BENEFICIO).toBe('1');
		const r27b = montarC([nota({ DATA_SAIDA_ENTRADA: '2027-01-05', itens: [{ ...it }] })], { creditoPresumido: true }, {}, ctx27);
		expect(regs(r27b, 'C197')[0].IND_BENEFICIO).toBe('0');
	});
});

describe('FCP no C100, C170, C190 e C191', () => {
	const RJ = { empresa: { ESTADO: 'RJ', REGIME_TRIBUT: 'N', LUCRO: 'R' } };
	const venda = (x = {}, it = {}) => nota({ ORIGEM: 'P', ENT_SAI: 'S', CLI_FOR: 'C', ESTADO_CLI_FOR: 'RJ', CFOP: '5.102', CONSUMIDOR_FINAL: 'S', CONTRIB: 'N', ...x,
		itens: [item({ CFOP: '5.102', ALIQ_ICMS: 20, VALOR_ICMS: 20, VALOR_FCP: 2, ...it })] });

	test('entrada com crédito: FCP e FCP-ST somados em todos os níveis; o C191 vem logo depois do C190', () => {
		const r = montarC([nota({ itens: [item({ CST: '010', VALOR_FCP: 2, BASE_SUBST: 150, ALIQ_SUBST: 18, VALOR_SUBST: 9, VALOR_FCPST: 1 }), item({ ITEM: 2 })] })]);
		expect(regs(r, 'C100')[0]).toMatchObject({ VL_ICMS: 26, VL_ICMS_ST: 10, VL_DOC: 210 });
		expect(regs(r, 'C170')[0]).toMatchObject({ VL_ICMS: 14, ALIQ_ICMS: 12, VL_ICMS_ST: 10 });
		expect(regs(r, 'C190').map((x) => [x.CST_ICMS, x.VL_ICMS, x.VL_ICMS_ST])).toEqual([['000', 12, 0], ['010', 14, 10]]);
		expect(r.registros.map((x) => x.REG).slice(-3)).toEqual(['C190', 'C190', 'C191']);
		expect(regs(r, 'C191')).toEqual([{ REG: 'C191', VL_FCP_OP: 2, VL_FCP_ST: 1, VL_FCP_RET: '' }]);
	});

	test('entrada sem crédito: FCP zerado junto com o ICMS, sem C191', () => {
		const r = montarC([nota({ itens: [item({ VALOR_FCP: 2, CREDITAR_ICMS: 'N' })] })]);
		expect(regs(r, 'C190')[0]).toMatchObject({ VL_ICMS: 0, ALIQ_ICMS: 0 });
		expect(regs(r, 'C191')).toHaveLength(0);
		const regime = montarC([nota({ itens: [item({ CFOP: '1.403', VALOR_FCP: 2 })] })], { regimeST: true });
		expect(regs(regime, 'C190')[0].VL_ICMS).toBe(0);
	});

	test('nota própria: interna soma; destino (EC 87/15), SC, CSOSN e item com ST ficam fora', () => {
		const icms = (n1, extra = RJ) => { const r = montarC([n1], {}, extra); return { icms: regs(r, 'C190')[0].VL_ICMS, c191: regs(r, 'C191').length, r }; };
		expect(icms(venda())).toMatchObject({ icms: 22, c191: 1 });
		expect(icms(venda({ MODELO: '65' }))).toMatchObject({ icms: 22, c191: 1 });
		expect(icms(venda({ CFOP: '6.108', ESTADO_CLI_FOR: 'MG' }, { CFOP: '6.108' }))).toMatchObject({ icms: 20, c191: 0 });
		expect(icms(venda({ CFOP: '6.102', CONTRIB: 'S' }, { CFOP: '6.102' }))).toMatchObject({ icms: 22, c191: 1 });
		expect(icms(venda(), { empresa: { ESTADO: 'SC' } })).toMatchObject({ icms: 20, c191: 0 });
		expect(icms(venda({}, { CST: '0102', VALOR_ICMS: 0, BASE_ICMS: 0 }))).toMatchObject({ icms: 0, c191: 0 });
		const comSt = icms(venda({ CFOP: '6.401', CONTRIB: 'S' }, { CFOP: '6.401', CST: '010', BASE_SUBST: 150, VALOR_SUBST: 9 }));
		expect(comSt).toMatchObject({ icms: 20, c191: 0 });
		expect(comSt.r.avisos.some((a) => /FCP de R\$ 2,00 num item com ST/.test(a.mensagem))).toBe(true);
	});

	test('saída: CST sem ICMS ou sem ST não leva FCP', () => {
		const isenta = montarC([venda({}, { CST: '040' })], {}, RJ);
		expect(regs(isenta, 'C190')[0]).toMatchObject({ VL_ICMS: 0, VL_ICMS_ST: 0 });
		const semSt = montarC([venda({}, { VALOR_FCP: 0, VALOR_FCPST: 3 })], {}, RJ);
		expect(regs(semSt, 'C190')[0].VL_ICMS_ST).toBe(0);
		expect(regs(semSt, 'C191')).toHaveLength(0);
	});

	test('nota sem itens usa o FCP do cabeçalho; modelo 01 não tem C191', () => {
		const cab = { TOTAL_NF: 100, BASE_ICMS: 100, VALOR_ICMS: 12, VALOR_FCP: 2 };
		const r = montarC([nota(cab)]);
		expect(regs(r, 'C100')[0].VL_ICMS).toBe(14);
		expect(regs(r, 'C190')[0]).toMatchObject({ VL_ICMS: 14, ALIQ_ICMS: 12 });
		expect(regs(r, 'C191')).toHaveLength(1);
		const papel = montarC([nota({ MODELO: '01', CHAVE_NFE: '', itens: [item({ VALOR_FCP: 2 })] })], { notasServico: true });
		expect(regs(papel, 'C190')[0].VL_ICMS).toBe(14);
		expect(regs(papel, 'C191')).toHaveLength(0);
	});
});

describe('C500, C590 e C591', () => {
	test('conta de energia (06) lançada como serviço, com a regra de crédito; NF3e (66) com C591 próprio e de ST', () => {
		const energia = nota({ CODIGO: 20, MODELO: '06', CHAVE_NFE: '', SERIE_CADASTRO: 'U', CFOP: '1.252', TRAT_TRIBUT: '000', PIS_DEST: 5, COFINS_DEST: 20,
			servicos: [{ ID_MVTO: 1, CHAVE_MVTO: 20, ITEM: 1, SERVICO: 3, QUANTIDADE: 1, TOTAL: 1000, VALOR_DESCONTO: 0, CFOP: '1.252', BASE_ICMS: 1000, VALOR_ICMS: 190 }] });
		const r = montarC([energia]);
		expect(regs(r, 'C500')[0]).toMatchObject({ IND_OPER: '0', IND_EMIT: '1', COD_MOD: '06', COD_SIT: '00', SER: 'U', VL_DOC: 1000, VL_FORN: 1000, VL_BC_ICMS: 1000, VL_ICMS: 190, VL_PIS: 5, CHV_DOCE: '', FIN_DOCE: '' });
		expect(regs(r, 'C590')[0]).toMatchObject({ CST_ICMS: '000', CFOP: '1252', ALIQ_ICMS: 19, VL_OPR: 1000, VL_ICMS: 190 });
		const semCredito = montarC([nota({ ...energia, servicos: energia.servicos.map((s) => ({ ...s })) })], {}, { creditos: new Map([['5|4|1252', { CREDITAR_ICMS: 'N' }]]) });
		expect(regs(semCredito, 'C590')[0]).toMatchObject({ VL_BC_ICMS: 0, VL_ICMS: 0, ALIQ_ICMS: 0 });
		const chave66 = '41260911222333000181660010000012341000012345';
		const nf3e = montarC([nota({ CODIGO: 21, MODELO: '66', CHAVE_NFE: chave66, CFOP: '1.252', itens: [item({ CFOP: '1.252', VALOR_FCP: 2, VALOR_FCPST: 1, CREDITAR_ICMSST: 'N' })] })]);
		expect(regs(nf3e, 'C500')[0]).toMatchObject({ COD_MOD: '66', SER: '001', CHV_DOCE: chave66, FIN_DOCE: '1' });
		expect(regs(nf3e, 'C591')).toEqual([{ REG: 'C591', VL_FCP_OP: 2, VL_FCP_ST: '' }]);
		expect(regs(montarC([nota({ CODIGO: 22, MODELO: '06', ENT_SAI: 'S', CFOP: '5.252' })]), 'C500')).toHaveLength(0);
	});
});

describe('bloco D', () => {
	const montarD = (notas, extra = {}, opcoes = {}, ctx = CTX) => {
		const ref = new Referencias();
		const dados = dadosCom(notas, extra);
		const c = blocoC.montar({ ...ctx, opcoes }, dados, ref);
		const d = blocoD.montar({ ...ctx, opcoes }, c.grupos, dados, ref);
		return { ...d, ref };
	};

	test('CT-e de entrada (57) sem itens: D190 do cabeçalho e regra de crédito pela transação/série/CFOP', () => {
		const chave57 = '41260950271989000146570020000007721000007770';
		const cte = nota({ CODIGO: 30, MODELO: '57', CHAVE_NFE: chave57, CFOP: '1.352', TOTAL_NF: 3000, BASE_ICMS: 3000, VALOR_ICMS: 360, TRAT_TRIBUT: '000', FRETE: 'C', ID_SERIE: 16 });
		const r = montarD([cte]);
		expect(regs(r, 'D100')[0]).toMatchObject({ IND_OPER: '0', IND_EMIT: '1', COD_PART: 'F8', COD_MOD: '57', COD_SIT: '00', SER: '002', SUB: '', CHV_CTE: chave57,
			DT_A_P: '2026-09-02', TP_CTE: '0', VL_DOC: 3000, VL_SERV: 3000, VL_BC_ICMS: 3000, VL_ICMS: 360, IND_FRT: '0', COD_MUN_ORIG: '' });
		expect(regs(r, 'D190')[0]).toMatchObject({ CST_ICMS: '000', CFOP: '1352', ALIQ_ICMS: 12, VL_OPR: 3000, VL_BC_ICMS: 3000, VL_ICMS: 360, VL_RED_BC: 0 });
		const sem = montarD([{ ...cte }], { creditos: new Map([['5|16|1352', { CREDITAR_ICMS: 'N' }]]) });
		expect(regs(sem, 'D190')[0]).toMatchObject({ ALIQ_ICMS: 0, VL_BC_ICMS: 0, VL_ICMS: 0, VL_OPR: 3000 });
		expect(regs(sem, 'D100')[0]).toMatchObject({ VL_BC_ICMS: 0, VL_ICMS: 0 });
	});

	test('CT-e emitido: CST real, SUB vazio, TP_CTE e municípios; cancelado só com a identificação', () => {
		const chaveCte = '41260911222333000181570010000000451000000459';
		const base = { ID_CTE: 1, LIG_ID_TRANSACAO: 9, LIG_ID_SERIE: 3, DATA_EMISSAO: '2026-09-10', DATA_SAIDA_ENTRADA: '2026-09-10', NUMERO_CTE: 45, CHAVE_CTE: chaveCte,
			SITUACAO_CTE: 'A', CANCELADA: 'N', CFOP: '6.352', TIPO_CTE: '1', COD_MUN_INI: 4115200, COD_MUN_FIM: 3550308, LIG_ID_TOMADOR: 2, TOTAL_PRESTACAO_SERVICO: 500,
			VALOR_BC_ICMS: 400, VALOR_ICMS: 48, ALIQ_ICMS: 12, PERC_REDUCAO_BC: 20, COD_CST: 20, MODALIDADE_FRETE: 'F', MODELO: '57', SERIE_CADASTRO: '1', IBS_CBS: 0 };
		const r = montarD([], { ctes: [base, { ...base, ID_CTE: 2, NUMERO_CTE: 46, SITUACAO_CTE: 'C' }] });
		const d100 = regs(r, 'D100');
		expect(d100[0]).toMatchObject({ IND_OPER: '1', IND_EMIT: '0', COD_PART: 'C2', COD_SIT: '00', SER: '001', SUB: '', TP_CTE: '1', IND_FRT: '1', COD_MUN_ORIG: '4115200', COD_MUN_DEST: '3550308', VL_DOC: 500 });
		expect(regs(r, 'D190')).toEqual([{ REG: 'D190', CST_ICMS: '020', CFOP: '6352', ALIQ_ICMS: 12, VL_OPR: 500, VL_BC_ICMS: 400, VL_ICMS: 48, VL_RED_BC: 100, COD_OBS: '' }]);
		expect(d100[1]).toMatchObject({ COD_SIT: '02', NUM_DOC: 46, _dispensar: true });
		expect(d100[1].COD_PART).toBe('');
		expect(blocoD.cstCte(0)).toBe('000');
		expect(blocoD.cstCte('')).toBe('090');
	});

	test('D500/D590 (comunicação, 21/22) de entrada', () => {
		const r = montarD([nota({ CODIGO: 40, MODELO: '22', CHAVE_NFE: '', SERIE_CADASTRO: 'U', CFOP: '1.303', TOTAL_NF: 200, BASE_ICMS: 200, VALOR_ICMS: 50, TRAT_TRIBUT: '000', PIS_DEST: 1, COFINS_DEST: 4 })]);
		expect(regs(r, 'D500')[0]).toMatchObject({ IND_OPER: '0', IND_EMIT: '1', COD_MOD: '22', SER: 'U', VL_DOC: 200, VL_SERV: 200, VL_ICMS: 50, VL_PIS: 1, TP_ASSINANTE: '' });
		expect(regs(r, 'D590')[0]).toMatchObject({ CST_ICMS: '000', CFOP: '1303', ALIQ_ICMS: 25, VL_OPR: 200, VL_BC_ICMS_UF: 0, VL_ICMS_UF: 0 });
	});
});

describe('2027: IBS/CBS', () => {
	test('VL_DOC com IBS + CBS da nota; VL_OPR sem; em 2026 nada muda', () => {
		const ctx27 = { ...CTX, dtIni: '2027-03-01', dtFin: '2027-03-31', codVer: '021' };
		const it = () => item({ IBS_CBS: 26.5 });
		const r27 = montarC([nota({ DATA_SAIDA_ENTRADA: '2027-03-02', itens: [it()] })], {}, {}, ctx27);
		expect(regs(r27, 'C100')[0].VL_DOC).toBe(126.5);
		expect(regs(r27, 'C190')[0].VL_OPR).toBe(100);
		const r26 = montarC([nota({ itens: [it()] })]);
		expect(regs(r26, 'C100')[0].VL_DOC).toBe(100);
	});
});

/* ---------------------------------------------------------------- motor completo (bloco 0 por mock) */

let consultas;
function responder(sql, { replacements = {} } = {}) {
	consultas.push(sql);
	if (/FROM demo_principal\.empresas/.test(sql)) return [{ FILIAL: 1, RAZAO_SOCIAL: 'Empresa Teste', NOME_FANTASIA: 'Teste', CNPJ: '11222333000181', INSCRICAO: '9012345678', ESTADO: 'PR', COD_CIDADE_IBGE: 4115200, CEP: '87000000', ENDERECO: 'Rua A', NUMERO: '1', BAIRRO: 'Centro', SPED_PERFIL_EMPRESA: 'A', NOME_CON: 'Contador', CPF_CON: '52998224725', CRC_CON: 'PR1', EMA_CON: 'c@x.com', COD_CIDCON_IBGE: '4115200' }];
	if (/cad_clie/.test(sql)) return [{ CODIGO: 1, NOME: 'Cliente', FIS_JUR: 'J', DOC: '11444777000161', IE: '', PAIS: '1058', ESTADO: 'SP', COD_CIDADE_IBGE: 3550308, ENDERECO: 'Rua', NUMERO: '1', BAIRRO: 'B' }].filter((c) => replacements.lote.includes(c.CODIGO));
	if (/cad_forn/.test(sql)) return [8, 9].map((c) => ({ CODIGO: c, NOME: `Fornecedor ${c}`, FIS_JUR: 'J', DOC: '11444777000161', IE: '123', PAIS: '1058', ESTADO: 'SP', COD_CIDADE_IBGE: 3550308, ENDERECO: 'Av', NUMERO: '2', BAIRRO: 'C' })).filter((c) => replacements.lote.includes(c.CODIGO));
	if (/FROM demo_publico\.cad_prod/.test(sql)) return [{ CODIGO: 10, DESCRICAO: 'Parafuso', TIPO: 0, CEST: '', NCM: '73181500', EX: '' }];
	if (/unid_prod U LEFT JOIN/.test(sql)) return [
		{ PRODUTO: 10, ITEM: 1, SIGLA: 'UN', FATOR_QTDE: 1, FATOR_VAL: 1, PADR_ENT: 'N', CODIGO_BARRAS: '', DESCRICAO: 'Unidade' },
		{ PRODUTO: 10, ITEM: 2, SIGLA: 'CX', FATOR_QTDE: 12, FATOR_VAL: 12, PADR_ENT: 'S', CODIGO_BARRAS: '', DESCRICAO: 'Caixa' },
	];
	if (/transacoes WHERE FILIAL/.test(sql)) return [{ CODIGO: 5, NATUREZA: 'Compra' }];
	return [];
}

describe('motor com os blocos C e D', () => {
	beforeEach(() => {
		consultas = [];
		principal.query.mockReset();
		principal.query.mockImplementation(async (sql, opcoes) => responder(sql, opcoes));
	});

	test('arquivo com 0, B, C, D e 9 sem erros; 0150/0200/0220 só com o que C e D citam', async () => {
		const chave57 = '41260950271989000146570020000007721000007770';
		const dados = dadosCom([
			nota({ itens: [item({ SIGLA: 'CX', FATOR_QTDE: 12, QUANTIDADE: 24 })] }),
			nota({ CODIGO: 2, NUMERO_NF: 77, ENT_SAI: 'S', ORIGEM: 'P', CLI_FOR: 'C', CODIGO_CLI_FOR: 1, CHAVE_NFE: CHAVE_P, CFOP: '6.102', FRETE: 'C', itens: [item({ CFOP: '6.102' })] }),
			nota({ CODIGO: 3, NUMERO_NF: 78, ENT_SAI: 'S', ORIGEM: 'P', SITUACAO_NFE: 'C', CHAVE_NFE: CHAVE_P, CFOP: '5.102' }),
			nota({ CODIGO: 4, NUMERO_NF: 772, MODELO: '57', CHAVE_NFE: chave57, CFOP: '1.352', TOTAL_NF: 3000, BASE_ICMS: 3000, VALOR_ICMS: 360, CODIGO_CLI_FOR: 9 }),
		]);
		const r = await motor.gerarParcial({ filial: 1, ano: 2026, mes: 9, leiaute: leiaute.doArquivo('020'), dados });
		expect(r.erros).toEqual([]);
		const ls = r.texto.split('\r\n').filter(Boolean);
		const blocos = [...new Set(ls.map((l) => l[1]))];
		expect(blocos).toEqual(['0', 'B', 'C', 'D', 'E', 'G', 'H', 'K', '1', '9']);
		expect(ls.filter((l) => l.startsWith('|0150|')).map((l) => l.split('|')[2])).toEqual(['C1', 'F8', 'F9']);
		expect(ls.find((l) => l.startsWith('|0220|'))).toMatch(/^\|0220\|CX\|12,0+\|\|$/);
		expect(ls.find((l) => l.startsWith('|0200|'))).toMatch(/^\|0200\|P10\|Parafuso\|\|\|UN\|/);
		expect(ls.find((l) => l.startsWith('|C170|'))).toMatch(/^\|C170\|1\|P10\|\|2,00000\|CX\|/);
		const cancelada = ls.find((l) => l.startsWith('|C100|1|0||55|02|'));
		expect(cancelada.split('|').slice(1, -1)).toEqual(['C100', '1', '0', '', '55', '02', '1', '78', '41260999888777000166550010000005551000005550', ...Array(20).fill('')]);
		expect(r.totais).toMatchObject({ C100: 3, C170: 1, C190: 2, D100: 1, D190: 1 });
		expect(r.resumo).toMatchObject({ C100: 3, D100: 1 });
		expect(consultas.every((s) => /^\s*SELECT/i.test(s))).toBe(true);
	});
});

describe('leitura do espelho', () => {
	beforeEach(() => {
		consultas = [];
		principal.query.mockReset();
	});

	test('itens repetidos uma vez só, IBS/CBS somado, benefício sem tabela vazio, só SELECT', async () => {
		principal.query.mockImplementation(async (sql, { replacements = {} } = {}) => {
			consultas.push(sql);
			if (/FROM demo_principal\.empresas/.test(sql)) return [{ FILIAL: 1, ESTADO: 'PR', REGIME_TRIBUT: 'N' }];
			if (/FROM demo_principal\.cad_nf_espelho CN/.test(sql)) return [{ CODIGO: 1, NUMERO_NF: 10, CFOP: '1.352' }];
			if (/FROM demo_principal\.mvto_produtos_espelho M/.test(sql)) return [{ ID_MVTO: 5, CHAVE_MVTO: 1, ITEM: 1, PRODUTO: 10 }, { ID_MVTO: 5, CHAVE_MVTO: 1, ITEM: 1, PRODUTO: 10 }, { ID_MVTO: 6, CHAVE_MVTO: 1, ITEM: 2, PRODUTO: 11 }];
			if (/mvto_produtos_ibscbs/.test(sql)) return [{ ID: 5, VALOR_IBS_ESTADUAL: 1, VALOR_IBS_MUNICIPAL: 0.5, VALOR_CBS: 8.8 }];
			if (/sped_fiscal_creditos/.test(sql)) return [{ ID_TRANSACAO: 5, ID_SERIE: 4, CFOP: '1.128', CREDITAR_ICMS: 'N' }];
			if (/sped_ajuste_beneficio/.test(sql)) throw new Error("Table 'demo_principal.sped_ajuste_beneficio' doesn't exist");
			if (/cte_ibscbs/.test(sql)) throw new Error("Table 'demo_principal.cte_ibscbs' doesn't exist");
			return [];
		});
		const d = await espelho.ler({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30' });
		expect(d.notas[0].itens.map((i) => i.ITEM)).toEqual([1, 2]);
		expect(d.notas[0].itens[0].IBS_CBS).toBeCloseTo(10.3);
		expect(d.notas[0].itens[1].IBS_CBS).toBe(0);
		expect(d.creditos.get('5|4|1128')).toMatchObject({ CREDITAR_ICMS: 'N' });
		expect(d.beneficios.size).toBe(0);
		expect(consultas.every((s) => /^\s*SELECT/i.test(s))).toBe(true);
		expect(consultas.find((s) => /cad_nf_espelho CN/.test(s))).toMatch(/NULLIF\(TRIM\(CN\.CFOP\), ''\), NF\.CFOP/);
		expect(consultas.find((s) => /recuperacao_mvto/.test(s))).toMatch(/demo_sped_efd\.recuperacao_mvto/);
	});

	test('erro que não é de tabela ausente é repassado', async () => {
		principal.query.mockImplementation(async (sql) => {
			if (/sped_ajuste_beneficio/.test(sql)) throw new Error('Lost connection');
			return [];
		});
		await expect(espelho.lerBeneficios()).rejects.toThrow('Lost connection');
	});
});
