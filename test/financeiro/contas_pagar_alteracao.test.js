/*
 * Pagamentos > Alteração dinâmica (controllers/financeiro/contas_pagar_alteracao.js), sem banco: as consultas são
 * respondidas por regras sobre o SQL. Cobre: 403 sem a 152.01, 422 com a lista dos códigos inválidos, limite de 500,
 * 404 de título de empresa não liberada, de fornecedor fora da lista e sem aprovação (sem 115.23), títulos ignorados
 * (pago, pago em parte, agrupado, em remessa, rateio, sem vencimento, antes do lançamento), título de faturamento sem
 * as 143, aviso da alçada reaberta, teto de gastos, 409 quando a situação mudou desde a prévia (nada gravado), só as
 * colunas alteradas no UPDATE e auditoria por título.
 * Rodar: npx jest test/financeiro/contas_pagar_alteracao.test.js
 */
const estado = { regras: [], gravacoes: [] };
const responder = (sql, repl) => {
	const r = estado.regras.find(([padrao]) => padrao.test(sql));
	if (!r) return [];
	return typeof r[1] === 'function' ? r[1](repl || {}, sql) : r[1];
};
jest.mock('../../databases/sq_financeiro', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		if (/^\s*(UPDATE|INSERT|DELETE)/i.test(sql)) {
			estado.gravacoes.push({ sql, repl: opcoes.replacements || {}, transaction: opcoes.transaction });
			return [undefined, { affectedRows: 1 }];
		}
		return responder(sql, opcoes.replacements);
	}),
	transaction: jest.fn(async (rotina) => rotina({ id: 'T' })),
	escape: (v) => `'${String(v).replace(/'/g, "''")}'`,
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../models/financeiro/contas_pagar', () => ({ count: jest.fn(async () => 0), findAll: jest.fn(async () => []), findOne: jest.fn(async () => null) }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	ehSupervisor: (v) => String(v ?? '').trim().toUpperCase() === 'S',
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: async () => '' }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ liberado: jest.fn(async () => true), condicao: jest.fn(async () => ''), MENSAGEM: 'fora da lista' }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => true) }));
jest.mock('../../services/financeiro/teto_gastos', () => ({
	conferir: jest.fn(async () => []), doTitulo: jest.requireActual('../../services/financeiro/teto_gastos').doTitulo,
	ErroTetoGastos: jest.requireActual('../../services/financeiro/teto_gastos').ErroTetoGastos,
}));
// Controller da listagem: só os filtros (o teste da listagem fica em contas_pagar_consulta.test.js), a regra da 115.23 e os rótulos do log
jest.mock('../../controllers/financeiro/contas_pagar', () => ({
	montarFiltros: jest.fn(async () => ({ where: {}, aviso: null })),
	veSemAprovacao: (req) => require('../../utils/helper.util').verificarPermissao('115.23', req.userId),
	_cadastro: { LOG: { tabela: 'ct_pagar', entidade: 'Conta a pagar', rotulos: { tipo_pagamento: 'Forma de pagamento', centro_custo: 'Plano financeiro', depart: 'Centro de custo', id_projeto: 'Projeto', vencimento: 'Vencimento' }, ignorar: ['id_atividade'] } },
}));
// Aprovação em uso (parâmetro "Avisar sobre aprovação de pagamentos" ligado): sem 115.23 só os aprovados
jest.mock('../../utils/aprovacao_pagar', () => ({
	restricao: async (req) => (req.supervisor === 'S' || req.restrito || (await require('../../utils/helper.util').verificarPermissao('115.23', req.userId)) ? null : { todas: true }),
	exige: async (req) => !(await require('../../utils/helper.util').verificarPermissao('115.23', req.userId)),
	condicao: async () => '',
}));
jest.mock('../../services/financeiro/alcada/motor', () => ({ titulosDoAprovador: jest.fn(async () => []), agoraTexto: () => '2026-12-05 10:00:00' }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const tetoGastos = require('../../services/financeiro/teto_gastos');
const alcada = require('../../services/financeiro/alcada/motor');
const ContasPagar = require('../../models/financeiro/contas_pagar');
const controller = require('../../controllers/financeiro/contas_pagar_alteracao');

const { novoVencimento } = controller._interno;

// Títulos fictícios: 1 manual; 2 de faturamento; 3 pago; 4 agrupado; 5 em remessa; 6 pago em parte; 7 com rateio;
// 8 sem vencimento; 9 de outra empresa; 10 na alçada; 11 sem aprovação; 12 de fornecedor fora da lista
const BASE = {
	filial: 1, documento: 'DOC', parcela: 1, fornecedor: 50, valor: 100, valor_pago: 0, data_pagamento: '', vencimento: '2099-03-10', data_lancamento: '2026-01-05',
	tipo_pagamento: 1, plano_financeiro: 10, centro_custo: 20, id_projeto: null, id_atividade: null, chave_mvto: 0, agrup_destino: 0,
	liberado_pagamento: 'S', competencia: '03/2099', rateios: 0,
};
let TITULOS;
let ALCADA;
let REMESSA;
function titulosPadrao() {
	return [
		{ ...BASE, codigo: 1, documento: 'MAN-1' },
		{ ...BASE, codigo: 2, documento: 'NF-2', chave_mvto: 900 },
		{ ...BASE, codigo: 3, valor_pago: 100, data_pagamento: '2026-02-01' },
		{ ...BASE, codigo: 4, agrup_destino: 99 },
		{ ...BASE, codigo: 5 },
		{ ...BASE, codigo: 6, valor_pago: 40, data_pagamento: '2026-02-01' },
		{ ...BASE, codigo: 7, rateios: 2 },
		{ ...BASE, codigo: 8, vencimento: '' },
		{ ...BASE, codigo: 9, filial: 2 },
		{ ...BASE, codigo: 10, liberado_pagamento: 'N' },
		{ ...BASE, codigo: 11, liberado_pagamento: 'N' },
		{ ...BASE, codigo: 12, fornecedor: 66 },
	];
}

function regrasPadrao() {
	estado.regras = [];
	const quando = (p, r) => estado.regras.unshift([p, r]);
	quando(/FROM financeiro\.ct_pagar p/, (repl) => TITULOS.filter((t) => repl.codigos.includes(t.codigo)));
	quando(/FROM financeiro\.aprovacao_titulo WHERE PAGAR_ID IN/, () => Object.entries(ALCADA).map(([c, s]) => ({ c: Number(c), s })));
	quando(/FROM financeiro\.pagamento_titulo WHERE PAGAR_ID IN/, () => Object.entries(REMESSA).map(([c, s]) => ({ c: Number(c), s })));
	quando(/FROM financeiro\.tip_rece WHERE CODIGO = :c/, (repl) => ({ 1: [{ codigo: 1, nome: 'Boleto', ativo: 'S' }], 2: [{ codigo: 2, nome: 'Pix', ativo: 'S' }], 3: [{ codigo: 3, nome: 'Antigo', ativo: 'N' }] }[repl.c] || []));
	quando(/FROM teste_principal\.plano_financeiro WHERE CODIGO = :c/, (repl) => ({ 10: [{ codigo: 10, nome: 'Compras', tipo: 'O', ativo: 'S' }], 11: [{ codigo: 11, nome: 'Serviços', tipo: 'O', ativo: 'S' }], 12: [{ codigo: 12, nome: 'Despesas', tipo: 'T', ativo: 'S' }] }[repl.c] || []));
	quando(/FROM teste_principal\.centro_custo WHERE CODIGO = :c/, (repl) => ({ 20: [{ codigo: 20, nome: 'Loja', ativo: 'S' }], 21: [{ codigo: 21, nome: 'Fábrica', ativo: 'S' }] }[repl.c] || []));
	quando(/FROM teste_principal\.empresas WHERE FILIAL IN/, [{ c: 1, nome: 'Matriz', cc: 'N' }, { c: 2, nome: 'Filial', cc: 'N' }]);
	quando(/FROM teste_publico\.cad_forn WHERE CODIGO IN/, [{ c: 50, nome: 'Fornecedor Exemplo Ltda', fantasia: 'Exemplo' }]);
}

const req = (extra = {}) => ({ userId: 5, supervisor: 'N', restrito: false, body: {}, ...extra });
function pedir(fn, body, extra) {
	const res = { statusCode: 200, corpo: null, status(c) { this.statusCode = c; return this; }, json(c) { this.corpo = c; return this; } };
	return fn(req({ body, ...extra }), res).then(() => res);
}
const atualizacoes = () => estado.gravacoes.filter((g) => /UPDATE financeiro\.ct_pagar/.test(g.sql));

beforeEach(() => {
	jest.clearAllMocks();
	TITULOS = titulosPadrao();
	ALCADA = {};
	REMESSA = { 5: 'RE' };
	estado.gravacoes = [];
	regrasPadrao();
	helper.verificarPermissao.mockImplementation(async () => true);
	fornecedorColaborador.liberado.mockImplementation(async (r, f) => Number(f) !== 66);
	tetoGastos.conferir.mockImplementation(async () => []);
	alcada.titulosDoAprovador.mockImplementation(async () => []);
	ContasPagar.count.mockImplementation(async () => 0);
	ContasPagar.findAll.mockImplementation(async () => []);
});

describe('novo vencimento', () => {
	test('dias adiam ou adiantam; meses param no último dia do mês; data fixa', () => {
		expect(novoVencimento('2026-03-10', { modo: 'dias', valor: 5 })).toBe('2026-03-15');
		expect(novoVencimento('2026-01-31', { modo: 'meses', valor: 1 })).toBe('2026-02-28');
		expect(novoVencimento('2026-03-31', { modo: 'meses', valor: -1 })).toBe('2026-02-28');
		expect(novoVencimento('2026-03-31', { modo: 'data', valor: '2026-04-15' })).toBe('2026-04-15');
		expect(novoVencimento('', { modo: 'dias', valor: 5 })).toBe('');
	});
});

describe('permissões', () => {
	test('sem a 152.01: 403 com o caminho, na prévia e na gravação, e nada é gravado', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '152.01');
		const corpo = { selecao: { codigos: [1] }, alteracoes: { tipo_pagamento: 2 }, esperado: [1] };
		const p = await pedir(controller.previa, corpo);
		expect(p.statusCode).toBe(403);
		expect(p.corpo.message).toMatch(/152 - Alterar tipos de pagamento/);
		expect(p.corpo.permissao).toBe('152.01');
		const g = await pedir(controller.efetivar, corpo);
		expect(g.statusCode).toBe(403);
		expect(estado.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('sem a 115.01 (consultar pagamentos): 403', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '115.01');
		const r = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { tipo_pagamento: 2 } });
		expect(r.statusCode).toBe(403);
		expect(r.corpo.permissao).toBe('115.01');
	});

	test('supervisor passa sem as permissões vinculadas', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const r = await pedir(controller.previa, { selecao: { codigos: [1, 11] }, alteracoes: { tipo_pagamento: 2 }, limit: -1 }, { supervisor: 'S' });
		expect(r.statusCode).toBe(200);
		expect(r.corpo.alterar).toBe(2);
	});

	test('título de faturamento sem 143.03/143.04/143.05: vencimento, plano e tipo ficam; o manual muda', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => !['143.03', '143.04', '143.05'].includes(codigo));
		const r = await pedir(controller.previa, { selecao: { codigos: [1, 2] }, alteracoes: { tipo_pagamento: 2, plano_financeiro: 11, vencimento: { modo: 'dias', valor: 10 } }, limit: -1 });
		const nota = r.corpo.itens.find((i) => i.codigo === 2);
		expect(nota.ignorados.map((x) => [x.campo, x.permissao])).toEqual([['tipo_pagamento', '143.05'], ['plano_financeiro', '143.04'], ['vencimento', '143.03']]);
		expect(nota.selos).toContain('nota_fiscal');
		expect(r.corpo.permissoes_faltando.map((p) => p.codigo).sort()).toEqual(['143.03', '143.04', '143.05']);
		expect(r.corpo.permissoes_faltando[0].mensagem).toMatch(/143 - Provenientes de faturamento/);
		expect(r.corpo.itens.find((i) => i.codigo === 1).mudancas.map((m) => m.campo)).toEqual(['tipo_pagamento', 'plano_financeiro', 'vencimento']);
	});
});

