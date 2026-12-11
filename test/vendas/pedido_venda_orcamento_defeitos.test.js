/*
 * Etapa 1 da comparação do lançamento de orçamento (docs/vendas_orcamento_comparacao): defeitos da web que dependem
 * da API.
 *  - E-mail e impressão do registro (POST /pedidos_venda/:id/email e as rotas antigas GET /pedido/imprimir/:id/:config
 *    e POST /pedido/enviar_email) conferem a visibilidade e a permissão de imprimir do desktop (FuncaoImprimirOrca):
 *    017.09 em orçamento/OS/contrato em aberto, 019.08 no que já é pedido.
 *  - Complemento do serviço: sem "complemento" no corpo a gravação mantém o gravado (a tela deixou de mandar "", que
 *    apagava o complemento lançado no desktop).
 *  - Desconto geral: rateado nos itens, o total cai e as parcelas do total antigo são recusadas (422) — a tela refaz o
 *    total e as parcelas ao mudar o desconto.
 * Sem banco: roteador de SQL falso e modelos simulados.
 * Rodar: npx jest test/vendas/pedido_venda_orcamento_defeitos.test.js
 */

const banco = { regras: [], gravacoes: [] };
const quando = (padrao, resposta) => banco.regras.unshift([padrao, resposta]);
const gravados = (padrao) => banco.gravacoes.filter((g) => padrao.test(g.sql));
jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (cb) => cb({ tx: true })),
	query: jest.fn(async (sql, opcoes = {}) => {
		const repl = opcoes.replacements || {};
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) {
			banco.gravacoes.push({ sql, repl });
			return opcoes.type === 'INSERT' ? [1] : [];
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
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste', config: () => '',
	porEmpresa: (criar) => { const v = criar(); return () => v; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({
	visivel: jest.fn(async () => true), validar: jest.fn(async () => {}), preencherPadroes: jest.fn(async () => {}),
	avisoOrcamentoAberto: jest.fn(async () => ''), regrasTela: jest.fn(async () => ({})),
}));
jest.mock('../../services/precos', () => ({ bloqueio: { conferir: jest.fn(async () => []) } }));
jest.mock('../../services/vendas/pedidos', () => ({ details: jest.fn() }));
// Envio pela conta de e-mail do colaborador ou da empresa (services/vendas/orcamento_email.js), sem servidor de e-mail
jest.mock('../../services/vendas/orcamento_email', () => {
	class ErroEmail extends Error { constructor(m, s = 422) { super(m); this.status = s; } }
	return {
		ErroEmail, EMAIL_VALIDO: /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/,
		enviar: jest.fn(async () => ({ conta: { origem: 'empresa', rotulo: 'conta de orçamentos da empresa', remetente: 'vendas@exemplo.com.br' }, aviso: null, assunto: 'Orçamento 10' })),
	};
});
jest.mock('../../services/integracao/xkeychat_fila', () => ({ enfileirar: jest.fn(), processarAgora: jest.fn() }));
jest.mock('../../models/parametro/parametros', () => ({}));
jest.mock('../../models/vendas/pedido_item', () => ({}));
jest.mock('http', () => ({ ...jest.requireActual('http'), request: jest.fn(() => ({ on: jest.fn(), setTimeout: jest.fn(), write: jest.fn(), end: jest.fn() })) }));

const http = require('http');
const helper = require('../../utils/helper.util');
const regrasVenda = require('../../controllers/vendas/pedido_venda_parametros');
const emailServico = require('../../services/vendas/orcamento_email');
const acoes = require('../../controllers/vendas/pedido_venda_acoes');
const pedidoAntigo = require('../../controllers/vendas/pedido');
const gravacao = require('../../controllers/vendas/pedido_venda_gravacao');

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

let registro;
// Permissões do usuário (helper.verificarPermissao): todas, menos as da lista
let negadas;
beforeEach(() => {
	jest.clearAllMocks();
	banco.regras = [];
	banco.gravacoes = [];
	negadas = [];
	helper.verificarPermissao.mockImplementation(async (codigo) => !negadas.includes(codigo));
	regrasVenda.visivel.mockImplementation(async () => true);
	emailServico.enviar.mockClear();
	registro = { codigo: 10, tipo: '1', situacao: 'EA', filial: 1, setor: 1, vendedor: 3, cliente: 7, faturado: 0, separado: 0, separacao: 'N', linhas: 1, contrato_pai: null, data_pedido: null };
	quando(/AS faturado/, () => [registro]);
	quando(/information_schema\.COLUMNS/, (r) => ({
		ser_orca: ['ORCAMENTO', 'SEQUENCIA', 'SERVICO', 'QUANTIDADE', 'UNITARIO', 'DESCONTO', 'COMPLEMENTO', 'UNIT_ORIG', 'PRECO_TABELA'],
	}[r.tabela] || []).map((c) => ({ c })));
});

describe('e-mail e impressão: permissão de imprimir do desktop (017.09 / 019.08)', () => {
	test('POST /pedidos_venda/:id/email sem 017.09 (orçamento em aberto): 403 com o caminho e nada é enviado', async () => {
		negadas = ['017.09'];
		const res = await pedir(acoes.email, { body: { email: 'cliente@exemplo.com.br' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/imprimir ou enviar por e-mail o orçamento 10/);
		expect(res.corpo.message).toMatch(/017 - Contratos \(em aberto\)\/Orçamentos\/Ordens de serviço &gt; Marcar Visualizar \(017\.09\)/);
		expect(emailServico.enviar).not.toHaveBeenCalled();
	});

	test('pedido (aprovado) exige 019.08, e não a 017.09', async () => {
		registro.situacao = 'AI';
		negadas = ['019.08'];
		let res = await pedir(acoes.email, { body: { email: 'cliente@exemplo.com.br' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/o pedido 10/);
		expect(res.corpo.message).toMatch(/019 - Contratos \(finalizados\)\/Pedidos &gt; Marcar Visualizar \(019\.08\)/);
		negadas = ['017.09'];
		res = await pedir(acoes.email, { body: { email: 'cliente@exemplo.com.br' } });
		expect(res.statusCode).toBe(200);
		expect(emailServico.enviar).toHaveBeenCalledTimes(1);
	});

	test('ordem de serviço em aberto: mensagem no feminino e 017.09', async () => {
		registro.tipo = '3';
		negadas = ['017.09'];
		const res = await pedir(acoes.email, { body: { email: 'cliente@exemplo.com.br' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/a ordem de serviço 10/);
	});

	test('com a permissão: envia (e o e-mail inválido continua 422)', async () => {
		let res = await pedir(acoes.email, { body: { email: 'cliente@exemplo.com.br' } });
		expect(res.statusCode).toBe(200);
		expect(emailServico.enviar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ codigo: 10 }), expect.objectContaining({ para: ['cliente@exemplo.com.br'] }));
		res = await pedir(acoes.email, { body: { email: 'sem-arroba' } });
		expect(res.statusCode).toBe(422);
	});

	test('registro de empresa/setor não liberado: 404, antes de conferir a permissão', async () => {
		regrasVenda.visivel.mockImplementation(async () => false);
		negadas = ['017.09'];
		const res = await pedir(acoes.email, { body: { email: 'cliente@exemplo.com.br' } });
		expect(res.statusCode).toBe(404);
		expect(emailServico.enviar).not.toHaveBeenCalled();
	});

	test('rota antiga GET /pedido/imprimir/:id/:config sem 017.09: 403 e o serviço de impressão do desktop não é chamado', async () => {
		negadas = ['017.09'];
		const res = await pedir(pedidoAntigo.imprimir, { params: { id: 10, config: 1 } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Marcar Visualizar \(017\.09\)/);
		expect(http.request).not.toHaveBeenCalled();
	});

	test('rota antiga de impressão com a permissão: segue para o serviço do desktop', async () => {
		await pedir(pedidoAntigo.imprimir, { params: { id: 10, config: 1 } });
		expect(http.request).toHaveBeenCalledTimes(1);
		expect(http.request.mock.calls[0][0].path).toMatch(/id=10&configuracao_impressao_id=1/);
	});

	test('rota antiga POST /pedido/enviar_email: 403 sem a permissão, 404 sem visibilidade, envia com ela', async () => {
		negadas = ['017.09'];
		let res = await pedir(pedidoAntigo.enviar_email, { params: {}, body: { codigo: 10, email: 'cliente@exemplo.com.br' } });
		expect(res.statusCode).toBe(403);
		regrasVenda.visivel.mockImplementation(async () => false);
		res = await pedir(pedidoAntigo.enviar_email, { params: {}, body: { codigo: 10, email: 'cliente@exemplo.com.br' } });
		expect(res.statusCode).toBe(404);
		expect(emailServico.enviar).not.toHaveBeenCalled();
		regrasVenda.visivel.mockImplementation(async () => true);
		negadas = [];
		res = await pedir(pedidoAntigo.enviar_email, { params: {}, body: { codigo: 10, email: 'cliente@exemplo.com.br' } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toMatch(/E-mail enviado para cliente@exemplo\.com\.br pela conta de orçamentos da empresa/);
	});
});

describe('complemento do serviço (ser_orca.COMPLEMENTO)', () => {
	const { gravarServicos } = gravacao.interno;
	beforeEach(() => {
		quando(/SELECT SEQUENCIA s, SERVICO v, QTDE_FATURADA fat, QTDE_MOV mov FROM teste_principal\.ser_orca/, [{ s: 1, v: 11, fat: 0, mov: 0 }]);
	});

	test('sem "complemento" no corpo (como a tela grava agora): atualiza o serviço sem tocar no complemento', async () => {
		const erros = [];
		await gravarServicos(10, [{ sequencia: 1, servico: 11, quantidade: 2, unitario: 38, desconto: 0, bruto: 76 }], { tx: true }, erros);
		expect(erros).toEqual([]);
		const [upd] = gravados(/UPDATE teste_principal\.ser_orca/);
		expect(upd.sql).not.toMatch(/COMPLEMENTO/);
		expect(upd.repl).toEqual(expect.objectContaining({ SERVICO: 11, QUANTIDADE: 2, UNITARIO: 38, w_SEQUENCIA: 1 }));
	});

	test('com "complemento" no corpo: grava o informado (contrato da rota, inclusive "" — por isso a tela não manda mais)', async () => {
		const erros = [];
		await gravarServicos(10, [{ sequencia: 1, servico: 11, quantidade: 1, unitario: 38, desconto: 0, bruto: 38, complemento: '' }], { tx: true }, erros);
		const [upd] = gravados(/UPDATE teste_principal\.ser_orca/);
		expect(upd.sql).toMatch(/`COMPLEMENTO` = :COMPLEMENTO/);
		expect(upd.repl.COMPLEMENTO).toBe('');
	});
});

describe('desconto geral e parcelas', () => {
	const { ratearDesconto, validarPagamento, totais } = gravacao.interno;
	const itens = () => [{ sequencia: 1, produto: 4, quantidade: 10, unitario: 21.9, desconto: 20, bruto: 219 }];

	test('20 % de desconto geral: rateado no item, o total cai e as parcelas do total antigo são recusadas (422)', () => {
		const produtos = itens();
		ratearDesconto(produtos, 43.8);
		expect(produtos[0].desconto).toBe(43.8);
		const t = totais(produtos, []);
		expect(t.TOTAL_PRODUTOS - t.DESC_PROD).toBeCloseTo(175.2, 2);
		const erros = [];
		validarPagamento({ finalizar: false, os: false, produtos, servicos: [], parcelas: [{ parcela: 1, valor: 199 }], total: 175.2, forma: 1 }, erros);
		expect(erros).toEqual(['As parcelas somam 199,00 e o total é 175,20. Gere as parcelas de novo.']);
	});

	test('parcelas refeitas com o total novo (o que a tela faz ao mudar o desconto): sem erro', () => {
		const produtos = itens();
		ratearDesconto(produtos, 43.8);
		const erros = [];
		validarPagamento({ finalizar: false, os: false, produtos, servicos: [], parcelas: [{ parcela: 1, valor: 87.6 }, { parcela: 2, valor: 87.6 }], total: 175.2, forma: 3 }, erros);
		expect(erros).toEqual([]);
	});

	test('desconto geral rateado em vários itens fecha no centavo (sobra no último)', () => {
		const produtos = [
			{ sequencia: 1, desconto: 0, bruto: 100 }, { sequencia: 2, desconto: 0, bruto: 33.33 }, { sequencia: 3, desconto: 0, bruto: 66.67 },
		];
		ratearDesconto(produtos, 20);
		expect(produtos.reduce((s, i) => s + i.desconto, 0)).toBeCloseTo(20, 2);
		expect(produtos.map((i) => i.desconto)).toEqual([10, 3.33, 6.67]);
	});
});
