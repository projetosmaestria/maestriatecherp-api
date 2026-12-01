/*
 * Gerenciador de comissões (controllers/vendas/comissao_gerenciador.js, services/vendas/comissao_pagamento.js e
 * services/financeiro/baixa/comissao.js liberarManual/ajustarValores): listagem (vendedor sem 072.02, dados restritos
 * 072.04, base efetiva 072.05, filial, filtro avançado, comissão por faturamento e por parcela), liberar/bloquear,
 * ajustar, gerar pagamento (403, 422, 409, 404, auditoria, rateio por centro de custo) e estornar pagamento (115.04,
 * tudo ou nada pelo pagamento inteiro). Sem banco: as consultas são respondidas por um banco em memória.
 * Rodar: npx jest test/vendas/comissao_gerenciador.test.js
 */

// ---- banco em memória ----
const mockMemoria = { comissoes: [], vinculos: [], titulos: [], parametros: {}, sqls: [], gravacoes: [], proximoTitulo: 900 };
const mockCasa = (v, lista) => (lista || []).map(Number).includes(Number(v));
const mockPaga = (c) => !!(c.data_pgto || Number(c.comissao_paga));
const linhaTela = (c) => ({
	codigo: c.id, vendedor: c.vendedor, vendedor_nome: `Vendedor ${c.vendedor}`, vendedor_tipo: 'V', filial: c.filial, nota: c.nota,
	titulo_receber: c.titulo, serie: '1', numero_nf: c.numero_nf ?? 1000 + c.id, cliente: 77, cliente_nome: 'Cliente Fictício Ltda', cliente_fantasia: 'Fictício',
	cidade_uf: 'Maringá-PR', data_cadastro: '2026-11-02', vencimento: '2026-11-30', base: c.base, base_efetiva: c.base, base_venda: c.base_venda ?? c.base,
	comissao: c.comissao, comissao_paga: c.comissao_paga || 0, data_pgto: c.data_pgto || null, liberado: c.liberado, tipo_lib: c.tipo_lib || 'A',
	data_lib: null, transacao_tipo: 'Venda', ent_sai: c.comissao < 0 ? 'E' : 'S', pedido: 0, total_produtos: 1000, total_servicos: 0, prazo_medio: 30,
	pgto_titulo: null, parcela: c.titulo ? c.parcela || 1 : null, cartao: 0, pai: 0, cancelada: 'N', paga: mockPaga(c) ? 1 : 0,
	orfa_nota: c.orfa ? 1 : 0, orfa_titulo: 0,
});
const linhaServico = (c) => ({
	id: c.id, nota: c.nota, vendedor: c.vendedor, titulo: c.titulo, base: c.base, comissao: c.comissao, comissao_paga: c.comissao_paga || 0,
	data_pgto: c.data_pgto || null, liberado: c.liberado, paga: mockPaga(c) ? 1 : 0, orfa_nota: c.orfa ? 1 : 0, orfa_titulo: 0, numero_nf: 1000 + c.id,
	filial: c.filial, projeto: c.projeto || 0, atividade: 0, centro_custo: c.centro || 0,
});

