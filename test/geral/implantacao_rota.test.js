const express = require('express');
const request = require('supertest');

jest.mock('../../services/implantacao', () => ({
	iniciar: jest.fn(),
	situacao: jest.fn(),
}));

const servico = require('../../services/implantacao');
const controlador = require('../../controllers/geral/implantacao');
const rotas = require('../../routes/geral/implantacao');

/* Implantação de cliente novo: a rota é chamada pelo portal, sem JWT, e só aceita o segredo de serviço. */

const SEGREDO = 'segredo-de-servico-com-bastante-entropia-123456';
const app = express();
app.use(express.json());
// Como em endpoints.js: as respostas de res.json perdem as credenciais (tokens, senhas)
app.set('json replacer', require('../../utils/credenciais').replacer);
app.use('/implantacao', rotas);

const tarefa = { id: 'abc', situacao: 'aguardando', prefixo: 'cliente1', cnpj: '30507085000160', etapas: [], avisos: [], resultado: null, erro: null };

describe('POST /implantacao', () => {
	const env = { ...process.env };
	beforeEach(() => {
		process.env.IMPLANTACAO_TOKEN = SEGREDO;
		servico.iniciar.mockReset();
		servico.situacao.mockReset();
		controlador._teste.limpar();
		jest.spyOn(console, 'log').mockImplementation(() => {});
		jest.spyOn(console, 'error').mockImplementation(() => {});
	});
	afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });

	test('sem IMPLANTACAO_TOKEN configurado a rota está desligada (503)', async () => {
		delete process.env.IMPLANTACAO_TOKEN;
		const r = await request(app).post('/implantacao').set('x-implantacao-token', SEGREDO).send({});
		expect(r.status).toBe(503);
		expect(servico.iniciar).not.toHaveBeenCalled();
	});

	test('sem o header ou com o segredo errado: 401 e nada é iniciado', async () => {
		expect((await request(app).post('/implantacao').send({})).status).toBe(401);
		expect((await request(app).post('/implantacao').set('x-implantacao-token', 'errado').send({})).status).toBe(401);
		expect((await request(app).get('/implantacao/abc').set('x-implantacao-token', 'errado')).status).toBe(401);
		expect(servico.iniciar).not.toHaveBeenCalled();
		expect(servico.situacao).not.toHaveBeenCalled();
	});

	test('10 tentativas erradas bloqueiam o IP (429), mesmo com o segredo certo depois', async () => {
		for (let i = 0; i < 10; i += 1) await request(app).post('/implantacao').set('x-implantacao-token', `errado${i}`).send({});
		const r = await request(app).post('/implantacao').set('x-implantacao-token', SEGREDO).send({});
		expect(r.status).toBe(429);
		expect(servico.iniciar).not.toHaveBeenCalled();
	});

	test('segredo certo: 202 com a tarefa, sem a senha, e a senha não vai para o log', async () => {
		servico.iniciar.mockResolvedValue(tarefa);
		const corpo = { prefixo: 'cliente1', supervisor: { senha: 'SenhaSecreta123' } };
		const r = await request(app).post('/implantacao').set('x-implantacao-token', SEGREDO).send(corpo);
		expect(r.status).toBe(202);
		expect(r.body.id).toBe('abc');
		expect(JSON.stringify(r.body)).not.toContain('SenhaSecreta123');
		expect(servico.iniciar).toHaveBeenCalledWith(expect.objectContaining({ prefixo: 'cliente1' }));
		const logs = console.log.mock.calls.concat(console.error.mock.calls).flat().join(' ');
		expect(logs).not.toContain('SenhaSecreta123');
		expect(logs).toContain('cliente1');
	});

	test.each([[422, 'Dados inválidos', ['prefixo: inválido']], [409, 'Já existem bancos', undefined], [403, 'IP não liberado', undefined], [503, 'Base modelo ausente', undefined]])(
		'erro %s do serviço vira a mesma resposta, com a lista de erros quando há',
		async (status, message, erros) => {
			const e = new Error(message);
			e.status = status;
			if (erros) e.erros = erros;
			servico.iniciar.mockRejectedValue(e);
			const r = await request(app).post('/implantacao').set('x-implantacao-token', SEGREDO).send({});
			expect(r.status).toBe(status);
			expect(r.body.message).toBe(message);
			expect(r.body.erros).toEqual(erros);
		},
	);

	test('erro inesperado: 500 sem vazar a mensagem interna', async () => {
		servico.iniciar.mockRejectedValue(new Error('ECONNREFUSED 10.0.0.9 senha=xyz'));
		const r = await request(app).post('/implantacao').set('x-implantacao-token', SEGREDO).send({});
		expect(r.status).toBe(500);
		expect(JSON.stringify(r.body)).not.toContain('ECONNREFUSED');
	});
});

describe('GET /implantacao/:id', () => {
	beforeEach(() => { process.env.IMPLANTACAO_TOKEN = SEGREDO; servico.situacao.mockReset(); controlador._teste.limpar(); });

	test('devolve o andamento e 404 quando não existe', async () => {
		servico.situacao.mockReturnValueOnce({ ...tarefa, situacao: 'executando' }).mockReturnValueOnce(null);
		const ok = await request(app).get('/implantacao/abc').set('x-implantacao-token', SEGREDO);
		expect(ok.status).toBe(200);
		expect(ok.body.situacao).toBe('executando');
		expect((await request(app).get('/implantacao/zzz').set('x-implantacao-token', SEGREDO)).status).toBe(404);
	});

	test('a tarefa concluída entrega o token_api ao portal (o filtro de credenciais não o apaga) e só com o segredo', async () => {
		const token = `mt_${'a1'.repeat(24)}`;
		servico.situacao.mockReturnValue({ ...tarefa, situacao: 'concluido', resultado: { prefixo: 'cliente1', token_api: token, supervisor: { login: 'ANA' } } });
		const ok = await request(app).get('/implantacao/abc').set('x-implantacao-token', SEGREDO);
		expect(ok.status).toBe(200);
		expect(ok.body.resultado.token_api).toBe(token);
		expect(ok.body.resultado.supervisor.login).toBe('ANA');
		const sem = await request(app).get('/implantacao/abc');
		expect(sem.status).toBe(401);
		expect(JSON.stringify(sem.body)).not.toContain(token);
	});
});
