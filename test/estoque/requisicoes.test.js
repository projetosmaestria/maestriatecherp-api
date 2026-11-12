/*
 * Requisições (Compras e Estoque > Requisições e o aplicativo), sem banco:
 *   - serviço comum services/estoque/movinterno.js na requisição (Q): gravar sem setor da baixa e sem lotes, alterar e
 *     efetuar também "aguardando entrada de saldo" (R), definirBaixa (setor da baixa em ORIGEM + lotes pela rotina),
 *     aguardar/reabrir, cancelar em R, copiar sem setor nem lotes, estorno devolvendo ao setor da baixa;
 *   - controller: 053.06 no efetuar (sem a 053.11 das transferências), regra do saldo no setor da baixa (053.07),
 *     setor da baixa liberado (setores_vendedor), lotes obrigatórios e na quantidade, setor requisitante inativo,
 *     requerente trocado, origem APP, "minhas" (053.01 ou 053.02), filiais e permissões de cada ação.
 * Rodar: npx jest test/estoque/requisicoes
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/movimento', () => ({ movimentarVarios: jest.fn(), reservarLotesMovint: jest.fn(async () => ({ lotes: [], avisos: [] })) }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true) }));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({
	estoqueReal: {
		lerFormula: jest.fn(async () => ({ componentes: [{ chave: 'transferencia_saida', sinal: -1, ativo: true }] })),
		calcularPosicao: jest.fn(async () => new Map()),
	},
}));

const estoque = require('../../services/estoque/movimento');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { estoqueReal } = require('../../controllers/compra/movimentacao_estoque');
const movinterno = require('../../services/estoque/movinterno');
const controller = require('../../controllers/compra/requisicoes');

const { conferirItens, conferirLotes, regraDoSaldo, conferirSetorBaixa, condicaoVisivel } = controller._teste;

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

/* ------------------------------------------------------------------ transação falsa do serviço */

const UNIDADES = [
	{ CODIGO: 10, PRODUTO: 50, ITEM: 1, SIGLA: 'UN', DESCRICAO: 'Unidade', FATOR_QTDE: 1, FATOR_VAL: 1, PADR_ENT: 'N', PADR_SAI: 'S', FRACIONAVEL: 'N' },
	{ CODIGO: 11, PRODUTO: 50, ITEM: 2, SIGLA: 'CX', DESCRICAO: 'Caixa', FATOR_QTDE: 12, FATOR_VAL: 12, PADR_ENT: 'S', PADR_SAI: 'N', FRACIONAVEL: 'S' },
	{ CODIGO: 20, PRODUTO: 60, ITEM: 1, SIGLA: 'UN', DESCRICAO: 'Unidade', FATOR_QTDE: 1, FATOR_VAL: 1, PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: 'S' },
];