function mockPrincipal(sql, r = {}) {
	mockMemoria.sqls.push(sql);
	if (/FROM principal\.parametros/.test(sql)) return [mockMemoria.parametros];
	if (/FROM publico\.cad_vend WHERE CODIGO = :vendedor/.test(sql)) {
		return [{ codigo: r.vendedor, nome: `Vendedor ${r.vendedor}`, fornecedor: r.vendedor === 4 ? 50 : 0, plano: r.vendedor === 4 ? 7 : 0, centro_custo: 0, projeto: 0, atividade: 0 }];
	}
	if (/REC_PADRAO/.test(sql)) return [{ rec: 2 }];
	if (/CENTRO_CUSTO_OBRIGATORIO/.test(sql)) return [{ v: 'N' }];
	if (/SELECT FILIAL FROM principal\.empresas WHERE FILIAL = :v/.test(sql)) return mockCasa(r.v, [1, 2]) ? [{ FILIAL: r.v }] : [];
	if (/FROM publico\.cad_forn WHERE CODIGO = :v/.test(sql)) return r.v === 50 ? [{}] : [];
	if (/FROM principal\.plano_financeiro WHERE CODIGO = :v/.test(sql)) return r.v === 7 ? [{}] : [];
	if (/FROM principal\.centro_custo WHERE CODIGO = :v/.test(sql)) return mockCasa(r.v, [3, 4]) ? [{}] : [];
	if (/FROM financeiro\.tip_rece WHERE CODIGO = :v/.test(sql)) return r.v === 2 ? [{}] : [];
	if (/FROM financeiro\.ct_receb WHERE CHAVE_MVTO IN/.test(sql)) return [{ nota: 10, qtd: 3 }];
	if (/SELECT IFNULL\(SUM\(x\.b\), 0\) AS base/.test(sql)) return [{ base: 5000 }];
	if (/SELECT COUNT\(\*\) AS total, IFNULL\(SUM/.test(sql)) return [{ total: 2, comissao: 150, paga: 0, base_efetiva: 3000 }];
	if (/SELECT COUNT\(\*\) AS total /.test(sql)) return [{ total: 2 }];
	if (/FROM principal\.comis_ger CG/.test(sql)) {
		return [
			{ nota: 10, vendedor: 4, titulo: 21, tipo: 'P', base: 600, comissao: 30, pedido: 0, item: 1, chave: 501, descricao: 'Produto fictício A', quantidade: 2, unitario: 300, desconto: 0 },
			{ nota: 10, vendedor: 4, titulo: 22, tipo: 'P', base: 400, comissao: 20, pedido: 0, item: 2, chave: 502, descricao: 'Produto da outra parcela', quantidade: 1, unitario: 400, desconto: 0 },
			{ nota: 11, vendedor: 4, titulo: 0, tipo: 'S', base: 2000, comissao: 100, pedido: 0, item: 1, chave: 601, descricao: 'Serviço fictício', quantidade: 1, unitario: 2000, desconto: 0 },
		].filter((i) => mockCasa(i.nota, r.notas) && mockCasa(i.vendedor, r.vendedores));
	}
	if (/nome FROM principal\.empresas/.test(sql)) return [{ valor: 1, nome: 'Matriz Fictícia' }, { valor: 2, nome: 'Filial Fictícia' }].filter((e) => !/WHERE FILIAL = :filial/.test(sql) || e.valor === r.filial);
	if (/CP\.CODIGO AS codigo/.test(sql)) {
		let lista = mockMemoria.comissoes;
		if (r.lista) lista = lista.filter((c) => mockCasa(c.id, r.lista));
		if (/IN \(1\)/.test(sql)) lista = lista.filter((c) => c.filial === 1);
		if (/CP\.VEND = :vendedor/.test(sql)) lista = lista.filter((c) => c.vendedor === r.vendedor);
		return lista.map(linhaTela);
	}
	return [];
}

function mockServico(sql, r = {}) {
	mockMemoria.sqls.push(sql);
	if (/AS orfa_nota/.test(sql) && /WHERE CP\.CODIGO IN \(:lista\)/.test(sql)) return mockMemoria.comissoes.filter((c) => mockCasa(c.id, r.lista)).map(linhaServico);
	if (/SELECT CODIGO AS id, LIBERADO AS liberado/.test(sql) || /SELECT CODIGO AS id, IF\(/.test(sql)) {
		return mockMemoria.comissoes.filter((c) => mockCasa(c.id, r.lista || r.ids)).map((c) => ({ id: c.id, liberado: c.liberado, paga: mockPaga(c) ? 1 : 0 }));
	}
	if (/FROM financeiro\.contas_comis CC/.test(sql)) {
		return mockMemoria.vinculos.filter((v) => mockCasa(v.conta, r.contas) || Object.keys(r).some((k) => /^n\d+$/.test(k)
			&& Number(r[k]) === v.nota && Number(r[`v${k.slice(1)}`]) === v.vendedor && Number(r[`i${k.slice(1)}`]) === v.titulo));
	}
	if (/SELECT CP\.CODIGO AS id FROM principal\.comis_pgto CP WHERE/.test(sql)) {
		return mockMemoria.comissoes.filter((c) => Object.keys(r).some((k) => /^n\d+$/.test(k)
			&& Number(r[k]) === c.nota && Number(r[`v${k.slice(1)}`]) === c.vendedor && Number(r[`i${k.slice(1)}`]) === c.titulo)).map((c) => ({ id: c.id }));
	}
	if (/FROM financeiro\.ct_pagar P/.test(sql)) return mockMemoria.titulos.filter((t) => mockCasa(t.codigo, r.codigos));
	return [];
}

jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	return {
		...real, FIN: () => 'financeiro', PRI: () => 'principal', PUB: () => 'publico',
		consultar: jest.fn(async (sql, r) => mockServico(sql, r)),
		executar: jest.fn(async (sql, r = {}) => {
			mockMemoria.gravacoes.push({ sql, r });
			if (/SET comis_paga = COMISSAO/.test(sql)) return mockMemoria.comissoes.filter((c) => mockCasa(c.id, r.ids) && !mockPaga(c)).length;
			return 1;
		}),
		inserir: jest.fn(async (sql, r = {}) => { mockMemoria.gravacoes.push({ sql, r }); return mockMemoria.proximoTitulo++; }),
		agora: () => ({ data: '2026-11-20', hora: '10:00:00' }),
	};
});
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async (sql, o = {}) => mockPrincipal(sql, o.replacements)) }));
jest.mock('../../databases/sq_financeiro', () => ({ transaction: jest.fn(async (fn) => fn('T')), query: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
}));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async (tabela, lista) => lista) }));
jest.mock('../../services/financeiro/contas_pagar', () => ({
	bloqueiosExclusao: jest.fn(async () => new Map()),
	excluir: jest.fn(async (codigos) => codigos.length),
}));
jest.mock('../../controllers/financeiro/contas_pagar', () => ({
	_cadastro: { LOG: { tabela: 'ct_pagar', entidade: 'Conta a pagar', rotulos: {} }, lerParaLog: jest.fn(async (c) => ({ codigo: c, documento: `DOC${c}` })) },
}));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const contasPagar = require('../../services/financeiro/contas_pagar');
const controller = require('../../controllers/vendas/comissao_gerenciador');
const pagamentos = require('../../services/vendas/comissao_pagamento');

