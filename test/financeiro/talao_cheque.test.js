/*
 * Testes do talão de cheques (services/financeiro/talao_cheque.js), sem banco: validação do pedido, formato do
 * número (desktop: FormatFloat('######000000')), prévia com números já cadastrados e gravação tudo ou nada,
 * com o banco falso de test/financeiro/banco_falso.js.
 * Rodar: npx jest test/financeiro/talao_cheque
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
const talao = require('../../services/financeiro/talao_cheque');

const falso = b.__falso;
const CONTA = { codigo: 3, nome: 'Banco do Brasil', banco: '001-9', agencia: '1234', conta_corrente: '5678-9', filial: 1, empresa: 'Matriz' };
const ACESSO = { usuario: 7, todos: false, condicaoFilial: ' AND C.FILIAL IN (1)' };

function prepararConta(conta = CONTA) {
	falso.quando(/FROM fin\.ct_mvto C[\s\S]*WHERE C\.CODIGO = :codigo/, (r) => (Number(r.codigo) === conta.codigo ? [{ ...conta }] : []));
}
function prepararExistentes(lista) {
	falso.quando(/FROM fin\.che_emit[\s\S]*BETWEEN :primeiro AND :ultimo/, lista);
}

beforeEach(() => falso.limpar());

describe('validação do pedido', () => {
	test('lista todos os problemas de uma vez', () => {
		expect.assertions(4);
		try {
			talao.validarPedido({ conta: '', primeiro: 'abc', ultimo: 0, data: '31/02/2026' });
		} catch (erro) {
			expect(erro).toBeInstanceOf(talao.ErroTalao);
			expect(erro.tipo).toBe('invalido');
			expect(erro.detalhes.erros).toEqual(expect.arrayContaining(['Informe a conta.', 'Informe uma data de cadastro válida.']));
			expect(erro.detalhes.erros).toHaveLength(4);
		}
	});

	test('último menor que o primeiro e sequência acima do limite são recusados', () => {
		expect(() => talao.validarPedido({ conta: 3, primeiro: 20, ultimo: 10 })).toThrow('maior ou igual ao primeiro');
		expect(() => talao.validarPedido({ conta: 3, primeiro: 1, ultimo: talao.LIMITE_POR_TALAO + 1 })).toThrow(`no máximo ${talao.LIMITE_POR_TALAO}`);
	});

	test('sem data vale a de hoje; com data válida, a informada', () => {
		expect(talao.validarPedido({ conta: 3, primeiro: 1, ultimo: 1 }).data).toBe(b.agora().data);
		expect(talao.validarPedido({ conta: 3, primeiro: 1, ultimo: 1, data: '2026-11-04' }).data).toBe('2026-11-04');
	});
});

describe('número do cheque', () => {
	test('no mínimo 6 dígitos com zeros à esquerda, como o desktop', () => {
		expect(talao.formatarNumero(7)).toBe('000007');
		expect(talao.formatarNumero(123456)).toBe('123456');
		expect(talao.formatarNumero(1234567)).toBe('1234567');
	});
});

describe('prévia', () => {
	test('monta as folhas e marca as já cadastradas na conta', async () => {
		prepararConta();
		prepararExistentes([{ codigo: 40, numero: 102 }]);
		const previa = await talao.previa({ conta: 3, primeiro: 101, ultimo: 103 }, ACESSO);
		expect(previa.quantidade).toBe(3);
		expect(previa.repetidos).toBe(1);
		expect(previa.cheques.map((c) => [c.numero, c.codigo_existente])).toEqual([['000101', null], ['000102', 40], ['000103', null]]);
		expect(previa.cheques[0]).toMatchObject({ banco: '001-9', agencia: '1234', conta_corrente: '5678-9' });
	});

	test('conta fora das liberadas ao usuário é recusada', async () => {
		prepararConta();
		await expect(talao.previa({ conta: 99, primeiro: 1, ultimo: 2 }, ACESSO)).rejects.toMatchObject({ tipo: 'conta_indisponivel' });
	});

	test('quem não é supervisor só vê contas de conta_vendedor; supervisor vê todas', async () => {
		prepararConta();
		prepararExistentes([]);
		await talao.previa({ conta: 3, primeiro: 1, ultimo: 1 }, ACESSO);
		await talao.previa({ conta: 3, primeiro: 1, ultimo: 1 }, { ...ACESSO, todos: true, condicaoFilial: '' });
		const [comum, supervisor] = falso.consultar.mock.calls.filter(([sql]) => /WHERE C\.CODIGO = :codigo/.test(sql)).map(([sql]) => sql);
		expect(comum).toMatch(/conta_vendedor/);
		expect(comum).toMatch(/TIPO_CONTA <> 'C'/);
		expect(comum).toMatch(/C\.FILIAL IN \(1\)/);
		expect(supervisor).not.toMatch(/conta_vendedor/);
	});
});

describe('gravação', () => {
	test('grava uma folha por número, em aberto, com a data do talão', async () => {
		prepararConta();
		prepararExistentes([]);
		const gravado = await talao.gravar({ conta: 3, primeiro: 9, ultimo: 11, data: '2026-11-04' }, ACESSO);
		const insercoes = falso.gravados(/INSERT INTO fin\.che_emit/);
		expect(insercoes.map((g) => g.repl.numero)).toEqual(['000009', '000010', '000011']);
		expect(insercoes[0].repl).toMatchObject({ conta: 3, data: '2026-11-04' });
		expect(insercoes[0].sql).toMatch(/'A', 'N'\)/);
		expect(gravado.cheques).toHaveLength(3);
	});

	test('número repetido sem confirmação: nada é gravado e a resposta lista os repetidos', async () => {
		prepararConta();
		prepararExistentes([{ codigo: 40, numero: 10 }]);
		await expect(talao.gravar({ conta: 3, primeiro: 9, ultimo: 11 }, ACESSO))
			.rejects.toMatchObject({ tipo: 'repetidos', detalhes: { repetidos: ['000010'] } });
		expect(falso.gravados(/INSERT/)).toHaveLength(0);
	});

	test('número repetido com confirmação grava todos (chamado 47551) e marca o repetido', async () => {
		prepararConta();
		prepararExistentes([{ codigo: 40, numero: 10 }]);
		const gravado = await talao.gravar({ conta: 3, primeiro: 9, ultimo: 11 }, ACESSO, { confirmarRepetidos: true });
		expect(falso.gravados(/INSERT INTO fin\.che_emit/)).toHaveLength(3);
		expect(gravado.cheques.filter((c) => c.repetido).map((c) => c.numero)).toEqual(['000010']);
	});
});
