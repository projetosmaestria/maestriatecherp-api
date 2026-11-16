/*
 * Regras puras da conferência do recebimento (services/compra/conferencia_recebimento.js), sem banco:
 * quantidade de cada leitura pelo fator da embalagem (decisão 7), situação N/P/I como o desktop, diferenças do resumo
 * final e a conferência das quantidades enviadas (item do pedido, negativo, acima do saldo pelo parâmetro).
 * Rodar: npx jest test/compra/conferencia_recebimento
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn() }));

const c = require('../../services/compra/conferencia_recebimento');

test('leitura soma a embalagem convertida para a unidade do item', () => {
	expect(c.quantidadeDaLeitura(12, 12)).toBe(1); // caixa lida, item em caixa
	expect(c.quantidadeDaLeitura(1, 12)).toBeCloseTo(1 / 12, 7); // peça avulsa, item em caixa de 12
	expect(c.quantidadeDaLeitura(6, 1)).toBe(6); // fardo de 6, item em unidade
	expect(c.quantidadeDaLeitura(0, 0)).toBe(1); // fatores ausentes valem 1
});

test('situação da conferência: N nada, P falta algum item, I tudo conferido (sobra conta como conferido)', () => {
	expect(c.situacaoConferencia([{ disponivel: 5, conferido: 0 }])).toBe('N');
	expect(c.situacaoConferencia([{ disponivel: 5, conferido: 5 }, { disponivel: 2, conferido: 1 }])).toBe('P');
	expect(c.situacaoConferencia([{ disponivel: 5, conferido: 6 }, { disponivel: 2, conferido: 2 }])).toBe('I');
	expect(c.situacaoConferencia([])).toBe('N');
});

test('diferenças do resumo final', () => {
	const r = c.diferencas([
		{ sequencia: 1, produto: 10, descricao: 'A', disponivel: 5, conferido: 3 },
		{ sequencia: 2, produto: 11, descricao: 'B', disponivel: 2, conferido: 2 },
		{ sequencia: 3, produto: 12, descricao: 'C', disponivel: 1, conferido: 1.5 },
	]);
	expect(r.faltas).toEqual([{ sequencia: 1, produto: 10, descricao: 'A', quantidade: 2 }]);
	expect(r.sobras).toEqual([{ sequencia: 3, produto: 12, descricao: 'C', quantidade: 0.5 }]);
});

test('quantidades enviadas: item fora do pedido, repetido, negativo e acima do saldo (sem o parâmetro)', () => {
	const itens = new Map([[1, { sequencia: 1, disponivel: 5, descricao: 'PARAFUSO' }], [2, { sequencia: 2, disponivel: 1, descricao: 'PORCA' }]]);
	const problemas = c.conferirQuantidades(itens, [
		{ sequencia: 1, quantidade: 6 }, { sequencia: 1, quantidade: 1 }, { sequencia: 2, quantidade: -1 }, { sequencia: 9, quantidade: 1 },
	]);
	expect(problemas.join(' ')).toMatch(/Item 1 \(PARAFUSO\): conferido 6 é maior que o saldo do pedido \(5\)/);
	expect(problemas.join(' ')).toMatch(/O item 1 foi enviado mais de uma vez/);
	expect(problemas.join(' ')).toMatch(/Item 2 \(PORCA\): a quantidade conferida não pode ser negativa/);
	expect(problemas.join(' ')).toMatch(/O item 9 não é um item aprovado/);
	expect(c.conferirQuantidades(itens, [{ sequencia: 1, quantidade: 6 }], { permitirAcima: true })).toEqual([]);
});

test('permissões do desktop: 028.09 conferir e 028.10 trocar o setor', () => {
	expect(c.PERMISSOES.conferir.codigo).toBe('028.09');
	expect(c.PERMISSOES.setor.codigo).toBe('028.10');
	expect(c.TIPOS_OCORRENCIA).toEqual(expect.arrayContaining(['AVARIA', 'FALTA', 'FORA_DO_PEDIDO']));
});
