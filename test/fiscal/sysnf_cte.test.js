/*
 * CT-e pelo SysNF (services/fiscal/sysnf/cte.js), sem banco e sem rede: banco em memória (cad_cte, empresa, param_nfe, xml_cte)
 * e HTTP simulado por rotas. O montador do corpo (cte_payload) tem testes próprios; aqui ele é trocado por um simulado para
 * exercitar só o fluxo: trava T, autorizado, rejeitado, denegado, pendente (nunca reenviado), 409 de número usado, recusa antes
 * da SEFAZ, empresa sem CT-e no SysNF, consulta na SEFAZ, prévia e DACTE.
 * Rodar: npx jest test/fiscal/sysnf_cte.test
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
	config: (n) => process.env[n],
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));

const mockPayload = { erros: [] };
jest.mock('../../services/fiscal/sysnf/cte_payload', () => ({
	...jest.requireActual('../../services/fiscal/sysnf/cte_payload'),
	conferirDados: jest.fn(() => mockPayload.erros),
	montarCorpo: jest.fn((dados) => ({ corpo: { teste: true, numero: String(dados.cte.NUMERO_CTE), ambiente: dados.ambiente, data_emissao: '2026-12-22T10:30:00-03:00', empresa_cnpj: '07266363000112', emit: { enderEmit: { UF: 'PR' } } } })),
}));

/** Dados da contingência: gravados na trava com justificativa, limpos (padrão da coluna) nos demais casos. */
const mockContingencia = (c, s, repl) => Object.assign(c, /JUST_CONT = :j/.test(s)
	? { JUST_CONT: repl.j, DATA_ENTRADA_CONT: repl.d, HORA_ENTRADA_CONT: repl.h } : { JUST_CONT: '', DATA_ENTRADA_CONT: null, HORA_ENTRADA_CONT: null });
const mockDb = { cte: {}, param: {}, empresa: {}, xml: [], xmlCte: '' };
jest.mock('../../services/fiscal/sysnf/banco', () => {
	const norm = (s) => s.replace(/\s+/g, ' ');
	return {
		emTransacao: jest.fn(async (t, fn) => fn({})),
		consultar: jest.fn(async (sql) => {
			const s = norm(sql);
			if (/FROM teste_principal\.empresas/.test(s) && /SYSNF_URL/.test(s)) return [{ ...mockDb.empresa }];
			if (/SELECT \* FROM teste_principal\.empresas/.test(s)) return [{ ...mockDb.empresa }];
			if (/^SELECT C\.ID_CTE, C\.LIG_ID_FILIAL AS FILIAL/.test(s)) return mockDb.cte.ID_CTE ? [{ ...mockDb.cte, FILIAL: mockDb.cte.LIG_ID_FILIAL }] : [];
			if (/^SELECT C\.\*, T\.NATUREZA/.test(s)) return mockDb.cte.ID_CTE ? [{ ...mockDb.cte }] : [];
			if (/SELECT AMBIENTE FROM teste_principal\.param_nfe/.test(s)) return mockDb.param.FILIAL ? [{ ...mockDb.param }] : [];
			if (/^SELECT NOME FROM teste_publico\.municipios/.test(s)) return [{ NOME: 'Londrina' }];
			if (/cte_composicao_servico|cte_itens_carga|cte_documentos_anexos|cte_ibscbs|cte_complementar/.test(s)) return [];
			if (/FROM teste_publico\.cad_clie C|FROM teste_publico\.cad_forn F/.test(s)) return [{ documento: '11222333000181', nome: 'Parte' }];
			if (/SELECT ID FROM teste_principal\.xml_cte/.test(s)) return mockDb.xml.length ? [{ ID: 1 }] : [];
			if (/SELECT XML_CTE FROM teste_principal\.xml_cte/.test(s)) return mockDb.xmlCte ? [{ XML_CTE: mockDb.xmlCte }] : [];
			throw new Error(`consulta não prevista: ${s.slice(0, 120)}`);
		}),
		executar: jest.fn(async (sql, repl) => {
			const s = norm(sql);
			const c = mockDb.cte;
			if (/UPDATE teste_principal\.cad_cte SET SITUACAO_CTE = 'T'/.test(s)) {
				if (!['N', 'R', ''].includes(c.SITUACAO_CTE || 'N')) return 0;
				c.SITUACAO_CTE = 'T'; mockContingencia(c, s, repl); return 1;
			}
			if (/UPDATE teste_principal\.cad_cte SET SITUACAO_CTE = :s, ULT_MOTIVO_CTE = :m, .* WHERE ID_CTE = :c AND SITUACAO_CTE IN/.test(s)) {
				if (!['T', 'P'].includes(c.SITUACAO_CTE)) return 0;
				Object.assign(c, { SITUACAO_CTE: repl.s, ULT_MOTIVO_CTE: repl.m }); mockContingencia(c, s, repl); return 1;
			}
			if (/UPDATE teste_principal\.cad_cte SET SITUACAO_CTE = 'P'/.test(s)) { Object.assign(c, { SITUACAO_CTE: 'P', ULT_MOTIVO_CTE: repl.m }); if (repl.chave) Object.assign(c, { CHAVE_CTE: repl.chave, EMISSAO_CTE: repl.emissao }); return 1; }
			if (/xml_cte/.test(s)) { mockDb.xml.push({ sql: s, ...repl }); return 1; }
			throw new Error(`comando não previsto: ${s.slice(0, 120)}`);
		}),
	};
});
jest.mock('../../services/vendas/nota_saida_nucleo/colunas', () => ({
	atualizar: jest.fn(async (t, banco, tabela, valores) => { Object.assign(mockDb.cte, valores); return 1; }),
}));
const mockConcluir = jest.fn(async (id, dados) => { Object.assign(mockDb.cte, { SITUACAO_CTE: 'C', CANCELADA: 'S' }); return { titulos_excluidos: [77], titulos_mantidos: [], dados }; });
jest.mock('../../services/fiscal/sysnf/cte_cancelado', () => ({ concluir: (...a) => mockConcluir(...a), titulosDoCte: jest.fn(async () => []) }));