function pedir(fn, req) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			status(c) { this.statusCode = c; return this; },
			json(corpo) { resolve({ status: this.statusCode, corpo }); return this; },
			send(corpo) { resolve({ status: this.statusCode, corpo }); return this; },
		};
		Promise.resolve(fn({ userId: 4, supervisor: 'N', headers: {}, query: {}, body: {}, params: {}, ...req }, res)).then(() => resolve({ status: res.statusCode, corpo: undefined }));
	});
}
// Sem as permissões da lista (o resto liberado)
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const gravou = (re) => mockMemoria.gravacoes.filter((g) => re.test(g.sql));

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	contasPagar.bloqueiosExclusao.mockImplementation(async () => new Map());
	contasPagar.excluir.mockImplementation(async (codigos) => codigos.length);
	mockMemoria.sqls = []; mockMemoria.gravacoes = []; mockMemoria.proximoTitulo = 900;
	mockMemoria.parametros = { TIPO_PGTO_COMIS: 'P', LIBER_COMIS: 'AP', COMISSAO_POR_FAIXA_DE_VALOR: 'N', COMIS_ORC: 'N' };
	mockMemoria.comissoes = [
		{ id: 1, nota: 10, vendedor: 4, titulo: 21, filial: 1, base: 1000, comissao: 50, liberado: 'S', parcela: 2, centro: 3 },
		{ id: 2, nota: 11, vendedor: 4, titulo: 0, filial: 1, base: 2000, comissao: 100, liberado: 'S', centro: 4 },
		{ id: 3, nota: 12, vendedor: 4, titulo: 0, filial: 1, base: 500, comissao: 25, liberado: 'N' },
		{ id: 4, nota: 13, vendedor: 4, titulo: 0, filial: 1, base: 800, comissao: 40, liberado: 'S', comissao_paga: 40, data_pgto: '2026-11-10' },
		{ id: 5, nota: 14, vendedor: 4, titulo: 0, filial: 2, base: 900, comissao: 45, liberado: 'S' },
		{ id: 6, nota: 15, vendedor: 9, titulo: 0, filial: 1, base: 700, comissao: 35, liberado: 'S' },
		{ id: 7, nota: 16, vendedor: 4, titulo: 0, filial: 1, base: 600, comissao: 30, liberado: 'S', comissao_paga: 30, data_pgto: '2026-11-10' },
		{ id: 8, nota: 17, vendedor: 4, titulo: 0, filial: 1, base: 300, comissao: 15, liberado: 'S', orfa: true },
	];
	// Pagamento da comissão 4 e 7: dois títulos (parcelas), cada um ligado às duas comissões
	mockMemoria.vinculos = [
		{ id: 1, conta: 500, nota: 13, vendedor: 4, titulo: 0 }, { id: 2, conta: 500, nota: 16, vendedor: 4, titulo: 0 },
		{ id: 3, conta: 501, nota: 13, vendedor: 4, titulo: 0 }, { id: 4, conta: 501, nota: 16, vendedor: 4, titulo: 0 },
	];
	mockMemoria.titulos = [
		{ codigo: 500, documento: 'COMIS 4/1', valor: 35, filial: 1, parcela: 1, vencimento: '2026-12-10', fornecedor: 50, fornecedor_nome: 'Representações Fictícias' },
		{ codigo: 501, documento: 'COMIS 4/2', valor: 35, filial: 1, parcela: 2, vencimento: '2027-01-10', fornecedor: 50, fornecedor_nome: 'Representações Fictícias' },
	];
});

