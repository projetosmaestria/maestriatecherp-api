/*
 * Testes do motor de cobrança registrada (services/financeiro/cobranca_bancaria), sem banco de dados:
 *  - perfil do Sicoob: dígito do nosso número (conferido com boletos reais da Ingá), corpo da inclusão e das alterações,
 *    movimentações → eventos, aviso do webhook;
 *  - leitor de ZIP e janelas da conferência;
 *  - cálculo da baixa pelo banco (receber.pedidoDoBanco);
 *  - adaptador da API contra o simulador (demo/sicoob_simulado.js): token, inclusão, consulta, prorrogação, baixa,
 *    recusa, movimentações em ZIP e webhook.
 * Rodar: npx jest test/financeiro/cobranca_bancaria
 */
const sicoob = require('../../services/financeiro/cobranca_bancaria/bancos/sicoob');
const zip = require('../../services/financeiro/cobranca_bancaria/zip');
const { janelas } = require('../../services/financeiro/cobranca_bancaria/conferencia');
const { pedidoDoBanco } = require('../../services/financeiro/baixa/receber');
const simulador = require('../../demo/sicoob_simulado');

const CONTA = { agencia: '4340', numeroCliente: '0000019836' };
const p2 = (n) => String(n).padStart(2, '0');
const dataMais = (dias) => { const d = new Date(); d.setDate(d.getDate() + dias); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };

const boleto = (x = {}) => ({
	titulo: 10, seuNumero: 'NF 123/1', identificacao: '10', nossoNumero: 63298, valor: 150.5, vencimento: dataMais(10), emissao: dataMais(0), parcela: 2,
	especie: 'DM', aceite: false, bancoEmite: false, bancoDistribui: false,
	juros: { valorDia: 0.05, data: dataMais(11) }, multa: { percentual: 2, data: dataMais(11) }, desconto: null,
	protesto: { dias: 7, uteis: false }, negativacao: null, mensagens: ['Não receber após 30 dias', ''],
	pagador: { documento: '123.456.789-09', nome: 'José da Silva Ação Ltda', endereco: 'Rua das Flores, 100', bairro: 'Centro', cidade: 'Maringá', cep: '87000-000', uf: 'pr', email: 'a@b.com; c@d.com' },
	pix: true, pdf: false, ...x,
});

describe('Sicoob: nosso número', () => {
	test('dígito igual ao dos boletos da Ingá (agência 4340, beneficiário 19836)', () => {
		for (const [n, d] of [[63296, 6], [63297, 3], [63294, 1], [63295, 9], [63290, 2]]) {
			expect(sicoob.dv(CONTA.agencia, CONTA.numeroCliente, n)).toBe(d);
			expect(sicoob.formatarNossoNumero(n, CONTA)).toBe(`00${n}-${d}`);
		}
	});
	test('lê o número gravado pelo desktop com e sem dígito', () => {
		expect(sicoob.lerNossoNumero('0063296-6')).toBe(63296);
		expect(sicoob.lerNossoNumero('63296')).toBe(63296);
		expect(sicoob.lerNossoNumero('')).toBeNull();
		expect(sicoob.lerNossoNumero('ABC')).toBeNull();
	});
});

