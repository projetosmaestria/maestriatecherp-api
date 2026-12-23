/*
 * Testes dos registros do bloco 1 informados na tela (services/sped_fiscal/bloco1_informados.js) e dos dados da conta de
 * energia (C500), sem banco: 1100/1105 com as notas escolhidas, 1400 por município, bloqueios de cada campo, item no 0200,
 * indicadores do 1010, aviso da nota de exportação sem declaração e o arquivo inteiro sem erro do escritor.
 * Rodar: npx jest test/sped_fiscal/bloco1_informados
 */
process.env.MULTI_EMPRESA = 'N';

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined, multiEmpresa: () => false,
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));

const principal = require('../../databases/sq_principal');
const { Referencias } = require('../../services/sped_fiscal/referencias');
const informados = require('../../services/sped_fiscal/bloco1_informados');
const bloco1 = require('../../services/sped_fiscal/bloco1');
const blocoC = require('../../services/sped_fiscal/blocoC');
const leiaute = require('../../services/sped_fiscal/leiaute');
const { Escritor } = require('../../services/sped_fiscal/escritor');
const opcoesTela = require('../../services/sped_fiscal/opcoes_tela');
const { lerOpcoes } = require('../../controllers/contabil/sped_fiscal');

const CHAVE = '41260911222333000181550010000000771000000771';
const NOTAS = () => new Map([
	[70, { CODIGO: 70, NUMERO_NF: 77, CHAVE_NFE: CHAVE, DATA_EMISSAO: '2026-08-28', SERIE: '1', MODELO: '55', produtos: [10, 11] }],
	[71, { CODIGO: 71, NUMERO_NF: 78, CHAVE_NFE: '', DATA_EMISSAO: '2026-08-28', SERIE: '1', MODELO: '55', produtos: [] }],
]);
const DUE = (x = {}) => ({ documento: '2', numero: '26BR0001234567', data: '2026-09-02', natureza: '0', conhecimento: 'BL-9', dataConhecimento: '2026-09-04', dataAverbacao: '2026-09-10', tipoConhecimento: '10', pais: '249', notas: ['70'], ...x });
const CTX = (opcoes, x = {}) => ({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', ufPropria: 'PR', codVer: '020', opcoes, parametros: {}, notasExportacao: NOTAS(), municipios: new Set(['4115200', '4113700', '3550308']), ...x });
// Escritor com o bloco 0 mínimo, que precisa vir antes do bloco 1
const escritor = (codVer) => {
	const e = new Escritor(leiaute.doArquivo(codVer));
	e.bloco('0', [{ REG: '0000', COD_VER: codVer, COD_FIN: '0', DT_INI: '2026-09-01', DT_FIN: '2026-09-30', NOME: 'Empresa Teste Ltda', CNPJ: '11222333000181', UF: 'PR', IE: '9012345678', COD_MUN: '4115200', IND_PERFIL: 'A', IND_ATIV: '1' }]);
	return e;
};
const motivos = (r) => r.bloqueios.map((b) => b.mensagem).join('\n');

describe('1100 e 1105', () => {
	test('DU-E com um 1105 por nota e produto, itens no 0200, IND_EXP S e sem erro no escritor', async () => {
		const ref = new Referencias();
		const r = await bloco1.montar(CTX({ exportacoes: [DUE()] }), [], ref);
		expect(r.bloqueios).toEqual([]);
		expect(r.registros.map((x) => x.REG)).toEqual(['1010', '1100', '1105', '1105']);
		expect(r.registros[0]).toMatchObject({ IND_EXP: 'S', IND_VA: 'N' });
		expect([...ref.itens.keys()]).toEqual(['P10', 'P11']);
		const e = escritor('020');
		e.bloco('1', r.registros);
		const { texto, erros } = e.finalizar();
		expect(erros.filter((x) => /^1/.test(x.reg))).toEqual([]);
		expect(texto).toContain('|1100|2|26BR0001234567|02092026|0|||BL-9|04092026|10092026|10|249|\r\n');
		expect(texto).toContain(`|1105|55|1|77|${CHAVE}|28082026|P10|\r\n`);
	});

	test('DE pede o RE; DU-E ignora o RE digitado; máscara sai do número', async () => {
		const de = await bloco1.montar(CTX({ exportacoes: [DUE({ documento: '0', numero: '2.026/000-1' })] }), [], new Referencias());
		expect(motivos(de)).toMatch(/número do registro de exportação/);
		expect(motivos(de)).toMatch(/informe a data do registro/);
		const ok = await bloco1.montar(CTX({ exportacoes: [DUE({ documento: '0', numero: '2.026/000-1', numeroRe: '26/123', dataRe: '2026-09-01' })] }), [], new Referencias());
		expect(ok.registros[1]).toMatchObject({ NRO_DE: '20260001', NRO_RE: '26123', DT_RE: '2026-09-01' });
		const due = await bloco1.montar(CTX({ exportacoes: [DUE({ numeroRe: '99', dataRe: '2026-09-01' })] }), [], new Referencias());
		expect(due.registros[1]).toMatchObject({ NRO_RE: '', DT_RE: '' });
	});

	test.each([
		[{ numero: '123' }, /DU-E tem 2 algarismos/], [{ numero: '' }, /informe o número/], [{ dataAverbacao: '2026-10-01' }, /averbação é depois do fim/],
		[{ data: '2026-02-31' }, /não é uma data válida/], [{ pais: '105' }, /Brasil/], [{ pais: '' }, /país de destino/], [{ tipoConhecimento: '05' }, /tipo do conhecimento/],
		[{ natureza: '' }, /direta ou indireta/], [{ notas: [] }, /ao menos uma nota/], [{ notas: [99] }, /não é mais uma nota/], [{ notas: [71] }, /não tem produto[^]*sem a chave/],
	])('bloqueia %j', async (x, motivo) => {
		const r = await bloco1.montar(CTX({ exportacoes: [DUE(x)] }), [], new Referencias());
		expect(motivos(r)).toMatch(motivo);
		expect(r.registros.map((y) => y.REG)).toEqual(['1010']);
		expect(r.registros[0].IND_EXP).toBe('N');
	});

	test('repetida bloqueia; averbação anterior e indireta só avisam', async () => {
		expect(motivos(await bloco1.montar(CTX({ exportacoes: [DUE(), DUE()] }), [], new Referencias()))).toMatch(/repetida/);
		const r = await bloco1.montar(CTX({ exportacoes: [DUE({ natureza: '1', dataAverbacao: '2026-08-30' })] }), [], new Referencias());
		expect(r.bloqueios).toEqual([]);
		expect(r.avisos.map((a) => a.mensagem).join()).toMatch(/antes do período.*1110/);
	});

	test('nota de exportação do período sem declaração vira aviso, e a informada não', async () => {
		const cd = [{ REG: 'C100', NUM_DOC: 77, _nota: 70 }, { REG: 'C190', CFOP: '7101' }, { REG: 'C100', NUM_DOC: 80, _nota: 80 }, { REG: 'C190', CFOP: '7101' }, { REG: 'C190', CFOP: '7102' }];
		const r = await bloco1.montar(CTX({ exportacoes: [DUE()] }), cd, new Referencias());
		expect(r.avisos.map((a) => a.chave)).toEqual(['nota 80']);
	});

	test('país do SISCOMEX a partir do código do BACEN do cadastro', () => {
		expect([['1058', '105'], ['2496', '249'], ['0639', '063'], ['', ''], ['0', '']].map(([b]) => informados.paisSiscomex(b))).toEqual(['105', '249', '063', '', '']);
	});
});

describe('1400', () => {
	const VA = (x = {}) => ({ origem: 'TABELA', item: 'pripm01', municipio: '4115200', valor: 1500.5, ...x });
	test('item da tabela da UF e produto, com o produto no 0200 e IND_VA S', async () => {
		const ref = new Referencias();
		const r = await bloco1.montar(CTX({ valoresAgregados: [VA(), VA({ origem: 'PRODUTO', item: '10', valor: 20 }), VA({ municipio: '4113700' })] }), [], ref);
		expect(r.bloqueios).toEqual([]);
		expect(r.registros[0].IND_VA).toBe('S');
		expect(r.registros.slice(1).map((x) => [x.COD_ITEM_IPM, x.MUN, x.VALOR])).toEqual([['PRIPM01', '4115200', 1500.5], ['P10', '4115200', 20], ['PRIPM01', '4113700', 1500.5]]);
		expect([...ref.itens.keys()]).toEqual(['P10']);
		const e = escritor('021');
		e.bloco('1', r.registros);
		const { texto, erros } = e.finalizar();
		expect(erros.filter((x) => /^1/.test(x.reg))).toEqual([]);
		expect(texto).toContain('|1400|PRIPM01|4115200|1500,50|\r\n');
	});

	test.each([
		[{ item: '' }, /código do item/], [{ municipio: '' }, /escolha o município/], [{ municipio: '4199999' }, /escolha o município/], [{ municipio: '3550308' }, /precisa ser de PR/],
		[{ valor: 0 }, /maior que zero/], [{ valor: -5 }, /maior que zero/], [{ origem: 'PRODUTO', item: 'abc' }, /escolha o produto/],
	])('bloqueia %j', async (x, motivo) => {
		expect(motivos(await bloco1.montar(CTX({ valoresAgregados: [VA(x)] }), [], new Referencias()))).toMatch(motivo);
	});

	test('repetido e, em SC, código do produto: bloqueiam', async () => {
		expect(motivos(await bloco1.montar(CTX({ valoresAgregados: [VA(), VA()] }), [], new Referencias()))).toMatch(/já foi informado/);
		const sc = CTX({ valoresAgregados: [VA({ origem: 'PRODUTO', item: '10', municipio: '4205407' })] }, { ufPropria: 'SC', municipios: new Set(['4205407']) });
		expect(motivos(await bloco1.montar(sc, [], new Referencias()))).toMatch(/Santa Catarina não aceita/);
	});
});

describe('leitura das notas de exportação', () => {
	test('notas escolhidas com os produtos; sem nota válida não lê os itens', async () => {
		principal.query.mockReset();
		principal.query.mockResolvedValueOnce([{ CODIGO: 70, NUMERO_NF: 77, CHAVE_NFE: CHAVE, DATA_EMISSAO: '2026-08-28', SERIE: '1', MODELO: '55' }])
			.mockResolvedValueOnce([{ CHAVE_MVTO: 70, PRODUTO: 10 }, { CHAVE_MVTO: 70, PRODUTO: 11 }]);
		expect((await informados.lerNotas(1, [70])).get(70).produtos).toEqual([10, 11]);
		principal.query.mockResolvedValueOnce([]);
		expect((await informados.lerNotas(1, [71])).size).toBe(0);
		expect(principal.query).toHaveBeenCalledTimes(3);
		expect(principal.query.mock.calls.every(([sql]) => /^\s*SELECT/.test(sql))).toBe(true);
	});
});

describe('opções da tela', () => {
	test('o controller aceita as duas listas, e o que foi digitado volta ao gerar o mesmo período', () => {
		expect(lerOpcoes({ exportacoes: [DUE()], valoresAgregados: 'x' })).toEqual({ exportacoes: [DUE()] });
		const p = opcoesTela.padroes({}, { exportacoes: [DUE()], perfil: 'C', ajustesApuracao: [{ codigo: 'X' }] });
		expect(p).toMatchObject({ exportacoes: [DUE()], valoresAgregados: [], ajustesApuracao: [], perfil: 'A' });
		expect(opcoesTela.padroes({}, null).exportacoes).toEqual([]);
	});
});

describe('conta de energia (C500)', () => {
	const conta = (x = {}) => ({ CODIGO: 20, FILIAL: 1, ID_SERIE: 4, NUMERO_NF: 5, CHAVE_NFE: '', CANCELADA: 'N', TRANSACAO: 5, CLI_FOR: 'F', CODIGO_CLI_FOR: 8, CFOP: '1.252', TOTAL_NF: 100, BASE_ICMS: 0, VALOR_ICMS: 0,
		DATA_EMISSAO: '2026-09-01', DATA_SAIDA_ENTRADA: '2026-09-02', TRAT_TRIBUT: '090', MODELO: '06', ORIGEM: 'T', SERIE_CADASTRO: 'U', ENT_SAI: 'E', itens: [], servicos: [], ...x });
	const c500 = (nota, parametros) => {
		const r = blocoC.montar({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', codVer: '020', opcoes: {}, parametros }, { empresa: { ESTADO: 'PR' }, notas: [nota], ctes: [], creditos: new Map(), recuperacao: [] }, new Referencias());
		return { ...r.registros.find((x) => x.REG === 'C500'), avisos: r.avisos };
	};
	const P = { energiaClasse: 'INDUSTRIAL', energiaLigacao: 'TRIFASICO' };
	const chave = (m) => `412609112223330001${'81'}${m}0010000012341000012345`;

	test('classe e ligação do parâmetro no modelo 06; no 28 só a classe; no 29 e no 66 nada; sem parâmetro, em branco', () => {
		expect(c500(conta(), P)).toMatchObject({ COD_CONS: '04', TP_LIGACAO: '3' });
		expect(c500(conta({ MODELO: '28' }), P)).toMatchObject({ COD_CONS: '04', TP_LIGACAO: '' });
		expect(c500(conta({ MODELO: '29' }), P)).toMatchObject({ COD_CONS: '', TP_LIGACAO: '' });
		expect(c500(conta({ MODELO: '66', CHAVE_NFE: chave('66') }), P)).toMatchObject({ COD_CONS: '', TP_LIGACAO: '', FIN_DOCE: '1' });
		expect(c500(conta(), { energiaClasse: 'NAO_INFORMAR' })).toMatchObject({ COD_CONS: '', TP_LIGACAO: '' });
		expect(c500(conta(), undefined)).toMatchObject({ COD_CONS: '', TP_LIGACAO: '' });
	});

	test('finalidade da NF3e: a gravada na nota, com aviso na substituição; vazia no modelo em papel', () => {
		expect(c500(conta({ MODELO: '66', CHAVE_NFE: chave('66'), FIN_DOCE: '3' }), P).FIN_DOCE).toBe('3');
		const subst = c500(conta({ MODELO: '66', CHAVE_NFE: chave('66'), FIN_DOCE: '2' }), P);
		expect(subst.FIN_DOCE).toBe('2');
		expect(subst.avisos.some((a) => /substituição/.test(a.mensagem))).toBe(true);
		expect(c500(conta({ MODELO: '66', CHAVE_NFE: chave('66'), FIN_DOCE: '0' }), P).FIN_DOCE).toBe('1');
		expect(c500(conta({ FIN_DOCE: '2' }), P).FIN_DOCE).toBe('');
	});
});
