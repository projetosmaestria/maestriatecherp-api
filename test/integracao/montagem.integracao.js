/*
 * Integração do serviço de montagem (services/estoque/montagem.js) no MySQL de verdade (bancos descartáveis it*_*):
 * lote automático, item a item, FEFO sem vencidos dentro da transação, componente pendente com a empresa sem estoque
 * negativo, custo pela soma dos componentes, ITEM único dos PU, baixa das pendências, estorno do item (saldos, lotes e
 * vínculos de volta), fechamento com pendências e o "tudo ou nada" da tela (nada gravado quando falta estoque).
 * Dados fictícios próprios (setor 9101, produtos 99101-99104), gravados direto no banco de teste.
 * Rodar: npm run test:integracao -- test/integracao/montagem
 */
const { conectar, T } = require('./banco/conexao');
const db = require('../../databases/sq_principal');
const montagem = require('../../services/estoque/montagem');

const SETOR = 9101;
const PRATO = 99101; // montado, sem lote
const INSUMO = 99102; // sem lote, custo 10
const BASE = 99103; // com lote, custo 20
const DIA = '2026-11-22';
const LOTES = { VENCIDO: 99201, PROXIMO: 99202, NOVO: 99203 };

let con;
const um = async (sql, v = []) => (await con.query(sql, v))[0][0];
const saldo = async (produto) => Number((await um(`SELECT ESTOQUE e FROM ${T('principal', 'prod_setor')} WHERE PRODUTO = ? AND SETOR = ? AND LIG_COD_REFERENCIA = 0`, [produto, SETOR])) .e);
const saldoLote = async (lote) => Number(((await um(`SELECT ESTOQUE e FROM ${T('principal', 'lote_serie_setor')} WHERE LOTE_SERIE = ? AND SETOR = ?`, [lote, SETOR])) || { e: 0 }).e);
const naTransacao = (fn) => db.transaction((transaction) => fn({ transaction }));
const r7 = (v) => Math.round(Number(v) * 1e7) / 1e7;

