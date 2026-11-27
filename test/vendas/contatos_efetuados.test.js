/*
 * Testes do Relatório Contatos Efetuados (services/vendas/gestao_vendas/contatos_efetuados*.js e as rotas
 * /gestao_vendas/contatos_efetuados): filtros e a trava do vendedor (482.09), condições, agrupamento, vendas líquidas
 * com divisor, casas e devoluções, totais por grupo e o relatório com os vendedores que venderam sem contato.
 * A leitura também foi testada nos bancos reais (só SELECT).
 * Rodar: npx jest test/vendas/contatos_efetuados
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (fn) => fn('TR') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const r = require('../../services/vendas/gestao_vendas/contatos_efetuados_regras');

const HOJE = new Date(2026, 10, 15);
const P = { casas_decimais: 2, divisor: 1, exibir_apelido: false, descontar_devolucoes: false, com_transacoes: false };

describe('regras: filtros', () => {
	test('padrão é o mês atual, sem agrupar, todos os canais', () => {
		const f = r.normalizarFiltros({}, { usuario: 7, pode: { outros_vendedores: true } }, HOJE);
		expect(f).toEqual({ de: '2026-11-01', ate: '2026-11-30', empresa: 0, vendedor: 0, cliente: 0, canal: '', agrupar: 'nenhum' });
	});
	test('sem a 482.09 o vendedor é sempre o usuário; com ela, o escolhido (0 = todos)', () => {
		expect(r.normalizarFiltros({ vendedor: '33' }, { usuario: 7, pode: {} }, HOJE).vendedor).toBe(7);
		expect(r.normalizarFiltros({ vendedor: '0' }, { usuario: 7, pode: {} }, HOJE).vendedor).toBe(7);
		expect(r.normalizarFiltros({ vendedor: '33' }, { usuario: 7, pode: { outros_vendedores: true } }, HOJE).vendedor).toBe(33);
	});
	test('canal e agrupar aceitam só os valores conhecidos', () => {
		const f = r.normalizarFiltros({ canal: 'whatsapp', agrupar: 'cliente' }, { usuario: 1 }, HOJE);
		expect([f.canal, f.agrupar]).toEqual(['WHATSAPP', 'cliente']);
		const g = r.normalizarFiltros({ canal: 'PEDIDO IMPRESSO', agrupar: 'x' }, { usuario: 1 }, HOJE);
		expect([g.canal, g.agrupar]).toEqual(['', 'nenhum']);
	});
	test('período: obrigatório, em ordem e de até 366 dias', () => {
		expect(() => r.normalizarFiltros({ de: '', ate: '2026-11-30' }, {}, HOJE)).toThrow('Informe a data inicial e a final.');
		expect(() => r.normalizarFiltros({ de: '2026-11-30', ate: '2026-11-01' }, {}, HOJE)).toThrow('depois da data final');
		expect(() => r.normalizarFiltros({ de: '2025-01-01', ate: '2026-11-30' }, {}, HOJE)).toThrow('até 366 dias');
		expect(r.normalizarFiltros({ de: '2025-12-01', ate: '2026-11-30' }, {}, HOJE).de).toBe('2025-12-01');
	});
});

describe('regras: consulta, grupos e valores', () => {
	test('condições: só os canais de contato, sem "venda/faturamento" (contato sem mensagem entra), vendedor e cliente', () => {
		const todos = r.condicoesContatos({ de: '2026-11-01', ate: '2026-11-30', vendedor: 0, cliente: 0, canal: '' });
		expect(todos.params.canais).toEqual(['TELEFONE', 'WHATSAPP', 'SKYPE', 'EMAIL', 'OUTRO']);
		expect(todos.sql).toContain("a.MENSAGEM IS NULL OR LOWER(TRIM(a.MENSAGEM)) <> 'venda/faturamento'");
		expect(todos.sql).not.toContain('LIG_ID_USUARIO');
		const um = r.condicoesContatos({ de: '2026-11-01', ate: '2026-11-30', vendedor: 33, cliente: 50, canal: 'EMAIL' });
		expect(um.params).toMatchObject({ canais: ['EMAIL'], vendedor: 33, cliente: 50 });
		expect(um.sql).toContain('a.LIG_ID_USUARIO = :vendedor');
		expect(um.sql).toContain('a.LIG_ID_CLIENTE = :cliente');
	});
	test('agrupamento: chave e ordem do desktop (vendedor e cliente pelo nome)', () => {
		expect(r.agrupamento('nenhum').ordem).toBe('a.ID_AUDITORIA');
		expect(r.agrupamento('data').chave).toContain('DATA_REGISTRO');
		expect(r.agrupamento('vendedor').ordem).toMatch(/^b\.NOME/);
		expect(r.agrupamento('cliente').ordem).toMatch(/^c\.NOME/);
	});
	test('rótulos dos grupos e o nome do vendedor pelo parâmetro do apelido', () => {
		expect(r.rotuloGrupo('data', { chave: '2026-11-03' })).toBe('Data do contato: 03/11/2026');
		expect(r.rotuloGrupo('vendedor', { chave: '33', vendedor_nome: 'ANA' })).toBe('Vendedor: 33 - ANA');
		expect(r.rotuloGrupo('cliente', { chave: '50', cliente_nome: 'JOSE' })).toBe('Cliente: 50 - JOSE');
		expect(r.nomeVendedor('ANA PAULA', 'ANINHA', true)).toBe('ANINHA');
		expect(r.nomeVendedor('ANA PAULA', '', true)).toBe('ANA PAULA');
		expect(r.nomeVendedor('ANA PAULA', 'ANINHA', false)).toBe('ANA PAULA');
	});
	test('vendas líquidas: descontos, devoluções só com o parâmetro, divisor e truncamento', () => {
		const v = { bruto: 12345.678, desconto: 100, devolucao: 1000 };
		expect(r.vendaLiquida(v, P)).toBe(12245.67);
		expect(r.vendaLiquida(v, { ...P, descontar_devolucoes: true })).toBe(11245.67);
		expect(r.vendaLiquida(v, { ...P, divisor: 1000, casas_decimais: 1 })).toBe(12.2);
		expect(r.vendaLiquida(v, { ...P, divisor: 1000, casas_decimais: 0 })).toBe(12);
		expect(r.truncar(0.29, 2)).toBe(0.29);
		expect(r.truncar(1.005, 2)).toBe(1);
	});
	test('descrição dos filtros com os nomes', () => {
		const f = { de: '2026-11-01', ate: '2026-11-30', empresa: 2, vendedor: 33, cliente: 50, canal: 'WHATSAPP', agrupar: 'data' };
		expect(r.descricaoFiltros(f, { empresa: 'LOJA 2', vendedor: 'ANA', cliente: 'JOSE' }))
			.toBe('Período: 01/11/2026 a 30/11/2026 · Empresa: LOJA 2 · Vendedor: 33 - ANA · Cliente: 50 - JOSE · Canal: WhatsApp · Agrupado por data');
		expect(r.descricaoFiltros({ ...f, empresa: 0, vendedor: 0, cliente: 0, canal: '', agrupar: 'nenhum' }))
			.toBe('Período: 01/11/2026 a 30/11/2026 · Empresa: todas · Vendedor: todos · Canal: todos');
	});
});

describe('consultas (banco simulado)', () => {
	let b;
	let ranque;
	let servico;
	let sqls;
	const contato = (id, vendedor, cliente, data, extra = {}) => ({
		id, data, hora: '10:00:00', canal: 'WHATSAPP', efetivado: 'S', mensagem: `MSG ${id}`, cliente, cliente_nome: `CLIENTE ${cliente}`,
		vendedor, vendedor_nome_completo: `VENDEDOR ${vendedor}`, vendedor_apelido: `V${vendedor}`, clientes: 1, ...extra,
	});
	let parametros;
	beforeEach(() => {
		jest.resetModules();
		b = require('../../services/financeiro/baixa/banco');
		ranque = require('../../services/vendas/ranqueamento_vendas/consulta');
		servico = require('../../services/vendas/gestao_vendas/contatos_efetuados');
		sqls = [];
		parametros = { ...P };
		jest.spyOn(ranque, 'lerParametros').mockImplementation(async () => parametros);
		jest.spyOn(ranque, 'lerUsuario').mockImplementation(async (c) => ({ codigo: c, nome: 'ANA PAULA', apelido: 'ANINHA' }));
		jest.spyOn(b, 'consultar').mockImplementation(async (sql, p) => {
			sqls.push({ sql, p });
			if (/SUM\(MP\.TOTAL\) AS bruto/.test(sql)) {
				if (/AS chave/.test(sql) && /CN\.VEND1 AS chave/.test(sql)) return [{ chave: 33, bruto: 1000, desconto: 0, notas: 2 }, { chave: 44, bruto: 500, desconto: 0, notas: 1 }];
				if (/DATE_FORMAT\(CN\.DATA_SAIDA_ENTRADA/.test(sql)) return [{ chave: '2026-11-03', bruto: 300, desconto: 10, notas: 1 }];
				return [{ chave: '', bruto: 1500, desconto: 10, notas: 3 }];
			}
			if (/AS devolucao/.test(sql)) return [{ chave: '', devolucao: 90 }];
			if (/COUNT\(\*\) AS contatos/.test(sql)) {
				if (/a\.LIG_ID_USUARIO AS chave/.test(sql)) return [{ chave: 33, contatos: 2, nome: 'VENDEDOR 33', apelido: 'V33' }];
				if (/DATE_FORMAT\(a\.DATA_REGISTRO/.test(sql)) return [{ chave: '2026-11-03', contatos: 2 }];
				return [{ chave: '', contatos: 2 }];
			}
			if (/cad_vend WHERE CODIGO IN/.test(sql)) return [{ chave: 44, nome: 'VENDEDOR 44', apelido: '' }];
			if (/AS grupo FROM/.test(sql)) {
				const g = /a\.LIG_ID_USUARIO AS grupo/.test(sql) ? 33 : /DATE_FORMAT\(a\.DATA_REGISTRO/.test(sql) ? '2026-11-03' : '';
				return [contato(10, 33, 50, '2026-11-03', { grupo: g }), contato(11, 33, 51, '2026-11-03', { grupo: g, clientes: 3, efetivado: 'N' })];
			}
			if (/FROM principal\.empresas e/.test(sql)) return [{ codigo: 1, nome: 'MATRIZ' }];
			return [{}];
		});
	});
	afterEach(() => jest.restoreAllMocks());
	const ctx = { usuario: 33, pode: { outros_vendedores: true }, filiais: ' AND CN.FILIAL IN (1)', filiaisEmpresa: '' };

	test('opções: empresas, canais, período, usuário (com apelido pelo parâmetro) e a permissão', async () => {
		parametros = { ...P, exibir_apelido: true };
		const o = await servico.opcoes({ ...ctx, pode: {} });
		expect(o.empresas).toEqual([{ codigo: 1, texto: '001 / MATRIZ' }]);
		expect(Object.keys(o.canais)).toHaveLength(5);
		expect(o.usuario).toEqual({ codigo: 33, nome: 'ANINHA' });
		expect(o.pode.outros_vendedores).toBe(false);
	});

	test('lista sem agrupar: linhas, contatos distintos (CRC32 da mensagem), totais e as empresas liberadas nas vendas', async () => {
		const l = await servico.listar({ de: '2026-11-01', ate: '2026-11-30' }, ctx);
		expect(l.total).toBe(2);
		expect(l.totais).toEqual({ contatos: 2, vendas: 1490, notas: 3 });
		expect(l.grupos).toEqual({});
		expect(l.data[1]).toMatchObject({ id: 11, canal_nome: 'WhatsApp', efetivado: false, clientes: 3, vendedor_nome: 'VENDEDOR 33', grupo: '' });
		const distintos = sqls.find((s) => /AS grupo FROM/.test(s.sql)).sql;
		expect(distintos).toContain("CRC32(IFNULL(a.MENSAGEM, ''))");
		expect(sqls.find((s) => /AS bruto/.test(s.sql)).sql).toContain('AND CN.FILIAL IN (1)');
		expect(sqls.some((s) => /AS devolucao/.test(s.sql))).toBe(false);
	});

	test('devoluções descontadas só com o parâmetro, com os mesmos filtros das vendas', async () => {
		parametros = { ...P, descontar_devolucoes: true, com_transacoes: true };
		const l = await servico.listar({ de: '2026-11-01', ate: '2026-11-30', cliente: '50' }, ctx);
		expect(l.totais.vendas).toBe(1400);
		const dev = sqls.find((s) => /AS devolucao/.test(s.sql));
		expect(dev.sql).toContain("T.TIPO = 'D'");
		expect(dev.sql).toContain('CN.CODIGO_CLI_FOR = :cliente');
		expect(sqls.find((s) => /AS bruto/.test(s.sql)).sql).toContain('parametros_ranquevendas_transacao');
	});

	test('agrupado por data: grupo da página com contatos, vendas e notas do dia', async () => {
		const l = await servico.listar({ de: '2026-11-01', ate: '2026-11-30', agrupar: 'data' }, ctx);
		expect(l.grupos['2026-11-03']).toMatchObject({ rotulo: 'Data do contato: 03/11/2026', contatos: 2, vendas: 290, notas: 1 });
	});

	test('relatório por vendedor: também quem vendeu sem contato, no fim; total geral do período', async () => {
		const rel = await servico.relatorio({ de: '2026-11-01', ate: '2026-11-30', agrupar: 'vendedor', formato: 'pdf' }, ctx);
		expect(rel.grupos.map((g) => [g.rotulo, g.contatos, g.vendas])).toEqual([['Vendedor: 33 - VENDEDOR 33', 2, 1000], ['Vendedor: 44 - VENDEDOR 44', 0, 500]]);
		expect(rel.geral).toEqual({ contatos: 2, vendas: 1490, notas: 3 });
		expect(rel.limitado).toBe(false);
		expect(rel.descricao).toContain('Agrupado por vendedor');
		expect(sqls.find((s) => /AS grupo FROM/.test(s.sql)).p.maximo).toBe(5000);
	});

	test('relatório por cliente: sem vendas por grupo', async () => {
		const rel = await servico.relatorio({ de: '2026-11-01', ate: '2026-11-30', agrupar: 'cliente' }, ctx);
		expect(rel.grupos.every((g) => g.vendas === null)).toBe(true);
	});
});

describe('rotas (permissões 482.05 e 482.09)', () => {
	let controller;
	let gv;
	let permitidas;
	const pedir = async (fn, query = {}) => {
		const res = { statusCode: 200, corpo: null };
		res.status = (c) => { res.statusCode = c; return res; };
		res.json = (j) => { res.corpo = j; return res; };
		await fn({ userId: 9, params: {}, body: {}, query, headers: {} }, res);
		return res;
	};
	beforeEach(() => {
		jest.resetModules();
		permitidas = new Set(['482.05']);
		jest.doMock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (p) => permitidas.has(p)) }));
		jest.doMock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
		jest.doMock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), condicao: jest.fn(async (req, campo) => ` AND ${campo} IN (1)`) }));
		jest.doMock('../../services/vendas/gestao_vendas', () => ({
			tabelas: jest.requireActual('../../services/vendas/gestao_vendas/tabelas'),
			contatos: { opcoes: jest.fn(async () => ({})), listar: jest.fn(async () => ({ total: 0 })), relatorio: jest.fn(async () => ({ linhas: [] })) },
		}));
		controller = require('../../controllers/vendas/gestao_vendas');
		gv = require('../../services/vendas/gestao_vendas');
	});

	test('sem a 482.05: 403 com o caminho, sem consultar', async () => {
		permitidas = new Set();
		const res = await pedir(controller.contatos.index);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('482 - GESTAO VENDAS: Contatos efetuados');
		expect(res.corpo.permissao).toBe('482.05');
		expect(gv.contatos.listar).not.toHaveBeenCalled();
	});

	test('o serviço recebe o usuário, a 482.09 e as empresas liberadas', async () => {
		await pedir(controller.contatos.index, { vendedor: '44' });
		expect(gv.contatos.listar).toHaveBeenCalledWith({ vendedor: '44' }, expect.objectContaining({ usuario: 9, pode: { acessar: true, outros_vendedores: false }, filiais: ' AND CN.FILIAL IN (1)' }));
		permitidas.add('482.09');
		await pedir(controller.contatos.relatorio);
		expect(gv.contatos.relatorio.mock.calls[0][1].pode.outros_vendedores).toBe(true);
	});
});
