/*
 * Situações de cobrança dos títulos (services/financeiro/titulo_situacoes.js e controllers/financeiro/titulos_situacoes.js),
 * sem banco: cartório, protesto, caução, perdido e aceite. Cobre: regras por situação, 403 sem a permissão de cada ação
 * (perdido em Pagamentos com a 102.11), 404 de título não visível, 409 tudo ou nada, confirmação dos avisos, 422 do motivo
 * e das datas, ct_receb_cartorio como o desktop e a auditoria por título.
 * Rodar: npx jest test/financeiro/titulos_situacoes.test.js
 */
const estado = { regras: [], gravacoes: [], falhar: null };
const responder = (sql, repl) => {
	const r = estado.regras.find(([padrao]) => padrao.test(sql));
	if (!r) return [];
	return typeof r[1] === 'function' ? r[1](repl || {}, sql) : r[1];
};
jest.mock('../../databases/sq_financeiro', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		if (estado.falhar && estado.falhar.test(sql)) throw Object.assign(new Error('sem tabela'), { parent: { code: 'ER_NO_SUCH_TABLE' } });
		if (/^\s*(UPDATE|INSERT|DELETE)/i.test(sql)) {
			estado.gravacoes.push({ sql, repl: opcoes.replacements || {} });
			return [undefined, { affectedRows: 1 }];
		}
		return responder(sql, opcoes.replacements);
	}),
	transaction: jest.fn(async (rotina) => rotina({ id: 'T' })),
	escape: (v) => `'${String(v)}'`,
	define: () => mockModelo(),
}));
// Os models só são carregados: nenhuma consulta desta tela passa por eles
const mockModelo = () => new Proxy({}, { get: () => () => mockModelo() });
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), define: () => mockModelo() }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), define: () => mockModelo() }));
jest.mock('../../models/financeiro/contas_receber', () => ({}));
jest.mock('../../models/financeiro/contas_pagar', () => ({}));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	ehSupervisor: (v) => String(v ?? '').trim().toUpperCase() === 'S',
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: async () => '' }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ liberado: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/aprovacao_pagar', () => ({ restricao: async () => null, exige: async () => false, condicao: async () => '' }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const s = require('../../services/financeiro/titulo_situacoes');
const controller = require('../../controllers/financeiro/titulos_situacoes');

const HOJE = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const LIVRE = { baixado: false, agrup_destino: 0, cartorio: '', caucao: '', perdido: '', protesto_ent: '', protesto_sai: '' };

