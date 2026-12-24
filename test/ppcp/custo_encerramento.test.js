/*
 * PPCP > Ordens de produção — custo do produto acabado no encerramento (controllers/ppcp/ordens_producao_encerramento.js,
 * correção de 22/11/2026, docs/ppcp_op/custo_encerramento.md): o custo unitário é o consumido (custo × (utilizado +
 * perdido)) dividido pela quantidade que ENTRA no estoque pela OP, e não pela quantidade da OP. Sem banco: as consultas
 * são respondidas por regras sobre um estado em memória (OP, empenho, apontado, custo e saldo do produto) e o estoque e
 * o custo passam por serviços simulados que guardam o que foi pedido. Dados fictícios.
 * Rodar: npx jest test/ppcp/custo_encerramento
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockEstado = {};
const mockLinhas = (sql, repl) => {
	const e = mockEstado;
	if (/FROM principal\.parametros/.test(sql)) return [{ PRODUCAO_SEM_OPERACAO: 'False', CALC_CUSTO_MEDIO_ORDEM_PRODUC: e.parametroCusto, SETOR_PRODUTO_ACABADO_PCP_ID: 6, INFORMA_UTILIZADO_AJUSTE_EMPENH: 'N', LOTE_OBRIGATORIO: 'N', COD_PROD_PRODUCAO: 0, INDICE: 0 }];
	if (/DECIMAL_PROD_QTDE d FROM principal\.empresas/.test(sql)) return [{ d: 3 }];
	if (/SELECT SITUACAO FROM producao\.producoes WHERE CODIGO = :id FOR UPDATE/.test(sql)) return [{ SITUACAO: e.op.SITUACAO }];
	if (/FROM producao\.producoes o WHERE o\.CODIGO = :id/.test(sql) || /FROM producoes WHERE CODIGO = :id/.test(sql)) return [{ ...e.op }];
	if (/SUM\(b\.PRODUZIDO\)/.test(sql)) return [{ total: /ENCERRAMENTO_PARCIAL = 'S'/.test(sql) ? e.parcial : e.produzido }];
	if (/FROM producao\.apontamento WHERE PRODUCAO = :id/.test(sql)) return [{ id: 1, cod_barras: 'OP50-1', situacao: 'FINALIZADO', SITUACAO: 'FINALIZADO' }];
	if (/SUM\(pp\.CUSTO \* \(pp\.UTILIZADO \+ pp\.PERDIDO\)\)/.test(sql)) {
		// A conta antiga (÷ quantidade da OP dentro do SQL) não pode voltar
		if (/NULLIF\(o\.QUANTIDADE/.test(sql)) throw new Error('custo dividido pela quantidade da OP');
		return [{ consumido: e.componentes.reduce((s, c) => s + c.custo * (c.utilizado + c.perdido), 0) }];
	}
	if (/FROM producao\.ajuste_empenho a LEFT JOIN publico\.cad_prod p/.test(sql)) return e.componentes.map((c) => ({ ...c }));
	// Perdas do ajuste de empenho e os produtos destino (services/ppcp/perda_destino.js)
	if (/FROM producao\.apon_perda ap LEFT JOIN/.test(sql)) return (e.perdas || []).map((p) => ({ lote: '', mvto: null, operacao: null, ...p }));
	if (/p\.CODIGO IN \(:destinos\)/.test(sql)) return (e.destinos || []).filter((d) => repl.destinos.includes(d.codigo));
	if (/SELECT CUSTO_MEDIO, ULT_CUSTO FROM publico\.cad_prod WHERE CODIGO = :(codigo|produto) FOR UPDATE/.test(sql)) return [{ CUSTO_MEDIO: e.custoMedio, ULT_CUSTO: e.ultCusto }];
	if (/SELECT MARCA, GRUPO FROM publico\.cad_prod/.test(sql)) return [{ MARCA: 1, GRUPO: 3 }];
	if (/FROM publico\.cad_prod p LEFT JOIN publico\.unid_prod u/.test(sql)) return [{ CODIGO: 900, DESCRICAO: 'Base fictícia', CUSTO_MEDIO: e.custoMedio, ULT_CUSTO: e.ultCusto, CONTR_LOTE_SERIE: 'N', MARCA: 1, GRUPO: 3, SIGLA: 'KG', ITEM_UNID: 1, FATOR_VAL: 1, FATOR_QTDE: 1 }];
	if (/FROM principal\.setores s WHERE s\.CODIGO > 0 AND s\.ATIVO = 'S'/.test(sql)) return [{ codigo: 5, nome: 'Almoxarifado', filial: 2 }, { codigo: 6, nome: 'Expedição', filial: 2 }];
	if (/SELECT CODIGO FROM principal\.setores WHERE CODIGO > 0/.test(sql)) return [{ CODIGO: 5 }, { CODIGO: 6 }];
	if (/SELECT CODIGO codigo, TRIM\(NOME\) nome FROM principal\.setores/.test(sql)) return [{ codigo: 5, nome: 'Almoxarifado' }, { codigo: 6, nome: 'Expedição' }];
	if (/FROM mvto_lotes_series WHERE PRODUCAO_ID/.test(sql)) return [{ desktop: 0, web: 0, empenhos: 0 }];
	if (/FROM mvto_produtos WHERE CHAVE_MVTO = :id AND TIPO IN/.test(sql)) return e.movimentos.map((m, i) => ({ CODIGO: i + 1, TIPO: m.tipo, ENT_SAI: m.entSai, PRODUTO: m.produto, SETOR: m.setor, QUANTIDADE: m.quantidade, FATOR_QTDE: 1 }));
	if (/FROM xlog\.log_alteracao/.test(sql)) {
		const campo = /custo_medio_produto/.test(sql) ? 'custo_medio_produto' : 'operacoes_finalizadas';
		const log = [...e.logs].reverse().find((l) => l.some((c) => c.campo === campo));
		return log ? [{ ALTERACOES: JSON.stringify(log) }] : [];
	}
	if (/SUM\(QUANTIDADE\), 0\) total FROM principal\.historico_custo_produto/.test(sql)) return [{ total: e.historicos.reduce((s, h) => s + h.QUANTIDADE, 0) }];
	if (/FROM principal\.mvto_produtos WHERE CHAVE_MVTO = :id .*ENCERRAMENTO_PARCIAL_ID > 0/.test(sql)) return [{ total: e.parcialNoSetor ?? e.parcial }];
	if (/FROM principal\.prod_setor WHERE PRODUTO = :produto AND SETOR/.test(sql)) return [{ total: e.saldo }];
	if (/FROM principal\.historico_custo_produto WHERE ORDEM_PRODUCAO_ID = :id/.test(sql)) {
		const h = [...e.historicos].reverse().find((x) => x.ORDEM_PRODUCAO_ID === repl.id);
		return h ? [{ ID: h.ID, PRODUTO_ID: 900, VALOR_CUSTO_MEDIO_ATUAL: Math.round(h.VALOR_CUSTO_MEDIO_ATUAL * 100) / 100, VALOR_CUSTO_MEDIO_NOVO: Math.round(h.VALOR_CUSTO_MEDIO_NOVO * 100) / 100 }] : [];
	}
	return [];
};
const mockConsulta = jest.fn(async (sql, opcoes = {}) => {
	const texto = sql.replace(/\s+/g, ' ').trim();
	const repl = opcoes.replacements || {};
	if (opcoes.type === 'SELECT' || /^SELECT|^SHOW/i.test(texto)) {
		const linhas = mockLinhas(texto, repl);
		return opcoes.type === 'SELECT' ? linhas : [linhas, linhas];
	}
	if (/UPDATE producao\.producoes SET SITUACAO = 'E'/.test(texto)) mockEstado.op.SITUACAO = 'E';
	if (/UPDATE producao\.producoes SET SITUACAO = 'A'/.test(texto)) mockEstado.op.SITUACAO = 'A';
	mockEstado.gravacoes.push({ sql: texto, repl });
	return [[], { affectedRows: 1 }];
});
const mockModel = () => new Proxy({}, { get: (alvo, nome) => (alvo[nome] = alvo[nome] || jest.fn()) });
const mockConexao = () => ({ query: (...a) => mockConsulta(...a), transaction: jest.fn(async (fn) => fn({ id: 't' })), define: jest.fn(() => mockModel()) });
jest.mock('../../databases/sq_principal', () => mockConexao());
jest.mock('../../databases/sq_producao', () => mockConexao());
jest.mock('../../databases/sq_publico', () => mockConexao());
jest.mock('../../databases/sq_xlog', () => mockConexao());
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, ehSupervisor: () => false,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/visibilidade_producao', () => ({ condicao: jest.fn(async () => ''), operacoesLiberadas: jest.fn(async () => true), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));
jest.mock('../../services/estoque/balanco', () => ({ bloqueio: jest.fn(async () => null) }));
jest.mock('../../services/estoque/lotes_consultas', () => ({ ...jest.requireActual('../../services/estoque/lotes_consultas'), saldosNoSetor: jest.fn(async () => []) }));
jest.mock('../../controllers/ppcp/ordens_producao_consulta', () => ({ interno: { idVisivel: async (req) => Number(req.params.id), naoEncontrada: (res) => res.status(404).json({ message: 'não encontrada' }) } }));
// Auditoria: guarda as alterações como a log_alteracao (campo, de, para) — o estorno lê o custo exato de lá
jest.mock('../../utils/auditoria', () => ({
	registrar: jest.fn(async (req, { antes = {}, depois = {} }) => {
		mockEstado.logs.push(Object.keys(depois).filter((k) => String(antes[k] ?? '') !== String(depois[k] ?? '')).map((k) => ({ campo: k, de: antes[k] ?? '', para: depois[k] })));
	}),
}));
// Rotina única de estoque simulada: guarda o movimento e mexe no saldo do produto acabado
jest.mock('../../services/estoque/movimento', () => ({
	ErroEstoque: class extends Error {},
	responderErro: () => false,
	gravarLotesEmpenho: jest.fn(async () => 0),
	apagarReservaLotesOrca: jest.fn(async () => 0),
	movimentar: jest.fn(async (m) => {
		const saldoAntes = m.produto === 900 ? mockEstado.saldo : 100;
		const diferenca = (m.entSai === 'E' ? 1 : -1) * m.quantidade;
		if (m.produto === 900) mockEstado.saldo += diferenca;
		mockEstado.movimentos.push({ ...m });
		return { diferenca, saldoAntes, lotes: [] };
	}),
	estornarVarios: jest.fn(async (codigos) => {
		for (const codigo of codigos) {
			const m = mockEstado.movimentos[codigo - 1];
			if (m.produto === 900) mockEstado.saldo -= (m.entSai === 'E' ? 1 : -1) * m.quantidade;
		}
		mockEstado.movimentos = [];
	}),
}));
// Serviço único de preços simulado: grava o custo e o histórico no estado
jest.mock('../../services/precos', () => ({
	gravarCusto: jest.fn(async ({ custoMedio, ultCusto, historico }) => {
		if (custoMedio !== undefined) mockEstado.custoMedio = custoMedio;
		if (ultCusto !== undefined) mockEstado.ultCusto = ultCusto;
		if (historico) mockEstado.historicos.push({ ID: mockEstado.historicos.length + 1, ...historico });
	}),
	custoMedio: { excluirHistorico: jest.fn(async (id) => { mockEstado.historicos = mockEstado.historicos.filter((h) => h.ID !== id); }) },
}));

const fs = require('fs');
const path = require('path');
const estoque = require('../../services/estoque/movimento');
const precos = require('../../services/precos');
const encerramento = require('../../controllers/ppcp/ordens_producao_encerramento');
const acoes = require('../../controllers/ppcp/ordens_producao_acoes');
const { custoUnitarioAcabado } = encerramento;

const REQ = { userId: 7, supervisor: 'N', restrito: false, headers: {}, params: {}, query: {}, body: {} };
const componente = (extra) => ({
	item: 1, produto: 77, descricao: 'Insumo fictício A', previsto: 4, utilizado: 4, perdido: 0, setor: 5, custo: 30, ultimo_valor: null, custo_medio: 30, ult_custo: 30,
	lote: '0', lote_serie: 'N', marca: 1, grupo: 3, unidade: 'KG', sigla_base: 'KG', item_unid: 1, fator_val: 1, fator_qtde: 1, ...extra,
});

// OP 50 de 5,2 kg da base 900 (custo médio 26, saldo 2 kg); consumido 4 × 30 + 0,6 × 20 + 0,1 × 25 = R$ 134,50 (os números da prova)
function cenario(extra = {}) {
	Object.assign(mockEstado, {
		op: { CODIGO: 50, PRODUTO: 900, QUANTIDADE: 5.2, SITUACAO: 'A', FILIAL: 2, LOTE_PRODUCAO: 0, LOTE: '', COD_PRODUCAO: '0000050', INICIO: '2026-11-22 08:00', TERMINO: '', SETOR_ACABADO: 6 },
		componentes: [componente(), componente({ item: 2, produto: 78, descricao: 'Insumo fictício B', previsto: 0.6, utilizado: 0.6, custo: 20, custo_medio: 20 }), componente({ item: 3, produto: 79, descricao: 'Insumo fictício C', previsto: 0.1, utilizado: 0.1, custo: 25, custo_medio: 25 })],
		produzido: 0, parcial: 0, parametroCusto: 'PERGUNTAR', custoMedio: 26, ultCusto: 26, saldo: 2,
		movimentos: [], historicos: [], logs: [], gravacoes: [],
		...extra,
	});
}
const entradaAcabado = () => mockEstado.movimentos.find((m) => m.tipo === 'P');
const encerrar = (opcoes = {}) => encerramento.encerrar(50, { req: REQ, alterarCustoMedio: true, ...opcoes });
function estornar() {
	return new Promise((resolve, reject) => {
		const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); return this; } };
		Promise.resolve(acoes.estornar({ ...REQ, params: { id: '50' } }, res)).catch(reject);
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	cenario();
});

describe('custo unitário do acabado (conta)', () => {
	test('produzido = previsto: igual à conta antiga (consumido ÷ quantidade da OP)', () => {
		expect(custoUnitarioAcabado(134.5, { quantidade: 5.2, parcial: 0 })).toEqual({ consumido: 134.5, quantidade: 5.2, unitario: 25.86538 });
	});
	test('produzido < previsto: divide pelo que entra, o custo unitário sobe', () => {
		expect(custoUnitarioAcabado(134.5, { quantidade: 4.8, parcial: 0 }).unitario).toBe(28.02083);
	});
	test('produzido > previsto: divide pelo que entra, o custo unitário cai', () => {
		expect(custoUnitarioAcabado(134.5, { quantidade: 5.6, parcial: 0 }).unitario).toBe(24.01786);
	});
	test('parcial + final: o consumido é rateado por tudo que entra pela OP (parcelas já entradas + esta)', () => {
		expect(custoUnitarioAcabado(134.5, { quantidade: 3.2, parcial: 2 })).toEqual({ consumido: 134.5, quantidade: 5.2, unitario: 25.86538 });
	});
	test('sem quantidade entrando (parciais já cobriram a OP, ou zero): custo 0, sem divisão por zero', () => {
		expect(custoUnitarioAcabado(134.5, { quantidade: 0, parcial: 5.2 }).unitario).toBe(0);
		expect(custoUnitarioAcabado(134.5, { quantidade: -1, parcial: 6.2 }).unitario).toBe(0);
		expect(custoUnitarioAcabado(134.5, { quantidade: 0, parcial: 0 })).toEqual({ consumido: 134.5, quantidade: 0, unitario: 0 });
		expect(custoUnitarioAcabado(0, null).unitario).toBe(0);
	});
});

describe('encerrar: custo pela quantidade que entra', () => {
	test('sem apontamento (entra a quantidade da OP): nada muda', async () => {
		const r = await encerrar();
		expect(r.sucesso).toBe(true);
		expect(entradaAcabado()).toMatchObject({ quantidade: 5.2, valor: 25.86538, custoMedio: 25.86538, ultCusto: 25.86538 });
		expect(mockEstado.custoMedio).toBe(25.90277); // (2 × 26 + 5,2 × 25,86538) ÷ 7,2
	});

	test('produzido = previsto: nada muda', async () => {
		cenario({ produzido: 5.2 });
		await encerrar();
		expect(entradaAcabado()).toMatchObject({ quantidade: 5.2, valor: 25.86538 });
		expect(mockEstado.custoMedio).toBe(25.90277);
	});

	test('produzido < previsto (a prova: 5,2 previsto, 4,8 produzido): R$ 28,02083/kg, custo médio 27,42647, nada some do estoque', async () => {
		cenario({ produzido: 4.8 });
		const r = await encerrar();
		expect(r.custoAcabado).toEqual({ consumido: 134.5, quantidade: 4.8, unitario: 28.02083 });
		const p = entradaAcabado();
		expect(p).toMatchObject({ quantidade: 4.8, valor: 28.02083, custoMedio: 28.02083, ultCusto: 28.02083 });
		expect(p.quantidade * p.valor).toBeCloseTo(134.5, 2); // o valor da entrada fecha com o consumido (antes: 124,15)
		expect(mockEstado.custoMedio).toBe(27.42647); // (2 × 26 + 4,8 × 28,02083) ÷ 6,8 — antes 25,90497
		expect(mockEstado.ultCusto).toBe(28.02083);
		expect(mockEstado.historicos[0]).toMatchObject({ ORDEM_PRODUCAO_ID: 50, QUANTIDADE: 4.8, VALOR_UNITARIO: 28.02083, VALOR_CUSTO_MEDIO_ATUAL: 26, VALOR_CUSTO_MEDIO_NOVO: 27.42647, ESTOQUE_ATUAL: 2 });
	});

	test('produzido > previsto: R$ 24,01786/kg e o valor da entrada continua igual ao consumido', async () => {
		cenario({ produzido: 5.6 });
		await encerrar();
		const p = entradaAcabado();
		expect(p).toMatchObject({ quantidade: 5.6, valor: 24.01786 });
		expect(p.quantidade * p.valor).toBeCloseTo(134.5, 2);
		expect(mockEstado.custoMedio).toBe(24.53948); // (2 × 26 + 5,6 × 24,01786) ÷ 7,6
	});

	test('perdido entra no consumido e é rateado pelo que entrou', async () => {
		cenario({ produzido: 4.8 });
		mockEstado.componentes[0].perdido = 0.5; // + 0,5 × 30 = R$ 15,00
		const r = await encerrar();
		expect(r.custoAcabado).toEqual({ consumido: 149.5, quantidade: 4.8, unitario: 31.14583 });
	});

	test('parcial + final: a parcela final entra com consumido ÷ (parciais + final), sem divisão pela parcela', async () => {
		cenario({ produzido: 5.2, parcial: 2, saldo: 4 }); // 2 kg antigos + 2 kg do parcial; faltam 3,2
		const r = await encerrar();
		expect(r.custoAcabado).toEqual({ consumido: 134.5, quantidade: 5.2, unitario: 25.86538 });
		expect(entradaAcabado()).toMatchObject({ quantidade: 3.2, valor: 25.86538 });
		expect(mockEstado.historicos[0]).toMatchObject({ QUANTIDADE: 5.2, VALOR_UNITARIO: 25.86538, ESTOQUE_ATUAL: 2 });
		expect(mockEstado.custoMedio).toBe(25.90277); // o mesmo de encerrar tudo de uma vez
	});

	test('parcial + produzido menor que a OP: entra só o produzido que falta, não a quantidade da OP (decisão 7 de 22/12/2026)', async () => {
		cenario({ produzido: 4.8, parcial: 2 });
		const r = await encerrar();
		expect(entradaAcabado()).toMatchObject({ quantidade: 2.8 });
		expect(r.custoAcabado).toEqual({ consumido: 134.5, quantidade: 4.8, unitario: 28.02083 });
	});

	test('parciais já cobriram a OP: sem entrada, mas o custo médio considera o que entrou neles', async () => {
		cenario({ produzido: 5.2, parcial: 5.2, saldo: 7.2 });
		const r = await encerrar();
		expect(r.sucesso).toBe(true);
		expect(entradaAcabado()).toBeUndefined();
		expect(mockEstado).toMatchObject({ custoMedio: 25.90277, ultCusto: 25.86538, saldo: 7.2 });
		expect((await estornar()).body.custo_medio_restaurado).toBe(true);
		expect(mockEstado).toMatchObject({ custoMedio: 26, ultCusto: 26, historicos: [] });
	});
});

describe('custo previsto na prévia (janela Encerrar ordem)', () => {
	const prever = () => encerramento.prever(REQ, 50);
	// A conta da tela (SAX Web, production_orders/utils/custo_previsto.js) com o que o usuário digita
	const contaDaTela = (previa, valores) => valores.reduce((s, v, i) => s + previa.componentes[i].custo * (v.utilizado + v.perdido), 0) / previa.custo_previsto.quantidade;

	test('devolve o custo de cada componente e o custo que o encerramento grava', async () => {
		cenario({ produzido: 4.8 });
		const previa = await prever();
		expect(previa.componentes.map((c) => c.custo)).toEqual([30, 20, 25]);
		expect(previa.custo_previsto).toEqual({ consumido: 134.5, quantidade: 4.8, unitario: 28.02083 });
		expect((await encerrar()).custoAcabado).toEqual(previa.custo_previsto);
	});
	test('a conta da tela com utilizado e perdido alterados é a que o encerramento grava', async () => {
		cenario({ produzido: 5.2, parcial: 2, saldo: 4 });
		const previa = await prever();
		const valores = [{ utilizado: 4.5, perdido: 0.5 }, { utilizado: 0.6, perdido: 0 }, { utilizado: 0.1, perdido: 0 }];
		const tela = contaDaTela(previa, valores); // (5 × 30 + 0,6 × 20 + 0,1 × 25) ÷ 5,2
		valores.forEach((v, i) => Object.assign(mockEstado.componentes[i], v));
		expect(tela).toBeCloseTo((await encerrar()).custoAcabado.unitario, 5);
		expect(tela).toBeCloseTo(31.63462, 5);
	});
	test('utilizado ainda não informado vale o previsto', async () => {
		mockEstado.componentes.forEach((c) => { c.utilizado = 0; });
		expect((await prever()).custo_previsto.consumido).toBe(134.5);
	});
});

describe('custo médio com encerramento parcial (correção de 23/12/2026)', () => {
	const { mediaComParciais } = encerramento;
	const conta = (extra) => mediaComParciais({ estoqueAntes: 7, diferenca: 3, entrada: 3, parcial: 7, atual: 100, unitario: 28, ...extra });

	test('o caso do teste: 7 de parciais + 3, sem estoque antigo → custo da OP, e não 78,40', () => {
		expect(conta()).toEqual({ novo: 28, quantidade: 10, estoqueAnterior: 0 });
	});
	test('com estoque antigo, só ele fica no custo atual', () => {
		expect(conta({ estoqueAntes: 17 })).toEqual({ novo: 64, quantidade: 10, estoqueAnterior: 10 }); // (10 × 100 + 10 × 28) ÷ 20
	});
	test('parte dos parciais já saiu: conta só o que está no estoque', () => {
		expect(conta({ estoqueAntes: 2 })).toEqual({ novo: 28, quantidade: 5, estoqueAnterior: 0 });
	});
	test('estoque zerado ou negativo antes: vale o custo desta entrada', () => {
		expect(conta({ estoqueAntes: 0 })).toEqual({ novo: 28, quantidade: 3, estoqueAnterior: 0 });
		expect(conta({ estoqueAntes: -4 }).novo).toBe(28);
	});
	test('sem parcial, a conta é a de sempre', () => {
		expect(conta({ parcial: 0 })).toEqual({ novo: 78.4, quantidade: 3, estoqueAnterior: 7 });
	});
	test('parciais que já saíram todos e sem entrada agora: custo não muda', async () => {
		cenario({ produzido: 5.2, parcial: 5.2, saldo: 0 });
		expect((await encerrar()).custoMedioAlterado).toBe(false);
		expect(precos.gravarCusto).not.toHaveBeenCalled();
	});
	test('parcial do desktop que já mudou o custo médio (histórico da OP) não é contado de novo', async () => {
		cenario({ produzido: 5.2, parcial: 2, saldo: 4, historicos: [{ ID: 1, ORDEM_PRODUCAO_ID: 50, QUANTIDADE: 2 }] });
		await encerrar();
		expect(mockEstado.historicos[1]).toMatchObject({ QUANTIDADE: 3.2, ESTOQUE_ATUAL: 4 });
	});
	test('parcial que entrou em outro setor não entra na média deste', async () => {
		cenario({ produzido: 5.2, parcial: 2, parcialNoSetor: 0 });
		await encerrar();
		expect(mockEstado.historicos[0]).toMatchObject({ QUANTIDADE: 3.2, ESTOQUE_ATUAL: 2 });
	});
	test('"Não alterar" continua sem mexer no custo', async () => {
		cenario({ produzido: 5.2, parcial: 5.2, saldo: 7.2, parametroCusto: 'NAO_ALTERAR' });
		await encerrar();
		expect(precos.gravarCusto).not.toHaveBeenCalled();
	});
});

describe('parâmetro do custo médio (CALC_CUSTO_MEDIO_ORDEM_PRODUC) continua valendo', () => {
	test('"Não alterar": o movimento leva o custo novo, o cadastro do produto não muda (mesmo com a resposta "sim")', async () => {
		cenario({ produzido: 4.8, parametroCusto: 'NAO_ALTERAR' });
		const r = await encerrar({ alterarCustoMedio: true });
		expect(r.custoMedioAlterado).toBe(false);
		expect(entradaAcabado().valor).toBe(28.02083);
		expect(precos.gravarCusto).not.toHaveBeenCalled();
		expect(mockEstado.custoMedio).toBe(26);
	});
	test('"Perguntar" sem resposta (ou encerramento automático): não altera', async () => {
		cenario({ produzido: 4.8 });
		const r = await encerrar({ alterarCustoMedio: null });
		expect(r.custoMedioAlterado).toBe(false);
		expect(mockEstado.custoMedio).toBe(26);
	});
	test('"Alterar automaticamente": altera sem pergunta', async () => {
		cenario({ produzido: 4.8, parametroCusto: 'ALTERAR_AUTOMATICAMENTE' });
		const r = await encerrar({ alterarCustoMedio: null });
		expect(r.custoMedioAlterado).toBe(true);
		expect(mockEstado.custoMedio).toBe(27.42647);
	});
});

describe('estorno desfaz o mesmo valor', () => {
	test('custo médio e último custo voltam ao de antes, movimentos desfeitos e histórico do custo apagado', async () => {
		cenario({ produzido: 4.8 });
		await encerrar();
		expect(mockEstado).toMatchObject({ custoMedio: 27.42647, ultCusto: 28.02083, saldo: 6.8 });
		const r = await estornar();
		expect(r.status).toBe(200);
		expect(r.body.custo_medio_restaurado).toBe(true);
		expect(estoque.estornarVarios).toHaveBeenCalledWith([1, 2, 3, 4], expect.anything());
		expect(mockEstado).toMatchObject({ custoMedio: 26, ultCusto: 26, saldo: 2, movimentos: [], historicos: [] });
		expect(mockEstado.op.SITUACAO).toBe('A');
	});

	test('encerrar de novo depois do estorno dá o mesmo custo (nada acumulado)', async () => {
		cenario({ produzido: 4.8 });
		await encerrar();
		await estornar();
		await encerrar();
		expect(entradaAcabado().valor).toBe(28.02083);
		expect(mockEstado).toMatchObject({ custoMedio: 27.42647, saldo: 6.8 });
	});
});

describe('prévia (GET /ordens_producao/:id/encerramento)', () => {
	test('custo_previsto pela mesma conta do encerramento', async () => {
		cenario({ produzido: 4.8 });
		const p = await encerramento.prever(REQ, 50);
		expect(p.entrada).toEqual({ quantidade: 4.8, origem: 'produzido', parcial: 0 });
		expect(p.custo_previsto).toEqual({ consumido: 134.5, quantidade: 4.8, unitario: 28.02083 });
	});
	test('utilizado ainda não informado vale o previsto', async () => {
		cenario({ produzido: 5.2 });
		mockEstado.componentes.forEach((c) => { c.utilizado = 0; });
		expect((await encerramento.prever(REQ, 50)).custo_previsto.unitario).toBe(25.86538);
	});
});

test('o fonte não divide mais o custo pela quantidade da OP', () => {
	const fonte = fs.readFileSync(path.join(__dirname, '..', '..', 'controllers', 'ppcp', 'ordens_producao_encerramento.js'), 'utf8');
	expect(fonte).not.toMatch(/NULLIF\(o\.QUANTIDADE/);
	expect(fonte).toMatch(/custoUnitarioAcabado\(custo && custo\.consumido, entrada\)/);
});

describe('perda com produto destino (services/ppcp/perda_destino.js, 23/12/2026)', () => {
	const sucata = { codigo: 500, descricao: 'Sucata fictícia', lote_serie: 'N', marca: 1, grupo: 9, sigla: 'KG', item_unid: 2, fator_val: 1, fator_qtde: 1 };
	const retalho = { ...sucata, codigo: 501, descricao: 'Retalho fictício' };
	const perda = (extra) => ({ item: 1, produto: 77, descricao: 'Insumo fictício A', destino: 500, destino_descricao: 'Sucata fictícia', quantidade: 0.35, motivo: 1, ...extra });
	const entradas = () => mockEstado.movimentos.filter((m) => m.tipo === 'PED');

	test('todas as perdas entram, sem arredondar, no setor do acabado e sem valor', async () => {
		cenario({ destinos: [sucata, retalho], perdas: [perda(), perda({ item: 2, produto: 78, destino: 501, quantidade: 1.255 }), perda({ item: 3, quantidade: 0.1 })] });
		const r = await encerrar();
		expect(r.sucesso).toBe(true);
		expect(entradas().map((m) => [m.item, m.produto, m.quantidade, m.setor, m.entSai, m.valor, m.chave])).toEqual([[1, 500, 0.35, 6, 'E', 0, 50], [2, 501, 1.255, 6, 'E', 0, 50], [3, 500, 0.1, 6, 'E', 0, 50]]);
	});

	test('o custo do acabado é o mesmo com e sem a perda', async () => {
		cenario();
		await encerrar();
		const semPerda = [entradaAcabado().valor, mockEstado.custoMedio];
		cenario({ destinos: [sucata], perdas: [perda()] });
		await encerrar();
		expect([entradaAcabado().valor, mockEstado.custoMedio]).toEqual(semPerda);
	});

	test('perda no próprio componente ou apontada na operação não dá entrada', async () => {
		cenario({ destinos: [sucata], perdas: [perda({ destino: 77 }), perda({ item: 2, mvto: 10 }), perda({ item: 3, operacao: 4 })] });
		expect((await encerrar()).sucesso).toBe(true);
		expect(entradas()).toEqual([]);
	});

	test('destino com lote usa o lote da perda; sem lote, nada é gravado', async () => {
		cenario({ destinos: [{ ...sucata, lote_serie: 'S' }], perdas: [perda({ lote: 'SUC-01' })] });
		expect((await encerrar()).sucesso).toBe(true);
		const comLote = mockEstado.movimentos.find((m) => m.produto === 500);
		expect([comLote.tipo, comLote.item]).toEqual(['P', 1]); // mvto_lotes_series.TIPO não aceita PED
		expect(comLote.lotes).toEqual([{ lote: 'SUC-01', quantidade: 0.35, producaoId: 50 }]);
		cenario({ destinos: [{ ...sucata, lote_serie: 'S' }], perdas: [perda()] });
		const r = await encerrar();
		expect([r.sucesso, r.status]).toEqual([false, 422]);
		expect(r.mensagem).toMatch(/controla lote\/série/);
		expect(mockEstado.movimentos).toEqual([]);
		expect(mockEstado.op.SITUACAO).toBe('A');
	});

	test('destino que não existe mais no cadastro impede o encerramento', async () => {
		cenario({ destinos: [], perdas: [perda()] });
		const r = await encerrar();
		expect([r.status, /não está cadastrado/.test(r.mensagem)]).toEqual([422, true]);
	});

	test('a prévia mostra as entradas e o estorno desfaz tudo', async () => {
		cenario({ destinos: [sucata], perdas: [perda()] });
		const p = await encerramento.prever(REQ, 50);
		expect(p.perdas_destino).toEqual([expect.objectContaining({ item: 1, produto: 500, quantidade: 0.35, unidade: 'KG' })]);
		expect(p.perdas_problemas).toEqual([]);
		await encerrar();
		const total = mockEstado.movimentos.length;
		const e = await estornar();
		expect(e.status).toBe(200);
		expect(estoque.estornarVarios.mock.calls.at(-1)[0]).toHaveLength(total);
		expect(mockEstado.movimentos).toEqual([]);
	});
});
