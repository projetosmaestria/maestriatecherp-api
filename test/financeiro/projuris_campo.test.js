/*
 * Campo "Código no ProJuris" dos cadastros (utils/projuris_campo.js), sem banco e sem rede:
 *   validação (números; tipo de pagamento do ProJuris com os textos antigos do desktop), campo ausente não grava,
 *   base sem a coluna PROJURIS_ID (leitura null, gravação ignorada), "integração ativa" pelas empresas liberadas,
 *   centro de custo (422, gravação e auditoria com o rótulo) e os catálogos de colunas e filtro avançado.
 * Rodar: npx jest test/financeiro/projuris_campo.test.js
 */
const executadas = [];
let semColuna = false;
const responder = (sql, o = {}) => {
	executadas.push({ sql, repl: o.replacements || {} });
	if (semColuna && /PROJURIS_ID/.test(sql)) {
		const e = new Error("Unknown column 'PROJURIS_ID' in 'field list'");
		e.original = { code: 'ER_BAD_FIELD_ERROR' };
		throw e;
	}
	if (/SELECT PROJURIS_ID AS v/.test(sql)) return [{ v: 10 }];
	return [];
};
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async (sql, o) => responder(sql, o)), escape: (v) => `'${v}'`, transaction: jest.fn(async (fn) => fn('TX')) }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async (sql, o) => responder(sql, o)), transaction: jest.fn(async (fn) => fn('TX')) }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async (sql, o) => responder(sql, o)), transaction: jest.fn(async (fn) => fn('TX')) }));
jest.mock('../../models/financeiro/centro_custo', () => {
	const instancia = (dados) => ({ ...dados, toJSON: () => ({ ...dados }), get: (c) => (typeof c === 'string' ? dados[c] : { ...dados }), update: jest.fn(async function (d) { Object.assign(dados, d); Object.assign(this, d); }) });
	return {
		sequelize: { query: jest.fn(async (sql, o) => responder(sql, o)) },
		count: jest.fn(async () => 0),
		findOne: jest.fn(async () => instancia({ codigo: 7, nome: 'Contencioso', ativo: 'S' })),
		create: jest.fn(async (d) => instancia({ ...d, codigo: 12 })),
	};
});
jest.mock('../../services/financeiro/projuris/cliente_http', () => ({ empresasAtivas: jest.fn(async () => [{ empresaId: 2 }]) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', porEmpresa: (f) => { const v = f(); return () => v; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null, PRINCIPAL: 'teste_principal' }));

const projuris = require('../../utils/projuris_campo');
const http = require('../../services/financeiro/projuris/cliente_http');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const CentroCusto = require('../../models/financeiro/centro_custo');
const centro = require('../../controllers/financeiro/centro_custo');

const resposta = () => {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	res.send = jest.fn(() => res);
	return res;
};

beforeEach(() => {
	executadas.length = 0;
	semColuna = false;
	jest.clearAllMocks();
});

describe('validação do código', () => {
	test('números (coluna int e texto); vazio e 0 = sem vínculo', () => {
		expect(projuris.validar('123', 'numero')).toEqual({ valor: 123, problema: null });
		expect(projuris.validar(' 0045 ', 'texto')).toEqual({ valor: '45', problema: null });
		expect(projuris.validar('', 'numero').valor).toBeNull();
		expect(projuris.validar('0', 'texto').valor).toBeNull();
		expect(projuris.validar(null, 'texto').valor).toBeNull();
		expect(projuris.validar('12a', 'numero').problema).toMatch(/^Código no ProJuris: informe só números/);
		expect(projuris.validar('9999999999', 'numero').problema).toBeTruthy(); // passa do int
	});
	test('tipo de pagamento do ProJuris: código, texto antigo do desktop e recusa do desconhecido', () => {
		expect(projuris.validar('PIX', 'tipo_pagamento').valor).toBe('PIX');
		expect(projuris.validar('Cartão de crédito', 'tipo_pagamento').valor).toBe('CARTAO');
		expect(projuris.validar('deposito', 'tipo_pagamento').valor).toBe('DEPOSITO_BANCARIO');
		expect(projuris.validar('Vale', 'tipo_pagamento').problema).toMatch(/tipos de pagamento do ProJuris/);
	});
	test('doCorpo: campo ausente não grava (mantém o atual)', () => {
		expect(projuris.doCorpo({ nome: 'x' }).veio).toBe(false);
		expect(projuris.doCorpo({ projuris_id: '' })).toEqual({ veio: true, valor: null, problema: null });
	});
});

describe('base sem a coluna PROJURIS_ID', () => {
	test('leitura devolve null e gravação é ignorada, sem erro', async () => {
		semColuna = true;
		const db = { query: jest.fn(async (sql, o) => responder(sql, o)) };
		await expect(projuris.ler(db, 't.tab', 'CODIGO', 1)).resolves.toBeNull();
		await expect(projuris.gravar(db, 't.tab', 'CODIGO', 1, 5)).resolves.toBe(false);
		await expect(projuris.lerVarios(db, 't.tab', 'CODIGO', [1, 2])).resolves.toEqual({});
	});
	test('outros erros sobem', async () => {
		const db = { query: jest.fn(async () => { throw new Error('conexão'); }) };
		await expect(projuris.ler(db, 't.tab', 'CODIGO', 1)).rejects.toThrow('conexão');
	});
});

describe('integração ativa (o campo só aparece com ela)', () => {
	test('só conta empresa liberada ao usuário; supervisor (null) vê todas', async () => {
		expect(await projuris.integracaoAtiva({})).toBe(false); // ativa na 2, liberada só a 1
		filiais.permitidas.mockResolvedValueOnce([1, 2]);
		expect(await projuris.integracaoAtiva({})).toBe(true);
		filiais.permitidas.mockResolvedValueOnce(null);
		expect(await projuris.integracaoAtiva({})).toBe(true);
		http.empresasAtivas.mockResolvedValueOnce([]);
		expect(await projuris.integracaoAtiva({})).toBe(false);
	});
});

describe('centro de custo', () => {
	const req = (body) => ({ params: { id: '7' }, body, userId: 1, query: {} });

	test('código inválido: 422 com o rótulo e nada gravado', async () => {
		const res = resposta();
		await centro.update(req({ nome: 'Contencioso', ativo: 'S', projuris_id: 'x1' }), res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0].message).toMatch(/Código no ProJuris/);
		expect(executadas.some((e) => /UPDATE .*PROJURIS_ID/.test(e.sql))).toBe(false);
	});
	test('alteração grava o código e a auditoria mostra antes e depois', async () => {
		const res = resposta();
		await centro.update(req({ nome: 'Contencioso', ativo: 'S', projuris_id: '11' }), res);
		const update = executadas.find((e) => /UPDATE teste_principal\.centro_custo SET PROJURIS_ID/.test(e.sql));
		expect(update.repl).toEqual({ id: '7', v: 11 });
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.rotulos.projuris_id).toBe('Código no ProJuris');
		expect(log.antes.projuris_id).toBe('10');
		expect(log.depois.projuris_id).toBe(11);
	});
	test('sem o campo no corpo (integração desligada): mantém o código', async () => {
		const res = resposta();
		await centro.update(req({ nome: 'Contencioso', ativo: 'S' }), res);
		expect(executadas.some((e) => /UPDATE .*PROJURIS_ID/.test(e.sql))).toBe(false);
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.antes.projuris_id).toBe(log.depois.projuris_id);
	});
	test('inclusão com código grava depois de criar', async () => {
		const res = resposta();
		await centro.create({ body: { nome: 'Novo', projuris_id: '30' }, userId: 1 }, res);
		expect(CentroCusto.create).toHaveBeenCalled();
		const update = executadas.find((e) => /SET PROJURIS_ID/.test(e.sql));
		expect(update.repl).toEqual({ id: 12, v: 30 });
		expect(auditoria.registrar.mock.calls[0][1].depois.projuris_id).toBe(30);
	});
	test('leitura devolve projuris_id', async () => {
		const res = resposta();
		await centro.read({ params: { id: '7' }, query: {} }, res);
		expect(res.json.mock.calls[0][0].projuris_id).toBe('10');
	});
});

