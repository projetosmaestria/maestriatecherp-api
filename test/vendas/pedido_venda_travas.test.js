/*
 * Travas comerciais do orçamento (controllers/vendas/pedido_venda_travas.js): carteira do vendedor, validade, vencido,
 * estoque e bloqueio do cliente, com as permissões e as confirmações. Sem banco: SQL falso.
 * Rodar: npx jest test/vendas/pedido_venda_travas.test.js
 */
const banco = { regras: [] };
const quando = (padrao, linhas) => banco.regras.unshift([padrao, linhas]);
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, o = {}) => {
		const r = banco.regras.find(([p]) => p.test(sql));
		return r ? (typeof r[1] === 'function' ? r[1](o.replacements || {}) : r[1]) : [];
	}),
}));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S' || v === true,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', porEmpresa: () => () => ({}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]) }));
jest.mock('../../services/vendas/bloqueio_venda/conferencia', () => ({ conferirEtapa: jest.fn() }));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({ estoqueReal: { lerFormula: jest.fn(), calcularPosicao: jest.fn() } }));

const helper = require('../../utils/helper.util');
const { conferirEtapa } = require('../../services/vendas/bloqueio_venda/conferencia');
const { estoqueReal } = require('../../controllers/compra/movimentacao_estoque');
const travas = require('../../controllers/vendas/pedido_venda_travas');
const { encaixa, momento } = require('../../services/vendas/bloqueio_venda/conferencia_regras');

let permitidas;
let reais;
const req = { userId: 3 };
beforeEach(() => {
	jest.clearAllMocks();
	banco.regras = [];
	permitidas = [];
	reais = { 10: 5 };
	helper.verificarPermissao.mockImplementation(async (c) => permitidas.includes(c));
	estoqueReal.lerFormula.mockResolvedValue({ componentes: [{ chave: 'estoque_geral', ativo: true, sinal: 1 }] });
	estoqueReal.calcularPosicao.mockImplementation(async ({ produtos }) => new Map(produtos.map((p) => [p, { estoque_real: reais[p] || 0 }])));
	conferirEtapa.mockResolvedValue({ bloqueado: false, aviso: false, motivos: [] });
});

describe('carteira do vendedor (001.18)', () => {
	test.each([[0, ''], [3, ''], [8, 'recusa']])('cliente do vendedor %s', async (dono, espera) => {
		quando(/cad_clie/, [{ vendedor: dono }]);
		const m = await travas.carteira(req, 7);
		if (espera) expect(m).toMatch(/001\.18/); else expect(m).toBe('');
	});
	test('com a 001.18 usa qualquer cliente', async () => {
		quando(/cad_clie/, [{ vendedor: 8 }]);
		permitidas = ['001.18'];
		expect(await travas.carteira(req, 7)).toBe('');
	});
});

describe('validade', () => {
	const muda = async (informada, padrao = '2026-12-31') => { const e = []; await travas.validade(req, { informada, padrao, cadastro: '2026-12-22' }, e); return e; };
	test('sem mudança (ausente, igual ou as duas vazias) não pede permissão', async () => {
		expect(await muda(undefined)).toEqual([]);
		expect(await muda('2026-12-31')).toEqual([]);
		expect(await muda('1899-12-30', null)).toEqual([]);
	});
	test('mudar exige a 017.66 e não aceita antes do cadastro', async () => {
		expect((await muda('2027-01-10'))[0]).toMatch(/017\.66/);
		permitidas = ['017.66'];
		expect(await muda('2027-01-10')).toEqual([]);
		expect((await muda('2026-12-01'))[0]).toMatch(/anterior/);
	});
	test('vencido: erro sem a 017.67; com ela pede a confirmação e, confirmado, vai para o log', async () => {
		const dados = { validade: '2026-12-21', hoje: '2026-12-22' };
		let conf = travas.nova({}); let erros = [];
		await travas.vencido(req, conf, dados, erros);
		expect(erros[0]).toMatch(/21\/12\/2026.*017\.67/);
		permitidas = ['017.67']; erros = [];
		await travas.vencido(req, conf, dados, erros);
		expect(erros).toEqual([]);
		expect(conf.confirmar.map((c) => c.chave)).toEqual(['vencido']);
		conf = travas.nova({ confirmacoes: ['vencido'] });
		await travas.vencido(req, conf, dados, erros);
		expect(conf.confirmar).toEqual([]);
		expect(travas.textoLog(conf)).toMatch(/vencida/);
	});
	test('vence hoje ainda vale', async () => {
		const conf = travas.nova({}); const erros = [];
		await travas.vencido(req, conf, { validade: '2026-12-22', hoje: '2026-12-22' }, erros);
		expect([erros, conf.confirmar]).toEqual([[], []]);
	});
});

