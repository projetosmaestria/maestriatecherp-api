/*
 * Orçamento de vendas — itens de esforço pequeno da comparação com o desktop (docs/vendas_orcamento_comparacao):
 *  - "Finalizar (converter em pedido)" da grid (POST /pedidos_venda/:id/aprovar) pela rotina do "Salvar e finalizar":
 *    017.11 (sem exigir a 017.06), transação, parcelas × total, desconto máximo do vendedor com a autorização, nada do
 *    corpo além da autorização é gravado, 409 fora de "Em aberto";
 *  - Mais ações: Destacar (017.43 / 019.24), Pronta-entrega (017.19 / 019.13), "Aprovado pelo cliente" e "Retirar
 *    aprovação" (017.26, DATA_APROV, continua EA, log do desktop), excluir observação (017.25 / 019.22) e alterar
 *    vendedor no orçamento (019.37);
 *  - catálogos do filtro avançado e das colunas com os campos da consulta do desktop.
 * Sem banco: roteador de SQL falso e modelos simulados.
 * Rodar: npx jest test/vendas/orcamento_acoes_rapidas.test.js
 */

process.env.SECRET = process.env.SECRET || 'segredo-de-teste';

const banco = { regras: [], gravacoes: [], id: 7000 };
// Total geral simulado do cálculo de impostos (o serviço de tributação é simulado)
const mockTotal = { valor: 190 };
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
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
// Bloqueio do cliente (travas do orçamento): coberto em pedido_venda_travas.test.js
jest.mock('../../services/vendas/bloqueio_venda/conferencia', () => ({ conferirEtapa: jest.fn(async () => ({ bloqueado: false, aviso: false, motivos: [] })) }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({
	visivel: jest.fn(async () => true), validar: jest.fn(async () => {}), preencherPadroes: jest.fn(async () => {}),
	avisoOrcamentoAberto: jest.fn(async () => ''), regrasTela: jest.fn(async () => ({})), visibilidade: jest.fn(async () => ''),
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
	totalGeral: jest.fn(({ totaisItens }) => (totaisItens ? totaisItens.TOTAL_PRODUTOS - totaisItens.DESC_PROD : mockTotal.valor)),
}));
jest.mock('../../services/vendas/colaborador_acesso', () => ({ verificarLogin: jest.fn() }));
jest.mock('../../services/estoque/movimento', () => ({ apagarReservaLotesOrca: jest.fn(async () => {}) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const transacaoVenda = require('../../services/fiscal/tributacao/transacao_venda');
const descontoVendedor = require('../../services/vendas/desconto_vendedor');
const pedidos = require('../../controllers/vendas/pedido_venda');
const acoes = require('../../controllers/vendas/pedido_venda_acoes');
const filtros = require('../../controllers/vendas/pedido_venda_filtros');
const { compilar } = require('../../utils/filtro_avancado');

const resposta = () => {
	const res = { statusCode: 200, corpo: null, headersSent: false };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; res.headersSent = true; return res; };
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
let parcelas;
let registro;
let transacaoGravada;
beforeEach(() => {
	jest.clearAllMocks();
	banco.regras = [];
	banco.gravacoes = [];
	negadas = ['017.14'];
	custoCadastro = 60;
	// Desconto máximo do vendedor desligado (os testes que precisam ligam: 3%)
	parametro = [{ a: 'N', m: '0' }];
	// Item gravado: 2 × 95 (o preço do cliente), sem desconto = total 190
	itens = [{ s: 1, p: 4, q: 2, u: 95, d: 0, t: 1, iu: 1, fv: 1, sep: 0, mov: 0, fat: 0 }];
	parcelas = [{ parcela: 1, valor: 190, tipo_receb: 1 }];
	mockTotal.valor = 190;
	transacaoGravada = 5;
	registro = {
		codigo: 10, tipo: '1', situacao: 'EA', filial: 1, setor: 1, vendedor: 3, cliente: 7, faturado: 0, separado: 0, separacao: 'N',
		linhas: 1, contrato_pai: null, data_pedido: null, data_aprovacao: null, destacar: 'N', pronta_entrega: 'N',
	};
	helper.verificarPermissao.mockImplementation(async (codigo) => !negadas.includes(codigo));
	transacaoVenda.codigoDoParametro.mockImplementation(async () => 0);
	quando(/information_schema\.COLUMNS/, (r) => (COLUNAS[r.tabela] || []).map((c) => ({ c, COLUMN_NAME: c })));
	quando(/FROM teste_principal\.empresa_parametros WHERE empresa_id/, () => parametro);
	quando(/FROM teste_principal\.parametros/, [{ adc: 'I', prom: 'S', indice: 0, sup: 'S' }]);
	quando(/FROM teste_publico\.cad_clie c WHERE/, [{ pd: 0, pa: 0, vf: 0 }]);
	quando(/FROM teste_publico\.cad_fpgt f WHERE/, [{ codigo: 3, descricao: '30/60', d: 0, a: 0, m: 10 }]);
	quando(/FROM teste_principal\.empresas e WHERE/, [{ v: 2, u: 2 }]);
	quando(/FROM teste_publico\.cad_prod p WHERE p\.CODIGO IN/, [{ c: 4, i: 'N', u: 'N' }]);
	quando(/FROM teste_publico\.unid_prod WHERE PRODUTO IN/, [{ p: 4, item: 1, sigla: 'UN', fv: 1, ps: 'S' }]);
	// Custo do cadastro: sem ele, finalizar pediria a confirmação de custo zerado (travas do orçamento)
	quando(/CUSTO_MEDIO cm, ULT_CUSTO/, () => [{ c: 4, cm: custoCadastro, uc: custoCadastro, ix: 'N' }]);
	quando(/FROM teste_publico\.prod_tabprecos t WHERE/, [{ p: 4, tab: 1, preco: 100, promo: 0, pm: 'N', vp: null, pmin: 0, pminp: 0 }]);
	quando(/FROM teste_publico\.tab_precos WHERE CODIGO IN/, [{ c: 1, d: 'Varejo' }]);
	quando(/AS faturado/, () => [registro]);
	quando(/SELECT TIPO AS tipo FROM teste_principal\.cad_orca/, () => [{ tipo: registro.tipo }]);
	quando(/SELECT FILIAL, CLIENTE, CONTATO, FRETE/, () => [{ FILIAL: 1, CLIENTE: 7, CONTATO: '', FRETE: 'C', TRANSPORTADORA: 0, TIPO_PEDIDO: 0, ID_INTERNA: '', DEPART: 0, TRANSACAO: transacaoGravada, TABELA_PRECO_ID: 1 }]);
	quando(/SELECT CLIENTE cliente, TABELA_PRECO_ID tabela FROM teste_principal\.cad_orca/, [{ cliente: 7, tabela: 1 }]);
	quando(/FROM teste_principal\.pro_orca WHERE ORCAMENTO = :codigo$/, () => itens);
	quando(/QTDE_SEPARADA sep, QTDE_MOV mov/, () => itens);
	quando(/FROM teste_principal\.par_orca WHERE ORCAMENTO = :codigo/, () => parcelas);
	quando(/SELECT VALOR_FRETE, VALOR_SEGURO/, () => [{ VALOR_FRETE: 0, VALOR_SEGURO: 0, OUTRAS_DESPESAS: 0, ADIC_FINANCEIRO: 0, FORMA_PAGAMENTO: 3, FILIAL: 1, CLIENTE: 7, FRETE: 'C', TRIBUTOS: 'S', TRANSACAO: transacaoGravada }]);
	quando(/SELECT TRIM\(APELIDO\) a FROM teste_publico\.cad_vend/, [{ a: 'Supervisora' }]);
});

const finalizados = () => gravados(/UPDATE teste_principal\.cad_orca/).filter((g) => g.repl.SITUACAO === 'AI');

describe('Finalizar (converter em pedido) pela grid: POST /pedidos_venda/:id/aprovar', () => {
	test('com tudo certo: finaliza (AI, data do pedido e da aprovação) e a mensagem diz que virou pedido', async () => {
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.situacao).toBe('AI');
		expect(res.corpo.message).toMatch(/^Orçamento 10 finalizado: agora é o pedido 10\./);
		const [upd] = finalizados();
		expect(upd.repl).toEqual(expect.objectContaining({ SITUACAO: 'AI', DATA_PEDIDO: expect.any(String), DATA_APROV: expect.any(String) }));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ descricao: expect.stringMatching(/finalizado \(convertido em pedido\) pelo SAX Web/) }));
	});

	test('sem 017.11: 403 com o caminho e nada gravado', async () => {
		negadas.push('017.11');
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Marcar Finalizar \(017\.11\)/);
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('sem a 017.06 (Alterar) mas com a 017.11: finaliza, como a consulta do desktop', async () => {
		negadas.push('017.06');
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(200);
		expect(finalizados()).toHaveLength(1);
	});

	test('produto de custo zero: pede a confirmação antes de finalizar; confirmado, finaliza', async () => {
		custoCadastro = 0;
		let res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.confirmacoes.map((c) => c.chave)).toEqual(['custo']);
		expect(finalizados()).toHaveLength(0);
		res = await pedir(pedidos.aprovar, { body: { confirmacoes: ['custo'] } });
		expect(res.statusCode).toBe(200);
		expect(finalizados()).toHaveLength(1);
	});

	test('o corpo só vale pela autorização: itens, cliente ou desconto no corpo não são gravados', async () => {
		const res = await pedir(pedidos.aprovar, { body: { cliente_id: 99, desconto_produto: 50, produtos: [{ produto: 8, quantidade: 1, unitario: 1 }] } });
		expect(res.statusCode).toBe(200);
		const [upd] = finalizados();
		expect(upd.repl.CLIENTE).toBeUndefined();
		expect(gravados(/pro_orca/).filter((g) => /^\s*(INSERT|DELETE)/i.test(g.sql))).toHaveLength(0);
	});

	test('sem transação (nem a gravada nem a padrão da empresa): 422 "Corrija antes de finalizar"', async () => {
		transacaoGravada = 0;
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/^Corrija antes de finalizar/);
		expect(res.corpo.erros).toEqual(expect.arrayContaining([expect.stringMatching(/Escolha a transação para finalizar/)]));
		expect(finalizados()).toHaveLength(0);
	});

	test('sem transação e com parcelas que não fecham: as duas pendências numa lista só (uma rodada)', async () => {
		transacaoGravada = 0;
		parcelas = [{ parcela: 1, valor: 100, tipo_receb: 1 }];
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/^Corrija antes de finalizar/);
		expect(res.corpo.erros).toEqual([
			expect.stringMatching(/Escolha a transação para finalizar/),
			expect.stringMatching(/As parcelas somam 100,00 e o total é 190,00/),
		]);
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('sem transação e sem parcelas: pede a transação e as parcelas juntas', async () => {
		transacaoGravada = 0;
		parcelas = [];
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual([
			expect.stringMatching(/Escolha a transação para finalizar/),
			'Escolha a forma de pagamento e gere as parcelas para finalizar.',
		]);
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('com pendência antes e o cálculo dos impostos falhando: ficam as pendências que já havia, sem erro novo', async () => {
		transacaoGravada = 0;
		const tributacao = require('../../services/fiscal/tributacao');
		tributacao.calcular.mockImplementationOnce(async () => { throw new tributacao.ErroCalculo('falhou'); });
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual([expect.stringMatching(/Escolha a transação para finalizar/)]);
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('"Salvar e finalizar" (PUT com finalizar): sem transação e parcelas erradas juntas; só salvar continua com a regra de antes', async () => {
		transacaoGravada = 0;
		parcelas = [{ parcela: 1, valor: 100, tipo_receb: 1 }];
		let res = await pedir(require('../../controllers/vendas/pedido_venda_gravacao').alterar, { body: { finalizar: true } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/^Corrija antes de finalizar/);
		expect(res.corpo.erros).toEqual([
			expect.stringMatching(/Escolha a transação para finalizar/),
			expect.stringMatching(/As parcelas somam 100,00 e o total é 190,00/),
		]);
		expect(banco.gravacoes).toHaveLength(0);
		// Só salvar (sem finalizar): transação não é obrigatória; a soma das parcelas continua conferida
		res = await pedir(require('../../controllers/vendas/pedido_venda_gravacao').alterar, { body: {} });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/^Corrija antes de salvar/);
		expect(res.corpo.erros).toEqual([expect.stringMatching(/As parcelas somam 100,00/)]);
	});

	test('novo com "Salvar e finalizar" (POST com finalizar): sem transação e parcelas erradas juntas, nada gravado', async () => {
		const res = await pedir(require('../../controllers/vendas/pedido_venda_gravacao').criar, { params: {}, body: {
			finalizar: true, tipo: '1', filial_id: 1, cliente_id: 7, forma_pagamento_id: 3,
			produtos: [{ sequencia: 1, produto: 4, quantidade: 2, unitario: 95, tabela: 1 }],
			parcelas: [{ parcela: 1, valor: 100, vencimento: '2026-12-30', tipo_receb: 1 }],
		} });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/^Corrija antes de finalizar/);
		expect(res.corpo.erros).toEqual(expect.arrayContaining([
			expect.stringMatching(/Escolha a transação para finalizar/),
			expect.stringMatching(/As parcelas somam 100,00 e o total é 190,00/),
		]));
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('parcelas que não fecham com o total: 422 com a soma e o total', async () => {
		parcelas = [{ parcela: 1, valor: 100, tipo_receb: 1 }];
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual([expect.stringMatching(/As parcelas somam 100,00 e o total é 190,00/)]);
		expect(finalizados()).toHaveLength(0);
	});

	test('sem parcelas com total: 422 pede a forma e as parcelas', async () => {
		parcelas = [];
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining(['Escolha a forma de pagamento e gere as parcelas para finalizar.']));
	});

	test('desconto acima do máximo do vendedor: 422 autorizacao_desconto; com a autorização, finaliza', async () => {
		parametro = [{ a: 'S', m: '3.00' }];
		itens = [{ s: 1, p: 4, q: 2, u: 95, d: 9.5, t: 1, iu: 1, fv: 1, sep: 0, mov: 0, fat: 0 }];
		parcelas = [{ parcela: 1, valor: 180.5, tipo_receb: 1 }];
		mockTotal.valor = 180.5;
		quando(/SELECT CODIGO c, TRIM\(DESCRICAO\) d FROM teste_publico\.cad_prod WHERE CODIGO IN/, [{ c: 4, d: 'Cimento CP II 50 kg' }]);
		let res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.codigo).toBe('autorizacao_desconto');
		expect(finalizados()).toHaveLength(0);
		// Preço do cliente 100 (tabela, sem desconto do cliente): 2 × 95 com 9,50 de desconto = 9,75% do vendedor
		expect(res.corpo.autorizacao_desconto.maior).toBe(9.75);
		// A janela mostra a descrição de cada item acima do limite (cad_prod), não só o código
		expect(res.corpo.autorizacao_desconto.itens).toEqual([expect.objectContaining({ tipo: 'produto', codigo: 4, sequencia: 1, descricao: 'Cimento CP II 50 kg' })]);
		expect(res.corpo.message).toMatch(/produto 4 - Cimento CP II 50 kg \(item 1\): 9,75%/);
		const autorizacao_desconto = descontoVendedor.assinar({ usuario: 3, orcamento: 10, supervisor: 9, apelido: 'Supervisora', perc: 9.75 });
		res = await pedir(pedidos.aprovar, { body: { autorizacao_desconto } });
		expect(res.statusCode).toBe(200);
		expect(finalizados()).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ descricao: expect.stringMatching(/autorizado por Supervisora/) }));
	});

	test('pedido já aprovado: 409 e nada gravado', async () => {
		registro.situacao = 'AI';
		registro.data_pedido = '2026-11-01';
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/Não é possível finalizar: pedido 10 está aprovado/);
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('registro de outra empresa/setor: 404', async () => {
		require('../../controllers/vendas/pedido_venda_parametros').visivel.mockImplementationOnce(async () => false);
		const res = await pedir(pedidos.aprovar);
		expect(res.statusCode).toBe(404);
	});
});

describe('Destacar e Pronta-entrega (PUT /:id/destacar e /:id/pronta_entrega)', () => {
	test('orçamento: destaca com 017.43, grava DESTACAR = S e a auditoria', async () => {
		const res = await pedir(acoes.destacar, { body: { destacar: 'S' } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toEqual({ message: 'Orçamento 10 destacado.', destacar: 'S' });
		const [upd] = gravados(/UPDATE teste_principal\.cad_orca SET DESTACAR/);
		expect(upd.repl).toEqual({ valor: 'S', codigo: 10 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ antes: { destacar: 'N' }, depois: { destacar: 'S' } }));
	});

	test('sem 017.43 no orçamento: 403 com o caminho; pedido confere a 019.24', async () => {
		negadas.push('017.43');
		let res = await pedir(acoes.destacar, { body: { destacar: 'S' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/017 - Contratos \(em aberto\)\/Orçamentos\/Ordens de serviço &gt; Marcar Destacar \(017\.43\)/);
		registro.situacao = 'AI';
		registro.data_pedido = '2026-11-01';
		res = await pedir(acoes.destacar, { body: { destacar: 'S' } });
		expect(res.statusCode).toBe(200);
		negadas.push('019.24');
		res = await pedir(acoes.destacar, { body: { destacar: 'N' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/019 - Contratos \(finalizados\)\/Pedidos &gt; Marcar Destacar \(019\.24\)/);
	});

	test('valor igual ao gravado: nada muda; valor inválido: 422', async () => {
		registro.destacar = 'S';
		let res = await pedir(acoes.destacar, { body: { destacar: 'S' } });
		expect(res.corpo.message).toMatch(/já está destacado; nada mudou/);
		res = await pedir(acoes.destacar, { body: { destacar: 'talvez' } });
		expect(res.statusCode).toBe(422);
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('pronta-entrega: 017.19 no orçamento, 019.13 no pedido', async () => {
		negadas.push('017.19');
		let res = await pedir(acoes.prontaEntrega, { body: { pronta_entrega: 'S' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Marcar Pronta-entrega \(017\.19\)/);
		registro.situacao = 'AP';
		registro.data_pedido = '2026-11-01';
		res = await pedir(acoes.prontaEntrega, { body: { pronta_entrega: 'S' } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toBe('Pedido 10 marcado como pronta-entrega.');
		expect(gravados(/SET PRONTA_ENTREGA/)[0].repl).toEqual({ valor: 'S', codigo: 10 });
	});
});

describe('Aprovado pelo cliente / Retirar aprovação (017.26)', () => {
	test('marca DATA_APROV/HORA_APROV, continua EA e grava o log do desktop', async () => {
		const res = await pedir(acoes.aprovarCliente);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.aprovado_cliente).toBe('S');
		const [upd] = gravados(/SET DATA_APROV = :data, HORA_APROV = :hora/);
		expect(upd.sql).not.toMatch(/SITUACAO =\s*'AI'/);
		expect(upd.sql).toMatch(/AND SITUACAO = 'EA'/);
		expect(upd.repl.data).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', 'APROVAÇÃO DE ORÇAMENTO DE VENDA - Cód.: 10');
	});

	test('OS: o log é o da ordem de serviço; retirar limpa a data com a data vazia do desktop', async () => {
		registro.tipo = '3';
		registro.data_aprovacao = '2026-11-20';
		const res = await pedir(acoes.retirarAprovacaoCliente);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toBe('Aprovação do cliente retirada da ordem de serviço 10.');
		expect(gravados(/SET DATA_APROV/)[0].repl).toEqual(expect.objectContaining({ data: '1899-12-30', hora: '00:00:00' }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', 'NÃO APROVAR DE ORDEM DE SERVIÇO - Cód.: 10');
	});

	test('já aprovado: 409 com a data; retirar sem aprovação: 409', async () => {
		registro.data_aprovacao = '2026-11-20';
		let res = await pedir(acoes.aprovarCliente);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/já foi aprovado pelo cliente em 20\/11\/2026/);
		registro.data_aprovacao = null;
		res = await pedir(acoes.retirarAprovacaoCliente);
		expect(res.statusCode).toBe(409);
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('sem 017.26: 403; pedido e contrato: 409', async () => {
		negadas.push('017.26');
		let res = await pedir(acoes.aprovarCliente);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Marcar Aprovar\/Não aprovar \(017\.26\)/);
		negadas = [];
		registro.situacao = 'AI';
		registro.data_pedido = '2026-11-01';
		res = await pedir(acoes.aprovarCliente);
		expect(res.statusCode).toBe(409);
		registro.situacao = 'EA';
		registro.data_pedido = null;
		registro.tipo = '4';
		res = await pedir(acoes.aprovarCliente);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/Aprovar" do contrato/);
		expect(banco.gravacoes).toHaveLength(0);
	});
});

describe('Observações: excluir (017.25 / 019.22)', () => {
	test('GET informa se pode excluir e o aviso sem a permissão', async () => {
		negadas.push('017.25');
		const res = await pedir(acoes.observacoes);
		expect(res.corpo.pode_excluir).toBe(false);
		expect(res.corpo.aviso_excluir).toMatch(/Marcar Excluir observações \(017\.25\)/);
	});

	test('exclui a observação do registro, com a auditoria', async () => {
		quando(/FROM teste_principal\.obs_orc\s+WHERE CODIGO = :obs AND ORCAMENTO = :codigo/, (r) => (r.obs === 55 && r.codigo === 10 ? [{ codigo: 55, texto: 'Ligar amanhã' }] : []));
		const res = await pedir(acoes.excluirObservacao, { params: { id: 10, obs: 55 } });
		expect(res.statusCode).toBe(200);
		expect(gravados(/DELETE FROM teste_principal\.obs_orc/)[0].repl).toEqual({ obs: 55, codigo: 10 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ antes: { observacao: 'Ligar amanhã' }, depois: { observacao: '' } }));
	});

	test('observação de outro registro: 404; sem 019.22 no pedido: 403', async () => {
		let res = await pedir(acoes.excluirObservacao, { params: { id: 10, obs: 77 } });
		expect(res.statusCode).toBe(404);
		registro.situacao = 'AI';
		registro.data_pedido = '2026-11-01';
		negadas.push('019.22');
		res = await pedir(acoes.excluirObservacao, { params: { id: 10, obs: 55 } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Marcar Excluir observações \(019\.22\)/);
		expect(banco.gravacoes).toHaveLength(0);
	});
});

describe('Alterar vendedor no orçamento (019.37)', () => {
	test('orçamento em aberto: troca o vendedor', async () => {
		quando(/SELECT CODIGO c, COALESCE\(NULLIF\(TRIM\(NOME\), ''\), TRIM\(APELIDO\)\) nome FROM teste_publico\.cad_vend/, [{ c: 8, nome: 'Vendedor Novo' }]);
		const res = await pedir(acoes.alterarVendedor, { body: { vendedor: 8 } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toMatch(/O vendedor de orçamento 10 foi alterado para 8 - Vendedor Novo/);
	});

	test('sem 019.37: 403', async () => {
		negadas.push('019.37');
		const res = await pedir(acoes.alterarVendedor, { body: { vendedor: 8 } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Marcar Altera Vendedor \(019\.37\)/);
	});
});

describe('catálogos: filtro avançado e colunas com os campos da consulta do desktop', () => {
	const novos = ['destacar', 'prioridade', 'impresso', 'lote_pedido', 'aprovado_cliente', 'itens_especiais', 'lote_serie', 'pronta_entrega'];

	test('orçamentos: campos e colunas juntos; contratos sem eles; pedidos sem aprovado pelo cliente nem itens de contrato', () => {
		const campos = filtros.campos('orcamentos');
		const colunas = filtros.colunas('orcamentos');
		for (const k of novos) {
			expect(campos[k]).toBeTruthy();
			expect(colunas[k]).toBeTruthy();
		}
		expect(campos.tipo.rotulo).toBe('Gerado no sistema ou fora');
		expect(colunas.gerado).toBeTruthy();
		const contratos = filtros.campos('contratos');
		for (const k of novos) expect(contratos[k]).toBeUndefined();
		const pedidosCampos = filtros.campos('pedidos');
		expect(pedidosCampos.aprovado_cliente).toBeUndefined();
		expect(pedidosCampos.itens_especiais).toBeUndefined();
		expect(pedidosCampos.destacar).toBeTruthy();
	});

	test('as condições viram só as expressões do catálogo, com os valores em parâmetros', () => {
		const definicao = {
			op: 'E', itens: [
				{ campo: 'destacar', operador: 'sim' },
				{ campo: 'prioridade', operador: 'em', valor: ['0'] },
				{ campo: 'aprovado_cliente', operador: 'preenchido' },
				{ campo: 'lote_serie', operador: 'contem', valor: "L1'; DROP TABLE x" },
				{ campo: 'tipo', operador: 'em', valor: ['2'] },
			],
		};
		const r = compilar(JSON.stringify(definicao), filtros.campos('orcamentos'));
		expect(r.sql).toMatch(/c\.DESTACAR = 'S'/);
		expect(r.sql).toMatch(/COALESCE\(c\.PRIORIDADE, '1'\)/);
		expect(r.sql).toMatch(/IF\(c\.SITUACAO = 'EA', c\.DATA_APROV, NULL\)/);
		expect(r.sql).toMatch(/lotes_series_orca/);
		expect(r.sql).not.toMatch(/DROP TABLE/);
		expect(Object.values(r.repl)).toEqual(expect.arrayContaining(["%L1'; DROP TABLE x%"]));
	});
});
