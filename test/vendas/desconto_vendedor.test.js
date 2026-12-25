/*
 * Desconto máximo do vendedor (services/vendas/desconto_vendedor.js; parâmetros da empresa desconto_vendedor_ativo e
 * desconto_vendedor_maximo em Empresas > Parâmetros da empresa > Vendas):
 *  - cálculo do desconto do item sobre o preço do cliente (os automáticos não contam; desconto geral e unitário menor contam);
 *  - parâmetro desligado / sem o script = nada muda;
 *  - PUT /pedidos_venda/:id com finalizar: 422 { codigo: 'autorizacao_desconto' } sem autorização e nada gravado; com a
 *    autorização (até o %, do usuário e do orçamento) finaliza e a auditoria diz quem autorizou; salvar sem finalizar
 *    passa com o aviso; quem tem a 017.14 não tem o limite;
 *  - POST /pedidos_venda/autorizacao_desconto: 403 sem 017.11 e para quem não pode autorizar, 422 campos e senha errada,
 *    409 com o parâmetro desligado, código assinado e auditoria.
 *  Sem 404 próprio: a visibilidade do registro é a da gravação (coberta em pedido_venda_versao/orcamento_defeitos).
 * Sem banco: roteador de SQL falso e modelos simulados.
 * Rodar: npx jest test/vendas/desconto_vendedor.test.js
 */

process.env.SECRET = process.env.SECRET || 'segredo-de-teste';

