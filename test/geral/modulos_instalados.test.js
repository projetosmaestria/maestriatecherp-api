/*
 * Ganchos dos módulos contratados à parte (instalados ao lado da API): carregador (utils/modulos_instalados.js), licença
 * pelo cadastro da Xkey ou pela variável <MODULO>_ATIVO (utils/modulos_cliente.js), módulos na consulta do CNPJ
 * (services/geral/empresa_cnpj.js), rotas com licença conferida e contribuições ao cadastro de produtos
 * (utils/extensoes_produto.js), com o módulo fictício de test/geral/modulos_exemplo. Sem banco e sem chamar a Xkey.
 * Rodar: npx jest test/geral/modulos_instalados
 */
const path = require('path');

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../middlewares/verificarjwt', () => jest.fn());
jest.mock('../../middlewares/verificar_token_api', () => jest.fn());
jest.mock('../../services/geral/empresa_cnpj', () => {
	const real = jest.requireActual('../../services/geral/empresa_cnpj');
	return { ...real, localizar: jest.fn() };
});

const contexto = require('../../utils/contexto_requisicao');
const instalados = require('../../utils/modulos_instalados');
const licenca = require('../../utils/modulos_cliente');
const empresas = require('../../services/geral/empresa_cnpj');
const extensoes = require('../../utils/extensoes_produto');
const helper = require('../../utils/helper.util');
const roteiro = require('../../services/ppcp/roteiro');

const PASTA = path.join(__dirname, 'modulos_exemplo');
const EMPRESA = { cnpj: '11222333000181', prefixo: 'teste', ip: '10.0.0.1' };
const naEmpresa = (rotina) => new Promise((ok, falha) => contexto.executar({ empresa: EMPRESA }, () => rotina().then(ok, falha)));

let erroLog;
beforeEach(() => {
	erroLog = jest.spyOn(console, 'error').mockImplementation(() => {});
	jest.spyOn(console, 'log').mockImplementation(() => {});
	process.env.MODULOS_DIR = PASTA;
	delete process.env.EXEMPLO_ATIVO;
	delete process.env.EMPRESA_TESTE_EXEMPLO_ATIVO;
	instalados.recarregar();
	empresas.localizar.mockReset();
	empresas.localizar.mockResolvedValue({ ...EMPRESA, modulos: [] });
	helper.verificarPermissao.mockReset();
	helper.verificarPermissao.mockResolvedValue(true);
	roteiro.temColuna.mockReset();
	roteiro.temColuna.mockResolvedValue(true);
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
	delete process.env.MODULOS_DIR;
	instalados.recarregar();
});

describe('carregador', () => {
	test('sem MODULOS_DIR nos testes não há módulos (a API funciona igual)', () => {
		delete process.env.MODULOS_DIR;
		expect(instalados.recarregar()).toEqual([]);
	});

	test('pasta inexistente: nenhum módulo, sem erro', () => {
		process.env.MODULOS_DIR = path.join(PASTA, 'nao_existe');
		expect(instalados.recarregar()).toEqual([]);
	});

	test('lê os módulos da pasta; nome inválido e pasta sem api/modulo.js ficam de fora', () => {
		const lista = instalados.listar();
		expect(lista.map((m) => m.nome)).toEqual(['exemplo']);
		expect(lista[0]).toMatchObject({ rotulo: 'Exemplo', pasta: path.join(PASTA, 'exemplo') });
		expect(erroLog).toHaveBeenCalledWith(expect.stringContaining('Quebrado ignorado'), expect.stringContaining('nome inválido'));
		expect(instalados.porNome('EXEMPLO').nome).toBe('exemplo');
		expect(instalados.porNome('outro')).toBeNull();
		expect(process.env.SAXWEB_API_DIR).toBe(path.resolve(__dirname, '../..'));
	});

	test('rotas: com JWT e licença; as sem JWT com o token da aplicação e licença', () => {
		const usos = [];
		instalados.montarRotas({ use: (...args) => usos.push(args) });
		expect(usos.map((u) => [u[0], u.length, u[u.length - 1].nome])).toEqual([['/exemplo', 4, 'exemplo'], ['/impressao/exemplo', 4, 'impressao']]);
		expect(usos[0][1]).toBe(require('../../middlewares/verificarjwt'));
		expect(usos[1][1]).toBe(require('../../middlewares/verificar_token_api'));
	});

	test('sem módulos, nenhuma rota é montada', () => {
		delete process.env.MODULOS_DIR;
		instalados.recarregar();
		const app = { use: jest.fn() };
		instalados.montarRotas(app);
		expect(app.use).not.toHaveBeenCalled();
	});
});

