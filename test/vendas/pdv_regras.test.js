/*
 * SAX PDV (Venda rápida no SAX Separação): regras puras — leitura do código (multiplicador e etiqueta de balança),
 * pagamento (troco só do dinheiro), parcelas por espécie, total conferido e normalização da venda.
 * Rodar: npx jest test/vendas/pdv_regras
 */
const r = require('../../services/vendas/pdv/regras');

const erro = (fn) => { try { fn(); } catch (e) { return e; } return null; };

describe('leitura do código', () => {
	test('multiplicador N*código (com vírgula e x)', () => {
		expect(r.lerCodigo('3*7891234567890')).toEqual({ codigo: '7891234567890', multiplicador: 3 });
		expect(r.lerCodigo('1,5*ABC')).toEqual({ codigo: 'ABC', multiplicador: 1.5 });
		expect(r.lerCodigo('2x123')).toEqual({ codigo: '123', multiplicador: 2 });
		expect(r.lerCodigo(' 789 ')).toEqual({ codigo: '789', multiplicador: null });
		expect(r.lerCodigo('0*789').multiplicador).toBeNull();
	});

	test('etiqueta de balança: 7 dígitos do produto + valor em centavos', () => {
		expect(r.lerEtiquetaBalanca('2000123012345')).toEqual({ codigoProduto: '2000123', valor: 12.34 });
		expect(r.lerEtiquetaBalanca('200012300000X')).toBeNull();
		expect(r.lerEtiquetaBalanca('2000123000005')).toBeNull();
		expect(r.lerEtiquetaBalanca('789123')).toBeNull();
		expect(r.quantidadeDaEtiqueta(12.34, 39.9)).toBe(0.309);
		expect(r.quantidadeDaEtiqueta(10, 0)).toBe(0);
	});

	test('palavras da busca', () => {
		expect(r.palavras('  parafuso   inox 3/8 ')).toEqual(['PARAFUSO', 'INOX', '3/8']);
	});
});

describe('pagamento', () => {
	test('troco só do dinheiro', () => {
		expect(r.conferirPagamento({ dinheiro: 50 }, 42.3)).toMatchObject({ dinheiro: 50, pago: 50, troco: 7.7 });
		expect(r.conferirPagamento({ dinheiro: 10, pix: 32.3 }, 42.3)).toMatchObject({ troco: 0 });
		const e = erro(() => r.conferirPagamento({ pix: 50 }, 42.3));
		expect(e).toMatchObject({ status: 422, codigo: 'troco_sem_dinheiro' });
	});

	test('pagamento que não cobre o total', () => {
		const e = erro(() => r.conferirPagamento({ dinheiro: 40 }, 42.3));
		expect(e).toMatchObject({ status: 422, codigo: 'pagamento_insuficiente', dados: { falta: 2.3 } });
	});

	test('cartão sem código ou valor', () => {
		expect(erro(() => r.conferirPagamento({ cartoes: [{ valor: 10 }] }, 10)).codigo).toBe('pagamento_invalido');
		expect(erro(() => r.conferirPagamento({ cartoes: [{ cartao: 2 }] }, 10)).codigo).toBe('pagamento_invalido');
	});
});

