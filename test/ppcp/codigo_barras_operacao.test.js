/*
 * Código de barras da operação da OP (services/ppcp/roteiro.js codigoBarrasLivre), sem banco.
 * Rodar: npx jest test/ppcp/codigo_barras_operacao.test.js
 */
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn() }));

const db = require('../../databases/sq_producao');
const { codigoBarrasOperacao, codigoBarrasLivre } = require('../../services/ppcp/roteiro');

const usado = (sim) => db.query.mockResolvedValue([{ usado: sim ? 1 : 0 }]);
beforeEach(() => jest.clearAllMocks());

test('a fórmula do desktop repete o código nas OPs 27, 270 e 2700', () => {
	expect(new Set([27, 270, 2700].map((op) => codigoBarrasOperacao(op, 94))).size).toBe(1);
});
test('código livre fica igual ao do desktop; usado por outra OP leva os zeros à esquerda', async () => {
	usado(false);
	expect(await codigoBarrasLivre(270, 94)).toBe('2700000000094');
	usado(true);
	expect(await codigoBarrasLivre(270, 94)).toBe('0002700000094');
	expect(await codigoBarrasLivre(2700, 94)).toBe('0027000000094');
});
test('OP de 6 dígitos não repete e não consulta o banco', async () => {
	expect(await codigoBarrasLivre(123456, 94)).toBe('1234560000094');
	expect(db.query).not.toHaveBeenCalled();
});
test('na alteração, o código alternativo já gravado continua; se a etapa muda, é calculado de novo', async () => {
	usado(false);
	expect(await codigoBarrasLivre(270, 94, { atual: '0002700000094' })).toBe('0002700000094');
	expect(await codigoBarrasLivre(270, 95, { atual: '0002700000094' })).toBe('2700000000095');
});
