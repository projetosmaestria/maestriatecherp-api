/*
 * Cadastros auxiliares de produtos (Cadastros > Produtos > Marcas, Grupos, Subgrupos, Categorias e Unidades de medida):
 * controllers/geral/{marca,grupo,subgrupo,categoria}.js e controllers/compra/unidade_medida.js, sem banco.
 * Cobre o conjunto mínimo de toda gravação (403 com o código, 422 com a lista de problemas, 409 em uso com tudo ou
 * nada, auditoria) e as regras aprovadas em 14/11/2026: pendências de integração ao gravar e excluir, contrato das
 * buscas (limit -1, sem colunas/avancado), filtro avançado inválido (422) e somente_total, subgrupo com grupo fixo e
 * código gerado com trava, unidade com sigla em maiúsculas, descrição diferente da sigla e confirmação (409) antes de
 * levar a sigla/descrição nova para as unidades dos produtos e das grades.
 * Rodar: npx jest test/geral/cadastros_auxiliares_produto
 */
const mockBanco = {
	query: jest.fn(async () => []),
	escape: (v) => `'${String(v).replace(/'/g, "''")}'`,
	transaction: jest.fn(),
};
const mockModelo = () => ({
	count: jest.fn(async () => 0), findOne: jest.fn(), findAll: jest.fn(async () => []), create: jest.fn(), destroy: jest.fn(async () => 1),
	max: jest.fn(async () => 0), sequelize: mockBanco,
});
jest.mock('../../databases/sq_publico', () => mockBanco);
jest.mock('../../databases/sq_principal', () => mockBanco);
jest.mock('../../models/geral/marca', () => mockModelo());
jest.mock('../../models/geral/grupo', () => mockModelo());
jest.mock('../../models/geral/subgrupo', () => mockModelo());
jest.mock('../../models/geral/categoria', () => mockModelo());
jest.mock('../../models/compra/unidade_medida', () => mockModelo());
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null, PRINCIPAL: 'teste_principal' }));
jest.mock('../../services/integracao/mercos/enfileirar', () => ({
	codigosNaMercos: jest.fn(async () => []), aoExcluir: jest.fn(async () => 0),
}));
jest.mock('../../services/geral/cadastro_integracoes', () => ({
	pendencias: jest.fn(async () => 0), pendenciasExclusao: jest.fn(async () => 0), ativas: jest.fn(async () => ({ plug4market: false, wapstore: false, vtex: false, poscontrole: false })),
}));

const Sequelize = require('sequelize');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const usos = require('../../utils/usos');
const integracoes = require('../../services/geral/cadastro_integracoes');
const mercosFila = require('../../services/integracao/mercos/enfileirar');
const Marca = require('../../models/geral/marca');
const Grupo = require('../../models/geral/grupo');
const Subgrupo = require('../../models/geral/subgrupo');
const Categoria = require('../../models/geral/categoria');
const Unidade = require('../../models/compra/unidade_medida');
const marca = require('../../controllers/geral/marca');
const grupo = require('../../controllers/geral/grupo');
const subgrupo = require('../../controllers/geral/subgrupo');
const categoria = require('../../controllers/geral/categoria');
const unidade = require('../../controllers/compra/unidade_medida');

// ---- Apoio ----
const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.send = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const registro = (campos) => {
	const r = { ...campos };
	r.get = (c) => (typeof c === 'string' ? r[c] : Object.fromEntries(Object.entries(r).filter(([, v]) => typeof v !== 'function')));
	r.update = jest.fn(async (dados) => Object.assign(r, dados));
	r.reload = jest.fn(async () => r);
	return r;
};
const transacao = () => ({ commit: jest.fn(async () => {}), rollback: jest.fn(async () => {}) });

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	usos.emUso.mockImplementation(async () => []);
	mockBanco.query.mockImplementation(async () => []);
	mockBanco.transaction.mockImplementation(async () => transacao());
	for (const M of [Marca, Grupo, Subgrupo, Categoria, Unidade]) {
		M.count.mockResolvedValue(0);
		M.findAll.mockResolvedValue([]);
		M.destroy.mockResolvedValue(1);
	}
});

