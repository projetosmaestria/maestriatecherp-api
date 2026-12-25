/*
 * NFS-e pelo SysNF (services/fiscal/sysnf/nfse.js e controllers/fiscal/sysnf_nfse.js), sem banco e sem rede: banco em memória
 * (cad_nf, param_nfse, títulos, xml_fatur) e HTTP simulado. Confere a trava do faturamento e a reserva do RPS, o tratamento
 * de cada resposta do SysNF (autorizada, rejeitada, sem resposta), a regra "pendente nunca é reenviada", consulta,
 * cancelamento, DANFSE e a parte HTTP (permissão 033.20, faturamento visível, auditoria).
 * Rodar: npx jest test/fiscal/sysnf_nfse.test
 */
jest.mock('../../services/contabil/fechamento_fiscal/trava_documentos', () => require('../utils/mock_trava_fiscal'));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
	config: (n) => process.env[n],
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ visivel: jest.fn(async () => true) }));

// Banco em memória
const mockDb = { nf: {}, extra: {}, param: {}, empresa: {}, titulos: [], xml: [], tomador: {}, servicos: [] };
jest.mock('../../services/fiscal/sysnf/banco', () => {
	const norm = (s) => s.replace(/\s+/g, ' ');
	return {
		emTransacao: jest.fn(async (t, fn) => fn({})),
		consultar: jest.fn(async (sql) => {
			const s = norm(sql);
			if (/FROM teste_principal\.empresas/.test(s) && /SYSNF_URL/.test(s)) return [{ ...mockDb.empresa }];
			if (/SELECT CNPJ FROM teste_principal\.empresas/.test(s)) return [{ CNPJ: mockDb.empresa.CNPJ }];
			if (/SELECT \* FROM teste_principal\.empresas/.test(s)) return [{ ...mockDb.empresa }];
			if (/^SELECT N\.CODIGO, N\.FILIAL/.test(s)) return mockDb.nf.CODIGO ? [{ ...mockDb.nf, SERIE_DPS: '1' }] : [];
			if (/^SELECT N\.\*/.test(s)) return [{ ...mockDb.nf, EXIG_ISS: 'EX', TIPO_TRANSACAO: 'V', C_TRIB_NAC: '010101', C_NBS: null, LISTA: '1.05', SERIE_DPS: '1', ...mockDb.extra }];
			if (/FROM teste_principal\.param_nfse WHERE FILIAL = :f LIMIT 1/.test(s)) return [{ ...mockDb.param }];
			if (/SELECT FILIAL FROM teste_principal\.param_nfse/.test(s)) return [{ FILIAL: 1 }];
			if (/SELECT ULT_RPS FROM teste_principal\.param_nfse/.test(s)) return [{ ULT_RPS: mockDb.param.ULT_RPS }];
			if (/FROM teste_publico\.cad_clie/.test(s)) return [{ ...mockDb.tomador }];
			if (/FROM teste_principal\.mvto_servicos MS/.test(s)) return mockDb.servicos.map((x) => ({ ...x }));
			if (/mvto_servico_ibscbs/.test(s)) return [];
			if (/RETER_PIS_COFINS/.test(s)) return [];
			if (/FROM teste_publico\.ibpt/.test(s)) return [];
			if (/FROM teste_financeiro\.ct_receb/.test(s)) return mockDb.titulos.map((x) => ({ ...x }));
			if (/FROM teste_principal\.xml_fatur/.test(s)) return mockDb.xml.length ? [{ CODIGO: 1 }] : [];
			throw new Error(`consulta não prevista: ${s.slice(0, 120)}`);
		}),
		executar: jest.fn(async (sql, repl) => {
			const s = norm(sql);
			const { nf, param } = mockDb;
			if (/UPDATE teste_principal\.cad_nf SET SITUACAO_NFSE = 'T'/.test(s)) {
				if (!['N', 'R', ''].includes(nf.SITUACAO_NFSE || 'N') || nf.COD_VERIFICACAO_NFSE) return 0;
				nf.SITUACAO_NFSE = 'T'; nf.NUMERO_RPS = repl.rps; return 1;
			}
			if (/UPDATE teste_principal\.param_nfse SET ULT_RPS = ULT_RPS - 1/.test(s)) { if (param.ULT_RPS === repl.rps) { param.ULT_RPS -= 1; return 1; } return 0; }
			if (/UPDATE teste_principal\.param_nfse SET ULT_RPS = :rps/.test(s)) { param.ULT_RPS = repl.rps; return 1; }
			if (/UPDATE teste_principal\.cad_nf SET SITUACAO_NFSE = :s, NUMERO_RPS = :r/.test(s)) {
				if (!['T', 'P'].includes(nf.SITUACAO_NFSE)) return 0;
				Object.assign(nf, { SITUACAO_NFSE: repl.s, NUMERO_RPS: repl.r, ULT_MOTIVO_NFSE: repl.m }); return 1;
			}
			if (/UPDATE teste_principal\.cad_nf SET SITUACAO_NFSE = 'P'/.test(s)) { Object.assign(nf, { SITUACAO_NFSE: 'P', ULT_MOTIVO_NFSE: repl.m }); if (repl.chave) nf.COD_VERIFICACAO_NFSE = repl.chave; return 1; }
			if (/UPDATE teste_principal\.cad_nf SET SITUACAO_NFSE = 'C'/.test(s)) { nf.SITUACAO_NFSE = 'C'; return 1; }
			if (/UPDATE teste_financeiro\.ct_receb SET DOCUMENTO/.test(s)) { mockDb.titulos.find((t) => t.CODIGO === repl.c).DOCUMENTO = repl.doc; return 1; }
			if (/xml_fatur/.test(s)) { mockDb.xml.push({ sql: s, xml: repl.xml }); return 1; }
			throw new Error(`comando não previsto: ${s.slice(0, 120)}`);
		}),
	};
});
jest.mock('../../services/vendas/nota_saida_nucleo/colunas', () => ({
	atualizar: jest.fn(async (t, banco, tabela, valores) => { Object.assign(mockDb.nf, valores); return 1; }),
}));

