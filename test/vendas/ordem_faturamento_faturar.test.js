/*
 * Ordem de faturamento: faturar (330.04) e estornar (330.07) pelo SAX Web — decisões de 20/12/2026,
 * docs/ordem_faturamento/02_faturar_estornar.md. Sem banco: o núcleo do faturar pedido e a exclusão de faturamentos são
 * falsos aqui (têm testes próprios); o que se confere é a orquestração da ordem:
 *  - regras puras (escopo, ordem das notas, desconto da ordem só nos produtos, vencimento e proporção do contrato);
 *  - permissões 403 no controller (330.04, 330.07, 031.08 para liberar crédito);
 *  - 422 fora do escopo / ordem não em aberto / nada a faturar;
 *  - prévia (entra, fica de fora com o motivo, já faturado, crédito bloqueado);
 *  - faturar com sucesso parcial (pendência, ordem continua A) e faturar os pendentes (ordem vira F);
 *  - contrato: parcela do mês, serviços inteiros, proporção, título existente ligado e só a parcela marcada;
 *  - estorno parcial (nota bloqueada listada, as outras excluídas) e total;
 *  - trava contra duas execuções da mesma ordem.
 * Rodar: npx jest test/vendas/ordem_faturamento_faturar
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockDb = {};
const mockReset = () => Object.assign(mockDb, {
	ordem: null, parametros: {}, serie: { CODIGO: 1, NOME: 'NF', MODELO: '55', MOD_SINTEGRA: '55', ORIGEM: 'P' }, pedidos: [], notas: [],
	parcelas: [], titulos: [], jaFaturado: false, sql: [],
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
		if (/FROM teste_principal\.cad_orca O LEFT JOIN/.test(sql)) return mockDb.pedidos.map((p) => ({ ...p }));
		if (/FROM teste_principal\.fatur_ordem FO LEFT JOIN teste_principal\.cad_nf/.test(sql)) return mockDb.notas.map((n) => ({ ...n }));
		if (/SELECT 1 x FROM teste_principal\.fatur_ordem/.test(sql)) return mockDb.jaFaturado ? [{ x: 1 }] : [];
		if (/FROM teste_principal\.par_orca WHERE ORCAMENTO/.test(sql)) return mockDb.parcelas.filter((p) => p.VENCIMENTO >= r.inicio && p.VENCIMENTO <= r.fim && p.FATURADO !== 'S').slice(0, 1);
		if (/FROM teste_financeiro\.ct_receb/.test(sql)) return mockDb.titulos;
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
	return { ErroFaturar, conferirVarios: jest.fn(), conferirCredito: jest.fn(async () => null) };
});
jest.mock('../../services/vendas/faturar_pedido/dados', () => ({ carregar: jest.fn() }));
jest.mock('../../services/financeiro/faturamento_exclusao', () => ({ analisar: jest.fn(), excluir: jest.fn(async () => {}), auditar: jest.fn(async () => {}) }));

const fr = require('../../services/vendas/ordem_faturamento/faturar_regras');
const faturar = require('../../services/vendas/ordem_faturamento/faturar');
const estornar = require('../../services/vendas/ordem_faturamento/estornar');
const controller = require('../../controllers/vendas/ordem_faturamento');
const faturarPedido = require('../../services/vendas/faturar_pedido');
const gravacao = require('../../services/vendas/faturar_pedido/gravacao');
const dados = require('../../services/vendas/faturar_pedido/dados');
const exclusao = require('../../services/financeiro/faturamento_exclusao');
const helper = require('../../utils/helper.util');
const notificacao = require('../../utils/notificacao');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');

const req = { userId: 5 };
const ordemAberta = (extra = {}) => ({ CODIGO: 12, FILIAL: 1, SITUACAO: 'A', TRANSACAO: 3, SERIE: 1, PLANO_CONTAS: 40, VENC_CONTR: '01/2027', DATA_CADASTRO: '2026-12-01', ...extra });
const linha = (codigo, extra = {}) => ({ CODIGO: codigo, TIPO: '1', SITUACAO: 'AI', FILIAL: 1, CLIENTE: codigo * 10, CLIENTE_FINANC: 0, SERIE: 0, CLIENTE_NOME: `Cliente ${codigo}`, NOTA_DA_ORDEM: 0, REGIAO: 0, SUBREGIAO: 0, PRIOR: 0, ...extra });
const carregado = (codigo, extra = {}) => ({
	pedido: { CODIGO: codigo, TIPO: '1', SITUACAO: 'AI', ORDEM_FATUR: 12, FATUR_ORDEM: 0, TOTAL_GERAL: 100, DESC_PROD: 0, DESC_SERV: 0, DESC_ORDEM: 0, INTERVALO_PARCELAS: 10, ...extra.pedido },
	produtos: extra.produtos || [{ SEQUENCIA: 1, APROVADO: 'A', QUANTIDADE: 2, UNITARIO: 50, DESCONTO: 0 }],
	servicos: extra.servicos || [], parcelas: [{ CODIGO: 1, VALOR: 100 }], empresa: {}, parametros: {},
});
const res = () => { const r = { statusCode: 200 }; r.status = jest.fn((s) => { r.statusCode = s; return r; }); r.json = jest.fn((b) => { r.body = b; return r; }); return r; };

/** setImmediate guardado para esperar o processamento em segundo plano no teste. */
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

