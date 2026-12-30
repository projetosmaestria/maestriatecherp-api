/*
 * Etapa 3b das oportunidades do CRM: a gravação única do formulário de Vendas (POST/PUT /pedidos_venda,
 * controllers/vendas/pedido_venda_gravacao.js) aceita
 *  - no cabeçalho crm (oportunidade), evento, midia e campanha: códigos conferidos (422 com a lista quando não existem),
 *    gravados em cad_orca.CRM/EVENTO/MIDIA/CAMPANHA; ausentes, a inclusão não grava (0 do banco) e a alteração mantém;
 *  - nos produtos a unidade (sigla e/ou item_unid): precisa ser uma unidade do produto (422), quantidade inteira em
 *    unidade não fracionável, preço do cliente nessa unidade e pro_orca com UNIDADE/ITEM_UNID/FATOR_* dela;
 *  - criarPedido(req, corpo, { antesDeGravar, depoisDeGravar }): a mesma inclusão sem res, com os ganchos na transação.
 * Sem banco: roteador de SQL falso e modelos simulados.
 * Rodar: npx jest test/vendas/pedido_venda_crm_unidade.test.js
 */

process.env.SECRET = process.env.SECRET || 'segredo-de-teste';

const banco = { regras: [], gravacoes: [], id: 500 };
const quando = (padrao, resposta) => banco.regras.unshift([padrao, resposta]);
const gravados = (padrao) => banco.gravacoes.filter((g) => padrao.test(g.sql));
jest.mock('../../services/vendas/conta_corrente_vendedor/aprovacao', () => ({ valorAprovado: jest.fn(async () => 0), foto: jest.fn(async () => null), conferirEdicao: jest.fn(async () => 0) }));
jest.mock('../../services/vendas/conta_corrente_vendedor/saldo', () => ({ ...jest.requireActual('../../services/vendas/conta_corrente_vendedor/saldo'), contexto: jest.fn(async () => ({ usa: false, empresa: {} })), lerItens: jest.fn(async () => []) }));
jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (cb) => cb({ tx: true })),
	query: jest.fn(async (sql, opcoes = {}) => {
		const repl = opcoes.replacements || {};
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) {
			banco.gravacoes.push({ sql, repl });
			return opcoes.type === 'INSERT' ? [banco.id++] : [];
		}
		const r = banco.regras.find(([p]) => p.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
	}),
	QueryTypes: { SELECT: 'SELECT', INSERT: 'INSERT' },
}));
jest.mock('sequelize', () => ({ ...jest.requireActual('sequelize'), QueryTypes: { SELECT: 'SELECT', INSERT: 'INSERT' } }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
	ehSupervisor: () => false,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', config: () => '',
	porEmpresa: (criar) => { const v = criar(); return () => v; },
}));
jest.mock('../../services/vendas/comissao_motor/pedido_vendedores', () => ({
	gravarVendedores: jest.fn(async () => ({ criados: 1, trocado: null })), avisoComissao: jest.fn(async () => ''),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({
	visivel: jest.fn(async () => true), validar: jest.fn(async () => {}), preencherPadroes: jest.fn(async () => {}),
	avisoOrcamentoAberto: jest.fn(async () => ''), regrasTela: jest.fn(async () => ({})),
}));
jest.mock('../../services/precos', () => ({ bloqueio: { conferir: jest.fn(async () => []) } }));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({
	...jest.requireActual('../../services/fiscal/tributacao/transacao_venda'),
	codigoDoParametro: jest.fn(async () => 0), validar: jest.fn(async () => []),
}));
jest.mock('../../services/fiscal/tributacao', () => {
	class ErroCalculo extends Error {}
	return {
		ErroCalculo,
		calcular: jest.fn(async () => ({ cabecalho: { consumidorFinal: 'N', presenca: 1 }, produtos: { itens: [], totais: {} }, servicos: null, total: { total: 0 }, avisos: [] })),
	};
});
jest.mock('../../services/vendas/pedido_impostos', () => ({
	...jest.requireActual('../../services/vendas/pedido_impostos'),
	entradaDoCalculo: jest.fn(() => ({})), cabecalhoImpostos: jest.fn(() => ({})),
	totalGeral: jest.fn(({ totaisItens }) => (totaisItens ? totaisItens.TOTAL_PRODUTOS - totaisItens.DESC_PROD : 0)),
}));
jest.mock('../../services/vendas/pedido_versao', () => ({ calcular: jest.fn(async () => ({ versao: 'v1' })), conferir: jest.fn(async () => null) }));
jest.mock('../../services/vendas/custo_item_venda', () => ({
	carregar: jest.fn(async () => ({ produtos: new Map(), servicos: new Map(), indice: 1 })),
	custoDoItem: jest.fn(() => ({ custo_medio: 0, ult_custo: 0 })),
}));

const helper = require('../../utils/helper.util');
const gravacao = require('../../controllers/vendas/pedido_venda_gravacao');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: { id: 10 }, body: {}, headers: {}, ...req }, res);
	return res;
};

