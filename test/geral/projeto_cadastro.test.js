/*
 * Cadastro de projetos completo (controllers/geral/projeto.js e projeto_resumo.js), sem banco: permissões 1023 (403 sem
 * gravar), validação com a lista (422: status obrigatório e de projeto, nenhum status de projeto cadastrado, valores do
 * planejamento, vínculos e listas inexistentes, cidade em outro projeto com PROJETO_CIDADES_IGUAIS = N), listas sem
 * repetir gravadas na transação (inclui os novos, tira os removidos), campos que não vêm no corpo ficam como estão,
 * exclusão tudo ou nada (409) levando interessados/clientes/cidades, auditoria com os rótulos da tela, texto RTF do
 * desktop lido como texto, resumo da prévia (bloco financeiro bloqueado sem 115.01/102.01, empresas liberadas) e
 * catálogo da grid sem os valores financeiros para quem não tem a permissão.
 * O projeto é cadastro compartilhado (sem empresa): o caso "filial não liberada → 404" não se aplica; os números de
 * movimento seguem as empresas liberadas (conferido no SQL do resumo).
 * Rodar: npx jest test/geral/projeto_cadastro
 */
const mockBanco = { regras: [], executadas: [], transacoes: [] };
const executadas = mockBanco.executadas;
const quando = (padrao, resposta) => mockBanco.regras.unshift([padrao, resposta]);
jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql, o = {}) => {
		mockBanco.executadas.push({ sql, repl: o.replacements || {}, transaction: o.transaction });
		const r = mockBanco.regras.find(([p]) => p.test(sql));
		if (!r) return /^\s*INSERT/.test(sql) ? [55, 1] : [];
		return typeof r[1] === 'function' ? r[1](o.replacements || {}, sql) : r[1];
	}),
	transaction: jest.fn(async () => {
		const t = { id: mockBanco.transacoes.length + 1, commit: jest.fn(async () => {}), rollback: jest.fn(async () => {}) };
		mockBanco.transacoes.push(t);
		return t;
	}),
}));
jest.mock('../../models/geral/projeto', () => ({ count: jest.fn(async () => 0), findAll: jest.fn(async () => []), sequelize: { escape: (v) => `'${v}'` } }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', porEmpresa: (f) => { const v = f(); return () => v; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), condicao: jest.fn(async (req, c) => ` AND ${c} IN (1)`), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/parametros_cliente', () => ({ sistema: jest.fn(async () => ({})) }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ condicao: jest.fn(async () => ''), liberado: jest.fn(async () => true) }));
jest.mock('../../services/financeiro/projuris/cliente_http', () => ({ empresasAtivas: jest.fn(async () => []) }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => ({ permitido: true, todos: false, restritoAoProprio: false })),
	condicaoAcesso: jest.fn(() => ''),
}));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({ visibilidade: jest.fn(async () => ' AND (c.FILIAL = 0 OR c.FILIAL IN (1))') }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const parametros = require('../../utils/parametros_cliente');
const receber = require('../../controllers/financeiro/contas_receber');
const { emUso } = require('../../utils/usos');
const controller = require('../../controllers/geral/projeto');
const filtros = require('../../controllers/geral/projeto_filtros');

function pedir(fn, req) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			status(c) { this.statusCode = c; return this; },
			json(d) { resolve({ status: this.statusCode, body: d }); },
			send(d) { resolve({ status: this.statusCode, body: d }); },
		};
		fn({ userId: 9, headers: {}, query: {}, params: {}, body: {}, ...req }, res);
	});
}