describe('listagem', () => {
	test('sem 072.01: 403 com o caminho da permissão', async () => {
		negar('072.01');
		const r = await pedir(controller.index, {});
		expect(r.status).toBe(403);
		expect(r.corpo.message).toMatch(/072 - Gerenciador de comissão.*Acessar \(072\.01\)/);
	});

	test('sem 072.02: só as comissões do próprio usuário; pedir outro vendedor é 403', async () => {
		negar('072.02');
		const outro = await pedir(controller.index, { query: { vendedor: '9' } });
		expect(outro.status).toBe(403);
		expect(outro.corpo.message).toMatch(/072\.02/);
		const r = await pedir(controller.index, { query: {} });
		expect(r.status).toBe(200);
		expect(r.corpo.vendedor).toBe(4);
		expect(r.corpo.vendedor_travado).toBe(true);
		expect(mockMemoria.sqls.find((s) => /ORDER BY/.test(s))).toMatch(/CP\.VEND = :vendedor/);
	});

	test('empresas liberadas em tudo (listagem e totais) e empresa não liberada pedida: 403', async () => {
		const r = await pedir(controller.index, { query: { vendedor: '0' } });
		expect(r.status).toBe(200);
		expect(mockMemoria.sqls.filter((s) => /FROM principal\.comis_pgto CP/.test(s)).every((s) => /COALESCE\(N\.FILIAL, R\.FILIAL\) IN \(1\)/.test(s))).toBe(true);
		expect(r.corpo.data.map((l) => l.codigo)).not.toContain(5);
		const outra = await pedir(controller.index, { query: { filial: '2' } });
		expect(outra.status).toBe(403);
	});

	test('sem 072.04: valores e faturamento vazios, totais sem comissão e vencimento no mês corrente', async () => {
		negar('072.04');
		const r = await pedir(controller.index, { query: { tipo_data: 'cadastro', data_inicial: '2026-01-01' } });
		expect(r.status).toBe(200);
		expect(r.corpo.restritos).toBe(false);
		const l = r.corpo.data[0];
		expect([l.numero_nf, l.serie, l.transacao_tipo, l.comissao, l.comissao_paga, l.percentual]).toEqual([null, null, null, null, null, null]);
		expect(l.base).toBe(1000);
		expect(r.corpo.totais).toMatchObject({ comissao: null, paga: null, percentual: null, base: 3000 }); // com 072.05, a base efetiva
		const sql = mockMemoria.sqls.find((s) => /ORDER BY/.test(s));
		expect(sql).toMatch(/CP\.VENCIMENTO BETWEEN :venc_ini AND :venc_fim/);
		expect(sql).not.toMatch(/CP\.DATA_CADASTRO >= :ini/);
		expect(r.corpo.avisos.join(' ')).toMatch(/072\.04/);
	});

	test('sem 072.05: a base é sempre "venda/parcela"; com ela, a efetiva quando pedida', async () => {
		negar('072.05');
		const sem = await pedir(controller.index, { query: { base: 'efetiva' } });
		expect(sem.corpo.base_exibida).toBe('venda');
		helper.verificarPermissao.mockImplementation(async () => true);
		const com = await pedir(controller.index, { query: { base: 'efetiva' } });
		expect(com.corpo.base_exibida).toBe('efetiva');
	});

	test('filtro avançado inválido ou com campo restrito sem 072.04: 422', async () => {
		const ruim = await pedir(controller.index, { query: { avancado: '{x' } });
		expect(ruim.status).toBe(422);
		negar('072.04');
		const restrito = await pedir(controller.index, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'comissao', operador: 'maior', valor: 10 }] }) } });
		expect(restrito.status).toBe(422);
	});

	test('os dois formatos: por parcela mostra "n/total"; por faturamento (COD_REC = 0) sem parcela; selos e seleção', async () => {
		const r = await pedir(controller.index, { query: {} });
		const porParcela = r.corpo.data.find((l) => l.codigo === 1);
		const porNota = r.corpo.data.find((l) => l.codigo === 2);
		expect(porParcela.parcela_texto).toBe('2/3');
		expect(porNota.parcela_texto).toBe('');
		expect(r.corpo.tipo_pgto_comis).toBe('P');
		const bloqueada = r.corpo.data.find((l) => l.codigo === 3);
		const jaPaga = r.corpo.data.find((l) => l.codigo === 4);
		const orfa = r.corpo.data.find((l) => l.codigo === 8);
		expect(bloqueada.selos).toMatchObject({ bloqueada: true, liberada: false });
		expect(bloqueada.selecionavel).toBe(false);
		expect(jaPaga.selos.paga).toBe(true);
		expect(orfa.selos.faturamento_excluido).toBe(true);
		expect(orfa.selecionavel).toBe(false);
		expect(porNota.selecionavel).toBe(true);
	});

	test('base "venda/parcela" decidida pela linha (parcela ou nota) e somada uma vez por nota/parcela', async () => {
		mockMemoria.parametros.TIPO_PGTO_COMIS = 'F';
		const r = await pedir(controller.index, { query: { base: 'venda' } });
		expect(r.corpo.tipo_pgto_comis).toBe('F');
		const soma = mockMemoria.sqls.find((s) => /SUM\(x\.b\)/.test(s));
		expect(soma).toMatch(/GROUP BY CP\.COD_NF, CP\.COD_REC/);
		expect(soma).toMatch(/IF\(CP\.COD_REC > 0 AND R\.CODIGO IS NOT NULL/);
		expect(r.corpo.totais.base).toBe(5000);
		expect(r.corpo.totais.percentual).toBe(3);
	});

	test('faixa de valores ligada: aviso para rodar o gerador', async () => {
		mockMemoria.parametros.COMISSAO_POR_FAIXA_DE_VALOR = 'S';
		const r = await pedir(controller.index, { query: {} });
		expect(r.corpo.aviso_faixa).toMatch(/Gerador de comissões/);
	});
});

