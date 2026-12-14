/*
 * Testes do cadastro de regras de crédito do SPED Fiscal (controllers/contabil/sped_creditos.js e
 * services/contabil/sped_creditos.js), com a tabela sped_fiscal_creditos em memória (consultas por mock):
 *   - 403 sem a 692.0x com o caminho; 422 com a lista dos problemas (três créditos marcados, transação de saída,
 *     série de outra empresa, CFOP inválido); 409 com a regra repetida; 404 com empresa não liberada (incluir, abrir,
 *     excluir); exclusão em lote tudo ou nada; auditoria na inclusão, alteração e exclusão.
 * Rodar: npx jest test/contabil/sped_creditos
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${String(v).replace(/'/g, "''")}'` }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined,
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(),
	verificarCodificarPk: (n) => `h${n}`,
	verificarDecodificarPk: (v) => String(v).replace(/^h/, ''),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(), condicao: jest.fn(async () => '') }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const ctrl = require('../../controllers/contabil/sped_creditos');

/* ---------------- banco em memória */
const TRANSACOES = [
	{ FILIAL: 1, CODIGO: 2, NOME: 'Compra para revenda', ENT_SAI: 'E', SERIE1: 1, SERIE2: 3, CFOP01: 10 },
	{ FILIAL: 1, CODIGO: 5, NOME: 'Venda', ENT_SAI: 'S', SERIE1: 1, CFOP01: 20 },
	{ FILIAL: 2, CODIGO: 2, NOME: 'Compra filial 2', ENT_SAI: 'E', SERIE1: 4, CFOP01: 10 },
];
const SERIES = [{ CODIGO: 1, FILIAL: 1 }, { CODIGO: 3, FILIAL: 1 }, { CODIGO: 4, FILIAL: 2 }];
const CFOPS = [{ CODIGO: 10, CFOP: '102' }, { CODIGO: 11, CFOP: '556' }, { CODIGO: 20, CFOP: '102' }];
let tabela;
let proximo;

function linhaLida(c) {
	const t = TRANSACOES.find((x) => x.FILIAL === c.FILIAL && x.CODIGO === c.ID_TRANSACAO);
	const s = SERIES.find((x) => x.CODIGO === c.ID_SERIE);
	return {
		id: c.ID, filial: c.FILIAL, empresa: `Empresa ${c.FILIAL}`, transacao: c.ID_TRANSACAO, transacao_nome: t ? t.NOME : null,
		serie: c.ID_SERIE, serie_nome: s ? `Série ${s.CODIGO}` : null, modelo: '55', cfop: c.CFOP, cfop_descricao: 'Compra',
		creditar_icms: c.CREDITAR_ICMS, creditar_icmsst: c.CREDITAR_ICMSST, creditar_ipi: c.CREDITAR_IPI,
		icmsst_outras_despesas: c.CREDITAR_ICMSST_OUTRAS_DESPESAS, ipi_outras_despesas: c.CREDITAR_IPI_OUTRAS_DESPESAS,
		serie_na_transacao: 'S', cfop_na_transacao: 'S', transacao_existe: t ? t.CODIGO : null, serie_existe: s ? s.CODIGO : null,
	};
}

