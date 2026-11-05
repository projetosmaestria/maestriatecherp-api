/*
 * Testes do cadastro de tipos de administração (services/imobiliaria/tipo_administracao.js), sem banco: validação
 * (tipo, empresa obrigatória e liberada, um tipo de cada por empresa), dependências entre as opções como o desktop
 * grava, tipo fixo na alteração, exclusão tudo ou nada com os imóveis que usam o tipo e empresas liberadas na listagem.
 * Rodar: npx jest test/imobiliaria/tipo_administracao
 */
jest.mock('../../models/imobiliaria/tipo_administracao', () => ({
	destroy: jest.fn(async () => 1),
	count: jest.fn(async () => 0),
	findAll: jest.fn(async () => []),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0' }));

const { Op } = require('sequelize');
const TipoAdministracao = require('../../models/imobiliaria/tipo_administracao');
const principal = require('../../databases/sq_principal');
const tipos = require('../../services/imobiliaria/tipo_administracao');

/** Respostas do banco: a primeira regra cujo padrão casa com o SQL. */
let regras = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = regra[1];
		if (resposta instanceof Error) throw resposta;
		return typeof resposta === 'function' ? resposta(opcoes.replacements || {}) : resposta;
	});
	// Empresas 1 e 2 existem e estão ativas
	quando(/FROM empresas WHERE FILIAL = :filial/, (r) => ([1, 2].includes(r.filial) ? [{ filial: r.filial }] : []));
});

const TIPO = (codigo, tipo, filial, extras = {}) => ({
	codigo, tipo, filial, empresa_nome: `Empresa ${filial}`, aluguel_gerar_receber: 'S', aluguel_contabilizar_recebimento: 'S',
	repasse_gerar: tipo === 'A' ? 'S' : 'N', repasse_contabilizar_pagamento: 'N', taxa_contabilizar_repasse: 'N',
	data_cadastro: '2026-01-02', data_alteracao: null, qtd_boxes: 0, qtd_subbox: 0, ...extras,
});
const prepararTipos = (lista) => quando(/FROM box_tipoadmin t LEFT JOIN empresas e/, (r) => lista.filter((t) => t.codigo === r.codigo));
const TUDO_SIM = { aluguel_gerar_receber: 'S', aluguel_contabilizar_recebimento: 'S', repasse_gerar: 'S', repasse_contabilizar_pagamento: 'S', taxa_contabilizar_repasse: 'S' };

describe('validação', () => {
	test('tipo e empresa obrigatórios, todos os problemas numa resposta só', async () => {
		await expect(tipos.validar({ tipo: 'X', filial: 0 })).rejects.toMatchObject({
			tipo: 'invalido',
			detalhes: { erros: ['Escolha o tipo: Própria ou Administrada.', 'Informe a empresa.'] },
		});
	});

	test('empresa inexistente ou não liberada ao usuário é recusada', async () => {
		await expect(tipos.validar({ tipo: 'P', filial: 9 })).rejects.toMatchObject({ detalhes: { erros: ['A empresa 9 não existe ou está inativa.'] } });
		await expect(tipos.validar({ tipo: 'P', filial: 2 }, { liberadas: [1] })).rejects.toMatchObject({ detalhes: { erros: [expect.stringMatching('não está liberada')] } });
	});

	test('um tipo de cada por empresa, ignorando o próprio registro', async () => {
		quando(/WHERE TIPOADM = :tipo AND LIG_ID_FILIAL = :filial/, (r) => (r.codigo === 4 ? [] : [{ codigo: 4 }]));
		await expect(tipos.validar({ tipo: 'A', filial: 1 })).rejects.toMatchObject({ detalhes: { erros: ['A empresa 1 já tem o tipo Administrada (código 4).'] } });
		await expect(tipos.validar({ tipo: 'A', filial: 1 }, { codigoAtual: 4 })).resolves.toMatchObject({ tipo: 'A', filial: 1 });
	});
});

describe('dependências entre as opções (como o desktop grava)', () => {
	test('Própria não gera repasse; sem repasse, nenhuma contabilização do repasse', () => {
		expect(tipos.lerDados({ tipo: 'P', filial: 1, ...TUDO_SIM }).dados).toMatchObject({
			repasse_gerar: 'N', repasse_contabilizar_pagamento: 'N', taxa_contabilizar_repasse: 'N', aluguel_contabilizar_recebimento: 'S',
		});
	});

	test('sem gerar contas a receber, não contabiliza o recebimento', () => {
		expect(tipos.lerDados({ tipo: 'A', filial: 1, ...TUDO_SIM, aluguel_gerar_receber: 'N' }).dados).toMatchObject({
			aluguel_contabilizar_recebimento: 'N', repasse_gerar: 'S', repasse_contabilizar_pagamento: 'S', taxa_contabilizar_repasse: 'S',
		});
	});

	test('valores fora de S viram N (checkbox desmarcado ou campo ausente)', () => {
		expect(tipos.lerDados({ tipo: 'A', filial: 1, aluguel_gerar_receber: true, repasse_gerar: 'x' }).dados).toMatchObject({
			aluguel_gerar_receber: 'S', repasse_gerar: 'N', taxa_contabilizar_repasse: 'N',
		});
	});
});