describe('Sicoob: corpo das chamadas', () => {
	const conf = { numeroCliente: '19836', modalidade: 1, contaCorrente: '18376' };
	test('inclusão com juros por dia, multa %, protesto, Pix e cortes nos limites do banco', () => {
		const c = sicoob.montarInclusao(conf, boleto({ pagador: { ...boleto().pagador, nome: 'N'.repeat(70), endereco: 'E'.repeat(60) } }));
		expect(c).toMatchObject({
			numeroCliente: 19836, codigoModalidade: 1, numeroContaCorrente: 18376, codigoEspecieDocumento: 'DM', nossoNumero: 63298, seuNumero: 'NF 123/1',
			identificacaoBoletoEmpresa: '10', identificacaoEmissaoBoleto: 2, identificacaoDistribuicaoBoleto: 2, valor: 150.5, numeroParcela: 2,
			tipoJurosMora: 1, valorJurosMora: 0.05, tipoMulta: 2, valorMulta: 2, tipoDesconto: 0, codigoProtesto: 1, numeroDiasProtesto: 7,
			codigoNegativacao: 3, codigoCadastrarPIX: 1, gerarPdf: false,
		});
		expect(c.pagador.numeroCpfCnpj).toBe('12345678909');
		expect(c.pagador.cep).toBe('87000000');
		expect(c.pagador.uf).toBe('PR');
		expect(c.pagador.nome).toHaveLength(50);
		expect(c.pagador.endereco).toHaveLength(40);
		expect(c.pagador.cidade).toBe('Maringa');
		expect(c.pagador.email).toBe('a@b.com');
		expect(c.mensagensInstrucao).toEqual(['Nao receber apos 30 dias']);
	});
	test('sem juros, multa e protesto: isento e "não protestar"; Pix desligado; banco gera o nosso número', () => {
		const c = sicoob.montarInclusao(conf, boleto({ juros: null, multa: null, protesto: null, pix: false, nossoNumero: null, desconto: { valor: 5, data: dataMais(10) } }));
		expect(c).toMatchObject({ tipoJurosMora: 3, tipoMulta: 0, codigoProtesto: 3, codigoCadastrarPIX: 2, tipoDesconto: 1, valorPrimeiroDesconto: 5 });
		expect(c.nossoNumero).toBeUndefined();
	});
	test('alteração: um objeto por requisição', () => {
		const lista = sicoob.montarAlteracoes(conf, { valor: 99.9, vencimento: '2026-12-31' });
		expect(lista).toHaveLength(2);
		expect(lista[0]).toEqual({ numeroCliente: 19836, codigoModalidade: 1, valorNominal: { valor: 99.9 } });
		expect(lista[1]).toEqual({ numeroCliente: 19836, codigoModalidade: 1, prorrogacaoVencimento: { dataVencimento: '2026-12-31' } });
		expect(() => sicoob.montarAlteracoes(conf, {})).toThrow('Nada a alterar');
	});
	test('erro do banco junta as mensagens; 429/5xx são transitórios', () => {
		const e = sicoob.erroDaResposta({ status: 400, json: { mensagens: [{ mensagem: 'CEP inválido.', codigo: '4012' }] } });
		expect(e.message).toBe('Sicoob: CEP inválido. (4012)');
		expect(e.transitorio).toBe(false);
		expect(sicoob.erroDaResposta({ status: 429, corpo: '' }).transitorio).toBe(true);
		expect(sicoob.erroDaResposta({ status: 503, corpo: 'x' }).transitorio).toBe(true);
	});
});

