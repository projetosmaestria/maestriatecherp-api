/*
 * Testes do CIAP (services/contabil/ciap.js e controllers/contabil/ciap.js), com o banco simulado:
 *   - parcelas: 48 sem arredondar para cima, diferença na última, mês a mês desde a entrada, parcelas usadas preservadas;
 *   - datas, chave de acesso e o que falta para creditar;
 *   - 403 com o caminho (398 e 399), 404 com empresa não liberada, 422 com a lista de problemas, exclusão e crédito tudo
 *     ou nada, parcela usada travada, bem com parcela usada sem mudança de valor.
 * Rodar: npx jest test/contabil/ciap.test.js
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn((f) => f('t')), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined, porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); } }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarCodificarPk: (n) => `h${n}`, verificarDecodificarPk: (v) => String(v).replace(/^h/, '') }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(), condicao: jest.fn(async () => ' AND b.FILIAL IN (1)') }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const ciap = require('../../services/contabil/ciap');
const ctrl = require('../../controllers/contabil/ciap');

const BEM = { valor_icms: 1000, valor_difal: 0.5, total_parcelas: 48, data_entrada: '2026-11-15' };
const soma = (ps, c) => ps.reduce((s, p) => s + Math.round(p[c] * 100), 0);

describe('parcelas', () => {
	test('48 parcelas: a diferença de centavos fica na última', () => {
		const p = ciap.calcularParcelas(BEM);
		expect(p).toHaveLength(48);
		expect(p.slice(0, 47).every((x) => x.valor_icms === 20.83)).toBe(true);
		expect(p[47].valor_icms).toBe(20.99);
		expect(soma(p, 'valor_icms')).toBe(100000);
		expect(soma(p, 'valor_difal')).toBe(50);
	});
	test('a primeira é IM na data da entrada e as demais SI no dia 1º de cada mês', () => {
		const p = ciap.calcularParcelas(BEM);
		expect(p[0]).toMatchObject({ numero: 1, tipo: 'IM', data: '2026-11-15' });
		expect(p[1]).toMatchObject({ numero: 2, tipo: 'SI', data: '2026-12-01' });
		expect(p[2].data).toBe('2027-01-01');
		expect(p[47].data).toBe('2030-10-01');
	});
	test('parcelas usadas ficam como estão e a soma continua a do bem', () => {
		const usadas = [{ numero: 1, valor_icms: 30, valor_difal: 0 }, { numero: 2, valor_icms: 20.83, valor_difal: 0 }];
		const p = ciap.calcularParcelas(BEM, usadas);
		expect(p.map((x) => x.numero)).toEqual(Array.from({ length: 46 }, (_, i) => i + 3));
		expect(soma(p, 'valor_icms') + 5083).toBe(100000);
	});
	test('usadas acima do total nunca geram parcela negativa', () => {
		const p = ciap.calcularParcelas({ ...BEM, valor_icms: 10, total_parcelas: 3 }, [{ numero: 1, valor_icms: 9, valor_difal: 0 }]);
		expect(p.map((x) => x.valor_icms)).toEqual([0.5, 0.5]);
		expect(ciap.calcularParcelas({ ...BEM, valor_icms: 10, total_parcelas: 2 }, [{ numero: 1, valor_icms: 12, valor_difal: 0 }])[0].valor_icms).toBe(0);
	});
	test('todas usadas: nada a gerar', () => {
		expect(ciap.calcularParcelas({ ...BEM, total_parcelas: 1 }, [{ numero: 1, valor_icms: 1000, valor_difal: 0 }])).toEqual([]);
	});
});

test('datas, meses e chave de acesso', () => {
	expect(ciap.lerData('15/11/2026')).toBe('2026-11-15');
	expect(ciap.lerData('2026-02-30')).toBeNull();
	expect(ciap.lerData('')).toBeNull();
	expect(ciap.somarMeses('2026-11', 2)).toBe('2027-01');
	expect(ciap.fimDoMes('2028-02')).toBe('2028-02-29');
	expect(ciap.chaveValida('41261111222333000181550010000781031000990641')).toBe(true);
	expect(ciap.chaveValida('41261111222333000181550010000781031000990642')).toBe(false);
});

/* ------------------------------------------------------------------ banco simulado */
const LINHA = {
	id: 1, filial: 1, empresa: 'Exemplo', produto: 10, produto_existe: 10, produto_nome: 'Empilhadeira', codigo_bem: 'P10', nota: 5, numero_nf: 100, chave: '', serie: 1, fornecedor: 7, fornecedor_nome: 'Fornecedor',
	data_emissao: '2026-11-03', data_entrada: '2026-11-05', item: 1, quantidade: 1, unidade: 'UN', valor_icms: 480, valor_difal: 0, total_parcelas: 48, creditar: 'N', plano: 20, plano_existe: 20, plano_nome: 'Máquinas', plano_conta: 3,
	centro: 2, centro_existe: 2, centro_nome: 'Depósito', geradas: 0, usadas: 0, apropriado: 0, situacao: 'N',
};
let bens;
let movs;
let gravados;
async function consulta(sql, { replacements: r = {} } = {}) {
	if (/^\s*(INSERT|UPDATE|DELETE)/.test(sql)) { gravados.push({ sql, r }); return [99, 1]; }
	if (/SELECT b\.ID bem FROM/.test(sql)) return movs.filter((m) => m.id === r.id).map((m) => ({ bem: m.bem }));
	if (/m\.NUM_PARC numero/.test(sql)) return movs.filter((m) => m.bem === r.id);
	if (/b\.CHAVE_NFE = :chave OR/.test(sql)) return [];
	if (/WHERE b\.ID IN \(:ids\)/.test(sql)) return bens.filter((b) => r.ids.includes(b.id) && b.filial === 1);
	if (/WHERE b\.ID = :id$/.test(sql)) return bens.filter((b) => b.id === r.id);
	if (/plano_financeiro WHERE CODIGO/.test(sql)) return [{ CODIGO: r.c, TIPO_CONTA: r.c === 21 ? 'P' : 'A', ID_CODIGO_CONTABIL: 3 }];
	if (/cad_nf WHERE/.test(sql)) return [{ CODIGO: 5, NUMERO_NF: 100 }];
	if (/WHERE (CODIGO|FILIAL) = :c/.test(sql)) return [{ CODIGO: r.c }];
	return [];
}
const mov = (m) => ({ data: '2026-11-05', tipo: 'IM', numero: 1, valor_icms: 10, valor_difal: 0, tributadas: null, exportacao: null, total_saidas: null, indice: null, geracao: 'S', id_sped: 0, id_geracao: null, nota: 5, numero_nf: 100, bem: 1, ...m });

