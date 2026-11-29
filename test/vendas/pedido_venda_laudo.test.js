/*
 * Laudo técnico e janelas de produtos/serviços das listagens de vendas (controllers/vendas/pedido_venda_laudo.js e
 * services/vendas/laudo_tecnico.js), sem banco: permissões do desktop (017.44/017.45; produtos 017.17 em aberto e
 * 019.11 no pedido; serviços 019.11), validação 422, laudo alterado no lugar ou incluído, descrição gravada em latin1,
 * foto só com o laudo gravado (409), renumeração ao remover e auditoria no registro da venda.
 */
const mockConsultas = [];
let mockRespostas = [];
const mockResponder = (sql) => {
	const r = mockRespostas.find(([re]) => re.test(sql));
	return r ? (typeof r[1] === 'function' ? r[1](sql) : r[1]) : [];
};
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		mockConsultas.push({ sql, replacements: opcoes.replacements || {} });
		return mockResponder(sql);
	}),
	transaction: jest.fn(async (rotina) => rotina('T')),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/compra/produto_fotos', () => ({
	...jest.requireActual('../../controllers/compra/produto_fotos'),
	configuracao: jest.fn(async () => ({ modo: 'I', copia: false, pastaDesktop: '', pasta: '', acessivel: false })),
}));

let mockPermitidas = [];
let mockRegistro = null;
jest.mock('../../controllers/vendas/pedido_venda_acoes', () => ({
	registroDaRota: jest.fn(async (req, res) => {
		if (!mockRegistro) { res.status(404).json({ message: 'Registro de venda não encontrado.' }); return null; }
		return mockRegistro;
	}),
	ehPedido: (r) => ['AI', 'AP', 'FP', 'FI', 'BM'].includes(r.situacao),
	nomeRegistro: (r) => `ordem de serviço ${r.codigo}`,
	mensagemPermissao: (acao, p) => `sem ${p.codigo}`,
}));
jest.mock('../../controllers/vendas/pedido_venda', () => {
	const caminho = { caminho: 'Caminho' };
	return {
		interno: {
			PERMISSAO: { novo: caminho, estornar: caminho },
			LOG: { tabela: 'cad_orca', rotulos: {} },
			pode: jest.fn(async (p) => mockPermitidas.includes(p.codigo)),
			semPermissao: (res, acao, p) => res.status(403).json({ message: `Você não tem permissão para ${acao}.`, codigo: p.codigo }),
			entidade: () => 'Ordem de serviço',
			paraLatin1: (t) => String(t).replace(/—/g, '-'),
			numero: (v) => Number(v) || 0,
			arred: (v, c = 2) => Math.round((Number(v) || 0) * 10 ** c) / 10 ** c,
		},
	};
});

const auditoria = require('../../utils/auditoria');
const laudo = require('../../controllers/vendas/pedido_venda_laudo');

const resposta = () => {
	const res = { headersSent: false };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((b) => { res.body = b; res.statusCode = res.statusCode || 200; return res; });
	res.end = jest.fn(() => res);
	return res;
};
const chamar = async (fn, { params = { id: '14' }, body = {}, query = {} } = {}) => {
	const res = resposta();
	await laudo[fn]({ params, body, query, userId: 3 }, res);
	return res;
};

beforeEach(() => {
	mockConsultas.length = 0;
	mockRespostas = [];
	mockPermitidas = [];
	mockRegistro = { codigo: 14, filial: 1, tipo: '3', situacao: 'EA' };
	auditoria.registrar.mockClear();
});

