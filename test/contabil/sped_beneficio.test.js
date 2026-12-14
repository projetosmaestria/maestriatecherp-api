/*
 * Testes do cadastro do indicador de benefício do SPED Fiscal (controllers/contabil/sped_beneficio.js e
 * services/contabil/sped_beneficio.js), com a tabela sped_ajuste_beneficio em memória (consultas por mock):
 *   - 403 sem a 692.0x; 422 (código, UF, indicador, descrição); 409 com código repetido e com a tabela ainda não
 *     criada; 404 com código inexistente e exclusão em lote tudo ou nada; auditoria na inclusão, alteração e exclusão.
 * A tabela não é por empresa (o código do ajuste já traz a UF), então não há filtro de filial.
 * Rodar: npx jest test/contabil/sped_beneficio
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${String(v).replace(/'/g, "''")}'` }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined,
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');

let tabela;
let existeTabela;
async function consulta(sql, { replacements: r = {} } = {}) {
	if (/information_schema\.TABLES/.test(sql)) return [{ n: existeTabela ? 1 : 0 }];
	if (/WHERE b\.COD_AJ = :codigo/.test(sql)) {
		return tabela.filter((b) => b.COD_AJ === r.codigo).map((b) => ({ cod_aj: b.COD_AJ, indicador: b.IND_BENEFICIO, descricao: b.DESCRICAO, data_alteracao: b.DATA_ALTERACAO, usuario: 'Fulano' }));
	}
	if (/INSERT INTO sped_ajuste_beneficio/.test(sql)) { tabela.push({ COD_AJ: r.codigo, IND_BENEFICIO: r.indicador, DESCRICAO: r.descricao, DATA_ALTERACAO: r.agora, LIG_ID_USUARIO: r.usuario }); return [0, 1]; }
	if (/UPDATE sped_ajuste_beneficio SET/.test(sql)) {
		Object.assign(tabela.find((b) => b.COD_AJ === r.codigo), { COD_AJ: r.novo, IND_BENEFICIO: r.indicador, DESCRICAO: r.descricao, DATA_ALTERACAO: r.agora, LIG_ID_USUARIO: r.usuario });
		return [0, 1];
	}
	if (/DELETE FROM sped_ajuste_beneficio/.test(sql)) { tabela = tabela.filter((b) => !r.codigos.includes(b.COD_AJ)); return [0, 1]; }
	if (/SELECT COUNT\(\*\) total FROM sped_ajuste_beneficio/.test(sql)) return [{ total: tabela.length }];
	if (/FROM sped_ajuste_beneficio b/.test(sql)) return tabela.map((b) => ({ cod_aj: b.COD_AJ, indicador: b.IND_BENEFICIO, descricao: b.DESCRICAO }));
	return [];
}

function resposta() {
	const res = { statusCode: 200 };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (b) => { res.body = b; return res; };
	return res;
}
const req = (x = {}) => ({ userId: 7, headers: {}, query: {}, params: {}, body: {}, ...x });
let ctrl;

beforeEach(() => {
	jest.isolateModules(() => { ctrl = require('../../controllers/contabil/sped_beneficio'); }); // cache da conferência da tabela
	tabela = [];
	existeTabela = true;
	principal.query.mockReset();
	principal.query.mockImplementation(consulta);
	helper.verificarPermissao.mockReset();
	helper.verificarPermissao.mockResolvedValue(true);
	auditoria.registrar.mockClear();
});

describe('indicador de benefício do SPED Fiscal', () => {
	test('inclui (código em maiúsculas), altera só o indicador e exclui, com auditoria', async () => {
		const c = resposta();
		await ctrl.create(req({ body: { cod_aj: 'pr020211', indicador: '1', descricao: 'Crédito presumido' } }), c);
		expect(c.statusCode).toBe(201);
		expect(c.body).toMatchObject({ cod_aj: 'PR020211', uf: 'PR', tipo: 'A', indicador: '1' });
		expect(tabela[0]).toMatchObject({ COD_AJ: 'PR020211', IND_BENEFICIO: '1', LIG_ID_USUARIO: 7 });
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tabela: 'sped_ajuste_beneficio', acao: 'I', registroId: 'PR020211' }));
		const u = resposta();
		await ctrl.update(req({ params: { id: 'PR020211' }, body: { indicador: '9' } }), u);
		expect(u.statusCode).toBe(200);
		expect(tabela[0]).toMatchObject({ IND_BENEFICIO: '9', DESCRICAO: 'Crédito presumido' });
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', registroId: 'PR020211' }));
		const d = resposta();
		await ctrl.delete(req({ params: { id: 'PR020211' } }), d);
		expect(d.statusCode).toBe(200);
		expect(tabela).toHaveLength(0);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 'PR020211' }));
	});

	test('403 sem a permissão de cada ação', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const casos = [['index', '692.01'], ['read', '692.01'], ['create', '692.02'], ['update', '692.03'], ['delete', '692.04']];
		for (const [f, codigo] of casos) {
			const r = resposta();
			await ctrl[f](req({ params: { id: 'PR020211' }, body: { cod_aj: 'PR020211', indicador: '0' } }), r);
			expect(r.statusCode).toBe(403);
			expect(r.body.permissao).toBe(codigo);
			expect(r.body.message).toMatch(/692 - Creditos ICMS\/ICMSST\/IPI/);
		}
		expect(tabela).toHaveLength(0);
	});

	test('422 com todos os problemas', async () => {
		const r = resposta();
		await ctrl.create(req({ body: { cod_aj: 'XX0202', indicador: '5', descricao: 'a'.repeat(300) } }), r);
		expect(r.statusCode).toBe(422);
		expect(r.body.erros).toHaveLength(3);
		const uf = resposta();
		await ctrl.create(req({ body: { cod_aj: 'XX020211', indicador: '0' } }), uf);
		expect(uf.statusCode).toBe(422);
		expect(uf.body.message).toMatch(/sigla de uma UF/);
		expect(tabela).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('409 com código repetido (inclusive ao trocar o código) e com a tabela ainda não criada', async () => {
		await ctrl.create(req({ body: { cod_aj: 'PR020211', indicador: '0' } }), resposta());
		await ctrl.create(req({ body: { cod_aj: 'PR10000001', indicador: '2' } }), resposta());
		const r = resposta();
		await ctrl.create(req({ body: { cod_aj: 'PR020211', indicador: '1' } }), r);
		expect(r.statusCode).toBe(409);
		const t = resposta();
		await ctrl.update(req({ params: { id: 'PR10000001' }, body: { cod_aj: 'PR020211' } }), t);
		expect(t.statusCode).toBe(409);
		jest.isolateModules(() => { ctrl = require('../../controllers/contabil/sped_beneficio'); });
		existeTabela = false;
		const s = resposta();
		await ctrl.index(req(), s);
		expect(s.statusCode).toBe(409);
		expect(s.body.message).toMatch(/4\.4\.0\.9/);
	});

	test('404 com código inexistente; exclusão em lote tudo ou nada', async () => {
		await ctrl.create(req({ body: { cod_aj: 'PR020211', indicador: '0' } }), resposta());
		const s = resposta();
		await ctrl.read(req({ params: { id: 'SP000001' } }), s);
		expect(s.statusCode).toBe(404);
		const d = resposta();
		await ctrl.delete(req({ params: { id: 'PR020211,SP000001' } }), d);
		expect(d.statusCode).toBe(404);
		expect(tabela).toHaveLength(1);
	});

	test('listagem: somente_total e filtro avançado inválido 422', async () => {
		await ctrl.create(req({ body: { cod_aj: 'PR020211', indicador: '0' } }), resposta());
		const t = resposta();
		await ctrl.index(req({ query: { somente_total: '1' } }), t);
		expect(t.body).toEqual({ total: 1 });
		const a = resposta();
		await ctrl.index(req({ query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } }), a);
		expect(a.statusCode).toBe(422);
	});
});