describe('estoque', () => {
	const colunas = ({ tabela }) => ({ empresas: ['ESTOQUE_ZERADO', 'CONVERTER_PEDIDO_ESTOQUE_ZERADO'], parametros: ['VERIFICA_ESTOQ_GRAVAR_ORCAMENTO'] }[tabela].map((c) => ({ c })));
	const item = (quantidade, extra = {}) => ({ sequencia: 1, produto: 10, quantidade, ...extra });
	const roda = async (dados, { r = req, corpo = {} } = {}) => {
		const conf = travas.nova(corpo); const erros = [];
		await travas.estoque(r, conf, { filial: 1, setor: 2, ...dados }, erros);
		return { conf, erros };
	};
	beforeEach(() => quando(/information_schema/, colunas));

	test('finalizar só barra com os dois parâmetros em N, sem liberação', async () => {
		quando(/FROM teste_principal\.empresas/, [{ ESTOQUE_ZERADO: 'N', CONVERTER_PEDIDO_ESTOQUE_ZERADO: 'N' }]);
		expect((await roda({ produtos: [item(6)], finalizar: true })).erros[0]).toMatch(/precisa de 6 e o estoque é 5/);
		expect((await roda({ produtos: [item(5)], finalizar: true })).erros).toEqual([]);
		quando(/FROM teste_principal\.empresas/, [{ ESTOQUE_ZERADO: 'N', CONVERTER_PEDIDO_ESTOQUE_ZERADO: 'S' }]);
		expect((await roda({ produtos: [item(6)], finalizar: true })).erros).toEqual([]);
		quando(/FROM teste_principal\.empresas/, [{ ESTOQUE_ZERADO: null, CONVERTER_PEDIDO_ESTOQUE_ZERADO: 'N' }]);
		expect((await roda({ produtos: [item(6)], finalizar: true })).erros).toEqual([]);
	});
	test('soma as linhas do mesmo produto e usa o fator da unidade', async () => {
		quando(/FROM teste_principal\.parametros/, [{ VERIFICA_ESTOQ_GRAVAR_ORCAMENTO: 'S' }]);
		expect((await roda({ produtos: [item(3), item(3, { sequencia: 2 })] })).erros).toHaveLength(2);
		expect((await roda({ produtos: [item(1, { unidade: { fq: 12 } })] })).erros[0]).toMatch(/precisa de 12/);
	});
	test('gravar novo: supervisor confirma, os outros não gravam; alteração não confere', async () => {
		quando(/FROM teste_principal\.parametros/, [{ VERIFICA_ESTOQ_GRAVAR_ORCAMENTO: 'S' }]);
		const sup = { userId: 1, supervisor: 'S' };
		expect((await roda({ produtos: [item(6)] })).erros.join()).toMatch(/supervisor/);
		expect((await roda({ produtos: [item(6)] }, { r: sup })).conf.confirmar[0].chave).toBe('estoque');
		expect((await roda({ produtos: [item(6)] }, { r: sup, corpo: { confirmacoes: ['estoque'] } })).conf.confirmar).toEqual([]);
		expect((await roda({ codigo: 9, produtos: [item(6)] })).erros).toEqual([]);
	});
	test('o próprio orçamento não conta contra ele quando a fórmula desconta os orçamentos em aberto', async () => {
		quando(/FROM teste_principal\.pro_orca/, [{ s: 1, p: 10, q: 4, fq: 1, ap: 'A', st: 0, so: 2, reserva: 1 }]);
		estoqueReal.lerFormula.mockResolvedValue({ componentes: [{ chave: 'orcamento', ativo: true, sinal: -1 }] });
		reais = { 10: 1 }; // saldo 5 menos os 4 deste orçamento
		expect(await travas.semEstoque({ codigo: 9, setor: 2 })).toEqual([]);
		expect(await travas.semEstoque({ codigo: 9, setor: 2, produtos: [item(6)] })).toHaveLength(1);
	});
	test('item recusado não conta', async () => {
		quando(/FROM teste_principal\.pro_orca/, [{ s: 1, p: 10, q: 40, fq: 1, ap: 'R', st: 0, so: 2, reserva: 0 }]);
		expect(await travas.semEstoque({ codigo: 9, setor: 2 })).toEqual([]);
	});
});