describe('Sicoob: movimentações e webhook', () => {
	test('liquidação vira evento com valores, canal e chave estável', () => {
		const ev = sicoob.traduzirMovimento({
			siglaMovimento: 'LIQUI', numeroTitulo: 63298, seuNumero: 'NF 123/1', dataLiquidacao: '2026-12-05T10:00:00-03:00', dataPrevisaoCredito: '2026-12-06T00:00:00-03:00',
			valorTitulo: 150.5, valorLiquido: 151.2, valorMora: 0.7, valorDesconto: 0, valorAbatimento: 0, valorTarifaMovimento: 1.8, idTipoOpFinanceira: 212,
		});
		expect(ev).toMatchObject({ tipo: 'LIQUIDACAO', nossoNumero: 63298, dataOcorrencia: '2026-12-05', dataCredito: '2026-12-06', valorPago: 151.2, juros: 0.7, tarifa: 1.8, canal: 'Pix' });
		expect(ev.chave).toBe('LIQUI:63298:2026-12-05:151.20');
	});
	test('baixa por decurso de prazo; movimento sem interesse é ignorado', () => {
		const ev = sicoob.traduzirMovimento({ siglaMovimento: 'BAIX', numeroTitulo: 5, dataLiquidacao: '2026-12-05T00:00:00-03:00', idTipoOpFinanceira: 11 });
		expect(ev).toMatchObject({ tipo: 'BAIXA', canal: 'Decurso de prazo', chave: 'BAIX:5:2026-12-05:11' });
		expect(sicoob.traduzirMovimento({ siglaMovimento: 'VENC', numeroTitulo: 5 })).toBeNull();
		expect(sicoob.traduzirMovimento({ siglaMovimento: 'LIQUI' })).toBeNull();
	});
	test('arquivo em ZIP (deflate e armazenado) ou JSON puro', () => {
		const lista = [{ siglaMovimento: 'LIQUI', numeroTitulo: 1 }];
		for (const deflate of [true, false]) {
			const b64 = simulador.zipar('m.json', JSON.stringify(lista), deflate).toString('base64');
			expect(sicoob.lerArquivoMovimentacao(b64)).toEqual(lista);
		}
		expect(sicoob.lerArquivoMovimentacao(Buffer.from(JSON.stringify(lista)).toString('base64'))).toEqual(lista);
		expect(zip.ler(simulador.zipar('a.txt', 'olá'))[0]).toMatchObject({ nome: 'a.txt' });
	});
	test('aviso do webhook: acha nosso número e código de barras em qualquer nível', () => {
		expect(sicoob.lerWebhook({ dados: [{ boleto: { nossoNumero: '63298', codigoBarras: '7'.repeat(44) } }] })).toEqual({ nossoNumero: 63298, codigoBarras: '7'.repeat(44) });
		expect(sicoob.lerWebhook({})).toEqual({ nossoNumero: null, codigoBarras: '' });
	});
	test('janelas da conferência: até 2 dias cada', () => {
		expect(janelas('2026-12-01', '2026-12-05')).toEqual([['2026-12-01', '2026-12-02'], ['2026-12-03', '2026-12-04'], ['2026-12-05', '2026-12-05']]);
		expect(janelas('2026-12-05', '2026-12-05')).toEqual([['2026-12-05', '2026-12-05']]);
	});
});

describe('Baixa pelo banco (pedido para o serviço único)', () => {
	const tit = { valor: 100, acrescimo: 0 };
	const base = { titulo: 10, data: '2026-12-05', conta: 2 };
	test('pago com mora: juros do banco, sem multa nem desconto', () => {
		expect(pedidoDoBanco(tit, { ...base, valorPago: 101.5, juros: 1.5 }).titulos[0]).toEqual({ codigo: 10, juros: 1.5, multa: 0, desconto: 0 });
	});
	test('a mais sem explicação vira multa; a menos vira desconto (o boleto não tem pagamento parcial)', () => {
		expect(pedidoDoBanco(tit, { ...base, valorPago: 103.5, juros: 1.5 }).titulos[0]).toEqual({ codigo: 10, juros: 1.5, multa: 2, desconto: 0 });
		expect(pedidoDoBanco(tit, { ...base, valorPago: 95, desconto: 3 }).titulos[0]).toEqual({ codigo: 10, juros: 0, multa: 0, desconto: 5 });
	});
	test('valor recebido vai em dinheiro na conta do convênio', () => {
		const p = pedidoDoBanco({ valor: 100, acrescimo: 10 }, { ...base, valorPago: 110 });
		expect(p).toMatchObject({ conta: 2, data: '2026-12-05', formas: { dinheiro: 110 } });
		expect(p.titulos[0]).toEqual({ codigo: 10, juros: 0, multa: 0, desconto: 0 });
		expect(() => pedidoDoBanco(tit, { ...base, valorPago: 0 })).toThrow('valor recebido');
	});
});

