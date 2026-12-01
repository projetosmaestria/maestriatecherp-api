/*
 * Serviço de montagem (services/estoque/montagem.js), sem banco:
 *   - abrirLote: lote automático com a letra da rotina; base sem a coluna (503); setor inativo (422);
 *   - incluirItem: composição da engenharia × quantidade e composição informada; próximo item do lote;
 *   - montarItem: entrada P do item e saídas PU com ITEM = item × 1000 + seq; custo (baixa pelo custo médio, entrada pela
 *     soma ÷ quantidade, sem recalcular o custo do cadastro); componente pendente quando a empresa não permite negativo;
 *     FEFO sem vencidos dentro da transação (depois da trava); falta de lote: 422 ou pendência; lote vencido informado;
 *     número do item livre quando o componente já teve baixa;
 *   - fecharLote com pendências (409) e aceitando-as; estornarItem (movimentos, lotes, produzido e montado);
 *   - lotes_consultas: sugerirFefo e saldosNoSetor com semVencidos (padrão igual ao de antes).
 * Rodar: npx jest test/estoque/montagem
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/movimento', () => ({
	movimentarVarios: jest.fn(async (lista) => lista.map((m, i) => ({ codigo: 900 + i, lotes: m.lotes || [], avisos: [] }))),
	travarLinhas: jest.fn(async () => {}),
	saldoParaSaida: jest.fn(async () => ({ saldo: 100, permiteNegativo: false })),
	concluirLotesMontagem: jest.fn(async () => {}),
	estornarLotesMontagem: jest.fn(async () => {}),
	estornarVarios: jest.fn(async (codigos) => codigos.map((c) => ({ codigo: c, regra: 'log' }))),
	apagarLotesMontagem: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null) }));
jest.mock('../../services/estoque/lotes_consultas', () => ({ ...jest.requireActual('../../services/estoque/lotes_consultas'), saldosNoSetor: jest.fn(async () => []) }));

const estoque = require('../../services/estoque/movimento');
const principal = require('../../databases/sq_principal');
const lotesConsultas = require('../../services/estoque/lotes_consultas');
const montagem = require('../../services/estoque/montagem');

const T = { id: 'tx' };
const OP = { transaction: T };

/* ------------------------------------------------------------------ banco falso */

const CADASTRO = {
	147: { DESCRICAO: 'Prato montado', CONTR_LOTE_SERIE: 'N', CUSTO_MEDIO: 0, ULT_CUSTO: 0 },
	15: { DESCRICAO: 'Insumo A', CONTR_LOTE_SERIE: 'N', CUSTO_MEDIO: 10, ULT_CUSTO: 11 },
	16: { DESCRICAO: 'Base em lote', CONTR_LOTE_SERIE: 'S', CUSTO_MEDIO: 20, ULT_CUSTO: 20 },
};