const payload = require('../../services/fiscal/sysnf/cte_payload');
const { cte } = require('../../services/fiscal/sysnf');

const ENV = { SYSNF_LIBERADO: 'S' };
const URL = 'https://sysnf.exemplo.com.br';
const AGORA = new Date('2026-12-22T13:30:00Z');
const CHAVE = '41261207266363000112570010000000151000003210';
const XML = '<cteProc><CTe>São</CTe></cteProc>';

function respostaHttp(status, corpo, { tipo = 'application/json', buffer } = {}) {
	return {
		ok: status >= 200 && status < 300, status,
		headers: { get: (k) => ({ 'content-type': tipo }[String(k).toLowerCase()] || null) },
		text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)),
		buffer: async () => buffer || Buffer.from('%PDF-1.4'),
	};
}
let naoPrevistas = [];
function rotas(lista) {
	const usadas = [];
	return jest.fn(async (url, op) => {
		const metodo = (op && op.method) || 'GET';
		const i = lista.findIndex(([m, re], k) => m === metodo && re.test(url) && !usadas.includes(k));
		if (i < 0) { naoPrevistas.push(`${metodo} ${url}`); throw Object.assign(new Error('rota não prevista'), { code: 'ENOTFOUND' }); }
		usadas.push(i);
		const r = lista[i][2];
		return typeof r === 'function' ? r(url, op) : r;
	});
}
const EMITIR = /\/api\/v1\/cte\/emitir$/;
const xmlOk = ['GET', /\/api\/v1\/cte\/\d{44}\/xml$/, respostaHttp(200, undefined, { tipo: 'application/xml', buffer: Buffer.from(XML) })];
const autorizado = (extra = {}) => ({ sucesso: true, situacao: 'autorizada', chave_acesso: CHAVE, protocolo: '141260000000009', digest_value: 'abc=', cStat: '100', mensagem: 'Autorizado o uso do CT-e', ...extra });
const sefaz = (cStat, situacao, extra = {}) => respostaHttp(200, { sucesso: true, local: true, sefaz: { cStat, situacao, xMotivo: 'motivo', protocolo: '141260000000009', ...extra } });

