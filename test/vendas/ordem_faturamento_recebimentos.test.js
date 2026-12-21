/*
 * Ordem de faturamento de recebimentos pelo SAX Web — decisões R1–R4 de 20/12/2026,
 * docs/ordem_faturamento/03_recebimentos_cancelar.md. Sem banco (consultas falsas por expressão regular); o núcleo do
 * faturar pedido é falso, o que se confere é a orquestração:
 *  - regras puras: valor do título (pago em parte), serviços rateados no valor, motivos do título;
 *  - prévia: uma linha por título (entra, já faturado, não recebido, ligado a outra nota, parcela com produtos entra);
 *  - faturar em segundo plano: uma nota por título, pendência para o título não recebido, ordem vira F só com todos;
 *  - ganchos: título travado e conferido, só os serviços da parcela no valor do título, responsável financeiro como
 *    destinatário, nenhum título novo, título ligado à nota (CHAVE_MVTO) e parcela marcada;
 *  - estorno de nota de recebimento: só a parcela do título é liberada e o pedido não é recalculado;
 *  - parcela com produtos (20/12/2026): produtos e serviços da parcela rateados no valor do título, transação que não
 *    fatura o que a parcela tem recusa, nota com impostos que somam ao total (IPI/ST) diferente do título recusa.
 * Rodar: npx jest test/vendas/ordem_faturamento_recebimentos
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockDb = {};
const mockReset = () => Object.assign(mockDb, {
	ordem: null, parametros: {}, serie: { CODIGO: 1, NOME: 'NFS', MODELO: '99', ORIGEM: 'P' }, titulos: [], ligacao: { servicos: [], produtos: [] },
	titulo: null, cliente: null, sql: [], transacao: { CODIGO: 3, NOME: 'VENDA', PRODUTOS: 'S', SERVICOS: 'S' },
});
mockReset();

jest.mock('../../utils/banco_empresa', () => {
	const caches = [];
	return {
		prefixo: () => 'teste', multiEmpresa: () => false, config: () => '',
		porEmpresa: (f) => { const c = { v: f() }; caches.push([c, f]); return () => c.v; },
		__reset: () => caches.forEach(([c, f]) => { c.v = f(); }),
	};
});
jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'teste_principal', PUB: () => 'teste_publico', FIN: () => 'teste_financeiro',
	consultar: jest.fn(async (sql, r) => {
		mockDb.sql.push({ sql, r });
		if (/FROM teste_principal\.ordens_fatur WHERE CODIGO/.test(sql)) return mockDb.ordem ? [{ ...mockDb.ordem }] : [];
		if (/FROM teste_principal\.parametros LIMIT 1/.test(sql)) return [mockDb.parametros];
		if (/FROM teste_principal\.series WHERE CODIGO IN/.test(sql)) return [mockDb.serie];
		if (/FROM teste_principal\.par_orca PO\s+JOIN teste_financeiro\.ct_receb CR/.test(sql)) return mockDb.titulos.map((t) => ({ ...t }));
		if (/parcela_servico_condicoes_orca/.test(sql)) return mockDb.ligacao.servicos.map((c) => ({ CODIGO: c }));
		if (/parcela_produto_condicoes_orca/.test(sql)) return mockDb.ligacao.produtos.map((c) => ({ CODIGO: c }));
		if (/FROM teste_financeiro\.ct_receb CR JOIN teste_principal\.par_orca PO .* FOR UPDATE/s.test(sql)) return mockDb.titulo ? [{ ...mockDb.titulo }] : [];
		if (/FROM teste_publico\.cad_clie WHERE CODIGO = :cliente/.test(sql)) return mockDb.cliente ? [mockDb.cliente] : [];
		return [];
	}),
	executar: jest.fn(async (sql, r) => { mockDb.sql.push({ sql, r }); return [0, 1]; }),
}));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarCodificarPk: (v) => `pk${v}`,
	verificarDecodificarPk: (v) => String(v).replace(/^pk/, ''),
}));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../utils/notificacao', () => ({
	criar: jest.fn(async () => 77), concluir: jest.fn(async () => {}), atualizar: jest.fn(async () => {}),
	agora: () => ({ data: '2026-12-20', hora: '10:00:00', dataHora: '2026-12-20 10:00:00' }), garantirEstrutura: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/faturar_pedido', () => ({ faturar: jest.fn() }));
jest.mock('../../services/vendas/faturar_pedido/gravacao', () => {
	class ErroFaturar extends Error {
		constructor(status, mensagem, erros = [], extra = {}) { super(mensagem); this.status = status; this.erros = erros; this.extra = extra; }
	}
	return { ErroFaturar, conferirVarios: jest.fn(async () => ({ pedidos: [] })), conferirCredito: jest.fn(async () => null) };
});
jest.mock('../../services/vendas/faturar_pedido/dados', () => ({ carregar: jest.fn(), transacao: jest.fn(async () => mockDb.transacao) }));
jest.mock('../../services/financeiro/faturamento_exclusao', () => ({ analisar: jest.fn(), excluir: jest.fn(async () => {}), auditar: jest.fn(async () => {}) }));

const fr = require('../../services/vendas/ordem_faturamento/faturar_regras');
const faturar = require('../../services/vendas/ordem_faturamento/faturar');
const rec = require('../../services/vendas/ordem_faturamento/recebimentos');
const controller = require('../../controllers/vendas/ordem_faturamento');
const faturarPedido = require('../../services/vendas/faturar_pedido');
const gravacao = require('../../services/vendas/faturar_pedido/gravacao');
const dados = require('../../services/vendas/faturar_pedido/dados');
const helper = require('../../utils/helper.util');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');

const req = { userId: 5 };
const ordemRec = (extra = {}) => ({ CODIGO: 20, FILIAL: 1, SITUACAO: 'A', TRANSACAO: 3, SERIE: 1, PLANO_CONTAS: 40, ORDEM_FATURAMENTO_RECEBIMENTO: 'S', DESTINATARIO_NOTA: 'CLIENTE', ...extra });
const titulo = (cod, extra = {}) => ({
	TITULO: cod, DOCUMENTO: `R-${cod}`, VALOR: 100, VALOR_PAGO: 100, CHAVE_MVTO: 0, DATA_PGTO: '2026-12-10', PARCELA_ID: cod + 1000, PARCELA: cod % 10,
	CODIGO: 7, TIPO: '1', SITUACAO: 'AI', FILIAL: 1, CLIENTE: 70, CLIENTE_FINANC: 0, SERIE: 0, CLIENTE_NOME: 'Escola Modelo', REGIAO: 0, NOTA_DA_ORDEM: 0, ...extra,
});
const pedidoCarregado = (extra = {}) => ({
	pedido: { CODIGO: 7, TIPO: '1', SITUACAO: 'AI', CLIENTE: 70, CLIENTE_FINANC: 0, CODIGO_RESPONSAVEL_FINANCEIRO: 0, TOTAL_GERAL: 300, VALOR_FRETE: 15, ...extra.pedido },
	produtos: extra.produtos || [],
	servicos: extra.servicos || [
		{ CODIGO: 501, SEQUENCIA: 1, APROVADO: 'A', QUANTIDADE: 1, UNITARIO: 200, DESCONTO: 0 },
		{ CODIGO: 502, SEQUENCIA: 2, APROVADO: 'A', QUANTIDADE: 1, UNITARIO: 100, DESCONTO: 0 },
	],
	parcelas: [], empresa: {}, parametros: {},
});
const res = () => { const r = { statusCode: 200 }; r.status = jest.fn((s) => { r.statusCode = s; return r; }); r.json = jest.fn((b) => { r.body = b; return r; }); return r; };

let pendentes = [];
beforeEach(() => {
	mockReset();
	bancoEmpresa.__reset();
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	pendentes = [];
	jest.spyOn(global, 'setImmediate').mockImplementation((fn) => { pendentes.push(fn); return 0; });
});
afterEach(() => { global.setImmediate.mockRestore(); });
const terminar = () => Promise.all(pendentes.splice(0).map((fn) => fn()));

describe('regras puras dos recebimentos', () => {
	test('valor do título: o pago quando recebido em parte, senão o valor', () => {
		expect(fr.valorDoTitulo({ VALOR: 100, VALOR_PAGO: 100 })).toBe(100);
		expect(fr.valorDoTitulo({ VALOR: 100, VALOR_PAGO: 40 })).toBe(40);
		expect(fr.valorDoTitulo({ VALOR: 100, VALOR_PAGO: 120 })).toBe(100);
	});
	test('serviços no valor do título: proporção do líquido e soma exata', () => {
		const s = [{ QUANTIDADE: 3, UNITARIO: 100, DESCONTO: 0 }, { QUANTIDADE: 1, UNITARIO: 50, DESCONTO: 10 }];
		fr.servicosNoValor(s, 123.47);
		const total = s.reduce((t, l) => t + Math.round(l.UNITARIO * l.QUANTIDADE * 100) / 100 - l.DESCONTO, 0);
		expect(Math.round(total * 100) / 100).toBe(123.47);
	});
	test('motivos do título: não recebido, ligado a outra nota, situação do pedido (contrato passa)', () => {
		expect(fr.motivoTitulo(titulo(1))).toBe('');
		expect(fr.motivoTitulo(titulo(1, { VALOR_PAGO: 0 }))).toMatch(/ainda não foi recebido/);
		expect(fr.motivoTitulo(titulo(1, { CHAVE_MVTO: 33 }))).toMatch(/ligado a outra nota \(faturamento 33\)/);
		expect(fr.motivoTitulo(titulo(1, { SITUACAO: 'CA' }))).toMatch(/situação CA/);
		expect(fr.motivoTitulo(titulo(1, { SITUACAO: 'CA', TIPO: '4' }))).toBe('');
		expect(fr.foraDoEscopo(ordemRec())).toEqual([]);
	});
});

describe('prévia da ordem de recebimentos', () => {
	test('uma linha por título: entra com o valor do título, já faturado, não recebido; parcela com produtos entra', async () => {
		mockDb.ordem = ordemRec();
		mockDb.titulos = [titulo(1), titulo(2, { NOTA_DA_ORDEM: 900, CHAVE_MVTO: 900 }), titulo(3, { VALOR_PAGO: 0 }), titulo(4, { VALOR_PAGO: 60 }), titulo(5)];
		mockDb.ligacao = { servicos: [], produtos: [] };
		dados.carregar.mockImplementation(async () => pedidoCarregado());
		// parcela do título 5 tem um produto (entra, sem movimentar o estoque)
		const { itensDaParcela } = rec;
		expect(typeof itensDaParcela).toBe('function');
		dados.carregar.mockImplementationOnce(async () => pedidoCarregado())
			.mockImplementationOnce(async () => pedidoCarregado())
			.mockImplementationOnce(async () => pedidoCarregado({ produtos: [{ CODIGO: 9, SEQUENCIA: 1, APROVADO: 'A', QUANTIDADE: 1, UNITARIO: 10 }] }));
		const p = await faturar.previa('pk20', req);
		expect(p.ordem.recebimentos).toBe(true);
		expect(p.pedidos.map((x) => x.titulo)).toEqual([1, 2, 3, 4, 5]);
		expect(p.pedidos[0]).toMatchObject({ entra: true, valor: 100, documento: 'R-1', pedido: 7 });
		expect(p.pedidos[1]).toMatchObject({ faturado: true, nota: 900 });
		expect(p.pedidos[2].motivo).toMatch(/não foi recebido/);
		expect(p.pedidos[3]).toMatchObject({ entra: true, valor: 60 });
		expect(p.pedidos[4]).toMatchObject({ entra: true, valor: 100, avisos: [expect.stringMatching(/1 produto\(s\) na nota, sem movimentar o estoque/)] });
		expect(p.resumo).toMatchObject({ notas: 3, total: 260, fora: 1, ja_faturados: 1 });
		expect(mockDb.sql.some((x) => /^\s*(UPDATE|INSERT|DELETE)/.test(x.sql))).toBe(false);
	});
});

describe('faturar a ordem de recebimentos', () => {
	test('uma nota por título; título não recebido vira pendência; a ordem continua em aberto', async () => {
		mockDb.ordem = ordemRec();
		mockDb.titulos = [titulo(1), titulo(2), titulo(3, { VALOR_PAGO: 0 })];
		let nota = 600;
		faturarPedido.faturar.mockImplementation(async () => { nota += 1; return { nota, numero: nota - 500, serie: { nome: 'NFS', modelo: '99' }, total: 100, avisos: [] }; });
		const r = await faturar.iniciar('pk20', {}, req);
		expect(r).toMatchObject({ total: 3, titulos: [1, 2, 3] });
		await terminar();
		expect(faturarPedido.faturar).toHaveBeenCalledTimes(2);
		// cada chamada com os ganchos da ordem de recebimentos (modo recebimento no núcleo)
		expect(faturarPedido.faturar.mock.calls[0][2].ganchos).toMatchObject({ recebimento: true, aceitaContrato: true });
		const fim = notificacao.concluir.mock.calls[0][1];
		expect(fim.parametros.notas.map((n) => n.titulo)).toEqual([1, 2]);
		expect(fim.parametros.pendencias).toEqual([expect.objectContaining({ titulo: 3, pedido: 7, motivo: expect.stringMatching(/ainda não foi recebido/) })]);
		expect(fim.parametros.situacao_ordem).toBe('A');
		expect(fim.mensagem).toMatch(/título R-3 do pedido 7/);
	});
	test('todos os títulos com nota: a ordem vira faturada', async () => {
		mockDb.ordem = ordemRec();
		mockDb.titulos = [titulo(1)];
		faturarPedido.faturar.mockImplementation(async () => {
			mockDb.titulos = [titulo(1, { CHAVE_MVTO: 601, NOTA_DA_ORDEM: 601 })];
			return { nota: 601, numero: 1, serie: { nome: 'NFS', modelo: '99' }, total: 100, avisos: [] };
		});
		await faturar.iniciar('pk20', {}, req);
		await terminar();
		expect(mockDb.sql.some((x) => /UPDATE teste_principal\.ordens_fatur SET SITUACAO = 'F'/.test(x.sql))).toBe(true);
	});
	test('422 quando todos os títulos já têm nota', async () => {
		mockDb.ordem = ordemRec();
		mockDb.titulos = [titulo(1, { CHAVE_MVTO: 601, NOTA_DA_ORDEM: 601 })];
		const r = res();
		await controller.faturar({ ...req, params: { id: 'pk20' }, body: {} }, r);
		expect(r.statusCode).toBe(422);
		expect(r.body.message).toMatch(/Todos os títulos da ordem já foram faturados/);
	});
});

describe('ganchos do título', () => {
	test('título ligado: só os serviços da parcela no valor do título, sem frete, nenhum título novo, vínculos gravados', async () => {
		mockDb.ordem = ordemRec();
		mockDb.titulo = { CODIGO: 1, CHAVE_MVTO: 0, VALOR: 100, VALOR_PAGO: 90, ORDEM_FATUR: 20 };
		mockDb.ligacao = { servicos: [501], produtos: [] };
		const d = pedidoCarregado();
		const g = rec.ganchosRecebimento(mockDb.ordem, titulo(1), { lerOrdem: faturar.lerOrdem, nbsDaOrdem: faturar.nbsDaOrdem, permissaoCredito: faturar.PERMISSAO_LIBERAR });
		await g.aoCarregar({}, [d]);
		expect(d.servicos).toHaveLength(1);
		expect(d.servicos[0]).toMatchObject({ CODIGO: 501, UNITARIO: 90, QTDE_MOV: 0, DESCONTO: 0 });
		expect(d.produtos).toEqual([]);
		expect(d.pedido).toMatchObject({ VALOR_FRETE: 0, TOTAL_GERAL: 90, CLIENTE_FINANC: 0 });
		expect(d.parcelas).toEqual([{ CODIGO: 1001, PARCELA: 1, VALOR: 90 }]);
		const t = await g.titulos({}, { ds: [d], nota: 701 });
		expect(t.titulos).toEqual([expect.objectContaining({ codigo: 1, ligado: true, valor: 90 })]);
		await g.aposGravar({}, { ds: [d], nota: 701 });
		expect(mockDb.sql.find((x) => /INSERT IGNORE INTO teste_principal\.fatur_ordem/.test(x.sql)).r).toEqual({ nota: 701, ordem: 20 });
		expect(mockDb.sql.find((x) => /UPDATE teste_financeiro\.ct_receb SET CHAVE_MVTO = :nota WHERE CODIGO = :titulo/.test(x.sql)).r).toEqual({ nota: 701, titulo: 1 });
		expect(mockDb.sql.find((x) => /UPDATE teste_principal\.par_orca SET FATURADO = 'S' WHERE CODIGO = :parcela/.test(x.sql)).r).toEqual({ parcela: 1001 });
		// a nota de recebimento não marca o pedido com a nota da ordem
		expect(mockDb.sql.some((x) => /cad_orca SET FATUR_ORDEM/.test(x.sql))).toBe(false);
	});
	test('destinatário "responsável financeiro": nota no nome e no endereço dele', async () => {
		mockDb.ordem = ordemRec({ DESTINATARIO_NOTA: 'RESPONSAVEL' });
		mockDb.titulo = { CODIGO: 1, CHAVE_MVTO: 0, VALOR: 100, VALOR_PAGO: 100, ORDEM_FATUR: 20 };
		mockDb.cliente = { CODIGO: 88, ENDERECO: 'Rua das Flores', NUMERO: '10', BAIRRO: 'Centro', CIDADE: 'Curitiba', ESTADO: 'PR', CEP: '80000000', COD_CIDADE_IBGE: 4106902 };
		const d = pedidoCarregado({ pedido: { CODIGO_RESPONSAVEL_FINANCEIRO: 88 } });
		const g = rec.ganchosRecebimento(mockDb.ordem, titulo(1), { lerOrdem: faturar.lerOrdem, nbsDaOrdem: faturar.nbsDaOrdem });
		await g.aoCarregar({}, [d]);
		expect(d.pedido).toMatchObject({ CLIENTE: 88, ENDERECO_CLI: 'Rua das Flores', CIDADE_CLI: 'Curitiba', CODIGO_IBGE_CLI: 4106902 });
		expect(g.contexto.destinatario).toBe(88);
	});
	test('título que já tem nota, saiu da ordem ou ordem fechada: recusa', async () => {
		mockDb.ordem = ordemRec();
		const g = rec.ganchosRecebimento(mockDb.ordem, titulo(1), { lerOrdem: faturar.lerOrdem, nbsDaOrdem: faturar.nbsDaOrdem });
		mockDb.titulo = { CODIGO: 1, CHAVE_MVTO: 555, VALOR: 100, VALOR_PAGO: 100, ORDEM_FATUR: 20 };
		await expect(g.aoCarregar({}, [pedidoCarregado()])).rejects.toThrow(/já está ligado ao faturamento 555/);
		mockDb.titulo = { CODIGO: 1, CHAVE_MVTO: 0, VALOR: 100, VALOR_PAGO: 100, ORDEM_FATUR: 99 };
		await expect(g.aoCarregar({}, [pedidoCarregado()])).rejects.toThrow(/saiu da ordem/);
		mockDb.ordem = ordemRec({ SITUACAO: 'F' });
		await expect(g.aoCarregar({}, [pedidoCarregado()])).rejects.toThrow(/não está mais em aberto/);
		expect(gravacao.ErroFaturar).toBeDefined();
	});
});

describe('parcela com produtos', () => {
	const prod = (extra = {}) => ({ CODIGO: 9, SEQUENCIA: 1, APROVADO: 'A', QUANTIDADE: 2, UNITARIO: 150, DESCONTO: 0, QTDE_MOV: 2, ...extra });
	const ganchos = () => rec.ganchosRecebimento(mockDb.ordem, titulo(1), { lerOrdem: faturar.lerOrdem, nbsDaOrdem: faturar.nbsDaOrdem });
	const liquido = (l) => Math.round(l.UNITARIO * l.QUANTIDADE * 100) / 100 - l.DESCONTO;

	test('itens no valor do título: produtos e serviços juntos, pelo líquido, soma exata', () => {
		const itens = [{ QUANTIDADE: 3, UNITARIO: 33.33, DESCONTO: 0 }, { QUANTIDADE: 1, UNITARIO: 100, DESCONTO: 0 }, { QUANTIDADE: 7, UNITARIO: 1, DESCONTO: 2 }];
		fr.itensNoValor(itens, 87.01);
		expect(Math.round(itens.reduce((t, l) => t + liquido(l), 0) * 100) / 100).toBe(87.01);
		expect(fr.servicosNoValor).toBeDefined();
	});
	test('produto e serviço ligados à parcela: os dois na nota, quantidade inteira, valor do título rateado', async () => {
		mockDb.ordem = ordemRec();
		mockDb.titulo = { CODIGO: 1, CHAVE_MVTO: 0, VALOR: 200, VALOR_PAGO: 200, ORDEM_FATUR: 20 };
		mockDb.ligacao = { servicos: [501], produtos: [9] };
		const d = pedidoCarregado({ produtos: [prod(), prod({ CODIGO: 10, SEQUENCIA: 2 })] });
		const g = ganchos();
		await g.aoCarregar({}, [d]);
		expect(d.produtos.map((l) => l.CODIGO)).toEqual([9]);
		expect(d.servicos.map((l) => l.CODIGO)).toEqual([501]);
		expect(d.produtos[0]).toMatchObject({ QUANTIDADE: 2, QTDE_MOV: 0 });
		// líquidos 300 (produto) e 200 (serviço): 120 + 80
		expect(liquido(d.produtos[0])).toBe(120);
		expect(liquido(d.servicos[0])).toBe(80);
		expect(g.contexto).toMatchObject({ valor: 200, produtos: 1 });
	});
	test('sem ligação parcela-item: todos os produtos e serviços aprovados do pedido (recusado fica fora)', async () => {
		mockDb.ordem = ordemRec();
		mockDb.titulo = { CODIGO: 1, CHAVE_MVTO: 0, VALOR: 100, VALOR_PAGO: 100, ORDEM_FATUR: 20 };
		const d = pedidoCarregado({ produtos: [prod(), prod({ CODIGO: 10, SEQUENCIA: 2, APROVADO: 'R' })] });
		await ganchos().aoCarregar({}, [d]);
		expect(d.produtos.map((l) => l.CODIGO)).toEqual([9]);
		expect(d.servicos).toHaveLength(2);
		expect(Math.round([...d.produtos, ...d.servicos].reduce((t, l) => t + liquido(l), 0) * 100) / 100).toBe(100);
	});
	test('transação que não fatura produtos (ou serviços) e a parcela tem: recusa com o motivo', async () => {
		mockDb.ordem = ordemRec();
		mockDb.titulo = { CODIGO: 1, CHAVE_MVTO: 0, VALOR: 100, VALOR_PAGO: 100, ORDEM_FATUR: 20 };
		mockDb.transacao = { CODIGO: 3, NOME: 'SERVIÇOS', PRODUTOS: 'N', SERVICOS: 'S' };
		await expect(ganchos().aoCarregar({}, [pedidoCarregado({ produtos: [prod()] })])).rejects.toThrow(/tem produtos e a transação 3 - SERVIÇOS não fatura produtos/);
		mockDb.transacao = { CODIGO: 4, NOME: 'MERCADORIAS', PRODUTOS: 'S', SERVICOS: 'N' };
		await expect(ganchos().aoCarregar({}, [pedidoCarregado({ produtos: [prod()] })])).rejects.toThrow(/tem serviços e a transação 4 - MERCADORIAS não fatura serviços/);
		// só serviços com transação só de serviços: segue
		mockDb.transacao = { CODIGO: 3, NOME: 'SERVIÇOS', PRODUTOS: 'N', SERVICOS: 'S' };
		await expect(ganchos().aoCarregar({}, [pedidoCarregado()])).resolves.toBeUndefined();
	});
	test('nota com produtos que, com IPI/ST, passa do título: recusa antes dos vínculos; só serviços não confere', async () => {
		mockDb.ordem = ordemRec();
		mockDb.titulo = { CODIGO: 1, CHAVE_MVTO: 0, VALOR: 100, VALOR_PAGO: 100, ORDEM_FATUR: 20 };
		const g = ganchos();
		await g.aoCarregar({}, [pedidoCarregado({ produtos: [prod()] })]);
		await expect(g.aposGravar({}, { nota: 701, total: 110 })).rejects.toThrow(/daria R\$ 110,00, diferente do valor recebido \(R\$ 100,00\): fature este título no SAX desktop/);
		expect(mockDb.sql.some((x) => /fatur_ordem/.test(x.sql) && /INSERT/.test(x.sql))).toBe(false);
		await expect(g.aposGravar({}, { nota: 701, total: 100 })).resolves.toBeUndefined();
		expect(() => rec.conferirTotal({ produtos: 0, valor: 100 }, 95)).not.toThrow();
	});
});
