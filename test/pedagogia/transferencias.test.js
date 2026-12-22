/*
 * Pedagogia > Turmas > Transferências (controllers/pedagogia/cadastros/transferencias.js e transferencia_acoes.js), sem
 * banco: definição no motor (tela, permissão, só as transferências, catálogos), a observação (obrigatória, até 5.000,
 * sem caracteres fora do latin1), a validação da transferência e o que impede desfazer.
 * Rodar: npx jest test/pedagogia/transferencias
 */
const respostas = [];
const mockBanco = {
	query: jest.fn(async (sql, opcoes = {}) => {
		for (const [padrao, valor] of respostas) {
			if (padrao.test(sql)) return typeof valor === 'function' ? valor(sql, opcoes) : valor;
		}
		if (opcoes.type === 'INSERT') return [10, 1];
		return opcoes.type === 'SELECT' ? [] : [[], { affectedRows: 0 }];
	}),
	transaction: jest.fn(async (fn) => fn({})),
};
jest.mock('../../databases/sq_principal', () => mockBanco);
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => null),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async () => true),
}));

const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/transferencia_acoes');

const resposta = () => {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
};
const corpo = (res) => res.json.mock.calls[0][0];
const status = (res) => (res.status.mock.calls[0] || [200])[0];
const req = (extra = {}) => ({ params: {}, query: {}, body: {}, userId: 9, ...extra });

beforeEach(() => { respostas.length = 0; });

describe('definição da listagem', () => {
	const def = cadastros.DEFINICOES.transferencias;

	test('tela, permissão, tabela e telas de filtros salvos e colunas', () => {
		expect(def).toMatchObject({ tela: 'pedagogia_transferencias', item: '1062', tabela: 'contrato_turma' });
		expect(Object.keys(cadastros.telasFiltroSalvo())).toContain('pedagogia_transferencias');
		expect(Object.keys(cadastros.telasGrid())).toContain('pedagogia_transferencias');
	});

	test('só as linhas fechadas por transferência (com turma de destino)', async () => {
		const r = await def.restricao(req());
		expect(r).toMatch(/SITUACAO = 'False'/);
		expect(r).toMatch(/LIG_ID_TURMA_DESTINO <> 0/);
	});

	test('catálogos: colunas fixas e padrão, filtros de lista e os atalhos', () => {
		const colunas = def.colunas();
		expect(colunas.data).toMatchObject({ fixa: true, padrao: true });
		expect(colunas.nome_aluno).toMatchObject({ fixa: true, padrao: true });
		const campos = def.campos();
		expect(campos.situacao_destino).toMatchObject({ tipo: 'lista', valorTexto: true });
		expect(campos.contrato.tipo).toBe('numero');
		expect(def.atalhos.length).toBeGreaterThanOrEqual(2);
	});

	test('observação: obrigatória, até 5.000 e sem caracteres fora do latin1', async () => {
		let v = cadastros.validador({ obs: '' });
		await def.montar({}, { v });
		expect(v.problemas.join()).toMatch(/observação/);
		v = cadastros.validador({ obs: 'x'.repeat(5001) });
		await def.montar({}, { v });
		expect(v.problemas.join()).toMatch(/5000/);
		v = cadastros.validador({ obs: 'Mudou de horário 🙂 – ok' });
		const { dados } = await def.montar({}, { v });
		expect(v.problemas).toEqual([]);
		expect(dados.OBS).toBe('Mudou de horário ? ? ok');
	});

	test('descrição e log em texto legível', () => {
		const r = { nome_aluno: 'Ana', contrato: 7, nome_turma_origem: 'Manhã', nome_turma_destino: 'Noite', data: '2026-12-20', obs: 'Trabalho' };
		expect(def.descricao(r)).toBe('Ana: Manhã → Noite');
		expect(def.paraLog(r)).toMatchObject({ aluno: 'Ana (contrato 7)', data: '20/12/2026' });
	});
});

describe('transferir', () => {
	test('sem aluno, destino e observação: 422 com a lista', async () => {
		const res = resposta();
		await acoes.transferir(req({ body: {} }), res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toEqual(expect.arrayContaining([
			'Escolha o aluno e a turma de origem', 'Escolha a turma de destino', 'Informe a observação (motivo da transferência)',
		]));
	});

	test('data futura e observação longa', async () => {
		const res = resposta();
		await acoes.transferir(req({ body: { data: '2999-01-01', obs: 'x'.repeat(5001) } }), res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toMatch(/não pode ser futura/);
		expect(corpo(res).message).toMatch(/5\.000/);
	});
});

describe('desfazer', () => {
	const consultarCom = (linhas) => async (sql) => {
		for (const [padrao, valor] of linhas) if (padrao.test(sql)) return valor;
		return [];
	};
	const r = { contrato: 7, turma_origem: 1, turma_destino: 2, entrada_destino: 30 };

	test('pode desfazer: aluno ativo no destino, sem chamada, nota ou reposição', async () => {
		const consultar = consultarCom([
			[/WHERE ID_CONTROLE = :entrada/, [{ situacao: 'True', destino: null }]],
			[/COUNT\(\*\) presencas/, [{ presencas: 0 }]],
			[/COUNT\(\*\) notas/, [{ notas: 0 }]],
			[/COUNT\(\*\) reposicoes/, [{ reposicoes: 0 }]],
		]);
		expect(await acoes.impedimentosDesfazer({ consultar, PED: 'p' }, r)).toEqual([]);
	});

	test('bloqueado: chamada e nota no destino, transferido de novo', async () => {
		const consultar = consultarCom([
			[/WHERE ID_CONTROLE = :entrada/, [{ situacao: 'False', destino: 9 }]],
			[/COUNT\(\*\) presencas/, [{ presencas: 2 }]],
			[/COUNT\(\*\) notas/, [{ notas: 1 }]],
			[/COUNT\(\*\) reposicoes/, [{ reposicoes: 0 }]],
		]);
		const motivos = await acoes.impedimentosDesfazer({ consultar, PED: 'p' }, r);
		expect(motivos).toEqual([
			'o aluno já foi transferido de novo a partir da turma de destino', 'o aluno já está em 2 chamadas da turma de destino', 'o aluno já tem 1 nota na turma de destino',
		]);
	});

	test('sem entrada na turma de destino', async () => {
		expect(await acoes.impedimentosDesfazer({ consultar: async () => [], PED: 'p' }, { ...r, entrada_destino: null }))
			.toEqual(['o aluno não tem entrada na turma de destino']);
	});

	test('transferência que não existe: 404', async () => {
		const res = resposta();
		await acoes.desfazer(req({ params: { id: '99' } }), res);
		expect(status(res)).toBe(404);
	});
});
