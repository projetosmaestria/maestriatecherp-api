/*
 * Ressarcimento de ICMS ST do SAX Web no SPED Fiscal (etapa 4b, services/sped_fiscal/ressarcimentoSt.js), sem banco:
 *   - parâmetro desligado (ou base sem a coluna): vale o cálculo do SAX desktop; ligado: o desktop não é lido;
 *   - RS: C176 do exemplo do manual da Receita Estadual, várias compras, unidade do documento, FCP e conferência da nota 1.603;
 *   - PR e SC: E111 com o código do parâmetro e o protocolo (SC: AUC no E112), sem C176;
 *   - mês aberto, notas mudadas e falta de código ou protocolo impedem a geração.
 * Rodar: npx jest test/sped_fiscal/ressarcimentoSt
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined,
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));

const principal = require('../../databases/sq_principal');
const st = require('../../services/sped_fiscal/ressarcimentoSt');
const espelho = require('../../services/sped_fiscal/espelho');
const blocoC = require('../../services/sped_fiscal/blocoC');
const blocoE = require('../../services/sped_fiscal/blocoE');
const { Referencias } = require('../../services/sped_fiscal/referencias');
const { Escritor } = require('../../services/sped_fiscal/escritor');
const leiaute = require('../../services/sped_fiscal/leiaute');

const CHAVE = '43260911222333000181550010000152521000015252';
const regs = (lista, reg) => lista.filter((x) => x.REG === reg);
const textos = (lista) => lista.map((x) => x.mensagem).join('\n');

/** Compra do exemplo do manual do RS (item 6.1): 100 unidades a 170, base do ST 200, 18%, comprada de substituído. */
const linha = (x = {}) => ({
	CHAVE_MVTO_SAI: 7, ITEM_SAI: 1, PRODUTO: 10, QTDE_SAI: 50, MOTIVO: 'SAIDA_OUTRA_UF', QTDE: 50, ITEM_ENT: 1, QTDE_ENT: 100, DATA_ENTRADA: '2026-09-02', DATA_EMISSAO: '2026-09-01',
	RESPONSAVEL: 'REMETENTE_INDIRETO', BASE_ICMS: 17000, BASE_ST: 20000, ALIQUOTA_ST: 18, VALOR_ICMS: 3060, VALOR_FCP_ST: 0, NUM_ULT_E: 15252, CHAVE_ULT_E: CHAVE, CLI_FOR_ULT_E: 'F',
	COD_CLI_FOR_ULT_E: 9, MODELO_ULT_E: '55', SERIE_ULT_E: '1', TOTAL: 17000, VALOR_DESCONTO: 0, FRETE: 0, SEGURO: 0, OUTRAS_DESP: 0, ...x,
});
const item = (x = {}) => ({ ID_MVTO: 100, CHAVE_MVTO: 7, ITEM: 1, PRODUTO: 10, UNIDADE_XML: 'UN', FATOR_QTDE: 1, QUANTIDADE: 50, TOTAL: 8500, CFOP: '6.403', CST: '010', SIGLA: 'UN', ...x });
const venda = (x = {}) => ({
	CODIGO: 7, FILIAL: 1, ID_SERIE: 4, NUMERO_NF: 97893, CHAVE_NFE: CHAVE, SITUACAO_NFE: 'A', CANCELADA: 'N', TRANSACAO: 5, CLI_FOR: 'C', CODIGO_CLI_FOR: 1, CFOP: '6.403', TOTAL_NF: 8500, FRETE: 'S',
	DATA_EMISSAO: '2026-09-13', DATA_SAIDA_ENTRADA: '2026-09-13', TRAT_TRIBUT: '010', MODELO: '55', ORIGEM: 'P', SERIE_CADASTRO: '1', ENT_SAI: 'S', TIPO_TRANS: 'V', itens: [item()], servicos: [], dis: [], referenciadas: [], ...x,
});
const apuracao = (x = {}) => ({ ID: 3, UF: 'RS', SITUACAO: 'FECHADA', VALOR_TOTAL: 1800, PROTOCOLO: null, ...x });
const c1603 = (valor) => ({ REG: 'C190', CST_ICMS: '000', CFOP: '1603', VL_ICMS: valor });

