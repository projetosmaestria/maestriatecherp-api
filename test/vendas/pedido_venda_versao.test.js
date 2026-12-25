/*
 * Proteção contra alteração simultânea do orçamento/pedido de venda (decisões de 16/11/2026): versão no GET
 * /pedidos_venda/:id, conferência no PUT (antes e dentro da transação, com FOR UPDATE), 409 'alterado' e 'situacao',
 * 409 com listas num pedido aprovado e a sincronização dos itens por sequência. Sem banco: roteador de SQL falso.
 * Rodar: npx jest test/vendas/pedido_venda_versao.test.js
 */

const banco = { regras: [], gravacoes: [], consultas: [], id: 7000 };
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
			if (opcoes.type === 'INSERT') return [banco.id++];
			return [];
		}
		banco.consultas.push({ sql, repl, transaction: opcoes.transaction });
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
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste',
	porEmpresa: (criar) => { const v = criar(); return () => v; },
}));
// Vendedores e comissão do pedido (decisão 12): têm teste próprio (pedido_vendedores.test.js)
jest.mock('../../services/vendas/comissao_motor/pedido_vendedores', () => ({
	gravarVendedores: jest.fn(async () => ({ criados: 0, trocado: null })), calcularComissao: jest.fn(async () => ({ calculada: false, avisos: [] })), avisoComissao: jest.fn(async () => ''),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({
	visivel: jest.fn(async () => true), validar: jest.fn(async () => {}), preencherPadroes: jest.fn(async () => {}),
	avisoOrcamentoAberto: jest.fn(async () => ''),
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
	totalGeral: jest.fn(({ resultado, totaisItens }) => (resultado ? 0 : 0) + (totaisItens ? totaisItens.TOTAL_PRODUTOS - totaisItens.DESC_PROD : 0)),
}));

const helper = require('../../utils/helper.util');
const pedidos = require('../../controllers/vendas/pedido_venda');
const gravacao = require('../../controllers/vendas/pedido_venda_gravacao');
const pedidoVersao = require('../../services/vendas/pedido_versao');

const resposta = () => {
	const res = { statusCode: 200, corpo: null, headersSent: false };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: { id: 10 }, body: {}, headers: {}, ...req }, res);
	return res;
};

