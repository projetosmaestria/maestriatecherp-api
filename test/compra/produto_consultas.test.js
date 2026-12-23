const { validarVolumes, umAnoAntes, diaSeguinte } = require('../../controllers/compra/produto_consultas')._interno;

describe('volumes do produto', () => {
	const v = { altura: 10, largura: 20.555, profundidade: 30, peso: 1.5, empilhamento: 4 };
	it('arredonda as medidas e aceita lista vazia', () => {
		expect(validarVolumes({ volumes: [v] })).toEqual({ volumes: [{ id: 0, empilhamento: 4, altura: 10, largura: 20.56, profundidade: 30, peso: 1.5 }], problemas: [] });
		expect(validarVolumes({ volumes: [] }).problemas).toEqual([]);
	});
	it('recusa medida zerada, empilhamento quebrado, repetido e corpo sem lista', () => {
		expect(validarVolumes({ volumes: [{ ...v, altura: 0, peso: '' }] }).problemas).toHaveLength(2);
		expect(validarVolumes({ volumes: [{ ...v, empilhamento: 1.5 }] }).problemas).toHaveLength(1);
		expect(validarVolumes({ volumes: [{ ...v, id: 3 }, { ...v, id: 3 }] }).problemas).toHaveLength(1);
		expect(validarVolumes({}).problemas).toHaveLength(1);
	});
	it('datas do custo fiscal', () => {
		expect(umAnoAntes('2028-02-29')).toBe('2027-02-28');
		expect(diaSeguinte('2026-12-31')).toBe('2027-01-01');
	});
});
