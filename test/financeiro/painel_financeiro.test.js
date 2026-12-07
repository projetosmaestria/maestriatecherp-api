/*
 * Dashboard Financeiro (controllers/financeiro/painel_financeiro.js): partes puras, sem banco. Os números vêm dos
 * serviços do Fluxo de caixa e do saldo das contas, testados nos próprios arquivos.
 * Rodar: npx jest test/financeiro/painel_financeiro.test.js
 */
const { porPlano, linhaLista } = require('../../controllers/financeiro/painel_financeiro')._interno;

describe('porPlano', () => {
	test('soma por plano, ordena do maior para o menor e ignora os zerados', () => {
		const lista = porPlano([
			{ plano: 1, plano_nome: 'Aluguel', valor: 100 },
			{ plano: 2, plano_nome: 'Salários', valor: 300.105 },
			{ plano: 1, plano_nome: 'Aluguel', valor: 50 },
			{ plano: 3, plano_nome: 'Zerado', valor: 0 },
			{ plano: 0, plano_nome: null, valor: 10 },
		]);
		expect(lista).toEqual([
			{ id: 2, nome: 'Salários', valor: 300.11 },
			{ id: 1, nome: 'Aluguel', valor: 150 },
			{ id: 0, nome: 'Sem plano financeiro', valor: 10 },
		]);
	});

	test('acima de 11 planos junta o restante em "Outros"', () => {
		const linhas = Array.from({ length: 13 }, (_, i) => ({ plano: i + 1, plano_nome: `P${i + 1}`, valor: 100 - i }));
		const lista = porPlano(linhas);
		expect(lista).toHaveLength(11);
		expect(lista[10]).toEqual({ id: null, nome: 'Outros (3 planos)', valor: 88 + 89 + 90 });
	});
});

describe('linhaLista', () => {
	test('título, cheque e cartão no mesmo formato; texto binário em latin1', () => {
		expect(linhaLista('Título', { codigo: 5, documento: 'NF 10', pessoa_nome: 'Cliente', plano_nome: 'Vendas', vencimento: '2026-12-10', data: '2026-12-11', valor: 10.005, filial: 1 }))
			.toMatchObject({ origem: 'Título', documento: 'NF 10', pessoa: 'Cliente', detalhe: 'Vendas', vencimento: '2026-12-10', data: '2026-12-11', valor: 10.01, atrasado: false });
		expect(linhaLista('Cheque', { codigo: 7, numero: '000056', pessoa_nome: 'Fornecedor', historico: Buffer.from('N.º 1', 'latin1'), data: '2024-01-15', valor: 920, atrasado: true }))
			.toMatchObject({ documento: '000056', detalhe: 'N.º 1', vencimento: '2024-01-15', atrasado: true });
		expect(linhaLista('Cartão', { codigo: 9, documento: 'DOC', cartao_nome: 'Visa', conta_nome: 'Banco X', parcela: 2, data: '2026-12-20', valor: 50 }))
			.toMatchObject({ pessoa: 'Visa', detalhe: 'Banco X · parcela 2', parcela: 2 });
	});
});
