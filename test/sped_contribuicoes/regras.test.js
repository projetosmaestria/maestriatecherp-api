/*
 * Testes das regras do SPED PIS/COFINS sem banco: classificação pelo CST (regras.js), valores = base x alíquota, natureza do
 * crédito, versão do leiaute pela data final (leiaute.js), ordem dos blocos e o SQL gerado igual ao do repositório.
 * Rodar: npx jest test/sped_contribuicoes/regras
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));

const { execFileSync } = require('child_process');
const path = require('path');
const regras = require('../../services/sped_contribuicoes/regras');
const leiaute = require('../../services/sped_contribuicoes/leiaute');
const { atividade, semAcento } = require('../../services/sped_contribuicoes/bloco0');

const { NAO_CUMULATIVO, CUMULATIVO } = regras.REGIME;
const entrada = (cst, cfop, outros = {}) => ({ entrada: true, cst, cstCofins: cst, cfop, valorPis: 1, ...outros });
const saida = (cst, cfop, outros = {}) => ({ entrada: false, cst, cstCofins: cst, cfop, valorPis: 0, tipoTrans: 'V', ...outros });
const mensagens = (p) => p.map((x) => x.mensagem).join(' ');

describe('classificação pelo CST', () => {
	test.each([
		['compra com crédito', entrada('50', '1102'), NAO_CUMULATIVO, 'CREDITO', '50'],
		['compra sem crédito', entrada('70', '1102', { valorPis: 0 }), NAO_CUMULATIVO, 'NEUTRO', '70'],
		['devolução de venda no lucro real', entrada('50', '1202'), NAO_CUMULATIVO, 'CREDITO', '50'],
		['devolução de venda no presumido', entrada('98', '1202', { valorPis: 0 }), CUMULATIVO, 'DEVOLUCAO', '98'],
		['crédito no presumido não entra', entrada('50', '1102'), CUMULATIVO, 'NEUTRO', '98'],
		['venda tributada', saida('1', '5102'), NAO_CUMULATIVO, 'RECEITA', '01'],
		['venda monofásica', saida('04', '5102'), NAO_CUMULATIVO, 'RECEITA', '04'],
		['devolução de compra', saida('50', '5202', { tipoTrans: 'D' }), NAO_CUMULATIVO, 'ESTORNO', '49'],
		['devolução de compra no presumido', saida('49', '5202', { tipoTrans: 'D' }), CUMULATIVO, 'NEUTRO', '49'],
		['remessa', saida('49', '5901', { tipoTrans: 'R' }), NAO_CUMULATIVO, 'NEUTRO', '49'],
	])('%s', (_, x, regime, tipo, cst) => {
		const c = regras.classificar(x, regime);
		expect([c.tipo, c.cst]).toEqual([tipo, cst]);
		expect(c.problemas.filter((p) => p.grave)).toEqual([]);
	});

	test('CST do PIS diferente do da COFINS, CST trocado de lado e CST 03 bloqueiam', () => {
		for (const x of [entrada('50', '1124', { cstCofins: '05' }), entrada('05', '1124', { cstCofins: '50' }), entrada('01', '1102'), saida('01', '5102', { cstCofins: '06' }),
			saida('50', '5102', { valorPis: 5 }), saida('03', '5102')]) {
			expect(regras.classificar(x, NAO_CUMULATIVO).problemas.some((p) => p.grave)).toBe(true);
		}
	});

	test('saída que não é venda com CST de receita e venda com CST 99 só avisam', () => {
		for (const x of [saida('01', '5910', { tipoTrans: 'B' }), saida('99', '5102')]) {
			const { problemas } = regras.classificar(x, NAO_CUMULATIVO);
			expect(problemas).toHaveLength(1);
			expect(problemas[0].grave).toBe(false);
		}
	});
});

describe('valores', () => {
	const item = { BASE_PIS: 1000, ALIQ_PIS: 1.65, VALOR_PIS: 16.5, BASE_COFINS: 1000, ALIQ_COFINS: 7.6, VALOR_COFINS: 76 };
	const conferir = (tipo, cst, it, regime = NAO_CUMULATIVO) => regras.conferirValores(tipo, cst, regras.valores(tipo, cst, it), it, regime);

	test('valor é a base vezes a alíquota; sem tributação sai zerado', () => {
		expect(regras.valores('CREDITO', '50', item)).toMatchObject({ pis: 16.5, cofins: 76 });
		expect(regras.valores('RECEITA', '06', item)).toMatchObject({ bcPis: 0, pis: 0, cofins: 0 });
		expect(regras.valores('ESTORNO', '49', item)).toMatchObject({ bcPis: 0, pis: 0 });
		expect(conferir('CREDITO', '50', item)).toEqual([]);
	});

	test('valor zerado na nota tem aviso próprio, com os valores', () => {
		const [p] = conferir('CREDITO', '50', { ...item, VALOR_PIS: 0, VALOR_COFINS: 0 });
		expect(p).toMatchObject({ grave: false, zerado: true });
		expect(p.detalhe).toContain('16,50');
		const [outro] = conferir('CREDITO', '50', { ...item, VALOR_PIS: 10 });
		expect(outro).toMatchObject({ grave: false, zerado: false });
	});

	test('sem alíquota bloqueia; alíquota do outro regime avisa ou bloqueia', () => {
		expect(conferir('CREDITO', '50', { ...item, ALIQ_PIS: 0 })[0].grave).toBe(true);
		expect(conferir('RECEITA', '01', { ...item, ALIQ_COFINS: 0 })[0].grave).toBe(true);
		expect(conferir('RECEITA', '01', item, CUMULATIVO)[0].grave).toBe(false);
		const cumulativa = { ...item, ALIQ_PIS: 0.65, VALOR_PIS: 6.5, ALIQ_COFINS: 3, VALOR_COFINS: 30 };
		expect(conferir('RECEITA', '01', cumulativa)[0].grave).toBe(true);
		expect(conferir('RECEITA', '01', cumulativa, CUMULATIVO)).toEqual([]);
	});
});

test('natureza do crédito: escolha, serviço, transação, CFOP, modelo e 13', () => {
	const nat = (x) => regras.natureza({ registro: 'A170', cfop: '1933', ...x });
	expect(nat({ escolhida: '4', servico: '05' })).toBe('04');
	expect(nat({ servico: '05', transacao: '06' })).toBe('05');
	expect(nat({ servico: '13', transacao: '06' })).toBe('06'); // 13 é só o valor inicial do cadastro
	expect(nat({ servico: '13', transacao: 13 })).toBe('03');
	expect(nat({ cfop: '1949' })).toBe('13');
	expect(regras.natureza({ registro: 'C501', modelo: '06', cfop: '1949' })).toBe('04');
	expect(regras.natureza({ registro: 'D501', cfop: '1303', transacao: '07' })).toBe('13'); // 07 não é aceita no D501
	expect(regras.NATUREZA_POR_CFOP.get('1556')).toBe('02');
	expect(regras.NATUREZA_POR_CFOP.has('1551')).toBe(false);
});

describe('leiaute', () => {
	test('versão pela data final e mensagem própria depois do fim', () => {
		expect(leiaute.versaoPorData('2026-09-30')).toBe('006');
		expect(leiaute.versaoPorData('2027-02-28')).toBe('006');
		expect(() => leiaute.versaoPorData('2027-03-31')).toThrow('O PIS e a COFINS valem até 28/02/2027');
		expect(() => leiaute.versaoPorData('2027-06-30')).toThrow('depende da versão de 2027');
		expect(() => leiaute.versaoPorData('2027-07-31')).toThrow(/31\/07\/2027\.$/);
		expect(() => leiaute.versaoPorData('2019-12-31')).toThrow('Não há leiaute');
		expect(leiaute.versaoPorData('2027-03-31', [{ cod_ver: '006', inicio: '2020-01-01', fim: null }])).toBe('006');
	});

	test('registros na ordem do arquivo, campos numerados e pai existente', () => {
		const lay = leiaute.doArquivo('006');
		for (const [reg, r] of lay.registros) {
			expect(r.campos.map((c) => c.numero ?? c.n ?? c.num)).toEqual(r.campos.map((_, i) => i + 1));
			expect(leiaute.BLOCOS).toContain(reg[0]);
		}
		expect(lay.registros.get('C170').campos).toHaveLength(37);
		expect(lay.registros.get('A100').campos).toHaveLength(21);
		expect(leiaute.BLOCOS.join('')).toBe('0ACDFIMP19');
	});

	test('scripts SQL gerados em dia com o registros.json', () => {
		expect(() => execFileSync('node', [path.join(__dirname, '../../scripts/sped_contrib_leiaute_sql.js'), '--conferir'], { stdio: 'pipe' })).not.toThrow();
	});
});

test('atividade pelo CNAE e nome sem acento', () => {
	expect(['2511000', '4744001', '6810201', '4120400', '', '0111301'].map(atividade)).toEqual(['0', '2', '4', '1', '', '9']);
	expect(semAcento('São João Ltda º – ME')).toBe('Sao Joao Ltda - ME');
});
