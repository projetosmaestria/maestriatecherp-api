/*
 * CRM e BI > Oportunidades (controllers/crm/oportunidade.js, 190), sem banco: o sq_principal responde por um roteador
 * de SQL. Cobre permissões (190.02/.03/.04/.05/.06 e as regras de colaborador e responsável .08/.09/.10), validação
 * (422 com todos os problemas, inclusive dos produtos e serviços), exclusão tudo ou nada (409), oportunidade de empresa
 * não liberada (404), fase que encerra a estratégia (término efetivo e status dos parâmetros do CRM) e a volta para
 * uma fase aberta, parâmetro "alterar a oportunidade depois do pedido", notas, registros automáticos do desktop,
 * auditoria e o filtro avançado.
 * Rodar: npx jest test/crm/oportunidade.test.js
 */

const mockGravacoes = [];
let mockRotas = [];
let mockAoGravar = () => {};
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		const r = mockRotas.find(([padrao]) => padrao.test(sql));
		if (!/^\s*SELECT/i.test(sql)) {
			mockGravacoes.push({ sql, repl: opcoes.replacements || {} });
			mockAoGravar(sql, opcoes.replacements || {});
			return opcoes.type === 'INSERT' ? [99, 1] : [[], 1];
		}
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](opcoes.replacements || {}, sql) : r[1];
	}),
	transaction: jest.fn(async (fn) => fn({})),
	escape: (v) => `'${v}'`,
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste_op' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
	where: jest.fn(async () => ({})),
}));
jest.mock('../../controllers/crm/oportunidade_tarefas', () => ({
	contar: jest.fn(async () => 0),
	excluir: jest.fn(async () => ({ quantidade: 0, concluir: async () => {} })),
	resumoDeVarias: jest.fn(async () => ({})),
}));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso } = require('../../utils/usos');
const op = require('../../controllers/crm/oportunidade');
const tarefasCrm = require('../../controllers/crm/oportunidade_tarefas');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
// Nega as funções da 190 passadas (as demais ficam liberadas)
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const gravou = (padrao) => mockGravacoes.filter((g) => padrao.test(g.sql));

// Estratégia 5 (empresa 1) com as fases 31 (aberta), 32 (aberta) e 33 (encerra); a 8 é da empresa 2 (não liberada)
const FASES = [{ fase: 31, descricao: 'Primeiro contato', cor: 0, encerra: 'N' }, { fase: 32, descricao: 'Negociação', cor: 0, encerra: 'N' }, { fase: 33, descricao: 'Venda concluída', cor: 0, encerra: 'S' }];
const ESTRATEGIAS = { 5: { id: 5, empresa: 1, ativo: 'S' }, 6: { id: 6, empresa: 1, ativo: 'N' }, 8: { id: 8, empresa: 2, ativo: 'S' } };
const baseOportunidade = () => ({
	codigo: 6, descricao: 'Reforma da cozinha', observacao: '', descricao_gravada: 'Reforma da cozinha', observacao_gravada: null, probabilidade: 'QUENTE',
	cliente: 10, cliente_nome: 'Cliente Exemplo', colaborador: 3, colaborador_nome: 'Vendedor Três', responsavel: null, responsavel_nome: null,
	estrategia: 5, estrategia_nome: 'Venda consultiva', empresa: 1, fase: 31, fase_nome: 'Primeiro contato', fase_encerra: 'N',
	status: 1, status_nome: 'Em andamento', status_encerra: 'N', evento: 2, evento_nome: 'Feira', data_inicio: '2026-12-01', data_termino: '2026-12-31',
	data_termino_efetivo: null, total_produtos: '100.00', total_servicos: '0.00', total: '100.00', encerrada: 'N',
});
let oportunidade;
let pedidos;
let parametroAlterar;
let produtosGravados;

