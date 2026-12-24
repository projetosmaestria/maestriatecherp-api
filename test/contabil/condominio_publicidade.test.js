/*
 * Testes de Contábil > Condomínio e publicidade a receber (services/ e controllers/contabil/condominio_publicidade.js),
 * sem banco: posição no fim do mês e no mês corrente, colunas por empresa e total, regra do vencido igual à da Taxa de
 * inadimplência, saldo do título pago em parte, filtros, empresa não liberada, permissões 169.02 e 102.01 e a
 * restrição de visualização de Recebimentos.
 */
const mockEstado = { liberadas: null, permissoes: new Set(['169.02']), acesso: { permitido: true, todos: true }, executados: [] };
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async (c) => mockEstado.permissoes.has(c)) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async (req, f) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(f))),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', multiEmpresa: () => false }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => mockEstado.acesso),
	condicaoAcesso: jest.fn((a) => (a.todos ? '' : ' AND cr.VENDEDOR IN (7)')),
}));

const principal = require('../../databases/sq_principal');
const balancete = require('../../services/contabil/balancete');
const taxa = require('../../services/contabil/taxa_inadimplencia');
const condominio = require('../../services/contabil/condominio_publicidade');
const controller = require('../../controllers/contabil/condominio_publicidade');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const chamar = async (acao, query) => {
	const res = { statusCode: 200 };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (b) => { res.body = b; return res; };
	await controller[acao]({ userId: 1, query }, res);
	return res;
};

beforeEach(() => {
	Object.assign(mockEstado, { liberadas: null, permissoes: new Set(['169.02']), acesso: { permitido: true, todos: true }, executados: [] });
	jest.spyOn(balancete, 'hoje').mockReturnValue('2026-12-24');
	principal.query.mockReset();
	principal.query.mockImplementation(async (sql, { replacements: r = {} } = {}) => {
		const t = espaco(sql);
		mockEstado.executados.push({ sql: t, r });
		if (/FROM empresas WHERE FILIAL IN/.test(t)) return r.filiais.map((f) => ({ f, n: `Empresa ${f}` }));
		if (/GROUP BY cr\.FILIAL/.test(t)) return [{ f: 1, total: '1000.10', total_qtd: 3, vencido: '300.10', vencido_qtd: 1, a_vencer: '700.00', a_vencer_qtd: 2, antecipado: '50.00', antecipado_qtd: 1, vencido_12m: '100.00', vencido_12m_qtd: 1 }];
		if (/COUNT\(\*\) qtd/.test(t)) return [/VENDEDOR IN/.test(t) ? { qtd: 1, valor: 10 } : { qtd: 3, valor: 30 }];
		return [{ codigo: 5, filial: 1, documento: 'A1', parcela: 1, cliente: 9, cliente_nome: 'Loja Exemplo', competencia: '11/2026', vencimento: '2027-01-10', valor: 10, pago_em: null, dias: -17 }];
	});
});
afterEach(() => jest.restoreAllMocks());

describe('posição', () => {
	test('mês encerrado: último dia; mês corrente: hoje, com o que vence hoje a vencer', () => {
		expect(condominio.posicaoDo(202611, '2026-12-24')).toEqual({ p: 202611, de: 202512, fim_mes: '2026-11-30', limite: '2026-11-30', posicao: '2026-11-30' });
		expect(condominio.posicaoDo(202612, '2026-12-24')).toEqual({ p: 202612, de: 202601, fim_mes: '2026-12-31', limite: '2026-12-23', posicao: '2026-12-24' });
	});

	test('uma coluna por empresa mais o total; empresa sem títulos sai zerada', async () => {
		const r = await condominio.consultarPosicao({}, { filiais: '2,1', mes: '2026-11' });
		expect(r.empresas.map((e) => e.filial)).toEqual([1, 2]);
		expect(r.linhas.map((l) => l.tipo)).toEqual(['total', 'vencido', 'a_vencer', 'antecipado', 'vencido_12m']);
		expect(r.linhas[0]).toMatchObject({ valores: { 1: 1000.1, 2: 0 }, total: 1000.1, titulos: 3 });
		expect(r.data_posicao).toBe('2026-11-30');
	});
});

describe('regras das linhas', () => {
	test('o vencido usa as mesmas condições da Taxa de inadimplência', () => {
		const juntas = espaco(`cr.FILIAL IN (:filiais) AND IFNULL(cr.AGRUP_DESTINO, 0) = 0 AND cr.VENCIMENTO > '1900-01-01' AND ${condominio.condicao('vencido')}`);
		for (const parte of espaco(taxa.VENCIDO_NO_MES).split(' AND ')) expect(juntas).toContain(parte.replace(/^\(|\)$/g, ''));
		expect(condominio.condicao('vencido_12m')).toContain(taxa.COMPETENCIA_TITULO);
	});

	test('o saldo do título pago em parte vale desde o título de origem', () => {
		const c = espaco(condominio.condicao('a_vencer'));
		expect(c).toMatch(/cr\.DATA_LANCAMENTO <= :fim_mes OR cr\.AGRUP_ORIGEM > 0 OR EXISTS/);
		expect(c).toMatch(/o\.PARCIAL = 'S'/);
	});

	test('o antecipado fica fora do total', () => {
		expect(condominio.condicao('total')).not.toContain(condominio.condicao('antecipado'));
		expect(condominio.condicao('antecipado')).toMatch(/VENCIMENTO > :posicao.*DATA_PGTO <= :fim_mes/);
	});
});

describe('controller', () => {
	test('sem 169.02 responde 403 sem consultar', async () => {
		mockEstado.permissoes = new Set();
		for (const acao of ['index', 'opcoes', 'titulos']) {
			const r = await chamar(acao, { filiais: '1' });
			expect(r.statusCode).toBe(403);
			expect(r.body.permissao).toBe('169.02');
		}
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('filtros: sem empresa, empresa não liberada, mês futuro e linha inexistente respondem 422', async () => {
		mockEstado.liberadas = [1];
		expect((await chamar('index', {})).body.erros[0]).toMatch(/ao menos uma empresa/);
		expect((await chamar('index', { filiais: '1,2' })).body.message).toMatch(/empresa 2 não está liberada/);
		const futuro = await chamar('index', { filiais: '1', mes: '2027-01' });
		expect(futuro.statusCode).toBe(422);
		expect(futuro.body.erros).toEqual(['O mês não pode ser depois do mês atual.']);
		expect((await chamar('index', { filiais: '1', mes: 'abc' })).body.erros).toEqual(['Informe o mês (mm/aaaa).']);
		expect((await chamar('titulos', { filiais: '1', tipo: 'x; DROP' })).statusCode).toBe(422);
		expect(mockEstado.executados).toHaveLength(0);
	});

	test('títulos: sem 102.01 responde 403; com acesso restrito conta os ocultos', async () => {
		mockEstado.acesso = { permitido: false };
		expect((await chamar('titulos', { filiais: '1', tipo: 'total' })).body.permissao).toBe('102.01');
		mockEstado.acesso = { permitido: true, todos: false };
		const r = await chamar('titulos', { filiais: '1', mes: '2026-12', tipo: 'a_vencer' });
		expect(r.statusCode).toBe(200);
		expect(r.body).toMatchObject({ tipo: 'a_vencer', total: 1, ocultos: 2, data_posicao: '2026-12-24' });
		expect(r.body.data[0].dias_atraso).toBe(0);
	});
});
