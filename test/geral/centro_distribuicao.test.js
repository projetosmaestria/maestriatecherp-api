/*
 * Testes do cadastro de centros de distribuição (services/geral/centro_distribuicao.js), sem banco:
 * validação (descrição, código TrayCorp numérico, tamanhos), descrição repetida, ativo por padrão,
 * exclusão tudo ou nada com os usos nas integrações, banco sem a tabela e busca.
 * Rodar: npx jest test/geral/centro_distribuicao
 */
jest.mock('../../models/geral/centro_distribuicao', () => ({
	create: jest.fn(async (dados) => ({ codigo: 10, ...dados })),
	update: jest.fn(async () => [1]),
	destroy: jest.fn(async () => 1),
	count: jest.fn(async () => 0),
	findAll: jest.fn(async () => []),
}));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const { Op } = require('sequelize');
const CentroDistribuicao = require('../../models/geral/centro_distribuicao');
const publico = require('../../databases/sq_publico');
const centros = require('../../services/geral/centro_distribuicao');

let regras = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	jest.clearAllMocks();
	publico.query.mockImplementation(async (sql, opcoes = {}) => {
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE 'centro_distribuicao'/, [{ t: 'centro_distribuicao' }]);
});

const CENTRO = (codigo, descricao) => ({ codigo, descricao, ativo: 'S', traycorp_id: '', precode_id: '', intelipost_id: '', data_cadastro: '2026-11-05 10:00' });
const prepararCentros = (lista) => quando(/FROM centro_distribuicao WHERE ID = :codigo/, (r) => lista.filter((c) => c.codigo === r.codigo));
const erroDeTabela = (code) => Object.assign(new Error(code), { original: { code } });

describe('leitura dos dados', () => {
	test('maiúsculas, ativo por padrão e códigos vazios como nulo', () => {
		const { dados, problemas } = centros.lerDados({ descricao: ' sao paulo ', traycorp_id: ' 12 ', precode_id: '', intelipost_id: ' cd-sp ' });
		expect(problemas).toEqual([]);
		expect(dados).toEqual({ descricao: 'SAO PAULO', ativo: 'S', traycorp_id: 12, precode_id: null, intelipost_id: 'cd-sp' });
		expect(centros.lerDados({ descricao: 'x', ativo: 'N' }).dados.ativo).toBe('N');
	});

	test('descrição obrigatória, TrayCorp só números e tamanhos', () => {
		const { problemas } = centros.lerDados({ descricao: '', traycorp_id: '12A', precode_id: 'x'.repeat(51) });
		expect(problemas).toEqual(['Informe a descrição.', 'O código TrayCorp deve ter só números.', 'O código Precode deve ter até 50 caracteres.']);
		expect(centros.lerDados({ descricao: 'x'.repeat(101) }).problemas[0]).toMatch('até 100 caracteres');
	});
});

describe('validação no banco', () => {
	test('descrição repetida é recusada (ignorando o próprio registro)', async () => {
		quando(/FROM centro_distribuicao WHERE UPPER\(TRIM\(DESCRICAO\)\) = :descricao/, (r) => (r.codigo === 2 ? [] : [{ codigo: 2 }]));
		await expect(centros.validar({ descricao: 'sp' })).rejects.toMatchObject({ detalhes: { erros: ['Já existe o centro de distribuição "SP" (código 2).'] } });
		await expect(centros.validar({ descricao: 'sp' }, 2)).resolves.toMatchObject({ descricao: 'SP' });
	});

	test('banco sem a tabela: aviso em vez de erro', async () => {
		quando(/SHOW TABLES LIKE 'centro_distribuicao'/, []);
		await expect(centros.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
		await expect(centros.incluir({ descricao: 'X' })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('inclusão grava a data pelo banco; alteração não mexe na data', async () => {
		prepararCentros([CENTRO(10, 'X'), CENTRO(3, 'Y')]);
		await centros.incluir({ descricao: 'x' });
		expect(CentroDistribuicao.create.mock.calls[0][0].data_cadastro.fn).toBe('NOW');
		await centros.alterar(3, { descricao: 'y', data_cadastro: '2000-01-01' });
		expect(CentroDistribuicao.update.mock.calls[0][0]).not.toHaveProperty('data_cadastro');
	});
});

describe('exclusão', () => {
	test('em uso nas integrações: nada é excluído e a mensagem sugere inativar', async () => {
		prepararCentros([CENTRO(1, 'SP'), CENTRO(2, 'RJ')]);
		quando(/FROM dp_principal\.empresas_setores_precode/, (r) => (r.codigos.includes(1) ? [{ codigo: 1, qtd: 3 }] : []));
		quando(/FROM produto_cd_precode_ids/, (r) => (r.textos.includes('1') ? [{ codigo: '1', qtd: 1200 }] : []));
		const erro = await centros.excluir('1,2').catch((e) => e);
		expect(erro).toMatchObject({ tipo: 'em_uso', detalhes: { bloqueados: [{ codigo: 1, descricao: 'SP', usos: ['1.200 produto(s) na Precode', '3 setor(es) de empresa na Precode'] }] } });
		expect(erro.message).toMatch('inative o centro');
		expect(CentroDistribuicao.destroy).not.toHaveBeenCalled();
	});

	test('sem uso: exclui todos; tabela de integração que o cliente não tem é ignorada', async () => {
		prepararCentros([CENTRO(1, 'SP'), CENTRO(2, 'RJ')]);
		quando(/integracao_webcontinental_setor/, erroDeTabela('ER_NO_SUCH_TABLE'));
		await centros.excluir('1,2,2');
		expect(CentroDistribuicao.destroy).toHaveBeenCalledWith({ where: { codigo: { [Op.in]: [1, 2] } } });
	});

	test('chave estrangeira (Intelipost) não prevista vira 409', async () => {
		prepararCentros([CENTRO(1, 'SP')]);
		CentroDistribuicao.destroy.mockRejectedValueOnce(erroDeTabela('ER_ROW_IS_REFERENCED_2'));
		await expect(centros.excluir('1')).rejects.toMatchObject({ tipo: 'em_uso' });
	});

	test('código inexistente: nada é excluído', async () => {
		prepararCentros([CENTRO(1, 'SP')]);
		await expect(centros.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(CentroDistribuicao.destroy).not.toHaveBeenCalled();
	});
});

describe('listagem', () => {
	test('filtra a situação e busca palavras da descrição ou o código', async () => {
		await centros.listar({ ativo: 'S', texto: '1' }, { permitido: () => true });
		const where = CentroDistribuicao.count.mock.calls[0][0].where[Op.and];
		expect(where[0]).toEqual({ ativo: 'S' });
		expect(where[1][Op.or][1]).toEqual({ codigo: 1 });
	});

	test('a data de cadastro só entra como coluna escolhida', async () => {
		await centros.listar({ colunas: 'data_cadastro' }, { permitido: () => true });
		const { attributes } = CentroDistribuicao.findAll.mock.calls[0][0];
		expect(attributes.exclude).toEqual(['data_cadastro']);
		expect(attributes.include[0][1]).toBe('col_data_cadastro');
	});
});