const COLUNAS = {
	parametros: ['APLICAR_DESCONTO_CLIENTE', 'PROM_DIRETA', 'INDICE', 'DESCONTO_ACIMA_MAX_SUPERVISOR'],
	cad_clie: ['PERC_DESC', 'PERC_ACRESC', 'VAL_FATOR'],
	cad_fpgt: ['DESCONTO', 'ACRESCIMO', 'DESC_MAXIMO'],
	cad_prod: ['INDEXADO', 'USAR_DESC'],
	prod_tabprecos: ['PRECO_MINIMO', 'PRECO_MINIMO_PROMOCAO', 'PROMOCIONAL_MARCADO'],
	empresas: ['DECIMAL_PROD_UNIT_VENDAS', 'DECIMAL_PROD_UNIT'],
	cad_orca: ['TIPO', 'SITUACAO', 'FILIAL', 'CLIENTE', 'VENDEDOR', 'SETOR', 'OBSERVACOES', 'OBSERVACOES2', 'CRM', 'EVENTO', 'MIDIA', 'CAMPANHA',
		'TOTAL_PRODUTOS', 'DESC_PROD', 'TOTAL_GERAL', 'TABELA_PRECO_ID', 'FORMA_PAGAMENTO'],
	pro_orca: ['ORCAMENTO', 'SEQUENCIA', 'PRODUTO', 'QUANTIDADE', 'UNITARIO', 'DESCONTO', 'TOTAL_LIQ', 'TABELA', 'UNIDADE', 'ITEM_UNID', 'FATOR_VAL',
		'FATOR_QTDE', 'UNIT_ORIG', 'PRECO_TABELA', 'TOTAL_MINIMO'],
};

let negadas;
let existentes;
let unidades;
let itensGravados;
beforeEach(() => {
	jest.clearAllMocks();
	banco.regras = [];
	banco.gravacoes = [];
	negadas = [];
	// Códigos que existem: oportunidade 14, evento 2, mídia 1, campanha 3 (e o resto do cadastro)
	existentes = { crm_oportunidade: [14], crm_eventos: [2], crm_midias: [1], crm_campanhas: [3] };
	// Produto 4: UN (item 1, fator 1, padrão de saída) e CX com 12 (item 2, não fracionável)
	unidades = [{ p: 4, item: 1, sigla: 'UN', fv: 1, fq: 1, fr: 'S', ps: 'S' }, { p: 4, item: 2, sigla: 'CX', fv: 12, fq: 12, fr: 'N', ps: 'N' }];
	itensGravados = [];
	helper.verificarPermissao.mockImplementation(async (codigo) => !negadas.includes(codigo));
	quando(/information_schema\.COLUMNS/, (r) => (COLUNAS[r.tabela] || []).map((c) => ({ c, COLUMN_NAME: c })));
	quando(/FROM teste_principal\.parametros/, [{ adc: 'I', prom: 'S', indice: 0, sup: 'S' }]);
	quando(/FROM teste_publico\.cad_clie c WHERE/, [{ pd: 0, pa: 0, vf: 0 }]);
	quando(/FROM teste_principal\.empresas e WHERE/, [{ v: 2, u: 2 }]);
	quando(/FROM teste_publico\.cad_prod p WHERE p\.CODIGO IN/, [{ c: 4, i: 'N', u: 'N' }]);
	// Unidades do produto (serviço de preço e resolverUnidades: a mesma tabela)
	quando(/FROM teste_publico\.unid_prod/, () => unidades);
	// Preço de tabela por unidade base: 10,00 (na CX, × 12 = 120,00)
	quando(/FROM teste_publico\.prod_tabprecos t WHERE/, [{ p: 4, tab: 1, preco: 10, promo: 0, pm: 'N', vp: null, pmin: 0, pminp: 0 }]);
	quando(/FROM teste_publico\.tab_precos WHERE CODIGO IN/, [{ c: 1, d: 'Varejo' }]);
	quando(/FROM teste_publico\.tab_precos WHERE PADRAO = 'S'/, [{ c: 1, d: 'Varejo' }]);
	quando(/SELECT 1 FROM teste_/, (r, sql) => {
		const tabela = Object.keys(existentes).find((t) => new RegExp(`\\.${t} WHERE`).test(sql));
		if (tabela) return existentes[tabela].includes(Number(r.codigo)) ? [{ 1: 1 }] : [];
		return [{ 1: 1 }];
	});
	quando(/SELECT CODIGO c FROM teste_publico\.cad_prod WHERE CODIGO IN/, [{ c: 4 }]);
	// Alteração (PUT): registro em aberto e itens gravados
	quando(/AS faturado/, () => [{ codigo: 10, tipo: '1', situacao: 'EA', filial: 1, setor: 1, vendedor: 3, faturado: 0, separado: 0, separacao: 'N', linhas: 1, contrato_pai: null, data_pedido: null }]);
	quando(/SELECT FILIAL, CLIENTE, CONTATO, FRETE/, [{ FILIAL: 1, CLIENTE: 7, CONTATO: '', FRETE: 'C', TRANSPORTADORA: 0, TIPO_PEDIDO: 0, ID_INTERNA: '', DEPART: 0, TRANSACAO: 0, TABELA_PRECO_ID: 1 }]);
	quando(/SELECT CLIENTE cliente, TABELA_PRECO_ID tabela FROM teste_principal\.cad_orca/, [{ cliente: 7, tabela: 1 }]);
	quando(/FROM teste_principal\.pro_orca WHERE ORCAMENTO = :c/, () => itensGravados);
	quando(/FROM teste_principal\.pro_orca WHERE ORCAMENTO = :codigo/, () => itensGravados);
	quando(/SELECT VALOR_FRETE, VALOR_SEGURO/, [{ VALOR_FRETE: 0, VALOR_SEGURO: 0, OUTRAS_DESPESAS: 0, ADIC_FINANCEIRO: 0, FORMA_PAGAMENTO: 0, FILIAL: 1, CLIENTE: 7, FRETE: 'C', TRIBUTOS: 'S', TRANSACAO: 0 }]);
});