describe('Sicoob: adaptador contra o simulador', () => {
	let sim; let api;
	const ambiente = { ...process.env };
	beforeAll(async () => {
		sim = simulador.criar();
		const porta = await sim.ouvir(0);
		process.env.COBRANCA_SICOOB_URL = `http://127.0.0.1:${porta}/cobranca-bancaria/v3`;
		process.env.COBRANCA_SICOOB_TOKEN_URL = `http://127.0.0.1:${porta}/token`;
		api = sicoob.criarCliente({ chave: 'teste:1', tipo: 3, ambiente: 'P', clientId: simulador.CLIENT_ID, certPem: 'x', chavePem: 'y', numeroCliente: '19836', modalidade: 1, contaCorrente: '18376' });
	});
	afterAll(async () => { process.env = ambiente; await sim.fechar(); });

	test('registra, consulta, prorroga, paga e lê a liquidação nas movimentações', async () => {
		const r = await api.registrar(boleto({ nossoNumero: 70001 }));
		expect(r.nossoNumero).toBe(70001);
		expect(r.linhaDigitavel).toHaveLength(47);
		expect(r.pixCopiaCola).toMatch(/^000201/);
		expect((await api.consultar(70001)).situacaoBoleto).toBe('Em Aberto');
		expect(await api.consultar(99999)).toBeNull();
		await api.alterar(70001, { vencimento: dataMais(20) });
		expect(sim.estado.boletos.get(70001).dataVencimento).toBe(dataMais(20));
		await fetch(`${process.env.COBRANCA_SICOOB_TOKEN_URL.replace('/token', '')}/_simular/pagar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nossoNumero: 70001, juros: 0.3, valor: 150.8, canal: 'pix' }) });
		const cod = await api.solicitarMovimentacao(5, dataMais(-1), dataMais(0));
		let s = await api.situacaoMovimentacao(cod);
		for (let i = 0; i < 20 && !s.pronto; i++) { await new Promise((ok) => setTimeout(ok, 100)); s = await api.situacaoMovimentacao(cod); }
		expect(s.pronto).toBe(true);
		const regs = await api.arquivoMovimentacao(cod, s.arquivos[0]);
		const evs = regs.map(sicoob.traduzirMovimento).filter(Boolean);
		expect(evs).toHaveLength(1);
		expect(evs[0]).toMatchObject({ tipo: 'LIQUIDACAO', nossoNumero: 70001, valorPago: 150.8, juros: 0.3, canal: 'Pix' });
		await expect(api.baixar(70001)).rejects.toThrow('já liquidado');
	});

	test('recusa do banco não é transitória; indisponível é', async () => {
		await expect(api.registrar(boleto({ nossoNumero: 70002, pagador: { ...boleto().pagador, cep: '123' } }))).rejects.toMatchObject({ transitorio: false });
		await fetch(`${process.env.COBRANCA_SICOOB_TOKEN_URL.replace('/token', '')}/_simular/falhar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vezes: 1, status: 503 }) });
		await expect(api.registrar(boleto({ nossoNumero: 70003 }))).rejects.toMatchObject({ transitorio: true });
		const r = await api.registrar(boleto({ nossoNumero: 70003 }));
		expect(r.nossoNumero).toBe(70003);
		await expect(api.registrar(boleto({ nossoNumero: 70003 }))).rejects.toThrow('Nosso número já utilizado');
	});

	test('baixa a pedido e webhook', async () => {
		await api.registrar(boleto({ nossoNumero: 70004 }));
		await api.baixar(70004);
		expect(sim.estado.boletos.get(70004).situacaoBoleto).toBe('Baixado');
		const id = await api.cadastrarWebhook('https://api.exemplo.com.br/cobranca_bancaria/webhook/abc');
		expect(id).toBe('1');
		expect((await api.consultarWebhooks())[0]).toMatchObject({ idWebhook: 1, codigoSituacao: 2 });
	});

	test('client_id errado: autenticação recusada', async () => {
		const outro = sicoob.criarCliente({ chave: 'teste:2', tipo: 4, clientId: 'errado', certPem: 'x', chavePem: 'y', numeroCliente: '1', modalidade: 1, contaCorrente: '1' });
		await expect(outro.consultar(1)).rejects.toThrow('recusou a autenticação');
	});
});
