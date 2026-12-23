/*
 * Testes dos blocos E, H e 1 do SPED Fiscal (parte 2c: services/sped_fiscal/blocoE.js, blocoH.js, bloco1.js, o 0500 do
 * bloco0.js e o motor completo) e da validação prévia (validacao.js), sem banco (consultas por mock):
 *   - E110 fechando com os C190/C590/D190/D590 (extemporâneo e cancelada fora, 1.605/5.605), C197 e E111 nos campos do
 *     Guia, saldo credor anterior, saldo credor a transportar, E116 com vencimento no mês seguinte e código de receita;
 *   - E200/E210/E250 por UF (devolução, ressarcimento sem duplicar, retenção, COD_OR 002/999), E300/E310/E316 (DIFAL e
 *     FCP do destino nos campos certos), E500/E510/E520 (valor contábil em todos os CST);
 *   - H005/H010/H020 (unidade do 0200, conta do 0500, H020 só com MOT_INV 02–05, fevereiro, prazo, perfil sem conta);
 *   - H030 dos produtos com ST (motivo 06), sozinho e junto com o motivo 01;
 *   - 1010 coerente, 1700/1710 (faixas, inutilização fora da faixa), 1900–1926 só com apuração em separado;
 *   - motor completo sem erros no escritor; validação (bloqueios × avisos, chave, CFOP, CST, sincronização).
 * Rodar: npx jest test/sped_fiscal/blocos_eh1
 */
process.env.MULTI_EMPRESA = 'N';

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined,
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));

const principal = require('../../databases/sq_principal');
const { Referencias } = require('../../services/sped_fiscal/referencias');
const blocoE = require('../../services/sped_fiscal/blocoE');
const blocoH = require('../../services/sped_fiscal/blocoH');
const bloco1 = require('../../services/sped_fiscal/bloco1');
const blocoC = require('../../services/sped_fiscal/blocoC');
const motor = require('../../services/sped_fiscal/motor');
const validacao = require('../../services/sped_fiscal/validacao');
const leiaute = require('../../services/sped_fiscal/leiaute');
const { Escritor } = require('../../services/sped_fiscal/escritor');

const regs = (lista, reg) => lista.filter((x) => x.REG === reg);
const CTX = { dtIni: '2026-09-01', dtFin: '2026-09-30', ufPropria: 'PR', codVer: '020', opcoes: {}, parametros: { codRecIcms: '1015', diaVencIcms: 15 } };
const c100 = (x = {}) => ({ REG: 'C100', IND_OPER: '1', IND_EMIT: '0', COD_MOD: '55', COD_SIT: '00', SER: '1', NUM_DOC: 1, _uf: 'PR', ...x });
const c190 = (cfop, icms, x = {}) => ({ REG: 'C190', CST_ICMS: '000', CFOP: cfop, ALIQ_ICMS: 18, VL_OPR: 0, VL_BC_ICMS: 0, VL_ICMS: icms, VL_BC_ICMS_ST: 0, VL_ICMS_ST: 0, VL_RED_BC: 0, VL_IPI: 0, ...x });
const c197 = (codAj, icms) => ({ REG: 'C197', COD_AJ: codAj, VL_ICMS: icms });

