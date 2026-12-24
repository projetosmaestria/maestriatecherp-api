/*
 * Contas a receber > Alteração dinâmica (controllers/financeiro/contas_receber_alteracao.js) e a troca do vendedor na
 * comissão (services/financeiro/baixa/comissao.js), sem banco: as consultas são respondidas por regras sobre o SQL.
 * Cobre: 403 sem a 153.01, 422 com a lista dos códigos inválidos, limite de 500, 404 de título de empresa não liberada,
 * títulos ignorados (baixado, agrupado, descontado, enviado ao banco, rateio, sem vencimento, antes do lançamento),
 * título de nota com e sem a 153.02 e as 141, comissão que acompanha o vendedor, 409 quando a situação mudou desde a
 * prévia (nada gravado), acréscimo intacto e auditoria por título.
 * Rodar: npx jest test/financeiro/contas_receber_alteracao.test.js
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
jest.mock('../../models/financeiro/contas_receber', () => ({ count: jest.fn(async () => 0), findAll: jest.fn(async () => []), findOne: jest.fn(async () => null) }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	ehSupervisor: (v) => String(v ?? '').trim().toUpperCase() === 'S',
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: async () => '' }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => true) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const ContasReceber = require('../../models/financeiro/contas_receber');
const controller = require('../../controllers/financeiro/contas_receber_alteracao');
const comissao = require('../../services/financeiro/baixa/comissao');

const { novoVencimento } = controller._interno;

// Títulos fictícios: 1 manual em aberto; 2 de nota; 3 baixado; 4 agrupado; 5 com bloqueto; 6 descontado; 7 com rateio; 8 sem vencimento; 9 de outra empresa
const BASE = {
	filial: 1, documento: 'DOC', parcela: 1, cliente: 50, valor: 100, valor_pago: 0, data_pagamento: '', vencimento: '2099-03-10', data_lancamento: '2026-01-05',
	tipo_recebimento: 1, plano_financeiro: 10, centro_custo: 20, vendedor: 7, id_projeto: null, id_atividade: null, chave_mvto: 0, agrup_destino: 0,
	conta_desconto: 0, repasse: null, num_bloqueto: '', em_remessa: 'N', boleto_api: 'N', cartorio: '', caucao: '', protesto: '', inadimplencia: '',
	parcela_contrato: 0, acrescimo: 5, rateios: 0,
};
let TITULOS;
function titulosPadrao() {
	return [
		{ ...BASE, codigo: 1, documento: 'MAN-1' },
		{ ...BASE, codigo: 2, documento: 'NF-2', chave_mvto: 900 },
		{ ...BASE, codigo: 3, valor_pago: 100, data_pagamento: '2026-02-01' },
		{ ...BASE, codigo: 4, agrup_destino: 99 },
		{ ...BASE, codigo: 5, num_bloqueto: '000123', em_remessa: 'S' },
		{ ...BASE, codigo: 6, conta_desconto: 3 },
		{ ...BASE, codigo: 7, rateios: 2 },
		{ ...BASE, codigo: 8, vencimento: '' },
		{ ...BASE, codigo: 9, filial: 2 },
	];
}

function regrasPadrao() {
	estado.regras = [];
	const quando = (p, r) => estado.regras.unshift([p, r]);
	quando(/FROM financeiro\.ct_receb cr/, (repl) => TITULOS.filter((t) => repl.codigos.includes(t.codigo)));
	quando(/FROM financeiro\.tip_rece WHERE CODIGO = :c/, (repl) => ({ 1: [{ codigo: 1, nome: 'Boleto', ativo: 'S' }], 2: [{ codigo: 2, nome: 'Pix', ativo: 'S' }], 3: [{ codigo: 3, nome: 'Antigo', ativo: 'N' }] }[repl.c] || []));
	quando(/FROM teste_principal\.plano_financeiro WHERE CODIGO = :c/, (repl) => ({ 10: [{ codigo: 10, nome: 'Vendas', tipo: 'O', ativo: 'S' }], 11: [{ codigo: 11, nome: 'Serviços', tipo: 'O', ativo: 'S' }], 12: [{ codigo: 12, nome: 'Receitas', tipo: 'T', ativo: 'S' }] }[repl.c] || []));
	quando(/FROM teste_principal\.centro_custo WHERE CODIGO = :c/, (repl) => ({ 20: [{ codigo: 20, nome: 'Loja', ativo: 'S' }], 21: [{ codigo: 21, nome: 'Fábrica', ativo: 'S' }] }[repl.c] || []));
	quando(/FROM teste_publico\.cad_vend WHERE CODIGO = :c/, (repl) => ({ 7: [{ codigo: 7, nome: 'Ana', ativo: 'S' }], 8: [{ codigo: 8, nome: 'Bruno', ativo: 'S' }], 9: [{ codigo: 9, nome: 'Carla', ativo: 'N' }] }[repl.c] || []));
	quando(/FROM teste_principal\.empresas WHERE FILIAL IN/, [{ c: 1, nome: 'Matriz', cc: 'N' }, { c: 2, nome: 'Filial', cc: 'N' }]);
	quando(/TIPO_PGTO_COMIS/, [{ tipo: 'P', liberacao: 'AP' }]);
	quando(/FROM principal\.comis_pgto WHERE COD_REC IN/, [{ id: 1, nota: 900, vendedor: 7, titulo: 2, cartao: 0, comissao: 3.5, paga: 0, liberado: 'N' }]);
}

const req = (extra = {}) => ({ userId: 5, supervisor: 'N', restrito: false, body: {}, ...extra });
function pedir(fn, body, extra) {
	const res = { statusCode: 200, corpo: null, status(c) { this.statusCode = c; return this; }, json(c) { this.corpo = c; return this; } };
	return fn(req({ body, ...extra }), res).then(() => res);
}
const atualizacoes = () => estado.gravacoes.filter((g) => /UPDATE financeiro\.ct_receb/.test(g.sql));

beforeEach(() => {
	jest.clearAllMocks();
	TITULOS = titulosPadrao();
	estado.gravacoes = [];
	regrasPadrao();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.permitidas.mockImplementation(async () => [1]);
	ContasReceber.count.mockImplementation(async () => 0);
	ContasReceber.findAll.mockImplementation(async () => []);
});

describe('novo vencimento', () => {
	test('dias adiam ou adiantam; meses param no último dia do mês; data fixa', () => {
		expect(novoVencimento('2026-03-10', { modo: 'dias', valor: 5 })).toBe('2026-03-15');
		expect(novoVencimento('2026-03-01', { modo: 'dias', valor: -1 })).toBe('2026-02-28');
		expect(novoVencimento('2026-01-31', { modo: 'meses', valor: 1 })).toBe('2026-02-28');
		expect(novoVencimento('2028-01-31', { modo: 'meses', valor: 1 })).toBe('2028-02-29');
		expect(novoVencimento('2026-03-31', { modo: 'meses', valor: -1 })).toBe('2026-02-28');
		expect(novoVencimento('2026-03-31', { modo: 'data', valor: '2026-04-15' })).toBe('2026-04-15');
		expect(novoVencimento('', { modo: 'dias', valor: 5 })).toBe('');
	});
});

describe('permissões', () => {
	test('sem a 153.01: 403 com o caminho, na prévia e na gravação, e nada é gravado', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '153.01');
		const corpo = { selecao: { codigos: [1] }, alteracoes: { tipo_recebimento: 2 }, esperado: [1] };
		const p = await pedir(controller.previa, corpo);
		expect(p.statusCode).toBe(403);
		expect(p.corpo.message).toMatch(/153 - Efetuar Alteração Dinâmica/);
		expect(p.corpo.message).toMatch(/153\.01/);
		const g = await pedir(controller.efetivar, corpo);
		expect(g.statusCode).toBe(403);
		expect(estado.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('supervisor passa sem as permissões vinculadas', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const r = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { tipo_recebimento: 2 } }, { supervisor: 'S' });
		expect(r.statusCode).toBe(200);
		expect(r.corpo.alterar).toBe(1);
	});

	test('título de nota: sem a 153.02 o vendedor fica (ignorado com a permissão); com ela, muda e a comissão vai junto', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '153.02');
		const sem = await pedir(controller.previa, { selecao: { codigos: [1, 2] }, alteracoes: { vendedor: 8 }, limit: -1 });
		const nota = sem.corpo.itens.find((i) => i.codigo === 2);
		expect(nota.mudancas).toHaveLength(0);
		expect(nota.ignorados[0]).toMatchObject({ campo: 'vendedor', permissao: '153.02' });
		expect(sem.corpo.permissoes_faltando.map((p) => p.codigo)).toEqual(['153.02']);
		expect(sem.corpo.itens.find((i) => i.codigo === 1).mudancas[0]).toMatchObject({ campo: 'vendedor', para: 'Bruno (8)' });

		helper.verificarPermissao.mockImplementation(async () => true);
		const com = await pedir(controller.previa, { selecao: { codigos: [2] }, alteracoes: { vendedor: 8 } });
		expect(com.corpo.itens[0].mudancas[0]).toMatchObject({ campo: 'vendedor', de: 'código 7 (não encontrado)', comissao: 3.5 });
		expect(com.corpo.itens[0].avisos.join(' ')).toMatch(/comissão deste título .* passa para o vendedor novo/);
	});

	test('título de nota sem 141.03/141.05: vencimento e tipo ficam; o manual muda', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => !['141.03', '141.05'].includes(codigo));
		const r = await pedir(controller.previa, { selecao: { codigos: [1, 2] }, alteracoes: { tipo_recebimento: 2, vencimento: { modo: 'dias', valor: 10 } }, limit: -1 });
		const nota = r.corpo.itens.find((i) => i.codigo === 2);
		expect(nota.ignorados.map((x) => [x.campo, x.permissao])).toEqual([['tipo_recebimento', '141.05'], ['vencimento', '141.03']]);
		expect(r.corpo.itens.find((i) => i.codigo === 1).mudancas.map((m) => m.campo)).toEqual(['tipo_recebimento', 'vencimento']);
	});
});

describe('validação (422)', () => {
	test('lista todos os códigos inválidos ou inativos de uma vez', async () => {
		const r = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { tipo_recebimento: 3, plano_financeiro: 12, centro_custo: 77, vendedor: 9, vencimento: { modo: 'dias', valor: 0 } } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toHaveLength(5);
		expect(r.corpo.erros.join(' ')).toMatch(/tipo de recebimento 3 - Antigo está inativo/);
		expect(r.corpo.erros.join(' ')).toMatch(/não é operacional/);
		expect(r.corpo.erros.join(' ')).toMatch(/Centro de custo 77 não encontrado/);
		expect(r.corpo.erros.join(' ')).toMatch(/vendedor 9 - Carla está inativo/);
	});

	test('sem nenhum campo, sem título e acima de 500: 422', async () => {
		expect((await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: {} })).statusCode).toBe(422);
		expect((await pedir(controller.previa, { selecao: { codigos: [] }, alteracoes: { vendedor: 8 } })).statusCode).toBe(422);
		ContasReceber.count.mockImplementation(async () => 501);
		const r = await pedir(controller.previa, { selecao: { filtros: { situacao: 'pendentes' } }, alteracoes: { vendedor: 8 } });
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
	test('título de empresa não liberada: 404 e nada é gravado', async () => {
		const r = await pedir(controller.efetivar, { selecao: { codigos: [1, 9] }, alteracoes: { vendedor: 8 }, esperado: [1, 9] });
		expect(r.statusCode).toBe(404);
		expect(r.corpo.message).toMatch(/9/);
		expect(atualizacoes()).toHaveLength(0);
	});

	test('todos os filtrados: usa os filtros da listagem', async () => {
		ContasReceber.count.mockImplementation(async () => 2);
		ContasReceber.findAll.mockImplementation(async () => [{ codigo: 1 }, { codigo: 7 }]);
		const r = await pedir(controller.previa, { selecao: { filtros: { situacao: 'pendentes', texto: 'MAN' } }, alteracoes: { centro_custo: 21 }, limit: -1 });
		expect(r.statusCode).toBe(200);
		expect(r.corpo.total).toBe(2);
		expect(ContasReceber.findAll).toHaveBeenCalled();
	});
});

describe('prévia: quem muda e quem fica', () => {
	test('baixado, agrupado, enviado ao banco, descontado, rateio e sem vencimento', async () => {
		const r = await pedir(controller.previa, {
			selecao: { codigos: [1, 3, 4, 5, 6, 7, 8] },
			alteracoes: { tipo_recebimento: 2, plano_financeiro: 11, vencimento: { modo: 'meses', valor: 1 } }, limit: -1,
		});
		const item = (c) => r.corpo.itens.find((i) => i.codigo === c);
		expect(item(1).mudancas.map((m) => m.campo)).toEqual(['tipo_recebimento', 'plano_financeiro', 'vencimento']);
		expect(item(3).motivo).toMatch(/recebido/i);
		expect(item(4).motivo).toMatch(/Agrupado/);
		expect(item(5).ignorados.map((x) => x.campo)).toEqual(['tipo_recebimento', 'vencimento']);
		expect(item(5).mudancas.map((m) => m.campo)).toEqual(['plano_financeiro']);
		expect(item(5).selos).toContain('enviado_banco');
		expect(item(6).ignorados.map((x) => x.campo)).toEqual(['tipo_recebimento', 'plano_financeiro']);
		expect(item(7).ignorados.map((x) => x.campo)).toEqual(['plano_financeiro']);
		expect(item(7).selos).toContain('rateio');
		expect(item(8).ignorados.map((x) => x.campo)).toEqual(['vencimento']);
		expect(r.corpo.esperado.sort()).toEqual([1, 5, 6, 7, 8]);
		expect(r.corpo.por_campo).toEqual({ tipo_recebimento: 3, plano_financeiro: 3, vencimento: 3 });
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

	test('vencimento fora de 2020 a 2099 não é aceito na data fixa nem no resultado do adiantamento', async () => {
		const fixa = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { vencimento: { modo: 'data', valor: '2019-02-21' } } });
		expect(JSON.stringify(fixa.corpo)).toMatch(/21\/02\/2019 é inválido/);
		TITULOS[0].vencimento = '2020-01-10';
		TITULOS[0].data_lancamento = '';
		const adiantado = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { vencimento: { modo: 'dias', valor: -20 } } });
		expect(adiantado.corpo.itens[0].ignorados[0].motivo).toMatch(/21\/12\/2019 é inválido/);
	});

	test('limpar o centro de custo é barrado na empresa que o exige', async () => {
		estado.regras.unshift([/FROM teste_principal\.empresas WHERE FILIAL IN/, [{ c: 1, nome: 'Matriz', cc: 'S' }]]);
		const r = await pedir(controller.previa, { selecao: { codigos: [1] }, alteracoes: { centro_custo: 0 } });
		expect(r.corpo.itens[0].ignorados[0].motivo).toMatch(/exige centro de custo/);
	});
});

describe('gravação', () => {
	test('sem a prévia (esperado): 422', async () => {
		const r = await pedir(controller.efetivar, { selecao: { codigos: [1] }, alteracoes: { vendedor: 8 } });
		expect(r.statusCode).toBe(422);
	});

	test('situação mudou desde a prévia (baixado por outro usuário): 409 e nada é gravado', async () => {
		TITULOS[0].valor_pago = 100;
		TITULOS[0].data_pagamento = '2026-02-02';
		const r = await pedir(controller.efetivar, { selecao: { codigos: [1] }, alteracoes: { vendedor: 8 }, esperado: [1] });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.message).toMatch(/mudaram desde a prévia/);
		expect(r.corpo.titulos).toEqual([1]);
		expect(estado.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('grava só as colunas alteradas (acréscimo intacto), move a comissão e audita cada título', async () => {
		const corpo = { selecao: { codigos: [1, 2] }, alteracoes: { vendedor: 8, centro_custo: 21 }, esperado: [1, 2] };
		const r = await pedir(controller.efetivar, corpo);
		expect(r.statusCode).toBe(200);
		expect(r.corpo.alterados).toBe(2);
		const ups = atualizacoes();
		expect(ups).toHaveLength(2);
		ups.forEach((u) => {
			expect(u.sql).toMatch(/SET DEPART = :centro, VENDEDOR = :vendedor WHERE CODIGO = :codigo/);
			expect(u.sql).not.toMatch(/ACRESCIMO|VALOR_PAGO|DATA_PGTO|DATA_ATUALIZADA/);
			expect(u.transaction).toEqual({ id: 'T' });
		});
		const comis = estado.gravacoes.filter((g) => /UPDATE principal\.comis_pgto SET VEND/.test(g.sql));
		expect(comis).toHaveLength(1);
		expect(comis[0].repl).toEqual({ codigo: 2, de: 7, para: 8 });
		expect(comis[0].sql).toMatch(/comis_paga <= 0/);
		expect(r.corpo.comissoes_transferidas).toBe(1);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'ct_receb', acao: 'A', registroId: 1 });
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/CONTAS A RECEBER ALTERAÇÃO DINÂMICA \(SAX WEB\).*CODIGOS=1,2/));
	});
});

describe('comissão ao trocar o vendedor', () => {
	const linha = (extra) => ({ id: 1, nota: 900, vendedor: 7, titulo: 2, cartao: 0, comissao: 4, paga: 0, ...extra });
	test('move a comissão não paga do vendedor antigo', () => {
		const r = comissao.analisarTrocaVendedor({ linhas: [linha()], titulo: 2, de: 7, para: 8, tipo: 'P' });
		expect(r.bloqueio).toBeNull();
		expect(r.mover).toHaveLength(1);
		expect(r.valor).toBe(4);
	});
	test('comissão já paga ao vendedor atual: o vendedor não muda', () => {
		expect(comissao.analisarTrocaVendedor({ linhas: [linha({ paga: 4 })], titulo: 2, de: 7, para: 8, tipo: 'P' }).bloqueio).toMatch(/já foi paga/);
	});
	test('vendedor novo já tem comissão no título (nota com dois vendedores): não junta', () => {
		const r = comissao.analisarTrocaVendedor({ linhas: [linha(), linha({ id: 2, vendedor: 8 })], titulo: 2, de: 7, para: 8, tipo: 'P' });
		expect(r.bloqueio).toMatch(/já tem comissão/);
	});
	test('comissão por faturamento (nota inteira): avisa que fica com o vendedor da nota', () => {
		const r = comissao.analisarTrocaVendedor({ linhas: [], titulo: 2, de: 7, para: 8, tipo: 'F' });
		expect(r.bloqueio).toBeNull();
		expect(r.aviso).toMatch(/nota inteira/);
	});
});