describe('regras puras', () => {
	test('fora do escopo: 21/22, multifaturamento, distribuição, WMS, agrupar, frete e devolução (recebimentos não)', () => {
		expect(fr.foraDoEscopo(ordemAberta())).toEqual([]);
		const m = fr.foraDoEscopo(ordemAberta({ ORDEM_FATURAMENTO_RECEBIMENTO: 'S', AGRUP_PED: 'S', NAO_FATURAR_FRETE: 'S', TRANSACAO_DISTRIBUICAO: 9 }), {
			parametros: { MULTI_FATURAMENTO: 'S', ATIVAR_RECURSOS_WMS: 'S' }, serie: { NOME: 'NFCOM', MODELO: '22' }, pedidos: [{ CODIGO: 7, TIPO: '5' }],
		});
		expect(m).toHaveLength(7);
		expect(m.join(' ')).not.toMatch(/recebimentos/);
		expect(fr.mensagemForaDoEscopo(m)).toMatch(/Fature no SAX desktop\.$/);
	});
	test('ordem das notas como o desktop: região, sub-região, prioridade, cliente, ..., pedido mais novo primeiro', () => {
		const l = fr.ordenar([
			{ CODIGO: 1, REGIAO: 2, CLIENTE: 1 }, { CODIGO: 2, REGIAO: 1, CLIENTE: 9 },
			{ CODIGO: 3, REGIAO: 1, CLIENTE: 5, DATA_PEDIDO: '2026-12-01' }, { CODIGO: 4, REGIAO: 1, CLIENTE: 5, DATA_PEDIDO: '2026-12-10' },
		]);
		expect(l.map((p) => p.CODIGO)).toEqual([4, 3, 2, 1]);
	});
	test('desconto da ordem só nos produtos, rateado pelo bruto, centavos no último', () => {
		const produtos = [{ SEQUENCIA: 1, APROVADO: 'A', QUANTIDADE: 1, UNITARIO: 100 }, { SEQUENCIA: 2, APROVADO: 'A', QUANTIDADE: 2, UNITARIO: 100 }];
		expect(fr.descontosDaOrdem({ DESC_ORDEM: 0, DESC_PROD: 5 }, produtos)).toBeNull();
		expect(fr.descontosDaOrdem({ DESC_ORDEM: 15, DESC_PROD: 10, DESC_SERV: 5 }, produtos)).toBeNull();
		const m = fr.descontosDaOrdem({ DESC_ORDEM: 30, DESC_PROD: 0, DESC_SERV: 5 }, produtos);
		expect([...m.values()]).toEqual([8.33, 16.67]);
	});
	test('vencimento do contrato no dia do contrato dentro do mês da ordem e proporção da parcela', () => {
		expect(fr.vencimentoContrato('02/2027', 31, '2027-02-05')).toBe('2027-02-28');
		expect(fr.vencimentoContrato('01/2027', 10, '2027-01-05')).toBe('2027-01-10');
		expect(fr.fatorProporcional(50, 100, 'S')).toBe(0.5);
		expect(fr.fatorProporcional(50, 100, 'N')).toBe(1);
		const servicos = [{ QUANTIDADE: 1, UNITARIO: 60, DESCONTO: 0 }, { QUANTIDADE: 1, UNITARIO: 40.01, DESCONTO: 0 }];
		fr.escalarServicos(servicos, 0.5);
		expect(Math.round((servicos[0].UNITARIO + servicos[1].UNITARIO) * 100) / 100).toBe(50.01);
	});
});