describe('validação (422)', () => {
	test('lista todos os códigos inválidos ou inativos de uma vez', async () => {
		const r = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { tipo_pagamento: 3, plano_financeiro: 12, centro_custo: 77, vencimento: { modo: 'dias', valor: 0 } } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toHaveLength(4);
		expect(r.corpo.erros.join(' ')).toMatch(/tipo de pagamento 3 - Antigo está inativo/);
		expect(r.corpo.erros.join(' ')).toMatch(/não é operacional/);
		expect(r.corpo.erros.join(' ')).toMatch(/Centro de custo 77 não encontrado/);
	});

	test('sem nenhum campo, sem título e acima de 500: 422', async () => {
		expect((await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: {} })).statusCode).toBe(422);
		expect((await pedir(controller.previa, { selecao: { codigos: [] }, alteracoes: { tipo_pagamento: 2 } })).statusCode).toBe(422);
		ContasPagar.count.mockImplementation(async () => 501);
		const r = await pedir(controller.previa, { selecao: { filtros: { situacao: 'pendentes' } }, alteracoes: { tipo_pagamento: 2 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/até 500 títulos por vez/);
	});

	test('projeto sem o módulo Projeto liberado: 422', async () => {
		require('../../utils/modulos_cliente').ativo.mockImplementationOnce(async () => false);
		const r = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { projeto: { id_projeto: 3 } } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/módulo Projeto/);
	});
});

