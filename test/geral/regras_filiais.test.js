/*
 * Regras de ICMS, IBS/CBS, ICMS do CT-e e PIS/COFINS do CT-e por empresa (filial), sem banco: o usuário vê as regras de
 * todas as empresas e as das empresas liberadas a ele (services/geral/regras_filiais.js com `filiais`).
 * Rodar: npx jest test/geral/regras_filiais
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; } }
	return { ErroBaixa, PUB: () => 'publico', PRI: () => 'principal', r2: (v) => Math.round((Number(v) || 0) * 100) / 100, consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: (t, fn) => fn('tr') };
});

const b = require('../../services/financeiro/baixa/banco');
const rf = require('../../services/geral/regras_filiais');

const trans = (...itens) => ({ tipo: 'E', itens: itens.map(([codigo, filial]) => ({ codigo, filial })) });
const CTX_IBS = { csts: ['000'], situacoes: { '000': {} }, classificacoes: new Map([[1, { cst: '000', codigo: '000001', regular: 'OPCIONAL' }]]), tiposItem: ['T', 'P'] };
// Cada tela: pasta do serviço, tabela, chave, coluna da empresa, corpo mínimo e se tem a lista de transações
const TELAS = [
	{ nome: 'ICMS', pasta: 'regra_icms', tabela: 'regras_icms', id: 'CODIGO', coluna: 'FILIAL', comTransacoes: true, corpo: { descricao: 'REGRA', icms: { tratamento: '00', aliquota: '12', incidencia: '100' } } },
	{ nome: 'IBS/CBS', pasta: 'regra_ibscbs', tabela: 'regra_ibscbs', id: 'ID', coluna: 'EMPRESA_ID', comTransacoes: true, ctx: CTX_IBS, corpo: { descricao: 'REGRA', tributacao: { cst: '000', classificacao: 1, ibs_estadual: { aliquota: 0.1 }, ibs_municipal: {}, cbs: { aliquota: 0.9 } } } },
	{ nome: 'ICMS do CT-e', pasta: 'regra_icms_cte', tabela: 'regra_icms_cte', id: 'ID', coluna: 'EMPRESA_ID', corpo: { descricao: 'REGRA', cst: '00', aliquota: '12', ufs_origem: ['PR'], ufs_destino: ['SC'] } },
	{ nome: 'PIS/COFINS do CT-e', pasta: 'regra_pis_cofins_cte', tabela: 'regra_pis_cofins_cte', id: 'ID', coluna: 'EMPRESA_EMITENTE_ID', corpo: { descricao: 'REGRA', aliquota_pis: '0,65', aliquota_cofins: '3', ufs_destino: ['SC'] } },
].map((t) => ({ ...t, consulta: require(`../../services/geral/${t.pasta}/consulta`), gravacao: require(`../../services/geral/${t.pasta}/gravacao`), regras: require(`../../services/geral/${t.pasta}/regras`) }));

// A empresa de cada transação no cadastro (o IBS/CBS grava o ID e lê a empresa daqui)
const EMPRESA_DA_TRANSACAO = { 5: 1, 6: 2, 7: 3, 8: 1 };
let banco;
let tela;
function preparar(t) {
	tela = t;
	banco = {};
	jest.clearAllMocks();
	b.inserir.mockResolvedValue(99);
	b.executar.mockResolvedValue();
	const colunas = Object.keys(t.regras.normalizar(t.corpo, t.ctx).colunas);
	b.consultar.mockImplementation(async (sql, r = {}) => {
		const id = r.codigo !== undefined ? r.codigo : r.id;
		if (/information_schema/.test(sql)) {
			// contexto() do IBS/CBS: só o CST da regra e o tipo dos itens
			if (/COLUMN_NAME = 'TIPO'/.test(sql)) return [{ tabela: 'regra_ibscbs', coluna: 'SITUACAO_TRIBUTARIA_ID', tipo: "enum('000')" }, { tabela: 'itens_regra_ibscbs', coluna: 'TIPO', tipo: "enum('T','P')" }];
			return colunas.map((coluna) => ({ tabela: t.tabela, coluna, tipo: coluna === 'BASE_CALCULO_ALIQUOTA_ICMSST' ? "enum('UNICA','DUPLA')" : '', tamanho: 18 }));
		}
		if (/situacao_tributaria_ibscbs/.test(sql)) return [{ ID: '000' }];
		if (/classificacao_tributaria_ibscbs$|classificacao_tributaria_ibscbs ORDER/.test(sql)) return [{ id: 1, cst: '000', codigo: '000001', regular: 'OPCIONAL', nfe: 'S' }];
		if (/COUNT\(\*\) AS (total|n)\b/.test(sql)) return [{ total: 0, n: 0 }];
		if (/COALESCE\(MAX/.test(sql)) return [{ maior: 98 }];
		if (/^SELECT \* FROM/.test(sql) && sql.includes(t.tabela)) return banco[id] ? [banco[id].colunas] : [];
		if (/^SELECT TIPO AS tipo/.test(sql)) return banco[id] ? banco[id].itens : [];
		if (/principal\.transacoes x/.test(sql) && r.cods) {
			return r.cods.filter((c) => EMPRESA_DA_TRANSACAO[c]).map((c) => ({ codigo: c, filial: EMPRESA_DA_TRANSACAO[c], nome: `T${c}`, detalhe: '' }));
		}
		if (/^SELECT FILIAL FROM principal\.empresas/.test(sql)) return [{ FILIAL: r.f }];
		return [];
	});
}
const corpo = (extra = {}) => ({ ...tela.corpo, ...extra });
/** Põe a regra no "banco" pela própria normalização da tela. */
function guardar(codigo, extra = {}) {
	const n = tela.regras.normalizar(corpo(extra), tela.ctx);
	banco[codigo] = { colunas: { ...n.colunas, [tela.id]: codigo }, itens: (n.itens || []).map((x) => ({ ...x })) };
}
const sqls = () => b.consultar.mock.calls.map((c) => c[0]);
const itensGravados = () => b.executar.mock.calls.filter((c) => /INSERT INTO \w+\.itens_regra_\w+ \(.*FILIAL|INSERT INTO \w+\.itens_regra_ibscbs \(/.test(c[0])).map((c) => `${c[1].item || c[1].codigo}/${c[1].filial}`);

describe('regras_filiais: condições', () => {
	test('todas, algumas e nenhuma empresa', () => {
		expect(rf.condicaoRegras(null, 'r.X')).toBe('');
		expect(rf.condicaoRegras([1, 3], 'r.X')).toBe('IFNULL(r.X, 0) IN (0,1,3)');
		expect(rf.condicaoRegras([], 'r.X')).toBe('IFNULL(r.X, 0) IN (0)');
		expect(rf.condicaoCadastro(null, 'x.F')).toBe('');
		expect(rf.condicaoCadastro([1], 'x.F')).toBe('x.F IN (1)');
		expect(rf.condicaoCadastro([], 'x.F')).toBe('1 = 0');
	});
});

describe.each(TELAS)('$nome', (t) => {
	beforeEach(() => preparar(t));

	test('contagem e listagem com a mesma condição, também com filtro avançado de outra empresa; supervisor sem filtro', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'empresa', operador: 'em', valor: [2] }] });
		await t.consulta.listar({ avancado }, { filiais: [1] });
		const daTabela = sqls().filter((s) => /COUNT\(\*\) AS total|AS nome_empresa/.test(s));
		expect(daTabela).toHaveLength(2);
		for (const s of daTabela) expect(s).toContain(`IFNULL(r.${t.coluna}, 0) IN (0,1)`);
		expect(t.consulta.condicoes({}).where).toBe('1 = 1');
	});

	test('opções de empresa só com as liberadas', async () => {
		await t.consulta.opcoesEmpresas([1, 3]);
		expect(sqls()[0]).toContain("x.SITUACAO = 'A' AND x.FILIAL IN (1,3) ORDER BY");
		b.consultar.mockClear();
		await t.consulta.opcoesEmpresas([]);
		expect(sqls()[0]).toContain('AND 1 = 0');
		b.consultar.mockClear();
		await t.consulta.opcoesEmpresas(null);
		expect(sqls()[0]).toContain("x.SITUACAO = 'A' ORDER BY");
	});

	test('ler: a de outra empresa não aparece; a de todas e a da liberada, sim; supervisor vê todas', async () => {
		guardar(1, { empresa: 2 });
		guardar(2);
		expect(await t.consulta.ler(1, null, { filiais: [1] })).toBeNull();
		expect((await t.consulta.ler(1, null, { filiais: [2] })).empresa).toBe(2);
		expect((await t.consulta.ler(2, null, { filiais: [] })).empresa).toBe(0);
		expect((await t.consulta.ler(1)).empresa).toBe(2);
	});

	test('gravar: 404 na regra de outra empresa; 422 ao criar ou mudar para empresa não liberada', async () => {
		guardar(1, { empresa: 2 });
		guardar(2);
		await expect(t.gravacao.gravar(1, corpo(), { filiais: [1] })).rejects.toMatchObject({ status: 404 });
		await expect(t.gravacao.gravar(0, corpo({ empresa: 2 }), { filiais: [1] })).rejects.toMatchObject({ status: 422, message: 'Empresa 2 não liberada para você.' });
		await expect(t.gravacao.gravar(2, corpo({ empresa: '2' }), { filiais: [1] })).rejects.toMatchObject({ status: 422 });
		expect(b.executar).not.toHaveBeenCalled();
	});

	test('gravar: a regra de todas as empresas, a da liberada e o supervisor seguem gravando', async () => {
		guardar(2);
		await t.gravacao.gravar(2, corpo(), { filiais: [1] });
		await t.gravacao.gravar(0, corpo({ empresa: 1 }), { filiais: [1] });
		await t.gravacao.gravar(0, corpo({ empresa: 2 }));
		expect(b.executar.mock.calls.filter((c) => new RegExp(`(UPDATE|INSERT INTO) \\w+\\.${t.tabela} `).test(c[0]))).toHaveLength(3);
	});

	test('excluir: tudo ou nada, 404 com uma de outra empresa; as visíveis saem', async () => {
		guardar(1);
		guardar(2, { empresa: 2 });
		await expect(t.gravacao.excluir([1, 2], { filiais: [1] })).rejects.toMatchObject({ status: 404 });
		expect(b.executar).not.toHaveBeenCalled();
		expect((await t.gravacao.excluir([1], { filiais: [1] })).map((r) => r.codigo)).toEqual([1]);
		expect((await t.gravacao.excluir([2])).map((r) => r.codigo)).toEqual([2]);
	});
});