function transacao({ situacao = 'A', tipo = 'Q', origem = 4, itens, lotes = [], originais = [], maxItem = 0 } = {}) {
	const st = { updates: [], inserts: [] };
	const itensPadrao = itens || [
		{ id: 1, item: 1, produto: 50, quantidade: 2, custo: 0, unidade: 'CX', ordem_producao: 0, descricao: 'Parafuso', controla_lote: 'N', ativo: 'S', marca: 1, grupo: 2, custo_medio: 0.5, ult_custo: 0.6, indexado: 'N' },
		{ id: 2, item: 2, produto: 60, quantidade: 3, custo: 0, unidade: 'UN', ordem_producao: 0, descricao: 'Tinta', controla_lote: 'S', ativo: 'S', marca: 1, grupo: 2, custo_medio: 10, ult_custo: 11, indexado: 'N' },
	];
	const query = jest.fn(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ');
		const r = opcoes.replacements || {};
		if (/FROM `teste_principal`\.movinterno WHERE CODIGO = :codigo/.test(s) && /DATA_MOV/.test(s)) {
			return [{ codigo: 9, data_mov: '2026-11-10', requerente: 1, data_efetuacao: null, responsavel: 0, centro_custo: 0, origem, destino: 2, historico: 'Consumo da obra', situacao, tipo_mov: tipo, pedido: 0, producao: 0, data_aguardando: null }];
		}
		if (/FROM `teste_principal`\.prod_movint pm LEFT JOIN/.test(s)) return itensPadrao;
		if (/FROM `teste_principal`\.lotes_series_movint l/.test(s)) return lotes;
		if (/FROM `teste_publico`\.unid_prod WHERE PRODUTO IN/.test(s)) return UNIDADES.filter((u) => r.ids.includes(u.PRODUTO));
		if (/^UPDATE/.test(s.trim())) { st.updates.push({ sql: s, r }); return [{}]; }
		if (/FROM `teste_principal`\.mvto_produtos WHERE CHAVE_MVTO = :codigo AND TIPO = :tipo AND CANCELADA/.test(s)) return originais;
		if (/IFNULL\(MAX\(ITEM\), 0\) n FROM `teste_principal`\.mvto_produtos/.test(s)) return [{ n: maxItem }];
		if (/FROM `teste_principal`\.mvto_lotes_series/.test(s)) return [];
		if (/SELECT (CODIGO, )?SITUACAO, TIPO_MOV FROM/.test(s)) return [{ CODIGO: 9, SITUACAO: situacao, TIPO_MOV: tipo }];
		if (/^INSERT/.test(s.trim())) { st.inserts.push({ sql: s, r }); return [77]; }
		if (/^DELETE/.test(s.trim())) return [{}];
		throw new Error(`consulta inesperada: ${s.slice(0, 140)}`);
	});
	return { transaction: { sequelize: { query } }, st };
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.condicao.mockImplementation(async () => '');
	filiais.liberada.mockImplementation(async () => true);
	estoque.movimentarVarios.mockImplementation(async (lista) => lista.map((m, i) => ({ codigo: 600 + i, saldoAntes: 10, saldoDepois: 8, avisos: [] })));
	estoque.reservarLotesMovint.mockImplementation(async () => ({ lotes: [], avisos: [] }));
});

