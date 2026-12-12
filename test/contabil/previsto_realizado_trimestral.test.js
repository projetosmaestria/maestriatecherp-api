/*
 * Testes de Contábil > Previsão e realização trimestral (services/contabil/previsto_realizado_trimestral.js e
 * controllers/contabil/previsto_realizado.js), sem banco: até 3 meses do mesmo exercício (novembro mostra 2, dezembro
 * 1), previsto/realizado/diferença por mês pelas regras da previsão e realização, acumulado de janeiro até o último mês
 * mostrado (inclusive os meses antes do período), contas todas/totalizadoras/operacionais, zeradas, totais por mês e no
 * ano, competências provisórias, filtros com a lista dos problemas, nada gravado e a permissão 169.02.
 * Rodar: npx jest test/contabil/previsto_realizado_trimestral
 */
const mockEstado = { liberadas: null, permissoes: new Set(['169.02']), executados: [] };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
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
jest.mock('../../utils/banco_empresa', () => ({ banco: (nome) => `demo_${nome}`, prefixo: () => 'demo' }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => null) }));

const principal = require('../../databases/sq_principal');
const servico = require('../../services/contabil/previsto_realizado_trimestral');
const controller = require('../../controllers/contabil/previsto_realizado');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const req = { userId: 1 };

const PLANO = [
	{ codigo: 101, cod_contabil: '1.1.01', nome: 'Banco', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 31, cod_contabil: '3.1', nome: 'Receitas', ana_sin: 'S', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 311, cod_contabil: '3.1.01', nome: 'Taxas condominiais', ana_sin: 'A', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 41, cod_contabil: '4.1', nome: 'Despesas', ana_sin: 'S', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 411, cod_contabil: '4.1.01', nome: 'Água', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 412, cod_contabil: '4.1.02', nome: 'Energia', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 416, cod_contabil: '4.1.06', nome: 'Seguro', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
];
const FINANCEIRO = [
	{ codigo: 31, cod_contabil: '3.1', tipo: 'T', tipo_conta: 'R', rd: 'R', total_result: 'S' },
	{ codigo: 311, cod_contabil: '3.1.01', tipo: 'O', tipo_conta: 'R', rd: 'R', total_result: 'S' },
	{ codigo: 41, cod_contabil: '4.1', tipo: 'T', tipo_conta: 'R', rd: 'D', total_result: 'S' },
	{ codigo: 411, cod_contabil: '4.1.01', tipo: 'O', tipo_conta: 'R', rd: 'D', total_result: 'S' },
	{ codigo: 412, cod_contabil: '4.1.02', tipo: 'O', tipo_conta: 'R', rd: 'D', total_result: 'S' },
];
// Previsão mensal igual em todos os meses: receita 1.000, água 300, energia 200
const PREVISTO_MES = { 311: 1000, 411: 300, 412: 200 };
// Movimento por mês: janeiro a junho
const MOVIMENTO = {
	1: { 311: [0, 900], 411: [300, 0], 412: [200, 0] },
	2: { 311: [0, 1000], 411: [310, 0], 412: [180, 0] },
	3: { 311: [0, 1000], 411: [300, 0], 412: [200, 0] },
	4: { 311: [0, 1100], 411: [350, 0], 412: [150, 0], 101: [1100, 500] },
	5: { 311: [0, 950], 411: [290, 0], 412: [210, 0] },
	6: { 311: [0, 1000], 411: [300, 0], 412: [200, 0] },
};
const CENARIOS = [
	{ codigo: 4, nome: 'Orçamento 2026', ano: 2026, filial: 1 },
	{ codigo: 9, nome: 'Outra empresa', ano: 2026, filial: 2 },
];

function responder({ situacoes = { 4: 'E', 5: 'E' } } = {}) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const t = espaco(sql);
		const r = opcoes.replacements || {};
		mockEstado.executados.push({ sql: t, replacements: r });
		if (/FROM empresas e WHERE e\.FILIAL = :filial/.test(t)) return [1, 2].includes(r.filial) ? [{ filial: r.filial, nome: `Empresa ${r.filial}` }] : [];
		if (/FROM cenarios WHERE CODIGO = :codigo/.test(t)) return CENARIOS.filter((c) => c.codigo === r.codigo);
		if (/FROM empresas e WHERE e\.FILIAL > 0/.test(t)) return [{ valor: 1, texto: '1 - Empresa 1' }];
		if (/SELECT DISTINCT FILIAL filial FROM cenarios/.test(t)) return [{ filial: 1 }];
		if (/MAX\(EXERCICIO \* 100 \+ COMPETENCIA\) c/.test(t)) return [{ c: 202604 }];
		if (/FROM plano_contabil WHERE CODIGO > 0/.test(t)) return PLANO;
		if (/FROM plano_financeiro/.test(t)) return FINANCEIRO;
		if (/FROM cenario_previsao/.test(t)) {
			if (r.cenario !== 4) return [];
			const meses = (t.match(/ m\d+/g) || []).map((m) => m.trim());
			return Object.entries(PREVISTO_MES).map(([conta, v]) => ({ conta: Number(conta), ...Object.fromEntries(meses.map((m) => [m, v])) }));
		}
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

const BASE = { filial: '1', exercicio: '2026', mes_inicial: '4', cenario: '4' };
const linha = (d, conta) => d.data.find((l) => l.conta === conta);

beforeEach(() => {
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['169.02']);
	mockEstado.executados = [];
	principal.query.mockReset();
});

