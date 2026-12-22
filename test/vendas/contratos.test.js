/*
 * Vendas > Contratos (cad_orca TIPO 4): regras do serviço de parcelas (vigência, periodicidade, proporcional, MSG_079),
 * aprovar sem repetir títulos, cancelamento, exclusão tudo ou nada, reajuste, renovação, assinatura eletrônica com o
 * simulador local (e a trava de ambiente), 403/404/409/422 e auditoria. Sem banco: o MySQL é um roteador de SQL falso.
 * Rodar: npx jest test/vendas/contratos.test.js
 */

// ---- banco falso: cada consulta responde pela primeira regra cujo padrão casa com o SQL ----
const banco = { regras: [], gravacoes: [], id: 5000 };
const quando = (padrao, resposta) => banco.regras.unshift([padrao, resposta]);
const gravados = (padrao) => banco.gravacoes.filter((g) => padrao.test(g.sql));
jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (cb) => cb({})),
	query: jest.fn(async (sql, opcoes = {}) => {
		const repl = opcoes.replacements || {};
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) {
			banco.gravacoes.push({ sql, repl });
			if (opcoes.type === 'INSERT') return [banco.id++];
			return [];
		}
		const r = banco.regras.find(([p]) => p.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
	}),
	QueryTypes: { SELECT: 'SELECT', INSERT: 'INSERT' },
}));
jest.mock('sequelize', () => ({ ...jest.requireActual('sequelize'), QueryTypes: { SELECT: 'SELECT', INSERT: 'INSERT' } }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
	ehSupervisor: () => false,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste',
	porEmpresa: (criar) => { const v = criar(); return () => v; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
// Vendedores e comissão do pedido (decisão 12 do Gerador sobre pedido): têm teste próprio (pedido_vendedores.test.js)
jest.mock('../../services/vendas/comissao_motor/pedido_vendedores', () => ({
	gravarVendedores: jest.fn(async () => ({ criados: 0, trocado: null })), avisoComissao: jest.fn(async () => ''),
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: jest.fn(async () => ''), where: jest.fn(async () => ({})),
}));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => false) }));

const helper = require('../../utils/helper.util');
const modulos = require('../../utils/modulos_cliente');
const auditoria = require('../../utils/auditoria');
const vendedoresPedido = require('../../services/vendas/comissao_motor/pedido_vendedores');
const parcelas = require('../../services/vendas/contrato_parcelas');
const titulos = require('../../services/vendas/contrato_titulos');
const contrato = require('../../controllers/vendas/contrato_venda');
const assinatura = require('../../controllers/vendas/contrato_assinatura');
const pedidos = require('../../controllers/vendas/pedido_venda');
const gravacao = require('../../controllers/vendas/pedido_venda_gravacao');
const simulador = require('../../demo/assinatura_simulado');

const resposta = () => {
	const res = { statusCode: 200, corpo: null, headersSent: false };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: { id: 10 }, body: {}, headers: {}, ...req }, res);
	return res;
};
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

/** Registro do contrato como registroParaAcao devolve. */
let registro;
function base() {
	banco.regras = [];
	banco.gravacoes = [];
	registro = { codigo: 10, tipo: '4', situacao: 'EA', filial: 1, setor: 0, vendedor: 3, faturado: 0, separado: 0, separacao: 'N', linhas: 1, contrato_pai: null, data_pedido: null };
	quando(/AS faturado/, () => [registro]);
	quando(/information_schema\.COLUMNS/, (r) => ({
		parametros: ['PARCELA_PROPORCIONAL_CONTRATO', 'PRAZO_AVISO_VENCIMENTO_CONTRATO'],
		empresas: ['CRIAR_PARCELA_APROVAR_CONTRATO', 'SISTEMA'],
		cad_clie_auditoria: ['LIG_ID_CLIENTE'],
		integracao_assinaturaeletronicad4sign: ['STATUS_ASSINATURA_CONCLUIDA', 'COFRE_PADRAO', 'PASTA_PADRAO'],
		arquivos_upload: ['COFRE', 'PASTA'],
	}[r.tabela] || []).map((c) => ({ c })));
	quando(/information_schema\.TABLES/, [{ ok: 1 }]);
	quando(/FROM teste_principal\.parametros LIMIT 1/, [{ PARCELA_PROPORCIONAL_CONTRATO: 'N', PRAZO_AVISO_VENCIMENTO_CONTRATO: 30 }]);
	quando(/FROM teste_principal\.empresas WHERE FILIAL/, [{ CRIAR_PARCELA_APROVAR_CONTRATO: 'S', SISTEMA: 'P' }]);
	quando(/condicoes_orcamento/, [{ n: 0 }]);
	quando(/parcela_servico_condicoes_orca/, []);
	quando(/COUNT\(\*\) n FROM teste_principal\.par_orca/, [{ n: 2 }]);
	quando(/plano_financeiro WHERE CODIGO/, [{ ok: 1 }]);
	quando(/e\.TIPO_EQUIFAX equifax/, [{ codigo: 10, filial: 1, cliente: 7, cliente_financ: 0, vendedor: 3, depart: 0, responsavel: 0, projeto: 0, atividade: 0, equifax: '0' }]);
}
const parcela = (n, extra = {}) => ({ parcela_id: 100 + n, parcela: n, valor: 500, vencimento: `2027-0${n}-10`, tipo_receb: 2, faturado: 'N', titulo: null, ...extra });

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	modulos.ativo.mockImplementation(async () => false);
	delete process.env.ASSINATURA_LIBERADA;
	base();
});

/* ---------- parcelas pela vigência ---------- */

