/*
 * Testes da Tabela ANP (services/geral/tabela_anp.js), sem banco:
 * leitura dos dados (código de 1 a 9 dígitos, descrição, indicador), código repetido, troca de código em uso,
 * gravação com o código certo (o desktop gravava 0) e exclusão tudo ou nada considerando as linhas duplicadas.
 * Rodar: npx jest test/geral/tabela_anp
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const publico = require('../../databases/sq_publico');
const anp = require('../../services/geral/tabela_anp');

let regras = [];
let executados = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	executados = [];
	jest.clearAllMocks();
	publico.query.mockImplementation(async (sql, opcoes = {}) => {
		executados.push({ sql, replacements: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE 'cad_anp'/, [{ t: 'cad_anp' }]);
});

const item = (id, extra = {}) => ({ id, codigo_anp: 820101001, descricao: 'BIODIESEL B100', indicador_origem_combustivel: 'S', produtos: 0, mesmo_codigo: 0, ...extra });
const sqlCom = (trecho) => executados.filter((e) => e.sql.includes(trecho));

describe('leitura dos dados', () => {
	test('código de 1 a 9 dígitos, descrição obrigatória e indicador S por padrão', () => {
		expect(anp.lerDados({ codigo_anp: ' 820101001 ', descricao: ' biodiesel ' })).toEqual({
			dados: { codigo_anp: 820101001, descricao: 'biodiesel', indicador_origem_combustivel: 'S' }, problemas: [],
		});
		expect(anp.lerDados({}).problemas).toEqual(['Informe o código ANP.', 'Informe a descrição.']);
		expect(anp.lerDados({ codigo_anp: '1234567890', descricao: 'x' }).problemas[0]).toMatch(/1 a 9 dígitos/);
		expect(anp.lerDados({ codigo_anp: '12.5', descricao: 'x' }).problemas[0]).toMatch(/só números/);
		expect(anp.lerDados({ codigo_anp: '0', descricao: 'x' }).problemas[0]).toMatch(/inválido/);
		expect(anp.lerDados({ codigo_anp: '1', descricao: 'x'.repeat(256) }).problemas[0]).toMatch(/até 255/);
		expect(anp.lerDados({ codigo_anp: '1', descricao: 'x', indicador_origem_combustivel: 'x' }).problemas[0]).toMatch(/origem do combustível/);
	});
});

describe('validação e gravação', () => {
	test('banco sem a tabela: sem_tabela', async () => {
		quando(/SHOW TABLES LIKE 'cad_anp'/, []);
		await expect(anp.incluir({ codigo_anp: '1', descricao: 'x' })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('código repetido é recusado', async () => {
		quando(/WHERE CODIGO_ANP = :codigo AND ID <> :id/, [{ id: 7 }]);
		await expect(anp.incluir({ codigo_anp: '820101001', descricao: 'x' })).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringMatching(/já está cadastrado \(item 7\)/) });
	});

	test('inclusão grava o código ANP informado (o desktop gravava o ID, 0)', async () => {
		quando(/INSERT INTO cad_anp/, [15]);
		quando(/FROM cad_anp a WHERE a.ID = :id/, [item(15)]);
		const novo = await anp.incluir({ codigo_anp: '820101001', descricao: 'BIODIESEL B100', indicador_origem_combustivel: 'n' });
		expect(novo).toMatchObject({ id: 15, codigo_anp: 820101001 });
		expect(sqlCom('INSERT INTO cad_anp')[0].replacements).toEqual({ codigo_anp: 820101001, descricao: 'BIODIESEL B100', indicador_origem_combustivel: 'N' });
	});

	test('código em produtos não pode ser trocado, a não ser que outra linha tenha o mesmo código', async () => {
		quando(/FROM cad_anp a WHERE a.ID = :id/, [item(3, { produtos: 4 })]);
		await expect(anp.alterar('3', { codigo_anp: '999', descricao: 'x' })).rejects.toMatchObject({ message: expect.stringMatching(/está em 4 produto\(s\)/) });
		quando(/FROM cad_anp a WHERE a.ID = :id/, [item(3, { produtos: 4, mesmo_codigo: 1 })]);
		await expect(anp.alterar('3', { codigo_anp: '999', descricao: 'x' })).resolves.toMatchObject({ antes: { id: 3 } });
		expect(sqlCom('UPDATE cad_anp SET CODIGO_ANP')[0].replacements).toMatchObject({ codigo_anp: 999, id: 3 });
	});

	test('mesmo código em uso: altera a descrição', async () => {
		quando(/FROM cad_anp a WHERE a.ID = :id/, [item(3, { produtos: 4 })]);
		await expect(anp.alterar('3', { codigo_anp: '820101001', descricao: 'NOVA' })).resolves.toBeTruthy();
	});

	test('alteração de item que não existe: 404', async () => {
		await expect(anp.alterar('99', { codigo_anp: '1', descricao: 'x' })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('exclusão', () => {
	test('código em produtos sem outra linha: nada é excluído', async () => {
		quando(/FROM cad_anp a WHERE a.ID = :id/, (r) => [item(r.id, { produtos: r.id === 4 ? 2 : 0 })]);
		await expect(anp.excluir('3,4')).rejects.toMatchObject({ tipo: 'em_uso', detalhes: { bloqueados: [expect.objectContaining({ id: 4, usos: ['2 produto(s)'] })] } });
		expect(sqlCom('DELETE FROM cad_anp')).toHaveLength(0);
	});

	test('duplicata de código em uso pode sair: sobra outra linha com o código', async () => {
		quando(/FROM cad_anp a WHERE a.ID = :id/, (r) => [item(r.id, { produtos: 2, mesmo_codigo: 1 })]);
		quando(/GROUP BY CODIGO_ANP/, [{ codigo: 820101001, qtd: 1 }]);
		const excluidos = await anp.excluir('4');
		expect(excluidos).toHaveLength(1);
		expect(sqlCom('GROUP BY CODIGO_ANP')[0].replacements).toEqual({ codigos: [820101001], ids: [4] });
		expect(sqlCom('DELETE FROM cad_anp WHERE ID IN')[0].replacements).toEqual({ ids: [4] });
	});

	test('apagar as duas linhas de um código em uso: bloqueia', async () => {
		quando(/FROM cad_anp a WHERE a.ID = :id/, (r) => [item(r.id, { produtos: 2, mesmo_codigo: 1 })]);
		quando(/GROUP BY CODIGO_ANP/, []);
		await expect(anp.excluir('4,5')).rejects.toMatchObject({ tipo: 'em_uso' });
	});

	test('item que não existe: nada é excluído', async () => {
		quando(/FROM cad_anp a WHERE a.ID = :id/, (r) => (r.id === 3 ? [item(3)] : []));
		await expect(anp.excluir('3,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(sqlCom('DELETE FROM')).toHaveLength(0);
	});
});

describe('listagem', () => {
	test('busca por descrição ou início do código; ordem padrão por descrição', async () => {
		quando(/COUNT\(\*\) total FROM cad_anp/, [{ total: 1 }]);
		quando(/SELECT a\.ID id, a\.CODIGO_ANP codigo_anp, IFNULL\(a\.DESCRICAO, ''\) descricao, IFNULL/, [{ id: 1, codigo_anp: '820101001', descricao: 'BIODIESEL' }]);
		const r = await anp.listar({ texto: '8201', colunas: 'produtos' }, { permitido: () => true });
		expect(r).toEqual({ total: 1, data: [{ id: 1, codigo_anp: 820101001, descricao: 'BIODIESEL' }] });
		const lista = executados.find((e) => e.sql.includes('ORDER BY'));
		expect(lista.sql).toMatch(/ORDER BY a\.DESCRICAO, a\.CODIGO_ANP, a\.ID/);
		expect(lista.sql).toMatch(/col_produtos/);
		expect(lista.replacements).toMatchObject({ codigo: '8201%' });
	});
});
