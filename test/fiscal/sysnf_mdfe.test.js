/*
 * MDF-e pelo SysNF (services/fiscal/sysnf/mdfe.js e as rotas em controllers/vendas/mdfe.js), sem banco e sem rede: cad_mdfe e
 * xml_mdfe em memória e HTTP simulado por rotas. O corpo tem testes próprios (sysnf_mdfe_payload). Aqui: trava T com a chave
 * já gravada, autorizado, rejeitado, pendente (nunca reenviado), 409 de número usado, recusa antes da SEFAZ, consulta
 * (100, 101, 132, 217), protocolo da autorização preservado, DAMDFE, leitura do pagamento e permissões das rotas.
 * Rodar: npx jest test/fiscal/sysnf_mdfe.test
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`, prefixo: () => 'teste', config: (n) => process.env[n], porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
const mockPayload = { erros: [] };
jest.mock('../../services/fiscal/sysnf/mdfe_payload', () => ({
	...jest.requireActual('../../services/fiscal/sysnf/mdfe_payload'),
	conferirDados: jest.fn(() => mockPayload.erros), avisos: jest.fn(() => ['aviso']),
	montarCorpo: jest.fn((d) => ({ corpo: { teste: true, numero: String(d.mdfe.numero_mdfe), serie: String(d.mdfe.serie), ambiente: d.ambiente, data_emissao: '2026-12-22T10:30:00-03:00', empresa_cnpj: '11222333000181', emit: { enderEmit: { cMun: '4113700' } } } })),
}));
const mockDb = { mdfe: {}, param: {}, empresa: {}, xml: null, extra: () => undefined };
jest.mock('../../services/fiscal/sysnf/banco', () => {
	const norm = (s) => s.replace(/\s+/g, ' ');
	const COLUNAS = ['codigo', 'situacao_mdfe', 'CANCELADA', 'chave_mdfe', 'protocolo_mdfe', 'ambiente_mdfe', 'emissao_mdfe', 'digest_value_mdfe', 'ult_motivo_mdfe', 'data_emissao', 'hora_emissao', 'data_transmissao', 'hora_transmissao', 'DATA_ENCERRAMENTO', 'HORA_ENCERRAMENTO'];
	return {
		emTransacao: jest.fn(async (t, rotina) => rotina('t')),
		consultar: jest.fn(async (sql, repl) => {
			const s = norm(sql);
			const extra = mockDb.extra(s, repl);
			if (extra !== undefined) return extra;
			if (/FROM teste_principal\.empresas/.test(s)) return [{ ...mockDb.empresa }];
			if (/^SELECT M\.(\*|codigo).* FROM teste_principal\.cad_mdfe M/.test(s)) return mockDb.mdfe.codigo ? [{ ...mockDb.mdfe }] : [];
			if (/SELECT AMBIENTE FROM teste_principal\.param_nfe/.test(s)) return mockDb.param.FILIAL ? [{ ...mockDb.param }] : [];
			if (/^SELECT NOME AS nome FROM teste_publico\.municipios/.test(s)) return [{ nome: 'Londrina' }];
			if (/SHOW COLUMNS FROM teste_principal\.cad_mdfe/.test(s)) return COLUNAS.map((Field) => ({ Field }));
			if (/SELECT CODIGO FROM teste_principal\.xml_mdfe/.test(s)) return mockDb.xml ? [{ CODIGO: 1 }] : [];
			if (/SELECT XML_NFE AS autorizado/.test(s)) return mockDb.xml ? [{ autorizado: mockDb.xml.XML_NFE, cancelamento: mockDb.xml.XML_PED_CANC }] : [];
			if (/cad_mdfe_(condutor|ciot|trajeto|xml|mun_descarga)|mdfe_seguros|FROM teste_principal\.mdfe_pagamento /.test(s)) return [];
			if (/cad_mdfe WHERE codigo = :c FOR UPDATE$/.test(s)) return [{ ...mockDb.mdfe, ...mockDb.travada }];
			throw new Error(`consulta não prevista: ${s.slice(0, 120)}`);
		}),
		executar: jest.fn(async (sql, repl) => {
			const s = norm(sql);
			const m = mockDb.mdfe;
			if (/xml_mdfe/.test(s)) { mockDb.xml = { ...(mockDb.xml || {}), XML_NFE: repl.xml }; return 1; }
			if (/SET situacao_mdfe = 'T'/.test(s)) {
				if (!['N', 'R', ''].includes(m.situacao_mdfe) || m.CANCELADA === 'S' || m.protocolo_mdfe > 0) return 0;
				Object.assign(m, { situacao_mdfe: 'T', chave_mdfe: repl.chave, data_transmissao: repl.data, hora_transmissao: repl.hora }); return 1;
			}
			if (/SET situacao_mdfe = :s/.test(s)) {
				if (!['T', 'P'].includes(m.situacao_mdfe)) return 0;
				const { s: situacao, m: motivo, c, ...campos } = repl; Object.assign(m, { situacao_mdfe: situacao, ult_motivo_mdfe: motivo }, campos); return 1;
			}
			if (/SET situacao_mdfe = 'P'/.test(s)) { Object.assign(m, { situacao_mdfe: 'P', ult_motivo_mdfe: repl.m }); if (repl.chave) m.chave_mdfe = repl.chave; return 1; }
			if (/^UPDATE teste_principal\.cad_mdfe SET `/.test(s)) {
				if (mockDb.falhaGravar) throw new Error('banco fora');
				for (const [, col, chave] of s.matchAll(/`(\w+)` = :(\w+)/g)) m[col] = repl[chave];
				return 1;
			}
			throw new Error(`comando não previsto: ${s.slice(0, 120)}`);
		}),
	};
});
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarCodificarPk: (v) => v, verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn() }));

const banco = require('../../services/fiscal/sysnf/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { mdfe } = require('../../services/fiscal/sysnf');
const mdfes = require('../../services/vendas/mdfe');
const controller = require('../../controllers/vendas/mdfe');
const pagamento = require('../../services/vendas/mdfe_cadastro/pagamento');

const ENV = { SYSNF_LIBERADO: 'S' };
const URL = 'https://sysnf.exemplo.com.br';
const AGORA = new Date('2026-12-22T13:30:00Z');
const CHAVE = '41261211222333000181580260000000771000123456';
const PROT = '941260000000009';
const XML = `<mdfeProc><MDFe>São</MDFe><protMDFe><infProt><nProt>${PROT}</nProt></infProt></protMDFe></mdfeProc>`;

function respostaHttp(status, corpo, { tipo = 'application/json', buffer } = {}) {
	return {
		ok: status >= 200 && status < 300, status, headers: { get: (k) => ({ 'content-type': tipo }[String(k).toLowerCase()] || null) },
		text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)), buffer: async () => buffer || Buffer.from('%PDF-1.4'),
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
const EMITIR = /\/api\/v1\/mdfe\/emitir$/;
const CONSULTAR = /\/api\/v1\/mdfe\/\d{44}\?sefaz=1&ambiente=homologacao$/;
const xmlOk = ['GET', /\/api\/v1\/mdfe\/\d{44}\/xml$/, respostaHttp(200, undefined, { tipo: 'application/xml', buffer: Buffer.from(XML) })];
const autorizado = (op, extra = {}) => ({ sucesso: true, situacao: 'autorizada', chave_acesso: CHAVE, protocolo: PROT, digest_value: 'abc=', cStat: '100', mensagem: 'Autorizado o uso do MDF-e', data_autorizacao: '2026-12-22T10:30:07-03:00', ...extra });
const sefaz = (cStat, extra = {}) => ['GET', CONSULTAR, respostaHttp(200, { sucesso: true, local: true, sefaz: { cStat, xMotivo: 'motivo', protocolo: PROT, eventos: [], ...extra } })];
const rede = () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); };
const emitir = (http) => mdfe.emitir(9, { http, env: ENV, agora: AGORA });
const consultar = (lista, agora = AGORA) => mdfe.consultar(9, { http: rotas(lista), env: ENV, agora });

beforeEach(() => {
	process.env.SYSNF_TOKEN = 'fk_TESTE';
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	jest.spyOn(console, 'error').mockImplementation(() => {});
	naoPrevistas = [];
	mockPayload.erros = [];
	Object.assign(mockDb, {
		mdfe: { codigo: 9, filial: 1, serie: 26, numero_mdfe: 77, situacao_mdfe: 'N', CANCELADA: 'N', chave_mdfe: null, protocolo_mdfe: 0, ambiente_mdfe: 0, origem_serie: 'P', data_transmissao: '0000-00-00', hora_transmissao: '00:00:00' },
		param: { FILIAL: 1, AMBIENTE: 0 }, xml: null, travada: {}, extra: () => undefined, falhaGravar: false,
		empresa: { FILIAL: 1, CNPJ: '11.222.333/0001-81', COD_CIDADE_IBGE: 4113700, SYSNF_URL: URL, SYSNF_TOKEN_EMITENTE: 'et_TESTE', SYSNF_TIPOS: 'nfse,nfce,nfe,cte,mdfe' },
	});
});
afterEach(() => { expect(naoPrevistas).toEqual([]); });

describe('transmitir', () => {
	test('autorizado: trava com a chave, envia, grava cad_mdfe e guarda o mdfeProc só com ASCII', async () => {
		let travado;
		const http = rotas([['POST', EMITIR, (url, op) => { travado = { ...mockDb.mdfe, enviado: JSON.parse(op.body) }; return respostaHttp(200, autorizado()); }], xmlOk]);
		expect(await emitir(http)).toEqual({ situacao: 'A', mensagem: 'MDF-e autorizado.', numero: 77, serie: '26', chave_acesso: CHAVE, protocolo: PROT, ambiente: 'homologacao', xml_gravado: true });
		expect(travado.situacao_mdfe).toBe('T');
		expect(travado.chave_mdfe).toMatch(/^41261211222333000181580260000000771\d{9}$/);
		expect(travado.chave_mdfe.slice(35, 43)).toBe(travado.enviado.codigo_numerico);
		expect(mockDb.mdfe).toMatchObject({
			situacao_mdfe: 'A', chave_mdfe: CHAVE, protocolo_mdfe: PROT, ambiente_mdfe: 2, emissao_mdfe: 1, digest_value_mdfe: 'abc=', ult_motivo_mdfe: '(100) Autorizado o uso do MDF-e',
			data_emissao: '2026-12-22', hora_emissao: '10:30:00', data_transmissao: '2026-12-22', hora_transmissao: '10:30:07',
		});
		expect(mockDb.xml.XML_NFE).toContain('<MDFe>S&#227;o</MDFe>');
		expect(http.mock.calls[0][1].headers['Idempotency-Key']).toBe(`sax-mdfe-1-9-77-${AGORA.getTime()}`);
	});

	test('rejeitado (400): fica R com o motivo e pode ser transmitido de novo', async () => {
		await expect(emitir(rotas([['POST', EMITIR, respostaHttp(400, { situacao: 'rejeitada', cStat: '684', mensagem: 'CIOT deverá ser informado', chave_acesso: CHAVE })]]))).rejects.toMatchObject({ status: 422, situacao: 'R' });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'R', ult_motivo_mdfe: '(684) CIOT deverá ser informado', protocolo_mdfe: 0 });
		await expect(emitir(rotas([['POST', EMITIR, respostaHttp(200, autorizado())], xmlOk]))).resolves.toMatchObject({ situacao: 'A' });
	});

	test.each([
		['pendente (202)', () => respostaHttp(202, { situacao: 'pendente', chave_acesso: CHAVE })],
		['sem resposta (rede)', rede],
		['erro do SysNF (500)', () => respostaHttp(500, { erro: 'falha' })],
		['204, a SEFAZ já tem o MDF-e (202)', () => respostaHttp(202, { situacao: 'pendente', cStat: '204', mensagem: 'Duplicidade', chave_acesso: CHAVE })],
		['999 não catalogado (202)', () => respostaHttp(202, { situacao: 'pendente', cStat: '999', chave_acesso: CHAVE })],
		['503 sem código conhecido', () => respostaHttp(503, { erro: 'fora' })],
		['erro interno do SysNF', () => respostaHttp(500, { codigo: 'erro_interno', erro: 'x' })],
		['resposta sem situação', () => respostaHttp(200, { sucesso: true })],
	])('%s: fica P com a chave e não é reenviado', async (nome, resposta) => {
		await expect(emitir(rotas([['POST', EMITIR, resposta]]))).rejects.toMatchObject({ status: 504, situacao: 'P', chave_acesso: expect.stringMatching(/^\d{44}$/) });
		expect(mockDb.mdfe.situacao_mdfe).toBe('P');
		expect(mockDb.mdfe.chave_mdfe).toMatch(/^\d{44}$/);
		const http = rotas([]);
		await expect(emitir(http)).rejects.toMatchObject({ status: 409, situacao: 'P' });
		expect(http).not.toHaveBeenCalled();
	});

	test('409 numero_ja_utilizado: confere a chave do SysNF na SEFAZ e conclui quando autorizada', async () => {
		const usado = ['POST', EMITIR, respostaHttp(409, { codigo: 'numero_ja_utilizado', chave_acesso: CHAVE })];
		await expect(emitir(rotas([usado, sefaz('100'), xmlOk]))).resolves.toMatchObject({ situacao: 'A', chave_acesso: CHAVE, protocolo: PROT });
		Object.assign(mockDb.mdfe, { situacao_mdfe: 'N', protocolo_mdfe: 0 });
		await expect(emitir(rotas([usado, sefaz('217')]))).rejects.toMatchObject({ status: 409, situacao: 'P', codigo: 'numero_ja_utilizado', chave_acesso: CHAVE });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'P', chave_mdfe: CHAVE });
	});

	test.each([
		[422, 'xml_fora_do_schema', 422], [409, 'ambiente_divergente', 409], [403, 'tipo_nao_habilitado', 409], [500, 'assinatura_invalida', 502],
		[400, 'numero_obrigatorio', 422], [400, 'uf_divergente', 422], [422, 'dados_invalidos', 422], [422, 'modal_nao_suportado', 422], [503, 'banco_indisponivel', 503], [503, 'leiaute_indisponivel', 503],
	])('recusado antes da SEFAZ (%s %s): volta à situação e à chave anteriores', async (status, codigo, esperado) => {
		await expect(emitir(rotas([['POST', EMITIR, respostaHttp(status, { codigo, erro: 'recusado' })]]))).rejects.toMatchObject({ status: esperado, situacao: 'N', codigo });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'N', chave_mdfe: null, data_transmissao: '0000-00-00', hora_transmissao: '00:00:00' });
	});

	test('autorizado sem conseguir gravar: P com a chave, sem perder a autorização', async () => {
		mockDb.falhaGravar = true;
		await expect(emitir(rotas([['POST', EMITIR, respostaHttp(200, autorizado())]]))).rejects.toMatchObject({ status: 500, situacao: 'P', chave_acesso: CHAVE });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'P', chave_mdfe: CHAVE });
	});

	test.each([
		['autorizado', { situacao_mdfe: 'A' }], ['encerrado', { situacao_mdfe: 'E' }], ['em transmissão', { situacao_mdfe: 'T' }], ['CANCELADA = S', { situacao_mdfe: 'A', CANCELADA: 'S' }], ['rejeitado com protocolo', { situacao_mdfe: 'R', protocolo_mdfe: 5 }],
	])('%s: 409 sem chamar o SysNF', async (nome, m) => {
		Object.assign(mockDb.mdfe, m);
		const http = rotas([]);
		await expect(emitir(http)).rejects.toMatchObject({ status: 409 });
		expect(http).not.toHaveBeenCalled();
	});

	test('duas transmissões ao mesmo tempo: só uma chama o SysNF', async () => {
		const http = rotas([['POST', EMITIR, respostaHttp(200, autorizado())], xmlOk]);
		const r = await Promise.allSettled([emitir(http), emitir(http)]);
		expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
		expect(http.mock.calls.filter(([url]) => EMITIR.test(url))).toHaveLength(1);
	});

	test('pendência do cadastro: 422 com a lista, sem travar; empresa sem MDF-e: 409', async () => {
		mockPayload.erros = ['a', 'b'];
		await expect(emitir(rotas([]))).rejects.toMatchObject({ status: 422, erros: ['a', 'b'] });
		expect(mockDb.mdfe.situacao_mdfe).toBe('N');
		mockDb.empresa.SYSNF_TIPOS = 'cte';
		await expect(emitir(rotas([]))).rejects.toMatchObject({ status: 409, codigo: 'mdfe_nao_habilitado' });
	});
});

describe('prévia', () => {
	test('junta configuração, situação e cadastro; não trava', async () => {
		mockPayload.erros = ['falta X'];
		mockDb.empresa.SYSNF_TIPOS = 'cte';
		mockDb.mdfe.situacao_mdfe = 'P';
		const r = await mdfe.previa(9, { env: ENV, agora: AGORA });
		expect(r).toMatchObject({ pronto: false, erros: ['falta X'], avisos: ['aviso'], situacao: 'P', usa_sysnf: false, ambiente: 'homologacao', numero: 77, serie: '26', corpo: null });
		expect(r.pendencias).toHaveLength(3);
		expect(banco.executar).not.toHaveBeenCalled();
	});

	test('pronto', async () => {
		expect(await mdfe.previa(9, { env: ENV, agora: AGORA })).toMatchObject({ pronto: true, pendencias: [], usa_sysnf: true, corpo: { teste: true } });
	});
});

describe('consultar na SEFAZ', () => {
	const pendente = (extra = {}) => Object.assign(mockDb.mdfe, { situacao_mdfe: 'P', chave_mdfe: CHAVE, ...extra });

	test('100: pendente vira A com protocolo e XML', async () => {
		pendente();
		expect(await consultar([sefaz('100'), xmlOk])).toEqual({
			situacao: 'A', situacao_sefaz: 'autorizada', mensagem: 'MDF-e AUTORIZADO.', atualizado: true, chave_acesso: CHAVE, protocolo: PROT, cstat: '100', motivo: 'motivo', ambiente: 'homologacao',
		});
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'A', protocolo_mdfe: PROT });
		expect(mockDb.xml.XML_NFE).toContain('mdfeProc');
	});

	test('132: encerrado com a data do evento; o protocolo da autorização não é trocado pelo do evento', async () => {
		pendente({ situacao_mdfe: 'A', protocolo_mdfe: 777 });
		mockDb.xml = { XML_NFE: XML };
		const eventos = [{ tipo_evento: '110112', protocolo: '941260000000555', data: '2026-12-23T18:05:09-03:00' }];
		expect(await consultar([sefaz('132', { protocolo: '941260000000555', eventos })])).toMatchObject({ situacao: 'E', situacao_sefaz: 'encerrada', atualizado: true, protocolo: PROT });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'E', protocolo_mdfe: 777, DATA_ENCERRAMENTO: '2026-12-23', HORA_ENCERRAMENTO: '18:05:09' });
	});

	test('132 sem protocolo gravado: o do evento também não entra', async () => {
		pendente();
		mockDb.xml = { XML_NFE: XML };
		await consultar([sefaz('132', { protocolo: '555', eventos: [{ tipo_evento: '110112', protocolo: '555' }] })]);
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'E', protocolo_mdfe: 0 });
	});

	test('101: C e CANCELADA = S', async () => {
		pendente({ situacao_mdfe: 'A', protocolo_mdfe: PROT });
		mockDb.xml = { XML_NFE: XML };
		expect(await consultar([sefaz('101')])).toMatchObject({ situacao: 'C', atualizado: true });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'C', CANCELADA: 'S', protocolo_mdfe: PROT });
	});

	describe('encerrado só no MaestriaTech', () => {
		const encerrado = (extra = {}) => { pendente({ situacao_mdfe: 'E', protocolo_mdfe: PROT, DATA_ENCERRAMENTO: '2026-12-20', HORA_ENCERRAMENTO: '10:00:00', ...extra }); mockDb.xml = { XML_NFE: XML }; };
		const intacto = (extra = {}) => expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'E', DATA_ENCERRAMENTO: '2026-12-20', HORA_ENCERRAMENTO: '10:00:00', ...extra });

		test('100 sem o evento de encerramento: reabre, zera a data e avisa que precisa ser encerrado', async () => {
			encerrado();
			expect(mdfe.acoes({ situacao: 'E', chave: CHAVE }).pode_consultar_sefaz).toBe(true);
			expect(await consultar([sefaz('100')])).toMatchObject({ situacao: 'A', atualizado: true, reaberto: true, mensagem: expect.stringMatching(/ABERTO na SEFAZ.*precisa ser encerrado/) });
			expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'A', DATA_ENCERRAMENTO: '0000-00-00', HORA_ENCERRAMENTO: '00:00:00', ult_motivo_mdfe: '(100) motivo', protocolo_mdfe: PROT });
		});

		test.each([
			['132', sefaz('132')], ['100 com o evento de encerramento', sefaz('100', { eventos: [{ tipo_evento: '110112', protocolo: '5' }] })], ['999', sefaz('999')], ['217', sefaz('217')],
			['autorizada sem o cStat', sefaz('', { situacao: 'autorizada' })],
		])('%s: continua encerrado', async (nome, rota) => {
			encerrado();
			expect(await consultar([rota])).toMatchObject({ situacao: 'E', atualizado: false });
			intacto();
		});

		test('cancelado nunca reabre, nem se foi cancelado durante a consulta', async () => {
			encerrado({ CANCELADA: 'S' });
			expect(await consultar([sefaz('100')])).toMatchObject({ situacao: 'C', atualizado: false });
			intacto({ CANCELADA: 'S' });
			encerrado({ CANCELADA: 'N' });
			mockDb.travada = { CANCELADA: 'S' };
			expect(await consultar([sefaz('100')])).toMatchObject({ situacao: 'E', atualizado: false });
			intacto();
		});
	});

	test('217: pendente volta a R; autorizado não muda', async () => {
		pendente();
		expect(await consultar([sefaz('217', { protocolo: '' })])).toMatchObject({ situacao: 'R', situacao_sefaz: 'nao_consta', atualizado: true });
		pendente({ situacao_mdfe: 'A', protocolo_mdfe: PROT });
		expect(await consultar([sefaz('217', { protocolo: '' })])).toMatchObject({ situacao: 'A', atualizado: false });
	});

	test('transmissão em andamento há menos de dois minutos não é liberada; depois disso, sim', async () => {
		pendente({ situacao_mdfe: 'T', data_transmissao: '2026-12-22', hora_transmissao: '10:29:30' });
		await expect(consultar([])).rejects.toMatchObject({ status: 409, situacao: 'T' });
		expect(await consultar([sefaz('217')], new Date('2026-12-22T13:40:00Z'))).toMatchObject({ situacao: 'R' });
	});

	test('falha da consulta não muda a situação (o desktop gravava rejeitado)', async () => {
		pendente();
		expect(await consultar([sefaz('999')])).toMatchObject({ situacao: 'P', situacao_sefaz: 'desconhecida', atualizado: false });
		await expect(consultar([['GET', CONSULTAR, rede]])).rejects.toMatchObject({ status: 504 });
		expect(mockDb.mdfe.situacao_mdfe).toBe('P');
	});

	test('sem chave: 422', async () => { await expect(consultar([])).rejects.toMatchObject({ status: 422 }); });
});

describe('DAMDFE', () => {
	const damdfe = (lista) => mdfe.damdfe(9, { http: rotas(lista), env: ENV });
	const PDF = /\/api\/v1\/mdfe\/\d{44}\/pdf$/;
	const pdf = () => respostaHttp(200, undefined, { tipo: 'application/pdf' });

	test('autorizado sai do SysNF; o do desktop (404), do XML guardado; sem XML, mensagem clara', async () => {
		Object.assign(mockDb.mdfe, { situacao_mdfe: 'E', chave_mdfe: CHAVE });
		expect(await damdfe([['GET', PDF, pdf()]])).toMatchObject({ nome: `DAMDFE_${CHAVE}.pdf`, tipo: 'application/pdf' });
		await expect(damdfe([['GET', PDF, respostaHttp(404, { erro: 'x' })]])).rejects.toMatchObject({ status: 404, codigo: 'sem_xml', message: expect.stringMatching(/não está guardado/) });
		mockDb.xml = { XML_NFE: XML };
		let corpo;
		await damdfe([['GET', PDF, respostaHttp(404, { erro: 'x' })], ['POST', /\/api\/v1\/mdfe\/damdfe$/, (u, op) => { corpo = JSON.parse(op.body); return pdf(); }]]);
		expect(corpo).toEqual({ empresa_cnpj: '11222333000181', xml: XML, encerrado: {} });
	});

	test('encerrado pelo desktop: data do encerramento e o protocolo do evento, quando ele tomou o lugar do da autorização', async () => {
		Object.assign(mockDb.mdfe, { situacao_mdfe: 'E', chave_mdfe: CHAVE, protocolo_mdfe: '555', data_encerramento: '2026-12-23', hora_encerramento: '18:05:09' });
		mockDb.xml = { XML_NFE: XML };
		const corpos = [];
		const lista = () => [['GET', PDF, respostaHttp(404, { erro: 'x' })], ['POST', /\/damdfe$/, (u, op) => { corpos.push(JSON.parse(op.body)); return pdf(); }]];
		await damdfe(lista());
		mockDb.mdfe.protocolo_mdfe = PROT;
		await damdfe(lista());
		expect(corpos.map((c) => c.encerrado)).toEqual([{ protocolo: '555', quando: '2026-12-23T18:05:09-03:00' }, { quando: '2026-12-23T18:05:09-03:00' }]);
	});

	test('cancelado (mesmo com situação A) sai do XML com o protocolo do cancelamento', async () => {
		Object.assign(mockDb.mdfe, { situacao_mdfe: 'A', CANCELADA: 'S', chave_mdfe: CHAVE });
		mockDb.xml = { XML_NFE: XML, XML_PED_CANC: '<eventoMDFe><nProt>999</nProt></eventoMDFe><retEventoMDFe><infEvento><dhRegEvento>2026-12-22T12:00:00-03:00</dhRegEvento><nProt>123</nProt></infEvento></retEventoMDFe>' };
		let corpo;
		await damdfe([['POST', /\/damdfe$/, (u, op) => { corpo = JSON.parse(op.body); return pdf(); }]]);
		expect(corpo.cancelado).toEqual({ protocolo: '123', quando: '2026-12-22T12:00:00-03:00' });
	});

	test.each(['N', 'R', 'T', 'P'])('situação %s: 409', async (s) => {
		Object.assign(mockDb.mdfe, { situacao_mdfe: s, chave_mdfe: CHAVE });
		await expect(damdfe([])).rejects.toMatchObject({ status: 409 });
	});
});

describe('o que a tela pode oferecer', () => {
	test.each([
		[{ situacao: 'N' }, [true, false, false, false, false, false]], [{ situacao: 'R', chave: CHAVE }, [true, true, false, false, false, false]], [{ situacao: 'R', protocolo: 1 }, [false, false, false, false, false, false]],
		[{ situacao: 'P', chave: CHAVE }, [false, true, false, false, false, false]], [{ situacao: 'A', chave: CHAVE }, [false, true, true, true, true, true]], [{ situacao: 'E', chave: CHAVE }, [false, true, true, false, false, true]],
		[{ situacao: 'N', cancelada: 'S' }, [false, false, false, false, false, false]], [{ situacao: 'A', cancelada: 'S', chave: CHAVE }, [false, true, true, false, false, true]], [{ situacao: 'A' }, [false, false, false, false, false, false]],
	])('%j', (m, esperado) => { expect(Object.values(mdfe.acoes(m))).toEqual(esperado); });
});

describe('pagamento do frete lido do CT-e', () => {
	const ler = (contas, padrao) => {
		const consultas = jest.fn(async (sql) => {
			if (/cad_cte C/.test(sql)) return [{ ID_CTE: 12, NUMERO_CTE: 7, TOTAL_RECEBER: '890.00', NOME: 'Cliente', CPF: '1' }];
			if (/cte_parcelas P/.test(sql)) return contas.map(([BANCO, AGENCIA], i) => ({ PARCELA: i + 1, VALOR: '445.00', VENCIMENTO: '2027-01-10', BANCO, AGENCIA }));
			return padrao ? [{ BANCO: padrao[0], AGENCIA: padrao[1] }] : [];
		});
		return pagamento.doMdfe(consultas, 1, [{ tipo: 'CTE', codigo: 12 }, { tipo: 'NFE', codigo: 3 }]);
	};
	test('conta do tipo de recebimento; depois a conta padrão PIX; sem nenhuma, null', async () => {
		expect(await ler([['000-0', ''], ['756-0', '4321']], ['001-9', '1'])).toEqual([expect.objectContaining({ id: 12, total: 890, banco: { codBanco: '756', codAgencia: '4321' }, parcelas: [expect.objectContaining({ parcela: 1, valor: 445 }), expect.anything()] })]);
		expect((await ler([[null, null]], ['001-9', '3456-7']))[0].banco).toEqual({ codBanco: '001', codAgencia: '3456' });
		expect((await ler([[null, null]], null))[0].banco).toBeNull();
		expect((await ler([], ['001-9', '1']))[0]).toMatchObject({ parcelas: [], banco: null });
	});
	test('CT-e de terceiro (só a chave) não tem pagamento', async () => {
		expect(await pagamento.doMdfe(async () => [], 1, [{ tipo: 'CTE', codigo: 0, chave: CHAVE }])).toEqual([]);
	});
});

describe('rotas', () => {
	const resposta = () => {
		const res = { statusCode: 200, corpo: null, cabecalhos: {} };
		res.status = (s) => { res.statusCode = s; return res; };
		res.json = (c) => { res.corpo = c; return res; };
		res.send = res.json;
		res.set = (k, v) => { res.cabecalhos[k] = v; return res; };
		return res;
	};
	const registro = { codigo: 'abc', serie_nome: 'MD', numero: 77, situacao: 'N', situacao_nome: 'Não transmitido', transmissao: { protocolo: '' } };
	let espioes;
	beforeEach(() => {
		espioes = [jest.spyOn(mdfes, 'ler').mockResolvedValue(registro)];
		for (const f of ['previa', 'emitir', 'consultar', 'damdfe']) espioes.push(jest.spyOn(mdfe, f));
	});
	afterEach(() => espioes.forEach((e) => e.mockRestore()));
	const chamar = async (acao) => { const res = resposta(); await controller[acao]({ params: { id: '9' }, userId: 3, body: {} }, res); return res; };

	test.each([['previaEmissao', '033.20'], ['transmitir', '033.20'], ['consultarSefaz', '033.20'], ['damdfe', '033.02']])('%s sem a %s: 403 com o caminho, sem ler nem gravar', async (acao, permissao) => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== permissao);
		const res = await chamar(acao);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao, message: expect.stringContaining(permissao) });
		espioes.forEach((e) => expect(e).not.toHaveBeenCalled());
		expect(banco.executar).not.toHaveBeenCalled();
	});

	test.each(['previaEmissao', 'transmitir', 'consultarSefaz', 'damdfe'])('%s de empresa não liberada: 404', async (acao) => {
		espioes[0].mockRejectedValue(new mdfes.ErroMdfe('sem_acesso', 'x'));
		const res = await chamar(acao);
		expect(res.statusCode).toBe(404);
		espioes.slice(1).forEach((e) => expect(e).not.toHaveBeenCalled());
	});

	test('transmitir: devolve o resultado e registra antes e depois', async () => {
		espioes[2].mockResolvedValue({ situacao: 'A', chave_acesso: CHAVE, protocolo: PROT, ambiente: 'homologacao' });
		expect((await chamar('transmitir')).corpo).toMatchObject({ situacao: 'A' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_mdfe', registroId: 'abc', acao: 'A', antes: expect.objectContaining({ situacao: 'Não transmitido' }), depois: { situacao: 'Autorizado', chave: CHAVE, protocolo: PROT } }));
	});

	test('rejeição: status, lista e situação para a tela; a mudança vai para a auditoria', async () => {
		espioes[2].mockRejectedValue(Object.assign(new Error('(684) CIOT'), { status: 422, situacao: 'R' }));
		const res = await chamar('transmitir');
		expect(res.statusCode).toBe(422);
		expect(res.corpo).toEqual({ message: '(684) CIOT', erros: ['(684) CIOT'], situacao: 'R', codigo: null, chave_acesso: null });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ depois: { situacao: 'Rejeitado' } }));
	});

	test('consulta sem mudança não gera auditoria de alteração; DAMDFE abre na tela', async () => {
		espioes[3].mockResolvedValue({ situacao: 'A', situacao_sefaz: 'autorizada', atualizado: false });
		await chamar('consultarSefaz');
		expect(auditoria.registrar).not.toHaveBeenCalled();
		espioes[4].mockResolvedValue({ buffer: Buffer.from('%PDF'), nome: 'DAMDFE_1.pdf', tipo: 'application/pdf' });
		expect((await chamar('damdfe')).cabecalhos).toEqual({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="DAMDFE_1.pdf"' });
	});
});