describe('catálogos de colunas e filtro avançado', () => {
	const catalogos = {
		centro_custo: require('../../controllers/financeiro/centro_custo_filtros'),
		tipo_recebimento: require('../../controllers/financeiro/tipo_recebimento_filtros'),
		contas_movimento: require('../../controllers/financeiro/contas_movimento_filtros'),
		plano_financeiro: require('../../controllers/financeiro/plano_financeiro_filtros'),
	};
	test.each(Object.keys(catalogos))('%s tem projuris_id nos dois catálogos', (nome) => {
		const m = catalogos[nome];
		const campos = m.campos('');
		const colunas = m.colunas('');
		expect(campos.projuris_id).toMatchObject({ rotulo: 'Código no ProJuris', tipo: 'texto' });
		expect(campos.projuris_id.sql).toMatch(/PROJURIS_ID/);
		expect(colunas.projuris_id).toMatchObject({ rotulo: 'Código no ProJuris' });
		expect(colunas.projuris_id.sql).toMatch(/PROJURIS_ID/);
		expect(colunas.projuris_id.padrao).toBeFalsy();
	});
});

describe('coluna e filtro "Código no ProJuris" escondidos sem a integração ligada', () => {
	const colunasGrid = require('../../utils/colunas_grid');
	const { compilar, catalogoPublico, ErroFiltro } = require('../../utils/filtro_avancado');
	const filiais = require('../../utils/filiais_usuario');
	const catalogos = {
		centro_custo: require('../../controllers/financeiro/centro_custo_filtros'),
		tipo_recebimento: require('../../controllers/financeiro/tipo_recebimento_filtros'),
		contas_movimento: require('../../controllers/financeiro/contas_movimento_filtros'),
		plano_financeiro: require('../../controllers/financeiro/plano_financeiro_filtros'),
		cliente: require('../../controllers/geral/cliente_filtros'),
		projeto: require('../../controllers/geral/projeto_filtros'),
		projeto_atividade: require('../../controllers/geral/projeto_atividade_filtros'),
		colaborador: require('../../controllers/vendas/colaborador_filtros'),
	};
	const req = { userId: 1, headers: {} };

	test.each(Object.keys(catalogos))('%s: projuris_id marcado nos dois catálogos', (nome) => {
		const m = catalogos[nome];
		expect(m.campos('').projuris_id).toMatchObject({ projuris: true, rotulo: 'Código no ProJuris' });
		expect(m.colunas('').projuris_id).toMatchObject({ projuris: true, rotulo: 'Código no ProJuris' });
	});

	test.each(Object.keys(catalogos))('%s: nenhuma empresa com a integração = fora da grid, do catálogo e do filtro', async (nome) => {
		http.empresasAtivas.mockResolvedValueOnce([]);
		const m = catalogos[nome];
		const permitido = await m.permitido(req);
		expect(colunasGrid.colunasValidas(m.colunas(''), 'projuris_id', permitido)).not.toContain('projuris_id');
		expect(colunasGrid.catalogoPublico(m.colunas(''), permitido).map((c) => c.coluna)).not.toContain('projuris_id');
		expect(catalogoPublico(m.campos(''), permitido).map((c) => c.campo)).not.toContain('projuris_id');
		expect(() => compilar({ op: 'E', itens: [{ campo: 'projuris_id', operador: 'preenchido' }] }, m.campos(''), { permitido })).toThrow(ErroFiltro);
		// os outros campos continuam (menos os de loja virtual, que seguem a integração de loja: aqui, desligada)
		expect(catalogoPublico(m.campos(''), permitido).length).toBe(Object.values(m.campos('')).filter((c) => !c.loja && !c.nextop && !c.xkeyPagamentos && !c.bbpay).length - 1);
	});

	test.each(Object.keys(catalogos))('%s: com a integração numa empresa liberada, a coluna e o filtro aparecem', async (nome) => {
		http.empresasAtivas.mockResolvedValueOnce([{ empresaId: 1 }]);
		filiais.permitidas.mockResolvedValueOnce([1]);
		const m = catalogos[nome];
		const permitido = await m.permitido(req);
		expect(colunasGrid.colunasValidas(m.colunas(''), 'projuris_id', permitido)).toContain('projuris_id');
		expect(compilar({ op: 'E', itens: [{ campo: 'projuris_id', operador: 'preenchido' }] }, m.campos(''), { permitido }).sql).toMatch(/PROJURIS_ID/);
	});

	test('integração só em empresa não liberada ao usuário: escondido', async () => {
		http.empresasAtivas.mockResolvedValueOnce([{ empresaId: 2 }]);
		filiais.permitidas.mockResolvedValueOnce([1]);
		const permitido = await catalogos.cliente.permitido(req);
		expect(permitido('projuris_id', catalogos.cliente.colunas('').projuris_id)).toBe(false);
		expect(permitido('nome', { rotulo: 'Nome' })).toBe(true);
	});

	test('falha ao consultar a integração (base sem a tabela): escondido, sem erro', async () => {
		http.empresasAtivas.mockRejectedValueOnce(Object.assign(new Error("Table 'integracao_projuris' doesn't exist"), { original: { code: 'ER_NO_SUCH_TABLE' } }));
		const permitido = await catalogos.centro_custo.permitido(req);
		expect(permitido('projuris_id', { projuris: true })).toBe(false);
	});
});
