/*
 * Testes dos documentos GNRe (services/geral/documento_gnre.js), sem banco:
 * leitura dos dados (obrigatórios, maiúsculas, tipo, campo extra), código repetido na UF/receita, campo extra da
 * mesma UF, gravação (campo extra vazio = NULL) e exclusão tudo ou nada com guias e parâmetros.
 * Rodar: npx jest test/geral/documento_gnre
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const principal = require('../../databases/sq_principal');
const documentos = require('../../services/geral/documento_gnre');

let regras = [];
let executados = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	executados = [];
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		executados.push({ sql, replacements: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE '(documentos_gnre|campoextra_gnre|gnre|parametro_gnre_padrao_estado)'/, [{ t: 'x' }]);
});

const BASE = { uf: 'pr', receita: ' 100102 ', codigo_gnre: '10', descricao: 'nota fiscal', tipo_documento: 'NUMERO_NOTA_FISCAL' };
const doc = (codigo, extra = {}) => ({ codigo, uf: 'PR', receita: '100102', codigo_gnre: '10', descricao: 'NOTA FISCAL', tipo_documento: 'NUMERO_NOTA_FISCAL', campo_extra_id: 0, campo_extra: '', guias: 0, parametros: 0, ...extra });
const sqlCom = (trecho) => executados.filter((e) => e.sql.includes(trecho));

describe('leitura dos dados', () => {
	test('maiúsculas, campo extra opcional e tudo obrigatório (o desktop gravava vazio)', () => {
		expect(documentos.lerDados(BASE)).toEqual({
			dados: { uf: 'PR', receita: '100102', codigo_gnre: '10', descricao: 'NOTA FISCAL', tipo_documento: 'NUMERO_NOTA_FISCAL', campo_extra_id: 0 }, problemas: [],
		});
		expect(documentos.lerDados({}).problemas).toEqual(['Escolha a UF.', 'Informe a receita.', 'Informe o código.', 'Informe a descrição.', 'Escolha o tipo do documento.']);
		expect(documentos.lerDados({ ...BASE, receita: '12345678901' }).problemas[0]).toMatch(/até 10/);
		expect(documentos.lerDados({ ...BASE, tipo_documento: 'OUTRO' }).problemas).toEqual(['Escolha o tipo do documento.']);
		expect(documentos.lerDados({ ...BASE, campo_extra_id: '7' }).dados.campo_extra_id).toBe(7);
	});
});

describe('validação e gravação', () => {
	test('banco sem a tabela: sem_tabela', async () => {
		quando(/SHOW TABLES LIKE 'documentos_gnre'/, []);
		await expect(documentos.incluir(BASE)).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('código repetido na mesma UF e receita', async () => {
		quando(/FROM documentos_gnre\s+WHERE UF = :uf/, [{ codigo: 4 }]);
		await expect(documentos.incluir(BASE)).rejects.toMatchObject({ message: expect.stringMatching(/Já existe o documento 10 da receita 100102 em PR \(código interno 4\)/) });
	});

	test('campo extra precisa existir e ser da mesma UF', async () => {
		quando(/FROM campoextra_gnre WHERE ID = :id/, []);
		await expect(documentos.incluir({ ...BASE, campo_extra_id: '7' })).rejects.toMatchObject({ message: expect.stringMatching(/Campo extra GNRe 7 não encontrado/) });
		quando(/FROM campoextra_gnre WHERE ID = :id/, [{ uf: 'SC' }]);
		await expect(documentos.incluir({ ...BASE, campo_extra_id: '7' })).rejects.toMatchObject({ message: expect.stringMatching(/é de SC; escolha um campo extra de PR/) });
	});

	test('inclusão grava em maiúsculas e o campo extra vazio como NULL', async () => {
		quando(/INSERT INTO documentos_gnre/, [31]);
		quando(/FROM documentos_gnre d WHERE d.ID = :codigo/, [doc(31)]);
		await expect(documentos.incluir(BASE)).resolves.toMatchObject({ codigo: 31, tipo_documento_nome: 'Número da Nota Fiscal/CTe', campo_extra_id: '' });
		expect(sqlCom('INSERT INTO documentos_gnre')[0].replacements).toEqual({ uf: 'PR', receita: '100102', codigo_gnre: '10', descricao: 'NOTA FISCAL', tipo_documento: 'NUMERO_NOTA_FISCAL', campo_extra_id: null });
	});

	test('alteração grava o campo extra e devolve antes e depois', async () => {
		quando(/FROM documentos_gnre d WHERE d.ID = :codigo/, [doc(5)]);
		quando(/FROM campoextra_gnre WHERE ID = :id/, [{ uf: 'PR' }]);
		const { antes, depois } = await documentos.alterar('5', { ...BASE, campo_extra_id: '7' });
		expect(antes.codigo).toBe(5);
		expect(depois.codigo).toBe(5);
		expect(sqlCom('UPDATE documentos_gnre SET')[0].replacements).toMatchObject({ codigo: 5, campo_extra_id: 7 });
	});
});

describe('exclusão', () => {
	test('tudo ou nada: documento em guias bloqueia todos', async () => {
		quando(/FROM documentos_gnre d WHERE d.ID = :codigo/, (r) => [doc(r.codigo, r.codigo === 4 ? { guias: 1200 } : {})]);
		await expect(documentos.excluir('3,4')).rejects.toMatchObject({ tipo: 'em_uso', detalhes: { bloqueados: [expect.objectContaining({ codigo: 4, usos: ['1.200 guia(s) GNRe'] })] } });
		expect(sqlCom('DELETE FROM')).toHaveLength(0);
	});

	test('documento nos parâmetros por estado também bloqueia', async () => {
		quando(/FROM documentos_gnre d WHERE d.ID = :codigo/, (r) => [doc(r.codigo, { parametros: 1 })]);
		await expect(documentos.excluir('3')).rejects.toMatchObject({ message: expect.stringMatching(/1 parâmetro\(s\) GNRe por estado/) });
	});

	test('sem uso: exclui todos', async () => {
		quando(/FROM documentos_gnre d WHERE d.ID = :codigo/, (r) => [doc(r.codigo)]);
		expect(await documentos.excluir('3,4')).toHaveLength(2);
		expect(sqlCom('DELETE FROM documentos_gnre WHERE ID IN')[0].replacements).toEqual({ codigos: [3, 4] });
	});

	test('banco sem a tabela de guias: a contagem vira 0', async () => {
		quando(/SHOW TABLES LIKE 'gnre'/, []);
		quando(/FROM documentos_gnre d WHERE d.ID = :codigo/, (r) => [doc(r.codigo)]);
		await documentos.excluir('3');
		expect(sqlCom('FROM documentos_gnre d WHERE d.ID')[0].sql).not.toMatch(/FROM gnre g/);
	});
});

describe('listagem e buscas', () => {
	test('filtro por UF, busca e ordem padrão por UF, receita e código', async () => {
		quando(/COUNT\(\*\) total FROM documentos_gnre/, [{ total: 1 }]);
		quando(/tipo_documento_nome/, [doc(1)]);
		const r = await documentos.listar({ uf: 'pr', texto: 'nota', colunas: 'guias' }, { permitido: () => true });
		expect(r.total).toBe(1);
		const lista = executados.find((e) => e.sql.includes('ORDER BY'));
		expect(lista.sql).toMatch(/ORDER BY d\.UF, d\.RECEITA, d\.CODIGO, d\.ID/);
		expect(lista.sql).toMatch(/col_guias/);
		expect(lista.replacements).toMatchObject({ uf: 'PR', p0: '%nota%' });
	});

	test('campos extras só da UF pedida', async () => {
		quando(/COUNT\(\*\) total FROM campoextra_gnre/, [{ total: 0 }]);
		await documentos.buscarCamposExtras({ uf: 'sc', texto: 'chave' });
		expect(sqlCom('FROM campoextra_gnre c WHERE c.UF = :uf')[0].replacements).toMatchObject({ uf: 'SC' });
	});
});
