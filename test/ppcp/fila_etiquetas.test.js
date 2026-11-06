/*
 * Fila de etiquetas da impressora tipo API (services/ppcp/fila_etiquetas.js) e a autorização só por token
 * (middlewares/verificar_token_api.js). Banco e Xkey simulados.
 */
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (s) => `x_${s}`,
	multiEmpresa: jest.fn(() => true),
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/contexto_requisicao', () => ({ atual: jest.fn() }));
jest.mock('../../services/geral/empresa_cnpj', () => ({ tokenApi: jest.fn() }));
jest.mock('../../services/geral/api_sax', () => ({ token: jest.fn() }));

const db = require('../../databases/sq_producao');
const contexto = require('../../utils/contexto_requisicao');
const bancoEmpresa = require('../../utils/banco_empresa');
const empresas = require('../../services/geral/empresa_cnpj');
const fila = require('../../services/ppcp/fila_etiquetas');
const verificarTokenApi = require('../../middlewares/verificar_token_api');
const controller = require('../../controllers/ppcp/fila_etiquetas');

const resposta = () => {
	const r = { statusCode: 200, corpo: null, headersSent: false };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (b) => { r.corpo = b; return r; };
	return r;
};

// SELECT devolve as linhas; UPDATE/INSERT devolvem [resultado, metadados]
const bancoVazio = () => db.query.mockImplementation(async (sql) => (/^s*SELECT/.test(sql) ? [] : [{}, { affectedRows: 0 }]));

describe('nome do serviço', () => {
	test.each(['expedicao-1', 'Zebra_01', 'a.b', 'x'])('aceita %s', (n) => expect(fila.nomeDoServico(n)).toBe(n));
	test.each(['', '  ', 'com espaço', 'a/b', 'ç', 'x'.repeat(51), null, undefined, "x'; DROP"])('recusa %p', (n) => expect(fila.nomeDoServico(n)).toBeNull());
	test('apara espaços nas pontas', () => expect(fila.nomeDoServico('  exp  ')).toBe('exp'));
});

describe('reservar', () => {
	test('devolve as pendentes com os comandos em base64, só do serviço', async () => {
		db.query.mockImplementation(async (sql) => {
			if (/^\s*SELECT ID id/.test(sql)) return [{ id: '7', linguagem: 'ZPL', cod_barras: 'C7', produto: 'P', producao: 'Prod', cliente: 'Cli', operacao: '1 - Corte', copias: 2, comandos: Buffer.from('^XA^XZ'), criada_em: '2026-11-06 10:00:00' }];
			return [{}, { affectedRows: 0 }];
		});
		const r = await fila.reservar('exp', 10);
		expect(r.etiquetas).toHaveLength(1);
		expect(r.etiquetas[0]).toMatchObject({ id: 7, copias: 2, cod_barras: 'C7' });
		expect(Buffer.from(r.etiquetas[0].comandos_base64, 'base64').toString()).toBe('^XA^XZ');
		expect(r.etiquetas[0].comandos).toBeUndefined();
		const sqls = db.query.mock.calls.map((c) => c[0]);
		const marca = sqls.find((s) => /SET STATUS = 'E'/.test(s));
		expect(marca).toMatch(/WHERE SERVICO = :servico AND STATUS = 'P' ORDER BY ID LIMIT 10/);
		expect(db.query.mock.calls.find((c) => /SET STATUS = 'E'/.test(c[0]))[1].replacements.servico).toBe('exp');
	});

	test('limita o lote a 50 e usa 1 como mínimo', async () => {
		bancoVazio();
		await fila.reservar('exp', 9999);
		expect(db.query.mock.calls.some((c) => /LIMIT 50$/.test(c[0].trim()))).toBe(true);
	});

	test('o que ficou entregue sem confirmação volta para a fila e estoura em erro', async () => {
		bancoVazio();
		await fila.reservar('exp', 5);
		const sqls = db.query.mock.calls.map((c) => c[0]).join('\n');
		expect(sqls).toMatch(/SET STATUS = 'X'[\s\S]*TENTATIVAS >= 5/);
		expect(sqls).toMatch(/SET STATUS = 'P', LOTE = NULL[\s\S]*TENTATIVAS < 5/);
	});
});