describe('itens no relatório (072.06) e nome da empresa', () => {
	test('itens=1 com 072.06: produtos e serviços de cada comissão (da parcela quando a geração separou por título)', async () => {
		const r = await pedir(controller.index, { query: { itens: '1' } });
		expect(r.status).toBe(200);
		expect(r.corpo.itens).toBe(true);
		const porCodigo = new Map(r.corpo.data.map((l) => [l.codigo, l.itens]));
		expect(porCodigo.get(1).map((i) => i.item)).toEqual([501]);
		expect(porCodigo.get(2)).toEqual([expect.objectContaining({ item: 601, tipo: 'Serviço', base: 2000, comissao: 100, percentual: 5, total: 2000 })]);
		expect(porCodigo.get(3)).toEqual([]);
	});

	test('itens=1 sem 072.06 ou sem 072.04: listagem sem os itens; sem itens=1 também não', async () => {
		negar('072.06');
		const sem06 = await pedir(controller.index, { query: { itens: '1' } });
		expect(sem06.corpo.itens).toBe(false);
		expect(sem06.corpo.data[0].itens).toBeUndefined();
		negar('072.04');
		const sem04 = await pedir(controller.index, { query: { itens: '1' } });
		expect(sem04.corpo.itens).toBe(false);
		helper.verificarPermissao.mockImplementation(async () => true);
		const normal = await pedir(controller.index, { query: {} });
		expect(normal.corpo.data[0].itens).toBeUndefined();
		expect(mockMemoria.sqls.some((q) => /comis_ger CG/.test(q))).toBe(false);
	});

	test('prévia: nome da empresa como no filtro e os itens da parcela', async () => {
		const r = await pedir(controller.resumo, { params: { id: '1' } });
		expect(r.status).toBe(200);
		expect(r.corpo.comissao.filial_nome).toBe('1 - Matriz Fictícia');
		expect(r.corpo.itens.lista.map((i) => i.item)).toEqual([501]);
	});
});