const travaFiscal = require('../utils/mock_trava_fiscal');
afterEach(() => { travaFiscal.estado.fechado = false; });
const auditoria = require('../../utils/auditoria');
const helper = require('../../utils/helper.util');
const acoes = require('../../controllers/financeiro/faturamento_acoes');
const banco = require('../../services/fiscal/sysnf/banco');
const sysnf = require('../../services/fiscal/sysnf');
const ctrl = require('../../controllers/fiscal/sysnf_nfse');

const nfse = sysnf.nfse;
const ENV = { SYSNF_LIBERADO: 'S' };
const CHAVE = '3'.repeat(50);
const AGORA = new Date('2026-12-07T15:30:00Z');

function respostaHttp(status, corpo, { tipo = 'application/json', buffer } = {}) {
	return {
		ok: status >= 200 && status < 300, status,
		headers: { get: (k) => ({ 'content-type': tipo, 'x-danfse-origem': 'local' }[String(k).toLowerCase()] || null) },
		text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)),
		buffer: async () => buffer || Buffer.from('%PDF-1.4'),
	};
}
const autorizada = (extra = {}) => ({
	sucesso: true, enviado: true, situacao: 'autorizada', documento_id: 77, chave_acesso: CHAVE, numero_nfse: '123', codigo_verificacao: '', link_consulta: 'https://portal/nfse', xml_nfse: '<nfse>é</nfse>', ...extra,
});
const http1 = (status, corpo) => jest.fn(async () => respostaHttp(status, corpo));

