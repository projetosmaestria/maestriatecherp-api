/*
 * Visibilidade do relatório de ordens de serviço (controllers/vendas/pedido_venda_relatorio.js), sem banco: as duas fases
 * conforme as permissões, os registros de outros vendedores/técnicos, a margem e o filtro "Vendedor / técnico".
 * Rodar: npx jest test/vendas/relatorio_ordens_servico
 */
const mockSql = [];
let mockPermissoes;
jest.mock('../../databases/sq_principal', () => ({
	query: async (sql, o = {}) => { mockSql.push({ sql, valores: o.replacements || {} }); return /COUNT\(\*\) total/.test(sql) ? [{ total: 0 }] : []; },
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'), verificarDecodificarPk: (v) => v, verificarPermissao: async (codigo) => mockPermissoes === 'todas' || mockPermissoes.includes(codigo),
}));
jest.mock('../../utils/filiais_usuario', () => ({ ...jest.requireActual('../../utils/filiais_usuario'), permitidas: async () => [1] }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({ ...jest.requireActual('../../controllers/vendas/pedido_venda_parametros'), visibilidade: async () => ' AND c.FILIAL IN (1)' }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste' }));

const { relatorio } = require('../../controllers/vendas/pedido_venda_relatorio');

const pedir = async (permissoes, query = {}) => {
	mockPermissoes = permissoes;
	mockSql.length = 0;
	const r = { status: 200, corpo: null };
	const res = { headersSent: false, status(s) { r.status = s; return this; }, json(c) { r.corpo = c; return this; } };
	await relatorio({ userId: 9, query: { tela: 'os', situacao: 'todas', ...query } }, res);
	return { ...r, consulta: mockSql.find((x) => /FROM teste_principal\.cad_orca c/.test(x.sql)), linhas: mockSql.find((x) => /tecnico_nome/.test(x.sql)) };
};
const TUDO = ['017.04', '017.08', '017.13', '017.42', '017.47', '019.04', '019.09', '019.23', '019.26'];
const sem = (...p) => TUDO.filter((x) => !p.includes(x));

test('com tudo liberado entram as duas fases, só de OS e só das empresas liberadas', async () => {
	const r = await pedir(TUDO);
	expect(r.status).toBe(200);
	expect(r.corpo.outros_vendedores).toBe(true);
	expect(r.consulta.valores.tipos).toEqual(['3']);
	expect(r.consulta.sql).toContain('c.FILIAL IN (1)');
	expect(r.consulta.sql).not.toMatch(/:usuario|:relUsuario/);
	expect(r.linhas.sql).toMatch(/tipos_os tos/);
});
test('sem 017.08 não gera; sem consultar nenhuma das fases também não', async () => {
	expect((await pedir(sem('017.08'))).status).toBe(403);
	const r = await pedir(sem('017.04', '019.04'));
	expect(r.status).toBe(403);
	expect(r.corpo.message).toMatch(/017\.04.*019\.04/);
	expect(r.consulta).toBeUndefined();
});
test('cada fase só entra com a permissão de consulta dela', async () => {
	const todas = (await pedir(TUDO)).consulta.sql;
	const abertas = (await pedir(sem('019.04'))).consulta.sql;
	const pedidos = (await pedir(sem('017.04'))).consulta.sql;
	expect(abertas.length).toBeLessThan(todas.length);
	expect(pedidos.length).toBeLessThan(todas.length);
	expect(abertas).not.toBe(pedidos);
});
test('relatório de outros vendedores: quem consulta as que viraram pedido precisa também da 019.26', async () => {
	const r = await pedir(sem('019.26'));
	expect(r.corpo.outros_vendedores).toBe(false);
	expect(r.consulta.sql).toMatch(/c\.VENDEDOR = :relUsuario OR c\.TECNICO_EXECUCAO_OS_ID = :relUsuario/);
	expect(r.consulta.valores.relUsuario).toBe(9);
	expect((await pedir(sem('019.04', '019.26'))).corpo.outros_vendedores).toBe(true);
	expect((await pedir(sem('017.47'))).corpo.outros_vendedores).toBe(false);
});
test('margem: 017.42 e, para quem consulta as que viraram pedido, 019.23', async () => {
	expect((await pedir(sem('017.42'), { margem: 'S' })).status).toBe(403);
	const r = await pedir(sem('019.23'), { margem: 'S' });
	expect(r.status).toBe(403);
	expect(r.corpo.message).toContain('019.23');
	expect((await pedir(sem('019.04', '019.23'), { margem: 'S' })).status).toBe(200);
});
test('vendedor / técnico: acha o vendedor, os técnicos da OS e os vinculados a ela', async () => {
	const r = await pedir('todas', { vendedor: '9' });
	expect(r.consulta.sql).toMatch(/c\.VENDEDOR = :vendedor OR c\.TECNICO_EXECUCAO_OS_ID = :vendedor.*vend_orca vo/);
	expect(r.consulta.valores.vendedor).toBe(9);
});
test('orçamentos não mudaram: sem técnico, sem tipo de OS e o vendedor é só o vendedor', async () => {
	const r = await pedir('todas', { tela: 'orcamentos', vendedor: '9' });
	expect(r.status).toBe(200);
	expect(r.linhas).toBeUndefined();
	expect(r.consulta.sql).toContain('c.VENDEDOR = :vendedor');
	expect(r.consulta.sql).not.toContain('vend_orca');
});