async function inserir(banco, tabela, dados) {
	const cols = Object.keys(dados);
	await con.query(`INSERT INTO ${T(banco, tabela)} (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => dados[c]));
}

beforeAll(async () => {
	con = await conectar();
	// Só nos dados fictícios do teste (grupo, marca... do produto não importam para a montagem)
	await con.query('SET FOREIGN_KEY_CHECKS = 0');
	for (const t of ['prod_setor', 'lote_serie_setor']) await con.query(`DELETE FROM ${T('principal', t)} WHERE SETOR = ?`, [SETOR]);
	await con.query(`DELETE FROM ${T('principal', 'setores')} WHERE CODIGO = ?`, [SETOR]);
	await inserir('principal', 'setores', { CODIGO: SETOR, NOME: 'Cozinha (teste montagem)', FILIAL: 1, ATIVO: 'S' });
	await con.query(`UPDATE ${T('principal', 'empresas')} SET ESTOQUE_ZERADO = 'N' WHERE FILIAL = 1`);
	await con.query(`UPDATE ${T('principal', 'parametros')} SET CONTR_LOTE_SERIE = 'L'`);
	const produtos = [[PRATO, 'Prato de teste', 'N', 0], [INSUMO, 'Insumo de teste', 'N', 10], [BASE, 'Base em lote de teste', 'S', 20]];
	for (const [codigo, descricao, lote, custo] of produtos) {
		for (const t of ['cad_prod', 'unid_prod', 'com_prod']) await con.query(`DELETE FROM ${T('publico', t)} WHERE ${t === 'cad_prod' ? 'CODIGO' : 'PRODUTO'} = ?`, [codigo]);
		await inserir('publico', 'cad_prod', { CODIGO: codigo, DESCRICAO: descricao, ATIVO: 'S', CONTR_LOTE_SERIE: lote, CUSTO_MEDIO: custo, ULT_CUSTO: custo });
		await inserir('publico', 'unid_prod', { PRODUTO: codigo, ITEM: 1, SIGLA: 'KG', FATOR_QTDE: 1, FATOR_VAL: 1, PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: 'S' });
		const [[u]] = await con.query(`SELECT CODIGO FROM ${T('publico', 'unid_prod')} WHERE PRODUTO = ?`, [codigo]);
		await inserir('principal', 'prod_setor', { SETOR, PRODUTO: codigo, LIG_COD_REFERENCIA: 0, ESTOQUE: codigo === INSUMO ? 0.25 : 0, LOCAL_PRODUTO: '', ID_UNID_PROD: u.CODIGO, FATOR_QTDE: 1 });
	}
	await inserir('publico', 'com_prod', { PRODUTO: PRATO, SEQ: 1, SUBPRODUTO: INSUMO, QUANTIDADE: 0.3 });
	await inserir('publico', 'com_prod', { PRODUTO: PRATO, SEQ: 2, SUBPRODUTO: BASE, QUANTIDADE: 0.2 });
	await con.query(`DELETE FROM ${T('publico', 'lotes_series')} WHERE CODIGO IN (?)`, [Object.values(LOTES)]);
	const lotes = [[LOTES.VENCIDO, 'VENCIDO', '2026-11-20', 5], [LOTES.PROXIMO, 'PROXIMO', '2026-11-23', 0.1], [LOTES.NOVO, 'NOVO', '2026-11-30', 5]];
	for (const [codigo, lote, validade, qtd] of lotes) {
		await inserir('publico', 'lotes_series', { CODIGO: codigo, PRODUTO: BASE, LOTE: lote, SERIE: '', FORNECEDOR: 0, DATA_FABRIC: '2026-11-01', DATA_VALID: validade, ATIVO: 'S' });
		await inserir('principal', 'lote_serie_setor', { SETOR, PRODUTO: BASE, LOTE_SERIE: codigo, ESTOQUE: qtd });
	}
	await con.query(`UPDATE ${T('principal', 'prod_setor')} SET ESTOQUE = 10.1 WHERE PRODUTO = ? AND SETOR = ?`, [BASE, SETOR]);
});

afterAll(async () => { if (con) await con.end(); });

const FOOD = { escolherLotes: 'FEFO', aceitarVencido: false, permitirPendente: true, gravarCusto: true, dia: DIA, hora: '12:00:00' };

describe('serviço de montagem (MySQL)', () => {
	let lote;

	test('tela (padrão): componente com lote sem lote informado = 422 e nada gravado (transação desfeita)', async () => {
		const antes = await um(`SELECT COUNT(*) n FROM ${T('principal', 'cad_lote')}`);
		const erro = await naTransacao(async (op) => {
			const l = await montagem.abrirLote({ setor: SETOR, usuario: 1 }, op);
			await montagem.incluirItem(l, { produto: PRATO, quantidade: 1 }, op);
			return montagem.montarItens(l, null, op);
		}).catch((e) => e);
		expect(erro).toMatchObject({ status: 422, extra: { lotes_necessarios: [expect.objectContaining({ produto: BASE })] } });
		expect((await um(`SELECT COUNT(*) n FROM ${T('principal', 'cad_lote')}`)).n).toBe(antes.n);
		expect(await saldo(INSUMO)).toBe(0.25);
	});

	test('lote automático, item a item: FEFO sem vencidos, pendência do insumo, custo pela soma e ITEM único dos PU', async () => {
		const r = await naTransacao(async (op) => {
			lote = await montagem.abrirLote({ setor: SETOR, usuario: 1, automatico: 'S' }, op);
			const item = await montagem.incluirItem(lote, { produto: PRATO, quantidade: 2 }, op);
			expect(item.composicao.map((c) => [c.subproduto, c.quantidade])).toEqual([[INSUMO, 0.6], [BASE, 0.4]]);
			return montagem.montarItem(lote, item.item, { ...FOOD, ...op });
		});
		expect((await um(`SELECT AUTOMATICO a, SITUACAO s FROM ${T('principal', 'cad_lote')} WHERE CODIGO = ?`, [lote.codigo]))).toEqual({ a: 'S', s: 'A' });
		expect(r.pendencias).toEqual([expect.objectContaining({ subproduto: INSUMO, quantidade: 0.35 })]);
		expect(r.avisos.join(' ')).toMatch(/VENCIDO/);
		// Saldos: prato +2; insumo baixou o que havia (empresa sem negativo); base pelo FEFO sem o vencido
		expect(await saldo(PRATO)).toBe(2);
		expect(await saldo(INSUMO)).toBe(0);
		expect(r7(await saldo(BASE))).toBe(9.7);
		expect([await saldoLote(LOTES.VENCIDO), await saldoLote(LOTES.PROXIMO), r7(await saldoLote(LOTES.NOVO))]).toEqual([5, 0, 4.7]);
		const movs = (await con.query(`SELECT TIPO, ITEM, PRODUTO, QUANTIDADE, VALOR_UNITARIO, LOTE_MONTAGEM_ID FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO = ? AND LOTE_MONTAGEM_ID = ? ORDER BY CODIGO`, [lote.codigo, lote.codigo]))[0];
		expect(movs.map((m) => [m.TIPO, m.ITEM, m.PRODUTO, r7(m.QUANTIDADE), r7(m.VALOR_UNITARIO)])).toEqual([['P', 1, PRATO, 2, 7], ['PU', 1001, INSUMO, 0.25, 10], ['PU', 1002, BASE, 0.4, 20]]);
		const comp = (await con.query(`SELECT SEQ, QTDE_MONTADA FROM ${T('principal', 'comp_lote')} WHERE LOTE = ? ORDER BY SEQ`, [lote.codigo]))[0];
		expect(comp.map((c) => r7(c.QTDE_MONTADA))).toEqual([0.25, 0.4]);
		const vinc = (await con.query(`SELECT SEQ, LOTE_SERIE, QTDE_MONTADA FROM ${T('principal', 'lotes_series_comp_lote')} WHERE LOTE = ? ORDER BY LOTE_SERIE`, [lote.codigo]))[0];
		expect(vinc.map((v) => [v.LOTE_SERIE, r7(v.QTDE_MONTADA)])).toEqual([[LOTES.PROXIMO, 0.1], [LOTES.NOVO, 0.3]]);
		expect(Number((await um(`SELECT PRODUZIDO p FROM ${T('principal', 'pro_lote')} WHERE LOTE = ? AND ITEM = 1`, [lote.codigo])).p)).toBe(2);
	});

	test('fechar com pendência: 409; baixarPendentes com estoque novo usa o próximo ITEM livre', async () => {
		const erro = await naTransacao((op) => montagem.fecharLote(lote, {}, op)).catch((e) => e);
		expect(erro).toMatchObject({ status: 409 });
		await con.query(`UPDATE ${T('principal', 'prod_setor')} SET ESTOQUE = 1 WHERE PRODUTO = ? AND SETOR = ?`, [INSUMO, SETOR]);
		const r = await naTransacao((op) => montagem.baixarPendentes(lote, { ...FOOD, ...op }));
		expect(r.movimentos.map((m) => [m.tipo, m.item, m.quantidade])).toEqual([['PU', 1003, 0.35]]);
		expect(r.pendencias).toEqual([]);
		expect(r7(await saldo(INSUMO))).toBe(0.65);
	});

	test('estornar o item: movimentos, saldos, lotes e vínculos voltam; o item sai do lote', async () => {
		const r = await naTransacao((op) => montagem.estornarItem(lote, 1, { removerItem: true }, op));
		expect(r.movimentos.map((m) => m.item)).toEqual([1, 1001, 1002, 1003]);
		expect(await saldo(PRATO)).toBe(0);
		// 0,65 + 0,25 + 0,35 devolvidos (o saldo de 1 foi posto à mão depois da primeira baixa)
		expect(r7(await saldo(INSUMO))).toBe(1.25);
		expect(r7(await saldo(BASE))).toBe(10.1);
		expect([await saldoLote(LOTES.VENCIDO), r7(await saldoLote(LOTES.PROXIMO)), r7(await saldoLote(LOTES.NOVO))]).toEqual([5, 0.1, 5]);
		expect((await um(`SELECT COUNT(*) n FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO = ? AND LOTE_MONTAGEM_ID = ?`, [lote.codigo, lote.codigo])).n).toBe(0);
		expect((await um(`SELECT COUNT(*) n FROM ${T('principal', 'lotes_series_comp_lote')} WHERE LOTE = ?`, [lote.codigo])).n).toBe(0);
		expect((await um(`SELECT COUNT(*) n FROM ${T('principal', 'pro_lote')} WHERE LOTE = ?`, [lote.codigo])).n).toBe(0);
	});

	test('fecharLote sem pendências fecha o lote', async () => {
		const r = await naTransacao((op) => montagem.fecharLote(lote, { dia: DIA, hora: '23:00:00' }, op));
		expect(r.situacao).toBe('F');
		expect((await um(`SELECT SITUACAO s FROM ${T('principal', 'cad_lote')} WHERE CODIGO = ?`, [lote.codigo])).s).toBe('F');
	});
});