beforeEach(() => {
	process.env.SYSNF_TOKEN = 'fk_APLICACAO_SEGREDO'; // token da aplicação: .env do servidor
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	acoes.visivel.mockResolvedValue(true);
	Object.assign(mockDb, {
		nf: {
			CODIGO: 500, FILIAL: 1, SITUACAO_NFSE: 'N', NUMERO_RPS: 0, NUMERO_NFSE: 0, COD_VERIFICACAO_NFSE: '', CLI_FOR: 'C', CODIGO_CLI_FOR: 9,
			TOTAL_SERVICOS: '1000.00', BASE_ISSQN: '1000.00', ISSQN: '50.00', CEP_CLI_FOR: '00000-000',
		},
		extra: {}, param: { FILIAL: 1, ULT_RPS: 10, AMBIENTE: 2, DESCRICAO_SERVICO_PERSONALIZADA: 'N' },
		empresa: {
			FILIAL: 1, CNPJ: '07.266.363/0001-12', REGIME_TRIBUT: 'S', COD_CIDADE_IBGE: 4113700, CMC: '123', SYSNF_URL: 'https://sysnf.exemplo.com.br',
			SYSNF_TOKEN_EMITENTE: 'et_EMITENTE_SEGREDO', SYSNF_TIPOS: 'nfse,nfce',
		},
		titulos: [{ CODIGO: 31, PARCELA: 1, DOCUMENTO: 'x' }, { CODIGO: 32, PARCELA: 2, DOCUMENTO: 'x' }], xml: [],
		tomador: { CNPJ: '12345678000195', RAZAO_SOCIAL: 'Cliente', ENDERECO: 'Rua', NUMERO: '1', BAIRRO: 'Centro', CEP: '86010000', COD_CIDADE_IBGE: 4113700 },
		servicos: [{ MVTO_SERVICO_ID: 1, ITEM: 1, TOTAL: '1000.00', VALOR_DESCONTO: '0', APLICACAO: 'Suporte', DESCRICAO_SERVICO: 'Suporte' }],
	});
});

