/*
 * "Criar Montagem" (services/vendas/criar_montagem.js e controllers/compra/criar_montagem.js), sem banco:
 *   - linhas do pedido casadas por produto e quantidade inteira; linha parecida de outro valor é recusada;
 *   - valor, custo por unidade e separação do produto montado;
 *   - troca: só as linhas do lote saem, impostos e total recalculados, confirmação quando o total muda ou há aviso;
 *   - criar: 403, pedidos diferentes, item faturado, em outro lote ou com lote/série (422), filial não liberada (404).
 * Rodar: npx jest test/estoque/criar_montagem
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(async (fn) => fn({ id: 'tx' })), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true) }));
jest.mock('../../controllers/vendas/pedido_venda', () => ({ interno: { SITUACOES: { EA: 'Em aberto', FI: 'Faturado' }, LOG: { tabela: 'cad_orca', rotulos: {} } } }));
jest.mock('../../controllers/vendas/pedido_venda_gravacao', () => ({
	interno: {
		ROTULOS: {}, resumoParaLog: jest.fn(async () => ({ itens: 'x' })), colunasDe: jest.fn(async () => new Set(['SEQUENCIA'])),
		calcularImpostos: jest.fn(), inserir: jest.fn(async () => 1), atualizar: jest.fn(async () => {}), gravarImpostosItens: jest.fn(async () => {}),
		totais: (p) => ({ TOTAL_PRODUTOS: p.reduce((t, i) => t + i.bruto, 0), DESC_PROD: p.reduce((t, i) => t + i.desconto, 0) }),
	},
}));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ codigoDoParametro: jest.fn(async () => 2), resolver: jest.fn(({ gravada, parametro }) => ({ codigo: gravada || parametro })) }));
jest.mock('../../services/vendas/comissao_motor/pedido_vendedores', () => ({ avisoComissao: jest.fn(async () => '') }));
jest.mock('../../controllers/compra/lote_montagem', () => {
	class ErroLote extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; } }
	return { interno: {
		ErroLote, P: { NOVO: '063.02' }, ROTULOS: {}, retrato: jest.fn(() => ({})), lerLote: jest.fn(async () => ({})), gravarFilhos: jest.fn(async () => {}),
		lerProdutos: jest.fn(async () => new Map([[716, { codigo: 716, descricao: 'Kit', unidade: 'UN', fracionavel: 'N' }]])),
		prepararGravacao: jest.fn(async (req, b) => ({ setor: b.setor, data: 'd', hora: 'h', produtos: b.produtos, avisos: [] })),
		exigir: jest.fn(async () => true),
		responderErro: (res, e) => res.status(e.status || 500).json({ message: e.message, ...e.extra }),
	} };
});
jest.mock('../../services/estoque/montagem', () => ({ abrirLote: jest.fn(async () => ({ codigo: 51 })) }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const gravacao = require('../../controllers/vendas/pedido_venda_gravacao').interno;
const lote = require('../../controllers/compra/lote_montagem').interno;
const troca = require('../../services/vendas/criar_montagem');
const controller = require('../../controllers/compra/criar_montagem');

const linha = (sequencia, produto, quantidade, total, extra = {}) => ({
	sequencia, produto, descricao: `P${produto}`, quantidade, fator_qtde: 1, unidade: 'UN', unitario: total / quantidade, desconto: 0, total_liq: total,
	separada: 0, movimentada: 0, faturada: 0, custo_medio: 1, ult_custo: 2, aprovado: 'A', tabela: 0, ambiente: 0, ...extra,
});
const LINHAS = () => [linha(1, 10, 5, 100), linha(2, 11, 2, 60.5), linha(3, 12, 1, 40), linha(4, 10, 1, 25)];

function banco({ cab = {}, linhas = LINHAS(), comp = [{ subproduto: 10, quantidade: 5 }, { subproduto: 11, quantidade: 2 }], abertos = [], comuns = [], comLote = [] } = {}) {
	const exec = [];
	principal.query.mockImplementation(async (sql, o = {}) => {
		const s = sql.replace(/\s+/g, ' ').trim();
		const r = o.replacements || {};
		if (/^DELETE/.test(s)) { exec.push([s.match(/`teste_principal`\.(\w+)/)[1], r.sequencias]); return [{}]; }
		if (/FROM `teste_principal`\.cad_orca/.test(s)) return cab === null ? [] : [{ TIPO: '1', SITUACAO: 'AI', SIT_SEPAR: 'N', TOTAL_GERAL: 225.5, FILIAL: 1, SETOR: 2, CLIENTE: 9, TRANSACAO: 0, cliente_nome: 'Cliente', ...cab }];
		if (/FROM `teste_principal`\.pro_orca po/.test(s)) return linhas;
		if (/FROM `teste_principal`\.lotes_series_orca/.test(s)) return comLote.map((sequencia) => ({ sequencia }));
		if (/FROM `teste_principal`\.comp_lote WHERE LOTE/.test(s)) return comp;
		if (/JOIN `teste_principal`\.comp_lote cl/.test(s)) return abertos;
		if (/IFNULL\(pl\.CRIAR_MONTAGEM, 'N'\) <> 'S'/.test(s)) return comuns;
		if (/pl\.PRODUTO codigo/.test(s)) return [{ codigo: 716 }];
		if (/\.unid_prod/.test(s)) return [{ item: 1, sigla: 'UN', fv: 1, fq: 1, fr: 'N', ps: 'S' }];
		if (/\.ser_orca/.test(s)) return [];
		throw new Error(`consulta inesperada: ${s.slice(0, 160)}`);
	});
	return exec;
}
const resposta = () => { const res = { statusCode: 200 }; res.status = (s) => { res.statusCode = s; return res; }; res.json = (c) => { res.corpo = c; return res; }; return res; };
const imposto = (totalGeral, avisos = []) => gravacao.calcularImpostos.mockResolvedValue({ cabecalho: { TRANSACAO: 2 }, produtos: new Map([[1, {}], [3, {}], [4, {}]]), servicos: new Map(), totalGeral, avisos });
const trocar = (extra = {}) => troca.trocar({ userId: 7 }, { lote: 50, itens: [{ item: 1, produto: 716, quantidade: 1, pedido: 900 }], ...extra }, { transaction: { id: 'tx' } });

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.liberada.mockImplementation(async () => true);
	lote.exigir.mockImplementation(async () => true);
});

describe('regras puras', () => {
	test('casa por produto e quantidade: a outra linha do mesmo produto fica no pedido', () => {
		const r = troca.casarLinhas([{ subproduto: 10, quantidade: 5 }, { subproduto: 11, quantidade: 2 }], LINHAS());
		expect(r.linhas.map((l) => l.sequencia)).toEqual([1, 2]);
		expect(r.problemas).toEqual([]);
	});

	test('fator da unidade: 2 caixas de 12 = 24 no lote', () => {
		expect(troca.casarLinhas([{ subproduto: 10, quantidade: 24 }], [linha(1, 10, 2, 100, { fator_qtde: 12 })]).linhas).toHaveLength(1);
	});

	test('quantidade diferente, produto que saiu e linhas iguais com valores diferentes: recusa', () => {
		const p = (comp, linhas) => troca.casarLinhas(comp, linhas).problemas[0];
		expect(p([{ subproduto: 10, quantidade: 4 }], LINHAS())).toMatch(/o lote usa 4 e o pedido tem 5 \+ 1/);
		expect(p([{ subproduto: 99, quantidade: 1 }], LINHAS())).toMatch(/não está mais no pedido/);
		expect(p([{ subproduto: 10, quantidade: 1 }], [linha(1, 10, 1, 10), linha(2, 10, 1, 12)])).toMatch(/valores diferentes/);
	});

	test('linhas iguais e do mesmo valor: usa a primeira; componente repetido usa as duas', () => {
		const iguais = [linha(1, 10, 1, 10), linha(2, 10, 1, 10)];
		expect(troca.casarLinhas([{ subproduto: 10, quantidade: 1 }], iguais).linhas.map((l) => l.sequencia)).toEqual([1]);
		expect(troca.casarLinhas([{ subproduto: 10, quantidade: 1 }, { subproduto: 10, quantidade: 1 }], iguais).linhas).toHaveLength(2);
	});

	test('kit: líquido, custo por unidade e separado só com todas as linhas inteiras', () => {
		const k = troca.montarKit([linha(2, 11, 2, 60.5, { separada: 2 }), linha(1, 10, 5, 100, { separada: 5 })], 2);
		expect(k).toMatchObject({ sequencia: 1, quantidade: 2, total: 160.5, unitario: 80.25, custo_medio: 3.5, ult_custo: 7, separada: 2 });
		expect(troca.montarKit([linha(1, 10, 5, 100, { separada: 4 })], 1).separada).toBe(0);
	});
});

describe('troca na finalização', () => {
	test('só as linhas do lote saem, com a composição delas; o kit entra na primeira sequência com o mesmo valor', async () => {
		const exec = banco();
		imposto(225.5);
		const [t] = await trocar();
		expect(exec.map(([tabela]) => tabela)).toEqual(['comp_orca', 'carac_orca', 'grad_orca', 'ref_orca', 'pro_orca_cod_barras', 'pro_orca_naolocalizado', 'pro_orca']);
		exec.forEach(([, seqs]) => expect(seqs).toEqual([1, 2]));
		expect(gravacao.inserir).toHaveBeenCalledWith('pro_orca', expect.objectContaining({ ORCAMENTO: 900, SEQUENCIA: 1, PRODUTO: 716, QUANTIDADE: 1, UNITARIO: 160.5, TOTAL_LIQ: 160.5, UNIDADE: 'UN', QTDE_SEPARADA: 0 }), { id: 'tx' });
		const { produtos, fiscal } = gravacao.calcularImpostos.mock.calls[0][1];
		expect(produtos.map((p) => [p.sequencia, p.produto])).toEqual([[1, 716], [3, 12], [4, 10]]);
		expect(fiscal.transacao).toBe(2);
		expect(gravacao.atualizar).toHaveBeenCalledWith('cad_orca', expect.objectContaining({ TOTAL_PRODUTOS: 225.5, TOTAL_GERAL: 225.5 }), { CODIGO: 900 }, { id: 'tx' });
		expect(gravacao.atualizar.mock.calls[0][1]).not.toHaveProperty('SIT_SEPAR');
		expect(t).toMatchObject({ pedido: 900, total_anterior: 225.5, total_novo: 225.5 });
	});

	test('total diferente ou aviso dos impostos: 422 com a chave; com ela, grava; total que mudou depois pede de novo', async () => {
		banco();
		imposto(230, ['Sem regra de ICMS para a transação 2']);
		const erro = await trocar().catch((e) => e);
		expect(erro).toBeInstanceOf(troca.ErroTroca);
		expect(erro.status).toBe(422);
		expect(erro.extra).toMatchObject({ codigo: 'confirmar_montagem', confirmacoes: [{ chave: '900:230.00', mudou_total: true, avisos: ['Sem regra de ICMS para a transação 2'] }] });
		await expect(trocar({ confirmacoes: ['900:230.00'] })).resolves.toHaveLength(1);
		imposto(231);
		await expect(trocar({ confirmacoes: ['900:230.00'] })).rejects.toMatchObject({ status: 422 });
	});

	test('pedido faturado (409); item faturado, com lote/série ou alterado (422): nada gravado', async () => {
		imposto(225.5);
		let exec = banco({ cab: { SITUACAO: 'FI' } });
		await expect(trocar()).rejects.toMatchObject({ status: 409 });
		for (const caso of [{ linhas: [linha(1, 10, 5, 100, { faturada: 1 }), linha(2, 11, 2, 60)] }, { comLote: [2] }, { comp: [{ subproduto: 10, quantidade: 3 }] }]) {
			exec = banco(caso);
			await expect(trocar()).rejects.toMatchObject({ status: 422, extra: { problemas: [expect.any(String)] } });
			expect(exec).toEqual([]);
		}
		expect(gravacao.inserir).not.toHaveBeenCalled();
	});

	test('itens separados: o kit entra separado e a situação da separação é refeita; item faturado mantém os impostos', async () => {
		banco({ linhas: [linha(1, 10, 5, 100, { separada: 5 }), linha(2, 11, 2, 60.5, { separada: 2 }), linha(3, 12, 1, 65, { movimentada: 1, faturada: 1 })], cab: { SITUACAO: 'FP', SIT_SEPAR: 'I' } });
		imposto(225.5);
		await trocar();
		expect(gravacao.inserir.mock.calls[0][1].QTDE_SEPARADA).toBe(1);
		expect(gravacao.atualizar.mock.calls[0][1].SIT_SEPAR).toBe('I');
		expect([...gravacao.gravarImpostosItens.mock.calls[0][1].produtos.keys()]).toEqual([1, 4]);
	});

	test('concluir: histórico do pedido com os itens e o kit; falha no histórico vira aviso', async () => {
		const trocas = [{ pedido: 900, antes: {}, total_anterior: 100, total_novo: 110, kits: [{ produto: 716, quantidade: 1, unidade: 'UN', retirados: [{ sequencia: 1 }, { sequencia: 2 }] }] }];
		const avisos = await troca.concluir({}, 50, trocas);
		expect(avisos[0]).toMatch(/Pedido 900: 2 itens trocados por 1 UN do produto 716.*R\$ 100,00 para R\$ 110,00; as parcelas não mudaram/);
		expect(auditoria.registrar).toHaveBeenCalledWith({}, expect.objectContaining({ tabela: 'cad_orca', registroId: 900, acao: 'A', descricao: expect.stringMatching(/lote de montagem 50 \(itens 1, 2 → produto 716\)/) }));
		auditoria.registrar.mockRejectedValueOnce(new Error('x'));
		jest.spyOn(console, 'error').mockImplementationOnce(() => {});
		expect((await troca.concluir({}, 50, trocas)).join(' ')).toMatch(/a troca foi gravada, mas o histórico/);
	});
});

describe('criar o lote', () => {
	const chamar = async (body) => { const res = resposta(); await controller.criar({ userId: 7, body, query: {} }, res); return res; };

	test('grava o lote no setor do pedido, com os itens como componentes e a sequência do maior', async () => {
		banco();
		const res = await chamar({ itens: ['900:2', '900:1'], produto: 716, quantidade: 1 });
		expect(res.statusCode).toBe(201);
		const [, corpo, , opcoes] = lote.prepararGravacao.mock.calls[0];
		expect(corpo).toMatchObject({ setor: 2, produtos: [{ produto: 716, quantidade: 1, pedido: 900, sequencia: 1, composicao: [{ subproduto: 11, quantidade: 2 }, { subproduto: 10, quantidade: 5 }] }] });
		expect(opcoes).toEqual({ criandoMontagem: true });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_lote', registroId: 51, acao: 'I' }));
	});

	test('recusas: sem itens, pedidos diferentes, item faturado, com lote/série, em outro lote e linha parecida', async () => {
		const casos = [
			[{}, [], /Marque os itens/],
			[{}, ['900:1', '901:1'], /pedidos diferentes/],
			[{ linhas: [linha(1, 10, 5, 100, { movimentada: 1 })] }, ['900:1'], /já foi faturado/],
			[{ comLote: [1] }, ['900:1'], /lote\/série separado/],
			[{ abertos: [{ lote: 40, item: 1, subproduto: 10, quantidade: 5 }] }, ['900:1'], /já está no lote de montagem 40/],
			[{ comuns: [{ lote: 41, sequencia: 1 }] }, ['900:1'], /já está no lote de montagem 41/],
			[{ linhas: [linha(1, 10, 1, 10), linha(2, 10, 1, 12)] }, ['900:1'], /valores diferentes/],
			[{}, ['900:9'], /não está mais no pedido/],
		];
		for (const [estado, itens, texto] of casos) {
			banco(estado);
			const res = await chamar({ itens, produto: 716, quantidade: 1 });
			expect(res.statusCode).toBe(422);
			expect([res.corpo.message, ...(res.corpo.problemas || [])].join(' ')).toMatch(texto);
		}
		expect(principal.transaction).not.toHaveBeenCalled();
	});

	test('403 sem a 335.01 ou a 063.02; 404 de filial não liberada; 409 de orçamento em aberto', async () => {
		banco();
		helper.verificarPermissao.mockResolvedValue(false);
		expect((await chamar({ itens: ['900:1'] })).corpo.permissao).toBe('335.01');
		helper.verificarPermissao.mockResolvedValue(true);
		lote.exigir.mockImplementationOnce(async (q, res) => { res.status(403).json({}); return false; });
		expect((await chamar({ itens: ['900:1'] })).statusCode).toBe(403);
		filiais.liberada.mockResolvedValueOnce(false);
		expect((await chamar({ itens: ['900:1'] })).statusCode).toBe(404);
		banco({ cab: { SITUACAO: 'EA' } });
		expect((await chamar({ itens: ['900:1'] })).statusCode).toBe(409);
		expect(principal.transaction).not.toHaveBeenCalled();
	});

	test('prévia: itens, setor do pedido e o último produto usado', async () => {
		banco();
		const res = resposta();
		await controller.previa({ userId: 7, query: { itens: '900:1,900:2' } }, res);
		expect(res.corpo).toMatchObject({ pedido: 900, setor: 2, ultimo_produto: { codigo: 716 }, itens: [{ sequencia: 1 }, { sequencia: 2 }] });
	});
});
