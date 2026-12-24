/*
 * Transmissão, consulta e PDF da guia GNRE (services/fiscal/gnre/transmissao.js) contra o portal simulado
 * (demo/gnre_simulado.js, HTTPS com certificado de cliente), com o banco e o certificado fictícios. Nada sai da máquina.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
process.env.GNRE_LIBERADO = '';

const mock = {};
jest.mock('../../databases/sq_principal', () => {
	const query = jest.fn(async (sql, o = {}) => {
		const v = o.replacements || {};
		sql = sql.trim().replace(/`/g, '');
		mock.sql.push({ sql, v });
		const g = mock.guia;
		if (/information_schema/.test(sql)) return ['ID', 'MES_REFERENCIA', 'ANO_REFERENCIA', 'DATA_DESPACHO_ADUANEIRO'].map((c) => ({ c }));
		if (/^UPDATE teste_principal\.parametro_gnre/.test(sql)) { mock.ultimo = v.lote; return [1, 1]; }
		if (/^UPDATE teste_principal\.gnre/.test(sql)) {
			if (v.enviado !== undefined && (g.XML_ENVIO !== v.enviado || g.RECIBO_RETORNO)) return [0, 0];
			if (v.recibo !== undefined && g.RECIBO_RETORNO !== v.recibo) return [0, 0];
			for (const [, coluna, valor] of sql.split('WHERE')[0].matchAll(/(\w+) = (:\w+|'')/g)) g[coluna] = valor === "''" ? '' : v[valor.slice(1)];
			return [1, 1];
		}
		if (/^SELECT AMBIENTE|^SELECT ID id, AMBIENTE/.test(sql)) return mock.ambiente ? [{ id: 4, ambiente: mock.ambiente }] : [];
		if (/^SELECT ULTIMO_LOTE/.test(sql)) return [{ ultimo: mock.ultimo }];
		if (/^SELECT XML_ENVIO/.test(sql)) return [{ xml_envio: g.XML_ENVIO, xml_resposta: g.XML_RESPOSTA, codigo: g.CODIGO_RETORNO, descricao: g.DESCRICAO_RETORNO, recibo: g.RECIBO_RETORNO, protocolo: g.PROTOCOLO_RETORNO }];
		if (/^SELECT nf\.FILIAL filial, g\.NUMERO_LOTE/.test(sql)) return [{ filial: 1, lote: g.NUMERO_LOTE }];
		if (/emitente_razao/.test(sql)) return v.guia === 9 ? [{ ...mock.dados, lote: g.NUMERO_LOTE }] : [];
		if (/FROM teste_principal\.gnre g/.test(sql)) {
			return v.guia === 9 ? [{ id: 9, tipo_imposto: 'ICMS', valor: mock.dados.valor, recibo: g.RECIBO_RETORNO, codigo_retorno: g.CODIGO_RETORNO, descricao_retorno: g.DESCRICAO_RETORNO, lote: g.NUMERO_LOTE, xml_resposta: g.XML_RESPOSTA, enviada: g.XML_ENVIO || g.RECIBO_RETORNO ? 1 : 0 }] : [];
		}
		return [];
	});
	return { query, transaction: jest.fn(async (fn) => fn({})) };
});
jest.mock('../../services/fiscal/dfe/configuracao', () => ({ ler: jest.fn(async () => mock.configuracao), certificadoAberto: jest.fn(() => mock.certificado) }));
jest.mock('../../services/fiscal/dfe/certificado', () => ({ ...jest.requireActual('../../services/fiscal/dfe/certificado'), conferir: jest.fn(() => []) }));

const forge = require('node-forge');
const simulador = require('../../demo/gnre_simulado');
const t = require('../../services/fiscal/gnre/transmissao');

function certificadoCliente() {
	const chaves = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
	const cert = forge.pki.createCertificate();
	cert.publicKey = chaves.publicKey; cert.serialNumber = '02';
	cert.validity.notBefore = new Date(Date.now() - 86400000); cert.validity.notAfter = new Date(Date.now() + 86400000);
	const nome = [{ name: 'commonName', value: 'EMPRESA FICTICIA' }];
	cert.setSubject(nome); cert.setIssuer(nome); cert.sign(chaves.privateKey, forge.md.sha256.create());
	return { chavePem: forge.pki.privateKeyToPem(chaves.privateKey), certPem: forge.pki.certificateToPem(cert) };
}

const DADOS = {
	guia: 9, tipo_imposto: 'ICMS', transmitir_ie: 'S', periodo: '0', mes: 12, ano: 2026, despacho: null, receita: '100099', detalhamento: null, produto: '20', documento: '10', documento_tipo: 'NUMERO_NOTA_FISCAL',
	conta: 501, valor: '268.45', vencimento: '2026-12-29', hoje: '2026-12-24', filial: 1, numero: '000088105', chave: '', situacao_nfe: 'N', cancelada: 'N', uf: 'RJ', emissao: '2026-12-23', observacoes: '', ibge_nota: '3304557',
	cliente_nome: 'Cliente & Filhos', cliente_documento: '26.303.177/0001-50', cliente_ie: '24.984.776', cliente_ibge: '4105508', emitente_razao: 'Empresa Exemplo Ltda', emitente_cnpj: '11.222.333/0001-81',
	emitente_endereco: 'Rua Exemplo', emitente_numero: '10', emitente_cep: '87000-000', emitente_telefone: '', emitente_uf: 'PR', emitente_ibge: '4115200',
};
const NOVA = { XML_ENVIO: null, XML_RESPOSTA: '', CODIGO_RETORNO: null, DESCRICAO_RETORNO: null, RECIBO_RETORNO: null, PROTOCOLO_RETORNO: null, NUMERO_LOTE: 0 };
let sim;
const cliente = certificadoCliente();
const falha = (p) => p.then(() => { throw new Error('devia falhar'); }, (e) => e);
const envios = () => sim.estado.chamadas.filter((c) => /Recepcao/.test(c.rota));

beforeAll(async () => { sim = simulador.criar({ processarMs: 0 }); await sim.ouvir(0); });
afterAll(() => sim.fechar());
beforeEach(() => {
	Object.assign(mock, { sql: [], guia: { ...NOVA }, dados: { ...DADOS }, ambiente: 'HOMOLOGACAO', ultimo: 7, configuracao: { certificado: 'x', cnpj: '11222333000181' }, certificado: cliente });
	Object.assign(process.env, sim.env(), { GNRE_LIBERADO: '' });
	sim.estado.chamadas.length = 0; sim.estado.processarMs = 0;
});

test('transmite, consulta e imprime', async () => {
	const r = await t.transmitir(10, 9, { usuario: 1 });
	expect(r.aceita).toBe(true);
	expect(r.guia.situacao).toBe('PROCESSANDO');
	expect(mock.guia).toMatchObject({ NUMERO_LOTE: 8, CODIGO_RETORNO: '400', RECIBO_RETORNO: expect.stringMatching(/^\d{10}$/) });
	expect(mock.ultimo).toBe(8);
	const xml = envios()[0].corpo;
	expect(xml).toContain('<documentoOrigem tipo="10">88105</documentoOrigem>');
	expect(xml).toContain('<IE>24984776</IE>');
	expect(xml.match(/<IE>/g)).toHaveLength(1);
	expect(xml).toContain('Cliente &amp; Filhos');
	expect(xml).toContain('<valor tipo="11">268.45</valor><valor tipo="21">268.45</valor>');
	const c = await t.consultar(10, 9);
	expect(c.guia).toMatchObject({ situacao: 'AUTORIZADA', testes: true, linha_digitavel: expect.stringMatching(/^\d{48}$/), pix: expect.stringContaining('FICTICIO') });
	expect(mock.guia.XML_RESPOSTA).toMatch(/^<guia versao="2\.00" xmlns="http:\/\/www\.gnre\.pe\.gov\.br"><guia versao="2\.00"><situacaoGuia>0/);
	expect((await t.imprimir(10, 9)).pdf.subarray(0, 4).toString()).toBe('%PDF');
	// Autorizada não vai de novo nem é consultada
	expect((await falha(t.transmitir(10, 9))).status).toBe(409);
	expect((await falha(t.consultar(10, 9))).status).toBe(409);
	expect(envios()).toHaveLength(1);
});

test('rejeitada: grava o motivo, e o novo envio usa o mesmo lote', async () => {
	mock.dados.produto = null;
	await t.transmitir(10, 9);
	const c = await t.consultar(10, 9);
	expect(c.guia.situacao).toBe('REJEITADA');
	expect(mock.guia.CODIGO_RETORNO).toBe('213');
	expect(mock.guia.DESCRICAO_RETORNO).toMatch(/Produto obrigatório.*ambiente de testes/);
	mock.dados.produto = '20';
	expect((await t.transmitir(10, 9)).guia.situacao).toBe('PROCESSANDO');
	expect(mock.guia.NUMERO_LOTE).toBe(8);
});

test('em processamento continua consultável e não é reenviada', async () => {
	sim.estado.processarMs = 60000;
	await t.transmitir(10, 9);
	expect((await t.consultar(10, 9)).guia.situacao).toBe('PROCESSANDO');
	expect((await falha(t.transmitir(10, 9))).status).toBe(409);
	expect(envios()).toHaveLength(1);
});

test('recusada na recepção: sem recibo, rejeitada e sem o XML de envio', async () => {
	mock.dados.valor = '10.98';
	const r = await t.transmitir(10, 9);
	expect(r).toMatchObject({ aceita: false, guia: { situacao: 'REJEITADA' } });
	expect(mock.guia).toMatchObject({ XML_ENVIO: '', CODIGO_RETORNO: '198' });
});

test('sem resposta: fica marcada e só reenvia com a confirmação', async () => {
	mock.dados.valor = '10.99';
	const e = await falha(t.transmitir(10, 9));
	expect(e).toMatchObject({ status: 502, extra: { sem_resposta: true } });
	expect(envios()).toHaveLength(1);
	expect(mock.guia.XML_ENVIO).toContain('TDadosGNRE');
	mock.dados.valor = '10.50';
	expect(await falha(t.transmitir(10, 9))).toMatchObject({ status: 409, extra: { confirmar_reenvio: true } });
	expect((await t.transmitir(10, 9, { confirmarReenvio: true })).aceita).toBe(true);
});

test('portal fora do ar ou não liberado: a guia volta a ser como era', async () => {
	mock.guia = { ...NOVA, CODIGO_RETORNO: '213', DESCRICAO_RETORNO: 'motivo anterior' };
	process.env.GNRE_URL_RECEPCAO_HOMOLOGACAO = 'https://127.0.0.1:1/x';
	expect((await falha(t.transmitir(10, 9))).message).toMatch(/Não foi possível conectar/);
	expect(mock.guia).toMatchObject({ CODIGO_RETORNO: '213', DESCRICAO_RETORNO: 'motivo anterior', XML_ENVIO: null });
	jest.spyOn(console, 'error').mockImplementationOnce(() => {});
	Object.assign(process.env, sim.env());
	mock.certificado = { chavePem: 'x', certPem: 'y' };
	expect((await falha(t.transmitir(10, 9))).message).toMatch(/conexão segura/);
	expect(mock.guia.XML_ENVIO).toBeNull();
	mock.certificado = cliente;
	process.env.GNRE_URL_RECEPCAO_HOMOLOGACAO = 'https://portal.invalid/x';
	expect((await falha(t.transmitir(10, 9))).message).toMatch(/GNRE_LIBERADO/);
	expect(mock.guia.XML_ENVIO).toBeNull();
});

test('pendências, UF sem o serviço, certificado e parâmetros: nada é enviado', async () => {
	Object.assign(mock.dados, { vencimento: '2026-12-20', receita: null, documento_tipo: 'CHAVE_NFE' });
	const e = await falha(t.transmitir(10, 9));
	expect(e.status).toBe(422);
	expect(e.erros).toEqual([expect.stringMatching(/20\/12\/2026.*já passou/), expect.stringMatching(/receita/), expect.stringMatching(/chave da NF-e/)]);
	mock.dados = { ...DADOS, uf: 'SP' };
	expect((await falha(t.transmitir(10, 9))).message).toMatch(/SP não aceita/);
	mock.dados = { ...DADOS }; mock.configuracao = null;
	expect((await falha(t.transmitir(10, 9))).message).toMatch(/certificado digital/);
	mock.ambiente = null;
	expect((await falha(t.transmitir(10, 9))).message).toMatch(/Parâmetros da empresa/);
	expect((await falha(t.transmitir(10, 77))).status).toBe(404);
	expect(mock.guia).toEqual(NOVA);
	expect(envios()).toHaveLength(0);
});

test('recibo que o portal não conhece não muda a guia', async () => {
	mock.guia = { ...NOVA, RECIBO_RETORNO: '999', CODIGO_RETORNO: '400', DESCRICAO_RETORNO: 'x' };
	const e = await falha(t.consultar(10, 9));
	expect(e).toMatchObject({ status: 422, message: expect.stringMatching(/602/) });
	expect(mock.guia.CODIGO_RETORNO).toBe('400');
});