describe('emitir', () => {
	test('autorizada: grava a NFS-e, o documento dos títulos e o XML; RPS avança; ambiente de homologação', async () => {
		const http = http1(201, autorizada());
		const r = await nfse.emitir(500, { http, env: ENV, agora: AGORA });

		expect(r).toMatchObject({ situacao: 'A', numero_nfse: 123, numero_rps: 11, chave_acesso: CHAVE, ambiente: 'homologacao' });
		expect(mockDb.nf).toMatchObject({
			SITUACAO_NFSE: 'A', NUMERO_NFSE: 123, NUMERO_NF: 123, NUMERO_RPS: 11, COD_VERIFICACAO_NFSE: CHAVE, EMISSAO_NFSE: 1, AMBIENTE_NFSE: 2,
			LINK_PREFEITURA: 'https://portal/nfse', DATA_EMISSAO: '2026-12-07',
		});
		expect(mockDb.param.ULT_RPS).toBe(11);
		expect(mockDb.titulos.map((t) => t.DOCUMENTO)).toEqual(['NS-000000123/01-02', 'NS-000000123/02-02']);
		expect(mockDb.xml).toHaveLength(1);
		expect(mockDb.xml[0].xml).toBe('<nfse>&#233;</nfse>'); // só ASCII, como o desktop

		expect(http).toHaveBeenCalledTimes(1);
		const [url, opcoes] = http.mock.calls[0];
		expect(url).toBe('https://sysnf.exemplo.com.br/api/v1/nfse/emitir');
		expect(opcoes.headers['Idempotency-Key']).toBe('sax-1-500-11');
		const corpo = JSON.parse(opcoes.body);
		expect(corpo).toMatchObject({ ambiente: 'homologacao', rps: { serie: '1', numero: '11' }, prestador: { cnpj: '07266363000112' }, servico: { codigo_trib_nacional: '010101' } });
	});

	test('ambiente de produção só quando param_nfse.AMBIENTE = 1', async () => {
		mockDb.param.AMBIENTE = 1;
		const http = http1(201, autorizada());
		const r = await nfse.emitir(500, { http, env: ENV, agora: AGORA });
		expect(JSON.parse(http.mock.calls[0][1].body).ambiente).toBe('producao');
		expect(r.ambiente).toBe('producao');
		expect(mockDb.nf.AMBIENTE_NFSE).toBe(1);
	});

	test('rejeitada: 422, faturamento volta a poder emitir (R) e o RPS é devolvido', async () => {
		const http = http1(422, { sucesso: false, erro: 'NFS-e rejeitada pelo ADN', codigo: 'nfse_rejeitada', situacao: 'rejeitada', erros: [{ codigo: 'E0314', descricao: 'Código inválido', correcao: 'Corrija o código' }] });
		await expect(nfse.emitir(500, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, situacao: 'R', codigo: 'nfse_rejeitada' });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('R');
		expect(mockDb.nf.ULT_MOTIVO_NFSE).toMatch(/rejeitada/);
		expect(mockDb.param.ULT_RPS).toBe(10);
		// pode tentar de novo depois de corrigir
		const outra = http1(201, autorizada());
		await expect(nfse.emitir(500, { http: outra, env: ENV, agora: AGORA })).resolves.toMatchObject({ situacao: 'A', numero_rps: 11 });
	});

	test('dados recusados antes do envio (422 do SysNF): volta ao estado anterior sem queimar o RPS', async () => {
		const http = http1(422, { sucesso: false, erro: 'Dados inválidos', codigo: 'dados_invalidos', campos: [{ campo: 'tomador.nome', mensagem: 'obrigatório' }] });
		await expect(nfse.emitir(500, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, situacao: 'N' });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('N');
		expect(mockDb.param.ULT_RPS).toBe(10);
	});

	test('sem resposta (rede): fica pendente, o RPS fica gasto e não dá para emitir de novo sem consultar', async () => {
		const http = jest.fn(async () => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); });
		await expect(nfse.emitir(500, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P' });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('P');
		expect(mockDb.nf.NUMERO_RPS).toBe(11);
		expect(mockDb.param.ULT_RPS).toBe(11);

		const outra = http1(201, autorizada());
		await expect(nfse.emitir(500, { http: outra, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409, situacao: 'P' });
		expect(outra).not.toHaveBeenCalled();
	});

	test('504 e "pendente" do SysNF também ficam pendentes', async () => {
		await expect(nfse.emitir(500, { http: http1(504, { sucesso: false, erro: 'Envio incerto', situacao: 'pendente' }), env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P' });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('P');

		mockDb.nf.SITUACAO_NFSE = 'N'; mockDb.nf.NUMERO_RPS = 0; mockDb.param.ULT_RPS = 20;
		await expect(nfse.emitir(500, { http: http1(202, { sucesso: true, enviado: true, situacao: 'pendente' }), env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P' });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('P');
		expect(mockDb.param.ULT_RPS).toBe(21);
	});

	test('envio bloqueado no SysNF (DPS só preparada) não conta como emitida', async () => {
		const http = http1(200, { sucesso: true, enviado: false, situacao: 'preparada', aviso: 'Envio bloqueado (NFSE_MODO=bloqueado)' });
		await expect(nfse.emitir(500, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, situacao: 'N', message: expect.stringMatching(/bloqueado/) });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('N');
		expect(mockDb.param.ULT_RPS).toBe(10);
	});

	test('número de RPS já usado (409): consulta o documento e, se autorizada, grava', async () => {
		const http = jest.fn()
			.mockResolvedValueOnce(respostaHttp(409, { sucesso: false, erro: 'Número já utilizado', codigo: 'numero_ja_utilizado', documento_id: 77 }))
			.mockResolvedValueOnce(respostaHttp(200, autorizada()));
		const r = await nfse.emitir(500, { http, env: ENV, agora: AGORA });
		expect(r.situacao).toBe('A');
		expect(http.mock.calls[1][0]).toBe('https://sysnf.exemplo.com.br/api/v1/nfse/77/consultar-provedor');
		expect(mockDb.nf.SITUACAO_NFSE).toBe('A');
	});

	test('autorizada sem o número da NFS-e: guarda a chave, fica pendente e manda consultar', async () => {
		const http = http1(201, autorizada({ numero_nfse: '' }));
		await expect(nfse.emitir(500, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409, situacao: 'P' });
		expect(mockDb.nf).toMatchObject({ SITUACAO_NFSE: 'P', COD_VERIFICACAO_NFSE: CHAVE });
	});

	test('nota que já tem NFS-e, cancelada, em andamento ou pendente não emite de novo (nada é enviado)', async () => {
		for (const situacao of ['A', 'C', 'T', 'P', 'D']) {
			mockDb.nf.SITUACAO_NFSE = situacao;
			const http = jest.fn();
			await expect(nfse.emitir(500, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409 });
			expect(http).not.toHaveBeenCalled();
		}
		mockDb.nf.SITUACAO_NFSE = 'N'; mockDb.nf.COD_VERIFICACAO_NFSE = CHAVE;
		await expect(nfse.emitir(500, { http: jest.fn(), env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/já possui NFS-e/) });
		expect(mockDb.param.ULT_RPS).toBe(10);
	});

	test('servidor sem SYSNF_LIBERADO: 503, nada trava nem reserva número', async () => {
		const http = jest.fn();
		await expect(nfse.emitir(500, { http, env: {}, agora: AGORA })).rejects.toMatchObject({ status: 503, codigo: 'sysnf_nao_liberado' });
		expect(http).not.toHaveBeenCalled();
		expect(mockDb.nf.SITUACAO_NFSE).toBe('N');
		expect(mockDb.param.ULT_RPS).toBe(10);
	});

	test('empresa sem NFS-e habilitada, sem token da aplicação ou sem emitente: 409', async () => {
		mockDb.empresa.SYSNF_TIPOS = 'nfce';
		await expect(nfse.emitir(500, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/não está habilitada/) });
		mockDb.empresa.SYSNF_TIPOS = 'nfse'; delete process.env.SYSNF_TOKEN;
		await expect(nfse.emitir(500, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/token da aplicação/) });
		process.env.SYSNF_TOKEN = 'fk_x'; mockDb.empresa.SYSNF_TOKEN_EMITENTE = null;
		await expect(nfse.emitir(500, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/emitente/) });
		expect(mockDb.param.ULT_RPS).toBe(10);
	});

	test('cadastro incompleto: 422 com a lista e sem reservar número', async () => {
		mockDb.extra = { C_TRIB_NAC: '' };
		const http = jest.fn();
		await expect(nfse.emitir(500, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, erros: [expect.stringMatching(/tributação nacional/)] });
		expect(http).not.toHaveBeenCalled();
		expect(mockDb.nf.SITUACAO_NFSE).toBe('N');
		expect(mockDb.param.ULT_RPS).toBe(10);
	});

	test('faturamento inexistente: 404', async () => {
		mockDb.nf = {};
		await expect(nfse.emitir(999, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 404 });
	});

	test('nenhuma mensagem de erro leva token', async () => {
		const http = http1(401, { sucesso: false, erro: 'Token inválido fk_APLICACAO_SEGREDO' });
		const e = await nfse.emitir(500, { http, env: ENV, agora: AGORA }).catch((x) => x);
		expect(e.status).toBe(502); // token recusado pelo SysNF não vira 401 do SAX Web
		expect(JSON.stringify({ message: e.message, ...e })).not.toMatch(/et_EMITENTE_SEGREDO/);
	});
});

describe('prévia', () => {
	test('devolve a DPS sem enviar nada nem reservar número', async () => {
		const r = await nfse.previa(500, { agora: AGORA });
		expect(r).toMatchObject({ pronto: true, erros: [], ambiente: 'homologacao', numero_rps: 11 });
		expect(r.dps.rps.numero).toBe('11');
		expect(mockDb.param.ULT_RPS).toBe(10);
		expect(mockDb.nf.SITUACAO_NFSE).toBe('N');
	});

	test('com problema no cadastro: pronto false e sem DPS', async () => {
		mockDb.extra = { C_TRIB_NAC: '' };
		const r = await nfse.previa(500, { agora: AGORA });
		expect(r.pronto).toBe(false);
		expect(r.dps).toBeNull();
	});
});

describe('consultar', () => {
	test('pendente com RPS: consulta por RPS e, autorizada, completa os dados', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFSE: 'P', NUMERO_RPS: 11 });
		mockDb.param.ULT_RPS = 11;
		const http = http1(200, autorizada());
		const r = await nfse.consultar(500, { http, env: ENV, agora: AGORA });
		expect(http.mock.calls[0][0]).toBe('https://sysnf.exemplo.com.br/api/v1/nfse/rps/07266363000112/1/11/consultar-provedor?ambiente=homologacao');
		expect(r).toMatchObject({ situacao: 'A', situacao_sysnf: 'autorizada', atualizado: true, numero_nfse: 123 });
		expect(mockDb.nf).toMatchObject({ SITUACAO_NFSE: 'A', NUMERO_NFSE: 123, COD_VERIFICACAO_NFSE: CHAVE });
		expect(mockDb.titulos[0].DOCUMENTO).toBe('NS-000000123/01-02');
	});

	test('com chave de 50 dígitos consulta pela chave', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFSE: 'A', COD_VERIFICACAO_NFSE: CHAVE, NUMERO_NFSE: 123, NUMERO_RPS: 11 });
		const http = http1(200, autorizada());
		const r = await nfse.consultar(500, { http, env: ENV, agora: AGORA });
		expect(http.mock.calls[0][0]).toBe(`https://sysnf.exemplo.com.br/api/v1/nfse/chave/${CHAVE}/consultar-provedor?ambiente=homologacao`);
		expect(r.atualizado).toBe(false);
	});

	test('nota do IPM (sem chave): consulta pelo número da NFS-e e, no 404, pelo RPS', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFSE: 'A', COD_VERIFICACAO_NFSE: 'ABC123', NUMERO_NFSE: 55, NUMERO_RPS: 9 });
		const http = jest.fn()
			.mockResolvedValueOnce(respostaHttp(404, { sucesso: false, erro: 'não encontrada' }))
			.mockResolvedValueOnce(respostaHttp(200, autorizada({ chave_acesso: '', codigo_verificacao: 'ABC123', numero_nfse: '55' })));
		const r = await nfse.consultar(500, { http, env: ENV, agora: AGORA });
		expect(http.mock.calls[0][0]).toMatch(/\/nfse\/numero\/07266363000112\/55\/consultar-provedor/);
		expect(http.mock.calls[1][0]).toMatch(/\/nfse\/rps\/07266363000112\/1\/9\/consultar-provedor/);
		expect(r.situacao_sysnf).toBe('autorizada');
	});

	test('cancelada no provedor marca C; rejeitada libera a emissão que estava pendente', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFSE: 'A', COD_VERIFICACAO_NFSE: CHAVE, NUMERO_NFSE: 123, NUMERO_RPS: 11 });
		await nfse.consultar(500, { http: http1(200, { sucesso: true, situacao: 'cancelada' }), env: ENV, agora: AGORA });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('C');

		Object.assign(mockDb.nf, { SITUACAO_NFSE: 'P', COD_VERIFICACAO_NFSE: '', NUMERO_NFSE: 0, NUMERO_RPS: 11 });
		mockDb.param.ULT_RPS = 11;
		const r = await nfse.consultar(500, { http: http1(200, { sucesso: true, situacao: 'rejeitada', erro: 'rejeitada pelo ADN' }), env: ENV, agora: AGORA });
		expect(r).toMatchObject({ situacao: 'R', atualizado: true });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('R');
		expect(mockDb.param.ULT_RPS).toBe(10);
	});

	test('ainda pendente no provedor: nada muda', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFSE: 'P', NUMERO_RPS: 11 });
		const r = await nfse.consultar(500, { http: http1(200, { sucesso: true, situacao: 'pendente' }), env: ENV, agora: AGORA });
		expect(r).toMatchObject({ situacao: 'P', atualizado: false });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('P');
	});

	test('sem chave, número de NFS-e nem RPS: 422; erro do SysNF vira resposta traduzida', async () => {
		await expect(nfse.consultar(500, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 422 });
		mockDb.nf.NUMERO_RPS = 11;
		await expect(nfse.consultar(500, { http: http1(404, { sucesso: false, erro: 'não encontrada' }), env: ENV })).rejects.toMatchObject({ status: 404 });
	});
});