describe('serviço: requisição (Q)', () => {
	test('gravar: nova em aberto, TIPO Q, sem setor da baixa (ORIGEM 0) e sem lotes (a chamada só apaga)', async () => {
		const { transaction, st } = transacao();
		const r = await movinterno.gravar({ tipoMov: 'Q', requerente: 3, destino: 2, origem: 5, historico: 'Consumo', itens: [{ produto: 60, quantidade: 3, unidade: 'UN', lotes: [{ lote_serie_id: 4, quantidade: 3 }] }] }, { transaction });
		expect(r.codigo).toBe(77);
		const cab = st.inserts.find((i) => /INTO `teste_principal`\.movinterno/.test(i.sql));
		expect(cab.r).toMatchObject({ tipo: 'Q', origem: 0, destino: 2, requerente: 3 });
		const item = st.inserts.find((i) => /INTO `teste_principal`\.prod_movint/.test(i.sql));
		expect(item.r).toMatchObject({ tipo: 'Q', produto: 60, quantidade: 3, unidade: 'UN' });
		expect(estoque.reservarLotesMovint.mock.calls[0][0]).toMatchObject({ codigo: 77, itens: [] });
	});

	test('alterar: aceita aguardando (R); recusa efetuada (409) e registro de outro tipo (409)', async () => {
		const dados = { codigo: 9, tipoMov: 'Q', destino: 2, historico: 'x', itens: [] };
		await expect(movinterno.gravar(dados, { transaction: transacao({ situacao: 'R' }).transaction })).resolves.toMatchObject({ codigo: 9 });
		await expect(movinterno.gravar(dados, { transaction: transacao({ situacao: 'E' }).transaction })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/aguardando entrada de saldo/) });
		await expect(movinterno.gravar(dados, { transaction: transacao({ tipo: 'T' }).transaction })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/não é uma requisição/) });
	});

	test('definirBaixa: grava o setor em ORIGEM e os lotes escolhidos nele, pela rotina', async () => {
		const { transaction, st } = transacao({ situacao: 'R' });
		await movinterno.definirBaixa(9, { transaction, setor: 4, itens: [{ produto: 60, quantidade: 3, lotes: [{ lote_serie_id: 4, quantidade: 3 }] }, { produto: 50, quantidade: 2 }] });
		expect(st.updates[0]).toMatchObject({ r: { setor: 4, codigo: 9 } });
		expect(st.updates[0].sql).toMatch(/SET ORIGEM = :setor/);
		const [dados] = estoque.reservarLotesMovint.mock.calls[0];
		expect(dados).toMatchObject({ codigo: 9, origem: 4 });
		expect(dados.itens).toEqual([{ produto: 60, quantidade: 3, lotes: [{ lote_serie_id: 4, quantidade: 3 }] }, { produto: 50, quantidade: 2, lotes: undefined }]);
		await expect(movinterno.definirBaixa(9, { transaction: transacao({ situacao: 'E' }).transaction, setor: 4 })).rejects.toMatchObject({ status: 409 });
		await expect(movinterno.definirBaixa(9, { transaction: transacao().transaction, setor: 0 })).rejects.toMatchObject({ status: 422 });
	});

	test('efetuar a partir de R: só a saída do setor da baixa, TIPO Q, com os lotes; cabeçalho E', async () => {
		const { transaction, st } = transacao({ situacao: 'R', lotes: [{ produto: 60, lote_serie: 4, quantidade: 3 }] });
		await movinterno.efetuar(9, { transaction, responsavel: 7 });
		const movs = estoque.movimentarVarios.mock.calls[0][0];
		expect(movs.map((m) => [m.tipo, m.entSai, m.setor, m.produto])).toEqual([['Q', 'S', 4, 50], ['Q', 'S', 4, 60]]);
		expect(movs[0]).toMatchObject({ unidade: 'CX', fatorQtde: 12, documento: { tipo: 'REQUISICAO', chave: 9, item: 1 } });
		expect(movs[1].lotes).toEqual([{ loteSerie: 4, quantidade: 3 }]);
		expect(st.updates.find((u) => /SITUACAO = 'E'/.test(u.sql)).r).toMatchObject({ responsavel: 7 });
	});

	test('efetuar sem setor da baixa ou sem os lotes: 422 com o texto da requisição', async () => {
		await expect(movinterno.efetuar(9, { transaction: transacao({ origem: 0 }).transaction })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/setor da baixa/) });
		await expect(movinterno.efetuar(9, { transaction: transacao().transaction })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/escolha os lotes no setor da baixa/) });
	});

	test('aguardar: A → R com a data; reabrir: R → A; fora disso 409', async () => {
		let t = transacao({ situacao: 'A' });
		await movinterno.aguardar(9, { transaction: t.transaction, marcar: true });
		expect(t.st.updates[0].r).toMatchObject({ para: 'R', codigo: 9 });
		expect(t.st.updates[0].r.data).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		t = transacao({ situacao: 'R' });
		await movinterno.aguardar(9, { transaction: t.transaction, marcar: false });
		expect(t.st.updates[0].r).toMatchObject({ para: 'A', data: '0000-00-00' });
		await expect(movinterno.aguardar(9, { transaction: transacao({ situacao: 'E' }).transaction, marcar: true })).rejects.toMatchObject({ status: 409 });
		await expect(movinterno.aguardar(9, { transaction: transacao({ situacao: 'A' }).transaction, marcar: false })).rejects.toMatchObject({ status: 409 });
		await expect(movinterno.aguardar(9, { transaction: transacao({ tipo: 'T' }).transaction })).rejects.toMatchObject({ status: 409 });
	});

	test('cancelar: em aberto e aguardando; a transferência continua só em aberto', async () => {
		const t = transacao({ situacao: 'R' });
		await movinterno.cancelar(9, { transaction: t.transaction, responsavel: 2 });
		expect(t.st.updates[0].sql).toMatch(/SITUACAO = 'C'/);
		await expect(movinterno.cancelar(9, { transaction: transacao({ situacao: 'R', tipo: 'T' }).transaction })).rejects.toMatchObject({ status: 409 });
	});

	test('copiar: nova em aberto sem setor da baixa e sem lotes', async () => {
		const { transaction, st } = transacao({ situacao: 'E', lotes: [{ produto: 60, lote_serie: 4, quantidade: 3 }] });
		const r = await movinterno.copiar(9, { transaction, historico: 'Cópia da requisição 9: Consumo da obra' });
		expect(r.codigo).toBe(77);
		const cab = st.inserts.find((i) => /INTO `teste_principal`\.movinterno/.test(i.sql));
		expect(cab.r).toMatchObject({ tipo: 'Q', origem: 0, destino: 2, historico: 'Cópia da requisição 9: Consumo da obra' });
		expect(estoque.reservarLotesMovint.mock.calls[0][0].itens).toEqual([]);
	});

	test('estornar: entrada no setor da baixa (o do movimento gravado), complemento da requisição', async () => {
		const originais = [{ codigo: 1, item: 1, ent_sai: 'S', produto: 50, setor: 4, quantidade: 24, fator: 12, fator_val: 12, unidade: 'CX', item_unid: 2, custo_medio: 0.5, ult_custo: 0.6 }];
		const { transaction, st } = transacao({ situacao: 'E', originais, maxItem: 1, itens: [{ id: 1, item: 1, produto: 50, quantidade: 2, unidade: 'CX', controla_lote: 'N', ativo: 'S' }] });
		await movinterno.estornar(9, { transaction, responsavel: 3, motivo: 'pedido duplicado' });
		const movs = estoque.movimentarVarios.mock.calls[0][0];
		expect(movs).toHaveLength(1);
		expect(movs[0]).toMatchObject({ tipo: 'Q', entSai: 'E', setor: 4, quantidade: 2, item: 2, complemento: 'ESTORNO DA REQUISIÇÃO 9: pedido duplicado' });
		expect(st.updates.find((u) => /SITUACAO = 'X'/.test(u.sql))).toBeTruthy();
	});
});