describe.each(TELAS.filter((t) => t.comTransacoes))('$nome: transações de empresas não liberadas', (t) => {
	beforeEach(() => preparar(t));

	test('busca só das liberadas; as outras listas sem filtro de empresa', async () => {
		await t.consulta.buscar('T', { filial: '2' }, [1]);
		expect(sqls()[0]).toContain('x.FILIAL IN (1)');
		b.consultar.mockClear();
		await t.consulta.buscar('P', {}, [1]);
		expect(sqls()[0]).not.toContain('FILIAL IN');
	});

	test('ler: só a quantidade; supervisor vê todas', async () => {
		guardar(1, { transacoes: trans([5, 1], [6, 2], [7, 3]) });
		const r = await t.consulta.ler(1, null, { filiais: [1] });
		expect(r.transacoes.ocultas).toBe(2);
		expect(r.transacoes.itens.map((x) => x.codigo)).toEqual([5]);
		expect(JSON.stringify(r)).not.toMatch(/T6|T7/);
		const todas = await t.consulta.ler(1);
		expect(todas.transacoes.ocultas).toBe(0);
		expect(todas.transacoes.itens).toHaveLength(3);
	});

	test('gravar: as ocultas continuam na regra, mesmo sem nenhuma visível', async () => {
		guardar(1, { transacoes: trans([5, 1], [6, 2]) });
		await t.gravacao.gravar(1, corpo({ transacoes: trans([8, 1]) }), { filiais: [1] });
		expect(itensGravados()).toEqual(['8/1', '6/2']);
		b.executar.mockClear();
		await t.gravacao.gravar(1, corpo({ transacoes: trans() }), { filiais: [1] });
		expect(itensGravados()).toEqual(['6/2']);
	});

	test('gravar: transação de empresa não liberada é recusada', async () => {
		await expect(t.gravacao.gravar(0, corpo({ transacoes: trans([5, 1], [6, 2]) }), { filiais: [1] })).rejects.toMatchObject({ status: 422, message: 'Transações: 6 de empresa não liberada para você.' });
		expect(b.executar).not.toHaveBeenCalled();
	});

	test('gravar: com ocultas não vira de uma empresa nem geral, e a mensagem não diz quais são', async () => {
		guardar(1, { transacoes: trans([5, 1], [6, 2]) });
		for (const mudanca of [{ empresa: 1, transacoes: trans([5, 1]) }, { transacoes: { tipo: 'G' } }]) {
			const erro = await t.gravacao.gravar(1, corpo(mudanca), { filiais: [1] }).catch((e) => e);
			expect(erro).toMatchObject({ status: 422, message: expect.stringContaining('1 transação de empresa não liberada') });
			expect(erro.message).not.toMatch(/\b6\b|empresa 2/);
		}
		expect(b.executar).not.toHaveBeenCalled();
	});

	test('excluir: recusa a regra com ocultas; supervisor exclui', async () => {
		guardar(1, { transacoes: trans([5, 1], [6, 2]) });
		await expect(t.gravacao.excluir([1], { filiais: [1] })).rejects.toMatchObject({ status: 422, message: expect.stringContaining('1 - REGRA') });
		expect(b.executar).not.toHaveBeenCalled();
		expect(await t.gravacao.excluir([1])).toHaveLength(1);
	});
});

describe('IBS/CBS: a empresa da transação vem do cadastro', () => {
	beforeEach(() => preparar(TELAS[1]));

	test('transação de outra empresa mandada como se fosse da liberada (ou sem empresa) é recusada', async () => {
		for (const filial of [1, 0]) {
			await expect(tela.gravacao.gravar(0, corpo({ transacoes: trans([6, filial]) }), { filiais: [1] })).rejects.toMatchObject({ status: 422, message: expect.stringContaining('não liberada') });
		}
		expect(b.executar).not.toHaveBeenCalled();
	});

	test('item antigo gravado sem empresa conta como oculto pela empresa do cadastro', async () => {
		guardar(1, { transacoes: trans([5, 1], [6, 2]) });
		banco[1].itens.forEach((x) => { x.filial = 0; });
		expect((await tela.consulta.ler(1, null, { filiais: [1] })).transacoes).toMatchObject({ ocultas: 1, itens: [{ codigo: 5 }] });
	});
});
