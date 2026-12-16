const express = require('express');
const request = require('supertest');

/* Token da API do SAX Web gerado pelo portal de chamados (POST /implantacao/token): substitui o "Parâmetros da API" do desktop. */

jest.mock('../../services/implantacao/servidor', () => {
	const real = jest.requireActual('../../services/implantacao/servidor');
	return { ...real, servidorDestino: jest.fn(), conectar: jest.fn() };
});
jest.mock('../../services/implantacao', () => ({ iniciar: jest.fn(), situacao: jest.fn() }));

const servidores = require('../../services/implantacao/servidor');
const tokenApi = require('../../services/implantacao/token_api');
const controlador = require('../../controllers/geral/implantacao');
const rotas = require('../../routes/geral/implantacao');

const SEGREDO = 'segredo-de-servico-com-bastante-entropia-123456';
const COLUNAS = ['ID', 'TOKEN', 'DESCRICAO', 'ATIVO', 'PERMITIR_TODAS_EMPRESAS', 'PERMITIR_TODAS_MARCAS', 'PERMITIR_TODOS_FORNECEDORES', 'PERMITIR_TODOS_SETORES', 'CATEGORIA_GET', 'PEDIDO_POST', 'PEDIDO_DELETE'];

function conexaoFalsa({ existe = true } = {}) {
	const consultas = [];
	const conexao = {
		consultas,
		end: jest.fn(async () => {}),
		query: jest.fn(async (sql, params) => {
			consultas.push({ sql, params });
			if (sql.includes('information_schema.tables')) return [existe ? [{ 1: 1 }] : []];
			if (sql.startsWith('SHOW COLUMNS')) return [COLUNAS.map((Field) => ({ Field }))];
			return [{ insertId: 7 }];
		}),
	};
	return conexao;
}

const app = express();
app.use(express.json());
app.set('json replacer', require('../../utils/credenciais').replacer);
app.use('/implantacao', rotas);

describe('token da API pelo portal', () => {
	const env = { ...process.env };
	beforeEach(() => {
		process.env.IMPLANTACAO_TOKEN = SEGREDO;
		servidores.servidorDestino.mockReset().mockReturnValue({ host: '10.0.0.5' });
		servidores.conectar.mockReset();
		controlador._teste.limpar();
		jest.spyOn(console, 'log').mockImplementation(() => {});
		jest.spyOn(console, 'error').mockImplementation(() => {});
	});
	afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });

	test('grava em <prefixo>_principal.parametro_api_sax um token ativo e com tudo liberado, só com as colunas da base', async () => {
		const conexao = conexaoFalsa();
		servidores.conectar.mockResolvedValue(conexao);
		const r = await tokenApi.gerar({ prefixo: 'bsl', ip: '10.0.0.5' });
		expect(r.token).toMatch(/^mt_[0-9a-f]{48}$/);
		const insert = conexao.consultas.find((c) => c.sql.startsWith('INSERT'));
		expect(insert.sql).toContain('`bsl_principal`.`parametro_api_sax`');
		expect(insert.params[0]).toEqual({
			TOKEN: r.token, DESCRICAO: 'API_SAXWEB', ATIVO: 'S', PERMITIR_TODAS_EMPRESAS: 'S', PERMITIR_TODAS_MARCAS: 'S',
			PERMITIR_TODOS_FORNECEDORES: 'S', PERMITIR_TODOS_SETORES: 'S', CATEGORIA_GET: 'S', PEDIDO_POST: 'S', PEDIDO_DELETE: 'S',
		});
		expect(conexao.end).toHaveBeenCalled();
	});

	test('banco do prefixo inexistente no servidor: 404 e nada é gravado', async () => {
		const conexao = conexaoFalsa({ existe: false });
		servidores.conectar.mockResolvedValue(conexao);
		await expect(tokenApi.gerar({ prefixo: 'naoexiste', ip: '10.0.0.5' })).rejects.toMatchObject({ status: 404, codigo: 'prefixo_nao_encontrado', message: expect.stringContaining('Confira o IP do banco') });
		expect(conexao.consultas.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
		expect(conexao.end).toHaveBeenCalled();
	});

	test('prefixo e IP inválidos: 422 sem conectar', async () => {
		await expect(tokenApi.gerar({ prefixo: 'x;drop', ip: '999.1.1.1' })).rejects.toMatchObject({ status: 422 });
		await expect(tokenApi.gerar({ prefixo: 'mysql', ip: '10.0.0.5' })).rejects.toMatchObject({ status: 422 });
		expect(servidores.conectar).not.toHaveBeenCalled();
	});

	test('rota: sem o segredo, 401 e nada é gravado', async () => {
		const r = await request(app).post('/implantacao/token').send({ prefixo: 'bsl', ip: '10.0.0.5' });
		expect(r.status).toBe(401);
		expect(servidores.conectar).not.toHaveBeenCalled();
	});

	test('rota: com o segredo, 201 com o token (que o portal grava na habilitação)', async () => {
		servidores.conectar.mockResolvedValue(conexaoFalsa());
		const r = await request(app).post('/implantacao/token').set('x-implantacao-token', SEGREDO).send({ prefixo: 'bsl', ip: '10.0.0.5' });
		expect(r.status).toBe(201);
		expect(r.body).toMatchObject({ prefixo: 'bsl', ip: '10.0.0.5' });
		expect(r.body.token).toMatch(/^mt_[0-9a-f]{48}$/);
		expect(JSON.stringify(console.log.mock.calls)).not.toContain(r.body.token);
	});

	test('rota: IP fora de IMPLANTACAO_SERVIDORES responde 403', async () => {
		servidores.servidorDestino.mockImplementation(() => { throw new servidores.ErroImplantacao('O servidor 10.0.0.9 não está liberado para implantação (IMPLANTACAO_SERVIDORES).', 403); });
		const r = await request(app).post('/implantacao/token').set('x-implantacao-token', SEGREDO).send({ prefixo: 'bsl', ip: '10.0.0.9' });
		expect(r.status).toBe(403);
		expect(servidores.conectar).not.toHaveBeenCalled();
	});
});