beforeEach(() => {
	jest.clearAllMocks();
	mockGravacoes.length = 0;
	oportunidade = baseOportunidade();
	pedidos = [];
	parametroAlterar = 'S';
	produtosGravados = [];
	// A gravação da fase muda o registro lido depois (para os registros automáticos do desktop)
	mockAoGravar = (sql, r) => {
		if (/UPDATE principal\.crm_oportunidade SET/.test(sql) && r.LIG_ID_FASE) {
			const f = FASES.find((x) => x.fase === r.LIG_ID_FASE);
			Object.assign(oportunidade, { fase: f.fase, fase_nome: f.descricao, fase_encerra: f.encerra });
		}
	};
	helper.verificarPermissao.mockImplementation(async () => true);
	emUso.mockImplementation(async () => []);
	mockRotas = [
		[/o\.DESCRICAO descricao_gravada/, (r) => ([6, 99].includes(Number(r.id)) ? [{ ...oportunidade, codigo: Number(r.id) }] : [])],
		[/FROM principal\.crm_oportunidade_produto p\s+LEFT JOIN/, () => produtosGravados],
		[/FROM principal\.crm_oportunidade_servico s LEFT JOIN/, []],
		[/FROM principal\.crm_oportunidade_concorrencia oc/, []],
		[/FROM principal\.crm_estrategia_fase f LEFT JOIN publico\.cad_status st/, (r) => (Number(r.estrategia) === 5 ? FASES.map((f) => ({ ...f })) : [])],
		[/FROM principal\.cad_orca o WHERE o\.CRM/, () => pedidos],
		[/information_schema\.COLUMNS/, [{ c: 'ALTERAR_OPORTUNIDADE_PEDIDO' }, { c: 'MULTIPLOS_PEDIDOS_OPORTUNIDADE' }]],
		[/FROM principal\.parametros LIMIT 1/, () => [{ ALTERAR_OPORTUNIDADE_PEDIDO: parametroAlterar, MULTIPLOS_PEDIDOS_OPORTUNIDADE: 'S' }]],
		[/FROM publico\.cad_clie WHERE CODIGO = :cliente/, (r) => (Number(r.cliente) === 99 ? [] : [{ CODIGO: r.cliente, ativo: Number(r.cliente) === 4 ? 'N' : 'S' }])],
		[/FROM publico\.cad_vend WHERE CODIGO = :(colaborador|pedido|id|usuario)/, (r) => [{ CODIGO: r.colaborador || r.pedido || r.id || r.usuario, codigo: 3, nome: 'Vendedor', ativo: 'S' }]],
		[/FROM principal\.crm_estrategia WHERE ID_ESTRATEGIA = :pedido/, (r) => (ESTRATEGIAS[r.pedido] ? [ESTRATEGIAS[r.pedido]] : [])],
		[/FROM principal\.crm_parametros WHERE EMPRESA_ID/, [{ evento: 2, status_encerra: 9 }]],
		[/FROM principal\.crm_eventos WHERE id = :evento/, (r) => [{ id: r.evento, ativo: Number(r.evento) === 7 ? 0 : 1 }]],
		[/COALESCE\(SITUACAO_INTERNA, 0\) <> 1 ORDER BY ID LIMIT 1/, [{ id: 1 }]],
		[/SELECT SITUACAO_INTERNA s FROM principal\.status_oportunidade_crm/, (r) => [{ s: Number(r.status) === 9 || Number(r.status) === 10 ? 1 : 0 }]],
		[/SELECT ID FROM principal\.status_oportunidade_crm WHERE ID = :status/, (r) => [{ ID: r.status }]],
		[/FROM publico\.cad_prod WHERE CODIGO IN/, [{ c: 1, d: 'Produto Um' }, { c: 2, d: 'Produto Dois' }]],
		[/FROM publico\.unid_prod WHERE PRODUTO IN/, [{ c: 11, p: 1, f: 'S' }, { c: 21, p: 2, f: 'N' }]],
		[/FROM publico\.tab_precos WHERE CODIGO IN/, [{ c: 1 }]],
		[/FROM publico\.cad_serv WHERE CODIGO IN/, [{ c: 1 }]],
		[/FOR UPDATE/, []],
		[/MOSTRAR_HISTORICO_OBS, 'False'\)\) = 'TRUE'/, (r) => (Number(r.tipo) === 40 ? [{ descricao: 'Ligação' }] : [])],
		[/SELECT COUNT\(\*\) total, COALESCE\(SUM/, [{ total: 1, produtos: 100, servicos: 0 }]],
	];
});

