/*
 * Testes do cadastro de tipos de serviços (services/geral/tipo_servico.js), sem banco:
 * código na LC 116 (formatos aceitos, faixa, gravação como o desktop), descrição, código fora da lista da LC,
 * código repetido, exclusão tudo ou nada com os serviços que usam o tipo e banco sem a tabela.
 * Rodar: npx jest test/geral/tipo_servico
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const publico = require('../../databases/sq_publico');
const tipos = require('../../services/geral/tipo_servico');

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
	quando(/SHOW TABLES LIKE 'tipos_serv'/, [{ t: 'tipos_serv' }]);
	quando(/SHOW TABLES LIKE 'lista_servicos'/, [{ t: 'lista_servicos' }]);
	quando(/FROM lista_servicos WHERE CODIGO_SERVICO = :lista/, [{ CODIGO: 1 }]);
});

const TIPO = (codigo, servicos = 0) => ({ codigo, cod_lista: '14.01', descricao: `TIPO ${codigo}`, item_lc: '', servicos });
const prepararTipos = (lista) => quando(/FROM tipos_serv t WHERE t.CODIGO = :codigo/, (r) => lista.filter((t) => t.codigo === r.codigo));
const sqlCom = (trecho) => executados.filter((e) => e.sql.includes(trecho));

describe('código na LC 116', () => {
	test('aceita 1.01, 01.01, 14,01 e 1401 e grava com 5 posições alinhadas à direita, como o desktop', () => {
		expect(tipos.codigoLista('1.01')).toEqual({ gravado: ' 1.01', lista: '01.01', exibicao: '1.01' });
		expect(tipos.codigoLista('01.01').gravado).toBe(' 1.01');
		expect(tipos.codigoLista('14,01')).toEqual({ gravado: '14.01', lista: '14.01', exibicao: '14.01' });
		expect(tipos.codigoLista('1401').gravado).toBe('14.01');
	});

	test('recusa formato e faixa inválidos (abaixo de 1.01)', () => {
		['', 'abc', '1.1', '100.01', '0.99', '1.00', '14.011'].forEach((v) => expect(tipos.codigoLista(v)).toBeNull());
	});
});

describe('leitura dos dados', () => {
	test('código e descrição obrigatórios; descrição até 100', () => {
		expect(tipos.lerDados({}).problemas).toEqual(['Informe o código na LC 116/03.', 'Informe a descrição.']);
		expect(tipos.lerDados({ cod_lista: '0.5', descricao: 'x'.repeat(101) }).problemas)
			.toEqual(['Código na LC 116/03 inválido: use o formato 1.01 a 99.99.', 'A descrição deve ter até 100 caracteres.']);
		expect(tipos.lerDados({ cod_lista: ' 7.02 ', descricao: ' Obras ' }).dados).toMatchObject({ cod_lista: ' 7.02', descricao: 'Obras' });
	});
});

describe('validação no banco', () => {
	test('código que não existe na lista da LC 116', async () => {
		quando(/FROM lista_servicos WHERE CODIGO_SERVICO = :lista/, []);
		await expect(tipos.validar({ cod_lista: '98.98', descricao: 'x' })).rejects.toThrow('O código 98.98 não existe na lista de serviços da LC 116/03.');
		expect(sqlCom('FROM lista_servicos')[0].replacements.lista).toBe('98.98');
	});

	test('código repetido é recusado (ignorando o próprio registro)', async () => {
		quando(/FROM tipos_serv WHERE TRIM\(COD_LISTA\) = :codigo/, (r) => (r.atual === 2 ? [] : [{ codigo: 2 }]));
		await expect(tipos.validar({ cod_lista: '1.01', descricao: 'x' })).rejects.toThrow('O código 1.01 já está no tipo de serviço 2.');
		await expect(tipos.validar({ cod_lista: '1.01', descricao: 'x' }, 2)).resolves.toEqual({ cod_lista: ' 1.01', descricao: 'x' });
	});

	test('banco sem a lista da LC 116: vale só o formato', async () => {
		quando(/SHOW TABLES LIKE 'lista_servicos'/, []);
		await expect(tipos.validar({ cod_lista: '98.98', descricao: 'x' })).resolves.toEqual({ cod_lista: '98.98', descricao: 'x' });
		expect(sqlCom('FROM lista_servicos WHERE')).toHaveLength(0);
	});

	test('banco sem a tabela de tipos: sem_tabela', async () => {
		quando(/SHOW TABLES LIKE 'tipos_serv'/, []);
		await expect(tipos.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});
});

describe('gravação', () => {
	test('inclusão grava o código no formato do desktop', async () => {
		quando(/INSERT INTO tipos_serv/, [5, 1]);
		prepararTipos([TIPO(5)]);
		const tipo = await tipos.incluir({ cod_lista: '14.01', descricao: 'Manutenção' });
		expect(tipo.codigo).toBe(5);
		expect(sqlCom('INSERT INTO tipos_serv')[0].replacements).toEqual({ cod_lista: '14.01', descricao: 'Manutenção' });
	});

	test('alteração de tipo inexistente: nao_encontrado', async () => {
		await expect(tipos.alterar('9', { cod_lista: '14.01', descricao: 'x' })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('exclusão', () => {
	test('tipo usado em serviços: nada é excluído e a resposta lista os usos', async () => {
		prepararTipos([TIPO(1), TIPO(2, 11)]);
		await expect(tipos.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso', detalhes: { bloqueados: [{ codigo: 2, descricao: 'TIPO 2', cod_lista: '14.01', usos: ['11 serviço(s)'] }] },
		});
		expect(sqlCom('DELETE FROM')).toHaveLength(0);
	});

	test('livres: exclui todos de uma vez', async () => {
		prepararTipos([TIPO(1), TIPO(3)]);
		expect((await tipos.excluir('1,3')).map((t) => t.codigo)).toEqual([1, 3]);
		expect(sqlCom('DELETE FROM tipos_serv')[0].replacements.codigos).toEqual([1, 3]);
	});

	test('código inexistente: nada é excluído', async () => {
		prepararTipos([TIPO(1)]);
		await expect(tipos.excluir('1,8')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(sqlCom('DELETE FROM')).toHaveLength(0);
	});
});

describe('listagem', () => {
	test('busca pelo código LC e ordem padrão pelo código LC', async () => {
		quando(/SELECT COUNT\(\*\) total FROM tipos_serv t/, [{ total: 1 }]);
		quando(/SELECT t.CODIGO codigo, TRIM\(t.COD_LISTA\)/, [{ codigo: 1, cod_lista: '14.01', descricao: 'X' }]);
		expect(await tipos.listar({ texto: '14.01' }, { permitido: () => true })).toEqual({ total: 1, data: [{ codigo: 1, cod_lista: '14.01', descricao: 'X' }] });
		const [lista] = sqlCom('SELECT t.CODIGO codigo');
		expect(lista.replacements.lc).toBe('14.01');
		expect(lista.sql).toMatch(/ORDER BY LPAD\(TRIM\(t.COD_LISTA\), 5, '0'\), t.CODIGO/);
	});

	test('filtro avançado inválido vira erro de validação', async () => {
		await expect(tipos.listar({ avancado: '{"op":"E","itens":[{"campo":"x","operador":"igual","valor":"1"}]}' }, { permitido: () => true }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});