// ---- Conjunto mínimo de cada cadastro ----
const CADASTROS = [
	{
		nome: 'marca', ctrl: marca, Model: Marca, tabela: 'cad_pmar', permissao: '010', id: 'codigo', objeto: 'MARCA_PRODUTO',
		valido: { descricao: 'Tramontina Fictícia', ativo: 'S', no_site: 'S' }, invalido: { descricao: '', wapstore_id: 'x' },
		atual: () => registro({ codigo: 5, descricao: 'Marca Teste', ativo: 'S', no_site: 'N', data_cadastro: '2026-01-02' }),
	},
	{
		nome: 'grupo', ctrl: grupo, Model: Grupo, tabela: 'cad_pgru', permissao: '011', id: 'codigo', objeto: 'GRUPO_PRODUTO',
		valido: { nome: 'Ferramentas', ativo: 'S', gerar_loteproducao: 'S' }, invalido: { nome: '', nome_reduzido: 'x'.repeat(51) },
		atual: () => registro({ codigo: 5, nome: 'Grupo Teste', ativo: 'S', no_site: 'N', gerar_loteproducao: 'N', data_cadastro: '2026-01-02' }),
	},
	{
		nome: 'categoria', ctrl: categoria, Model: Categoria, tabela: 'cad_categ', permissao: '1002', id: 'codigo', objeto: 'CATEGORIA_PRODUTO',
		valido: { descricao: 'Acabamento', ativo: 'S' }, invalido: { descricao: 'x'.repeat(51) },
		atual: () => registro({ codigo: 5, descricao: 'Categoria Teste', ativo: 'S', no_site: 'N', data_cadastro: '2026-01-02' }),
	},
	{
		nome: 'unidade', ctrl: unidade, Model: Unidade, tabela: 'cad_unid', permissao: '1003', id: 'codigo',
		valido: { sigla: 'cx', descricao: 'Caixa', ativo: 'S' }, invalido: { sigla: '', descricao: '' },
		atual: () => registro({ codigo: 5, sigla: 'CX', descricao: 'Caixa', ativo: 'S', data_cadastro: '2026-01-02' }),
	},
];

