/*
 * POST /fiscal/impostos com COD_HASHED (etapa 6D): as telas recebem da API os códigos codificados (hashids) e o cálculo
 * decodifica empresa, cliente/fornecedor, produtos, serviços e itens de troca como a gravação de /pedidos_venda.
 * Banco não é acessado (contexto e filiais simulados).
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
process.env.SECRET = process.env.SECRET || 'segredo-de-teste';

const Hashids = require('hashids/cjs');
const contexto = require('../../services/fiscal/tributacao/contexto');
const filiais = require('../../utils/filiais_usuario');
const transacaoVenda = require('../../services/fiscal/tributacao/transacao_venda');
const { calcular, decodificarCodigos } = require('../../services/fiscal/tributacao/calcular');

const hash = (n) => new Hashids(process.env.SECRET, 30).encode(n);

afterEach(() => { delete process.env.COD_HASHED; jest.restoreAllMocks(); });

test('COD_HASHED=1: decodifica empresa, cliente, fornecedor, produtos, serviços e itens de troca', () => {
	process.env.COD_HASHED = '1';
	const entrada = {
		empresa_id: hash(11), cliente_id: hash(9001), fornecedor_id: hash(77), transacao: 901,
		produtos: [{ sequencia: 1, produto: hash(9004), quantidade: 2 }, { sequencia: 2, produto_id: hash(9001) }],
		servicos: [{ sequencia: 1, servico: hash(5) }],
		permuta: { transacao: 950, itens: [{ produtoId: hash(9002) }] },
	};
	const r = decodificarCodigos(entrada);
	expect(r).toMatchObject({
		empresa_id: 11, cliente_id: 9001, fornecedor_id: 77, transacao: 901,
		produtos: [{ sequencia: 1, produto: 9004, quantidade: 2 }, { sequencia: 2, produto_id: 9001 }],
		servicos: [{ sequencia: 1, servico: 5 }],
		permuta: { transacao: 950, itens: [{ produtoId: 9002 }] },
	});
	expect(entrada.empresa_id).toBe(hash(11)); // não altera o corpo recebido
});

test('sem COD_HASHED: números e textos numéricos ficam como número; o que não é código fica como veio', () => {
	const r = decodificarCodigos({ empresa_id: '11', cliente_id: 9001, produtos: [{ produto: 'abc' }] });
	expect(r).toEqual({ empresa_id: 11, cliente_id: 9001, produtos: [{ produto: 'abc' }] });
	expect(decodificarCodigos(null)).toBeNull();
	expect(decodificarCodigos({ empresa_id: 1, cliente_id: 2 })).toEqual({ empresa_id: 1, cliente_id: 2 });
});

test('calcular: confere a filial e monta o cabeçalho com os códigos já decodificados', async () => {
	process.env.COD_HASHED = '1';
	const liberada = jest.spyOn(filiais, 'liberada').mockResolvedValue(true);
	jest.spyOn(transacaoVenda, 'codigoDoParametro').mockResolvedValue(0);
	const cabecalho = jest.spyOn(contexto, 'carregarCabecalho').mockRejectedValue(new contexto.ErroCalculo('x', 422, ['parou aqui']));
	await expect(calcular({
		empresa_id: hash(11), cliente_id: hash(9001), transacao: 901,
		produtos: [{ sequencia: 1, produto: hash(9004), quantidade: 1, valor_unitario: 10 }],
	}, { req: { userId: 1 } })).rejects.toMatchObject({ status: 422, detalhes: ['parou aqui'] });
	expect(liberada).toHaveBeenCalledWith({ userId: 1 }, 11);
	expect(cabecalho.mock.calls[0][0]).toMatchObject({ empresa_id: 11, cliente_id: 9001, produtos: [{ produto: 9004 }] });
});
