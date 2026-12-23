/*
 * Testes das regras por estado do SPED Fiscal (services/sped_fiscal/regrasUf.js), sem banco: TTD 478 de SC na venda (C195/C197 por
 * alíquota ou por item), na devolução, na apuração do ICMS e na sub-apuração, avisos e as regras gravadas pelo script.
 * Rodar: npx jest test/sped_fiscal/regras_uf
 */
process.env.MULTI_EMPRESA = 'N';

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined, multiEmpresa: () => false,
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));

const fs = require('fs');
const path = require('path');
const principal = require('../../databases/sq_principal');
const { Referencias } = require('../../services/sped_fiscal/referencias');
const regrasUf = require('../../services/sped_fiscal/regrasUf');
const blocoE = require('../../services/sped_fiscal/blocoE');
const bloco1 = require('../../services/sped_fiscal/bloco1');
const opcoesTela = require('../../services/sped_fiscal/opcoes_tela');
const { lerOpcoes } = require('../../controllers/contabil/sped_fiscal');

const COLUNAS = ['UF', 'REGRA', 'OPERACAO', 'CFOP', 'ALIQUOTA', 'CARGA_EFETIVA', 'CODIGO', 'VALOR', 'COMPLEMENTO', 'VIGENCIA_INICIO'];
const doScript = (arquivo) => fs.readFileSync(path.join(__dirname, '../../scripts_banco', arquivo), 'utf8').split('\n')
	.filter((l) => /^ {2}\('SC'/.test(l)).map((l) => {
		const v = l.trim().replace(/^\(|\)[,;]?$/g, '').split(', ').map((x) => x.replace(/^'|'$/g, ''));
		return { ...Object.fromEntries(COLUNAS.map((c, i) => [c, v[i]])), VIGENCIA_FIM: null };
	});
const REGRAS = doScript('script_sped_regra_uf.sql');

const item = (icms, bc, aliq, cfop = '6108', x = {}) => ({ cfop, aliq, bc, icms, item: { PRODUTO: 1, ...x } });
const rodar = (calculados, { nota = {}, opcoes = {}, empresa = 'SC', uf = 'PR', codSit = '00', codVer = '020', regras = REGRAS } = {}) => {
	const avisos = [];
	const ref = new Referencias();
	const analiticos = calculados.map(({ cfop, aliq, bc, icms }) => ({ cst: '000', cfop, aliq, bc, icms }));
	const r = regrasUf.ajustesDaNota({ nota: { NUMERO_NF: 10, MODELO: '55', ENT_SAI: 'S', ORIGEM: 'P', DATA_SAIDA_ENTRADA: '2026-09-10', ...nota }, calculados, analiticos, uf, codSit, codVer },
		{ opcoes: { ttd478: true, ...opcoes } }, { empresa: { ESTADO: empresa }, regrasUf: regras }, ref, (i) => `P${i.PRODUTO}`, avisos);
	return { ...r, avisos, ref, c197: r.registros.filter((x) => x.REG === 'C197').map((x) => [x.COD_AJ, x.COD_ITEM, x.VL_BC_ICMS, x.ALIQ_ICMS, x.VL_ICMS]) };
};
const DEVOLUCAO = { ENT_SAI: 'E', referenciadas: [{ CFOPS: new Set(['6108']) }] };

describe('Venda pelo TTD 478', () => {
	test('uma linha por alíquota, pela carga efetiva (1% na de 4%, 2% nas de 7% e 12%)', () => {
		const r = rodar([item(40, 1000, 4), item(70, 1000, 7), item(120, 1000, 12)]);
		expect(r.c197).toEqual([
			['SC10000066', '', 1000, 4, 30], ['SC10000066', '', 1000, 7, 50], ['SC10000066', '', 1000, 12, 100],
			['SC24000001', '', 1000, 4, 40], ['SC54000001', '', 1000, 4, 30], ['SC24000001', '', 1000, 7, 70], ['SC54000001', '', 1000, 7, 50],
			['SC24000001', '', 1000, 12, 120], ['SC54000001', '', 1000, 12, 100],
		]);
		expect(r.registros.filter((x) => x.REG === 'C195').map((x) => [x.COD_OBS, x.TXT_COMPL])).toEqual([['TTD478', 'TTD 478'], ['SUBAPU', '']]);
		expect([...r.ref.observacoes.keys()]).toEqual(['TTD478', 'SUBAPU']);
		expect(r.registros[1]).toMatchObject({ DESCR_COMPL_AJ: 'SC850048', VL_OUTROS: 0 });
		expect(r.itens.size).toBe(3);
		expect(r.avisos).toEqual([]);
	});

	test('nota com item fora da regra: uma linha por item, e a soma fecha com o grupo do C190', () => {
		const r = rodar([item(4.013, 33.44, 12, '6108', { PRODUTO: 1 }), item(4.013, 33.44, 12, '6108', { PRODUTO: 2 }), item(10, 100, 10, '6102', { PRODUTO: 3 })]);
		const de = (cod) => r.c197.filter((x) => x[0] === cod);
		expect(de('SC10000066').map((x) => x[1])).toEqual(['P1', 'P2']);
		const soma = (cod) => de(cod).reduce((s, x) => s + x[4], 0);
		expect(soma('SC24000001')).toBeCloseTo(8.02, 2);
		expect(soma('SC54000001')).toBeCloseTo(soma('SC10000066'), 2);
		expect(r.itens.size).toBe(2);
	});

	test('IND_BENEFICIO só no leiaute 021', () => {
		expect(rodar([item(120, 1000, 12)]).registros[1]).not.toHaveProperty('IND_BENEFICIO');
		expect(rodar([item(120, 1000, 12)], { codVer: '021' }).registros[1].IND_BENEFICIO).toBe('0');
	});

	test('nada sai sem a opção, em outro estado, dentro do estado, na exportação, em nota de terceiros ou fora da vigência', () => {
		const i = [item(120, 1000, 12)];
		for (const x of [{ opcoes: { ttd478: false } }, { empresa: 'PR' }, { uf: 'SC' }, { uf: 'EX' }, { uf: '' }, { nota: { ORIGEM: 'T' } }, { nota: { MODELO: '65' } }, { nota: { DATA_SAIDA_ENTRADA: '2019-12-31' } }]) expect(rodar(i, x).registros).toEqual([]);
		expect(rodar([item(120, 1000, 12, '6102')]).registros).toEqual([]);
	});

	test('alíquota sem regra e nota extemporânea avisam', () => {
		const a = rodar([item(100, 1000, 10)]);
		expect(a.registros).toEqual([]);
		expect(a.avisos[0].mensagem).toMatch(/10% sem regra/);
		expect(rodar([item(120, 1000, 12)], { codSit: '01' }).avisos[0].mensagem).toMatch(/extemporânea/);
	});

	test('a vigência troca a carga sem mexer no motor', () => {
		const novas = [...REGRAS.map((r) => ({ ...r, VIGENCIA_FIM: '2026-08-31' })), ...REGRAS.map((r) => ({ ...r, CARGA_EFETIVA: '3.00', VIGENCIA_INICIO: '2026-09-01' }))];
		expect(rodar([item(120, 1000, 12)], { regras: novas }).c197[0][4]).toBe(90);
		expect(rodar([item(120, 1000, 12)], { regras: novas, nota: { DATA_SAIDA_ENTRADA: '2026-08-31' } }).c197[0][4]).toBe(100);
	});
});

describe('Devolução', () => {
	test('estorna o crédito presumido e passa o imposto pago para a sub-apuração', () => {
		const r = rodar([item(120, 1000, 12, '2202')], { nota: DEVOLUCAO });
		expect(r.c197).toEqual([['SC50000002', '', 1000, 12, 100], ['SC54000002', '', 1000, 12, 20]]);
		expect(r.devolucao).toBe(true);
		expect(r.registros[0].COD_OBS).toBe('DEVCRP');
	});
	test('sem nota referenciada estorna com aviso; venda de outro CFOP não estorna', () => {
		const sem = rodar([item(120, 1000, 12, '2202')], { nota: { ENT_SAI: 'E', referenciadas: [] } });
		expect(sem.c197).toHaveLength(2);
		expect(sem.avisos[0].mensagem).toMatch(/sem a nota de venda/);
		const outra = rodar([item(120, 1000, 12, '2202')], { nota: { ENT_SAI: 'E', referenciadas: [{ CFOPS: new Set(['6102']) }] } });
		expect(outra.registros).toEqual([]);
		expect(outra.avisos[0].mensagem).toMatch(/não é do TTD 478/);
	});
});

describe('Apuração', () => {
	const documento = (op, cfop, icms, ajustes) => [{ REG: 'C100', IND_OPER: op, COD_SIT: '00', _uf: 'PR' }, { REG: 'C190', CST_ICMS: '000', CFOP: cfop, ALIQ_ICMS: 12, VL_OPR: 0, VL_BC_ICMS: 0, VL_ICMS: icms, VL_BC_ICMS_ST: 0, VL_ICMS_ST: 0 }, ...ajustes];
	const venda = documento('1', '6108', 120, rodar([item(120, 1000, 12)]).registros);
	const devolucao = documento('0', '2202', 60, rodar([item(60, 500, 12, '2202')], { nota: DEVOLUCAO }).registros);
	const CTX = { filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', ufPropria: 'SC', codVer: '020', opcoes: {}, parametros: { codRecIcms: '1449', codRec1926: '1449', diaVencIcms: 10 } };

	test('a conta normal zera e a sub-apuração 4 fica com a carga efetiva', async () => {
		const cd = [...venda, ...devolucao];
		const { e110 } = blocoE.montar(CTX, cd);
		expect(e110).toMatchObject({ VL_TOT_DEBITOS: 120, VL_AJ_DEBITOS: 160, VL_TOT_CREDITOS: 60, VL_AJ_CREDITOS: 220, VL_ICMS_RECOLHER: 0, VL_SLD_CREDOR_TRANSPORTAR: 0 });
		const um = await bloco1.montar(CTX, cd, new Referencias());
		const r = (reg) => um.registros.find((x) => x.REG === reg);
		expect(r('1900')).toMatchObject({ IND_APUR_ICMS: '4', DESCR_COMPL_OUT_APUR: 'Crédito presumido - RICMS/SC, Anexo 2, art. 23, V' });
		expect(r('1920')).toMatchObject({ VL_TOT_TRANSF_DEBITOS_OA: 120, VL_TOT_TRANSF_CREDITOS_OA: 110, VL_ICMS_RECOLHER_OA: 10 });
		expect(r('1926')).toMatchObject({ VL_OR: 10, COD_REC: '1449' });
		expect(um.avisos).toEqual([]);
		expect(um.apuracao[4]).toEqual({ debitos: 120, creditos: 110, recolher: 10, transportar: 0 });
	});

	test('só devolução: o saldo credor da sub-apuração passa para o mês seguinte', async () => {
		const um = await bloco1.montar(CTX, devolucao, new Referencias());
		expect(um.apuracao[4].transportar).toBe(10);
		expect(blocoE.saldosParaProxima({ subApuracoes: um.apuracao }).subApuracoes).toEqual({ 4: 10 });
		expect(blocoE.saldosParaProxima({})).not.toHaveProperty('subApuracoes');
		const prox = await bloco1.montar({ ...CTX, opcoes: { subApuracoes: { 4: { saldoCredorAnterior: 10 } } } }, venda, new Referencias());
		expect(prox.registros.find((x) => x.REG === '1920')).toMatchObject({ VL_SLD_CREDOR_ANT_OA: 10, VL_ICMS_RECOLHER_OA: 10 });
	});

	test('sem código de receita a geração é bloqueada', async () => {
		const um = await bloco1.montar({ ...CTX, parametros: {} }, venda, new Referencias());
		expect(um.bloqueios[0].mensagem).toMatch(/código de receita da apuração em separado 4/);
	});

	test('avisa o estorno das entradas até ele ser informado', () => {
		const dados = { empresa: { ESTADO: 'SC' }, regrasUf: REGRAS };
		expect(regrasUf.conferir({ opcoes: { ttd478: true } }, dados, venda)[0].mensagem).toMatch(/R\$ 100,00 .*SC010029/);
		expect(regrasUf.conferir({ opcoes: { ttd478: true, ajustesApuracao: [{ codigo: 'SC010029', valor: 5 }] } }, dados, venda)).toEqual([]);
		expect(regrasUf.conferir({ opcoes: {} }, dados, venda)).toEqual([]);
		expect(regrasUf.conferir({ opcoes: { ttd478: true } }, { ...dados, regrasUf: [] }, venda)[0].mensagem).toMatch(/sem regras/);
	});
});

describe('Banco e opções', () => {
	test('os dois scripts gravam as mesmas 15 regras', () => {
		expect(REGRAS).toHaveLength(15);
		expect(doScript('versao_sax/script_sped_regra_uf.sql')).toEqual(REGRAS);
	});
	test('tabela ausente não derruba a geração; outro erro sobe', async () => {
		principal.query.mockRejectedValueOnce(new Error("Table 'x' doesn't exist"));
		expect(await regrasUf.ler('SC', '2026-09-01', '2026-09-30')).toEqual([]);
		principal.query.mockRejectedValueOnce(new Error('conexão'));
		await expect(regrasUf.ler('SC', '2026-09-01', '2026-09-30')).rejects.toThrow('conexão');
	});
	test('a opção só aparece em SC e começa pelo parâmetro da empresa', () => {
		const tem = (uf) => opcoesTela.catalogo(uf).some((o) => o.chave === 'ttd478');
		expect([tem('SC'), tem('PR'), tem()]).toEqual([true, false, false]);
		expect(opcoesTela.padroes({ ttd478: true }).ttd478).toBe(true);
		expect(opcoesTela.padroes({}).ttd478).toBe(false);
		expect(lerOpcoes({ ttd478: 'S' }).ttd478).toBe(true);
		expect(lerOpcoes({})).not.toHaveProperty('ttd478');
	});
});