describe('parcelas do pagamento', () => {
	const tipos = { dinheiro: 1, pix: 17, credito: 3, debito: 4, cliente: 9 };
	test('um título à vista por espécie, o dinheiro sem o troco, e o a prazo pela forma', () => {
		const pagamento = r.conferirPagamento({ dinheiro: 50, pix: 20, cartoes: [{ cartao: 7, valor: 30 }], prazo: 40 }, 132);
		const l = r.montarParcelas({
			pagamento, hoje: '2026-12-19', tipos, tipoCartao: () => tipos.debito,
			prazoParcelas: [{ valor: 20, vencimento: '2027-01-18' }, { valor: 20, vencimento: '2027-02-17' }],
		});
		expect(l).toEqual([
			{ parcela: 1, valor: 42, vencimento: '2026-12-19', tipo: 1, especie: 'dinheiro' },
			{ parcela: 2, valor: 20, vencimento: '2026-12-19', tipo: 17, especie: 'pix' },
			{ parcela: 3, valor: 30, vencimento: '2026-12-19', tipo: 4, especie: 'cartao', cartao: 0 },
			{ parcela: 4, valor: 20, vencimento: '2027-01-18', tipo: 9, especie: 'prazo' },
			{ parcela: 5, valor: 20, vencimento: '2027-02-17', tipo: 9, especie: 'prazo' },
		]);
	});

	test('sem tipo da espécie usa o do cliente; a prazo sem forma é recusado', () => {
		const pagamento = r.conferirPagamento({ dinheiro: 10, prazo: 5 }, 15);
		expect(erro(() => r.montarParcelas({ pagamento, hoje: '2026-12-19', tipos: { cliente: 9 } })).codigo).toBe('sem_forma_prazo');
		const so = r.conferirPagamento({ dinheiro: 10 }, 10);
		expect(r.montarParcelas({ pagamento: so, hoje: '2026-12-19', tipos: { cliente: 9 } })[0].tipo).toBe(9);
	});

	test('total da nota diferente do mostrado na estação (um centavo já conta): 409', () => {
		expect(erro(() => r.conferirTotal(100.02, 100))).toMatchObject({ status: 409, codigo: 'total_diferente' });
		expect(erro(() => r.conferirTotal(100.01, 100))).toMatchObject({ codigo: 'total_diferente' });
		expect(erro(() => r.conferirTotal(100.004, 100))).toBeNull();
		expect(erro(() => r.conferirTotal(100, undefined))).toBeNull();
	});
});

describe('normalização da venda', () => {
	const chave = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';
	test('venda válida', () => {
		const v = r.normalizarVenda({ chave, itens: [{ produto: 5, quantidade: '1,5', valor_unitario: 10, desconto: 1, multiplicado: true }], cpf: '123.456.789-09', total: 14, pagamentos: { dinheiro: 20 } });
		expect(v).toMatchObject({ chave, cpf: '12345678909', total: 14, offline: false, itens: [{ produto: 5, quantidade: 1.5, unitario: 10, desconto: 1, multiplicado: true }] });
	});

	test('venda offline (etapa 7a): data e hora da venda e a sessão de caixa', () => {
		const v = r.normalizarVenda({ chave, itens: [{ produto: 5, quantidade: 1, valor_unitario: 10 }], total: 10, pagamentos: { dinheiro: 10 }, offline: true, vendida_em: '2026-12-19T14:05:09.123Z', caixa_sessao: '6' });
		expect(v).toMatchObject({ offline: true, vendidaEm: '2026-12-19 14:05:09', caixaSessao: 6 });
		const e = erro(() => r.normalizarVenda({ chave, itens: [{ produto: 5, quantidade: 1 }], offline: 'S' }));
		expect(e.dados.erros).toEqual([expect.stringMatching(/data e a hora da venda offline/)]);
	});

	test('lista todos os problemas', () => {
		const e = erro(() => r.normalizarVenda({ chave: 'x', itens: [{ produto: 0, quantidade: 0 }], cpf: '123' }));
		expect(e.status).toBe(422);
		expect(e.dados.erros).toEqual(expect.arrayContaining([expect.stringMatching(/Chave/), expect.stringMatching(/produto não informado/), expect.stringMatching(/quantidade/), expect.stringMatching(/CPF/)]));
	});

	test('perfil das permissões da nota: 020 no lugar da 031 e sem conferência de custo, vencimentos e tabela', () => {
		expect(r.PERMISSOES_NOTA.precoMinimo.codigo).toBe('020.03');
		expect(r.PERMISSOES_NOTA.liberarVenda.codigo).toBe('020.04');
		expect(r.PERMISSOES_NOTA.vendedor.codigo).toBe('020.13');
		expect(r.PERMISSOES_NOTA.abaixoCusto).toBeNull();
		expect(r.PERMISSOES_NOTA.vencimentos).toBeNull();
		expect(r.PERMISSOES_NOTA.tabela).toBeNull();
	});
});
