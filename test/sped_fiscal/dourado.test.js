/* Teste dourado do SPED Fiscal: comparador (scripts/sped_dourado.js), sem banco e sem arquivos reais. */
const leiaute = require('../../services/sped_fiscal/leiaute');
const dourado = require('../../scripts/sped_dourado');

const lay = leiaute.doArquivo('020');
const vazio = (n) => '|'.repeat(n);
const c100 = (num) => `|C100|1|0||55|00|001|${num}|41260900000000000000550010000000011000000010|01092026|01092026|100,00|0|0,00|0,00|100,00|9|0,00|0,00|0,00|100,00|12,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|`;
const c190 = (cfop, icms) => `|C190|000|${cfop}|12,00|100,00|100,00|${icms}|0,00|0,00|0,00|0,00||`;
const e110 = (deb) => `|E110|${deb}|0,00|0,00|0,00|0,00|0,00|0,00|0,00|0,00|${deb}|0,00|${deb}|0,00|0,00|`;
const arquivo = (linhas) => ['|C001|0|', ...linhas, '|C990|9|', '|E001|0|', '|E100|01092026|30092026|', '|E990|3|', vazio(0)].join('\r\n');

describe('teste dourado: comparador', () => {
	const base = [c100(1), c190('5102', '12,00'), c100(2), c190('6102', '12,00'), e110('24,00')];

	test('arquivos iguais (com zeros à esquerda, acentos e caixa diferentes) não divergem', () => {
		const ger = base.map((l) => l.replace('|001|1|', '|001|0001|'));
		const c = dourado.comparar(arquivo(base), arquivo(ger), lay, []);
		expect(c.divergencias).toEqual([]);
		expect(c.registros.referencia).toBe(c.registros.gerado);
		expect(dourado.iguais('Açúcar  cristal', 'ACUCAR CRISTAL')).toBe(true);
		expect(dourado.iguais('10,004', '10,00')).toBe(true);
		expect(dourado.iguais('10,01', '10,00')).toBe(false);
	});

	test('valor diferente, registro a mais e a menos, casados pela chave do registro pai', () => {
		const ger = [c100(1), c190('5102', '12,50'), c190('5405', '0,00'), c100(2), e110('24,50')];
		const c = dourado.comparar(arquivo(base), arquivo(ger), lay, []);
		const tipos = c.divergencias.map((d) => `${d.tipo} ${d.reg}${d.campo ? `.${d.campo}` : ''}`).sort();
		expect(tipos).toEqual(['so_na_referencia C190', 'so_no_gerado C190', 'valor C190.VL_ICMS', 'valor E110.VL_SLD_APURADO',
			'valor E110.VL_TOT_DEBITOS', 'valor E110.VL_ICMS_RECOLHER'].sort());
		const icms = c.divergencias.find((d) => d.campo === 'VL_ICMS');
		expect(icms.chave).toMatch(/C100\[.*\/1\/.*\] > C190\[0\/5102\/12\]/);
		expect(icms).toMatchObject({ referencia: '12,00', gerado: '12,50', aceita: null });
	});

	test('divergência aceita leva o motivo; a lista do repositório é válida', () => {
		const ger = [c100(1), c190('5102', '12,50'), c100(2), c190('6102', '12,00'), e110('24,00')];
		const aceitas = [{ registro: 'C190', campo: 'VL_ICMS', tipo: 'valor', motivo: 'arredondamento por item' }];
		const c = dourado.comparar(arquivo(base), arquivo(ger), lay, aceitas);
		expect(c.divergencias).toHaveLength(1);
		expect(c.divergencias[0].aceita).toBe('arredondamento por item');
		expect(c.resumo['C190.VL_ICMS (valor)']).toEqual({ total: 1, aceitas: 1, motivo: 'arredondamento por item' });

		const lista = dourado.carregarAceitas();
		expect(lista.length).toBeGreaterThan(10);
		for (const a of lista) {
			expect(lay.registros.has(a.registro)).toBe(true);
			if (a.campo) expect(lay.registros.get(a.registro).campos.map((x) => x.campo)).toContain(a.campo);
			expect(['valor', 'so_na_referencia', 'so_no_gerado']).toContain(a.tipo);
			expect(a.motivo).toBeTruthy();
		}
	});
});