async function chamar(metodo, { body, params = {}, query = {} } = {}) {
	const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(c) { this.corpo = c; return this; } };
	await ctrl[metodo]({ userId: 1, body, params, query, headers: {} }, res);
	return res;
}

beforeEach(() => {
	jest.clearAllMocks();
	bens = [{ ...LINHA }];
	movs = [];
	gravados = [];
	principal.query.mockImplementation(consulta);
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.liberada.mockImplementation(async (req, f) => f === 1);
});

test.each([['index', '398.01'], ['create', '398.02'], ['update', '398.03'], ['delete', '398.04'], ['creditar', '398.03'], ['sincronizar', '398.02'], ['parcelaDuplicar', '399.02'], ['parcelaUpdate', '399.03'],
	['parcelaDelete', '399.04'], ['baixar', '399.02'], ['desfazerBaixa', '399.04'], ['indice', '399.03']])('%s sem a %s responde 403 com o caminho', async (metodo, codigo) => {
	helper.verificarPermissao.mockResolvedValue(false);
	const r = await chamar(metodo, { params: { id: 'h1' }, body: {} });
	expect(r.statusCode).toBe(403);
	expect(r.corpo.permissao).toBe(codigo);
	expect(r.corpo.message).toContain(`(${codigo})`);
	expect(gravados).toHaveLength(0);
});

test('gerar parcelas: 399.05 para um bem, 399.06 para vários ou todos', async () => {
	helper.verificarPermissao.mockResolvedValue(false);
	expect((await chamar('gerar', { body: { codigos: ['h1'] } })).corpo.permissao).toBe('399.05');
	expect((await chamar('gerar', { body: { codigos: ['h1', 'h2'] } })).corpo.permissao).toBe('399.06');
	expect((await chamar('gerar', { body: { todos: true, filial: 1 } })).corpo.permissao).toBe('399.06');
});