describe('bloqueio do cliente', () => {
	const dados = { cab: { CLIENTE: 7, FILIAL: 1 }, produtos: [{ produto: 10, bruto: 200, desconto: 20 }], servicos: [], total: 180 };
	const roda = async (corpo = {}) => { const conf = travas.nova(corpo); const erros = []; await travas.bloqueioFinalizar(req, conf, dados, erros, 'T'); return { conf, erros }; };
	test('confere a etapa do orçamento com o total e o % de desconto', async () => {
		await roda();
		expect(conferirEtapa).toHaveBeenCalledWith(expect.objectContaining({ cliente: 7, total: 180, descontoProdutosPct: 10 }), { transaction: 'T', etapa: 'fin_orcamento' });
	});
	test('barra sem a 017.21, mesmo mandando a confirmação; com ela pede e libera', async () => {
		conferirEtapa.mockResolvedValue({ bloqueado: true, aviso: false, motivos: ['Cliente inativo.'] });
		expect((await roda({ confirmacoes: ['credito'] })).erros.join()).toMatch(/Cliente inativo.*017\.21/);
		permitidas = ['017.21'];
		expect((await roda()).conf.confirmar[0]).toMatchObject({ chave: 'credito', motivos: ['Cliente inativo.'] });
		const { conf, erros } = await roda({ confirmacoes: ['credito'] });
		expect([conf.confirmar, erros]).toEqual([[], []]);
		expect(travas.textoLog(conf)).toMatch(/liberada/);
	});
	test('etapa só com a mensagem: avisa e não barra', async () => {
		conferirEtapa.mockResolvedValue({ bloqueado: false, aviso: true, motivos: ['Cliente inativo.'] });
		const { conf, erros } = await roda();
		expect(erros).toEqual([]);
		expect(conf.avisos[0]).toMatch(/Cliente inativo/);
	});
	test('ao gravar, o bloqueio configurado vira só aviso', async () => {
		conferirEtapa.mockResolvedValue({ bloqueado: true, aviso: false, motivos: ['Cliente inativo.'] });
		expect(await travas.avisosBloqueio(dados, 'orcamento_fim')).toEqual(['Cliente inativo.']);
	});
	test('as regras leem as colunas da etapa', () => {
		const p = { momentos: { fin_pedido: { mensagem: 'N', bloqueio: 'N' }, fin_orcamento: { mensagem: 'S', bloqueio: 'S' } } };
		expect(momento(p, true)).toEqual({ exibe: false, barra: false });
		expect(momento(p, true, 'fin_orcamento')).toEqual({ exibe: true, barra: true });
		const regra = { colunas: { ATIVO: 'S', FIN_PEDIDO: 'N', FIN_ORCAMENTO: 'S', APLIC_REG: 'G', APLIC_PROD: 'G' }, itens: [] };
		expect(encaixa(regra, { tipo: 'P', etapa: 'fin_orcamento' })).toBe(true);
		expect(encaixa(regra, { tipo: 'P' })).toBe(false);
	});
});

