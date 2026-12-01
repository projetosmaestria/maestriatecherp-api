/*
 * Testes da Separação de Faturamento (services/vendas/separacao_faturamento): filtros, unidade da tela x unidade base,
 * situação da separação, plano da separação e as gravações (separar e estornar) com o banco simulado. Leitura e
 * gravação também foram testadas nos bancos reais (gravação só em transação desfeita).
 * Rodar: npx jest test/vendas/separacao_faturamento
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (fn) => fn('TR') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/separacao_faturamento/regras');

describe('filtros', () => {
	test('período padrão = hoje (como o desktop), sem período e situações', () => {
		const f = regras.normalizarFiltros({}, '2026-11-27');
		expect([f.de, f.ate]).toEqual(['2026-11-27', '2026-11-27']);
		expect(f.expedicao).toEqual(['N', 'P', 'I']);
		expect(regras.normalizarFiltros({ sem_periodo: 'S' }, '2026-11-27').de).toBe('');
		expect(regras.normalizarFiltros({ de: '2026-11-01' }, '2026-11-27')).toMatchObject({ de: '2026-11-01', ate: '' });
		expect(regras.normalizarFiltros({ expedicao: 'p,x', separacao: 'N' }, '2026-11-27')).toMatchObject({ expedicao: ['P'], separacao: ['N'] });
		expect(regras.normalizarFiltros({ transacao: '2-15', tipo: 'v' }, '2026-11-27')).toMatchObject({ transacao: { empresa: 2, codigo: 15 }, tipo: 'V' });
	});
	test('transações do filtro: empresa, tipo e transação', () => {
		const todas = [{ empresa: 1, codigo: 10, tipo: 'V' }, { empresa: 1, codigo: 20, tipo: 'T' }, { empresa: 2, codigo: 10, tipo: 'V' }];
		expect(regras.transacoesDoFiltro(todas, regras.normalizarFiltros({ empresa: '1' }, '2026-11-27'))).toHaveLength(2);
		expect(regras.transacoesDoFiltro(todas, regras.normalizarFiltros({ tipo: 'V' }, '2026-11-27')).map((x) => x.empresa)).toEqual([1, 2]);
		expect(regras.transacoesDoFiltro(todas, regras.normalizarFiltros({ transacao: '2-10' }, '2026-11-27'))).toEqual([todas[2]]);
	});
	test('condições: base do desktop, busca por número/pedido e por produto', () => {
		const f = regras.normalizarFiltros({ texto: 'ABC 123', produto: 'parafuso', sem_periodo: 'S' }, '2026-11-27');
		const { where, params } = regras.condicoes(f, [{ empresa: 1, codigo: 10, tipo: 'V' }, { empresa: 2, codigo: 5, tipo: 'T' }]);
		expect(where).toMatch(/n\.CANCELADA = 'N' AND \(n\.FILIAL, n\.TRANSACAO\) IN \(\(1, 10\), \(2, 5\)\)/);
		expect(regras.condicoes(f, []).where).toMatch(/1 = 0/);
		expect(where).toMatch(/pn\.PEDIDO = :n1/);
		expect(where).not.toMatch(/:n0/);
		expect(where).toMatch(/EXISTS \(SELECT 1 FROM \{PRI\}\.mvto_produtos/);
		expect(params).toMatchObject({ t0: '%ABC%', n1: 123, p0: '%parafuso%' });
	});
});

describe('quantidades e situação', () => {
	const linha = (item, quantidade, expedida, separada, fator = 1) => ({ item, quantidade, qtde_expedida: expedida, qtde_separada: separada, fator_qtde: fator });
	test('item na unidade da tela (dividido pelo fator)', () => {
		expect(regras.itemParaTela(linha(1, 24, 6, 12, 12))).toMatchObject({ quantidade: 2, expedida: 0.5, disponivel: 1.5, separada: 1, por_separar: 0.5 });
		expect(regras.itemParaTela(linha(2, 10, 0, 0, 0)).quantidade).toBe(10);
	});
	test('situação N/P/I pelo disponível', () => {
		expect(regras.situacaoSeparacao([linha(1, 10, 0, 0), linha(2, 5, 0, 0)])).toBe('N');
		expect(regras.situacaoSeparacao([linha(1, 10, 0, 10), linha(2, 5, 0, 1)])).toBe('P');
		expect(regras.situacaoSeparacao([linha(1, 10, 4, 6), linha(2, 5, 5, 0), linha(3, 2, 0, 2)])).toBe('I');
		// separada acima do disponível conta só até o disponível
		expect(regras.situacaoSeparacao([linha(1, 10, 8, 5)])).toBe('I');
	});
	test('plano: unidade base, limite ao disponível, item não enviado mantido e itens de outro faturamento', () => {
		const atuais = [linha(1, 24, 0, 0, 12), linha(2, 10, 4, 2), linha(3, 5, 0, 5)];
		const p = regras.planejarSeparacao(atuais, [{ item: 1, separada: '1,5' }, { item: 2, separada: 9 }]);
		expect(p.erros).toEqual([]);
		expect(p.alterados).toEqual([{ item: 1, qtde_separada: 18, antes: 0 }, { item: 2, qtde_separada: 6, antes: 2 }]);
		expect(p.avisos[0]).toMatch(/Item 2: a separação foi limitada ao disponível \(6\)/);
		expect(p.situacao).toBe('P');
		expect(regras.planejarSeparacao(atuais, [{ item: 1, separada: 2 }, { item: 2, separada: 6 }]).situacao).toBe('I');
		expect(regras.planejarSeparacao(atuais, [{ item: 1, separada: 0 }, { item: 2, separada: -3 }, { item: 3, separada: 0 }]).situacao).toBe('N');
		expect(regras.planejarSeparacao(atuais, [{ item: 9, separada: 1 }, { item: 'x', separada: 1 }]).erros).toHaveLength(2);
		expect(regras.numeroFaturamento('1', 123)).toBe('1-000000123');
	});
});

describe('gravação', () => {
	let gravacao;
	let b;
	let estado;
	beforeEach(() => {
		jest.resetModules();
		jest.doMock('../../services/vendas/separacao_faturamento/consulta', () => ({
			lerFaturamento: jest.fn(async () => ({ id: 50, faturamento: '1-000000050', sit_exped: estado.sitExped, sit_separ: 'N', separacao_automatica: estado.auto })),
			lerItens: jest.fn(async () => estado.itens.map((i) => ({ ...i }))),
			lerExpedicoes: jest.fn(async () => estado.expedicoes),
		}));
		// mvto_produtos só pela rotina única de estoque (regra "Estoque" do CLAUDE.md)
		jest.doMock('../../services/estoque/movimento', () => ({
			gravarSeparacaoFaturamento: jest.fn(async ({ itens = [], tudo = false }) => {
				if (tudo) estado.itens.forEach((i) => { i.qtde_separada = i.quantidade; });
				for (const x of itens) estado.itens.find((i) => i.item === x.item).qtde_separada = x.quantidade;
			}),
			zerarExpedicaoFaturamento: jest.fn(async () => { estado.itens.forEach((i) => { i.qtde_expedida = 0; }); }),
		}));
		b = require('../../services/financeiro/baixa/banco');
		estado = {
			sitExped: 'N', auto: false, sql: [],
			itens: [{ item: 1, quantidade: 10, qtde_expedida: 0, qtde_separada: 0, fator_qtde: 1 }, { item: 2, quantidade: 4, qtde_expedida: 0, qtde_separada: 0, fator_qtde: 1 }],
			expedicoes: [{ codigo: 7, situacao: 'A' }, { codigo: 8, situacao: 'E' }],
		};
		jest.spyOn(b, 'executar').mockImplementation(async (sql, p) => { estado.sql.push({ sql, p }); return 1; });
		jest.spyOn(b, 'emTransacao').mockImplementation((tr, fn) => fn('TR'));
		gravacao = require('../../services/vendas/separacao_faturamento/gravacao');
	});

	test('separar: grava os itens e a situação', async () => {
		const r = await gravacao.separar(50, [{ item: 1, separada: 10 }, { item: 2, separada: 1 }], {});
		expect(r.situacao).toBe('P');
		const estoque = require('../../services/estoque/movimento');
		expect(estoque.gravarSeparacaoFaturamento).toHaveBeenCalledWith({ faturamento: 50, itens: [{ item: 1, quantidade: 10 }, { item: 2, quantidade: 1 }] }, { transaction: 'TR' });
		expect(estado.sql.some((x) => /mvto_produtos/.test(x.sql))).toBe(false);
		expect(estado.sql.some((x) => /SET SIT_SEPAR = :s/.test(x.sql) && x.p.s === 'P')).toBe(true);
		expect(r.expedicoes_removidas).toEqual([]);
	});

	test('separar tudo zerado: sai só das expedições que aguardam entrega', async () => {
		estado.itens[0].qtde_separada = 3;
		const r = await gravacao.separar(50, [{ item: 1, separada: 0 }], {});
		expect(r.situacao).toBe('N');
		expect(r.expedicoes_removidas).toEqual([7]);
		expect(estado.sql.some((x) => /DELETE FROM principal\.fatur_exped WHERE FATUR = :id AND EXPED IN \(:ex\)/.test(x.sql) && x.p.ex.join() === '7')).toBe(true);
	});

	test('expedido integralmente não separa; item inválido recusado', async () => {
		estado.sitExped = 'I';
		await expect(gravacao.separar(50, [], {})).rejects.toMatchObject({ status: 409 });
		estado.sitExped = 'P';
		await expect(gravacao.separar(50, [{ item: 99, separada: 1 }], {})).rejects.toMatchObject({ status: 422 });
	});

	test('estornar: só expedido; tira de todas as expedições, zera o expedido e recalcula a separação', async () => {
		await expect(gravacao.estornar(50, {})).rejects.toMatchObject({ status: 409 });
		estado.sitExped = 'I';
		estado.itens = [{ item: 1, quantidade: 10, qtde_expedida: 10, qtde_separada: 0, fator_qtde: 1 }, { item: 2, quantidade: 4, qtde_expedida: 0, qtde_separada: 4, fator_qtde: 1 }];
		const r = await gravacao.estornar(50, {});
		const sqls = estado.sql.map((x) => x.sql);
		expect(sqls).toEqual(expect.arrayContaining([
			expect.stringMatching(/DELETE FROM principal\.fatur_exped WHERE FATUR = :id$/),
			expect.stringMatching(/DELETE FROM principal\.prod_fatur_exped/),
		]));
		const estoque = require('../../services/estoque/movimento');
		expect(estoque.zerarExpedicaoFaturamento).toHaveBeenCalledWith({ faturamento: 50 }, { transaction: 'TR' });
		expect(estoque.gravarSeparacaoFaturamento).not.toHaveBeenCalled();
		expect(sqls.some((s) => /mvto_produtos/.test(s))).toBe(false);
		// sem separação automática: a situação vem das quantidades (o item 2 continua separado)
		expect(r.situacao).toBe('P');
		expect(estado.sql.some((x) => /SET SIT_EXPED = 'N', SIT_SEPAR = :s/.test(x.sql) && x.p.s === 'P')).toBe(true);
		expect(r.expedicoes.map((e) => e.codigo)).toEqual([7, 8]);
	});

	test('estornar com separação automática: tudo separado', async () => {
		estado.sitExped = 'P';
		estado.auto = true;
		const r = await gravacao.estornar(50, {});
		expect(r.situacao).toBe('I');
		expect(require('../../services/estoque/movimento').gravarSeparacaoFaturamento).toHaveBeenCalledWith({ faturamento: 50, tudo: true }, { transaction: 'TR' });
	});
});

describe('rotina única de estoque: separação do faturamento (mvto_produtos)', () => {
	let estoque;
	let sqls;
	const transacao = () => ({ sequelize: { query: jest.fn(async (sql, op) => { sqls.push({ sql, p: op.replacements, tr: op.transaction }); return [[], 0]; }) } });
	beforeEach(() => {
		jest.resetModules();
		jest.dontMock('../../services/estoque/movimento');
		sqls = [];
		estoque = require('../../services/estoque/movimento');
	});

	test('separada por item e tudo separado: linhas F e ORIGEM do faturamento, sem mexer no saldo', async () => {
		const tr = transacao();
		await estoque.gravarSeparacaoFaturamento({ faturamento: '50', itens: [{ item: 1, quantidade: 10 }, { item: '2', quantidade: '1.5' }] }, { transaction: tr });
		expect(sqls.map((x) => x.p)).toEqual([{ q: 10, id: 50, item: 1 }, { q: 1.5, id: 50, item: 2 }]);
		expect(sqls.every((x) => /^UPDATE x_principal\.mvto_produtos SET QTDE_SEPARADA = :q WHERE TIPO IN \('F', 'ORIGEM'\) AND CHAVE_MVTO = :id AND ITEM = :item$/.test(x.sql) && x.tr === tr)).toBe(true);
		sqls.length = 0;
		await estoque.gravarSeparacaoFaturamento({ faturamento: 50, tudo: true }, { transaction: tr });
		expect(sqls).toHaveLength(1);
		expect(sqls[0].sql).toMatch(/SET QTDE_SEPARADA = QUANTIDADE WHERE TIPO IN \('F', 'ORIGEM'\) AND CHAVE_MVTO = :id$/);
		expect(sqls.some((x) => /prod_setor|ESTOQUE/.test(x.sql))).toBe(false);
	});

	test('zera o expedido; sem faturamento: 422; sem transação: recusa', async () => {
		await estoque.zerarExpedicaoFaturamento({ faturamento: 50 }, { transaction: transacao() });
		expect(sqls[0]).toMatchObject({ p: { id: 50 } });
		expect(sqls[0].sql).toMatch(/UPDATE x_principal\.mvto_produtos SET QTDE_EXPEDIDA = 0 WHERE TIPO IN \('F', 'ORIGEM'\) AND CHAVE_MVTO = :id$/);
		await expect(estoque.zerarExpedicaoFaturamento({ faturamento: 0 }, { transaction: transacao() })).rejects.toMatchObject({ status: 422 });
		await expect(estoque.gravarSeparacaoFaturamento({ faturamento: null, itens: [] }, { transaction: transacao() })).rejects.toMatchObject({ status: 422 });
		await expect(estoque.gravarSeparacaoFaturamento({ faturamento: 50, itens: [] }, {})).rejects.toThrow(/exige uma transação/);
	});
});

describe('rotas de gravação (separar e estornar)', () => {
	let controller;
	let gravacao;
	let auditoria;
	let pode;
	const resposta = () => {
		const res = { statusCode: 200, corpo: null };
		res.status = (c) => { res.statusCode = c; return res; };
		res.json = (j) => { res.corpo = j; return res; };
		return res;
	};
	const pedir = async (fn, req = {}) => {
		const res = resposta();
		await fn({ userId: 9, params: { id: '50' }, body: { itens: [{ item: 1, separada: 2 }] }, query: {}, headers: {}, ...req }, res);
		return res;
	};
	const fat = { id: 50, faturamento: '1-000000050', sit_separ: 'N', sit_exped: 'I', sit_exped_nome: 'Expedido integralmente', sit_separ_nome: 'Não separado' };

	beforeEach(() => {
		jest.resetModules();
		pode = true;
		jest.doMock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => pode) }));
		jest.doMock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
		jest.doMock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, campo) => `${campo} IN (1)`) }));
		jest.doMock('../../services/vendas/separacao_faturamento/gravacao', () => ({
			separar: jest.fn(async () => ({ faturamento: fat, situacao: 'P', alterados: [{ item: 1, qtde_separada: 2, antes: 0 }], avisos: [], expedicoes_removidas: [] })),
			estornar: jest.fn(async () => ({ faturamento: fat, situacao: 'N', expedicoes: [{ codigo: 7, situacao_nome: 'Entregue' }] })),
		}));
		jest.doMock('../../services/vendas/separacao_faturamento/consulta', () => ({ detalhe: jest.fn(async () => ({ id: 50 })) }));
		controller = require('../../controllers/vendas/separacao_faturamento');
		gravacao = require('../../services/vendas/separacao_faturamento/gravacao');
		auditoria = require('../../utils/auditoria');
	});

	test('sem a permissão 370.01: 403 com o caminho, sem gravar nem registrar', async () => {
		pode = false;
		for (const fn of [controller.separar, controller.estornar]) {
			const res = await pedir(fn);
			expect(res.statusCode).toBe(403);
			expect(res.corpo.message).toMatch(/370 - Separação de faturamentos/);
		}
		expect(gravacao.separar).not.toHaveBeenCalled();
		expect(gravacao.estornar).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('422 e 409 da gravação chegam à tela, sem auditoria', async () => {
		const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
		gravacao.separar.mockRejectedValueOnce(new ErroBaixa(422, 'Item 99 não pertence ao faturamento.'));
		let res = await pedir(controller.separar);
		expect([res.statusCode, res.corpo.message]).toEqual([422, 'Item 99 não pertence ao faturamento.']);
		gravacao.estornar.mockRejectedValueOnce(new ErroBaixa(409, 'Só o faturamento expedido (parcial ou integralmente) tem a situação de expedição estornada.'));
		res = await pedir(controller.estornar);
		expect(res.statusCode).toBe(409);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('só nas empresas liberadas ao usuário: a gravação recebe a condição das filiais (faturamento de outra filial: 404)', async () => {
		await pedir(controller.separar);
		expect(gravacao.separar).toHaveBeenCalledWith('50', [{ item: 1, separada: 2 }], { filiais: 'n.FILIAL IN (1)', filiaisEmpresa: 'e.FILIAL IN (1)' });
		const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
		gravacao.estornar.mockRejectedValueOnce(new ErroBaixa(404, 'Faturamento não encontrado.'));
		expect((await pedir(controller.estornar)).statusCode).toBe(404);
	});

	test('auditoria: separação e estorno registrados em cad_nf', async () => {
		let res = await pedir(controller.separar);
		expect(res.statusCode).toBe(200);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'cad_nf', registroId: 50, acao: 'A', antes: expect.objectContaining({ item_1: '0' }), depois: expect.objectContaining({ item_1: '2' }),
		}));
		res = await pedir(controller.estornar);
		expect(res.statusCode).toBe(200);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'cad_nf', registroId: 50, depois: expect.objectContaining({ expedicoes: '' }),
		}));
	});
});
