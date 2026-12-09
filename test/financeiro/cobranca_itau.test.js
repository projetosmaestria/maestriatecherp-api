/*
 * Cobrança registrada: perfil do Itaú (341) e adaptador das APIs de boletos (Cash Management v2, boleto com Pix,
 * consulta e francesinha), sem banco de dados.
 *  - nosso número de 8 dígitos com DAC módulo 10 (exemplo do manual do Itaú; carteiras sem agência e conta)
 *  - id_beneficiario (agência + conta + dígito) sugerido pela conta movimento e conferido
 *  - título normalizado → corpo do registro (centavos com 17 dígitos, percentual com 12, juros/multa/desconto/protesto)
 *  - francesinha → eventos (liquidação com acréscimo, decréscimo e tarifa; baixa)
 *  - adaptador contra o simulador (demo/itau_simulado.js): token, registro com e sem Pix, recuperação do repetido,
 *    consulta, vencimento, valor, baixa, movimentos paginados e teste de conexão
 */
jest.setTimeout(60000);
const itau = require('../../services/financeiro/cobranca_bancaria/bancos/itau');
const bancos = require('../../services/financeiro/cobranca_bancaria/bancos');
const simulador = require('../../demo/itau_simulado');

const p2 = (n) => String(n).padStart(2, '0');
const dia = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`; };
const BENEF = '005700123451'; // agência 0057, conta 0012345, dígito 1

describe('Itaú: nosso número e beneficiário', () => {
	test('DAC do exemplo do manual (agência 0057, conta 12345, carteira 110, nosso número 12345678 → 8)', () => {
		expect(itau.dac(12345678, { numeroCliente: BENEF, carteira: '110' })).toBe(8);
		expect(itau.formatarNossoNumero(12345678, { numeroCliente: BENEF, carteira: '110' })).toBe('12345678-8');
	});

	test('carteiras 126, 131, 146, 150 e 168: DAC só com carteira + nosso número', () => {
		expect(itau.dac(12345678, { numeroCliente: BENEF, carteira: '126' })).toBe(itau.modulo10('12612345678'));
		expect(itau.dac(12345678, { numeroCliente: '999999999999', carteira: '126' })).toBe(itau.dac(12345678, { numeroCliente: BENEF, carteira: '126' }));
	});

	test('lê o NUM_BLOQUETO do desktop e o nosso número que a API devolve', () => {
		expect(itau.lerNossoNumero('109/12345678-9')).toBe(12345678);
		expect(itau.lerNossoNumero('12345678-9')).toBe(12345678);
		expect(itau.lerNossoNumero('12345678')).toBe(12345678);
		expect(itau.lerNossoNumero('0900000007807-3')).toBeNull();
		expect(itau.numeroDaApi('00000123')).toBe(123);
		expect(itau.numeroDaApi('000001234')).toBe(123);
		expect(itau.numeroDaApi('10900000123')).toBe(123);
		expect(itau.numeroDaApi('109000001234')).toBe(123);
	});

	test('código do beneficiário sugerido pela conta movimento e conferido (12 números)', () => {
		expect(itau.sugerirNumeroCliente({ agencia: '57', numero: '12345-1' })).toBe(BENEF);
		expect(itau.sugerirNumeroCliente({ agencia: '0057', numero: '' })).toBe('');
		expect(itau.conferirNumeroCliente(BENEF)).toBe('');
		expect(itau.conferirNumeroCliente('12345')).toMatch(/12 números/);
	});

	test('perfil no índice: Pix com chave, sem webhook, sem PDF, nosso número do MaestriaTech', () => {
		const p = bancos.perfil('341');
		expect(p.nome).toBe('Itaú');
		expect(p.capacidades).toMatchObject({ api: true, webhook: false, pdf: false, pix: true, chavePix: true, credenciais: 'cliente_secreto', nossoNumeroBanco: false });
		expect(bancos.disponiveis().find((b) => b.codigo === '341').rotulo_numero_cliente).toMatch(/12 números/);
	});
});

const boleto = (extra = {}) => ({
	seuNumero: '1234/1', identificacao: 'TIT 998877', valor: 1500.5, vencimento: dia(10), emissao: dia(0), nossoNumero: 501,
	juros: { valorDia: 0.5, data: dia(11) }, multa: { percentual: 2, data: dia(11) }, desconto: null, protesto: null,
	pagador: { documento: '12345678000195', nome: 'Comércio Exemplo Ltda', endereco: 'Rua das Flores, 120', bairro: 'Centro', cidade: 'Maringá', cep: '87010000', uf: 'pr' },
	...extra,
});

describe('Itaú: corpo do registro', () => {
	test('título normalizado → campos da API (como o ACBr)', () => {
		const c = itau.montarInclusao({ idBeneficiario: BENEF, carteira: '109' }, boleto());
		expect(c).toMatchObject({ etapa_processo_boleto: 'efetivacao', beneficiario: { id_beneficiario: BENEF }, codigo_canal_operacao: 'API' });
		const d = c.dado_boleto;
		expect(d).toMatchObject({
			descricao_instrumento_cobranca: 'boleto', codigo_carteira: '109', valor_total_titulo: '00000000000150050', codigo_especie: '01',
			pagador: { pessoa: { nome_pessoa: 'Comercio Exemplo Ltda', tipo_pessoa: { codigo_tipo_pessoa: 'J', numero_cadastro_nacional_pessoa_juridica: '12345678000195' } }, endereco: { nome_cidade: 'Maringa', sigla_UF: 'PR', numero_CEP: '87010000' } },
			multa: { codigo_tipo_multa: '02', percentual_multa: '000000200000', quantidade_dias_multa: 1 },
			juros: { codigo_tipo_juros: '93', valor_juros: '00000000000000050', quantidade_dias_juros: 1 },
			desconto: { codigo_tipo_desconto: '00' },
		});
		expect(d.dados_individuais_boleto[0]).toEqual({ numero_nosso_numero: '00000501', data_vencimento: dia(10), valor_titulo: '00000000000150050', texto_uso_beneficiario: 'TIT 998877', texto_seu_numero: '1234/1' });
		expect(c).not.toHaveProperty('dados_qrcode');
	});

	test('com Pix, CPF, sem juros/multa, desconto até o vencimento e protesto', () => {
		const c = itau.montarInclusao({ idBeneficiario: BENEF, carteira: '109', chavePix: 'financeiro@exemplo.com.br' }, boleto({
			juros: null, multa: null, desconto: { valor: 10, data: dia(30) }, protesto: { dias: 5 }, pagador: { ...boleto().pagador, documento: '12345678909' },
		}));
		expect(c.dados_qrcode).toEqual({ chave: 'financeiro@exemplo.com.br' });
		expect(c).not.toHaveProperty('codigo_canal_operacao');
		expect(c.dado_boleto).toMatchObject({
			descricao_instrumento_cobranca: 'boleto_pix', multa: { codigo_tipo_multa: '03' }, juros: { codigo_tipo_juros: '05' },
			desconto: { codigo_tipo_desconto: '01', descontos: [{ data_desconto: dia(10), valor_desconto: '00000000000001000' }] },
			protesto: { protesto: true, quantidade_dias_protesto: 5 },
			pagador: { pessoa: { tipo_pessoa: { codigo_tipo_pessoa: 'F', numero_cadastro_pessoa_fisica: '12345678909' } } },
		});
	});
});

describe('Itaú: francesinha → eventos', () => {
	test('liquidação: pago = título + acréscimo − decréscimo; tarifa pelo líquido; bolecode = Pix', () => {
		const ev = itau.traduzirMovimento({ tipo_movimentacao: 'liquidacoes', nosso_numero: '00000501', data_movimentacao: '2026-12-01', valor_titulo: '100.00', valor_acrescimo: '1.50', valor_decrescimo: '0.00', valor_liquido_lancado: '99.60' });
		expect(ev).toMatchObject({ tipo: 'LIQUIDACAO', nossoNumero: 501, dataOcorrencia: '2026-12-01', valorPago: 101.5, juros: 1.5, desconto: 0, tarifa: 1.9, canal: 'Itaú', chave: 'LIQ:501:2026-12-01:101.50' });
		expect(itau.traduzirMovimento({ tipo_movimentacao: 'liquidacoes', tipo_cobranca: 'bolecode', nosso_numero: '502', data_consulta: '2026-12-02', valor_titulo: '50,00', valor_decrescimo: '5,00' })).toMatchObject({ valorPago: 45, desconto: 5, tarifa: 0, canal: 'Pix', dataOcorrencia: '2026-12-02' });
	});
	test('baixa e registros sem nosso número', () => {
		expect(itau.traduzirMovimento({ tipo_movimentacao: 'baixas', nosso_numero: '00000503', data_movimentacao: '2026-12-01', valor_titulo: '10.00' })).toMatchObject({ tipo: 'BAIXA', chave: 'BX:503:2026-12-01' });
		expect(itau.traduzirMovimento({ tipo_movimentacao: 'liquidacoes', nosso_numero: '' })).toBeNull();
	});
	test('erros nos formatos do Itaú; 5xx é transitório', () => {
		const e = itau.erroDaResposta({ status: 400, json: { codigo: '400', mensagem: 'Requisição inválida', campos: [{ campo: 'numero_CEP', mensagem: 'CEP deve ter 8 dígitos', valor: '870' }] } });
		expect(e).toMatchObject({ status: 422, transitorio: false, statusBanco: 400 });
		expect(e.message).toBe('Itaú: Requisição inválida CEP deve ter 8 dígitos (numero_CEP: 870)');
		expect(itau.erroDaResposta({ status: 422, json: { error: { codigo: 'X', mensagem: 'Boleto já existe' } } }).message).toBe('Itaú: Boleto já existe (X)');
		expect(itau.erroDaResposta({ status: 503, json: {} })).toMatchObject({ status: 502, transitorio: true });
	});
});

describe('Itaú: adaptador contra o simulador', () => {
	let sim; let porta;
	const ambiente = { ...process.env };
	const simular = (rota, corpo) => fetch(`http://127.0.0.1:${porta}/_simular/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) }).then((r) => r.json());
	const conf = (extra = {}) => ({ chave: `teste:${Math.random()}`, tipo: 60, ambiente: 'P', clientId: simulador.CLIENT_ID, clientSecret: simulador.CLIENT_SECRET, certPem: 'crt', chavePem: 'key', numeroCliente: BENEF, carteira: '109', pix: false, chavePix: '', ...extra });
	beforeAll(async () => {
		sim = simulador.criar();
		porta = await sim.ouvir(0);
		process.env.COBRANCA_ITAU_URL = `http://127.0.0.1:${porta}`;
	});
	afterAll(async () => { process.env = ambiente; await sim.fechar(); });

	test('secret errado e sem certificado: mensagens claras', async () => {
		await expect(itau.criarCliente(conf({ clientSecret: 'errado' })).testar()).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/recusou a autenticação.*client_secret/) });
		await expect(itau.criarCliente(conf({ chavePem: '' })).testar()).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/\.crt.*\.key/) });
	});

	test('registra, consulta, prorroga, altera o valor e baixa', async () => {
		const api = itau.criarCliente(conf());
		const r = await api.registrar(boleto());
		expect(r).toMatchObject({ nossoNumero: 501, pixCopiaCola: '' });
		expect(r.linhaDigitavel).toHaveLength(47);
		const post = sim.estado.chamadas.find((x) => x.caminho === '/cash_management/v2/boletos');
		expect(post.corpo.data.beneficiario.id_beneficiario).toBe(BENEF);
		expect(post.apikey).toBe(simulador.CLIENT_ID);
		expect(post.correlacao).toMatch(/^[\w-]{36}$/);
		expect(await api.consultar(501)).toMatchObject({ nossoNumero: 501, valor: 1500.5, situacao: 'EM ABERTO' });
		expect(await api.consultar(999)).toBeNull();
		await api.alterar(501, { vencimento: dia(20), valor: 1400 });
		const depois = await api.consultar(501);
		expect(depois).toMatchObject({ vencimento: dia(20), valor: 1400 });
		expect(depois.linhaDigitavel).not.toBe(r.linhaDigitavel);
		expect(sim.estado.chamadas.filter((x) => x.metodo === 'PATCH').map((x) => x.caminho)).toEqual([
			`/cash_management/v2/boletos/${BENEF}10900000501/data_vencimento`, `/cash_management/v2/boletos/${BENEF}10900000501/valor_nominal`,
		]);
		await api.baixar(501);
		expect((await api.consultar(501)).situacao).toBe('BAIXADA');
	});

	test('nosso número já registrado (tentativa anterior chegou ao banco): recupera pela consulta', async () => {
		const api = itau.criarCliente(conf());
		const a = await api.registrar(boleto({ nossoNumero: 600 }));
		const b = await api.registrar(boleto({ nossoNumero: 600 }));
		expect(b).toMatchObject({ recuperado: true, linhaDigitavel: a.linhaDigitavel, idBanco: a.idBanco });
		await expect(api.registrar(boleto({ nossoNumero: 600, valor: 10 }))).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/já existe/) });
	});

	test('com Pix: API de boleto com QR Code e a chave Pix', async () => {
		const api = itau.criarCliente(conf({ pix: true, chavePix: 'financeiro@exemplo.com.br' }));
		const r = await api.registrar(boleto({ nossoNumero: 700 }));
		expect(r.pixCopiaCola).toMatch(/^000201/);
		expect(sim.estado.chamadas.find((x) => x.caminho === '/pix_recebimentos_conciliacoes/v2/boletos_pix').corpo.dados_qrcode).toEqual({ chave: 'financeiro@exemplo.com.br' });
	});

	test('recusa do banco e indisponível transitório', async () => {
		const api = itau.criarCliente(conf());
		await expect(api.registrar(boleto({ nossoNumero: 801, pagador: { ...boleto().pagador, cep: '870' } }))).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/CEP deve ter 8/) });
		await simular('falhar', { vezes: 1, status: 503 });
		await expect(api.registrar(boleto({ nossoNumero: 802 }))).rejects.toMatchObject({ transitorio: true });
	});

	test('movimentos: liquidações (boleto e Pix) e baixas do dia, em várias páginas', async () => {
		const api = itau.criarCliente(conf({ pix: true, chavePix: 'financeiro@exemplo.com.br' }));
		const comum = itau.criarCliente(conf());
		for (let i = 0; i < 55; i++) await comum.registrar(boleto({ nossoNumero: 1000 + i, valor: 10 }));
		for (let i = 0; i < 55; i++) await simular('pagar', { nossoNumero: 1000 + i, valor: 10.2, tarifa: 1.5 });
		await api.registrar(boleto({ nossoNumero: 1100, valor: 20 }));
		await simular('pagar', { nossoNumero: 1100, valor: 20, pix: true });
		const evs = (await api.listarMovimentos(dia(-1), dia(0))).map(itau.traduzirMovimento).filter(Boolean);
		const liq = evs.filter((e) => e.tipo === 'LIQUIDACAO');
		expect(liq).toHaveLength(56);
		expect(liq.find((e) => e.nossoNumero === 1000)).toMatchObject({ valorPago: 10.2, juros: 0.2, tarifa: 1.5, canal: 'Itaú' });
		expect(liq.find((e) => e.nossoNumero === 1100)).toMatchObject({ canal: 'Pix' });
		expect(evs.filter((e) => e.tipo === 'BAIXA').map((e) => e.nossoNumero)).toContain(501);
		expect(await api.listarMovimentos(dia(-10), dia(-5))).toHaveLength(0);
	}, 30000);

	test('teste de conexão', async () => {
		const etapas = await itau.criarCliente(conf()).testar();
		expect(etapas.every((x) => x.ok)).toBe(true);
	});
});
