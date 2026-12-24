/*
 * Exclusão de títulos a pagar (DELETE /contas_pagar, controllers/financeiro/contas_pagar.js) com pagamento de comissões:
 * como o desktop (PAGAR.pas), as comissões ligadas ao título (contas_comis) voltam para "sem pagamento" na mesma
 * transação; se o pagamento gerou outros títulos fora da exclusão, nada é excluído (409). Também: 403 sem 115.04,
 * 404 para empresa não liberada, 409 para título baixado/em remessa e auditoria. Sem banco.
 * Rodar: npx jest test/financeiro/contas_pagar_exclusao_comissao.test.js
 */
// Models que o controller carrega e o teste não usa: define() devolve um model vazio (sem conexão)
const mockModelo = () => ({ belongsTo: jest.fn(), hasMany: jest.fn(), hasOne: jest.fn(), belongsToMany: jest.fn(), prototype: {}, findOne: jest.fn(), findAll: jest.fn(async () => []) });
jest.mock('../../databases/sq_financeiro', () => ({ define: jest.fn(() => mockModelo()), transaction: jest.fn(async (fn) => fn('T')), query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../databases/sq_principal', () => ({ define: jest.fn(() => mockModelo()), query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_publico', () => ({ define: jest.fn(() => mockModelo()), query: jest.fn(async () => []) }));
jest.mock('../../models/financeiro/contas_pagar', () => ({ findAll: jest.fn(), findOne: jest.fn(), destroy: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste', porEmpresa: (criar) => { const o = criar(); return () => o; } }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, filial) => Number(filial) === 1), condicao: jest.fn(async () => ''),
}));
jest.mock('../../services/financeiro/contas_pagar', () => ({
	...jest.requireActual('../../services/financeiro/contas_pagar'),
	bloqueiosExclusao: jest.fn(async () => new Map()),
	excluir: jest.fn(async (codigos) => codigos.length),
}));
jest.mock('../../services/vendas/comissao_pagamento', () => ({
	pagamento: jest.fn(async () => ({ titulos: [], chaves: [], comissoes: [] })),
	estornarComissoes: jest.fn(async () => 2),
	reaisLog: (v) => `R$ ${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
	dataLog: (d) => (d ? String(d).split('-').reverse().join('/') : ''),
}));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const ContasPagar = require('../../models/financeiro/contas_pagar');
const servico = require('../../services/financeiro/contas_pagar');
const comissoes = require('../../services/vendas/comissao_pagamento');
const controller = require('../../controllers/financeiro/contas_pagar');

function pedir(fn, req) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			status(c) { this.statusCode = c; return this; },
			json(corpo) { resolve({ status: this.statusCode, corpo }); return this; },
			send(corpo) { resolve({ status: this.statusCode, corpo }); return this; },
		};
		Promise.resolve(fn({ userId: 4, headers: {}, query: {}, body: {}, params: {}, ...req }, res));
	});
}

const titulo = (codigo, extra = {}) => ({ codigo, documento: `COMIS 4/${codigo}`, filial: 1, valor: 35, valor_pago: 0, chave_mvto: 0, ...extra });
const PAGAMENTO = {
	titulos: [500, 501], chaves: [{ nota: 13, vendedor: 4, titulo: 0 }],
	comissoes: [{ id: 4, nota: 13, vendedor: 4, comissao_paga: 40, data_pgto: '2026-11-10', numero_nf: 1013 }],
};

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	servico.bloqueiosExclusao.mockImplementation(async () => new Map());
	comissoes.pagamento.mockImplementation(async () => ({ titulos: [], chaves: [], comissoes: [] }));
	ContasPagar.findAll.mockImplementation(async ({ where }) => [500, 501, 600, 700].filter((c) => where.codigo[Object.getOwnPropertySymbols(where.codigo)[0]].includes(c))
		.map((c) => titulo(c, c === 700 ? { filial: 2 } : {})));
	ContasPagar.findOne.mockImplementation(async ({ where }) => titulo(where.codigo));
	servico.excluir.mockImplementation(async (codigos) => codigos.length);
});

test('sem 115.04: 403 e nada excluído', async () => {
	helper.verificarPermissao.mockImplementation(async (c) => c !== '115.04');
	const r = await pedir(controller.delete, { params: { id: '500,501' } });
	expect(r.status).toBe(403);
	expect(servico.excluir).not.toHaveBeenCalled();
});

test('título de empresa não liberada: 404 e nada excluído', async () => {
	const r = await pedir(controller.delete, { params: { id: '600,700' } });
	expect(r.status).toBe(404);
	expect(servico.excluir).not.toHaveBeenCalled();
});

test('título baixado ou em remessa: 409 com os motivos, nada excluído', async () => {
	servico.bloqueiosExclusao.mockImplementation(async () => new Map([[600, ['foi enviado ao banco numa remessa de pagamento']]]));
	const r = await pedir(controller.delete, { params: { id: '600' } });
	expect(r.status).toBe(409);
	expect(r.corpo.message).toMatch(/remessa/);
	expect(servico.excluir).not.toHaveBeenCalled();
});

test('pagamento de comissões com outro título fora da exclusão: 409 dizendo quais, nada excluído nem estornado', async () => {
	comissoes.pagamento.mockImplementation(async () => PAGAMENTO);
	const r = await pedir(controller.delete, { params: { id: '500' } });
	expect(r.status).toBe(409);
	expect(r.corpo.message).toMatch(/501/);
	expect(comissoes.estornarComissoes).not.toHaveBeenCalled();
	expect(servico.excluir).not.toHaveBeenCalled();
});

test('excluir o pagamento inteiro estorna as comissões na mesma transação e registra a auditoria do título e da comissão', async () => {
	comissoes.pagamento.mockImplementation(async () => PAGAMENTO);
	const r = await pedir(controller.delete, { params: { id: '500,501' } });
	expect(r.status).toBe(200);
	expect(comissoes.estornarComissoes).toHaveBeenCalledWith('T', PAGAMENTO);
	expect(servico.excluir).toHaveBeenCalledWith([500, 501], 'T');
	expect(r.corpo.comissoes_estornadas).toEqual([4]);
	const chamadas = auditoria.registrar.mock.calls.map(([, d]) => `${d.tabela}:${d.acao}:${d.registroId}`);
	expect(chamadas).toEqual(['ct_pagar:E:500', 'ct_pagar:E:501', 'comis_pgto:A:4']);
	const log = auditoria.registrar.mock.calls[2][1];
	// Valores em R$ e datas dd/mm/aaaa, como na tela
	expect(log.antes).toMatchObject({ comissao_paga: 'R$ 40,00', data_pgto: '10/11/2026', titulos_pagar: '500, 501' });
	expect(log.depois).toMatchObject({ comissao_paga: 'R$ 0,00', data_pgto: '' });
});

test('título comum (sem comissão) continua sendo excluído como antes', async () => {
	const r = await pedir(controller.delete, { params: { id: '600' } });
	expect(r.status).toBe(200);
	expect(comissoes.estornarComissoes).not.toHaveBeenCalled();
	expect(auditoria.registrar).toHaveBeenCalledTimes(1);
});

test('erro do gatilho de ct_pagar (SQLSTATE 45000): 409 com a mensagem do banco', async () => {
	servico.excluir.mockImplementation(async () => { const e = new Error('x'); e.original = { sqlState: '45000', sqlMessage: 'Título em remessa de pagamento' }; throw e; });
	const r = await pedir(controller.delete, { params: { id: '600' } });
	expect(r.status).toBe(409);
	expect(r.corpo.message).toBe('Título em remessa de pagamento');
});

describe('bloqueiosExclusao (serviço)', () => {
	const real = jest.requireActual('../../services/financeiro/contas_pagar');
	test('baixado, lançamento em conta, remessa, faturamento e título que não existe', async () => {
		const consultas = [];
		const t = { sequelize: { query: jest.fn(async (sql) => {
			consultas.push(sql);
			if (/FROM teste_financeiro\.ct_pagar p/.test(sql)) return [{ codigo: 1, valor_pago: 10, data_pagamento: '' }, { codigo: 2, valor_pago: 0, chave_mvto: 55, numero_nf: 900 }, { codigo: 3, valor_pago: 0 }, { codigo: 4, valor_pago: 0 }];
			if (/contas_mvtos/.test(sql)) return [{ codigo: 3 }];
			if (/pagamento_titulo/.test(sql)) return [{ codigo: 4 }];
			return [];
		}) } };
		const m = await real.bloqueiosExclusao([1, 2, 3, 4, 5], t);
		expect(m.get(1).join()).toMatch(/baixado/);
		expect(m.get(2).join()).toMatch(/faturamento nº 900/);
		expect(m.get(3).join()).toMatch(/lançamento em conta/);
		expect(m.get(4).join()).toMatch(/remessa/);
		expect(m.get(5)).toEqual(['não encontrado']);
	});

	test('excluir apaga rateio, históricos, alçada e remessa não enviada antes do título; tabela ausente é ignorada', async () => {
		const consultas = [];
		const t = { sequelize: { query: jest.fn(async (sql) => {
			consultas.push(sql);
			if (/aprovacao_pendencia/.test(sql)) throw new Error("Table 'teste_financeiro.aprovacao_pendencia' doesn't exist");
			if (/DELETE FROM teste_financeiro\.ct_pagar /.test(sql)) return [null, { affectedRows: 2 }];
			return [null, { affectedRows: 0 }];
		}) } };
		await expect(real.excluir([7, 8], t)).resolves.toBe(2);
		const tabelas = consultas.map((sql) => sql.match(/DELETE FROM teste_financeiro\.(\w+)/)[1]);
		expect(tabelas).toEqual(['ct_rateio', 'historico_pagar', 'aprovacao_pendencia', 'aprovacao_titulo', 'pagamento_titulo', 'ct_pagar']);
		expect(consultas[4]).toMatch(/SITUACAO NOT IN \('RE', 'AG'\)/);
	});
});

describe('validação dos códigos de vínculo (revisão do banco)', () => {
	const db = require('../../databases/sq_financeiro');
	test('plano, centro, tipo de pagamento, comprador, projeto e atividade inexistentes: 422 com a lista; 0 é "sem vínculo"', async () => {
		const consultas = [];
		db.query.mockImplementation(async (sql) => { consultas.push(sql); return /plano_financeiro|projeto_atividades/.test(sql) ? [{ existe: 1 }] : []; });
		const erros = await controller._cadastro.validar({ centro_custo: 10, depart: 7, tipo_pagamento: 3, comprador: 0, id_projeto: 5, id_atividade: 9 }, false);
		expect(erros).toEqual(['Centro de custo 7 não encontrado.', 'Tipo de pagamento 3 não encontrado.', 'Projeto 5 não encontrado.']);
		expect(consultas.some((sql) => /cad_vend/.test(sql))).toBe(false);
		db.query.mockImplementation(async () => []);
	});

	test('vencimento: título antigo com a mesma data grava; alterado para fora de 2020 a 2099, não', async () => {
		const { validar } = controller._cadastro;
		const invalido = [expect.stringMatching(/10\/05\/2018 é inválido/)];
		expect(await validar({ vencimento: '2018-05-10' }, false, null, { vencimento: '2018-05-10' })).toEqual([]);
		expect(await validar({ vencimento: '2018-05-10' }, false, null, { vencimento: '2027-05-10' })).toEqual(invalido);
		expect(await validar({ vencimento: '2027-05-10' }, false, null, { vencimento: '2018-05-10' })).toEqual([]);
	});
});