describe.each(CADASTROS)('$nome: conjunto mínimo', (c) => {
	beforeEach(() => {
		c.Model.findOne.mockResolvedValue(c.atual());
		c.Model.findAll.mockResolvedValue([c.atual()]);
		c.Model.create.mockImplementation(async (dados) => registro({ ...dados, codigo: 11 }));
	});

	test.each([
		['incluir', 'create', '02', {}],
		['alterar', 'update', '03', { params: { id: '5' } }],
		['excluir', 'delete', '04', { params: { id: '5' } }],
	])('%s sem a permissão: 403 com o código e nada é gravado', async (_n, acao, funcao, req) => {
		const codigo = `${c.permissao}.${funcao}`;
		helper.verificarPermissao.mockImplementation(async (p) => p !== codigo);
		const r = await pedir(c.ctrl[acao], { body: c.valido, ...req });
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toContain(codigo);
		expect(c.Model.create).not.toHaveBeenCalled();
		expect(c.Model.destroy).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('campos inválidos: 422 com a lista de todos os problemas', async () => {
		const r = await pedir(c.ctrl.create, { body: c.invalido });
		expect(r.statusCode).toBe(422);
		expect(Array.isArray(r.corpo.erros)).toBe(true);
		expect(r.corpo.erros.length).toBeGreaterThanOrEqual(c.nome === 'categoria' ? 1 : 2);
		expect(c.Model.create).not.toHaveBeenCalled();
	});

	test('exclusão em lote é tudo ou nada: um em uso impede todos (409 dizendo o que usa)', async () => {
		c.Model.findAll.mockResolvedValue([c.atual(), registro({ ...c.atual(), codigo: 6 })]);
		usos.emUso.mockImplementation(async (_u, r) => (Number(r.codigo) === 6 ? ['3 produto(s)'] : []));
		const r = await pedir(c.ctrl.delete, { params: { id: '5,6' } });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.message).toMatch(/3 produto\(s\)/);
		expect(r.corpo.bloqueados).toHaveLength(1);
		expect(c.Model.destroy).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('incluir registra I; alterar registra A com antes e depois; excluir registra E depois de excluir', async () => {
		await pedir(c.ctrl.create, { body: c.valido });
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tabela: c.tabela, acao: 'I', registroId: 11 }));
		await pedir(c.ctrl.update, { params: { id: '5' }, body: c.valido });
		const [, log] = auditoria.registrar.mock.calls[1];
		expect(log).toMatchObject({ tabela: c.tabela, acao: 'A', registroId: 5 });
		expect(log.antes).toBeDefined();
		expect(Object.keys(log.rotulos).length).toBeGreaterThan(2);
		const r = await pedir(c.ctrl.delete, { params: { id: '5' } });
		expect(r.statusCode).toBe(200);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tabela: c.tabela, acao: 'E', registroId: 5 }));
	});

	test('registro que não existe: 404', async () => {
		c.Model.findOne.mockResolvedValue(null);
		expect((await pedir(c.ctrl.update, { params: { id: '99' }, body: c.valido })).statusCode).toBe(404);
		c.Model.findAll.mockResolvedValue([]);
		expect((await pedir(c.ctrl.delete, { params: { id: '99' } })).statusCode).toBe(404);
	});

	if (c.objeto) {
		test('gravar põe o registro na fila das integrações (como o desktop)', async () => {
			mockBanco.query.mockImplementation(async (sql) => (/SELECT (CODIGO|ID) ID_OBJETO/.test(sql) ? [{ ID_OBJETO: 5, NO_SITE: 'S' }] : []));
			await pedir(c.ctrl.update, { params: { id: '5' }, body: c.valido });
			expect(integracoes.pendencias).toHaveBeenCalledWith(c.objeto, expect.objectContaining({ ID_OBJETO: 5 }));
		});
	}
});

// ---- Listagem: contrato das buscas de outras telas, filtro avançado e colunas ----
describe('listagens', () => {
	test.each([['marca', marca, Marca], ['grupo', grupo, Grupo], ['subgrupo', subgrupo, Subgrupo], ['categoria', categoria, Categoria], ['unidade', unidade, Unidade]])(
		'%s: limit -1 devolve { total, data } sem limite e sem colunas extras', async (_n, ctrl, Model) => {
			Model.count.mockResolvedValue(2);
			Model.findAll.mockResolvedValue([{ codigo: 1 }, { codigo: 2 }]);
			const r = await pedir(ctrl.index, { query: { limit: '-1', ordem: JSON.stringify([{ campo: 'descricao', ordem: 'asc' }]) } });
			expect(r.corpo).toEqual({ total: 2, data: [{ codigo: 1 }, { codigo: 2 }] });
			const condicao = Model.findAll.mock.calls[0][0];
			expect(condicao.limit).toBeUndefined();
			expect(condicao.attributes.include.every(([, nome]) => !String(nome).startsWith('col_'))).toBe(true);
		});

	test('sem "ativo" nada é filtrado pela situação', async () => {
		await pedir(marca.index, { query: { limit: '-1' } });
		expect(JSON.stringify(Marca.findAll.mock.calls[0][0].where)).not.toMatch(/ativo/);
	});

	test('filtro avançado inválido: 422 e nada é consultado', async () => {
		const r = await pedir(grupo.index, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } });
		expect(r.statusCode).toBe(422);
		expect(Grupo.findAll).not.toHaveBeenCalled();
	});

	test('somente_total devolve só a contagem do filtro avançado', async () => {
		Unidade.count.mockResolvedValue(7);
		const r = await pedir(unidade.index, { query: { somente_total: '1', avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'sem_uso', operador: 'sim' }] }) } });
		expect(r.corpo).toEqual({ total: 7 });
		expect(Unidade.findAll).not.toHaveBeenCalled();
	});

	test('colunas escolhidas entram como col_<chave> e podem ordenar; chave fora do catálogo é ignorada', async () => {
		await pedir(categoria.index, { query: { colunas: 'descricao,grupos,DROP', ordem: JSON.stringify([{ campo: 'grupos', ordem: 'desc' }]) } });
		const condicao = Categoria.findAll.mock.calls[0][0];
		expect(condicao.attributes.include.map(([, nome]) => nome)).toEqual(['qtd_produtos', 'col_grupos']);
		expect(condicao.order[0][1]).toBe('DESC');
	});
});