describe('regras', () => {
	const D = { data: '2026-12-10', motivo: 'Faliu' };
	test('cartório: entra, zera caução e perdido e reabre a entrada', () => {
		const r = s.avaliar('R', 'cartorio_enviar', { ...LIVRE, caucao: '2026-11-01' }, D);
		expect(r).toMatchObject({ sets: { CARTORIO: '2026-12-10', CAUCAO: '0000-00-00', INADIMPLENCIA: '0000-00-00', OBS_PERDIDO: null }, cartorio: 'entrada', encerra: ['caução'] });
		expect(s.avaliar('R', 'cartorio_enviar', { ...LIVRE, cartorio: '2026-11-01' }, D).motivo).toMatch(/Já está em cartório desde 01\/11\/2026/);
	});
	test('retirada do cartório tira também do protesto, com a data', () => {
		const t = { ...LIVRE, cartorio: '2026-11-01', protesto_ent: '2026-11-20' };
		expect(s.avaliar('R', 'cartorio_retirar', t, D)).toMatchObject({ sets: { CARTORIO: '0000-00-00', DATA_PROTESTO_SAI: '2026-12-10' }, cartorio: 'saida', encerra: ['protesto'] });
		expect(s.avaliar('R', 'cartorio_retirar', t, { data: '2026-11-10' }).motivo).toMatch(/antes do envio \(20\/11\/2026\)/);
		expect(s.avaliar('R', 'cartorio_retirar', { ...LIVRE, cartorio: '2026-11-01' }, D).sets).toEqual({ CARTORIO: '0000-00-00' });
		expect(s.avaliar('R', 'cartorio_retirar', LIVRE, D).motivo).toBe('Não está em cartório.');
	});
	test('protesto pode ser reenviado depois da retirada, inclusive no mesmo dia', () => {
		expect(s.emProtesto('2026-12-01', '')).toBe(true);
		expect(s.emProtesto('2026-12-01', '2026-12-01')).toBe(false);
		expect(s.emProtesto('2026-12-01', '2026-10-01')).toBe(true);
		expect(s.emProtesto('', '2026-10-01')).toBe(false);
		const r = s.avaliar('R', 'protesto_enviar', { ...LIVRE, cartorio: '2026-11-01', protesto_ent: '2026-12-01', protesto_sai: '2026-12-05' }, D);
		expect(r).toMatchObject({ sets: { DATA_PROTESTO_ENT: '2026-12-10', DATA_PROTESTO_SAI: '0000-00-00' }, cartorio: 'entrada', encerra: [] });
		expect(r.sets.CARTORIO).toBeUndefined();
		expect(s.avaliar('R', 'protesto_enviar', { ...LIVRE, protesto_ent: '2026-12-01' }, D).motivo).toMatch(/Já está em protesto/);
	});
	test('caução encerra cartório e protesto', () => {
		expect(s.avaliar('R', 'caucao_enviar', { ...LIVRE, cartorio: '2026-11-01', protesto_ent: '2026-11-02' }, D))
			.toMatchObject({ sets: { CAUCAO: '2026-12-10', CARTORIO: '0000-00-00', DATA_PROTESTO_ENT: '0000-00-00' }, cartorio: 'saida', encerra: ['cartório', 'protesto'] });
	});
	test('perdido grava data e motivo; o estorno limpa os dois', () => {
		expect(s.avaliar('R', 'perdido_marcar', { ...LIVRE, cartorio: '2026-11-01' }, D)).toMatchObject({ sets: { INADIMPLENCIA: '2026-12-10', OBS_PERDIDO: 'Faliu', CARTORIO: '0000-00-00' }, cartorio: 'saida' });
		expect(s.avaliar('R', 'perdido_estornar', { ...LIVRE, perdido: '2026-11-01' }).sets).toEqual({ INADIMPLENCIA: '0000-00-00', OBS_PERDIDO: null });
		expect(s.avaliar('P', 'perdido_marcar', LIVRE, D).sets).toEqual({ INADIMPLENCIA: '2026-12-10' });
		expect(s.avaliar('P', 'perdido_marcar', { ...LIVRE, em_remessa: true }, D).motivo).toMatch(/remessa/);
	});
	test('baixado e agrupado em outro não entram em nenhuma ação', () => {
		for (const tipo of ['R', 'P']) for (const acao of Object.keys(s.ACOES[tipo])) {
			expect(s.avaliar(tipo, acao, { ...LIVRE, baixado: true, perdido: '2026-01-01' }, D).motivo).toMatch(/estorne a baixa/);
			expect(s.avaliar(tipo, acao, { ...LIVRE, agrup_destino: 9 }, D).motivo).toMatch(/título 9/);
		}
	});
	test('aceite: em branco mantém o do título; tipo inativo, remessa e 143.05 travam a troca', () => {
		const t = { ...LIVRE, tipo: 3, tipo_ativo: true, aceite: 'N' };
		expect(s.avaliar('P', 'aceite_dar', t, {}).sets).toEqual({ ACEITE: 'S', TIPO_PAGAMENTO: 3 });
		expect(s.avaliar('P', 'aceite_dar', t, { tipo: 4, multa: 2, juros: 0 }).sets).toEqual({ ACEITE: 'S', TIPO_PAGAMENTO: 4, PERC_MULTA: 2, PERC_JUROS: 0 });
		expect(s.avaliar('P', 'aceite_dar', { ...t, tipo: 0 }, {}).motivo).toMatch(/Sem tipo/);
		expect(s.avaliar('P', 'aceite_dar', { ...t, tipo_ativo: false }, {}).motivo).toMatch(/inativo/);
		expect(s.avaliar('P', 'aceite_dar', { ...t, em_remessa: true }, { tipo: 4 }).motivo).toMatch(/remessa/);
		expect(s.avaliar('P', 'aceite_dar', { ...t, em_remessa: true }, { tipo: 3 }).motivo).toBeUndefined();
		expect(s.avaliar('P', 'aceite_dar', { ...t, trava_tipo: true }, { tipo: 4 }).motivo).toMatch(/143\.05/);
		expect(s.avaliar('P', 'aceite_retirar', { ...t, aceite: 'S' }).sets).toEqual({ ACEITE: 'N' });
		expect(s.avaliar('P', 'aceite_retirar', { ...t, aceite: ' ' }).motivo).toBe('Não tem aceite.');
	});
	test('dados do pedido', () => {
		expect(s.lerDados('R', 'cartorio_enviar', {}, HOJE).dados.data).toBe(HOJE);
		expect(s.lerDados('R', 'cartorio_enviar', { data: '2026-02-30' }, HOJE).erros).toEqual(['Informe uma data válida.']);
		expect(s.lerDados('R', 'cartorio_enviar', { data: '2999-01-01' }, HOJE).erros[0]).toMatch(/depois de hoje/);
		expect(s.lerDados('R', 'perdido_marcar', { motivo: '  ' }, HOJE).erros).toEqual(['Informe o motivo.']);
		expect(s.lerDados('P', 'aceite_dar', { perc_multa: '2,5', perc_juros: '' }, HOJE)).toMatchObject({ erros: [], dados: { multa: 2.5, juros: undefined } });
		expect(s.lerDados('P', 'aceite_dar', { perc_multa: '101', perc_juros: 'x' }, HOJE).erros).toHaveLength(2);
		expect(s.lerDados('P', 'cartorio_enviar', {}, HOJE).erros).toEqual(['Ação inválida.']);
	});
});

