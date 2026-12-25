/*
 * Cancelamento e carta de correção do CT-e pelo SysNF (cte_eventos.js, cte_cancelado.js e cte_campos.js), sem banco e sem
 * rede: banco em memória, HTTP simulado, títulos e boletos simulados.
 * Rodar: npx jest test/fiscal/sysnf_cte_eventos
 */
jest.mock('../../services/contabil/fechamento_fiscal/trava_documentos', () => require('../utils/mock_trava_fiscal'));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`, prefixo: () => 'teste', config: (n) => process.env[n],
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));

const mockDb = {};
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	emTransacao: jest.fn(async (t, fn) => fn({})),
	consultar: jest.fn(async (sql) => {
		const s = sql.replace(/\s+/g, ' ');
		if (/SYSNF_URL/.test(s)) return [{ ...mockDb.empresa }];
		if (/^SELECT C\.ID_CTE/.test(s)) return [{ ...mockDb.cte, FILIAL: 1 }];
		if (/param_nfe/.test(s)) return [{ AMBIENTE: 2 }];
		if (/^SELECT ID, XML_CTE, XML_CARTA/.test(s)) return mockDb.xml ? [{ ID: 5, ...mockDb.xml }] : [];
		if (/^SELECT ID FROM teste_principal\.xml_cte/.test(s)) return mockDb.xml ? [{ ID: 5 }] : [];
		if (/cte_eventos/.test(s)) return mockDb.eventos;
		throw new Error(`consulta não prevista: ${s.slice(0, 120)}`);
	}),
	executar: jest.fn(async (sql, valores) => {
		if (mockDb.falhaAoGravar) throw new Error('banco fora do ar');
		mockDb.gravados.push({ sql: sql.replace(/\s+/g, ' ').trim(), ...valores });
		return 1;
	}),
}));
jest.mock('../../services/vendas/nota_saida_nucleo/colunas', () => ({
	atualizar: jest.fn(async (t, banco, tabela, valores) => { if (mockDb.falhaAoGravar) throw new Error('banco fora do ar'); Object.assign(mockDb.cte, valores); }),
}));
jest.mock('../../services/vendas/consulta_cte/consulta', () => ({
	tabelas: jest.fn(async () => new Set(['cte_eventos', 'xml_cte', 'cte_parcelas'])),
	lerParcelas: jest.fn(async () => mockDb.parcelas),
}));
jest.mock('../../services/financeiro/baixa/titulo', () => ({ excluirReceberGerado: jest.fn(async () => 1) }));
jest.mock('../../services/financeiro/cobranca_bancaria/exclusao', () => ({ registrados: jest.fn(async (codigos) => codigos.filter((c) => mockDb.boletos.includes(c)).map((codigo) => ({ codigo }))) }));

const travaFiscal = require('../utils/mock_trava_fiscal');
afterEach(() => { travaFiscal.estado.fechado = false; });
const { cteEventos } = require('../../services/fiscal/sysnf');
const campos = require('../../services/fiscal/sysnf/cte_campos');
const cancelado = require('../../services/fiscal/sysnf/cte_cancelado');
const titulo = require('../../services/financeiro/baixa/titulo');

const ENV = { SYSNF_LIBERADO: 'S' };
const CHAVE = '41261207266363000112570010000000151000003210';
const XML = `<?xml version="1.0"?><cteProc xmlns="http://www.portalfiscal.inf.br/cte"><CTe><infCte versao="4.00" Id="CTe${CHAVE}"><ide><CFOP>5353</CFOP><natOp>Transporte</natOp>`
	+ '<xMunFim>Londrina</xMunFim></ide><emit><xNome>Transportes &amp; Cia</xNome><enderEmit><xLgr>Rua A</xLgr></enderEmit></emit>'
	+ '<rem><xNome>Jo&#227;o</xNome><enderReme><xLgr>Rua Velha</xLgr><nro>10</nro></enderReme></rem></infCte></CTe><protCTe><infProt><nProt>141260000000009</nProt></infProt></protCTe></cteProc>';
const carta = (seq, correcoes) => `<procEventoCTe><eventoCTe><infEvento><nSeqEvento>${seq}</nSeqEvento><detEvento><evCCeCTe>${correcoes.map(([g, c, v]) => `<infCorrecao><grupoAlterado>${g}</grupoAlterado><campoAlterado>${c}</campoAlterado><valorAlterado>${v}</valorAlterado></infCorrecao>`).join('')}</evCCeCTe></detEvento></infEvento></eventoCTe></procEventoCTe>`;
const JUST = 'Frete contratado em duplicidade';

function http(status, corpo, { pdf = false, rede = false } = {}) {
	return jest.fn(async () => {
		if (rede) throw Object.assign(new Error('network timeout'), { type: 'request-timeout' });
		return {
			ok: status < 300, status, headers: { get: () => (pdf ? 'application/pdf' : 'application/json') },
			text: async () => JSON.stringify(corpo), buffer: async () => Buffer.from(pdf === true ? '%PDF-1.4' : String(pdf)),
		};
	});
}
const enviado = (h) => JSON.parse(h.mock.calls[0][1].body);
const erroDe = (p) => p.then(() => { throw new Error('devia falhar'); }, (e) => e);
const parcela = (titulo, extra = {}) => ({ id: titulo * 10, parcela: 1, valor: 100, vencimento: '2027-01-10', titulo, titulo_existe: true, baixado: false, ...extra });

beforeEach(() => {
	jest.clearAllMocks();
	process.env.SYSNF_TOKEN = 'fk_APLICACAO_SEGREDO';
	jest.spyOn(console, 'error').mockImplementation(() => {});
	Object.assign(mockDb, {
		cte: { ID_CTE: 321, NUMERO_CTE: 15, SITUACAO_CTE: 'A', CANCELADA: 'N', CHAVE_CTE: CHAVE, PROTOCOLO_CTE: 141260000000009, SERIE_NUM: '1', AMBIENTE_CTE: 2, TIPO_CTE: '0' },
		empresa: { FILIAL: 1, CNPJ: '07266363000112', SYSNF_URL: 'https://sysnf.exemplo.com.br', SYSNF_TOKEN_EMITENTE: 'et', SYSNF_TIPOS: 'cte' },
		xml: { XML_CTE: XML, XML_CARTA: '' }, eventos: [], parcelas: [], boletos: [], gravados: [], falhaAoGravar: false,
	});
});
afterEach(() => { console.error.mockRestore(); });

describe('cancelamento', () => {
	test('envia o protocolo e o XML, grava C/S e exclui os títulos em aberto', async () => {
		mockDb.parcelas = [parcela(77), parcela(78, { titulo_existe: false })];
		const h = http(200, { sucesso: true, situacao: 'cancelada', protocolo: '141260000000077', cStat: '135' });
		const r = await cteEventos.cancelar(321, { justificativa: `  ${JUST}\n` }, { http: h, env: ENV });
		expect(h.mock.calls[0][0]).toMatch(new RegExp(`/api/v1/cte/${CHAVE}/cancelar$`));
		expect(enviado(h)).toEqual({ justificativa: JUST, ambiente: 'homologacao', protocolo: '141260000000009', xml: XML });
		expect(r).toMatchObject({ situacao: 'C', protocolo: '141260000000077', titulos_excluidos: [77], titulos_mantidos: [] });
		expect(mockDb.cte).toMatchObject({ SITUACAO_CTE: 'C', CANCELADA: 'S', PROTOCOLO_CTE: 141260000000077 });
		expect(titulo.excluirReceberGerado).toHaveBeenCalledTimes(1);
		expect(mockDb.gravados).toEqual([expect.objectContaining({ sql: expect.stringMatching(/LIG_CODIGO_CT_RECEB = 0/), p: 770 })]);
	});

	test.each([
		['não autorizado', () => { mockDb.cte.SITUACAO_CTE = 'P'; }, /pendente/],
		['já cancelado', () => { mockDb.cte.CANCELADA = 'S'; }, /já está cancelado/],
		['de substituição', () => { mockDb.cte.TIPO_CTE = '3'; }, /substituição/],
		['com título recebido', () => { mockDb.parcelas = [parcela(77, { baixado: true })]; }, /título recebido \(77\)/],
		['com boleto registrado', () => { mockDb.parcelas = [parcela(77)]; mockDb.boletos = [77]; }, /boleto registrado no banco \(77\)/],
		['de mês fiscal fechado', () => { travaFiscal.estado.fechado = true; }, /mês fiscal 11\/2026 fechado/],
		['empresa sem CT-e no SysNF', () => { mockDb.empresa.SYSNF_TIPOS = 'nfe'; }, /não está habilitada/],
	])('%s: 409 sem chamar o SysNF', async (nome, preparar, mensagem) => {
		preparar();
		const h = http(200, {});
		expect(await cteEventos.previaCancelamento(321, { env: ENV })).toMatchObject({ pode: false, impedimentos: [expect.stringMatching(mensagem)] });
		expect(await erroDe(cteEventos.cancelar(321, { justificativa: JUST }, { http: h, env: ENV }))).toMatchObject({ status: 409, message: expect.stringMatching(mensagem) });
		expect(h).not.toHaveBeenCalled();
	});

	test('justificativa fora de 15 a 255 caracteres: 422', async () => {
		for (const justificativa of ['', 'curta          !', 'x'.repeat(256)]) {
			expect(await erroDe(cteEventos.cancelar(321, { justificativa }, { env: ENV }))).toMatchObject({ status: 422 });
		}
	});

	test('recusa da SEFAZ e falta de resposta não mudam o CT-e', async () => {
		const recusado = http(400, { sucesso: false, codigo: 'evento_recusado', erro: '220 - Prazo superior ao previsto', cStat: '220' });
		expect(await erroDe(cteEventos.cancelar(321, { justificativa: JUST }, { http: recusado, env: ENV }))).toMatchObject({ status: 422, message: expect.stringMatching(/220/) });
		for (const h of [http(202, { sucesso: false, codigo: 'evento_pendente', situacao: 'pendente' }), http(500, {}), http(0, {}, { rede: true })]) {
			expect(await erroDe(cteEventos.cancelar(321, { justificativa: JUST }, { http: h, env: ENV }))).toMatchObject({ status: 504, codigo: 'evento_pendente' });
		}
		expect(mockDb.cte.SITUACAO_CTE).toBe('A');
	});

	test('já cancelado no SysNF (gravação anterior falhou): conclui com o protocolo de lá', async () => {
		const h = http(409, { sucesso: false, codigo: 'ja_cancelado', protocolo: '141260000000077' });
		expect(await cteEventos.cancelar(321, { justificativa: JUST }, { http: h, env: ENV })).toMatchObject({ situacao: 'C', recuperado: true, protocolo: '141260000000077' });
	});

	test('cancelado na SEFAZ e não gravado: orienta a consultar', async () => {
		mockDb.falhaAoGravar = true;
		const h = http(200, { sucesso: true, protocolo: '1' });
		expect(await erroDe(cteEventos.cancelar(321, { justificativa: JUST }, { http: h, env: ENV }))).toMatchObject({ status: 500, codigo: 'nao_gravado', message: expect.stringMatching(/Consultar na SEFAZ/) });
	});

	test('concluir pela consulta: título recebido, com boleto ou com baixa ligada fica, com o motivo', async () => {
		mockDb.parcelas = [parcela(1), parcela(2, { baixado: true }), parcela(3), parcela(4)];
		mockDb.boletos = [3];
		titulo.excluirReceberGerado.mockImplementation(async (t, c) => { if (c === 4) throw Object.assign(new Error('baixado'), { status: 409 }); return 1; });
		const r = await cancelado.concluir(321, { protocolo: '', motivo: 'x' });
		expect(r.titulos_excluidos).toEqual([1]);
		expect(r.titulos_mantidos.map((x) => x.codigo)).toEqual([2, 3, 4]);
		expect(mockDb.cte.PROTOCOLO_CTE).toBe(141260000000009); // sem o protocolo do evento, fica o que havia
	});

	test('XML do cancelamento: do SysNF, ou 404 explicado', async () => {
		expect(await cteEventos.xmlCancelamento(321, { http: http(200, {}, { pdf: '<procEventoCTe><evCancCTe/></procEventoCTe>' }), env: ENV })).toMatchObject({ nome: `${CHAVE}-cancelamento.xml` });
		expect(await erroDe(cteEventos.xmlCancelamento(321, { http: http(404, { sucesso: false }), env: ENV }))).toMatchObject({ status: 404, message: expect.stringMatching(/desktop/) });
	});
});

describe('carta de correção', () => {
	const CORRECOES = [{ grupo: 'rem', campo: 'xLgr', valor: 'Rua São João' }, { grupo: 'ide', campo: 'natOP', valor: 'Prestação de serviço' }];
	const ok = (extra = {}) => http(200, { sucesso: true, sequencia: 1, protocolo: '141260000000088', data_registro: '2026-12-22T10:20:30-03:00', xml: '<procEventoCTe>São</procEventoCTe>', ...extra });

	test('envia as correções com a tag oficial e grava o XML só com ASCII e uma linha por correção', async () => {
		const h = ok();
		const r = await cteEventos.enviarCarta(321, { correcoes: CORRECOES }, { http: h, env: ENV });
		expect(enviado(h)).toMatchObject({ ultima_sequencia: 0, protocolo: '141260000000009', correcoes: [{ grupo: 'rem', campo: 'xLgr', valor: 'Rua São João' }, { grupo: 'ide', campo: 'natOp', valor: 'Prestação de serviço' }] });
		expect(r).toMatchObject({ sequencia: 1, correcoes: [{ nome: 'Remetente: Endereço' }, { nome: 'Identificação do CT-e: Natureza da operação' }] });
		expect(mockDb.gravados[0]).toMatchObject({ xml: '<procEventoCTe>S&#227;o</procEventoCTe>', i: 5 });
		expect(mockDb.gravados.slice(1)).toEqual([expect.objectContaining({ s: 1, d: '2026-12-22', h: '10:20:30', g: 'rem', campo: 'xLgr' }), expect.objectContaining({ campo: 'natOp' })]);
	});

	test('prévia: valor atual lido do XML, correções da última carta e próxima sequência (cartas do desktop)', async () => {
		mockDb.xml.XML_CARTA = carta(3, [['ide', 'natOP', 'Frete &amp; carga']]);
		mockDb.eventos = [{ sequencia: 3, data: '2026-12-20', hora: '08:00', protocolo: 99 }];
		const p = await cteEventos.previaCarta(321, { env: ENV });
		expect(p).toMatchObject({ pode: true, sequencia: 4, ultima: { sequencia: 3, data: '2026-12-20', protocolo: '99' }, correcoes: [{ grupo: 'ide', campo: 'natOp', valor: 'Frete & carga' }] });
		const atual = (g, c) => p.grupos.find((x) => x.grupo === g).campos.find((x) => x.campo === c).atual;
		expect([atual('rem', 'xNome'), atual('rem', 'xLgr'), atual('emit', 'xNome'), atual('dest', 'xNome')]).toEqual(['João', 'Rua Velha', 'Transportes & Cia', '']);
	});

	test.each([
		['nenhuma', []], ['campo fora da lista', [{ grupo: 'rem', campo: 'vTPrest', valor: '1' }]], ['sem valor', [{ grupo: 'rem', campo: 'xNome', valor: ' ' }]],
		['igual ao atual', [{ grupo: 'rem', campo: 'nro', valor: '10' }]], ['UF inválida', [{ grupo: 'rem', campo: 'UF', valor: 'Paraná' }]],
		['repetida', [CORRECOES[0], CORRECOES[0]]], ['longa', [{ grupo: 'rem', campo: 'xNome', valor: 'x'.repeat(501) }]],
	])('correção %s: 422 sem enviar', async (nome, correcoes) => {
		const h = ok();
		const e = await erroDe(cteEventos.enviarCarta(321, { correcoes }, { http: h, env: ENV }));
		expect(e.status).toBe(422);
		expect(e.erros).toHaveLength(1);
		expect(h).not.toHaveBeenCalled();
	});

	test('20 cartas: impedido', async () => {
		mockDb.eventos = [{ sequencia: 20 }];
		expect(await erroDe(cteEventos.enviarCarta(321, { correcoes: CORRECOES }, { env: ENV }))).toMatchObject({ status: 409, message: expect.stringMatching(/20 cartas/) });
	});

	test('registro recuperado: grava as correções que a SEFAZ tem', async () => {
		const h = ok({ recuperado: true, correcoes: [{ grupo: 'rem', campo: 'nro', valor: '12' }] });
		const r = await cteEventos.enviarCarta(321, { correcoes: CORRECOES }, { http: h, env: ENV });
		expect(r).toMatchObject({ recuperado: true, correcoes: [{ campo: 'nro', valor: '12' }] });
		expect(mockDb.gravados.filter((g) => /cte_eventos/.test(g.sql))).toHaveLength(1);
	});

	test('PDF: do XML guardado, com o do CT-e; sem carta, 404', async () => {
		expect(await erroDe(cteEventos.pdfCarta(321, { env: ENV }))).toMatchObject({ status: 404 });
		mockDb.xml.XML_CARTA = carta(1, [['rem', 'nro', '12']]);
		const h = http(200, {}, { pdf: true });
		expect((await cteEventos.pdfCarta(321, { http: h, env: ENV })).buffer.toString()).toMatch(/^%PDF/);
		expect(enviado(h)).toMatchObject({ empresa_cnpj: '07266363000112', cte_xml: XML });
	});
});

test('elemento não confunde a tag com o começo de outra (rem x remetente, UF x UFIni)', () => {
	expect(campos.valor('<UFIni>PR</UFIni><UF>SP</UF>', 'UF')).toBe('SP');
	expect(campos.elemento('<remetente>x</remetente>', 'rem')).toBe('');
});