describe('E110 e E116', () => {
	const cd = [
		c100(), c190('5102', 180), c197('PR50000001', 20), c197('PR60000003', 6), c197('PR70000004', 2),
		c100({ IND_OPER: '0', IND_EMIT: '1', NUM_DOC: 2 }), c190('1102', 120), c197('PR10000002', 8),
		c100({ NUM_DOC: 3, COD_SIT: '01' }), c190('5102', 50), // extemporâneo: fora
		c100({ NUM_DOC: 4, COD_SIT: '02', _dispensar: true }), // cancelada
		{ REG: 'D100', IND_OPER: '0', COD_SIT: '00', _uf: 'PR' }, { REG: 'D190', CFOP: '1605', VL_ICMS: 10 },
		{ REG: 'C500', IND_OPER: '0', COD_SIT: '00' }, { REG: 'C590', CFOP: '5605', VL_ICMS: 5, VL_ICMS_ST: 0 },
	];

	test('débitos, créditos, ajustes do C197 e do E111, saldo anterior, recolher e obrigações', () => {
		const opcoes = { saldoCredorAnterior: 7, ajustesApuracao: [{ codigo: 'PR000001', descricao: 'Outros débitos', valor: 3 }, { codigo: 'PR020001', descricao: 'Outros créditos', valor: 4 }] };
		const r = blocoE.montar({ ...CTX, opcoes }, cd);
		const [e110] = regs(r.registros, 'E110');
		expect(e110).toMatchObject({
			VL_TOT_DEBITOS: 190, VL_AJ_DEBITOS: 20, VL_TOT_AJ_DEBITOS: 3, VL_ESTORNOS_CRED: 0, VL_TOT_CREDITOS: 125, VL_AJ_CREDITOS: 8,
			VL_TOT_AJ_CREDITOS: 4, VL_ESTORNOS_DEB: 0, VL_SLD_CREDOR_ANT: 7, VL_SLD_APURADO: 69, VL_TOT_DED: 6, VL_ICMS_RECOLHER: 63,
			VL_SLD_CREDOR_TRANSPORTAR: 0, DEB_ESP: 2,
		});
		const e116 = regs(r.registros, 'E116');
		expect(e116.map((x) => [x.COD_OR, x.VL_OR, x.DT_VCTO, x.COD_REC, x.MES_REF])).toEqual([['000', 63, '2026-10-15', '1015', '2026-09'], ['090', 2, '2026-10-15', '1015', '2026-09']]);
		expect(e116.reduce((s, x) => s + x.VL_OR, 0)).toBe(e110.VL_ICMS_RECOLHER + e110.DEB_ESP);
		expect(regs(r.registros, 'E111').map((x) => x.COD_AJ_APUR)).toEqual(['PR000001', 'PR020001']);
		expect(r.bloqueios).toEqual([]);
	});

	test('saldo credor: transporta |saldo| + deduções; sem código de receita bloqueia; dia limitado ao fim do mês', () => {
		const r = blocoE.montar({ ...CTX, opcoes: { saldoCredorAnterior: 500 } }, cd);
		const [e110] = regs(r.registros, 'E110');
		expect(e110.VL_SLD_APURADO).toBe(0);
		expect(e110.VL_ICMS_RECOLHER).toBe(0);
		expect(e110.VL_SLD_CREDOR_TRANSPORTAR).toBe(500 - (190 + 20 - 125 - 8) + 6);
		expect(regs(r.registros, 'E116').map((x) => x.COD_OR)).toEqual(['090']); // só o débito especial
		const sem = blocoE.montar({ ...CTX, parametros: {} }, cd);
		expect(sem.bloqueios.map((b) => b.reg)).toContain('E116');
		expect(sem.avisos.some((a) => /dia de vencimento/.test(a.mensagem))).toBe(true);
		expect(blocoE.vencimento('2026-01-01', 31)).toBe('2026-02-28');
		expect(blocoE.vencimento('2026-12-01', 10)).toBe('2027-01-10');
	});

	test('ajuste com código inválido ou de outra UF bloqueia; IND_BENEFICIO no 021', () => {
		const r = blocoE.montar({ ...CTX, codVer: '021', beneficios: new Map([['PR020001', '2']]), opcoes: { ajustesApuracao: [{ codigo: 'PR120001', valor: 1 }, { codigo: 'SC000001', valor: 1 }, { codigo: 'PR020001', valor: 1 }] } }, cd);
		expect(r.bloqueios.map((b) => b.chave)).toEqual(['PR120001', 'SC000001']);
		expect(regs(r.registros, 'E111')).toEqual([expect.objectContaining({ COD_AJ_APUR: 'PR020001', IND_BENEFICIO: '2' })]);
	});
});

describe('E200 a E250 (ST por UF)', () => {
	test('retenção, devolução e ressarcimento por UF do participante; COD_OR 002 na UF própria e 999 nas demais', () => {
		const cd = [
			c100({ _uf: 'SP' }), c190('6403', 0, { VL_ICMS_ST: 30 }),
			c100({ NUM_DOC: 2 }), c190('5403', 0, { VL_ICMS_ST: 12 }),
			c100({ NUM_DOC: 3, IND_OPER: '0' }), c190('1411', 0, { VL_ICMS_ST: 4 }), c190('1603', 0, { VL_ICMS_ST: 2 }),
		];
		const r = blocoE.montar({ ...CTX, parametros: { ...CTX.parametros, codRecSt: '1112', diaVencSt: 9 }, opcoes: { codigosReceita: { st: { SP: '100099' } } } }, cd);
		expect(regs(r.registros, 'E200').map((x) => x.UF)).toEqual(['PR', 'SP']);
		const [pr, sp] = regs(r.registros, 'E210');
		expect(pr).toMatchObject({ IND_MOV_ST: '1', VL_RETENCAO_ST: 12, VL_DEVOL_ST: 4, VL_RESSARC_ST: 2, VL_OUT_CRED_ST: 0, VL_SLD_DEV_ANT_ST: 6, VL_ICMS_RECOL_ST: 6, VL_SLD_CRED_ST_TRANSPORTAR: 0 });
		expect(sp).toMatchObject({ VL_RETENCAO_ST: 30, VL_ICMS_RECOL_ST: 30 });
		expect(regs(r.registros, 'E250').map((x) => [x.COD_OR, x.VL_OR, x.COD_REC, x.DT_VCTO])).toEqual([['002', 6, '1112', '2026-10-09'], ['999', 30, '100099', '2026-10-09']]);
		expect(r.avisos.some((a) => a.reg === 'E200')).toBe(true); // ST para outra UF sem inscrição informada
	});

	test('UF de substituto sem movimento sai com IND_MOV_ST 0; saldo credor anterior por UF', () => {
		const r = blocoE.montar({ ...CTX, opcoes: { ufsSubstituto: ['SC'], saldosAnteriores: { st: { SC: 15 } } } }, [c100(), c190('5102', 0)]);
		expect(regs(r.registros, 'E210')).toEqual([expect.objectContaining({ IND_MOV_ST: '0', VL_SLD_CRED_ANT_ST: 15, VL_SLD_CRED_ST_TRANSPORTAR: 15 })]);
		expect(regs(r.registros, 'E250')).toEqual([]);
		expect(blocoE.saldosParaProxima(r.apuracao).st).toEqual({ SC: 15 });
	});
});