describe('período', () => {
	test('até 3 meses do mesmo exercício: novembro mostra 2 e dezembro 1', () => {
		expect(servico.mesesDoPeriodo(1)).toEqual([1, 2, 3]);
		expect(servico.mesesDoPeriodo(4)).toEqual([4, 5, 6]);
		expect(servico.mesesDoPeriodo(11)).toEqual([11, 12]);
		expect(servico.mesesDoPeriodo(12)).toEqual([12]);
	});
});

describe('cálculo', () => {
	test('cada mês com previsto, realizado e diferença pela natureza (positivo = favorável)', async () => {
		responder();
		const d = await servico.consultar(req, BASE);
		expect(d.meses.map((m) => m.rotulo)).toEqual(['04/2026', '05/2026', '06/2026']);
		expect(d.periodo_texto).toBe('Abril a junho de 2026');
		const receita = linha(d, 311);
		expect(receita.meses[0]).toEqual({ previsto: 1000, realizado: 1100, diferenca: 100, favoravel: true });
		expect(receita.meses[1]).toEqual({ previsto: 1000, realizado: 950, diferenca: -50, favoravel: false });
		const agua = linha(d, 411);
		expect(agua.meses[0]).toEqual({ previsto: 300, realizado: 350, diferenca: -50, favoravel: false });
		expect(agua.meses[2]).toEqual({ previsto: 300, realizado: 300, diferenca: 0, favoravel: null });
		expect(linha(d, 101)).toBeUndefined();
	});

	test('acumulado de janeiro até o último mês, inclusive os meses antes do período', async () => {
		responder();
		const d = await servico.consultar(req, BASE);
		expect(d.acumulado_texto).toBe('Janeiro a junho de 2026');
		// receita: previsto 6 × 1.000; realizado 900 + 1.000 + 1.000 + 1.100 + 950 + 1.000
		expect(linha(d, 311).ano).toEqual({ previsto: 6000, realizado: 5950, diferenca: -50, favoravel: false, percentual: 99.17 });
		// sintética de despesas: água + energia
		expect(linha(d, 41).ano).toMatchObject({ previsto: 3000, realizado: 2990, diferenca: 10, favoravel: true });
		expect(mockEstado.executados.find((e) => /SUM\(x\.debito\)/.test(e.sql)).replacements.ate).toBe(6);
	});

	test('totais por mês e no ano: receitas, despesas e resultado', async () => {
		responder();
		const d = await servico.consultar(req, BASE);
		expect(d.totais.meses[0].resultado).toMatchObject({ previsto: 500, realizado: 600, diferenca: 100 });
		expect(d.totais.ano.receitas).toMatchObject({ previsto: 6000, realizado: 5950, diferenca: -50 });
		expect(d.totais.ano.despesas).toMatchObject({ previsto: 3000, realizado: 2990, diferenca: 10 });
		expect(d.totais.ano.resultado).toMatchObject({ previsto: 3000, realizado: 2960, diferenca: -40, percentual: 98.67 });
	});

	test('contas totalizadoras, operacionais e zeradas', async () => {
		responder();
		let d = await servico.consultar(req, { ...BASE, contas: 'totalizadoras' });
		expect(d.data.map((l) => l.conta)).toEqual([31, 41]);
		d = await servico.consultar(req, { ...BASE, contas: 'operacionais' });
		expect(d.data.every((l) => !l.sintetica)).toBe(true);
		expect(linha(d, 416)).toBeUndefined();
		d = await servico.consultar(req, { ...BASE, zeradas: 'S' });
		expect(linha(d, 416)).toMatchObject({ ano: { previsto: 0, realizado: 0 } });
	});

	test('dezembro mostra um mês; competência aberta fica provisória; nada é gravado', async () => {
		responder();
		const d = await servico.consultar(req, { ...BASE, mes_inicial: '12' });
		expect(d.meses).toHaveLength(1);
		expect(d.periodo_texto).toBe('Dezembro de 2026');
		expect(d.meses[0].provisorio).toBe(true);
		expect(d.provisorio).toBe(true);
		const e = await servico.consultar(req, { ...BASE, mes_inicial: '4' });
		expect(e.meses.map((m) => m.provisorio)).toEqual([false, false, true]);
		expect(mockEstado.executados.some((x) => /^(INSERT|UPDATE|DELETE)/.test(x.sql))).toBe(false);
	});
});

