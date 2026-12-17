/*
 * Testes do Relatório Gerenciador de Faturamento (services/vendas/relatorio_faturamentos e as rotas
 * /relatorio_faturamentos): filtros, condições do SQL, ordem e grupos, "outros" e totais, a consulta montada com a
 * visibilidade das notas e as permissões. A leitura também foi testada nos bancos reais (só SELECT).
 * Rodar: npx jest test/vendas/relatorio_faturamentos
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (fn) => fn('TR') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const r = require('../../services/vendas/relatorio_faturamentos/regras');

const PERIODO = { de: '2026-10-01', ate: '2026-10-31' };
const BANCOS = { pri: 'pri', pub: 'pub', fin: 'fin' };
const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };

describe('filtros', () => {
	test('padrões do desktop: emissão, ordem por saída/entrada, sem grupo, nome do vendedor e CPF/CNPJ', () => {
		const f = r.normalizarFiltros(PERIODO);
		expect(f).toMatchObject({
			empresa: 0, data: 'emissao', ent_sai: '', tipo: '', situacao: '', transacoes: [], series: [], cli_for: 'C', clifor: 0, sem_compartilhadas: false,
			divergencia: false, status_produtos: null, ordem: 'saida', agrupar: '', nome_clifor: '', nome_vendedor: 'nome', contato: 'documento', detalhes: [], codigo_produto: 'codigo', custos: false,
		});
	});
	test('período obrigatório, em ordem e de até 1.100 dias; número e atividade coerentes', () => {
		expect(falha(() => r.normalizarFiltros({})).message).toContain('Informe o período');
		expect(falha(() => r.normalizarFiltros({ de: '2026-10-31', ate: '2026-10-01' })).message).toContain('depois da data final');
		expect(falha(() => r.normalizarFiltros({ de: '2023-01-01', ate: '2026-10-31' })).message).toContain('1100 dias');
		expect(falha(() => r.normalizarFiltros({ ...PERIODO, numero_de: 9, numero_ate: 2 })).status).toBe(422);
		expect(falha(() => r.normalizarFiltros({ ...PERIODO, atividade: 3 })).message).toContain('projeto');
		expect(falha(() => r.normalizarFiltros({ ...PERIODO, subgrupo: 3 })).message).toContain('grupo');
	});
	test('listas: transações "filial/código", séries, situações dos itens (com "Z") e detalhes conhecidos', () => {
		const f = r.normalizarFiltros({ ...PERIODO, transacoes: '01/005,2/7,x,2/7', series: '3,abc,3,4', filtrar_status: 'S', status_produtos: 'A,X,D', detalhes: 'produtos,parcelas,nada' });
		expect(f.transacoes).toEqual(['1/5', '2/7']);
		expect(f.series).toEqual([3, 4]);
		expect(f.status_produtos).toEqual(['Z', 'A', 'D']);
		expect(f.detalhes).toEqual(['produtos', 'parcelas']);
		// sem "filtrar_status" os itens não são filtrados (no desktop, só com "Exibir produtos")
		expect(r.normalizarFiltros({ ...PERIODO, status_produtos: 'A' }).status_produtos).toBeNull();
	});
});

describe('condições', () => {
	const sql = (q) => r.condicoes(r.normalizarFiltros({ ...PERIODO, ...q }), BANCOS);
	test('período pela data escolhida, empresa, números, entrada/saída, tipo da transação', () => {
		const c = sql({ data: 'saida', empresa: 2, numero_de: 10, numero_ate: 20, ent_sai: 'S', tipo: 'V' });
		expect(c.sql).toContain('CN.DATA_SAIDA_ENTRADA >= :de AND CN.DATA_SAIDA_ENTRADA <= :ate');
		expect(c.params).toMatchObject({ de: '2026-10-01', ate: '2026-10-31', empresa: 2, numero_de: 10, numero_ate: 20, ent_sai: 'S', tipo: 'V' });
		expect(c.sql).toContain('T.TIPO = :tipo');
	});
	test('situações do desktop: cancelada pela coluna CANCELADA, normal = nem cancelada, nem denegada, nem rejeitada', () => {
		expect(sql({ situacao: 'C' }).sql).toContain("CN.CANCELADA = 'S'");
		expect(sql({ situacao: 'normal' }).sql).toContain("IFNULL(CN.CANCELADA, 'N') <> 'S' AND IFNULL(CN.SITUACAO_NFE, '') NOT IN ('D', 'R')");
		expect(sql({ situacao: 'A' }).params.situacao).toBe('A');
	});
	test('transações, séries, plano, centro de custo, vendedor, cliente/fornecedor e vendas compartilhadas', () => {
		const c = sql({ transacoes: '1/5', series: '3', plano: 8, centro_custo: 4, vendedor: 77, cli_for: 'F', clifor: 12, sem_compartilhadas: 'S' });
		expect(c.sql).toContain("CONCAT(CN.FILIAL, '/', CN.TRANSACAO) IN (:transacoes)");
		expect(c.sql).toContain('CN.CENTRO_CUSTO = :plano');
		expect(c.sql).toContain('CN.DEPART = :centro_custo');
		expect(c.sql).toContain('EXISTS (SELECT 1 FROM pri.vend_nf vv WHERE vv.COD_NF = CN.CODIGO AND vv.VENDEDOR = :vendedor)');
		expect(c.sql).toContain('NOT EXISTS (SELECT 1 FROM pri.vend_nf vc WHERE vc.COD_NF = CN.CODIGO AND vc.SEQ = 2)');
		expect(c.params).toMatchObject({ transacoes: ['1/5'], series: [3], plano: 8, centro_custo: 4, vendedor: 77, cli_for: 'F', clifor: 12 });
	});
	test('projeto e atividade nas parcelas (a receber do cliente, a pagar do fornecedor)', () => {
		const c = sql({ projeto: 5, atividade: 2 });
		expect(c.sql).toContain('fin.ct_receb x WHERE x.CHAVE_MVTO = CN.CODIGO AND x.ID_PROJETO = :projeto AND x.ID_ATIVIDADE = :atividade');
		expect(c.sql).toContain('fin.ct_pagar x');
		expect(c.params).toMatchObject({ projeto: 5, atividade: 2 });
	});
	test('situação dos itens, grupo/subgrupo/marca e divergência das parcelas (sem parcela com financeiro ou soma diferente)', () => {
		const c = sql({ filtrar_status: 'S', status_produtos: 'A', grupo: 3, subgrupo: 4, marca: 9, divergencia: 'S' });
		expect(c.sql).toContain("MP.TIPO = 'F' AND MP.STATUS IN (:status_produtos)");
		expect(c.sql).toContain('AND CP.GRUPO = :grupo AND CP.SUBGRUPO = :subgrupo AND CP.MARCA = :marca');
		expect(c.sql).toContain("IS NULL AND T.GERA_FINANCEIRO = 'S' OR ROUND(CN.TOTAL_NF, 2) <> ROUND(");
		expect(c.sql).toContain("IF(T.ENT_SAI = 'E',");
		expect(c.params.status_produtos).toEqual(['Z', 'A']);
	});
});

describe('nomes, ordem e grupos', () => {
	test('nome do cliente/fornecedor pelo parâmetro (R, F, RF, FR) e do vendedor', () => {
		expect(r.nomeCliFor('R')).toMatch(/^COALESCE\(NULLIF\(TRIM\(IF\(CN.CLI_FOR = 'C', C.NOME, F.RAZAO_SOCIAL\)\)/);
		expect(r.nomeCliFor('F')).toMatch(/^COALESCE\(NULLIF\(TRIM\(IF\(CN.CLI_FOR = 'C', C.APELIDO, F.NOME_FANTASIA\)\)/);
		expect(r.nomeCliFor('RF')).toContain("CONCAT_WS(' / '");
		expect(r.nomeVendedor('apelido')).toContain('CV.APELIDO');
	});
	test('ordem: o grupo primeiro e depois a escolhida, com a data do filtro de desempate', () => {
		expect(r.ordemSql(r.normalizarFiltros({ ...PERIODO }))).toBe('x.saida, x.serie_nome, x.numero, x.id');
		expect(r.ordemSql(r.normalizarFiltros({ ...PERIODO, ordem: 'cliente', data: 'saida' }))).toBe('x.clifor_nome, x.saida, x.serie_nome, x.numero, x.id');
		expect(r.ordemSql(r.normalizarFiltros({ ...PERIODO, ordem: 'numero', agrupar: 'vendedor' }))).toBe('x.vendedor_nome, x.vendedor, x.serie_nome, x.numero, x.emissao, x.id');
		// projeto, plano e CFOP agrupam (no desktop só cliente e vendedor separavam os grupos)
		expect(r.expressaoGrupo('projeto')).toEqual({ chave: 'x.projeto', nome: 'PP.DESCRICAO' });
		expect(r.expressaoGrupo('plano')).toEqual({ chave: 'x.plano', nome: 'x.plano_nome' });
		expect(r.expressaoGrupo('')).toBeNull();
	});
});

describe('valores e totais', () => {
	const nota = (o) => ({ total_produtos_nota: 0, servicos: 0, frete: 0, desc_prod: 0, desc_serv: 0, total: 0, produtos: 0, icms: 0, ...o });
	test('"outros" = total - (produtos + serviços + frete - descontos), como o desktop', () => {
		expect(r.outros(nota({ total_produtos_nota: 100, servicos: 50, frete: 10, desc_prod: 5, desc_serv: 0, total: 170 }))).toBe(15);
	});
	test('totais gerais, de entradas e saídas e por grupo na ordem das linhas', () => {
		const linhas = [
			nota({ ent_sai: 'S', total: 100, produtos: 100, grupo_chave: '7', grupo_nome: 'Ana' }),
			nota({ ent_sai: 'S', total: 50.1, produtos: 50.1, grupo_chave: '7', grupo_nome: 'Ana' }),
			nota({ ent_sai: 'E', total: 30, produtos: 30, grupo_chave: '', grupo_nome: '' }),
		];
		const t = r.totalizar(linhas, 'vendedor');
		expect(t.geral).toMatchObject({ quantidade: 3, total: 180.1, produtos: 180.1, entradas: 30, saidas: 150.1 });
		expect(t.grupos.map((g) => [g.chave, g.nome, g.quantidade, g.total])).toEqual([['7', 'Ana', 2, 150.1], ['', '', 1, 30]]);
		expect(r.totalizar(linhas, '').grupos).toEqual([]);
	});
	test('descrição dos filtros para o cabeçalho', () => {
		const f = r.normalizarFiltros({ ...PERIODO, empresa: 1, situacao: 'A', vendedor: 3, cli_for: 'F', clifor: 9, divergencia: 'S', agrupar: 'cfop' });
		expect(r.descricaoFiltros(f, { empresa: '001 - Matriz', vendedor: '3 - Ana', clifor: '9 - Fornecedor X' }))
			.toBe('Data de emissão: 01/10/2026 a 31/10/2026 · Empresa: 001 - Matriz · Situação: Autorizada · Vendedor: 3 - Ana · Fornecedor: 9 - Fornecedor X · Só com parcelas em divergência · Agrupado por cfop');
	});
});

describe('consulta', () => {
	let banco;
	let consulta;
	beforeEach(() => {
		jest.resetModules();
		banco = require('../../services/financeiro/baixa/banco');
		consulta = require('../../services/vendas/relatorio_faturamentos/consulta');
	});
	afterEach(() => jest.restoreAllMocks());

	test('a lista aplica a visibilidade das notas e devolve os totais e "outros" de cada nota', async () => {
		const sqls = [];
		jest.spyOn(banco, 'consultar').mockImplementation(async (sql) => {
			sqls.push(sql);
			if (/COUNT\(\*\) AS quantidade/.test(sql)) return [{ quantidade: 1, produtos: 100, desc_prod: 5, servicos: 50, desc_serv: 0, frete: 10, total: 170, icms: 0, outros: 15, entradas: 0, saidas: 170 }];
			return [{ id: 7, numero: 12, serie_nome: '1', ent_sai: 'S', total_produtos_nota: 100, produtos: 100, servicos: 50, frete: 10, desc_prod: 5, desc_serv: 0, total: 170, cancelada: 'N', projeto: null }];
		});
		const x = await consulta.listar({ ...PERIODO, limit: 9999 }, { visivelNotas: ' AND CN.FILIAL IN (1)', modoNome: 'F' });
		expect(x.total).toBe(1);
		expect(x.totais.outros).toBe(15);
		expect(x.data[0]).toMatchObject({ id: 7, outros: 15, cancelada: false });
		expect(sqls.every((s) => s.includes(' AND CN.FILIAL IN (1)'))).toBe(true);
		// página de até 500 e o nome pelo parâmetro do sistema
		expect(sqls[1]).toContain('LIMIT 500 OFFSET 0');
		expect(sqls[1]).toContain('AS cfop_nota FROM (SELECT x.*');
		expect(sqls[1]).toContain('C.APELIDO, F.NOME_FANTASIA');
		// as somas não calculam o CFOP de cada nota
		expect(sqls[0]).toContain("'' AS cfop");
	});

	test('devolução de venda desconta na lista e no relatório; a divergência e as planilhas não mudam o sinal', async () => {
		const sqls = [];
		jest.spyOn(banco, 'consultar').mockImplementation(async (sql) => {
			sqls.push(sql);
			if (/COUNT\(\*\) AS (quantidade|n)\b/.test(sql)) return [{ quantidade: 1, n: 1, total: -95 }];
			if (/AS total_produtos_nota/.test(sql)) return [{ id: 7, ent_sai: 'E', tipo: 'D', total_produtos_nota: -100, produtos: -100, desc_prod: -5, servicos: 0, desc_serv: 0, frete: 0, total: -95 }];
			return [];
		});
		const sinal = "IF(T.ENT_SAI = 'E' AND T.TIPO = 'D', -1, 1)";
		const lista = await consulta.listar(PERIODO);
		expect(sqls.every((s) => s.includes(`CN.TOTAL_NF * ${sinal} AS total`) && s.includes(`CN.TOTAL_PRODUTOS * ${sinal} AS produtos`))).toBe(true);
		expect(lista.data[0]).toMatchObject({ total: -95, produtos: -100, outros: 0 });

		sqls.length = 0;
		const rel = await consulta.relatorio({ ...PERIODO, divergencia: 'S', custos: 'S' });
		expect(sqls.some((s) => s.includes(`CN.TOTAL_NF * ${sinal} AS total`) && s.includes(`${sinal} AS custo_prod`))).toBe(true);
		expect(sqls[0]).toContain('ROUND(CN.TOTAL_NF, 2) <> ROUND(');
		expect(rel.geral).toMatchObject({ total: -95, entradas: -95, saidas: 0 });

		sqls.length = 0;
		await consulta.planilha('transacao', PERIODO);
		await consulta.planilha('geral', PERIODO);
		expect(sqls.length).toBeGreaterThan(1);
		expect(sqls.some((s) => s.includes(sinal))).toBe(false);
	});

	test('planilha desconhecida: 404', async () => {
		const e = await consulta.planilha('xpto', PERIODO).catch((err) => err);
		expect(e.status).toBe(404);
	});
});

describe('rotas (033.05)', () => {
	let controller;
	let servico;
	let permitidas;
	const pedir = async (fn, query = {}, params = {}) => {
		const res = { statusCode: 200, corpo: null };
		res.status = (c) => { res.statusCode = c; return res; };
		res.json = (j) => { res.corpo = j; return res; };
		await fn({ userId: 9, params, body: {}, query, headers: {} }, res);
		return res;
	};
	beforeEach(() => {
		jest.resetModules();
		permitidas = new Set(['033.05']);
		jest.doMock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (p) => permitidas.has(p)) }));
		jest.doMock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
		jest.doMock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, campo) => ` AND ${campo} IN (1)`) }));
		jest.doMock('../../controllers/financeiro/faturamento_acoes', () => ({ condicao: jest.fn(async () => ' AND CN.FILIAL IN (1)'), modoNome: jest.fn(async () => 'RF') }));
		jest.doMock('../../services/vendas/relatorio_faturamentos', () => ({
			tabelas: jest.requireActual('../../services/vendas/relatorio_faturamentos/tabelas'),
			opcoes: jest.fn(async () => ({ empresas: [] })), subgrupos: jest.fn(async () => []),
			listar: jest.fn(async () => ({ total: 0 })), relatorio: jest.fn(async () => ({ linhas: [] })), planilha: jest.fn(async () => ({ linhas: [] })),
		}));
		controller = require('../../controllers/vendas/relatorio_faturamentos');
		servico = require('../../services/vendas/relatorio_faturamentos');
	});

	test('sem a 033.05: 403 com o caminho da permissão e nada consultado', async () => {
		permitidas = new Set();
		const res = await pedir(controller.index, PERIODO);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('033 - Gerenciador de faturamentos');
		expect(res.corpo.message).toContain('Relatórios (033.05)');
		expect(servico.listar).not.toHaveBeenCalled();
	});

	test('com a 033.05: as notas visíveis, as empresas liberadas e o nome pelo parâmetro do sistema', async () => {
		await pedir(controller.index, PERIODO);
		expect(servico.listar).toHaveBeenCalledWith(PERIODO, { filiaisEmpresa: ' AND e.FILIAL IN (1)', visivelNotas: ' AND CN.FILIAL IN (1)', modoNome: 'RF' });
		await pedir(controller.planilha, PERIODO, { tipo: 'produtos' });
		expect(servico.planilha).toHaveBeenCalledWith('produtos', PERIODO, expect.objectContaining({ visivelNotas: ' AND CN.FILIAL IN (1)' }));
	});

	test('erro de regra (422) volta com a mensagem; erro inesperado, 500 sem detalhes', async () => {
		const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
		servico.relatorio.mockRejectedValueOnce(new ErroBaixa(422, 'Informe o período (data inicial e final).'));
		expect((await pedir(controller.relatorio, {})).corpo.message).toBe('Informe o período (data inicial e final).');
		jest.spyOn(console, 'error').mockImplementation(() => {});
		servico.relatorio.mockRejectedValueOnce(new Error('ER_BAD_FIELD'));
		const res = await pedir(controller.relatorio, PERIODO);
		expect(res.statusCode).toBe(500);
		expect(res.corpo.message).toBe('Não foi possível gerar o relatório de faturamentos.');
	});
});