describe('seleção e visibilidade', () => {
	test('empresa não liberada, fornecedor fora da lista e título sem aprovação (sem 115.23): 404 e nada é gravado', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '115.23');
		for (const c of [9, 12, 11]) {
			const r = await pedir(controller.efetivar, { selecao: { codigos: [1, c] }, alteracoes: { tipo_pagamento: 2 }, esperado: [1, c] });
			expect(r.statusCode).toBe(404);
			expect(r.corpo.message).toMatch(new RegExp(String(c)));
		}
		expect(atualizacoes()).toHaveLength(0);
	});

	test('sem 115.23, o aprovador da cadeia vê o título aguardando aprovação', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '115.23');
		alcada.titulosDoAprovador.mockImplementation(async () => [11]);
		const r = await pedir(controller.previa, { selecao: { codigos: [11] }, alteracoes: { tipo_pagamento: 2 } });
		expect(r.statusCode).toBe(200);
		expect(r.corpo.alterar).toBe(1);
	});

	test('todos os filtrados: usa os filtros da listagem', async () => {
		ContasPagar.count.mockImplementation(async () => 2);
		ContasPagar.findAll.mockImplementation(async () => [{ codigo: 1 }, { codigo: 7 }]);
		const r = await pedir(controller.previa, { selecao: { filtros: { situacao: 'pendentes', texto: 'MAN' } }, alteracoes: { centro_custo: 21 }, limit: -1 });
		expect(r.statusCode).toBe(200);
		expect(r.corpo.total).toBe(2);
		expect(ContasPagar.findAll).toHaveBeenCalled();
	});
});