/** Estado: { cab, produtos: [{ ITEM, PRODUTO, QTDE, PRODUZIDO }], comp: [{ ITEM, SEQ, SUBPRODUTO, QUANTIDADE, QTDE_MONTADA }], mvtos, lotesMvto }. */
function banco(estado = {}) {
	const st = { exec: [], coluna: true, setorAtivo: 'S', usadosPU: [], mvtos: [], lotesMvto: [], validades: {}, pendentes: { itens: [], comps: [] }, ...estado };
	principal.query.mockImplementation(async (sql, o = {}) => {
		const s = sql.replace(/\s+/g, ' ').trim();
		const r = o.replacements || {};
		if (/^(INSERT|UPDATE|DELETE)/.test(s)) {
			st.exec.push({ sql: s, r });
			if (/^INSERT INTO `teste_principal`\.cad_lote/.test(s)) return [77];
			return [{}];
		}
		if (/information_schema\.COLUMNS/.test(s)) return [{ n: st.coluna ? 1 : 0 }];
		if (/FROM `teste_principal`\.setores WHERE CODIGO = :setor/.test(s)) return [{ codigo: r.setor, nome: 'Cozinha', ativo: st.setorAtivo }];
		if (/SELECT CODIGO, SITUACAO, ORIGEM FROM `teste_principal`\.cad_lote/.test(s)) return [{ CODIGO: r.codigo, SITUACAO: (st.cab && st.cab.situacao) || 'A', ORIGEM: 10 }];
		if (/IFNULL\(MAX\(ITEM\), 0\) n FROM `teste_principal`\.pro_lote/.test(s)) return [{ n: (st.produtos || []).length }];
		if (/FROM `teste_publico`\.com_prod c WHERE c\.PRODUTO IN/.test(s)) return [{ produto: 147, seq: 1, subproduto: 15, quantidade: 0.3 }, { produto: 147, seq: 2, subproduto: 16, quantidade: 0.2 }];
		if (/FROM `teste_principal`\.pro_lote WHERE LOTE = :codigo AND ITEM = :item FOR UPDATE/.test(s)) return st.produtos.filter((p) => p.ITEM === r.item);
		if (/SELECT ITEM, PRODUTO, QTDE, PRODUZIDO FROM `teste_principal`\.pro_lote/.test(s)) return st.produtos;
		if (/lotes_series_comp_lote WHERE LOTE = :codigo AND QTDE_SEPARADA > 0/.test(s)) return [];
		if (/FROM `teste_principal`\.comp_lote WHERE LOTE = :codigo AND ITEM = :item ORDER BY SEQ/.test(s)) return st.comp.filter((c) => c.ITEM === r.item);
		if (/CONTR_LOTE_SERIE FROM `teste_publico`\.cad_prod WHERE CODIGO = :produto/.test(s)) return [CADASTRO[r.produto]];
		if (/FROM `teste_publico`\.unid_prod WHERE PRODUTO = :produto/.test(s)) return [{ ITEM: 1, SIGLA: 'KG', FATOR_QTDE: 1, FATOR_VAL: 1 }];
		if (/SELECT ITEM FROM `teste_principal`\.mvto_produtos/.test(s)) return st.usadosPU.map((i) => ({ ITEM: i }));
		if (/SELECT CODIGO, CUSTO_MEDIO, ULT_CUSTO FROM `teste_publico`\.cad_prod/.test(s)) return r.ids.map((id) => ({ CODIGO: id, ...CADASTRO[id] }));
		if (/FROM `teste_publico`\.lotes_series WHERE CODIGO IN/.test(s)) return r.ids.map((id) => ({ CODIGO: id, LOTE: `L${id}`, SERIE: '', VALIDADE: st.validades[id] || null }));
		if (/QTDE - PRODUZIDO falta FROM `teste_principal`\.pro_lote/.test(s)) return st.pendentes.itens;
		if (/falta FROM `teste_principal`\.comp_lote/.test(s)) return st.pendentes.comps;
		if (/FROM `teste_principal`\.mvto_produtos WHERE CHAVE_MVTO = :codigo AND LOTE_MONTAGEM_ID/.test(s)) return st.mvtos;
		if (/FROM `teste_principal`\.mvto_lotes_series/.test(s)) return st.lotesMvto;
		throw new Error(`consulta inesperada: ${s.slice(0, 160)}`);
	});
	return st;
}

const umItem = (extra = {}) => ({
	produtos: [{ ITEM: 1, PRODUTO: 147, QTDE: 2, PRODUZIDO: 0 }],
	comp: [{ ITEM: 1, SEQ: 1, SUBPRODUTO: 15, QUANTIDADE: 0.6, QTDE_MONTADA: 0 }, { ITEM: 1, SEQ: 2, SUBPRODUTO: 16, QUANTIDADE: 0.4, QTDE_MONTADA: 0 }],
	...extra,
});

