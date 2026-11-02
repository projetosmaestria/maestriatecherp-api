/*
 * Regras do contas a receber que não dependem do banco: competência no formato do desktop, situação do título,
 * visibilidade (vendedor/departamento, origem e 142.04), normalização do corpo e valor por extenso do recibo.
 * Rodar: npx jest test/financeiro/contas_receber_regras.test.js
 */
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
const receber = require('../../controllers/financeiro/contas_receber');
const acoes = require('../../controllers/financeiro/contas_receber_acoes');

describe('competência', () => {
	test('aceita MM/AAAA, MMAAAA e AAAA-MM e devolve MM/AAAA', () => {
		expect(receber.competenciaDesktop('07/2026')).toBe('07/2026');
		expect(receber.competenciaDesktop('072026')).toBe('07/2026');
		expect(receber.competenciaDesktop('2026-07')).toBe('07/2026');
		expect(receber.competenciaDesktop('2026-07-01')).toBe('07/2026');
		expect(receber.competenciaDesktop('13/2026')).toBe('');
		expect(receber.competenciaDesktop('')).toBe('');
	});
});

describe('situação do título', () => {
	test('recebido, agrupado, perdido, cartório, caução, vencido e aberto', () => {
		expect(receber.situacaoDe({ VALOR_PAGO: 10, DATA_PGTO: '2026-01-01' })).toBe('recebido');
		expect(receber.situacaoDe({ AGRUP_DESTINO: 5, VENCIMENTO: '2000-01-01' })).toBe('agrupado');
		expect(receber.situacaoDe({ INADIMPLENCIA: '2026-01-01' })).toBe('perdido');
		expect(receber.situacaoDe({ cartorio: '2026-01-01' })).toBe('cartorio');
		expect(receber.situacaoDe({ caucao: '2026-01-01' })).toBe('caucao');
		expect(receber.situacaoDe({ vencimento: '2000-01-01', data_pagamento: '0000-00-00' })).toBe('vencido');
		expect(receber.situacaoDe({ vencimento: '2999-01-01' })).toBe('aberto');
	});
});

describe('visibilidade (como o desktop)', () => {
	const base = { permitido: true, todos: false, ocultarBaixados: false, usuario: 7 };
	test('supervisor vê tudo; sem 102.01 nada', () => {
		expect(receber.condicaoAcesso({ todos: true })).toBe('');
		expect(receber.condicaoAcesso({ permitido: false })).toBe(' AND 1 = 0');
		expect(receber.tituloLiberado({ permitido: false }, { VENDEDOR: 7 })).toBe(false);
	});
	test('sem 102.14: só os próprios títulos; com 102.14 e sem 102.39: o departamento; com as duas: todos', () => {
		expect(receber.condicaoAcesso({ ...base, vendedores: [7], origem: 'todos' }, 'cr')).toBe(' AND cr.VENDEDOR IN (7)');
		expect(receber.condicaoAcesso({ ...base, vendedores: [7, 8, 9], origem: 'todos' }, 'cr')).toBe(' AND cr.VENDEDOR IN (7,8,9)');
		expect(receber.condicaoAcesso({ ...base, vendedores: null, origem: 'todos' }, 'cr')).toBe('');
		expect(receber.tituloLiberado({ ...base, vendedores: [7, 8], origem: 'todos' }, { vendedor: 9 })).toBe(false);
		expect(receber.tituloLiberado({ ...base, vendedores: [7, 8], origem: 'todos' }, { vendedor: '8' })).toBe(true);
	});
	test('origem: 141.07 = faturamento, 154.01 = manuais, nenhuma = nada; 142.04 esconde os baixados', () => {
		const fat = { ...base, vendedores: null, origem: 'faturamento' };
		expect(receber.condicaoAcesso(fat, 'cr')).toBe(' AND cr.CHAVE_MVTO <> 0');
		expect(receber.tituloLiberado(fat, { CHAVE_MVTO: 0 })).toBe(false);
		expect(receber.tituloLiberado(fat, { CHAVE_MVTO: 12 })).toBe(true);
		const man = { ...base, vendedores: null, origem: 'manuais' };
		expect(receber.tituloLiberado(man, { chave_mvto: 12 })).toBe(false);
		expect(receber.condicaoAcesso({ ...base, vendedores: null, origem: 'nenhum' }, 'cr')).toBe(' AND 1 = 0');
		const oculta = { ...base, vendedores: null, origem: 'todos', ocultarBaixados: true };
		expect(receber.condicaoAcesso(oculta, 'cr')).toMatch(/VALOR_PAGO, 0\) <= 0/);
		expect(receber.tituloLiberado(oculta, { valor_pago: 50, data_pagamento: '2026-01-01' })).toBe(false);
	});
});

describe('corpo da gravação', () => {
	const { normalizar, iguais } = receber._interno;
	test('só os campos da tela; nunca baixa, agrupamento, parcela de contrato ou remessa', () => {
		const d = normalizar({ valor: '1.234,56', valor_pago: 10, data_pagamento: '2026-01-01', agrup_destino: 0, parcela_id: null, impresso: 'N', em_remessa: 'N', parcela: 3,
			competencia: '072026', provisao: true, documento: '  NF 1 ', num_bloqueto: 123 }, false);
		expect(d).toEqual({ valor: 1234.56, competencia: '07/2026', provisao: 'S', documento: 'NF 1', num_bloqueto: '123' });
		expect(normalizar({ parcela: '2', chave_mvto: '9' }, true)).toEqual({ parcela: 2, chave_mvto: 9 });
	});
	test('comparação de valores para saber o que mudou', () => {
		expect(iguais('100.00', 100)).toBe(true);
		expect(iguais(' NF ', 'NF')).toBe(true);
		expect(iguais('', 0)).toBe(true);
		expect(iguais(null, '0.00')).toBe(true);
		expect(iguais('', 5)).toBe(false);
		expect(iguais('NF 1', 'NF 2')).toBe(false);
		expect(iguais(null, '')).toBe(true);
	});
});

describe('recibo', () => {
	test('valor por extenso', () => {
		const { extenso } = acoes._interno;
		expect(extenso(1)).toBe('um real');
		expect(extenso(1234.56)).toBe('mil duzentos e trinta e quatro reais e cinquenta e seis centavos');
		expect(extenso(1200)).toBe('mil e duzentos reais');
		expect(extenso(2000000)).toBe('dois milhões de reais');
		expect(extenso(100)).toBe('cem reais');
		expect(extenso(0.5)).toBe('cinquenta centavos');
	});
});
