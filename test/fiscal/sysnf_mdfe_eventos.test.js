/*
 * Encerrar, encerrar por XML e cancelar MDF-e pelo SysNF (mdfe_eventos.js, mdfe_xml.js e as rotas em
 * controllers/vendas/mdfe.js), sem banco e sem rede: cad_mdfe e xml_mdfe em memória e SysNF simulado.
 * Rodar: npx jest test/fiscal/sysnf_mdfe_eventos
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`, prefixo: () => 'teste', config: (n) => process.env[n], porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
const mockDb = {};
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	emTransacao: jest.fn(async (t, fn) => {
		const antes = { mdfe: { ...mockDb.mdfe }, xml: mockDb.xml && { ...mockDb.xml } };
		try { return await fn('t'); } catch (e) { Object.assign(mockDb, antes); throw e; }
	}),
	consultar: jest.fn(async (sql, repl, t) => {
		const s = sql.replace(/\s+/g, ' ');
		if (/SYSNF_URL/.test(s)) return [{ ...mockDb.empresa, FILIAL: repl.f }];
		if (/^SELECT FILIAL AS filial/.test(s)) return mockDb.empresas.filter((e) => e.cnpj === repl.cnpj);
		if (/^SELECT codigo, filial FROM teste_principal\.cad_mdfe/.test(s)) return mockDb.mdfe && mockDb.mdfe.chave_mdfe === repl.chave ? [{ ...mockDb.mdfe }] : [];
		if (/^SELECT M\.codigo.* FROM teste_principal\.cad_mdfe M/.test(s)) return [{ ...mockDb.mdfe }];
		if (/FOR UPDATE$/.test(s)) { expect(t).toBe('t'); return [{ ...mockDb.mdfe, ...mockDb.mudouNoEnvio }]; }
		if (/SELECT AMBIENTE FROM teste_principal\.param_nfe/.test(s)) return [{ AMBIENTE: 1 }];
		if (/FROM teste_publico\.municipios/.test(s)) return { 3550308: [{ nome: 'São Paulo', uf: 'SP' }], 4113700: [{ nome: 'Londrina', uf: 'PR' }] }[repl.c] || [];
		if (/SHOW COLUMNS/.test(s)) return ['situacao_mdfe', 'CANCELADA', 'protocolo_mdfe', 'ult_motivo_mdfe', 'DATA_ENCERRAMENTO', 'HORA_ENCERRAMENTO'].map((Field) => ({ Field }));
		if (/SELECT CODIGO FROM teste_principal\.xml_mdfe/.test(s)) return mockDb.xml ? [{ CODIGO: 1 }] : [];
		if (/SELECT XML_NFE AS autorizado/.test(s)) return mockDb.xml ? [{ autorizado: mockDb.xml.XML_NFE, cancelamento: mockDb.xml.XML_PED_CANC }] : [];
		throw new Error(`consulta não prevista: ${s.slice(0, 120)}`);
	}),
	executar: jest.fn(async (sql, repl, t) => {
		// só a gravação dos eventos vai em transação; a da consulta na SEFAZ, não
		if (!mockDb.semTransacao) expect(t).toBe('t');
		if (mockDb.falhaGravar && mockDb.falhaGravar.test(sql)) throw new Error('banco fora');
		if (/XML_PED_CANC/.test(sql)) { mockDb.xml = { ...(mockDb.xml || {}), XML_PED_CANC: repl.xml }; return 1; }
		if (!/^UPDATE teste_principal\.cad_mdfe SET `/.test(sql)) throw new Error(`comando não previsto: ${sql.slice(0, 120)}`);
		for (const [, col, chave] of sql.matchAll(/`(\w+)` = :(\w+)/g)) mockDb.mdfe[col] = repl[chave];
		return 1;
	}),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarCodificarPk: (v) => v, verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: jest.fn(async () => '') }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn() }));

const banco = require('../../services/fiscal/sysnf/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { mdfe, mdfeEventos: eventos } = require('../../services/fiscal/sysnf');
const mdfes = require('../../services/vendas/mdfe');
const { montarChave } = require('../../services/fiscal/sysnf/mdfe_payload');
const { lerAutorizado, LIMITE } = require('../../services/fiscal/sysnf/mdfe_xml');
const controller = require('../../controllers/vendas/mdfe');

const ENV = { SYSNF_LIBERADO: 'S' };
const AGORA = new Date('2026-12-23T01:30:00Z'); // 22/12 às 22h30 em Brasília
const chaveDe = (numero, cnpj = '11222333000181') => montarChave({ emit: { enderEmit: { cMun: '4113700' } }, data_emissao: '2026-12-20T10:00:00-03:00', empresa_cnpj: cnpj, serie: '26', numero: String(numero) }, '12345678');
const CHAVE = chaveDe(77);
const PROT = '941260000000009';
const DO_EVENTO = '941260000000555';
const JUST = 'Viagem cancelada pelo cliente';
const xmlDe = ({ chave = CHAVE, chaveProt = chave, prot = PROT, cstat = '100', mod = '58', tpAmb = '2', extra = '' } = {}) => `<?xml version="1.0" encoding="UTF-8"?>${extra}<mdfeProc xmlns="http://www.portalfiscal.inf.br/mdfe" versao="3.00">`
	+ `<MDFe><infMDFe Id="MDFe${chave}" versao="3.00"><ide><tpAmb>${tpAmb}</tpAmb><mod>${mod}</mod><dhEmi>2026-12-20T10:00:00-03:00</dhEmi><UFFim>SP</UFFim></ide>`
	+ '<infDoc><infMunDescarga><cMunDescarga>3550308</cMunDescarga><xMunDescarga>SAO PAULO</xMunDescarga></infMunDescarga><infMunDescarga><cMunDescarga>4113700</cMunDescarga></infMunDescarga></infDoc></infMDFe></MDFe>'
	+ `<protMDFe versao="3.00"><infProt><tpAmb>${tpAmb}</tpAmb><chMDFe>${chaveProt}</chMDFe>${prot ? `<nProt>${prot}</nProt>` : ''}<cStat>${cstat}</cStat></infProt></protMDFe></mdfeProc>`;
const XML = xmlDe();
const EVENTO = `<procEventoMDFe><eventoMDFe><xJust>Não vai</xJust></eventoMDFe><retEventoMDFe><infEvento><nProt>${DO_EVENTO}</nProt></infEvento></retEventoMDFe></procEventoMDFe>`;

function http(status, corpo, { rede = false } = {}) {
	return jest.fn(async () => {
		if (rede) throw Object.assign(new Error('network timeout'), { type: 'request-timeout' });
		return { ok: status < 300, status, headers: { get: () => 'application/json' }, text: async () => JSON.stringify(corpo) };
	});
}
const encerrado = (extra = {}) => http(200, { sucesso: true, situacao: 'encerrada', protocolo: DO_EVENTO, cStat: '135', mensagem: 'Evento registrado e vinculado ao MDF-e', data_registro: '2026-12-22T22:30:09-03:00', xml: EVENTO, ...extra });
const cancelado = (extra = {}) => encerrado({ situacao: 'cancelada', ...extra });
const enviado = (h) => JSON.parse(h.mock.calls[0][1].body);
const erroDe = (p) => p.then(() => { throw new Error('devia falhar'); }, (e) => e);
const DADOS = { data: '2026-12-21', municipio: 3550308 };
const encerrar = (h, dados = DADOS) => eventos.encerrar(9, dados, { http: h, env: ENV, agora: AGORA });
const cancelar = (h, justificativa = JUST) => eventos.cancelar(9, { justificativa }, { http: h, env: ENV });
const opcoes = (h) => ({ http: h, env: ENV, agora: AGORA, filialLiberada: async (f) => Number(f) === 1 });
const porXml = (h, dados = {}) => eventos.encerrarXml({ xml: XML, ...DADOS, ...dados }, opcoes(h));
let inicial;
const nadaMudou = () => { expect(mockDb.mdfe).toEqual(inicial); expect(banco.executar).not.toHaveBeenCalled(); };
const preparar = (campos) => { Object.assign(mockDb.mdfe, campos); inicial = { ...mockDb.mdfe }; };

beforeEach(() => {
	process.env.SYSNF_TOKEN = 'fk_TESTE';
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	jest.spyOn(console, 'error').mockImplementation(() => {});
	Object.assign(mockDb, {
		mdfe: {
			codigo: 9, filial: 1, serie: 26, numero_mdfe: 77, situacao_mdfe: 'A', CANCELADA: 'N', chave_mdfe: CHAVE, protocolo_mdfe: PROT, ambiente_mdfe: 2, ult_motivo_mdfe: '(100) Autorizado',
			data_emissao: '2026-12-20', uf_descarregamento: 'SP', municipio_descarregamento: 3550308,
		},
		empresa: { CNPJ: '11.222.333/0001-81', SYSNF_URL: 'https://sysnf.exemplo.com.br', SYSNF_TOKEN_EMITENTE: 'et', SYSNF_TIPOS: 'mdfe' },
		empresas: [{ filial: 1, nome: 'Exemplo', cnpj: '11222333000181' }, { filial: 2, nome: 'Outra', cnpj: '11222333000262' }],
		xml: { XML_NFE: XML }, falhaGravar: null, mudouNoEnvio: {}, semTransacao: false,
	});
	inicial = { ...mockDb.mdfe };
});
afterEach(() => { console.error.mockRestore(); });

describe('encerrar', () => {
	test('prévia: data de hoje em Brasília e a cidade de descarregamento', async () => {
		expect(await eventos.previaEncerramento(9, { env: ENV, agora: AGORA })).toEqual({
			pode: true, impedimentos: [], numero: 77, serie: '26', ambiente: 'homologacao', chave: CHAVE, data_emissao: '2026-12-20',
			sugestao: { data: '2026-12-22', uf: 'SP', municipio: 3550308, municipio_nome: 'São Paulo' },
		});
		mockDb.mdfe.municipio_descarregamento = 0;
		expect((await eventos.previaEncerramento(9, { env: ENV, agora: AGORA })).sugestao).toEqual({ data: '2026-12-22', uf: 'SP', municipio: null, municipio_nome: '' });
	});

	test('aceito: grava E, a data informada, a hora do registro e o motivo; o protocolo da autorização fica', async () => {
		const h = encerrado();
		const r = await encerrar(h);
		expect(h.mock.calls[0][0]).toMatch(new RegExp(`/api/v1/mdfe/${CHAVE}/encerrar$`));
		expect(enviado(h)).toEqual({ data_encerramento: '2026-12-21', codigo_municipio: '3550308', ambiente: 'homologacao', protocolo: PROT, xml: XML });
		expect(r.resposta).toEqual({ success: true, message: 'MDF-e encerrado.', situacao: 'E', protocolo_evento: DO_EVENTO, data_registro: '2026-12-22T22:30:09-03:00' });
		expect(mockDb.mdfe).toEqual({ ...inicial, situacao_mdfe: 'E', DATA_ENCERRAMENTO: '2026-12-21', HORA_ENCERRAMENTO: '22:30:09', ult_motivo_mdfe: '(135) Evento registrado e vinculado ao MDF-e' });
	});

	test('antigo com o protocolo do evento no lugar do da autorização: envia o do XML', async () => {
		preparar({ protocolo_mdfe: '777' });
		const h = encerrado();
		await encerrar(h);
		expect(enviado(h).protocolo).toBe(PROT);
		expect(mockDb.mdfe.protocolo_mdfe).toBe('777');
	});

	test('ambiente é o do MDF-e; sem XML e sem ambiente gravado, o da empresa', async () => {
		preparar({ ambiente_mdfe: 0 });
		const h = encerrado();
		await encerrar(h);
		expect(enviado(h).ambiente).toBe('homologacao');
		preparar({ situacao_mdfe: 'A' });
		mockDb.xml = null;
		const h2 = encerrado();
		await encerrar(h2);
		expect(enviado(h2)).toEqual({ data_encerramento: '2026-12-21', codigo_municipio: '3550308', ambiente: 'producao', protocolo: PROT });
	});

	test.each([
		['hoje', '2026-12-22', null], ['no dia da emissão', '2026-12-20', null],
		['amanhã em Brasília, já virado em UTC', '2026-12-23', /depois de hoje/], ['antes da emissão', '2026-12-19', /antes da emissão do MDF-e \(20\/12\/2026\)/],
		['dia que não existe', '2026-02-30', /Informe a data/], ['formato inválido', '22/12/2026', /Informe a data/], ['vazia', '', /Informe a data/],
	])('data: %s', async (nome, data, mensagem) => {
		const h = encerrado();
		if (!mensagem) { await encerrar(h, { ...DADOS, data }); expect(mockDb.mdfe.DATA_ENCERRAMENTO).toBe(data); return; }
		expect(await erroDe(encerrar(h, { ...DADOS, data }))).toMatchObject({ status: 422, message: expect.stringMatching(mensagem) });
		expect(h).not.toHaveBeenCalled();
		nadaMudou();
	});

	test.each([[9999999, /não foi encontrada/], ['35503', /não foi encontrada/], [undefined, /Informe a cidade/], [{ a: 1 }, /não foi encontrada/]])('município %p: 422 sem enviar', async (municipio, mensagem) => {
		const h = encerrado();
		expect(await erroDe(encerrar(h, { ...DADOS, municipio }))).toMatchObject({ status: 422, message: expect.stringMatching(mensagem) });
		expect(h).not.toHaveBeenCalled();
	});

	test('repetição: o registro recuperado da SEFAZ é gravado com a data que ela tem', async () => {
		const h = encerrado({ recuperado: true, data_encerramento: '2026-12-20', codigo_municipio: '4113700' });
		const r = await encerrar(h);
		expect(r.resposta).toMatchObject({ recuperado: true, message: expect.stringMatching(/já estava registrado/) });
		expect(r.log).toMatchObject({ data: '2026-12-20', cidade: 'Londrina/PR' });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'E', DATA_ENCERRAMENTO: '2026-12-20' });
	});

	test('homologação simulada: a marca e o aviso chegam à tela', async () => {
		expect((await encerrar(encerrado({ simulado: true, aviso: 'sem valor fiscal' }))).resposta).toMatchObject({ simulado: true, aviso: 'sem valor fiscal' });
	});
});

describe('cancelar', () => {
	test('aceito: C, CANCELADA = S, XML do evento só com ASCII; o protocolo e o XML da autorização ficam', async () => {
		const h = cancelado();
		const r = await cancelar(h, `  ${JUST}\n`);
		expect(h.mock.calls[0][0]).toMatch(new RegExp(`/api/v1/mdfe/${CHAVE}/cancelar$`));
		expect(enviado(h)).toEqual({ justificativa: JUST, ambiente: 'homologacao', protocolo: PROT, xml: XML });
		expect(r).toMatchObject({ resposta: { success: true, situacao: 'C', protocolo_evento: DO_EVENTO }, log: { justificativa: JUST, protocolo: DO_EVENTO } });
		expect(mockDb.mdfe).toEqual({ ...inicial, situacao_mdfe: 'C', CANCELADA: 'S', ult_motivo_mdfe: '(135) Evento registrado e vinculado ao MDF-e' });
		expect(mockDb.xml.XML_NFE).toBe(XML);
		expect(mockDb.xml.XML_PED_CANC).toContain('N&#227;o vai');
	});

	test('sem linha em xml_mdfe, o XML do cancelamento entra numa nova', async () => {
		mockDb.xml = null;
		await cancelar(cancelado());
		expect(mockDb.xml.XML_PED_CANC).toContain('eventoMDFe');
	});

	test('justificativa fora de 15 a 255 caracteres (depois do trim): 422', async () => {
		for (const j of [undefined, '', `curta${' '.repeat(20)}`, 'x'.repeat(256)]) expect(await erroDe(cancelar(cancelado(), j === undefined ? null : j))).toMatchObject({ status: 422 });
		nadaMudou();
		await cancelar(cancelado(), 'x'.repeat(255));
		expect(mockDb.mdfe.situacao_mdfe).toBe('C');
	});
});

describe.each([['encerrar', encerrar, encerrado, 'previaEncerramento'], ['cancelar', cancelar, cancelado, 'previaCancelamento']])('%s: regras comuns', (nome, acao, sucesso, previa) => {
	test.each([
		['CANCELADA = S com situação A', { CANCELADA: 'S' }, /já está cancelado/], ['cancelado', { situacao_mdfe: 'C' }, /já está cancelado/], ['encerrado', { situacao_mdfe: 'E' }, /encerrado/],
		['pendente', { situacao_mdfe: 'P' }, /pendente.*Consultar/], ['não transmitido', { situacao_mdfe: 'N' }, /não transmitido/], ['sem chave', { chave_mdfe: null }, /chave de acesso/],
	])('%s: 409 sem chamar o SysNF', async (caso, campos, mensagem) => {
		preparar(campos);
		const h = sucesso();
		expect(await eventos[previa](9, { env: ENV, agora: AGORA })).toMatchObject({ pode: false, impedimentos: [expect.stringMatching(mensagem)] });
		expect(await erroDe(acao(h))).toMatchObject({ status: 409, message: expect.stringMatching(mensagem) });
		expect(h).not.toHaveBeenCalled();
		nadaMudou();
	});

	test('empresa sem MDF-e no SysNF: 409', async () => {
		mockDb.empresa.SYSNF_TIPOS = 'cte';
		expect(await erroDe(acao(sucesso()))).toMatchObject({ status: 409, message: expect.stringMatching(/não está habilitada/) });
	});

	test('recusa da SEFAZ: 422 com o motivo e nada muda', async () => {
		expect(await erroDe(acao(http(400, { sucesso: false, codigo: 'evento_recusado', erro: '999 - Motivo da recusa', cStat: '999' })))).toMatchObject({ status: 422, codigo: 'evento_recusado', cstat: '999', message: expect.stringMatching(/999 - Motivo da recusa/) });
		nadaMudou();
	});

	test.each([
		['202', () => http(202, { sucesso: false, codigo: 'evento_pendente' })], ['202 sem o campo sucesso', () => http(202, { codigo: 'evento_pendente', situacao: 'pendente' })], ['500', () => http(500, {})],
		['rede', () => http(0, {}, { rede: true })], ['202 com cStat', () => http(202, { sucesso: false, codigo: 'evento_pendente', cStat: '999' })], ['200 sem a situação', () => http(200, { sucesso: true })], ['200 com o MDF-e ainda autorizado', () => http(200, { sucesso: true, situacao: 'autorizada' })],
	])('sem resposta conclusiva (%s): 504, nada muda e repetir funciona', async (caso, resposta) => {
		expect(await erroDe(acao(resposta()))).toMatchObject({ status: 504, codigo: 'evento_pendente', message: expect.stringMatching(/pode ter sido registrado.*envie de novo/) });
		nadaMudou();
		expect((await acao(sucesso({ recuperado: true }))).resposta.recuperado).toBe(true);
	});

	test.each([
		[500, 'assinatura_invalida', 502], [503, 'banco_indisponivel', 503], [503, 'leiaute_indisponivel', 503], [409, 'numero_ja_utilizado', 409], [400, 'ambiente_invalido', 422], [403, 'tipo_nao_habilitado', 409], [404, 'nao_encontrado', 422], [404, 'emitente_nao_cadastrado', 409], [422, 'sem_protocolo', 422],
		[409, 'ambiente_divergente', 409], [409, 'mdfe_simulado', 409], [422, 'xml_de_outro_mdfe', 422], [422, 'dados_invalidos', 422],
	])('SysNF %s %s: %s, e nada muda', async (status, codigo, esperado) => {
		expect(await erroDe(acao(http(status, { sucesso: false, codigo, erro: 'recusado' })))).toMatchObject({ status: esperado, codigo });
		nadaMudou();
	});

	test('recusa sem cStat: a conexão nem abriu, e a mensagem não diz que a SEFAZ recusou', async () => {
		const e = await erroDe(acao(http(400, { sucesso: false, codigo: 'evento_recusado', cStat: null, erro: 'cadeia ICP-Brasil ausente' })));
		expect(e).toMatchObject({ status: 503, codigo: 'sefaz_sem_conexao', message: 'Não foi possível conectar à SEFAZ e nada foi enviado: cadeia ICP-Brasil ausente' });
		nadaMudou();
	});

	test('dado que o leiaute não aceita: mostra o motivo do SysNF', async () => {
		expect((await erroDe(acao(http(422, { sucesso: false, codigo: 'dados_invalidos', erro: 'justificativa com caractere não aceito', erros: ['x'] })))).message).toMatch(/caractere não aceito/);
	});

	test('aceito na SEFAZ sem conseguir gravar, ou com a situação mudada no meio: avisa e manda consultar', async () => {
		mockDb.falhaGravar = nome === 'cancelar' ? /XML_PED_CANC/ : /cad_mdfe/;
		expect(await erroDe(acao(sucesso()))).toMatchObject({ status: 500, codigo: 'nao_gravado', message: expect.stringMatching(new RegExp(`na SEFAZ \\(protocolo ${DO_EVENTO}\\).*Consultar na SEFAZ`)) });
		expect(mockDb.mdfe).toEqual(inicial);
		mockDb.falhaGravar = null;
		mockDb.mudouNoEnvio = nome === 'cancelar' ? { situacao_mdfe: 'E' } : { CANCELADA: 'S' };
		expect(await erroDe(acao(sucesso()))).toMatchObject({ codigo: 'nao_gravado' });
		expect(mockDb.mdfe).toEqual(inicial);
	});
});

describe('encerrar por XML', () => {
	test('prévia do que está no MaestriaTech e do que não está', async () => {
		const esperado = {
			pode: true, impedimentos: [], chave: CHAVE, numero: 77, serie: '26', ambiente: 'homologacao', protocolo: PROT, data_emissao: '2026-12-20', filial: 1, empresa_nome: 'Exemplo',
			sugestao: { data: '2026-12-22', uf: 'SP', municipio: 3550308, municipio_nome: 'São Paulo' },
		};
		expect(await eventos.previaXml(XML, opcoes())).toEqual({ ...esperado, id: 9 });
		mockDb.mdfe = null;
		expect(await eventos.previaXml(`\uFEFF${XML}`, opcoes())).toEqual({ ...esperado, id: null });
	});

	test('no MaestriaTech: grava a situação E, e não só a data como o desktop', async () => {
		expect(await porXml(encerrado())).toMatchObject({ id: 9, numero: 77, serie: '26', resposta: { situacao: 'E' } });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'E', DATA_ENCERRAMENTO: '2026-12-21', protocolo_mdfe: PROT });
	});

	test('no MaestriaTech sem o XML guardado: o protocolo e o ambiente saem do arquivo', async () => {
		mockDb.xml = null;
		preparar({ protocolo_mdfe: 0, ambiente_mdfe: 0 });
		const h = encerrado();
		await porXml(h);
		expect(enviado(h)).toMatchObject({ protocolo: PROT, ambiente: 'homologacao', xml: XML });
	});

	test('no MaestriaTech e já encerrado ou cancelado: as mesmas regras', async () => {
		preparar({ CANCELADA: 'S' });
		expect(await eventos.previaXml(XML, opcoes())).toMatchObject({ pode: false, impedimentos: ['O MDF-e já está cancelado.'] });
		const h = encerrado();
		expect(await erroDe(porXml(h))).toMatchObject({ status: 409 });
		expect(h).not.toHaveBeenCalled();
	});

	test('fora do MaestriaTech: só envia o evento; chave, protocolo e ambiente mandados pela tela não valem', async () => {
		mockDb.mdfe = null;
		const h = encerrado();
		const r = await porXml(h, { chave: chaveDe(1), protocolo: '1', ambiente: 'producao' });
		expect(r).toMatchObject({ id: null, resposta: { success: true, situacao: 'E' }, log: { chave: CHAVE } });
		expect(h.mock.calls[0][0]).toContain(CHAVE);
		expect(enviado(h)).toMatchObject({ protocolo: PROT, ambiente: 'homologacao' });
		expect(banco.executar).not.toHaveBeenCalled();
	});

	test('fora do MaestriaTech: data antes da emissão do XML é recusada; recusa e falta de resposta seguem as mesmas regras', async () => {
		mockDb.mdfe = null;
		expect(await erroDe(porXml(encerrado(), { data: '2026-12-19' }))).toMatchObject({ status: 422 });
		expect(await erroDe(porXml(http(202, { sucesso: false, codigo: 'evento_pendente' })))).toMatchObject({ status: 504, chave_acesso: CHAVE });
	});

	test('empresa não liberada, desconhecida, ou MDF-e gravado em empresa não liberada: a mesma resposta', async () => {
		const h = encerrado();
		const respostas = [];
		for (const cnpj of ['11222333000262', '59187242000189']) respostas.push(await erroDe(eventos.previaXml(xmlDe({ chave: chaveDe(5, cnpj) }), opcoes())));
		preparar({ filial: 2 });
		respostas.push(await erroDe(porXml(h)));
		for (const e of respostas) expect({ status: e.status, message: e.message, codigo: e.codigo }).toEqual({ status: 404, message: 'O MDF-e do arquivo não é de uma empresa liberada para você.', codigo: 'empresa_nao_liberada' });
		expect(h).not.toHaveBeenCalled();
		nadaMudou();
	});

	test.each([
		['vazio', '', /Envie o arquivo/], ['que não é texto', { a: 1 }, /Envie o arquivo/], ['com DOCTYPE', xmlDe({ extra: '<!DOCTYPE a [<!ENTITY b "c">]>' }), /DOCTYPE/], ['com ENTITY', xmlDe({ extra: '<!-- --><!ENTITY b "c">' }), /ENTITY/],
		['grande demais', `${XML}${' '.repeat(10)}<!--${'á'.repeat(LIMITE / 2)}-->`, /2 MB/], ['que não é XML', 'isto não é xml', /não é/], ['cortado', XML.slice(0, -30), /XML válido/],
		['de outro documento', '<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"/>', /não é o XML de um MDF-e/], ['sem o namespace', XML.replace(/ xmlns="[^"]+"/, ''), /não é o XML de um MDF-e/],
		['sem protocolo', xmlDe({ prot: '' }), /protocolo de autorização/], ['só o MDF-e assinado', XML.replace(/<protMDFe[\s\S]*<\/protMDFe>/, ''), /protocolo de autorização/],
		['com o protocolo de outra chave', xmlDe({ chaveProt: chaveDe(78) }), /outro MDF-e/], ['não autorizado', xmlDe({ cstat: '204' }), /retorno 204/], ['de outro modelo', xmlDe({ mod: '57' }), /modelo 58/],
		['com a chave inválida', xmlDe({ chave: `${CHAVE.slice(0, 43)}${(Number(CHAVE[43]) + 1) % 10}` }), /chave de acesso do arquivo é inválida/], ['com dois protocolos', XML.replace('</mdfeProc>', '<protMDFe/></mdfeProc>'), /mais de um protMDFe/],
		['sem o ambiente', xmlDe({ tpAmb: '3' }), /ambiente/],
	])('arquivo %s: 422 sem consultar o banco', async (nome, xml, mensagem) => {
		expect(await erroDe(eventos.previaXml(xml, opcoes()))).toMatchObject({ status: 422, codigo: 'arquivo_invalido', message: expect.stringMatching(mensagem) });
		expect(banco.consultar).not.toHaveBeenCalled();
	});

	test('texto do XML é dado: a cidade do arquivo não entra na resposta sem passar pelo cadastro', async () => {
		const x = XML.replace('SAO PAULO', '&lt;img src=x&gt;');
		expect(lerAutorizado(x).municipio_nome).toBe('<img src=x>');
		expect(JSON.stringify(await eventos.previaXml(x, opcoes()))).not.toContain('<img');
	});
});

describe('a SEFAZ já tinha o evento (409 ja_encerrado / ja_cancelado): o MaestriaTech é acertado pela consulta', () => {
	const DTENC = '<procEventoMDFe><eventoMDFe><dtEnc>2026-12-20</dtEnc></eventoMDFe></procEventoMDFe>';
	const encerramento = { cStat: '132', xMotivo: 'Encerrado', eventos: [{ tipo_evento: '110112', protocolo: DO_EVENTO, data: '2026-12-21T08:00:00-03:00', xml: DTENC }] };
	const cancelamento = (xml) => ({ cStat: '101', xMotivo: 'Cancelado', eventos: [{ tipo_evento: '110111', protocolo: DO_EVENTO, xml }] });
	/** SysNF: o evento responde 409, a consulta devolve `sefaz` e o XML do cancelamento existe ou não. */
	const sysnf = (codigo, sefaz, { xmlCancelamento = null, corpo = {} } = {}) => jest.fn(async (url, op) => {
		const json = (status, c) => ({ ok: status < 300, status, headers: { get: () => 'application/json' }, text: async () => JSON.stringify(c) });
		if (op.method === 'POST') return json(409, { sucesso: false, codigo, erro: 'já', protocolo: null, cStat: null, data_registro: null, ...corpo });
		if (/xml\?tipo=cancelamento$/.test(url)) return xmlCancelamento ? { ok: true, status: 200, headers: { get: () => 'application/xml' }, buffer: async () => Buffer.from(xmlCancelamento) } : json(404, { codigo: 'sem_evento' });
		return sefaz ? json(200, { sucesso: true, sefaz }) : json(500, {});
	});
	beforeEach(() => { mockDb.semTransacao = true; });

	test('encerrar o já encerrado: E com a data do evento registrado, e não a da tela', async () => {
		// a leitura depois da consulta traz a data que ela gravou
		banco.consultar.mockClear();
		const h = sysnf('ja_encerrado', encerramento, { corpo: { protocolo: DO_EVENTO, cStat: '135' } });
		const r = await encerrar(h);
		expect(r.resposta).toMatchObject({ success: true, situacao: 'E', recuperado: true, protocolo_evento: DO_EVENTO, message: 'O encerramento já estava registrado na SEFAZ e foi gravado no MaestriaTech.' });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'E', DATA_ENCERRAMENTO: '2026-12-20', HORA_ENCERRAMENTO: '08:00:00', protocolo_mdfe: PROT });
		expect(r.log.cidade).toBe('');
	});

	test('cancelar o já cancelado: C, com o XML da consulta ou, sem ele, o do SysNF', async () => {
		expect((await cancelar(sysnf('ja_cancelado', cancelamento(EVENTO)))).resposta).toMatchObject({ situacao: 'C', recuperado: true, protocolo_evento: null });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'C', CANCELADA: 'S', protocolo_mdfe: PROT });
		expect(mockDb.xml.XML_PED_CANC).toContain('eventoMDFe');
		Object.assign(mockDb, { mdfe: { ...inicial }, xml: { XML_NFE: XML } });
		await cancelar(sysnf('ja_cancelado', cancelamento(''), { xmlCancelamento: EVENTO }));
		expect(mockDb.xml.XML_PED_CANC).toContain('eventoMDFe');
	});

	test('o outro evento: 409 dizendo o que há na SEFAZ, com o MaestriaTech já atualizado', async () => {
		expect(await erroDe(encerrar(sysnf('ja_cancelado', cancelamento(EVENTO))))).toMatchObject({ status: 409, situacao: 'C', atualizado: true, message: 'O MDF-e já está cancelado na SEFAZ. A situação no MaestriaTech foi atualizada pela consulta na SEFAZ.' });
		expect(mockDb.mdfe).toMatchObject({ situacao_mdfe: 'C', CANCELADA: 'S' });
		mockDb.mdfe = { ...inicial };
		expect(await erroDe(cancelar(sysnf('ja_encerrado', encerramento)))).toMatchObject({ status: 409, situacao: 'E', atualizado: true });
		expect(mockDb.mdfe.situacao_mdfe).toBe('E');
	});

	test('a consulta também falhou: nada muda e a mensagem manda consultar mais tarde', async () => {
		const e = await erroDe(encerrar(sysnf('ja_encerrado', null)));
		expect(e).toMatchObject({ status: 409, message: expect.stringMatching(/já está encerrado na SEFAZ\. Não foi possível atualizar o SAX agora/) });
		expect(e.atualizado).toBeUndefined();
		nadaMudou();
	});

	test('por XML fora do MaestriaTech: não consulta nem grava, e a mensagem não fala do MaestriaTech', async () => {
		mockDb.mdfe = null;
		const h = sysnf('ja_encerrado', null);
		expect((await porXml(h)).resposta).toMatchObject({ situacao: 'E', recuperado: true, message: 'O encerramento já estava registrado na SEFAZ.' });
		expect(h).toHaveBeenCalledTimes(1);
		expect(await erroDe(porXml(sysnf('ja_cancelado', null)))).toMatchObject({ status: 409, message: 'O MDF-e já está cancelado na SEFAZ.' });
	});
});