async function consulta(sql, { replacements: r = {} } = {}) {
	if (/^SELECT FILIAL FROM empresas WHERE FILIAL = :filial/.test(sql)) return [1, 2].includes(r.filial) ? [{ FILIAL: r.filial }] : [];
	if (/FROM transacoes WHERE FILIAL = :filial AND CODIGO = :codigo/.test(sql)) return TRANSACOES.filter((t) => t.FILIAL === r.filial && t.CODIGO === r.codigo);
	if (/SELECT 1 ok FROM .*regras_cfop WHERE CODIGO IN/.test(sql)) return CFOPS.filter((c) => r.codigos.includes(c.CODIGO) && c.CFOP === r.sufixo).map(() => ({ ok: 1 }));
	if (/SELECT CODIGO FROM series WHERE CODIGO = :codigo AND FILIAL = :filial/.test(sql)) return SERIES.filter((s) => s.CODIGO === r.codigo && s.FILIAL === r.filial);
	if (/SELECT CODIGO FROM .*regras_cfop WHERE CFOP = :sufixo/.test(sql)) return CFOPS.filter((c) => c.CFOP === r.sufixo);
	if (/SELECT ID FROM sped_fiscal_creditos WHERE FILIAL = :filial/.test(sql)) {
		return tabela.filter((c) => c.FILIAL === r.filial && c.ID_TRANSACAO === r.transacao && c.ID_SERIE === r.serie && c.CFOP.replace('.', '') === r.cfop && c.ID !== r.codigo);
	}
	if (/INSERT INTO sped_fiscal_creditos/.test(sql)) {
		const id = proximo++;
		tabela.push({ ID: id, FILIAL: r.filial, ID_TRANSACAO: r.transacao, ID_SERIE: r.serie, CFOP: r.cfop, CREDITAR_ICMS: r.icms, CREDITAR_ICMSST: r.st,
			CREDITAR_IPI: r.ipi, CREDITAR_ICMSST_OUTRAS_DESPESAS: r.stOutras, CREDITAR_IPI_OUTRAS_DESPESAS: r.ipiOutras });
		return [id, 1];
	}
	if (/UPDATE sped_fiscal_creditos SET/.test(sql)) {
		const c = tabela.find((x) => x.ID === r.codigo);
		Object.assign(c, { FILIAL: r.filial, ID_TRANSACAO: r.transacao, ID_SERIE: r.serie, CFOP: r.cfop, CREDITAR_ICMS: r.icms, CREDITAR_ICMSST: r.st,
			CREDITAR_IPI: r.ipi, CREDITAR_ICMSST_OUTRAS_DESPESAS: r.stOutras, CREDITAR_IPI_OUTRAS_DESPESAS: r.ipiOutras });
		return [0, 1];
	}
	if (/DELETE FROM sped_fiscal_creditos WHERE ID IN/.test(sql)) { tabela = tabela.filter((c) => !r.codigos.includes(c.ID)); return [0, 1]; }
	if (/WHERE c\.ID = :codigo/.test(sql)) return tabela.filter((c) => c.ID === r.codigo).map(linhaLida);
	if (/SELECT COUNT\(\*\) total FROM sped_fiscal_creditos/.test(sql)) return [{ total: tabela.length }];
	if (/FROM sped_fiscal_creditos c/.test(sql)) return tabela.map(linhaLida);
	return [];
}

function resposta() {
	const res = { statusCode: 200 };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (b) => { res.body = b; return res; };
	return res;
}
const req = (x = {}) => ({ userId: 7, headers: {}, query: {}, params: {}, body: {}, ...x });
const regra = (extra = {}) => ({ filial: 1, transacao: 2, serie: 1, cfop: '1102', creditar_icms: 'S', creditar_icmsst: 'N', creditar_ipi: 'N', ...extra });

beforeEach(() => {
	tabela = [];
	proximo = 1;
	principal.query.mockReset();
	principal.query.mockImplementation(consulta);
	helper.verificarPermissao.mockReset();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.liberada.mockReset();
	filiais.liberada.mockResolvedValue(true);
	auditoria.registrar.mockClear();
});

