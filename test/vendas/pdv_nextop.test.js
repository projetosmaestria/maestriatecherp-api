// SAX PDV: Nextop (monitoramento do caixa), decisões de 20/12/2026. Regras sem banco: espécies das formas de pagamento,
// caixa da Nextop na abertura, valor do caixa e o bloqueio do fechamento com cupom aberto.
jest.mock('../../services/vendas/conferencia/comum', () => {
	const real = jest.requireActual('../../services/vendas/conferencia/comum');
	return { ...real, primeira: jest.fn(), consultar: jest.fn(), executar: jest.fn(), P: () => 'x', PRI: () => 'x_principal', PUB: () => 'x_publico' };
});
const c = require('../../services/vendas/conferencia/comum');
const nextop = require('../../services/vendas/pdv/nextop');

beforeEach(() => {
	c.primeira.mockReset();
	c.consultar.mockReset();
});

describe('MaestriaTech PDV: Nextop', () => {
	test('espécie de cada forma pelo tipo de recebimento (99 = PERSONALIZADO)', async () => {
		c.consultar.mockResolvedValueOnce([
			{ CODIGO: 1, DESCRICAO: 'Dinheiro', ESPECIE: '1' },
			{ CODIGO: 3, DESCRICAO: 'Cartão de crédito Cielo', ESPECIE: '3' },
			{ CODIGO: 17, DESCRICAO: 'PIX', ESPECIE: '99' },
		]);
		const e = await nextop.especies({ dinheiro: 1, credito: 3, debito: 0, pix: 17, prazo: 0 });
		expect(e.dinheiro).toEqual({ codigo: 1, descricao: 'Dinheiro' });
		expect(e.credito).toEqual({ codigo: 3, descricao: 'Cartão de crédito Cielo' });
		expect(e.pix).toEqual({ codigo: 99, descricao: 'PERSONALIZADO' });
		expect(e.debito).toEqual({ codigo: 99, descricao: 'PERSONALIZADO' });
		expect(e.prazo.codigo).toBe(99);
	});

	test('sem o tipo do dinheiro, o dinheiro continua sendo a espécie 1', async () => {
		const e = await nextop.especies({});
		expect(e.dinheiro).toEqual({ codigo: 1, descricao: 'DINHEIRO' });
		expect(c.consultar).not.toHaveBeenCalled();
	});

	test('descrição cortada em 25 caracteres (limite da libCash32)', async () => {
		c.consultar.mockResolvedValueOnce([{ CODIGO: 4, DESCRICAO: 'Cartão de débito da maquininha nova', ESPECIE: '2' }]);
		const e = await nextop.especies({ debito: 4 });
		expect(e.debito.descricao).toHaveLength(25);
	});

	test('base sem as tabelas da Nextop: integração desligada', async () => {
		c.primeira.mockRejectedValueOnce(Object.assign(new Error("Table 'x_principal.integracao_nextop' doesn't exist"), { parent: { code: 'ER_NO_SUCH_TABLE' }, original: { code: 'ER_NO_SUCH_TABLE' } }));
		expect(await nextop.parametro(1)).toBeNull();
	});

	test('caixa da Nextop na abertura: obrigatório com a integração ativa', async () => {
		c.primeira.mockResolvedValue({ ID: 1, ATIVO: 'S', SERVIDOR: '10.0.0.5', PORTA: 8090 });
		await expect(nextop.caixaDaAbertura(1, { nextop_caixa: 0 }, '')).rejects.toMatchObject({ status: 422, codigo: 'nextop_caixa' });
		await expect(nextop.caixaDaAbertura(1, { nextop_caixa: 0 }, '1000')).rejects.toMatchObject({ codigo: 'nextop_caixa' });
		expect(await nextop.caixaDaAbertura(1, { nextop_caixa: 4 }, '')).toBe(4);
		expect(await nextop.caixaDaAbertura(1, { nextop_caixa: 4 }, '7')).toBe(7);
	});

	test('caixa da Nextop é ignorado com a integração desligada', async () => {
		c.primeira.mockResolvedValue({ ID: 1, ATIVO: 'N', SERVIDOR: '', PORTA: 8090 });
		expect(await nextop.caixaDaAbertura(1, { nextop_caixa: 0 }, '')).toBe(0);
	});

	test('valor do caixa = soma das espécies da sessão (como o desktop)', () => {
		expect(nextop.valorDoCaixa({ dinheiro: 100.1, cartao: 50.2, pix: 30, cheque_recebido: 0, credito_cliente: 0, cheque_emitido: 0, credito_fornecedor: 0, outro: 999 })).toBe(180.3);
		expect(nextop.valorDoCaixa(null)).toBe(0);
	});

	test('fechamento com cupom aberto: 409 com a lista, como o desktop', () => {
		const e = nextop.erroCupomAberto([{ cupom: 41, usuario: 7, apelido: 'ANA' }], 7);
		expect(e.status).toBe(409);
		expect(e.codigo).toBe('nextop_cupom_aberto');
		expect(e.message).toMatch(/o cupom 41 \(ANA\) da Nextop está aberto/);
		expect(e.message).toMatch(/Cancele a venda em andamento/);
		const outro = nextop.erroCupomAberto([{ cupom: 41, usuario: 7, apelido: 'ANA' }, { cupom: 42, usuario: 8, apelido: 'BIA' }], 7);
		expect(outro.message).toMatch(/os cupons 41 \(ANA\), 42 \(BIA\)/);
		expect(outro.message).toMatch(/operador que abriu/);
	});
});