const RTF = "{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0 Arial;}}{\\colortbl ;\\red255\\green0\\blue0;}\\f0 Obra \\cf1\\b parada\\cf0\\b0  aguardando o alvar\\'e1\\par Retomar}";
// Projeto gravado (leitura do registro); o 55 é o criado pelos testes
const PROJETO = {
	id_projeto: 7, descricao: 'Obra fictícia', lig_id_cliente: 0, data_inicio_estimado: '2026-10-01', data_fim_estimado: '2026-11-01',
	data_inicio_real: '2026-10-02', data_fim_real: null, data_cadastro: '2026-09-01', data_aprovacao: null, ativo: 'S', id_centrocusto: 0,
	lig_id_responsavel: null, lig_id_status: 2, fornecedor_id: null, identificador: 5, esforco_estimado: '10.50', esforco_real: null,
	custo_estimado: 1000, custo_real: null, receita_estimada: null, receita_real: null, qtde_clientes_estimado: 0, faturamento_estimado: '0.00',
	grupo_cliente_id: 0, grupo_produto_id: 0, simulador_id: 0, obs_descricao: null, justificativa: Buffer.from(RTF, 'latin1'), premissas: null, restricoes: null,
	nome_status: 'Em execução', qtd_lancamentos: 0,
};
const CORPO = { descricao: 'Obra fictícia nova', status_id: 2, ativo: 'S' };
let interessadosGravados;

