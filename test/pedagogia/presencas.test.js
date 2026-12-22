/*
 * Pedagogia > Turmas > Aluno x presença (controllers/pedagogia/cadastros/presencas.js e presenca_acoes.js), sem banco:
 * definição no motor (tela, filtros e catálogos), contato efetuado em lote (tudo ou nada, só faltas, observação no
 * histórico do aluno, histórico da linha) e frequência do contrato.
 * Rodar: npx jest test/pedagogia/presencas
 */
const respostas = [];
const executadas = [];
const mockBanco = {
	query: jest.fn(async (sql, opcoes = {}) => {
		executadas.push({ sql, replacements: opcoes.replacements });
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
const acoes = require('../../controllers/pedagogia/presenca_acoes');
const auditoria = require('../../utils/auditoria');

const resposta = () => {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
};
const corpo = (res) => res.json.mock.calls[0][0];
const status = (res) => (res.status.mock.calls[0] || [200])[0];
const req = (extra = {}) => ({ params: {}, query: {}, body: {}, userId: 9, ...extra });


beforeEach(() => {
	respostas.length = 0;
	executadas.length = 0;
	auditoria.registrar.mockClear();
});

const LINHA = (extra = {}) => ({ id: 88, aluno: 11, contrato: 452, nome: 'Sabrina', presenca: 'False', contato: 'N', data: '2026-12-18', turma: 'Manhã', disciplina: 'Planilhas', ...extra });
const comLinhas = (l) => respostas.push([/FROM teste_pedagogico\.pauta_aula pa[\s\S]*WHERE pa\.ID_CONTROLE IN \(:lista\)/, l]);

describe('definição da listagem', () => {
	const def = cadastros.DEFINICOES.presencas;

	test('tela, permissão, só aulas lançadas e telas de filtros salvos e colunas', () => {
		expect(def).toMatchObject({ tela: 'pedagogia_presencas', item: '1059', tabela: 'pauta_aula', somenteLeitura: true });
		expect(def.joins({ PED: 'P', PRI: 'R', PUB: 'U' })).toContain("p.SITUACAO_PAUTA = 'True'");
		expect(Object.keys(cadastros.telasFiltroSalvo())).toContain('pedagogia_presencas');
		expect(Object.keys(cadastros.telasGrid())).toContain('pedagogia_presencas');
	});

	test('filtros rápidos: valores inválidos são ignorados (nada de texto no SQL)', () => {
		expect(def.filtros.presenca('FALTAS')[1]).toEqual({ filtro_presenca: 'FALTAS' });
		expect(def.filtros.presenca("x' OR 1=1")).toBeNull();
		expect(def.filtros.situacao('JUSTIFICADA')[1]).toEqual({ filtro_situacao: 'JUSTIFICADA' });
		expect(def.filtros.contato('S')[1]).toEqual({ filtro_contato: 'S' });
		expect(def.filtros.contato('X')).toBeNull();
		expect(def.filtros.faltas_min('3')[1]).toEqual({ filtro_faltas_min: 3 });
		expect(def.filtros.faltas_min('0')).toBeNull();
	});

	test('toda coluna da grid tem dado e as fixas estão no padrão; campos com SQL', () => {
		const colunas = def.colunas();
		Object.values(colunas).forEach((c) => expect(c.dado).toBeTruthy());
		Object.values(colunas).filter((c) => c.fixa).forEach((c) => expect(c.padrao).toBe(true));
		Object.values(def.campos()).forEach((c) => expect(c.sql).toBeTruthy());
	});

	test('telefones de preenchimento ficam de fora e repetidos aparecem uma vez', () => {
		expect(def.telefones('(00)0000-0000', '(  )    -', '(44) 99999-0000', '(44) 99999-0000')).toEqual(['(44) 99999-0000']);
	});
});

describe('contato efetuado', () => {
	test('sem faltas escolhidas ou valor inválido: 422', async () => {
		const res = resposta();
		await acoes.contato(req({ body: { controles: [], efetuado: 'X' } }), res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toHaveLength(2);
	});

	test('linha que não aparece (inexistente ou de empresa não liberada): 404 e nada é gravado', async () => {
		comLinhas([LINHA()]);
		const res = resposta();
		await acoes.contato(req({ body: { controles: [88, 89], efetuado: 'S' } }), res);
		expect(status(res)).toBe(404);
		expect(executadas.some((e) => /UPDATE/.test(e.sql))).toBe(false);
	});

	test('aluno presente na aula: 422 listando, nada é gravado', async () => {
		comLinhas([LINHA(), LINHA({ id: 117, nome: 'Bruno', presenca: 'True' })]);
		const res = resposta();
		await acoes.contato(req({ body: { controles: '88,117', efetuado: 'S' } }), res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros[0]).toContain('Bruno em 18/12/2026');
		expect(executadas.some((e) => /UPDATE/.test(e.sql))).toBe(false);
	});

	test('marca só as que mudam, grava a observação uma vez por aluno e o histórico de cada linha', async () => {
		comLinhas([LINHA(), LINHA({ id: 81, contato: 'S', data: '2026-12-16' }), LINHA({ id: 90, aluno: 12, nome: 'Heitor' })]);
		const res = resposta();
		await acoes.contato(req({ body: { controles: [88, 81, 90], efetuado: 'S', observacao: 'Liguei para a mãe' } }), res);
		expect(status(res)).toBe(200);
		expect(corpo(res)).toMatchObject({ alterados: 2, observacoes: 2 });
		const update = executadas.find((e) => /UPDATE teste_pedagogico\.pauta_aula SET CONTATO_EFETUADO/.test(e.sql));
		expect(update.replacements).toEqual({ efetuado: 'S', ids: [88, 90] });
		const obs = executadas.filter((e) => /INSERT INTO teste_publico\.cad_clie_auditoria/.test(e.sql));
		expect(obs).toHaveLength(2);
		expect(obs[0].replacements.mensagem).toContain('18/12/2026 (Manhã - Planilhas), 16/12/2026');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'pauta_aula', registroId: 88, depois: { contato: 'Sim' } }));
	});

	test('desmarcar não grava observação', async () => {
		comLinhas([LINHA({ contato: 'S' })]);
		const res = resposta();
		await acoes.contato(req({ body: { controles: [88], efetuado: 'N', observacao: 'ignorada' } }), res);
		expect(corpo(res)).toMatchObject({ alterados: 1, observacoes: 0 });
		expect(executadas.some((e) => /cad_clie_auditoria/.test(e.sql))).toBe(false);
	});
});

describe('frequência do contrato', () => {
	test('sem aula visível: 404', async () => {
		const res = resposta();
		await acoes.frequencia(req({ params: { contrato: '452' } }), res);
		expect(status(res)).toBe(404);
	});

	test('reposição com presença conta como presença no percentual', async () => {
		respostas.push([/GROUP BY p\.LIG_ID_TURMA/, [
			{ turma: 5, nome_turma: 'Manhã', disciplina: 27, nome_disciplina: 'Planilhas', aulas: 4, presencas: 2, repostas: 1, justificadas: 1, faltas: 1, previstas: 2, finalizada: 0 },
		]]);
		respostas.push([/FROM teste_principal\.cad_orca o/, [{ contrato: 452, aluno: 'Sabrina', cliente: 11, status: 'Frequentando', cor: 1 }]]);
		const res = resposta();
		await acoes.frequencia(req({ params: { contrato: '452' } }), res);
		expect(status(res)).toBe(200);
		expect(corpo(res).disciplinas[0]).toMatchObject({ frequencia: 75, finalizada: 'N', previstas: 2 });
		expect(corpo(res).total).toMatchObject({ aulas: 4, frequencia: 75 });
	});
});