beforeEach(() => {
	process.env.SYSNF_TOKEN = 'fk_APLICACAO_SEGREDO';
	jest.clearAllMocks();
	naoPrevistas = [];
	mockPayload.erros = [];
	Object.assign(mockDb, {
		cte: { ID_CTE: 321, LIG_ID_FILIAL: 1, NUMERO_CTE: 15, SITUACAO_CTE: 'N', CHAVE_CTE: '', SERIE_NUM: '1', MODELO_SERIE: '57', ORIGEM_SERIE: 'P', TIPO_IMPR: 'DN', EMISSAO_SERIE: 1, EMISSAO_CTE: 0, AMBIENTE_CTE: 0, TIPO_CTE: '0', TOMADOR_RESPONSAVEL: '0' },
		param: { FILIAL: 1, AMBIENTE: 2 },
		empresa: { FILIAL: 1, CNPJ: '07.266.363/0001-12', COD_CIDADE_IBGE: 4113700, SYSNF_URL: URL, SYSNF_TOKEN_EMITENTE: 'et_EMITENTE', SYSNF_TIPOS: 'nfe,cte' },
		xml: [], xmlCte: '',
	});
});
afterEach(() => { expect(naoPrevistas).toEqual([]); });

describe('transmitir', () => {
	test('autorizado: trava, envia, grava cad_cte (com a hora enviada) e guarda o XML só com ASCII', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(200, autorizado())], xmlOk]);
		const r = await cte.emitir(321, { http, env: ENV, agora: AGORA });
		expect(r).toMatchObject({ situacao: 'A', numero: 15, serie: '1', chave_acesso: CHAVE, protocolo: '141260000000009', ambiente: 'homologacao', xml_gravado: true });
		expect(mockDb.cte).toMatchObject({
			SITUACAO_CTE: 'A', CHAVE_CTE: CHAVE, PROTOCOLO_CTE: 141260000000009, EMISSAO_CTE: 1, AMBIENTE_CTE: 2, DIGEST_VALUE_CTE: 'abc=',
			DATA_EMISSAO: '2026-12-22', HORA_EMISSAO: '10:30:00', ULT_MOTIVO_CTE: '(100) Autorizado o uso do CT-e',
		});
		expect(mockDb.xml).toHaveLength(1);
		expect(mockDb.xml[0].xml).toBe('<cteProc><CTe>S&#227;o</CTe></cteProc>');
		const [url, op] = http.mock.calls[0];
		expect(url).toBe(`${URL}/api/v1/cte/emitir`);
		expect(op.headers['Idempotency-Key']).toBe(`sax-cte-1-321-15-${AGORA.getTime()}`);
		expect(JSON.parse(op.body)).toMatchObject({ teste: true, numero: '15', ambiente: 'homologacao' });
	});

	test('rejeitado (400): volta a R e pode transmitir de novo (inclusive com a chave antiga do desktop)', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(400, { sucesso: false, situacao: 'rejeitada', cStat: '539', mensagem: 'Duplicidade de CT-e' })]]);
		await expect(cte.emitir(321, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, situacao: 'R' });
		expect(mockDb.cte).toMatchObject({ SITUACAO_CTE: 'R', ULT_MOTIVO_CTE: '(539) Duplicidade de CT-e' });

		mockDb.cte.CHAVE_CTE = CHAVE;
		const outra = rotas([['POST', EMITIR, respostaHttp(200, autorizado())], xmlOk]);
		await expect(cte.emitir(321, { http: outra, env: ENV, agora: AGORA })).resolves.toMatchObject({ situacao: 'A' });
	});

	test('denegado: grava D e não transmite de novo', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(400, { sucesso: false, situacao: 'denegada', chave_acesso: CHAVE, protocolo: '141', cStat: '110', mensagem: 'Uso denegado' })]]);
		await expect(cte.emitir(321, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, situacao: 'D' });
		expect(mockDb.cte).toMatchObject({ SITUACAO_CTE: 'D', CHAVE_CTE: CHAVE });
		await expect(cte.emitir(321, { http: jest.fn(), env: ENV })).rejects.toMatchObject({ status: 409 });
	});

	test('202 pendente e falha de rede: P, nunca reenviado sem consultar', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(202, { sucesso: false, situacao: 'pendente', chave_acesso: CHAVE })]]);
		await expect(cte.emitir(321, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P', chave_acesso: CHAVE });
		expect(mockDb.cte).toMatchObject({ SITUACAO_CTE: 'P', CHAVE_CTE: CHAVE });
		const outra = jest.fn();
		await expect(cte.emitir(321, { http: outra, env: ENV })).rejects.toMatchObject({ status: 409 });
		expect(outra).not.toHaveBeenCalled();

		Object.assign(mockDb.cte, { SITUACAO_CTE: 'N', CHAVE_CTE: '' });
		const rede = rotas([['POST', EMITIR, () => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); }]]);
		await expect(cte.emitir(321, { http: rede, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P' });
		expect(mockDb.cte.SITUACAO_CTE).toBe('P');
	});

	test('recusado pelo SysNF antes da SEFAZ (422 xml_fora_do_schema): volta ao estado anterior com o código', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(422, { sucesso: false, codigo: 'xml_fora_do_schema', erro: 'Elemento rodo inválido', erros: ['RNTRC'] })]]);
		await expect(cte.emitir(321, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 422, situacao: 'N', codigo: 'xml_fora_do_schema' });
		expect(mockDb.cte.SITUACAO_CTE).toBe('N');
	});

	test('ambiente divergente (409): volta ao estado anterior com mensagem clara', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(409, { sucesso: false, codigo: 'ambiente_divergente', erro: 'Ambiente divergente' })]]);
		await expect(cte.emitir(321, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409, situacao: 'N', codigo: 'ambiente_divergente', message: expect.stringMatching(/param_nfe em homologacao/) });
		expect(mockDb.cte.SITUACAO_CTE).toBe('N');
	});

	test('403 tipo_nao_habilitado e 500 assinatura_invalida: nada foi transmitido, volta ao estado anterior', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(403, { sucesso: false, codigo: 'tipo_nao_habilitado', erro: 'Tipo cte não habilitado' })]]);
		await expect(cte.emitir(321, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 409, situacao: 'N', codigo: 'tipo_nao_habilitado' });
		expect(mockDb.cte.SITUACAO_CTE).toBe('N');
		const ass = rotas([['POST', EMITIR, respostaHttp(500, { sucesso: false, codigo: 'assinatura_invalida', erro: 'Certificado vencido' })]]);
		await expect(cte.emitir(321, { http: ass, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 502, situacao: 'N', codigo: 'assinatura_invalida' });
		expect(mockDb.cte.SITUACAO_CTE).toBe('N');
	});

	test('500 erro_interno: pendente (pode ter sido transmitido)', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(500, { sucesso: false, codigo: 'erro_interno', erro: 'falha' })]]);
		await expect(cte.emitir(321, { http, env: ENV, agora: AGORA })).rejects.toMatchObject({ status: 504, situacao: 'P' });
	});

	test('número já utilizado (409) com chave: confere na SEFAZ e grava o autorizado', async () => {
		const http = rotas([
			['POST', EMITIR, respostaHttp(409, { sucesso: false, codigo: 'numero_ja_utilizado', chave_acesso: CHAVE })],
			['GET', /\/api\/v1\/cte\/\d{44}\?sefaz=1&ambiente=homologacao$/, sefaz('100', 'autorizada')],
			xmlOk,
		]);
		await expect(cte.emitir(321, { http, env: ENV, agora: AGORA })).resolves.toMatchObject({ situacao: 'A', chave_acesso: CHAVE });
		expect(mockDb.cte.SITUACAO_CTE).toBe('A');
	});

	test('empresa sem CT-e no SysNF, cadastro com pendência e situações que não transmitem: nada é enviado', async () => {
		mockDb.empresa.SYSNF_TIPOS = 'nfe';
		const http = jest.fn();
		await expect(cte.emitir(321, { http, env: ENV })).rejects.toMatchObject({ status: 409, codigo: 'cte_nao_habilitado' });
		mockDb.empresa.SYSNF_TIPOS = 'nfe,cte';

		mockPayload.erros = ['Informe o RNTRC (8 dígitos) da empresa ou do CT-e.'];
		await expect(cte.emitir(321, { http, env: ENV })).rejects.toMatchObject({ status: 422, erros: mockPayload.erros });
		expect(mockDb.cte.SITUACAO_CTE).toBe('N');
		mockPayload.erros = [];

		for (const situacao of ['A', 'C', 'T', 'P', 'D']) {
			mockDb.cte.SITUACAO_CTE = situacao;
			await expect(cte.emitir(321, { http, env: ENV })).rejects.toMatchObject({ status: 409 });
		}
		expect(http).not.toHaveBeenCalled();
	});
});

