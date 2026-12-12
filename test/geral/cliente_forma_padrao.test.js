/*
 * Forma de pagamento e tipo de recebimento padrão do cliente (cliente_cadastro.validarListas): sem nenhuma forma ou
 * tipo escolhido, grava 0 como o desktop (as colunas não aceitam nulo; com null o cadastro respondia 500). Sem banco.
 * Rodar: npx jest test/geral/cliente_forma_padrao.test.js
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

// Todo código consultado existe (formas, tipos, tabelas e atividades)
jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql, op = {}) => ((op.replacements || {}).ids || []).map((c) => ({ c }))),
	escape: (v) => `'${v}'`,
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', banco: (b) => `teste_${b}` }));
jest.mock('../../utils/parametros_cliente', () => ({ regras: async () => ({}) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));

const { validarListas } = require('../../controllers/geral/cliente_cadastro');

async function validar(body) {
	const dados = {};
	const problemas = [];
	const listas = await validarListas(body, dados, problemas);
	return { dados, problemas, listas };
}

describe('forma e tipo padrão do cliente', () => {
	test('sem forma nem tipo escolhido (listas vazias e padrão nulo): grava 0, nunca nulo', async () => {
		const { dados, problemas, listas } = await validar({ formas_pagamento: [], forma_pagamento_id: null, tipos_recebimento: [], tipo_recebimento_id: null });
		expect(problemas).toEqual([]);
		expect(dados.forma_pagamento_id).toBe(0);
		expect(dados.tipo_recebimento_id).toBe(0);
		expect(listas.formas).toEqual([]);
		expect(listas.tipos).toEqual([]);
	});

	test('padrão nulo sem as listas no corpo: grava 0', async () => {
		const { dados } = await validar({ forma_pagamento_id: null, tipo_recebimento_id: '' });
		expect(dados.forma_pagamento_id).toBe(0);
		expect(dados.tipo_recebimento_id).toBe(0);
	});

	test('sem o campo no corpo: não mexe no padrão gravado', async () => {
		const { dados } = await validar({});
		expect(dados).not.toHaveProperty('forma_pagamento_id');
		expect(dados).not.toHaveProperty('tipo_recebimento_id');
	});

	test('com lista e sem padrão: o padrão é o primeiro da lista', async () => {
		const { dados } = await validar({ formas_pagamento: [4, 7], forma_pagamento_id: null, tipos_recebimento: [9], tipo_recebimento_id: 0 });
		expect(dados.forma_pagamento_id).toBe(4);
		expect(dados.tipo_recebimento_id).toBe(9);
	});

	test('padrão fora da lista: entra na lista na primeira posição', async () => {
		const { dados, listas } = await validar({ formas_pagamento: [4], forma_pagamento_id: 7 });
		expect(dados.forma_pagamento_id).toBe(7);
		expect(listas.formas).toEqual([7, 4]);
	});
});
