// Sem banco: o prefixo da empresa e as conexões são falsos (as consultas são respondidas por jest.fn)
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, config: () => '0', porEmpresa: (criar) => () => criar(), multiEmpresa: () => false }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 99) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null) }));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const regras = require('../../controllers/compra/orcamento_compra_regras');
const orcamentos = require('../../controllers/compra/orcamento_compra');
const cotacoes = require('../../controllers/compra/cotacao_compra');

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

/**
 * Responde as consultas do decidir(): leitura do orçamento (FOR UPDATE), nome de quem decide, UPDATE/INSERT
 * (gravados em `escritas`) e os dados do comprador para o aviso.
 */
function bancoFalso({ orc, comprador = { comprador: 7, total_geral: 1234.5, fornecedor: 'Aço Forte', comprador_existe: 7, ativo: 'S', bloqueado: 'N' } }) {
	const escritas = [];
	db.transaction.mockImplementation(async (fn) => fn({}));
	db.query.mockImplementation(async (sql, opcoes = {}) => {
		if (/FOR UPDATE/.test(sql)) return orc ? [orc] : [];
		if (/FROM dp_publico\.cad_vend WHERE CODIGO/.test(sql)) return [{ nome: 'Ana Souza' }];
		if (/UPDATE dp_principal\.cad_comp/.test(sql) || /INSERT INTO dp_principal\.observacao_compras/.test(sql)) {
			escritas.push({ sql, valores: opcoes.replacements });
			return [];
		}
		if (/c\.COMPRADOR AS comprador/.test(sql)) return comprador ? [comprador] : [];
		return [];
	});
	return escritas;
}

beforeEach(() => {
	jest.spyOn(helper, 'verificarPermissao').mockResolvedValue(true);
	jest.spyOn(regras, 'visibilidade').mockResolvedValue('');
	auditoria.registrar.mockClear();
	notificacao.criar.mockClear();
});
afterEach(() => jest.restoreAllMocks());

const req = (corpo = {}, userId = 3) => ({ params: { id: '15' }, body: corpo, userId });

describe('Orçamento de compra: aprovar como o desktop', () => {
	test('aprovar mantém EA, grava data/usuário da aprovação (sem DATA_PEDIDO) e observação do SAX Web', async () => {
		const escritas = bancoFalso({ orc: { codigo: 15, situacao: 'EA', data_pedido: null, data_aprovacao: null } });
		const res = resposta();
		await orcamentos.aprovar(req({ origem: 'web' }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.situacao).toBe('EA');
		const update = escritas.find((e) => /UPDATE/.test(e.sql));
		expect(update.valores.situacao).toBe('EA');
		expect(update.sql).not.toMatch(/DATA_PEDIDO/);
		expect(update.sql).toMatch(/DATA_APROVACAO = :dataHora, USUARIO_APROVACAO_ID = :usuario/);
		const obs = escritas.find((e) => /observacao_compras/.test(e.sql));
		expect(obs.valores.texto).toMatch(/^Aprovado por Ana Souza pelo SAX Web em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\.$/);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});

	test('já aprovado responde 409 e não grava', async () => {
		const escritas = bancoFalso({ orc: { codigo: 15, situacao: 'EA', data_aprovacao: '2026-11-05 10:20:00' } });
		const res = resposta();
		await orcamentos.aprovar(req({}), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/já foi aprovado em 05\/11\/2026 10:20/);
		expect(escritas).toHaveLength(0);
		expect(notificacao.criar).not.toHaveBeenCalled();
	});

	test('fora de EA responde 409; sem permissão, 403 com o caminho', async () => {
		bancoFalso({ orc: { codigo: 15, situacao: 'AI' } });
		let res = resposta();
		await orcamentos.reprovar(req({ motivo: 'x' }), res);
		expect(res.statusCode).toBe(409);
		helper.verificarPermissao.mockResolvedValue(false);
		res = resposta();
		await orcamentos.reprovar(req({}), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/027\.07/);
	});
});

describe('Orçamento de compra: reprovar', () => {
	test('reprovar grava RE e a observação com o motivo (aplicativo é o padrão)', async () => {
		const escritas = bancoFalso({ orc: { codigo: 15, situacao: 'EA', data_aprovacao: '2026-11-05 10:20:00' } });
		const res = resposta();
		await orcamentos.reprovar(req({ origem: 'app', motivo: 'Preço acima da última compra' }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.situacao).toBe('RE');
		expect(escritas.find((e) => /UPDATE/.test(e.sql)).valores.situacao).toBe('RE');
		expect(escritas.find((e) => /observacao_compras/.test(e.sql)).valores.texto)
			.toMatch(/^Reprovado por Ana Souza pelo aplicativo em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\. Motivo: Preço acima da última compra$/);
	});

	test('sem motivo responde 422', async () => {
		bancoFalso({ orc: { codigo: 15, situacao: 'EA' } });
		const res = resposta();
		await orcamentos.reprovar(req({}), res);
		expect(res.statusCode).toBe(422);
	});
});

describe('Orçamento de compra: aviso ao comprador', () => {
	test('avisa o comprador no sino com fornecedor, valor, quem decidiu e o link do orçamento', async () => {
		bancoFalso({ orc: { codigo: 15, situacao: 'EA' } });
		await orcamentos.reprovar(req({ origem: 'web', motivo: 'Sem verba' }), resposta());
		expect(notificacao.criar).toHaveBeenCalledTimes(1);
		const [usuario, dados] = notificacao.criar.mock.calls[0];
		expect(usuario).toBe(7);
		expect(dados).toMatchObject({ tipo: 'COMPRA', titulo: 'Orçamento de compra 15 reprovado', link: 'purchase/purchase_quotes/view/15', registroTabela: 'cad_comp', registroId: 15 });
		expect(dados.mensagem).toMatch(/Aço Forte/);
		expect(dados.mensagem).toMatch(/R\$\s?1\.234,50/);
		expect(dados.mensagem).toMatch(/Ana Souza pelo SAX Web/);
		expect(dados.mensagem).toMatch(/Motivo: Sem verba/);
	});

	test.each([
		['comprador é quem decidiu', { comprador: 3, comprador_existe: 3, ativo: 'S', bloqueado: 'N' }],
		['sem comprador', { comprador: 0 }],
		['comprador órfão', { comprador: 8, comprador_existe: null }],
		['comprador inativo', { comprador: 8, comprador_existe: 8, ativo: 'N', bloqueado: 'N' }],
		['comprador bloqueado', { comprador: 8, comprador_existe: 8, ativo: 'S', bloqueado: 'S' }],
	])('não avisa: %s', async (_, comprador) => {
		jest.spyOn(console, 'log').mockImplementation(() => {});
		bancoFalso({ orc: { codigo: 15, situacao: 'EA' }, comprador });
		const res = resposta();
		await orcamentos.aprovar(req({}), res);
		expect(res.statusCode).toBe(200);
		expect(notificacao.criar).not.toHaveBeenCalled();
	});

	test('falha do aviso não desfaz a decisão', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => {});
		notificacao.criar.mockRejectedValueOnce(new Error('xlog fora do ar'));
		bancoFalso({ orc: { codigo: 15, situacao: 'EA' } });
		const res = resposta();
		await orcamentos.aprovar(req({}), res);
		expect(res.statusCode).toBe(200);
	});
});

