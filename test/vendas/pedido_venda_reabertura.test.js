const { lerEntrega, destinoReabertura } = require('../../controllers/vendas/pedido_venda_reabertura')._interno;

describe('entrega do pedido (019.17)', () => {
	const dia = '2026-12-23';
	it('lê data, hora e quem recebeu', () => {
		expect(lerEntrega({ data: '2026-12-22', hora: '14:05', receptor: ' Portaria ' }, dia)).toMatchObject({ limpar: false, data: '2026-12-22', hora: '14:05:00', receptor: 'Portaria', erros: [] });
	});
	it('sem o nome desfaz a entrega, como o desktop', () => {
		expect(lerEntrega({ data: '2026-12-22', hora: '14:05', receptor: '  ' }, dia)).toMatchObject({ limpar: true, data: '1899-12-30', receptor: '', erros: [] });
	});
	it('recusa data futura, hora inválida e nome longo', () => {
		expect(lerEntrega({ data: '2026-12-24', hora: '25:00', receptor: 'x'.repeat(101) }, dia).erros).toHaveLength(3);
		expect(lerEntrega({ data: '2026-02-31', hora: '10:00', receptor: 'Ana' }, dia).erros).toHaveLength(1);
	});
});

describe('reabrir pedido (019.14)', () => {
	it('sem nota válida volta a AI, ou AP com item recusado', () => {
		expect(destinoReabertura({ situacao: 'BM' })).toEqual({ para: 'AI', manterFaturado: false });
		expect(destinoReabertura({ situacao: 'FI', vinculos: 1, faturado: 3, recusados: 1 })).toEqual({ para: 'AP', manterFaturado: false });
	});
	it('faturado com nota válida não reabre; baixado volta a faturado em parte', () => {
		expect(destinoReabertura({ situacao: 'FI', notasAtivas: 1, vinculos: 1, faturado: 3 }).impedimento).toMatch(/nota fiscal válida/);
		expect(destinoReabertura({ situacao: 'BM', notasAtivas: 1, vinculos: 1, faturado: 3 })).toEqual({ para: 'FP', manterFaturado: true });
	});
	it('faturado sem vínculo com nota e situação aberta não reabrem', () => {
		expect(destinoReabertura({ situacao: 'FP', faturado: 2 }).impedimento).toBeTruthy();
		expect(destinoReabertura({ situacao: 'AI' }).impedimento).toBeTruthy();
	});
});
