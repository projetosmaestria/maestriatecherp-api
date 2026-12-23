/*
 * Etapa 2 do lançamento de orçamento (decisões 1, 2 e 3 de 20/11/2026, docs/vendas_orcamento_comparacao/decisoes.md):
 * preço de venda do item para o cliente, desconto máximo, preço mínimo e liberação do supervisor na API.
 *  - POST /pedidos_venda/precos: preço pelo serviço único (services/precos/venda.js) e as permissões; 403 sem 017.05/06.
 *  - POST /pedidos_venda/liberacao_preco: login do supervisor com 017.14 (403 sem ela, 422 senha errada, 409 com o
 *    parâmetro DESCONTO_ACIMA_MAX_SUPERVISOR desligado), código assinado e auditoria.
 *  - POST /pedidos_venda (gravação): 422 com o que passou do limite (mínimo, 017.61, 017.36), liberação aceita só do
 *    próprio usuário e produto, unitário ausente preenchido pelo preço do cliente, nada gravado quando recusa.
 *  Sem 409/404 próprios: a liberação não grava registro de vínculo e a visibilidade por empresa é a da gravação
 *  (coberta em pedido_venda_versao/orcamento_defeitos).
 * Sem banco: roteador de SQL falso e modelos simulados.
 * Rodar: npx jest test/vendas/pedido_venda_precos.test.js
 */