const R = { filial: 1, documento: 'DOC', cliente: 5, vendedor: 7, chave_mvto: 0, valor: 100, valor_pago: 0, data_pagamento: '', agrup_destino: 0, cartorio: '', caucao: '', perdido: '', motivo: null, protesto_ent: '', protesto_sai: '', num_bloqueto: '', em_remessa_banco: 'N', boleto_api: 'N' };
const P = { filial: 1, documento: 'DOC', fornecedor: 5, chave_mvto: 0, liberado_pagamento: 'S', valor: 100, valor_pago: 0, data_pagamento: '', agrup_destino: 0, perdido: '', aceite: 'N', multa: 0, juros: 0, tipo: 3, tipo_nome: 'Pix', tipo_ativo: 1 };
let RECEBER; let PAGAR; let CARTORIO;
const pedir = (fn, body, extra = {}) => {
	const res = { statusCode: 200, corpo: null, status(c) { this.statusCode = c; return this; }, json(c) { this.corpo = c; return this; } };
	return fn({ userId: 5, supervisor: 'N', restrito: false, body, ...extra }, res).then(() => res);
};
const gravou = (re) => estado.gravacoes.filter((g) => re.test(g.sql));

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	estado.gravacoes = [];
	estado.falhar = null;
	CARTORIO = [];
	RECEBER = [{ ...R, codigo: 1 }, { ...R, codigo: 2, caucao: '2026-11-01' }, { ...R, codigo: 3, valor_pago: 100, data_pagamento: '2026-10-01' }, { ...R, codigo: 4, num_bloqueto: '123' }, { ...R, codigo: 9, filial: 2 }];
	PAGAR = [{ ...P, codigo: 1 }, { ...P, codigo: 2, aceite: 'S', multa: 2 }, { ...P, codigo: 5 }, { ...P, codigo: 9, filial: 2 }];
	estado.regras = [
		[/FROM financeiro\.ct_receb_cartorio/, () => CARTORIO],
		[/FROM financeiro\.ct_receb cr/, (r) => RECEBER.filter((t) => r.codigos.includes(t.codigo))],
		[/FROM financeiro\.ct_pagar p/, (r) => PAGAR.filter((t) => r.codigos.includes(t.codigo))],
		[/FROM financeiro\.pagamento_titulo/, [{ c: 5 }]],
		[/FROM financeiro\.tip_rece WHERE CODIGO = :c/, (r) => ({ 4: [{ codigo: 4, nome: 'Boleto', ativo: 'S' }], 6: [{ codigo: 6, nome: 'Antigo', ativo: 'N' }] }[r.c] || [])],
	];
});