const corpoValido = (extra = {}) => ({ cliente: 10, estrategia: 5, evento: 2, descricao: 'Nova oportunidade', ...extra });

describe('permissões', () => {
	test.each([
		['cadastrar', '190.02', () => pedir(op.create, { body: corpoValido() })],
		['alterar', '190.03', () => pedir(op.update, { params: { id: 6 }, body: { descricao: 'Outra' } })],
		['mudar a fase', '190.03', () => pedir(op.mudarFase, { params: { id: 6 }, body: { fase: 32 } })],
		['excluir', '190.04', () => pedir(op.delete, { params: { id: '6' } })],
		['incluir nota', '190.05', () => pedir(op.incluirNota, { params: { id: 6 }, body: { tipo: 40, texto: 'Ligou' } })],
	])('sem a permissão de %s: 403 com o caminho e nada gravado', async (_, codigo, chamar) => {
		negar(codigo);
		const res = await chamar();
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain(`(${codigo})`);
		expect(res.corpo.message).toContain('190 - CRM Lista de Oportunidades');
		expect(mockGravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('a listagem (GET) não exige permissão', async () => {
		negar('190.01');
		const res = await pedir(op.index, { query: { texto: 'cozinha' } });
		expect(res.statusCode).toBe(200);
		expect(helper.verificarPermissao).not.toHaveBeenCalled();
	});

	test('sem a 190.08, a oportunidade nova fica com o usuário logado e outro colaborador é recusado', async () => {
		negar('190.08');
		const ok = await pedir(op.create, { body: corpoValido() });
		expect(ok.statusCode).toBe(201);
		expect(gravou(/INSERT INTO principal\.crm_oportunidade \(/)[0].repl.LIG_ID_COLABORADOR).toBe(3);
		mockGravacoes.length = 0;
		const negado = await pedir(op.create, { body: corpoValido({ colaborador: 5 }) });
		expect(negado.statusCode).toBe(403);
		expect(negado.corpo.message).toContain('190.08');
		expect(mockGravacoes).toHaveLength(0);
	});

	test('sem a 190.08, a alteração mantém o colaborador gravado (não troca pelo usuário logado) e não aceita outro', async () => {
		negar('190.08');
		oportunidade.colaborador = 7;
		const ok = await pedir(op.update, { params: { id: 6 }, userId: 3, body: { colaborador: 7, descricao: 'Reforma da cozinha e área' } });
		expect(ok.statusCode).toBe(200);
		expect(gravou(/UPDATE principal\.crm_oportunidade SET/)[0].repl.LIG_ID_COLABORADOR).toBeUndefined();
		const negado = await pedir(op.update, { params: { id: 6 }, body: { colaborador: 3 } });
		expect(negado.statusCode).toBe(403);
	});

	test('só com a 190.10, o responsável pode ser o próprio usuário e não outro', async () => {
		negar('190.09');
		const proprio = await pedir(op.update, { params: { id: 6 }, userId: 4, body: { responsavel: 4 } });
		expect(proprio.statusCode).toBe(200);
		const outro = await pedir(op.update, { params: { id: 6 }, userId: 4, body: { responsavel: 8 } });
		expect(outro.statusCode).toBe(403);
		expect(outro.corpo.message).toContain('190.09');
		negar('190.09', '190.10');
		const semNenhuma = await pedir(op.update, { params: { id: 6 }, userId: 4, body: { responsavel: 4 } });
		expect(semNenhuma.statusCode).toBe(403);
	});

	test('a prévia sem a 190.06 traz o bloco de detalhes bloqueado com o caminho', async () => {
		negar('190.06');
		const res = await pedir(op.resumo, { params: { id: 6 } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.detalhes.bloqueado).toContain('190.06');
		expect(res.corpo.detalhes.fases).toBeUndefined();
	});
});

describe('validação', () => {
	test('422 com todos os problemas de uma vez (cabeçalho, produtos e serviços)', async () => {
		const res = await pedir(op.create, {
			body: {
				cliente: 4, estrategia: 8, evento: 7, data_inicio: '2026-12-10', data_termino: '2026-12-01', probabilidade: 'MORNA', descricao: '',
				produtos: [{ produto: 1, tabela: 1, unidade: 21, quantidade: 1, valor_unitario: 10 }, { produto: 2, tabela: 1, unidade: 21, quantidade: 1.5, valor_unitario: 10, valor_desconto: 20 }],
				servicos: [{ servico: 1, valor_unitario: 0 }],
			},
		});
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining([
			'O cliente 4 está inativo.',
			'A estratégia 8 é da empresa 2, que não está liberada para você.',
			'O evento 7 está inativo.',
			'A previsão de término não pode ser antes do início.',
			'Escolha a probabilidade: Quente, Média ou Fria.',
			'Informe a descrição da oportunidade.',
			'Produto 1: a unidade escolhida não é do produto 1.',
			'Produto 2: o desconto não pode ser maior que o valor do item.',
			'Produto 2: a unidade do produto 2 não aceita quantidade fracionada.',
			'Serviço 1: o total do serviço precisa ser maior que zero.',
		]));
		expect(mockGravacoes).toHaveLength(0);
	});

	test('responsável igual ao colaborador é recusado', async () => {
		const res = await pedir(op.create, { body: corpoValido({ colaborador: 3, responsavel: 3 }) });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('O responsável precisa ser diferente do colaborador.');
	});

	test('status é obrigatório: vazio é recusado na inclusão e na alteração', async () => {
		const res = await pedir(op.create, { body: corpoValido({ status: 0 }) });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('Escolha o status da oportunidade.');
		const alt = await pedir(op.update, { params: { id: 6 }, body: { status: '' } });
		expect(alt.statusCode).toBe(422);
		expect(alt.corpo.erros).toContain('Escolha o status da oportunidade.');
	});

	test('produto repetido e fase fora da estratégia são recusados', async () => {
		const res = await pedir(op.create, {
			body: corpoValido({ fase: 77, produtos: [{ produto: 1, tabela: 1, unidade: 11, quantidade: 1, valor_unitario: 5 }, { produto: 1, tabela: 1, unidade: 11, quantidade: 2, valor_unitario: 5 }] }),
		});
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining(['A fase escolhida não faz parte da estratégia.', 'Produto 2: o produto 1 já está na lista.']));
	});

	test('inclusão: padrões (primeira fase, evento dos parâmetros do CRM, Quente, primeiro status aberto, datas de hoje)', async () => {
		const res = await pedir(op.create, { body: { cliente: 10, estrategia: 5, descricao: 'Só o essencial' } });
		expect(res.statusCode).toBe(201);
		const { repl } = gravou(/INSERT INTO principal\.crm_oportunidade \(/)[0];
		expect(repl).toMatchObject({ LIG_ID_FASE: 31, LIG_ID_EVENTO: 2, PROBABILIDADE: 'QUENTE', STATUS_OPORTUNIDADE_ID: 1, LIG_ID_COLABORADOR: 3 });
		expect(repl.DATA_INICIO).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(gravou(/INSERT INTO principal\.crm_oportunidade_auditoria/)[0].repl.mensagem).toBe('Novo cadastro de oportunidade.');
	});

	test('o percentual do desconto do produto é recalculado pelo valor', async () => {
		const res = await pedir(op.create, { body: corpoValido({ produtos: [{ produto: 1, tabela: 1, unidade: 11, quantidade: 4, valor_unitario: 25, valor_desconto: 10, perc_desconto: 99 }] }) });
		expect(res.statusCode).toBe(201);
		expect(gravou(/INSERT INTO principal\.crm_oportunidade_produto/)[0].repl).toMatchObject({ produto: 1, quantidade: 4, unitario: 25, desconto: 10, perc: 10 });
	});
});

describe('empresa não liberada e vínculos', () => {
	test.each([
		['ler', () => pedir(op.read, { params: { id: 9 } })],
		['alterar', () => pedir(op.update, { params: { id: 9 }, body: { descricao: 'x' } })],
		['excluir', () => pedir(op.delete, { params: { id: '9' } })],
		['mudar a fase', () => pedir(op.mudarFase, { params: { id: 9 }, body: { fase: 32 } })],
	])('oportunidade de empresa não liberada: 404 ao %s', async (_, chamar) => {
		const res = await chamar();
		expect(res.statusCode).toBe(404);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('a listagem aplica a liberação de filial pela empresa da estratégia', async () => {
		await pedir(op.index, {});
		const sqls = require('../../databases/sq_principal').query.mock.calls.map((c) => c[0]);
		expect(sqls.some((s) => /est\.ID_ESTRATEGIA IS NULL OR \(1 = 1 AND est\.LIG_ID_EMPRESA IN \(1\)\)/.test(s))).toBe(true);
	});

	test('filtro avançado inválido: 422', async () => {
		const res = await pedir(op.index, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'sim' }] }) } });
		expect(res.statusCode).toBe(422);
	});

	test('excluir em uso: 409 dizendo o que usa e nenhuma excluída', async () => {
		emUso.mockImplementation(async () => ['1 orçamento(s)/pedido(s) gerado(s)']);
		const res = await pedir(op.delete, { params: { id: '6' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toContain('orçamento(s)/pedido(s) gerado(s)');
		expect(gravou(/DELETE/)).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('excluir: itens, concorrentes e notas saem junto e a auditoria registra depois', async () => {
		const res = await pedir(op.delete, { params: { id: '6' } });
		expect(res.statusCode).toBe(200);
		for (const tabela of ['crm_oportunidade_auditoria', 'crm_oportunidade_concorrencia', 'crm_oportunidade_produto', 'crm_oportunidade_servico', 'crm_oportunidade']) {
			expect(gravou(new RegExp(`DELETE FROM principal\\.${tabela} WHERE`))).toHaveLength(1);
		}
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_oportunidade', acao: 'E', registroId: 6 }));
	});

	test('com o parâmetro "alterar depois do pedido" em Não, a oportunidade com orçamento não muda (409), mas a fase muda', async () => {
		parametroAlterar = 'N';
		pedidos = [{ codigo: 8, tipo: 1, filial: 1 }];
		const res = await pedir(op.update, { params: { id: 6 }, body: { probabilidade: 'FRIA' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toContain('orçamento 8');
		expect(mockGravacoes).toHaveLength(0);
		const fase = await pedir(op.mudarFase, { params: { id: 6 }, body: { fase: 32 } });
		expect(fase.statusCode).toBe(200);
	});
});

describe('fases, registros do desktop e auditoria', () => {
	test('fase que encerra: grava o término efetivo e o status dos parâmetros do CRM da empresa da estratégia', async () => {
		const res = await pedir(op.mudarFase, { params: { id: 6 }, body: { fase: 33 } });
		expect(res.statusCode).toBe(200);
		const { repl } = gravou(/UPDATE principal\.crm_oportunidade SET/)[0];
		expect(repl).toMatchObject({ LIG_ID_FASE: 33, STATUS_OPORTUNIDADE_ID: 9 });
		expect(repl.DATA_TERMINO_EFETIVO).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
		expect(gravou(/INSERT INTO principal\.crm_oportunidade_auditoria/)[0].repl.mensagem).toBe('Alterou a fase de: [Primeiro contato] para: [Venda concluída]');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_oportunidade', acao: 'A', registroId: 6 }));
	});

	test('o status que encerra escolhido pelo usuário (ex.: Perdida) vale no lugar do padrão ao encerrar', async () => {
		const res = await pedir(op.update, { params: { id: 6 }, body: { fase: 33, status: 10 } });
		expect(res.statusCode).toBe(200);
		expect(gravou(/UPDATE principal\.crm_oportunidade SET/)[0].repl.STATUS_OPORTUNIDADE_ID).toBe(10);
	});

	test('voltar para uma fase aberta limpa o término efetivo e o status que encerra volta ao primeiro aberto', async () => {
		Object.assign(oportunidade, { fase: 33, fase_nome: 'Venda concluída', fase_encerra: 'S', data_termino_efetivo: '2026-12-05', status: 9, status_encerra: 'S' });
		const res = await pedir(op.mudarFase, { params: { id: 6 }, body: { fase: 32 } });
		expect(res.statusCode).toBe(200);
		expect(gravou(/UPDATE principal\.crm_oportunidade SET/)[0].repl).toMatchObject({ LIG_ID_FASE: 32, DATA_TERMINO_EFETIVO: '0000-00-00 00:00:00', STATUS_OPORTUNIDADE_ID: 1 });
	});

	test('mensagens automáticas no formato do desktop', () => {
		const antes = { estrategia_nome: 'A', fase_nome: 'F1', probabilidade: 'QUENTE', data_termino: '2026-12-31', evento_nome: 'Feira', produtos: [{ produto: 1 }], servicos: [{ servico: 1 }] };
		const depois = { estrategia_nome: 'B', fase_nome: 'F2', probabilidade: 'FRIA', data_termino: '2027-01-15', evento_nome: 'Site', produtos: [{ produto: 2 }], servicos: [{ servico: 1 }] };
		expect(op.mensagensDesktop(antes, depois)).toEqual([
			'Alterou a estratégia de: [A] para: [B]',
			'Alterou a fase de: [F1] para: [F2]',
			'Alterou a probabilidade de: [QUENTE] para: [FRIA]',
			'removeu um ou mais registros de produtos.',
			'Adicionou um ou mais registros de produtos.',
			'Alterou a data de término de: [31/12/2026] para: [15/01/2027]',
			'Alterou o evento de: [Feira] para: [Site]',
		]);
	});

	test('inclusão registra a auditoria com os rótulos da tela', async () => {
		await pedir(op.create, { body: corpoValido() });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_oportunidade', acao: 'I', registroId: 99, rotulos: op.ROTULOS }));
	});
});

describe('notas', () => {
	test('422 sem tipo válido e sem texto', async () => {
		const res = await pedir(op.incluirNota, { params: { id: 6 }, body: { tipo: 41, texto: ' ' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['O tipo escolhido não está marcado como "Histórico / observação" no cadastro de Status.', 'Escreva o texto da nota.']);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('a nota entra como registro manual do desktop, com o tipo e o autor, e vai para a auditoria', async () => {
		const res = await pedir(op.incluirNota, { params: { id: 6 }, body: { tipo: 40, texto: 'Cliente pediu retorno amanhã.', contato_telefonico: 'S' } });
		expect(res.statusCode).toBe(201);
		const { sql, repl } = gravou(/INSERT INTO principal\.crm_oportunidade_auditoria/)[0];
		expect(sql).toContain("'False'");
		expect(repl).toMatchObject({ op: 6, usuario: 3, tipo: 'Ligação', mensagem: 'Cliente pediu retorno amanhã.', contato: 'S' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_oportunidade', acao: 'A' }));
	});
});

describe('funil de vendas (190.07)', () => {
	const rotasFunil = () => {
		mockRotas.unshift(
			[/FROM principal\.crm_estrategia est\s+WHERE est\.ID_ESTRATEGIA = :estrategia/, (r) => (Number(r.estrategia) === 5 ? [{ id: 5, nome: 'Venda consultiva' }] : [])],
			[/GROUP BY COALESCE\(o\.LIG_ID_FASE, 0\)/, [{ fase: 31, quantidade: 2, total: '300.00' }, { fase: 33, quantidade: 1, total: '100.00' }, { fase: 77, quantidade: 1, total: '50.00' }]],
			[/'N'\) atrasada\s+FROM/, [
				{ ...baseOportunidade(), codigo: 1, fase: 31, total: '200.00', atrasada: 'S' },
				{ ...baseOportunidade(), codigo: 2, fase: 31, total: '100.00', atrasada: 'N' },
				{ ...baseOportunidade(), codigo: 3, fase: 33, total: '100.00', atrasada: 'N' },
				{ ...baseOportunidade(), codigo: 4, fase: 77, total: '50.00', atrasada: 'N' },
			]],
		);
	};

	test('sem a 190.07: 403 com o caminho', async () => {
		negar('190.07');
		const res = await pedir(op.funil, { query: { estrategia: 5 } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('190.07');
	});

	test('sem estratégia: 422; estratégia de empresa não liberada: 404', async () => {
		rotasFunil();
		expect((await pedir(op.funil, {})).statusCode).toBe(422);
		expect((await pedir(op.funil, { query: { estrategia: 8 } })).statusCode).toBe(404);
	});

	test('colunas na ordem das fases com quantidade, valor e cartões; fase de fora vai para "Fora das fases"', async () => {
		rotasFunil();
		const res = await pedir(op.funil, { query: { estrategia: 5, fase: 31 } });
		expect(res.statusCode).toBe(200);
		const { colunas } = res.corpo;
		expect(colunas.map((c) => c.nome)).toEqual(['Primeiro contato', 'Negociação', 'Venda concluída', 'Fora das fases']);
		expect(colunas[0]).toMatchObject({ quantidade: 2, total: 300 });
		expect(colunas[0].cartoes.map((c) => c.codigo)).toEqual([1, 2]);
		expect(colunas[0].cartoes[0]).toMatchObject({ atrasada: 'S', total: 200 });
		expect(colunas[1]).toMatchObject({ quantidade: 0, total: 0, cartoes: [] });
		expect(colunas[3]).toMatchObject({ fora: true, quantidade: 1, total: 50 });
		expect(res.corpo).toMatchObject({ quantidade: 4, total: 450 });
		// o filtro de fase da listagem não vale no funil (as colunas já são as fases) e a filial é aplicada
		const sqls = require('../../databases/sq_principal').query.mock.calls.map((c) => c[0]);
		expect(sqls.some((s) => /o\.LIG_ID_FASE = :fase/.test(s))).toBe(false);
		expect(sqls.some((s) => /GROUP BY/.test(s) && /est\.LIG_ID_EMPRESA IN \(1\)/.test(s))).toBe(true);
	});
});

describe('relatório de oportunidades (190.11)', () => {
	let quantidade;
	beforeEach(() => {
		quantidade = 2;
		mockRotas.unshift(
			[/SELECT COUNT\(\*\) total FROM principal\.crm_oportunidade o/, () => [{ total: quantidade }]],
			[/SELECT p\.LIG_ID_OPORTUNIDADE oportunidade/, [{ oportunidade: 1, produto: 1, descricao: 'Produto Um', unidade: 'UN', quantidade: '2', valor_unitario: '50', valor_desconto: '0', total: '100' }]],
			[/SELECT s\.LIG_ID_OPORTUNIDADE oportunidade/, [{ oportunidade: 2, servico: 1, descricao: 'Instalação', valor_unitario: '80', valor_desconto: '0', total: '80' }]],
			[/FROM principal\.cad_orca c WHERE c\.CRM IN/, [{ oportunidade: 1, codigo: 500, tipo: 1, situacao: 'AB', data_cadastro: '2026-12-10', total: '100' }]],
			[/FROM principal\.crm_oportunidade o[\s\S]*ORDER BY/, [
				{ ...baseOportunidade(), codigo: 1, total_produtos: '100', total_servicos: '0', total: '100' },
				{ ...baseOportunidade(), codigo: 2, total_produtos: '0', total_servicos: '80', total: '80' },
			]],
		);
	});

	test('sem a 190.11: 403 com o caminho', async () => {
		negar('190.11');
		const res = await pedir(op.relatorio, {});
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('190.11');
	});

	test('acima de 3.000 oportunidades: 422 pedindo para restringir os filtros', async () => {
		quantidade = 3001;
		const res = await pedir(op.relatorio, {});
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('Restrinja os filtros');
	});

	test('traz produtos, serviços e pedidos só quando pedidos, com os totais', async () => {
		const res = await pedir(op.relatorio, { query: { produtos: '1', servicos: '1', pedidos: '1' } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.totais).toEqual({ produtos: 100, servicos: 80, total: 180 });
		const [um, dois] = res.corpo.data;
		expect(um.produtos).toHaveLength(1);
		expect(um.pedidos[0]).toMatchObject({ codigo: 500, tipo_texto: 'Orçamento', total: 100 });
		expect(dois.servicos[0]).toMatchObject({ descricao: 'Instalação', total: 80 });

		const sem = await pedir(op.relatorio, {});
		expect(sem.corpo.data[0]).toMatchObject({ produtos: [], servicos: [], pedidos: [] });
	});

	test('pedidos gerados seguem a liberação de filial', async () => {
		await pedir(op.relatorio, { query: { pedidos: '1' } });
		const sqls = require('../../databases/sq_principal').query.mock.calls.map((c) => c[0]);
		expect(sqls.some((s) => /cad_orca c WHERE c\.CRM IN \(1,2\) AND c\.FILIAL IN \(1\)/.test(s))).toBe(true);
	});
});

describe('exclusão com as tarefas da oportunidade', () => {
	test('com tarefas ligadas e sem confirmar: 409 confirmar_tarefas com a quantidade e nada excluído', async () => {
		tarefasCrm.contar.mockResolvedValueOnce(3);
		const res = await pedir(op.delete, { params: { id: '6' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo).toMatchObject({ codigo: 'confirmar_tarefas', quantidade: 3 });
		expect(res.corpo.message).toContain('3 tarefas');
		expect(mockGravacoes).toHaveLength(0);
		expect(tarefasCrm.excluir).not.toHaveBeenCalled();
	});

	test('confirmado (?tarefas=1): as tarefas saem na mesma transação e a limpeza roda depois', async () => {
		const concluir = jest.fn(async () => {});
		tarefasCrm.contar.mockResolvedValueOnce(2);
		tarefasCrm.excluir.mockResolvedValueOnce({ quantidade: 2, concluir });
		const res = await pedir(op.delete, { params: { id: '6' }, query: { tarefas: '1' } });
		expect(res.statusCode).toBe(200);
		expect(tarefasCrm.excluir).toHaveBeenCalledWith(expect.anything(), [6], expect.anything());
		expect(concluir).toHaveBeenCalled();
		expect(res.corpo).toMatchObject({ tarefas: 2 });
		expect(res.corpo.message).toContain('2 tarefas excluídas junto');
		expect(gravou(/DELETE FROM principal\.crm_oportunidade WHERE/)).toHaveLength(1);
	});
});