test('cliente de outra carteira: a resposta não traz a situação financeira', async () => {
	quando(/cad_clie/, [{ vendedor: 8 }]);
	permitidas = ['017.05'];
	const res = { json: jest.fn(), status: jest.fn(() => res) };
	await travas.situacaoCliente({ ...req, query: { cliente: 7 } }, res);
	expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ permitido: false, avisos: [] }));
	expect(conferirEtapa).not.toHaveBeenCalled();
});

describe('custo zerado e margem mínima (ao finalizar)', () => {
	const prepara = ({ custoZerado = 'S', minima = 0, custo = 60, gravados = [], acrescimo = 0 } = {}) => {
		quando(/information_schema/, (r) => (r.tabela === 'empresas' ? [{ c: 'CUSTO_ZERADO' }, { c: 'MARGEM_MIN' }] : [{ c: 'VERIFICAR_PRAZOS_ORCAMENTOS_OS' }]));
		quando(/CUSTO_ZERADO, MARGEM_MIN/, [{ CUSTO_ZERADO: custoZerado, MARGEM_MIN: minima }]);
		quando(/CUSTO_MEDIO cm, ULT_CUSTO/, [{ c: 10, cm: custo, uc: custo, ix: 'N' }]);
		quando(/unid_prod/, [{ p: 10, item: 1, sigla: 'UN', fq: 1, ps: 'S' }, { p: 10, item: 2, sigla: 'CX', fq: 12, ps: 'N' }]);
		quando(/FROM teste_principal\.pro_orca/, gravados);
		quando(/PERC_ACRESC/, [{ a: acrescimo }]);
	};
	const item = (extra = {}) => ({ sequencia: 1, produto: 10, quantidade: 1, bruto: 100, desconto: 0, ...extra });
	const roda = async (produtos, corpo = {}, codigo = 0) => {
		const conf = travas.nova(corpo); const erros = [];
		await travas.custoMargem(req, conf, { codigo, cab: { FILIAL: 1, CLIENTE: 7, FORMA_PAGAMENTO: 0 }, produtos }, erros);
		return { conf, erros };
	};

	test('fórmula do desktop', () => {
		expect(travas.margemBruta({ liquido: 100, custo: 60 })).toBe(40);
		expect(travas.margemBruta({ liquido: 100, custo: 60, acrescimo: 20 })).toBe(25);
		expect(travas.margemBruta({ liquido: 0, custo: 60 })).toBe(100);
	});
	test('custo zero: barra com N; com S pede a confirmação e registra', async () => {
		prepara({ custoZerado: 'N', custo: 0 });
		expect((await roda([item()])).erros.join(' ')).toMatch(/custo médio zero/);
		prepara({ custoZerado: '', custo: 0 });
		expect((await roda([item()])).conf.confirmar.map((c) => c.chave)).toEqual(['custo']);
		expect((await roda([item()], { confirmacoes: ['custo'] })).conf.log[0]).toMatch(/custo médio zero \(10\)/);
	});
	test('item gravado com custo zero usa o custo do cadastro; item reprovado não conta', async () => {
		prepara({ custoZerado: 'N', gravados: [{ s: 1, p: 10, iu: 1, fq: 1, cm: 0, ap: 'A' }] });
		expect((await roda([item()], {}, 5)).erros).toEqual([]);
		prepara({ custoZerado: 'N', custo: 0, gravados: [{ s: 1, p: 10, iu: 1, fq: 1, cm: 0, ap: 'R' }] });
		expect((await roda([item()], {}, 5)).erros).toEqual([]);
	});
	test('margem: sem a 017.38 barra sem mostrar a margem; com ela pede a confirmação', async () => {
		prepara({ minima: 45 });
		const { erros } = await roda([item()]);
		expect(erros[0]).toMatch(/45,00%.*017\.38/);
		expect(erros[0]).not.toMatch(/40,00/);
		permitidas = ['017.38'];
		const r = await roda([item()]);
		expect(r.erros).toEqual([]);
		expect(r.conf.confirmar[0]).toMatchObject({ chave: 'margem', motivos: [expect.stringMatching(/40,00%/)] });
		prepara({ minima: 40 });
		expect((await roda([item()])).conf.confirmar).toEqual([]);
	});
	test('unidade trocada: custo do cadastro × fator da unidade nova', async () => {
		prepara({ minima: 10, custo: 10, gravados: [{ s: 1, p: 10, iu: 1, fq: 1, cm: 10, ap: 'A' }] });
		const { erros } = await roda([item({ unidade: { item: 2, sigla: 'CX', fq: 12 } })], {}, 5);
		expect(erros[0]).toMatch(/017\.38/);
	});
	test('sem produtos (só serviços) não confere', async () => {
		prepara({ custoZerado: 'N', custo: 0, minima: 90 });
		expect((await roda([])).erros).toEqual([]);
	});
});