describe('inclusão e alteração', () => {
	test('inclusão grava a data de cadastro de hoje e só as colunas da tela', async () => {
		quando(/^INSERT INTO box_tipoadmin/, [7, 1]);
		prepararTipos([TIPO(7, 'A', 1)]);
		const novo = await tipos.incluir({ tipo: 'a', filial: '1', ...TUDO_SIM });
		const [sql, opcoes] = principal.query.mock.calls.find(([s]) => s.startsWith('INSERT'));
		expect(sql).not.toMatch(/DATA_ALTERACAO|ALU_GERAR_CONTAB_PROVISAO|TAXA_GERAR_CONTAB_BAIXA_RECEB/);
		expect(opcoes.replacements).toMatchObject({ tipo: 'A', filial: 1, hoje: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
		expect(novo).toMatchObject({ codigo: 7, tipo_nome: 'Administrada', qtd_imoveis: 0 });
	});

	test('repetição barrada pela chave única do banco vira 422 com a mesma mensagem', async () => {
		quando(/^INSERT INTO box_tipoadmin/, Object.assign(new Error('dup'), { original: { code: 'ER_DUP_ENTRY' } }));
		await expect(tipos.incluir({ tipo: 'P', filial: 1 })).rejects.toMatchObject({ tipo: 'invalido', message: 'A empresa 1 já tem o tipo Própria.' });
	});

	test('alteração mantém o tipo gravado e atualiza a data de alteração', async () => {
		prepararTipos([TIPO(2, 'A', 1)]);
		await tipos.alterar('2', { tipo: 'P', filial: 2, ...TUDO_SIM });
		const [sql, opcoes] = principal.query.mock.calls.find(([s]) => s.startsWith('UPDATE'));
		expect(sql).toMatch(/DATA_ALTERACAO = :hoje/);
		expect(sql).not.toMatch(/TIPOADM/);
		// Continua Administrada: o repasse marcado vale
		expect(opcoes.replacements).toMatchObject({ codigo: 2, filial: 2, repasse_gerar: 'S' });
	});

	test('registro de empresa não liberada responde não encontrado', async () => {
		prepararTipos([TIPO(3, 'P', 2)]);
		await expect(tipos.alterar('3', { filial: 2 }, { liberadas: [1] })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('exclusão', () => {
	test('tipo usado em imóveis: nada é excluído e a resposta lista os usos', async () => {
		prepararTipos([TIPO(1, 'P', 1), TIPO(2, 'A', 1)]);
		quando(/FROM boxes WHERE LIG_ID_TIPOADMIN IN/, [{ codigo: 2, qtd: 588 }]);
		await expect(tipos.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [{ codigo: 2, nome: 'Administrada - empresa 1 (Empresa 1)', usos: ['588 imóvel(is)'] }] },
		});
		expect(TipoAdministracao.destroy).not.toHaveBeenCalled();
	});

	test('código inexistente ou de empresa não liberada: nada é excluído', async () => {
		prepararTipos([TIPO(1, 'P', 1), TIPO(3, 'P', 2)]);
		await expect(tipos.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		await expect(tipos.excluir('1,3', { liberadas: [1] })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(TipoAdministracao.destroy).not.toHaveBeenCalled();
	});

	test('sem uso: exclui todos de uma vez; tabela de sub-imóveis ausente não impede', async () => {
		prepararTipos([TIPO(3, 'P', 2), TIPO(4, 'A', 2)]);
		quando(/FROM box_subbox WHERE/, Object.assign(new Error('x'), { original: { code: 'ER_NO_SUCH_TABLE' } }));
		const excluidos = await tipos.excluir('4,3,3');
		expect(excluidos.map((t) => t.codigo)).toEqual([4, 3]);
		expect(TipoAdministracao.destroy).toHaveBeenCalledWith({ where: { codigo: { [Op.in]: [4, 3] } } });
	});
});

describe('listagem e formulário', () => {
	test('só as empresas liberadas; sem nenhuma liberada, nada aparece', async () => {
		await tipos.listar({}, { permitido: () => true, liberadas: [1, 3] });
		await tipos.listar({}, { permitido: () => true, liberadas: [] });
		const [comEmpresas, semEmpresas] = TipoAdministracao.count.mock.calls.map(([c]) => c.where[Op.and][0]);
		expect(comEmpresas).toEqual({ filial: { [Op.in]: [1, 3] } });
		expect(semEmpresas).toEqual({ filial: { [Op.in]: [-1] } });
	});

	test('filtros da barra: tipo e empresa', async () => {
		await tipos.listar({ tipo: 'A', filial: '2' }, { permitido: () => true });
		expect(TipoAdministracao.count.mock.calls[0][0].where[Op.and]).toEqual([{ tipo: 'A' }, { filial: 2 }]);
	});

	test('empresas do formulário trazem os tipos já cadastrados e sugerem a empresa do login', async () => {
		quando(/SELECT LIG_ID_FILIAL filial, TIPOADM tipo/, [{ filial: 1, tipo: 'P', codigo: 1 }, { filial: 1, tipo: 'A', codigo: 2 }]);
		const r = await tipos.empresasDoFormulario([{ filial: 1, nome: 'Maringá' }, { filial: 2, nome: 'Dourados' }], 2);
		expect(r).toEqual({
			padrao: 2,
			empresas: [{ filial: 1, nome: 'Maringá', tipos: { P: 1, A: 2 } }, { filial: 2, nome: 'Dourados', tipos: {} }],
		});
		// Empresa do login não liberada: sugere a primeira liberada
		expect((await tipos.empresasDoFormulario([{ filial: 1, nome: 'Maringá' }], 5)).padrao).toBe(1);
	});
});
