/*
 * NF-e e NFC-e pelo SysNF (services/fiscal/sysnf/nfe.js e controllers/fiscal/sysnf_nfe.js), sem banco e sem rede: banco em memória
 * (cad_nf, param_nfe, empresa, xml_fatur) e HTTP simulado por rotas. O montador do corpo (nfe_payload) tem testes próprios; aqui ele
 * é trocado por um simulado para exercitar só o fluxo: trava T, autorizada, rejeitada, denegada, pendente (nunca reenviada),
 * confirmação na SEFAZ antes de liberar a rejeição da NFC-e, ambiente, consulta, cancelamento, CCe, DANFE/XML e a parte HTTP.
 * Rodar: npx jest test/fiscal/sysnf_nfe.test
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
jest.mock('../../services/logistica/correios', () => ({ aposAutorizar: jest.fn(async () => {}) }));

const mockPayload = { erros: [], errosPagamento: [], montarErro: null };
jest.mock('../../services/fiscal/sysnf/nfe_payload', () => ({
	...jest.requireActual('../../services/fiscal/sysnf/nfe_payload'),
	conferirDados: jest.fn(() => mockPayload.erros),
	conferirPagamentos: jest.fn(() => mockPayload.errosPagamento),
	montarCorpo: jest.fn((dados) => {
		if (mockPayload.montarErro) throw new Error(mockPayload.montarErro);
		return { corpo: { modelo_teste: dados.modelo, numero: Number(dados.nf.NUMERO_NF), pagamentos: [] }, totais: { total: 10 } };
	}),
}));

const mockDb = { nf: {}, param: {}, empresa: {}, xml: [], xmlNfe: '', destinatario: {}, referencias: [], notaDebito: {}, itens: [], rastro: {} };
jest.mock('../../services/fiscal/sysnf/banco', () => {
	const norm = (s) => s.replace(/\s+/g, ' ');
	return {
		emTransacao: jest.fn(async (t, fn) => fn({})),
		consultar: jest.fn(async (sql) => {
			const s = norm(sql);
			if (/FROM teste_principal\.empresas/.test(s) && /SYSNF_URL/.test(s)) return [{ ...mockDb.empresa }];
			if (/SELECT CNPJ FROM teste_principal\.empresas/.test(s)) return [{ CNPJ: mockDb.empresa.CNPJ }];
			if (/SELECT \* FROM teste_principal\.empresas/.test(s)) return [{ ...mockDb.empresa }];
			if (/^SELECT N\.CODIGO, N\.FILIAL, N\.NUMERO_NF/.test(s)) return mockDb.nf.CODIGO ? [{ ...mockDb.nf }] : [];
			if (/^SELECT N\.\*, T\.NATUREZA/.test(s)) return mockDb.nf.CODIGO ? [{ ...mockDb.nf, NATUREZA: 'Venda', ENT_SAI_TRANSACAO: '1' }] : [];
			if (/FROM teste_principal\.param_nfe/.test(s)) return mockDb.param.FILIAL ? [{ ...mockDb.param }] : [];
			if (/^SELECT NOME FROM teste_publico\.municipios/.test(s)) return [{ NOME: 'Londrina' }];
			if (/FROM teste_publico\.cad_clie C/.test(s)) return [{ ...mockDb.destinatario }];
			if (/FROM teste_publico\.cad_forn F/.test(s)) return [];
			if (/dados_cliente_nfce/.test(s)) return [];
			if (/FROM teste_principal\.mvto_produtos MP/.test(s)) return mockDb.itens.map((i) => ({ ...i }));
			if (/INFORMAR_RASTREABILIDADE_VENDAS/.test(s)) { if (mockDb.rastro.erro) throw mockDb.rastro.erro; return [{ LIGADO: mockDb.rastro.ligado }]; }
			if (/FROM teste_principal\.mvto_produtos_rastreabilidade/.test(s)) return mockDb.rastro.linhas;
			if (/FROM teste_principal\.mvto_lotes_series M/.test(s)) return mockDb.rastro.lotes;
			if (/FROM teste_financeiro\.ct_receb CR/.test(s)) return [];
			if (/information_schema/.test(s)) return [{ ...mockDb.notaDebito.estrutura }];
			if (/SELECT (T\.|NULL AS )TIPO_NOTA_DEBITO, (T\.|NULL AS )TIPO_NOTA_CREDITO FROM teste_principal\.cad_nf/.test(s)) {
				return [{ TIPO_NOTA_DEBITO: /T\.TIPO_NOTA_DEBITO/.test(s) ? mockDb.notaDebito.tipo : null, TIPO_NOTA_CREDITO: /T\.TIPO_NOTA_CREDITO/.test(s) ? mockDb.notaDebito.credito : null }];
			}
			if (/fatur_refer FR JOIN teste_principal\.cad_nf D/.test(s)) return mockDb.notaDebito.referenciadas.map((r) => ({ ...r }));
			if (/fatur_refer/.test(s)) return mockDb.referencias.map((c) => ({ CHAVE_NFE: c }));
			if (/SELECT XML_NFE FROM teste_principal\.xml_fatur/.test(s)) return mockDb.xmlNfe ? [{ XML_NFE: mockDb.xmlNfe }] : [];
			if (/SELECT CODIGO FROM teste_principal\.xml_fatur/.test(s)) return mockDb.xml.length ? [{ CODIGO: 1 }] : [];
			throw new Error(`consulta não prevista: ${s.slice(0, 120)}`);
		}),
		executar: jest.fn(async (sql, repl) => {
			const s = norm(sql);
			const { nf } = mockDb;
			if (/UPDATE teste_principal\.cad_nf SET SITUACAO_NFE = 'T'/.test(s)) {
				if (!['N', 'R', ''].includes(nf.SITUACAO_NFE || 'N')) return 0;
				nf.SITUACAO_NFE = 'T'; return 1;
			}
			if (/UPDATE teste_principal\.cad_nf SET SITUACAO_NFE = :s, ULT_MOTIVO_NFE = :m WHERE CODIGO = :c AND SITUACAO_NFE IN/.test(s)) {
				if (!['T', 'P'].includes(nf.SITUACAO_NFE)) return 0;
				Object.assign(nf, { SITUACAO_NFE: repl.s, ULT_MOTIVO_NFE: repl.m }); return 1;
			}
			if (/UPDATE teste_principal\.cad_nf SET SITUACAO_NFE = 'P'/.test(s)) { Object.assign(nf, { SITUACAO_NFE: 'P', ULT_MOTIVO_NFE: repl.m }); if (repl.chave) nf.CHAVE_NFE = repl.chave; return 1; }
			if (/UPDATE teste_principal\.cad_nf SET SITUACAO_NFE = 'C'/.test(s)) { Object.assign(nf, { SITUACAO_NFE: 'C', ULT_MOTIVO_NFE: repl.m }); return 1; }
			if (/xml_fatur/.test(s)) { mockDb.xml.push({ sql: s, ...repl }); return 1; }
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
const ctrlNota = require('../../controllers/fiscal/sysnf_nfe');

const { nfe, nfce } = sysnf;
const ENV = { SYSNF_LIBERADO: 'S' };
const URL = 'https://sysnf.exemplo.com.br';
const AGORA = new Date('2026-12-07T15:30:00Z');
const CNPJ = '07266363000112';
/** Chave de 44 dígitos do emitente CNPJ, série 1, número 1034. */
const CHAVE = `41261207266363000112${'55'}001${String(1034).padStart(9, '0')}1123456780`;
const CHAVE_OUTRO_NUMERO = `41261207266363000112${'55'}001${String(77).padStart(9, '0')}1123456780`;
const XML = '<nfeProc><NFe>é</NFe></nfeProc>';