describe('cancelar', () => {
	beforeEach(() => { Object.assign(mockDb.nf, { SITUACAO_NFSE: 'A', COD_VERIFICACAO_NFSE: CHAVE, NUMERO_NFSE: 123, NUMERO_RPS: 11 }); });

	test('cancela pela chave com a justificativa sem acento e marca C', async () => {
		const http = http1(200, { sucesso: true, enviado: true, situacao: 'cancelada', xml_cancelamento: '<canc>ç</canc>' });
		const r = await nfse.cancelar(500, { motivo: 1, justificativa: 'Erro na emissão do serviço' }, { http, env: ENV });
		expect(r).toMatchObject({ situacao: 'C' });
		const [url, opcoes] = http.mock.calls[0];
		expect(url).toBe(`https://sysnf.exemplo.com.br/api/v1/nfse/chave/${CHAVE}/cancelar?ambiente=homologacao`);
		expect(JSON.parse(opcoes.body)).toEqual({ motivo: 1, justificativa: 'Erro na emissao do servico' });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('C');
		expect(mockDb.xml[0].xml).toBe('<canc>&#231;</canc>');
	});

	test('mês fiscal fechado: 409 antes de chamar a prefeitura', async () => {
		travaFiscal.estado.fechado = true;
		const http = http1(200, {});
		await expect(nfse.cancelar(500, { justificativa: 'Erro na emissão do serviço' }, { http, env: ENV })).rejects.toMatchObject({ status: 409 });
		expect(http).not.toHaveBeenCalled();
		expect(mockDb.nf.SITUACAO_NFSE).toBe('A');
	});

	test('nota do IPM cancela pelo número da NFS-e', async () => {
		mockDb.nf.COD_VERIFICACAO_NFSE = 'ABC123';
		const http = http1(200, { sucesso: true, enviado: true, situacao: 'cancelada' });
		await nfse.cancelar(500, { justificativa: 'Duplicidade de nota fiscal' }, { http, env: ENV });
		expect(http.mock.calls[0][0]).toBe('https://sysnf.exemplo.com.br/api/v1/nfse/numero/07266363000112/123/cancelar?ambiente=homologacao');
	});

	test('justificativa curta, motivo inválido e nota não autorizada não chegam ao SysNF', async () => {
		const http = jest.fn();
		await expect(nfse.cancelar(500, { justificativa: 'curta' }, { http, env: ENV })).rejects.toMatchObject({ status: 422 });
		await expect(nfse.cancelar(500, { motivo: 5, justificativa: 'Justificativa com tamanho suficiente' }, { http, env: ENV })).rejects.toMatchObject({ status: 422 });
		mockDb.nf.SITUACAO_NFSE = 'P';
		await expect(nfse.cancelar(500, { justificativa: 'Justificativa com tamanho suficiente' }, { http, env: ENV })).rejects.toMatchObject({ status: 409 });
		mockDb.nf.SITUACAO_NFSE = 'C';
		await expect(nfse.cancelar(500, { justificativa: 'Justificativa com tamanho suficiente' }, { http, env: ENV })).rejects.toMatchObject({ status: 409, situacao: 'C' });
		expect(http).not.toHaveBeenCalled();
	});

	test('SysNF não confirma o cancelamento: continua autorizada', async () => {
		const http = http1(200, { sucesso: true, enviado: false, situacao: 'autorizada', aviso: 'envio bloqueado' });
		await expect(nfse.cancelar(500, { justificativa: 'Justificativa com tamanho suficiente' }, { http, env: ENV })).rejects.toMatchObject({ status: 422, situacao: 'A' });
		expect(mockDb.nf.SITUACAO_NFSE).toBe('A');
	});
});