describe('Cotação: última compra por fornecedor × produto', () => {
	const { unitarioLiquido, ultimasCompras } = cotacoes.interno;

	test('unitário líquido como o desktop: × FATOR_QTDE, menos o desconto proporcional, ÷ FATOR_VAL', () => {
		expect(unitarioLiquido({ valor_unitario: 10, fator_qtde: 1, fator_val: 1, valor_desconto: 0, total: 100 })).toBe(10);
		expect(unitarioLiquido({ valor_unitario: 10, fator_qtde: 6, fator_val: 2, valor_desconto: 10, total: 100 })).toBe(27);
		expect(unitarioLiquido({ valor_unitario: 5, fator_qtde: 0, fator_val: 0, valor_desconto: 0, total: 0 })).toBe(5);
	});

	test('nota primeiro; sem nota, o cadastro (marcado); sem 009.11, sem preço', async () => {
		db.query.mockImplementation(async (sql) => {
			if (/mvto_produtos/.test(sql)) return [{ fornecedor: 5, produto: 2, data: '2026-09-15', quantidade: '12', valor_unitario: '16.75', fator_qtde: 1, fator_val: 1, valor_desconto: 0, total: 201, nota: 53657, unidade: 'PR' }];
			if (/for_prod/.test(sql)) return [
				{ fornecedor: 5, produto: 2, data: '2026-01-01', custo: '9.99', unidade: 'PR' },
				{ fornecedor: 5, produto: 1, data: '2025-03-10', custo: '4.5', unidade: 'UND' },
				{ fornecedor: 6, produto: 1, data: null, custo: '0' },
			];
			return [];
		});
		const comCusto = await ultimasCompras({}, [5, 6], [1, 2], true);
		expect(comCusto.get(5)).toEqual([
			{ produto: 1, data: '2025-03-10', quantidade: null, unidade: 'UND', unitario: 4.5, nota: null, origem: 'cadastro' },
			{ produto: 2, data: '2026-09-15', quantidade: 12, unidade: 'PR', unitario: 16.75, nota: 53657, origem: 'nota' },
		]);
		expect(comCusto.has(6)).toBe(false);
		const semCusto = await ultimasCompras({}, [5], [1, 2], false);
		expect(semCusto.get(5).every((u) => u.unitario === null && u.data)).toBe(true);
	});
});