function respostaHttp(status, corpo, { tipo = 'application/json', buffer } = {}) {
	return {
		ok: status >= 200 && status < 300, status,
		headers: { get: (k) => ({ 'content-type': tipo }[String(k).toLowerCase()] || null) },
		text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)),
		buffer: async () => buffer || Buffer.from('%PDF-1.4'),
	};
}
/** HTTP simulado: lista de [método, expressão da URL, resposta | função]. Chamada fora da lista é registrada e derruba o teste. */
let naoPrevistas = [];
function rotas(lista) {
	const usadas = [];
	const http = jest.fn(async (url, op) => {
		const metodo = (op && op.method) || 'GET';
		const i = lista.findIndex(([m, re], k) => m === metodo && re.test(url) && !usadas.includes(k));
		if (i < 0) { naoPrevistas.push(`${metodo} ${url}`); throw Object.assign(new Error('rota não prevista'), { code: 'ENOTFOUND' }); }
		usadas.push(i);
		const r = lista[i][2];
		return typeof r === 'function' ? r(url, op) : r;
	});
	return http;
}
const ambienteOk = ['GET', /\/api\/v1\/emitentes\/\d+\/nfce$/, respostaHttp(200, { ambiente: 'homologacao' })];
const xmlOk = ['GET', /\/xml$/, respostaHttp(200, undefined, { tipo: 'application/xml', buffer: Buffer.from(XML) })];
const autorizadaNfe = (extra = {}) => ({ sucesso: true, situacao: 'autorizada', chave_acesso: CHAVE, protocolo: '141260000000001', ...extra });
const corpoDe = (http, i = 0) => JSON.parse(http.mock.calls[i][1].body);

beforeEach(() => {
	process.env.SYSNF_TOKEN = 'fk_APLICACAO_SEGREDO'; // token da aplicação: .env do servidor
	jest.clearAllMocks();
	naoPrevistas = [];
	Object.assign(mockPayload, { erros: [], errosPagamento: [], montarErro: null });
	helper.verificarPermissao.mockResolvedValue(true);
	acoes.visivel.mockResolvedValue(true);
	Object.assign(mockDb, {
		nf: { CODIGO: 700, FILIAL: 1, NUMERO_NF: 1034, SITUACAO_NFE: 'N', CHAVE_NFE: '', SERIE_NUM: '1', MODELO: '55', CLI_FOR: 'C', CODIGO_CLI_FOR: 9 },
		param: { FILIAL: 1, AMBIENTE: 2 },
		empresa: {
			FILIAL: 1, CNPJ: '07.266.363/0001-12', REGIME_TRIBUT: 'S', COD_CIDADE_IBGE: 4113700, SYSNF_URL: URL,
			SYSNF_TOKEN_EMITENTE: 'et_EMITENTE_SEGREDO', SYSNF_TIPOS: 'nfse,nfce,nfe',
		},
		xml: [], xmlNfe: '', destinatario: { documento: '12345678000195', nome: 'Cliente' },
		referencias: [], notaDebito: { estrutura: { coluna: 0, tabela: 0 }, tipo: null, referenciadas: [] },
	});
});
afterEach(() => { expect(naoPrevistas).toEqual([]); });

const nfceNota = () => { mockDb.nf.MODELO = '65'; mockDb.nf.SERIE_NUM = '1'; };

