/*
 * Lotes/séries da separação do pedido de venda (lotes_series_orca), pela rotina única
 * (services/estoque/movimento.js::reservarLotesOrca → lotes.js::reservarOrca), sem banco:
 *   - item de produto que controla lote informa os lotes da quantidade separada (soma = quantidade);
 *   - disponível = saldo do lote no setor do pedido menos o separado em outros pedidos em aberto do setor (desktop:
 *     uEstoqueReal.funLoteSerieVenda); acima disso é 422 com o motivo;
 *   - regrava a separação do pedido como o desktop (faturadas ficam com 0, as demais saem) e não mexe em saldo;
 *   - lote de outro produto, lote em produto sem controle e item sem lotes são recusados (todos juntos).
 * Rodar: npx jest test/estoque/lotes_orca
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/integracoes', () => ({ avisar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => false), verificarDecodificarPk: (v) => v }));

const estoque = require('../../services/estoque/movimento');

function banco({ controla = { 50: 'S', 60: 'N' }, tipo = 'L', reservas = [], ordens = [] } = {}) {
	const st = {
		lotes: [
			{ CODIGO: 1, PRODUTO: 50, LOTE: 'A1', SERIE: '', DATA_VALID: '2020-01-31', ATIVO: 'S' },
			{ CODIGO: 2, PRODUTO: 50, LOTE: 'B2', SERIE: '', DATA_VALID: '2099-12-31', ATIVO: 'S' },
			{ CODIGO: 3, PRODUTO: 77, LOTE: 'X', SERIE: '', DATA_VALID: null, ATIVO: 'S' },
		],
		saldo: new Map([['4:1', 5], ['4:2', 3]]),
		ordens, // [{ lote_serie, reservado, outras, ordens }] das ordens de produção abertas
		reservas, // [{ lote_serie, reservado }] dos outros pedidos
		orca: [], sqls: [], seq: 100,
	};
	const query = jest.fn(async (sql, opcoes = {}) => {
		const r = opcoes.replacements || {};
		const s = sql.replace(/\s+/g, ' ').trim();
		st.sqls.push(s);
		if (/CONTR_LOTE_SERIE, TRIM\(DESCRICAO\) DESCRICAO FROM teste_publico\.cad_prod/.test(s)) return [{ CODIGO: r.produto, CONTR_LOTE_SERIE: controla[r.produto] || 'N', DESCRICAO: 'TINTA' }];
		if (/FROM teste_principal\.parametros/.test(s)) return [{ CONTR_LOTE_SERIE: tipo, EXIGIR_PRAZO_VALIDADE_LOTE_MONT: 'N' }];
		if (/FROM teste_publico\.lotes_series WHERE CODIGO = :id/.test(s)) return st.lotes.filter((l) => l.CODIGO === r.id);
		if (/FROM teste_publico\.lotes_series WHERE PRODUTO = :produto AND LOTE = :lote/.test(s)) {
			return st.lotes.filter((l) => l.PRODUTO === r.produto && l.LOTE.toLowerCase() === r.lote.toLowerCase() && l.SERIE.toLowerCase() === r.serie.toLowerCase());
		}
		if (/SELECT LOTE_SERIE, ESTOQUE FROM teste_principal\.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE IN/.test(s)) {
			return r.ids.filter((id) => st.saldo.has(`${r.setor}:${id}`)).map((id) => ({ LOTE_SERIE: id, ESTOQUE: st.saldo.get(`${r.setor}:${id}`) }));
		}
		if (/FROM teste_principal\.lotes_series_orca LSO JOIN teste_principal\.cad_orca CO/.test(s)) {
			expect(s).toMatch(/CO\.SITUACAO IN \('AI', 'AP', 'FP'\) AND CO\.SETOR = :setor AND LSO\.ORCAMENTO <> :orcamento/);
			return st.reservas.filter((x) => r.ids.includes(x.lote_serie));
		}
		if (/JOIN teste_producao\.producoes OP/.test(s)) {
			expect(s).toMatch(/OP\.SITUACAO = 'A'/);
			expect(s).toMatch(/teste_producao\.ajuste_empenho AE .* AE\.SETOR = :setor/);
			return st.ordens.filter((x) => r.ids.includes(x.lote_serie));
		}
		if (/^DELETE FROM teste_principal\.lotes_series_orca WHERE LIG_ID_PRODUCAO = :producao/.test(s)) {
			st.orca = st.orca.filter((o) => o.producao !== r.producao);
			return [{ affectedRows: 1 }];
		}
		if (/^INSERT INTO teste_principal\.lotes_series_orca .*LIG_ID_PRODUCAO\)/.test(s)) {
			st.orca.push({ producao: r.producao, sequencia: r.item, lote: r.lote, separada: r.quantidade });
			return [];
		}
		if (/^UPDATE teste_principal\.lotes_series_orca SET QTDE_SEPARADA = 0 WHERE ORCAMENTO = :orcamento/.test(s)) {
			st.orca.filter((o) => o.orcamento === r.orcamento && o.mov > 0).forEach((o) => { o.separada = 0; });
			return [{}];
		}
		if (/^DELETE FROM teste_principal\.lotes_series_orca WHERE ORCAMENTO = :orcamento/.test(s)) {
			st.orca = st.orca.filter((o) => !(o.orcamento === r.orcamento && o.mov <= 0));
			return [{}];
		}
		if (/^SELECT CODIGO FROM teste_principal\.lotes_series_orca WHERE ORCAMENTO = :orcamento AND SEQUENCIA/.test(s)) {
			return st.orca.filter((o) => o.orcamento === r.orcamento && o.sequencia === r.sequencia && o.lote === r.lote).map((o) => ({ CODIGO: o.codigo }));
		}
		if (/^UPDATE teste_principal\.lotes_series_orca SET QTDE_SEPARADA = :quantidade WHERE CODIGO = :codigo/.test(s)) {
			st.orca.find((o) => o.codigo === r.codigo).separada = r.quantidade;
			return [{}];
		}
		if (/^INSERT INTO teste_principal\.lotes_series_orca/.test(s)) {
			st.orca.push({ codigo: ++st.seq, orcamento: r.orcamento, sequencia: r.sequencia, lote: r.lote, separada: r.quantidade, mov: 0 });
			return [];
		}
		throw new Error(`consulta inesperada: ${s.slice(0, 160)}`);
	});
	return { opcoes: { transaction: { sequelize: { query } } }, st };
}

const reservar = (b, itens, setor = 4, orcamento = 900) => estoque.reservarLotesOrca({ orcamento, setor, itens }, b.opcoes);

test('grava a separação em lotes_series_orca sem mexer em saldo; lote vencido só avisa', async () => {
	const b = banco();
	const r = await reservar(b, [
		{ sequencia: 1, produto: 50, quantidade: 6, lotes: [{ lote_serie_id: 1, quantidade: 4 }, { lote_serie_id: 2, quantidade: 2 }] },
		{ sequencia: 2, produto: 60, quantidade: 3 },
	]);
	expect(b.st.orca.map((o) => [o.orcamento, o.sequencia, o.lote, o.separada, o.mov])).toEqual([[900, 1, 1, 4, 0], [900, 1, 2, 2, 0]]);
	expect(r.lotes.map((l) => [l.sequencia, l.lote_serie, l.lote, l.quantidade])).toEqual([[1, 1, 'A1', 4], [1, 2, 'B2', 2]]);
	expect(r.avisos.join(' ')).toMatch(/lote A1 venceu em 31\/01\/2020/);
	expect(b.st.sqls.some((s) => /(UPDATE|INSERT INTO|DELETE FROM) teste_principal\.(lote_serie_setor|mvto_lotes_series|prod_setor|mvto_produtos)/.test(s))).toBe(false);
});

test('disponível desconta o separado em outros pedidos do setor', async () => {
	const b = banco({ reservas: [{ lote_serie: 1, reservado: 4 }] });
	await expect(reservar(b, [{ sequencia: 1, produto: 50, quantidade: 2, lotes: [{ lote_serie_id: 1, quantidade: 2 }] }]))
		.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/lote A1 tem 1 disponível no setor 4 \(saldo 5, 4 já separado em outros pedidos\) e a separação pede 2/) });
	expect(b.st.orca).toEqual([]);
	// dentro do disponível passa
	await reservar(b, [{ sequencia: 1, produto: 50, quantidade: 1, lotes: [{ lote_serie_id: 1, quantidade: 1 }] }]);
	expect(b.st.orca.map((o) => [o.lote, o.separada])).toEqual([[1, 1]]);
});

test('regrava: faturadas ficam com 0, as demais saem, e o lote igual é atualizado', async () => {
	const b = banco();
	b.st.orca.push(
		{ codigo: 1, orcamento: 900, sequencia: 1, lote: 2, separada: 3, mov: 3 },
		{ codigo: 2, orcamento: 900, sequencia: 1, lote: 1, separada: 2, mov: 0 },
		{ codigo: 3, orcamento: 901, sequencia: 1, lote: 1, separada: 1, mov: 0 },
	);
	await reservar(b, [{ sequencia: 1, produto: 50, quantidade: 1, lotes: [{ lote_serie_id: 2, quantidade: 1 }] }]);
	expect(b.st.orca.map((o) => [o.codigo, o.orcamento, o.lote, o.separada, o.mov])).toEqual([[1, 900, 2, 1, 3], [3, 901, 1, 1, 0]]);
});

test('recusa item sem lotes, lote de outro produto e lote em produto sem controle, todos juntos', async () => {
	const b = banco();
	await expect(reservar(b, [
		{ sequencia: 1, produto: 50, quantidade: 2 },
		{ sequencia: 2, produto: 50, quantidade: 1, lotes: [{ lote_serie_id: 3, quantidade: 1 }] },
		{ sequencia: 3, produto: 60, quantidade: 1, lotes: [{ lote_serie_id: 1, quantidade: 1 }] },
	])).rejects.toMatchObject({
		status: 422,
		message: expect.stringMatching(/informe os lotes da quantidade 2.*é do produto 77.*não controla lote\/série/),
	});
	expect(b.st.orca).toEqual([]);
});

test('soma dos lotes diferente da quantidade separada é recusada; item sem quantidade separada não exige lote', async () => {
	const b = banco();
	await expect(reservar(b, [{ sequencia: 1, produto: 50, quantidade: 3, lotes: [{ lote_serie_id: 1, quantidade: 2 }] }]))
		.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/soma dos lotes \(2\) é diferente da quantidade do item \(3\)/) });
	await reservar(b, [{ sequencia: 1, produto: 50, quantidade: 0 }]);
	expect(b.st.orca).toEqual([]);
});

describe('ordens de produção abertas (Separar estoque, 424.05)', () => {
	const separar = (b, itens, producao = 70) => estoque.reservarLotesProducao({ producao, itens }, b.opcoes);
	const outra = { lote_serie: 1, reservado: 4, outras: 4, ordens: '71' };

	test('o separado para uma ordem não fica disponível para o pedido de venda', async () => {
		const b = banco({ ordens: [outra] });
		await expect(reservar(b, [{ sequencia: 1, produto: 50, quantidade: 2, lotes: [{ lote_serie_id: 1, quantidade: 2 }] }]))
			.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/tem 1 disponível no setor 4 \(saldo 5, 4 separado para a\(s\) ordem\(ns\) de produção 71\)/) });
		expect(b.st.orca).toEqual([]);
	});

	test('separação parcial: grava por item do empenho, troca a anterior e não mexe em saldo', async () => {
		const b = banco();
		await separar(b, [{ item: 2, produto: 50, setor: 4, lotes: [{ lote_serie: 1, quantidade: 5 }] }]);
		const r = await separar(b, [{ item: 2, produto: 50, setor: 4, lotes: [{ lote_serie: 1, quantidade: 1 }, { lote_serie: 2, quantidade: 3 }] }]);
		expect(b.st.orca).toEqual([{ producao: 70, sequencia: 2, lote: 1, separada: 1 }, { producao: 70, sequencia: 2, lote: 2, separada: 3 }]);
		expect(r.avisos[0]).toMatch(/lote A1 venceu/);
		expect(b.st.sqls.some((s) => /(UPDATE|INSERT INTO|DELETE FROM) teste_principal\.lote_serie_setor/.test(s))).toBe(false);
	});

	test('sem disponível (outra ordem, pedido ou dois itens no mesmo lote): 422 e a separação anterior fica', async () => {
		const b = banco({ ordens: [outra] });
		b.st.orca.push({ producao: 70, sequencia: 2, lote: 1, separada: 1 });
		await expect(separar(b, [{ item: 2, produto: 50, setor: 4, lotes: [{ lote_serie: 1, quantidade: 2 }] }]))
			.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/tem 1 disponível no setor 4 \(saldo 5; 4 separado para a\(s\) ordem\(ns\) 71\)/) });
		await expect(separar(banco({ reservas: [{ lote_serie: 2, reservado: 2 }] }), [{ item: 2, produto: 50, setor: 4, lotes: [{ lote_serie: 2, quantidade: 2 }] }]))
			.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/2 separado em pedidos de venda/) });
		const dois = [1, 2].map((item) => ({ item, produto: 50, setor: 4, lotes: [{ lote_serie: 2, quantidade: 2 }] }));
		await expect(separar(banco(), dois)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/tem 3 disponível .* pede 4/) });
		expect(b.st.orca).toHaveLength(1);
	});

	test('lote de outro produto, repetido ou produto sem controle: 422', async () => {
		const um = (produto, lotes) => separar(banco(), [{ item: 1, produto, setor: 4, lotes }]);
		await expect(um(50, [{ lote_serie: 3, quantidade: 1 }])).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/é do produto 77/) });
		await expect(um(50, [{ lote_serie: 2, quantidade: 1 }, { lote_serie: 2, quantidade: 1 }])).rejects.toMatchObject({ status: 422 });
		await expect(um(60, [{ lote_serie: 2, quantidade: 1 }])).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/não controla/) });
	});
});