/* ------------------------------------------------------------------ controller */

function banco(regras) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ');
		for (const [re, fn] of regras) if (re.test(s)) return typeof fn === 'function' ? fn(opcoes.replacements || {}) : fn;
		return [];
	});
}

const PRODUTOS = [
	{ codigo: 50, descricao: 'Parafuso', ativo: 'S', controla_lote: 'N', marca: 1, grupo: 2, custo_medio: 1, indexado: 'N' },
	{ codigo: 60, descricao: 'Tinta', ativo: 'S', controla_lote: 'S', marca: 1, grupo: 2, custo_medio: 10, indexado: 'N' },
	{ codigo: 70, descricao: 'Produto inativo', ativo: 'N', controla_lote: 'N', marca: 1, grupo: 2, custo_medio: 1, indexado: 'N' },
];
const REGRAS_PRODUTOS = [
	[/FROM `teste_publico`\.cad_prod p WHERE p\.CODIGO IN/, (r) => PRODUTOS.filter((p) => r.lista.includes(p.codigo))],
	[/FROM `teste_publico`\.unid_prod WHERE PRODUTO IN/, (r) => UNIDADES.filter((u) => r.ids.includes(u.PRODUTO))],
	[/INDICE FROM/, [{ INDICE: 0 }]],
];

describe('controller: itens e lotes', () => {
	test('sem unidade vale a de fator 1; repetido, inativo e quantidade numa lista só', async () => {
		banco(REGRAS_PRODUTOS);
		const problemas = [];
		const linhas = await conferirItens({ userId: 1 }, { itens: [{ produto: 50, quantidade: 2 }, { produto: 50, quantidade: 1 }, { produto: 70, quantidade: 1 }, { produto: 60, quantidade: 0 }], casas: 2, problemas });
		expect(linhas[0]).toMatchObject({ unidade: 'UN', fator: 1, quantidadeBase: 2 });
		const t = problemas.join(' | ');
		expect(t).toMatch(/já está na linha 1/);
		expect(t).toMatch(/inativo/);
		expect(t).toMatch(/maior que zero/);
		expect(t).not.toMatch(/lote/); // sem lote ao gravar: escolhido ao efetuar
	});

	test('lotes ao efetuar: obrigatórios no produto que controla, soma igual à quantidade, proibidos no que não controla', () => {
		const linhas = () => [{ produto: 60, descricao: 'Tinta', controla_lote: 'S', quantidade: 3, unidade: 'UN' }, { produto: 50, descricao: 'Parafuso', controla_lote: 'N', quantidade: 2, unidade: 'UN' }];
		let problemas = [];
		conferirLotes(linhas(), [], problemas);
		expect(problemas.join(' ')).toMatch(/escolha os lotes da quantidade 3 UN no setor da baixa/);
		problemas = [];
		conferirLotes(linhas(), [{ produto: 60, lotes: [{ lote_serie_id: 4, quantidade: 2 }] }, { produto: 50, lotes: [{ lote_serie_id: 1, quantidade: 2 }] }], problemas);
		expect(problemas.join(' | ')).toMatch(/soma dos lotes \(2\) é diferente/);
		expect(problemas.join(' | ')).toMatch(/não controla lote\/série/);
		problemas = [];
		const ok = linhas();
		conferirLotes(ok, [{ produto: 60, lotes: [{ lote_serie_id: 4, quantidade: 1 }, { lote_serie_id: 5, quantidade: 2 }] }], problemas);
		expect(problemas).toEqual([]);
		expect(ok[0].lotes).toHaveLength(2);
	});
});

