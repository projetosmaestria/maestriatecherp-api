/*
 * Testes do cadastro de campos extras GNRe (services/geral/campo_extra_gnre.js), sem banco: validação
 * (UF, receita, código, descrição e tipo obrigatórios, maiúsculas, tamanhos), código repetido na mesma UF e
 * receita, exclusão bloqueada por documentos GNRe (o banco os apagaria em cascata), banco sem as tabelas e busca.
 * Rodar: npx jest test/geral/campo_extra_gnre
 */
jest.mock('../../models/geral/campo_extra_gnre', () => ({
	create: jest.fn(async (dados) => ({ codigo: 10, ...dados })),
	update: jest.fn(async () => [1]),
	destroy: jest.fn(async () => 1),
	count: jest.fn(async () => 0),
	findAll: jest.fn(async () => []),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const { Op } = require('sequelize');
const CampoExtraGnre = require('../../models/geral/campo_extra_gnre');
const principal = require('../../databases/sq_principal');
const campos = require('../../services/geral/campo_extra_gnre');

let regras = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE '(campoextra_gnre|documentos_gnre)'/, [{ t: 1 }]);
});

const VALIDO = { uf: 'pr', receita: ' 100099 ', codigo_gnre: '107', descricao: 'chave de acesso', tipo: 'CHAVE_NFE' };
const CAMPO = (codigo) => ({ codigo, uf: 'PR', receita: '100099', codigo_gnre: String(100 + codigo), descricao: 'CAMPO', tipo: 'CHAVE_NFE' });
const prepararCampos = (lista) => quando(/FROM campoextra_gnre WHERE ID = :codigo/, (r) => lista.filter((c) => c.codigo === r.codigo));

describe('leitura dos dados', () => {
	test('maiúsculas e campos limpos', () => {
		const { dados, problemas } = campos.lerDados(VALIDO);
		expect(problemas).toEqual([]);
		expect(dados).toEqual({ uf: 'PR', receita: '100099', codigo_gnre: '107', descricao: 'CHAVE DE ACESSO', tipo: 'CHAVE_NFE' });
	});

	test('todos os campos obrigatórios e tipos válidos', () => {
		expect(campos.lerDados({}).problemas).toEqual([
			'Escolha a UF.', 'Informe a receita.', 'Informe o código do campo.', 'Informe a descrição.', 'Escolha o tipo do campo extra.',
		]);
		const { problemas } = campos.lerDados({ ...VALIDO, receita: 'x'.repeat(11), tipo: 'OUTRO' });
		expect(problemas).toEqual(['A receita deve ter até 10 caracteres.', 'Escolha o tipo do campo extra.']);
	});
});

describe('validação no banco', () => {
	test('código repetido só na mesma UF e receita (ignorando o próprio registro)', async () => {
		quando(/FROM campoextra_gnre\s+WHERE UF = :uf AND UPPER\(TRIM\(RECEITA\)\) = :receita/, (r) => (r.receita === '100099' && r.atual !== 4 ? [{ codigo: 4 }] : []));
		await expect(campos.validar(VALIDO)).rejects.toThrow('Já existe o campo extra 107 da receita 100099 em PR (código interno 4).');
		await expect(campos.validar({ ...VALIDO, receita: '100102' })).resolves.toMatchObject({ receita: '100102' });
		await expect(campos.validar(VALIDO, 4)).resolves.toMatchObject({ codigo_gnre: '107' });
	});

	test('banco sem a tabela: aviso em vez de erro', async () => {
		quando(/SHOW TABLES LIKE 'campoextra_gnre'/, []);
		await expect(campos.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
		await expect(campos.incluir(VALIDO)).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});
});

describe('exclusão', () => {
	test('em documentos GNRe: nada é excluído (evita a cascata do banco)', async () => {
		prepararCampos([CAMPO(1), CAMPO(2)]);
		quando(/FROM documentos_gnre\s+WHERE CAMPOEXTRA_GNRE_ID IN/, [{ codigo: 2, qtd: 3 }]);
		await expect(campos.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso', detalhes: { bloqueados: [{ codigo: 2, descricao: 'PR 100099/102 - CAMPO', usos: ['3 documento(s) GNRe'] }] },
		});
		expect(CampoExtraGnre.destroy).not.toHaveBeenCalled();
	});

	test('banco sem documentos GNRe: exclui sem conferir', async () => {
		prepararCampos([CAMPO(1)]);
		quando(/SHOW TABLES LIKE 'documentos_gnre'/, []);
		await campos.excluir('1');
		expect(CampoExtraGnre.destroy).toHaveBeenCalledWith({ where: { codigo: { [Op.in]: [1] } } });
	});

	test('código inexistente: nada é excluído', async () => {
		prepararCampos([CAMPO(1)]);
		await expect(campos.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(CampoExtraGnre.destroy).not.toHaveBeenCalled();
	});
});

describe('listagem', () => {
	test('filtra UF e tipo; ignora tipo desconhecido', async () => {
		await campos.listar({ uf: 'sp', tipo: 'DATA_EMISSAO' }, { permitido: () => true });
		expect(CampoExtraGnre.count.mock.calls[0][0].where[Op.and]).toEqual([{ uf: 'SP' }, { tipo: 'DATA_EMISSAO' }]);
		await campos.listar({ tipo: 'X' }, { permitido: () => true });
		expect(CampoExtraGnre.count.mock.calls[1][0].where[Op.and]).toEqual([]);
	});

	test('sem a tabela de documentos, a coluna de uso vira 0', async () => {
		quando(/SHOW TABLES LIKE 'documentos_gnre'/, []);
		await campos.listar({ colunas: 'documentos' }, { permitido: () => true });
		const incluidos = CampoExtraGnre.findAll.mock.calls[0][0].attributes.include;
		expect(incluidos.find(([, nome]) => nome === 'col_documentos')[0].val).toBe('0');
	});
});