describe('emitir NF-e', () => {
	test('autorizada: trava, envia com Idempotency-Key, grava cad_nf e guarda o XML só com ASCII', async () => {
		const http = rotas([ambienteOk, ['POST', /\/api\/v1\/nfe\/emitir$/, respostaHttp(200, autorizadaNfe())], xmlOk]);
		const r = await nfe.emitir(700, { http, env: ENV, agora: AGORA });

		expect(r).toMatchObject({ situacao: 'A', numero: 1034, serie: '1', chave_acesso: CHAVE, protocolo: '141260000000001', ambiente: 'homologacao', xml_gravado: true });
		expect(mockDb.nf).toMatchObject({ SITUACAO_NFE: 'A', CHAVE_NFE: CHAVE, PROTOCOLO_NFE: 141260000000001, EMISSAO_NFE: 1, AMBIENTE_NFE: 2, DATA_EMISSAO: '2026-12-07' });
		expect(mockDb.xml).toHaveLength(1);
		expect(mockDb.xml[0].xml).toBe('<nfeProc><NFe>&#233;</NFe></nfeProc>');

		const emissao = http.mock.calls.find(([u]) => /nfe\/emitir$/.test(u));
		expect(emissao[0]).toBe(`${URL}/api/v1/nfe/emitir`);
		expect(emissao[1].headers['Idempotency-Key']).toBe('sax-1-700-1034');
		expect(corpoDe({ mock: { calls: [emissao] } })).toMatchObject({ modelo_teste: '55', numero: 1034 });
	});

	test('autorizada: pede a etiqueta dos Correios sem esperar por ela', async () => {
		const correios = require('../../services/logistica/correios');
		correios.aposAutorizar.mockImplementationOnce(() => new Promise(() => {})); // Correios que nunca respondem
		const http = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(200, autorizadaNfe())], xmlOk]);
		await expect(nfe.emitir(700, { http, env: ENV, agora: AGORA })).resolves.toMatchObject({ situacao: 'A' });
		expect(correios.aposAutorizar).toHaveBeenCalledTimes(1);
		expect(correios.aposAutorizar.mock.calls[0][0]).toBe(700);
	});

	test('rejeitada: não pede a etiqueta dos Correios', async () => {
		const correios = require('../../services/logistica/correios');
		const recusa = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(400, { sucesso: false, situacao: 'rejeitada', cStat: '539', mensagem: 'x', erros: [] })]]);
		await expect(nfe.emitir(700, { http: recusa, env: ENV, agora: AGORA })).rejects.toMatchObject({ situacao: 'R' });
		expect(correios.aposAutorizar).not.toHaveBeenCalled();
	});

	test('ambiente de produção só quando param_nfe.AMBIENTE = 1 (e o emitente também estiver em produção)', async () => {
		mockDb.param.AMBIENTE = 1;
		const http = rotas([['GET', /\/emitentes\/\d+\/nfce$/, respostaHttp(200, { ambiente: 'producao' })], ['POST', /nfe\/emitir$/, respostaHttp(200, autorizadaNfe())], xmlOk]);
		const r = await nfe.emitir(700, { http, env: ENV, agora: AGORA });
		expect(r.ambiente).toBe('producao');
		expect(mockDb.nf.AMBIENTE_NFE).toBe(1);
	});

	test('ambiente do emitente diferente do param_nfe: 409 e nada é travado nem enviado', async () => {
		const http = rotas([['GET', /\/emitentes\/\d+\/nfce$/, respostaHttp(200, { ambiente: 'producao' })]]);
		await expect(nfe.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409, codigo: 'ambiente_divergente' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('N');
	});

	test('rejeitada pela SEFAZ (400): o faturamento volta a poder emitir (R)', async () => {
		const http = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(400, { sucesso: false, situacao: 'rejeitada', cStat: '539', mensagem: 'Duplicidade de NF-e', erros: [{ codigo: '539', descricao: 'Duplicidade' }] })]]);
		await expect(nfe.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, situacao: 'R' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('R');
		expect(mockDb.nf.ULT_MOTIVO_NFE).toMatch(/539/);

		const outra = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(200, autorizadaNfe())], xmlOk]);
		await expect(nfe.emitir(700, { http: outra, env: ENV, agora: AGORA })).resolves.toMatchObject({ situacao: 'A' });
	});

	test('denegada: grava D e não pode emitir de novo', async () => {
		const http = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(400, { sucesso: false, situacao: 'denegada', chave_acesso: CHAVE, protocolo: '141', mensagem: 'Irregularidade fiscal do destinatário' })]]);
		await expect(nfe.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, situacao: 'D' });
		expect(mockDb.nf).toMatchObject({ SITUACAO_NFE: 'D', CHAVE_NFE: CHAVE });
		await expect(nfe.emitir(700, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409 });
	});

	test('202 pendente: fica P com a chave e nunca é reenviada sem consultar', async () => {
		const http = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(202, { sucesso: false, situacao: 'pendente', chave_acesso: CHAVE })]]);
		await expect(nfe.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P', chave_acesso: CHAVE });
		expect(mockDb.nf).toMatchObject({ SITUACAO_NFE: 'P', CHAVE_NFE: CHAVE });

		const outra = jest.fn();
		await expect(nfe.emitir(700, { http: outra, env: ENV })).rejects.toMatchObject({ status: 409 });
		expect(outra).not.toHaveBeenCalled();
	});

	test('sem resposta (rede) e 5xx: pendente (P), nunca liberada', async () => {
		const rede = rotas([ambienteOk, ['POST', /nfe\/emitir$/, () => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); }]]);
		await expect(nfe.emitir(700, { http: rede, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('P');

		mockDb.nf.SITUACAO_NFE = 'N';
		const cinco = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(500, { sucesso: false, erro: 'falha interna' })]]);
		await expect(nfe.emitir(700, { http: cinco, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('P');
	});

	test('422 de tributos inválidos (antes de enviar): volta ao estado anterior', async () => {
		const http = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(422, { sucesso: false, erro: 'Tributos inválidos', codigo: 'tributos_invalidos' })]]);
		await expect(nfe.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, situacao: 'N' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('N');
	});

	test('autorizada sem chave de acesso: fica pendente e manda consultar', async () => {
		const http = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(200, { sucesso: true, situacao: 'autorizada' })]]);
		await expect(nfe.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409, situacao: 'P' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('P');
	});

	test('número já utilizado (409) com chave: confere na SEFAZ e, se autorizada, grava', async () => {
		const http = rotas([
			ambienteOk,
			['POST', /nfe\/emitir$/, respostaHttp(409, { sucesso: false, codigo: 'numero_ja_utilizado', chave_acesso: CHAVE })],
			['GET', /\/api\/v1\/nfe\/\d{44}\?sefaz=1$/, respostaHttp(200, { situacao: 'autorizada', protocolo: '141', sefaz: { cStat: '100', situacao: 'autorizada' } })],
			xmlOk,
		]);
		const r = await nfe.emitir(700, { http, env: ENV, agora: AGORA });
		expect(r).toMatchObject({ situacao: 'A', chave_acesso: CHAVE });
		expect(mockDb.nf.SITUACAO_NFE).toBe('A');
	});

	test('número já utilizado sem chave: pendente', async () => {
		const http = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(409, { sucesso: false, codigo: 'numero_ja_utilizado' })]]);
		await expect(nfe.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409, situacao: 'P' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('P');
	});

	test('situações que não permitem emitir: nada é enviado', async () => {
		for (const situacao of ['A', 'C', 'T', 'P', 'D']) {
			mockDb.nf.SITUACAO_NFE = situacao;
			const http = jest.fn();
			await expect(nfe.emitir(700, { http, env: ENV })).rejects.toMatchObject({ status: 409 });
			expect(http).not.toHaveBeenCalled();
		}
		mockDb.nf.SITUACAO_NFE = 'N'; mockDb.nf.CHAVE_NFE = CHAVE;
		await expect(nfe.emitir(700, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/já possui NF-e/) });
	});

	test('travar: duas emissões simultâneas, só uma passa', async () => {
		const http = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(200, autorizadaNfe())], xmlOk]);
		const lerTravada = { ...mockDb.nf, SITUACAO_NFE: 'N' };
		banco.consultar.mockImplementationOnce(async () => [{ ...lerTravada }]); // leitura do cabeçalho vê "N"
		mockDb.nf.SITUACAO_NFE = 'T'; // mas outra emissão já travou antes do UPDATE
		await expect(nfe.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409 });
		expect(http.mock.calls.some(([u]) => /nfe\/emitir$/.test(u))).toBe(false);
	});

	test('servidor sem SYSNF_LIBERADO: 503 e nada trava', async () => {
		const http = jest.fn();
		await expect(nfe.emitir(700, { http, env: {}, agora: AGORA })).rejects.toMatchObject({ status: 503, codigo: 'sysnf_nao_liberado' });
		expect(http).not.toHaveBeenCalled();
		expect(mockDb.nf.SITUACAO_NFE).toBe('N');
	});

	test('empresa sem NF-e habilitada, sem token da aplicação ou sem emitente: 409', async () => {
		mockDb.empresa.SYSNF_TIPOS = 'nfse,nfce';
		await expect(nfe.emitir(700, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/não está habilitada/) });
		mockDb.empresa.SYSNF_TIPOS = 'nfe'; delete process.env.SYSNF_TOKEN;
		await expect(nfe.emitir(700, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/token da aplicação/) });
		process.env.SYSNF_TOKEN = 'fk_x'; mockDb.empresa.SYSNF_TOKEN_EMITENTE = null;
		await expect(nfe.emitir(700, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/emitente/) });
	});

	test('cadastro incompleto ou pagamentos que não fecham: 422 com a lista, sem travar nem enviar', async () => {
		mockPayload.erros = ['Item 1: NCM ausente.'];
		const http = jest.fn();
		await expect(nfe.emitir(700, { http, env: ENV })).rejects.toMatchObject({ status: 422, erros: ['Item 1: NCM ausente.'] });
		mockPayload.erros = []; mockPayload.errosPagamento = ['Pagamentos (9,00) diferentes do total (10,00).'];
		await expect(nfe.emitir(700, { http, env: ENV })).rejects.toMatchObject({ status: 422, erros: [expect.stringMatching(/diferentes do total/)] });
		mockPayload.errosPagamento = []; mockPayload.montarErro = 'item sem NCM';
		await expect(nfe.emitir(700, { http, env: ENV })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/item sem NCM/) });
		expect(http).not.toHaveBeenCalled();
		expect(mockDb.nf.SITUACAO_NFE).toBe('N');
	});

	test('série de outro modelo e faturamento inexistente', async () => {
		mockDb.nf.MODELO = '65';
		await expect(nfe.emitir(700, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/modelo 55/) });
		mockDb.nf = {};
		await expect(nfe.emitir(999, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 404 });
	});

	test('token recusado pelo SysNF vira 502 (não 401 do MaestriaTech) e o erro não leva os tokens da empresa', async () => {
		const http = rotas([ambienteOk, ['POST', /nfe\/emitir$/, respostaHttp(401, { sucesso: false, erro: 'Token inválido' })]]);
		const e = await nfe.emitir(700, { http, env: ENV, agora: AGORA }).catch((x) => x);
		expect(e.status).toBe(502);
		expect(JSON.stringify({ message: e.message, ...e })).not.toMatch(/SEGREDO/);
		expect(mockDb.nf.SITUACAO_NFE).toBe('N');
	});
});