describe('permissões e conferências da ordem', () => {
	test('403 sem 330.04 (prévia e faturar) e sem 330.07 (estornar), com o caminho', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => !['330.04', '330.07'].includes(c));
		for (const [rota, codigo] of [['previaFaturar', '330.04'], ['faturar', '330.04'], ['estornar', '330.07']]) {
			const r = res();
			await controller[rota]({ ...req, params: { id: 'pk12' }, body: {} }, r);
			expect(r.statusCode).toBe(403);
			expect(r.body.permissao).toBe(codigo);
			expect(r.body.message).toMatch(/330 - Ordens de faturamento/);
		}
	});
	test('403 ao pedir liberar crédito sem 031.08', async () => {
		mockDb.ordem = ordemAberta();
		mockDb.pedidos = [linha(1)];
		helper.verificarPermissao.mockImplementation(async (c) => c !== '031.08');
		const r = res();
		await controller.faturar({ ...req, params: { id: 'pk12' }, body: { liberar_credito: [1] } }, r);
		expect(r.statusCode).toBe(403);
		expect(r.body.permissao).toBe('031.08');
	});
	test('422: ordem fora do escopo, ordem faturada e nada a faturar; 404 sem a ordem', async () => {
		mockDb.ordem = ordemAberta({ AGRUP_PED: 'S' });
		mockDb.pedidos = [linha(1)];
		let r = res();
		await controller.faturar({ ...req, params: { id: 'pk12' }, body: {} }, r);
		expect(r.statusCode).toBe(422);
		expect(r.body.message).toMatch(/agrupa os pedidos.*Fature no SAX desktop/);
		expect(r.body.fora_do_escopo).toHaveLength(1);

		mockDb.ordem = ordemAberta({ SITUACAO: 'F' });
		r = res();
		await controller.faturar({ ...req, params: { id: 'pk12' }, body: {} }, r);
		expect(r.statusCode).toBe(422);
		expect(r.body.message).toMatch(/está faturada/);

		mockDb.ordem = ordemAberta();
		mockDb.pedidos = [linha(1, { NOTA_DA_ORDEM: 900 })];
		r = res();
		await controller.faturar({ ...req, params: { id: 'pk12' }, body: {} }, r);
		expect(r.statusCode).toBe(422);
		expect(r.body.message).toMatch(/já foram faturados/);

		mockDb.ordem = null;
		r = res();
		await controller.faturar({ ...req, params: { id: 'pk12' }, body: {} }, r);
		expect(r.statusCode).toBe(404);
	});
});

describe('prévia', () => {
	test('quem entra (valor), quem fica de fora (motivo), já faturado e crédito bloqueado', async () => {
		mockDb.ordem = ordemAberta();
		mockDb.pedidos = [linha(1), linha(2), linha(3, { NOTA_DA_ORDEM: 901 }), linha(4)];
		dados.carregar.mockImplementation(async (c) => carregado(c));
		gravacao.conferirVarios.mockImplementation(async ([d]) => {
			if (d.pedido.CODIGO === 2) throw new gravacao.ErroFaturar(422, 'x', ['Nada a faturar: todos os itens do pedido já foram faturados com esta transação.']);
			return { pedidos: [{ produtos: d.produtos.map((l) => ({ linha: l, quantidade: l.QUANTIDADE })), servicos: [] }] };
		});
		gravacao.conferirCredito.mockImplementation(async ([d]) => {
			if (d.pedido.CODIGO === 4) throw new gravacao.ErroFaturar(409, 'bloqueado', ['Títulos vencidos.'], { codigo: 'credito', motivos: ['Títulos vencidos.'], pode_liberar: true });
			return null;
		});
		const p = await faturar.previa('pk12', req);
		expect(p.resumo).toEqual({ notas: 1, total: 100, fora: 2, ja_faturados: 1, bloqueados_credito: 1 });
		expect(p.pedidos.find((x) => x.pedido === 2).motivo).toMatch(/Nada a faturar/);
		expect(p.pedidos.find((x) => x.pedido === 3)).toMatchObject({ faturado: true, nota: 901 });
		expect(p.pedidos.find((x) => x.pedido === 4).credito).toMatchObject({ bloqueado: true, pode_liberar: true });
		// a prévia não grava nada
		expect(mockDb.sql.some((x) => /^\s*(UPDATE|INSERT|DELETE)/.test(x.sql))).toBe(false);
	});
	test('ordem fora do escopo: a prévia só traz os motivos', async () => {
		mockDb.ordem = ordemAberta({ AGRUP_PED: 'S' });
		mockDb.pedidos = [linha(1)];
		const p = await faturar.previa('pk12', req);
		expect(p.pedidos).toEqual([]);
		expect(p.mensagem).toMatch(/agrupa os pedidos/);
	});
});

