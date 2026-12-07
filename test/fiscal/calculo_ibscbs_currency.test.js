/*
 * IBS/CBS com o arredondamento 'currency' (services/fiscal/tributacao/calculo/ibscbs.js): 4 casas ao par em cada resultado, como a
 * classe do desktop; o padrão (2 casas por valor) não muda. Usado pela pré-nota de serviço da imobiliária. Puro, sem banco.
 * Rodar: npx jest test/fiscal/calculo_ibscbs_currency
 */
const { calcularIbsCbs } = require('../../services/fiscal/tributacao/calculo/ibscbs');

const regra = (extra = {}) => ({
	regraId: 1, situacaoTributaria: '000', regimeTributacao: 'TRIBUTACAO_PADRAO', aliquotaIbsEstadual: 0.1, aliquotaIbsMunicipal: 0, aliquotaCbs: 0.9,
	aliquotaIbsEstadualRegular: 0.1, aliquotaCbsRegular: 0.9, ...extra,
});

describe('calcularIbsCbs com arredondamento currency', () => {
	test('valores com 4 casas, sem arredondar a 2 (o padrão continua com 2)', () => {
		const c = calcularIbsCbs({ base: 1724.98, regra: regra(), arredondamento: 'currency' });
		expect(c.ibsEstadual).toMatchObject({ aliquotaEfetiva: 0.1, valor: 1.725, valorDiferido: 0 });
		expect(c.cbs.valor).toBe(15.5248);
		expect(c.regular.ibsEstadual.valor).toBe(1.725);
		expect(c.base).toBe(1724.98);
		const p = calcularIbsCbs({ base: 1724.98, regra: regra() });
		expect(p.ibsEstadual.valor).toBe(1.72);
		expect(p.cbs.valor).toBe(15.52);
	});

	test('4 casas ao par: 1,72498 → 1,7250 e 0,000050 → 0,0000', () => {
		expect(calcularIbsCbs({ base: 1724.98, regra: regra(), arredondamento: 'currency' }).ibsEstadual.valor).toBe(1.725);
		expect(calcularIbsCbs({ base: 0.05, regra: regra(), arredondamento: 'currency' }).ibsEstadual.valor).toBe(0);
		expect(calcularIbsCbs({ base: 0.15, regra: regra(), arredondamento: 'currency' }).ibsEstadual.valor).toBe(0.0002);
	});

	test('redução e diferimento: efetiva e diferido com 4 casas; valor = cheio exato − diferido', () => {
		const c = calcularIbsCbs({
			base: 11941.12, regra: regra({ aliquotaIbsEstadual: 17.7, reducaoAliquotaIbsEstadual: 30, diferimentoIbsEstadual: 50 }), arredondamento: 'currency',
		});
		expect(c.ibsEstadual).toMatchObject({ aliquotaEfetiva: 12.39, valorDiferido: 739.7524, valor: 739.7524 });
	});

	test('regime NENHUM zera a base; devolução maior que o valor fica em 0 com aviso', () => {
		expect(calcularIbsCbs({ base: 1000, regra: regra({ regimeTributacao: 'NENHUM' }), arredondamento: 'currency' }).cbs.valor).toBe(0);
		const d = calcularIbsCbs({ base: 1000, regra: regra({ devolucaoCbs: 'S' }), devolvido: { cbs: 20 }, arredondamento: 'currency' });
		expect(d.cbs).toMatchObject({ valorDevolvido: 20, valor: 0 });
		expect(d.avisos).toHaveLength(1);
	});
});
