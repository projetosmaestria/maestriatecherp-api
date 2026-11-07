/*
 * Lotes/séries na rotina única de estoque (services/estoque/movimento.js + lotes.js), sem banco: transação falsa que
 * guarda lotes_series, lote_serie_setor e mvto_lotes_series em memória.
 *   - exige lote do produto que controla (e recusa fluxo que não informa lotes);
 *   - soma dos lotes = quantidade; lote de outro produto; repetido;
 *   - saldo do lote na saída (o estorno não bloqueia); série vale 1 e série com saldo recusada na entrada;
 *   - lote novo criado uma vez (reaproveitado depois), validade obrigatória com EXIGIR_PRAZO_VALIDADE_LOTE_MONT;
 *   - quantidade do setor repartida entre os lotes (soma = saldo do produto, com fator de unidade);
 *   - estorno de transferência (T) não apaga os lotes da outra ponta; estorno pelo log.
 * Rodar: npx jest test/estoque/lotes_rotina
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/integracoes', () => ({ avisar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => false), verificarDecodificarPk: (v) => v }));

const estoque = require('../../services/estoque/movimento');
const lotes = require('../../services/estoque/lotes');
const consultas = require('../../services/estoque/lotes_consultas');

function banco({ controla = 'S', tipo = 'L', exigirValidade = 'N', setor = { CODIGO: 900, ESTOQUE: 100, ID_UNID_PROD: 10, FATOR_QTDE: 1 }, unidade = { CODIGO: 10, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S' } } = {}) {
	const st = {
		lotes: [{ CODIGO: 1, PRODUTO: 50, LOTE: 'A1', SERIE: '', DATA_VALID: '2020-01-31', ATIVO: 'S' }, { CODIGO: 2, PRODUTO: 50, LOTE: 'B2', SERIE: '', DATA_VALID: '0000-00-00', ATIVO: 'S' }, { CODIGO: 3, PRODUTO: 77, LOTE: 'X', SERIE: '', DATA_VALID: null, ATIVO: 'S' }],
		saldo: new Map([['1:1', 5], ['1:2', 3]]),
		mvl: [], logs: [], mvto: null, logEstorno: null, setorLinha: setor, deletes: [],
	};
	const query = jest.fn(async (sql, opcoes = {}) => {
		const r = opcoes.replacements || {};
		const s = sql.replace(/\s+/g, ' ').trim();
		if (/log_estoque LIMIT 0/.test(s)) return [];
		if (/INSERT INTO teste_xlog\.log_estoque/.test(s)) { st.logs.push(r); return []; }
		if (/FROM teste_xlog\.log_estoque/.test(s)) return st.logEstorno ? [st.logEstorno] : [];
		if (/FROM teste_principal\.mvto_produtos WHERE CODIGO = :codigo FOR UPDATE/.test(s)) return st.mvto ? [st.mvto] : [];
		if (/FROM teste_principal\.prod_setor WHERE PRODUTO = :produto AND SETOR = :setor/.test(s)) return [st.setorLinha];
		if (/SELECT ID_UNID_PROD FROM teste_principal\.prod_setor/.test(s)) return [{ ID_UNID_PROD: st.setorLinha.ID_UNID_PROD }];
		if (/FROM teste_publico\.unid_prod WHERE CODIGO = :id/.test(s)) return [unidade];
		if (/CONTR_LOTE_SERIE, TRIM\(DESCRICAO\) DESCRICAO FROM teste_publico\.cad_prod/.test(s)) return [{ CODIGO: r.produto, CONTR_LOTE_SERIE: controla, DESCRICAO: 'TINTA' }];
		if (/FROM teste_principal\.parametros/.test(s)) return [{ CONTR_LOTE_SERIE: tipo, EXIGIR_PRAZO_VALIDADE_LOTE_MONT: exigirValidade }];
		if (/FROM teste_publico\.lotes_series WHERE CODIGO = :id/.test(s)) return st.lotes.filter((l) => l.CODIGO === r.id);
		if (/FROM teste_publico\.lotes_series WHERE PRODUTO = :produto AND LOTE = :lote/.test(s)) {
			return st.lotes.filter((l) => l.PRODUTO === r.produto && l.LOTE.toLowerCase() === r.lote.toLowerCase() && l.SERIE.toLowerCase() === r.serie.toLowerCase());
		}
		if (/INSERT INTO teste_publico\.lotes_series/.test(s)) {
			const existe = st.lotes.find((l) => l.PRODUTO === r.produto && l.LOTE.toLowerCase() === r.lote.toLowerCase() && l.SERIE.toLowerCase() === r.serie.toLowerCase());
			if (existe) return [existe.CODIGO];
			const novo = { CODIGO: st.lotes.length + 100, PRODUTO: r.produto, LOTE: r.lote, SERIE: r.serie, DATA_VALID: r.valid, FORNECEDOR: r.fornecedor, ATIVO: 'S' };
			st.lotes.push(novo);
			return [novo.CODIGO];
		}
		if (/SUM\(lss\.ESTOQUE\) saldo FROM teste_publico\.lotes_series/.test(s)) {
			return st.lotes.filter((l) => l.PRODUTO === r.produto && r.series.includes(l.SERIE) && l.SERIE)
				.map((l) => ({ CODIGO: l.CODIGO, SERIE: l.SERIE, saldo: [...st.saldo].filter(([k]) => k.endsWith(`:${l.CODIGO}`)).reduce((t, [, v]) => t + v, 0) }))
				.filter((x) => x.saldo > 0);
		}
		if (/SELECT LOTE_SERIE, ESTOQUE FROM teste_principal\.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE IN/.test(s)) {
			return r.ids.filter((id) => st.saldo.has(`${r.setor}:${id}`)).map((id) => ({ LOTE_SERIE: id, ESTOQUE: st.saldo.get(`${r.setor}:${id}`) }));
		}
		if (/SELECT CODIGO FROM teste_principal\.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE = :lote/.test(s)) return st.saldo.has(`${r.setor}:${r.lote}`) ? [{ CODIGO: `${r.setor}:${r.lote}` }] : [];
		if (/UPDATE teste_principal\.lote_serie_setor/.test(s)) { st.saldo.set(r.codigo, Math.round((st.saldo.get(r.codigo) + r.diferenca) * 1e7) / 1e7); return []; }
		if (/INSERT INTO teste_principal\.lote_serie_setor/.test(s)) { st.saldo.set(`${r.setor}:${r.lote}`, r.diferenca); return []; }
		if (/INSERT INTO teste_principal\.mvto_lotes_series/.test(s)) { st.mvl.push({ ...r }); return []; }
		if (/SELECT LOTE_SERIE, QUANTIDADE FROM teste_principal\.mvto_lotes_series/.test(s)) {
			return st.mvl.filter((m) => m.chave === r.chave && m.item === r.item && m.tipo === r.tipo && (!m.setor || (m.setor === r.setor && (!m.entSai || m.entSai === r.entSai))))
				.map((m) => ({ LOTE_SERIE: m.lote, QUANTIDADE: m.quantidade }));
		}
		if (/DELETE FROM teste_principal\.mvto_lotes_series/.test(s)) {
			st.deletes.push(s);
			st.mvl = st.mvl.filter((m) => !(m.chave === r.chave && m.item === r.item && m.tipo === r.tipo && (!m.setor || (m.setor === r.setor && (!m.entSai || m.entSai === r.entSai)))));
			return [];
		}
		if (/UPDATE teste_principal\.prod_setor SET ESTOQUE = ESTOQUE \+ :diferenca/.test(s)) { st.setorLinha = { ...st.setorLinha, ESTOQUE: st.setorLinha.ESTOQUE + r.diferenca }; return []; }
		if (/INSERT INTO teste_principal\.mvto_produtos/.test(s)) return [501];
		if (/DELETE FROM teste_principal\.mvto_produtos/.test(s)) return [];
		if (/FROM teste_principal\.ref_mvto/.test(s)) return [];
		if (/SELECT FILIAL FROM teste_principal\.setores/.test(s)) return [{ FILIAL: 1 }];
		if (/FROM teste_principal\.empresas/.test(s)) return [{ FILIAL: 1, ESTOQUE_ZERADO: 'S' }];
		throw new Error(`consulta inesperada: ${s.slice(0, 140)}`);
	});
	return { opcoes: { transaction: { sequelize: { query } } }, st, query };
}

const mov = (extra) => ({ tipo: 'F', entSai: 'S', produto: 50, setor: 1, quantidade: 4, chave: 10, item: 1, documento: { tipo: 'NOTA', chave: 10, item: 1 }, ...extra });

describe('exigência e conferência', () => {
	test('produto que controla sem lotes: 422 "faça pelo SAX desktop" (fluxo que ainda não informa lotes)', async () => {
		const b = banco();
		await expect(estoque.movimentar(mov({ documento: { tipo: 'LOTE_MONTAGEM' } }), b.opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/lote de montagem do SAX Web ainda não informa os lotes: faça pelo SAX desktop/) });
	});
	test('lista vazia: pede os lotes', async () => {
		await expect(estoque.movimentar(mov({ lotes: [] }), banco().opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/informe os lotes/) });
	});
	test('soma diferente da quantidade: 422', async () => {
		await expect(estoque.movimentar(mov({ lotes: [{ loteSerie: 1, quantidade: 3 }] }), banco().opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/soma dos lotes \(3\) é diferente da quantidade do item \(4\)/) });
	});
	test('lote de outro produto: 422', async () => {
		await expect(estoque.movimentar(mov({ quantidade: 1, lotes: [{ loteSerie: 3, quantidade: 1 }] }), banco().opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/é do produto 77/) });
	});
	test('produto sem controle com lotes: 422; sem lotes passa sem tocar em lotes', async () => {
		await expect(estoque.movimentar(mov({ lotes: [{ loteSerie: 1, quantidade: 4 }] }), banco({ controla: 'N' }).opcoes)).rejects.toMatchObject({ status: 422 });
		const b = banco({ controla: 'N' });
		await estoque.movimentar(mov(), b.opcoes);
		expect(b.st.mvl).toHaveLength(0);
	});
	test('repetido na lista: 422', () => {
		const p = lotes.conferirDistribuicao({ quantidade: 2, lotes: [{ lote: 'a1', quantidade: 1 }, { lote: 'A1', quantidade: 1 }], tipo: 'L' });
		expect(p.join(' ')).toMatch(/mais de uma vez/);
	});
});

describe('saída', () => {
	test('saldo do lote insuficiente no setor: 422 (independente de estoque negativo)', async () => {
		await expect(estoque.movimentar(mov({ lotes: [{ loteSerie: 2, quantidade: 4 }] }), banco().opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/lote B2 tem saldo 3 no setor 1/) });
	});
	test('saída em dois lotes: baixa cada um, grava mvto_lotes_series com setor e S, avisa o vencido', async () => {
		const b = banco();
		const r = await estoque.movimentar(mov({ lotes: [{ loteSerie: 1, quantidade: 3 }, { lote: 'b2', quantidade: 1 }] }), b.opcoes);
		expect(b.st.saldo.get('1:1')).toBe(2);
		expect(b.st.saldo.get('1:2')).toBe(2);
		expect(b.st.mvl.map((m) => [m.lote, m.quantidade, m.setor, m.entSai])).toEqual([[1, 3, 1, 'S'], [2, 1, 1, 'S']]);
		expect(r.avisos.join(' ')).toMatch(/lote A1 venceu em 31\/01\/2020/);
		expect(JSON.parse(b.st.logs[0].lotes)).toEqual([expect.objectContaining({ lote_serie: 1, quantidade: 3, quantidade_setor: -3 }), expect.objectContaining({ lote_serie: 2, quantidade_setor: -1 })]);
	});
	test('fator de unidade: a quantidade do setor (a do produto) é repartida entre os lotes', async () => {
		// setor em UND fator 6,25; documento em M2 (fator 1): 12,5 M2 = 2 UND no setor
		const b = banco({ setor: { CODIGO: 900, ESTOQUE: 100, ID_UNID_PROD: 10, FATOR_QTDE: 6.25 }, unidade: { CODIGO: 10, FATOR_QTDE: 6.25, PADR_ENT: 'S', PADR_SAI: 'N' } });
		const r = await estoque.movimentar(mov({ quantidade: 12.5, fatorQtde: 1, lotes: [{ loteSerie: 1, quantidade: 6.25 }, { loteSerie: 2, quantidade: 6.25 }] }), b.opcoes);
		expect(r.diferenca).toBe(-2);
		expect(b.st.saldo.get('1:1')).toBe(4);
		expect(b.st.saldo.get('1:2')).toBe(2);
	});
});

describe('entrada', () => {
	test('lote novo é criado uma vez (com fornecedor) e reaproveitado na segunda nota', async () => {
		const b = banco();
		await estoque.movimentar(mov({ entSai: 'E', fornecedor: 9, lotes: [{ lote: 'NOVO-1', validade: '2027-05-10', quantidade: 4 }] }), b.opcoes);
		const novo = b.st.lotes.find((l) => l.LOTE === 'NOVO-1');
		expect(novo).toMatchObject({ PRODUTO: 50, FORNECEDOR: 9, DATA_VALID: '2027-05-10' });
		await estoque.movimentar(mov({ entSai: 'E', item: 2, quantidade: 2, lotes: [{ lote: 'novo-1', quantidade: 2 }] }), b.opcoes);
		expect(b.st.lotes.filter((l) => l.LOTE.toLowerCase() === 'novo-1')).toHaveLength(1);
		expect(b.st.saldo.get(`1:${novo.CODIGO}`)).toBe(6);
	});
	test('validade obrigatória com EXIGIR_PRAZO_VALIDADE_LOTE_MONT = S', async () => {
		await expect(estoque.movimentar(mov({ entSai: 'E', lotes: [{ lote: 'SEMVAL', quantidade: 4 }] }), banco({ exigirValidade: 'S' }).opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/informe a validade do lote SEMVAL/) });
	});
	test('validade diferente da cadastrada: só aviso', async () => {
		const r = await estoque.movimentar(mov({ entSai: 'E', lotes: [{ lote: 'A1', validade: '2030-01-01', quantidade: 4 }] }), banco().opcoes);
		expect(r.avisos.join(' ')).toMatch(/não altera o cadastro/);
	});
	test('série: vale 1 e a série com saldo é recusada', async () => {
		expect(lotes.conferirDistribuicao({ quantidade: 2, lotes: [{ serie: 'S-1', quantidade: 2 }], tipo: 'S' }).join(' ')).toMatch(/cada série vale 1/);
		const b = banco({ tipo: 'S' });
		b.st.lotes.push({ CODIGO: 9, PRODUTO: 50, LOTE: '', SERIE: 'SN-9', DATA_VALID: null, ATIVO: 'S' });
		b.st.saldo.set('2:9', 1);
		await expect(estoque.movimentar(mov({ entSai: 'E', quantidade: 1, lotes: [{ serie: 'SN-9', quantidade: 1 }] }), b.opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/série SN-9 já está cadastrada e tem saldo 1/) });
		await estoque.movimentar(mov({ entSai: 'E', quantidade: 2, lotes: [{ serie: 'SN-10', quantidade: 1 }, { serie: 'SN-11', quantidade: 1 }] }), b.opcoes);
		expect(b.st.lotes.filter((l) => /SN-1[01]/.test(l.SERIE))).toHaveLength(2);
	});
});

describe('estorno', () => {
	test('transferência (T): estornar a saída não apaga os lotes da entrada (mesma chave/item/tipo)', async () => {
		const b = banco();
		b.st.mvl.push({ chave: 70, item: 1, tipo: 'T', lote: 1, quantidade: 2, setor: 1, entSai: 'S' }, { chave: 70, item: 1, tipo: 'T', lote: 1, quantidade: 2, setor: 2, entSai: 'E' });
		b.st.mvto = { CODIGO: 600, CHAVE_MVTO: 70, ITEM: 1, TIPO: 'T', ENT_SAI: 'S', PRODUTO: 50, SETOR: 1, QUANTIDADE: '2', FATOR_QTDE: '1', CANCELADA: 'N' };
		await estoque.estornar(600, b.opcoes);
		expect(b.st.mvl).toEqual([expect.objectContaining({ setor: 2, entSai: 'E' })]);
		expect(b.st.saldo.get('1:1')).toBe(7); // devolveu 2 ao lote no setor de origem
		expect(b.st.deletes[0]).toMatch(/SETOR = :setor AND \(ENT_SAI IS NULL OR ENT_SAI = :entSai\)/);
	});
	test('estorno pelo log: devolve o que a gravação aplicou nos lotes, mesmo acima do saldo (não bloqueia)', async () => {
		const b = banco();
		b.st.mvto = { CODIGO: 601, CHAVE_MVTO: 10, ITEM: 1, TIPO: 'F', ENT_SAI: 'E', PRODUTO: 50, SETOR: 1, QUANTIDADE: '9', FATOR_QTDE: '1', CANCELADA: 'N' };
		b.st.logEstorno = { QUANTIDADE_SETOR: 9, LOTES: JSON.stringify([{ lote_serie: 2, quantidade: 9, quantidade_setor: 9 }]) };
		await estoque.estornar(601, b.opcoes);
		expect(b.st.saldo.get('1:2')).toBe(-6);
	});
});

describe('consultas', () => {
	test('FEFO: validade mais próxima primeiro, sem validade no fim, desempate pelo código; sugestão até o saldo', () => {
		const lista = [{ id: 5, validade: null, saldo: 10 }, { id: 3, validade: '2027-01-01', saldo: 2 }, { id: 4, validade: '2026-12-01', saldo: 1 }, { id: 2, validade: '2027-01-01', saldo: 5 }];
		expect(consultas.ordenarFefo(lista).map((l) => l.id)).toEqual([4, 2, 3, 5]);
		expect(consultas.sugerirFefo(lista, 4)).toEqual({ sugestao: [{ id: 4, quantidade: 1 }, { id: 2, quantidade: 3 }], falta: 0 });
		expect(consultas.sugerirFefo(lista, 30).falta).toBe(12);
	});
	test('dias para vencer', () => {
		expect(consultas.diasParaVencer('2026-11-22', '2026-11-07')).toBe(15);
		expect(consultas.diasParaVencer('2026-11-01', '2026-11-07')).toBe(-6);
		expect(consultas.diasParaVencer(null)).toBeNull();
	});
});
