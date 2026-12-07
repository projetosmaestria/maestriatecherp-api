/*
 * Cobrança registrada: perfil do Inter (077) e adaptador da API de Cobrança (Bolepix v3), sem banco de dados.
 *  - título normalizado → corpo do POST /cobrancas (seuNumero até 15, numDiasAgenda, multa, mora, desconto, sem Pix)
 *  - listagem → eventos (recebido com juros/desconto pela diferença; marcado como recebido, cancelado e expirado = baixa)
 *  - webhook (lista de cobranças), erros no formato "Problema"
 *  - adaptador contra o simulador (demo/inter_simulado.js): token com escopos, emissão assíncrona (pendente e falha),
 *    consulta, alteração de vencimento e valor, cancelamento, PDF, movimentos e webhook
 *  - certificado em .crt + .key (certificado_pem.js)
 */
process.env.COBRANCA_INTER_ESPERA_MS = '5';
jest.setTimeout(60000);
const forge = require('node-forge');
const inter = require('../../services/financeiro/cobranca_bancaria/bancos/inter');
const bancos = require('../../services/financeiro/cobranca_bancaria/bancos');
const certificadoPem = require('../../services/financeiro/cobranca_bancaria/certificado_pem');
const simulador = require('../../demo/inter_simulado');

const p2 = (n) => String(n).padStart(2, '0');
const dia = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`; };

const boleto = (extra = {}) => ({
	seuNumero: 'NF 1234/1 parcela 01', valor: 1500.5, vencimento: dia(10), emissao: dia(0), nossoNumero: null,
	juros: { valorDia: 0.5, data: dia(11) }, multa: { percentual: 2, data: dia(11) }, desconto: null, protesto: null, mensagens: ['Não receber após 30 dias'],
	pagador: { documento: '12345678000195', nome: 'Comércio Exemplo Ltda', endereco: 'Rua das Flores, 120', logradouro: 'Rua das Flores', numero: '120', bairro: 'Centro', cidade: 'Maringá', cep: '87010000', uf: 'pr', email: 'financeiro@exemplo.com.br; outro@exemplo.com.br', telefone: '44999998888' },
	...extra,
});

describe('Inter: perfil', () => {
	test('registrado no índice, com webhook, PDF, Pix e nosso número do banco; não pede código do beneficiário', () => {
		const p = bancos.perfil('077');
		expect(p.nome).toBe('Inter');
		expect(p.capacidades).toMatchObject({ api: true, webhook: true, pdf: true, pix: true, credenciais: 'cliente_secreto', nossoNumeroBanco: true, numeroCliente: false, cnab240: false });
		expect(bancos.disponiveis().map((b) => b.codigo)).toContain('077');
	});
});

describe('Inter: corpo do registro', () => {
	test('título normalizado → campos da API', () => {
		const c = inter.montarInclusao({ diasBaixa: 0, pix: true }, boleto());
		expect(c).toMatchObject({
			seuNumero: 'NF 1234/1 parce', valorNominal: 1500.5, dataVencimento: dia(10), numDiasAgenda: 60,
			pagador: { cpfCnpj: '12345678000195', tipoPessoa: 'JURIDICA', nome: 'Comercio Exemplo Ltda', endereco: 'Rua das Flores', numero: '120', cidade: 'Maringa', uf: 'PR', cep: '87010000', email: 'financeiro@exemplo.com.br', ddd: '44', telefone: '999998888' },
			multa: { codigo: 'PERCENTUAL', taxa: 2 }, mora: { codigo: 'VALORDIA', valor: 0.5 }, mensagem: { linha1: 'Nao receber apos 30 dias' },
		});
		expect(c.seuNumero.length).toBeLessThanOrEqual(15);
		expect(c).not.toHaveProperty('formasRecebimento');
	});

	test('CPF, prazo de baixa do tipo, desconto até a data e boleto sem Pix', () => {
		const c = inter.montarInclusao({ diasBaixa: 90, pix: false }, boleto({ juros: null, multa: null, desconto: { valor: 10, data: dia(5) }, pagador: { ...boleto().pagador, documento: '12345678909', numero: '' } }));
		expect(c).toMatchObject({ numDiasAgenda: 60, formasRecebimento: ['BOLETO'], desconto: { codigo: 'VALORFIXODATAINFORMADA', valor: 10, quantidadeDias: 5 }, pagador: { tipoPessoa: 'FISICA' } });
		expect(c.pagador).not.toHaveProperty('numero');
		expect(inter.montarInclusao({ diasBaixa: 15 }, boleto()).numDiasAgenda).toBe(15);
	});
});

describe('Inter: listagem → eventos', () => {
	const reg = (cob, nn = '10000001') => ({ cobranca: { codigoSolicitacao: 'abc', valorNominal: 100, seuNumero: '55', ...cob }, boleto: { nossoNumero: nn } });
	test('recebido: data da situação, juros pela diferença, Pix como canal', () => {
		expect(inter.traduzirMovimento(reg({ situacao: 'RECEBIDO', valorTotalRecebido: 101.5, dataSituacao: '2026-12-01', origemRecebimento: 'PIX' }))).toMatchObject({
			tipo: 'LIQUIDACAO', nossoNumero: 10000001, dataOcorrencia: '2026-12-01', valorPago: 101.5, juros: 1.5, desconto: 0, tarifa: 0, canal: 'Pix', chave: 'LIQ:abc:101.50',
		});
		expect(inter.traduzirMovimento(reg({ situacao: 'RECEBIDO', valorTotalRecebido: 95, dataSituacao: '2026-12-01' }))).toMatchObject({ desconto: 5, juros: 0, canal: 'Inter' });
	});
	test('marcado como recebido, cancelado e expirado viram baixa; a receber não interessa', () => {
		expect(inter.traduzirMovimento(reg({ situacao: 'EXPIRADO', dataSituacao: '2026-12-01' }))).toMatchObject({ tipo: 'BAIXA', chave: 'BX:abc:EXPIRADO', canal: expect.stringMatching(/Expirado/) });
		expect(inter.traduzirMovimento(reg({ situacao: 'MARCADO_RECEBIDO' })).tipo).toBe('BAIXA');
		expect(inter.traduzirMovimento(reg({ situacao: 'CANCELADO' })).tipo).toBe('BAIXA');
		expect(inter.traduzirMovimento(reg({ situacao: 'A_RECEBER' }))).toBeNull();
		expect(inter.traduzirMovimento(reg({ situacao: 'RECEBIDO', valorTotalRecebido: 10 }, ''))).toBeNull();
	});
	test('webhook: lista de cobranças, prefere a recebida', () => {
		expect(inter.lerWebhook([{ nossoNumero: '1', situacao: 'A_RECEBER' }, { nossoNumero: '10000002', situacao: 'RECEBIDO', codigoSolicitacao: 'x' }])).toEqual({ nossoNumero: 10000002, situacao: 'RECEBIDO', codigoSolicitacao: 'x' });
	});
	test('erro no formato Problema; 429 e 5xx são transitórios', () => {
		const e = inter.erroDaResposta({ status: 400, json: { title: 'Requisição inválida', violacoes: [{ razao: 'cep deve ter 8 dígitos', propriedade: 'pagador.cep', valor: '870' }] } });
		expect(e).toMatchObject({ status: 422, transitorio: false, statusBanco: 400 });
		expect(e.message).toBe('Inter: Requisição inválida cep deve ter 8 dígitos (pagador.cep: 870)');
		expect(inter.erroDaResposta({ status: 429, json: {} })).toMatchObject({ status: 502, transitorio: true });
	});
});

describe('Inter: adaptador contra o simulador', () => {
	let sim; let porta; let api;
	const ambiente = { ...process.env };
	const simular = (rota, corpo) => fetch(`http://127.0.0.1:${porta}/_simular/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) }).then((r) => r.json());
	const conf = (extra = {}) => ({ chave: `teste:${Math.random()}`, tipo: 50, ambiente: 'P', clientId: simulador.CLIENT_ID, clientSecret: simulador.CLIENT_SECRET, certPem: 'crt', chavePem: 'key', contaCorrente: simulador.CONTA, pix: true, ...extra });
	beforeAll(async () => {
		sim = simulador.criar();
		porta = await sim.ouvir(0);
		process.env.COBRANCA_INTER_URL = `http://127.0.0.1:${porta}`;
		api = inter.criarCliente(conf());
	});
	afterAll(async () => { process.env = ambiente; await sim.fechar(); });

	test('secret errado: autenticação recusada com mensagem clara', async () => {
		const outro = inter.criarCliente(conf({ clientSecret: 'errado' }));
		await expect(outro.testar()).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/recusou a autenticação.*client_secret/) });
	});

	test('sem certificado: pede o .crt e o .key', async () => {
		await expect(inter.criarCliente(conf({ certPem: '' })).testar()).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/\.crt.*\.key/) });
	});

	test('registra (emissão assíncrona), consulta, prorroga, altera o valor, PDF e cancela', async () => {
		const r = await api.registrar(boleto());
		expect(r.idBanco).toMatch(/^[\w-]{36}$/);
		expect(r.nossoNumero).toBeGreaterThan(10000000);
		expect(r.linhaDigitavel).toHaveLength(47);
		expect(r.pixCopiaCola).toMatch(/^000201/);
		const c = await api.consultar(null, { idBanco: r.idBanco });
		expect(c).toMatchObject({ id: r.idBanco, nossoNumero: r.nossoNumero, situacao: 'A_RECEBER', pendente: false, valor: 1500.5 });
		expect(sim.estado.chamadas.find((x) => x.caminho === '/cobranca/v3/cobrancas' && x.metodo === 'POST').conta).toBe(simulador.CONTA);
		await api.alterar(r.nossoNumero, { vencimento: dia(20), valor: 1400 }, { idBanco: r.idBanco });
		const depois = await api.consultar(null, { idBanco: r.idBanco });
		expect(depois).toMatchObject({ vencimento: dia(20), valor: 1400 });
		expect(depois.linhaDigitavel).not.toBe(r.linhaDigitavel);
		const pdf = await api.segundaVia(r.nossoNumero, { idBanco: r.idBanco });
		expect(Buffer.from(pdf.pdf, 'base64').toString().startsWith('%PDF')).toBe(true);
		await api.baixar(r.nossoNumero, { idBanco: r.idBanco });
		expect((await api.consultar(null, { idBanco: r.idBanco })).situacao).toBe('CANCELADO');
		expect(await api.consultar(null, { idBanco: '00000000-0000-0000-0000-000000000000' })).toBeNull();
		await expect(api.alterar(1, { vencimento: dia(5) })).rejects.toMatchObject({ status: 422 });
	}, 30000);

	test('emissão ainda em processamento: devolve pendente com o código; falha de emissão é definitiva', async () => {
		await simular('configurar', { emitirNaHora: false });
		const r = await api.registrar(boleto({ seuNumero: 'PEND-1' }));
		expect(r).toEqual({ pendente: true, idBanco: expect.any(String) });
		expect((await api.consultar(null, { idBanco: r.idBanco })).pendente).toBe(true);
		await simular('emitir', { codigoSolicitacao: r.idBanco });
		expect(await api.consultar(null, { idBanco: r.idBanco })).toMatchObject({ pendente: false, linhaDigitavel: expect.any(String) });
		await simular('configurar', { emitirNaHora: true, falharEmissao: 'CEP inexistente' });
		await expect(api.registrar(boleto({ seuNumero: 'FALHA-1' }))).rejects.toMatchObject({ status: 422, transitorio: false, message: expect.stringMatching(/CEP inexistente/) });
		await simular('configurar', { falharEmissao: '' });
	});

	test('recusa do banco e indisponível transitório', async () => {
		await expect(api.registrar(boleto({ seuNumero: 'CEP-1', pagador: { ...boleto().pagador, cep: '870' } }))).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/cep deve ter 8/) });
		await simular('falhar', { vezes: 1, status: 503 });
		await expect(api.registrar(boleto({ seuNumero: 'IND-1' }))).rejects.toMatchObject({ transitorio: true });
	});

	test('boleto sem Pix e movimentos do período (recebido, expirado)', async () => {
		const semPix = inter.criarCliente(conf({ pix: false }));
		const a = await semPix.registrar(boleto({ seuNumero: 'MOV-1', valor: 100 }));
		expect(a.pixCopiaCola).toBe('');
		const b = await api.registrar(boleto({ seuNumero: 'MOV-2', valor: 50 }));
		await simular('pagar', { codigoSolicitacao: a.idBanco, valor: 101.2 });
		await simular('expirar', { codigoSolicitacao: b.idBanco });
		const evs = (await api.listarMovimentos(dia(-1), dia(0))).map(inter.traduzirMovimento).filter(Boolean);
		expect(evs.find((e) => e.nossoNumero === a.nossoNumero)).toMatchObject({ tipo: 'LIQUIDACAO', valorPago: 101.2, juros: 1.2 });
		expect(evs.find((e) => e.nossoNumero === b.nossoNumero)).toMatchObject({ tipo: 'BAIXA' });
		expect(await api.listarMovimentos(dia(-10), dia(-5))).toHaveLength(0);
	});

	test('webhook: um por conta, só https; teste de conexão', async () => {
		await expect(api.cadastrarWebhook('http://exemplo.com.br/x')).rejects.toMatchObject({ status: 422 });
		const outro = inter.criarCliente(conf());
		expect(await outro.cadastrarWebhook('https://exemplo.com.br/webhook/inter')).toBe('inter');
		const terceiro = inter.criarCliente(conf());
		expect(await terceiro.consultarWebhooks()).toEqual([expect.objectContaining({ idWebhook: 'inter', url: 'https://exemplo.com.br/webhook/inter' })]);
		const etapas = await inter.criarCliente(conf()).testar();
		expect(etapas.every((x) => x.ok)).toBe(true);
	});
});