describe('DANFSE', () => {
	beforeEach(() => { Object.assign(mockDb.nf, { SITUACAO_NFSE: 'A', COD_VERIFICACAO_NFSE: CHAVE, NUMERO_NFSE: 123 }); });

	test('PDF pela chave, origem local por padrão', async () => {
		const http = jest.fn(async () => respostaHttp(200, undefined, { tipo: 'application/pdf', buffer: Buffer.from('%PDF-1.7 conteudo') }));
		const r = await nfse.danfse(500, {}, { http, env: ENV });
		expect(http.mock.calls[0][0]).toBe(`https://sysnf.exemplo.com.br/api/v1/nfse/chave/${CHAVE}/pdf?origem=local&ambiente=homologacao`);
		expect(r.nome).toBe(`DANFSE_${CHAVE}.pdf`);
		expect(String(r.buffer.slice(0, 4))).toBe('%PDF');
		expect(r.origem).toBe('local');
	});

	test('origem inválida, nota não autorizada e resposta que não é PDF', async () => {
		await expect(nfse.danfse(500, { origem: 'x' }, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 422 });
		const http = jest.fn(async () => respostaHttp(200, undefined, { tipo: 'application/pdf', buffer: Buffer.from('<html>erro') }));
		await expect(nfse.danfse(500, {}, { http, env: ENV })).rejects.toMatchObject({ status: 502 });
		mockDb.nf.SITUACAO_NFSE = 'P';
		await expect(nfse.danfse(500, {}, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409 });
	});
});

