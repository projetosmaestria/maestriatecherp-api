/*
 * Cadastro de produtos (controllers/compra/produto_cadastro.js): como o desktop (CadProdutos.pas, "Fator quantidade"),
 * o fator de uma unidade não muda quando há movimento de faturamento (TIPO F) com aquela unidade e o fator atual
 * (409 com a mensagem); unidade sem movimento ou sem troca de fator passa. Sem banco.
 * Rodar: npx jest test/estoque/produto_fator
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../services/precos', () => ({}));
jest.mock('../../services/estoque/movimento', () => ({}));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));

const publico = require('../../databases/sq_publico');
const { interno } = require('../../controllers/compra/produto_cadastro');

const ATUAIS = [{ codigo: 36743, item: 1, sigla: 'M2', fator_qtde: '1.0000000' }, { codigo: 36744, item: 2, sigla: 'UND', fator_qtde: '6.2500000' }];

test('troca do fator da UND (6,25 → 5) com movimentos F: 409 com a mensagem do desktop', async () => {
	publico.query.mockResolvedValue([{ qtd: 3 }]);
	await expect(interno.conferirTrocaDeFator(5722, [{ codigo: 36744, sigla: 'UND', fator_qtde: 5 }], ATUAIS)).rejects.toMatchObject({
		status: 409,
		message: expect.stringMatching(/Não é possível alterar o fator quantidade: existem movimentos de faturamento deste produto com este fator \(UND com fator 6,25: 3 movimentos\)/),
	});
	const [sql, opcoes] = publico.query.mock.calls[0];
	expect(sql).toMatch(/TIPO = 'F' AND PRODUTO = :codigo AND ITEM_UNID = :item AND ABS\(FATOR_QTDE - :fator\)/);
	expect(opcoes.replacements).toEqual({ codigo: 5722, item: 2, fator: 6.25 });
});

test('sem movimento com o fator atual, a troca passa', async () => {
	publico.query.mockResolvedValue([{ qtd: 0 }]);
	await expect(interno.conferirTrocaDeFator(5722, [{ codigo: 36744, sigla: 'UND', fator_qtde: 5 }], ATUAIS)).resolves.toBeUndefined();
});

test('mesmo fator ou unidade nova não consultam movimentos', async () => {
	await interno.conferirTrocaDeFator(5722, [{ codigo: 36744, sigla: 'UND', fator_qtde: 6.25 }, { codigo: 0, sigla: 'CX', fator_qtde: 12 }], ATUAIS);
	expect(publico.query).not.toHaveBeenCalled();
});