describe('confirmar', () => {
	test('só confirma o que está entregue do próprio serviço', async () => {
		db.query.mockResolvedValueOnce([{}, { affectedRows: 1 }]).mockResolvedValueOnce([{}, { affectedRows: 0 }]);
		const r = await fila.confirmar('exp', [{ id: 1, ok: true }, { id: 2, ok: false, erro: 'sem papel' }]);
		expect(r).toEqual({ confirmadas: 1, ignoradas: 1 });
		const [sql, op] = db.query.mock.calls[0];
		expect(sql).toMatch(/WHERE ID = :id AND SERVICO = :servico AND STATUS = 'E'/);
		expect(op.replacements).toMatchObject({ status: 'I', servico: 'exp', erro: null });
		expect(db.query.mock.calls[1][1].replacements).toMatchObject({ status: 'X', erro: 'sem papel' });
	});

	test('ignora ID inválido', async () => {
		const r = await fila.confirmar('exp', [{ id: 'abc', ok: true }, { id: -1, ok: true }]);
		expect(r).toEqual({ confirmadas: 0, ignoradas: 2 });
		expect(db.query).not.toHaveBeenCalled();
	});
});

describe('controller', () => {
	test('pendentes exige o nome do serviço', async () => {
		const res = resposta();
		await controller.pendentes({ body: {} }, res);
		expect(res.statusCode).toBe(422);
	});

	test('confirmar exige a lista de resultados', async () => {
		const res = resposta();
		await controller.confirmar({ body: { servico: 'exp' } }, res);
		expect(res.statusCode).toBe(422);
	});

	test('sem a tabela da fila responde 422 com o nome do script', async () => {
		db.query.mockRejectedValue({ original: { code: 'ER_NO_SUCH_TABLE' } });
		const res = resposta();
		await controller.pendentes({ body: { servico: 'exp' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/script_fila_etiquetas/);
	});
});

describe('verificar_token_api', () => {
	const req = (token) => ({ headers: token === undefined ? {} : { 'token-api-sax': token } });

	test('sem token: 401', async () => {
		const res = resposta(); const next = jest.fn();
		await verificarTokenApi(req(), res, next);
		expect(res.statusCode).toBe(401);
		expect(next).not.toHaveBeenCalled();
	});

	test('sem empresa na URL: 401', async () => {
		contexto.atual.mockReturnValue(null);
		const res = resposta(); const next = jest.fn();
		await verificarTokenApi(req('abc'), res, next);
		expect(res.statusCode).toBe(401);
		expect(res.corpo.message).toMatch(/cnpj/);
	});

	test('token diferente do da empresa: 401', async () => {
		contexto.atual.mockReturnValue({ empresa: { cnpj: '123' } });
		empresas.tokenApi.mockResolvedValue('certo');
		const res = resposta(); const next = jest.fn();
		await verificarTokenApi(req('errado'), res, next);
		expect(res.statusCode).toBe(401);
		expect(next).not.toHaveBeenCalled();
	});

	test('token da empresa: segue', async () => {
		contexto.atual.mockReturnValue({ empresa: { cnpj: '123' } });
		empresas.tokenApi.mockResolvedValue('certo');
		const res = resposta(); const next = jest.fn(); const r = req('certo');
		await verificarTokenApi(r, res, next);
		expect(next).toHaveBeenCalled();
		expect(r.autorizadoPorTokenApi).toBe(true);
	});

	test('empresa sem token cadastrado: 401', async () => {
		contexto.atual.mockReturnValue({ empresa: { cnpj: '123' } });
		empresas.tokenApi.mockResolvedValue(null);
		const res = resposta(); const next = jest.fn();
		await verificarTokenApi(req('qualquer'), res, next);
		expect(res.statusCode).toBe(401);
	});

	test('banco único (legado): vale o token da tabela api_sax', async () => {
		bancoEmpresa.multiEmpresa.mockReturnValue(false);
		const apiSax = require('../../services/geral/api_sax');
		apiSax.token.mockResolvedValue({ id: 1 });
		const res = resposta(); const next = jest.fn();
		await verificarTokenApi(req('t'), res, next);
		expect(next).toHaveBeenCalled();
		bancoEmpresa.multiEmpresa.mockReturnValue(true);
	});
});