describe('prévia: quem muda e quem fica', () => {
	test('pago, pago em parte, agrupado, em remessa, rateio e sem vencimento', async () => {
		const r = await pedir(controller.previa, {
			selecao: { codigos: [1, 3, 4, 5, 6, 7, 8] },
			alteracoes: { tipo_pagamento: 2, plano_financeiro: 11, vencimento: { modo: 'meses', valor: 1 } }, limit: -1,
		});
		const item = (c) => r.corpo.itens.find((i) => i.codigo === c);
		expect(item(1).mudancas.map((m) => m.campo)).toEqual(['tipo_pagamento', 'plano_financeiro', 'vencimento']);
		expect(item(3).motivo).toMatch(/Já pago/);
		expect(item(6).motivo).toMatch(/Pago em parte/);
		expect(item(4).motivo).toMatch(/Agrupado/);
		expect(item(5).ignorados.map((x) => x.campo)).toEqual(['tipo_pagamento', 'vencimento']);
		expect(item(5).mudancas.map((m) => m.campo)).toEqual(['plano_financeiro']);
		expect(item(5).selos).toContain('remessa');
		expect(item(7).ignorados.map((x) => x.campo)).toEqual(['plano_financeiro']);
		expect(item(7).selos).toContain('rateio');
		expect(item(8).ignorados.map((x) => x.campo)).toEqual(['vencimento']);
		expect(r.corpo.esperado.sort((a, b) => a - b)).toEqual([1, 5, 7, 8]);
		expect(r.corpo.por_campo).toEqual({ tipo_pagamento: 3, plano_financeiro: 3, vencimento: 2 });
		expect(item(1).titulo).toBeUndefined();
	});

	test('título na alçada: plano muda com o aviso de que a aprovação é reaberta; tipo não avisa', async () => {
		ALCADA = { 10: 'A' };
		const r = await pedir(controller.previa, { selecao: { codigos: [10] }, alteracoes: { centro_custo: 21 } });
		expect(r.corpo.itens[0].mudancas.map((m) => m.campo)).toEqual(['centro_custo']);
		expect(r.corpo.itens[0].selos).toContain('alcada');
		expect(r.corpo.itens[0].avisos.join(' ')).toMatch(/reabre a aprovação/);
		expect(r.corpo.avisos.join(' ')).toMatch(/1 título está na aprovação por alçada/);
		const tipo = await pedir(controller.previa, { selecao: { codigos: [10] }, alteracoes: { tipo_pagamento: 2 } });
		expect(tipo.corpo.itens[0].avisos).toHaveLength(0);
		expect(tipo.corpo.avisos).toHaveLength(0);
	});

	test('vencimento antes do lançamento não muda; antes de hoje só avisa', async () => {
		TITULOS[0].vencimento = '2026-01-10';
		TITULOS[0].data_lancamento = '2026-01-08';
		const antes = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { vencimento: { modo: 'dias', valor: -5 } } });
		expect(antes.corpo.itens[0].ignorados[0].motivo).toMatch(/antes do lançamento/);
		const passado = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { vencimento: { modo: 'dias', valor: 1 } } });
		expect(passado.corpo.itens[0].mudancas[0].para).toBe('11/01/2026');
		expect(passado.corpo.itens[0].avisos.join(' ')).toMatch(/já passou/);
	});

	test('limpar o centro de custo é barrado na empresa que o exige', async () => {
		estado.regras.unshift([/FROM teste_principal\.empresas WHERE FILIAL IN/, [{ c: 1, nome: 'Matriz', cc: 'S' }]]);
		const r = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { centro_custo: 0 } });
		expect(r.corpo.itens[0].ignorados[0].motivo).toMatch(/exige centro de custo/);
	});

	test('teto de gastos: confere as dimensões novas sem o próprio título e recusa com 403', async () => {
		tetoGastos.conferir.mockImplementation(async () => ['Você não tem permissão para lançar valor acima do teto de gastos estabelecido.', 'Competência 03/2099: passaria do teto.']);
		const r = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { plano_financeiro: 11 } });
		expect(r.statusCode).toBe(403);
		expect(r.corpo.teto_gastos).toBe(true);
		const [, lancamentos, opcoes] = tetoGastos.conferir.mock.calls[0];
		expect(lancamentos).toEqual([{ plano: 11, centro: 20, projeto: null, atividade: null, competencia: '03/2099', valor: 100 }]);
		expect(opcoes.ignorar).toEqual([1]);
		// Só o tipo ou o vencimento: o teto nem é conferido
		tetoGastos.conferir.mockClear();
		await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { tipo_pagamento: 2 } });
		expect(tetoGastos.conferir).not.toHaveBeenCalled();
	});
});

