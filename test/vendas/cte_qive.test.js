/*
 * Testes dos Conhecimentos de Transporte Qive (services/vendas/cte_qive), sem banco e sem a Qive: filtros, resumo do
 * CT-e pelo XML (tomador, valor como o desktop), busca/situação/ordem/página, a conferência do faturamento do desktop,
 * a montagem da chamada à Qive (POST /v1/dfe/cte), a leitura da resposta e o paginador.
 * O fluxo completo (lista com o faturamento no SAX, prévia e XML) foi testado no banco real com um simulador da Qive.
 * Rodar: npx jest test/vendas/cte_qive
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('node-fetch', () => jest.fn());

const fetch = require('node-fetch');
const regras = require('../../services/vendas/cte_qive/regras');
const catalogo = require('../../services/vendas/cte_qive/catalogo');
const cliente = require('../../services/vendas/qive/cliente');

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const CHAVE = '42261100000000000191570010000004561000004567';

const xmlCte = ({ toma = '<toma3><toma>0</toma></toma3>', imp = '<imp><ICMS><ICMS00><CST>00</CST><vICMS>36.00</vICMS></ICMS00></ICMS></imp>', destDoc = '<CPF>12345678909</CPF>' } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<cteProc xmlns="http://www.portalfiscal.inf.br/cte" versao="4.00"><CTe><infCte Id="CTe${CHAVE}" versao="4.00">
<ide><CFOP>6353</CFOP><natOp>PRESTACAO DE SERVICO DE TRANSPORTE</natOp><mod>57</mod><serie>1</serie><nCT>456</nCT><dhEmi>2026-11-12T08:00:00-03:00</dhEmi>
<tpCTe>0</tpCTe><modal>01</modal><xMunIni>JOINVILLE</xMunIni><UFIni>SC</UFIni><xMunFim>CURITIBA</xMunFim><UFFim>PR</UFFim>${toma}</ide>
<emit><CNPJ>00000000000191</CNPJ><xNome>TRANSPORTADORA TESTE &amp; CIA</xNome><enderEmit><xMun>JOINVILLE</xMun><UF>SC</UF></enderEmit></emit>
<rem><CNPJ>11222333000181</CNPJ><xNome>REMETENTE TESTE</xNome><enderReme><xMun>JOINVILLE</xMun><UF>SC</UF></enderReme></rem>
<dest>${destDoc}<xNome>DESTINATARIO TESTE</xNome></dest>
<vPrest><vTPrest>300.00</vTPrest><vRec>300.00</vRec></vPrest>${imp}
<infCTeNorm><infCarga><vCarga>15000.00</vCarga><proPred>PECAS</proPred></infCarga><infDoc><infNFe><chave>42261111222333000181550010000012341000012345</chave></infNFe></infDoc></infCTeNorm>
</infCte></CTe><protCTe><infProt><chCTe>${CHAVE}</chCTe><nProt>342260000000001</nProt><cStat>100</cStat></infProt></protCTe></cteProc>`;

describe('normalizarConsulta', () => {
	const hoje = new Date(2026, 10, 19);
	test('sem período: os últimos 10 dias, tomador e só o CNPJ da empresa, como o desktop', () => {
		expect(regras.normalizarConsulta({ empresa: '2' }, hoje)).toEqual({ empresa: 2, de: '2026-11-09', ate: '2026-11-19', tipo: 'tomador', somente_cnpj: true });
	});
	test('tipos do desktop (Tomador, Não tomador) e validações', () => {
		expect(regras.normalizarConsulta({ empresa: 1, tipo: 'nao_tomador', somente_cnpj: 'N' }, hoje)).toMatchObject({ tipo: 'nao_tomador', somente_cnpj: false });
		expect(() => regras.normalizarConsulta({ empresa: 1, tipo: 'emissor' }, hoje)).toThrow('Tipo de nota inválido.');
		expect(() => regras.normalizarConsulta({}, hoje)).toThrow('Escolha a empresa.');
		expect(() => regras.normalizarConsulta({ empresa: 1, de: '2026-11-20', ate: '2026-11-01' }, hoje)).toThrow('A data inicial é maior que a final.');
	});
});

describe('resumirCte', () => {
	test('partes, número, série, CFOP, percurso, carga, NF-e transportadas e protocolo', () => {
		const r = regras.resumirCte(CHAVE, xmlCte());
		expect(r).toMatchObject({
			chave: CHAVE, numero: 456, serie: 1, modelo: '57', emissao: '2026-11-12', cfop: '6353', modal: 'Rodoviário', tipo_cte: 'Normal',
			percurso: 'JOINVILLE/SC → CURITIBA/PR', emitente: 'TRANSPORTADORA TESTE & CIA', emitente_doc: '00000000000191',
			remetente_doc: '11222333000181', destinatario_doc: '12345678909', valor_carga: 15000, produto_predominante: 'PECAS',
			notas_transportadas: ['42261111222333000181550010000012341000012345'], protocolo: '342260000000001', situacao_sefaz: '100', valor_icms: 36,
		});
		expect(r._partes.remetente).toMatchObject({ municipio: 'JOINVILLE', uf: 'SC' });
		expect(regras.semInternos(r)._partes).toBeUndefined();
	});
	test('valor como o desktop: imp/vTotDFe quando existe; senão vPrest/vTPrest', () => {
		expect(regras.resumirCte(CHAVE, xmlCte()).valor).toBe(300);
		expect(regras.resumirCte(CHAVE, xmlCte({ imp: '<imp><vTotDFe>312.50</vTotDFe></imp>' }))).toMatchObject({ valor: 312.5, valor_prestacao: 300 });
	});
	test('tomador: toma3 (remetente, destinatário...) e toma4 (outros)', () => {
		expect(regras.resumirCte(CHAVE, xmlCte())).toMatchObject({ tomador_papel: 'remetente', tomador: 'REMETENTE TESTE', tomador_doc: '11222333000181' });
		expect(regras.resumirCte(CHAVE, xmlCte({ toma: '<toma3><toma>3</toma></toma3>' }))).toMatchObject({ tomador_papel: 'destinatario', tomador_doc: '12345678909' });
		expect(regras.resumirCte(CHAVE, xmlCte({ toma: '<toma4><toma>4</toma><CNPJ>99888777000166</CNPJ><xNome>PAGADOR DO FRETE</xNome></toma4>' })))
			.toMatchObject({ tomador_papel: 'outros', tomador: 'PAGADOR DO FRETE', tomador_doc: '99888777000166' });
	});
	test('sem chave da Qive usa a do XML; XML que não é CT-e lança', () => {
		expect(regras.resumirCte('', xmlCte()).chave).toBe(CHAVE);
		expect(() => regras.resumirCte(CHAVE, '<nfeProc><NFe><infNFe/></NFe></nfeProc>')).toThrow('O XML não é de um CT-e.');
		expect(regras.chaveValida(CHAVE)).toBe(true);
		expect(regras.chaveValida("1' or 1=1")).toBe(false);
	});
});

describe('lista', () => {
	const base = regras.semInternos(regras.resumirCte(CHAVE, xmlCte()));
	const lista = [
		{ ...base, chave: '1'.repeat(44), numero: 10, emissao: '2026-11-10', valor: 100, nota_sax: '' },
		{ ...base, chave: '2'.repeat(44), numero: 9, emissao: '2026-11-12', valor: 250.5, nota_sax: '1/77', emitente: 'ÁGUIA LOGÍSTICA' },
		{ ...base, chave: '3'.repeat(44), numero: 11, emissao: '2026-11-11', valor: 50, nota_sax: '' },
	];
	const f = (q) => regras.normalizarLista(q);
	test('padrão: emissão mais nova primeiro e total do valor', () => {
		const r = regras.aplicarLista(lista, f({}));
		expect(r.data.map((c) => c.numero)).toEqual([9, 11, 10]);
		expect(r.total_valor).toBe(400.5);
	});
	test('situação no SAX, busca sem acento e por CNPJ com pontuação ou chave da NF-e transportada', () => {
		expect(regras.aplicarLista(lista, f({ situacao_sax: 'no_sax' })).total).toBe(1);
		expect(regras.aplicarLista(lista, f({ situacao_sax: 'fora_sax' })).total).toBe(2);
		expect(regras.aplicarLista(lista, f({ texto: 'aguia logis' })).total).toBe(1);
		expect(regras.aplicarLista(lista, f({ texto: '11.222.333/0001-81' })).total).toBe(3);
		expect(regras.aplicarLista(lista, f({ texto: '550010000012341' })).total).toBe(3);
	});
	test('ordem por valor, página e ordem desconhecida volta à padrão', () => {
		expect(regras.aplicarLista(lista, f({ ordem: '[{"campo":"valor","ordem":"asc"}]', limit: 2 })).data.map((c) => c.valor)).toEqual([50, 100]);
		expect(regras.normalizarLista({ ordem: '[{"campo":"x; drop","ordem":"asc"}]' }).ordem).toEqual({ campo: 'emissao', direcao: 'desc' });
	});
	test('as colunas ordenáveis existem nas regras', () => {
		Object.values(catalogo.colunas()).filter((c) => c.ordem).forEach((c) => expect(regras.ORDENACOES).toContain(c.ordem));
	});
});

describe('conferirFaturamento (o que o desktop confere antes de faturar)', () => {
	const resumo = regras.semInternos(regras.resumirCte(CHAVE, xmlCte()));
	test('tudo cadastrado: pronto', () => {
		const r = regras.conferirFaturamento(resumo, { remetente: { codigo: 1, nome: 'R' }, destinatario: { codigo: 2, nome: 'D' }, emitente: { codigo: 3, nome: 'T' } });
		expect(r.pronto).toBe(true);
		expect(r.itens.map((i) => i.papel)).toEqual(['remetente', 'destinatario', 'emitente']);
	});
	test('faltando cadastros: as pendências na ordem do desktop', () => {
		const r = regras.conferirFaturamento(resumo, { remetente: null, destinatario: undefined, emitente: { codigo: 3, nome: 'T' } });
		expect(r.pronto).toBe(false);
		expect(r.pendencias).toEqual([
			'Remetente (11222333000181) não está cadastrado como fornecedor no SAX.',
			'Destinatário (12345678909) não está cadastrado como cliente no SAX.',
		]);
	});
});

describe('cliente da Qive (CT-e)', () => {
	const config = { apiId: 'ID', apiKey: 'KEY', homologacao: false };
	const responder = (corpo, status = 200) => ({ ok: status < 300, status, json: async () => corpo, headers: { get: () => null } });
	beforeEach(() => { fetch.mockReset(); process.env.QIVE_URL_BASE = 'http://127.0.0.1:4010'; });
	afterAll(() => { delete process.env.QIVE_URL_BASE; });

	test('corpo do POST como o desktop: fields, IsTaker, EmitterCnpj, CreatedAt até 23:59:59, limit 500 e Paginator', () => {
		expect(cliente.consultaCte({ tomador: true, cnpj: '11222333000181', de: '2026-11-01', ate: '2026-11-19', paginador: 'p2' })).toEqual({
			fields: ['Xml', 'AccessKey'],
			Filters: { IsTaker: true, EmitterCnpj: ['11222333000181'], CreatedAt: { From: '2026-11-01', To: '2026-11-19 23:59:59' } },
			limit: 500, Paginator: 'p2',
		});
		const sem = cliente.consultaCte({ tomador: false, de: '2026-11-01', ate: '2026-11-01' });
		expect(sem.Filters.IsTaker).toBe(false);
		expect(sem.Filters.EmitterCnpj).toBeUndefined();
		expect(sem.Paginator).toBeUndefined();
	});
	test('resposta: XML em base64, a chave e o paginador; Total 0 é lista vazia', () => {
		expect(cliente.cteDoCorpo({ Total: 1, paginator: 'p2', Ctes: [{ AccessKey: CHAVE, Xml: b64('<cte/>') }] }))
			.toEqual({ conhecimentos: [{ chave: CHAVE, xml: '<cte/>' }], paginador: 'p2' });
		expect(cliente.cteDoCorpo({ Total: 0, Ctes: [] })).toEqual({ conhecimentos: [], paginador: '' });
	});
	test('segue o paginador até acabar, com POST em /v1/dfe/cte e as chaves nos cabeçalhos', async () => {
		fetch
			.mockResolvedValueOnce(responder({ Total: 2, paginator: 'p2', Ctes: [{ AccessKey: '1', Xml: b64('<a/>') }] }))
			.mockResolvedValueOnce(responder({ Total: 2, paginator: '', Ctes: [{ AccessKey: '2', Xml: b64('<b/>') }] }));
		const r = await cliente.buscarCte(config, { tomador: true, de: '2026-11-01', ate: '2026-11-02', maximo: 2000 });
		expect(r).toEqual({ conhecimentos: [{ chave: '1', xml: '<a/>' }, { chave: '2', xml: '<b/>' }], truncado: false });
		const [url, opcoes] = fetch.mock.calls[1];
		expect(url).toBe('http://127.0.0.1:4010/v1/dfe/cte');
		expect(opcoes).toMatchObject({ method: 'POST', headers: { 'X-API-ID': 'ID', 'X-API-KEY': 'KEY', 'X-Use-ApiGateway': 'always' } });
		expect(JSON.parse(opcoes.body).Paginator).toBe('p2');
	});
	test('paginador repetido encerra; o máximo trunca e avisa; acesso recusado é 502', async () => {
		fetch.mockResolvedValue(responder({ Total: 9, paginator: 'mesmo', Ctes: [{ AccessKey: '1', Xml: '' }] }));
		await expect(cliente.buscarCte(config, { tomador: true, de: '2026-11-01', ate: '2026-11-02', maximo: 100 })).resolves.toMatchObject({ truncado: false });
		expect(fetch).toHaveBeenCalledTimes(2);
		fetch.mockReset();
		fetch.mockResolvedValue(responder({ Total: 9, paginator: `p${Math.random()}`, Ctes: [{ AccessKey: '1' }, { AccessKey: '2' }] }));
		await expect(cliente.buscarCte(config, { tomador: true, de: '2026-11-01', ate: '2026-11-02', maximo: 3 })).resolves.toMatchObject({ truncado: true, conhecimentos: { length: 3 } });
		fetch.mockReset();
		fetch.mockResolvedValue(responder({ message: 'Unauthorized' }, 401));
		await expect(cliente.buscarCte(config, { tomador: true, de: '2026-11-01', ate: '2026-11-02', maximo: 10 })).rejects.toMatchObject({ status: 502 });
	});
});