describe('liberar e bloquear à mão', () => {
	test('sem 072.03 ou sem 072.04: 403 e nada gravado', async () => {
		for (const codigo of ['072.03', '072.04']) {
			negar(codigo);
			const r = await pedir(controller.liberar, { body: { ids: [3] } });
			expect(r.status).toBe(403);
			expect(r.corpo.message).toMatch(new RegExp(codigo.replace('.', '\\.')));
		}
		expect(gravou(/UPDATE/)).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('comissão de empresa não liberada: 404 e nada gravado', async () => {
		const r = await pedir(controller.liberar, { body: { ids: [3, 5] } });
		expect(r.status).toBe(404);
		expect(r.corpo.erros).toEqual([5]);
		expect(gravou(/UPDATE/)).toHaveLength(0);
	});

	test('alguma já paga: 409, tudo ou nada', async () => {
		const r = await pedir(controller.bloquear, { body: { ids: [2, 4] } });
		expect(r.status).toBe(409);
		expect(r.corpo.message).toMatch(/4/);
		expect(gravou(/UPDATE/)).toHaveLength(0);
	});

	test('libera pelo CODIGO da linha com TIPO_LIB = M e registra a auditoria', async () => {
		const r = await pedir(controller.liberar, { body: { ids: [3] } });
		expect(r.status).toBe(200);
		const [u] = gravou(/UPDATE principal\.comis_pgto SET LIBERADO/);
		expect(u.sql).toMatch(/TIPO_LIB = 'M' WHERE CODIGO IN \(:mudar\)/);
		expect(u.r).toMatchObject({ liberado: 'S', dia: '2026-11-20', mudar: [3] });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'comis_pgto', acao: 'A', registroId: 3 }));
		// Valores do log como na tela: R$ e dd/mm/aaaa
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.antes).toMatchObject({ liberado: 'Não', base: 'R$ 500,00', comissao: 'R$ 25,00', comissao_paga: 'R$ 0,00', data_pgto: '' });
	});

	test('formato do log: R$ com milhar e data dd/mm/aaaa (data zerada do desktop fica vazia)', () => {
		expect(pagamentos.reaisLog(1234.5)).toBe('R$ 1.234,50');
		expect(pagamentos.reaisLog(null)).toBe('R$ 0,00');
		expect(pagamentos.dataLog('2026-11-20')).toBe('20/11/2026');
		expect(pagamentos.dataLog('0000-00-00')).toBe('');
		expect(pagamentos.dataLog(null)).toBe('');
	});

	test('bloquear zera a data de liberação', async () => {
		await pedir(controller.bloquear, { body: { ids: [2] } });
		const [u] = gravou(/SET LIBERADO/);
		expect(u.r).toMatchObject({ liberado: 'N', dia: '0000-00-00' });
	});
});

describe('ajustar valor', () => {
	test('% inválido: 422 com a lista', async () => {
		const r = await pedir(controller.ajustar, { body: { ids: [], percentual: 150 } });
		expect(r.status).toBe(422);
		expect(r.corpo.erros).toHaveLength(2);
	});
	test('comissão paga: 409 e nada gravado', async () => {
		const r = await pedir(controller.ajustar, { body: { itens: [{ id: 4, comissao: 10 }] } });
		expect(r.status).toBe(409);
		expect(gravou(/SET COMISSAO/)).toHaveLength(0);
	});
	test('"Aplicar %" sobre a base efetiva, com auditoria', async () => {
		const r = await pedir(controller.ajustar, { body: { ids: [2], percentual: '7,5' } });
		expect(r.status).toBe(200);
		const [u] = gravou(/SET COMISSAO = :comissao/);
		expect(u.r).toMatchObject({ id: 2, comissao: 150 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'comis_pgto', registroId: 2 }));
	});
});