describe('FCP das saídas na apuração', () => {
	test('já está nos débitos pelo C190: o C191 não soma de novo e um aviso pede o ajuste', () => {
		const c191 = (op, st) => ({ REG: 'C191', VL_FCP_OP: op, VL_FCP_ST: st, VL_FCP_RET: '' });
		const e = blocoE.montar(CTX, [c100({}), c190('5102', 22), c191(2, ''), c190('5401', 0, { VL_ICMS_ST: 10 }), c191('', 1)]);
		expect(e.registros.find((r) => r.REG === 'E110').VL_TOT_DEBITOS).toBe(22);
		const texto = e.avisos.map((a) => a.mensagem).join('\n');
		expect(texto).toMatch(/incluem R\$ 2,00 de FCP/);
		expect(texto).toMatch(/inclui R\$ 1,00 de FCP de ST/);
		expect(blocoE.montar(CTX, [c100({ IND_OPER: '0' }), c190('1102', 14), c191(2, '')]).avisos.some((a) => /FCP/.test(a.mensagem))).toBe(false);
	});
});

describe('E300 a E316 (DIFAL/FCP)', () => {
	test('C101: DIFAL e FCP do destino na UF do destinatário (sem trocar pelo FCP próprio); remetente na UF própria', () => {
		const cd = [
			c100({ _uf: 'SP' }), { REG: 'C101', VL_FCP_UF_DEST: 10, VL_ICMS_UF_DEST: 50, VL_ICMS_UF_REM: 0 }, c190('6108', 0),
			c100({ _uf: 'BA', NUM_DOC: 2 }), { REG: 'C101', VL_FCP_UF_DEST: 0, VL_ICMS_UF_DEST: 20, VL_ICMS_UF_REM: 3 }, c190('6108', 0),
		];
		const r = blocoE.montar({ ...CTX, parametros: { ...CTX.parametros, codRecDifal: '100102', codRecFcp: '100137', diaVencDifal: 20 } }, cd);
		expect(regs(r.registros, 'E300').map((x) => x.UF)).toEqual(['BA', 'PR', 'SP']);
		const [ba, pr, sp] = regs(r.registros, 'E310');
		expect(sp).toMatchObject({ IND_MOV_FCP_DIFAL: '1', VL_TOT_DEBITOS_DIFAL: 50, VL_RECOL_DIFAL: 50, VL_TOT_DEB_FCP: 10, VL_RECOL_FCP: 10 });
		expect(ba).toMatchObject({ VL_TOT_DEBITOS_DIFAL: 20, VL_TOT_DEB_FCP: 0 });
		expect(pr).toMatchObject({ VL_TOT_DEBITOS_DIFAL: 3, VL_TOT_DEB_FCP: 0 });
		const e316 = regs(r.registros, 'E316');
		expect(e316.map((x) => [x.COD_OR, x.VL_OR, x.COD_REC, x.DT_VCTO])).toEqual([
			['000', 20, '100102', '2026-10-20'], ['000', 3, '100102', '2026-10-20'], ['000', 50, '100102', '2026-10-20'], ['006', 10, '100137', '2026-10-20'],
		]);
	});
});

describe('E500 a E520 (IPI)', () => {
	test('só com a apuração do IPI; valor contábil em todos os CST; débitos 5/6, créditos 1/2/3', () => {
		const cd = [
			c100({ _ipi: [{ cfop: '5101', cstIpi: '50', vlCont: 1100, bc: 1000, ipi: 100 }, { cfop: '5101', cstIpi: '52', vlCont: 300, bc: 0, ipi: 0 }] }),
			c100({ NUM_DOC: 2, IND_OPER: '0', _ipi: [{ cfop: '1101', cstIpi: '00', vlCont: 550, bc: 500, ipi: 50 }] }),
		];
		expect(regs(blocoE.montar(CTX, cd).registros, 'E500')).toEqual([]);
		const r = blocoE.montar({ ...CTX, opcoes: { apuracaoIpi: true, saldosAnteriores: { ipi: 10 }, ajustesIpi: [{ indAj: '0', codigo: '199', valor: 5, descricao: 'Outros' }] } }, cd);
		expect(regs(r.registros, 'E510').map((x) => [x.CFOP, x.CST_IPI, x.VL_CONT_IPI, x.VL_IPI])).toEqual([['1101', '00', 550, 50], ['5101', '50', 1100, 100], ['5101', '52', 300, 0]]);
		expect(regs(r.registros, 'E520')[0]).toMatchObject({ VL_SD_ANT_IPI: 10, VL_DEB_IPI: 100, VL_CRED_IPI: 50, VL_OD_IPI: 5, VL_OC_IPI: 0, VL_SC_IPI: 0, VL_SD_IPI: 45 });
		expect(regs(r.registros, 'E530')).toHaveLength(1);
	});
});