beforeEach(() => {
	jest.clearAllMocks();
	montagem._teste.limparCache();
	estoque.movimentarVarios.mockImplementation(async (lista) => lista.map((m, i) => ({ codigo: 900 + i, lotes: m.lotes || [], avisos: [] })));
	estoque.saldoParaSaida.mockImplementation(async () => ({ saldo: 100, permiteNegativo: false }));
	lotesConsultas.saldosNoSetor.mockImplementation(async () => []);
});

describe('abrirLote', () => {
	test('lote automático grava a letra da rotina em AUTOMATICO; sem transação recusa', async () => {
		const st = banco();
		const r = await montagem.abrirLote({ setor: 10, usuario: 3, automatico: 'f' }, OP);
		expect(r).toEqual({ codigo: 77, setor: 10, automatico: 'F' });
		const ins = st.exec.find((e) => /INSERT INTO `teste_principal`\.cad_lote/.test(e.sql));
		expect(ins.sql).toMatch(/ORIGEM, AUTOMATICO\) VALUES .*'A', :setor, :automatico\)/);
		expect(ins.r).toMatchObject({ usuario: 3, setor: 10, automatico: 'F' });
		await expect(montagem.abrirLote({ setor: 10 }, {})).rejects.toThrow(/transação/);
	});

	test('base sem a coluna AUTOMATICO: 503 sem gravar; setor inativo: 422', async () => {
		const st = banco({ coluna: false });
		await expect(montagem.abrirLote({ setor: 10, automatico: true }, OP)).rejects.toMatchObject({ status: 503 });
		expect(st.exec).toHaveLength(0);
		banco({ setorAtivo: 'N' });
		await expect(montagem.abrirLote({ setor: 10 }, OP)).rejects.toMatchObject({ status: 422 });
	});

	test('registrarOrigem dá o nome usado nas mensagens', () => {
		montagem.registrarOrigem('X', 'produção na venda');
		expect(montagem.descricaoOrigem('x')).toBe('produção na venda');
		expect(montagem.descricaoOrigem('S')).toMatch(/rotina/);
		expect(montagem.descricaoOrigem('')).toBe('');
		expect(() => montagem.registrarOrigem('12', 'x')).toThrow();
	});
});

describe('incluirItem', () => {
	test('sem composição: engenharia × quantidade, no próximo item do lote', async () => {
		const st = banco({ produtos: [{ ITEM: 1 }] });
		const r = await montagem.incluirItem(77, { produto: 147, quantidade: 2, pedido: 500, sequencia: 0 }, OP);
		expect(r.item).toBe(2);
		expect(st.exec.find((e) => /INSERT INTO `teste_principal`\.pro_lote/.test(e.sql)).r).toMatchObject({ codigo: 77, item: 2, produto: 147, qtde: 2, pedido: 500, seq: 0 });
		expect(st.exec.filter((e) => /comp_lote/.test(e.sql)).map((e) => [e.r.seq, e.r.sub, e.r.qtd])).toEqual([[1, 15, 0.6], [2, 16, 0.4]]);
	});

	test('composição informada (total do item) e componente igual ao produto: 422', async () => {
		const st = banco();
		await montagem.incluirItem(77, { item: 5, produto: 147, quantidade: 1, composicao: [{ subproduto: 15, quantidade: 0.25 }, { subproduto: 16, quantidade: 0 }] }, OP);
		expect(st.exec.filter((e) => /comp_lote/.test(e.sql)).map((e) => [e.r.item, e.r.sub, e.r.qtd])).toEqual([[5, 15, 0.25]]);
		await expect(montagem.incluirItem(77, { produto: 147, quantidade: 1, composicao: [{ subproduto: 147, quantidade: 1 }] }, OP)).rejects.toMatchObject({ status: 422 });
	});
});