describe('consultar na SEFAZ', () => {
	test('pendente que a SEFAZ não conhece (217) volta a R; autorizado completa os dados', async () => {
		Object.assign(mockDb.cte, { SITUACAO_CTE: 'P', CHAVE_CTE: CHAVE });
		const http = rotas([['GET', /\/cte\/\d{44}\?sefaz=1&ambiente=homologacao$/, sefaz('217', 'nao_consta')]]);
		await expect(cte.consultar(321, { http, env: ENV })).resolves.toMatchObject({ situacao: 'R', situacao_sefaz: 'nao_consta', atualizado: true });

		Object.assign(mockDb.cte, { SITUACAO_CTE: 'P' });
		const ok = rotas([['GET', /\?sefaz=1/, sefaz('100', 'autorizada', { digest_value: 'xyz=' })], xmlOk]);
		await expect(cte.consultar(321, { http: ok, env: ENV })).resolves.toMatchObject({ situacao: 'A', atualizado: true, protocolo: '141260000000009' });
		expect(mockDb.cte).toMatchObject({ SITUACAO_CTE: 'A', DIGEST_VALUE_CTE: 'xyz=' });
		expect(mockDb.xml).toHaveLength(1);
	});

	test('usa o ambiente gravado no CT-e (transmitido pelo desktop em produção) e marca o cancelado', async () => {
		Object.assign(mockDb.cte, { SITUACAO_CTE: 'A', CHAVE_CTE: CHAVE, AMBIENTE_CTE: 1 });
		const http = rotas([['GET', /\?sefaz=1&ambiente=producao$/, respostaHttp(200, { local: false, sefaz: { cStat: '101', situacao: 'cancelada', xMotivo: 'Cancelamento homologado', protocolo: '141260000000009',
			eventos: [{ tipo_evento: '110110', protocolo: '1' }, { tipo_evento: '110111', protocolo: '141260000000077' }] } })]]);
		await expect(cte.consultar(321, { http, env: ENV })).resolves.toMatchObject({ situacao: 'C', atualizado: true, ambiente: 'producao', titulos_excluidos: [77] });
		// protocolo do evento de cancelamento, não o da autorização
		expect(mockConcluir).toHaveBeenCalledWith(321, { protocolo: '141260000000077', motivo: '(101) Cancelamento homologado' });
	});

	test('contingência do desktop (P com EMISSAO_CTE 5) que a SEFAZ ainda não conhece continua P', async () => {
		Object.assign(mockDb.cte, { SITUACAO_CTE: 'P', CHAVE_CTE: CHAVE, EMISSAO_CTE: 5 });
		const http = rotas([['GET', /\?sefaz=1/, sefaz('217', 'nao_consta')]]);
		await expect(cte.consultar(321, { http, env: ENV })).resolves.toMatchObject({ situacao: 'P', atualizado: false });
	});

	test('sem chave: 422 sem chamar o SysNF', async () => {
		const http = jest.fn();
		await expect(cte.consultar(321, { http, env: ENV })).rejects.toMatchObject({ status: 422 });
		expect(http).not.toHaveBeenCalled();
	});
});