describe('controller: setor da baixa e saldo', () => {
	test('setor fora de setores_vendedor: 403 com o caminho; inativo: 422; supervisor vê todos', async () => {
		banco([
			[/FROM `teste_principal`\.setores WHERE CODIGO = :c/, (r) => [{ codigo: r.c, nome: r.c === 9 ? 'Velho' : 'Almoxarifado', filial: 1, ativo: r.c === 9 ? 'N' : 'S' }]],
			[/setores_vendedor sv WHERE sv\.VENDEDOR = :usuario/, [{ codigo: 3, nome: 'Loja', filial: 1 }]],
		]);
		await expect(conferirSetorBaixa({ userId: 5 }, 4, [])).rejects.toMatchObject({ status: 403, message: expect.stringMatching(/Colaboradores &gt; Busque o Vendedor &gt; Setores/) });
		const problemas = [];
		await conferirSetorBaixa({ userId: 5 }, 9, problemas);
		expect(problemas[0]).toMatch(/inativo/);
		await expect(conferirSetorBaixa({ userId: 5 }, 3, [])).resolves.toMatchObject({ codigo: 3 });
		// Supervisor: a consulta não filtra por setores_vendedor
		principal.query.mockClear();
		banco([[/FROM `teste_principal`\.setores WHERE CODIGO = :c/, [{ codigo: 4, nome: 'Almoxarifado', filial: 1, ativo: 'S' }]],
			[/FROM `teste_principal`\.setores s WHERE s\.CODIGO > 0/, (r) => [{ codigo: 4, nome: 'Almoxarifado', filial: 1 }]]]);
		await expect(conferirSetorBaixa({ userId: 1, supervisor: 'S' }, 4, [])).resolves.toMatchObject({ codigo: 4 });
		const sql = principal.query.mock.calls.map((c) => c[0]).find((s) => /s\.CODIGO > 0/.test(s));
		expect(sql).not.toMatch(/setores_vendedor/);
	});

	const itens = [{ produto: 50, descricao: 'Parafuso', quantidadeBase: 10, unidadeBase: 'UN' }];
	const posicao = (real, reservado = 0) => estoqueReal.calcularPosicao.mockImplementation(async () => new Map([[50, { estoque_atual: real, estoque_real: real, componentes: { orcamento: reservado } }]]));

	test('acima do estoque real: 403 sem a 053.07; com ela, 409 de confirmação e passa confirmado', async () => {
		posicao(4);
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.07');
		await expect(regraDoSaldo({ userId: 1 }, { setor: 4, itens, confirmado: false })).rejects.toMatchObject({ status: 403, extra: { permissao: '053.07' }, message: expect.stringMatching(/setor da baixa/) });
		helper.verificarPermissao.mockImplementation(async () => true);
		await expect(regraDoSaldo({ userId: 1 }, { setor: 4, itens, confirmado: false })).rejects.toMatchObject({ status: 409, extra: { confirmar: 'saldo' } });
		await expect(regraDoSaldo({ userId: 1 }, { setor: 4, itens, confirmado: true })).resolves.toMatchObject({ liberado: true });
	});

	test('abaixo do reservado em orçamentos: confirmação, mesmo sem a 053.07; com saldo, sem aviso', async () => {
		posicao(15, 8);
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.07');
		await expect(regraDoSaldo({ userId: 1 }, { setor: 4, itens, confirmado: false })).rejects.toMatchObject({ status: 409, extra: { avisos: [expect.stringMatching(/8 reservados/)] } });
		posicao(50);
		await expect(regraDoSaldo({ userId: 1 }, { setor: 4, itens, confirmado: false })).resolves.toMatchObject({ avisos: [] });
	});
});