describe('montarItem', () => {
	test('padrão: entrada do item e saídas com ITEM = item × 1000 + seq, sem custo; componente com lote exige o lote (422)', async () => {
		banco(umItem());
		await expect(montagem.montarItem(77, 1, OP)).rejects.toMatchObject({ status: 422, extra: { lotes_necessarios: [expect.objectContaining({ produto: 16, seq: 2 })] } });
		expect(estoque.movimentarVarios).not.toHaveBeenCalled();

		const st = banco(umItem());
		const r = await montagem.montarItem(77, 1, { ...OP, lotes: [{ tipo: 'PU', item: 1, seq: 2, lotes: [{ lote_serie: 8, quantidade: 0.4 }] }] });
		const [movs] = estoque.movimentarVarios.mock.calls[0];
		expect(movs.map((m) => [m.tipo, m.item, m.produto, m.quantidade, m.valor])).toEqual([['P', 1, 147, 2, undefined], ['PU', 1001, 15, 0.6, undefined], ['PU', 1002, 16, 0.4, undefined]]);
		expect(movs[1]).toMatchObject({ chave: 77, setor: 10, colunas: { LOTE_MONTAGEM_ID: 77 }, documento: { tipo: 'LOTE_MONTAGEM', chave: 77, item: 1 } });
		expect(estoque.travarLinhas).not.toHaveBeenCalled();
		expect(estoque.concluirLotesMontagem).toHaveBeenCalledWith({ lote: 77, componentes: [{ item: 1, seq: 2, lotes: [{ lote_serie: 8, quantidade: 0.4 }] }], acabados: [] }, expect.anything());
		expect(st.exec.map((e) => e.sql)).toEqual([
			expect.stringMatching(/UPDATE `teste_principal`\.pro_lote SET PRODUZIDO = QTDE WHERE LOTE = :codigo AND ITEM = :item/),
			expect.stringMatching(/UPDATE `teste_principal`\.comp_lote SET QTDE_MONTADA = QUANTIDADE, QTDE_SEPARADA = 0 WHERE LOTE = :codigo AND ITEM = :item/),
		]);
		expect(r.pendencias).toEqual([]);
		expect(r.movimentos.map((m) => m.codigo)).toEqual([900, 901, 902]);
	});

	test('custo: baixa pelo custo médio do componente e entrada pela soma ÷ quantidade (sem gravar custo no cadastro)', async () => {
		const st = banco(umItem());
		const r = await montagem.montarItem(77, 1, { ...OP, gravarCusto: true, lotes: [{ tipo: 'PU', item: 1, seq: 2, lotes: [{ lote_serie: 8, quantidade: 0.4 }] }] });
		const [movs] = estoque.movimentarVarios.mock.calls[0];
		// 0,6 × 10 + 0,4 × 20 = 14 ÷ 2 = 7
		expect(movs.map((m) => [m.tipo, m.valor, m.custoMedio, m.ultCusto])).toEqual([['P', 7, 7, 7], ['PU', 10, 10, 11], ['PU', 20, 20, 20]]);
		expect(r.custo).toEqual({ 1: { unitario: 7, total: 14 } });
		expect(st.exec.some((e) => /cad_prod/.test(e.sql))).toBe(false);
	});

	test('empresa sem estoque negativo e permitirPendente: baixa o que há, o resto fica pendente e o prato entra', async () => {
		const st = banco(umItem());
		estoque.saldoParaSaida.mockImplementation(async ({ produto }) => ({ saldo: produto === 15 ? 0.25 : 0, permiteNegativo: false }));
		lotesConsultas.saldosNoSetor.mockImplementation(async () => [{ id: 8, lote: 'B1', validade: '2099-01-01', saldo: 1 }]);
		const r = await montagem.montarItem(77, 1, { ...OP, permitirPendente: true, escolherLotes: 'FEFO' });
		expect(estoque.travarLinhas).toHaveBeenCalledWith(expect.arrayContaining([{ produto: 147, setor: 10 }, { produto: 15, setor: 10 }, { produto: 16, setor: 10 }]), expect.anything());
		const [movs] = estoque.movimentarVarios.mock.calls[0];
		expect(movs.map((m) => [m.tipo, m.produto, m.quantidade])).toEqual([['P', 147, 2], ['PU', 15, 0.25], ['PU', 16, 0.4]]);
		expect(r.pendencias).toEqual([expect.objectContaining({ item: 1, seq: 1, subproduto: 15, quantidade: 0.35 })]);
		expect(r.avisos.join(' ')).toMatch(/0,35 ficou pendente/);
		const montado = st.exec.filter((e) => /UPDATE `teste_principal`\.comp_lote SET QTDE_MONTADA = IFNULL/.test(e.sql)).map((e) => [e.r.seq, e.r.qtd]);
		expect(montado).toEqual([[1, 0.25], [2, 0.4]]);
	});

	test('FEFO sem vencidos, dentro da transação: lotes pela validade, vencido fora e avisado', async () => {
		banco(umItem({ comp: [{ ITEM: 1, SEQ: 2, SUBPRODUTO: 16, QUANTIDADE: 0.4, QTDE_MONTADA: 0 }] }));
		const lotes = [
			{ id: 3, lote: 'VENCIDO', validade: '2026-11-20', saldo: 5 },
			{ id: 4, lote: 'NOVO', validade: '2026-11-30', saldo: 5 },
			{ id: 5, lote: 'PROXIMO', validade: '2026-11-23', saldo: 0.1 },
		];
		lotesConsultas.saldosNoSetor.mockImplementation(async (p, s, t, o = {}) => (o.semVencidos ? lotes.filter((l) => l.validade >= o.dataReferencia) : lotes));
		const r = await montagem.montarItem(77, 1, { ...OP, escolherLotes: 'FEFO', aceitarVencido: false, dia: '2026-11-22', hora: '12:00:00' });
		expect(lotesConsultas.saldosNoSetor).toHaveBeenCalledWith(16, 10, T, { semVencidos: true, dataReferencia: '2026-11-22', travar: true });
		const [movs] = estoque.movimentarVarios.mock.calls[0];
		expect(movs[1].lotes).toEqual([{ lote_serie: 5, quantidade: 0.1 }, { lote_serie: 4, quantidade: 0.3 }]);
		expect(r.avisos.join(' ')).toMatch(/lote vencido com saldo.*VENCIDO/);
	});

	test('FEFO sem saldo em lote: 422 (tudo ou nada) ou pendência (permitirPendente); lote nunca fica negativo', async () => {
		banco(umItem({ comp: [{ ITEM: 1, SEQ: 2, SUBPRODUTO: 16, QUANTIDADE: 0.4, QTDE_MONTADA: 0 }] }));
		lotesConsultas.saldosNoSetor.mockImplementation(async () => [{ id: 4, lote: 'A', validade: null, saldo: 0.1 }]);
		await expect(montagem.montarItem(77, 1, { ...OP, escolherLotes: 'FEFO' })).rejects.toMatchObject({ status: 422, extra: { lotes_necessarios: [expect.objectContaining({ falta: 0.3 })] } });
		expect(estoque.movimentarVarios).not.toHaveBeenCalled();
		const r = await montagem.montarItem(77, 1, { ...OP, escolherLotes: 'FEFO', permitirPendente: true });
		const [movs] = estoque.movimentarVarios.mock.calls[0];
		expect(movs[1]).toMatchObject({ quantidade: 0.1, lotes: [{ lote_serie: 4, quantidade: 0.1 }] });
		expect(r.pendencias[0]).toMatchObject({ subproduto: 16, quantidade: 0.3 });
	});

	test('lote vencido informado com aceitarVencido = false: 422 sem gravar', async () => {
		banco(umItem({ comp: [{ ITEM: 1, SEQ: 2, SUBPRODUTO: 16, QUANTIDADE: 0.4, QTDE_MONTADA: 0 }], validades: { 8: '2026-01-01' } }));
		await expect(montagem.montarItem(77, 1, { ...OP, aceitarVencido: false, lotes: [{ tipo: 'PU', item: 1, seq: 2, lotes: [{ lote_serie: 8, quantidade: 0.4 }] }] }))
			.rejects.toMatchObject({ status: 422, extra: { lotes_vencidos: [8] } });
		expect(estoque.movimentarVarios).not.toHaveBeenCalled();
	});

	test('baixarPendentes: só componentes de item produzido, com o próximo ITEM livre do bloco', async () => {
		banco({
			produtos: [{ ITEM: 1, PRODUTO: 147, QTDE: 2, PRODUZIDO: 2 }, { ITEM: 2, PRODUTO: 147, QTDE: 1, PRODUZIDO: 0 }],
			comp: [{ ITEM: 1, SEQ: 1, SUBPRODUTO: 15, QUANTIDADE: 0.6, QTDE_MONTADA: 0.25 }, { ITEM: 2, SEQ: 1, SUBPRODUTO: 15, QUANTIDADE: 0.3, QTDE_MONTADA: 0 }],
			usadosPU: [1001],
		});
		const r = await montagem.baixarPendentes(77, OP);
		const [movs] = estoque.movimentarVarios.mock.calls[0];
		expect(movs.map((m) => [m.tipo, m.item, m.quantidade])).toEqual([['PU', 1002, 0.35]]);
		expect(r.pendencias).toEqual([]);
	});

	test('lote finalizado: 409; item fora do lote: 422', async () => {
		banco(umItem({ cab: { situacao: 'F' } }));
		await expect(montagem.montarItem(77, 1, OP)).rejects.toMatchObject({ status: 409 });
		banco(umItem());
		await expect(montagem.montarItem(77, 9, OP)).rejects.toMatchObject({ status: 422 });
	});

	test('itemDoComponente: único no lote', () => {
		const usados = new Set([2001, 2002]);
		expect(montagem._teste.itemDoComponente(null, 3, 4)).toBe(3004);
		expect(montagem._teste.itemDoComponente(usados, 2, 1)).toBe(2003);
		expect(montagem._teste.itemDoComponente(usados, 2, 5)).toBe(2005);
	});
});

