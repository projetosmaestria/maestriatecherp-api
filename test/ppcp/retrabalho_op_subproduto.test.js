/*
 * PPCP > Retrabalhos: OP de retrabalho só de um subproduto da engenharia do produto (GET /:id/engenharia e
 * POST /:id/gerar_op com `produto`). Sem banco: a leitura é simulada; montarEngenharia é a real.
 *
 * Rodar: npx jest test/ppcp/retrabalho_op_subproduto.test.js
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../services/ppcp/retrabalho', () => ({
	...jest.requireActual('../../services/ppcp/retrabalho'),
	carregar: jest.fn(), executar: jest.fn(async () => []), engenharia: jest.fn(), nomeProduto: jest.fn(async () => 'Quadro soldado'),
}));
jest.mock('../../services/ppcp/ordem_producao', () => {
	class ErroOrdem extends Error { constructor(m, problemas) { super(m); this.status = 422; this.problemas = problemas; } }
	return { ErroOrdem, montar: jest.fn(async () => ({})), criarOrdem: jest.fn(async () => ({ codigo: 900, codProducao: 'P900' })), produtoNaEstrutura: jest.fn() };
});

const auditoria = require('../../utils/auditoria');
const servico = require('../../services/ppcp/retrabalho');
const ordem = require('../../services/ppcp/ordem_producao');
const c = require('../../controllers/ppcp/retrabalho');

const RETRABALHO = { codigo: 5, produto: 144, produto_descricao: 'Portão', filial: 1, op_retrabalho: 0, situacao: 'A', descricao: 'Solda trincada', pedido_numero: '', cliente_nome: '' };
function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
}
async function gerar(body) {
	const res = resposta();
	await c.gerarOp({ userId: 7, params: { id: '5' }, query: {}, body }, res);
	return res;
}

beforeEach(() => {
	jest.clearAllMocks();
	servico.carregar.mockResolvedValue({ ...RETRABALHO });
	ordem.produtoNaEstrutura.mockResolvedValue(true);
});

describe('montarEngenharia', () => {
	const produto = (descricao, extra = {}) => ({ descricao, ativo: 'S', unidade: 'UN', fracionavel: 'N', ...extra });
	const base = {
		filhos: new Map([[1, [{ produto: 2, quantidade: 2 }, { produto: 4, quantidade: 1 }, { produto: 5, quantidade: 1 }]], [2, [{ produto: 3, quantidade: 1.5 }]], [4, [{ produto: 3, quantidade: 1 }]], [5, [{ produto: 3, quantidade: 1 }]]]),
		info: new Map([[1, produto('Portão')], [2, produto('Quadro')], [3, produto('Tubo')], [4, produto('Folha')], [5, produto('Trilho', { ativo: 'N' })]]),
		comRoteiro: new Set([1, 2, 5]),
	};

	test('ordem da árvore, níveis, pai e quantidade acumulada', () => {
		const { itens, truncado } = servico.montarEngenharia(1, base);
		expect(truncado).toBe(false);
		expect(itens.map((i) => [i.produto, i.nivel, i.pai, i.quantidade_total])).toEqual([
			[1, 0, null, 1], [2, 1, 0, 2], [3, 2, 1, 3], [4, 1, 0, 1], [3, 2, 3, 1], [5, 1, 0, 1], [3, 2, 5, 1]]);
	});

	test('só tem OP quem está ativo e tem estrutura e roteiro; os demais dizem o motivo', () => {
		const { itens } = servico.montarEngenharia(1, base);
		const de = (p) => itens.find((i) => i.produto === p);
		expect([de(1).pode_op, de(2).pode_op]).toEqual([true, true]);
		expect(de(3)).toMatchObject({ pode_op: false, motivo: 'Sem estrutura' });
		expect(de(4)).toMatchObject({ pode_op: false, motivo: 'Sem roteiro' });
		expect(de(5)).toMatchObject({ pode_op: false, motivo: 'Inativo' });
	});

	test('ciclo antigo no banco não trava', () => {
		const { itens } = servico.montarEngenharia(1, { ...base, filhos: new Map([[1, [{ produto: 2, quantidade: 1 }]], [2, [{ produto: 1, quantidade: 1 }]]]) });
		expect(itens.map((i) => i.produto)).toEqual([1, 2, 1]);
		expect(itens[2].ciclo).toBe(true);
	});
});

describe('GET /:id/engenharia', () => {
	test('retrabalho sem produto: 422', async () => {
		servico.carregar.mockResolvedValue({ ...RETRABALHO, produto: 0 });
		const res = resposta();
		await c.engenharia({ userId: 7, params: { id: '5' }, query: {} }, res);
		expect(res.statusCode).toBe(422);
		expect(servico.engenharia).not.toHaveBeenCalled();
	});
	test('empresa não liberada: 404', async () => {
		servico.carregar.mockResolvedValue(null);
		const res = resposta();
		await c.engenharia({ userId: 7, params: { id: '5' }, query: {} }, res);
		expect(res.statusCode).toBe(404);
	});
});

describe('POST /:id/gerar_op', () => {
	test('sem produto no corpo: a OP é do produto do retrabalho, como antes', async () => {
		const res = await gerar({ quantidade: 2 });
		expect(res.statusCode).toBe(201);
		expect(ordem.produtoNaEstrutura).not.toHaveBeenCalled();
		expect(ordem.criarOrdem.mock.calls[0][0]).toMatchObject({ produto: 144, quantidade: 2, lote: 'RET-5' });
		expect(res.corpo.message).toBe('OP de retrabalho 900 gerada para o retrabalho 5.');
	});

	test('subproduto da engenharia: a OP sai só dele e o histórico diz qual foi', async () => {
		const res = await gerar({ produto: 143, quantidade: 1 });
		expect(res.statusCode).toBe(201);
		expect(ordem.produtoNaEstrutura).toHaveBeenCalledWith(144, 143);
		const entrada = ordem.criarOrdem.mock.calls[0][0];
		expect(entrada.produto).toBe(143);
		expect(entrada.observacoes).toContain('Subproduto de 144 - Portão');
		expect(auditoria.registrar.mock.calls[0][1].descricao).toContain('só do subproduto 143 - Quadro soldado');
	});

	test('produto fora da engenharia: 422 e nada é gravado (nem na verificação)', async () => {
		ordem.produtoNaEstrutura.mockResolvedValue(false);
		for (const verificar of [false, true]) {
			const res = await gerar({ produto: 999, verificar });
			expect(res.statusCode).toBe(422);
			expect(res.corpo.erros[0]).toContain('não faz parte da engenharia do produto 144 - Portão');
		}
		expect(ordem.criarOrdem).not.toHaveBeenCalled();
		expect(ordem.montar).not.toHaveBeenCalled();
		expect(servico.executar).not.toHaveBeenCalled();
	});

	test('recusa do serviço de OP cita o subproduto', async () => {
		ordem.criarOrdem.mockRejectedValue(new ordem.ErroOrdem('x', ['O produto 143 - Quadro soldado não tem roteiro de produção (nem o grupo dele).']));
		const res = await gerar({ produto: 143 });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros[0]).toContain('143 - Quadro soldado');
		expect(servico.executar).not.toHaveBeenCalled();
	});
});