describe('controller: permissões, gravação, aplicativo e filiais', () => {
	test('efetuar exige só a 053.06 (sem a 053.11 das transferências)', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.06');
		const res = resposta();
		await controller.efetuar({ userId: 1, params: { codigo: 9 }, body: { setor_baixa: 4 } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('053.06');
		// Sem a 053.11 passa da permissão (cai no 404 porque a requisição não existe no banco falso)
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.11');
		banco([]);
		const res2 = resposta();
		await controller.efetuar({ userId: 1, params: { codigo: 9 }, body: { setor_baixa: 4 } }, res2);
		expect(res2.statusCode).toBe(404);
	});

	test('aguardar, reabrir, cancelar e estornar exigem 053.05; copiar 053.02; alterar 053.03', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => !['053.05', '053.02', '053.03'].includes(c));
		for (const [fn, codigo] of [['aguardar', '053.05'], ['reabrir', '053.05'], ['cancelar', '053.05'], ['estornar', '053.05'], ['copiar', '053.02'], ['alterar', '053.03'], ['criar', '053.02']]) {
			const res = resposta();
			await controller[fn]({ userId: 1, params: { codigo: 9 }, body: { motivo: 'x' }, headers: {} }, res);
			expect(res.statusCode).toBe(403);
			expect(res.corpo.permissao).toBe(codigo);
		}
	});

	test('minhas e consultas de apoio do aplicativo: 053.01 ou 053.02; sem nenhuma, 403', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c === '053.02');
		banco([[/COUNT\(\*\) total/, [{ total: 0 }]]]);
		let res = resposta();
		await controller.minhas({ userId: 8, query: {} }, res);
		expect(res.statusCode).toBe(200);
		const sql = principal.query.mock.calls.map((c) => c[0]).find((s) => /REQUERENTE = :usuario_logado/.test(s));
		expect(sql).toMatch(/log_alteracao la WHERE la\.TABELA = 'movinterno'/);
		helper.verificarPermissao.mockImplementation(async () => false);
		res = resposta();
		await controller.minhas({ userId: 8, query: {} }, res);
		expect(res.statusCode).toBe(403);
		res = resposta();
		await controller.setores({ userId: 8, query: {} }, res);
		expect(res.statusCode).toBe(403);
	});

	test('criar pelo aplicativo: requerente trocado, setor requisitante inativo e requerente inexistente na lista; origem APP', async () => {
		banco([
			...REGRAS_PRODUTOS,
			[/FROM `teste_publico`\.cad_vend WHERE CODIGO = :c/, (r) => (r.c === 3 ? [{ CODIGO: 3, NOME: 'Bruno', ATIVO: 'S' }] : [])],
			[/FROM `teste_principal`\.setores WHERE CODIGO = :c/, [{ codigo: 2, nome: 'Obra', filial: 1, ativo: 'N' }]],
			[/DECIMAL_PROD_QTDE/, [{ d: 2 }]],
		]);
		const req = { userId: 1, headers: {}, body: { origem: 'APP', requerente: 99, setor_requisitante: 2, historico: 'Consumo', itens: [{ produto: 50, quantidade: 1 }] } };
		const res = resposta();
		await controller.criar(req, res);
		expect(req.origemAuditoria).toBe('APP');
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/requerente 99 não é um colaborador/);
		expect(res.corpo.message).toMatch(/setor requisitante 2 - Obra está inativo/);
	});

	test('criar: grava em aberto pelo serviço e registra a auditoria como Requisição', async () => {
		banco([
			...REGRAS_PRODUTOS,
			[/FROM `teste_publico`\.cad_vend WHERE CODIGO = :c/, [{ CODIGO: 3, NOME: 'Bruno', ATIVO: 'S' }]],
			[/FROM `teste_principal`\.setores WHERE CODIGO = :c/, [{ codigo: 2, nome: 'Obra', filial: 1, ativo: 'S' }]],
			[/DECIMAL_PROD_QTDE/, [{ d: 2 }]],
		]);
		const t = transacao();
		principal.transaction.mockImplementation(async (fn) => fn(t.transaction));
		const res = resposta();
		await controller.criar({ userId: 1, headers: {}, body: { requerente: 3, destino: 2, historico: 'Consumo', itens: [{ produto: 50, quantidade: 1 }] } }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toMatchObject({ codigo: 77, situacao: 'A' });
		expect(t.st.inserts.find((i) => /INTO `teste_principal`\.movinterno/.test(i.sql)).r).toMatchObject({ tipo: 'Q', requerente: 3, destino: 2, origem: 0 });
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'movinterno', entidade: 'Requisição', acao: 'I', registroId: 77 });
	});

	test('visibilidade: setor requisitante e, depois de efetuada, o setor da baixa de empresas liberadas; fora delas 404', async () => {
		filiais.condicao.mockImplementation(async (req, coluna) => ` AND ${coluna} IN (2)`);
		expect(await condicaoVisivel({ userId: 1 })).toBe(' AND sd.FILIAL IN (2) AND (IFNULL(r.ORIGEM, 0) = 0 OR so.FILIAL IN (2))');
		banco([]);
		const res = resposta();
		await controller.detalhe({ userId: 1, params: { codigo: 9 } }, res);
		expect(res.statusCode).toBe(404);
	});

	test('estornar só efetuada (409) e com motivo (422)', async () => {
		const cab = (situacao) => [[/WHERE r\.CODIGO = :codigo AND r\.TIPO_MOV = 'Q'/, [{ codigo: 9, situacao, origem: 4, destino: 2, historico: 'x' }]]];
		principal.transaction.mockImplementation(async (fn) => fn({ sequelize: { query: async () => [] } }));
		banco(cab('R'));
		let res = resposta();
		await controller.estornar({ userId: 1, params: { codigo: 9 }, body: { motivo: 'x' } }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/a em aberto é cancelada/);
		banco(cab('E'));
		res = resposta();
		await controller.estornar({ userId: 1, params: { codigo: 9 }, body: { motivo: ' ' } }, res);
		expect(res.statusCode).toBe(422);
	});
});