describe('gerar pagamento', () => {
	const corpo = (extra = {}) => ({ ids: [1, 2], filial: 1, competencia: '11/2026', quantidade: 2, dias_primeira: 10, intervalo: 30, ...extra });

	test('sem 072.03: 403 e nada gravado', async () => {
		negar('072.03');
		const r = await pedir(controller.gerarPagamento, { body: corpo() });
		expect(r.status).toBe(403);
		expect(gravou(/INSERT/)).toHaveLength(0);
	});

	test('colaborador sem fornecedor e plano da comissão, sem competência: 422 com todos os problemas', async () => {
		const r = await pedir(controller.gerarPagamento, { body: { ids: [6], filial: 1 } });
		expect(r.status).toBe(422);
		expect(r.corpo.erros.join(' | ')).toMatch(/fornecedor.*plano financeiro.*competência/);
		expect(gravou(/INSERT/)).toHaveLength(0);
	});

	test('comissões de mais de um vendedor: 422; faturamento excluído: 422; bloqueada ou paga: 409', async () => {
		expect((await pedir(controller.gerarPagamento, { body: corpo({ ids: [1, 6] }) })).status).toBe(422);
		const orfa = await pedir(controller.gerarPagamento, { body: corpo({ ids: [8] }) });
		expect(orfa.status).toBe(422);
		expect(orfa.corpo.message).toMatch(/excluído/);
		const r = await pedir(controller.gerarPagamento, { body: corpo({ ids: [2, 3, 4] }) });
		expect(r.status).toBe(409);
		expect(r.corpo.erros.join(' ')).toMatch(/3.*bloqueada.*4.*já foi gerado/);
		expect(gravou(/INSERT/)).toHaveLength(0);
	});

	test('fora das empresas liberadas: 404', async () => {
		const r = await pedir(controller.gerarPagamento, { body: corpo({ ids: [5] }) });
		expect(r.status).toBe(404);
	});

	test('gera as parcelas pelo serviço de títulos, liga as comissões e marca como pagas; auditoria dos títulos e das comissões', async () => {
		const r = await pedir(controller.gerarPagamento, { body: corpo() });
		expect(r.status).toBe(200);
		const titulos = gravou(/INSERT INTO financeiro\.ct_pagar/);
		expect(titulos).toHaveLength(2);
		expect(titulos[0].r).toMatchObject({ fornecedor: 50, plano: 7, competencia: '11/2026', parcela: 1, valor: 75, data: '2026-11-30', lancamento: '2026-11-20', tipoPagamento: 2, valorPago: 0 });
		expect(titulos[1].r).toMatchObject({ parcela: 2, valor: 75, data: '2026-12-30' });
		// contas_comis: 2 comissões × 2 títulos (como o desktop)
		expect(gravou(/INSERT INTO financeiro\.contas_comis/)).toHaveLength(4);
		const [marca] = gravou(/SET comis_paga = COMISSAO, DATA_PGTO = :hoje/);
		expect(marca.r).toMatchObject({ hoje: '2026-11-20', ids: [1, 2] });
		const tabelas = auditoria.registrar.mock.calls.map(([, d]) => `${d.tabela}:${d.acao}`);
		expect(tabelas.filter((t) => t === 'ct_pagar:I')).toHaveLength(2);
		expect(tabelas.filter((t) => t === 'comis_pgto:A')).toHaveLength(2);
	});

	test('parcelas informadas precisam somar o total (422)', async () => {
		const r = await pedir(controller.gerarPagamento, { body: corpo({ parcelas: [{ valor: 100, vencimento: '2026-12-01' }] }) });
		expect(r.status).toBe(422);
		expect(r.corpo.erros.join(' ')).toMatch(/soma das parcelas/);
	});

	test('dividir por centro de custo do título a receber: um título por centro, cada comissão só nos do seu grupo', async () => {
		const r = await pedir(controller.gerarPagamento, { body: corpo({ quantidade: 1, dividir: 'centro_custo' }) });
		expect(r.status).toBe(200);
		const titulos = gravou(/INSERT INTO financeiro\.ct_pagar/);
		expect(titulos.map((t) => [t.r.centro, t.r.valor])).toEqual([[3, 50], [4, 100]]);
		const vinc = gravou(/INSERT INTO financeiro\.contas_comis/).map((g) => [g.r.conta, g.r.nota]);
		expect(vinc).toEqual([[900, 10], [901, 11]]);
	});

	test('a comissão paga por outro usuário no meio: 409 e a transação desfeita', async () => {
		const original = mockMemoria.comissoes[1];
		mockMemoria.comissoes[1] = { ...original, liberado: 'S' };
		const espiar = jest.spyOn(pagamentos, 'lerComissoes').mockImplementationOnce(async () => [
			{ id: 1, nota: 10, vendedor: 4, titulo: 21, comissao: 50, paga: 0, liberado: 'S' }, { id: 2, nota: 11, vendedor: 4, titulo: 0, comissao: 100, paga: 1, liberado: 'S' }]);
		const r = await pedir(controller.gerarPagamento, { body: corpo() });
		expect(r.status).toBe(409);
		espiar.mockRestore();
	});
});