describe('unidade do produto (017.65)', () => {
	const roda = async (item, gravados) => { const e = []; await travas.unidade(req, { produtos: [{ sequencia: 1, produto: 10, unidade: { item, sigla: 'X' } }], gravados }, e); return e; };
	beforeEach(() => quando(/unid_prod/, [{ p: 10, item: 1, sigla: 'UN', fq: 1, ps: 'S' }, { p: 10, item: 2, sigla: 'CX', fq: 12, ps: 'N' }]));
	test('a padrão ou a gravada não pede; outra exige a permissão', async () => {
		expect(await roda(1)).toEqual([]);
		expect(await roda(2, [{ sequencia: 1, produto: 10, itemUnid: 2 }])).toEqual([]);
		expect((await roda(2))[0]).toMatch(/017\.65/);
		expect((await roda(1, [{ sequencia: 1, produto: 10, itemUnid: 2 }]))[0]).toMatch(/017\.65/);
		permitidas = ['017.65'];
		expect(await roda(2)).toEqual([]);
	});
});

describe('cliente com orçamento vencido (017.71)', () => {
	const dados = { cliente: 7, hoje: '2026-12-22' };
	const prepara = (parametro, vencidos) => {
		quando(/information_schema/, [{ c: 'VERIFICAR_PRAZOS_ORCAMENTOS_OS' }]);
		quando(/SELECT VERIFICAR_PRAZOS/, [{ VERIFICAR_PRAZOS_ORCAMENTOS_OS: parametro }]);
		quando(/DATA_VALIDADE < :hoje/, vencidos);
	};
	const um = [{ c: 90, f: 1, v: '2026-12-01' }];
	test('só com o parâmetro ligado, orçamento vencido e sem a permissão', async () => {
		prepara('N', um);
		expect(await travas.clienteVencido(req, dados)).toBe('');
		prepara('S', []);
		expect(await travas.clienteVencido(req, dados)).toBe('');
		prepara('S', um);
		expect(await travas.clienteVencido(req, dados)).toMatch(/nº 90, vencido em 01\/12\/2026.*017\.71/);
		permitidas = ['017.71'];
		expect(await travas.clienteVencido(req, dados)).toBe('');
	});
	test('não mostra o número do orçamento de empresa não liberada', async () => {
		prepara('S', [{ c: 90, f: 2, v: '2026-12-01' }]);
		const m = await travas.clienteVencido(req, dados);
		expect(m).toMatch(/vencido/);
		expect(m).not.toMatch(/90/);
	});
});
