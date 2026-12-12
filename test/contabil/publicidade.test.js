/*
 * Testes de Contábil > Planejamento e realização em publicidade (services/contabil/publicidade.js e
 * controllers/contabil/publicidade.js), sem banco: só as contas marcadas (também as despesas, ao contrário do desktop),
 * valores no mês do lançamento e com sinal (estorno abate), recuperação de despesa no bloco das despesas, saldo do mês
 * com cada analítica uma vez (sintética marcada junto com as analíticas dela), saldo acumulado a partir do saldo
 * anterior, filtros, gravação das contas numa transação com conferência da natureza, saldo anterior (422 sem a
 * competência 12 do ano anterior) e as permissões 169.02 (consultar) e 169.01 (gravar).
 * Rodar: npx jest test/contabil/publicidade
 */
const mockEstado = { liberadas: null, permissoes: new Set(['169.01', '169.02']), executados: [], transacoes: 0 };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	transaction: jest.fn(async (fn) => {
		mockEstado.transacoes += 1;
		return fn('tx');
	}),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (nome) => `demo_${nome}`, prefixo: () => 'demo' }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => null) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/publicidade');
const controller = require('../../controllers/contabil/publicidade');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const req = { userId: 1 };

const PLANO = [
	{ codigo: 101, cod_contabil: '1.1.01', nome: 'Banco', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 51, cod_contabil: '5.1', nome: 'Receitas do fundo', ana_sin: 'S', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 511, cod_contabil: '5.1.01', nome: 'Contribuição dos lojistas', ana_sin: 'A', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 513, cod_contabil: '5.1.03', nome: 'Recuperação de despesas', ana_sin: 'A', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 52, cod_contabil: '5.2', nome: 'Investimentos em publicidade', ana_sin: 'S', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 521, cod_contabil: '5.2.01', nome: 'Mídia', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 522, cod_contabil: '5.2.02', nome: 'Eventos', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 600, cod_contabil: '6.1.01', nome: 'Folha', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
];
// Movimento por mês [débitos, créditos]: fevereiro sem nada; em março um estorno de mídia (crédito)
const MOVIMENTO = {
	1: { 511: [0, 1000], 521: [400, 0], 522: [100, 0], 600: [5000, 0] },
	3: { 511: [0, 1200], 513: [0, 50], 521: [300, 80], 101: [900, 300] },
	4: { 511: [0, 900], 521: [500, 0] },
};
const MARCADAS = [
	{ conta: 511, recuperacao: 'N' }, { conta: 513, recuperacao: 'S' },
	{ conta: 52, recuperacao: 'N' }, { conta: 521, recuperacao: 'N' }, { conta: 522, recuperacao: 'N' },
];

function responder({ marcadas = MARCADAS, situacoes = { 1: 'E', 2: 'E', 3: 'E' }, saldo = { codigo: 77, saldo: 250 } } = {}) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const t = espaco(sql);
		const r = opcoes.replacements || {};
		mockEstado.executados.push({ sql: t, replacements: r, transaction: opcoes.transaction });
		if (/FROM empresas e WHERE e\.FILIAL = :filial/.test(t)) return [1, 2].includes(r.filial) ? [{ filial: r.filial, nome: `Empresa ${r.filial}` }] : [];
		if (/FROM empresas e WHERE e\.FILIAL > 0/.test(t)) return [{ valor: 1, texto: '1 - Empresa 1' }, { valor: 2, texto: '2 - Empresa 2' }];
		if (/SELECT DISTINCT FILIAL filial FROM contabil_publicidade/.test(t)) return [{ filial: 2 }];
		if (/MAX\(COMPETENCIA\) mes/.test(t)) return [{ mes: 3 }];
		if (/MAX\(EXERCICIO \* 100 \+ COMPETENCIA\) c/.test(t)) return [{ c: 202603 }];
		if (/FROM plano_contabil WHERE CODIGO > 0/.test(t)) return PLANO;
		if (/FROM contabil_publicidade WHERE FILIAL = :filial AND ID_CONTA > 0/.test(t)) return marcadas;
		if (/SALDO_ACUMULADO_PUBLICIDADE saldo FROM contabil_competencia/.test(t)) return saldo ? [saldo] : [];
		if (/SUM\(x\.debito\) debitos/.test(t)) {
			const linhas = [];
			for (const [mes, contas] of Object.entries(MOVIMENTO)) {
				if (Number(mes) > r.ate) continue;
				for (const [conta, [d, c]] of Object.entries(contas)) linhas.push({ mes: Number(mes), conta: Number(conta), debitos: d, creditos: c });
			}
			return linhas;
		}
		if (/FROM contabil_competencia WHERE FILIAL = :filial AND EXERCICIO = :exercicio/.test(t)) {
			return Object.entries(situacoes).map(([mes, status]) => ({ mes: Number(mes), status }));
		}
		return [];
	});
}

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((c) => { res.corpo = c; return res; });
	return res;
}