describe('laudo técnico', () => {
	test('registro não visível responde 404', async () => {
		mockRegistro = null;
		const res = await chamar('ler');
		expect(res.statusCode).toBe(404);
	});

	test('ver exige 017.44 e gravar exige 017.45', async () => {
		expect((await chamar('ler')).body.codigo).toBe('017.44');
		mockPermitidas = ['017.44'];
		const res = await chamar('gravar', { body: { tecnico: 1, data: '2026-11-29', hora: '10:30', descricao: 'x' } });
		expect(res.statusCode).toBe(403);
		expect(res.body.codigo).toBe('017.45');
		expect(mockConsultas.some((c) => /laudo_orca/.test(c.sql))).toBe(false);
	});

	test('422 com todos os problemas e nada gravado', async () => {
		mockPermitidas = ['017.45'];
		const res = await chamar('gravar', { body: { data: '29/11/2026', hora: '25:00' } });
		expect(res.statusCode).toBe(422);
		expect(res.body.erros).toEqual(['Escolha o técnico do laudo.', 'Informe a data do laudo.', 'Informe a hora do laudo (hh:mm).']);
		expect(mockConsultas.some((c) => /INSERT|UPDATE/.test(c.sql))).toBe(false);
	});

	test('técnico inexistente responde 422', async () => {
		mockPermitidas = ['017.45'];
		const res = await chamar('gravar', { body: { tecnico: 99, data: '2026-11-29', hora: '10:30', descricao: '' } });
		expect(res.statusCode).toBe(422);
		expect(res.body.message).toBe('Escolha o técnico do laudo.');
	});

	test('sem laudo inclui, com a descrição em bytes latin1, e registra a auditoria', async () => {
		mockPermitidas = ['017.45'];
		let gravado = false;
		mockRespostas = [
			[/FROM x_publico\.cad_vend WHERE CODIGO/, [{ c: 1, nome: 'Técnico Demo' }]],
			[/INSERT INTO x_principal\.laudo_orca/, () => { gravado = true; return []; }],
			[/FROM x_principal\.laudo_orca l/, () => (gravado ? [{ id: 5, os: 14, tecnico: 1, tecnico_nome: 'Técnico Demo', data: '2026-11-29', hora: '10:30', descricao: 'Ruído — motor' }] : [])],
		];
		const res = await chamar('gravar', { body: { tecnico: 1, data: '2026-11-29', hora: '10:30', descricao: 'Ruído — motor\r\nok' } });
		expect(res.statusCode).toBe(200);
		const insert = mockConsultas.find((c) => /INSERT INTO x_principal\.laudo_orca/.test(c.sql));
		expect(insert.replacements).toMatchObject({ os: 14, filial: 1, tecnico: 1, data: '2026-11-29', hora: '10:30:00' });
		expect(Buffer.isBuffer(insert.replacements.descricao)).toBe(true);
		expect(insert.replacements.descricao.toString('latin1')).toBe('Ruído - motor\nok');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'cad_orca', registroId: 14, acao: 'A', antes: expect.objectContaining({ tecnico: '' }), depois: expect.objectContaining({ tecnico: '1 - Técnico Demo', data: '29/11/2026' }),
		}));
	});

	test('com laudo altera no lugar (mesmo ID)', async () => {
		mockPermitidas = ['017.45'];
		mockRespostas = [
			[/FROM x_publico\.cad_vend WHERE CODIGO/, [{ c: 2, nome: 'Outro' }]],
			[/FROM x_principal\.laudo_orca l/, [{ id: 5, os: 14, tecnico: 1, tecnico_nome: 'Técnico', data: '2026-11-01', hora: '08:00', descricao: 'antes' }]],
		];
		await chamar('gravar', { body: { tecnico: 2, data: '2026-11-29', hora: '10:30', descricao: 'depois' } });
		const update = mockConsultas.find((c) => /UPDATE x_principal\.laudo_orca/.test(c.sql));
		expect(update.replacements).toMatchObject({ id: 5, tecnico: 2 });
		expect(mockConsultas.some((c) => /INSERT INTO x_principal\.laudo_orca|DELETE/.test(c.sql))).toBe(false);
	});
});

