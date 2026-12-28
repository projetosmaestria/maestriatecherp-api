// SAX PDV: vendedor da venda, preço do item na embalagem ao trocar o cliente e aviso de garantia (sem banco).
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../services/vendas/conferencia/comum', () => {
	const real = jest.requireActual('../../services/vendas/conferencia/comum');
	return { ...real, primeira: jest.fn(), consultar: jest.fn(), executar: jest.fn(), exigirPermissao: jest.fn(), apelidoDe: jest.fn(async (v) => `Vendedor ${v}`), P: () => 'x', PRI: () => 'x_principal', PUB: () => 'x_publico' };
});
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn(async (r, col) => ` AND ${col} IN (1)`) }));
jest.mock('../../services/precos/venda', () => ({ carregar: jest.fn() }));
jest.mock('../../services/vendas/pdv/estacao', () => ({ daMaquina: jest.fn(async () => null) }));
const c = require('../../services/vendas/conferencia/comum');
const filiais = require('../../utils/filiais_usuario');
const precoVenda = require('../../services/precos/venda');
const dadosNota = require('../../services/vendas/nota_saida/dados');
const contexto = require('../../services/vendas/pdv/contexto');
const produto = require('../../services/vendas/pdv/produto');
const garantia = require('../../services/vendas/pdv/garantia');

const req = { userId: 7 };
beforeEach(() => {
	c.primeira.mockReset();
	c.consultar.mockReset();
	c.exigirPermissao.mockReset();
	c.apelidoDe.mockClear();
	filiais.liberada.mockResolvedValue(true);
});

describe('MaestriaTech PDV: vendedor', () => {
	const clientes = [{ CODIGO: 10, NOME: 'Ana', VENDEDOR: 3 }, { CODIGO: 11, NOME: 'Bia', VENDEDOR: 0 }];
	test.each([
		['O', [3, 7]], ['C', [3, 7]], ['L', [7, 7]], ['V', [null, null]],
	])('cliente escolhido com VENDEDOR_PRINC = %s', async (parametro, esperado) => {
		c.consultar.mockResolvedValueOnce(clientes);
		c.primeira.mockResolvedValueOnce({ VENDEDOR_PRINC: parametro });
		const r = await contexto.buscarClientes(req, { empresa: 1, busca: 'maria' });
		expect(r.clientes.map((x) => x.vendedor_inicial && x.vendedor_inicial.codigo)).toEqual(esperado);
		if (esperado[0]) expect(r.clientes[0].vendedor_inicial.apelido).toBe(`Vendedor ${esperado[0]}`);
	});

	test('lista só os ativos com nome, com o apelido no lugar do nome vazio', async () => {
		c.consultar.mockResolvedValueOnce([{ CODIGO: 3, NOME: 'Rafael Lima', APELIDO: 'rafael' }, { CODIGO: 4, NOME: '', APELIDO: 'ju' }, { CODIGO: 5, NOME: '', APELIDO: '' }]);
		const r = await contexto.vendedores(req, { empresa: 1 });
		expect(r.vendedores).toEqual([{ codigo: 3, nome: 'Rafael Lima', apelido: 'rafael' }, { codigo: 4, nome: 'ju', apelido: 'ju' }]);
		expect(c.consultar.mock.calls[0][0]).toMatch(/ATIVO, 'S'\) <> 'N'/);
	});

	test('sem empresa, empresa não liberada ou sem a 020.01: não lista', async () => {
		await expect(contexto.vendedores(req, {})).rejects.toMatchObject({ status: 422 });
		filiais.liberada.mockResolvedValue(false);
		await expect(contexto.vendedores(req, { empresa: 2 })).rejects.toMatchObject({ status: 403, codigo: 'empresa_nao_liberada' });
		filiais.liberada.mockResolvedValue(true);
		c.exigirPermissao.mockRejectedValue(Object.assign(new Error('sem permissão'), { status: 403 }));
		await expect(contexto.vendedores(req, { empresa: 1 })).rejects.toMatchObject({ status: 403 });
		await expect(garantia.consultar(req, { empresa: 1, cliente: 9, produtos: '1' })).rejects.toMatchObject({ status: 403 });
		expect(c.consultar).not.toHaveBeenCalled();
	});
});

