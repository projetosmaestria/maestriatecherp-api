jest.mock('../../services/implantacao/servidor', () => {
	const real = jest.requireActual('../../services/implantacao/servidor');
	return {
		...real,
		servidorDestino: jest.fn(() => ({ host: 'destino', port: 3306, user: 'u', password: 's' })),
		servidorOrigem: jest.fn(() => ({ host: 'origem', port: 3306, user: 'u', password: 's' })),
		prefixoModelo: jest.fn(() => 'modelo'),
		conferirDestino: jest.fn(async () => '5.6.51'),
		conferirModelo: jest.fn(async () => 2445),
		localizarProgramas: jest.fn(async () => ({ dump: 'mysqldump', cliente: 'mysql' })),
		conectar: jest.fn(),
	};
});
jest.mock('../../services/implantacao/clonar', () => ({
	criarBancos: jest.fn(async (_s, prefixo, criados) => { ['publico', 'principal'].forEach((b) => criados.push(`${prefixo}_${b}`)); }),
	clonarEstrutura: jest.fn(async () => {}),
	conferirResiduos: jest.fn(async () => {}),
	copiarCatalogos: jest.fn(async () => ['publico.estados', 'principal.parametros']),
	apagarCriados: jest.fn(async (_s, criados) => criados),
}));
jest.mock('../../services/implantacao/pacote', () => ({ escolherFonte: jest.fn(() => ({ tipo: 'banco', pacote: null })) }));
jest.mock('../../services/implantacao/scripts_api', () => ({ aplicarScripts: jest.fn(async () => ({ aplicados: 3, ja_aplicados: 100, falhas: [] })) }));
jest.mock('../../services/implantacao/seed/gravador', () => ({ criarGravador: jest.fn() }));
jest.mock('../../services/implantacao/seed/comercio', () => ({ etapas: [{ nome: 'Empresa', executar: jest.fn(async ({ ctx }) => { ctx.tokenApi = 'mt_token_de_teste'; }) }] }));

const servidores = require('../../services/implantacao/servidor');
const clonar = require('../../services/implantacao/clonar');
const pacoteModelo = require('../../services/implantacao/pacote');
const scriptsApi = require('../../services/implantacao/scripts_api');
const { criarGravador } = require('../../services/implantacao/seed/gravador');
const comercio = require('../../services/implantacao/seed/comercio');
const implantacao = require('../../services/implantacao');

/* Implantação de cliente novo: a sequência de etapas, o andamento e o rollback (services/implantacao/index.js). */

const corpo = () => ({
	prefixo: 'clientenovo', ip: '192.168.10.20',
	empresa: { cnpj: '30.507.085/0001-60', razao_social: 'Exemplo Ltda', regime_tributario: 'S', endereco: { cep: '87000-000', logradouro: 'Rua A', numero: '1', bairro: 'Centro', cidade: 'Maringá', uf: 'PR' } },
	supervisor: { nome: 'Maria', email: 'maria@exemplo.com.br', senha: 'Senha2026' },
});

const gravador = { fechar: jest.fn(async () => {}) };
const conexaoConferencia = () => ({
	query: jest.fn(async (sql) => {
		if (/GROUP BY table_schema/.test(sql)) return [servidores.BANCOS.map((b) => ({ s: `clientenovo_${b}`, n: 10 }))];
		if (/versao_script_sax/.test(sql)) return [[{ n: 2445 }]];
		if (/FROM `clientenovo_principal`.empresas/.test(sql)) return [[{ n: 1 }]];
		if (/cad_vend/.test(sql)) return [[{ n: 1 }]];
		if (/permissoes_funcoes/.test(sql)) return [[{ n: 2106 }]];
		return [[{ n: 0 }]];
	}),
	end: jest.fn(async () => {}),
});

