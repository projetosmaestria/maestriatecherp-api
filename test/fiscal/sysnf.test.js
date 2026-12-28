/*
 * Integração SysNF (services/fiscal/sysnf e controllers/fiscal/sysnf), sem banco e sem rede: cliente HTTP (travas de
 * segurança, cabeçalhos, erros sem token), configuração em empresas.SYSNF_*, cadastro do emitente (passos, token vindo do
 * certificado, produção só com confirmação) e a parte HTTP (só supervisor, auditoria sem segredos).
 * Rodar: npx jest test/fiscal/sysnf
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
	config: (n) => process.env[n],
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v }));

// Banco em memória: uma empresa; o UPDATE aplica as colunas SYSNF_*
const mockEmpresa = {};
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	consultar: jest.fn(async (sql) => (/FROM teste_principal\.empresas/.test(sql) && mockEmpresa.FILIAL ? [{ ...mockEmpresa }] : [])),
	executar: jest.fn(async (sql, repl) => {
		Object.keys(repl).filter((k) => k.startsWith('SYSNF_')).forEach((k) => { mockEmpresa[k] = repl[k]; });
		return 1;
	}),
}));

const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const banco = require('../../services/fiscal/sysnf/banco');
const sysnf = require('../../services/fiscal/sysnf');
const ctrl = require('../../controllers/fiscal/sysnf');
const credenciais = require('../../utils/credenciais');
const { requisitar, ErroSysnf } = sysnf.cliente;

const LIBERADO = { SYSNF_LIBERADO: 'S' };
const CONFIG = { url: 'https://sysnf.exemplo.com.br', token: 'fk_APLICACAO_SEGREDO', tokenEmitente: 'et_EMITENTE_SEGREDO' };

function respostaHttp(status, corpo, { tipo = 'application/json', buffer } = {}) {
	return {
		ok: status >= 200 && status < 300, status,
		headers: { get: (k) => ({ 'content-type': tipo, 'x-danfse-origem': 'local' }[String(k).toLowerCase()] || null) },
		text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)),
		buffer: async () => buffer || Buffer.from('%PDF'),
	};
}

beforeEach(() => {
	jest.clearAllMocks();
	Object.keys(mockEmpresa).forEach((k) => delete mockEmpresa[k]);
	Object.assign(mockEmpresa, {
		FILIAL: 1, RAZAO_SOCIAL: 'EMPRESA TESTE LTDA', NOME_FANTASIA: 'Teste', CNPJ: '07.266.363/0001-12', INSCRICAO: '9082173304', ESTADO: 'PR',
		ENDERECO: 'Rua A', NUMERO: '10', BAIRRO: 'Centro', CIDADE: 'Londrina', CEP: '86010-000', TELEFONE: '(43) 3333-3333', COD_CIDADE_IBGE: 4113700, REGIME_TRIBUT: 'S',
		SYSNF_URL: 'https://sysnf.exemplo.com.br', SYSNF_TOKEN_EMITENTE: null, SYSNF_TIPOS: 'nfse,nfce,nfe',
	});
	// O token da aplicação vem do .env do servidor (nunca da empresa)
	process.env.SYSNF_TOKEN = 'fk_APLICACAO_SEGREDO';
});

afterAll(() => { delete process.env.SYSNF_TOKEN; });

describe('cliente HTTP', () => {
	test('sem endereço: 409 e nada é enviado', async () => {
		const http = jest.fn();
		await expect(requisitar({ url: '', token: 'x' }, { caminho: '/x', http })).rejects.toMatchObject({ status: 409, codigo: 'sysnf_nao_configurado' });
		expect(http).not.toHaveBeenCalled();
	});

	test('endereço real sem SYSNF_LIBERADO: 503 e nada sai da máquina', async () => {
		const http = jest.fn();
		await expect(requisitar(CONFIG, { caminho: '/x', http, env: {} })).rejects.toMatchObject({ status: 503, codigo: 'sysnf_nao_liberado' });
		expect(http).not.toHaveBeenCalled();
	});

	test('endereço local dispensa a liberação', async () => {
		const http = jest.fn(async () => respostaHttp(200, { sucesso: true }));
		await requisitar({ ...CONFIG, url: 'http://127.0.0.1:5000' }, { caminho: '/health', http, env: {} });
		expect(http).toHaveBeenCalledTimes(1);
	});

	test('envia os dois tokens, o corpo em JSON e a chave de idempotência', async () => {
		const http = jest.fn(async () => respostaHttp(201, { sucesso: true, id: 7 }));
		const r = await requisitar(CONFIG, { metodo: 'POST', caminho: '/api/v1/nfse/emitir', corpo: { a: 1 }, idempotencia: 'abc', http, env: LIBERADO });
		const [url, opcoes] = http.mock.calls[0];
		expect(url).toBe('https://sysnf.exemplo.com.br/api/v1/nfse/emitir');
		expect(opcoes.method).toBe('POST');
		expect(opcoes.headers).toMatchObject({ 'X-API-Key': 'fk_APLICACAO_SEGREDO', 'X-Emitente-Token': 'et_EMITENTE_SEGREDO', 'Idempotency-Key': 'abc', 'Content-Type': 'application/json' });
		expect(JSON.parse(opcoes.body)).toEqual({ a: 1 });
		expect(r).toEqual({ status: 201, dados: { sucesso: true, id: 7 } });
	});

	test('cadastro do emitente usa só o token da aplicação', async () => {
		const http = jest.fn(async () => respostaHttp(200, { sucesso: true }));
		await requisitar({ ...CONFIG, tokenEmitente: '' }, { caminho: '/api/v1/emitentes', comEmitente: false, http, env: LIBERADO });
		expect(http.mock.calls[0][1].headers['X-Emitente-Token']).toBeUndefined();
	});

	test('operação do emitente sem o token dele: 409', async () => {
		await expect(requisitar({ ...CONFIG, tokenEmitente: '' }, { caminho: '/x', http: jest.fn(), env: LIBERADO })).rejects.toMatchObject({ status: 409, codigo: 'sysnf_sem_token_emitente' });
	});

	test('erro do SysNF: status, código e a primeira correção; a mensagem nunca leva token', async () => {
		const corpo = { sucesso: false, erro: 'Documento inválido', codigo: 'xml_fora_do_schema', erros: [{ codigo: 'E1', descricao: 'CNPJ inválido', correcao: 'Use 14 dígitos' }] };
		const http = jest.fn(async () => respostaHttp(422, corpo));
		const erro = await requisitar(CONFIG, { metodo: 'POST', caminho: '/x', corpo: {}, http, env: LIBERADO }).catch((e) => e);
		expect(erro).toBeInstanceOf(ErroSysnf);
		expect(erro).toMatchObject({ status: 422, codigo: 'xml_fora_do_schema' });
		expect(erro.message).toBe('Documento inválido CNPJ inválido - Use 14 dígitos');
		expect(JSON.stringify(erro.message)).not.toMatch(/SEGREDO/);
	});

	test('falha de rede vira 504 sem detalhe do servidor', async () => {
		const http = jest.fn(async () => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); });
		await expect(requisitar(CONFIG, { caminho: '/x', http, env: LIBERADO })).rejects.toMatchObject({ rede: true, status: 504, codigo: 'sysnf_sem_resposta' });
	});

	test('PDF volta como arquivo com a origem', async () => {
		const http = jest.fn(async () => respostaHttp(200, undefined, { tipo: 'application/pdf', buffer: Buffer.from('PDFDATA') }));
		const r = await requisitar(CONFIG, { caminho: '/x/pdf', binario: true, http, env: LIBERADO });
		expect(r.arquivo.buffer.toString()).toBe('PDFDATA');
		expect(r.arquivo).toMatchObject({ tipo: 'application/pdf', origem: 'local' });
	});
});

describe('configuração (empresas.SYSNF_*)', () => {
	const { parametros } = sysnf;

	test('endereço: https obrigatório, local liberado, barra do fim removida', () => {
		expect(parametros.normalizarUrl('https://sysnf.com.br/')).toBe('https://sysnf.com.br');
		expect(parametros.normalizarUrl('http://localhost:5000')).toBe('http://localhost:5000');
		expect(parametros.normalizarUrl('')).toBe('');
		expect(() => parametros.normalizarUrl('http://sysnf.com.br')).toThrow(/https/);
		expect(() => parametros.normalizarUrl('sysnf')).toThrow(/inválido/);
	});

	test('documentos: só os conhecidos, na ordem do cadastro e sem repetir', () => {
		expect(parametros.normalizarTipos('NFE, nfse nfe')).toEqual(['nfse', 'nfe']);
		expect(parametros.normalizarTipos([])).toEqual([]);
		expect(parametros.normalizarTipos('mdfe,cte, NFE')).toEqual(['nfe', 'cte', 'mdfe']);
		expect(() => parametros.normalizarTipos('nfse,bpe')).toThrow(/bpe/);
	});

	test('ler: os documentos habilitados valem só com o endereço preenchido', async () => {
		const c = await parametros.ler(1);
		expect(c).toMatchObject({ filial: 1, cnpj: '07266363000112', tipos: ['nfse', 'nfce', 'nfe'], ativo: true });
		expect(c.emite('nfce')).toBe(true);
		mockEmpresa.SYSNF_URL = null;
		const sem = await parametros.ler(1);
		expect(sem.ativo).toBe(false);
		expect(sem.emite('nfse')).toBe(false);
	});

	test('ler: empresa que não existe é 404', async () => {
		mockEmpresa.FILIAL = undefined;
		await expect(parametros.ler(9)).rejects.toMatchObject({ status: 404 });
	});

	test('a versão pública nunca leva os tokens', async () => {
		mockEmpresa.SYSNF_TOKEN_EMITENTE = 'et_EMITENTE_SEGREDO';
		const p = parametros.publico(await parametros.ler(1));
		expect(p).toMatchObject({ token_aplicacao: true, token_emitente: true, usa_sysnf: true });
		expect(JSON.stringify(p)).not.toMatch(/SEGREDO/);
	});

	test('gravar: só o que veio muda e os documentos viram a lista pedida', async () => {
		const r = await parametros.gravar(1, { tipos: 'nfce', tokenEmitente: 'et_NOVO' });
		expect(mockEmpresa.SYSNF_TIPOS).toBe('nfce');
		expect(mockEmpresa.SYSNF_TOKEN_EMITENTE).toBe('et_NOVO');
		expect(mockEmpresa.SYSNF_URL).toBe('https://sysnf.exemplo.com.br');
		expect(r.documentos.filter((d) => d.habilitado).map((d) => d.tipo)).toEqual(['nfce']);
	});

	test('gravar com texto vazio apaga', async () => {
		await parametros.gravar(1, { tipos: '', tokenEmitente: '' });
		expect(mockEmpresa.SYSNF_TIPOS).toBeNull();
		expect(mockEmpresa.SYSNF_TOKEN_EMITENTE).toBeNull();
		expect(mockEmpresa).not.toHaveProperty('SYSNF_TOKEN');
	});

	test('o token da aplicação vem do .env: sem ele a versão pública mostra não configurado', async () => {
		delete process.env.SYSNF_TOKEN;
		const c = await parametros.ler(1);
		expect(c.token).toBe('');
		expect(parametros.publico(c).token_aplicacao).toBe(false);
	});
});

describe('cadastro do emitente', () => {
	const PEDIDO = { certificadoBase64: 'UEZYQkFTRTY0', senha: 'senha-do-pfx' };
	let chamadas;
	// Simula o SysNF: o certificado devolve o token do emitente (a menos que já exista)
	function sysnfSimulado({ tokenNoCertificado = 'et_NOVO_DO_CERTIFICADO', falharEm = null } = {}) {
		chamadas = [];
		return jest.fn(async (url, opcoes) => {
			const caminho = url.replace('https://sysnf.exemplo.com.br', '');
			chamadas.push({ metodo: opcoes.method, caminho, corpo: opcoes.body ? JSON.parse(opcoes.body) : null, headers: opcoes.headers });
			if (falharEm && caminho.endsWith(falharEm)) return respostaHttp(400, { sucesso: false, erro: 'Certificado recusado', codigo: 'certificado_invalido' });
			if (caminho.endsWith('/certificado')) return respostaHttp(200, { sucesso: true, mensagem: 'Certificado cadastrado.', token_emitente: tokenNoCertificado });
			if (caminho.endsWith('/token')) return respostaHttp(200, { sucesso: true, token: 'et_GERADO_PELA_ROTA' });
			return respostaHttp(200, { sucesso: true });
		});
	}

	test('fluxo completo em homologação: passos na ordem e o token do certificado vai para a empresa', async () => {
		const http = sysnfSimulado();
		const r = await sysnf.emitente.provisionar(1, PEDIDO, { http, env: LIBERADO });
		expect(chamadas.map((c) => `${c.metodo} ${c.caminho.replace('/api/v1/emitentes/07266363000112', '')}`)).toEqual([
			'POST /certificado', 'PUT /fiscal', 'PUT /nfse', 'PUT /nfce', 'PUT /tipos-emissao',
		]);
		expect(chamadas[0].corpo).toEqual({ certificado_base64: 'UEZYQkFTRTY0', senha: 'senha-do-pfx', ie: '9082173304', uf: 'PR' });
		expect(chamadas[1].corpo).toMatchObject({ crt: '1', municipio_ibge: '4113700', cep: '86010000', telefone: '4333333333', logradouro: 'Rua A' });
		expect(chamadas[2].corpo).toEqual({ municipio_ibge: '4113700' });
		expect(chamadas[3].corpo).toEqual({ ambiente: 'homologacao' });
		expect(chamadas[4].corpo).toEqual({ tipos: ['nfse', 'nfce', 'nfe'] });
		chamadas.forEach((c) => { expect(c.headers['X-Emitente-Token']).toBeUndefined(); expect(c.headers['X-API-Key']).toBe('fk_APLICACAO_SEGREDO'); });
		expect(mockEmpresa.SYSNF_TOKEN_EMITENTE).toBe('et_NOVO_DO_CERTIFICADO');
		expect(r).toMatchObject({ cnpj: '07266363000112', ambiente: 'homologacao', token_gerado: true });
		expect(r.passos.every((p) => p.ok)).toBe(true);
		expect(JSON.stringify(r)).not.toMatch(/senha-do-pfx|UEZYQkFTRTY0|et_NOVO/);
	});

	test('emitente que já existia (certificado sem token) e empresa já com token: não gera outro', async () => {
		mockEmpresa.SYSNF_TOKEN_EMITENTE = 'et_JA_CADASTRADO';
		const http = sysnfSimulado({ tokenNoCertificado: null });
		const r = await sysnf.emitente.provisionar(1, PEDIDO, { http, env: LIBERADO });
		expect(chamadas.some((c) => c.caminho.endsWith('/token'))).toBe(false);
		expect(mockEmpresa.SYSNF_TOKEN_EMITENTE).toBe('et_JA_CADASTRADO');
		expect(r.token_gerado).toBe(false);
	});

	test('emitente que já existia e empresa sem token: gera pela rota de token', async () => {
		const http = sysnfSimulado({ tokenNoCertificado: null });
		const r = await sysnf.emitente.provisionar(1, PEDIDO, { http, env: LIBERADO });
		expect(chamadas[chamadas.length - 1]).toMatchObject({ metodo: 'POST' });
		expect(chamadas[chamadas.length - 1].caminho).toMatch(/\/token$/);
		expect(mockEmpresa.SYSNF_TOKEN_EMITENTE).toBe('et_GERADO_PELA_ROTA');
		expect(r.token_gerado).toBe(true);
	});

	test('trocar_token gera outro mesmo com token cadastrado', async () => {
		mockEmpresa.SYSNF_TOKEN_EMITENTE = 'et_ANTIGO';
		const http = sysnfSimulado({ tokenNoCertificado: null });
		await sysnf.emitente.provisionar(1, { ...PEDIDO, trocarToken: true }, { http, env: LIBERADO });
		expect(mockEmpresa.SYSNF_TOKEN_EMITENTE).toBe('et_GERADO_PELA_ROTA');
	});

	test('NFS-e não habilitada: não configura o provedor; CSC vai na chave do ambiente', async () => {
		mockEmpresa.SYSNF_TIPOS = 'nfce';
		const http = sysnfSimulado();
		await sysnf.emitente.provisionar(1, { ...PEDIDO, csc: { id: '000001', token: 'CSC-TOKEN' } }, { http, env: LIBERADO });
		expect(chamadas.some((c) => c.caminho.endsWith('/nfse'))).toBe(false);
		expect(chamadas.find((c) => c.caminho.endsWith('/nfce')).corpo).toEqual({ ambiente: 'homologacao', csc_id_homologacao: '000001', csc_token_homologacao: 'CSC-TOKEN' });
		expect(chamadas.find((c) => c.caminho.endsWith('/tipos-emissao')).corpo).toEqual({ tipos: ['nfce'] });
	});

	test('produção só com confirmação, e nada é enviado sem ela', async () => {
		const http = sysnfSimulado();
		await expect(sysnf.emitente.provisionar(1, { ...PEDIDO, ambiente: 'producao' }, { http, env: LIBERADO })).rejects.toMatchObject({ status: 422 });
		expect(http).not.toHaveBeenCalled();
		await sysnf.emitente.provisionar(1, { ...PEDIDO, ambiente: 'producao', confirmarProducao: true }, { http, env: LIBERADO });
		expect(chamadas.find((c) => c.caminho.endsWith('/nfce')).corpo.ambiente).toBe('producao');
	});

	test('cadastro incompleto da empresa: 422 com todos os problemas e nada enviado', async () => {
		Object.assign(mockEmpresa, { INSCRICAO: '', CEP: '', COD_CIDADE_IBGE: 0, SYSNF_TIPOS: null });
		const http = sysnfSimulado();
		const erro = await sysnf.emitente.provisionar(1, { senha: '' }, { http, env: LIBERADO }).catch((e) => e);
		expect(erro.status).toBe(422);
		expect(erro.erros.join(' ')).toMatch(/inscrição estadual.*IBGE.*endereço.*Nenhum documento.*certificado.*senha/s);
		expect(http).not.toHaveBeenCalled();
	});

	test('sem o token da aplicação no .env: 409 e nada é enviado', async () => {
		delete process.env.SYSNF_TOKEN;
		const http = jest.fn();
		const erro = await sysnf.emitente.provisionar(1, PEDIDO, { http, env: LIBERADO }).catch((e) => e);
		expect(erro).toMatchObject({ status: 409 });
		expect(erro.message).toMatch(/SYSNF_TOKEN/);
		expect(http).not.toHaveBeenCalled();
	});

	test('sem endereço do SysNF configurado: 409', async () => {
		mockEmpresa.SYSNF_URL = null;
		await expect(sysnf.emitente.provisionar(1, PEDIDO, { http: jest.fn(), env: LIBERADO })).rejects.toMatchObject({ status: 409 });
	});

	test('falha num passo: para ali, devolve os passos feitos e não grava token', async () => {
		const http = sysnfSimulado({ falharEm: '/fiscal' });
		const erro = await sysnf.emitente.provisionar(1, PEDIDO, { http, env: LIBERADO }).catch((e) => e);
		expect(erro.status).toBe(400);
		expect(erro.message).toMatch(/Cadastro fiscal/);
		expect(erro.passos.map((p) => [p.passo, p.ok])).toEqual([['Certificado', true], ['Cadastro fiscal', false]]);
		expect(chamadas).toHaveLength(2);
		expect(JSON.stringify(erro.passos)).not.toMatch(/senha-do-pfx/);
	});
});

describe('parte HTTP', () => {
	const resposta = () => {
		const r = { statusCode: 200, corpo: null };
		r.status = (s) => { r.statusCode = s; return r; };
		r.json = (c) => { r.corpo = c; return r; };
		return r;
	};
	const req = (extra = {}) => ({ userId: 9, supervisor: 'S', params: { filial: '1' }, body: {}, ...extra });

	test('quem não é supervisor nem acesso restrito recebe 403 em tudo', async () => {
		for (const rota of ['configuracao', 'gravarConfiguracao', 'situacaoEmitente', 'cadastrarEmitente']) {
			const res = resposta();
			await ctrl[rota](req({ supervisor: 'N' }), res);
			expect(res.statusCode).toBe(403);
		}
		expect(banco.executar).not.toHaveBeenCalled();
	});

	test('acesso restrito vale como supervisor', async () => {
		const res = resposta();
		await ctrl.configuracao(req({ supervisor: 'N', restrito: true }), res);
		expect(res.statusCode).toBe(200);
	});

	test('configuração sem tokens', async () => {
		mockEmpresa.SYSNF_TOKEN_EMITENTE = 'et_EMITENTE_SEGREDO';
		const res = resposta();
		await ctrl.configuracao(req(), res);
		expect(res.statusCode).toBe(200);
		// Como a API responde: com o filtro que tira as credenciais do JSON
		expect(JSON.parse(JSON.stringify(res.corpo, credenciais.replacer))).toMatchObject({ usa_sysnf: true, possui_token_aplicacao: true, possui_token_emitente: true });
		expect(JSON.stringify(res.corpo)).not.toMatch(/SEGREDO/);
	});

	test('gravar: 422 de endereço sem https, token da aplicação recusado, e a auditoria não leva os tokens', async () => {
		const ruim = resposta();
		await ctrl.gravarConfiguracao(req({ body: { url: 'http://sysnf.com.br' } }), ruim);
		expect(ruim.statusCode).toBe(422);

		const recusado = resposta();
		await ctrl.gravarConfiguracao(req({ body: { token: 'fk_NOVO_SEGREDO', tipos: ['nfse'] } }), recusado);
		expect(recusado.statusCode).toBe(422);
		expect(recusado.corpo.message).toMatch(/SYSNF_TOKEN/);
		expect(mockEmpresa.SYSNF_TIPOS).toBe('nfse,nfce,nfe');

		const res = resposta();
		await ctrl.gravarConfiguracao(req({ body: { token_emitente: 'et_NOVO_SEGREDO', tipos: ['nfse', 'nfe'] } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.tipos).toEqual(['nfse', 'nfe']);
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log).toMatchObject({ tabela: 'empresas', entidade: 'Configuração do SysNF', acao: 'A' });
		expect(JSON.stringify(log)).not.toMatch(/SEGREDO/);
	});

	test('empresa não liberada ao usuário: 404', async () => {
		filiais.liberada.mockResolvedValueOnce(false);
		const res = resposta();
		await ctrl.configuracao(req(), res);
		expect(res.statusCode).toBe(404);
	});

	test('cadastrar emitente: erro de validação volta 422 com a lista e sem rede', async () => {
		mockEmpresa.INSCRICAO = '';
		const res = resposta();
		await ctrl.cadastrarEmitente(req({ body: { certificado_base64: 'AAA', senha: 'x' } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.join(' ')).toMatch(/inscrição estadual/);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});