// ---- Regras próprias ----
describe('marca', () => {
	test('códigos da Wapstore/VTEX só são gravados quando a tela os envia; código inválido é 422', async () => {
		Marca.findOne.mockResolvedValue(CADASTROS[0].atual());
		const atual = registro({ codigo: 5, descricao: 'Marca Teste', ativo: 'S' });
		Marca.findOne.mockResolvedValue(atual);
		await pedir(marca.update, { params: { id: '5' }, body: { descricao: 'Marca Teste' } });
		expect(atual.update.mock.calls[0][0]).not.toHaveProperty('wapstore_id');
		const r = await pedir(marca.update, { params: { id: '5' }, body: { descricao: 'Marca Teste', wapstore_id: 'abc' } });
		expect(r.statusCode).toBe(422);
		await pedir(marca.update, { params: { id: '5' }, body: { descricao: 'Marca Teste', wapstore_id: '', vtex_id: '77' } });
		expect(atual.update.mock.calls[1][0]).toMatchObject({ wapstore_id: null, vtex_id: 77 });
	});

	test('texto gravado como digitado', async () => {
		Marca.create.mockImplementation(async (d) => registro({ ...d, codigo: 11 }));
		await pedir(marca.create, { body: { descricao: '  Casa & Cia  ' } });
		expect(Marca.create.mock.calls[0][0].descricao).toBe('Casa & Cia');
	});
});

