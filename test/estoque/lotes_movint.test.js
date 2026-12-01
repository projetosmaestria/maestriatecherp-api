/*
 * Lotes/séries da requisição/transferência entre setores (movinterno), pela rotina única
 * (services/estoque/movimento.js::reservarLotesMovint → lotes.js::reservarMovint), sem banco:
 *   - produto que controla lote exige os lotes (soma = quantidade do item), escolhidos no setor de origem;
 *   - lote sem saldo na origem e lote de outro produto são recusados (422, todos os problemas juntos);
 *   - lote vencido só gera aviso; produto sem controle não aceita lotes;
 *   - grava lotes_series_movint (apaga a escolha anterior) e não mexe em saldo nem em mvto_lotes_series;
 *   - apagarLotesMovint apaga a escolha da movimentação.
 * Rodar: npx jest test/estoque/lotes_movint
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/integracoes', () => ({ avisar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => false), verificarDecodificarPk: (v) => v }));

const estoque = require('../../services/estoque/movimento');

function banco({ controla = { 50: 'S', 60: 'N' }, tipo = 'L' } = {}) {
	const st = {
		lotes: [
			{ CODIGO: 1, PRODUTO: 50, LOTE: 'A1', SERIE: '', DATA_VALID: '2020-01-31', ATIVO: 'S' },
			{ CODIGO: 2, PRODUTO: 50, LOTE: 'B2', SERIE: '', DATA_VALID: '2099-12-31', ATIVO: 'S' },
			{ CODIGO: 3, PRODUTO: 77, LOTE: 'X', SERIE: '', DATA_VALID: null, ATIVO: 'S' },
		],
		saldo: new Map([['1:1', 5], ['1:2', 3], ['2:2', 10]]),
		movint: [], sqls: [],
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
		if (/DELETE FROM teste_principal\.lotes_series_movint WHERE CODIGO = :codigo/.test(s)) {
			const antes = st.movint.length;
			st.movint = st.movint.filter((m) => m.codigo !== r.codigo);
			return [{ affectedRows: antes - st.movint.length }];
		}
		if (/INSERT INTO teste_principal\.lotes_series_movint/.test(s)) { st.movint.push({ ...r }); return []; }
		throw new Error(`consulta inesperada: ${s.slice(0, 140)}`);
	});
	return { opcoes: { transaction: { sequelize: { query } } }, st };
}

const reservar = (b, itens, origem = 1, codigo = 900) => estoque.reservarLotesMovint({ codigo, origem, itens }, b.opcoes);

test('grava a escolha em lotes_series_movint sem mexer em saldo; lote vencido só avisa', async () => {
	const b = banco();
	const r = await reservar(b, [{ produto: 50, quantidade: 6, lotes: [{ lote_serie_id: 1, quantidade: 4 }, { lote_serie_id: 2, quantidade: 2 }] }, { produto: 60, quantidade: 3 }]);
	expect(b.st.movint).toEqual([
		{ codigo: 900, produto: 50, lote: 1, quantidade: 4 },
		{ codigo: 900, produto: 50, lote: 2, quantidade: 2 },
	]);
	expect(r.lotes.map((l) => [l.lote_serie, l.lote, l.quantidade])).toEqual([[1, 'A1', 4], [2, 'B2', 2]]);
	expect(r.avisos.join(' ')).toMatch(/lote A1 venceu em 31\/01\/2020/);
	// nenhuma gravação de saldo ou de movimento de lote
	expect(b.st.sqls.some((s) => /(UPDATE|INSERT INTO|DELETE FROM) teste_principal\.(lote_serie_setor|mvto_lotes_series|prod_setor|mvto_produtos)/.test(s))).toBe(false);
});

test('regrava a escolha: apaga a anterior da mesma movimentação', async () => {
	const b = banco();
	b.st.movint.push({ codigo: 900, produto: 50, lote: 2, quantidade: 9 }, { codigo: 901, produto: 50, lote: 2, quantidade: 1 });
	await reservar(b, [{ produto: 50, quantidade: 1, lotes: [{ lote_serie_id: 2, quantidade: 1 }] }]);
	expect(b.st.movint).toEqual([{ codigo: 901, produto: 50, lote: 2, quantidade: 1 }, { codigo: 900, produto: 50, lote: 2, quantidade: 1 }]);
});

test('produto que controla lote sem os lotes, soma errada e saldo da origem: 422 com todos os problemas', async () => {
	const b = banco({ controla: { 50: 'S', 51: 'S' } });
	await expect(reservar(b, [
		{ produto: 51, quantidade: 2 },
		{ produto: 50, quantidade: 6, lotes: [{ lote_serie_id: 1, quantidade: 4 }] },
	])).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/informe os lotes da quantidade 2.*soma dos lotes \(4\) é diferente da quantidade do item \(6\)/) });
	await expect(reservar(b, [{ produto: 50, quantidade: 6, lotes: [{ lote_serie_id: 1, quantidade: 6 }] }]))
		.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/lote A1 tem saldo 5 no setor 1 e a saída é de 6/) });
	expect(b.st.movint).toEqual([]);
});

test('lote de outro produto, lote em produto sem controle e falta de origem são recusados', async () => {
	const b = banco();
	await expect(reservar(b, [{ produto: 50, quantidade: 1, lotes: [{ lote_serie_id: 3, quantidade: 1 }] }]))
		.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/é do produto 77/) });
	await expect(reservar(b, [{ produto: 60, quantidade: 1, lotes: [{ lote_serie_id: 2, quantidade: 1 }] }]))
		.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/não controla lote\/série.*retire os lotes/) });
	await expect(reservar(b, [{ produto: 50, quantidade: 1, lotes: [{ lote_serie_id: 2, quantidade: 1 }] }], 0))
		.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/informe o setor de origem/) });
});

test('saldo do lote é o do setor de origem', async () => {
	const b = banco();
	const r = await reservar(b, [{ produto: 50, quantidade: 8, lotes: [{ lote_serie_id: 2, quantidade: 8 }] }], 2);
	expect(r.lotes).toHaveLength(1);
	await expect(reservar(b, [{ produto: 50, quantidade: 8, lotes: [{ lote_serie_id: 2, quantidade: 8 }] }], 1))
		.rejects.toMatchObject({ status: 422 });
});

test('apagarLotesMovint apaga só a escolha da movimentação', async () => {
	const b = banco();
	b.st.movint.push({ codigo: 900, produto: 50, lote: 2, quantidade: 1 }, { codigo: 901, produto: 50, lote: 2, quantidade: 1 });
	expect(await estoque.apagarLotesMovint(900, b.opcoes)).toBe(1);
	expect(b.st.movint).toEqual([{ codigo: 901, produto: 50, lote: 2, quantidade: 1 }]);
});