describe('faturar em segundo plano', () => {
	test('sucesso parcial: uma pendência, ordem continua em aberto, aviso concluído com notas e pendências', async () => {
		mockDb.ordem = ordemAberta();
		mockDb.pedidos = [linha(1), linha(2, { SERIE: 7 })];
		faturarPedido.faturar.mockImplementation(async ([codigo], corpo) => {
			if (codigo === 2) throw new gravacao.ErroFaturar(422, 'x', ['Informe o setor de estoque.']);
			return { nota: 501, numero: 15, serie: { nome: 'NF', modelo: '55' }, total: 100, avisos: [] };
		});
		const r = await faturar.iniciar('pk12', {}, req);
		expect(r).toMatchObject({ notificacao: 77, total: 2, pedidos: [1, 2] });
		expect(notificacao.criar).toHaveBeenCalledWith(5, expect.objectContaining({ tipo: 'ORDEM_FATURAMENTO', situacao: 'P', registroTabela: 'ordens_fatur', link: 'general/billing_orders/view/pk12' }));
		// o pedido com série própria usa a dele; o outro, a da ordem; transação e plano da ordem
		await terminar();
		expect(faturarPedido.faturar.mock.calls[0][1]).toMatchObject({ transacao: 3, serie: 1, plano: 40, atualizar_situacao: true });
		expect(faturarPedido.faturar.mock.calls[1][1].serie).toBe(7);
		expect(mockDb.sql.some((x) => /SET SITUACAO = 'F'/.test(x.sql))).toBe(false);
		const fim = notificacao.concluir.mock.calls[0][1];
		expect(fim.situacao).toBe('C');
		expect(fim.parametros).toMatchObject({ situacao_ordem: 'A', feitos: 2, total: 2 });
		expect(fim.parametros.notas).toHaveLength(1);
		expect(fim.parametros.pendencias[0]).toMatchObject({ pedido: 2, motivo: 'Informe o setor de estoque.' });
		expect(fim.mensagem).toMatch(/Faturar os pendentes/);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(req, '5', expect.stringMatching(/FATURAMENTO DA ORDEM DE FATURAMENTO - Cód\.: 12; Notas: 1; Pedidos não faturados: 2/));
		// trava liberada no fim
		expect(faturar.emExecucao(12)).toBeNull();
	});
	test('faturar os pendentes: só o que falta e a ordem vira faturada', async () => {
		mockDb.ordem = ordemAberta();
		mockDb.pedidos = [linha(1, { NOTA_DA_ORDEM: 501 }), linha(2)];
		faturarPedido.faturar.mockImplementation(async () => {
			mockDb.pedidos = [linha(1, { NOTA_DA_ORDEM: 501 }), linha(2, { NOTA_DA_ORDEM: 502 })];
			return { nota: 502, numero: 16, serie: { nome: 'NF', modelo: '55' }, total: 80, avisos: [] };
		});
		const r = await faturar.iniciar('pk12', {}, req);
		expect(r.pedidos).toEqual([2]);
		await terminar();
		expect(faturarPedido.faturar).toHaveBeenCalledTimes(1);
		expect(mockDb.sql.some((x) => /UPDATE teste_principal\.ordens_fatur SET SITUACAO = 'F' WHERE CODIGO = :codigo AND SITUACAO = 'A'/.test(x.sql))).toBe(true);
		expect(notificacao.concluir.mock.calls[0][1].parametros.situacao_ordem).toBe('F');
	});
	test('liberar crédito só nos pedidos pedidos, com 031.08', async () => {
		mockDb.ordem = ordemAberta();
		mockDb.pedidos = [linha(1), linha(2)];
		faturarPedido.faturar.mockResolvedValue({ nota: 1, numero: 1, serie: { nome: 'NF' }, total: 1, avisos: [] });
		await faturar.iniciar('pk12', { liberar_credito: [2] }, req);
		await terminar();
		expect(faturarPedido.faturar.mock.calls.map((c) => c[1].liberar_credito)).toEqual([false, true]);
		expect(faturarPedido.faturar.mock.calls[0][2].ganchos.permissaoCredito.codigo).toBe('031.08');
	});
	test('trava: segunda execução da mesma ordem responde 409 enquanto a primeira roda', async () => {
		mockDb.ordem = ordemAberta();
		mockDb.pedidos = [linha(1)];
		faturarPedido.faturar.mockResolvedValue({ nota: 1, numero: 1, serie: { nome: 'NF' }, total: 1, avisos: [] });
		await faturar.iniciar('pk12', {}, req);
		const r = res();
		await controller.faturar({ ...req, params: { id: 'pk12' }, body: {} }, r);
		expect(r.statusCode).toBe(409);
		expect(r.body.em_execucao).toBe(true);
		mockDb.notas = [{ FATUR: 501, NUMERO_NF: 15, SERIE_NOME: 'NF' }];
		const e = res();
		await controller.estornar({ ...req, params: { id: 'pk12' }, body: {} }, e);
		expect(e.statusCode).toBe(409);
		await terminar();
		expect(faturar.emExecucao(12)).toBeNull();
	});
});