beforeEach(() => {
	mockBanco.regras = [];
	executadas.length = 0;
	mockBanco.transacoes.length = 0;
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	emUso.mockImplementation(async () => []);
	parametros.sistema.mockImplementation(async () => ({}));
	receber.acessoRecebimentos.mockImplementation(async () => ({ permitido: true, todos: false, restritoAoProprio: false }));
	interessadosGravados = [{ codigo: 4, nome: 'Colaborador Quatro', existe: 'S', ativo: 'S' }, { codigo: 5, nome: 'Colaborador Cinco', existe: 'S', ativo: 'S' }];
	quando(/FROM teste_publico\.projeto projeto WHERE projeto\.ID_PROJETO = :codigo/, (r) => ([7, 55].includes(Number(r.codigo)) ? [{ ...PROJETO, id_projeto: Number(r.codigo) }] : []));
	quando(/FROM \(SELECT DISTINCT LIG_ID_COLABORADOR FROM teste_publico\.projeto_interessado/, (r) => (Number(r.codigo) === 7 ? interessadosGravados : []));
	// Status de projeto: 2 (ativo), 3 (inativo); 8 existe mas não é de projeto
	quando(/FROM teste_publico\.cad_status WHERE UPPER\(STATUS_PROJETO\) = 'TRUE' AND CODIGO = :codigo/, (r) => ({ 2: [{ codigo: 2, ativo: 'S' }], 3: [{ codigo: 3, ativo: 'N' }] }[r.codigo] || []));
	quando(/FROM teste_publico\.cad_status WHERE UPPER\(STATUS_PROJETO\) = 'TRUE'\s+ORDER BY/, [{ codigo: 2, descricao: 'Em execução', ativo: 'S' }]);
	quando(/SELECT CODIGO FROM teste_publico\.cad_status WHERE CODIGO = :codigo/, (r) => (r.codigo === 8 ? [{ CODIGO: 8 }] : []));
	quando(/FROM teste_publico\.cad_vend WHERE CODIGO IN \(:codigos\)/, (r) => r.codigos.filter((c) => c < 100).map((codigo) => ({ codigo, ativo: codigo === 9 ? 'N' : 'S' })));
	quando(/FROM teste_publico\.cad_clie WHERE CODIGO IN \(:codigos\)/, (r) => r.codigos.filter((c) => c < 100).map((codigo) => ({ codigo, ativo: 'S' })));
	quando(/FROM teste_publico\.municipios WHERE CODIGO_IBGE IN \(:textos\)/, (r) => r.textos.filter((c) => c.startsWith('41')).map((c) => ({ codigo: Number(c), ativo: 'S' })));
});

const gravacoes = () => executadas.filter((e) => /^\s*(INSERT|UPDATE|DELETE)/.test(e.sql));

describe('permissões (1023 - Projetos)', () => {
	test.each([
		['create', '1023.02', {}],
		['update', '1023.03', { params: { id: '7' } }],
		['delete', '1023.04', { params: { id: '7' } }],
		['resumo', '1023.01', { params: { id: '7' } }],
	])('%s sem %s: 403 com o caminho, nada gravado e sem auditoria', async (acao, codigo, req) => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
		const r = await pedir(controller[acao], { ...req, body: CORPO });
		expect(r.status).toBe(403);
		expect(r.body.message).toMatch('1023 - Projetos (obras)');
		expect(r.body.message).toMatch(codigo);
		expect(gravacoes()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('a leitura (usada pelos modais de outras telas) não exige 1023', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const r = await pedir(controller.read, { params: { id: '7' } });
		expect(r.status).toBe(200);
		// sem 115.01 / 102.01 o realizado vem bloqueado com o caminho
		receber.acessoRecebimentos.mockImplementation(async () => ({ permitido: false }));
		const r2 = await pedir(controller.read, { params: { id: '7' } });
		expect(r2.body.realizado.pagar).toMatchObject({ bloqueado: true });
		expect(r2.body.realizado.pagar.mensagem).toMatch('115.01');
		expect(r2.body.realizado.receber.mensagem).toMatch('102.01');
		expect(r2.body.realizado.saldo).toBeNull();
	});
});

describe('validação (422 com a lista de todos os problemas)', () => {
	test('status obrigatório, planejamento, quantidade e listas com código inexistente ou inativo', async () => {
		const r = await pedir(controller.create, { body: {
			descricao: 'Obra nova', esforco_estimado: 'abc', custo_real: '-5', esforco_real: '1000', qtde_clientes_estimado: '2,5',
			faturamento_estimado: '-1', data_aprovacao: '2026-13-40', interessados: [3, 9, 500], clientes_vinculados: [700], cidades: [9999999],
		} });
		expect(r.status).toBe(422);
		expect(r.body.erros).toEqual([
			'Escolha o status do projeto',
			'Esforço estimado (horas): valor inválido',
			'Esforço real (horas): valor acima do permitido (999,99)',
			'Custo real (R$): o valor não pode ser negativo',
			'Quantidade estimada de clientes: informe um número inteiro',
			'Faturamento estimado: o valor não pode ser negativo',
			'Data de aprovação/assinatura: data inválida',
			'Interessado 9 está inativo',
			'Interessado 500 não encontrado',
			'Cliente vinculado 700 não encontrado',
			'Cidade com o código IBGE 9999999 não encontrada',
		]);
		expect(gravacoes()).toHaveLength(0);
	});

	test('sem nenhum status de projeto cadastrado: 422 dizendo onde cadastrar', async () => {
		quando(/FROM teste_publico\.cad_status WHERE UPPER\(STATUS_PROJETO\) = 'TRUE'\s+ORDER BY/, []);
		const r = await pedir(controller.create, { body: { descricao: 'Obra nova' } });
		expect(r.status).toBe(422);
		expect(r.body.erros[0]).toMatch(/Não há status de projeto cadastrado.*Cadastros > Status.*"Projetos"/);
	});

	test('status que não é de projeto, inativo ou inexistente', async () => {
		for (const [status, msg] of [[8, 'O status 8 não é um status de projeto'], [3, 'Status 3 está inativo'], [77, 'Status 77 não encontrado']]) {
			const r = await pedir(controller.create, { body: { ...CORPO, status_id: status } });
			expect(r.status).toBe(422);
			expect(r.body.erros[0]).toMatch(msg);
		}
	});

	test('PROJETO_CIDADES_IGUAIS = N: cidade nova que já está em outro projeto é recusada; com S passa', async () => {
		quando(/FROM teste_publico\.projeto_cidades c WHERE c\.CODIGO_IBGE IN \(:novos\)/, [{ ibge: 4115200, projeto: 12, nome: 'MARINGÁ' }]);
		parametros.sistema.mockImplementation(async () => ({ PROJETO_CIDADES_IGUAIS: 'N' }));
		let r = await pedir(controller.create, { body: { ...CORPO, cidades: [4115200] } });
		expect(r.status).toBe(422);
		expect(r.body.erros).toEqual(['A cidade MARINGÁ já está no projeto 12 (Parâmetros do sistema > Projetos não permite a mesma cidade em mais de um projeto)']);
		parametros.sistema.mockImplementation(async () => ({ PROJETO_CIDADES_IGUAIS: 'S' }));
		r = await pedir(controller.create, { body: { ...CORPO, cidades: [4115200] } });
		expect(r.status).toBe(200);
	});

	test('responsável obrigatório pelo parâmetro', async () => {
		parametros.sistema.mockImplementation(async () => ({ OBRIGATORIO_RESPONSAVEL_PROJETO: 'S' }));
		const r = await pedir(controller.create, { body: CORPO });
		expect(r.body.erros).toEqual(['Informe o responsável pelo projeto (exigido em Parâmetros do sistema > Projetos)']);
	});
});

describe('gravação', () => {
	test('inclusão: projeto e listas sem repetir na mesma transação, auditoria com os rótulos da tela', async () => {
		const r = await pedir(controller.create, { body: {
			...CORPO, esforco_estimado: '12,5', custo_estimado: '1500', justificativa: 'Linha 1\nLinha 2',
			interessados: [2, { codigo: 2 }, 3], clientes_vinculados: [1, 1], cidades: [{ codigo_ibge: 4106902 }, 4106902],
		} });
		expect(r.status).toBe(200);
		const [t] = mockBanco.transacoes;
		expect(t.commit).toHaveBeenCalled();
		const insert = gravacoes().find((e) => /INSERT INTO teste_publico\.projeto \(/.test(e.sql));
		expect(insert.repl).toMatchObject({ DESCRICAO: 'Obra fictícia nova', LIG_ID_STATUS: 2, ESFOR_ESTIMADO: 12.5, CUST_ESTIMADO: 1500, DATA_APROVACAO: '0000-00-00', LIG_ID_CLIENTE: 0, LIG_ID_RESPONSAVEL: null });
		expect(insert.repl.JUSTIFICATIVA.toString('latin1')).toBe('Linha 1\r\nLinha 2');
		const filhos = (tabela) => gravacoes().filter((e) => e.sql.includes(`INSERT INTO teste_publico.${tabela} `)).map((e) => e.repl.c);
		expect(filhos('projeto_interessado')).toEqual([2, 3]);
		expect(filhos('projeto_cliente')).toEqual([1]);
		expect(filhos('projeto_cidades')).toEqual([4106902]);
		expect(gravacoes().every((e) => e.transaction === t)).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'projeto', acao: 'I', registroId: 55, rotulos: expect.objectContaining({ status: 'Status', interessados: 'Interessados', cidades: 'Cidades' }),
		}));
	});

	test('alteração sem status, listas e campos novos no corpo (tela antiga): ficam como estão', async () => {
		const r = await pedir(controller.update, { params: { id: '7' }, body: { descricao: 'Obra fictícia', ativo: 'S' } });
		expect(r.status).toBe(200);
		const update = gravacoes().find((e) => /UPDATE teste_publico\.projeto SET/.test(e.sql));
		for (const coluna of ['LIG_ID_STATUS', 'FORNECEDOR_ID', 'ESFOR_ESTIMADO', 'JUSTIFICATIVA', 'QTDE_CLIENTE_ESTIMADO', 'DATA_APROVACAO', 'IDENTIFICADOR']) {
			expect(update.sql).not.toMatch(coluna);
		}
		expect(gravacoes().filter((e) => /projeto_(interessado|cliente|cidades)/.test(e.sql))).toHaveLength(0);
	});

	test('alteração das listas: inclui os novos e tira os removidos (com as repetições); auditoria com antes e depois', async () => {
		const r = await pedir(controller.update, { params: { id: '7' }, body: { ...CORPO, descricao: 'Obra fictícia', interessados: [5, 6] } });
		expect(r.status).toBe(200);
		const del = gravacoes().find((e) => /DELETE FROM teste_publico\.projeto_interessado/.test(e.sql));
		expect(del.repl.removidos).toEqual([4]);
		expect(gravacoes().filter((e) => /INSERT INTO teste_publico\.projeto_interessado/.test(e.sql)).map((e) => e.repl.c)).toEqual([6]);
		const chamada = auditoria.registrar.mock.calls[0][1];
		expect(chamada).toMatchObject({ acao: 'A', registroId: 7 });
		expect(chamada.antes.interessados).toEqual(['4 - Colaborador Quatro', '5 - Colaborador Cinco']);
	});

	test('texto RTF do desktop sem mudança não é regravado (a formatação fica)', async () => {
		const lido = await pedir(controller.read, { params: { id: '7' } });
		expect(lido.body.justificativa).toBe('Obra parada aguardando o alvará\nRetomar');
		expect(lido.body.textos_formatados).toEqual(['justificativa']);
		await pedir(controller.update, { params: { id: '7' }, body: { ...CORPO, descricao: 'Obra fictícia', justificativa: lido.body.justificativa } });
		expect(gravacoes().find((e) => /UPDATE teste_publico\.projeto SET/.test(e.sql)).sql).not.toMatch('JUSTIFICATIVA');
		await pedir(controller.update, { params: { id: '7' }, body: { ...CORPO, descricao: 'Obra fictícia', justificativa: 'Texto novo' } });
		expect(gravacoes().filter((e) => /UPDATE teste_publico\.projeto SET/.test(e.sql)).pop().sql).toMatch('JUSTIFICATIVA');
	});

	test('falha no meio da gravação desfaz tudo (rollback) e não registra auditoria', async () => {
		quando(/INSERT INTO teste_publico\.projeto_interessado/, () => { throw new Error('falha simulada'); });
		jest.spyOn(console, 'log').mockImplementation(() => {});
		const r = await pedir(controller.create, { body: { ...CORPO, interessados: [2] } });
		console.log.mockRestore();
		expect(r.status).toBe(500);
		expect(mockBanco.transacoes[0].rollback).toHaveBeenCalled();
		expect(mockBanco.transacoes[0].commit).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

describe('exclusão', () => {
	test('em lote, tudo ou nada: um projeto com movimento bloqueia todos (409) e o caminho é inativar', async () => {
		emUso.mockImplementation(async (usos, { codigo }) => (codigo === 7 ? ['2 conta(s) a pagar'] : []));
		const r = await pedir(controller.delete, { params: { id: '7,55' } });
		expect(r.status).toBe(409);
		expect(r.body.message).toMatch('inative o cadastro');
		expect(r.body.bloqueados).toEqual(['7 - Obra fictícia: 2 conta(s) a pagar']);
		expect(gravacoes()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('interessados, clientes vinculados e cidades não bloqueiam: saem junto, na transação', async () => {
		const { USOS } = controller._interno;
		expect(USOS().map((u) => u.nome)).not.toEqual(expect.arrayContaining(['interessado(s)', 'cidade(s) do projeto', 'cliente(s) vinculado(s)']));
		const r = await pedir(controller.delete, { params: { id: '7' } });
		expect(r.status).toBe(200);
		const apagadas = gravacoes().map((e) => (e.sql.match(/DELETE FROM teste_publico\.(\w+)/) || [])[1]);
		expect(apagadas).toEqual(['projeto_interessado', 'projeto_cliente', 'projeto_cidades', 'projeto']);
		expect(mockBanco.transacoes[0].commit).toHaveBeenCalled();
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 7 }));
	});
});

describe('resumo da prévia (GET /projeto/:id/resumo)', () => {
	test('projeto inexistente: 404', async () => {
		const r = await pedir(controller.resumo, { params: { id: '999' } });
		expect(r.status).toBe(404);
	});

	test('números só das empresas liberadas; sem 115.01 o bloco de contas a pagar vem bloqueado', async () => {
		quando(/titulos[\s\S]*FROM teste_financeiro\.ct_receb x/, [{ titulos: 2, total: '300.00', pago: '100.00', aberto: '200.00', vencido: '0' }]);
		helper.verificarPermissao.mockImplementation(async (c) => c !== '115.01');
		const r = await pedir(controller.resumo, { params: { id: '7' } });
		expect(r.status).toBe(200);
		expect(r.body.financeiro.pagar).toMatchObject({ bloqueado: true });
		expect(r.body.financeiro.receber).toMatchObject({ titulos: 2, total: 300, pago: 100, aberto: 200 });
		const sqlReceber = executadas.find((e) => /titulos[\s\S]*FROM teste_financeiro\.ct_receb x/.test(e.sql)).sql;
		expect(sqlReceber).toMatch('AND x.FILIAL IN (1)');
		expect(sqlReceber).toMatch('IFNULL(x.AGRUP_DESTINO, 0) = 0');
		expect(r.body.status).toEqual({ codigo: 2, nome: 'Em execução' });
		expect(r.body.prazos).toMatchObject({ atrasado: true, andamento: 'em_andamento' });
		expect(r.body.interessados).toHaveLength(2);
	});

	test('vendas: bloqueado sem 017.03 e 019.03; com PRODUTOS_PARA_RESUMO_PROJETOS só os orçamentos com produto marcado', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => !['017.03', '019.03'].includes(c));
		let r = await pedir(controller.resumo, { params: { id: '7' } });
		expect(r.body.vendas).toMatchObject({ bloqueado: true });
		helper.verificarPermissao.mockImplementation(async () => true);
		parametros.sistema.mockImplementation(async () => ({ PRODUTOS_PARA_RESUMO_PROJETOS: 'S' }));
		r = await pedir(controller.resumo, { params: { id: '7' } });
		expect(r.body.vendas.so_produtos_do_resumo).toBe(true);
		const sql = executadas.filter((e) => /FROM teste_principal\.cad_orca c/.test(e.sql)).pop().sql;
		expect(sql).toMatch("SELECIONADO_RESUMO_PROJETOS = 'S'");
		expect(sql).toMatch('c.FILIAL IN (1)');
	});
});

describe('catálogos da listagem', () => {
	test('campos novos nas colunas e no filtro avançado; valores financeiros só com 115.01/102.01', async () => {
		const campos = filtros.campos('');
		const colunas = filtros.colunas('');
		for (const c of ['status', 'fornecedor', 'interessado', 'cliente_vinculado', 'cidade', 'esforco_estimado', 'custo_real', 'receita_estimada', 'justificativa', 'premissas', 'restricoes', 'qtde_clientes_estimado', 'faturamento_estimado', 'grupo_cliente', 'grupo_produto', 'simulador', 'data_aprovacao', 'identificador']) {
			expect(campos[c]).toBeDefined();
		}
		for (const c of ['status', 'fornecedor', 'interessados', 'clientes_vinculados', 'cidades', 'esforco_estimado', 'custo_real', 'faturamento_estimado', 'data_aprovacao', 'pago', 'recebido']) {
			expect(colunas[c]).toBeDefined();
		}
		helper.verificarPermissao.mockImplementation(async (c) => c !== '115.01');
		const permitido = await filtros.permitido({ userId: 9 });
		expect(permitido('pago', colunas.pago)).toBe(false);
		expect(permitido('total_pagar', campos.total_pagar)).toBe(false);
		expect(permitido('recebido', colunas.recebido)).toBe(true);
		expect(permitido('status', colunas.status)).toBe(true);
	});

	test('filtro "interessado em": EXISTS na lista do projeto, nada de SQL vindo da tela', () => {
		const { compilar } = require('../../utils/filtro_avancado');
		const r = compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'interessado', operador: 'em', valor: ['4', '1 OR 1=1'] }] }), filtros.campos(''));
		expect(r.sql).toMatch(/EXISTS \(SELECT 1 FROM teste_publico\.projeto_interessado i/);
		expect(r.sql).not.toMatch('1=1');
	});
});
