/*
 * Testes de Contábil > Taxa de inadimplência (services/contabil/taxa_inadimplencia.js e
 * controllers/contabil/taxa_inadimplencia.js), sem banco: janela de 12 meses que termina no mês, faturamento só a débito
 * nas contas do parâmetro da empresa (sintética soma as analíticas; conta de outra empresa não entra), vencido na
 * posição do fim do mês (limite do vencimento, pago depois do mês), taxa e índice, provisório, avisos de empresa sem
 * contas, filtros com a lista completa dos problemas, permissões 169.02 e 102.01 (títulos) e o formato das contas no
 * parâmetro da empresa.
 * Rodar: npx jest test/contabil/taxa_inadimplencia
 */
const mockEstado = { liberadas: null, permissoes: new Set(['169.02']), colunaExiste: true, executados: [], acesso: { permitido: true, todos: true } };

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async () => (mockEstado.liberadas ? `AND e.FILIAL IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', multiEmpresa: () => false }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({
	empresaDoLogin: jest.fn(async () => null),
	colunasExistentes: jest.fn(async (tabela, colunas) => (mockEstado.colunaExiste ? colunas : [])),
}));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => mockEstado.acesso),
	condicaoAcesso: jest.fn((acesso) => (acesso.todos ? '' : ' AND cr.VENDEDOR IN (7)')),
}));

const principal = require('../../databases/sq_principal');
const balancete = require('../../services/contabil/balancete');
const taxa = require('../../services/contabil/taxa_inadimplencia');
const controller = require('../../controllers/contabil/taxa_inadimplencia');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const req = { userId: 1 };

// Condomínio a receber (sintética 01.02 com duas analíticas) e uma conta solta
const PLANO = [
	{ codigo: 10, cod_contabil: '01.02', nome: 'Faturamento a receber', ana_sin: 'S', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 13, cod_contabil: '01.02.001', nome: 'Condomínio a receber', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 14, cod_contabil: '01.02.002', nome: 'Publicidade a receber', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 20, cod_contabil: '01.03', nome: 'Outros créditos', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
];

/**
 * Banco simulado. `contas`: filial → texto do parâmetro; `debitos`: { f, p (aaaamm), conta, v };
 * `encerradas`: { f, p }; `vencidos`: aaaamm → { v12, vt, qtd }.
 */
function responder({ contas = { 1: '13', 2: '10' }, debitos = [], encerradas = [], vencidos = {} } = {}) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const t = espaco(sql);
		const r = opcoes.replacements || {};
		mockEstado.executados.push({ sql: t, replacements: r });
		if (/FROM empresas e WHERE e\.FILIAL > 0/.test(t)) return [{ valor: 1, texto: '1 - Condomínio' }, { valor: 2, texto: '2 - Publicidade' }, { valor: 3, texto: '3 - Outra' }];
		if (/FROM empresas WHERE FILIAL IN/.test(t)) return r.filiais.map((f) => ({ f, n: ['', 'Condomínio', 'Publicidade', 'Outra'][f] }));
		if (/FROM empresa_parametros WHERE empresa_id IN/.test(t)) return r.filiais.filter((f) => contas[f] !== undefined).map((f) => ({ f, contas: contas[f] }));
		if (/FROM plano_contabil WHERE CODIGO > 0/.test(t)) return PLANO;
		if (/FROM contabil_competencia WHERE STATUS = 'E' AND FILIAL IN/.test(t)) return encerradas.filter((e) => r.filiais.includes(e.f) && e.p >= r.de && e.p <= r.ate);
		if (/SUM\(m\.VALOR\) v FROM contabil_lote_mvto/.test(t)) {
			return debitos.filter((d) => r.filiais.includes(d.f) && d.p >= r.de && d.p <= r.ate && r.contas.includes(d.conta));
		}
		if (/v12, IFNULL\(SUM\(cr\.VALOR\), 0\) vt/.test(t)) return [vencidos[r.p] || { v12: 0, vt: 0, qtd: 0 }];
		throw new Error(`SQL inesperado: ${t}`);
	});
}

function resposta() {
	const res = { statusCode: 200, body: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (b) => { res.body = b; return res; };
	return res;
}

beforeEach(() => {
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['169.02']);
	mockEstado.colunaExiste = true;
	mockEstado.executados = [];
	mockEstado.acesso = { permitido: true, todos: true };
	principal.query.mockReset();
	jest.spyOn(balancete, 'hoje').mockReturnValue('2026-12-12');
});

afterEach(() => jest.restoreAllMocks());

describe('períodos', () => {
	test('soma meses, último dia do mês e limite do vencimento (até ontem)', () => {
		expect(taxa.somarMeses(202601, -1)).toBe(202512);
		expect(taxa.somarMeses(202611, -11)).toBe(202512);
		expect(taxa.fimDoMes(202602)).toBe('2026-02-28');
		expect(taxa.limiteVencimento(202611, '2026-12-12')).toBe('2026-11-30');
		expect(taxa.limiteVencimento(202612, '2026-12-12')).toBe('2026-12-11');
		expect(taxa.listaPeriodos(202511, 202602)).toEqual([202511, 202512, 202601, 202602]);
		expect(taxa.periodoDe('2026-13')).toBe(0);
	});

	test('códigos das contas sem repetir', () => {
		expect(taxa.codigosDe('13, 45;13 x 0')).toEqual([13, 45]);
	});
});

describe('montar', () => {
	test('janela de 12 meses que termina no mês, taxa, índice e provisório', () => {
		const faturamento = new Map([[1, new Map()]]);
		for (let p = 202501; p <= 202512; p += 1) faturamento.get(1).set(p, 100000); // R$ 1.000,00 por mês
		faturamento.get(1).set(202601, 200000);
		const vencidos = new Map([[202512, { v12: 60000, vt: 150000, qtd: 3 }], [202601, { v12: 0, vt: 0, qtd: 0 }]]);
		const fechadas = new Map([[1, new Set([202512])]]);
		const r = taxa.montar({ periodos: [202512, 202601], filiais: [1], faturamento, vencidos, fechadas });
		const [dez, jan] = r.linhas;
		expect(dez.faturamento).toBe(1000);
		expect(dez.faturamento_12m).toBe(12000); // jan a dez, com o próprio mês
		expect(dez.taxa).toBe(5); // 600 ÷ 12.000
		expect(dez.indice).toBe(150); // 1.500 ÷ (12.000 ÷ 12)
		expect(dez.provisorio).toBe(false);
		expect(jan.faturamento_12m).toBe(13000); // fev/2025 a jan/2026
		expect(jan.provisorio).toBe(true);
		expect(r.resumo.taxa_ultima).toBe(0);
		expect(r.resumo.taxa_media).toBe(2.5);
	});

	test('sem faturamento a taxa e o índice ficam vazios (sem dividir por zero)', () => {
		const r = taxa.montar({ periodos: [202601], filiais: [1], faturamento: new Map([[1, new Map()]]), vencidos: new Map([[202601, { v12: 100, vt: 100, qtd: 1 }]]), fechadas: new Map() });
		expect(r.linhas[0].taxa).toBeNull();
		expect(r.linhas[0].indice).toBeNull();
	});
});

describe('consultarTaxa', () => {
	test('faturamento por empresa: analítica, sintética com as analíticas abaixo e conta não configurada fora', async () => {
		responder({
			debitos: [
				{ f: 1, p: 202611, conta: 13, v: 1000 },
				{ f: 1, p: 202611, conta: 14, v: 999 }, // empresa 1 só tem a 13
				{ f: 2, p: 202611, conta: 14, v: 300 }, // empresa 2 tem a sintética 10
				{ f: 2, p: 202611, conta: 20, v: 50 }, // fora da 10
				{ f: 1, p: 202512, conta: 13, v: 400 }, // dentro da janela de nov/2026
				{ f: 1, p: 202511, conta: 13, v: 7000 }, // fora da janela
			],
			encerradas: [{ f: 1, p: 202611 }],
			vencidos: { 202611: { v12: 260, vt: 500, qtd: 4 } },
		});
		const r = await taxa.consultarTaxa(req, { filiais: '1,2', inicio: '2026-11', fim: '2026-11' });
		const [nov] = r.linhas;
		expect(nov.faturamento_empresas).toEqual({ 1: 1000, 2: 300 });
		expect(nov.faturamento).toBe(1300);
		expect(nov.faturamento_12m).toBe(1700);
		expect(nov.taxa).toBe(15.29);
		expect(nov.vencido_total).toBe(500);
		expect(nov.provisorio).toBe(true); // a empresa 2 não encerrou
		expect(r.empresas[1].contas[0]).toMatchObject({ conta: 10, sintetica: true });
		expect(r.avisos).toEqual([]);
		// Faturamento pela competência do lote, sem apuração e encerramento, desde 11 meses antes do início
		const fat = mockEstado.executados.find((e) => /FROM contabil_lote_mvto/.test(e.sql));
		expect(fat.sql).toMatch(/lo\.EXERCICIO \* 100 \+ lo\.COMPETENCIA/);
		expect(fat.sql).toMatch(/NOT IN \('A', 'E'\)/);
		expect(fat.sql).toMatch(/m\.LIG_ID_DEBITO IN/);
		expect(fat.replacements.de).toBe(202512);
	});

	test('vencido na posição do fim do mês: limite do vencimento, pago depois do mês e sem agrupados', async () => {
		responder();
		await taxa.consultarTaxa(req, { filiais: '1', inicio: '2026-11', fim: '2026-12' });
		const venc = mockEstado.executados.filter((e) => /FROM demo_financeiro\.ct_receb cr/.test(e.sql));
		expect(venc).toHaveLength(2);
		expect(venc[0].replacements).toMatchObject({ limite: '2026-11-30', fim_mes: '2026-11-30', de: 202512, p: 202611 });
		expect(venc[1].replacements).toMatchObject({ limite: '2026-12-11', fim_mes: '2026-12-31' });
		expect(venc[0].sql).toMatch(/cr\.DATA_PGTO > :fim_mes/);
		expect(venc[0].sql).toMatch(/IFNULL\(cr\.AGRUP_DESTINO, 0\) = 0/);
	});

	test('avisa a empresa sem contas e a conta que não existe no plano', async () => {
		responder({ contas: { 1: '13, 999' } });
		const r = await taxa.consultarTaxa(req, { filiais: '1,3', inicio: '2026-11', fim: '2026-11' });
		expect(r.avisos.join(' ')).toMatch(/3 - Outra/);
		expect(r.avisos.join(' ')).toMatch(/999 \(empresa 1\)/);
	});

	test('sem a coluna do parâmetro o faturamento sai zerado com aviso', async () => {
		mockEstado.colunaExiste = false;
		responder();
		const r = await taxa.consultarTaxa(req, { filiais: '1', inicio: '2026-11', fim: '2026-11' });
		expect(r.linhas[0].faturamento).toBe(0);
		expect(r.avisos[0]).toMatch(/script do banco/);
	});
});

describe('filtros', () => {
	test('lista todos os problemas', async () => {
		mockEstado.liberadas = [1];
		await expect(taxa.lerFiltros(req, { filiais: '1,2', inicio: '2026-12', fim: '2026-11' }, '2026-12-12'))
			.rejects.toMatchObject({ tipo: 'invalido', detalhes: { erros: [expect.stringMatching(/empresa 2 não está liberada/), expect.stringMatching(/mês inicial precisa/)] } });
		await expect(taxa.lerFiltros(req, { filiais: '', inicio: '2023-01', fim: '2027-01' }, '2026-12-12'))
			.rejects.toMatchObject({ detalhes: { erros: [expect.stringMatching(/ao menos uma empresa/), expect.stringMatching(/no máximo 36/), expect.stringMatching(/depois do mês atual/)] } });
	});

	test('padrão: os 12 meses até o atual', async () => {
		const f = await taxa.lerFiltros(req, { filiais: '2,1,2' }, '2026-12-12');
		expect(f).toMatchObject({ filiais: [1, 2], inicio: 202601, fim: 202612 });
	});
});

describe('controller', () => {
	test('sem 169.02 responde 403 com o caminho', async () => {
		mockEstado.permissoes = new Set();
		const res = resposta();
		await controller.index({ ...req, query: {} }, res);
		expect(res.statusCode).toBe(403);
		expect(res.body.permissao).toBe('169.02');
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('filtros inválidos respondem 422', async () => {
		responder();
		const res = resposta();
		await controller.index({ ...req, query: { filiais: '' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.body.erros).toHaveLength(1);
	});

	test('títulos sem 102.01 respondem 403; com acesso restrito a consulta leva a condição de Recebimentos', async () => {
		mockEstado.acesso = { permitido: false };
		let res = resposta();
		await controller.titulos({ ...req, query: { filiais: '1', periodo: '2026-11' } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.body.permissao).toBe('102.01');

		mockEstado.acesso = { permitido: true, todos: false };
		principal.query.mockImplementation(async (sql) => {
			const t = espaco(sql);
			mockEstado.executados.push(t);
			if (/COUNT\(\*\) qtd/.test(t)) return [/VENDEDOR IN/.test(t) ? { qtd: 1, valor: 100 } : { qtd: 3, valor: 400 }];
			return [{ codigo: 5, filial: 1, documento: '123', parcela: '1', cliente: 9, cliente_nome: 'Loja Exemplo', competencia: '10/2026', vencimento: '2026-10-10', valor: 100, pago_em: null, dias: 51 }];
		});
		res = resposta();
		await controller.titulos({ ...req, query: { filiais: '1', periodo: '2026-11', tipo: '12m' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.body).toMatchObject({ tipo: '12m', total: 1, ocultos: 2, data_posicao: '2026-11-30' });
		expect(res.body.data[0]).toMatchObject({ cliente_nome: 'Loja Exemplo', dias_atraso: 51 });
		expect(mockEstado.executados.pop()).toMatch(/AND cr\.VENDEDOR IN \(7\) ORDER BY cr\.VENCIMENTO/);
	});
});

describe('parâmetro da empresa (contas do faturamento)', () => {
	const { _teste } = require('../../controllers/parametro/parametros_sistema');
	const { todos } = require('../../utils/parametros_catalogo');
	const cat = { inadimplencia_contas_faturamento: todos('empresa').inadimplencia_contas_faturamento };

	test('normaliza os códigos e recusa texto', () => {
		expect(_teste.validar(cat, { inadimplencia_contas_faturamento: '13; 45 13' })).toEqual({ valores: { inadimplencia_contas_faturamento: '13, 45' }, problemas: [] });
		expect(_teste.validar(cat, { inadimplencia_contas_faturamento: '' }).valores.inadimplencia_contas_faturamento).toBe('');
		expect(_teste.validar(cat, { inadimplencia_contas_faturamento: '13, abc' }).problemas[0]).toMatch(/códigos reduzidos/);
	});

	test('fica em empresa_parametros (só do MaestriaTech)', () => {
		expect(cat.inadimplencia_contas_faturamento.tabela).toBe('empresa_parametros');
	});
});
