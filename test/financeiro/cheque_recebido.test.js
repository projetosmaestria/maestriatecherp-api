/*
 * Testes do cadastro dos cheques recebidos (services/financeiro/cheque_recebido/gravacao.js), sem banco, com o banco
 * falso de test/financeiro/banco_falso.js: a empresa informada no cheque precisa estar liberada ao usuário.
 * Rodar: npx jest test/financeiro/cheque_recebido.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'),
		__falso: falso,
	};
});

const b = require('../../services/financeiro/baixa/banco');
const cheques = require('../../services/financeiro/cheque_recebido');

const falso = b.__falso;
const DADOS = {
	cliente: 10, banco: '001-9', agencia: '1234', conta: '5678-9', numero: '000123', valor: '150,00', vencimento: '2026-12-20',
	emitente: 'Emitente de teste', filial: 2, conta_origem: 5,
};

beforeEach(() => {
	falso.limpar();
	falso.quando(/EMPRESA_CHEQUE_DESCONTADO/, [{ v: 'S' }]);
	falso.quando(/FROM pub\.cad_clie WHERE CODIGO = :c/, (r) => [{ codigo: r.c, nome: 'Cliente' }]);
	falso.quando(/FROM pub\.bancos/, [{ CODIGO: '001-9' }]);
	falso.quando(/FROM pri\.empresas WHERE FILIAL = :f/, (r) => [{ filial: r.f }]);
});

describe('empresa do cheque', () => {
	test('empresa fora das liberadas ao usuário: 422 na lista de problemas e nada gravado', async () => {
		const acesso = { usuario: 7, todos: false, filiais: [1] };
		await expect(cheques.novo({ ...DADOS }, acesso)).rejects.toMatchObject({ status: 422, detalhes: ['A empresa 2 não está liberada para você.'] });
		expect(falso.gravados(/fin\.cheques/)).toHaveLength(0);
	});

	test('empresa fora das liberadas aparece junto dos outros problemas', async () => {
		const acesso = { usuario: 7, todos: false, filiais: [1] };
		await expect(cheques.novo({ ...DADOS, emitente: '' }, acesso)).rejects.toMatchObject({
			status: 422, detalhes: ['Informe o emitente.', 'A empresa 2 não está liberada para você.'],
		});
	});

	test('supervisor (filiais null) pode informar qualquer empresa ativa', async () => {
		falso.quando(/FROM fin\.mov_caixa/, []);
		const acesso = { usuario: 7, todos: true, filiais: null };
		// Passa da conferência dos campos e para na conta de origem (sem caixa aberto e sem conta no banco falso)
		await expect(cheques.novo({ ...DADOS }, acesso)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/conta de origem/) });
	});
});
