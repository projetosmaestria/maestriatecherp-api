/*
 * Contratação da Apuração assistida da CBS por raiz (services/fiscal/credito_ibscbs/licenca.js, docs/fiscal/fase3_cbs.md):
 * variável S/N, módulo apuracao_cbs na Xkey pelo CNPJ do login e por filial da raiz, CNPJ desconhecido, banco único,
 * Xkey fora do ar, o 403 em cada chamada que sai para a Receita, as rotinas pulando a raiz sem contrato e a rota
 * GET /painel_cbs/licenca.
 * Rodar: npx jest test/fiscal/licenca_cbs
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', chave: () => 'teste', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(async () => []), executar: jest.fn(async () => 1), inserir: jest.fn(async () => 1), emTransacao: jest.fn((t, f) => f('T')), escape: (v) => `'${v}'` }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../services/geral/empresa_cnpj', () => ({ localizar: jest.fn(), normalizarCnpj: (v) => String(v || '').replace(/\D/g, '') }));
jest.mock('../../services/fiscal/credito_ibscbs/configuracao', () => ({
	ler: jest.fn(async (req, base) => ({ base, nome: 'Demo', filiais: [{ filial: 1 }], linha: { CLIENT_ID: 'x', CLIENT_SECRET: 'y', AGENDADO: 'S' } })),
	listar: jest.fn(async () => [{ base: '11222333', nome: 'Demo', filiais: [{ filial: 1 }], linha: {} }]),
	paraTela: jest.fn(() => ({ ambiente: 'PRODUCAO_RESTRITA', possui_credencial: true, agendado: true })),
	credencial: jest.fn(() => ({ id: 'demo-1', segredo: 'SEGREDO', ambiente: 'PRODUCAO_RESTRITA', chave: 'k', base: '11222333' })),
	travar: jest.fn(async () => true), soltar: jest.fn(async () => {}), iso: (v) => v || null,
}));
jest.mock('../../services/fiscal/credito_ibscbs/estrutura', () => ({
	...jest.requireActual('../../services/fiscal/credito_ibscbs/estrutura'), exigir: jest.fn(async () => ({ tabelas: true })), estrutura: jest.fn(async () => ({ tabelas: true })),
}));
jest.mock('../../services/fiscal/debito_cbs/estrutura', () => ({
	...jest.requireActual('../../services/fiscal/debito_cbs/estrutura'), exigir: jest.fn(async () => ({ tabelas: true })), estrutura: jest.fn(async () => ({ tabelas: true })),
}));
jest.mock('../../services/fiscal/pagamento_cbs/estrutura', () => ({
	...jest.requireActual('../../services/fiscal/pagamento_cbs/estrutura'), exigir: jest.fn(async () => true), existe: jest.fn(async () => true),
}));
jest.mock('../../services/fiscal/darf_cbs/estrutura', () => ({
	...jest.requireActual('../../services/fiscal/darf_cbs/estrutura'), exigir: jest.fn(async () => ({ tabelas: true })),
}));
jest.mock('../../services/fiscal/credencial_cbs/estrutura', () => ({
	...jest.requireActual('../../services/fiscal/credencial_cbs/estrutura'), exigir: jest.fn(async () => true), existe: jest.fn(async () => true), temModo: jest.fn(async () => true),
}));
jest.mock('../../services/fiscal/darf_cbs/consulta', () => ({
	previaContribuinte: jest.fn(async () => ({ base: '11222333', todas_filiais: true, filiais_faltando: [], possui_credencial: true, saldo: 100, pendencias: 0, ambiente: 'PRODUCAO_RESTRITA', problemas_titulo: [], filial: 1, periodo: '2026-11' })),
	exigirTodas: jest.fn(),
}));
jest.mock('../../services/fiscal/credito_ibscbs/sincronizacao', () => ({ sincronizarTudo: jest.fn(async () => ({})) }));
jest.mock('../../services/fiscal/debito_cbs/sincronizacao', () => ({ sincronizarTudo: jest.fn(async () => ({})) }));

const contexto = require('../../utils/contexto_requisicao');
const b = require('../../services/fiscal/dfe/banco');
const empresas = require('../../services/geral/empresa_cnpj');
const configuracao = require('../../services/fiscal/credito_ibscbs/configuracao');
const licenca = require('../../services/fiscal/credito_ibscbs/licenca');
const cliente = require('../../services/fiscal/credito_ibscbs/cliente');

const BASE = '11222333';
const LOGIN = '11222333000181';
const FILIAL = '11222333000262';
const OUTRA = '99888777000166';
const SEM = { APURACAO_CBS_ATIVO: 'N', CBS_URL_API: 'http://127.0.0.1:9' };
const naEmpresa = (empresa, rotina) => new Promise((ok, falha) => { contexto.executar({ empresa }, () => rotina().then(ok, falha)); });
const empresasDoBanco = (...cnpjs) => b.consultar.mockImplementation(async (sql) => (/FROM teste_principal\.empresas/.test(sql) ? cnpjs.map((cnpj) => ({ cnpj })) : []));
const xkey = (mapa) => empresas.localizar.mockImplementation(async (cnpj) => {
	if (mapa[cnpj] instanceof Error) throw mapa[cnpj];
	if (!mapa[cnpj]) throw Object.assign(new Error('Empresa não encontrada.'), { status: 404 });
	return { cnpj, modulos: mapa[cnpj] };
});

beforeEach(() => {
	jest.clearAllMocks();
	licenca._limpar();
	b.consultar.mockImplementation(async () => []);
});

describe('contratada(raiz)', () => {
	test('a variável decide quando informada: S libera, N bloqueia; a da empresa vale antes da geral', async () => {
		xkey({ [LOGIN]: ['apuracao_cbs'] });
		expect(await licenca.contratada(BASE, { env: { APURACAO_CBS_ATIVO: 'S' } })).toBe(true);
		expect(await licenca.contratada(BASE, { env: { APURACAO_CBS_ATIVO: 'N' } })).toBe(false);
		expect(await licenca.contratada(BASE, { env: { APURACAO_CBS_ATIVO: 'N', EMPRESA_TESTE_APURACAO_CBS_ATIVO: 'S' } })).toBe(true);
		expect(await licenca.contratada(BASE, { env: { APURACAO_CBS_ATIVO: 'S', EMPRESA_TESTE_APURACAO_CBS_ATIVO: 'N' } })).toBe(false);
		// Com a variável, a Xkey nem é consultada
		expect(empresas.localizar).not.toHaveBeenCalled();
	});

	test('módulo apuracao_cbs na MaestriaTech pelo CNPJ do login', async () => {
		empresasDoBanco(LOGIN);
		xkey({ [LOGIN]: ['apuracao_cbs', 'shopping'] });
		const r = await naEmpresa({ cnpj: LOGIN, prefixo: 'teste', ip: '1' }, () => licenca.conferir(BASE, { env: {} }));
		expect(r).toEqual({ contratada: true, origem: 'XKEY', falha: false });
		expect(empresas.localizar).toHaveBeenCalledWith(LOGIN);
		expect(empresas.localizar).toHaveBeenCalledTimes(1);
	});

	test('módulo numa filial da raiz (o CNPJ do login não tem)', async () => {
		empresasDoBanco(LOGIN, FILIAL, OUTRA);
		xkey({ [LOGIN]: ['shopping'], [FILIAL]: ['apuracao_cbs'], [OUTRA]: ['apuracao_cbs'] });
		expect(await naEmpresa({ cnpj: LOGIN, prefixo: 'teste', ip: '1' }, () => licenca.contratada(BASE, { env: {} }))).toBe(true);
		// A filial de outra raiz não conta
		expect(empresas.localizar).not.toHaveBeenCalledWith(OUTRA);
	});

	test('módulo em outra raiz não contrata esta', async () => {
		empresasDoBanco(LOGIN, OUTRA);
		xkey({ [LOGIN]: [], [OUTRA]: ['apuracao_cbs'] });
		expect(await naEmpresa({ cnpj: LOGIN, prefixo: 'teste', ip: '1' }, () => licenca.contratada(BASE, { env: {} }))).toBe(false);
		expect(await naEmpresa({ cnpj: LOGIN, prefixo: 'teste', ip: '1' }, () => licenca.contratada('99888777', { env: {} }))).toBe(true);
	});

	test('CNPJ que a MaestriaTech não conhece: sem contrato e sem erro', async () => {
		empresasDoBanco(FILIAL);
		xkey({});
		const r = await naEmpresa({ cnpj: OUTRA, prefixo: 'teste', ip: '1' }, () => licenca.conferir(BASE, { env: {} }));
		expect(r).toEqual({ contratada: false, origem: 'XKEY', falha: false });
	});

	test('banco único (MULTI_EMPRESA=N): só a variável', async () => {
		empresasDoBanco(LOGIN);
		xkey({ [LOGIN]: ['apuracao_cbs'] });
		expect(await licenca.conferir(BASE, { env: { MULTI_EMPRESA: 'N' } })).toEqual({ contratada: false, origem: 'SEM_XKEY', falha: false });
		expect(await licenca.contratada(BASE, { env: { MULTI_EMPRESA: 'N', APURACAO_CBS_ATIVO: 'S' } })).toBe(true);
		expect(empresas.localizar).not.toHaveBeenCalled();
	});

	test('MaestriaTech fora do ar: não libera e exigir responde 503 (a tela não cai)', async () => {
		empresasDoBanco(LOGIN);
		xkey({ [LOGIN]: Object.assign(new Error('Não foi possível consultar a empresa agora.'), { status: 503 }) });
		jest.spyOn(console, 'error').mockImplementation(() => {});
		const r = await naEmpresa({ cnpj: LOGIN, prefixo: 'teste', ip: '1' }, () => licenca.conferir(BASE, { env: {} }));
		expect(r).toMatchObject({ contratada: false, falha: true });
		await expect(naEmpresa({ cnpj: LOGIN, prefixo: 'teste', ip: '1' }, () => licenca.exigir(BASE, { env: {} }))).rejects.toMatchObject({ status: 503, licenca_indisponivel: true });
		console.error.mockRestore();
	});

	test('exigir: 403 com licenca false e a raiz formatada; com o erro de quem chama', async () => {
		class ErroX extends Error { constructor(s, m, x = {}) { super(m); this.status = s; Object.assign(this, x); } }
		const e = await licenca.exigir(BASE, { env: SEM, Erro: ErroX }).catch((x) => x);
		expect(e).toBeInstanceOf(ErroX);
		expect(e).toMatchObject({ status: 403, licenca: false, message: 'A Apuração assistida da CBS não está contratada para o CNPJ 11.222.333. Fale com a MaestriaTech para contratar.' });
		await expect(licenca.exigir(BASE, { env: { APURACAO_CBS_ATIVO: 'S' } })).resolves.toBe(true);
	});

	test('situacao(): as raízes das filiais com a contratação de cada uma', async () => {
		empresasDoBanco(LOGIN, FILIAL, OUTRA);
		xkey({ [LOGIN]: ['apuracao_cbs'] });
		const r = await naEmpresa({ cnpj: LOGIN, prefixo: 'teste', ip: '1' }, () => licenca.situacao({ env: {} }));
		expect(r).toEqual({ contratada: true, raizes: [{ raiz: BASE, contratada: true }, { raiz: '99888777', contratada: false }], mensagem: null });
		licenca._limpar();
		const sem = await licenca.situacao({ env: SEM });
		expect(sem).toMatchObject({ contratada: false, mensagem: expect.stringContaining('fale com a MaestriaTech') });
	});
});

describe('bloqueio nas chamadas à Receita (403 sem contrato, nada gravado)', () => {
	const semGravar = () => {
		expect(configuracao.travar).not.toHaveBeenCalled();
		expect(b.inserir).not.toHaveBeenCalled();
	};

	test('créditos: buscar', async () => {
		const receita = require('../../services/fiscal/credito_ibscbs/receita');
		await expect(receita.solicitar(BASE, { req: { userId: 9 }, opcoes: { env: SEM } })).rejects.toMatchObject({ status: 403, licenca: false, message: expect.stringContaining('11.222.333') });
		semGravar();
	});

	test('débitos: buscar', async () => {
		const receita = require('../../services/fiscal/debito_cbs/receita');
		await expect(receita.solicitar(BASE, { req: { userId: 9 }, opcoes: { env: SEM } })).rejects.toMatchObject({ status: 403, licenca: false });
		semGravar();
	});

	test('pagamentos e recolhimentos: buscar', async () => {
		const receita = require('../../services/fiscal/pagamento_cbs/receita');
		await expect(receita.solicitar(BASE, { req: { userId: 9 }, opcoes: { env: SEM } })).rejects.toMatchObject({ status: 403, licenca: false });
		await expect(receita.solicitarApi(BASE, 'RECOLHIMENTOS', { req: { userId: 9 }, opcoes: { env: SEM } })).rejects.toMatchObject({ status: 403, licenca: false });
		semGravar();
	});

	test('DARF: gerar', async () => {
		const receita = require('../../services/fiscal/darf_cbs/receita');
		await expect(receita.pedir({ userId: 9 }, { tipo: 'CONTRIBUINTE', base: BASE, periodo: '2026-11' }, { env: SEM })).rejects.toMatchObject({ status: 403, licenca: false });
		semGravar();
	});

	test('credencial: testar e validar a integração', async () => {
		const buscar = jest.fn();
		const teste = require('../../services/fiscal/credencial_cbs/teste');
		await expect(teste.testarRaiz({ userId: 9 }, BASE, { client_id: 'a', client_secret: 'b' }, { env: SEM, buscar })).rejects.toMatchObject({ status: 403, licenca: false });
		const validacao = require('../../services/fiscal/credencial_cbs/validacao');
		await expect(validacao.iniciar({ userId: 9, supervisor: 'S' }, BASE, { env: SEM, segundoPlano: false })).rejects.toMatchObject({ status: 403, licenca: false });
		expect(buscar).not.toHaveBeenCalled();
		expect(b.inserir).not.toHaveBeenCalled();
	});

	test('a chave geral do servidor vem antes do contrato (409 desligado)', async () => {
		const receita = require('../../services/fiscal/credito_ibscbs/receita');
		await expect(receita.solicitar(BASE, { opcoes: { env: { APURACAO_CBS_ATIVO: 'N', CBS_URL_API: 'https://receita.exemplo.gov.br' } } })).rejects.toMatchObject({ status: 409 });
	});

	test('com contrato, a busca segue para a Receita', async () => {
		const receita = require('../../services/fiscal/credito_ibscbs/receita');
		b.consultar.mockImplementation(async (sql) => (/COUNT\(\*\) n/.test(sql) ? [{ n: 0 }] : []));
		const espiao = jest.spyOn(cliente, 'solicitarCreditos').mockResolvedValue({ tiquete: 'T1', segundos: 30 });
		await expect(receita.solicitar(BASE, { req: { userId: 9 }, opcoes: { env: { APURACAO_CBS_ATIVO: 'S', CBS_URL_API: 'http://127.0.0.1:9' } } })).resolves.toMatchObject({ id: 1 });
		expect(espiao).toHaveBeenCalled();
		espiao.mockRestore();
	});
});

describe('rotinas: raiz sem contrato é pulada em silêncio', () => {
	const antes = process.env.APURACAO_CBS_ATIVO;
	beforeEach(() => { process.env.APURACAO_CBS_ATIVO = 'N'; jest.spyOn(console, 'log').mockImplementation(() => {}); });
	afterEach(() => { process.env.APURACAO_CBS_ATIVO = antes; console.log.mockRestore(); });

	test('busca diária de créditos', async () => {
		const receita = require('../../services/fiscal/credito_ibscbs/receita');
		const avisos = require('../../services/fiscal/credito_ibscbs/avisos');
		const solicitar = jest.spyOn(receita, 'solicitar');
		const avisar = jest.spyOn(avisos, 'avisarQuemConsulta');
		expect(await require('../../services/fiscal/credito_ibscbs/cron').rodadaBusca()).toEqual([]);
		expect(solicitar).not.toHaveBeenCalled();
		expect(avisar).not.toHaveBeenCalled();
		expect(console.log).toHaveBeenCalledWith(expect.stringContaining('sem contrato da Apuração CBS'));
	});

	test('busca diária de débitos e de pagamentos', async () => {
		const receita = require('../../services/fiscal/debito_cbs/receita');
		const pagamentos = require('../../services/fiscal/pagamento_cbs/receita');
		const s1 = jest.spyOn(receita, 'solicitar');
		const s2 = jest.spyOn(pagamentos, 'solicitar');
		const cron = require('../../services/fiscal/debito_cbs/cron');
		expect(await cron.rodadaBusca()).toEqual([]);
		expect(await cron.rodadaPagamentos()).toEqual([]);
		expect(s1).not.toHaveBeenCalled();
		expect(s2).not.toHaveBeenCalled();
	});

	test('com contrato a busca diária pede à Receita', async () => {
		process.env.APURACAO_CBS_ATIVO = 'S';
		const receita = require('../../services/fiscal/credito_ibscbs/receita');
		const solicitar = jest.spyOn(receita, 'solicitar').mockResolvedValue({ id: 5, segundos: 10 });
		expect(await require('../../services/fiscal/credito_ibscbs/cron').rodadaBusca()).toEqual([{ base: BASE, id: 5, segundos: 10 }]);
		expect(solicitar).toHaveBeenCalledWith(BASE, { origem: 'AUTOMATICA' });
		solicitar.mockRestore();
	});

	test('aviso de lacuna: raiz sem contrato não é avisada', async () => {
		b.consultar.mockImplementation(async (sql) => (/credito_ibscbs_configuracao C/.test(sql) ? [{ base: BASE, dias: 20 }] : []));
		const avisos = require('../../services/fiscal/credito_ibscbs/avisos');
		expect(await avisos.avisarLacunas()).toBe(0);
		expect(require('../../utils/notificacao').criar).not.toHaveBeenCalled();
	});
});

describe('GET /painel_cbs/licenca', () => {
	test('devolve { data: situacao } só com o login, sem permissão própria', async () => {
		const helper = require('../../utils/helper.util');
		const verificar = jest.spyOn(helper, 'verificarPermissao');
		empresasDoBanco(LOGIN);
		const ctrl = require('../../controllers/fiscal/painel_cbs');
		const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
		process.env.APURACAO_CBS_ATIVO = 'S';
		await ctrl.licenca({ userId: 9 }, res);
		delete process.env.APURACAO_CBS_ATIVO;
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toEqual({ data: { contratada: true, raizes: [{ raiz: BASE, contratada: true }], mensagem: null } });
		expect(verificar).not.toHaveBeenCalled();
	});

	test('falha ao ler: contratada false com a mensagem de não conferido (nunca 500)', async () => {
		b.consultar.mockRejectedValue(new Error('banco fora'));
		jest.spyOn(console, 'error').mockImplementation(() => {});
		const ctrl = require('../../controllers/fiscal/painel_cbs');
		const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
		await ctrl.licenca({ userId: 9 }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.data).toEqual({ contratada: false, raizes: [], mensagem: licenca.MENSAGEM_FALHA });
		console.error.mockRestore();
	});

	test('a rota está registrada sem permissão própria', () => {
		const router = require('../../routes/fiscal/painel_cbs');
		const rota = router.stack.find((c) => c.route && c.route.path === '/licenca');
		expect(rota && rota.route.methods.get).toBe(true);
	});
});