describe('emitir NFC-e', () => {
	beforeEach(nfceNota);

	test('autorizada: envia para /api/v1/emitir e grava', async () => {
		const http = rotas([ambienteOk, ['POST', /\/api\/v1\/emitir$/, respostaHttp(200, { sucesso: true, situacao: 'autorizada', chave_acesso: CHAVE, protocolo: '1412' })], xmlOk]);
		const r = await nfce.emitir(700, { http, env: ENV, agora: AGORA });
		expect(r).toMatchObject({ situacao: 'A', chave_acesso: CHAVE });
		expect(http.mock.calls.some(([u]) => u === `${URL}/api/v1/emitir`)).toBe(true);
		expect(http.mock.calls.some(([u]) => /\/api\/v1\/nfce\/\d{44}\/xml$/.test(u))).toBe(true);
		expect(mockDb.nf.SITUACAO_NFE).toBe('A');
	});

	test('"rejeitado" mas a SEFAZ autorizou: conclui como autorizada (não libera o número)', async () => {
		const http = rotas([
			ambienteOk,
			['POST', /\/api\/v1\/emitir$/, respostaHttp(400, { sucesso: false, situacao: 'rejeitado', chave_acesso: CHAVE, mensagem: 'Falha de comunicação' })],
			['GET', /\/consultar-sefaz\?chave=\d{44}/, respostaHttp(200, { situacao: 'autorizada', protocolo: '1412' })],
			xmlOk,
		]);
		const r = await nfce.emitir(700, { http, env: ENV, agora: AGORA });
		expect(r.situacao).toBe('A');
		expect(mockDb.nf.SITUACAO_NFE).toBe('A');
	});

	test('"rejeitado" e a SEFAZ não conhece a chave (cStat 217): só então libera (R)', async () => {
		const http = rotas([
			ambienteOk,
			['POST', /\/api\/v1\/emitir$/, respostaHttp(400, { sucesso: false, situacao: 'rejeitado', chave_acesso: CHAVE, mensagem: 'Rejeição 391' })],
			['GET', /\/consultar-sefaz/, respostaHttp(200, { sefaz: { cStat: '217', xMotivo: 'NFe nao consta na base' } })],
		]);
		await expect(nfce.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, situacao: 'R' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('R');
	});

	test('"rejeitado" e a consulta não é conclusiva (erro de rede): fica pendente, não libera', async () => {
		const http = rotas([
			ambienteOk,
			['POST', /\/api\/v1\/emitir$/, respostaHttp(400, { sucesso: false, situacao: 'rejeitado', chave_acesso: CHAVE })],
			['GET', /\/consultar-sefaz/, () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); }],
		]);
		await expect(nfce.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P', chave_acesso: CHAVE });
		expect(mockDb.nf).toMatchObject({ SITUACAO_NFE: 'P', CHAVE_NFE: CHAVE });
	});

	test('"rejeitado" sem chave para conferir: pendente', async () => {
		const http = rotas([ambienteOk, ['POST', /\/api\/v1\/emitir$/, respostaHttp(400, { sucesso: false, situacao: 'rejeitado', mensagem: 'erro' })]]);
		await expect(nfce.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('P');
	});

	test('"rejeitado" e a SEFAZ diz pendente/outra coisa: pendente com a chave', async () => {
		const http = rotas([
			ambienteOk,
			['POST', /\/api\/v1\/emitir$/, respostaHttp(400, { sucesso: false, situacao: 'rejeitado', chave_acesso: CHAVE })],
			['GET', /\/consultar-sefaz/, respostaHttp(200, { situacao: 'pendente' })],
		]);
		await expect(nfce.emitir(700, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409, situacao: 'P' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('P');
	});

	test('série de modelo 55 não emite como NFC-e', async () => {
		mockDb.nf.MODELO = '55';
		await expect(nfce.emitir(700, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/modelo 65/) });
	});
});

describe('prévia', () => {
	test('devolve o corpo sem enviar nada nem travar', async () => {
		const r = await nfe.previa(700);
		expect(r).toMatchObject({ pronto: true, erros: [], ambiente: 'homologacao', numero: 1034, serie: '1' });
		expect(r.corpo).toMatchObject({ modelo_teste: '55' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('N');
	});

	test('com problema: pronto false e sem corpo', async () => {
		mockPayload.erros = ['Item 1: NCM ausente.'];
		const r = await nfe.previa(700);
		expect(r).toMatchObject({ pronto: false, corpo: null });
	});
});

describe('espelho', () => {
	const pdf = respostaHttp(200, undefined, { tipo: 'application/pdf', buffer: Buffer.from('%PDF-1.7 x') });
	const xml = respostaHttp(200, undefined, { tipo: 'application/xml', buffer: Buffer.from('<NFe xmlns="x"></NFe>') });

	test('PDF e XML com o corpo da emissão, sem travar nem gravar, em qualquer situação', async () => {
		for (const situacao of ['N', 'R', 'P', 'A', 'C']) {
			mockDb.nf.SITUACAO_NFE = situacao;
			const http = rotas([['POST', /\/api\/v1\/nfe\/espelho\?formato=pdf&orientacao=paisagem$/, pdf], ['POST', /\/api\/v1\/nfe\/espelho\?formato=xml$/, xml]]);
			const r = await nfe.espelho(700, { formato: 'pdf', orientacao: 'paisagem', http, env: ENV });
			expect(r).toMatchObject({ nome: 'Espelho_NFe_1_1034.pdf', numero: 1034 });
			expect(corpoDe(http)).toMatchObject({ numero: 1034, modelo_teste: '55' });
			expect((await nfe.espelho(700, { formato: 'xml', http, env: ENV })).nome).toBe('Espelho_NFe_1_1034.xml');
			expect(mockDb.nf.SITUACAO_NFE).toBe(situacao);
		}
		expect(banco.executar).not.toHaveBeenCalled();
	});

	test('recusas antes de chamar o SysNF', async () => {
		const http = jest.fn();
		const op = { http, env: ENV };
		await expect(nfe.espelho(700, { ...op, formato: 'html' })).rejects.toMatchObject({ status: 422 });
		mockPayload.erros = ['Item 1: NCM ausente.'];
		await expect(nfe.espelho(700, op)).rejects.toMatchObject({ status: 422, erros: ['Item 1: NCM ausente.'] });
		mockPayload.erros = [];
		mockDb.nf.ORIGEM = 'T';
		await expect(nfe.espelho(700, op)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/terceiros/) });
		mockDb.nf.ORIGEM = 'P';
		await expect(nfe.espelho(700, { http, env: {} })).rejects.toMatchObject({ status: 503 });
		mockDb.empresa.SYSNF_TIPOS = 'nfse';
		await expect(nfe.espelho(700, op)).rejects.toMatchObject({ status: 409 });
		nfceNota();
		await expect(nfce.espelho(700, op)).rejects.toMatchObject({ status: 422 });
		expect(http).not.toHaveBeenCalled();
	});

	test('SysNF sem a rota, erro de dados e resposta que não é o arquivo', async () => {
		const com = (resposta, formato = 'pdf') => nfe.espelho(700, { formato, http: rotas([['POST', /espelho/, resposta]]), env: ENV });
		await expect(com(respostaHttp(405, undefined))).rejects.toMatchObject({ status: 409, codigo: 'sysnf_sem_espelho' });
		await expect(com(respostaHttp(422, { sucesso: false, codigo: 'tributos_invalidos', erro: 'Dados da NF-e inválidos.', erros: ['Item 1: CFOP 1102.', { mensagem: 'Item 2: CST.' }] }))).rejects.toMatchObject({ status: 422, codigo: 'tributos_invalidos', message: 'Dados da NF-e inválidos. Item 1: CFOP 1102. Item 2: CST.' });
		await expect(com(respostaHttp(200, undefined, { tipo: 'application/pdf', buffer: Buffer.from('<html>') }))).rejects.toMatchObject({ status: 502 });
		await expect(com(respostaHttp(200, undefined, { tipo: 'application/xml', buffer: Buffer.from('<erro/>') }), 'xml')).rejects.toMatchObject({ status: 502 });
	});
});

describe('consultar', () => {
	const sefazNfe = (cstat, situacao, extra = {}) => ['GET', /\/api\/v1\/nfe\/\d{44}\?sefaz=1$/, respostaHttp(200, { situacao, protocolo: '141', sefaz: { cStat: cstat, situacao, xMotivo: 'motivo' }, ...extra })];

	test('pendente autorizada na SEFAZ: completa os dados e guarda o XML', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFE: 'P', CHAVE_NFE: CHAVE });
		const http = rotas([sefazNfe('100', 'autorizada'), xmlOk]);
		const r = await nfe.consultar(700, { http, env: ENV, agora: AGORA });
		expect(r).toMatchObject({ situacao: 'A', situacao_sefaz: 'autorizada', atualizado: true, chave_acesso: CHAVE });
		expect(mockDb.nf).toMatchObject({ SITUACAO_NFE: 'A', CHAVE_NFE: CHAVE, PROTOCOLO_NFE: 141 });
		expect(mockDb.xml).toHaveLength(1);
	});

	test('autorizada que já está A: nada muda', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFE: 'A', CHAVE_NFE: CHAVE });
		const r = await nfe.consultar(700, { http: rotas([sefazNfe('100', 'autorizada')]), env: ENV, agora: AGORA });
		expect(r).toMatchObject({ situacao: 'A', atualizado: false });
	});

	test('cancelada e denegada na SEFAZ viram C e D', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFE: 'A', CHAVE_NFE: CHAVE });
		const c = await nfe.consultar(700, { http: rotas([sefazNfe('101', 'cancelada')]), env: ENV });
		expect(c).toMatchObject({ situacao: 'C', atualizado: true });
		expect(mockDb.nf.SITUACAO_NFE).toBe('C');

		Object.assign(mockDb.nf, { SITUACAO_NFE: 'P', CHAVE_NFE: CHAVE });
		const d = await nfe.consultar(700, { http: rotas([sefazNfe('301', 'denegada')]), env: ENV });
		expect(d).toMatchObject({ situacao: 'D', atualizado: true });
	});

	test('217 (a SEFAZ não conhece a chave) libera a emissão que estava pendente', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFE: 'P', CHAVE_NFE: CHAVE });
		const r = await nfe.consultar(700, { http: rotas([['GET', /sefaz=1$/, respostaHttp(200, { sefaz: { cStat: '217', xMotivo: 'não consta' } })]]), env: ENV });
		expect(r).toMatchObject({ situacao: 'R', situacao_sefaz: 'nao_consta', atualizado: true });
		expect(mockDb.nf.SITUACAO_NFE).toBe('R');
	});

	test('sem confirmação: continua pendente', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFE: 'P', CHAVE_NFE: CHAVE });
		const r = await nfe.consultar(700, { http: rotas([sefazNfe('', 'pendente')]), env: ENV });
		expect(r).toMatchObject({ situacao: 'P', atualizado: false });
		expect(mockDb.nf.SITUACAO_NFE).toBe('P');
	});

	test('faturamento sem chave: chave informada precisa ser do emitente e do número da nota', async () => {
		mockDb.nf.SITUACAO_NFE = 'P';
		await expect(nfe.consultar(700, { chave: '123', http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/44 dígitos/) });
		await expect(nfe.consultar(700, { chave: CHAVE.replace(CNPJ, '11111111000111'), http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/outro emitente/) });
		await expect(nfe.consultar(700, { chave: CHAVE_OUTRO_NUMERO, http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/outro número/) });
		await expect(nfe.consultar(700, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/não tem a chave/) });

		const r = await nfe.consultar(700, { chave: CHAVE, http: rotas([sefazNfe('100', 'autorizada'), xmlOk]), env: ENV, agora: AGORA });
		expect(r).toMatchObject({ situacao: 'A', chave_acesso: CHAVE });
		expect(mockDb.nf.CHAVE_NFE).toBe(CHAVE);
	});

	test('NFC-e sem chave: recupera pela consulta por número e série', async () => {
		nfceNota(); mockDb.nf.SITUACAO_NFE = 'P';
		const http = rotas([
			['GET', /\/api\/v1\/consultar\?numero=1034&serie=1&cnpj=07266363000112$/, respostaHttp(200, { chave_acesso: CHAVE })],
			['GET', /\/consultar-sefaz\?chave=\d{44}&cnpj=07266363000112$/, respostaHttp(200, { situacao: 'autorizada', protocolo: '1412' })],
			xmlOk,
		]);
		const r = await nfce.consultar(700, { http, env: ENV, agora: AGORA });
		expect(r).toMatchObject({ situacao: 'A', chave_acesso: CHAVE });
		expect(mockDb.nf.CHAVE_NFE).toBe(CHAVE);
	});

	test('NFC-e que o SysNF não conhece (404): 422 pedindo a chave', async () => {
		nfceNota(); mockDb.nf.SITUACAO_NFE = 'P';
		const http = rotas([['GET', /\/api\/v1\/consultar\?numero/, respostaHttp(404, { sucesso: false, erro: 'não encontrada' })]]);
		await expect(nfce.consultar(700, { http, env: ENV })).rejects.toMatchObject({ status: 422 });
	});
});

