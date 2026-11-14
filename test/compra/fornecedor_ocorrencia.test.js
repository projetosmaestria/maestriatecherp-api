/*
 * Ocorrências de fornecedor (controllers/compra/fornecedor_ocorrencia.js): validação pura do corpo, sem banco.
 * Rodar: npx jest test/compra/fornecedor_ocorrencia
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));

const { validar, planoComResultado } = require('../../controllers/compra/fornecedor_ocorrencia');

describe('Ocorrências de fornecedor: validação do corpo', () => {
	const base = { fornecedor: 5, tipo: 'RECLAMACAO', data: '2026-11-10', descricao: 'Entrega com embalagem rasgada' };

	test('corpo completo passa e normaliza os vínculos vazios para 0', () => {
		const { dados, problemas } = validar(base, '2026-11-14');
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ fornecedor: 5, pedido: 0, nota: 0, tipo: 'RECLAMACAO', gravidade: '', prazo_plano: null });
	});

	test('lista todos os problemas de uma vez', () => {
		const { problemas } = validar({}, '2026-11-14');
		expect(problemas).toEqual(['Informe o fornecedor.', 'Escolha o tipo da ocorrência.', 'Informe a data da ocorrência.', 'Descreva a ocorrência.']);
	});

	test('não conformidade exige gravidade; outros tipos descartam a gravidade', () => {
		expect(validar({ ...base, tipo: 'NAO_CONFORMIDADE' }, '2026-11-14').problemas).toContain('Escolha a gravidade da não conformidade.');
		expect(validar({ ...base, tipo: 'nao_conformidade', gravidade: 'gravissima' }, '2026-11-14').dados.gravidade).toBe('GRAVISSIMA');
		expect(validar({ ...base, tipo: 'ELOGIO', gravidade: 'GRAVE' }, '2026-11-14').dados.gravidade).toBe('');
	});

	test('data futura, data inválida e prazo antes da data são recusados', () => {
		expect(validar({ ...base, data: '2026-11-15' }, '2026-11-14').problemas).toContain('A data da ocorrência não pode ser futura.');
		expect(validar({ ...base, data: '2026-02-30' }, '2026-11-14').problemas).toContain('Data da ocorrência inválida.');
		expect(validar({ ...base, prazo_plano: '2026-11-09' }, '2026-11-14').problemas).toContain('O prazo do plano de ação não pode ser anterior à data da ocorrência.');
		expect(validar({ ...base, prazo_plano: '2026-12-10' }, '2026-11-14').problemas).toEqual([]);
	});

	test('tipo desconhecido e vínculo não numérico', () => {
		const { problemas } = validar({ ...base, tipo: 'OUTRO', pedido: 'abc', nota: -1 }, '2026-11-14');
		expect(problemas).toEqual(expect.arrayContaining(['Escolha o tipo da ocorrência.', 'Pedido de compra inválido.', 'Nota fiscal inválida.']));
	});
});

describe('Ocorrências de fornecedor: resultado do encerramento', () => {
	test('acrescenta o resultado ao plano com a data', () => {
		expect(planoComResultado('Trocar a transportadora', 'Trocada', '2026-11-14')).toBe('Trocar a transportadora\n\nResultado (14/11/2026): Trocada');
		expect(planoComResultado('', 'Sem reincidência', '2026-11-14')).toBe('Resultado (14/11/2026): Sem reincidência');
	});
});
