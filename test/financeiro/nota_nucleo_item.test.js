/*
 * Item da nota (nota_nucleo.gravarItem), sem banco: o CST do item só vai preenchido quando os tributos são digitados.
 * A coluna mvto_produtos.CST tem padrão '090' e, com REGRA_ICMS = 0, o cálculo (tributacao/digitados.itemDigitado) toma o
 * item por digitado e não aplica a regra fiscal: a nota saía com CST 090, CFOP vazio e impostos zerados (notas 16631 e 16633).
 * Rodar: npx jest test/financeiro/nota_nucleo_item
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

jest.mock('../../services/estoque/movimento', () => ({ movimentar: jest.fn(async () => ({ avisos: [], lotes: [] })) }));
jest.mock('../../services/estoque/unidades', () => ({ custoDoMovimento: jest.fn(() => ({ custoMedio: 1, ultCusto: 1 })) }));
jest.mock('../../services/financeiro/rastreabilidade_nfe', () => ({ gravarDoItem: jest.fn(async () => ({})) }));
jest.mock('../../services/estoque/locacao_serie', () => ({ registrarItem: jest.fn(async () => ({ avisos: [] })) }));

const estoque = require('../../services/estoque/movimento');
const { itemDigitado } = require('../../services/fiscal/tributacao/digitados');
const nucleo = require('../../services/financeiro/nota_nucleo');

const hoje = { data: '2026-12-08', hora: '09:00:00' };
const transacao = { ent_sai: 'S', mov_estoque: 'SSSSSSSSSS', mov_saldo: 'N' };
const nf = { codigo: 1, dt_saida_entrada: '2026-12-08' };
const item = (extra = {}) => ({ produtoId: 50, produto: { tipo: 0 }, quantidade: 1, unitario: 10, desconto: 0, total: 10, cfop: '', ...extra });
const colunasGravadas = async (it) => {
	estoque.movimentar.mockClear();
	await nucleo.gravarItem({ nf, item: it, indice: 0, transacao, setor: 1, hoje, transaction: null, req: {}, filial: 1 });
	return estoque.movimentar.mock.calls[0][0].colunas;
};

describe('gravarItem: CST do item', () => {
	test('sem tributos digitados grava CST em branco (não herda o padrão 090 do banco) e o item não é digitado', async () => {
		const c = await colunasGravadas(item());
		expect(c.CST).toBe('');
		// o item como fica na tabela: REGRA_ICMS padrão 0 e o CST gravado
		expect(itemDigitado({ REGRA_ICMS: 0, CST: c.CST })).toBe(false);
	});
	test('com o padrão do banco (CST 090 e regra 0) o item seria tomado por digitado: é o defeito que o CST em branco evita', () => {
		expect(itemDigitado({ REGRA_ICMS: 0, CST: '090' })).toBe(true);
	});
	test('com tributos digitados mantém o CST e a regra 0 digitados', async () => {
		const c = await colunasGravadas(item({ cfop: '5.102', tributosDigitados: { REGRA_ICMS: 0, CST: '0102', ALIQ_ICMS: 0 } }));
		expect(c).toMatchObject({ CST: '0102', REGRA_ICMS: 0, CFOP: '5.102' });
		expect(itemDigitado({ REGRA_ICMS: c.REGRA_ICMS, CST: c.CST })).toBe(true);
	});
});