describe('MaestriaTech PDV: preço pela unidade do item', () => {
	test('unidades=9 devolve o preço da embalagem, junto com os produtos de codigos', async () => {
		jest.spyOn(dadosNota, 'destinatario').mockResolvedValue(null);
		c.primeira.mockImplementation(async (sql) => (/empresas/.test(sql) ? { FILIAL: 1, CLIENTE_PADRAO: 1 } : null));
		c.consultar.mockImplementation(async (sql, r) => {
			if (/SELECT PRODUTO, ITEM/.test(sql)) return [{ PRODUTO: 8, ITEM: 2 }];
			if (/U\.FATOR_QTDE/.test(sql)) return [{ CODIGO: 8, PRODUTO: 8, ITEM: 1, SIGLA: 'UN', PADR_SAI: 'S' }, { CODIGO: 9, PRODUTO: 8, ITEM: 2, SIGLA: 'MIL', PADR_SAI: 'N' }];
			if (/NUM_FABRICANTE/.test(sql)) return r.codigos.map((x) => ({ CODIGO: x, DESCRICAO: `Produto ${x}`, GARANTIA: 0 }));
			return [];
		});
		precoVenda.carregar.mockResolvedValue({ produto: ({ itemUnid }) => ({ unitario: itemUnid === 2 ? 900 : 1, minimo_unitario: 0 }) });
		const r = await produto.buscar(req, { empresa: 1, cliente: 5, codigos: '8', unidades: '9' });
		expect(r.produtos.map((p) => [p.produto, p.unidade.id, p.valor_unitario])).toEqual([[8, 8, 1], [8, 9, 900]]);
	});
});

describe('MaestriaTech PDV: aviso de garantia', () => {
	const empresa = (x = {}) => c.primeira.mockImplementation(async (sql) => (/AVISO_GARANTIA/.test(sql) ? { FILIAL: 1, CLIENTE_PADRAO: 1, AVISO_GARANTIA: 'S', ...x } : null));

	test('produto comprado dentro do prazo', async () => {
		empresa();
		c.consultar.mockResolvedValueOnce([{ CODIGO: 20, DESCRICAO: 'Furadeira', GARANTIA: 12, COMPRADO: '2.000', SIGLA: 'UN' }]);
		const r = await garantia.consultar(req, { empresa: 1, cliente: 9, produtos: '20,20,21' });
		expect(r.avisos).toEqual([{ produto: 20, descricao: 'Furadeira', meses: 12, quantidade: 2, unidade: 'UN', mensagem: 'Furadeira: este cliente comprou 2 UN há menos de 12 meses (prazo da garantia).' }]);
		const [sql, valores] = c.consultar.mock.calls[0];
		expect(valores).toEqual({ cliente: 9, produtos: [20, 21] });
		expect(sql).toMatch(/AND NF\.FILIAL IN \(1\)/);
		expect(sql).toMatch(/CANCELADA = 'N'/);
	});

	test('parâmetro desligado ou cliente padrão: sem aviso e sem consulta', async () => {
		empresa({ AVISO_GARANTIA: 'N' });
		expect(await garantia.consultar(req, { empresa: 1, cliente: 9, produtos: '20' })).toEqual({ avisos: [] });
		empresa();
		expect(await garantia.consultar(req, { empresa: 1, cliente: 1, produtos: '20' })).toEqual({ avisos: [] });
		expect(c.consultar).not.toHaveBeenCalled();
	});

	test('sem cliente ou sem produtos: 422', async () => {
		await expect(garantia.consultar(req, { empresa: 1, produtos: '20' })).rejects.toMatchObject({ status: 422 });
		await expect(garantia.consultar(req, { empresa: 1, cliente: 9, produtos: 'x' })).rejects.toMatchObject({ status: 422 });
	});

	test('texto: um mês e quantidade com casas', () => {
		expect(garantia.mensagem({ descricao: 'Fio', meses: 1, quantidade: 2.5, unidade: 'M' })).toBe('Fio: este cliente comprou 2,5 M há menos de 1 mês (prazo da garantia).');
	});
});