const banco = { regras: [], gravacoes: [], id: 7000 };
const quando = (padrao, resposta) => banco.regras.unshift([padrao, resposta]);
const gravados = (padrao) => banco.gravacoes.filter((g) => padrao.test(g.sql));
jest.mock('../../services/vendas/conta_corrente_vendedor/saldo', () => ({ contexto: jest.fn(async () => ({ usa: false, empresa: {} })), exigeFob: () => '' }));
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
// Vendedores e comissão do pedido (decisão 12): têm teste próprio (pedido_vendedores.test.js)
jest.mock('../../services/vendas/comissao_motor/pedido_vendedores', () => ({
	gravarVendedores: jest.fn(async () => ({ criados: 0, trocado: null })), calcularComissao: jest.fn(async () => ({ calculada: false, avisos: [] })), avisoComissao: jest.fn(async () => ''),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
// Bloqueio do cliente (travas do orçamento): coberto em pedido_venda_travas.test.js
jest.mock('../../services/vendas/bloqueio_venda/conferencia', () => ({ conferirEtapa: jest.fn(async () => ({ bloqueado: false, aviso: false, motivos: [] })) }));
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
jest.mock('../../services/vendas/colaborador_acesso', () => ({ verificarLogin: jest.fn() }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const acesso = require('../../services/vendas/colaborador_acesso');
const descontoVendedor = require('../../services/vendas/desconto_vendedor');
const precos = require('../../controllers/vendas/pedido_venda_precos');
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
	cad_orca: ['OBSERVACOES', 'TOTAL_PRODUTOS', 'DESC_PROD', 'TOTAL_SERVICOS', 'DESC_SERV', 'TOTAL_GERAL', 'QTDE_PARCELAS', 'SITUACAO', 'CONTATO',
		'DATA_PEDIDO', 'HORA_PEDIDO', 'DATA_APROV', 'HORA_APROV'],
};

let negadas;
let custoCadastro;
let parametro;
let itens;
beforeEach(() => {
	jest.clearAllMocks();
	banco.regras = [];
	banco.gravacoes = [];
	negadas = ['017.14'];
	custoCadastro = 60;
	// Limite de 3% ligado na empresa 1
	parametro = [{ a: 'S', m: '3.00' }];
	// Item gravado: 2 × 95 (preço do cliente) com 9,50 de desconto = 5% do vendedor
	itens = [{ s: 1, p: 4, q: 2, u: 95, d: 9.5, t: 1, iu: 1, fv: 1, sep: 0, mov: 0, fat: 0 }];
	helper.verificarPermissao.mockImplementation(async (codigo) => !negadas.includes(codigo));
	quando(/information_schema\.COLUMNS/, (r) => (COLUNAS[r.tabela] || []).map((c) => ({ c, COLUMN_NAME: c })));
	quando(/FROM teste_principal\.empresa_parametros WHERE empresa_id/, () => parametro);
	// Preço: tabela 100, cliente 7 com 5% de desconto no preço (= 95), forma 3 com 10% de desconto máximo
	quando(/FROM teste_principal\.parametros/, [{ adc: 'I', prom: 'S', indice: 0, sup: 'S' }]);
	quando(/FROM teste_publico\.cad_clie c WHERE/, [{ pd: 5, pa: 0, vf: 0 }]);
	quando(/FROM teste_publico\.cad_fpgt f WHERE/, [{ codigo: 3, descricao: '30/60', d: 0, a: 0, m: 10 }]);
	quando(/FROM teste_principal\.empresas e WHERE/, [{ v: 2, u: 2 }]);
	quando(/FROM teste_publico\.cad_prod p WHERE p\.CODIGO IN/, [{ c: 4, i: 'N', u: 'N' }]);
	quando(/FROM teste_publico\.unid_prod WHERE PRODUTO IN/, [{ p: 4, item: 1, sigla: 'UN', fv: 1, ps: 'S' }]);
	// Custo do cadastro: sem ele, finalizar pediria a confirmação de custo zerado (travas do orçamento)
	quando(/CUSTO_MEDIO cm, ULT_CUSTO/, () => [{ c: 4, cm: custoCadastro, uc: custoCadastro, ix: 'N' }]);
	quando(/FROM teste_publico\.prod_tabprecos t WHERE/, [{ p: 4, tab: 1, preco: 100, promo: 0, pm: 'N', vp: null, pmin: 0, pminp: 0 }]);
	quando(/FROM teste_publico\.tab_precos WHERE CODIGO IN/, [{ c: 1, d: 'Varejo' }]);
	// Registro 10 em aberto, da empresa 1, com a transação 5 gravada (impostos simulados: total 0, sem parcelas)
	quando(/AS faturado/, () => [{ codigo: 10, tipo: '1', situacao: 'EA', filial: 1, setor: 1, vendedor: 3, faturado: 0, separado: 0, separacao: 'N', linhas: 1, contrato_pai: null, data_pedido: null }]);
	quando(/SELECT FILIAL, CLIENTE, CONTATO, FRETE/, [{ FILIAL: 1, CLIENTE: 7, CONTATO: '', FRETE: 'C', TRANSPORTADORA: 0, TIPO_PEDIDO: 0, ID_INTERNA: '', DEPART: 0, TRANSACAO: 5, TABELA_PRECO_ID: 1 }]);
	quando(/SELECT CLIENTE cliente, TABELA_PRECO_ID tabela FROM teste_principal\.cad_orca/, [{ cliente: 7, tabela: 1 }]);
	quando(/FROM teste_principal\.pro_orca WHERE ORCAMENTO = :codigo$/, () => itens);
	quando(/QTDE_SEPARADA sep, QTDE_MOV mov/, () => itens);
	quando(/SELECT VALOR_FRETE, VALOR_SEGURO/, [{ VALOR_FRETE: 0, VALOR_SEGURO: 0, OUTRAS_DESPESAS: 0, ADIC_FINANCEIRO: 0, FORMA_PAGAMENTO: 3, FILIAL: 1, CLIENTE: 7, FRETE: 'C', TRIBUTOS: 'S', TRANSACAO: 5 }]);
	quando(/SELECT TRIM\(APELIDO\) a FROM teste_publico\.cad_vend/, [{ a: 'Supervisora' }]);
	acesso.verificarLogin.mockImplementation(async (u, s) => (s === 'certa' ? { ok: true, codigo: 9 } : { ok: false, mensagem: 'Usuário ou senha inválidos.' }));
});

const finalizados = () => gravados(/UPDATE teste_principal\.cad_orca/).filter((g) => g.repl.SITUACAO === 'AI');

describe('cálculo (services/vendas/desconto_vendedor.js)', () => {
	const preco = { unitario: 95, desconto_perc: 0, sem_preco: false };

	test('desconto sobre o preço do cliente: desconto do item e unitário digitado abaixo contam; os automáticos não', () => {
		expect(descontoVendedor.descontoDoItem({ preco, quantidade: 2, bruto: 190, desconto: 9.5 })).toBe(5);
		// Unitário digitado 92,15 sem desconto = 3% abaixo do preço do cliente
		expect(descontoVendedor.descontoDoItem({ preco, quantidade: 1, bruto: 92.15, desconto: 0 })).toBe(3);
		// Desconto automático de 5% (cliente explícito) não conta: só o que passa dele
		expect(descontoVendedor.descontoDoItem({ preco: { unitario: 100, desconto_perc: 5 }, quantidade: 1, bruto: 100, desconto: 5 })).toBe(0);
		// Preço acima do da tabela: zero (não negativo); sem preço na tabela: fora
		expect(descontoVendedor.descontoDoItem({ preco, quantidade: 1, bruto: 120, desconto: 0 })).toBe(0);
		expect(descontoVendedor.descontoDoItem({ preco: { sem_preco: true, unitario: 0 }, quantidade: 1, bruto: 50, desconto: 0 })).toBeNull();
	});

	test('excedidos: só os itens acima do limite, com o maior %', () => {
		const r = descontoVendedor.excedidos(3, {
			produtos: [
				{ produto: 4, sequencia: 1, preco, quantidade: 2, bruto: 190, desconto: 9.5 },
				{ produto: 5, sequencia: 2, preco, quantidade: 1, bruto: 95, desconto: 2.85 },
			],
			servicos: [{ servico: 8, sequencia: 1, preco: { unitario: 200, desconto_perc: 0 }, quantidade: 1, bruto: 200, desconto: 20 }],
		});
		expect(r.itens).toEqual([
			{ tipo: 'produto', codigo: 4, sequencia: 1, desconto_perc: 5 },
			{ tipo: 'servico', codigo: 8, sequencia: 1, desconto_perc: 10 },
		]);
		expect(r.maior).toBe(10);
	});

	test('parâmetro: ligado com o %; desligado, sem linha, sem empresa ou sem o script = desligado', async () => {
		expect(await descontoVendedor.parametro(1)).toEqual({ ativo: true, limite: 3 });
		parametro = [{ a: 'N', m: 3 }];
		expect(await descontoVendedor.parametro(1)).toEqual({ ativo: false, limite: 0 });
		parametro = [];
		expect(await descontoVendedor.parametro(1)).toEqual({ ativo: false, limite: 0 });
		expect(await descontoVendedor.parametro(0)).toEqual({ ativo: false, limite: 0 });
		quando(/empresa_parametros/, () => { throw new Error("Unknown column 'desconto_vendedor_ativo' in 'field list'"); });
		expect(await descontoVendedor.parametro(1)).toEqual({ ativo: false, limite: 0 });
	});

	test('autorização: só do usuário, do orçamento e da empresa', () => {
		const t = descontoVendedor.assinar({ usuario: 3, orcamento: 10, supervisor: 9, apelido: 'Supervisora', perc: 5 });
		expect(descontoVendedor.ler(t, { usuario: 3, orcamento: 10 })).toEqual(expect.objectContaining({ s: 9, sa: 'Supervisora', m: 5 }));
		expect(descontoVendedor.ler(t, { usuario: 4, orcamento: 10 })).toBeNull();
		expect(descontoVendedor.ler(t, { usuario: 3, orcamento: 11 })).toBeNull();
		expect(descontoVendedor.ler('qualquer', { usuario: 3, orcamento: 10 })).toBeNull();
	});
});

describe('PUT /pedidos_venda/:id (finalizar) com o desconto máximo do vendedor', () => {
	test('acima do limite sem autorização: 422 autorizacao_desconto com os itens e nada gravado', async () => {
		const res = await pedir(gravacao.alterar, { body: { finalizar: true } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.codigo).toBe('autorizacao_desconto');
		expect(res.corpo.autorizacao_desconto).toEqual({ limite: 3, maior: 5, itens: [{ tipo: 'produto', codigo: 4, sequencia: 1, desconto_perc: 5 }] });
		expect(res.corpo.message).toMatch(/Desconto acima do máximo do vendedor \(3%\) em: produto 4 \(item 1\): 5%/);
		expect(gravados(/UPDATE teste_principal\.cad_orca/)).toHaveLength(0);
	});

	test('com a autorização até o %: finaliza e a auditoria diz quem autorizou', async () => {
		const autorizacao_desconto = descontoVendedor.assinar({ usuario: 3, orcamento: 10, supervisor: 9, apelido: 'Supervisora', perc: 5 });
		const res = await pedir(gravacao.alterar, { body: { finalizar: true, autorizacao_desconto } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.situacao).toBe('AI');
		expect(finalizados()).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			descricao: expect.stringMatching(/desconto acima do máximo do vendedor \(3%\) autorizado por Supervisora \(até 5%\)/),
		}));
	});

	test('autorização abaixo do maior %, de outro orçamento ou de outro usuário: 422', async () => {
		for (const dados of [{ usuario: 3, orcamento: 10, perc: 4 }, { usuario: 3, orcamento: 11, perc: 5 }, { usuario: 8, orcamento: 10, perc: 5 }]) {
			const autorizacao_desconto = descontoVendedor.assinar({ ...dados, supervisor: 9, apelido: 'Supervisora' });
			const res = await pedir(gravacao.alterar, { body: { finalizar: true, autorizacao_desconto } });
			expect(res.statusCode).toBe(422);
			expect(res.corpo.codigo).toBe('autorizacao_desconto');
		}
		expect(finalizados()).toHaveLength(0);
	});

	test('salvar sem finalizar: grava com o aviso de que finalizar vai precisar de autorização', async () => {
		const res = await pedir(gravacao.alterar, { body: { contato: 'Ana' } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.situacao).toBe('EA');
		expect(res.corpo.aviso).toMatch(/Desconto acima do máximo do vendedor \(3%\) em: produto 4 \(item 1\): 5%\. Para finalizar será preciso a autorização/);
	});

	test('dentro do limite, parâmetro desligado ou quem tem a 017.14: finaliza sem autorização', async () => {
		itens = [{ ...itens[0], d: 5.7 }]; // 3%
		expect((await pedir(gravacao.alterar, { body: { finalizar: true } })).statusCode).toBe(200);

		itens = [{ ...itens[0], d: 9.5 }];
		parametro = [{ a: 'N', m: 3 }];
		expect((await pedir(gravacao.alterar, { body: { finalizar: true } })).statusCode).toBe(200);

		parametro = [{ a: 'S', m: 3 }];
		negadas = [];
		expect((await pedir(gravacao.alterar, { body: { finalizar: true } })).statusCode).toBe(200);
		expect(finalizados()).toHaveLength(3);
	});
});

describe('POST /pedidos_venda (orçamento novo já finalizando)', () => {
	const corpo = (extra = {}) => ({
		filial_id: 1, cliente_id: 7, vendedor_id: 3, setor_id: 1, tabela_id: 1, forma_pagamento_id: 3, transacao: 5, finalizar: true,
		produtos: [{ sequencia: 1, produto: 4, quantidade: 2, unitario: 95, desconto: 9.5 }], ...extra,
	});
	beforeEach(() => {
		quando(/SELECT 1 FROM teste_/, [{ 1: 1 }]);
		quando(/SELECT CODIGO c FROM teste_publico\.cad_prod WHERE CODIGO IN/, [{ c: 4 }]);
	});

	test('acima do limite sem autorização: 422 autorizacao_desconto e nada incluído; com a do orçamento novo (0), inclui já aprovado', async () => {
		let res = await pedir(gravacao.criar, { body: corpo() });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.codigo).toBe('autorizacao_desconto');
		expect(gravados(/INSERT INTO teste_principal\.cad_orca/)).toHaveLength(0);

		const autorizacao_desconto = descontoVendedor.assinar({ usuario: 3, orcamento: 0, supervisor: 9, apelido: 'Supervisora', perc: 5 });
		res = await pedir(gravacao.criar, { body: corpo({ autorizacao_desconto }) });
		expect(res.statusCode).toBe(201);
		expect(res.corpo.situacao).toBe('AI');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ descricao: expect.stringMatching(/autorizado por Supervisora \(até 5%\)/) }));
	});
});