describe('grupo', () => {
	test('excluir grupo com código na Mercos manda a exclusão para a integração', async () => {
		Grupo.findAll.mockResolvedValue([registro({ codigo: 5, nome: 'Velho', ativo: 'N' })]);
		mockBanco.query.mockResolvedValue([]);
		mercosFila.codigosNaMercos.mockResolvedValueOnce([{ id: 5, empresa: 1, mercos: 321 }]);
		const r = await pedir(grupo.delete, { params: { id: '5' } });
		expect(r.statusCode).toBe(200);
		// código de cada empresa (lido antes de excluir) vira a pendência de exclusão na empresa dona do código
		expect(mercosFila.codigosNaMercos).toHaveBeenCalledWith('GRUPO_PRODUTO', [5]);
		expect(mercosFila.aoExcluir).toHaveBeenCalledWith('GRUPO_PRODUTO', [{ id: 5, empresa: 1, mercos: 321 }]);
	});

	test('categoria que não existe: 422', async () => {
		mockBanco.query.mockResolvedValue([]);
		const r = await pedir(grupo.create, { body: { nome: 'Novo', categoria_produto_id: 99 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toContain('Categoria 99 não encontrada');
	});
});

describe('subgrupo', () => {
	const atual = (extra = {}) => registro({ id: 40, codigo: 3, cod_grupo: 7, descricao: 'Parafusos', ativo: 'S', ...extra });
	beforeEach(() => {
		Grupo.count.mockResolvedValue(1);
		Grupo.findOne.mockResolvedValue({ nome: 'Fixação' });
	});

	test('o grupo não pode ser trocado depois de criado (422)', async () => {
		Subgrupo.findOne.mockResolvedValue(atual());
		const r = await pedir(subgrupo.update, { params: { id: '40' }, body: { cod_grupo: 8, descricao: 'Parafusos' } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/não pode ser trocado/);
	});

	test('subgrupo sem grupo precisa ganhar um ao ser alterado; o código é gerado no grupo escolhido com trava', async () => {
		const sem = atual({ cod_grupo: 0 });
		Subgrupo.findOne.mockResolvedValue(sem);
		let r = await pedir(subgrupo.update, { params: { id: '40' }, body: { descricao: 'Parafusos' } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/sem grupo/);

		mockBanco.query.mockImplementation(async (sql) => (/FOR UPDATE/.test(sql) ? [{ proximo: 12 }] : []));
		r = await pedir(subgrupo.update, { params: { id: '40' }, body: { cod_grupo: 7, descricao: 'Parafusos' } });
		expect(r.statusCode).toBe(200);
		expect(sem.update).toHaveBeenCalledWith(expect.objectContaining({ cod_grupo: 7, codigo: 12 }), expect.objectContaining({ transaction: expect.anything() }));
	});

	test('código novo: SELECT ... FOR UPDATE na transação; chave única recusada tenta de novo (nunca 500)', async () => {
		let tentativa = 0;
		mockBanco.query.mockImplementation(async (sql) => (/FOR UPDATE/.test(sql) ? [{ proximo: 5 + tentativa }] : []));
		Subgrupo.create.mockImplementation(async (dados) => {
			tentativa++;
			if (tentativa === 1) throw new Sequelize.UniqueConstraintError({ message: 'Duplicate entry' });
			return registro({ ...dados, id: 41 });
		});
		const r = await pedir(subgrupo.create, { body: { cod_grupo: 7, descricao: 'Buchas' } });
		expect(r.statusCode).toBe(200);
		expect(Subgrupo.create).toHaveBeenCalledTimes(2);
		expect(Subgrupo.create.mock.calls[1][0].codigo).toBe(6);
		expect(mockBanco.transaction).toHaveBeenCalledTimes(2);
		expect(integracoes.pendencias).not.toHaveBeenCalledWith('GRUPO_PRODUTO', expect.anything());
	});

	test('chave única recusada em todas as tentativas: 409 pedindo para salvar de novo', async () => {
		mockBanco.query.mockImplementation(async (sql) => (/FOR UPDATE/.test(sql) ? [{ proximo: 5 }] : []));
		Subgrupo.create.mockImplementation(async () => { throw new Sequelize.UniqueConstraintError({ message: 'Duplicate entry' }); });
		const r = await pedir(subgrupo.create, { body: { cod_grupo: 7, descricao: 'Buchas' } });
		expect(r.statusCode).toBe(409);
	});

	test('excluir subgrupo com código na Mercos manda a exclusão para a integração', async () => {
		Subgrupo.findAll.mockResolvedValue([atual()]);
		mockBanco.query.mockResolvedValue([]);
		mercosFila.codigosNaMercos.mockResolvedValueOnce([{ id: 40, empresa: 2, mercos: 9 }]);
		await pedir(subgrupo.delete, { params: { id: '40' } });
		expect(mercosFila.aoExcluir).toHaveBeenCalledWith('SUBGRUPO_PRODUTO', [{ id: 40, empresa: 2, mercos: 9 }]);
	});
});

describe('unidade de medida', () => {
	const atual = (extra = {}) => registro({ codigo: 5, sigla: 'CX', descricao: 'Caixa', ativo: 'S', ...extra });
	const uso = (produtos, grades) => mockBanco.query.mockImplementation(async (sql) => {
		if (/COUNT\(DISTINCT PRODUTO\) FROM unid_prod WHERE CODUNID = :codigo\) produtos/.test(sql)) return [{ produtos, grades }];
		if (/information_schema/.test(sql)) return [{ tamanho: 10 }];
		if (/^UPDATE unid_prod/.test(sql)) return [{ affectedRows: produtos }];
		if (/^UPDATE unid_grade/.test(sql)) return [{ affectedRows: grades }];
		return [];
	});

	test('sigla em maiúsculas e descrição diferente da sigla (422) na unidade nova', async () => {
		Unidade.create.mockImplementation(async (d) => registro({ ...d, codigo: 11 }));
		let r = await pedir(unidade.create, { body: { sigla: 'pc', descricao: 'PC' } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/diferente da sigla/);
		r = await pedir(unidade.create, { body: { sigla: 'pc', descricao: 'Peça' } });
		expect(r.statusCode).toBe(200);
		expect(Unidade.create.mock.calls[0][0]).toMatchObject({ sigla: 'PC', descricao: 'Peça', tipo_medida: '' });
	});

	test('unidade antiga com descrição igual à sigla pode ser alterada em outros campos', async () => {
		Unidade.findOne.mockResolvedValue(atual({ sigla: 'PC', descricao: 'PC' }));
		const r = await pedir(unidade.update, { params: { id: '5' }, body: { sigla: 'PC', descricao: 'PC', utiliza_balanca: 'S' } });
		expect(r.statusCode).toBe(200);
	});

	test('sigla e descrição tributárias juntas', async () => {
		const r = await pedir(unidade.create, { body: { sigla: 'KG', descricao: 'Quilo', sigla_unidade_tributaria: 'KG' } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/unidade tributária juntas/);
	});

	test('mudar a sigla de unidade em uso pede confirmação (409 com as contagens) e não grava', async () => {
		const u = atual();
		Unidade.findOne.mockResolvedValue(u);
		uso(12, 2);
		const r = await pedir(unidade.update, { params: { id: '5' }, body: { sigla: 'CXA', descricao: 'Caixa' } });
		expect(r.statusCode).toBe(409);
		expect(r.corpo).toMatchObject({ confirmar: true, produtos: 12, grades: 2 });
		expect(u.update).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('confirmado: grava a unidade e as cópias de produtos e grades na mesma transação, com auditoria', async () => {
		const u = atual();
		Unidade.findOne.mockResolvedValue(u);
		uso(12, 2);
		const t = transacao();
		mockBanco.transaction.mockResolvedValue(t);
		const r = await pedir(unidade.update, { params: { id: '5' }, body: { sigla: 'cxa', descricao: 'Caixa com 12', confirmar: true } });
		expect(r.statusCode).toBe(200);
		const updates = mockBanco.query.mock.calls.filter(([sql]) => /^UPDATE unid_/.test(sql));
		expect(updates).toHaveLength(2);
		updates.forEach(([, opcoes]) => {
			expect(opcoes.transaction).toBe(t);
			expect(opcoes.replacements).toMatchObject({ codigo: 5, sigla: 'CXA', descricao: 'Caixa com 12' });
		});
		expect(u.update).toHaveBeenCalledWith(expect.objectContaining({ sigla: 'CXA' }), { transaction: t });
		expect(t.commit).toHaveBeenCalled();
		const [, log] = auditoria.registrar.mock.calls[0];
		expect(log).toMatchObject({ acao: 'A', registroId: 5 });
		expect(log.descricao).toMatch(/12 unidade\(s\) de produtos e 2 de grades/);
	});

	test('unidade sem uso muda a sigla sem perguntar', async () => {
		Unidade.findOne.mockResolvedValue(atual());
		uso(0, 0);
		const r = await pedir(unidade.update, { params: { id: '5' }, body: { sigla: 'CXA', descricao: 'Caixa' } });
		expect(r.statusCode).toBe(200);
		expect(mockBanco.query.mock.calls.some(([sql]) => /^UPDATE unid_/.test(sql))).toBe(false);
	});

	test('falha ao atualizar as cópias desfaz tudo (rollback)', async () => {
		const u = atual();
		Unidade.findOne.mockResolvedValue(u);
		const t = transacao();
		mockBanco.transaction.mockResolvedValue(t);
		mockBanco.query.mockImplementation(async (sql) => {
			if (/\) produtos/.test(sql)) return [{ produtos: 1, grades: 0 }];
			if (/^UPDATE unid_prod/.test(sql)) throw new Error('falhou');
			return [];
		});
		const r = await pedir(unidade.update, { params: { id: '5' }, body: { sigla: 'CXA', descricao: 'Caixa', confirmar: true } });
		expect(r.statusCode).toBe(500);
		expect(t.rollback).toHaveBeenCalled();
		expect(t.commit).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});