describe('ganchos do modo ordem', () => {
	test('aoCarregar recusa ordem que não está mais em aberto e pedido já faturado pela ordem', async () => {
		mockDb.ordem = ordemAberta({ SITUACAO: 'F' });
		const g = faturar.ganchosDaOrdem(ordemAberta(), {});
		await expect(g.aoCarregar({}, [carregado(1)])).rejects.toThrow(/não está mais em aberto/);
		mockDb.ordem = ordemAberta();
		mockDb.jaFaturado = true;
		await expect(g.aoCarregar({}, [carregado(1, { pedido: { FATUR_ORDEM: 501 } })])).rejects.toThrow(/já foi faturado por esta ordem/);
	});
	test('pedido comum: NBS da ordem no pedido, desconto da ordem nos produtos e vínculo com a ordem depois da nota', async () => {
		mockDb.ordem = ordemAberta({ UTILIZAR_NBS_INFORMADO: 'S', ITEM_SERVICO_NBS: 33, TRIBUTACAO_MUNICIPIO_ID: 4 });
		const d = carregado(1, { pedido: { DESC_ORDEM: 10, ITEM_SERVICO_NBS: 0, TRIBUTACAO_MUNICIPIO_ID: 0 } });
		const g = faturar.ganchosDaOrdem(mockDb.ordem, {});
		await g.aoCarregar({}, [d]);
		expect(d.produtos[0].DESCONTO).toBe(10);
		expect(d.pedido).toMatchObject({ ITEM_SERVICO_NBS: 33, TRIBUTACAO_MUNICIPIO_ID: 4 });
		expect(mockDb.sql.some((x) => /UPDATE teste_principal\.cad_orca SET ITEM_SERVICO_NBS = :ITEM_SERVICO_NBS/.test(x.sql))).toBe(true);
		expect(await g.titulos({}, { ds: [d], nota: 501 })).toBeNull();
		await g.aposGravar({}, { ds: [d], nota: 501 });
		expect(mockDb.sql.find((x) => /INSERT IGNORE INTO teste_principal\.fatur_ordem/.test(x.sql)).r).toEqual({ nota: 501, ordem: 12 });
		expect(mockDb.sql.some((x) => /UPDATE teste_principal\.cad_orca SET FATUR_ORDEM = :nota/.test(x.sql))).toBe(true);
		expect(mockDb.sql.some((x) => /par_orca SET FATURADO/.test(x.sql))).toBe(false);
	});
	test('contrato: parcela do mês, serviços inteiros na proporção, título existente ligado e só a parcela marcada', async () => {
		mockDb.ordem = ordemAberta({ VENC_CONTR: '01/2027' });
		mockDb.parcelas = [
			{ CODIGO: 70, PARCELA: 1, VENCIMENTO: '2026-12-05', VALOR: 100, FATURADO: 'S' },
			{ CODIGO: 71, PARCELA: 2, VENCIMENTO: '2027-01-05', VALOR: 50, FATURADO: 'N' },
		];
		mockDb.titulos = [{ CODIGO: 900, DOCUMENTO: 'CT-2', VALOR: 50, CLIENTE: 10 }];
		const d = carregado(1, {
			pedido: { TIPO: '4', SITUACAO: 'AP', TOTAL_GERAL: 100, INTERVALO_PARCELAS: 15 }, produtos: [],
			servicos: [{ SEQUENCIA: 1, APROVADO: 'A', QUANTIDADE: 1, QTDE_MOV: 1, UNITARIO: 100, DESCONTO: 0 }],
		});
		const g = faturar.ganchosDaOrdem(mockDb.ordem, { PARCELA_PROPORCIONAL_CONTRATO: 'S' });
		await g.aoCarregar({}, [d]);
		expect(d.servicos[0]).toMatchObject({ QTDE_MOV: 0, UNITARIO: 50 });
		expect(d.parcelas).toEqual([expect.objectContaining({ CODIGO: 71, VENCIMENTO: '2027-01-15' })]);
		const lig = await g.titulos({}, { ds: [d], nota: 501 });
		expect(lig.titulos).toEqual([expect.objectContaining({ codigo: 900, ligado: true })]);
		expect(mockDb.sql.find((x) => /UPDATE teste_financeiro\.ct_receb SET CHAVE_MVTO = :nota/.test(x.sql)).r).toEqual({ nota: 501, codigos: [900] });
		await g.aposGravar({}, { ds: [d], nota: 501 });
		expect(mockDb.sql.find((x) => /UPDATE teste_principal\.par_orca SET FATURADO = 'S', ORDEM_FATUR = :ordem WHERE CODIGO = :parcela/.test(x.sql)).r).toEqual({ ordem: 12, parcela: 71 });
	});
	test('contrato sem parcela no mês, com produtos ou de editora fica pendente com o motivo', async () => {
		mockDb.ordem = ordemAberta();
		const g = faturar.ganchosDaOrdem(mockDb.ordem, {});
		const contrato = (extra) => carregado(1, { pedido: { TIPO: '4', SITUACAO: 'AI' }, produtos: [], servicos: [{ SEQUENCIA: 1, APROVADO: 'A', QUANTIDADE: 1, UNITARIO: 10 }], ...extra });
		await expect(g.aoCarregar({}, [contrato()])).rejects.toThrow(/não tem parcela em aberto com vencimento em 01\/2027/);
		mockDb.parcelas = [{ CODIGO: 71, PARCELA: 1, VENCIMENTO: '2027-01-05', VALOR: 10 }];
		await expect(g.aoCarregar({}, [contrato({ produtos: [{ SEQUENCIA: 1, APROVADO: 'A', QUANTIDADE: 1, UNITARIO: 5 }] })])).rejects.toThrow(/Contrato com produtos/);
		await expect(g.aoCarregar({}, [contrato({ servicos: [{ SEQUENCIA: 1, APROVADO: 'A', QUANTIDADE: 1, UNITARIO: 10, PERIODICO_ID: 3 }] })])).rejects.toThrow(/editora/);
	});
});