describe('POST /pedidos_venda/autorizacao_desconto', () => {
	const pedido = { usuario: 'Supervisora', senha: 'certa', filial: 1, desconto_perc: 5, orcamento: 10 };

	test('quem pode autorizar (017.14 ou supervisor): código assinado do usuário e do orçamento, e auditoria', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo, usuario) => !(codigo === '017.14' && usuario === 3));
		const res = await pedir(precos.autorizarDesconto, { body: pedido });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toEqual(expect.objectContaining({ autorizador: 'Supervisora', desconto_perc: 5, validade_minutos: 30 }));
		expect(descontoVendedor.ler(res.corpo.autorizacao, { usuario: 3, orcamento: 10 })).toEqual(expect.objectContaining({ s: 9, m: 5 }));
		expect(acesso.verificarLogin).toHaveBeenCalledWith('Supervisora', 'certa', 'saxweb');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'cad_orca', entidade: 'Autorização de desconto do vendedor', registroId: 10, acao: 'A',
			descricao: 'Supervisora autorizou finalizar com desconto de até 5%',
		}));
	});

	test('quem entrou não é supervisor nem tem a 017.14: 403 e nada autorizado', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo, usuario) => !(codigo === '017.14' && usuario === 9));
		const res = await pedir(precos.autorizarDesconto, { body: pedido });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/precisa ser supervisor ou ter a permissão Preço abaixo do mínimo \(017\.14\)/);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('quem pede sem a 017.11 (finalizar): 403 com o caminho', async () => {
		negadas = ['017.11'];
		const res = await pedir(precos.autorizarDesconto, { body: pedido });
		expect(res.statusCode).toBe(403);
		expect(acesso.verificarLogin).not.toHaveBeenCalled();
	});

	test('campos faltando ou % inválido: 422 com a lista; senha errada: 422 com a mensagem do login', async () => {
		let res = await pedir(precos.autorizarDesconto, { body: { desconto_perc: 120 } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining(['Informe o usuário de quem autoriza.', 'Informe a senha de quem autoriza.', 'Informe a empresa do orçamento.', 'Informe o desconto a autorizar (de 0 a 100%).']));
		res = await pedir(precos.autorizarDesconto, { body: { ...pedido, senha: 'errada' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toBe('Usuário ou senha inválidos.');
	});

	test('parâmetro da empresa desligado: 409 e não pede a senha', async () => {
		parametro = [{ a: 'N', m: 3 }];
		const res = await pedir(precos.autorizarDesconto, { body: pedido });
		expect(res.statusCode).toBe(409);
		expect(acesso.verificarLogin).not.toHaveBeenCalled();
	});
});

describe('POST /pedidos_venda/precos', () => {
	test('informa o limite do vendedor da empresa e se quem pede está isento', async () => {
		const res = await pedir(precos.consultar, { body: { filial: 1, cliente: 7, forma_pagamento: 3, tabela: 1, produtos: [{ produto: 4, sequencia: 1 }] } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.desconto_vendedor).toEqual({ ativo: true, limite: 3, isento: false });
	});
});