// Estado do registro no "banco"
let registro;
let cabecalho;
let itens;
let parcelas;
let logAlteracao;
function base() {
	banco.regras = [];
	banco.gravacoes = [];
	banco.consultas = [];
	registro = { codigo: 10, tipo: '1', situacao: 'EA', filial: 1, setor: 1, vendedor: 3, faturado: 0, separado: 0, separacao: 'N', linhas: 3, contrato_pai: null, data_pedido: null };
	cabecalho = { situacao: 'EA', atualizacao: '2026-11-16 10:00:00' };
	itens = [
		{ s: 1, p: 26, q: '2.0000000', u: '100.0000000', d: '0.00', sep: 0, mov: 0, fat: 0 },
		{ s: 2, p: 27, q: '1.0000000', u: '50.0000000', d: '0.00', sep: 0, mov: 0, fat: 0 },
		{ s: 3, p: 28, q: '4.0000000', u: '10.0000000', d: '0.00', sep: 0, mov: 0, fat: 0 },
	];
	parcelas = [];
	logAlteracao = [];
	quando(/AS faturado/, () => [{ ...registro, situacao: cabecalho.situacao }]);
	quando(/information_schema\.COLUMNS/, (r) => ({
		cad_orca: ['ULTIMA_ATUALIZACAO', 'OBSERVACOES', 'TOTAL_PRODUTOS', 'DESC_PROD', 'TOTAL_SERVICOS', 'DESC_SERV', 'TOTAL_GERAL', 'QTDE_PARCELAS', 'SITUACAO', 'CONTATO'],
		pro_orca: ['CODIGO', 'ORCAMENTO', 'SEQUENCIA', 'PRODUTO', 'QUANTIDADE', 'UNITARIO', 'DESCONTO', 'TOTAL_LIQ', 'TABELA', 'UNIDADE', 'ITEM_UNID', 'FATOR_VAL',
			'FATOR_QTDE', 'UNIT_ORIG', 'PRECO_TABELA', 'COMPLEMENTO', 'GRADE', 'PADRONIZADO'],
	}[r.tabela] || []).map((c) => ({ c })));
	// Versão: cabeçalho, itens, serviços e parcelas
	quando(/versao \*\/ SITUACAO AS versao_situacao/, () => [{ versao_situacao: cabecalho.situacao, versao_atualizacao: cabecalho.atualizacao }]);
	quando(/versao \*\/ SEQUENCIA s, PRODUTO p/, () => itens.map(({ s, p, q, u, d }) => ({ s, p, q, u, d })));
	quando(/versao \*\/ PARCELA parcela/, () => parcelas);
	quando(/log_alteracao/, () => logAlteracao);
	// Gravação
	quando(/SELECT FILIAL, CLIENTE, CONTATO, FRETE/, [{ FILIAL: 1, CLIENTE: 7, CONTATO: '', FRETE: 'C', TRANSPORTADORA: 0, TIPO_PEDIDO: 0, ID_INTERNA: '', DEPART: 0, TRANSACAO: 0 }]);
	quando(/SELECT SEQUENCIA s, PRODUTO p FROM teste_principal\.pro_orca/, () => itens.map(({ s, p }) => ({ s, p })));
	quando(/QTDE_SEPARADA sep, QTDE_MOV mov/, () => itens);
	quando(/SELECT SEQUENCIA s, PRODUTO p, QUANTIDADE q, UNITARIO u, DESCONTO d FROM teste_principal\.pro_orca WHERE ORCAMENTO = :codigo`?$|FROM teste_principal\.pro_orca WHERE ORCAMENTO = :codigo$/, () => itens);
	quando(/SELECT CODIGO c FROM teste_publico\.cad_prod/, (r) => r.codigos.map((c) => ({ c })));
	quando(/SELECT VALOR_FRETE, VALOR_SEGURO/, [{ VALOR_FRETE: 0, VALOR_SEGURO: 0, OUTRAS_DESPESAS: 0, ADIC_FINANCEIRO: 0, FORMA_PAGAMENTO: 0, FILIAL: 1, CLIENTE: 7, FRETE: 'C', TRIBUTOS: 'S', TRANSACAO: 0 }]);
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	base();
});

const versaoAtual = async () => (await pedidoVersao.calcular(10)).versao;

describe('versão (services/vendas/pedido_versao.js)', () => {
	test('montar: situação à vista, muda com o conteúdo e com a atualização do cabeçalho', () => {
		const a = pedidoVersao.montar({ situacao: 'EA', atualizacao: '2026-11-16 10:00:00', produtos: [{ s: 1, p: 26, q: '2.0000000', u: 100, d: 0 }] });
		expect(a).toMatch(/^EA\.[0-9a-f]{16}$/);
		expect(pedidoVersao.montar({ situacao: 'EA', atualizacao: '2026-11-16 10:00:00', produtos: [{ s: 1, p: 26, q: 2, u: '100.0000000', d: '0.00' }] })).toBe(a);
		expect(pedidoVersao.montar({ situacao: 'EA', atualizacao: '2026-11-16 10:00:00', produtos: [{ s: 1, p: 26, q: 3, u: 100, d: 0 }] })).not.toBe(a);
		expect(pedidoVersao.montar({ situacao: 'EA', atualizacao: '2026-11-16 10:00:01', produtos: [{ s: 1, p: 26, q: 2, u: 100, d: 0 }] })).not.toBe(a);
		expect(pedidoVersao.situacaoDaVersao(a)).toBe('EA');
		expect(pedidoVersao.situacaoDaVersao('qualquer')).toBeNull();
	});

	test('GET /pedidos_venda/:id devolve a versão (e a quantidade movimentada dos itens)', async () => {
		quando(/c\.CODIGO AS codigo, c\.TIPO AS tipo, c\.FILIAL AS filial/, [{ codigo: 10, tipo: '1', situacao: 'EA', filial: 1, vendedor_codigo: 3 }]);
		quando(/p\.QTDE_MOV AS movimentado/, [{ sequencia: 1, produto_codigo: 26, quantidade: 2, unitario: 100, desconto: 0, separado: 0, movimentado: 1, faturado: 0 }]);
		const res = await pedir(pedidos.read);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.versao).toBe(await versaoAtual());
		expect(res.corpo.itens[0].movimentado).toBe(1);
	});
});

describe('PUT /pedidos_venda/:id com versão', () => {
	test('versão igual: grava, trava a linha (FOR UPDATE) na transação e devolve a versão nova', async () => {
		const versao = await versaoAtual();
		banco.consultas = [];
		const res = await pedir(gravacao.alterar, { body: { versao, contato: 'Ana' } });
		expect(res.statusCode).toBe(200);
		expect(gravados(/UPDATE teste_principal\.cad_orca/)).toHaveLength(1);
		const travadas = banco.consultas.filter((c) => /versao \*\/ SITUACAO/.test(c.sql) && c.transaction);
		expect(travadas).toHaveLength(1);
		expect(travadas[0].sql).toMatch(/FOR UPDATE/);
		expect(res.corpo.versao).toMatch(/^EA\./);
	});

	test('versão diferente (outra pessoa alterou): 409 "alterado" com quem, onde e quando; nada gravado', async () => {
		const versao = await versaoAtual();
		itens[0].q = '5.0000000';
		cabecalho.atualizacao = '2026-11-16 10:05:00';
		logAlteracao = [{ data_hora: '2026-11-16 10:05:01', apelido: 'Rafael', origem: 'SAXWEB' }];
		const res = await pedir(gravacao.alterar, { body: { versao, contato: 'Ana' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.codigo).toBe('alterado');
		expect(res.corpo.message).toMatch(/por Rafael no SAX Web em 16\/11 às 10:05/);
		expect(res.corpo.message).toMatch(/não foram gravadas/);
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('sem auditoria do SAX Web: a alteração é atribuída ao SAX desktop', async () => {
		const versao = await versaoAtual();
		cabecalho.atualizacao = '2026-11-16 11:00:00';
		const res = await pedir(gravacao.alterar, { body: { versao } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/SAX desktop/);
	});

	test('virou pedido (aprovado) enquanto editava: 409 "situacao", nada gravado', async () => {
		const versao = await versaoAtual();
		cabecalho.situacao = 'AI';
		logAlteracao = [{ data_hora: '2026-11-16 10:07:00', apelido: 'Marta', origem: 'APP' }];
		const res = await pedir(gravacao.alterar, { body: { versao, produtos: [{ sequencia: 1, produto: 26, quantidade: 1, unitario: 100 }] } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo).toMatchObject({ codigo: 'situacao', situacao: 'AI' });
		expect(res.corpo.message).toMatch(/foi aprovado e virou pedido por Marta no aplicativo/);
		expect(banco.gravacoes).toHaveLength(0);
	});

	test('mudou entre a conferência e a transação: a conferência com a linha travada pega', async () => {
		const versao = await versaoAtual();
		let chamadas = 0;
		quando(/versao \*\/ SITUACAO AS versao_situacao/, () => {
			chamadas += 1;
			return [{ versao_situacao: 'EA', versao_atualizacao: chamadas > 1 ? '2026-11-16 10:09:00' : cabecalho.atualizacao }];
		});
		const res = await pedir(gravacao.alterar, { body: { versao, contato: 'Ana' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.codigo).toBe('alterado');
		expect(gravados(/UPDATE teste_principal\.cad_orca/)).toHaveLength(0);
	});

	test('sem versão no corpo: como antes (grava sem conferir)', async () => {
		cabecalho.atualizacao = '2026-11-16 12:00:00';
		const res = await pedir(gravacao.alterar, { body: { contato: 'Ana' } });
		expect(res.statusCode).toBe(200);
		expect(banco.consultas.filter((c) => /log_alteracao/.test(c.sql))).toHaveLength(0);
	});

	test('pedido aprovado com produtos, serviços ou parcelas no corpo: 409 (antes ignorava e respondia 200)', async () => {
		registro.situacao = 'AI';
		cabecalho.situacao = 'AI';
		for (const lista of ['produtos', 'servicos', 'parcelas']) {
			const res = await pedir(gravacao.alterar, { body: { [lista]: [] } });
			expect(res.statusCode).toBe(409);
			expect(res.corpo.codigo).toBe('situacao');
		}
		expect(banco.gravacoes).toHaveLength(0);
		// Só dados gerais continua valendo
		const res = await pedir(gravacao.alterar, { body: { contato: 'Ana' } });
		expect(res.statusCode).toBe(200);
		expect(gravados(/UPDATE teste_principal\.cad_orca/)).toHaveLength(1);
	});

	test('item do meio removido: as sequências 1 e 3 ficam, a 2 é apagada e o item novo entra na 4', async () => {
		const versao = await versaoAtual();
		const res = await pedir(gravacao.alterar, {
			body: {
				versao,
				produtos: [
					{ sequencia: 1, produto: 26, quantidade: 2, unitario: 100, desconto: 0 },
					{ sequencia: 3, produto: 28, quantidade: 4, unitario: 10, desconto: 0 },
					{ sequencia: 4, produto: 29, quantidade: 1, unitario: 30, desconto: 0 },
				],
			},
		});
		expect(res.statusCode).toBe(200);
		const atualizados = gravados(/UPDATE teste_principal\.pro_orca/).map((g) => g.repl.w_SEQUENCIA);
		expect(atualizados).toEqual([1, 3]);
		const incluidos = gravados(/INSERT INTO teste_principal\.pro_orca/).map((g) => g.repl.SEQUENCIA);
		expect(incluidos).toEqual([4]);
		const apagados = gravados(/DELETE FROM teste_principal\.pro_orca WHERE ORCAMENTO = :codigo AND SEQUENCIA IN/);
		expect(apagados).toHaveLength(1);
		expect(apagados[0].repl.remover).toEqual([2]);
	});

	test('item separado não pode ser removido nem ficar abaixo do separado (422, nada gravado em pro_orca)', async () => {
		itens[1].sep = 1;
		const versao = await versaoAtual();
		const res = await pedir(gravacao.alterar, {
			body: { versao, produtos: [{ sequencia: 1, produto: 26, quantidade: 2, unitario: 100 }, { sequencia: 3, produto: 28, quantidade: 4, unitario: 10 }] },
		});
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.join(' ')).toMatch(/item 2\) já foi separado/);
		expect(gravados(/pro_orca/)).toHaveLength(0);
	});
});
