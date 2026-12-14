/*
 * Relatório de pagamentos (GET /relatorio_pagamentos, controllers/financeiro/relatorio_pagamentos.js), sem banco:
 * permissão 386.01, situações (normal e "Posição em"), filtros da tela, planos fora do resultado, visibilidade da
 * listagem de Pagamentos (fornecedores do colaborador, origem 143.07/162.01, aprovação + alçada), juros e multa pelo
 * serviço único (em aberto) ou gravados (pago), dados bancários, cheques, rateio na proporção, sintético e analítico.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), escape: (v) => `'${String(v).replace(/'/g, "''")}'` }));
jest.mock('../../utils/helper.util', () => ({ ehSupervisor: (s) => s === 'S', verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => false) }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/aprovacao_pagar', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../services/financeiro/alcada/motor', () => ({ titulosDoAprovador: jest.fn(async () => []) }));
jest.mock('../../controllers/financeiro/contas_pagar', () => ({ condicaoOrigem: jest.fn(async () => '') }));
jest.mock('../../services/financeiro/baixa/juros', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/juros');
	return { ...real, regras: jest.fn(async () => new Map([[1, { juros: 1, multa: 2, carencia: 0, tipo_juros: 'S', uteis: 'N' }]])) };
});
jest.mock('../../controllers/financeiro/relatorio_pagamentos_filtros', () => {
	const real = jest.requireActual('../../controllers/financeiro/relatorio_pagamentos_filtros');
	return { ...real, campos: () => ({ valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'numero', sql: 'ct_pagar.VALOR' } }), permitido: async () => () => true };
});
const db = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const aprovacaoPagar = require('../../utils/aprovacao_pagar');
const alcada = require('../../services/financeiro/alcada/motor');
const pagar = require('../../controllers/financeiro/contas_pagar');
const rp = require('../../controllers/financeiro/relatorio_pagamentos');

const { contexto, condicoes, montarTitulo, aplicarRateio, anexarCheques, cache } = rp._interno;
const semEspacos = (s) => String(s).replace(/\s+/g, ' ').trim();

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

const base = (o) => ({
	codigo: 1, filial: 1, documento: 'NF 10', parcela: 1, fornecedor: 10, fornecedor_razao: 'Aço Forte Indústria Ltda', fornecedor_fantasia: 'Aço Forte',
	fornecedor_documento: '', cel: '(00)0000-0000', fone: '(11) 3333-4444', fornecedor_credito: 0, banco: '001', banco_nome: 'Banco do Brasil',
	agencia: '1234', conta: '5678-9', titular: 'Aço Forte', chave_pix: '', comprador: 0, tipo_pagamento: 1, tipo_pagamento_nome: 'Boleto',
	plano_financeiro: 5, plano_financeiro_nome: 'Matéria-prima', centro_custo: 0, projeto: 0, atividade: 0, empresa_nome: 'Matriz',
	data_lancamento: '2026-01-01', vencimento: '2026-01-10', data_pagamento: null, data_perdido: null, liberado: 'S', provisao: 'N',
	valor: '1000', desconto: '0', juros_gravado: '0', multa_gravada: '0', valor_pago: '0', ...o,
});

const LINHAS = [
	base({}),
	base({ codigo: 2, documento: 'NF 11', vencimento: '2026-02-10', valor: '500' }),
	base({ codigo: 3, fornecedor: 20, fornecedor_razao: 'Beto Transportes', fornecedor_fantasia: '', documento: 'CT 12', valor: '300',
		data_pagamento: '2026-01-20', valor_pago: '310', juros_gravado: '6', multa_gravada: '4' }),
];

function mockBanco(linhas = LINHAS, rateio = [], cheques = []) {
	db.query.mockImplementation(async (sql) => {
		const s = semEspacos(sql);
		if (s.includes('FROM teste_principal.parametros')) return [{ v: 'R' }];
		if (s.includes('ct_rateio ra ')) return rateio;
		if (s.includes('contas_cheques')) return cheques;
		return linhas.map((l) => ({ ...l }));
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	cache.clear();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.permitidas.mockResolvedValue(null);
	fornecedorColaborador.condicao.mockResolvedValue('');
	aprovacaoPagar.condicao.mockResolvedValue('');
	alcada.titulosDoAprovador.mockResolvedValue([]);
	pagar.condicaoOrigem.mockResolvedValue('');
	mockBanco();
});

describe('contexto', () => {
	test('sem 386.01 responde 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const ctx = await contexto({ userId: 5, query: {} });
		expect(ctx.erro.status).toBe(403);
		expect(ctx.erro.corpo.message).toContain('386 - Relatório de pagamentos');
	});

	test('padrões: sintético, por fornecedor, só pendentes', async () => {
		const ctx = await contexto({ userId: 1, query: {} });
		expect(ctx.tipo).toBe('sintetico');
		expect(ctx.agrupar).toBe('fornecedor');
		expect(ctx.situacoes).toEqual(['pendentes']);
	});

	test('sem situação, datas invertidas ou empresa não liberada', async () => {
		expect((await contexto({ userId: 1, query: { situacoes: '' } })).erro.status).toBe(422);
		expect((await contexto({ userId: 1, query: { data_inicial: '2026-05-10', data_final: '2026-05-01' } })).erro.status).toBe(422);
		filiais.permitidas.mockResolvedValue([1]);
		expect((await contexto({ userId: 1, query: { filial: '2' } })).erro.status).toBe(403);
		expect((await contexto({ userId: 1, query: { filial: '1' } })).filiais).toEqual([1]);
	});

	test('filtro avançado inválido responde 422', async () => {
		const ctx = await contexto({ userId: 1, query: { avancado: '{"tipo":"grupo","operador":"e","itens":[{"campo":"xyz","operador":"igual","valor":"1"}]}' } });
		expect(ctx.erro.status).toBe(422);
	});

	test('sem 143.07 nem 162.01: nenhum título e aviso', async () => {
		pagar.condicaoOrigem.mockResolvedValue('1 = 0');
		const ctx = await contexto({ userId: 1, query: {} });
		expect(ctx.aviso).toContain('143.07');
		expect(semEspacos(condicoes(ctx).cond.join(' AND '))).toContain('1 = 0');
	});
});

describe('condições', () => {
	test('pendentes: sem pagamento e fora de perdido; planos fora do resultado ficam de fora', async () => {
		const { cond } = condicoes(await contexto({ userId: 1, query: {} }));
		const s = semEspacos(cond.join(' AND '));
		expect(s).toContain('IFNULL(ct_pagar.VALOR_PAGO, 0) = 0');
		expect(s).toContain('IFNULL(ct_pagar.DESCONTO, 0) <> IFNULL(ct_pagar.VALOR, 0)');
		expect(s).toContain("(pfp.CODIGO IS NULL OR pfp.TOTAL_RESULT = 'S')");
		expect(s).toContain('IFNULL(ct_pagar.AGRUP_DESTINO, 0) = 0');
	});

	test('posição em: lançados até a data e situação naquele dia', async () => {
		const { cond, repl } = condicoes(await contexto({ userId: 1, query: { posicao: '2026-01-15', situacoes: 'pagos' } }));
		const s = semEspacos(cond.join(' AND '));
		expect(repl.posicao).toBe('2026-01-15');
		expect(s).toContain('ct_pagar.DATA_LANCAMENTO <= :posicao');
		expect(s).toContain('ct_pagar.DATA_PGTO <= :posicao');
	});

	test('fornecedor, tipo de pagamento, empresas, competência e fora do resultado', async () => {
		filiais.permitidas.mockResolvedValue([1, 3]);
		const ctx = await contexto({ userId: 1, query: { fornecedor: '10', tipo_pagamento: '2', fora_resultado: 'S', tipo_data: 'competencia', data_inicial: '2026-01-15', data_final: '2026-01-31' } });
		const { cond, repl } = condicoes(ctx);
		const s = semEspacos(cond.join(' AND '));
		expect(s).toContain('ct_pagar.FORNECEDOR = :fornecedor');
		expect(s).toContain('ct_pagar.TIPO_PAGAMENTO = :tipo_pagamento');
		expect(s).toContain('ct_pagar.FILIAL IN (1,3)');
		expect(s).not.toContain('TOTAL_RESULT');
		expect(repl).toMatchObject({ fornecedor: 10, tipo_pagamento: 2, ini: '2026-01-01', fim: '2026-01-31' });
	});

	test('visibilidade: fornecedores do colaborador e aprovação com os títulos da alçada', async () => {
		fornecedorColaborador.condicao.mockResolvedValue(' AND ct_pagar.FORNECEDOR IN (10,20)');
		aprovacaoPagar.condicao.mockResolvedValue("(ct_pagar.LIBERADO_PAGAMENTO = 'S')");
		alcada.titulosDoAprovador.mockResolvedValue([7, 8]);
		const s = semEspacos(condicoes(await contexto({ userId: 1, query: {} })).cond.join(' AND '));
		expect(s).toContain('ct_pagar.FORNECEDOR IN (10,20)');
		expect(s).toContain("((ct_pagar.LIBERADO_PAGAMENTO = 'S') OR ct_pagar.CODIGO IN (7,8))");
	});
});

describe('títulos', () => {
	test('em aberto: juros e multa pelo serviço até a data; dados bancários numa linha', async () => {
		const ctx = await contexto({ userId: 1, query: {} });
		const regras = new Map([[1, { juros: 1, multa: 2, carencia: 0 }]]);
		const t = montarTitulo(base({}), ctx, regras, '2026-01-20');
		expect(t.situacao).toBe('pendente');
		expect(t.dias_atraso).toBe(10);
		expect(t.juros).toBe(100);
		expect(t.multa).toBe(20);
		expect(t.total_atualizado).toBe(1120);
		expect(t.fornecedor_telefone).toBe('(11) 3333-4444');
		expect(t.fornecedor_nome).toBe('Aço Forte Indústria Ltda');
		expect(t.fornecedor_sub).toBe('Aço Forte');
		expect(t.dados_bancarios).toBe('Banco 001 - Banco do Brasil · Ag. 1234 · Conta 5678-9 · Titular: Aço Forte');
		expect(t.aprovado_texto).toBe('Sim');
	});

	test('pago: juros e multa gravados; na posição anterior ao pagamento volta a ficar em aberto', async () => {
		const ctx = await contexto({ userId: 1, query: {} });
		const t = montarTitulo(LINHAS[2], ctx, new Map(), '2026-12-11');
		expect(t.situacao).toBe('pago');
		expect(t.juros).toBe(6);
		expect(t.multa).toBe(4);
		const ctxPos = await contexto({ userId: 1, query: { posicao: '2026-01-15', situacoes: 'pendentes' } });
		const p = montarTitulo(LINHAS[2], ctxPos, new Map(), '2026-01-15');
		expect(p.situacao).toBe('pendente');
		expect(p.valor_pago).toBe(0);
	});

	test('perdido: sem juros; nome fantasia em destaque com nome=F', async () => {
		const ctx = await contexto({ userId: 1, query: { nome: 'F' } });
		const t = montarTitulo(base({ data_perdido: '2026-03-01' }), ctx, new Map([[1, { juros: 1, multa: 2 }]]), '2026-04-01');
		expect(t.situacao).toBe('perdido');
		expect(t.juros).toBe(0);
		expect(t.fornecedor_nome).toBe('Aço Forte');
		expect(t.fornecedor_sub).toBe('Aço Forte Indústria Ltda');
	});

	test('cheques emitidos ligados ao título', async () => {
		const ctx = await contexto({ userId: 1, query: {} });
		const t = montarTitulo(base({}), ctx, new Map(), '2026-01-05');
		mockBanco(LINHAS, [], [{ titulo: 1, numero: '000123', valor: 1000, conta: 'Banco X' }]);
		await anexarCheques([t]);
		expect(t.cheques).toContain('Nº 000123');
		expect(t.cheques).toContain('(Banco X)');
	});

	test('rateio: título dividido na proporção das linhas, centro/plano refeito', async () => {
		const ctx = await contexto({ userId: 1, query: {} });
		const t = montarTitulo(base({}), ctx, new Map(), '2026-01-05');
		mockBanco(LINHAS, [
			{ titulo: 1, plano: 7, centro: 2, projeto: 0, atividade: 0, valor: 600, percentual: 60, plano_nome: 'Serviços', centro_nome: 'Comercial' },
			{ titulo: 1, plano: 8, centro: 3, projeto: 0, atividade: 0, valor: 400, percentual: 40, plano_nome: 'Insumos', centro_nome: 'Fábrica' },
		]);
		const partes = await aplicarRateio([t]);
		expect(partes).toHaveLength(2);
		expect(partes.map((p) => p.valor)).toEqual([600, 400]);
		expect(partes.map((p) => p.centro_plano_nome)).toEqual(['Comercial / Serviços', 'Fábrica / Insumos']);
	});
});

describe('listar', () => {
	test('sintético por fornecedor com participação e gráfico', async () => {
		const res = resposta();
		await rp.listar({ userId: 1, query: { situacoes: 'pagos,pendentes' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(2);
		expect(res.corpo.data.map((g) => g.nome)).toEqual(['Aço Forte Indústria Ltda', 'Beto Transportes']);
		expect(res.corpo.data[0].titulos).toBe(2);
		expect(res.corpo.resumo.valor).toBe(1800);
		const soma = res.corpo.data.reduce((s, g) => s + g.participacao, 0);
		expect(Math.round(soma)).toBe(100);
	});

	test('analítico: títulos na ordem dos grupos, com os subtotais', async () => {
		const res = resposta();
		await rp.listar({ userId: 1, query: { tipo: 'analitico', situacoes: 'pagos,pendentes' } }, res);
		expect(res.corpo.data.map((t) => t.codigo)).toEqual([1, 2, 3]);
		expect(res.corpo.subtotais['10'].valor).toBe(1500);
	});

	test('por data de pagamento: os não pagos num grupo próprio', async () => {
		const res = resposta();
		await rp.listar({ userId: 1, query: { agrupar: 'data_pagamento', situacoes: 'pagos,pendentes' } }, res);
		expect(res.corpo.data.map((g) => g.nome)).toContain('(Não pago)');
	});

	test('aviso de visibilidade vai na resposta', async () => {
		pagar.condicaoOrigem.mockResolvedValue('1 = 0');
		mockBanco([]);
		const res = resposta();
		await rp.listar({ userId: 1, query: {} }, res);
		expect(res.corpo.aviso).toContain('143.07');
	});
});

describe('rateio nas condições (ajuste de 12/12/2026)', () => {
	const rt = jest.requireActual('../../services/financeiro/relatorio_titulos');
	const RATEIO = [
		{ id: 51, titulo: 1, plano: 7, centro: 2, projeto: 0, atividade: 0, valor: 600, percentual: 60, plano_nome: 'Serviços', centro_nome: 'Comercial' },
		{ id: 52, titulo: 1, plano: 8, centro: 3, projeto: 0, atividade: 0, valor: 400, percentual: 40, plano_nome: 'Insumos', centro_nome: 'Fábrica' },
	];

	test('consulta junta as linhas do rateio e os planos fora do resultado olham o plano da parte', async () => {
		const ctx = await contexto({ userId: 1, query: {} });
		const s = semEspacos(rp._interno.sqlTitulos(ctx, 'N').sql);
		expect(s).toContain('rta.ID rateio_id');
		expect(s).toContain('LEFT JOIN `teste_financeiro`.ct_rateio rta ON rta.PAGAR_ID = ct_pagar.CODIGO');
		expect(s).toContain("(pfp.CODIGO IS NULL OR pfp.TOTAL_RESULT = 'S')");
	});

	test('filtro avançado por plano, centro e projeto usa a classificação da parte do rateio', () => {
		const campos = rt.camposPorParte({
			plano_financeiro: { rotulo: 'Plano', tipo: 'lista', sql: 'ct_pagar.CENTRO_CUSTO', emLista: () => 'x' },
			centro_custo: { rotulo: 'Centro', tipo: 'lista', sql: 'ct_pagar.DEPART' },
			valor: { rotulo: 'Valor', tipo: 'numero', sql: 'ct_pagar.VALOR' },
		}, rt.sqlPartes('ct_pagar', 'PAGAR_ID'));
		expect(campos.plano_financeiro.sql).toBe('IF(rta.ID IS NULL OR IFNULL(rta.PLANO_ID, 0) = 0, ct_pagar.CENTRO_CUSTO, rta.PLANO_ID)');
		expect(campos.plano_financeiro.emLista).toBeUndefined();
		expect(campos.centro_custo.sql).toBe('IF(rta.ID IS NULL, ct_pagar.DEPART, IFNULL(rta.CENTROCUSTO_ID, 0))');
		expect(campos.valor.sql).toBe('ct_pagar.VALOR');
		expect(campos.projeto).toBeUndefined();
	});

	test('juntarPartes: um título por código, com as linhas do rateio que atenderam', () => {
		const { linhas, atende } = rt.juntarPartes([{ codigo: 1, rateio_id: 52 }, { codigo: 2, rateio_id: null }, { codigo: 1, rateio_id: 51 }]);
		expect(linhas.map((l) => l.codigo)).toEqual([1, 2]);
		expect(linhas[0].rateio_id).toBeUndefined();
		expect([...atende.get(1)]).toEqual([52, 51]);
		expect(atende.get(2).size).toBe(0);
	});

	test('agrupado pelo plano, só a parte que atende entra; o título sem rateio fica inteiro', async () => {
		mockBanco([{ ...base({}), rateio_id: 52 }, { ...base({ codigo: 2, documento: 'NF 11', valor: '500' }), rateio_id: null }], RATEIO);
		const res = resposta();
		await rp.listar({ userId: 1, query: { agrupar: 'plano_financeiro' } }, res);
		const porPlano = Object.fromEntries(res.corpo.data.map((g) => [g.nome, g.valor]));
		expect(porPlano).toEqual({ Insumos: 400, 'Matéria-prima': 500 });
		expect(res.corpo.data.find((g) => g.nome === 'Insumos').com_rateio).toBe(true);
		expect(res.corpo.data.find((g) => g.nome === 'Matéria-prima').com_rateio).toBeUndefined();
	});

	test('agrupado pelo fornecedor, o título fica numa linha com o valor das partes que atendem', async () => {
		mockBanco([{ ...base({}), rateio_id: 52 }], RATEIO);
		const res = resposta();
		await rp.listar({ userId: 1, query: { tipo: 'analitico', agrupar: 'fornecedor' } }, res);
		expect(res.corpo.data).toHaveLength(1);
		expect(res.corpo.data[0].valor).toBe(400);
		expect(res.corpo.data[0].rateio_percentual).toBe(40);
	});

	test('todas as partes atendem: agrupado pelo fornecedor o título fica inteiro', async () => {
		mockBanco([{ ...base({}), rateio_id: 51 }, { ...base({}), rateio_id: 52 }], RATEIO);
		const res = resposta();
		await rp.listar({ userId: 1, query: { tipo: 'analitico', agrupar: 'fornecedor' } }, res);
		expect(res.corpo.data.map((t) => t.valor)).toEqual([1000]);
	});

	test('listagem de Pagamentos acha o título pelo plano, centro ou projeto do rateio', () => {
		const campos = jest.requireActual('../../controllers/financeiro/contas_pagar_filtros').campos();
		const plano = semEspacos(campos.plano_financeiro.emLista(':fa0'));
		expect(plano).toBe('(ct_pagar.CENTRO_CUSTO IN (:fa0) OR EXISTS (SELECT 1 FROM `teste_financeiro`.ct_rateio rl WHERE rl.PAGAR_ID = ct_pagar.CODIGO AND IFNULL(rl.AGRUP_DESTINO, 0) = 0 AND rl.PLANO_ID IN (:fa0)))');
		expect(campos.centro_custo.emLista(':fa1')).toContain('rl.CENTROCUSTO_ID IN (:fa1)');
		expect(campos.projeto.emLista(':fa2')).toContain('rl.PROJETO_ID IN (:fa2)');
	});
});