describe('cancelar', () => {
	beforeEach(() => { Object.assign(mockDb.nf, { SITUACAO_NFE: 'A', CHAVE_NFE: CHAVE }); });
	const JUST = 'Erro na emissão da nota fiscal';

	test('NF-e: cancela pela chave com a justificativa sem acento, marca C e guarda o XML do evento', async () => {
		const http = rotas([['POST', /\/api\/v1\/nfe\/\d{44}\/cancelar$/, respostaHttp(200, { sucesso: true, situacao: 'cancelada', protocolo: '141', xml_cancelamento: '<evento>ç</evento>' })]]);
		const r = await nfe.cancelar(700, { justificativa: JUST }, { http, env: ENV });
		expect(r).toMatchObject({ situacao: 'C', chave_acesso: CHAVE });
		expect(corpoDe(http)).toEqual({ justificativa: 'Erro na emissao da nota fiscal' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('C');
		expect(mockDb.xml[0].xml).toBe('<evento>&#231;</evento>');
	});

	test('mês fiscal fechado: 409 antes de chamar a SEFAZ, e a nota continua autorizada', async () => {
		travaFiscal.estado.fechado = true;
		const http = rotas([]);
		await expect(nfe.cancelar(700, { justificativa: JUST }, { http, env: ENV })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Mês fiscal fechado/) });
		expect(http).not.toHaveBeenCalled();
		expect(mockDb.nf.SITUACAO_NFE).toBe('A');
	});

	test('NFC-e: cancela pelo número com CNPJ e série', async () => {
		nfceNota();
		const http = rotas([['POST', /\/api\/v1\/cancelar\/1034$/, respostaHttp(200, { sucesso: true, situacao: 'cancelada' })]]);
		await nfce.cancelar(700, { justificativa: JUST }, { http, env: ENV });
		expect(corpoDe(http)).toEqual({ justificativa: 'Erro na emissao da nota fiscal', empresa_cnpj: CNPJ, serie: '1' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('C');
	});

	test('justificativa curta e nota que não está autorizada não chegam ao SysNF', async () => {
		const http = jest.fn();
		await expect(nfe.cancelar(700, { justificativa: 'curta' }, { http, env: ENV })).rejects.toMatchObject({ status: 422 });
		mockDb.nf.SITUACAO_NFE = 'P';
		await expect(nfe.cancelar(700, { justificativa: JUST }, { http, env: ENV })).rejects.toMatchObject({ status: 409 });
		mockDb.nf.SITUACAO_NFE = 'C';
		await expect(nfe.cancelar(700, { justificativa: JUST }, { http, env: ENV })).rejects.toMatchObject({ status: 409, situacao: 'C' });
		expect(http).not.toHaveBeenCalled();
	});

	test('o SysNF não confirma o cancelamento: continua autorizada', async () => {
		const http = rotas([['POST', /cancelar$/, respostaHttp(200, { sucesso: true, situacao: 'autorizada', aviso: 'prazo vencido' })]]);
		await expect(nfe.cancelar(700, { justificativa: JUST }, { http, env: ENV })).rejects.toMatchObject({ status: 422, situacao: 'A' });
		expect(mockDb.nf.SITUACAO_NFE).toBe('A');
	});
});

describe('carta de correção', () => {
	const TEXTO = 'Corrigir o endereco de entrega do destinatario';

	test('NF-e autorizada: grava os campos da CCe e o XML da carta', async () => {
		Object.assign(mockDb.nf, { SITUACAO_NFE: 'A', CHAVE_NFE: CHAVE });
		const http = rotas([['POST', /\/api\/v1\/nfe\/\d{44}\/cce$/, respostaHttp(200, { sucesso: true, sequencia: 2, protocolo: '1410', xml_evento: '<cce>é</cce>' })]]);
		const r = await nfe.corrigir(700, { correcao: TEXTO }, { http, env: ENV, agora: AGORA });
		expect(r).toMatchObject({ sequencia: 2, protocolo: '1410' });
		expect(mockDb.nf).toMatchObject({ SEQ_CCE_NFE: 2, PROTOCOLO_CCE_NFE: 1410, DATA_CCE_NFE: '2026-12-07', HORA_CCE_NFE: '12:30:00', MOTIVO_CCE_NFE: TEXTO });
		expect(mockDb.xml.some((x) => x.xml === '<cce>&#233;</cce>')).toBe(true);
	});

	test('NFC-e não tem CCe; texto curto e nota não autorizada são recusados', async () => {
		nfceNota(); mockDb.nf.SITUACAO_NFE = 'A';
		await expect(nfce.corrigir(700, { correcao: TEXTO }, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 422 });
		mockDb.nf.MODELO = '55';
		await expect(nfe.corrigir(700, { correcao: 'curta' }, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 422 });
		mockDb.nf.SITUACAO_NFE = 'P';
		await expect(nfe.corrigir(700, { correcao: TEXTO }, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409 });
	});
});

describe('DANFE e XML', () => {
	beforeEach(() => { Object.assign(mockDb.nf, { SITUACAO_NFE: 'A', CHAVE_NFE: CHAVE }); });

	test('PDF da NF-e com formato e canhoto', async () => {
		const http = rotas([['GET', /\/api\/v1\/nfe\/\d{44}\/pdf\?formato=paisagem&canhoto=0$/, respostaHttp(200, undefined, { tipo: 'application/pdf', buffer: Buffer.from('%PDF-1.7 x') })]]);
		const r = await nfe.pdf(700, { formato: 'paisagem', canhoto: '0' }, { http, env: ENV });
		expect(r.nome).toBe(`DANFE_${CHAVE}.pdf`);
		expect(String(r.buffer.slice(0, 4))).toBe('%PDF');
	});

	test('PDF da NFC-e (DANFCE) sem parâmetros de formato', async () => {
		nfceNota();
		const http = rotas([['GET', /\/api\/v1\/nfce\/\d{44}\/pdf$/, respostaHttp(200, undefined, { tipo: 'application/pdf', buffer: Buffer.from('%PDF-1.7 x') })]]);
		const r = await nfce.pdf(700, {}, { http, env: ENV });
		expect(r.nome).toBe(`DANFCE_${CHAVE}.pdf`);
	});

	test('resposta que não é PDF e nota não autorizada', async () => {
		const http = rotas([['GET', /pdf/, respostaHttp(200, undefined, { tipo: 'application/pdf', buffer: Buffer.from('<html>erro') })]]);
		await expect(nfe.pdf(700, {}, { http, env: ENV })).rejects.toMatchObject({ status: 502 });
		mockDb.nf.SITUACAO_NFE = 'P';
		await expect(nfe.pdf(700, {}, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409 });
	});

	test('XML: usa o guardado em xml_fatur e só vai ao SysNF se não houver', async () => {
		mockDb.xmlNfe = '<nfeProc>local</nfeProc>';
		const sem = jest.fn();
		const r = await nfe.xml(700, { http: sem, env: ENV });
		expect(r.buffer.toString()).toBe('<nfeProc>local</nfeProc>');
		expect(r.nome).toBe(`${CHAVE}.xml`);
		expect(sem).not.toHaveBeenCalled();

		mockDb.xmlNfe = '';
		const http = rotas([['GET', /\/api\/v1\/nfe\/\d{44}\/xml$/, respostaHttp(200, undefined, { tipo: 'application/xml', buffer: Buffer.from(XML) })]]);
		const r2 = await nfe.xml(700, { http, env: ENV });
		expect(r2.buffer.toString()).toBe(XML);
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
	const req = (extra = {}) => ({ userId: 9, params: { id: '700' }, query: {}, body: {}, ...extra });
	const ACOES = ['previa', 'emitir', 'consultar', 'cancelar', 'corrigir', 'pdf', 'xml'];

	test('sem a permissão 033.20: 403 e nada é feito, em NF-e e NFC-e', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		for (const c of [ctrlNota.nfe, ctrlNota.nfce]) {
			for (const acao of ACOES) {
				const res = resposta();
				await c[acao](req(), res);
				expect(res.statusCode).toBe(403);
				expect(res.corpo.permissao).toBe('033.20');
			}
		}
		expect(banco.consultar).not.toHaveBeenCalled();
	});

	test('faturamento que o usuário não enxerga: 404; id inválido: 422', async () => {
		acoes.visivel.mockResolvedValueOnce(false);
		const res = resposta();
		await ctrlNota.nfe.emitir(req(), res);
		expect(res.statusCode).toBe(404);
		const ruim = resposta();
		await ctrlNota.nfe.emitir(req({ params: { id: 'abc' } }), ruim);
		expect(ruim.statusCode).toBe(422);
	});

	test('emitir em servidor sem SYSNF_LIBERADO: 503 e nada é gravado nem auditado', async () => {
		const res = resposta();
		await ctrlNota.nfe.emitir(req(), res);
		expect(res.statusCode).toBe(503);
		expect(res.corpo.codigo).toBe('sysnf_nao_liberado');
		expect(mockDb.nf.SITUACAO_NFE).toBe('N');
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('espelho: sem permissão 403; gera o arquivo e registra no histórico', async () => {
		helper.verificarPermissao.mockResolvedValueOnce(false);
		const negado = resposta();
		await ctrlNota.nfe.espelho(req(), negado);
		expect(negado.statusCode).toBe(403);
		const servico = { nome: 'NF-e', chave: 'nfe', espelho: jest.fn(async (c, { formato }) => ({ buffer: Buffer.from('x'), nome: `e.${formato}`, numero: 1034, formato })) };
		for (const [query, tipo, texto] of [[{}, 'application/pdf', 'Impresso'], [{ formato: 'xml' }, 'application/xml; charset=utf-8', 'XML gerado']]) {
			const res = resposta();
			await ctrlNota.controller(servico).espelho(req({ query }), res);
			expect(res.cabecalhos['Content-Type']).toBe(tipo);
			expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ registroId: 700, depois: { espelho: texto } }));
		}
	});

	test('emitir com sucesso: 201 e auditoria da NF-e (SysNF)', async () => {
		const servico = {
			nome: 'NF-e', chave: 'nfe',
			emitir: jest.fn(async () => ({ situacao: 'A', numero: 1034, chave_acesso: CHAVE, protocolo: '141', ambiente: 'homologacao' })),
		};
		const res = resposta();
		await ctrlNota.controller(servico).emitir(req(), res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toMatchObject({ situacao: 'A', chave_acesso: CHAVE });
		expect(servico.emitir).toHaveBeenCalledWith(700);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'cad_nf', entidade: 'NF-e (SysNF)', registroId: 700, acao: 'A', depois: expect.objectContaining({ situacao: 'autorizada', chave_acesso: CHAVE }),
		}));
	});

	test('consultar só audita quando atualizou; cancelar e CCe auditam', async () => {
		const servico = {
			nome: 'NFC-e', chave: 'nfce',
			consultar: jest.fn()
				.mockResolvedValueOnce({ situacao: 'P', atualizado: false })
				.mockResolvedValueOnce({ situacao: 'A', atualizado: true, chave_acesso: CHAVE, mensagem: 'ok' }),
			cancelar: jest.fn(async () => ({ situacao: 'C', chave_acesso: CHAVE })),
			corrigir: jest.fn(async () => ({ sequencia: 1, protocolo: '1' })),
		};
		const c = ctrlNota.controller(servico);
		await c.consultar(req({ body: { chave_acesso: CHAVE } }), resposta());
		expect(servico.consultar).toHaveBeenCalledWith(700, { chave: CHAVE });
		expect(auditoria.registrar).not.toHaveBeenCalled();
		await c.consultar(req(), resposta());
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		const rc = resposta();
		await c.cancelar(req({ body: { justificativa: 'x'.repeat(20) } }), rc);
		expect(rc.statusCode).toBe(200);
		const rcce = resposta();
		await c.corrigir(req({ body: { correcao: 'y'.repeat(20) } }), rcce);
		expect(rcce.statusCode).toBe(201);
		expect(auditoria.registrar).toHaveBeenCalledTimes(3);
	});

	test('PDF e XML saem com o tipo e o nome do arquivo', async () => {
		const servico = {
			nome: 'NF-e', chave: 'nfe',
			pdf: jest.fn(async () => ({ buffer: Buffer.from('%PDF'), nome: 'DANFE_1.pdf' })),
			xml: jest.fn(async () => ({ buffer: Buffer.from('<x/>'), nome: '1.xml' })),
		};
		const c = ctrlNota.controller(servico);
		const p = resposta();
		await c.pdf(req({ query: { formato: 'paisagem', canhoto: '0' } }), p);
		expect(servico.pdf).toHaveBeenCalledWith(700, { formato: 'paisagem', canhoto: '0' });
		expect(p.cabecalhos['Content-Type']).toBe('application/pdf');
		expect(p.cabecalhos['Content-Disposition']).toContain('DANFE_1.pdf');
		const x = resposta();
		await c.xml(req(), x);
		expect(x.cabecalhos['Content-Type']).toMatch(/application\/xml/);
		expect(x.cabecalhos['Content-Disposition']).toContain('1.xml');
	});

	test('prévia: devolve a conferência', async () => {
		const res = resposta();
		await ctrlNota.nfe.previa(req(), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.pronto).toBe(true);
	});
});