describe('regras de crédito do SPED Fiscal', () => {
	test('inclui (CFOP 1102 vira 1.102), lê, altera e exclui com auditoria', async () => {
		const c = resposta();
		await ctrl.create(req({ body: regra() }), c);
		expect(c.statusCode).toBe(201);
		expect(c.body).toMatchObject({ numero: 1, cfop: '1.102', creditar_icms: 'S', creditar_ipi: 'N', avisos: [] });
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tabela: 'sped_fiscal_creditos', acao: 'I', registroId: 1 }));
		const u = resposta();
		await ctrl.update(req({ params: { id: 'h1' }, body: regra({ creditar_ipi: 'S', creditar_icms: 'N' }) }), u);
		expect(u.statusCode).toBe(200);
		expect(tabela[0]).toMatchObject({ CREDITAR_ICMS: 'N', CREDITAR_IPI: 'S' });
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
			acao: 'A', antes: expect.objectContaining({ creditar_ipi: 'N' }), depois: expect.objectContaining({ creditar_ipi: 'S' }),
		}));
		const d = resposta();
		await ctrl.delete(req({ params: { id: 'h1' } }), d);
		expect(d.statusCode).toBe(200);
		expect(tabela).toHaveLength(0);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 1 }));
	});

	test('403 sem a permissão de cada ação, com o caminho', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const casos = [['index', '692.01'], ['read', '692.01'], ['opcoes', '692.01'], ['create', '692.02'], ['update', '692.03'], ['delete', '692.04']];
		for (const [f, codigo] of casos) {
			const r = resposta();
			await ctrl[f](req({ params: { id: 'h1' }, body: regra() }), r);
			expect(r.statusCode).toBe(403);
			expect(r.body.permissao).toBe(codigo);
			expect(r.body.message).toMatch(/692 - Creditos ICMS\/ICMSST\/IPI/);
		}
		expect(tabela).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('422 com todos os problemas numa resposta', async () => {
		const tudo = resposta();
		await ctrl.create(req({ body: regra({ creditar_icmsst: 'S', creditar_ipi: 'S' }) }), tudo);
		expect(tudo.statusCode).toBe(422);
		expect(tudo.body.message).toMatch(/Desmarque pelo menos um dos créditos/);
		const saida = resposta();
		await ctrl.create(req({ body: regra({ transacao: 5, serie: 4, cfop: '5102' }) }), saida);
		expect(saida.statusCode).toBe(422);
		expect(saida.body.erros).toEqual(expect.arrayContaining([
			expect.stringMatching(/não é de entrada/), expect.stringMatching(/série 4 não existe na empresa 1/), expect.stringMatching(/CFOP 5102 inválido/),
		]));
		const vazio = resposta();
		await ctrl.create(req({ body: { filial: 1 } }), vazio);
		expect(vazio.statusCode).toBe(422);
		expect(vazio.body.erros).toHaveLength(4); // sem os créditos, o padrão marca os três
		expect(tabela).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('409 com a regra repetida (empresa, transação, série e CFOP)', async () => {
		await ctrl.create(req({ body: regra() }), resposta());
		const r = resposta();
		await ctrl.create(req({ body: regra({ cfop: '1.102', creditar_icms: 'N', creditar_ipi: 'S' }) }), r);
		expect(r.statusCode).toBe(409);
		expect(r.body.existente).toBe('h1');
		expect(tabela).toHaveLength(1);
	});

	test('série e CFOP fora da transação gravam com aviso', async () => {
		const r = resposta();
		await ctrl.create(req({ body: regra({ cfop: '1556' }) }), r);
		expect(r.statusCode).toBe(201);
		expect(r.body.avisos).toEqual([expect.stringMatching(/CFOP 1\.556 não está entre os CFOPs da transação/)]);
	});

	test('empresa não liberada: 404 ao incluir, abrir e excluir (tudo ou nada)', async () => {
		await ctrl.create(req({ body: regra() }), resposta());
		await ctrl.create(req({ body: regra({ filial: 2, serie: 4 }) }), resposta());
		expect(tabela).toHaveLength(2);
		filiais.liberada.mockImplementation(async (r, f) => Number(f) === 1);
		const c = resposta();
		await ctrl.create(req({ body: regra({ filial: 2, serie: 4, cfop: '2102' }) }), c);
		expect(c.statusCode).toBe(404);
		const s = resposta();
		await ctrl.read(req({ params: { id: 'h2' } }), s);
		expect(s.statusCode).toBe(404);
		const d = resposta();
		await ctrl.delete(req({ params: { id: 'h1,h2' } }), d);
		expect(d.statusCode).toBe(404);
		expect(d.body.message).toMatch(/Nada foi excluído/);
		expect(tabela).toHaveLength(2);
	});

	test('listagem: somente_total e filtro avançado inválido 422', async () => {
		await ctrl.create(req({ body: regra() }), resposta());
		const t = resposta();
		await ctrl.index(req({ query: { somente_total: '1' } }), t);
		expect(t.body).toEqual({ total: 1 });
		const l = resposta();
		await ctrl.index(req({ query: {} }), l);
		expect(l.body.data[0]).toMatchObject({ codigo: 'h1', transacao_nome: '2 - Compra para revenda', fora_da_transacao: 'N' });
		const a = resposta();
		await ctrl.index(req({ query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } }), a);
		expect(a.statusCode).toBe(422);
	});
});
