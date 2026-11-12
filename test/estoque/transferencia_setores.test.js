/*
 * Transferências entre setores (Compras e Estoque > Transferências entre setores), sem banco:
 *   - serviço comum services/estoque/movinterno.js: efetuar (saída na origem e entrada no destino pela rotina única,
 *     TIPO T, CHAVE = código, ITEM sequencial, fator da unidade, lotes, custo × índice, cabeçalho E), situação, lotes
 *     obrigatórios, requisição Q só com a saída, estorno (lançamentos inversos depois dos originais, X), cancelar e copiar;
 *   - controller: permissões 053.06/053.11 no efetuar, 053.05 no estornar, regra do saldo (053.07: bloqueio sem ela,
 *     confirmação com ela e com reservado em orçamentos), OP obrigatória sem a 053.12, produto inativo/repetido,
 *     unidade, casas, lotes, OP (empenho e disponível) e filiais (404 fora das empresas liberadas).
 * Rodar: npx jest test/estoque/transferencia_setores
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/movimento', () => ({ movimentarVarios: jest.fn(), reservarLotesMovint: jest.fn(async () => ({ lotes: [], avisos: [] })) }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null) }));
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
const { estoqueReal } = require('../../controllers/compra/movimentacao_estoque');
const movinterno = require('../../services/estoque/movinterno');
const { ErroEstoque } = require('../../services/estoque/erro');
const controller = require('../../controllers/compra/transferencia_setores');

const { conferirItens, regraDoSaldo, ErroTransf } = controller._teste;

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

function transacao({ situacao = 'A', tipo = 'T', itens, lotes = [], originais = [], maxItem = 0, lotesMvto = [] } = {}) {
	const st = { updates: [], inserts: [] };
	const itensPadrao = itens || [
		{ id: 1, item: 1, produto: 50, quantidade: 2, custo: 0, unidade: 'CX', ordem_producao: 0, descricao: 'Parafuso', controla_lote: 'N', ativo: 'S', marca: 1, grupo: 2, custo_medio: 0.5, ult_custo: 0.6, indexado: 'S' },
		{ id: 2, item: 2, produto: 60, quantidade: 3, custo: 0, unidade: 'UN', ordem_producao: 0, descricao: 'Tinta', controla_lote: 'S', ativo: 'S', marca: 1, grupo: 2, custo_medio: 10, ult_custo: 11, indexado: 'N' },
	];
	const query = jest.fn(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ');
		const r = opcoes.replacements || {};
		if (/FROM `teste_principal`\.movinterno WHERE CODIGO = :codigo/.test(s) && /DATA_MOV/.test(s)) {
			return [{ codigo: 7, data_mov: '2026-11-10', requerente: 1, data_efetuacao: null, responsavel: 0, centro_custo: 0, origem: 1, destino: 2, historico: 'Reposição', situacao, tipo_mov: tipo, pedido: 0, producao: 0 }];
		}
		if (/FROM `teste_principal`\.prod_movint pm LEFT JOIN/.test(s)) return itensPadrao;
		if (/FROM `teste_principal`\.lotes_series_movint l/.test(s)) return lotes;
		if (/FROM `teste_publico`\.unid_prod WHERE PRODUTO IN/.test(s)) return UNIDADES.filter((u) => r.ids.includes(u.PRODUTO));
		if (/^UPDATE/.test(s.trim())) { st.updates.push({ sql: s, r }); return [{}]; }
		if (/FROM `teste_principal`\.mvto_produtos WHERE CHAVE_MVTO = :codigo AND TIPO = :tipo AND CANCELADA/.test(s)) return originais;
		if (/IFNULL\(MAX\(ITEM\), 0\) n FROM `teste_principal`\.mvto_produtos/.test(s)) return [{ n: maxItem }];
		if (/FROM `teste_principal`\.mvto_lotes_series/.test(s)) return lotesMvto.filter((l) => l.item === r.item && l.setor === r.setor);
		if (/SELECT CODIGO, SITUACAO, TIPO_MOV FROM/.test(s)) return [{ CODIGO: 7, SITUACAO: situacao, TIPO_MOV: tipo }];
		if (/^INSERT/.test(s.trim())) { st.inserts.push({ sql: s, r }); return [99]; }
		if (/^DELETE/.test(s.trim())) return [{}];
		throw new Error(`consulta inesperada: ${s.slice(0, 140)}`);
	});
	return { transaction: { sequelize: { query } }, st };
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	estoque.movimentarVarios.mockImplementation(async (lista) => lista.map((m, i) => ({ codigo: 500 + i, saldoAntes: 10, saldoDepois: 8, avisos: [] })));
});

describe('serviço: efetuar', () => {
	test('saída na origem e entrada no destino de cada item, TIPO T, fator da unidade, lotes, custo × índice; cabeçalho E', async () => {
		const { transaction, st } = transacao({ lotes: [{ produto: 60, lote_serie: 4, quantidade: 3, lote: 'L1', serie: '' }] });
		const r = await movinterno.efetuar(7, { transaction, responsavel: 12, indice: 5, liberarNegativo: ['053.07'] });
		const [movs, opcoes] = estoque.movimentarVarios.mock.calls[0];
		expect(opcoes).toMatchObject({ transaction, liberarNegativo: ['053.07'] });
		expect(movs.map((m) => [m.item, m.entSai, m.produto, m.setor])).toEqual([[1, 'S', 50, 1], [1, 'E', 50, 2], [2, 'S', 60, 1], [2, 'E', 60, 2]]);
		expect(movs[0]).toMatchObject({ tipo: 'T', chave: 7, quantidade: 2, unidade: 'CX', fatorQtde: 12, fatorVal: 12, itemUnid: 2, custoMedio: 2.5, documento: { tipo: 'TRANSFERENCIA', chave: 7, item: 1 } });
		expect(movs[0].lotes).toBeUndefined();
		expect(movs[2].lotes).toEqual([{ loteSerie: 4, quantidade: 3 }]);
		expect(movs[3].lotes).toEqual([{ loteSerie: 4, quantidade: 3 }]);
		expect(movs[2].custoMedio).toBe(10); // não indexado: sem o índice
		const custo = st.updates.filter((u) => /prod_movint SET CUSTO/.test(u.sql)).map((u) => u.r);
		expect(custo).toEqual([{ id: 1, custo: 2.5 }, { id: 2, custo: 10 }]);
		const cab = st.updates.find((u) => /SITUACAO = 'E'/.test(u.sql));
		expect(cab.r).toMatchObject({ responsavel: 12, codigo: 7 });
		expect(r.movimentos).toHaveLength(4);
	});

	test('só em aberto (409); produto que controla lote sem os lotes escolhidos (422, nada gravado)', async () => {
		await expect(movinterno.efetuar(7, { transaction: transacao({ situacao: 'E' }).transaction })).rejects.toMatchObject({ status: 409 });
		await expect(movinterno.efetuar(7, { transaction: transacao({ lotes: [] }).transaction })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/lotes escolhidos/) });
		expect(estoque.movimentarVarios).not.toHaveBeenCalled();
	});

	test('saldo insuficiente recusado pela rotina: o erro sobe e o cabeçalho não muda', async () => {
		estoque.movimentarVarios.mockRejectedValueOnce(new ErroEstoque(422, 'Estoque insuficiente'));
		const { transaction, st } = transacao({ lotes: [{ produto: 60, lote_serie: 4, quantidade: 3 }] });
		await expect(movinterno.efetuar(7, { transaction })).rejects.toThrow('Estoque insuficiente');
		expect(st.updates).toHaveLength(0);
	});

	test('requisição (Q): só a saída na origem, TIPO Q', async () => {
		const { transaction } = transacao({ tipo: 'Q', itens: [{ id: 1, item: 1, produto: 50, quantidade: 1, unidade: 'UN', controla_lote: 'N', ativo: 'S', custo_medio: 1 }] });
		await movinterno.efetuar(7, { transaction });
		const movs = estoque.movimentarVarios.mock.calls[0][0];
		expect(movs.map((m) => [m.tipo, m.entSai, m.setor])).toEqual([['Q', 'S', 1]]);
	});

	test('unidade que não é do produto: 422 com o produto', async () => {
		const { transaction } = transacao({ itens: [{ id: 1, item: 1, produto: 50, quantidade: 1, unidade: 'PC', controla_lote: 'N', ativo: 'S' }] });
		await expect(movinterno.efetuar(7, { transaction })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/unidade PC/) });
	});
});

describe('serviço: estornar, cancelar e copiar', () => {
	const originais = [
		{ codigo: 1, item: 1, ent_sai: 'S', produto: 50, setor: 1, quantidade: 24, fator: 12, fator_val: 12, unidade: 'CX', item_unid: 2, custo_medio: 2.5, ult_custo: 3 },
		{ codigo: 2, item: 1, ent_sai: 'E', produto: 50, setor: 2, quantidade: 24, fator: 12, fator_val: 12, unidade: 'CX', item_unid: 2, custo_medio: 2.5, ult_custo: 3 },
		{ codigo: 3, item: 2, ent_sai: 'S', produto: 60, setor: 1, quantidade: 3, fator: 1, fator_val: 1, unidade: 'UN', item_unid: 1, custo_medio: 10, ult_custo: 11 },
		{ codigo: 4, item: 2, ent_sai: 'E', produto: 60, setor: 2, quantidade: 3, fator: 1, fator_val: 1, unidade: 'UN', item_unid: 1, custo_medio: 10, ult_custo: 11 },
	];
	test('lançamentos inversos com a mesma unidade/fator e os lotes de cada ponta, ITEM depois dos originais, X com o motivo', async () => {
		const lotesMvto = [{ item: 2, setor: 1, lote_serie: 4, quantidade: 3 }, { item: 2, setor: 2, lote_serie: 4, quantidade: 3 }];
		const { transaction, st } = transacao({ situacao: 'E', originais, maxItem: 2, lotesMvto, lotes: [{ produto: 60, lote_serie: 4, quantidade: 3 }] });
		await movinterno.estornar(7, { transaction, responsavel: 3, motivo: 'setor errado', liberarNegativo: ['053.07'] });
		const movs = estoque.movimentarVarios.mock.calls[0][0];
		expect(movs.map((m) => [m.item, m.entSai, m.setor, m.quantidade])).toEqual([[3, 'E', 1, 2], [3, 'S', 2, 2], [4, 'E', 1, 3], [4, 'S', 2, 3]]);
		expect(movs[0]).toMatchObject({ tipo: 'T', chave: 7, unidade: 'CX', fatorQtde: 12, complemento: 'ESTORNO DA TRANSFERÊNCIA 7: setor errado' });
		expect(movs[2].lotes).toEqual([{ loteSerie: 4, quantidade: 3 }]);
		const cab = st.updates.find((u) => /SITUACAO = 'X'/.test(u.sql));
		expect(cab.r.historico).toMatch(/^Reposição\nEstornada em \d{2}\/\d{2}\/\d{4}: setor errado$/);
		expect(cab.r.responsavel).toBe(3);
	});

	test('só efetuada (409); sem movimentos para estornar (422)', async () => {
		await expect(movinterno.estornar(7, { transaction: transacao({ situacao: 'A' }).transaction, motivo: 'x' })).rejects.toMatchObject({ status: 409 });
		await expect(movinterno.estornar(7, { transaction: transacao({ situacao: 'E', originais: [] }).transaction, motivo: 'x' })).rejects.toMatchObject({ status: 422 });
	});

	test('cancelar: só em aberto, situação C sem movimentar o estoque', async () => {
		const { transaction, st } = transacao();
		await movinterno.cancelar(7, { transaction, responsavel: 4 });
		expect(st.updates[0].sql).toMatch(/SITUACAO = 'C'/);
		expect(estoque.movimentarVarios).not.toHaveBeenCalled();
		await expect(movinterno.cancelar(7, { transaction: transacao({ situacao: 'E' }).transaction })).rejects.toMatchObject({ status: 409 });
	});

	test('copiar: nova em aberto com os itens (inclusive a OP) e os lotes; lote sem saldo → cópia sem lotes, com aviso', async () => {
		const sp = { commit: jest.fn(), rollback: jest.fn() };
		const { transaction, st } = transacao({ situacao: 'E', itens: [{ id: 1, item: 1, produto: 60, quantidade: 3, unidade: 'UN', ordem_producao: 1001, controla_lote: 'S', ativo: 'S', custo: 10 }], lotes: [{ produto: 60, lote_serie: 4, quantidade: 3 }] });
		transaction.sequelize.transaction = jest.fn(async () => Object.assign(sp, { sequelize: transaction.sequelize }));
		estoque.reservarLotesMovint.mockRejectedValueOnce(new ErroEstoque(422, 'o lote 4 tem saldo 0'));
		const r = await movinterno.copiar(7, { transaction, historico: 'Cópia da transferência 7: Reposição' });
		expect(sp.rollback).toHaveBeenCalled();
		expect(r.avisos[0]).toMatch(/lotes\/séries não foram copiados/);
		const cab = st.inserts.filter((i) => /INTO `teste_principal`\.movinterno/.test(i.sql)).pop();
		expect(cab.r).toMatchObject({ origem: 1, destino: 2, historico: 'Cópia da transferência 7: Reposição', tipo: 'T' });
		const item = st.inserts.filter((i) => /INTO `teste_principal`\.prod_movint/.test(i.sql)).pop();
		expect(item.r).toMatchObject({ produto: 60, quantidade: 3, unidade: 'UN', op: 1001 });
		const ultima = estoque.reservarLotesMovint.mock.calls.pop()[0];
		expect(ultima.itens).toEqual([]); // sem lotes: o item é escolhido de novo ao alterar
	});
});

/* ------------------------------------------------------------------ controller */