const BASE = { filial: '1', exercicio: '2026', ate: '4' };
const linha = (d, conta) => d.data.find((l) => l.conta === conta);
const gravacoes = () => mockEstado.executados.filter((x) => /^(INSERT|UPDATE|DELETE)/.test(x.sql));

beforeEach(() => {
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['169.01', '169.02']);
	mockEstado.executados = [];
	mockEstado.transacoes = 0;
	principal.query.mockReset();
	auditoria.registrar.mockClear();
});

describe('cálculo', () => {
	test('só as contas marcadas, no mês do lançamento, pela natureza e com sinal', async () => {
		responder();
		const d = await servico.consultar(req, BASE);
		expect(d.data.map((l) => l.conta)).toEqual([511, 52, 521, 522, 513]); // folha (600) não marcada fica fora
		expect(linha(d, 511).meses).toEqual([1000, 0, 1200, 900]);
		expect(linha(d, 521).meses).toEqual([400, 0, 220, 500]); // estorno de 80 em março abate
		expect(linha(d, 52).meses).toEqual([500, 0, 220, 500]); // sintética soma as analíticas
		expect(linha(d, 521).total).toBe(1120);
		expect(d.periodo_texto).toBe('Janeiro a abril de 2026');
		expect(d.meses).toHaveLength(12);
		expect(d.meses.filter((m) => m.no_periodo)).toHaveLength(4);
	});

	test('recuperação de despesa no bloco das despesas, por último', async () => {
		responder();
		const d = await servico.consultar(req, BASE);
		const rec = linha(d, 513);
		expect(rec).toMatchObject({ bloco: 'D', recuperacao: true, meses: [0, 0, 50, 0] });
		expect(d.data[d.data.length - 1].conta).toBe(513);
		expect(d.tem_recuperacao).toBe(true);
	});

	test('saldo do mês com cada analítica uma vez e acumulado a partir do saldo anterior', async () => {
		responder();
		const d = await servico.consultar(req, BASE);
		const [jan, fev, mar, abr] = d.totais.meses;
		expect(jan).toEqual({ receitas: 1000, recuperacoes: 0, despesas: 500, saldo: 500, acumulado: 750 });
		expect(fev).toEqual({ receitas: 0, recuperacoes: 0, despesas: 0, saldo: 0, acumulado: 750 });
		expect(mar).toEqual({ receitas: 1200, recuperacoes: 50, despesas: 220, saldo: 1030, acumulado: 1780 });
		expect(abr.acumulado).toBe(2180);
		expect(d.totais.ano).toEqual({ receitas: 3100, recuperacoes: 50, despesas: 1220, saldo: 1930, acumulado: 2180 });
		expect(d.saldo_anterior).toMatchObject({ valor: 250, existe: true, competencia: '12/2025' });
	});

	test('totalizadoras, operacionais, zeradas e competência aberta provisória; nada é gravado', async () => {
		responder();
		let d = await servico.consultar(req, { ...BASE, contas: 'totalizadoras' });
		expect(d.data.map((l) => l.conta)).toEqual([52]);
		expect(d.totais.ano.saldo).toBe(1930); // os totais não dependem das linhas mostradas
		d = await servico.consultar(req, { ...BASE, contas: 'operacionais', ate: '2' });
		expect(d.data.map((l) => l.conta)).toEqual([511, 521, 522]); // recuperação sem movimento até fevereiro some
		d = await servico.consultar(req, { ...BASE, ate: '2', zeradas: 'S' });
		expect(linha(d, 513).meses).toEqual([0, 0]);
		d = await servico.consultar(req, BASE);
		expect(d.meses.map((m) => m.provisorio).slice(0, 5)).toEqual([false, false, false, true, false]);
		expect(d.provisorio).toBe(true);
		expect(gravacoes()).toHaveLength(0);
	});

	test('sem contas marcadas e sem a competência 12 do ano anterior', async () => {
		responder({ marcadas: [], saldo: null });
		const d = await servico.consultar(req, BASE);
		expect(d.configurado).toBe(false);
		expect(d.data).toEqual([]);
		expect(d.saldo_anterior).toMatchObject({ valor: 0, existe: false });
		expect(d.totais.meses[3].acumulado).toBe(0);
	});
});