describe('licença', () => {
	test('a variável <MODULO>_ATIVO (S/N) vale antes do cadastro da Xkey', async () => {
		process.env.EXEMPLO_ATIVO = 'S';
		expect(await licenca.licenciado('exemplo')).toBe(true);
		process.env.EXEMPLO_ATIVO = 'N';
		empresas.localizar.mockResolvedValue({ ...EMPRESA, modulos: ['exemplo'] });
		expect(await naEmpresa(() => licenca.licenciado('Exemplo'))).toBe(false);
		expect(empresas.localizar).not.toHaveBeenCalled();
	});

	test('a variável da empresa (EMPRESA_<PREFIXO>_<MODULO>_ATIVO) vale para ela', async () => {
		process.env.EMPRESA_TESTE_EXEMPLO_ATIVO = 'S';
		process.env.EXEMPLO_ATIVO = 'N';
		expect(await naEmpresa(() => licenca.licenciado('exemplo'))).toBe(true);
	});

	test('sem a variável: os módulos da empresa no cadastro da Xkey', async () => {
		empresas.localizar.mockResolvedValue({ ...EMPRESA, modulos: ['exemplo'] });
		expect(await naEmpresa(() => licenca.licenciado('exemplo'))).toBe(true);
		expect(empresas.localizar).toHaveBeenCalledWith(EMPRESA.cnpj);
		empresas.localizar.mockResolvedValue({ ...EMPRESA, modulos: null });
		expect(await naEmpresa(() => licenca.licenciado('exemplo'))).toBe(false);
	});

	test('sem empresa (fora de requisição) ou com a consulta falhando: desligado', async () => {
		expect(await licenca.licenciado('exemplo')).toBe(false);
		empresas.localizar.mockRejectedValue(new Error('Xkey fora do ar'));
		expect(await naEmpresa(() => licenca.licenciado('exemplo'))).toBe(false);
	});

	test('exigir: 403 com a mensagem de licença, ou segue', async () => {
		const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
		const next = jest.fn();
		await licenca.exigir('exemplo', 'Exemplo')({}, res, next);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(res.json.mock.calls[0][0]).toMatchObject({ licenca: false, message: expect.stringContaining('módulo Exemplo não está disponível') });
		process.env.EXEMPLO_ATIVO = 'S';
		await licenca.exigir('exemplo')({}, res, next);
		expect(next).toHaveBeenCalledTimes(1);
	});

	test('licenciados(): só os instalados com licença', async () => {
		expect(await instalados.licenciados()).toEqual([]);
		process.env.EXEMPLO_ATIVO = 'S';
		expect(await instalados.licenciados()).toEqual(['exemplo']);
	});
});

describe('consulta do CNPJ na Xkey: módulos liberados', () => {
	const { lerResposta } = empresas;
	test('lista de nomes ou de objetos com status (L/S liberado; B e C não)', () => {
		expect(lerResposta({ prefixo_banco: 'cli', ip: '1.2.3.4', modulos: ['Exemplo', 'Gestão Fácil'] }).modulos).toEqual(['exemplo', 'gestao_facil']);
		expect(lerResposta({ prefixo_banco: 'cli', ip: '1.2.3.4', modulos: [{ nome: 'Exemplo', status: 'L' }, { nome: 'Outro', status: 'B' }, { nome: 'Terceiro', status: 'C' }, { chave: 'quarto' }] }).modulos)
			.toEqual(['exemplo', 'quarto']);
	});
	test('sem a informação: null (só a variável vale)', () => {
		expect(lerResposta({ prefixo_banco: 'cli', ip: '1.2.3.4' }).modulos).toBeNull();
	});
});

