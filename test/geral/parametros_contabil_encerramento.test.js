/*
 * Parâmetros do encerramento contábil (Empresas > Parâmetros da empresa > Contábil: encerramento), gravados em
 * contabil_parametros e contabil_estrutura. Sem banco. Rodar: npx jest test/geral/parametros_contabil_encerramento
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', banco: (n) => `x_${n}`, config: () => '', multiEmpresa: () => false }));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn() }));

const principal = require('../../databases/sq_principal');
const b = require('../../services/fiscal/dfe/banco');
const { todos, ASSUNTOS } = require('../../utils/parametros_catalogo');
const doc = require('../../services/parametro/documento_parametros');
const cadastro = require('../../services/fiscal/darf_cbs/parametros');

const cat = todos('empresa');
const banco = ({ estrutura = [], primeira = [{ id: 1 }] } = {}) => principal.query.mockImplementation(async (sql) => {
	if (/SHOW COLUMNS.*contabil_estrutura/.test(sql)) return ['ID', 'FILIAL', 'TIPO_COMPETENCIA', 'MASCARA'].map((Field) => ({ Field }));
	if (/SHOW COLUMNS/.test(sql)) return Object.values(ASSUNTOS.contabil_encerramento.empresa).map((c) => ({ Field: c.coluna }));
	if (/SELECT ID id/.test(sql)) return primeira;
	if (/^SELECT.*contabil_estrutura/.test(sql)) return estrutura;
	return [];
});
const escritas = () => principal.query.mock.calls.map(([s]) => s).filter((s) => /^(INSERT|UPDATE)/.test(s));
beforeEach(() => principal.query.mockReset());

test('ler: a linha da empresa vale; sem ela, a geral (FILIAL 0); sem nenhuma, mensal', async () => {
	banco({ estrutura: [{ filial: 0, contabil_tipo_competencia: 'A' }, { filial: 1, contabil_tipo_competencia: 'M' }] });
	const de = await doc.ler(cat, [1, 2]);
	expect([de(1).contabil_tipo_competencia, de(2).contabil_tipo_competencia]).toEqual(['M', 'A']);
	banco();
	expect((await doc.ler(cat, 3))(3).contabil_tipo_competencia).toBe('M');
});

test('gravar: a linha nova da estrutura copia a primeira; tabela vazia usa os padrões', async () => {
	banco();
	await doc.gravar(cat, { contabil_tipo_competencia: 'A' }, 2);
	expect(escritas()).toEqual([
		'INSERT INTO x_principal.contabil_estrutura (FILIAL, `TIPO_COMPETENCIA`, `MASCARA`) SELECT :filial, `TIPO_COMPETENCIA`, `MASCARA` FROM x_principal.contabil_estrutura WHERE ID = :id',
		'UPDATE x_principal.contabil_estrutura SET TIPO_COMPETENCIA = :contabil_tipo_competencia WHERE FILIAL = :filial',
	]);
	principal.query.mockClear();
	banco({ primeira: [] });
	await doc.gravar(cat, { contabil_tipo_competencia: 'A' }, 2);
	expect(escritas()[0]).toBe('INSERT INTO x_principal.contabil_estrutura (FILIAL) VALUES (:filial)');
});

test('conta: precisa existir, ser analítica, ativa e, no lucro ou prejuízo, não ser de resultado', async () => {
	const contas = { 1: { c: 1, k: '2.1', n: 'Lucros', s: 'A', t: 'L', a: 'S' }, 2: { c: 2, k: '2', n: 'PL', s: 'S', t: 'L', a: 'S' }, 3: { c: 3, k: '3.1', n: 'Receita', s: 'A', t: 'R', a: 'S' }, 4: { c: 4, k: '2.2', n: 'Velha', s: 'A', t: 'L', a: 'N' } };
	b.consultar.mockImplementation(async (sql, { codigo }) => (contas[codigo] ? [contas[codigo]] : []));
	const erro = async (chave, v) => (await cadastro.conferir(cat, { [chave]: v }, 1))[0];
	expect(await erro('contabil_conta_resultado', 1)).toBeUndefined();
	expect(await erro('contabil_conta_resultado', 2)).toContain('sintética');
	expect(await erro('contabil_conta_resultado', 3)).toContain('é de resultado');
	expect(await erro('contabil_conta_resultado', 4)).toContain('inativa');
	expect(await erro('contabil_conta_resultado', 9)).toContain('não existe');
	expect(await erro('contabil_conta_apuracao', 3)).toBeUndefined();
	const [a] = await cadastro.comOpcoes([{ empresa: [{ chave: 'k', tipo: 'cadastro', cadastro: 'conta_contabil' }] }], 1, { k: 1 });
	expect(a.empresa[0].opcoes).toEqual({ 0: 'Em branco', 1: '2.1 Lucros' });
});
