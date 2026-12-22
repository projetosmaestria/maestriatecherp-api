/*
 * Testes do bloco G do SPED Fiscal (CIAP; etapa 4a, services/sped_fiscal/blocoG.js e docs/sped_fiscal/ciap.md), sem banco:
 *   - índice de participação: tributadas + exportação sobre o total, devoluções abatidas, cancelada e extemporânea fora;
 *   - G110/G125/G130/G140 na entrada, no saldo inicial, na última parcela e na alienação; hierarquia e campos no escritor;
 *   - crédito no E111 e no E110; sem código, sem conta, sem centro ou sem nota bloqueia; opção desligada não gera nada;
 *   - 0300, 0305 e 0600 no bloco 0; marcação das parcelas ao transmitir.
 * Rodar: npx jest test/sped_fiscal/blocoG
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined,
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));

const principal = require('../../databases/sq_principal');
const blocoG = require('../../services/sped_fiscal/blocoG');
const blocoE = require('../../services/sped_fiscal/blocoE');
const bloco0 = require('../../services/sped_fiscal/bloco0');
const { Referencias } = require('../../services/sped_fiscal/referencias');
const { Escritor } = require('../../services/sped_fiscal/escritor');
const leiaute = require('../../services/sped_fiscal/leiaute');

const regs = (lista, reg) => lista.filter((x) => x.REG === reg);
const CHAVE = '41260912345678000195550010000000771000000777';
const doc = (x = {}) => ({ REG: 'C100', COD_SIT: '00', ...x });
const c190 = (cfop, cst, opr, icms) => ({ REG: 'C190', CFOP: cfop, CST_ICMS: cst, VL_OPR: opr, VL_ICMS: icms });
const CD = [
	doc(), c190('5102', '000', 700, 126), c190('5102', '040', 200, 0), c190('5405', '060', 100, 0),
	doc(), c190('7101', '041', 100, 0),
	doc(), c190('1202', '000', 100, 18), // devolução de venda
	doc(), c190('1102', '000', 999, 100), c190('5152', '000', 999, 100), // compra e transferência: fora
	doc({ COD_SIT: '02', _dispensar: true }), c190('5102', '000', 500, 90),
	doc({ COD_SIT: '01' }), c190('5102', '000', 500, 90),
];
const CTX = { filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', ufPropria: 'PR', opcoes: {}, parametros: { ajusteCiap: 'PR020021' } };
const mov = (x = {}) => ({
	ID: 11, ID_CIAP: 5, COD_BEM: 'P10', DT_MOV: '2026-09-10', TIPO_MOV: 'IM', NUM_PARC: 1, VALOR_PARC_ICMS: 20, VALOR_PARC_DIFAL: 5, ID_PRODUTO: 10, TOTAL_PARCELAS: 48,
	VALOR_ICMS_TOTAL: 960, VALOR_DIFAL: 240, ID_NOTA: 77, NUMERO_NF: 77, CHAVE_NFE: CHAVE, ID_FORNECEDOR: 3, QUANTIDADE: 1, ITEM: 1, UNIDADE: 'UN', DATA_EMISSAO: '2026-09-08',
	DATA_ENTRADA: '2026-09-10', DESCRICAO: 'TORNO CNC', CONTA: 38, CENTRO: 4, CENTRO_NOME: 'Produção', CENTRO_CADASTRO: '2020-01-01', JA_ESCRITURADO: 0, NOTA_MOV: 77, ...x,
});
const NOTAS = [
	{ CODIGO: 77, NUMERO_NF: 77, CHAVE_NFE: CHAVE, CLI_FOR: 'F', CODIGO_CLI_FOR: 3, DATA_EMISSAO: '2026-09-08', ORIGEM: 'T', SERIE_CADASTRO: '1', MODELO: '55', ENT_SAI: 'E' },
	{ CODIGO: 90, NUMERO_NF: 501, CHAVE_NFE: CHAVE, CLI_FOR: 'C', CODIGO_CLI_FOR: 8, DATA_EMISSAO: '2026-09-20', ORIGEM: 'P', SERIE_CADASTRO: '1', MODELO: '55', ENT_SAI: 'S' },
];
const ITENS = [{ CHAVE_MVTO: 77, ITEM: 1, PRODUTO: 10, QUANTIDADE: 1, UNIDADE: 'UN' }, { CHAVE_MVTO: 90, ITEM: 2, PRODUTO: 10, QUANTIDADE: 1, UNIDADE: 'UN' }];
const ciap = (movimentos, x = {}) => ({ movimentos, notas: NOTAS, itens: ITENS, semParcelas: 0, ...x });
const gerar = async (movimentos, x = {}) => {
	const ref = new Referencias();
	const g = await blocoG.montar({ ...CTX, ...x, ciap: ciap(movimentos, x.dados) }, ref, CD);
	return { g, ref };
};
const errosEscritor = (registros) => {
	const e = new Escritor(leiaute.doArquivo('020'));
	e.bloco('0', [{ REG: '0000' }]);
	e.bloco('G', registros);
	return (e.erros || []).filter((x) => /^G/.test(x.reg));
};

test('índice de participação: exportação + tributadas sobre o total, com a devolução abatida', () => {
	const i = blocoG.indiceParticipacao(CD);
	expect(i).toMatchObject({ tributadas: 600, exportacao: 100, total: 1000, devolucoes: 100, indice: 0.7 });
	expect(i.classes).toMatchObject({ isentas: 200, st: 100 });
	expect(blocoG.indiceParticipacao([])).toMatchObject({ total: 0, indice: 0 });
});

test('entrada do bem: IM com nota e item, crédito no E111 e no E110', async () => {
	const { g, ref } = await gerar([mov()]);
	expect(g.registros.map((r) => r.REG)).toEqual(['G110', 'G125', 'G130', 'G140']);
	expect(g.registros[0]).toMatchObject({ SALDO_IN_ICMS: 0, SOM_PARC: 25, VL_TRIB_EXP: 700, VL_TOTAL: 1000, IND_PER_SAI: 0.7, ICMS_APROP: 17.5, SOM_ICMS_OC: 0 });
	expect(g.registros[1]).toMatchObject({ COD_IND_BEM: 'P10', DT_MOV: '2026-09-10', TIPO_MOV: 'IM', VL_IMOB_ICMS_OP: 960, VL_IMOB_ICMS_DIF: 240, NUM_PARC: 1, VL_PARC_PASS: 25 });
	expect(g.registros[2]).toMatchObject({ IND_EMIT: '1', COD_PART: 'F3', COD_MOD: '55', SERIE: '001', NUM_DOC: 77, DT_DOC: '2026-09-08' });
	expect(g.registros[3]).toMatchObject({ COD_ITEM: 'P10', QTDE: 1, UNID: 'UN', VL_ICMS_OP_APLICADO: 960, VL_ICMS_DIF_APLICADO: 240 });
	expect(errosEscritor(g.registros)).toEqual([]);
	expect(g.bloqueios).toEqual([]);
	expect(g.ajuste).toMatchObject({ codigo: 'PR020021', valor: 17.5 });
	expect([...ref.participantes.keys()]).toEqual(['F3']);
	expect([...ref.itens.keys()]).toEqual(['P10']);
	const e = blocoE.montar({ ...CTX, codVer: '020', opcoes: { ajustesApuracao: [g.ajuste] }, parametros: {} }, []);
	expect(regs(e.registros, 'E110')[0].VL_TOT_AJ_CREDITOS).toBe(17.5);
	expect(regs(e.registros, 'E111')[0].COD_AJ_APUR).toBe('PR020021');
});

test('saldo inicial: data no 1º dia; nota só enquanto o bem não foi em SPED transmitido; SI do desktop no mês da compra vira IM', async () => {
	const antigo = { DATA_ENTRADA: '2025-01-05', DATA_EMISSAO: '2025-01-05', TIPO_MOV: 'SI', NUM_PARC: 21, DT_MOV: '2026-09-01' };
	const novo = await gerar([mov(antigo)]);
	expect(novo.g.registros.map((r) => r.REG)).toEqual(['G110', 'G125', 'G130', 'G140']);
	expect(novo.g.registros[0].SALDO_IN_ICMS).toBe(1200);
	expect(novo.g.registros[1]).toMatchObject({ TIPO_MOV: 'SI', DT_MOV: '2026-09-01' });
	const usado = await gerar([mov({ ...antigo, JA_ESCRITURADO: 1 })]);
	expect(usado.g.registros.map((r) => r.REG)).toEqual(['G110', 'G125']);
	const desktop = await gerar([mov({ TIPO_MOV: 'SI', DT_MOV: '2026-09-01' })]);
	expect(desktop.g.registros[1]).toMatchObject({ TIPO_MOV: 'IM', DT_MOV: '2026-09-10' });
});

test('última parcela: SI com a parcela e BA sem valores', async () => {
	const { g } = await gerar([mov({ DATA_ENTRADA: '2022-10-05', TIPO_MOV: 'SI', NUM_PARC: 48, JA_ESCRITURADO: 1, VALOR_PARC_ICMS: 20.4 })]);
	const [si, ba] = regs(g.registros, 'G125');
	expect(si).toMatchObject({ TIPO_MOV: 'SI', NUM_PARC: 48 });
	expect(ba).toMatchObject({ TIPO_MOV: 'BA', NUM_PARC: '', VL_PARC_PASS: '', VL_IMOB_ICMS_OP: '' });
	expect(g.avisos.some((a) => /centavos/.test(a.mensagem))).toBe(true);
	expect(errosEscritor(g.registros)).toEqual([]);
});

test('alienação: SI sem parcela e AT com a nota de saída; sem a nota bloqueia', async () => {
	const at = { ID: 12, TIPO_MOV: 'AT', NUM_PARC: 0, VALOR_PARC_ICMS: 0, VALOR_PARC_DIFAL: 0, DT_MOV: '2026-09-20', DATA_ENTRADA: '2025-01-05', JA_ESCRITURADO: 1 };
	const { g } = await gerar([mov({ ...at, NOTA_MOV: 90 })]);
	expect(g.registros.map((r) => r.REG)).toEqual(['G110', 'G125', 'G125', 'G130', 'G140']);
	expect(g.registros[1]).toMatchObject({ TIPO_MOV: 'SI', NUM_PARC: '', VL_PARC_PASS: '' });
	expect(g.registros[2]).toMatchObject({ TIPO_MOV: 'AT', DT_MOV: '2026-09-20' });
	expect(g.registros[3]).toMatchObject({ IND_EMIT: '0', COD_PART: 'C8', NUM_DOC: 501 });
	expect(g.registros[4]).toMatchObject({ NUM_ITEM: 2, VL_ICMS_OP_APLICADO: 0 });
	expect(g.registros[0]).toMatchObject({ SOM_PARC: 0, ICMS_APROP: 0 });
	expect(g.ajuste).toBeNull();
	expect(g.resumo.baixas).toEqual([{ id: 12, ciap: 5, bem: 'P10', tipo: 'AT' }]);
	expect(errosEscritor(g.registros)).toEqual([]);
	const sem = await gerar([mov({ ...at, NOTA_MOV: 0 })]);
	expect(sem.g.bloqueios.map((b) => b.reg)).toEqual(['G130']);
});

test('bloqueios: sem código do ajuste, sem conta contábil, sem centro de custo e parcela repetida; opção desligada', async () => {
	expect((await gerar([mov()], { parametros: {} })).g.bloqueios.map((b) => b.reg)).toEqual(['E111']);
	expect((await gerar([mov()], { parametros: { ajusteCiap: 'PR000001' } })).g.bloqueios.map((b) => b.chave)).toEqual(['PR000001']);
	expect((await gerar([mov({ CONTA: null, CENTRO: null })])).g.bloqueios.map((b) => b.reg)).toEqual(['0305', '0300']);
	expect((await gerar([mov(), mov({ ID: 12, NUM_PARC: 2 })])).g.bloqueios[0].mensagem).toMatch(/mais de uma parcela/);
	expect((await gerar([mov()], { opcoes: { gerarCiap: false } })).g.registros).toEqual([]);
	const semBens = await gerar([], { dados: { semParcelas: 2 } });
	expect(semBens.g.registros).toEqual([]);
	expect(semBens.g.avisos[0].mensagem).toMatch(/sem parcelas/);
	const dobro = await gerar([mov()], { opcoes: { ajustesApuracao: [{ codigo: 'PR020021', valor: 1 }] } });
	expect(dobro.g.avisos.some((a) => /dobro/.test(a.mensagem))).toBe(true);
});

test('bloco 0: 0300 e 0305 antes do 0400, conta do 0500 e centro no 0600', async () => {
	const { ref } = await gerar([mov()]);
	ref.natureza(7);
	principal.query.mockImplementation(async (sql) => {
		if (/plano_contabil/.test(sql)) return [{ CODIGO: 38, NOME: 'Máquinas', ANA_SIN: 'A', NIVEL: 4, COD_CONTABIL: '01.02.003', TIPO_CONTA: 'A', DATA_CADASTRO: '2020-01-01' }];
		if (/transacoes/.test(sql)) return [{ CODIGO: 7, NATUREZA: 'COMPRA' }];
		return [];
	});
	const r = await bloco0.montar({ filial: 1, dtIni: CTX.dtIni, dtFin: CTX.dtFin, codVer: '020', empresa: { RAZAO_SOCIAL: 'X' } }, ref);
	const ordem = r.registros.map((x) => x.REG).filter((x) => ['0300', '0305', '0400', '0500', '0600'].includes(x));
	expect(ordem).toEqual(['0300', '0305', '0400', '0500', '0600']);
	expect(regs(r.registros, '0300')[0]).toMatchObject({ COD_IND_BEM: 'P10', IDENT_MERC: '1', COD_CTA: '01.02.003', NR_PARC: 48 });
	expect(regs(r.registros, '0600')[0]).toMatchObject({ COD_CCUS: '4', CCUS: 'Produção', DT_ALT: '2020-01-01' });
});

test('transmitida: marca as parcelas e as baixas do arquivo com a geração', async () => {
	const chamadas = [];
	principal.query.mockImplementation(async (sql, o) => { chamadas.push([sql, o.replacements]); return [0, 1]; });
	const total = await blocoG.marcarUsadas(9, { tributadas: 600, exportacao: 100, total: 1000, indice: 0.7, parcelas: [{ id: 11, ciap: 5, numero: 1 }], baixas: [{ id: 12, ciap: 5, tipo: 'AT' }] });
	expect(total).toBe(1);
	expect(chamadas[0][1]).toMatchObject({ geracao: 9, id: 11, ciap: 5, numero: 1, indice: 0.7 });
	expect(chamadas[1][1]).toMatchObject({ geracao: 9, id: 12, tipo: 'AT' });
});