describe('gravação', () => {
	test('sem a prévia (esperado): 422', async () => {
		const r = await pedir(controller.efetivar, { selecao: { codigos: [1] }, alteracoes: { tipo_pagamento: 2 } });
		expect(r.statusCode).toBe(422);
	});

	test('situação mudou desde a prévia (pago por outro usuário): 409 e nada é gravado', async () => {
		TITULOS[0].valor_pago = 100;
		TITULOS[0].data_pagamento = '2026-02-02';
		const r = await pedir(controller.efetivar, { selecao: { codigos: [1] }, alteracoes: { tipo_pagamento: 2 }, esperado: [1] });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.message).toMatch(/mudaram desde a prévia/);
		expect(r.corpo.titulos).toEqual([1]);
		expect(estado.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('grava só as colunas alteradas (sem comprador nem acréscimo) e audita cada título', async () => {
		const corpo = { selecao: { codigos: [1, 2] }, alteracoes: { tipo_pagamento: 2, centro_custo: 21, projeto: { id_projeto: 0 } }, esperado: [1, 2] };
		estado.regras.unshift([/FROM teste_publico\.projeto WHERE/, []]);
		TITULOS[0].id_projeto = 4;
		const r = await pedir(controller.efetivar, { ...corpo, esperado: [1, 2] });
		expect(r.statusCode).toBe(200);
		expect(r.corpo.alterados).toBe(2);
		const ups = atualizacoes();
		expect(ups).toHaveLength(2);
		expect(ups[0].sql).toMatch(/SET TIPO_PAGAMENTO = :tipo, DEPART = :centro, ID_PROJETO = :projeto, ID_ATIVIDADE = :atividade WHERE CODIGO = :codigo/);
		expect(ups[0].repl).toMatchObject({ codigo: 1, tipo: 2, centro: 21, projeto: null, atividade: null });
		expect(ups[1].sql).toMatch(/SET TIPO_PAGAMENTO = :tipo, DEPART = :centro WHERE/);
		ups.forEach((u) => {
			expect(u.sql).not.toMatch(/COMPRADOR|ACRESCIMO|VALOR_PAGO|DATA_PGTO|LIBERADO_PAGAMENTO/);
			expect(u.transaction).toEqual({ id: 'T' });
		});
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'ct_pagar', acao: 'A', registroId: 1 });
		expect(auditoria.registrar.mock.calls[0][1].rotulos).toMatchObject({ tipo_pagamento: 'Tipo de pagamento', depart: 'Centro de custo' });
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/CONTAS A PAGAR ALTERAÇÃO DINÂMICA \(SAX WEB\).*CODIGOS=1,2/));
	});

	test('recusa de um gatilho do banco: 409 com a mensagem e nada gravado', async () => {
		const db = require('../../databases/sq_financeiro');
		db.transaction.mockImplementationOnce(async () => { throw Object.assign(new Error('x'), { parent: { sqlState: '45000', sqlMessage: 'Título enviado ao banco para pagamento' } }); });
		const r = await pedir(controller.efetivar, { selecao: { codigos: [1] }, alteracoes: { tipo_pagamento: 2 }, esperado: [1] });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.message).toMatch(/enviado ao banco/);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});