describe('filtros e opções', () => {
	test('lista todos os problemas; cenário de outra empresa e empresa não liberada', async () => {
		responder();
		await expect(servico.consultar(req, {})).rejects.toMatchObject({ detalhes: { erros: ['Escolha a empresa.', 'Informe o exercício (ano com 4 dígitos).', 'Informe o mês inicial (1 a 12).', 'Escolha o cenário.'] } });
		await expect(servico.consultar(req, { ...BASE, cenario: '9' })).rejects.toMatchObject({ detalhes: { erros: ['O cenário 9 é de outra empresa.'] } });
		mockEstado.liberadas = [2];
		await expect(servico.consultar(req, BASE)).rejects.toMatchObject({ message: expect.stringContaining('não está liberada') });
	});

	test('opções: mês inicial no começo do trimestre da competência inicial', async () => {
		responder();
		const o = await servico.opcoes(req);
		expect(o.filial_inicial).toBe(1);
		expect(o.exercicio_inicial).toBe(2026);
		expect(o.mes_inicial).toBe(4); // competência inicial 05/2026 → 2º trimestre
		expect(o.contas.map((c) => c.valor)).toEqual(['todas', 'totalizadoras', 'operacionais']);
	});
});

describe('controller', () => {
	test('sem 169.02 responde 403 com o caminho', async () => {
		mockEstado.permissoes = new Set();
		const res = resposta();
		await controller.trimestral({ ...req, query: BASE }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('169 - Previsão e Realização');
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('filtros inválidos: 422; válidos: o relatório', async () => {
		responder();
		let res = resposta();
		await controller.trimestral({ ...req, query: { filial: '1' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('Escolha o cenário.');
		res = resposta();
		await controller.trimestral({ ...req, query: BASE }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.cenario_texto).toBe('4 - Orçamento 2026');
	});
});
