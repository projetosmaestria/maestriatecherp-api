/*
 * Cliente na nota de entrada (services/financeiro/nota_entrada_cliente): regras puras, sem banco.
 * Rodar: npx jest test/financeiro/nota_entrada_cliente
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
for (const m of ['../../services/financeiro/baixa/credito', '../../services/vendas/nota_saida/dados', '../../services/vendas/nota_saida_nucleo', '../../services/fiscal/tributacao/devolucao', '../../services/estoque/unidades']) jest.doMock(m, () => ({}));
jest.mock('../../utils/filiais_usuario', () => ({}));
const { aceitaOrigem, exigeOrigem, conferir, conferirOrigem, conferirItens, tipoDaParcela } = require('../../services/financeiro/nota_entrada_cliente');

const nota = (x = {}) => ({ SERIE_NOME: 'NF', NUMERO_NF: 95, CANCELADA: 'N', FILIAL: 1, ENT_SAI: 'S', CLI_FOR: 'C', CODIGO_CLI_FOR: 2, MODELO: '55', ...x });
const origem = (x = {}, extra = {}) => conferirOrigem({ nota: nota(x), filial: 1, cliente: 2, transacao: { TIPO: 'D' }, modelo: '55', ...extra });

test('nota de origem: aceita na devolução ou com "Exige nota referenciada"; exigida só sem a chave digitada', () => {
	expect(aceitaOrigem({ TIPO: 'D', REFERENCIAR: 'N' })).toBe(true);
	expect(aceitaOrigem({ TIPO: 'O', REFERENCIAR: 'S' })).toBe(true);
	expect(aceitaOrigem({ TIPO: 'O', REFERENCIAR: 'N' })).toBe(false);
	expect(exigeOrigem({ REFERENCIAR: 'S', DIGITAR_CHAVE_NF: 'N' })).toBe(true);
	expect(exigeOrigem({ REFERENCIAR: 'S', DIGITAR_CHAVE_NF: 'S' })).toBe(false);
	expect(exigeOrigem({ TIPO: 'D', REFERENCIAR: 'N' })).toBe(false);
});
test('nota de origem: cancelada, de outra empresa, de entrada e de outro cliente', () => {
	expect(origem()).toEqual([]);
	expect(origem({ CANCELADA: 'S' })[0]).toMatch(/cancelada/);
	expect(origem({ FILIAL: 2 })[0]).toMatch(/outra empresa/);
	expect(origem({ ENT_SAI: 'E' })[0]).toMatch(/não é de saída/);
	expect(origem({ CODIGO_CLI_FOR: 3 })[0]).toMatch(/outro cliente/);
	expect(origem({ CLI_FOR: 'F' })[0]).toMatch(/outro cliente/);
});
test('nota de origem: cupom de consumidor pode ser de outro cliente; série fiscal só devolve série fiscal', () => {
	expect(origem({ CODIGO_CLI_FOR: 3, MODELO: '65' })).toEqual([]);
	expect(origem({ MODELO: '99' })[0]).toMatch(/série fiscal/);
	expect(origem({ MODELO: '99' }, { modelo: '01' })).toEqual([]);
	expect(origem({ MODELO: '99' }, { transacao: { TIPO: 'O' } })).toEqual([]);
});

const o = (x = {}) => ({ origem: { movimentoId: 1, quantidade: 20, devolvidaBase: 5, valorUnitario: 42.9, fatorQtde: 1, ...x } });
const item = (x = {}) => ({ numero: 1, quantidade: 15, unitario: 42.9, ...x });
test('itens: saldo da origem, somando as linhas repetidas do mesmo item', () => {
	expect(conferirItens([item()], [o()])).toEqual([]);
	expect(conferirItens([item({ quantidade: 16 })], [o()])[0]).toMatch(/saldo.*\(15\)/);
	expect(conferirItens([item({ quantidade: 10 }), item({ numero: 2, quantidade: 6 })], [o(), o()])).toEqual([expect.stringMatching(/^Item 2: .*\(5\)/)]);
	expect(conferirItens([item()], [{}])[0]).toMatch(/não está na nota de origem/);
});
test('itens: unidade com fator (caixa com 12) contra a venda em unidade', () => {
	expect(conferirItens([item({ quantidade: 1, unitario: 514.8, unid: { fatorQtde: 12 } })], [o()], { travarValor: true })).toEqual([]);
	expect(conferirItens([item({ quantidade: 2, unitario: 514.8, unid: { fatorQtde: 12 } })], [o()])[0]).toMatch(/\(1,25\)/);
});
test('itens: preço só é travado quando a transação pede', () => {
	expect(conferirItens([item({ unitario: 50 })], [o()])).toEqual([]);
	expect(conferirItens([item({ unitario: 50 })], [o()], { travarValor: true })[0]).toMatch(/preço.*42,90/);
});
test('nota de fornecedor (aplicativo): passa sem ler o banco; só a nota de origem é recusada', async () => {
	const banco = require('../../databases/sq_principal');
	expect(await conferir({ corpo: {}, filial: 1, transacaoCodigo: 2, cliFor: 'F', cliente: 6, itens: [] })).toEqual({ erros: [], contexto: null });
	expect((await conferir({ corpo: { nota_devolvida: 95 }, filial: 1, transacaoCodigo: 2, cliFor: 'F', cliente: 6, itens: [] })).erros[0]).toMatch(/só vale na nota de entrada de cliente/);
	expect(banco.query).not.toHaveBeenCalled();
});
test('saída de cliente (integração): passa sem ler o banco, como antes', async () => {
	const banco = require('../../databases/sq_principal');
	expect(await conferir({ corpo: {}, filial: 1, transacaoCodigo: 40, entSai: 'S', cliFor: 'C', cliente: 9, itens: [] })).toEqual({ erros: [], contexto: null });
	expect((await conferir({ corpo: { nota_devolvida: 95 }, filial: 1, transacaoCodigo: 40, entSai: 'S', cliFor: 'C', cliente: 9, itens: [] })).erros[0]).toMatch(/só vale na nota de entrada de cliente/);
	expect(banco.query).not.toHaveBeenCalled();
});
test('tipo de recebimento da parcela: o informado ou o padrão do cliente', () => {
	expect(tipoDaParcela({ tipo_recebimento: '4' }, { tipoRecebimento: 9 })).toBe(4);
	expect(tipoDaParcela({ tipo_pagamento: 3 }, null)).toBe(3);
	expect(tipoDaParcela({}, { tipoRecebimento: 9 })).toBe(9);
	expect(tipoDaParcela({}, null)).toBe(0);
});