describe('estornar pagamento', () => {
	test('mostra o pagamento inteiro: os dois títulos e as duas comissões, partindo de uma comissão só', async () => {
		const r = await pedir(controller.analisarEstorno, { query: { ids: '4' } });
		expect(r.status).toBe(200);
		expect(r.corpo.titulos.map((t) => t.codigo)).toEqual([500, 501]);
		expect(r.corpo.comissoes.map((c) => c.codigo).sort()).toEqual([4, 7]);
		expect(r.corpo.pode_estornar).toBe(true);
	});

	test('sem 115.04 (exclusão de contas a pagar) ou sem 072.03: 403 e nada gravado', async () => {
		for (const codigo of ['115.04', '072.03']) {
			negar(codigo);
			const r = await pedir(controller.estornar, { body: { ids: [4] } });
			expect(r.status).toBe(403);
		}
		expect(contasPagar.excluir).not.toHaveBeenCalled();
	});

	test('título do pagamento baixado: 409 com o caminho e nada estornado', async () => {
		contasPagar.bloqueiosExclusao.mockImplementation(async () => new Map([[501, ['está baixado (estorne a baixa em Pagamentos)']]]));
		const r = await pedir(controller.estornar, { body: { ids: [4] } });
		expect(r.status).toBe(409);
		expect(r.corpo.message).toMatch(/501.*estorne a baixa/);
		expect(gravou(/comis_paga = 0/)).toHaveLength(0);
		expect(contasPagar.excluir).not.toHaveBeenCalled();
	});

	test('comissão sem pagamento: 409', async () => {
		const r = await pedir(controller.estornar, { body: { ids: [2] } });
		expect(r.status).toBe(409);
	});

	test('confirmação de outro conjunto de títulos: 409 (o pagamento mudou)', async () => {
		const r = await pedir(controller.estornar, { body: { ids: [4], confirmar: [500] } });
		expect(r.status).toBe(409);
		expect(contasPagar.excluir).not.toHaveBeenCalled();
	});

	test('estorna tudo: zera as comissões pela chave, apaga os vínculos, exclui os dois títulos e registra a auditoria', async () => {
		const r = await pedir(controller.estornar, { body: { ids: [4], confirmar: [501, 500] } });
		expect(r.status).toBe(200);
		expect(gravou(/SET comis_paga = 0, DATA_PGTO = '0000-00-00'/).map((g) => g.r.nota).sort()).toEqual([13, 16]);
		expect(gravou(/DELETE FROM financeiro\.contas_comis WHERE CONTA IN/)[0].r.contas).toEqual([500, 501]);
		expect(contasPagar.excluir).toHaveBeenCalledWith([500, 501], 'T');
		const tabelas = auditoria.registrar.mock.calls.map(([, d]) => `${d.tabela}:${d.acao}`);
		expect(tabelas.filter((t) => t === 'ct_pagar:E')).toHaveLength(2);
		expect(tabelas.filter((t) => t === 'comis_pgto:A')).toHaveLength(2);
	});

	test('pelo título a pagar que não é de comissão: 409', async () => {
		const r = await pedir(controller.estornar, { body: { titulos: [777] } });
		expect(r.status).toBe(409);
		expect(r.corpo.message).toMatch(/não são pagamento de comissões/);
	});
});

describe('serviço de pagamento', () => {
	test('parcelas: divide em centavos com a diferença na última', () => {
		expect(pagamentos.dividir(100, 3)).toEqual([33.33, 33.33, 33.34]);
	});
	test('grupos do rateio: atividade inclui o projeto; sem critério, um grupo só', () => {
		const lista = [{ comissao: 10, projeto: 1, atividade: 2, centro_custo: 3 }, { comissao: 5, projeto: 1, atividade: 9, centro_custo: 3 }];
		expect(pagamentos.grupos(lista, [])).toHaveLength(1);
		const g = pagamentos.grupos(lista, ['atividade']);
		expect(g.map((x) => [x.projeto, x.atividade, x.centro_custo, x.total])).toEqual([[1, 2, null, 10], [1, 9, null, 5]]);
	});
});