describe('estornar', () => {
	test('parcial: nota bloqueada fica e é listada, as outras são excluídas; ordem continua faturada', async () => {
		mockDb.ordem = ordemAberta({ SITUACAO: 'F' });
		mockDb.notas = [{ FATUR: 501, NUMERO_NF: 15, SERIE_NOME: 'NF', PEDIDO: 1, TOTAL_NF: 100 }, { FATUR: 502, NUMERO_NF: 16, SERIE_NOME: 'NF', PEDIDO: 2, TOTAL_NF: 80 }];
		exclusao.analisar.mockImplementation(async ([codigo]) => {
			const nota = { codigo, ent_sai: 'S', titulos: [] };
			return { notas: [nota], naoEncontradas: [], bloqueios: codigo === 502 ? [{ nota, motivos: ['NF-e autorizada'] }] : [], balancos: [] };
		});
		exclusao.excluir.mockImplementation(async () => { mockDb.notas = mockDb.notas.filter((n) => n.FATUR !== 501); });
		const r = await estornar.iniciar('pk12', {}, req);
		expect(r.total).toBe(2);
		await terminar();
		expect(exclusao.excluir).toHaveBeenCalledTimes(1);
		expect(exclusao.auditar).toHaveBeenCalledTimes(1);
		const fim = notificacao.concluir.mock.calls[0][1];
		expect(fim.parametros.notas.map((n) => n.nota)).toEqual([501]);
		expect(fim.parametros.pendencias).toEqual([expect.objectContaining({ nota: 502, motivo: 'NF-e autorizada' })]);
		expect(fim.parametros.restantes).toBe(1);
		expect(fim.mensagem).toMatch(/continua faturada/);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(req, '5', expect.stringMatching(/^ESTORNO DA ORDEM DE FATURAMENTO - Cód\.: 12; Empresa: 1; Transação: 3; Data de cadastro: 2026-12-01/));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(req, '5', 'FATURAMENTOS NÃO EXCLUÍDOS ATRAVÉS DO ESTORNO DA ORDEM DE FATUR. - NF-16');
	});
	test('total: todas as notas excluídas, a ordem volta para em aberto (pela exclusão)', async () => {
		mockDb.ordem = ordemAberta({ SITUACAO: 'F' });
		mockDb.notas = [{ FATUR: 501, NUMERO_NF: 15, SERIE_NOME: 'NF' }, { FATUR: 502, NUMERO_NF: 16, SERIE_NOME: 'NF' }];
		exclusao.analisar.mockImplementation(async ([codigo]) => ({ notas: [{ codigo, ent_sai: 'S', titulos: [] }], naoEncontradas: [], bloqueios: [], balancos: [] }));
		exclusao.excluir.mockImplementation(async ([n]) => {
			mockDb.notas = mockDb.notas.filter((x) => x.FATUR !== n.codigo);
			if (!mockDb.notas.length) mockDb.ordem.SITUACAO = 'A';
		});
		await estornar.iniciar('pk12', {}, req);
		await terminar();
		// da mais nova para a mais antiga
		expect(exclusao.excluir.mock.calls.map((c) => c[0][0].codigo)).toEqual([502, 501]);
		const fim = notificacao.concluir.mock.calls[0][1];
		expect(fim.parametros).toMatchObject({ situacao_ordem: 'A', restantes: 0 });
		expect(fim.mensagem).toMatch(/voltou para em aberto/);
	});
	test('nota anterior a balanço sem 033.43 fica; ordem cancelada ou sem notas dá 422', async () => {
		mockDb.ordem = ordemAberta({ SITUACAO: 'F' });
		mockDb.notas = [{ FATUR: 501, NUMERO_NF: 15, SERIE_NOME: 'NF' }];
		helper.verificarPermissao.mockImplementation(async (c) => c !== '033.43');
		exclusao.analisar.mockResolvedValue({ notas: [{ codigo: 501, ent_sai: 'S', titulos: [] }], naoEncontradas: [], bloqueios: [], balancos: [{ balanco: { codigo: 4, encerramento: '31/12/2026' } }] });
		await estornar.iniciar('pk12', {}, req);
		await terminar();
		expect(exclusao.excluir).not.toHaveBeenCalled();
		expect(notificacao.concluir.mock.calls[0][1].parametros.pendencias[0].motivo).toMatch(/033\.43/);

		mockDb.notas = [];
		await expect(estornar.iniciar('pk12', {}, req)).rejects.toThrow(/não tem notas a estornar/);
		mockDb.ordem = ordemAberta({ SITUACAO: 'C' });
		await expect(estornar.iniciar('pk12', {}, req)).rejects.toThrow(/cancelada/);
	});
});
