/*
 * Cancelar a ordem de faturamento (330.08) pelo SAX Web — decisões C2–C4 de 20/12/2026,
 * docs/ordem_faturamento/03_recebimentos_cancelar.md. O serviço único de cancelamento é falso aqui (tem teste próprio,
 * test/financeiro/faturamento_cancelamento.test.js); o que se confere é a orquestração da ordem:
 *  - 403 sem 330.08 (prévia e cancelar), com o caminho;
 *  - 422: justificativa curta, ordem já cancelada, ordem sem notas;
 *  - prévia: o que acontece com cada nota e se a ordem vira cancelada ao fim;
 *  - cancelamento parcial: a nota que não cancela fica (pendência), as outras seguem, a ordem não é cancelada e volta
 *    para em aberto;
 *  - tudo cancelado: ordem C, pedidos e parcelas fora da ordem (sem forçar a situação), auditoria e log do desktop;
 *  - trava contra duas execuções da mesma ordem.
 * Rodar: npx jest test/vendas/ordem_faturamento_cancelar
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockDb = {};
const mockReset = () => Object.assign(mockDb, { ordem: null, notas: [], sql: [] });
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
		if (/FROM teste_principal\.fatur_ordem FO LEFT JOIN teste_principal\.cad_nf/.test(sql)) return mockDb.notas.map((n) => ({ ...n }));
		return [];
	}),
	executar: jest.fn(async (sql, r) => {
		mockDb.sql.push({ sql, r });
		if (/SET SITUACAO = 'C'/.test(sql) && mockDb.ordem) mockDb.ordem.SITUACAO = 'C';
		return [0, 1];
	}),
}));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarCodificarPk: (v) => `pk${v}`,
	verificarDecodificarPk: (v) => String(v).replace(/^pk/, ''),
}));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../utils/notificacao', () => ({
	criar: jest.fn(async () => 78), concluir: jest.fn(async () => {}), atualizar: jest.fn(async () => {}),
	agora: () => ({ data: '2026-12-20', hora: '10:00:00', dataHora: '2026-12-20 10:00:00' }), garantirEstrutura: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/faturar_pedido', () => ({ faturar: jest.fn() }));
jest.mock('../../services/financeiro/faturamento_exclusao', () => ({ analisar: jest.fn(), excluir: jest.fn(async () => {}), auditar: jest.fn(async () => {}) }));
jest.mock('../../services/financeiro/faturamento_cancelamento', () => {
	class ErroCancelamento extends Error {
		constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
	}
	return {
		ErroCancelamento, JUSTIFICATIVA_MIN: 15, JUSTIFICATIVA_MAX: 255,
		justificativaValida: (v) => { const j = String(v || '').trim(); if (j.length < 15) throw new ErroCancelamento(422, 'Informe a justificativa do cancelamento, de 15 a 255 caracteres.'); return j; },
		analisar: jest.fn(), cancelar: jest.fn(),
	};
});

const controller = require('../../controllers/vendas/ordem_faturamento');
const faturar = require('../../services/vendas/ordem_faturamento/faturar');
const cancelamento = require('../../services/financeiro/faturamento_cancelamento');
const helper = require('../../utils/helper.util');
const notificacao = require('../../utils/notificacao');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');

const req = { userId: 5 };
const JUST = 'Serviço faturado em duplicidade';
const ordemFaturada = (extra = {}) => ({ CODIGO: 12, FILIAL: 1, SITUACAO: 'F', TRANSACAO: 3, SERIE: 1, DATA_CADASTRO: '2026-12-01', ...extra });
const nota = (fatur, extra = {}) => ({ FATUR: fatur, NUMERO_NF: fatur - 500, SERIE_NOME: 'NF', MODELO: '55', SITUACAO_NFE: 'A', TOTAL_NF: 100, PEDIDO: fatur - 400, ...extra });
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

test('403 sem 330.08 na prévia e no cancelar, com o caminho', async () => {
	helper.verificarPermissao.mockImplementation(async (c) => c !== '330.08');
	for (const rota of ['previaCancelar', 'cancelar']) {
		const r = res();
		await controller[rota]({ ...req, params: { id: 'pk12' }, body: { justificativa: JUST } }, r);
		expect(r.statusCode).toBe(403);
		expect(r.body.permissao).toBe('330.08');
		expect(r.body.message).toMatch(/Cancelar \(330\.08\)/);
	}
});

test('422: justificativa curta, ordem já cancelada e ordem sem notas', async () => {
	mockDb.ordem = ordemFaturada();
	mockDb.notas = [nota(501)];
	let r = res();
	await controller.cancelar({ ...req, params: { id: 'pk12' }, body: { justificativa: 'curta' } }, r);
	expect(r.statusCode).toBe(422);
	expect(r.body.message).toMatch(/de 15 a 255/);

	mockDb.ordem = ordemFaturada({ SITUACAO: 'C' });
	r = res();
	await controller.cancelar({ ...req, params: { id: 'pk12' }, body: { justificativa: JUST } }, r);
	expect(r.statusCode).toBe(422);
	expect(r.body.message).toMatch(/já está cancelada/);

	mockDb.ordem = ordemFaturada({ SITUACAO: 'A' });
	mockDb.notas = [];
	r = res();
	await controller.cancelar({ ...req, params: { id: 'pk12' }, body: { justificativa: JUST } }, r);
	expect(r.statusCode).toBe(422);
	expect(r.body.message).toMatch(/não tem notas.*Excluir/);
});

test('prévia: cada nota com a ação ou os motivos e se a ordem vira cancelada', async () => {
	mockDb.ordem = ordemFaturada();
	mockDb.notas = [nota(501), nota(502), nota(503)];
	cancelamento.analisar.mockImplementation(async (c) => ({
		501: { resumo: { eletronico: { tipo: 'nfe', situacao: 'A', sysnf: true } }, orgao: { acao: 'sysnf' }, ignorada: false, pode: true, motivos: [] },
		502: { resumo: { eletronico: null }, orgao: { acao: 'nenhuma' }, ignorada: false, pode: true, motivos: [] },
		503: { resumo: { eletronico: { tipo: 'nfe', situacao: 'N' } }, orgao: { motivo: 'x' }, ignorada: false, pode: false, motivos: ['a NF-e não foi autorizada (não transmitida): use Excluir'] },
	})[c]);
	const r = res();
	await controller.previaCancelar({ ...req, params: { id: 'pk12' } }, r);
	expect(r.statusCode).toBe(200);
	expect(r.body.notas.map((n) => [n.codigo, n.cancela, n.acao])).toEqual([[501, true, 'orgao'], [502, true, 'so_sax'], [503, false, null]]);
	expect(r.body.resumo).toMatchObject({ notas: 3, cancelam: 2, no_orgao: 1, ficam: 1, total: 200 });
	expect(r.body.ordem_cancelada_ao_fim).toBe(false);
	expect(mockDb.sql.some((x) => /^\s*(UPDATE|INSERT|DELETE)/.test(x.sql))).toBe(false);
});

test('parcial: a nota bloqueada fica, as outras são canceladas e a ordem não é cancelada', async () => {
	mockDb.ordem = ordemFaturada();
	mockDb.notas = [nota(501), nota(502)];
	cancelamento.cancelar.mockImplementation(async (c, o) => {
		expect(o.justificativa).toBe(JUST);
		if (c === 502) throw new cancelamento.ErroCancelamento(409, 'não pode', { motivos: ['título(s) já pago(s): X-2'] });
		mockDb.notas = mockDb.notas.filter((n) => n.FATUR !== c);
		return { situacao: 'cancelada', orgao: { situacao: 'C' } };
	});
	const r = res();
	await controller.cancelar({ ...req, params: { id: 'pk12' }, body: { justificativa: JUST } }, r);
	expect(r.statusCode).toBe(202);
	expect(r.body).toMatchObject({ notificacao: 78, total: 2 });
	expect(notificacao.criar).toHaveBeenCalledWith(5, expect.objectContaining({ situacao: 'P', titulo: 'Cancelando a ordem 12' }));
	await terminar();
	expect(cancelamento.cancelar).toHaveBeenCalledTimes(2);
	const fim = notificacao.concluir.mock.calls[0][1];
	expect(fim.parametros.notas).toEqual([expect.objectContaining({ nota: 501, no_orgao: true })]);
	expect(fim.parametros.pendencias).toEqual([expect.objectContaining({ nota: 502, motivo: 'título(s) já pago(s): X-2' })]);
	// a ordem faturada volta para em aberto (o pedido da nota cancelada ficou sem nota)
	expect(mockDb.sql.some((x) => /UPDATE teste_principal\.ordens_fatur SET SITUACAO = 'A' WHERE CODIGO = :codigo AND SITUACAO = 'F'/.test(x.sql))).toBe(true);
	expect(fim.mensagem).toMatch(/A ordem não foi cancelada/);
	expect(mockDb.sql.some((x) => /SET SITUACAO = 'C'/.test(x.sql))).toBe(false);
	expect(mockDb.sql.some((x) => /cad_orca SET ORDEM_FATUR = 0/.test(x.sql))).toBe(false);
	expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.objectContaining({ userId: 5 }), '5', expect.stringMatching(/FATURAMENTOS NÃO CANCELADOS .* NF-2/));
	expect(faturar.emExecucao(12)).toBeNull();
});

test('tudo cancelado: ordem C, pedidos e parcelas fora da ordem, auditoria e log do desktop', async () => {
	mockDb.ordem = ordemFaturada();
	mockDb.notas = [nota(501), nota(502)];
	cancelamento.cancelar.mockImplementation(async (c) => { mockDb.notas = mockDb.notas.filter((n) => n.FATUR !== c); return { situacao: 'cancelada', orgao: null }; });
	await controller.cancelar({ ...req, params: { id: 'pk12' }, body: { justificativa: JUST } }, res());
	await terminar();
	const liberar = mockDb.sql.find((x) => /UPDATE teste_principal\.cad_orca SET ORDEM_FATUR = 0, DESC_ORDEM = 0, FATUR_ORDEM = 0 WHERE ORDEM_FATUR = :ordem/.test(x.sql));
	expect(liberar.sql).not.toMatch(/SITUACAO/);
	expect(mockDb.sql.some((x) => /UPDATE teste_principal\.par_orca SET ORDEM_FATUR = 0 WHERE ORDEM_FATUR = :ordem/.test(x.sql))).toBe(true);
	expect(mockDb.sql.some((x) => /UPDATE teste_principal\.ordens_fatur SET SITUACAO = 'C'/.test(x.sql))).toBe(true);
	const fim = notificacao.concluir.mock.calls[0][1];
	expect(fim.parametros.situacao_ordem).toBe('C');
	expect(fim.titulo).toBe('Ordem 12 cancelada: 2 nota(s) cancelada(s)');
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ userId: 5 }), expect.objectContaining({ tabela: 'ordens_fatur', depois: expect.objectContaining({ justificativa: JUST, notas: 'NF-1, NF-2' }) }));
	expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.objectContaining({ userId: 5 }), '5', 'CANCELAMENTO DA ORDEM DE FATURAMENTO - Cód.: 12; Empresa: 1; Transação: 3; Data de cadastro: 2026-12-01 (MaestriaTech)');
});

test('trava: cancelar enquanto o faturamento roda responde 409', async () => {
	mockDb.ordem = ordemFaturada();
	mockDb.notas = [nota(501)];
	const liberar = faturar.travar(12, 'faturar');
	const r = res();
	await controller.cancelar({ ...req, params: { id: 'pk12' }, body: { justificativa: JUST } }, r);
	expect(r.statusCode).toBe(409);
	expect(r.body.message).toMatch(/sendo faturada/);
	liberar();
	cancelamento.cancelar.mockResolvedValue({ situacao: 'cancelada', orgao: null });
	await controller.cancelar({ ...req, params: { id: 'pk12' }, body: { justificativa: JUST } }, res());
	const r2 = res();
	await controller.estornar({ ...req, params: { id: 'pk12' }, body: {} }, r2);
	expect(r2.statusCode).toBe(409);
	expect(r2.body.message).toMatch(/sendo cancelada/);
	await terminar();
});