describe('parte HTTP', () => {
	const resposta = () => {
		const r = { statusCode: 200, corpo: null, cabecalhos: {} };
		r.status = (s) => { r.statusCode = s; return r; };
		r.json = (c) => { r.corpo = c; return r; };
		r.setHeader = (k, v) => { r.cabecalhos[k] = v; };
		r.send = (c) => { r.corpo = c; return r; };
		return r;
	};
	const req = (extra = {}) => ({ userId: 9, params: { id: '500' }, query: {}, body: {}, ...extra });

	test('sem a permissão 033.20: 403 e nada é feito', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		for (const rota of ['previa', 'emitir', 'consultar', 'cancelar', 'danfse']) {
			const res = resposta();
			await ctrl[rota](req(), res);
			expect(res.statusCode).toBe(403);
			expect(res.corpo.permissao).toBe('033.20');
		}
		expect(banco.consultar).not.toHaveBeenCalled();
	});

	test('faturamento que o usuário não enxerga: 404; id inválido: 422', async () => {
		acoes.visivel.mockResolvedValueOnce(false);
		const res = resposta();
		await ctrl.emitir(req(), res);
		expect(res.statusCode).toBe(404);
		const ruim = resposta();
		await ctrl.emitir(req({ params: { id: 'abc' } }), ruim);
		expect(ruim.statusCode).toBe(422);
	});

	test('emitir: erro do serviço vira resposta com situação e lista de erros', async () => {
		mockDb.extra = { C_TRIB_NAC: '' };
		process.env.SYSNF_LIBERADO = 'S';
		try {
			const res = resposta();
			await ctrl.emitir(req(), res);
			expect(res.statusCode).toBe(422);
			expect(res.corpo.erros[0]).toMatch(/tributação nacional/);
			expect(auditoria.registrar).not.toHaveBeenCalled();
		} finally { delete process.env.SYSNF_LIBERADO; }
	});

	test('emitir em servidor sem SYSNF_LIBERADO: 503 e nada é gravado', async () => {
		const res = resposta();
		await ctrl.emitir(req(), res);
		expect(res.statusCode).toBe(503);
		expect(res.corpo.codigo).toBe('sysnf_nao_liberado');
		expect(mockDb.nf.SITUACAO_NFSE).toBe('N');
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('prévia: devolve a DPS', async () => {
		const res = resposta();
		await ctrl.previa(req(), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.pronto).toBe(true);
	});
});