const corpo = (extra = {}, produto = {}) => ({
	filial_id: 1, cliente_id: 7, vendedor_id: 3, setor_id: 1, tabela_id: 1,
	produtos: [{ sequencia: 1, produto: 4, quantidade: 2, ...produto }],
	...extra,
});
const insertCadOrca = () => gravados(/INSERT INTO teste_principal\.cad_orca/);
const insertProOrca = () => gravados(/INSERT INTO teste_principal\.pro_orca /);

describe('gravação: crm, evento, mídia e campanha', () => {
	test('POST com os quatro códigos: confere e grava em cad_orca', async () => {
		const res = await pedir(gravacao.criar, { body: corpo({ crm: 14, evento: 2, midia: 1, campanha: 3 }) });
		expect(res.statusCode).toBe(201);
		expect(insertCadOrca()[0].repl).toEqual(expect.objectContaining({ CRM: 14, EVENTO: 2, MIDIA: 1, CAMPANHA: 3 }));
	});

	test('POST sem eles: não entram no INSERT (o banco grava 0, como o desktop)', async () => {
		const res = await pedir(gravacao.criar, { body: corpo() });
		expect(res.statusCode).toBe(201);
		const repl = insertCadOrca()[0].repl;
		expect(repl.CRM).toBeUndefined();
		expect(repl.EVENTO).toBeUndefined();
	});

	test('códigos que não existem: 422 com a lista e nada gravado', async () => {
		const res = await pedir(gravacao.criar, { body: corpo({ crm: 99, evento: 98, midia: 97, campanha: 96 }) });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining([
			'A oportunidade 99 não existe.', 'O evento 98 não existe.', 'A mídia 97 não existe.', 'A campanha 96 não existe.',
		]));
		expect(insertCadOrca()).toHaveLength(0);
	});

	test('PUT sem os campos mantém o gravado; com eles, atualiza', async () => {
		itensGravados = [{ s: 1, p: 4, q: 2, u: 10, d: 0, t: 1, iu: 1, fv: 1, sep: 0, mov: 0, fat: 0 }];
		let res = await pedir(gravacao.alterar, { body: { observacoes: 'Nova' } });
		expect(res.statusCode).toBe(200);
		const atualizacoes = gravados(/UPDATE teste_principal\.cad_orca SET/);
		expect(atualizacoes.some((g) => /`CRM`|`EVENTO`/.test(g.sql))).toBe(false);
		banco.gravacoes = [];
		res = await pedir(gravacao.alterar, { body: { crm: 14 } });
		expect(res.statusCode).toBe(200);
		expect(gravados(/UPDATE teste_principal\.cad_orca SET/).some((g) => g.repl.CRM === 14)).toBe(true);
	});
});

