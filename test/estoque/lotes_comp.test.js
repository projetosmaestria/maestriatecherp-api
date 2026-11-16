/*
 * Lotes/séries da conferência do recebimento do pedido de compra (lotes_series_comp), pela rotina única
 * (services/estoque/movimento.js::separarLotesCompra → lotes.js::separarCompra), sem banco:
 *   - é uma entrada: lote existente é reaproveitado; lote novo nasce com o FORNECEDOR do pedido (o desktop gravava 0);
 *   - a soma dos lotes tem de ser a quantidade conferida; lote em produto sem controle e de outro produto são recusados;
 *   - validade obrigatória com EXIGIR_PRAZO_VALIDADE_LOTE_MONT; série com saldo não entra de novo;
 *   - regrava a separação do pedido (faturadas ficam com 0, as demais saem) e apaga do cadastro o lote deste pedido
 *     que deixou de ser usado e não tem saldo, movimento nem outro documento. Não mexe em saldo.
 * Rodar: npx jest test/estoque/lotes_comp
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/integracoes', () => ({ avisar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => false), verificarDecodificarPk: (v) => v }));

const estoque = require('../../services/estoque/movimento');

function banco({ controla = { 50: 'S', 60: 'N' }, tipo = 'L', validade = 'N', comp = [], saldoSerie = 0 } = {}) {
	const st = {
		lotes: [
			{ CODIGO: 1, PRODUTO: 50, LOTE: 'A1', SERIE: '', DATA_VALID: '2099-01-31', ATIVO: 'S', FORNECEDOR: 9 },
			{ CODIGO: 3, PRODUTO: 77, LOTE: 'X', SERIE: '', DATA_VALID: null, ATIVO: 'S', FORNECEDOR: 0 },
			{ CODIGO: 4, PRODUTO: 50, LOTE: '', SERIE: 'S-1', DATA_VALID: null, ATIVO: 'S', FORNECEDOR: 0 },
		],
		comp, sqls: [], seq: 100, apagados: null,
	};
	const query = jest.fn(async (sql, opcoes = {}) => {
		const r = opcoes.replacements || {};
		const s = sql.replace(/\s+/g, ' ').trim();
		st.sqls.push(s);
		if (/CONTR_LOTE_SERIE, TRIM\(DESCRICAO\) DESCRICAO FROM teste_publico\.cad_prod/.test(s)) return [{ CODIGO: r.produto, CONTR_LOTE_SERIE: controla[r.produto] || 'N', DESCRICAO: 'TINTA' }];
		if (/FROM teste_principal\.parametros/.test(s)) return [{ CONTR_LOTE_SERIE: tipo, EXIGIR_PRAZO_VALIDADE_LOTE_MONT: validade }];
		if (/FROM teste_publico\.lotes_series WHERE CODIGO = :id/.test(s)) return st.lotes.filter((l) => l.CODIGO === r.id);
		if (/FROM teste_publico\.lotes_series WHERE PRODUTO = :produto AND LOTE = :lote/.test(s)) {
			return st.lotes.filter((l) => l.PRODUTO === r.produto && l.LOTE.toLowerCase() === r.lote.toLowerCase() && l.SERIE.toLowerCase() === r.serie.toLowerCase());
		}
		if (/^INSERT INTO teste_publico\.lotes_series/.test(s)) {
			const codigo = ++st.seq;
			st.lotes.push({ CODIGO: codigo, PRODUTO: r.produto, LOTE: r.lote, SERIE: r.serie, DATA_VALID: r.valid, ATIVO: 'S', FORNECEDOR: r.fornecedor, FABRIC: r.fabric });
			return [codigo];
		}
		if (/^SELECT SUM\(ESTOQUE\) saldo FROM teste_principal\.lote_serie_setor WHERE LOTE_SERIE = :id/.test(s)) return [{ saldo: r.id === 4 ? saldoSerie : 0 }];
		if (/^SELECT DISTINCT LOTE_SERIE FROM teste_principal\.lotes_series_comp WHERE ORDEM = :ordem AND QTDE_MOV <= 0/.test(s)) {
			return [...new Set(st.comp.filter((o) => o.ordem === r.ordem && o.mov <= 0).map((o) => o.lote))].map((LOTE_SERIE) => ({ LOTE_SERIE }));
		}
		if (/^UPDATE teste_principal\.lotes_series_comp SET QTDE_SEPARADA = 0 WHERE ORDEM = :ordem AND QTDE_MOV > 0/.test(s)) {
			st.comp.filter((o) => o.ordem === r.ordem && o.mov > 0).forEach((o) => { o.separada = 0; });
			return [{}];
		}
		if (/^DELETE FROM teste_principal\.lotes_series_comp WHERE ORDEM = :ordem AND QTDE_MOV <= 0/.test(s)) {
			st.comp = st.comp.filter((o) => !(o.ordem === r.ordem && o.mov <= 0));
			return [{}];
		}
		if (/^DELETE FROM teste_publico\.lotes_series WHERE CODIGO IN \(:antigos\)/.test(s)) {
			expect(s).toMatch(/lote_serie_setor/);
			expect(s).toMatch(/mvto_lotes_series/);
			expect(s).toMatch(/lotes_series_orca/);
			st.apagados = r.antigos;
			return [{}];
		}
		if (/^SELECT CODIGO FROM teste_principal\.lotes_series_comp WHERE ORDEM = :ordem AND SEQUENCIA = :sequencia AND LOTE_SERIE = :lote/.test(s)) {
			return st.comp.filter((o) => o.ordem === r.ordem && o.sequencia === r.sequencia && o.lote === r.lote).map((o) => ({ CODIGO: o.codigo }));
		}
		if (/^UPDATE teste_principal\.lotes_series_comp SET QTDE_SEPARADA = :quantidade WHERE CODIGO = :codigo/.test(s)) {
			st.comp.find((o) => o.codigo === r.codigo).separada = r.quantidade;
			return [{}];
		}
		if (/^INSERT INTO teste_principal\.lotes_series_comp/.test(s)) {
			st.comp.push({ codigo: ++st.seq, ordem: r.ordem, sequencia: r.sequencia, lote: r.lote, separada: r.quantidade, mov: 0 });
			return [];
		}
		throw new Error(`consulta inesperada: ${s.slice(0, 160)}`);
	});
	return { opcoes: { transaction: { sequelize: { query } } }, st };
}

const separar = (b, itens, fornecedor = 9, ordem = 700) => estoque.separarLotesCompra({ ordem, fornecedor, itens }, b.opcoes);

test('reaproveita o lote existente, cria o novo com o fornecedor do pedido e grava lotes_series_comp', async () => {
	const b = banco();
	const r = await separar(b, [
		{ sequencia: 1, produto: 50, quantidade: 6, lotes: [{ lote: 'a1', quantidade: 4 }, { lote: 'N9', validade: '2030-05-01', fabricacao: '2026-10-01', quantidade: 2 }] },
		{ sequencia: 2, produto: 60, quantidade: 3 },
	]);
	const novo = b.st.lotes.find((l) => l.LOTE === 'N9');
	expect(novo).toMatchObject({ PRODUTO: 50, FORNECEDOR: 9, DATA_VALID: '2030-05-01', FABRIC: '2026-10-01' });
	expect(b.st.comp.map((o) => [o.ordem, o.sequencia, o.lote, o.separada])).toEqual([[700, 1, 1, 4], [700, 1, novo.CODIGO, 2]]);
	expect(r.lotes.map((l) => [l.sequencia, l.lote, l.quantidade, l.novo])).toEqual([[1, 'A1', 4, false], [1, 'N9', 2, true]]);
	expect(b.st.sqls.some((s) => /lote_serie_setor SET|mvto_lotes_series \(/.test(s))).toBe(false);
});

test('soma diferente, lote de outro produto e lote em produto sem controle: recusa tudo junto (422) sem gravar', async () => {
	const b = banco();
	await expect(separar(b, [
		{ sequencia: 1, produto: 50, quantidade: 5, lotes: [{ lote: 'A1', quantidade: 4 }] },
		{ sequencia: 2, produto: 50, quantidade: 1, lotes: [{ lote_serie_id: 3, quantidade: 1 }] },
		{ sequencia: 3, produto: 60, quantidade: 2, lotes: [{ lote: 'Z', quantidade: 2 }] },
	])).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/soma dos lotes \(4\).*quantidade do item \(5\).*produto 77.*não controla lote/s) });
	expect(b.st.comp).toEqual([]);
	expect(b.st.lotes.length).toBe(3);
});

test('validade obrigatória pelo parâmetro e série com saldo não entra de novo', async () => {
	await expect(separar(banco({ validade: 'S' }), [{ sequencia: 1, produto: 50, quantidade: 1, lotes: [{ lote: 'SEMVAL', quantidade: 1 }] }]))
		.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/informe a validade do lote SEMVAL/) });
	await expect(separar(banco({ tipo: 'S', saldoSerie: 1 }), [{ sequencia: 1, produto: 50, quantidade: 1, lotes: [{ serie: 'S-1', quantidade: 1 }] }]))
		.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/série S-1 já está cadastrada e tem saldo 1/) });
});

test('regrava a separação: faturada fica com 0, as outras saem e o lote abandonado vai para a limpeza', async () => {
	const b = banco({ comp: [
		{ codigo: 10, ordem: 700, sequencia: 1, lote: 1, separada: 3, mov: 2 },
		{ codigo: 11, ordem: 700, sequencia: 1, lote: 55, separada: 1, mov: 0 },
		{ codigo: 12, ordem: 800, sequencia: 1, lote: 55, separada: 1, mov: 0 },
	] });
	await separar(b, [{ sequencia: 1, produto: 50, quantidade: 2, lotes: [{ lote_serie_id: 1, quantidade: 2 }] }]);
	expect(b.st.apagados).toEqual([55]);
	expect(b.st.comp.map((o) => [o.ordem, o.lote, o.separada, o.mov])).toEqual([[700, 1, 2, 2], [800, 55, 1, 0]]);
});

test('quantidade zero no item com lote limpa a separação dele', async () => {
	const b = banco({ comp: [{ codigo: 11, ordem: 700, sequencia: 1, lote: 1, separada: 1, mov: 0 }] });
	const r = await separar(b, [{ sequencia: 1, produto: 50, quantidade: 0, lotes: [] }]);
	expect(r.lotes).toEqual([]);
	expect(b.st.comp).toEqual([]);
});