describe('recebimentos', () => {
	const { previa, gravar } = controller.receber;
	test('sem a permissão da ação: 403 com o código', async () => {
		for (const [acao, codigo] of [['cartorio_enviar', '102.16'], ['protesto_retirar', '102.16'], ['caucao_enviar', '102.18'], ['perdido_marcar', '102.11']]) {
			helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
			const r = await pedir(gravar, { codigos: [1], acao, motivo: 'x' });
			expect([r.statusCode, r.corpo.permissao]).toEqual([403, codigo]);
		}
		expect(estado.gravacoes).toHaveLength(0);
	});
	test('título de outra empresa: 404', async () => {
		const r = await pedir(gravar, { codigos: [1, 9], acao: 'cartorio_enviar' });
		expect(r.statusCode).toBe(404);
		expect(estado.gravacoes).toHaveLength(0);
	});
	test('tudo ou nada: um recebido impede o lote', async () => {
		const p = await pedir(previa, { codigos: [1, 3], acao: 'cartorio_enviar' });
		expect(p.corpo).toMatchObject({ total: 2, impedem: [{ codigo: 3 }] });
		const r = await pedir(gravar, { codigos: [1, 3], acao: 'cartorio_enviar', confirmar: true });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.impedem).toHaveLength(1);
		expect(estado.gravacoes).toHaveLength(0);
	});
	test('aviso de situação encerrada e de boleto no banco exige confirmar', async () => {
		const r = await pedir(gravar, { codigos: [2, 4], acao: 'cartorio_enviar' });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.confirmar).toBe(true);
		expect(r.corpo.avisos.join(' ')).toMatch(/1 título está em caução.*1 título tem boleto no banco/);
		expect(estado.gravacoes).toHaveLength(0);
		expect((await pedir(gravar, { codigos: [2, 4], acao: 'cartorio_enviar', confirmar: true })).statusCode).toBe(200);
		expect(gravou(/UPDATE financeiro\.ct_receb SET/)).toHaveLength(2);
	});
	test('cartório: cria a entrada quando não há e reabre a que existe', async () => {
		await pedir(gravar, { codigos: [1], acao: 'cartorio_enviar', data: '2026-12-01' });
		expect(gravou(/INSERT INTO financeiro\.ct_receb_cartorio/)[0].repl).toEqual({ codigo: 1, data: '2026-12-01' });
		CARTORIO = [{ id: 77 }];
		await pedir(gravar, { codigos: [1], acao: 'cartorio_enviar', data: '2026-12-01' });
		expect(gravou(/UPDATE financeiro\.ct_receb_cartorio/)[0]).toMatchObject({ repl: { id: 77, data: '2026-12-01' }, sql: expect.stringMatching(/DATA_SAIDA_CARTORIO = NULL/) });
	});
	test('base sem ct_receb_cartorio: a situação é gravada', async () => {
		estado.falhar = /ct_receb_cartorio/;
		expect((await pedir(gravar, { codigos: [1], acao: 'cartorio_enviar' })).statusCode).toBe(200);
		expect(gravou(/UPDATE financeiro\.ct_receb SET/)).toHaveLength(1);
	});
	test('perdido sem motivo: 422; com motivo: grava, audita e registra no log do desktop', async () => {
		expect((await pedir(gravar, { codigos: [1], acao: 'perdido_marcar' })).statusCode).toBe(422);
		expect((await pedir(previa, { codigos: [1], acao: 'perdido_marcar' })).statusCode).toBe(200);
		const r = await pedir(gravar, { codigos: [1], acao: 'perdido_marcar', motivo: 'Empresa encerrada' });
		expect(r.corpo.message).toBe('Título 1 marcado como perdido.');
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'ct_receb', registroId: 1, acao: 'A' });
		expect(auditoria.logDesktop.mock.calls[0].slice(1)).toEqual(['2', expect.stringMatching(/PERDIDO.*CODIGOS=1.*MOTIVO=Empresa encerrada/)]);
	});
	test('ação inválida, sem títulos e mais de 500: 422', async () => {
		for (const corpo of [{ codigos: [1], acao: 'aceite_dar' }, { codigos: [], acao: 'cartorio_enviar' }, { codigos: Array.from({ length: 501 }, (x, i) => i + 1), acao: 'cartorio_enviar' }]) {
			expect((await pedir(gravar, corpo)).statusCode).toBe(422);
		}
	});
});

describe('pagamentos', () => {
	const { previa, gravar } = controller.pagar;
	test('perdido usa a 102.11, como o desktop, e o motivo vai para o histórico', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '102.11');
		expect((await pedir(gravar, { codigos: [1], acao: 'perdido_marcar', motivo: 'x' })).corpo.permissao).toBe('102.11');
		helper.verificarPermissao.mockImplementation(async () => true);
		await pedir(gravar, { codigos: [1], acao: 'perdido_marcar', motivo: 'Cobrança indevida' });
		expect(auditoria.registrar.mock.calls[0][1].depois.situacao_motivo).toBe('Cobrança indevida');
		expect(gravou(/UPDATE financeiro\.ct_pagar/)[0].sql).not.toMatch(/OBS_PERDIDO/);
	});
	test('aceite em lote com tipo, multa e juros', async () => {
		const r = await pedir(gravar, { codigos: [1, 2], acao: 'aceite_dar', tipo_pagamento: 4, perc_multa: '2,00' });
		expect(r.statusCode).toBe(200);
		expect(gravou(/UPDATE financeiro\.ct_pagar/).map((g) => g.repl)).toEqual([1, 2].map((codigo) => ({ codigo, ACEITE: 'S', TIPO_PAGAMENTO: 4, PERC_MULTA: 2 })));
	});
	test('aceite: tipo inativo 422, sem a 115.09 403, em remessa com troca de tipo 409', async () => {
		expect((await pedir(gravar, { codigos: [1], acao: 'aceite_dar', tipo_pagamento: 6 })).statusCode).toBe(422);
		expect((await pedir(gravar, { codigos: [5], acao: 'aceite_dar', tipo_pagamento: 4 })).statusCode).toBe(409);
		helper.verificarPermissao.mockImplementation(async (c) => c !== '115.09');
		expect((await pedir(gravar, { codigos: [1], acao: 'aceite_dar' })).corpo.permissao).toBe('115.09');
	});
	test('origem que o usuário não vê: 404', async () => {
		PAGAR.push({ ...P, codigo: 20, chave_mvto: 50 });
		helper.verificarPermissao.mockImplementation(async (c) => c !== '143.07');
		expect((await pedir(previa, { codigos: [20], acao: 'aceite_dar' })).statusCode).toBe(404);
	});
});