describe('fecharLote', () => {
	test('com pendência: 409 com a lista; aceitarPendentes fecha', async () => {
		let st = banco({ pendentes: { itens: [], comps: [{ ITEM: 1, SEQ: 1, SUBPRODUTO: 15, falta: 0.35 }] } });
		await expect(montagem.fecharLote(77, {}, OP)).rejects.toMatchObject({ status: 409, extra: { pendencias: [expect.objectContaining({ tipo: 'componente', quantidade: 0.35 })] } });
		expect(st.exec).toHaveLength(0);
		st = banco({ pendentes: { itens: [], comps: [{ ITEM: 1, SEQ: 1, SUBPRODUTO: 15, falta: 0.35 }] } });
		const r = await montagem.fecharLote(77, { aceitarPendentes: true }, OP);
		expect(r.pendencias).toHaveLength(1);
		expect(st.exec[0].sql).toMatch(/SET SITUACAO = 'F'/);
	});
});

describe('estornarItem', () => {
	test('estorna os movimentos do item, devolve os lotes e diminui produzido e montado', async () => {
		const st = banco({
			...umItem({ produtos: [{ ITEM: 1, PRODUTO: 147, QTDE: 2, PRODUZIDO: 2 }], comp: [{ ITEM: 1, SEQ: 1, SUBPRODUTO: 15, QUANTIDADE: 0.6, QTDE_MONTADA: 0.6 }, { ITEM: 1, SEQ: 2, SUBPRODUTO: 16, QUANTIDADE: 0.4, QTDE_MONTADA: 0.4 }] }),
			mvtos: [
				{ CODIGO: 900, TIPO: 'P', ITEM: 1, PRODUTO: 147, QUANTIDADE: 2, FATOR_QTDE: 1 },
				{ CODIGO: 901, TIPO: 'PU', ITEM: 1001, PRODUTO: 15, QUANTIDADE: 0.6, FATOR_QTDE: 1 },
				{ CODIGO: 902, TIPO: 'PU', ITEM: 1002, PRODUTO: 16, QUANTIDADE: 0.4, FATOR_QTDE: 1 },
			],
			lotesMvto: [{ ITEM: 1002, TIPO: 'PU', LOTE_SERIE: 8, QUANTIDADE: 0.4 }],
		});
		const r = await montagem.estornarItem(77, 1, { removerItem: true }, OP);
		expect(estoque.estornarLotesMontagem).toHaveBeenCalledWith({ lote: 77, componentes: [{ item: 1, seq: 2, lotes: [{ lote_serie: 8, quantidade: 0.4 }] }], acabados: [] }, expect.anything());
		expect(estoque.estornarVarios).toHaveBeenCalledWith([900, 901, 902], expect.objectContaining({ transaction: T }));
		expect(st.exec.find((e) => /pro_lote SET PRODUZIDO = GREATEST/.test(e.sql)).r.qtd).toBe(2);
		expect(st.exec.filter((e) => /comp_lote SET QTDE_MONTADA = GREATEST/.test(e.sql)).map((e) => [e.r.seq, e.r.qtd])).toEqual([[1, 0.6], [2, 0.4]]);
		expect(estoque.apagarLotesMontagem).toHaveBeenCalledWith({ lote: 77, item: 1 }, expect.anything());
		expect(r).toMatchObject({ removido: true, produzido_estornado: 2 });
	});

	test('lote finalizado: 409; sem movimentos: só o aviso', async () => {
		banco(umItem({ cab: { situacao: 'F' } }));
		await expect(montagem.estornarItem(77, 1, {}, OP)).rejects.toMatchObject({ status: 409 });
		banco(umItem());
		const r = await montagem.estornarItem(77, 1, {}, OP);
		expect(r.avisos[0]).toMatch(/não tem movimentos/);
		expect(estoque.estornarVarios).not.toHaveBeenCalled();
	});
});

