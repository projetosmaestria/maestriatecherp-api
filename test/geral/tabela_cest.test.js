/*
 * Testes da Tabela CEST (services/geral/tabela_cest.js), sem banco:
 * leitura dos dados (CEST com ou sem pontos, NCM parcial, descrição), par CEST + NCM repetido (o desktop recusava
 * qualquer CEST já cadastrado), vínculo com a classificação fiscal, troca de CEST em uso e exclusão tudo ou nada.
 * Rodar: npx jest test/geral/tabela_cest
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const publico = require('../../databases/sq_publico');
const cest = require('../../services/geral/tabela_cest');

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
	quando(/SHOW TABLES LIKE 'cad_cest'/, [{ t: 'cad_cest' }]);
});

const item = (codigo, extra = {}) => ({ codigo, cest: '0100100', ncm: '38151210', descricao: 'Catalisadores', classificacao: '', produtos: 0, mesmo_cest: 0, repetidos: 0, outras_ncm: null, ...extra });
const sqlCom = (trecho) => executados.filter((e) => e.sql.includes(trecho));

describe('leitura dos dados', () => {
	test('CEST com ou sem pontos, NCM parcial ou vazia e descrição obrigatória', () => {
		expect(cest.lerDados({ cest: '01.001.00', ncm: '3815.12.10', descricao: ' x ' })).toEqual({ dados: { cest: '0100100', ncm: '38151210', descricao: 'x' }, problemas: [] });
		expect(cest.lerDados({ cest: '0100200', ncm: '3917', descricao: 'x' }).problemas).toEqual([]);
		expect(cest.lerDados({ cest: '0100200', ncm: '', descricao: 'x' }).dados.ncm).toBe('');
		expect(cest.lerDados({}).problemas).toEqual(['Informe o CEST.', 'Informe a descrição.']);
		expect(cest.lerDados({ cest: '010010', descricao: 'x' }).problemas[0]).toMatch(/7 dígitos/);
		expect(cest.lerDados({ cest: '01A0100', descricao: 'x' }).problemas[0]).toMatch(/7 dígitos/);
		expect(cest.lerDados({ cest: '0100100', ncm: '3', descricao: 'x' }).problemas[0]).toMatch(/de 2 a 8 dígitos/);
		expect(cest.lerDados({ cest: '0100100', ncm: '123456789', descricao: 'x' }).problemas[0]).toMatch(/de 2 a 8 dígitos/);
		expect(cest.lerDados({ cest: '0100100', descricao: 'x'.repeat(513) }).problemas[0]).toMatch(/até 512/);
		expect(cest.formatarCest('0100100')).toBe('01.001.00');
	});
});

describe('validação e gravação', () => {
	test('banco sem a tabela: sem_tabela', async () => {
		quando(/SHOW TABLES LIKE 'cad_cest'/, []);
		await expect(cest.incluir({ cest: '0100100', descricao: 'x' })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('o mesmo CEST com outra NCM pode (o desktop recusava); o mesmo par não', async () => {
		quando(/FROM cad_cest WHERE CEST = :cest AND IFNULL\(NCM, ''\) = :ncm/, (r) => (r.ncm === '38151210' ? [{ codigo: 1 }] : []));
		quando(/INSERT INTO cad_cest/, [9]);
		quando(/FROM cad_cest c WHERE c.CODIGO = :codigo/, [item(9, { ncm: '38151290' })]);
		await expect(cest.incluir({ cest: '01.001.00', ncm: '38151290', descricao: 'x' })).resolves.toMatchObject({ codigo: 9, cest_formatado: '01.001.00' });
		await expect(cest.incluir({ cest: '0100100', ncm: '38151210', descricao: 'x' }))
			.rejects.toMatchObject({ message: expect.stringMatching(/CEST 01\.001\.00 já está cadastrado com a NCM 38151210 \(item 1\)/) });
	});

	test('NCM completa grava o vínculo com a classificação fiscal; parcial não', async () => {
		quando(/FROM class_fiscal WHERE REPLACE/, [{ codigo: 77 }]);
		quando(/INSERT INTO cad_cest/, [9]);
		quando(/FROM cad_cest c WHERE c.CODIGO = :codigo/, [item(9)]);
		await cest.incluir({ cest: '0100100', ncm: '38151210', descricao: 'x' });
		expect(sqlCom('INSERT INTO cad_cest')[0].replacements).toEqual({ cest: '0100100', ncm: '38151210', descricao: 'x', id_classfiscal: 77 });
		await cest.incluir({ cest: '0100100', ncm: '3815', descricao: 'x' });
		expect(sqlCom('INSERT INTO cad_cest')[1].replacements.id_classfiscal).toBe(0);
	});

	test('troca de CEST em produtos: só se sobrar outra linha do CEST antigo', async () => {
		quando(/FROM cad_cest c WHERE c.CODIGO = :codigo/, [item(3, { produtos: 5 })]);
		await expect(cest.alterar('3', { cest: '0100200', ncm: '38151210', descricao: 'x' })).rejects.toMatchObject({ message: expect.stringMatching(/está em 5 produto\(s\)/) });
		quando(/FROM cad_cest c WHERE c.CODIGO = :codigo/, [item(3, { produtos: 5, mesmo_cest: 2 })]);
		await expect(cest.alterar('3', { cest: '0100200', ncm: '38151210', descricao: 'x' })).resolves.toBeTruthy();
		expect(sqlCom('UPDATE cad_cest SET')[0].replacements).toMatchObject({ codigo: 3, cest: '0100200' });
	});

	test('alteração de item que não existe: 404', async () => {
		await expect(cest.alterar('99', { cest: '0100100', descricao: 'x' })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('exclusão', () => {
	test('última linha de um CEST em produtos: nada é excluído', async () => {
		quando(/FROM cad_cest c WHERE c.CODIGO = :codigo/, (r) => [item(r.codigo, { produtos: 4, mesmo_cest: 1 })]);
		quando(/GROUP BY CEST/, []);
		await expect(cest.excluir('3,4')).rejects.toMatchObject({ tipo: 'em_uso', detalhes: { bloqueados: [expect.objectContaining({ cest: '01.001.00', usos: ['4 produto(s)'] })] } });
		expect(sqlCom('DELETE FROM')).toHaveLength(0);
	});

	test('sobra outra linha do CEST: exclui', async () => {
		quando(/FROM cad_cest c WHERE c.CODIGO = :codigo/, (r) => [item(r.codigo, { produtos: 4, mesmo_cest: 2 })]);
		quando(/GROUP BY CEST/, [{ cest: '0100100', qtd: 1 }]);
		expect(await cest.excluir('3,4')).toHaveLength(2);
		expect(sqlCom('GROUP BY CEST')[0].replacements).toEqual({ usados: ['0100100'], codigos: [3, 4] });
		expect(sqlCom('DELETE FROM cad_cest WHERE CODIGO IN')[0].replacements).toEqual({ codigos: [3, 4] });
	});

	test('item que não existe: nada é excluído', async () => {
		quando(/FROM cad_cest c WHERE c.CODIGO = :codigo/, (r) => (r.codigo === 3 ? [item(3)] : []));
		await expect(cest.excluir('3,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('listagem e buscas', () => {
	test('busca pelo início do CEST ou da NCM (com pontos) e ordem padrão por CEST', async () => {
		quando(/COUNT\(\*\) total FROM cad_cest/, [{ total: 1 }]);
		quando(/SELECT c\.CODIGO codigo, c\.CEST cest/, [{ codigo: 1, cest: '0100100', ncm: '38151210', descricao: 'x' }]);
		const r = await cest.listar({ texto: '01.001', colunas: 'produtos' }, { permitido: () => true });
		expect(r.data[0].cest_formatado).toBe('01.001.00');
		const lista = executados.find((e) => e.sql.includes('ORDER BY'));
		expect(lista.sql).toMatch(/ORDER BY c\.CEST, c\.NCM, c\.CODIGO/);
		expect(lista.replacements).toMatchObject({ inicio: '01001%' });
	});

	test('busca de classificações pela NCM sem pontos', async () => {
		quando(/COUNT\(\*\) total FROM class_fiscal/, [{ total: 1 }]);
		quando(/SELECT f\.CODIGO codigo/, [{ codigo: 5, ncm: '3815.12.10', descricao: 'Catalisadores' }]);
		const r = await cest.buscarClassificacoes({ texto: '3815.12' });
		expect(r.data[0]).toMatchObject({ ncm_digitos: '38151210' });
		expect(sqlCom('FROM class_fiscal f WHERE')[0].replacements).toMatchObject({ n0: '381512%' });
	});
});