// Nota de débito de pagamento antecipado (chamado 52508): só leitura para o envio ao SysNF
describe('nota de débito de pagamento antecipado', () => {
	const { notaDebitoDoFaturamento } = require('../../services/fiscal/sysnf/nfe');
	const DEBITO = '41261207266363000112550010000000081000000087';
	const OUTRA = '41261207266363000112550010000000051000000051';

	test('sem a estrutura do banco: nenhuma nota é de débito', async () => {
		expect(await notaDebitoDoFaturamento(700)).toEqual({ notaDebito: null, notaCredito: null, pagamentosAntecipados: [] });
	});

	test('transação marcada: finNFe 6 e tpNFDebito 06', async () => {
		Object.assign(mockDb.notaDebito, { estrutura: { coluna: 1, tabela: 1 }, tipo: 'PAGAMENTO_ANTECIPADO' });
		const r = await notaDebitoDoFaturamento(700);
		expect(r.notaDebito).toEqual({ tipo: 'PAGAMENTO_ANTECIPADO', finNFe: '6', tpNFDebito: '06' });
		expect(r.pagamentosAntecipados).toEqual([]);
	});

	test('venda: as notas de débito referenciadas saem do NFref e ficam em pagamentosAntecipados', async () => {
		Object.assign(mockDb.notaDebito, {
			estrutura: { coluna: 1, tabela: 1 }, tipo: null,
			referenciadas: [{ nota: 99102, chave: DEBITO, pedido: 165, valor: '200.00' }],
		});
		mockDb.referencias = [DEBITO, OUTRA];
		const dados = await sysnf.nfe.carregarDados(700);
		expect(dados.referencias).toEqual([OUTRA]);
		expect(dados.notaDebito).toBeNull();
		expect(dados.pagamentosAntecipados).toEqual([{ nota: 99102, chave: DEBITO, pedido: 165, valor: 200 }]);
	});

	test('outros tipos de débito e os de crédito (chamado 52439) chegam ao corpo com a finalidade certa', async () => {
		Object.assign(mockDb.notaDebito, { estrutura: { coluna: 1, coluna_credito: 1, tabela: 1 }, tipo: 'PERDA_ESTOQUE' });
		let dados = await sysnf.nfe.carregarDados(700);
		expect(dados.notaDebito).toEqual({ tipo: 'PERDA_ESTOQUE', finNFe: '6', tpNFDebito: '07' });
		expect(dados.nf.TIPO_NOTA_DEBITO).toBe('PERDA_ESTOQUE');
		Object.assign(mockDb.notaDebito, { tipo: null, credito: 'REDUCAO_VALORES' });
		dados = await sysnf.nfe.carregarDados(700);
		expect(dados.notaDebito).toBeNull();
		expect(dados.notaCredito).toEqual({ tipo: 'REDUCAO_VALORES', finNFe: '5', tpNFCredito: '04' });
		expect(dados.nf.TIPO_NOTA_CREDITO).toBe('REDUCAO_VALORES');
	});

	test('base sem a coluna TIPO_NOTA_CREDITO: ela não é lida', async () => {
		Object.assign(mockDb.notaDebito, { estrutura: { coluna: 1, coluna_credito: 0, tabela: 1 }, tipo: null, credito: 'RETORNO' });
		expect((await notaDebitoDoFaturamento(700)).notaCredito).toBeNull();
	});

	test('tipo que não está na lista segue para a conferência recusar', async () => {
		Object.assign(mockDb.notaDebito, { estrutura: { coluna: 1, coluna_credito: 1, tabela: 1 }, tipo: 'TIPO_NOVO' });
		const dados = await sysnf.nfe.carregarDados(700);
		expect(dados.notaDebito).toEqual({ tipo: 'TIPO_NOVO' });
		expect(dados.nf.TIPO_NOTA_DEBITO).toBe('TIPO_NOVO');
	});

	test('nota de crédito que cita a nota de débito de antecipação: a chave fica no NFref', async () => {
		Object.assign(mockDb.notaDebito, {
			estrutura: { coluna: 1, coluna_credito: 1, tabela: 1 }, tipo: null, credito: 'RETORNO',
			referenciadas: [{ nota: 99102, chave: DEBITO, pedido: 165, valor: '200.00' }],
		});
		mockDb.referencias = [DEBITO];
		expect((await sysnf.nfe.carregarDados(700)).referencias).toEqual([DEBITO]);
	});
});