describe('Certificado em .crt + .key', () => {
	function gerar({ dias = 365, inicio = -1 } = {}) {
		const chaves = forge.pki.rsa.generateKeyPair(1024);
		const cert = forge.pki.createCertificate();
		cert.publicKey = chaves.publicKey;
		cert.serialNumber = '01';
		cert.validity.notBefore = new Date(Date.now() + inicio * 86400000);
		cert.validity.notAfter = new Date(Date.now() + dias * 86400000);
		const nome = [{ name: 'commonName', value: 'EMPRESA EXEMPLO LTDA:12345678000195' }];
		cert.setSubject(nome);
		cert.setIssuer(nome);
		cert.sign(chaves.privateKey, forge.md.sha256.create());
		return { crt: forge.pki.certificateToPem(cert), key: forge.pki.privateKeyToPem(chaves.privateKey) };
	}
	const b64 = (s) => Buffer.from(s).toString('base64');
	let par;
	beforeAll(() => { par = gerar(); });

	test('abre o par em PEM ou em base64 (arquivo lido pela tela): titular, CNPJ e validade', () => {
		for (const [crt, key] of [[par.crt, par.key], [b64(par.crt), b64(par.key)]]) {
			const a = certificadoPem.abrir(crt, key);
			expect(a).toMatchObject({ titular: 'EMPRESA EXEMPLO LTDA', cnpj: '12345678000195' });
			expect(a.certPem).toMatch(/BEGIN CERTIFICATE/);
			expect(a.chavePem).toMatch(/BEGIN PRIVATE KEY/);
			expect(a.validade > new Date()).toBe(true);
		}
	});

	test('recusa chave de outro certificado, arquivo trocado e certificado vencido', () => {
		const outro = gerar();
		expect(() => certificadoPem.abrir(par.crt, outro.key)).toThrow(/não é a deste certificado/);
		expect(() => certificadoPem.abrir(par.key, par.crt)).toThrow(/\.crt/);
		expect(() => certificadoPem.abrir(par.crt, 'nada')).toThrow(/\.key/);
		const vencido = gerar({ dias: -1, inicio: -30 });
		expect(() => certificadoPem.abrir(vencido.crt, vencido.key)).toThrow(/venceu/);
	});
});