describe('gravação: unidade do produto', () => {
	test('unidade CX do produto: preço do cliente na CX (12 × 10,00) e pro_orca com UNIDADE/ITEM_UNID/FATOR_* dela', async () => {
		const res = await pedir(gravacao.criar, { body: corpo({}, { unidade: 'cx' }) });
		expect(res.statusCode).toBe(201);
		const [item] = insertProOrca();
		expect(item.repl).toEqual(expect.objectContaining({ UNIDADE: 'CX', ITEM_UNID: 2, FATOR_VAL: 12, FATOR_QTDE: 12, UNITARIO: 120, QUANTIDADE: 2 }));
	});

	test('sem unidade no corpo: a de venda padrão (comportamento de antes)', async () => {
		const res = await pedir(gravacao.criar, { body: corpo() });
		expect(res.statusCode).toBe(201);
		expect(insertProOrca()[0].repl).toEqual(expect.objectContaining({ UNIDADE: 'UN', ITEM_UNID: 1, FATOR_VAL: 1, UNITARIO: 10 }));
	});

	test('unidade que não é do produto: 422 com as unidades dele e nada gravado', async () => {
		const res = await pedir(gravacao.criar, { body: corpo({}, { unidade: 'KG' }) });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining(['A unidade KG não é uma unidade do produto 4 (item 1); use UN, CX.']));
		expect(insertCadOrca()).toHaveLength(0);
	});

	test('item_unid e sigla que não batem: 422; unidade não fracionável com quantidade quebrada: 422', async () => {
		let res = await pedir(gravacao.criar, { body: corpo({}, { unidade: 'UN', item_unid: 2 }) });
		expect(res.statusCode).toBe(422);
		res = await pedir(gravacao.criar, { body: corpo({}, { unidade: 'CX', quantidade: 1.5 }) });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.join(' ')).toMatch(/deve ser um número inteiro: a unidade CX não é fracionável/);
	});

	test('PUT trocando a unidade do item gravado: atualiza UNIDADE/ITEM_UNID; separado/faturado não troca', async () => {
		itensGravados = [{ s: 1, p: 4, q: 2, u: 10, d: 0, t: 1, iu: 1, fv: 1, sep: 0, mov: 0, fat: 0 }];
		let res = await pedir(gravacao.alterar, { body: { produtos: [{ sequencia: 1, produto: 4, quantidade: 2, unidade: 'CX' }] } });
		expect(res.statusCode).toBe(200);
		const upd = gravados(/UPDATE teste_principal\.pro_orca SET/);
		expect(upd[0].repl).toEqual(expect.objectContaining({ UNIDADE: 'CX', ITEM_UNID: 2, FATOR_QTDE: 12, UNITARIO: 120 }));
		itensGravados = [{ s: 1, p: 4, q: 2, u: 10, d: 0, t: 1, iu: 1, fv: 1, sep: 2, mov: 0, fat: 0 }];
		banco.gravacoes = [];
		res = await pedir(gravacao.alterar, { body: { produtos: [{ sequencia: 1, produto: 4, quantidade: 2, unidade: 'CX' }] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.join(' ')).toMatch(/unidade do produto 4 \(item 1\) não pode ser trocada/);
	});
});

describe('criarPedido (a inclusão sem res, usada pelo "Gerar orçamento" da oportunidade)', () => {
	test('201 com o código; os ganchos rodam na transação, o depois com o id', async () => {
		const antes = jest.fn(async () => {});
		const depois = jest.fn(async () => {});
		const r = await gravacao.criarPedido({ userId: 3, body: {}, headers: {} }, corpo({ crm: 14 }), { antesDeGravar: antes, depoisDeGravar: depois });
		expect(r.status).toBe(201);
		expect(antes).toHaveBeenCalledWith({ tx: true });
		expect(depois).toHaveBeenCalledWith({ tx: true }, r.corpo.codigo);
		expect(insertCadOrca()[0].repl.CRM).toBe(14);
	});

	test('antesDeGravar recusa com resposta própria: devolvida e nada gravado', async () => {
		const r = await gravacao.criarPedido({ userId: 3, body: {}, headers: {} }, corpo(), {
			antesDeGravar: async () => { throw Object.assign(new Error('x'), { resposta: { status: 409, corpo: { message: 'Já gerou.' } } }); },
		});
		expect(r).toEqual({ status: 409, corpo: { message: 'Já gerou.' } });
		expect(insertCadOrca()).toHaveLength(0);
	});

	test('regra de preço barra (unitário diferente sem 017.61): 422 da gravação, sem chamar os ganchos', async () => {
		negadas = ['017.61'];
		const depois = jest.fn();
		const r = await gravacao.criarPedido({ userId: 3, body: {}, headers: {} }, corpo({}, { unitario: 9 }), { depoisDeGravar: depois });
		expect(r.status).toBe(422);
		expect(r.corpo.erros.join(' ')).toMatch(/017\.61/);
		expect(depois).not.toHaveBeenCalled();
		expect(insertCadOrca()).toHaveLength(0);
	});
});

