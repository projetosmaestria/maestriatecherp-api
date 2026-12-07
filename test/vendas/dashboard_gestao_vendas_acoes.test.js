const r = require('../../services/vendas/gestao_vendas/dashboard_acoes_regras');

const agora = new Date(2026, 11, 5, 10, 30); // 05/12/2026 10:30

describe('Dashboard da Gestão de Vendas: efetuar contato', () => {
	test('canal da lista, mensagem obrigatória e efetivado', () => {
		expect(r.contato({ canal: 'whatsapp', mensagem: ' Falou com o comprador ', efetivado: true }))
			.toEqual({ canal: 'WHATSAPP', mensagem: 'Falou com o comprador', efetivado: true });
		expect(r.contato({ canal: 'TELEFONE', mensagem: 'x', efetivado: 'S' }).efetivado).toBe(true);
		expect(r.contato({ canal: 'TELEFONE', mensagem: 'x' }).efetivado).toBe(false);
	});

	test('Skype não é oferecido em contato novo; lista todos os erros', () => {
		try {
			r.contato({ canal: 'SKYPE', mensagem: '' });
			throw new Error('não recusou');
		} catch (e) {
			expect(e.status || e.statusCode || 422).toBe(422);
			expect(e.message).toContain('canal');
			expect(e.message).toContain('Escreva');
		}
		expect(() => r.contato({ canal: 'OUTRO', mensagem: 'a'.repeat(5001) })).toThrow('5000');
	});
});

describe('Dashboard da Gestão de Vendas: retorno', () => {
	test('texto padrão sem forçar maiúsculas', () => {
		expect(r.retorno({ data: '2026-12-08', hora: '14:00', responsavel: 7 }, agora)).toEqual({
			responsavel: 7, dataHora: '2026-12-08 14:00:00', observacao: 'Agendou retorno para 08/12/2026 14:00',
		});
		expect(r.retorno({ data: '2026-12-05', hora: '10:31', responsavel: 7, observacao: 'Ligar de manhã' }, agora).observacao)
			.toBe('Ligar de manhã');
	});

	test('recusa data e hora passadas, hora inválida e sem responsável', () => {
		expect(() => r.retorno({ data: '2026-12-05', hora: '10:30', responsavel: 7 }, agora)).toThrow('futuras');
		expect(() => r.retorno({ data: '2026-12-04', hora: '23:59', responsavel: 7 }, agora)).toThrow('futuras');
		expect(() => r.retorno({ data: '2026-12-08', hora: '25:00', responsavel: 7 }, agora)).toThrow('hora');
		expect(() => r.retorno({ data: '', hora: '10:00' }, agora)).toThrow('responsável');
	});
});

describe('Dashboard da Gestão de Vendas: telefone e e-mail', () => {
	test('e-mails sem repetidos (sem diferenciar maiúsculas) e inválidos separados', () => {
		expect(r.emails('a@x.com.br; A@X.com.br, b @y.com;c@')).toEqual({ lista: ['a@x.com.br', 'b@y.com'], invalidos: ['c@'] });
		expect(r.emails(['z@z.com', '', 'z@z.com'])).toEqual({ lista: ['z@z.com'], invalidos: [] });
	});

	test('celular com DDD', () => {
		expect(r.celular('')).toBe('');
		expect(r.celular('(44)99999-1234')).toBe('(44)99999-1234');
		expect(r.celular('+55 (44) 99999-1234')).toBe('(44)99999-1234');
		expect(() => r.celular('9999-1234')).toThrow('DDD');
	});

	test('telefoneEmail junta as listas com ponto e vírgula e lista os erros', () => {
		expect(r.telefoneEmail({ celular: '44999991234', emails: ['a@x.com', 'b@x.com'], emails_cobranca: 'fin@x.com' }))
			.toEqual({ celular: '44999991234', email: 'a@x.com;b@x.com', email_cobranca: 'fin@x.com' });
		expect(() => r.telefoneEmail({ emails: ['ruim'], emails_cobranca: ['tb ruim@'] })).toThrow('E-mail inválido');
	});

	test('mensagem do histórico como o desktop, sem o erro de digitação', () => {
		const m = r.mensagemTelefoneEmail({ email: 'a@x.com', celular: '1' }, { email: 'b@x.com', celular: '2' });
		expect(m).toContain('EMAIL CLIENTE DE : a@x.com -> PARA : b@x.com');
		expect(m).toContain('TELEFONE CELULAR DE : 1 -> PARA : 2');
		expect(m).not.toContain('TEELFONE');
	});
});

describe('Dashboard da Gestão de Vendas: previsão da troca automática', () => {
	test('sem rede: menor entre dias de compra e de troca', () => {
		expect(r.previsao({ dias_compra: 110, dias_troca: 200 }, null, 121)).toBe(11);
		expect(r.previsao({ dias_compra: 300, dias_troca: 119 }, null, 121)).toBe(2);
		expect(r.previsao({ dias_compra: null, dias_troca: 130 }, null, 121)).toBe(0);
		expect(r.previsao({ dias_compra: null, dias_troca: null }, null, 121)).toBe(0);
		expect(r.previsao({ dias_compra: 10, dias_troca: 10 }, null, 0)).toBeNull();
	});

	test('com rede: precisa passar do limite; rede sem compra não troca', () => {
		expect(r.previsao({ rede: 5 }, { compra: 121, troca: 300 }, 121)).toBe(1);
		expect(r.previsao({ rede: 5 }, { compra: 122, troca: 300 }, 121)).toBe(0);
		expect(r.previsao({ rede: 5 }, { compra: 200, troca: 115 }, 121)).toBe(7);
		expect(r.previsao({ rede: 5 }, { compra: null, troca: 300 }, 121)).toBeNull();
	});

	test('faixas de cor', () => {
		expect(r.faixa(0)).toBe('vermelho');
		expect(r.faixa(5)).toBe('vermelho');
		expect(r.faixa(6)).toBe('amarelo');
		expect(r.faixa(10)).toBe('amarelo');
		expect(r.faixa(15)).toBe('verde');
		expect(r.faixa(null)).toBeNull();
	});
});