describe('lotes_consultas: semVencidos', () => {
	const real = jest.requireActual('../../services/estoque/lotes_consultas');
	const lista = [{ id: 1, validade: '2026-11-01', saldo: 2 }, { id: 2, validade: '2026-12-01', saldo: 2 }, { id: 3, validade: null, saldo: 5 }];

	test('sem a opção, como antes (o vencido entra primeiro); com a opção, fica de fora e é listado', () => {
		expect(real.sugerirFefo(lista, 3)).toEqual({ sugestao: [{ id: 1, quantidade: 2 }, { id: 2, quantidade: 1 }], falta: 0 });
		expect(real.sugerirFefo(lista, 3, { semVencidos: true, dataReferencia: '2026-11-22' })).toEqual({ sugestao: [{ id: 2, quantidade: 2 }, { id: 3, quantidade: 1 }], falta: 0, vencidos: [1] });
	});

	test('saldosNoSetor: filtro de validade e FOR UPDATE só quando pedidos', async () => {
		principal.query.mockImplementation(async () => []);
		await real.saldosNoSetor(16, 10, T);
		expect(principal.query.mock.calls[0][0]).not.toMatch(/DATA_VALID < :referencia|FOR UPDATE/);
		await real.saldosNoSetor(16, 10, T, { semVencidos: true, dataReferencia: '2026-11-22', travar: true });
		const [sql, o] = principal.query.mock.calls[1];
		expect(sql).toMatch(/ls\.DATA_VALID < :referencia\) ORDER BY ls\.CODIGO FOR UPDATE$/);
		expect(o.replacements).toMatchObject({ referencia: '2026-11-22' });
	});
});