describe('Implantação: serviço', () => {
	const env = { ...process.env };
	beforeEach(() => {
		jest.clearAllMocks();
		implantacao._teste.limpar();
		delete process.env.XKEYHOSTS_DB_PASSWORD;
		delete process.env.IMPLANTACAO_APLICAR_SCRIPTS;
		pacoteModelo.escolherFonte.mockReturnValue({ tipo: 'banco', pacote: null });
		criarGravador.mockResolvedValue(gravador);
		servidores.conectar.mockImplementation(async () => conexaoConferencia());
		jest.spyOn(console, 'error').mockImplementation(() => {});
	});
	afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });

	test('dados inválidos: 422 com a lista, sem tocar no servidor', async () => {
		const erro = await implantacao.iniciar({ prefixo: 'X' }).catch((e) => e);
		expect(erro.status).toBe(422);
		expect(erro.erros.length).toBeGreaterThan(3);
		expect(servidores.conferirDestino).not.toHaveBeenCalled();
	});

	test('prefixo que já existe no servidor: 409 antes de aceitar, nada criado', async () => {
		const e = new Error('Já existem bancos com o prefixo clientenovo');
		e.status = 409;
		servidores.conferirDestino.mockRejectedValueOnce(e);
		const erro = await implantacao.iniciar(corpo()).catch((x) => x);
		expect(erro.status).toBe(409);
		expect(clonar.criarBancos).not.toHaveBeenCalled();
	});

	test('caminho feliz: todas as etapas, em ordem, e o resultado sem a senha', async () => {
		const t = await implantacao.iniciar(corpo());
		expect(t.situacao).toBe('aguardando');
		expect(JSON.stringify(t)).not.toContain('Senha2026');
		await implantacao._teste.aguardar();
		const fim = implantacao.situacao(t.id);
		expect(fim.situacao).toBe('concluido');
		expect(fim.etapas.map((e) => e.situacao)).toEqual(['ok', 'ok', 'ok', 'ok', 'ignorado', 'ignorado', 'ok', 'ok']);
		expect(fim.resultado).toMatchObject({ prefixo: 'clientenovo', bancos: ['clientenovo_publico', 'clientenovo_principal'], empresa: { cnpj: '30507085000160', filial: 1 }, supervisor: { login: 'MARIA', troca_senha_no_primeiro_acesso: true } });
		expect(JSON.stringify(fim)).not.toContain('Senha2026');
		expect(fim.resultado.token_api).toBe('mt_token_de_teste');
		expect(clonar.criarBancos).toHaveBeenCalledTimes(1);
		expect(clonar.clonarEstrutura).toHaveBeenCalledWith(expect.objectContaining({ prefixoOrigem: 'modelo', prefixoDestino: 'clientenovo' }));
		expect(scriptsApi.aplicarScripts).not.toHaveBeenCalled();
		expect(comercio.etapas[0].executar).toHaveBeenCalledWith(expect.objectContaining({ dados: expect.objectContaining({ prefixo: 'clientenovo' }) }));
		expect(gravador.fechar).toHaveBeenCalled();
		expect(clonar.apagarCriados).not.toHaveBeenCalled();
		// Sem XKEYHOSTS_DB_PASSWORD a etapa das versões do cadastro central avisa em vez de falhar
		expect(fim.avisos.join(' ')).toMatch(/XKEYHOSTS_DB_PASSWORD/);
	});

	test('com o pacote da base modelo não consulta nem precisa da base modelo no servidor (MySQL novo, vazio)', async () => {
		const pacote = { prefixo: 'modelo', geradoEm: '2026-12-09T10:00:00.000Z', versoesAnotadas: 2445, catalogos: [], arquivoEstrutura: jest.fn(), arquivoCatalogos: jest.fn() };
		pacoteModelo.escolherFonte.mockReturnValue({ tipo: 'pacote', pacote });
		const t = await implantacao.iniciar(corpo());
		await implantacao._teste.aguardar();
		const fim = implantacao.situacao(t.id);
		expect(fim.situacao).toBe('concluido');
		expect(servidores.conferirModelo).not.toHaveBeenCalled();
		expect(servidores.servidorOrigem).not.toHaveBeenCalled();
		expect(clonar.clonarEstrutura).toHaveBeenCalledWith(expect.objectContaining({ origem: null, pacote, prefixoOrigem: 'modelo', prefixoDestino: 'clientenovo' }));
		expect(clonar.copiarCatalogos).toHaveBeenCalledWith(expect.objectContaining({ origem: null, pacote, prefixoDestino: 'clientenovo' }));
		expect(fim.etapas.find((e) => e.chave === 'conferir').detalhe).toMatch(/pacote da base modelo de 2026-12-09 com 2445 versões/);
	});

	test('sem pacote e sem base modelo no servidor: 503 antes de aceitar, nada criado', async () => {
		const e = new Error('A base modelo está incompleta em origem');
		e.status = 503;
		servidores.conferirModelo.mockRejectedValueOnce(e);
		const erro = await implantacao.iniciar(corpo()).catch((x) => x);
		expect(erro.status).toBe(503);
		expect(clonar.criarBancos).not.toHaveBeenCalled();
	});

	test('por padrão os scripts da API não rodam de novo (a modelo já os tem); IMPLANTACAO_APLICAR_SCRIPTS=S reaplica', async () => {
		const t = await implantacao.iniciar(corpo());
		await implantacao._teste.aguardar();
		expect(scriptsApi.aplicarScripts).not.toHaveBeenCalled();
		expect(implantacao.situacao(t.id).etapas.find((e) => e.chave === 'scripts').situacao).toBe('ignorado');

		process.env.IMPLANTACAO_APLICAR_SCRIPTS = 'S';
		const t2 = await implantacao.iniciar(corpo());
		await implantacao._teste.aguardar();
		expect(scriptsApi.aplicarScripts).toHaveBeenCalledTimes(1);
		expect(implantacao.situacao(t2.id).etapas.find((e) => e.chave === 'scripts').situacao).toBe('ok');
	});

	test('script da API que falha vira aviso, não derruba a implantação', async () => {
		process.env.IMPLANTACAO_APLICAR_SCRIPTS = 'S';
		scriptsApi.aplicarScripts.mockResolvedValueOnce({ aplicados: 1, ja_aplicados: 0, falhas: [{ script: 'script_x.sql', erro: "Table 'y' doesn't exist" }] });
		const t = await implantacao.iniciar(corpo());
		await implantacao._teste.aguardar();
		const fim = implantacao.situacao(t.id);
		expect(fim.situacao).toBe('concluido');
		expect(fim.etapas.find((e) => e.chave === 'scripts').situacao).toBe('aviso');
		expect(fim.avisos.join(' ')).toContain('script_x.sql');
	});

	test('falha na estrutura: erro, e só os bancos criados por esta implantação são apagados', async () => {
		clonar.clonarEstrutura.mockRejectedValueOnce(new Error('Falha ao gravar em clientenovo_principal: ERROR 1146'));
		const t = await implantacao.iniciar(corpo());
		await implantacao._teste.aguardar();
		const fim = implantacao.situacao(t.id);
		expect(fim.situacao).toBe('erro');
		expect(fim.erro).toMatch(/clientenovo_principal/);
		expect(fim.etapas.find((e) => e.chave === 'estrutura').situacao).toBe('erro');
		expect(clonar.apagarCriados).toHaveBeenCalledWith(expect.anything(), ['clientenovo_publico', 'clientenovo_principal']);
		expect(fim.avisos.join(' ')).toMatch(/desfeitos/);
		expect(clonar.copiarCatalogos).not.toHaveBeenCalled();
	});

	test('falha antes de criar bancos (base modelo incompleta): nada é apagado', async () => {
		const e = new Error('A base modelo está incompleta');
		e.status = 503;
		servidores.conferirModelo.mockResolvedValueOnce(2445).mockRejectedValueOnce(e);
		const t = await implantacao.iniciar(corpo());
		await implantacao._teste.aguardar();
		expect(implantacao.situacao(t.id).situacao).toBe('erro');
		expect(clonar.criarBancos).not.toHaveBeenCalled();
		expect(clonar.apagarCriados).not.toHaveBeenCalled();
	});

	test('falha no seed fecha a conexão do gravador e desfaz os bancos', async () => {
		comercio.etapas[0].executar.mockRejectedValueOnce(new Error('Unknown column'));
		const t = await implantacao.iniciar(corpo());
		await implantacao._teste.aguardar();
		expect(implantacao.situacao(t.id).situacao).toBe('erro');
		expect(gravador.fechar).toHaveBeenCalled();
		expect(clonar.apagarCriados).toHaveBeenCalled();
	});

	test('conferência final reprova base sem empresa', async () => {
		servidores.conectar.mockImplementation(async () => {
			const c = conexaoConferencia();
			const base = c.query;
			c.query = jest.fn(async (sql, p) => (/FROM `clientenovo_principal`.empresas/.test(sql) ? [[{ n: 0 }]] : base(sql, p)));
			return c;
		});
		const t = await implantacao.iniciar(corpo());
		await implantacao._teste.aguardar();
		const fim = implantacao.situacao(t.id);
		expect(fim.situacao).toBe('erro');
		expect(fim.erro).toMatch(/empresa/);
	});

	test('uma implantação por vez: a segunda recebe 409', async () => {
		const primeira = await implantacao.iniciar(corpo());
		const erro = await implantacao.iniciar({ ...corpo(), prefixo: 'outrocliente' }).catch((e) => e);
		expect(erro.status).toBe(409);
		expect(erro.message).toMatch(/em andamento/);
		await implantacao._teste.aguardar();
		expect(implantacao.situacao(primeira.id).situacao).toBe('concluido');
		// terminada a primeira, a próxima é aceita
		const terceira = await implantacao.iniciar({ ...corpo(), prefixo: 'outrocliente' });
		expect(terceira.prefixo).toBe('outrocliente');
		await implantacao._teste.aguardar();
	});

	test('tarefa desconhecida devolve null', () => {
		expect(implantacao.situacao('nao-existe')).toBeNull();
		expect(implantacao.situacao(undefined)).toBeNull();
	});
});