describe('rotas', () => {
	const registro = { codigo: 'abc', serie_nome: 'MD', numero: 77, situacao: 'A', situacao_nome: 'Autorizado', transmissao: { protocolo: PROT } };
	const RESPOSTA = { success: true, message: 'ok', situacao: 'E', protocolo_evento: DO_EVENTO, data_registro: null };
	const LOG = { protocolo: DO_EVENTO, data: '2026-12-21', cidade: 'São Paulo/SP', ambiente: 'homologacao', chave: CHAVE, justificativa: JUST };
	const FUNCOES = ['previaEncerramento', 'encerrar', 'previaCancelamento', 'cancelar', 'previaXml', 'encerrarXml'];
	let ler; let servico;
	beforeEach(() => {
		ler = jest.spyOn(mdfes, 'ler').mockResolvedValue(registro);
		servico = Object.fromEntries(FUNCOES.map((f) => [f, jest.spyOn(eventos, f).mockResolvedValue({})]));
	});
	afterEach(() => { ler.mockRestore(); Object.values(servico).forEach((e) => e.mockRestore()); });
	const chamar = async (acao, body = {}) => {
		const res = { statusCode: 200, corpo: null };
		res.status = (s) => { res.statusCode = s; return res; };
		res.json = (c) => { res.corpo = c; return res; };
		await controller[acao]({ params: { id: '9' }, userId: 3, body }, res);
		return res;
	};
	const ROTAS = [['previaEncerramento', '033.20'], ['encerrar', '033.20'], ['previaCancelamento', '033.03'], ['cancelar', '033.03'], ['previaEncerrarXml', '033.20'], ['encerrarXml', '033.20']];

	test.each(ROTAS)('%s sem a %s: 403 com o caminho, sem ler, enviar nem gravar', async (acao, permissao) => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== permissao);
		const res = await chamar(acao, { xml: XML });
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao, message: expect.stringContaining(permissao) });
		[ler, ...Object.values(servico)].forEach((e) => expect(e).not.toHaveBeenCalled());
		expect(banco.executar).not.toHaveBeenCalled();
	});

	test.each(ROTAS.slice(0, 4))('%s de empresa não liberada: 404', async (acao) => {
		ler.mockRejectedValue(new mdfes.ErroMdfe('sem_acesso', 'x'));
		expect((await chamar(acao)).statusCode).toBe(404);
		Object.values(servico).forEach((e) => expect(e).not.toHaveBeenCalled());
	});

	test('encerrar: só data e cidade seguem para o serviço; histórico com antes e depois', async () => {
		servico.encerrar.mockResolvedValue({ resposta: RESPOSTA, log: LOG });
		expect((await chamar('encerrar', { ...DADOS, chave: 'x', protocolo: '1' })).corpo).toEqual(RESPOSTA);
		expect(servico.encerrar).toHaveBeenCalledWith(9, DADOS);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'cad_mdfe', registroId: 'abc', acao: 'A', antes: { situacao: 'Autorizado' }, depois: { situacao: 'Encerrado', protocolo_evento: DO_EVENTO, data_encerramento: '2026-12-21', cidade_encerramento: 'São Paulo/SP' },
		}));
	});

	test('cancelar: a justificativa e o protocolo do evento vão para o histórico', async () => {
		servico.cancelar.mockResolvedValue({ resposta: { ...RESPOSTA, situacao: 'C' }, log: LOG });
		await chamar('cancelar', { justificativa: JUST });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ depois: { situacao: 'Cancelado', protocolo_evento: DO_EVENTO, justificativa: JUST } }));
	});

	test('por XML: histórico pelo código do MaestriaTech ou, fora dele, pela chave', async () => {
		servico.encerrarXml.mockResolvedValue({ resposta: RESPOSTA, log: LOG, id: 9, numero: 77, serie: '26' });
		await chamar('encerrarXml', { xml: XML, ...DADOS });
		servico.encerrarXml.mockResolvedValue({ resposta: RESPOSTA, log: LOG, id: null, numero: 77, serie: '26' });
		await chamar('encerrarXml', { xml: XML, ...DADOS });
		expect(auditoria.registrar.mock.calls.map(([, o]) => o.registroId)).toEqual([9, CHAVE]);
		expect(auditoria.registrar.mock.calls[1][1].descricao).toMatch(/não está no SAX/);
	});

	test('recusa: status e mensagem para a tela, tentativa no log e nenhum histórico de alteração', async () => {
		servico.cancelar.mockRejectedValue(Object.assign(new Error('A SEFAZ recusou o cancelamento: x'), { status: 422, codigo: 'evento_recusado' }));
		const res = await chamar('cancelar', { justificativa: JUST });
		expect(res).toMatchObject({ statusCode: 422, corpo: { message: 'A SEFAZ recusou o cancelamento: x', codigo: 'evento_recusado' } });
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/NÃO CONCLUÍDO/));
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('409 com a situação acertada pela consulta: a mudança entra no histórico', async () => {
		servico.encerrar.mockRejectedValue(Object.assign(new Error('já cancelado'), { status: 409, codigo: 'ja_cancelado', situacao: 'C', atualizado: true }));
		expect((await chamar('encerrar', DADOS)).statusCode).toBe(409);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ registroId: 'abc', antes: { situacao: 'Autorizado' }, depois: { situacao: 'Cancelado' } }));
	});
});