describe('conta corrente do vendedor na gravação', () => {
	const saldo = require('../../services/vendas/conta_corrente_vendedor/saldo');
	const contexto = (empresa = {}) => ({
		usa: true, ativa: true, lanca: true, tabelas: null, percentual_forma: 0, empresa: { CCV_VALOR_INFERIOR_TABELA: 'S', ...empresa },
		vendedor: { codigo: 3, saldo: -150, limite: 100, grava_negativo: false },
	});
	const abaixo = [{ produto: 4, quantidade: 2, unitario: 8, preco_tabela: 10, desconto: 0, fator_val: 1, fator_qtde: 1, tabela_preco: 1, aprovado: 'A' }];
	afterEach(() => { saldo.contexto.mockImplementation(async () => ({ usa: false, empresa: {} })); saldo.lerItens.mockImplementation(async () => []); });

	test('inclusão com frete que exige FOB: 422 antes do INSERT (não gasta número)', async () => {
		saldo.contexto.mockImplementation(async () => contexto({ CCV_VALIDAR_FRETE_FOB: 'S', CCV_VALOR_MINIMO_ISENCAO_FRETE: 5000 }));
		const res = await pedir(gravacao.criar, { body: corpo({ frete: 'C' }) });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.join(' ')).toMatch(/FOB/);
		expect(insertCadOrca()).toHaveLength(0);
	});
	test('alteração além do limite: 422 sem supervisor; supervisor confirma e grava', async () => {
		itensGravados = [{ s: 1, p: 4, q: 2, u: 10, d: 0, t: 1, iu: 1, fv: 1, sep: 0, mov: 0, fat: 0 }];
		saldo.contexto.mockImplementation(async () => contexto());
		saldo.lerItens.mockImplementation(async () => abaixo);
		const alterar = (extra = {}, quem = {}) => pedir(gravacao.alterar, { ...quem, body: { observacoes: 'Nova', ...extra } });
		let res = await alterar();
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.join(' ')).toMatch(/Só um supervisor/);
		res = await alterar({}, { restrito: true });
		expect(res.statusCode).toBe(422);
		expect(res.corpo).toMatchObject({ codigo: 'confirmar_travas', confirmacoes: [{ chave: 'limite_vendedor' }] });
		res = await alterar({ confirmacoes: ['limite_vendedor'] }, { restrito: true });
		expect(res.statusCode).toBe(200);
	});
});

describe('token de integração: ordem de serviço do cliente (tipo 3) só nas empresas liberadas ao usuário dele', () => {
	const integracao = { id: 5, descricao: 'Oficina' };
	const liberar = (...empresas) => quando(/FROM teste_principal\.usuario_filial/, empresas.map((f) => ({ f })));
	const os = () => corpo({ tipo: 3 });

	test('empresa não liberada: 403 e nada gravado', async () => {
		liberar(2);
		const res = await pedir(gravacao.criar, { body: os(), integracao });
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ codigo: 'empresa_nao_liberada' });
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('empresa liberada, ou usuário supervisor: grava a OS', async () => {
		liberar(1);
		const res = await pedir(gravacao.criar, { body: os(), integracao });
		expect(res.statusCode).toBe(201);
		expect(insertCadOrca()[0].repl.TIPO).toBe('3');
		liberar();
		expect((await pedir(gravacao.criar, { body: os(), integracao, supervisor: 'S' })).statusCode).toBe(201);
	});

	test('sem a 017.05: 403 e nada gravado', async () => {
		negadas = ['017.05'];
		liberar(1);
		const res = await pedir(gravacao.criar, { body: os(), integracao });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/017\.05/);
		expect(banco.gravacoes).toHaveLength(0);
	});
});
