const t = require('../../services/compras/tempo_compra');

const HOJE = '2026-12-22';

describe('Tempo de compra: previsão', () => {
	test('ordem produto, grupo e parâmetro da empresa', () => {
		expect(t.prever({ produto: 5, grupo: 15, parametro: 30 }, HOJE)).toMatchObject({ dias: 5, origem: 'produto', data: '2026-12-27' });
		expect(t.prever({ produto: null, grupo: 15, grupo_nome: 'Ferragens', parametro: 30 }, HOJE)).toEqual({ dias: 15, origem: 'grupo', texto: '15 dias, do grupo Ferragens', data: '2027-01-06' });
		expect(t.prever({ produto: null, grupo: null, parametro: 30 }, HOJE)).toMatchObject({ dias: 30, origem: 'parametro', data: '2027-01-21' });
	});

	test('zero é "no mesmo dia" e não passa ao próximo nível; vazio passa', () => {
		expect(t.prever({ produto: 0, grupo: 15, parametro: 30 }, HOJE)).toMatchObject({ dias: 0, origem: 'produto', data: HOJE });
		expect(t.prever({ produto: '', grupo: undefined, parametro: 1 }, HOJE).texto).toBe('1 dia, do prazo padrão da empresa');
	});

	test('sem nenhum nível não há data', () => {
		expect(t.prever({}, HOJE)).toEqual({ dias: null, origem: null, texto: '', data: null });
		expect(t.prever(null, HOJE).data).toBeNull();
	});

	test('soma dias corridos na virada de mês, de ano e em ano bissexto', () => {
		expect(t.somarDias('2026-12-31', 1)).toBe('2027-01-01');
		expect(t.somarDias('2028-02-28', 1)).toBe('2028-02-29');
		expect(t.somarDias('2026-10-17', 2)).toBe('2026-10-19');
	});

	test('dias digitados no cadastro', () => {
		expect(t.lerDias('')).toEqual({ valor: null, erro: '' });
		expect(t.lerDias('0')).toEqual({ valor: 0, erro: '' });
		expect(t.lerDias(999).valor).toBe(999);
		for (const v of ['-1', '1,5', 1000, 'abc']) expect(t.lerDias(v).erro).toMatch(/inteiro de 0 a 999/);
	});
});

describe('Tempo de compra: urgência', () => {
	const base = { dataEsperada: '2026-12-28', dataPrevista: '2027-01-06' };

	test('só é urgente com a data esperada anterior à prevista', () => {
		expect(t.urgente('2027-01-05', '2027-01-06')).toBe(true);
		expect(t.urgente('2027-01-06', '2027-01-06')).toBe(false);
		expect(t.urgente('2027-01-07', '2027-01-06')).toBe(false);
		expect(t.urgente(null, '2027-01-06')).toBe(false);
		expect(t.urgente('2026-12-28', null)).toBe(false);
	});

	test('justificativa vazia é recusada; preenchida é guardada', () => {
		expect(t.validarUrgencia({ ...base, informada: '  ', rotulo: 'Produto 2' }).erro).toBe('Produto 2: a data esperada (28/12/2026) é anterior ao prazo normal de compra (06/01/2027); informe a justificativa da urgência.');
		expect(t.validarUrgencia({ ...base, informada: null }).erro).toMatch(/justificativa/);
		expect(t.validarUrgencia({ ...base, informada: ' Máquina parada ' })).toEqual({ urgente: true, justificativa: 'Máquina parada', erro: '' });
		expect(t.validarUrgencia({ ...base, informada: 'x'.repeat(501) }).erro).toMatch(/até 500/);
	});

	test('aplicativo antigo (sem o campo): aceita e, na alteração, mantém a gravada', () => {
		expect(t.validarUrgencia({ ...base })).toEqual({ urgente: true, justificativa: null, erro: '' });
		expect(t.validarUrgencia({ ...base, atual: 'Máquina parada' }).justificativa).toBe('Máquina parada');
	});

	test('sem urgência a justificativa não é guardada', () => {
		expect(t.validarUrgencia({ dataEsperada: '2027-01-06', dataPrevista: '2027-01-06', informada: 'sobrou', atual: 'antiga' })).toEqual({ urgente: false, justificativa: null, erro: '' });
	});
});