describe('prévia', () => {
	test('junta pendências de configuração, situação e cadastro sem enviar nada', async () => {
		mockDb.empresa.SYSNF_TIPOS = 'nfe';
		mockDb.cte.SITUACAO_CTE = 'P';
		mockPayload.erros = ['Informe o CFOP do CT-e.'];
		const r = await cte.previa(321, { env: ENV, agora: AGORA });
		expect(r).toMatchObject({ pronto: false, usa_sysnf: false, situacao: 'P', numero: 15, ambiente: 'homologacao', corpo: null });
		expect(r.pendencias).toHaveLength(3);
		expect(payload.montarCorpo).not.toHaveBeenCalled();
	});

	test('pronto: devolve o corpo', async () => {
		const r = await cte.previa(321, { env: ENV, agora: AGORA });
		expect(r).toMatchObject({ pronto: true, pendencias: [], usa_sysnf: true, corpo: { teste: true } });
	});
});

describe('DACTE', () => {
	test('do SysNF; sem o CT-e no SysNF (404), gerado do XML guardado', async () => {
		Object.assign(mockDb.cte, { SITUACAO_CTE: 'A', CHAVE_CTE: CHAVE });
		const http = rotas([['GET', /\/cte\/\d{44}\/pdf$/, respostaHttp(200, undefined, { tipo: 'application/pdf', buffer: Buffer.from('%PDF-1.7 a') })]]);
		await expect(cte.dacte(321, { http, env: ENV })).resolves.toMatchObject({ nome: `DACTE_${CHAVE}.pdf`, tipo: 'application/pdf' });

		mockDb.xmlCte = '<cteProc><CTe/></cteProc>';
		const desk = rotas([
			['GET', /\/pdf$/, respostaHttp(404, { sucesso: false, erro: 'não encontrado' })],
			['POST', /\/api\/v1\/cte\/dacte$/, respostaHttp(200, undefined, { tipo: 'application/pdf', buffer: Buffer.from('%PDF-1.7 b') })],
		]);
		const r = await cte.dacte(321, { http: desk, env: ENV });
		expect(String(r.buffer)).toBe('%PDF-1.7 b');
		expect(JSON.parse(desk.mock.calls[1][1].body)).toEqual({ empresa_cnpj: '07266363000112', xml: '<cteProc><CTe/></cteProc>' });
	});

	test('cancelado sai do XML com a marca de cancelado', async () => {
		Object.assign(mockDb.cte, { SITUACAO_CTE: 'C', CHAVE_CTE: CHAVE, PROTOCOLO_CTE: 141260000000777 });
		mockDb.xmlCte = '<cteProc><CTe/></cteProc>';
		const http = rotas([['POST', /\/cte\/dacte$/, respostaHttp(200, undefined, { tipo: 'application/pdf' })]]);
		await cte.dacte(321, { http, env: ENV });
		expect(JSON.parse(http.mock.calls[0][1].body).cancelado).toEqual({ protocolo: '141260000000777' });
	});

	test('não sai para não transmitido, rejeitado, série de terceiros ou sem impressão', async () => {
		const http = jest.fn();
		for (const [campo, valor, status] of [['SITUACAO_CTE', 'N', 409], ['SITUACAO_CTE', 'R', 409], ['ORIGEM_SERIE', 'T', 422], ['TIPO_IMPR', 'N', 422]]) {
			const antes = mockDb.cte[campo];
			Object.assign(mockDb.cte, { SITUACAO_CTE: 'A', CHAVE_CTE: CHAVE, [campo]: valor });
			await expect(cte.dacte(321, { http, env: ENV })).rejects.toMatchObject({ status });
			if (campo !== 'SITUACAO_CTE') mockDb.cte[campo] = antes;
		}
		expect(http).not.toHaveBeenCalled();
	});
});