describe('rastreabilidade dos itens (nota gravada, lotes do movimento e parâmetro)', () => {
	const lote = (ITEM, x = {}) => ({ ITEM, lote: 'A', quantidade: 1, fabricacao: '2026-01-10', validade: '2027-01-10', ...x });
	beforeEach(() => {
		mockDb.itens = [{ ITEM: 1, PRODUTO: 5 }, { ITEM: 2, PRODUTO: 6 }, { ITEM: 3, PRODUTO: 7 }];
		mockDb.rastro = { ligado: 'S', linhas: [lote(2, { lote: 'DIG' })], lotes: [lote(1), lote(1, { lote: 'B' }), lote(2), lote(3, { validade: null })] };
	});
	afterEach(() => { mockDb.itens = []; mockDb.rastro = {}; });
	test('vários lotes, a linha gravada no lugar dos lotes e o aviso do item sem data', async () => {
		const d = await nfe.carregarDados(700);
		expect(d.itens.map((i) => i.RASTREABILIDADE.map((l) => l.lote))).toEqual([['A', 'B'], ['DIG'], []]);
		expect(d.avisos).toEqual([expect.stringMatching(/Item 3 \(produto 7\) vai sem a rastreabilidade: o lote A não tem a data de validade/)]);
		expect(d.hoje).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});
	test('parâmetro desligado ou base sem a coluna: nada; outro erro do banco não é escondido', async () => {
		mockDb.rastro.ligado = 'N';
		let d = await nfe.carregarDados(700);
		expect([d.avisos, d.itens.some((i) => i.RASTREABILIDADE)]).toEqual([[], false]);
		mockDb.rastro.erro = Object.assign(new Error('coluna'), { original: { errno: 1054 } });
		d = await nfe.carregarDados(700);
		expect(d.avisos).toEqual([]);
		mockDb.rastro.erro = new Error('conexão caiu');
		await expect(nfe.carregarDados(700)).rejects.toThrow('conexão caiu');
	});
});