/** Respostas do principal.query do controller por trecho do SQL. */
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

function bancoProdutos(extra = []) {
	banco([
		...extra,
		[/FROM `teste_publico`\.cad_prod p WHERE p\.CODIGO IN/, (r) => PRODUTOS.filter((p) => r.lista.includes(p.codigo))],
		[/FROM `teste_publico`\.unid_prod WHERE PRODUTO IN/, (r) => UNIDADES.filter((u) => r.ids.includes(u.PRODUTO))],
		[/INDICE FROM/, [{ INDICE: 0 }]],
	]);
}

describe('controller: itens', () => {
	test('repetido, inativo, quantidade, unidade, casas, fracionável e lotes numa lista só', async () => {
		bancoProdutos();
		const problemas = [];
		await conferirItens({ userId: 1 }, {
			itens: [
				{ produto: 50, quantidade: 1.5, unidade: 'UN' }, // UN não fracionável
				{ produto: 50, quantidade: 1 },
				{ produto: 70, quantidade: 1 },
				{ produto: 60, quantidade: 2, unidade: 'UN' }, // controla lote, sem lotes
				{ produto: 60, quantidade: 0 },
				{ produto: 99, quantidade: 1 },
				{ produto: 50, quantidade: 1.123, unidade: 'CX' },
			],
			casas: 2, producao: 0, codigo: 0, problemas,
		});
		const t = problemas.join(' | ');
		expect(t).toMatch(/número inteiro/);
		expect(t).toMatch(/já está na linha 1/);
		expect(t).toMatch(/inativo/);
		expect(t).toMatch(/controla lote\/série/);
		expect(t).toMatch(/Produto 6: escolha um produto existente/);
	});

	test('sem unidade informada vale a de fator 1; o custo do item é o custo atual', async () => {
		bancoProdutos();
		const problemas = [];
		const linhas = await conferirItens({ userId: 1 }, { itens: [{ produto: 50, quantidade: 2 }], casas: 7, producao: 0, codigo: 0, problemas });
		expect(problemas).toEqual([]);
		expect(linhas[0]).toMatchObject({ unidade: 'UN', fator: 1, quantidadeBase: 2, custo: 1 });
	});

	test('OP: produto fora do empenho e quantidade acima do disponível (empenho − transferências da OP)', async () => {
		bancoProdutos([
			[/FROM `teste_producao`\.producoes p LEFT JOIN/, [{ codigo: 1001, cod_producao: '0001001', produto: 145 }]],
			[/FROM `teste_producao`\.ajuste_empenho a/, [{ produto: 50, empenho: 30, ordem: 1 }]],
			[/SUM\(pm\.QUANTIDADE \* IFNULL/, [{ produto: 50, q: 12 }]],
		]);
		const problemas = [];
		await conferirItens({ userId: 1 }, { itens: [{ produto: 50, quantidade: 2, unidade: 'CX' }, { produto: 60, quantidade: 1, lotes: [{ lote_serie_id: 1, quantidade: 1 }] }], casas: 7, producao: 1001, codigo: 0, problemas });
		const t = problemas.join(' | ');
		expect(t).toMatch(/24 UN\) é maior que a disponível na ordem de produção 0001001 \(18/);
		expect(t).toMatch(/60 - Tinta não está no empenho/);
	});
});

describe('controller: regra do saldo (053.07)', () => {
	const itens = [{ produto: 50, descricao: 'Parafuso', quantidadeBase: 10, unidadeBase: 'UN' }];
	const posicao = (real, reservado = 0) => estoqueReal.calcularPosicao.mockImplementation(async () => new Map([[50, { estoque_atual: real, estoque_real: real, componentes: { orcamento: reservado } }]]));

	test('acima do estoque real sem a 053.07: 403 com o caminho', async () => {
		posicao(4);
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.07');
		await expect(regraDoSaldo({ userId: 1 }, { origem: 1, itens, codigo: 0, confirmado: false, acao: 'efetuar' })).rejects.toMatchObject({ status: 403, extra: { permissao: '053.07' } });
	});

	test('com a 053.07: pede confirmação (409) e passa com confirmar_saldo', async () => {
		posicao(4);
		await expect(regraDoSaldo({ userId: 1 }, { origem: 1, itens, codigo: 0, confirmado: false, acao: 'efetuar' })).rejects.toMatchObject({ status: 409, extra: { confirmar: 'saldo' } });
		const r = await regraDoSaldo({ userId: 1 }, { origem: 1, itens, codigo: 0, confirmado: true, acao: 'efetuar' });
		expect(r.liberado).toBe(true);
	});

	test('saldo depois abaixo do reservado em orçamentos: confirmação (não bloqueia, mesmo sem a 053.07)', async () => {
		posicao(15, 8);
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.07');
		await expect(regraDoSaldo({ userId: 1 }, { origem: 1, itens, codigo: 0, confirmado: false, acao: 'gravar' })).rejects.toMatchObject({ status: 409, extra: { avisos: [expect.stringMatching(/8 reservados/)] } });
		await expect(regraDoSaldo({ userId: 1 }, { origem: 1, itens, codigo: 0, confirmado: true, acao: 'gravar' })).resolves.toMatchObject({ liberado: false });
	});

	test('com saldo suficiente: segue sem aviso', async () => {
		posicao(50, 8);
		await expect(regraDoSaldo({ userId: 1 }, { origem: 1, itens, codigo: 0, confirmado: false, acao: 'gravar' })).resolves.toMatchObject({ avisos: [] });
	});
});

describe('controller: permissões, OP obrigatória e filiais', () => {
	test('efetuar exige 053.06 e 053.11 (o responsável é quem efetua)', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.11');
		const res = resposta();
		await controller.efetuar({ userId: 1, params: { codigo: 7 }, body: {} }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/053\.11 - Efetuar transferência sendo o Responsável/);
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.06');
		const res2 = resposta();
		await controller.efetuar({ userId: 1, params: { codigo: 7 }, body: {} }, res2);
		expect(res2.statusCode).toBe(403);
		expect(res2.corpo.permissao).toBe('053.06');
	});

	test('estornar e cancelar exigem 053.05; copiar exige 053.02', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => !['053.05', '053.02'].includes(c));
		for (const [fn, codigo] of [['estornar', '053.05'], ['cancelar', '053.05'], ['copiar', '053.02']]) {
			const res = resposta();
			await controller[fn]({ userId: 1, params: { codigo: 7 }, body: { motivo: 'x' } }, res);
			expect(res.statusCode).toBe(403);
			expect(res.corpo.permissao).toBe(codigo);
		}
	});

	test('transferência de setor de empresa não liberada: 404', async () => {
		filiais.condicao.mockImplementation(async (req, coluna) => ` AND ${coluna} IN (2)`);
		banco([[/so\.FILIAL IN \(2\)/, []]]);
		const res = resposta();
		await controller.detalhe({ userId: 1, params: { codigo: 7 } }, res);
		expect(res.statusCode).toBe(404);
		filiais.condicao.mockImplementation(async () => '');
	});

	test('estornar só efetuada (409) e com motivo (422)', async () => {
		const cab = (situacao) => [[/WHERE r\.TIPO_MOV = 'T' AND r\.CODIGO = :codigo/, [{ codigo: 7, situacao, origem: 1, destino: 2, historico: 'x' }]]];
		principal.transaction.mockImplementation(async (fn) => fn({ sequelize: { query: async () => [] } }));
		banco(cab('A'));
		let res = resposta();
		await controller.estornar({ userId: 1, params: { codigo: 7 }, body: { motivo: 'x' } }, res);
		expect(res.statusCode).toBe(409);
		banco(cab('E'));
		res = resposta();
		await controller.estornar({ userId: 1, params: { codigo: 7 }, body: { motivo: '  ' } }, res);
		expect(res.statusCode).toBe(422);
	});

	test('gravar sem a 053.12: a OP é obrigatória (quem tem a 053.12 está dispensado)', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '053.12');
		bancoProdutos([
			[/FROM `teste_publico`\.cad_vend WHERE CODIGO/, [{ CODIGO: 1 }]],
			[/FROM `teste_principal`\.setores s WHERE 1 = 1/, [{ codigo: 1, nome: 'Loja', filial: 1, ativo: 'S' }, { codigo: 2, nome: 'Depósito', filial: 1, ativo: 'N' }]],
			[/FROM `teste_principal`\.setores WHERE CODIGO IN/, [{ codigo: 1, nome: 'Loja', filial: 1, ativo: 'S' }, { codigo: 2, nome: 'Depósito', filial: 1, ativo: 'N' }]],
		]);
		const res = resposta();
		await controller.criar({ userId: 1, body: { origem: 1, destino: 2, historico: 'x', itens: [{ produto: 50, quantidade: 1 }] } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/ordem de produção: ela é obrigatória/);
		expect(res.corpo.message).toMatch(/destino 2 - Depósito está inativo/);
	});
});

test('ErroTransf carrega o status e os extras', () => {
	const e = new ErroTransf(409, 'x', { confirmar: 'saldo' });
	expect(e).toMatchObject({ status: 409, extra: { confirmar: 'saldo' } });
});
