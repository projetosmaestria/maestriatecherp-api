/*
 * Etapa 3b das oportunidades do CRM: POST /crm_oportunidade/:id/gerar { tipo } (controllers/crm/oportunidade_pedido.js)
 * gera orçamento/O.S./contrato EM ABERTO pela gravação única de Vendas (pedido_venda_gravacao.criarPedido, simulada
 * aqui: a gravação tem os testes dela em test/vendas/pedido_venda_crm_unidade.test.js).
 *  - 403 sem 190.01 e sem 017.05; 404 oportunidade de empresa não liberada; 409 com MULTIPLOS_PEDIDOS_OPORTUNIDADE = N
 *    (antes e dentro da transação); 422 sem itens; 422 de preço da gravação repassado sem nota nem auditoria;
 *  - corpo montado: empresa da estratégia, vendedor = colaborador, setor do vendedor, crm/evento/mídia/campanha do
 *    evento, unidade (sigla e item) e tabela dos produtos, serviços com quantidade 1, observações; nota "Gerou ...".
 * Sem banco: roteador de SQL falso e módulos simulados.
 * Rodar: npx jest test/crm/oportunidade_pedido.test.js
 */

const banco = { regras: [], gravacoes: [] };
const quando = (padrao, resposta) => banco.regras.unshift([padrao, resposta]);
jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (cb) => cb({ tx: true })),
	query: jest.fn(async (sql, opcoes = {}) => {
		const repl = opcoes.replacements || {};
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) {
			banco.gravacoes.push({ sql, repl });
			return [];
		}
		const r = banco.regras.find(([p]) => p.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
	}),
}));
jest.mock('sequelize', () => ({ ...jest.requireActual('sequelize'), QueryTypes: { SELECT: 'SELECT', INSERT: 'INSERT' } }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true), permitidas: jest.fn(async () => null),
}));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));
jest.mock('../../controllers/crm/oportunidade_regras', () => ({ parametros: jest.fn(), pedidos: jest.fn() }));
jest.mock('../../controllers/vendas/pedido_venda_gravacao', () => ({ criarPedido: jest.fn() }));
jest.mock('../../controllers/vendas/pedido_venda', () => ({
	interno: {
		PERMISSAO: { novo: { codigo: '017.05', nome: 'Novo(a)', caminho: 'Venda &gt; 017' } },
		semPermissao: (res, acao, p) => res.status(403).json({ message: `Você não tem permissão para ${acao}. ${p.nome} (${p.codigo})` }),
	},
}));
jest.mock('../../services/vendas/setor_pedido', () => ({ daEmpresa: jest.fn(async () => ({ setor_padrao_pedido: { codigo: 9 } })) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const regras = require('../../controllers/crm/oportunidade_regras');
const gravacao = require('../../controllers/vendas/pedido_venda_gravacao');
const c = require('../../controllers/crm/oportunidade_pedido');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const gerar = async (body = { tipo: 1 }, id = 14) => {
	const res = resposta();
	await c.gerar({ userId: 3, params: { id }, body, query: {}, headers: {} }, res);
	return res;
};

let negadas;
let oportunidade;
let parametros;
let pedidosGerados;
beforeEach(() => {
	jest.clearAllMocks();
	banco.regras = [];
	banco.gravacoes = [];
	negadas = [];
	parametros = { alterar: 'S', multiplos: 'S' };
	pedidosGerados = [];
	helper.verificarPermissao.mockImplementation(async (codigo) => !negadas.includes(codigo));
	regras.parametros.mockImplementation(async () => parametros);
	regras.pedidos.mockImplementation(async () => pedidosGerados);
	oportunidade = {
		codigo: 14, descricao: 'Revestimento da área gourmet', observacao: 'Cliente quer entrega em março', cliente: 7, colaborador: 5,
		evento: 2, empresa: 2, midia: 1, campanha: 3,
	};
	quando(/crm_oportunidade o\n/, (r, sql) => (/est\.LIG_ID_EMPRESA IN \(99\)/.test(sql) ? [] : [oportunidade]));
	quando(/crm_oportunidade_produto p/, [
		{ registro: 35, produto: 3, tabela: 1, sigla: 'CX', item_unid: 2, quantidade: '40.00000', unitario: '52.48', desconto: '0.00' },
		{ registro: 36, produto: 4, tabela: 1, sigla: 'UN', item_unid: 1, quantidade: '25.00000', unitario: '14.90', desconto: '10.00' },
	]);
	quando(/crm_oportunidade_servico s/, [{ registro: 20, servico: 1, unitario: '95.00', desconto: '5.00' }]);
	quando(/FROM publico\.cad_vend WHERE CODIGO = :vendedor/, [{ setor: 4, tipo_pedido: 2, depart: 0 }]);
	quando(/FROM publico\.cad_vend WHERE CODIGO = :usuario/, [{ CODIGO: 3 }]);
	gravacao.criarPedido.mockImplementation(async (req, corpo, opcoes) => {
		await opcoes.antesDeGravar({ tx: true });
		await opcoes.depoisDeGravar({ tx: true }, 120);
		return { status: 201, corpo: { codigo: 120, situacao: 'EA', avisos_impostos: [] } };
	});
});

describe('POST /crm_oportunidade/:id/gerar', () => {
	test('sem 190.01 (consultar oportunidades): 403 com o caminho e nada é gerado', async () => {
		negadas = ['190.01'];
		const res = await gerar();
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/190 - CRM Lista de Oportunidades &gt; Marcar Consultar \(190\.01\)/);
		expect(gravacao.criarPedido).not.toHaveBeenCalled();
	});

	test('sem 017.05 (incluir orçamento; vale para O.S. e contrato): 403', async () => {
		negadas = ['017.05'];
		const res = await gerar({ tipo: 3 });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/gerar ordens de serviço a partir da oportunidade.*017\.05/);
		expect(gravacao.criarPedido).not.toHaveBeenCalled();
	});

	test('tipo inválido: 422', async () => {
		const res = await gerar({ tipo: 2 });
		expect(res.statusCode).toBe(422);
	});

	test('oportunidade de empresa não liberada ao usuário: 404', async () => {
		filiais.condicao.mockImplementationOnce(async () => ' AND est.LIG_ID_EMPRESA IN (99)');
		const res = await gerar();
		expect(res.statusCode).toBe(404);
		expect(res.corpo.message).toBe('Oportunidade não encontrada.');
		expect(gravacao.criarPedido).not.toHaveBeenCalled();
	});

	test('MULTIPLOS_PEDIDOS_OPORTUNIDADE = N e já gerou: 409 com os números', async () => {
		parametros.multiplos = 'N';
		pedidosGerados = [{ codigo: 88, tipo: 1, tipo_texto: 'Orçamento', filial: 2 }, { codigo: 90, tipo: 3, tipo_texto: 'O.S.', filial: 2 }];
		const res = await gerar();
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/^Esta oportunidade já gerou o orçamento nº 88 e a O\.S\. nº 90\./);
		expect(res.corpo.pedidos.map((p) => p.codigo)).toEqual([88, 90]);
		expect(gravacao.criarPedido).not.toHaveBeenCalled();
	});

	test('MULTIPLOS = N: a conferência se repete dentro da transação (outro pedido gerado no meio) e devolve o 409', async () => {
		parametros.multiplos = 'N';
		let chamadas = 0;
		regras.pedidos.mockImplementation(async () => (chamadas++ === 0 ? [] : [{ codigo: 91, tipo: 1, tipo_texto: 'Orçamento' }]));
		gravacao.criarPedido.mockImplementation(async (req, corpo, opcoes) => {
			try {
				await opcoes.antesDeGravar({ tx: true });
			} catch (e) {
				return e.resposta;
			}
			return { status: 201, corpo: { codigo: 1 } };
		});
		const res = await gerar();
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/já gerou o orçamento nº 91/);
		expect(regras.pedidos).toHaveBeenLastCalledWith(14, { tx: true });
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('sem produtos e sem serviços: 422', async () => {
		quando(/crm_oportunidade_produto p/, []);
		quando(/crm_oportunidade_servico s/, []);
		const res = await gerar();
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/não tem produtos nem serviços/);
		expect(gravacao.criarPedido).not.toHaveBeenCalled();
	});

	test('a gravação barra pelo preço (017.61/017.14): 422 dela repassado, sem nota nem auditoria', async () => {
		const corpo422 = { message: 'Corrija antes de salvar:<br>• O valor unitário do produto 3 (item 1) foi alterado', erros: ['O valor unitário do produto 3 (item 1) foi alterado'] };
		gravacao.criarPedido.mockImplementation(async () => ({ status: 422, corpo: corpo422 }));
		const res = await gerar();
		expect(res.statusCode).toBe(422);
		expect(res.corpo).toEqual(corpo422);
		expect(banco.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('sucesso: corpo da gravação montado da oportunidade, nota "Gerou..." e auditoria; resposta com a URL', async () => {
		const res = await gerar({ tipo: 1 });
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toEqual(expect.objectContaining({ codigo: 120, tipo: 1, url: 'sales/details/120' }));
		const [req, corpo] = gravacao.criarPedido.mock.calls[0];
		expect(req.userId).toBe(3);
		expect(corpo).toEqual(expect.objectContaining({
			tipo: '1', filial_id: 2, cliente_id: 7, vendedor_id: 5, setor_id: 4, tipo_pedido_id: 2, tabela_id: 1,
			observacoes: 'Revestimento da área gourmet', observacoes2: 'Cliente quer entrega em março',
			crm: 14, evento: 2, midia: 1, campanha: 3,
		}));
		expect(corpo.centro_custo_id).toBeUndefined();
		expect(corpo.finalizar).toBeUndefined();
		expect(corpo.produtos).toEqual([
			{ sequencia: 1, produto: 3, quantidade: 40, unitario: 52.48, desconto: 0, tabela: 1, unidade: 'CX', item_unid: 2 },
			{ sequencia: 2, produto: 4, quantidade: 25, unitario: 14.9, desconto: 10, tabela: 1, unidade: 'UN', item_unid: 1 },
		]);
		expect(corpo.servicos).toEqual([{ sequencia: 1, servico: 1, quantidade: 1, unitario: 95, desconto: 5 }]);
		// O responsável não vai como 2º vendedor (vend_orca segue a regra automática da gravação)
		expect(JSON.stringify(corpo)).not.toMatch(/vendedores/);
		const nota = banco.gravacoes.find((g) => /crm_oportunidade_auditoria/.test(g.sql));
		expect(nota.repl).toEqual(expect.objectContaining({ op: 14, usuario: 3, mensagem: 'Gerou o orçamento nº 120.' }));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'crm_oportunidade', registroId: 14, acao: 'A', depois: { pedido_gerado: 'Orçamento nº 120' },
		}));
	});

	test('estratégia sem empresa: a empresa do login; vendedor sem setor: o padrão dos setores dele, senão o da empresa', async () => {
		oportunidade.empresa = 0;
		quando(/FROM publico\.cad_vend WHERE CODIGO = :vendedor/, [{ setor: 0, tipo_pedido: 0, depart: 6 }]);
		let res = await gerar();
		expect(res.statusCode).toBe(201);
		let corpo = gravacao.criarPedido.mock.calls[0][1];
		expect(corpo).toEqual(expect.objectContaining({ filial_id: 1, setor_id: 9, centro_custo_id: 6 }));
		quando(/FROM publico\.setores_vendedor/, [{ s: 5 }]);
		res = await gerar();
		corpo = gravacao.criarPedido.mock.calls[1][1];
		expect(corpo.setor_id).toBe(5);
	});

	test('contrato: vai com a vigência inicial (a gravação exige) e a nota diz contrato', async () => {
		const res = await gerar({ tipo: 4 });
		expect(res.statusCode).toBe(201);
		const corpo = gravacao.criarPedido.mock.calls[0][1];
		expect(corpo.tipo).toBe('4');
		expect(corpo).toEqual(expect.objectContaining({ periodicidade: 'M' }));
		expect(corpo.inicio_vigencia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(corpo.fim_vigencia > corpo.inicio_vigencia).toBe(true);
		expect(c.interno.vigenciaPadrao(new Date(2026, 0, 31))).toEqual({ inicio_vigencia: '2026-01-31', fim_vigencia: '2027-01-30', periodicidade: 'M', dia_vencimento: 28 });
		const nota = banco.gravacoes.find((g) => /crm_oportunidade_auditoria/.test(g.sql));
		expect(nota.repl.mensagem).toBe('Gerou o contrato nº 120.');
	});
});
