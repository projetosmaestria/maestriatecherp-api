/*
 * Ganchos dos módulos contratados à parte: rotinas agendadas (utils/modulos_rotinas.js) e pendências de integração
 * (utils/modulos_pendencias.js + controllers/geral/pendencias_integracao.js), com o módulo fictício de
 * test/geral/modulos_exemplo. Sem banco, sem rede e sem agendar nada de verdade.
 * Rodar: npx jest test/geral/modulos_rotinas_pendencias
 */
const path = require('path');

const mockExecutadas = [];
let mockResposta = () => [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, o = {}) => { mockExecutadas.push({ sql, repl: o.replacements || {} }); return mockResposta(sql, o.replacements || {}); }),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, banco: (n) => `teste_${n}`, prefixo: () => 'teste',
	porEmpresa: (f) => { const o = f(); return () => o; }, paraCadaEmpresa: jest.fn(async (rotina) => [await rotina(null)]),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, col) => ` AND ${col} IN (1)`) }));
jest.mock('../../services/financeiro/projuris/fila', () => ({ processar: jest.fn(async () => ({ enviadas: 1, erros: 0 })) }));
jest.mock('node-cron', () => ({ schedule: jest.fn(() => ({ stop: jest.fn() })) }));

const cron = require('node-cron');
const helper = require('../../utils/helper.util');
const instalados = require('../../utils/modulos_instalados');
const rotinas = require('../../utils/modulos_rotinas');
const pendencias = require('../../utils/modulos_pendencias');
const controller = require('../../controllers/geral/pendencias_integracao');

const PASTA = path.join(__dirname, 'modulos_exemplo');
const exemplo = () => instalados.porNome('exemplo');

function pedir(fn, req) {
	return new Promise((ok) => {
		const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
		Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
	});
}

beforeEach(() => {
	jest.spyOn(console, 'error').mockImplementation(() => {});
	jest.spyOn(console, 'log').mockImplementation(() => {});
	process.env.MODULOS_DIR = PASTA;
	process.env.EXEMPLO_ATIVO = 'S';
	delete process.env.EXEMPLO_AGENDADO;
	delete process.env.EXEMPLO_DIARIA;
	delete process.env.SAX_SEM_CRON;
	instalados.recarregar();
	exemplo()._execucoes.length = 0;
	exemplo()._excluidas.length = 0;
	rotinas.pararRotinas();
	cron.schedule.mockClear();
	mockExecutadas.length = 0;
	mockResposta = () => [];
	helper.verificarPermissao.mockReset();
	helper.verificarPermissao.mockResolvedValue(true);
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
	delete process.env.MODULOS_DIR;
	delete process.env.EXEMPLO_ATIVO;
	instalados.recarregar();
});

describe('rotinas agendadas dos módulos', () => {
	test('declaradas: só as que têm nome, quando e executar', () => {
		expect(rotinas.declaradas().map((d) => d.rotina.nome)).toEqual(['fila', 'diaria']);
		expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Rotina inválida em exemplo'));
	});

	test('trava por servidor: <NOME>_AGENDADO ou a da rotina; sem-cron desliga tudo', () => {
		const [fila, diaria] = rotinas.declaradas();
		expect(rotinas.travaDe(fila.modulo, fila.rotina)).toBe('EXEMPLO_AGENDADO');
		expect(rotinas.travaDe(diaria.modulo, diaria.rotina)).toBe('EXEMPLO_DIARIA');
		expect(rotinas.ligada(fila.modulo, fila.rotina)).toBe(false);
		process.env.EXEMPLO_AGENDADO = 'S';
		expect(rotinas.ligada(fila.modulo, fila.rotina)).toBe(true);
		expect(rotinas.ligada(diaria.modulo, diaria.rotina)).toBe(false);
		process.env.SAX_SEM_CRON = '1';
		expect(rotinas.ligada(fila.modulo, fila.rotina)).toBe(false);
	});

	test('iniciarRotinas agenda só as ligadas, com o fuso de Brasília', () => {
		expect(rotinas.iniciarRotinas()).toHaveLength(0);
		expect(cron.schedule).not.toHaveBeenCalled();
		rotinas.pararRotinas();
		process.env.EXEMPLO_AGENDADO = 'S';
		expect(rotinas.iniciarRotinas()).toHaveLength(1);
		expect(cron.schedule).toHaveBeenCalledWith('*/30 * * * * *', expect.any(Function), { scheduled: true, timezone: 'America/Sao_Paulo' });
	});

	test('executar: em cada empresa com licença; sem licença não roda', async () => {
		const { modulo, rotina } = rotinas.declaradas()[0];
		expect(await rotinas.executar(modulo, rotina)).toEqual({ empresas: 1 });
		expect(modulo._execucoes).toEqual(['fila']);
		process.env.EXEMPLO_ATIVO = 'N';
		expect(await rotinas.executar(modulo, rotina)).toEqual({ empresas: 0 });
		expect(modulo._execucoes).toEqual(['fila']);
	});

	test('uma execução por vez: a seguinte é pulada; erro vai para o log', async () => {
		const { modulo } = rotinas.declaradas()[0];
		let liberar;
		const lenta = { nome: 'lenta', quando: '* * * * *', executar: () => new Promise((ok) => { liberar = ok; }) };
		const primeira = rotinas.executar(modulo, lenta);
		await new Promise((ok) => setImmediate(ok));
		expect(await rotinas.executar(modulo, lenta)).toEqual({ pulada: true });
		liberar();
		await primeira;
		const comErro = { nome: 'erro', quando: '* * * * *', executar: async () => { throw new Error('falhou'); } };
		expect(await rotinas.executar(modulo, comErro)).toEqual({ empresas: 1 });
		expect(console.error).toHaveBeenCalledWith('[Módulos] exemplo:erro:', 'falhou');
	});
});