function gerar({ linhas = [linha()], apurado = {}, notas = [venda()], opcoes = {}, parametros = {}, credito = 1800, ajusteRs = false, arquivo = null } = {}) {
	const ap = apurado ? apuracao(apurado) : null;
	const dados = { empresa: { ESTADO: ap ? ap.UF : 'RS', REGIME_TRIBUT: 'N', LUCRO: 'R' }, notas, ctes: [], creditos: new Map(), beneficios: new Map(), recuperacao: [], ressarcimentoSt: { ajusteRs, apuracao: ap, arquivo, linhas } };
	const ref = new Referencias();
	const c = blocoC.montar({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', codVer: '020', opcoes }, dados, ref);
	const r = st.montar({ ano: 2026, mes: 9, opcoes, parametros }, dados, credito ? [...c.registros, c1603(credito)] : c.registros);
	return { ...r, ref, registros: c.registros, c176: regs(c.registros, 'C176') };
}

describe('leitura', () => {
	const responder = (parametro, situacao = 'FECHADA') => {
		const consultas = [];
		principal.query.mockReset();
		principal.query.mockImplementation(async (sql) => {
			consultas.push(sql);
			if (/ressarcimento_st_saxweb/.test(sql)) { if (parametro === 'sem_coluna') throw new Error("Unknown column 'ressarcimento_st_saxweb' in 'field list'"); return parametro ? [{ saxweb: parametro, ajuste_rs: 'N' }] : []; }
			if (/FROM demo_principal\.ressarcimento_st_apuracao/.test(sql)) return [apuracao({ SITUACAO: situacao })];
			if (/ressarcimento_st_consumo/.test(sql)) return [linha()];
			return [];
		});
		return consultas;
	};
	const CTX = { filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30' };

	test.each(['N', null, 'sem_coluna'])('parâmetro %s: vale o MaestriaTech desktop', async (parametro) => {
		const consultas = responder(parametro);
		const d = await espelho.ler(CTX);
		expect(d.ressarcimentoSt).toBeNull();
		expect(consultas.some((s) => /recuperacao_mvto/.test(s))).toBe(true);
	});

	test('parâmetro ligado: lê a apuração e não lê o desktop', async () => {
		const consultas = responder('S');
		const d = await espelho.ler(CTX);
		expect(d.ressarcimentoSt.linhas).toHaveLength(1);
		expect(d.recuperacao).toEqual([]);
		expect(consultas.some((s) => /recuperacao_mvto/.test(s))).toBe(false);
		expect(consultas.every((s) => /^\s*SELECT/i.test(s))).toBe(true);
	});

	test('mês aberto não traz as compras; opção desligada não lê nada; outro erro é repassado', async () => {
		let consultas = responder('S', 'ABERTA');
		expect((await espelho.ler(CTX)).ressarcimentoSt.linhas).toEqual([]);
		expect(consultas.some((s) => /ressarcimento_st_consumo/.test(s))).toBe(false);
		consultas = responder('S');
		expect(await espelho.ler({ ...CTX, opcoes: { gerarC176: false } })).toMatchObject({ ressarcimentoSt: null, recuperacao: [] });
		expect(consultas.some((s) => /ressarcimento_st|recuperacao_mvto/.test(s))).toBe(false);
		principal.query.mockImplementation(async () => { throw new Error('Lost connection'); });
		await expect(st.ler(1, 2026, 9)).rejects.toThrow('Lost connection');
	});
});

describe('RS: C176', () => {
	test('exemplo do manual da Receita Estadual, com o C170 do item e sem E111', () => {
		const r = gerar();
		expect(r.c176).toEqual([expect.objectContaining({
			COD_MOD_ULT_E: '55', NUM_DOC_ULT_E: 15252, SER_ULT_E: '001', DT_ULT_E: '2026-09-02', COD_PART_ULT_E: 'F9', QUANT_ULT_E: 50, VL_UNIT_ULT_E: 170, VL_UNIT_BC_ST: 200, CHAVE_NFE_ULT_E: CHAVE,
			NUM_ITEM_ULT_E: 1, VL_UNIT_BC_ICMS_ULT_E: 170, ALIQ_ICMS_ULT_E: 18, VL_UNIT_LIMITE_BC_ICMS_ULT_E: 170, VL_UNIT_ICMS_ULT_E: 30.6, ALIQ_ST_ULT_E: 18, VL_UNIT_RES: 5.4, COD_RESP_RET: '2', COD_MOT_RES: '1',
		})]);
		expect(regs(r.registros, 'C170')).toHaveLength(1);
		expect(r.registros.map((x) => x.REG).join(' ')).toContain('C170 C176');
		expect(r).toMatchObject({ ajuste: null, bloqueios: [], avisos: [], resumo: { uf: 'RS', total: 1800, totalC176: 1800, nota1603: 1800, registros: 1 } });
		expect([...r.ref.participantes.keys()]).toContain('F9');
		const e = new Escritor(leiaute.doArquivo('020'));
		e.bloco('0', [{ REG: '0000' }]);
		e.bloco('C', r.registros);
		expect((e.erros || []).filter((x) => x.reg === 'C176')).toEqual([]);
	});

	test('várias compras: um registro por compra e as quantidades somam a do item, mesmo com dízimas', () => {
		const linhas = [linha({ QTDE: 16.6666667 }), linha({ QTDE: 16.6666667, NUM_ULT_E: 2 }), linha({ QTDE: 16.6666666, NUM_ULT_E: 3 })];
		const { c176 } = gerar({ linhas });
		expect(c176.map((x) => x.NUM_DOC_ULT_E)).toEqual([15252, 2, 3]);
		expect(c176.map((x) => x.QUANT_ULT_E)).toEqual([16.667, 16.667, 16.666]);
	});

	test('nota em caixa de 10: quantidade e valores na unidade do documento', () => {
		const { c176, registros } = gerar({ notas: [venda({ itens: [item({ SIGLA: 'CX', FATOR_QTDE: 10 })] })] });
		expect(regs(registros, 'C170')[0].QTD).toBe(5);
		expect(c176[0]).toMatchObject({ QUANT_ULT_E: 5, VL_UNIT_ULT_E: 1700, VL_UNIT_BC_ST: 2000, VL_UNIT_ICMS_ULT_E: 306, VL_UNIT_RES: 54 });
	});

	test('compra direto do substituto: alíquota da operação própria; FCP somado no campo 17 e o 27 vazio', () => {
		const r = gerar({ linhas: [linha({ RESPONSAVEL: 'REMETENTE_DIRETO', BASE_ICMS: 10000, VALOR_ICMS: 1200, VALOR_FCP_ST: 200, MOTIVO: 'EXPORTACAO' })], apurado: { VALOR_TOTAL: 1900 }, credito: 1900 });
		expect(r.c176[0]).toMatchObject({ VL_UNIT_BC_ICMS_ULT_E: 100, ALIQ_ICMS_ULT_E: 12, VL_UNIT_ICMS_ULT_E: 12, VL_UNIT_RES: 26, VL_UNIT_RES_FCP_ST: '', COD_RESP_RET: '1', COD_MOT_RES: '5' });
		expect(textos(r.avisos)).toMatch(/FCP \(AMPARA\)/);
		expect(r.resumo.totalC176).toBe(1900);
	});

	test('entrada depois da emissão da saída usa a emissão da compra; ST próprio avisa da guia; nova ST é motivo 9', () => {
		const r = gerar({ linhas: [linha({ DATA_ENTRADA: '2026-09-14', RESPONSAVEL: 'PROPRIO_DECLARANTE', MOTIVO: 'SAIDA_INTERNA_NOVA_ST' })] });
		expect(r.c176[0]).toMatchObject({ DT_ULT_E: '2026-09-01', COD_RESP_RET: '3', COD_MOT_RES: '9' });
		expect(textos(r.avisos)).toMatch(/número da guia/);
	});

	test('sem a nota 1.603 ou com valor diferente: avisa', () => {
		expect(textos(gerar({ credito: 0 }).avisos)).toMatch(/não há crédito de nota com CFOP 1\.603.*1\.800,00/);
		expect(textos(gerar({ credito: 1500 }).avisos)).toMatch(/1\.500,00\) é diferente do ressarcimento apurado \(R\$ 1\.800,00/);
	});

	test('optante do ajuste do art. 25-B não gera C176; opção desligada também não', () => {
		expect(gerar({ ajusteRs: true })).toMatchObject({ c176: [], avisos: [], bloqueios: [], resumo: null });
		expect(gerar({ opcoes: { gerarC176: false } }).c176).toEqual([]);
	});
});

describe('mês aberto ou mudado', () => {
	test('aberto impede; sem apuração só avisa quando há venda com direito', () => {
		expect(textos(gerar({ apurado: { SITUACAO: 'ABERTA' }, linhas: [] }).bloqueios)).toMatch(/09\/2026 ainda está aberto/);
		expect(gerar({ apurado: null, linhas: [] })).toMatchObject({ bloqueios: [], avisos: [{ reg: 'C176' }] });
		expect(gerar({ apurado: null, linhas: [], notas: [venda({ CFOP: '5.102', itens: [item({ CFOP: '5.102' })] })] }).avisos).toEqual([]);
	});

	test.each([
		['cancelada', { CANCELADA: 'S' }], ['quantidade', { itens: [item({ QUANTIDADE: 49 })] }], ['produto', { itens: [item({ PRODUTO: 11 })] }], ['item removido', { itens: [item({ ITEM: 2 })] }],
	])('nota com %s mudou depois do fechamento: impede', (_, x) => {
		expect(textos(gerar({ notas: [venda(x)] }).bloqueios)).toMatch(/mudaram depois/);
	});

	test('nota que saiu do período impede', () => {
		expect(textos(gerar({ notas: [] }).bloqueios)).toMatch(/mudaram depois/);
	});
});

describe('PR e SC: E111', () => {
	const ajustar = (uf, codigo, x = {}) => gerar({ apurado: { UF: uf, PROTOCOLO: '123456', ...x.apurado }, parametros: { ajusteRessarcimentoSt: codigo }, opcoes: x.opcoes, credito: 0 });
	const apurarE = (r, uf) => blocoE.montar({ dtIni: '2026-09-01', dtFin: '2026-09-30', ufPropria: uf, codVer: '020', opcoes: { ajustesApuracao: [r.ajuste] }, parametros: {} }, []);

	test('PR: código do parâmetro e protocolo na descrição, sem C176 nem E112', () => {
		const r = ajustar('PR', 'PR020211');
		expect(r).toMatchObject({ c176: [], bloqueios: [], avisos: [], ajuste: { codigo: 'PR020211', valor: 1800 }, resumo: { codigoAjuste: 'PR020211' } });
		const e = apurarE(r, 'PR');
		expect(regs(e.registros, 'E111')).toEqual([expect.objectContaining({ COD_AJ_APUR: 'PR020211', DESCR_COMPL_AJ: 'RESSARCIMENTO DE ICMS ST 09/2026 ADRC-ST PROTOCOLO 123456', VL_AJ_APUR: 1800 })]);
		expect(regs(e.registros, 'E112')).toEqual([]);
		expect(regs(e.registros, 'E110')[0].VL_TOT_AJ_CREDITOS).toBe(1800);
	});

	test('SC: número da AUC no E112', () => {
		const e = apurarE(ajustar('SC', 'SC020061'), 'SC');
		expect(e.bloqueios).toEqual([]);
		expect(regs(e.registros, 'E112')).toEqual([expect.objectContaining({ NUM_PROC: '123456', IND_PROC: '0' })]);
	});

	test('PR: com o arquivo ADRC-ST aceito, valem o valor e o protocolo dele; valor diferente do apurado impede', () => {
		const pr = (arquivo) => gerar({ apurado: { UF: 'PR', VALOR_TOTAL: '100.50', PROTOCOLO: 'antigo' }, arquivo, parametros: { ajusteRessarcimentoSt: 'PR020211' }, credito: 0 });
		expect(pr({ VALOR: '100.50', PROTOCOLO: 'P-9' }).ajuste).toMatchObject({ codigo: 'PR020211', valor: 100.5, descricao: 'RESSARCIMENTO DE ICMS ST 09/2026 ADRC-ST PROTOCOLO P-9' });
		expect(pr(null).ajuste.descricao).toMatch(/antigo$/);
		const outro = pr({ VALOR: '90.00', PROTOCOLO: 'P-9' });
		expect(outro.ajuste).toBeNull();
		expect(textos(outro.bloqueios)).toMatch(/tem R\$ 90,00 e a apuração, R\$ 100,50/);
	});

	test('PR: venda emitida no mês e com saída em outro avisa, sem impedir; cancelada impede', () => {
		const pr = (x) => gerar({ apurado: { UF: 'PR', PROTOCOLO: '1' }, parametros: { ajusteRessarcimentoSt: 'PR020211' }, notas: [], credito: 0, linhas: [linha({ MES_SAIDA: '2026-10', ...x })] });
		expect(pr({}).bloqueios).toEqual([]);
		expect(textos(pr({}).avisos)).toMatch(/1 venda\(s\).*saíram em outro mês/);
		expect(textos(pr({ CANCELADA_SAI: 'S' }).bloqueios)).toMatch(/mudaram depois/);
	});

	test('sem código, código que não é outros créditos ou sem protocolo: impede', () => {
		expect(textos(ajustar('PR', '').bloqueios)).toMatch(/Falta o código do ajuste/);
		expect(textos(ajustar('PR', 'PR000211').bloqueios)).toMatch(/não é de "outros créditos"/);
		expect(textos(ajustar('PR', 'PR020211', { apurado: { PROTOCOLO: ' ' } }).bloqueios)).toMatch(/sem o protocolo do ADRC-ST/);
		expect(textos(ajustar('SC', 'SC020061', { apurado: { PROTOCOLO: null } }).bloqueios)).toMatch(/sem o número da AUC/);
	});

	test('ajuste também digitado avisa; mês sem valor não lança nada', () => {
		expect(textos(ajustar('PR', 'PR020211', { opcoes: { ajustesApuracao: [{ codigo: 'pr020211', valor: 10 }] } }).avisos)).toMatch(/em dobro/);
		expect(ajustar('PR', '', { apurado: { VALOR_TOTAL: 0 } })).toMatchObject({ ajuste: null, bloqueios: [] });
	});
});