describe('parcelas do contrato (CadOrcamentos.pas GeraParcelas)', () => {
	test('mensal: uma parcela por mês no dia de vencimento, cada uma com o valor do contrato', () => {
		const r = parcelas.gerar({ inicio: '2027-01-01', fim: '2027-12-31', periodicidade: 'M', dia: 10, valor: 300, tipoRecebimento: 2 });
		expect(r.erros).toEqual([]);
		expect(r.parcelas).toHaveLength(12);
		expect(r.parcelas[0]).toEqual({ parcela: 1, vencimento: '2027-01-10', valor: 300, tipo_receb: 2 });
		expect(r.parcelas[11].vencimento).toBe('2027-12-10');
	});
	test('início depois do dia de vencimento: a primeira parcela vai para o mês seguinte', () => {
		const r = parcelas.gerar({ inicio: '2027-01-15', fim: '2027-04-14', periodicidade: 'M', dia: 10, valor: 100 });
		expect(r.parcelas.map((p) => p.vencimento)).toEqual(['2027-02-10', '2027-03-10', '2027-04-10']);
	});
	test('dia 31 em mês curto vira o último dia do mês', () => {
		const r = parcelas.gerar({ inicio: '2027-01-01', fim: '2027-03-31', periodicidade: 'M', dia: 31, valor: 100 });
		expect(r.parcelas.map((p) => p.vencimento)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
	});
	test('trimestral e anual pulam os meses do período', () => {
		expect(parcelas.gerar({ inicio: '2027-01-01', fim: '2027-12-31', periodicidade: 'T', dia: 5, valor: 1 }).parcelas.map((p) => p.vencimento))
			.toEqual(['2027-01-05', '2027-04-05', '2027-07-05', '2027-10-05']);
		expect(parcelas.gerar({ inicio: '2027-01-01', fim: '2029-06-30', periodicidade: 'A', dia: 5, valor: 1 }).parcelas).toHaveLength(3);
	});
	test('quinzenal: dois vencimentos por mês dentro da vigência', () => {
		const r = parcelas.gerar({ inicio: '2027-01-08', fim: '2027-02-28', periodicidade: 'Q', dia: 5, dia2: 20, valor: 50 });
		expect(r.parcelas.map((p) => p.vencimento)).toEqual(['2027-01-20', '2027-02-05', '2027-02-20']);
	});
	test('proporcional: a primeira e a última parcela pelos dias (valor / 30 × dias)', () => {
		const r = parcelas.gerar({ inicio: '2027-01-15', fim: '2027-04-14', periodicidade: 'M', dia: 10, diaLimite: 30, valor: 300, proporcional: true });
		expect(r.erros).toEqual([]);
		const dias = parcelas.diasProporcionais('2027-01-15', '2027-04-14', 30);
		expect(r.parcelas).toHaveLength(dias.length);
		expect(r.parcelas[0].valor).toBe(parcelas.valorProporcional(300, dias[0]));
		expect(r.parcelas[0].valor).toBeLessThan(300);
		expect(r.parcelas[r.parcelas.length - 1].valor).toBe(parcelas.valorProporcional(300, dias[dias.length - 1]));
	});
	test('proporcional: dias certos na última parcela e dia limite que não existe em fevereiro', () => {
		// início e fim contados (o desktop tirava 1 dia da última)
		expect(parcelas.diasProporcionais('2027-01-01', '2027-03-10', 0)).toEqual([30, 29, 10]);
		// dia limite 30: fevereiro vai até o último dia e os meses seguintes voltam ao dia 30
		expect(parcelas.diasProporcionais('2027-01-15', '2027-04-14', 30)).toEqual([15, 30, 30, 16]);
		const anual = parcelas.diasProporcionais('2027-01-15', '2028-01-14', 20);
		expect(anual).toHaveLength(13);
		expect(anual[0]).toBe(5);
		expect(anual[12]).toBe(26);
	});
	test('proporcional com dia limite: a última parcela não vence depois do fim da vigência', () => {
		// 10/01 a 30/06 com dia limite 20: sete períodos; a última parcela vencia em 10/07 e passa a vencer em 30/06
		const r = parcelas.gerar({ inicio: '2027-01-10', fim: '2027-06-30', periodicidade: 'M', dia: 10, diaLimite: 20, valor: 300, proporcional: true });
		expect(r.erros).toEqual([]);
		expect(r.parcelas.map((p) => p.vencimento)).toEqual(['2027-01-10', '2027-02-10', '2027-03-10', '2027-04-10', '2027-05-10', '2027-06-10', '2027-06-30']);
		expect(r.parcelas.map((p) => p.valor)).toEqual([100, 300, 300, 300, 300, 300, 110]);
		for (const dia of [1, 5, 25, 31]) {
			const outra = parcelas.gerar({ inicio: '2027-01-10', fim: '2027-06-30', periodicidade: 'M', dia, diaLimite: 20, valor: 300, proporcional: true });
			expect(outra.parcelas.every((p) => p.vencimento <= '2027-06-30')).toBe(true);
		}
	});
	test('quinzenal: o segundo dia vem das parcelas gravadas (o desktop não grava; sem parcelas, dia + 15)', () => {
		expect(parcelas.segundoDia([5, 20, 5, 20, 5], 5)).toBe(20);
		expect(parcelas.segundoDia([], 5)).toBe(20);
		expect(parcelas.segundoDia([], 0)).toBeNull();
		// dia 30 cortado para 28 em fevereiro não vira o segundo dia
		expect(parcelas.segundoDia([15, 30, 15, 28, 15, 30], 30)).toBe(15);
	});
	test('proporcional: parcelas levadas ao fim da vigência no mesmo dia viram uma só, com a soma', () => {
		const r = parcelas.gerar({ inicio: '2027-01-10', fim: '2027-06-30', periodicidade: 'M', dia: 5, diaLimite: 20, valor: 300, proporcional: true });
		const datas = r.parcelas.map((x) => x.vencimento);
		expect(new Set(datas).size).toBe(datas.length);
		expect(datas[datas.length - 1]).toBe('2027-06-30');
		expect(r.parcelas[r.parcelas.length - 1].valor).toBe(410);
		expect(r.parcelas.reduce((s, x) => s + x.valor, 0)).toBe(1710);
	});
	test('vigência, periodicidade, dia e valor obrigatórios: todos os problemas de uma vez (422)', () => {
		const r = parcelas.gerar({ inicio: '', fim: '', periodicidade: 'X', dia: 0, valor: 0 });
		expect(r.erros).toHaveLength(4);
		expect(r.erros[0]).toMatch(/período de vigência/);
	});
	test('MSG_079: sem a proporcional, a média das parcelas tem de ser o valor do contrato', () => {
		expect(parcelas.conferirValores([{ valor: 300 }, { valor: 300 }], 300, false)).toBe('');
		expect(parcelas.conferirValores([{ valor: 300 }, { valor: 150 }], 300, false)).toMatch(/não coincide/);
		expect(parcelas.conferirValores([{ valor: 300 }, { valor: 150 }], 300, true)).toBe('');
	});
});

describe('gravação do contrato (pedido_venda_gravacao)', () => {
	const { regrasContrato, regrasParcelasContrato } = gravacao.interno;
	test('vigência ausente e periodicidade inválida: 422 com a lista', () => {
		const erros = [];
		const cab = { CODIGO_RESPONSAVEL_FINANCEIRO: 0, INTERVALO_PARCELAS: 40 };
		regrasContrato({ periodicidade: 'Z' }, cab, {}, erros);
		expect(erros).toEqual(expect.arrayContaining([expect.stringMatching(/periodicidade/), expect.stringMatching(/dia de vencimento/), expect.stringMatching(/período de vigência/)]));
		expect(cab.CODIGO_RESPONSAVEL_FINANCEIRO).toBeNull();
		expect(cab.DIA_INTERVALO).toBe('D');
	});
	test('parcela sem tipo de recebimento e valor diferente do contrato', () => {
		const erros = [];
		regrasParcelasContrato([{ valor: 100, tipo_receb: 0 }, { valor: 50, tipo_receb: 2 }], 100, false, erros);
		expect(erros).toHaveLength(2);
		expect(erros[0]).toMatch(/Tipo de Recebimento/);
	});
	test('alterar contrato de empresa Educação: 409 (o cadastro pedagógico continua no desktop)', async () => {
		quando(/FROM teste_principal\.empresas WHERE FILIAL/, [{ CRIAR_PARCELA_APROVAR_CONTRATO: 'S', SISTEMA: 'E' }]);
		const res = await pedir(gravacao.alterar, { body: { observacoes: 'x' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/Educação/);
		expect(gravados(/UPDATE/)).toHaveLength(0);
	});
});

/* ---------- aprovar ---------- */

describe('aprovar contrato (u_consultacontrato.pas popAprovarClick)', () => {
	test('sem 017.26: 403 com o caminho, nada gravado', async () => {
		negar('017.26');
		const res = await pedir(contrato.aprovar);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/017\.26/);
		expect(banco.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('contrato de empresa não liberada: 404', async () => {
		registro.filial = 2;
		const res = await pedir(contrato.aprovar);
		expect(res.statusCode).toBe(404);
	});
	test('só em aberto: convertido em pedido responde 409', async () => {
		registro.situacao = 'AI';
		registro.data_pedido = '2026-10-01';
		const res = await pedir(contrato.aprovar);
		expect(res.statusCode).toBe(409);
		expect(gravados(/ct_receb/)).toHaveLength(0);
	});
	test('gera título só para a parcela sem título (não repete) e grava a auditoria', async () => {
		quando(/LEFT JOIN teste_financeiro\.ct_receb t ON t\.CODIGO = \(SELECT MAX/, [parcela(1, { titulo: 900, documento: '000000010/01-02' }), parcela(2)]);
		const res = await pedir(contrato.aprovar, { body: { plano: 3 } });
		expect(res.statusCode).toBe(200);
		const ins = gravados(/INSERT INTO teste_financeiro\.ct_receb/);
		expect(ins).toHaveLength(1);
		expect(ins[0].repl).toMatchObject({ DOCUMENTO: '000000010/02-02', PARCELA_ID: 102, CENTRO_CUSTO: 3, VALOR: 500, COMPETENCIA: '02/2027', HISTORICO: 'Contrato..: 10' });
		expect(ins[0].sql).not.toMatch(/VALOR_PAGO|DATA_PGTO|COD_CAIXA/);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_orca', acao: 'A', registroId: 10 }));
	});
	test('todos os títulos já gerados: 409, nada repetido', async () => {
		quando(/LEFT JOIN teste_financeiro\.ct_receb t ON t\.CODIGO = \(SELECT MAX/, [parcela(1, { titulo: 900 }), parcela(2, { titulo: 901 })]);
		const res = await pedir(contrato.aprovar);
		expect(res.statusCode).toBe(409);
		expect(gravados(/ct_receb/)).toHaveLength(0);
	});
	test('sem CRIAR_PARCELA_APROVAR_CONTRATO: aprova sem gerar títulos', async () => {
		quando(/FROM teste_principal\.empresas WHERE FILIAL/, [{ CRIAR_PARCELA_APROVAR_CONTRATO: 'N', SISTEMA: 'P' }]);
		const res = await pedir(contrato.aprovar);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toMatch(/não foram gerados/);
		expect(gravados(/ct_receb/)).toHaveLength(0);
	});
	test('contrato com condições de parcelamento por item: só consulta (409)', async () => {
		quando(/condicoes_orcamento/, [{ n: 2 }]);
		const res = await pedir(contrato.aprovar);
		expect(res.statusCode).toBe(409);
	});
});

/* ---------- cancelar ---------- */

describe('pedido de faturamento do contrato pedagógico (u_consultacontrato.pas MovPedidoFaturamento)', () => {
	const cond = (n, tipo, plano, centro) => ({ parcela_id: 100 + n, tipo, plano, centro, condicao: tipo });
	beforeEach(() => modulos.ativo.mockImplementation(async (m) => m === 'pedagogico'));

	test('aprovar com o módulo ativo não gera títulos e diz onde eles saem', async () => {
		quando(/LEFT JOIN teste_financeiro\.ct_receb/, [parcela(1), parcela(2)]);
		const res = await pedir(contrato.aprovar);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toMatch(/Autorizar pedido de faturamento/);
		expect(gravados(/INSERT INTO teste_financeiro\.ct_receb/)).toHaveLength(0);
	});
	test('autoriza o contrato que é só consulta: AI com data e hora, títulos com plano, centro e tipo da condição', async () => {
		quando(/condicoes_orcamento/, [{ n: 3 }]);
		quando(/parcela_servico_condicoes_orca/, [cond(1, 1, 77, 5), cond(2, 2, 88, 6)]);
		quando(/LEFT JOIN teste_financeiro\.ct_receb/, [parcela(1), parcela(2), parcela(3)]);
		const res = await pedir(contrato.autorizar, { body: { plano: 9 } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.situacao).toBe('AI');
		const t = gravados(/INSERT INTO teste_financeiro\.ct_receb/).map((g) => g.repl);
		expect(t.map((x) => [x.CENTRO_CUSTO, x.DEPART, x.TIPO_CONDICAO_PARCELA_ID])).toEqual([[77, 5, 1], [88, 6, 2], [9, 0, undefined]]);
		const [u] = gravados(/UPDATE teste_principal\.cad_orca SET SITUACAO = 'AI'/);
		expect(u.repl.data).toMatch(/^\d{4}-\d\d-\d\d$/);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});
	test('numeração: matrícula única 01-01 e mensalidades na sua contagem; duas únicas entram na sequência', () => {
		const ps = [parcela(1), { ...parcela(2), parcela: 1 }, { ...parcela(3), parcela: 2 }];
		const mapa = (...l) => new Map(l.map(([n, tipo]) => [100 + n, { tipo }]));
		expect([...titulos.numeracao(ps, mapa([1, 1], [2, 2], [3, 2])).values()]).toEqual([{ numero: 1, total: 1 }, { numero: 1, total: 2 }, { numero: 2, total: 2 }]);
		expect([...titulos.numeracao(ps, mapa([1, 1], [2, 2], [3, 3])).values()].map((x) => `${x.numero}-${x.total}`)).toEqual(['1-3', '2-3', '3-3']);
		expect([...titulos.numeracao([parcela(1), parcela(2)], new Map()).values()]).toEqual([{ numero: 1, total: 2 }, { numero: 2, total: 2 }]);
	});
	test('títulos já gerados não se repetem e o contrato é autorizado', async () => {
		quando(/LEFT JOIN teste_financeiro\.ct_receb/, [parcela(1, { titulo: 8 })]);
		const res = await pedir(contrato.autorizar);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toMatch(/não foram repetidos/);
		expect(gravados(/ct_receb/)).toHaveLength(0);
	});
	test('autorizar: módulo desligado e fora de aberto 409, sem parcelas 422, sem 017.11 403; nada gravado', async () => {
		modulos.ativo.mockImplementation(async () => false);
		expect((await pedir(contrato.autorizar)).statusCode).toBe(409);
		modulos.ativo.mockImplementation(async () => true);
		registro.situacao = 'RE';
		expect((await pedir(contrato.autorizar)).statusCode).toBe(409);
		registro.situacao = 'EA';
		quando(/COUNT\(\*\) n FROM teste_principal\.par_orca/, [{ n: 0 }]);
		expect((await pedir(contrato.autorizar)).statusCode).toBe(422);
		negar('017.11');
		expect((await pedir(contrato.autorizar)).statusCode).toBe(403);
		expect(banco.gravacoes).toHaveLength(0);
	});

	const titulo = (extra = {}) => ({ codigo: 1, documento: '000000010/01-02', valor: 500, pago: 0, remessa: 'N', agrupado: 0, agrupou: 0, boleto_registrado: 0, pagamento: null, ...extra });
	const estornar = () => pedir(pedidos.estornar, { body: { motivo: 'turma errada' } });
	test('estornar exclui os títulos em aberto e volta para EA', async () => {
		registro.situacao = 'AI';
		quando(/t\.EM_REMESSA remessa/, [titulo(), titulo({ codigo: 2, documento: '000000010/02-02' })]);
		const res = await estornar();
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toMatch(/2 título\(s\)/);
		expect(gravados(/DELETE FROM teste_financeiro\.ct_receb/)[0].repl.ids).toEqual([1, 2]);
		expect(auditoria.registrar.mock.calls[0][1].depois.titulos_excluidos).toMatch(/01-02, 000000010\/02-02/);
	});
	test.each([['pago', { pago: 10 }], ['em remessa', { remessa: 'S' }], ['com boleto registrado', { boleto_registrado: 1 }], ['agrupado', { agrupado: 5 }]])('estornar com título %s: 409 e nada gravado', async (_, extra) => {
		registro.situacao = 'AI';
		quando(/t\.EM_REMESSA remessa/, [titulo({ codigo: 2 }), titulo(extra)]);
		const res = await estornar();
		expect(res.statusCode).toBe(409);
		expect(res.corpo.erros).toHaveLength(1);
		expect(banco.gravacoes).toHaveLength(0);
	});
	test('estornar já faturado: 409; módulo desligado: não mexe nos títulos', async () => {
		registro.situacao = 'AI';
		registro.faturado = 1;
		expect((await estornar()).statusCode).toBe(409);
		registro.faturado = 0;
		modulos.ativo.mockImplementation(async () => false);
		quando(/t\.EM_REMESSA remessa/, [titulo({ pago: 10 })]);
		expect((await estornar()).statusCode).toBe(200);
		expect(gravados(/ct_receb/)).toHaveLength(0);
	});

	test('listagem: contrato com condições por item ou de empresa Educação vem marcado como só consulta', async () => {
		quando(/SELECT DISTINCT ORCAMENTO codigo/, [{ codigo: 11 }]);
		quando(/FROM teste_principal\.empresas WHERE FILIAL/, (r) => [{ SISTEMA: Object.values(r).map(Number).includes(2) ? 'E' : 'P' }]);
		const l = await contrato.marcarSomenteConsulta([{ codigo: 10, filial: 1 }, { codigo: 11, filial: 1 }, { codigo: 12, filial: 2 }]);
		expect(l[0].somente_consulta).toBe('');
		expect(l[1].somente_consulta).toMatch(/condições de parcelamento/);
		expect(l[2].somente_consulta).toMatch(/Educação/);
	});
	test('carnê: parcela e total do documento, contratos sem parcelas listados à parte', async () => {
		quando(/empresa_cnpj/, [{ codigo: 10, aluno: 'Aluno' }, { codigo: 11 }]);
		quando(/t\.VALORDESCONTOPONTUALIDADE bonus/, [{ contrato: 10, documento: '000000010/02-11', parcela: 2, valor: '350.00', vencimento: '2027-02-10', bonus: '20.00' }]);
		const res = await pedir(contrato.carne, { query: { ids: '10,11,10' } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.contratos).toHaveLength(1);
		expect(res.corpo.contratos[0].parcelas[0]).toMatchObject({ parcela: 2, total: 11, valor: 350, bonus: 20 });
		expect(res.corpo.sem_parcelas).toEqual([11]);
	});
	test('carnê: nenhum ou mais de 10 contratos 422, sem parcelas em aberto 422, permissão pela situação 403', async () => {
		expect((await pedir(contrato.carne)).statusCode).toBe(422);
		expect((await pedir(contrato.carne, { query: { ids: '1,2,3,4,5,6,7,8,9,10,11' } })).statusCode).toBe(422);
		expect((await pedir(contrato.carne, { query: { ids: '10' } })).statusCode).toBe(422);
		negar('017.08');
		expect((await pedir(contrato.carne, { query: { ids: '10' } })).statusCode).toBe(403);
		registro.situacao = 'AI';
		negar('019.07');
		expect((await pedir(contrato.carne, { query: { ids: '10' } })).statusCode).toBe(403);
	});
});

describe('cancelar contrato (u_cancelamentocontrato.pas)', () => {
	const corpoOk = { motivo_id: 2, motivo: 'teste', plano: 3 };
	beforeEach(() => {
		quando(/motivo_cancelamento_contrato WHERE ID_MOTIVO/, [{ d: 'Troca de fornecedor' }]);
		quando(/FROM teste_principal\.cad_orca WHERE CODIGO = :codigo/, [{ filial: 1, cliente: 7, cf: 0, vendedor: 8 }]);
		quando(/tip_rece WHERE CODIGO/, [{ ok: 1 }]);
	});
	test('sem 019.25: 403', async () => {
		negar('019.25');
		const res = await pedir(contrato.cancelar, { body: corpoOk });
		expect(res.statusCode).toBe(403);
		expect(banco.gravacoes).toHaveLength(0);
	});
	test('sem motivo e sem plano: 422 com os dois problemas', async () => {
		const res = await pedir(contrato.cancelar, { body: {} });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(2);
	});
	test('título em remessa: 409 e nada excluído', async () => {
		quando(/JOIN teste_principal\.par_orca p ON p\.CODIGO = t\.PARCELA_ID/, [{ codigo: 1, documento: 'D1', valor: 10, pago: 0, remessa: 'S', agrupado: 0, agrupou: 0 }]);
		const res = await pedir(contrato.cancelar, { body: corpoOk });
		expect(res.statusCode).toBe(409);
		expect(gravados(/DELETE|SITUACAO = 'CA'/)).toHaveLength(0);
	});
	test('título com boleto registrado no banco (API) e não baixado: 409 com a lista e nada gravado', async () => {
		quando(/JOIN teste_principal\.par_orca p ON p\.CODIGO = t\.PARCELA_ID/, [
			{ codigo: 1, documento: 'D1', valor: 10, pago: 0, remessa: 'N', boleto_registrado: 1, agrupado: 0, agrupou: 0 },
			{ codigo: 2, documento: 'D2', valor: 10, pago: 0, remessa: 'S', boleto_registrado: 0, agrupado: 0, agrupou: 0 },
			{ codigo: 3, documento: 'D3', valor: 10, pago: 0, remessa: 'N', boleto_registrado: 0, agrupado: 0, agrupou: 0 },
		]);
		const res = await pedir(contrato.cancelar, { body: corpoOk });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/D1 tem boleto registrado/);
		expect(res.corpo.message).toMatch(/D2 está em remessa/);
		expect(res.corpo.bloqueados.map((b) => b.codigo)).toEqual(['D1', 'D2']);
		expect(gravados(/DELETE|SITUACAO = 'CA'|INSERT/)).toHaveLength(0);
	});
	test('apaga os títulos sem nada pago, mantém os pagos, grava o motivo, a multa e SEMPRE marca CA', async () => {
		quando(/JOIN teste_principal\.par_orca p ON p\.CODIGO = t\.PARCELA_ID/, [
			{ codigo: 1, documento: 'D1', valor: 10, pago: 0, remessa: 'N', agrupado: 0, agrupou: 0, vencimento: '2027-01-10' },
			{ codigo: 2, documento: 'D2', valor: 10, pago: 10, remessa: 'N', agrupado: 0, agrupou: 0, pagamento: '2026-12-10' },
		]);
		const res = await pedir(contrato.cancelar, { body: { ...corpoOk, multa: { valor: 300, vencimento: '2027-02-01', tipo_receb: 2, parcelas: 2 } } });
		expect(res.statusCode).toBe(200);
		expect(gravados(/DELETE FROM teste_financeiro\.ct_receb/)[0].repl.ids).toEqual([1]);
		expect(gravados(/INSERT INTO teste_principal\.motivo_can_contrato/)).toHaveLength(1);
		const multa = gravados(/INSERT INTO teste_financeiro\.ct_receb/);
		expect(multa.map((m) => m.repl.DOCUMENTO)).toEqual(['C000000010/01-02', 'C000000010/02-02']);
		expect(multa.map((m) => m.repl.VALOR)).toEqual([150, 150]);
		// Vendedor dos títulos da multa: o do contrato (8), não o usuário logado (3)
		expect(multa.map((m) => m.repl.VENDEDOR)).toEqual([8, 8]);
		expect(gravados(/SET SITUACAO = 'CA'/)).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', registroId: 10 }));
	});
	test('em aberto sem títulos (não aprovado): 409 pedindo Reprovar/Excluir', async () => {
		const res = await pedir(contrato.cancelar, { body: corpoOk });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/Reprovar ou Excluir/);
	});
});

/* ---------- exclusão ---------- */

describe('excluir contratos (tudo ou nada)', () => {
	test('título pago: 409 listando o motivo e nenhum excluído', async () => {
		quando(/adendos,\s*\(SELECT COUNT/, [{ adendos: 0, renovacoes: 0 }]);
		quando(/JOIN teste_principal\.par_orca p ON p\.CODIGO = t\.PARCELA_ID/, [{ codigo: 1, documento: 'D1', valor: 10, pago: 10, remessa: 'N', agrupado: 0, agrupou: 0 }]);
		const res = resposta();
		await contrato.excluir({ userId: 3, query: {} }, res, [10], '');
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados[0].motivo).toMatch(/pago/);
		expect(gravados(/DELETE/)).toHaveLength(0);
	});
	test('título com boleto registrado ou em remessa: 409 listando todos e nenhum excluído', async () => {
		quando(/adendos,\s*\(SELECT COUNT/, [{ adendos: 0, renovacoes: 0 }]);
		quando(/JOIN teste_principal\.par_orca p ON p\.CODIGO = t\.PARCELA_ID/, [
			{ codigo: 1, documento: 'D1', valor: 10, pago: 0, remessa: 'N', boleto_registrado: 1, agrupado: 0, agrupou: 0 },
			{ codigo: 2, documento: 'D2', valor: 10, pago: 0, remessa: 'S', boleto_registrado: 0, agrupado: 0, agrupou: 0 },
		]);
		const res = resposta();
		await contrato.excluir({ userId: 3, query: {} }, res, [10], '');
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados[0].motivo).toMatch(/D1 tem boleto registrado.*D2 está em remessa/);
		expect(gravados(/DELETE/)).toHaveLength(0);
	});
	test('com adendo: 409', async () => {
		quando(/adendos,\s*\(SELECT COUNT/, [{ adendos: 1, renovacoes: 0 }]);
		const res = resposta();
		await contrato.excluir({ userId: 3, query: {} }, res, [10], '');
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados[0].motivo).toMatch(/adendo/);
	});
	test('convertido em pedido: 409 com o caminho de cancelar', async () => {
		registro.situacao = 'AI';
		const res = resposta();
		await contrato.excluir({ userId: 3, query: {} }, res, [10], '');
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados[0].motivo).toMatch(/Cancelar contrato/);
	});
	test('em aberto sem títulos pagos: exclui numa transação e registra E na auditoria', async () => {
		quando(/adendos,\s*\(SELECT COUNT/, [{ adendos: 0, renovacoes: 0 }]);
		quando(/JOIN teste_principal\.par_orca p ON p\.CODIGO = t\.PARCELA_ID/, [{ codigo: 1, documento: 'D1', valor: 10, pago: 0, remessa: 'N', agrupado: 0, agrupou: 0 }]);
		const res = resposta();
		await contrato.excluir({ userId: 3, query: {} }, res, [10], '');
		expect(res.statusCode).toBe(200);
		expect(gravados(/DELETE FROM teste_principal\.cad_orca/)).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 10 }));
	});
	test('DELETE /pedidos_venda sem 017.07: 403', async () => {
		negar('017.07');
		const res = await pedir(pedidos.excluir, { params: { ids: '10' } });
		expect(res.statusCode).toBe(403);
	});
});

/* ---------- reajuste ---------- */

describe('reajuste de contratos', () => {
	test('sem 017.84: 403', async () => {
		negar('017.84');
		const res = await pedir(contrato.reajustePrevia, { body: { ids: [10], percentual: 5 } });
		expect(res.statusCode).toBe(403);
	});
	test('percentual ausente: 422', async () => {
		const res = await pedir(contrato.reajustePrevia, { body: { ids: [10] } });
		expect(res.statusCode).toBe(422);
	});
	test('prévia: título pago e parcela faturada ficam como estão', async () => {
		quando(/SELECT TOTAL_GERAL total FROM/, [{ total: 1000 }]);
		quando(/LEFT JOIN teste_financeiro\.ct_receb t ON t\.CODIGO = \(SELECT MAX/, [
			parcela(1, { vencimento: '2027-01-10', titulo: 1, documento: 'D1', valor_titulo: 500, valor_pago: 500 }),
			parcela(2, { vencimento: '2027-02-10', titulo: 2, documento: 'D2', valor_titulo: 500, valor_pago: 0 }),
			parcela(3, { vencimento: '2027-03-10', faturado: 'S' }),
			parcela(4, { vencimento: '2026-01-10' }),
		]);
		const res = await pedir(contrato.reajustePrevia, { body: { ids: [10], percentual: 10, a_partir_de: '2027-01-01' } });
		expect(res.statusCode).toBe(200);
		const c = res.corpo.contratos[0];
		expect(c.valor_depois).toBe(1100);
		expect(c.parcelas.map((p) => [p.parcela, p.depois])).toEqual([[2, 550]]);
		expect(c.titulos.map((t) => [t.codigo, t.depois])).toEqual([[2, 550]]);
		expect(c.ignoradas.map((i) => i.parcela)).toEqual([1, 3]);
	});
	test('contrato cancelado no lote: 409 e nenhum reajustado', async () => {
		registro.situacao = 'CA';
		const res = await pedir(contrato.reajustar, { body: { ids: [10], percentual: 5 } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados[0].codigo).toBe(10);
		expect(gravados(/UPDATE/)).toHaveLength(0);
		expect(vendedoresPedido.avisoComissao).not.toHaveBeenCalled();
	});
	test('grava o reajuste e recalcula a comissão depois; falha vira aviso', async () => {
		quando(/SELECT TOTAL_GERAL total FROM/, [{ total: 1000 }]);
		quando(/LEFT JOIN teste_financeiro\.ct_receb t ON t\.CODIGO = \(SELECT MAX/, [parcela(1, { vencimento: '2027-01-10' })]);
		vendedoresPedido.avisoComissao.mockResolvedValueOnce('A comissão do pedido não foi calculada: recalcule pelo Gerador de comissões (modo Pedidos).');
		const res = await pedir(contrato.reajustar, { body: { ids: [10], percentual: 10, a_partir_de: '2027-01-01' } });
		expect(res.statusCode).toBe(200);
		expect(vendedoresPedido.gravarVendedores).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ codigo: 10 }));
		expect(vendedoresPedido.avisoComissao).toHaveBeenCalledWith(10);
		expect(res.corpo.aviso).toMatch(/contrato\(s\) 10: recalcule pelo Gerador/);
	});
});

/* ---------- renovação ---------- */

describe('renovação de contrato', () => {
	beforeEach(() => {
		quando(/STATUS_RENOVACAO_CONTRATO renovacao,/, [{ inicio: '2026-01-01', fim: '2026-12-31', periodicidade: 'M', dia: 10, dia_limite: 0, total: 200, renovacao: 'NOVO', renovado_para: null }]);
		quando(/SELECT DISTINCT DAY\(VENCIMENTO\)/, [{ d: 10 }]);
		quando(/SELECT TIPO_RECEB t FROM/, [{ t: 2 }]);
	});
	test('sem 017.85: 403', async () => {
		negar('017.85');
		const res = await pedir(contrato.renovar);
		expect(res.statusCode).toBe(403);
	});
	test('já renovado: 409', async () => {
		quando(/STATUS_RENOVACAO_CONTRATO renovacao,/, [{ inicio: '2026-01-01', fim: '2026-12-31', periodicidade: 'M', dia: 10, total: 200, renovacao: 'RENOVADO', renovado_para: 33 }]);
		const res = await pedir(contrato.renovar);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/33/);
	});
	test('cria a continuação (vigência seguinte, parcelas reajustadas) e marca o anterior como RENOVADO', async () => {
		const res = await pedir(contrato.renovar, { body: { percentual: 10 } });
		expect(res.statusCode).toBe(201);
		const cab = gravados(/INSERT INTO teste_principal\.cad_orca/)[0];
		expect(cab.repl).toMatchObject({ ASSINATURA_ORIGEM_ID: 10, INICIO_VIGENCIA: '2027-01-01', FIM_VIGENCIA: '2027-12-31', SITUACAO: 'EA' });
		const par = gravados(/INSERT INTO teste_principal\.par_orca/);
		expect(par).toHaveLength(12);
		expect(par[0].repl).toMatchObject({ valor: 220, vencimento: '2027-01-10', tipo: 2 });
		expect(gravados(/STATUS_RENOVACAO_CONTRATO = 'RENOVADO'/)).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		// a lista de vendedores do contrato novo é conferida na transação e a comissão calculada depois dela
		expect(vendedoresPedido.gravarVendedores).toHaveBeenCalledTimes(1);
		expect(vendedoresPedido.avisoComissao).toHaveBeenCalledTimes(1);
	});
	test('comissão que falha não desfaz a renovação: vira aviso', async () => {
		vendedoresPedido.avisoComissao.mockResolvedValueOnce('A comissão do pedido não foi calculada: recalcule pelo Gerador de comissões (modo Pedidos).');
		const res = await pedir(contrato.renovar, { body: { percentual: 10 } });
		expect(res.statusCode).toBe(201);
		expect(res.corpo.aviso).toMatch(/Gerador de comissões/);
	});
});

/* ---------- adendo ---------- */

describe('adendo', () => {
	test('adendo de um adendo: 409', async () => {
		registro.contrato_pai = 4;
		const res = await pedir(contrato.adendo);
		expect(res.statusCode).toBe(409);
	});
	test('sem 017.12: 403', async () => {
		negar('017.12');
		expect((await pedir(contrato.adendo)).statusCode).toBe(403);
	});
});

/* ---------- assinatura eletrônica (simulador local) ---------- */

describe('assinatura eletrônica', () => {
	let sim;
	let porta;
	beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
	afterAll(() => sim.fechar());
	const PDF = Buffer.from('%PDF-1.4 teste').toString('base64');
	const configXkey = (url) => quando(/integracao_assinaturaeletronica\s/, [{ url, token: simulador.TOKEN_XKEY, identificador: 'x', salva: 'N' }]);
	beforeEach(() => {
		quando(/FROM teste_principal\.contrato_assinatura WHERE CONTRATO_ID = :codigo ORDER BY ID DESC LIMIT 1/, []);
	});
	test('sem 017.86: 403', async () => {
		negar('017.86');
		expect((await pedir(assinatura.enviar, { body: { pdf: PDF } })).statusCode).toBe(403);
	});
	test('sem signatário com e-mail: 422', async () => {
		configXkey(`http://127.0.0.1:${porta}/xkey`);
		const res = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ nome: 'Sem e-mail', email: 'invalido' }] } });
		expect(res.statusCode).toBe(422);
	});
	test('sem plataforma ativa: 409', async () => {
		const res = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ email: 'a@exemplo.com.br' }] } });
		expect(res.statusCode).toBe(409);
	});
	test('trava: endereço externo sem ASSINATURA_LIBERADA=S não sai da máquina (409)', async () => {
		configXkey('https://assinatura.exemplo.com.br');
		const espiao = jest.spyOn(global, 'fetch');
		const res = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ email: 'a@exemplo.com.br' }] } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/ASSINATURA_LIBERADA/);
		expect(espiao).not.toHaveBeenCalled();
		espiao.mockRestore();
	});
	test('envia pelo simulador, grava ENVIADO (sem o token na resposta) e o retorno marca ASSINADO', async () => {
		configXkey(`http://127.0.0.1:${porta}/xkey`);
		const res = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ nome: 'Ana', email: 'ana@exemplo.com.br' }] } });
		expect(res.statusCode).toBe(201);
		expect(JSON.stringify(res.corpo)).not.toMatch(/token-ficticio/);
		const ins = gravados(/INSERT INTO teste_principal\.contrato_assinatura/)[0];
		expect(ins.repl.plataforma).toBe('XKEY');
		const doc = [...sim.documentos().values()].find((d) => d.id === ins.repl.documento);
		expect(doc.situacao).toBe('ENVIADO');
		// Retorno da plataforma
		quando(/WHERE RETORNO_CHAVE = :chave/, [{ id: 1, contrato: 10, documento: ins.repl.documento, situacao: 'ENVIADO' }]);
		const ret = await pedir(assinatura.retorno, { params: { chave: ins.repl.retorno }, body: { document_key: ins.repl.documento, status: 'signed' } });
		expect(ret.statusCode).toBe(200);
		expect(gravados(/SET SITUACAO = :situacao/)[0].repl.situacao).toBe('ASSINADO');
	});
	test('retorno com chave desconhecida: 404', async () => {
		const res = await pedir(assinatura.retorno, { params: { chave: 'a'.repeat(32) }, body: {} });
		expect(res.statusCode).toBe(404);
	});
	/* ---- D4Sign (endereços e formato da documentação docapi.d4sign.com.br, pelo simulador) ---- */
	describe('D4Sign', () => {
		const express = require('express');
		let api;
		let portaApi;
		let envio;
		const configD4 = (url, extra = {}) => quando(/integracao_assinaturaeletronicad4sign WHERE/, [{
			url, token: simulador.TOKEN_D4, chave: simulador.CHAVE_D4, salva: 'S', altera_status: 'S', status: 7, status_concluida: 8, ...extra,
		}]);
		const docSim = (id) => sim.documentos().get(id);
		// Envio gravado: a leitura do retorno devolve ENVIADO até a primeira troca de situação (como o banco real)
		const ligarEnvio = () => {
			const ins = gravados(/INSERT INTO teste_principal\.contrato_assinatura/).pop();
			envio = { id: 1, contrato: 10, plataforma: 'D4SIGN', documento: ins.repl.documento, chave: ins.repl.chave, retorno: ins.repl.retorno, signatarios: ins.repl.signatarios };
			const situacao = () => { const g = gravados(/SET SITUACAO = :situacao/).pop(); return g ? g.repl.situacao : 'ENVIADO'; };
			const mensagem = () => { const g = gravados(/SET (SITUACAO = :situacao, )?ATUALIZADO_EM = NOW\(\), MENSAGEM = :mensagem/).pop(); return g ? g.repl.mensagem : null; };
			quando(/WHERE RETORNO_CHAVE = :chave/, () => [{ ...envio, situacao: situacao(), mensagem: mensagem() }]);
			quando(/FROM teste_principal\.contrato_assinatura WHERE CONTRATO_ID = :codigo ORDER BY ID DESC LIMIT 1/, () => [{ ...envio, situacao: situacao() }]);
			return envio;
		};
		beforeAll(async () => {
			api = express();
			api.use(express.urlencoded({ extended: true }));
			api.use(express.json());
			api.post('/pedidos_venda/contratos/assinatura/retorno/:chave', assinatura.lerFormulario, assinatura.retorno);
			const s = await new Promise((ok) => { const x = api.listen(0, '127.0.0.1', () => ok(x)); });
			api.servidor = s;
			portaApi = s.address().port;
		});
		afterAll(() => new Promise((ok) => api.servidor.close(ok)));
		beforeEach(() => {
			process.env.ASSINATURA_RETORNO_URL = `http://127.0.0.1:${portaApi}`;
			quando(/FROM teste_publico\.cad_status WHERE CODIGO = :status/, (r) => [{ codigo: r.status, descricao: `Status ${r.status}`, orcamentos: 'S', pedidos: 'S' }]);
			quando(/SELECT FILIAL filial FROM teste_principal\.cad_orca/, [{ filial: 1 }]);
		});
		afterEach(() => { delete process.env.ASSINATURA_RETORNO_URL; });
		const enviar = async (signatarios = [{ nome: 'Ana', email: 'ana@exemplo.com.br' }, { nome: 'Bruno', email: 'bruno@exemplo.com.br' }]) => {
			configD4(`http://127.0.0.1:${porta}/d4sign`);
			return pedir(assinatura.enviar, { body: { pdf: PDF, signatarios } });
		};

		test('envio: tokenAPI/cryptKey na query, upload, webhook com a chave do envio, createlist, sendtosigner, PDF guardado e status da solicitação', async () => {
			const espiao = jest.spyOn(global, 'fetch');
			const res = await enviar();
			expect(res.statusCode).toBe(201);
			expect(JSON.stringify(res.corpo)).not.toMatch(/token-ficticio|chave-ficticia/);
			const urls = espiao.mock.calls.map(([u, o]) => `${(o && o.method) || 'GET'} ${new URL(u).pathname}`);
			expect(urls).toEqual([
				'GET /d4sign/api/v1/safes',
				'POST /d4sign/api/v1/documents/cofre-ficticio-0001/upload',
				expect.stringMatching(/^POST \/d4sign\/api\/v1\/documents\/[0-9a-f-]{36}\/webhooks$/),
				expect.stringMatching(/\/createlist$/),
				expect.stringMatching(/\/sendtosigner$/),
			]);
			expect(new URL(espiao.mock.calls[0][0]).searchParams.get('tokenAPI')).toBe(simulador.TOKEN_D4);
			espiao.mockRestore();
			const e = ligarEnvio();
			const doc = docSim(e.documento);
			expect(doc.statusId).toBe(3);
			expect(doc.webhook).toBe(`http://127.0.0.1:${portaApi}/pedidos_venda/contratos/assinatura/retorno/${e.retorno}`);
			expect(doc.signatarios.map((x) => x.email)).toEqual(['ana@exemplo.com.br', 'bruno@exemplo.com.br']);
			expect(e.chave).toBe(doc.signatarios[0].key_signer);
			// SALVA_CONTRATO = S: o PDF enviado em CONTRATO_B64 (como o desktop)
			expect(gravados(/INSERT INTO teste_principal\.assinatura_eletronica/)[0].repl.b64).toBe(PDF);
			// ALTERA_STATUS = S: STATUS_SOLICITACAO_ASSINATURA (7) pela troca de status com log_status
			expect(gravados(/UPDATE teste_principal\.cad_orca SET STATUS = :status/)[0].repl.status).toBe(7);
			expect(gravados(/INSERT INTO teste_xlog\.log_status/)[0].repl.historico).toBe('Alteração de status do Orçamento: 10(7/Status 7) - antes: 0/Nenhum - assinatura eletrônica (D4Sign)');
			expect(res.corpo.status_nome).toBe('Status 7');
		});

		test('sem ASSINATURA_RETORNO_URL e plataforma real: não cadastra webhook (e avisa); trava continua valendo', async () => {
			delete process.env.ASSINATURA_RETORNO_URL;
			configD4('https://secure.d4sign.com.br');
			const espiao = jest.spyOn(global, 'fetch');
			const res = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ email: 'a@exemplo.com.br' }] } });
			expect(res.statusCode).toBe(409);
			expect(res.corpo.message).toMatch(/ASSINATURA_LIBERADA/);
			expect(espiao).not.toHaveBeenCalled();
			espiao.mockRestore();
		});

		test('sem ALTERA_STATUS: não troca o status; sem SALVA_CONTRATO: não guarda o PDF', async () => {
			configD4(`http://127.0.0.1:${porta}/d4sign`, { altera_status: 'N', salva: 'N' });
			const res = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ email: 'a@exemplo.com.br' }] } });
			expect(res.statusCode).toBe(201);
			expect(gravados(/cad_orca SET STATUS/)).toHaveLength(0);
			expect(gravados(/INSERT INTO teste_principal\.assinatura_eletronica/)[0].repl.b64).toBe('');
		});

		test('webhook no formato D4Sign (urlencoded): 4 por signatário só muda a mensagem, 1 marca ASSINADO e troca o status; repetido não grava de novo', async () => {
			await enviar();
			const e = ligarEnvio();
			banco.gravacoes = [];
			auditoria.registrar.mockClear();
			const envios = await sim.retornar(e.documento, 'assinado');
			expect(envios.map((x) => [x.tipo, x.status])).toEqual([['4', 200], ['4', 200], ['1', 200]]);
			const mudancas = gravados(/SET SITUACAO = :situacao/);
			expect(mudancas).toHaveLength(1);
			expect(mudancas[0].repl.situacao).toBe('ASSINADO');
			expect(gravados(/MENSAGEM = :mensagem WHERE ID = :id AND SITUACAO = 'ENVIADO'/).filter((g) => !/SET SITUACAO/.test(g.sql)).map((g) => g.repl.mensagem))
				.toEqual([expect.stringMatching(/ana@exemplo/), expect.stringMatching(/bruno@exemplo/)]);
			// STATUS_ASSINATURA_CONCLUIDA (8), sem usuário: o log_status leva o nome da plataforma
			expect(gravados(/cad_orca SET STATUS = :status/).map((g) => g.repl.status)).toEqual([8]);
			expect(gravados(/INSERT INTO teste_xlog\.log_status/)[0].repl.apelido).toBe('D4Sign');
			expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ userId: 0, origemAuditoria: 'ASSINATURA' }), expect.objectContaining({ depois: { assinatura: 'Assinado' } }));
			// Idempotência: a D4Sign repete o POST; nada é gravado de novo e a resposta não traz dados
			const total = banco.gravacoes.length;
			const r = await fetch(`http://127.0.0.1:${portaApi}/pedidos_venda/contratos/assinatura/retorno/${e.retorno}`, {
				method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ uuid: e.documento, type_post: '1', message: 'Finished document' }),
			});
			expect(r.status).toBe(200);
			expect(await r.json()).toEqual({ ok: true });
			expect(banco.gravacoes.length).toBe(total);
		});

		test('webhook em form-data (multipart) e evento 2 repetido: grava a mensagem uma vez', async () => {
			await enviar();
			const e = ligarEnvio();
			banco.gravacoes = [];
			const postar = () => { const f = new FormData(); f.append('uuid', e.documento); f.append('type_post', '2'); f.append('message', 'E-mail not sent'); f.append('email', 'ana@exemplo.com.br'); return fetch(`http://127.0.0.1:${portaApi}/pedidos_venda/contratos/assinatura/retorno/${e.retorno}`, { method: 'POST', body: f }); };
			expect((await postar()).status).toBe(200);
			expect((await postar()).status).toBe(200);
			expect(gravados(/SET SITUACAO/)).toHaveLength(0);
			expect(gravados(/MENSAGEM = :mensagem/).map((g) => g.repl.mensagem)).toEqual(['e-mail não entregue a ana@exemplo.com.br (retorno da plataforma)']);
			expect(gravados(/INSERT INTO teste_principal\.obs_orc/)).toHaveLength(1);
		});

		test('webhook 3 (cancelado na D4Sign) marca CANCELADO; uuid de outro documento ou ausente: 409', async () => {
			await enviar();
			const e = ligarEnvio();
			const outro = await pedir(assinatura.retorno, { params: { chave: e.retorno }, body: { uuid: '00000000-0000-0000-0000-000000000000', type_post: '1' } });
			expect(outro.statusCode).toBe(409);
			const sem = await pedir(assinatura.retorno, { params: { chave: e.retorno }, body: { type_post: '1' } });
			expect(sem.statusCode).toBe(409);
			expect(gravados(/SET SITUACAO/)).toHaveLength(0);
			const ret = await pedir(assinatura.retorno, { params: { chave: e.retorno }, body: { uuid: e.documento, type_post: '3', message: 'Cancelled document' } });
			expect(ret.statusCode).toBe(200);
			expect(gravados(/SET SITUACAO = :situacao/)[0].repl.situacao).toBe('CANCELADO');
			expect(gravados(/cad_orca SET STATUS/).map((g) => g.repl.status)).toEqual([7]); // só o da solicitação
		});

		test('reenviar: /resend com email e key_signer de cada signatário que ainda não assinou (lidos em /list)', async () => {
			await enviar();
			const e = ligarEnvio();
			docSim(e.documento).signatarios[0].signed = '1';
			const res = await pedir(assinatura.reenviar);
			expect(res.statusCode).toBe(200);
			expect(res.corpo.enviados).toBe(1);
			expect(docSim(e.documento).signatarios.map((x) => x.lembretes || 0)).toEqual([0, 1]);
			expect(gravados(/'REENVIO'/)).toHaveLength(1);
		});

		test('reenviar sem 017.86: 403, nada sai', async () => {
			negar('017.86');
			expect((await pedir(assinatura.reenviar)).statusCode).toBe(403);
		});

		test('cancelar: POST /cancel na D4Sign, CANCELADO e CANCELAMENTO para o desktop', async () => {
			await enviar();
			const e = ligarEnvio();
			const res = await pedir(assinatura.cancelar);
			expect(res.statusCode).toBe(200);
			expect(docSim(e.documento).statusId).toBe(6);
			expect(docSim(e.documento).comentario).toBe('Cancelado pelo SAX Web');
			expect(gravados(/SET SITUACAO = :situacao/)[0].repl.situacao).toBe('CANCELADO');
			expect(gravados(/'CANCELAMENTO'|:acao/).some((g) => g.repl.acao === 'CANCELAMENTO')).toBe(true);
			// Cancelado: o retorno 3 que a D4Sign manda depois não grava de novo
			const antes = banco.gravacoes.length;
			await pedir(assinatura.retorno, { params: { chave: e.retorno }, body: { uuid: e.documento, type_post: '3' } });
			expect(banco.gravacoes.length).toBe(antes);
		});

		test('atualizar: fase 4 (finalizado) marca ASSINADO e aplica o status de assinatura concluída', async () => {
			await enviar();
			const e = ligarEnvio();
			docSim(e.documento).statusId = 4;
			const res = await pedir(assinatura.atualizar);
			expect(res.statusCode).toBe(200);
			expect(gravados(/SET SITUACAO = :situacao/)[0].repl.situacao).toBe('ASSINADO');
			expect(gravados(/cad_orca SET STATUS = :status/).map((g) => g.repl.status)).toEqual([7, 8]);
		});

		test('documento assinado: /download → link temporário → PDF em base64; antes de assinar, 409', async () => {
			await enviar();
			const e = ligarEnvio();
			expect((await pedir(assinatura.documento)).statusCode).toBe(409);
			const ctl = await fetch(`http://127.0.0.1:${porta}/_simulador/assinar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ documento: e.documento, situacao: 'assinado' }) }).then((r) => r.json());
			expect(ctl.retorno.map((x) => x.status)).toEqual([200, 200, 200]);
			const res = await pedir(assinatura.documento);
			expect(res.statusCode).toBe(200);
			expect(res.corpo.nome).toBe('Contrato-10-assinado.pdf');
			const pdf = Buffer.from(res.corpo.pdf, 'base64').toString('latin1');
			expect(pdf.startsWith('%PDF-1.4 teste')).toBe(true);
			expect(pdf).toMatch(/assinado \(simulador\)/);
		});

		/* ---- orçamentos e pedidos (ORCAMENTOS.pas "Assinatura Eletrônica"), cofre e pasta ---- */
		test('orçamento: envia no cofre e na pasta escolhidos (uuid_folder), sem /safes, e grava COFRE/PASTA para o desktop', async () => {
			registro = { ...registro, tipo: '1', situacao: 'EA' };
			configD4(`http://127.0.0.1:${porta}/d4sign`);
			const espiao = jest.spyOn(global, 'fetch');
			const res = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ email: 'ana@exemplo.com.br' }], cofre: 'cofre-ficticio-0002', pasta: 'pasta-ficticia-0003' } });
			expect(res.statusCode).toBe(201);
			expect(res.corpo.message).toMatch(/^Orçamento de venda 10 enviado/);
			const urls = espiao.mock.calls.map(([u, o]) => `${(o && o.method) || 'GET'} ${new URL(u).pathname}`);
			espiao.mockRestore();
			expect(urls[0]).toBe('POST /d4sign/api/v1/documents/cofre-ficticio-0002/upload');
			const e = ligarEnvio();
			const doc = docSim(e.documento);
			expect(doc).toMatchObject({ cofre: 'cofre-ficticio-0002', pasta: 'pasta-ficticia-0003', nome: 'Orcamento-de-venda-10.pdf' });
			const up = gravados(/INSERT INTO teste_principal\.arquivos_upload/)[0];
			expect(up.sql).toMatch(/, COFRE, PASTA\)/);
			expect(up.repl).toMatchObject({ cofre: 'cofre-ficticio-0002', pasta: 'pasta-ficticia-0003' });
			// ALTERA_STATUS = S vale também para orçamento e pedido (GravaLogStatus do desktop)
			expect(gravados(/cad_orca SET STATUS = :status/).map((g) => g.repl.status)).toEqual([7]);
		});
		test('sem escolha: usa o cofre e a pasta padrão da empresa', async () => {
			registro = { ...registro, tipo: '1', situacao: 'AI', data_pedido: '2026-12-01' };
			configD4(`http://127.0.0.1:${porta}/d4sign`, { cofre_padrao: 'cofre-ficticio-0001', pasta_padrao: 'pasta-ficticia-0002' });
			const res = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ email: 'ana@exemplo.com.br' }] } });
			expect(res.statusCode).toBe(201);
			expect(res.corpo.message).toMatch(/^Pedido de venda 10 enviado/);
			const e = ligarEnvio();
			expect(docSim(e.documento)).toMatchObject({ cofre: 'cofre-ficticio-0001', pasta: 'pasta-ficticia-0002' });
		});
		test('cofre ou pasta inválidos e pasta sem cofre: 422 sem chamar a D4Sign', async () => {
			configD4(`http://127.0.0.1:${porta}/d4sign`);
			const espiao = jest.spyOn(global, 'fetch');
			const res = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ email: 'ana@exemplo.com.br' }], cofre: 'x/../y', pasta: 'pasta-ficticia-0003' } });
			const sem = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ email: 'ana@exemplo.com.br' }], pasta: 'pasta-ficticia-0003' } });
			expect(espiao).not.toHaveBeenCalled();
			espiao.mockRestore();
			expect(res.statusCode).toBe(422);
			expect(res.corpo.erros).toEqual(expect.arrayContaining(['Cofre da D4Sign inválido.']));
			expect(sem.corpo.erros).toEqual(['Escolha o cofre da pasta.']);
		});
		test('base sem COFRE/PASTA em arquivos_upload (seis bases antigas): grava sem as colunas, e o envio segue', async () => {
			const parametrosCliente = require('../../utils/parametros_cliente');
			const espiao = jest.spyOn(parametrosCliente, 'colunasExistentes').mockImplementation(async (tabela) => (tabela === 'arquivos_upload' ? [] : ['STATUS_ASSINATURA_CONCLUIDA']));
			configD4(`http://127.0.0.1:${porta}/d4sign`);
			const res = await pedir(assinatura.enviar, { body: { pdf: PDF, signatarios: [{ email: 'ana@exemplo.com.br' }], cofre: 'cofre-ficticio-0001' } });
			espiao.mockRestore();
			expect(res.statusCode).toBe(201);
			const up = gravados(/INSERT INTO teste_principal\.arquivos_upload/)[0];
			expect(up.sql).not.toMatch(/COFRE|PASTA/);
		});
		test('devolução não vai para assinatura (409) e registro de outro vendedor sem "ver de outros": 404', async () => {
			registro = { ...registro, tipo: '5' };
			expect((await pedir(assinatura.consultar)).statusCode).toBe(409);
			registro = { ...registro, tipo: '1', vendedor: 99 };
			negar('017.13');
			expect((await pedir(assinatura.consultar)).statusCode).toBe(404);
		});
		test('consultar orçamento: e-mail do destinatário primeiro, registro e plataforma com o cofre padrão (sem segredos)', async () => {
			registro = { ...registro, tipo: '1', situacao: 'EA' };
			configD4(`http://127.0.0.1:${porta}/d4sign`, { cofre_padrao: 'cofre-ficticio-0001', pasta_padrao: null });
			quando(/cliente_nome/, (r, sql) => [{ cliente_nome: 'Cliente Exemplo', cliente_email: /EMAIL_DESTINATARIO/.test(sql) ? 'destino@exemplo.com.br' : 'cadastro@exemplo.com.br', cliente_celular: '44999990000' }]);
			const res = await pedir(assinatura.consultar);
			expect(res.statusCode).toBe(200);
			expect(res.corpo.registro).toEqual({ codigo: 10, tipo: '1', nome: 'Orçamento de venda' });
			expect(res.corpo.sugeridos[0].email).toBe('destino@exemplo.com.br');
			expect(res.corpo.plataforma).toMatchObject({ plataforma: 'D4SIGN', escolhe_cofre: true, cofre_padrao: 'cofre-ficticio-0001' });
			expect(JSON.stringify(res.corpo)).not.toMatch(/token-ficticio|chave-ficticia/);
		});
		test('cofres: lista os cofres e as pastas do cofre padrão; ?cofre= troca o cofre; sem 017.86: 403', async () => {
			configD4(`http://127.0.0.1:${porta}/d4sign`, { cofre_padrao: 'cofre-ficticio-0001', pasta_padrao: 'pasta-ficticia-0002' });
			const r1 = await pedir(assinatura.cofres);
			expect(r1.statusCode).toBe(200);
			expect(r1.corpo.cofres.map((c) => c.nome)).toEqual(['Contratos (fictício)', 'Orçamentos e pedidos (fictício)']);
			expect(r1.corpo).toMatchObject({ cofre: 'cofre-ficticio-0001', pasta: 'pasta-ficticia-0002' });
			expect(r1.corpo.pastas.map((p) => p.nome)).toEqual(['Clientes', 'Fornecedores']);
			const r2 = await pedir(assinatura.cofres, { query: { cofre: 'cofre-ficticio-0002' } });
			expect(r2.corpo).toMatchObject({ cofre: 'cofre-ficticio-0002', pasta: null });
			expect(r2.corpo.pastas).toEqual([{ uuid: 'pasta-ficticia-0003', nome: '2026' }]);
			negar('017.86');
			expect((await pedir(assinatura.cofres)).statusCode).toBe(403);
		});
		test('ativa: empresas com D4Sign ou MaestriaTech ligada, só as liberadas ao usuário', async () => {
			const filiais = require('../../utils/filiais_usuario');
			quando(/UNION SELECT EMPRESA_ID/, [{ empresa: 1 }, { empresa: 2 }, { empresa: 1 }]);
			const r1 = await pedir(assinatura.ativa);
			expect(r1.corpo).toEqual({ ativa: true, empresas: [1] });
			quando(/UNION SELECT EMPRESA_ID/, [{ empresa: 2 }]);
			expect((await pedir(assinatura.ativa)).corpo).toEqual({ ativa: false, empresas: [] });
			// Supervisor (sem restrição de filial): todas
			filiais.permitidas.mockResolvedValueOnce(null);
			expect((await pedir(assinatura.ativa)).corpo).toEqual({ ativa: true, empresas: [2] });
		});
	});

	test('normalizarRetorno: type_post da D4Sign (2 não é cancelamento) e status da XKEY', () => {
		const n = require('../../services/assinatura/cliente').normalizarRetorno;
		expect(n({ uuid: 'u', type_post: '1' })).toMatchObject({ plataforma: 'D4SIGN', documento: 'u', situacao: 'ASSINADO' });
		expect(n({ uuid: 'u', type_post: '2', email: 'a@b.c' })).toMatchObject({ situacao: null, evento: 'email_nao_entregue', email: 'a@b.c' });
		expect(n({ uuid: 'u', type_post: '3' })).toMatchObject({ situacao: 'CANCELADO' });
		expect(n({ uuid: 'u', type_post: '4' })).toMatchObject({ situacao: null, evento: 'signatario_assinou' });
		expect(n({ uuid: 'u', type_post: '9' })).toMatchObject({ situacao: null });
		expect(n({ document_key: 'k', status: 'refused' })).toMatchObject({ plataforma: 'XKEY', situacao: 'RECUSADO' });
	});
});