describe('bloco H', () => {
	const inv = (x = {}) => ({ FILIAL: 1, CODIGO: 3, DATA_FINAL: '2026-08-31', SITUACAO: 'E', itens: [{ PRODUTO: 10, QUANTIDADE: 24, CUSTO_DIGIT: 2.5 }, { PRODUTO: 11, QUANTIDADE: 0, CUSTO_DIGIT: 9 }, { PRODUTO: 12, QUANTIDADE: 3, CUSTO_DIGIT: 1.333333 }], ...x });
	const b0 = { unidInv: new Map([['P10', 'UN'], ['P12', 'KG']]), contas: new Map([[38, '01.01.004.008']]) };

	test('H005/H010 com a unidade do 0200 e a conta do 0500; sem H020 no motivo 01', async () => {
		const ref = new Referencias();
		const r = await blocoH.montar({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', opcoes: { inventario: 3, contaInventario: 38 }, inventario: inv() }, ref, {}, blocoC.normalizarCst);
		blocoH.completar(r.registros, b0);
		expect(r.bloqueios).toEqual([]);
		expect(regs(r.registros, 'H005')).toEqual([{ REG: 'H005', DT_INV: '2026-08-31', VL_INV: 64, MOT_INV: '01' }]);
		expect(regs(r.registros, 'H010').map((x) => [x.COD_ITEM, x.UNID, x.QTD, x.VL_ITEM, x.COD_CTA])).toEqual([['P10', 'UN', 24, 60, '01.01.004.008'], ['P12', 'KG', 3, 4, '01.01.004.008']]);
		expect(regs(r.registros, 'H020')).toEqual([]);
		expect([...ref.itens.keys()]).toEqual(['P10', 'P12']);
		expect([...ref.contas]).toEqual([38]);
	});

	test('H020 só nos motivos 02 a 05, com o CST da última operação do item', async () => {
		const dados = { notas: [{ DATA_SAIDA_ENTRADA: '2026-09-02', itens: [{ PRODUTO: 10, CST: '060' }] }, { DATA_SAIDA_ENTRADA: '2026-09-10', itens: [{ PRODUTO: 10, CST: '000' }] }] };
		const r = await blocoH.montar({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', opcoes: { inventario: 3, motivoInventario: '02', contaInventario: 38, aliquotaInterna: 19.5 }, inventario: inv({ DATA_FINAL: '2026-09-15' }) }, new Referencias(), dados, blocoC.normalizarCst);
		const lista = r.registros.map((x) => x.REG);
		expect(lista).toEqual(['H005', 'H010', 'H020', 'H010']);
		expect(regs(r.registros, 'H020')[0]).toEqual({ REG: 'H020', CST_ICMS: '000', BC_ICMS: 2.5, VL_ICMS: 0.49 });
		expect(r.avisos.some((a) => a.reg === 'H020' && a.chave === 'P12')).toBe(true);
	});

	test('fevereiro sem inventário: H005 de 31/12 com valor zero; prazo de 2 meses; não encerrado; perfil A sem conta', async () => {
		const fev = await blocoH.montar({ filial: 1, dtIni: '2027-02-01', dtFin: '2027-02-28', opcoes: {} }, new Referencias(), {});
		expect(fev.registros).toEqual([{ REG: 'H005', DT_INV: '2026-12-31', VL_INV: 0, MOT_INV: '01' }]);
		const velho = await blocoH.montar({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', opcoes: { inventario: 3, contaInventario: 38 }, inventario: inv({ DATA_FINAL: '2026-06-30' }) }, new Referencias(), {});
		expect(velho.bloqueios.map((b) => b.mensagem).join()).toMatch(/segundo mês seguinte/);
		const dez = await blocoH.montar({ filial: 1, dtIni: '2027-02-01', dtFin: '2027-02-28', opcoes: { inventario: 3, contaInventario: 38 }, inventario: inv({ DATA_FINAL: '2026-12-31' }) }, new Referencias(), {});
		expect(dez.bloqueios).toEqual([]);
		expect(regs(dez.registros, 'H005')[0].DT_INV).toBe('2026-12-31');
		const aberto = await blocoH.montar({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', opcoes: { inventario: 3 }, inventario: inv({ SITUACAO: 'A' }) }, new Referencias(), {});
		expect(aberto.bloqueios[0].mensagem).toMatch(/não foi encerrado/);
		const semConta = await blocoH.montar({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', opcoes: { inventario: 3 }, inventario: inv() }, new Referencias(), {});
		expect(semConta.bloqueios[0].mensagem).toMatch(/conta contábil do inventário/);
		const perfilC = await blocoH.montar({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', opcoes: { inventario: 3, perfil: 'C' }, inventario: inv() }, new Referencias(), {});
		expect(perfilC.bloqueios).toEqual([]);
	});

	describe('produtos com ST (motivo 06)', () => {
		const medias = (x = {}) => new Map([[10, { icms: 30.6, base_st: 200, st: 5.4, fcp: 0, cobre: true, semValor: [], semNenhum: false, ...x }]]);
		const montar = (x = {}, opcoes = {}) => blocoH.montar({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', opcoes: { inventarioSt: 3, contaInventario: 38, ...opcoes }, inventarioSt: inv(), mediasSt: medias(), ...x }, new Referencias(), {}, blocoC.normalizarCst);

		test('H005 da véspera do período, só com os produtos do regime e um H030 por item', async () => {
			const r = await montar();
			expect(r.bloqueios).toEqual([]);
			expect(r.registros).toEqual([
				{ REG: 'H005', DT_INV: '2026-08-31', VL_INV: 60, MOT_INV: '06' }, expect.objectContaining({ REG: 'H010', COD_ITEM: 'P10', QTD: 24, VL_ITEM: 60 }),
				{ REG: 'H030', VL_ICMS_OP: 30.6, VL_BC_ICMS_ST: 200, VL_ICMS_ST: 5.4, VL_FCP: 0 },
			]);
			expect(r.resumo).toMatchObject({ inventario: null, st: { inventario: 3, itens: 1, valor: 60, fora: 1 } });
			const e = new Escritor(leiaute.doArquivo('020'));
			blocoH.completar(r.registros, b0);
			e.bloco('0', [{ REG: '0000' }]);
			e.bloco('H', r.registros);
			expect((e.erros || []).filter((x) => /^H/.test(x.reg))).toEqual([]);
		});

		test('sai junto com o inventário do motivo 01', async () => {
			const r = await montar({ inventario: inv() }, { inventario: 3 });
			expect(regs(r.registros, 'H005').map((x) => x.MOT_INV)).toEqual(['01', '06']);
			expect(regs(r.registros, 'H030')).toHaveLength(1);
			const fev = await blocoH.montar({ filial: 1, dtIni: '2027-02-01', dtFin: '2027-02-28', opcoes: { inventarioSt: 3, contaInventario: 38 }, inventarioSt: inv({ DATA_FINAL: '2027-01-31' }), mediasSt: medias() }, new Referencias(), {});
			expect(regs(fev.registros, 'H005').map((x) => [x.DT_INV, x.MOT_INV])).toEqual([['2026-12-31', '01'], ['2027-01-31', '06']]);
		});

		test('outra data, inventário aberto e perfil A sem conta impedem', async () => {
			const texto = async (...x) => (await montar(...x)).bloqueios.map((b) => b.mensagem).join();
			expect(await texto({ inventarioSt: inv({ DATA_FINAL: '2026-09-30' }) })).toMatch(/tem de ser de 31\/08\/2026.*é de 30\/09\/2026/);
			expect(await texto({ inventarioSt: inv({ SITUACAO: 'A' }) })).toMatch(/não foi encerrado/);
			expect(await texto({}, { contaInventario: null })).toMatch(/conta contábil/);
			expect(await texto({}, { contaInventario: null, perfil: 'C' })).toBe('');
		});

		test('compra sem valor, estoque não coberto e nenhum produto com ST só avisam', async () => {
			const avisos = async (m) => (await montar({ mediasSt: m })).avisos.map((a) => `${a.reg} ${a.mensagem}`).join();
			expect(await avisos(medias({ semNenhum: true, icms: 0 }))).toMatch(/H030.*médias zeradas/);
			expect(await avisos(medias({ semValor: [12] }))).toMatch(/ficaram fora da média/);
			expect(await avisos(medias({ cobre: false }))).toMatch(/não cobrem o estoque/);
			const nenhum = await montar({ mediasSt: new Map() });
			expect(nenhum.registros).toEqual([{ REG: 'H005', DT_INV: '2026-08-31', VL_INV: 0, MOT_INV: '06' }]);
			expect(nenhum.avisos[0].mensagem).toMatch(/não tem produto com ST/);
		});
	});
});

describe('bloco 1', () => {
	const ctx1 = { filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', codVer: '020', parametros: { codRec1926: '2020', diaVencIcms: 12 } };

	test('1010 sem formulário: IND_FORM N, nenhum 1700, sem 1900 quando o C197 não é de apuração em separado', async () => {
		const r = await bloco1.montar({ ...ctx1, opcoes: {} }, [c100(), c190('5102', 1), c197('PR10000001', 5)]);
		expect(r.registros.map((x) => x.REG)).toEqual(['1010']);
		expect(r.registros[0]).toMatchObject({ IND_FORM: 'N', IND_VA: 'N', IND_EXP: 'N' });
	});

	test('1700/1710 por série com as canceladas em faixas e as inutilizações dentro da faixa', async () => {
		const cd = [
			c100({ COD_MOD: '01', SER: '2', NUM_DOC: 10 }), c100({ COD_MOD: '01', SER: '2', NUM_DOC: 11, COD_SIT: '02', _dispensar: true }),
			c100({ COD_MOD: '01', SER: '2', NUM_DOC: 12, COD_SIT: '02', _dispensar: true }), c100({ COD_MOD: '01', SER: '2', NUM_DOC: 20 }),
			c100({ COD_MOD: '01', SER: '3', NUM_DOC: 5 }),
		];
		const inutilizacoes = [{ SERIE: '2', MODELO: '01', NUM_INICIO: 15, NUM_FIM: 16 }, { SERIE: '2', MODELO: '01', NUM_INICIO: 30, NUM_FIM: 30 }];
		const r = await bloco1.montar({ ...ctx1, opcoes: { documentosPapel: [{ codDisp: '04', modelo: '01', serie: '2', numAut: '123456' }] }, inutilizacoes }, cd);
		expect(r.registros.map((x) => [x.REG, x.NUM_DOC_INI, x.NUM_DOC_FIN])).toEqual([['1010', undefined, undefined], ['1700', 10, 20], ['1710', 11, 12], ['1710', 15, 16]]);
		expect(r.registros[0].IND_FORM).toBe('S');
		expect(r.avisos.some((a) => a.reg === '1710' && /fora da faixa/.test(a.mensagem))).toBe(true);
		expect(bloco1.faixas([5, 3, 4, 9, 9])).toEqual([[3, 5], [9, 9]]);
	});

	test('1900–1926 só com C197 de 4º caractere 3 a 8: transferências nos campos certos, 1921 e 1926', async () => {
		const cd = [c100(), c190('5102', 100), c197('PR23000001', 40), c100({ NUM_DOC: 2, IND_OPER: '0' }), c190('1102', 1), c197('PR53000002', 15)];
		const r = await bloco1.montar({ ...ctx1, opcoes: { subApuracoes: { 3: { descricao: 'Decreto X', ajustes: [{ codigo: 'PR040001', descricao: 'Dedução', valor: 5 }] } } } }, cd);
		expect(r.registros.map((x) => x.REG)).toEqual(['1010', '1900', '1910', '1920', '1921', '1926']);
		expect(regs(r.registros, '1920')[0]).toMatchObject({ VL_TOT_TRANSF_DEBITOS_OA: 40, VL_TOT_TRANSF_CREDITOS_OA: 15, VL_SLD_APURADO_OA: 25, VL_TOT_DED: 5, VL_ICMS_RECOLHER_OA: 20 });
		expect(regs(r.registros, '1926')[0]).toMatchObject({ COD_OR: '000', VL_OR: 20, COD_REC: '2020', DT_VCTO: '2026-10-12' });
		expect(r.bloqueios).toEqual([]);
	});
});

/* ---------------------------------------------------------------- motor completo e validação */

const CHAVE_T = '41260911222333000181550020000012341000012345';
function nota(x = {}) {
	return {
		CODIGO: 1, FILIAL: 1, ID_SERIE: 4, NUMERO_NF: 1234, CHAVE_NFE: CHAVE_T, SITUACAO_NFE: 'A', CANCELADA: 'N', TRANSACAO: 5, CLI_FOR: 'F', CODIGO_CLI_FOR: 8,
		ESTADO_CLI_FOR: 'SP', CFOP: '1.102', FORMA_PAGAMENTO: 2, PRAZO_MEDIO: 30, TOTAL_NF: 0, FRETE: 'F', DATA_EMISSAO: '2026-08-30', DATA_SAIDA_ENTRADA: '2026-09-02',
		TRAT_TRIBUT: '000', MODELO: '55', ORIGEM: 'T', SERIE_CADASTRO: '1', ENT_SAI: 'E', TIPO_TRANS: 'C', itens: [], servicos: [], dis: [], referenciadas: [], ...x,
	};
}
function item(x = {}) {
	return {
		ID_MVTO: 100, CHAVE_MVTO: 1, ITEM: 1, PRODUTO: 10, UNIDADE_XML: 'UN', FATOR_QTDE: 1, QUANTIDADE: 10, VALOR_DESCONTO: 0, TOTAL: 100, CFOP: '1.102', CST: '000',
		CST_IPI: '', ALIQ_ICMS: 12, CST_PIS: '50', ALIQ_PIS: 1.65, CST_COFINS: '50', ALIQ_COFINS: 7.6, OUTRAS_DESP: 0, FRETE: 0, SEGURO: 0, CREDITAR_ICMS: 'S',
		CREDITAR_ICMSST: 'S', CREDITAR_IPI: 'S', CREDITAR_ICMSST_OUTRAS_DESPESAS: 'N', CREDITAR_IPI_OUTRAS_DESPESAS: 'N', SIGLA: 'UN', FATOR_CADASTRO: 1,
		BASE_ICMS: 100, VALOR_ICMS: 12, BASE_SUBST: 0, VALOR_SUBST: 0, BASE_IPI: 0, VALOR_IPI: 0, BASE_PIS: 100, VALOR_PIS: 1.65, BASE_COFINS: 100, VALOR_COFINS: 7.6,
		VALOR_FCP: 0, VALOR_FCPST: 0, VL_ICMS_UF_DEST: 0, VL_ICMS_UF_REM: 0, VL_FCP_UF_DEST: 0, IBS_CBS: 0, ...x,
	};
}
const dadosCom = (notas) => ({ empresa: { ESTADO: 'PR', REGIME_TRIBUT: 'N', LUCRO: 'R' }, notas, ctes: [], creditos: new Map(), beneficios: new Map(), recuperacao: [] });

let consultas;
function responder(sql, { replacements = {} } = {}) {
	consultas.push(sql);
	if (/FROM demo_principal\.empresas/.test(sql)) return [{ FILIAL: 1, RAZAO_SOCIAL: 'Empresa Teste', NOME_FANTASIA: 'Teste', CNPJ: '11222333000181', INSCRICAO: '9012345678', ESTADO: 'PR', COD_CIDADE_IBGE: 4115200, CEP: '87000000', ENDERECO: 'Rua A', NUMERO: '1', BAIRRO: 'Centro', SPED_PERFIL_EMPRESA: 'A', NOME_CON: 'Contador', CPF_CON: '52998224725', CRC_CON: 'PR1', EMA_CON: 'c@x.com', COD_CIDCON_IBGE: '4115200' }];
	if (/cad_clie/.test(sql)) return [{ CODIGO: 1, NOME: 'Cliente', FIS_JUR: 'J', DOC: '11444777000161', IE: '', PAIS: '1058', ESTADO: 'SP', COD_CIDADE_IBGE: 3550308, ENDERECO: 'Rua', NUMERO: '1', BAIRRO: 'B' }].filter((c) => replacements.lote.includes(c.CODIGO));
	if (/cad_forn/.test(sql)) return [8, 9].map((c) => ({ CODIGO: c, NOME: `Fornecedor ${c}`, FIS_JUR: 'J', DOC: c === 9 ? '' : '11444777000161', IE: '123', PAIS: '1058', ESTADO: 'SP', COD_CIDADE_IBGE: 3550308, ENDERECO: 'Av', NUMERO: '2', BAIRRO: 'C' })).filter((c) => replacements.lote.includes(c.CODIGO));
	if (/FROM demo_publico\.cad_prod/.test(sql)) return [{ CODIGO: 10, DESCRICAO: 'Parafuso', TIPO: 0, CEST: '', NCM: '73181500', EX: '' }];
	if (/unid_prod U LEFT JOIN/.test(sql)) return [{ PRODUTO: 10, ITEM: 1, SIGLA: 'UN', FATOR_QTDE: 1, FATOR_VAL: 1, PADR_ENT: 'N', CODIGO_BARRAS: '', DESCRICAO: 'Unidade' }];
	if (/transacoes WHERE FILIAL/.test(sql)) return [{ CODIGO: 5, NATUREZA: 'Compra' }];
	if (/plano_contabil/.test(sql)) return [{ CODIGO: 38, NOME: 'Estoque de revenda', ANA_SIN: 'A', NIVEL: 3, COD_CONTABIL: '01.01.004.008', TIPO_CONTA: 'A', DATA_CADASTRO: '2017-02-13', DATA_ALTERACAO: null }];
	return [];
}
const PARAMETROS = { codRecIcms: '1015', diaVencIcms: 10, perfil: 'A' };
const SEM_PENDENCIAS = { notas: 0, ctes: 0, noEspelho: 3 };

describe('motor completo', () => {
	beforeEach(() => {
		consultas = [];
		principal.query.mockReset();
		principal.query.mockImplementation(async (sql, opcoes) => responder(sql, opcoes));
	});

	test('FCP: C191 no arquivo sem erros do escritor; leiaute antigo no banco (sem o C191) pede o script', async () => {
		const ctx = { filial: 1, ano: 2026, mes: 9, parametros: PARAMETROS, opcoes: {} };
		const dados = () => dadosCom([nota({ itens: [item({ VALOR_FCP: 2 })] })]);
		const r = await motor.gerar({ ...ctx, leiaute: leiaute.doArquivo('020'), dados: dados() });
		expect(r.erros).toEqual([]);
		const ls = r.texto.split('\r\n');
		expect(ls[ls.findIndex((l) => l.startsWith('|C190|')) + 1]).toBe('|C191|2,00|||');
		expect(ls.find((l) => l.startsWith('|E110|'))).toMatch(/^\|E110\|0,00\|0,00\|0,00\|0,00\|14,00\|/);
		const antigo = leiaute.doArquivo('020');
		antigo.registros.delete('C191');
		await expect(motor.gerar({ ...ctx, leiaute: antigo, dados: dados() })).rejects.toThrow(/C191.*script_sped_leiaute/);
	});

	test('arquivo com E, H e 1 sem erros; E110 fecha com o C190; 0500 e H010 com a unidade do 0200; só SELECT', async () => {
		const dados = dadosCom([
			nota({ itens: [item()] }),
			nota({ CODIGO: 2, NUMERO_NF: 77, ENT_SAI: 'S', ORIGEM: 'P', CLI_FOR: 'C', CODIGO_CLI_FOR: 1, CHAVE_NFE: '41260911222333000181550010000000771000000771', CFOP: '5.102', FRETE: 'C', itens: [item({ CFOP: '5.102', VALOR_ICMS: 30, BASE_ICMS: 100, ALIQ_ICMS: 30 })] }),
		]);
		const inventario = { FILIAL: 1, CODIGO: 3, DATA_FINAL: '2026-08-31', SITUACAO: 'E', itens: [{ PRODUTO: 10, QUANTIDADE: 5, CUSTO_DIGIT: 4 }] };
		const r = await motor.gerar({ filial: 1, ano: 2026, mes: 9, leiaute: leiaute.doArquivo('020'), dados, parametros: PARAMETROS, inventario, opcoes: { inventario: 3, contaInventario: 38 } });
		expect(r.erros).toEqual([]);
		expect(r.bloqueios).toEqual([]);
		const ls = r.texto.split('\r\n').filter(Boolean);
		expect(ls.find((l) => l.startsWith('|E110|'))).toBe('|E110|30,00|0,00|0,00|0,00|12,00|0,00|0,00|0,00|0,00|18,00|0,00|18,00|0,00|0,00|');
		expect(ls.find((l) => l.startsWith('|E116|'))).toBe('|E116|000|18,00|10102026|1015|||||092026|');
		expect(ls.find((l) => l.startsWith('|0500|'))).toBe('|0500|13022017|01|A|4|01.01.004.008|Estoque de revenda|');
		expect(ls.find((l) => l.startsWith('|H005|'))).toBe('|H005|31082026|20,00|01|');
		expect(ls.find((l) => l.startsWith('|H010|'))).toBe('|H010|P10|UN|5,000|4,000000|20,00|0|||01.01.004.008||');
		expect(ls.find((l) => l.startsWith('|1010|'))).toBe('|1010|N|N|N|N|N|N|N|N|N|N|N|N|N|');
		expect(ls.find((l) => l.startsWith('|H001|'))).toBe('|H001|0|');
		expect(ls.find((l) => l.startsWith('|9900|E110|'))).toBe('|9900|E110|1|');
		expect(ls[ls.length - 1]).toBe(`|9999|${ls.length}|`);
		expect(consultas.every((s) => /^\s*SELECT/i.test(s))).toBe(true);
	});

	test('validação: bloqueios (sincronização, chave, CFOP, CST, participante sem documento, erro do escritor) e avisos', async () => {
		const dados = dadosCom([
			nota({ CODIGO: 1, CHAVE_NFE: '41260911222333000181550020000012341000012340', itens: [item({ CFOP: '5.102' })] }), // DV errado + CFOP de saída
			nota({ CODIGO: 2, NUMERO_NF: 9, CODIGO_CLI_FOR: 9, CHAVE_NFE: CHAVE_T, itens: [item({ CST: '' }), item({ ITEM: 2, CST: '099' })] }), // fornecedor sem CNPJ
		]);
		const r = await motor.gerar({ filial: 1, ano: 2026, mes: 9, leiaute: leiaute.doArquivo('020'), dados, parametros: PARAMETROS });
		const v = await validacao.verificar({ filial: 1, pendentes: { notas: 2, ctes: 0, noEspelho: 2 } }, r);
		const textos = v.bloqueios.map((b) => b.mensagem).join('\n');
		expect(textos).toMatch(/Período não sincronizado: 2 nota\(s\)/);
		expect(textos).toMatch(/Chave de acesso inválida/);
		expect(textos).toMatch(/CFOP de saída numa nota de entrada/);
		expect(textos).toMatch(/CST do ICMS inválido/);
		expect(textos).toMatch(/sem CPF\/CNPJ/);
		expect(v.avisos.map((a) => a.mensagem).join('\n')).toMatch(/Item sem o CST do ICMS/);
		expect(v.bloqueios.every((b) => b.grupo && !/cad_|_principal|espelho\b.*tabela/.test(b.mensagem))).toBe(true);
		const ok = await validacao.verificar({ filial: 1, pendentes: SEM_PENDENCIAS }, await motor.gerar({ filial: 1, ano: 2026, mes: 9, leiaute: leiaute.doArquivo('020'), dados: dadosCom([nota({ itens: [item()] })]), parametros: PARAMETROS }));
		expect(ok.bloqueios).toEqual([]);
		expect(validacao.chaveValida(CHAVE_T)).toBe(true);
	});

	test('validação: nota sem CFOP no cabeçalho bloqueia; própria não transmitida só avisa', async () => {
		const r = { registros: [], avisos: [], bloqueios: [], erros: [], dados: { notas: [], ctes: [] },
			resumo: { excluidas: { 'nota sem CFOP': 3, 'nota própria não transmitida': 1, 'modelo 99 fora do SPED Fiscal': 5 } } };
		const v = await validacao.verificar({ filial: 1, pendentes: SEM_PENDENCIAS }, r);
		expect(v.bloqueios.map((b) => b.mensagem)).toEqual([expect.stringMatching(/^3 nota\(s\) sem o CFOP no cabeçalho/)]);
		expect(v.avisos.map((a) => a.mensagem).join('\n')).toMatch(/1 nota\(s\) própria\(s\) ainda não transmitida/);
		expect(v.avisos.map((a) => a.mensagem).join('\n')).not.toMatch(/modelo 99/);
	});
});