process.env.SECRET = process.env.SECRET || 'segredo-de-teste';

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
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', config: () => '',
	porEmpresa: (criar) => { const v = criar(); return () => v; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({
	visivel: jest.fn(async () => true), validar: jest.fn(async () => {}), preencherPadroes: jest.fn(async () => {}),
	avisoOrcamentoAberto: jest.fn(async () => ''), regrasTela: jest.fn(async () => ({})),
}));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({
	codigoDoParametro: jest.fn(async () => 0), resolver: jest.fn(() => ({ codigo: 0, origem: 'nenhuma' })), validar: jest.fn(async () => []),
}));
jest.mock('../../services/vendas/colaborador_acesso', () => ({ verificarLogin: jest.fn() }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const acesso = require('../../services/vendas/colaborador_acesso');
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
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};

let negadas;
let parametros;
const COLUNAS = {
	parametros: ['APLICAR_DESCONTO_CLIENTE', 'PROM_DIRETA', 'INDICE', 'DESCONTO_ACIMA_MAX_SUPERVISOR'],
	cad_clie: ['PERC_DESC', 'PERC_ACRESC', 'VAL_FATOR'],
	cad_fpgt: ['DESCONTO', 'ACRESCIMO', 'DESC_MAXIMO'],
	cad_prod: ['INDEXADO', 'USAR_DESC'],
	prod_tabprecos: ['PRECO_MINIMO', 'PRECO_MINIMO_PROMOCAO', 'PROMOCIONAL_MARCADO', 'LIG_PROD_REFERENCIA'],
	empresas: ['DECIMAL_PROD_UNIT_VENDAS', 'DECIMAL_PROD_UNIT'],
	descmax_prod: ['LIG_COD_REFERENCIA'],
};
beforeEach(() => {
	jest.clearAllMocks();
	banco.regras = [];
	banco.gravacoes = [];
	negadas = [];
	parametros = { adc: 'I', prom: 'S', indice: 0, sup: 'S', s: 'S' };
	helper.verificarPermissao.mockImplementation(async (codigo) => !negadas.includes(codigo));
	quando(/information_schema\.COLUMNS/, (r) => (COLUNAS[r.tabela] || []).map((c) => ({ c, COLUMN_NAME: c })));
	quando(/FROM teste_principal\.parametros/, () => [parametros]);
	// Cliente 7 com 5% de desconto; forma 3 com 10% de desconto máximo
	quando(/FROM teste_publico\.cad_clie c WHERE/, [{ pd: 5, pa: 0, vf: 0 }]);
	quando(/FROM teste_publico\.cad_fpgt f WHERE/, [{ codigo: 3, descricao: '30/60', d: 0, a: 0, m: 10 }]);
	quando(/FROM teste_principal\.empresas e WHERE/, [{ v: 2, u: 2 }]);
	quando(/FROM teste_publico\.cad_prod p WHERE p\.CODIGO IN/, [{ c: 4, i: 'N', u: 'N' }]);
	quando(/FROM teste_publico\.unid_prod WHERE PRODUTO IN/, [{ p: 4, item: 1, sigla: 'UN', fv: 1, ps: 'S' }]);
	quando(/FROM teste_publico\.prod_tabprecos t WHERE/, [{ p: 4, tab: 1, preco: 100, promo: 0, pm: 'N', vp: null, pmin: 0, pminp: 0 }]);
	quando(/FROM teste_publico\.tab_precos WHERE CODIGO IN/, [{ c: 1, d: 'Varejo' }]);
	// Tabela padrão do cadastro (sem a do cliente, do usuário e da empresa): a 1
	quando(/FROM teste_publico\.tab_precos WHERE PADRAO = 'S'/, [{ c: 1, d: 'Varejo' }]);
	// Gravação: códigos existem
	quando(/SELECT 1 FROM teste_/, [{ 1: 1 }]);
	quando(/SELECT CODIGO c FROM teste_publico\.cad_prod WHERE CODIGO IN/, [{ c: 4 }]);
	quando(/SELECT TRIM\(APELIDO\) a FROM teste_publico\.cad_vend/, [{ a: 'Supervisora' }]);
	quando(/SELECT TRIM\(DESCRICAO\) d FROM teste_publico\.cad_prod/, [{ d: 'Cimento' }]);
	acesso.verificarLogin.mockImplementation(async (u, s) => (s === 'certa' ? { ok: true, codigo: 9 } : { ok: false, mensagem: 'Usuário ou senha inválidos.' }));
});

const corpo = (produto = {}) => ({
	filial_id: 1, cliente_id: 7, vendedor_id: 3, setor_id: 1, tabela_id: 1, forma_pagamento_id: 3,
	produtos: [{ sequencia: 1, produto: 4, quantidade: 2, unitario: 95, desconto: 0, ...produto }],
});

describe('POST /pedidos_venda/precos', () => {
	test('preço do cliente pelo serviço único, com o mínimo, de onde veio e as permissões', async () => {
		negadas = ['017.61'];
		const res = await pedir(precos.consultar, { body: { filial: 1, cliente: 7, forma_pagamento: 3, tabela: 1, produtos: [{ produto: 4, sequencia: 1 }] } });
		expect(res.statusCode).toBe(200);
		const [p] = res.corpo.produtos;
		expect(p).toEqual(expect.objectContaining({ produto: 4, sequencia: 1, unitario: 95, minimo_unitario: 85.5, desconto_maximo_perc: 10, desconto_maximo_fonte: 'forma' }));
		expect(p.origem.map((o) => o.texto)).toEqual(['Tabela 1 - Varejo: R$ 100,00', 'Desconto do cliente: − 5% (no preço)']);
		expect(res.corpo.permissoes).toEqual({ abaixo_minimo: true, trocar_tabela: true, alterar_unitario: false, alterar_unidade: true });
		expect(res.corpo.liberacao_supervisor).toBe(true);
	});

	test('só com 031.01 (nota de saída manual): consulta liberada', async () => {
		negadas = ['017.05', '017.06'];
		const res = await pedir(precos.consultar, { body: { filial: 1, cliente: 7, forma_pagamento: 3, tabela: 1, produtos: [{ produto: 4, sequencia: 1 }] } });
		expect(res.statusCode).toBe(200);
	});

	test('sem 017.05, 017.06 nem 031.01: 403 com o caminho', async () => {
		negadas = ['017.05', '017.06', '031.01'];
		const res = await pedir(precos.consultar, { body: { produtos: [{ produto: 4 }] } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Novo\(a\) \(017\.05\) ou Alterar \(017\.06\)/);
	});
});

describe('POST /pedidos_venda/liberacao_preco (supervisor)', () => {
	const pedido = { usuario: 'Supervisora', senha: 'certa', produto: 4, liquido_unitario: 80, minimo_unitario: 85.5, orcamento: 0 };

	test('login com 017.14: devolve o código assinado e registra na auditoria', async () => {
		const res = await pedir(precos.liberar, { body: pedido });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.supervisor).toBe('Supervisora');
		const lido = precos.interno.lerLiberacao(res.corpo.liberacao, 3);
		expect(lido).toEqual(expect.objectContaining({ p: 4, v: 80, s: 9 }));
		// Só para quem pediu
		expect(precos.interno.lerLiberacao(res.corpo.liberacao, 5)).toBeNull();
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_orca', entidade: 'Liberação de preço mínimo', acao: 'A' }));
		expect(acesso.verificarLogin).toHaveBeenCalledWith('Supervisora', 'certa', 'saxweb');
	});

	test('quem entrou não tem 017.14: 403 e nada liberado', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo, usuario) => !(codigo === '017.14' && usuario === 9));
		const res = await pedir(precos.liberar, { body: pedido });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Preço abaixo do mínimo \(017\.14\)/);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('senha errada: 422 com a mensagem do login (tentativa conta)', async () => {
		const res = await pedir(precos.liberar, { body: { ...pedido, senha: 'errada' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toBe('Usuário ou senha inválidos.');
	});

	test('campos faltando: 422 com a lista', async () => {
		const res = await pedir(precos.liberar, { body: { produto: 4 } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining(['Informe o usuário do supervisor.', 'Informe a senha do supervisor.']));
	});

	test('parâmetro DESCONTO_ACIMA_MAX_SUPERVISOR desligado: 409, como o desktop (não oferece a senha)', async () => {
		parametros.s = 'N';
		const res = await pedir(precos.liberar, { body: pedido });
		expect(res.statusCode).toBe(409);
		expect(acesso.verificarLogin).not.toHaveBeenCalled();
	});

	test('sem 017.05 nem 017.06: 403', async () => {
		negadas = ['017.05', '017.06'];
		const res = await pedir(precos.liberar, { body: pedido });
		expect(res.statusCode).toBe(403);
	});
});

describe('gravação (POST /pedidos_venda): preço mínimo, unitário e tabela', () => {
	test('desconto acima do máximo da forma: 422 com o que passou do limite e nada gravado', async () => {
		negadas = ['017.14'];
		// 95 com 20% = 76 por unidade; o mínimo é 95 × 0,90 = 85,50
		const res = await pedir(gravacao.criar, { body: corpo({ desconto: 38 }) });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros[0]).toMatch(/produto 4 \(item 1\) ficou abaixo do mínimo: líquido de R\$ 76,00 .* mínimo é R\$ 85,50 \(desconto máximo da forma de pagamento 30\/60; desconto máximo de 10,00%/);
		expect(res.corpo.erros[0]).toMatch(/Preço abaixo do mínimo \(017\.14\)/);
		expect(gravados(/INSERT INTO teste_principal\.cad_orca/)).toHaveLength(0);
	});

	test('com a liberação do supervisor para o produto e o valor: passa da conferência de preço', async () => {
		negadas = ['017.14'];
		const liberacao = precos.interno.assinarLiberacao({ u: 3, s: 9, sa: 'Supervisora', p: 4, v: 76 });
		const erros = [];
		const produtos = [{ sequencia: 1, produto: 4, quantidade: 2, unitario: 95, desconto: 38, bruto: 190, extras: {} }];
		const conf = await precos.prepararItens({ userId: 3 }, { cab: { FILIAL: 1, CLIENTE: 7, FORMA_PAGAMENTO: 3, TABELA_PRECO_ID: 1 }, produtos, servicos: [], corpoProdutos: [{ unitario: 95, desconto: 38, liberacao }] }, erros);
		const usadas = precos.conferirItens({ userId: 3 }, conf, { produtos, servicos: [] }, erros);
		expect(erros).toEqual([]);
		expect(usadas).toEqual([{ produto: 4, sequencia: 1, supervisor: 'Supervisora', liquido: 76 }]);
		expect(produtos[0].totalMinimo).toBe(152);
		// Liberação de outro usuário ou abaixo do valor liberado não vale
		const outra = precos.interno.assinarLiberacao({ u: 5, s: 9, sa: 'Supervisora', p: 4, v: 76 });
		const erros2 = [];
		const p2 = [{ sequencia: 1, produto: 4, quantidade: 2, unitario: 95, desconto: 38, bruto: 190, extras: {} }];
		const conf2 = await precos.prepararItens({ userId: 3 }, { cab: { FILIAL: 1, CLIENTE: 7, FORMA_PAGAMENTO: 3, TABELA_PRECO_ID: 1 }, produtos: p2, servicos: [], corpoProdutos: [{ unitario: 95, liberacao: outra }] }, erros2);
		precos.conferirItens({ userId: 3 }, conf2, { produtos: p2, servicos: [] }, erros2);
		expect(erros2).toHaveLength(1);
	});

	test('com 017.14 não há mínimo (TOTAL_MINIMO zerado, como o desktop)', async () => {
		const erros = [];
		const produtos = [{ sequencia: 1, produto: 4, quantidade: 2, unitario: 95, desconto: 150, bruto: 190, extras: {} }];
		const conf = await precos.prepararItens({ userId: 3 }, { cab: { FILIAL: 1, CLIENTE: 7, FORMA_PAGAMENTO: 3, TABELA_PRECO_ID: 1 }, produtos, servicos: [], corpoProdutos: [{ unitario: 95 }] }, erros);
		precos.conferirItens({ userId: 3 }, conf, { produtos, servicos: [] }, erros);
		expect(erros).toEqual([]);
		expect(produtos[0].totalMinimo).toBe(0);
	});

	test('unitário diferente do preço do cliente sem 017.61: 422 com o preço certo', async () => {
		negadas = ['017.61'];
		const res = await pedir(gravacao.criar, { body: corpo({ unitario: 100 }) });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros[0]).toMatch(/valor unitário do produto 4 \(item 1\) foi alterado: R\$ 100,00; o preço para este cliente e forma de pagamento é R\$ 95,00.*Alterar Valor Unitário do Produto \(017\.61\)/);
	});

	test('unitário ausente no corpo: a API usa o preço do cliente (o aplicativo pode deixar o preço com ela)', async () => {
		negadas = ['017.61', '017.14'];
		const erros = [];
		const produtos = [{ sequencia: 1, produto: 4, quantidade: 3, unitario: 0, desconto: 0, bruto: 0, extras: {} }];
		await precos.prepararItens({ userId: 3 }, { cab: { FILIAL: 1, CLIENTE: 7, FORMA_PAGAMENTO: 3, TABELA_PRECO_ID: 1 }, produtos, servicos: [], corpoProdutos: [{}] }, erros);
		expect(produtos[0]).toEqual(expect.objectContaining({ unitario: 95, bruto: 285, desconto: 0 }));
	});

	test('tabela do item diferente da do orçamento sem 017.36: 422', async () => {
		negadas = ['017.36'];
		quando(/FROM teste_publico\.prod_tabprecos t WHERE/, [
			{ p: 4, tab: 1, preco: 100, promo: 0, pm: 'N', vp: null, pmin: 0, pminp: 0 },
			{ p: 4, tab: 2, preco: 90, promo: 0, pm: 'N', vp: null, pmin: 0, pminp: 0 }]);
		const res = await pedir(gravacao.criar, { body: corpo({ tabela: 2, unitario: 85.5 }) });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.join(' ')).toMatch(/usa a tabela de preços 2, diferente da tabela do orçamento \(1\).*Alterar Tabela de Preços \(017\.36\)/);
	});

	test('tabela do cabeçalho: padrão do desktop (cliente → usuário → empresa); outra sem 017.36 = 422; edição mantendo a gravada passa', async () => {
		negadas = ['017.36'];
		quando(/FROM teste_publico\.tabprecos_cliente x/, [{ c: 2, d: 'Atacado' }]);
		let erros = [];
		await precos.conferirTabelaCabecalho({ userId: 3 }, { cab: { CLIENTE: 7, FILIAL: 1, TABELA_PRECO_ID: 1 }, informada: true }, erros);
		expect(erros[0]).toMatch(/tabela de preços 1 é diferente da tabela padrão \(2 - Atacado\).*Alterar Tabela de Preços \(017\.36\)/);
		erros = [];
		await precos.conferirTabelaCabecalho({ userId: 3 }, { cab: { CLIENTE: 7, FILIAL: 1, TABELA_PRECO_ID: 2 }, informada: true }, erros);
		expect(erros).toEqual([]);
		// Sem tabela no corpo de um orçamento novo: vale a padrão do cliente
		const cab = { CLIENTE: 7, FILIAL: 1, TABELA_PRECO_ID: 1 };
		await precos.conferirTabelaCabecalho({ userId: 3 }, { cab, informada: false }, erros);
		expect(cab.TABELA_PRECO_ID).toBe(2);
		// Edição: a tabela gravada continua valendo, mesmo diferente da padrão
		await precos.conferirTabelaCabecalho({ userId: 3 }, { cab: { TABELA_PRECO_ID: 5 }, informada: true, gravado: { TABELA_PRECO_ID: 5, CLIENTE: 7, FILIAL: 1 } }, erros);
		expect(erros).toEqual([]);
		// Sem tabela do cliente: a do usuário logado
		quando(/FROM teste_publico\.tabprecos_cliente x/, []);
		quando(/FROM teste_publico\.tabprecos_vendedor x/, [{ c: 6, d: 'Revenda' }]);
		expect(await precos.tabelaPadrao({ cliente: 7, filial: 1, usuario: 3 })).toEqual({ codigo: 6, descricao: 'Revenda', origem: 'vendedor' });
		// Com a 017.36, qualquer tabela
		negadas = [];
		erros = [];
		await precos.conferirTabelaCabecalho({ userId: 3 }, { cab: { CLIENTE: 7, FILIAL: 1, TABELA_PRECO_ID: 4 }, informada: true }, erros);
		expect(erros).toEqual([]);
	});

	test('alteração: item gravado sem mudança não é conferido de novo (preço antigo e liberação de antes continuam)', async () => {
		negadas = ['017.14', '017.61'];
		quando(/FROM teste_principal\.cad_orca WHERE CODIGO = :c/, [{ FILIAL: 1, CLIENTE: 7, FORMA_PAGAMENTO: 3, TABELA_PRECO_ID: 1 }]);
		quando(/FROM teste_principal\.pro_orca WHERE ORCAMENTO = :c/, [{ s: 1, p: 4, q: 2, u: 120, d: 100, t: 1, iu: 1, fv: 1 }]);
		const erros = [];
		const produtos = [{ sequencia: 1, produto: 4, quantidade: 2, unitario: 120, desconto: 100, bruto: 240, extras: {} }];
		const conf = await precos.prepararItens({ userId: 3 }, { cab: {}, codigo: 10, produtos, servicos: [], corpoProdutos: [{ unitario: 120, desconto: 100 }] }, erros);
		precos.conferirItens({ userId: 3 }, conf, { produtos, servicos: [] }, erros);
		expect(erros).toEqual([]);
		// Trocar a forma de pagamento confere de novo todos os itens
		const p2 = [{ sequencia: 1, produto: 4, quantidade: 2, unitario: 120, desconto: 100, bruto: 240, extras: {} }];
		const conf2 = await precos.prepararItens({ userId: 3 }, { cab: { FORMA_PAGAMENTO: 4 }, codigo: 10, produtos: p2, servicos: [], corpoProdutos: [{ unitario: 120, desconto: 100 }] }, erros);
		precos.conferirItens({ userId: 3 }, conf2, { produtos: p2, servicos: [] }, erros);
		expect(erros.join(' ')).toMatch(/abaixo do mínimo/);
	});
});