describe('pendências de integração dos módulos', () => {
	test('definições por código da API e permissões de consulta', () => {
		// DATAFRETE é embutida na API (services/logistica/datafrete/fila.js); EXEMPLO vem do módulo instalado
		expect(Object.keys(pendencias.definicoes())).toEqual(['DATAFRETE', 'EXEMPLO']);
		expect(pendencias.porApi('exemplo').nome).toBe('Exemplo');
		expect(pendencias.codigos('consultar')).toEqual(['433.47', '433.48', '9999.01']);
		expect(controller._interno.nomeApi('EXEMPLO')).toBe('Exemplo');
		expect(controller._interno.nomeObjeto('EXEMPLO', 'PEDIDO_VENDA')).toBe('Pedido do Exemplo');
		expect(controller._interno.nomeObjeto('PROJURIS', 'CONTA_RECEBER')).toBe('Título a receber');
	});

	test('registrar: idempotente pela chave única da tabela; apagar pela mesma chave', async () => {
		await pendencias.registrar({ api: 'exemplo', objeto: 'PEDIDO_VENDA', idObjeto: 15, empresa: 1, valor: 'P15', resultado: 'Item sem vínculo', conteudo: { pedido: 'abc' } });
		const ins = mockExecutadas[0];
		expect(ins.sql).toMatch(/INSERT INTO teste_principal\.pendencias_integracao/);
		expect(ins.sql).toMatch(/ON DUPLICATE KEY UPDATE/);
		expect(ins.repl).toMatchObject({ api: 'EXEMPLO', objeto: 'PEDIDO_VENDA', idObjeto: 15, empresa: 1, valor: 'P15', resultado: 'Item sem vínculo' });
		expect(JSON.parse(ins.repl.json)).toEqual({ origem: 'SAXWEB', pedido: 'abc' });
		await pendencias.apagar({ api: 'EXEMPLO', objeto: 'PEDIDO_VENDA', idObjeto: 15, empresa: 1, valor: 'P15' });
		expect(mockExecutadas[1].sql).toMatch(/DELETE FROM teste_principal\.pendencias_integracao WHERE API = :api/);
		await expect(pendencias.registrar({ api: 'OUTRA', objeto: 'PRODUTO', idObjeto: 1 })).rejects.toThrow('não declarada');
	});

	test('consultar a tela vale com a permissão de consulta do módulo', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '9999.01');
		mockResposta = (sql) => (/COUNT\(\*\)/.test(sql) ? [{ total: 1 }] : [{ id: 3, api: 'EXEMPLO', objeto: 'PEDIDO_VENDA', id_objeto: 15, empresa: 1, resultado: 'Item sem vínculo', conteudo: '{"origem":"SAXWEB"}' }]);
		const r = await pedir(controller.listar, {});
		expect(r.status).toBe(200);
		expect(r.corpo.data[0]).toMatchObject({ api_nome: 'Exemplo', objeto_nome: 'Pedido do Exemplo', origem: 'SAX Web', reprocessa_na_web: true, situacao: 'erro' });
	});

	const linhaExemplo = { id: 3, api: 'EXEMPLO', objeto: 'PEDIDO_VENDA', id_objeto: 15, empresa: 1, resultado: 'x' };

	test('reenviar: rotina do módulo com a permissão dele (403 com o caminho sem ela)', async () => {
		mockResposta = () => [linhaExemplo];
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '433.108');
		let r = await pedir(controller.reprocessar, { body: { ids: [3] } });
		expect(r.status).toBe(403);
		expect(r.corpo.message).toContain('Aba Exemplo &gt; 9999 - Exemplo &gt; Marcar 9999.02');
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '9999.02');
		r = await pedir(controller.reprocessar, { body: { ids: [3] } });
		expect(r.status).toBe(200);
		expect(r.corpo).toMatchObject({ enviadas: 1, erros: 0 });
	});

	test('seleção misturando integrações: recusa (nada é feito)', async () => {
		mockResposta = () => [linhaExemplo, { ...linhaExemplo, id: 4, api: 'PROJURIS', objeto: 'CONTA_RECEBER' }];
		expect((await pedir(controller.reprocessar, { body: { ids: [3, 4] } })).status).toBe(422);
		const r = await pedir(controller.excluir, { body: { ids: [3, 4] } });
		expect(r.status).toBe(409);
		expect(exemplo()._excluidas).toEqual([]);
	});

	test('excluir: permissão do módulo, aviso ao módulo e exclusão', async () => {
		mockResposta = (sql) => (/^SELECT/.test(sql.trim()) ? [linhaExemplo] : []);
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '433.112');
		expect((await pedir(controller.excluir, { body: { ids: [3] } })).status).toBe(403);
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '9999.03');
		const r = await pedir(controller.excluir, { body: { ids: [3] } });
		expect(r.status).toBe(200);
		expect(r.corpo.message).toBe('1 pendência(s) do Exemplo excluída(s).');
		expect(exemplo()._excluidas).toEqual([3]);
		expect(mockExecutadas.some((e) => /DELETE FROM teste_principal\.pendencias_integracao WHERE ID IN/.test(e.sql))).toBe(true);
	});

	test('sem módulo nas linhas: as regras do ProJuris continuam', async () => {
		mockResposta = () => [{ ...linhaExemplo, api: 'MERCOS', objeto: 'CLIENTE' }];
		const r = await pedir(controller.excluir, { body: { ids: [3] } });
		expect(r.status).toBe(409);
		expect(r.corpo.message).toContain('só são excluídas as do ProJuris');
	});
});