describe('filtros, opções e contas', () => {
	test('lista todos os problemas e empresa não liberada', async () => {
		responder();
		await expect(servico.consultar(req, {})).rejects.toMatchObject({
			detalhes: { erros: ['Escolha a empresa.', 'Informe o exercício (ano com 4 dígitos).', 'Informe até qual competência (mês de 1 a 12).'] },
		});
		mockEstado.liberadas = [2];
		await expect(servico.consultar(req, BASE)).rejects.toMatchObject({ message: expect.stringContaining('não está liberada') });
	});

	test('opções: empresa com contas marcadas e a última competência encerrada', async () => {
		responder();
		const o = await servico.opcoes(req);
		expect(o.filial_inicial).toBe(2);
		expect(o.ate_inicial).toBe(3);
		expect(o.contas.map((c) => c.valor)).toEqual(['todas', 'totalizadoras', 'operacionais']);
	});

	test('contas da empresa separadas por natureza, com a marcação', async () => {
		responder();
		const c = await servico.contasDaEmpresa(req, { filial: '1' });
		expect(c.receitas.map((x) => x.conta)).toEqual([51, 511, 513]);
		expect(c.despesas.map((x) => x.conta)).toEqual([52, 521, 522, 600]);
		expect(c.receitas.find((x) => x.conta === 513)).toMatchObject({ marcada: true, recuperacao: true });
		expect(c.despesas.find((x) => x.conta === 600).marcada).toBe(false);
	});
});

describe('gravação', () => {
	test('contas numa transação, conferindo a natureza e a recuperação', async () => {
		responder();
		await expect(servico.gravarContas(req, { filial: 1, receitas: [511, 521], despesas: [511, 999], recuperacao: [522] })).rejects.toMatchObject({
			detalhes: {
				erros: [
					'A conta 5.2.01 Mídia não é de receita (natureza crédito).',
					'A conta 5.1.01 Contribuição dos lojistas não é de despesa (natureza débito).',
					'A conta 999 não existe no plano contábil ou não é uma conta de resultado.',
					'A conta 522 marcada como recuperação de despesa precisa estar entre as receitas.',
				],
			},
		});
		expect(gravacoes()).toHaveLength(0);
		const r = await servico.gravarContas(req, { filial: 1, receitas: [511, 513], despesas: [521], recuperacao: [513] });
		expect(mockEstado.transacoes).toBe(1);
		const g = gravacoes();
		expect(g[0].sql).toBe('DELETE FROM contabil_publicidade WHERE FILIAL = :filial');
		expect(g.slice(1).map((x) => [x.replacements.conta, x.replacements.dc, x.replacements.rec])).toEqual([[521, 'D', 'N'], [511, 'C', 'N'], [513, 'C', 'S']]);
		expect(g.every((x) => x.transaction === 'tx')).toBe(true);
		expect(r.antes.despesas).toContain('5.2 Investimentos em publicidade');
		expect(r.depois.despesas).not.toContain('5.2 Investimentos');
		expect(r.depois.recuperacao).toBe('5.1.03 Recuperação de despesas (reduzido 513)');
	});

	test('saldo anterior: valor em reais e 422 sem a competência 12 do ano anterior', async () => {
		responder();
		const r = await servico.gravarSaldoAnterior(req, { filial: 1, exercicio: 2026, valor: '1.234,56' });
		expect(r).toMatchObject({ antes: 250, depois: 1234.56, competencia: 77 });
		expect(gravacoes()[0].replacements).toEqual({ valor: 1234.56, codigo: 77 });
		responder({ saldo: null });
		await expect(servico.gravarSaldoAnterior(req, { filial: 1, exercicio: 2026, valor: 10 })).rejects.toMatchObject({ message: expect.stringContaining('12/2025') });
		await expect(servico.gravarSaldoAnterior(req, { filial: 1, exercicio: 2026, valor: 'abc' })).rejects.toMatchObject({ detalhes: { erros: ['Informe o saldo acumulado anterior (valor em reais).'] } });
	});
});

describe('controller', () => {
	test('consultar sem 169.02: 403 com o caminho', async () => {
		mockEstado.permissoes = new Set(['169.01']);
		const res = resposta();
		await controller.index({ ...req, query: BASE }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('Marcar Relatórios (169.02)');
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('gravar sem 169.01: 403; com ela grava e registra a auditoria', async () => {
		responder();
		mockEstado.permissoes = new Set(['169.02']);
		let res = resposta();
		await controller.gravarContas({ ...req, body: { filial: 1, receitas: [511], despesas: [] } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('Marcar Lançamentos (169.01)');
		mockEstado.permissoes = new Set(['169.01']);
		res = resposta();
		await controller.gravarContas({ ...req, body: { filial: 1, receitas: [511], despesas: [521] } }, res);
		expect(res.statusCode).toBe(200);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'contabil_publicidade', registroId: 1, acao: 'A' }));
		res = resposta();
		await controller.gravarSaldoAnterior({ ...req, body: { filial: 1, exercicio: 2026, valor: 300 } }, res);
		expect(res.statusCode).toBe(200);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'contabil_publicidade', registroId: 1, antes: { saldo: '250,00' }, depois: { saldo: '300,00' },
		}));
	});

	test('filtros inválidos: 422', async () => {
		responder();
		const res = resposta();
		await controller.index({ ...req, query: { filial: '1' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('Informe até qual competência (mês de 1 a 12).');
	});
});