describe('contingência (SVC)', () => {
	const CHAVE_SVC = `${CHAVE.slice(0, 34)}8${CHAVE.slice(35)}`;
	const JUST = 'SEFAZ do estado sem resposta desde as 10h';
	const op = (http, justificativa = JUST) => ({ http, env: ENV, agora: AGORA, contingencia: { justificativa } });
	const corpoEnviado = (http) => JSON.parse(http.mock.calls[0][1].body);

	test('autorizado: envia a justificativa e a hora, e grava a forma de emissão da chave', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(200, autorizado({ chave_acesso: CHAVE_SVC }))], xmlOk]);
		await expect(cte.emitir(321, op(http, `  ${JUST.replace(' do ', '  do ')} `))).resolves.toMatchObject({ situacao: 'A', contingencia: 'SVC-SP', mensagem: 'CT-e autorizado em contingência (SVC-SP).' });
		expect(corpoEnviado(http).contingencia).toEqual({ justificativa: JUST, data: '2026-12-22T10:30:00-03:00' });
		expect(mockDb.cte).toMatchObject({ SITUACAO_CTE: 'A', EMISSAO_CTE: 8, JUST_CONT: JUST, DATA_ENTRADA_CONT: '2026-12-22', HORA_ENTRADA_CONT: '10:30:00' });
	});

	test.each([[''], ['curta'], [undefined], ['x'.repeat(251)]])('justificativa inválida (%s): 422 sem travar nem enviar', async (j) => {
		await expect(cte.emitir(321, { env: ENV, agora: AGORA, http: rotas([]), contingencia: { justificativa: j } })).rejects.toMatchObject({ status: 422, codigo: 'justificativa_invalida' });
		expect(mockDb.cte.SITUACAO_CTE).toBe('N');
	});

	test('SVC parada: volta ao estado anterior, com a mensagem, e sem sobrar a justificativa no cadastro', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(409, { sucesso: false, codigo: 'svc_indisponivel', erro: 'A contingência SVC-SP não está ativa para PR: 114' })]]);
		await expect(cte.emitir(321, op(http))).rejects.toMatchObject({ status: 409, situacao: 'N', codigo: 'svc_indisponivel', message: expect.stringMatching(/SVC-SP não está ativa.*Nada foi transmitido/) });
		expect(mockDb.cte).toMatchObject({ SITUACAO_CTE: 'N', JUST_CONT: '' });
	});

	test('CT-e pendente não vai para a contingência', async () => {
		mockDb.cte.SITUACAO_CTE = 'P';
		await expect(cte.emitir(321, op(rotas([])))).rejects.toMatchObject({ status: 409, situacao: 'P' });
	});

	test('sem resposta: fica pendente com a chave da SVC; a consulta que não o acha libera e limpa a contingência', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(202, { sucesso: false, situacao: 'pendente', chave_acesso: CHAVE_SVC })]]);
		await expect(cte.emitir(321, op(http))).rejects.toMatchObject({ status: 504, situacao: 'P' });
		expect(mockDb.cte).toMatchObject({ SITUACAO_CTE: 'P', CHAVE_CTE: CHAVE_SVC, EMISSAO_CTE: 8, JUST_CONT: JUST });
		const consulta = rotas([['GET', /sefaz=1/, sefaz('217', 'nao_consta')]]);
		await expect(cte.consultar(321, { http: consulta, env: ENV })).resolves.toMatchObject({ situacao: 'R', atualizado: true });
		expect(mockDb.cte).toMatchObject({ SITUACAO_CTE: 'R', JUST_CONT: '' });
	});

	test('pendente autorizado na consulta continua com a forma de emissão da SVC', async () => {
		Object.assign(mockDb.cte, { SITUACAO_CTE: 'P', CHAVE_CTE: CHAVE_SVC, EMISSAO_CTE: 8 });
		await cte.consultar(321, { http: rotas([['GET', /sefaz=1/, sefaz('100', 'autorizada')], xmlOk]), env: ENV });
		expect(mockDb.cte).toMatchObject({ SITUACAO_CTE: 'A', EMISSAO_CTE: 8 });
	});

	test('a emissão normal não leva contingência e limpa a justificativa antiga', async () => {
		mockDb.cte.JUST_CONT = 'justificativa de outra tentativa';
		const http = rotas([['POST', EMITIR, respostaHttp(200, autorizado())], xmlOk]);
		await expect(cte.emitir(321, { http, env: ENV, agora: AGORA })).resolves.toMatchObject({ contingencia: null, mensagem: 'CT-e autorizado.' });
		expect(corpoEnviado(http)).not.toHaveProperty('contingencia');
		expect(mockDb.cte).toMatchObject({ EMISSAO_CTE: 1, JUST_CONT: '' });
	});

	test('prévia: situação das duas SEFAZ; com pendência no cadastro, nem consulta', async () => {
		const STATUS = /\/api\/v1\/cte\/status\?empresa_cnpj=07266363000112&uf=PR$/;
		const http = rotas([['GET', STATUS, respostaHttp(200, { uf: 'PR', normal: { em_operacao: false, autorizador: 'PR', mensagem: 'CTeStatusServico: SEFAZ não respondeu em 10s' }, contingencia: { em_operacao: true, autorizador: 'SVC-SP', mensagem: '107' } })]]);
		const r = await cte.previaContingencia(321, { http, env: ENV });
		expect(r).toMatchObject({ pronto: true, liberada: true, limites: { min: 15, max: 250 }, sefaz: { uf: 'PR', normal: { em_operacao: false, mensagem: 'SEFAZ não respondeu em 10s' }, contingencia: { em_operacao: true, autorizador: 'SVC-SP' } } });
		expect(r).not.toHaveProperty('corpo');
		mockPayload.erros = ['Informe o CFOP do CT-e.'];
		await expect(cte.previaContingencia(321, { http: rotas([]), env: ENV })).resolves.toMatchObject({ pronto: false, liberada: false, sefaz: null });
	});
});