describe('fotos do laudo', () => {
	test('incluir foto sem o laudo gravado responde 409', async () => {
		const servico = require('../../services/vendas/laudo_tecnico');
		const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1]);
		await expect(servico.enviarFoto(14, { buffer: jpg, nome: 'motor.jpg' })).rejects.toMatchObject({ status: 409 });
		expect(mockConsultas.some((c) => /INSERT INTO x_principal\.fotos_laudo/.test(c.sql))).toBe(false);
	});

	test('arquivo que não é imagem responde 422', async () => {
		const servico = require('../../services/vendas/laudo_tecnico');
		await expect(servico.enviarFoto(14, { buffer: Buffer.from('não é imagem nenhuma'), nome: 'a.txt' })).rejects.toMatchObject({ status: 422 });
	});

	test('no modo banco a foto entra com a próxima sequência e o nome do arquivo como descrição (até 50)', async () => {
		const servico = require('../../services/vendas/laudo_tecnico');
		mockRespostas = [
			[/SELECT ID id FROM x_principal\.laudo_orca/, [{ id: 5 }]],
			[/MAX\(SEQ\)/, [{ seq: 3 }]],
			[/FROM x_principal\.fotos_laudo WHERE LAUDO/, [{ codigo: 9, seq: 3, descricao: 'x', curto: null, tamanho: 100 }]],
		];
		const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1]);
		await servico.enviarFoto(14, { buffer: jpg, nome: `${'a'.repeat(60)}.jpg` });
		const ins = mockConsultas.find((c) => /INSERT INTO x_principal\.fotos_laudo/.test(c.sql));
		expect(ins.replacements).toMatchObject({ os: 14, seq: 3, descricao: 'a'.repeat(50) });
		expect(Buffer.isBuffer(ins.replacements.foto)).toBe(true);
	});

	test('remover renumera as demais na ordem', async () => {
		mockPermitidas = ['017.45'];
		mockRespostas = [
			[/SELECT ID id FROM x_principal\.laudo_orca/, [{ id: 5 }]],
			[/FROM x_principal\.fotos_laudo WHERE LAUDO/, [
				{ codigo: 7, seq: 1, descricao: 'a', curto: null, tamanho: 10 },
				{ codigo: 8, seq: 2, descricao: 'b', curto: null, tamanho: 10 },
				{ codigo: 9, seq: 3, descricao: 'c', curto: 'FOTOS\\3.JPG', tamanho: 12 },
			]],
		];
		const res = await chamar('fotoRemover', { params: { id: '14', foto: '8' } });
		expect(res.statusCode).toBe(200);
		expect(mockConsultas.find((c) => /DELETE FROM x_principal\.fotos_laudo/.test(c.sql)).replacements).toEqual({ id: 8 });
		const seqs = mockConsultas.filter((c) => /SET SEQ = :seq/.test(c.sql)).map((c) => [c.replacements.id, c.replacements.seq]);
		expect(seqs).toEqual([[7, 1], [9, 2]]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ antes: { foto: 'removida: b' } }));
	});

	test('descrição acima de 50 caracteres responde 422', async () => {
		mockPermitidas = ['017.45'];
		const res = await chamar('fotoAlterar', { params: { id: '14', foto: '8' }, body: { descricao: 'x'.repeat(51) } });
		expect(res.statusCode).toBe(422);
	});
});

describe('janelas de produtos e serviços (permissões do desktop)', () => {
	test('produtos em aberto exigem 017.17', async () => {
		mockPermitidas = ['019.11'];
		const res = await chamar('itens', { query: { tipo: 'produtos' } });
		expect(res.statusCode).toBe(403);
		expect(res.body.codigo).toBe('017.17');
	});

	test('produtos de pedido e serviços exigem 019.11', async () => {
		mockPermitidas = ['017.17'];
		mockRegistro = { ...mockRegistro, situacao: 'AI' };
		expect((await chamar('itens', { query: { tipo: 'produtos' } })).body.codigo).toBe('019.11');
		mockRegistro = { ...mockRegistro, situacao: 'EA' };
		expect((await chamar('itens', { query: { tipo: 'servicos' } })).body.codigo).toBe('019.11');
	});

	test('serviços: todos os itens com total e executado', async () => {
		mockPermitidas = ['019.11'];
		mockRespostas = [[/FROM x_principal\.ser_orca s/, [{ sequencia: 1, codigo: 4, descricao: 'Instalação', quantidade: '2', unitario: '50', desconto: '10', total: '90', executado: '1', faturado: '0' }]]];
		const res = await chamar('itens', { query: { tipo: 'servicos' } });
		expect(res.body.itens[0]).toMatchObject({ codigo: 4, quantidade: 2, total: 90, executado: 1 });
		expect(res.body.total).toBe(90);
		expect(mockConsultas.find((c) => /ser_orca/.test(c.sql)).sql).toMatch(/ORDER BY s\.SEQUENCIA/);
	});
});