describe('cadastro de produtos', () => {
	const modulo = () => instalados.porNome('exemplo');

	// Os campos do núcleo (nucleo: true, sem licença) ficam de fora: aqui só os módulos licenciados.
	const deModulo = (lista) => lista.filter((m) => !m.nucleo);

	test('sem licença, nada do módulo entra no cadastro', async () => {
		expect(deModulo(await naEmpresa(() => extensoes.ativos()))).toEqual([]);
		expect(await naEmpresa(() => extensoes.camposFiltro())).not.toHaveProperty('exemplo_cor');
	});

	test('com licença e a coluna na base: campos, filtros, colunas e estrutura', async () => {
		process.env.EXEMPLO_ATIVO = 'S';
		const ativos = deModulo(await naEmpresa(() => extensoes.ativos()));
		expect(ativos.map((m) => m.nome)).toEqual(['exemplo']);
		expect(roteiro.temColuna).toHaveBeenCalledWith('`teste_publico`.cad_prod', 'EXEMPLO_COR');
		expect(Object.keys(extensoes.campos(ativos))).toEqual(['exemplo_cor', 'exemplo_vitrine']);
		expect(await naEmpresa(() => extensoes.camposFiltro())).toHaveProperty('exemplo_cor.grupo', 'Exemplo');
		expect(await naEmpresa(() => extensoes.colunasGrid())).toHaveProperty('exemplo_vitrine.permissao', '9999.01');
		const estrutura = await naEmpresa(() => extensoes.estruturaAtiva(ativos));
		expect(extensoes.colunasEstrutura(estrutura)).toEqual({ exemplo_opcao: 'EXEMPLO_OPCAO' });
	});

	test('com licença mas sem a coluna (script não aplicado): desligado', async () => {
		process.env.EXEMPLO_ATIVO = 'S';
		roteiro.temColuna.mockResolvedValue(false);
		expect(await naEmpresa(() => extensoes.ativos())).toEqual([]);
	});

	test('padrões, validação, rótulos e log', () => {
		const produto = extensoes.aplicarPadroes({ exemplo_cor: null }, modulo().produto.campos);
		expect(produto).toEqual({ exemplo_cor: 'azul', exemplo_vitrine: 'N' });
		const problemas = [];
		extensoes.conferir([modulo()], { exemplo_cor: 'roxo' }, problemas);
		expect(problemas).toEqual(['Cor (Exemplo): escolha azul ou verde']);
		expect(extensoes.rotulos()).toMatchObject({ exemplo_cor: 'Cor (Exemplo)' });
		expect(extensoes.paraLog({ exemplo_cor: 'verde', exemplo_vitrine: 'S' }, {})).toEqual({ exemplo_cor: 'verde', exemplo_vitrine: 'Sim' });
		expect(extensoes.paraLog({}, {})).toEqual({});
	});

	test('permissão própria só quando um campo do módulo muda (ou a estrutura dele)', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const req = { userId: 7 };
		const antes = { exemplo_cor: 'azul', exemplo_vitrine: 'N' };
		expect(await extensoes.semPermissao(req, [modulo()], { exemplo_cor: 'azul', exemplo_vitrine: 'N' }, antes)).toBeNull();
		expect(await extensoes.semPermissao(req, [modulo()], { exemplo_cor: 'azul' }, null)).toBeNull();
		expect(await extensoes.semPermissao(req, [modulo()], { exemplo_cor: 'verde' }, antes)).toBe('Sem a permissão 9999.02 do módulo Exemplo.');
		expect(await extensoes.semPermissao(req, [modulo()], {}, antes, new Set(['exemplo']))).toMatch(/9999\.02/);
		expect(helper.verificarPermissao).toHaveBeenCalledWith('9999.02', 7);
		helper.verificarPermissao.mockResolvedValue(true);
		expect(await extensoes.semPermissao(req, [modulo()], { exemplo_cor: 'verde' }, antes)).toBeNull();
	});

	test('texto da linha da estrutura no log', () => {
		expect(extensoes.textoLogLinha({ exemplo_opcao: 'A' })).toBe(' [opção A]');
		expect(extensoes.textoLogLinha({})).toBe('');
	});
});
