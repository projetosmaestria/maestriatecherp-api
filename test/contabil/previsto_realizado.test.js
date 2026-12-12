/*
 * Testes de Contábil > Previsão e realização (services/contabil/previsto_realizado.js e
 * controllers/contabil/previsto_realizado.js), sem banco: previsto do cenário no mês, realizado sem apuração e
 * encerramento, diferença favorável pela regra do desktop (despesa: previsto − realizado; receita: realizado −
 * previsto), sintética somando o plano financeiro abaixo dela (só o que totaliza no resultado, a não ser com "todos"),
 * conta sem previsão listada, contas zeradas, saldo final com sinal, coluna de outro mês e quadro do rateio, filtros com
 * a lista completa dos problemas, nada gravado e a permissão 169.02.
 * Rodar: npx jest test/contabil/previsto_realizado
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
const servico = require('../../services/contabil/previsto_realizado');
const controller = require('../../controllers/contabil/previsto_realizado');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const req = { userId: 1 };

// Plano contábil: receitas (3.1) e despesas (4.1) de resultado e uma conta patrimonial, que não entra
const PLANO = [
	{ codigo: 101, cod_contabil: '1.1.01', nome: 'Banco', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 31, cod_contabil: '3.1', nome: 'Receitas', ana_sin: 'S', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 311, cod_contabil: '3.1.01', nome: 'Taxas condominiais', ana_sin: 'A', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 312, cod_contabil: '3.1.02', nome: 'Multas', ana_sin: 'A', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 41, cod_contabil: '4.1', nome: 'Despesas', ana_sin: 'S', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 411, cod_contabil: '4.1.01', nome: 'Água', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 412, cod_contabil: '4.1.02', nome: 'Energia', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 413, cod_contabil: '4.1.03', nome: 'Limpeza (não totaliza)', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 415, cod_contabil: '4.1.05', nome: 'Manutenção', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 416, cod_contabil: '4.1.06', nome: 'Seguro', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
];
// Plano financeiro: os mesmos códigos e um item só da previsão (414) que entra na soma da sintética
const FINANCEIRO = [
	{ codigo: 31, cod_contabil: '3.1', tipo: 'T', tipo_conta: 'R', rd: 'R', total_result: 'S' },
	{ codigo: 311, cod_contabil: '3.1.01', tipo: 'O', tipo_conta: 'R', rd: 'R', total_result: 'S' },
	{ codigo: 312, cod_contabil: '3.1.02', tipo: 'O', tipo_conta: 'R', rd: 'R', total_result: 'S' },
	{ codigo: 41, cod_contabil: '4.1', tipo: 'T', tipo_conta: 'R', rd: 'D', total_result: 'S' },
	{ codigo: 411, cod_contabil: '4.1.01', tipo: 'O', tipo_conta: 'R', rd: 'D', total_result: 'S' },
	{ codigo: 412, cod_contabil: '4.1.02', tipo: 'O', tipo_conta: 'R', rd: 'D', total_result: 'S' },
	{ codigo: 413, cod_contabil: '4.1.03', tipo: 'O', tipo_conta: 'R', rd: 'D', total_result: 'N' },
	{ codigo: 414, cod_contabil: '4.1.04', tipo: 'O', tipo_conta: 'R', rd: 'D', total_result: 'S' },
	{ codigo: 415, cod_contabil: '4.1.05', tipo: 'O', tipo_conta: 'R', rd: 'D', total_result: 'S' },
];
// Previsão por cenário e mês
const PREVISAO = {
	4: {
		// 415 (manutenção) está no cenário com zero: conta como "sem previsão"
		MAR: { 311: 1000, 312: 100, 411: 300, 412: 200, 413: 50, 414: 40, 415: 0 },
		MAI: { 311: 1200, 411: 300 },
	},
};
// Movimento de março: receita acima, multa sem realização, água acima, energia abaixo, manutenção sem previsão
const MOVIMENTO = [
	{ conta: 311, debitos: 0, creditos: 1100 },
	{ conta: 411, debitos: 350, creditos: 0 },
	{ conta: 412, debitos: 150, creditos: 0 },
	{ conta: 415, debitos: 80, creditos: 0 },
	{ conta: 101, debitos: 1100, creditos: 580 },
];
const CENARIOS = [
	{ codigo: 4, nome: 'Orçamento 2026', ano: 2026, filial: 1 },
	{ codigo: 3, nome: 'Orçamento 2025', ano: 2025, filial: 1 },
	{ codigo: 9, nome: 'Outra empresa', ano: 2026, filial: 2 },
];

function responder({ situacoes = { 3: 'E' } } = {}) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const t = espaco(sql);
		const r = opcoes.replacements || {};
		mockEstado.executados.push({ sql: t, replacements: r });
		if (/FROM empresas e WHERE e\.FILIAL = :filial/.test(t)) return [1, 2].includes(r.filial) ? [{ filial: r.filial, nome: `Empresa ${r.filial}` }] : [];
		if (/FROM cenarios WHERE CODIGO = :codigo/.test(t)) return CENARIOS.filter((c) => c.codigo === r.codigo);
		if (/FROM empresas e WHERE e\.FILIAL > 0/.test(t)) return [{ valor: 1, texto: '1 - Empresa 1' }, { valor: 2, texto: '2 - Empresa 2' }];
		if (/SELECT DISTINCT FILIAL filial FROM cenarios/.test(t)) return [{ filial: 2 }];
		if (/MAX\(EXERCICIO \* 100 \+ COMPETENCIA\) c/.test(t)) return [{ c: r.filial === 2 ? 202610 : null }];
		if (/FROM cenarios WHERE CODIGO > 0 AND FILIAL IN/.test(t)) return CENARIOS.filter((c) => [r.filial, 0].includes(c.filial));
		if (/FROM plano_contabil WHERE CODIGO > 0/.test(t)) return PLANO;
		if (/FROM plano_financeiro/.test(t)) return FINANCEIRO;
		if (/FROM cenario_previsao/.test(t)) {
			const mes = /VALOR_([A-Z]{3}) valor/.exec(t)[1];
			return Object.entries((PREVISAO[r.cenario] || {})[mes] || {}).map(([conta, valor]) => ({ conta: Number(conta), valor }));
		}
		if (/SUM\(x\.debito\) debitos/.test(t)) return MOVIMENTO;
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

const BASE = { filial: '1', exercicio: '2026', mes: '3', cenario: '4' };
const linha = (d, conta) => d.data.find((l) => l.conta === conta);

beforeEach(() => {
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['169.02']);
	mockEstado.executados = [];
	principal.query.mockReset();
});

describe('cálculo', () => {
	test('previsto, realizado, diferença favorável e % realizado por conta', async () => {
		responder();
		const d = await servico.consultar(req, BASE);
		expect(linha(d, 311)).toMatchObject({ receita_despesa: 'R', previsto: 1000, realizado: 1100, diferenca: 100, favoravel: true, percentual: 110 });
		expect(linha(d, 312)).toMatchObject({ previsto: 100, realizado: 0, diferenca: -100, favoravel: false, percentual: 0 });
		expect(linha(d, 411)).toMatchObject({ receita_despesa: 'D', previsto: 300, realizado: 350, diferenca: -50, favoravel: false });
		expect(linha(d, 412)).toMatchObject({ previsto: 200, realizado: 150, diferenca: 50, favoravel: true, percentual: 75 });
		// Só contas de resultado; a que o plano financeiro marca para não totalizar fica fora
		expect(linha(d, 101)).toBeUndefined();
		expect(linha(d, 413)).toBeUndefined();
		expect(d.provisorio).toBe(false);
		expect(d.situacao_texto).toBe('Encerrada');
	});

	test('despesa sem previsão aparece e é contada; zerada só com "contas zeradas"', async () => {
		responder();
		let d = await servico.consultar(req, BASE);
		expect(linha(d, 415)).toMatchObject({ previsto: 0, realizado: 80, diferenca: -80, sem_previsao: true, percentual: null });
		expect(d.contas_sem_previsao).toBe(1);
		expect(linha(d, 416)).toBeUndefined();
		d = await servico.consultar(req, { ...BASE, zeradas: 'S' });
		expect(linha(d, 416)).toMatchObject({ previsto: 0, realizado: 0 });
	});

	test('sintética: previsto pelo plano financeiro abaixo dela (só o que totaliza) e realizado das analíticas', async () => {
		responder();
		let d = await servico.consultar(req, BASE);
		// 300 + 200 + 40 (item só da previsão); a limpeza (não totaliza) fica fora
		expect(linha(d, 41)).toMatchObject({ sintetica: true, previsto: 540, realizado: 580, diferenca: -40 });
		expect(linha(d, 31)).toMatchObject({ previsto: 1100, realizado: 1100, diferenca: 0, favoravel: null });
		d = await servico.consultar(req, { ...BASE, todos: 'S' });
		expect(linha(d, 41).previsto).toBe(590);
		d = await servico.consultar(req, { ...BASE, nivel: 'sintetico' });
		expect(d.data.map((l) => l.conta)).toEqual([31, 41]);
	});

	test('saldo final: receitas, despesas e resultado com a diferença com sinal', async () => {
		responder();
		const d = await servico.consultar(req, BASE);
		expect(d.totais.receitas).toMatchObject({ previsto: 1100, realizado: 1100, diferenca: 0 });
		expect(d.totais.despesas).toMatchObject({ previsto: 500, realizado: 580, diferenca: -80 });
		expect(d.totais.resultado).toMatchObject({ previsto: 600, realizado: 520, diferenca: -80, percentual: 86.67 });
		expect(d.rateio).toBeNull();
	});

	test('realizado sem apuração e encerramento; nada é gravado', async () => {
		responder({ situacoes: { 3: 'A' } });
		const d = await servico.consultar(req, BASE);
		const realizado = mockEstado.executados.find((e) => /SUM\(x\.debito\) debitos/.test(e.sql));
		expect(realizado.sql).toContain("NOT IN ('A', 'E')");
		expect(realizado.replacements).toMatchObject({ filial: 1, exercicio: 2026, mes: 3 });
		expect(mockEstado.executados.some((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql))).toBe(false);
		expect(d.provisorio).toBe(true);
		expect(d.situacao_texto).toBe('Em aberto');
	});

	test('coluna de outro mês/cenário e quadro do rateio', async () => {
		responder();
		const d = await servico.consultar(req, { ...BASE, coluna: 'S', coluna_mes: '2026-05', coluna_cenario: '4' });
		expect(d.coluna).toMatchObject({ rotulo: '05/2026', mes: 5, ano: 2026 });
		expect(linha(d, 311).coluna).toBe(1200);
		expect(linha(d, 41).coluna).toBe(300);
		expect(d.totais.resultado.coluna).toBe(900);
		// Previsto 900 (C) e realizado 520 (C), do mesmo lado: soma
		expect(d.rateio).toEqual({ valor_previsto: 900, valor_previsto_dc: 'C', diferenca_compensar: 520, diferenca_compensar_dc: 'C', saldo_ratear: 1420 });
	});

	test('mês padrão da coluna: a competência + 2 meses', () => {
		expect(servico.mesDaColunaPadrao(2026, 3)).toEqual({ ano: 2026, mes: 5 });
		expect(servico.mesDaColunaPadrao(2026, 11)).toEqual({ ano: 2027, mes: 1 });
		expect(servico.mesDaColunaPadrao(2026, 12)).toEqual({ ano: 2027, mes: 2 });
		expect(servico.lerMesAno('05/2026')).toEqual({ ano: 2026, mes: 5 });
		expect(servico.lerMesAno('2026-13')).toBeNull();
	});
});

describe('filtros e cenários', () => {
	test('lista todos os problemas de uma vez', async () => {
		responder();
		await expect(servico.consultar(req, { coluna: 'S' })).rejects.toMatchObject({
			tipo: 'invalido',
			detalhes: { erros: ['Escolha a empresa.', 'Informe o exercício (ano com 4 dígitos).', 'Informe o mês da competência (1 a 12).', 'Escolha o cenário.', 'Informe o mês/ano da coluna do cenário.', 'Escolha o cenário da coluna extra.'] },
		});
	});

	test('cenário de outra empresa e empresa não liberada', async () => {
		responder();
		await expect(servico.consultar(req, { ...BASE, cenario: '9' })).rejects.toMatchObject({ detalhes: { erros: ['O cenário 9 é de outra empresa.'] } });
		mockEstado.liberadas = [2];
		await expect(servico.consultar(req, BASE)).rejects.toMatchObject({ message: expect.stringContaining('não está liberada') });
	});

	test('cenários da empresa e o padrão de cada ano (o último do ano)', async () => {
		responder();
		const r = await servico.cenarios(req, { filial: '1' });
		expect(r.data.map((c) => c.codigo)).toEqual([4, 3]);
		expect(r.padrao_por_ano).toEqual({ 2026: 4, 2025: 3 });
	});
});

describe('opções', () => {
	test('empresa inicial sem cenário: abre na primeira liberada que tem, com a competência dela', async () => {
		responder();
		const o = await servico.opcoes(req);
		expect(o.empresas.map((e) => e.valor)).toEqual([1, 2]);
		expect(o.filial_inicial).toBe(2);
		expect(o.competencia_inicial).toBe('2026-11');
	});
});

describe('controller', () => {
	test('sem 169.02 responde 403 com o caminho', async () => {
		mockEstado.permissoes = new Set();
		const res = resposta();
		await controller.index({ ...req, query: BASE }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('169 - Previsão e Realização');
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('filtros inválidos: 422 com a lista; válidos: o relatório', async () => {
		responder();
		let res = resposta();
		await controller.index({ ...req, query: {} }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('Escolha o cenário.');
		res = resposta();
		await controller.index({ ...req, query: BASE }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.cenario_texto).toBe('4 - Orçamento 2026');
	});
});