test('bem de empresa não liberada responde 404', async () => {
	bens = [{ ...LINHA, filial: 2 }];
	expect((await chamar('read', { params: { id: 'h1' } })).statusCode).toBe(404);
	expect((await chamar('update', { params: { id: 'h1' }, body: {} })).statusCode).toBe(404);
	expect((await chamar('delete', { params: { id: 'h1' } })).statusCode).toBe(404);
	expect(gravados).toHaveLength(0);
});

test('inclusão vazia lista todos os problemas', async () => {
	const r = await chamar('create', { body: {} });
	expect(r.statusCode).toBe(422);
	expect(r.corpo.erros.length).toBeGreaterThan(8);
});

test('plano financeiro que não é do ativo é recusado', async () => {
	const r = await chamar('create', { body: { ...LINHA, plano: 21 } });
	expect(r.statusCode).toBe(422);
	expect(r.corpo.erros).toEqual(['O plano financeiro do bem precisa ser uma conta do ativo.']);
});

test('ativar o crédito é tudo ou nada e diz o que falta', async () => {
	bens.push({ ...LINHA, id: 2, codigo_bem: 'P11', centro: null, centro_existe: null });
	const r = await chamar('creditar', { body: { codigos: ['h1', 'h2'], creditar: 'S' } });
	expect(r.statusCode).toBe(422);
	expect(r.corpo.erros).toEqual(['P11 - Empilhadeira: informe o centro de custo.']);
	expect(gravados).toHaveLength(0);
});

test('ativar o crédito gera 48 parcelas e a baixa do fim da apropriação', async () => {
	const r = await chamar('creditar', { body: { codigos: ['h1'], creditar: 'S' } });
	expect(r.statusCode).toBe(200);
	expect(r.corpo.parcelas).toBe(48);
	const { linhas } = gravados.find((g) => /INSERT/.test(g.sql)).r;
	expect(linhas).toHaveLength(49);
	expect(linhas[48].slice(1, 4)).toEqual(['2030-10-31', 'BA', 0]);
	expect(auditoria.registrar).toHaveBeenCalledTimes(1);
});

test('exclusão com parcela usada: nada é excluído', async () => {
	bens.push({ ...LINHA, id: 2 });
	movs = [mov({ id: 50, id_geracao: 9 })];
	const r = await chamar('delete', { params: { id: 'h1,h2' } });
	expect(r.statusCode).toBe(409);
	expect(r.corpo.em_uso).toHaveLength(1);
	expect(gravados).toHaveLength(0);
});

test('com parcela usada, o valor não muda, mas o centro de custo muda', async () => {
	bens = [{ ...LINHA, creditar: 'S', geradas: 48, usadas: 1, situacao: 'A' }];
	const recusado = await chamar('update', { params: { id: 'h1' }, body: { valor_icms: 500 } });
	expect(recusado.statusCode).toBe(409);
	expect(recusado.corpo.campos).toEqual(['valor do ICMS']);
	expect((await chamar('update', { params: { id: 'h1' }, body: { centro: 3 } })).statusCode).toBe(200);
	expect(gravados.some((g) => /DELETE/.test(g.sql))).toBe(false);
});

test('parcela usada não é alterada nem excluída', async () => {
	movs = [mov({ id: 50, id_sped: 3 })];
	expect((await chamar('parcelaUpdate', { params: { id: '50' }, body: { valor_icms: 1 } })).statusCode).toBe(409);
	expect((await chamar('parcelaDelete', { params: { id: '50' } })).statusCode).toBe(409);
	expect(gravados).toHaveLength(0);
});

test('baixa: não antes da entrada nem de parcela já entregue; tira as parcelas seguintes', async () => {
	movs = [mov({ id: 50 }), mov({ id: 51, tipo: 'SI', numero: 2, data: '2026-12-01' }), mov({ id: 52, tipo: 'BA', numero: 0, data: '2030-10-31' })];
	expect((await chamar('baixar', { params: { id: 'h1' }, body: { tipo: 'PE', data: '2026-10-01' } })).statusCode).toBe(422);
	expect((await chamar('baixar', { params: { id: 'h1' }, body: { tipo: 'PE', data: '2026-11-20', apropriar: 'S' } })).statusCode).toBe(200);
	expect(gravados[0].r.tirar).toEqual([51, 52]);
	gravados = [];
	movs[1].id_geracao = 8;
	expect((await chamar('baixar', { params: { id: 'h1' }, body: { tipo: 'PE', data: '2026-11-20' } })).statusCode).toBe(409);
	expect(gravados).toHaveLength(0);
});
