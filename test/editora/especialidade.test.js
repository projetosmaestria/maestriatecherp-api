/*
 * Testes do cadastro de especialidades (services/editora/especialidade.js), sem banco: descrição e especificação
 * obrigatórias com até 50 caracteres, texto como o usuário digitou, par descrição + especificação sem repetir (sem
 * diferenciar maiúsculas), exclusão tudo ou nada com os clientes e produtos que usam a especialidade e a listagem
 * (busca, uso, ordem).
 * Rodar: npx jest test/editora/especialidade
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));

const publico = require('../../databases/sq_publico');
const especialidades = require('../../services/editora/especialidade');

/** Respostas do banco: a primeira regra cujo padrão casa com o SQL. */
let regras = [];
let chamadas = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	chamadas = [];
	jest.clearAllMocks();
	publico.query.mockImplementation(async (sql, opcoes = {}) => {
		chamadas.push({ sql, replacements: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = regra[1];
		return typeof resposta === 'function' ? resposta(opcoes.replacements || {}) : resposta;
	});
});

const REGISTRO = (codigo, extras = {}) => ({ codigo, descricao: 'Medicina', especificacao: 'Cardiologia', qtd_clientes: 0, qtd_produtos: 0, ...extras });
const prepararRegistros = (lista) => quando(/FROM especialidades e WHERE e\.ID = :codigo/, (r) => lista.filter((e) => e.codigo === r.codigo));

describe('validação', () => {
	test('descrição e especificação obrigatórias, todos os problemas numa resposta só', async () => {
		await expect(especialidades.validar({ descricao: '  ', especificacao: '' })).rejects.toMatchObject({
			tipo: 'invalido',
			detalhes: { erros: ['Informe a descrição da especialidade.', 'Informe a especificação da especialidade.'] },
		});
	});

	test('até 50 caracteres em cada campo', async () => {
		const longo = 'x'.repeat(51);
		await expect(especialidades.validar({ descricao: longo, especificacao: longo })).rejects.toMatchObject({
			detalhes: { erros: [expect.stringMatching('descrição pode ter até 50'), expect.stringMatching('especificação pode ter até 50')] },
		});
	});

	test('texto como o usuário digitou, só sem os espaços das pontas', async () => {
		await expect(especialidades.validar({ descricao: '  Medicina ', especificacao: ' Cardiologia pediátrica ' }))
			.resolves.toEqual({ descricao: 'Medicina', especificacao: 'Cardiologia pediátrica' });
	});

	test('o mesmo par descrição + especificação não se repete, sem diferenciar maiúsculas, ignorando a própria', async () => {
		quando(/UPPER\(TRIM\(DESCRICAO\)\) = UPPER\(:descricao\)/, (r) => (r.codigo === 7 ? [] : [REGISTRO(7)]));
		await expect(especialidades.validar({ descricao: 'MEDICINA', especificacao: 'cardiologia' })).rejects.toMatchObject({
			detalhes: { erros: ['Já existe a especialidade "Medicina - Cardiologia" (código 7) com essa descrição e especificação.'] },
		});
		await expect(especialidades.validar({ descricao: 'Medicina', especificacao: 'Cardiologia' }, { codigoAtual: 7 })).resolves.toBeTruthy();
	});
});

describe('gravação', () => {
	test('inclui e devolve o registro lido', async () => {
		quando(/INSERT INTO especialidades/, [12]);
		prepararRegistros([REGISTRO(12)]);
		await expect(especialidades.incluir({ descricao: 'Medicina', especificacao: 'Cardiologia' })).resolves.toMatchObject({ codigo: 12, descricao: 'Medicina' });
		expect(chamadas.find((c) => /INSERT/.test(c.sql)).replacements).toEqual({ descricao: 'Medicina', especificacao: 'Cardiologia' });
	});

	test('alteração de especialidade inexistente responde não encontrada', async () => {
		await expect(especialidades.alterar(99, { descricao: 'A', especificacao: 'B' })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});

	test('alteração devolve antes e depois', async () => {
		let atual = REGISTRO(3);
		quando(/FROM especialidades e WHERE e\.ID = :codigo/, () => [atual]);
		quando(/UPDATE especialidades/, (r) => { atual = REGISTRO(3, { descricao: r.descricao, especificacao: r.especificacao }); return []; });
		const { antes, depois } = await especialidades.alterar(3, { descricao: 'Direito', especificacao: 'Tributário' });
		expect(antes.descricao).toBe('Medicina');
		expect(depois).toMatchObject({ descricao: 'Direito', especificacao: 'Tributário' });
	});
});

describe('exclusão tudo ou nada', () => {
	test('em uso por clientes ou produtos: nada é excluído e a resposta lista o que impede', async () => {
		prepararRegistros([REGISTRO(1), REGISTRO(2, { descricao: 'Direito', especificacao: 'Civil', qtd_clientes: 3, qtd_produtos: 1 })]);
		await expect(especialidades.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [{ codigo: 2, nome: 'Direito - Civil', usos: ['3 clientes', '1 produto'] }] },
		});
		expect(chamadas.some((c) => /DELETE/.test(c.sql))).toBe(false);
	});

	test('código inexistente: nada é excluído', async () => {
		prepararRegistros([REGISTRO(1)]);
		await expect(especialidades.excluir('1,5')).rejects.toMatchObject({ tipo: 'nao_encontrado', message: expect.stringMatching('5') });
		expect(chamadas.some((c) => /DELETE/.test(c.sql))).toBe(false);
	});

	test('sem uso: exclui todas e devolve as excluídas para o log', async () => {
		prepararRegistros([REGISTRO(1), REGISTRO(2)]);
		const excluidas = await especialidades.excluir('1,2,2');
		expect(excluidas.map((e) => e.codigo)).toEqual([1, 2]);
		expect(chamadas.find((c) => /DELETE FROM especialidades/.test(c.sql)).replacements).toEqual({ codigos: [1, 2] });
	});
});

describe('listagem', () => {
	test('busca por descrição, especificação ou código, com o filtro de uso e a ordem pedida', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY/, [REGISTRO(4)]);
		const r = await especialidades.listar({ texto: '4', uso: 'sem', ordem: JSON.stringify([{ campo: 'clientes', ordem: 'desc' }]) }, { permitido: () => true });
		expect(r).toMatchObject({ total: 1, data: [{ codigo: 4, qtd_clientes: 0 }] });
		const sql = chamadas.find((c) => /ORDER BY/.test(c.sql));
		expect(sql.sql).toMatch(/e\.DESCRICAO LIKE :texto_busca OR e\.ESPECIFICACAO LIKE :texto_busca OR e\.ID = :codigo_busca/);
		expect(sql.sql).toMatch(/cliente_especialidade.*= 0 AND .*produto_especialidade.*= 0/s);
		expect(sql.sql).toMatch(/ORDER BY qtd_clientes DESC/);
	});

	test('somente_total devolve só a contagem', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 8 }]);
		await expect(especialidades.listar({ somente_total: '1' }, { permitido: () => true })).resolves.toEqual({ total: 8 });
	});
});
