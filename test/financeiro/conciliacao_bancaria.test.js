/*
 * Conciliação bancária (services/financeiro/conciliacao/): leitura do OFX, sugestão automática, classificação do Open
 * Finance e as regras do lote de confirmação (tudo ou nada), sem banco (banco falso de test/financeiro/banco_falso.js).
 * O tudo ou nada com o MySQL de verdade é conferido pelo roteiro demo/testar_conciliacao.js na API demo.
 * Rodar: npx jest test/financeiro/conciliacao_bancaria.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), comTravaCodBaixa: (trabalho) => trabalho(), proximoCodigoBaixa: async () => 777,
		__falso: falso,
	};
});

const ofx = require('../../services/financeiro/conciliacao/ofx');
const { sugerir, parearJaConciliadas } = require('../../services/financeiro/conciliacao/sugestao');
const of = require('../../services/financeiro/open_finance_service');
const conciliacao = require('../../services/financeiro/conciliacao');
const b = require('../../services/financeiro/baixa/banco');

const falso = b.__falso;
beforeEach(() => falso.limpar());

const trn = (tipo, data, valor, fitid, memo) => `<STMTTRN><TRNTYPE>${tipo}<DTPOSTED>${data}120000[-3:BRT]<TRNAMT>${valor}${fitid ? `<FITID>${fitid}` : ''}<MEMO>${memo}</STMTTRN>`;
const arquivo = (trns, extra = '') => `OFXHEADER:100\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>001<BRANCHID>3456-7<ACCTID>45678-9</BANKACCTFROM><BANKTRANLIST><DTSTART>20261001<DTEND>20261031${trns.join('')}</BANKTRANLIST>${extra}</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe('leitura do OFX', () => {
	test('dois Pix iguais no mesmo dia são duas transações; FITID repetido ganha #2; sem FITID tem chave estável', () => {
		const lido = ofx.ler(arquivo([
			trn('CREDIT', '20261022', '150.00', 'A1', 'PIX RECEBIDO 123.456.789-09'),
			trn('CREDIT', '20261022', '150.00', 'A2', 'PIX RECEBIDO 123.456.789-09'),
			trn('DEBIT', '20261022', '12.50', 'A3', 'TARIFA PIX'),
			trn('DEBIT', '20261022', '12.50', 'A3', 'TARIFA PIX'),
			trn('CREDIT', '20261023', '10.00', '', 'RENDIMENTO'),
			trn('CREDIT', '20261023', '10.00', '', 'RENDIMENTO'),
		], '<LEDGERBAL><BALAMT>1234.56<DTASOF>20261031</LEDGERBAL>'));
		expect(lido.transacoes).toHaveLength(6);
		expect(lido.transacoes.map((t) => t.chave)).toEqual(['A1', 'A2', 'A3', 'A3#2', 'SEMID|2026-10-23|10.00|C|RENDIMENTO|1', 'SEMID|2026-10-23|10.00|C|RENDIMENTO|2']);
		expect(lido.transacoes[0]).toMatchObject({ tipo: 'C', valor: 150, cnpjCpf: '12345678909' });
		expect(lido.transacoes[2]).toMatchObject({ tipo: 'D', valor: 12.5 });
		expect(lido).toMatchObject({ banco: '001', conta: '45678-9', inicio: '2026-10-01', fim: '2026-10-31', saldo: { valor: 1234.56, data: '2026-10-31' } });
		// Reimportar o mesmo arquivo gera as mesmas chaves (a unicidade por conta + chave não duplica)
		expect(ofx.ler(arquivo([trn('CREDIT', '20261023', '10.00', '', 'RENDIMENTO')])).transacoes[0].chave).toBe('SEMID|2026-10-23|10.00|C|RENDIMENTO|1');
	});

	test('valor negativo é saída mesmo com TRNTYPE CREDIT; DEBIT positivo é saída; arquivo sem transação é recusado', () => {
		const lido = ofx.ler(arquivo([trn('CREDIT', '20261022', '-30,00', 'X', 'ESTORNO'), trn('DEBIT', '20261022', '30.00', 'Y', 'PGTO')]));
		expect(lido.transacoes.map((t) => t.tipo)).toEqual(['D', 'D']);
		expect(() => ofx.ler('texto qualquer')).toThrow(/não é um extrato OFX/);
		expect(() => ofx.ler(arquivo([]))).toThrow(/Nenhuma transação/);
	});

	test('número da conta e banco como o desktop', () => {
		expect(ofx.digitosConta('00045678-9')).toBe('456789');
		expect(ofx.codigoBanco('0001')).toBe('001');
		expect(ofx.codigoBanco('748')).toBe('748');
	});
});

describe('sugestão automática', () => {
	const conta = { codigo: 4, banco: '001-9' };
	const linhas = [
		{ codigo: 1, tipo: 'C', data: '2026-10-22', valor: 1101.06, descricao: 'PIX RECEBIDO 4136-2', cnpj_cpf: '' },
		{ codigo: 2, tipo: 'C', data: '2026-10-23', valor: 3100, descricao: 'LIQ COBRANCA 4107-1' },
		{ codigo: 3, tipo: 'D', data: '2026-10-22', valor: 12.5, descricao: 'TARIFA PIX' },
		{ codigo: 4, tipo: 'C', data: '2026-10-26', valor: 18.37, descricao: 'RENDIMENTO APLIC' },
		{ codigo: 5, tipo: 'D', data: '2026-10-24', valor: 45, descricao: 'DEB AUTOMATICO' },
		{ codigo: 6, tipo: 'C', data: '2026-10-25', valor: 200, descricao: 'PIX MARIA 123.456.789-09', cnpj_cpf: '12345678909' },
		{ codigo: 7, tipo: 'C', data: '2026-10-25', valor: 200, descricao: 'PIX MARIA 123.456.789-09', cnpj_cpf: '12345678909' },
	];
	const lancamentos = [{ id: 900, tipo: 'D', data: '2026-10-23', valor: 45 }, { id: 901, tipo: 'C', data: '2026-10-22', valor: 1101.06 }];
	const titulos = [
		{ tipo: 'R', codigo: 10, documento: '4136-2', valor: 1101.06, vencimento: '2026-10-21', pessoa: 'Cliente A' },
		{ tipo: 'R', codigo: 11, documento: '4107-1', valor: 3052.97, vencimento: '2026-10-20', pessoa: 'Cliente B' },
		{ tipo: 'R', codigo: 12, documento: '5000-1', valor: 200, vencimento: '2026-11-25', pessoa: 'Maria', pessoa_doc: '123.456.789-09' },
		{ tipo: 'R', codigo: 13, documento: '5000-2', valor: 200, vencimento: '2026-12-25', pessoa: 'Maria', pessoa_doc: '12345678909' },
	];
	const regras = [{ codigo: 1, descricao: 'TARIFA', banco: '000' }, { codigo: 2, descricao: 'RENDIMENTO', banco: '237' }];

	test('ordem: lançamento existente, depois título, depois regra; diferença até 10% vira "revisar"', () => {
		const r = sugerir({ linhas, lancamentos, titulos, regras, conta });
		expect(r.get(1)).toMatchObject({ tipo: 'L', id: 901, nivel: 'S' });
		expect(r.get(2)).toMatchObject({ tipo: 'T', id: 11, nivel: 'V', diferenca: 47.03 });
		expect(r.get(3)).toMatchObject({ tipo: 'R', id: 1, nivel: 'S' });
		expect(r.get(4)).toBeNull(); // regra de outro banco não vale
		expect(r.get(5)).toMatchObject({ tipo: 'L', id: 900, nivel: 'S' });
	});

	test('dois Pix iguais recebem títulos diferentes (CPF do Pix), nunca o mesmo duas vezes', () => {
		const r = sugerir({ linhas, lancamentos, titulos, regras, conta });
		expect([r.get(6).id, r.get(7).id].sort()).toEqual([12, 13]);
		expect(r.get(6)).toMatchObject({ tipo: 'T', nivel: 'S' });
	});

	test('pares desfeitos pelo usuário e reservas manuais não são sugeridos', () => {
		const r = sugerir({ linhas: [linhas[1]], titulos, conta, desvinculados: new Set(['2|R|11']) });
		expect(r.get(2)).toBeNull();
		const r2 = sugerir({ linhas: [linhas[0]], lancamentos, titulos, conta, reservados: { lancamentos: new Set([901]), titulos: new Set(['R|10']) } });
		expect(r2.get(1)).toBeNull();
	});
});

describe('sugestão: CPF/CNPJ do Pix e título de outra pessoa', () => {
	const { documentoDaLinha, documentoValido } = require('../../services/financeiro/conciliacao/sugestao');
	const conta = { codigo: 4, banco: '748' };
	const proprios = new Set(['09419550000114']);
	// Caso da Belka (11/2026): Pix da Luisa, CNPJ da própria empresa na linha, título de outro cliente R$ 100 menor
	const linha = { codigo: 721, tipo: 'C', data: '2026-08-17', valor: 2800, descricao: 'PIX - RECEBIDO 17/08 17:45 58451017000145 LUISA T C C', cnpj_cpf: '09419550000114' };
	const outro = { tipo: 'R', codigo: 279383, documento: '700833', valor: 2700, vencimento: '2026-08-18', pessoa: 'CUSTODIO & FONSECA', pessoa_doc: '40.652.801/0001-56' };

	test('documento: ignora o CNPJ da empresa e tira o CPF/CNPJ válido da descrição', () => {
		expect(documentoValido('58.451.017/0001-45')).toBe(true);
		expect(documentoValido('58451017000146')).toBe(false);
		expect(documentoValido('123.456.789-09')).toBe(true);
		expect(documentoDaLinha(linha, proprios)).toBe('58451017000145');
		expect(documentoDaLinha({ ...linha, cnpj_cpf: '12345678909' }, proprios)).toBe('12345678909');
		expect(documentoDaLinha({ descricao: 'PIX RECEBIDO 123.456.789-09 MARIA' }, proprios)).toBe('12345678909');
		expect(documentoDaLinha({ descricao: 'TED 12345678901234 CONTA 0001' }, proprios)).toBe('');
	});

	test('valor diferente com vencimento próximo não basta; de outra pessoa nem com valor exato vira "sugerida"', () => {
		expect(sugerir({ linhas: [linha], titulos: [outro], conta, proprios }).get(721)).toBeNull();
		// Sem documento na linha nem na descrição, também não: valor diferente precisa de CPF/CNPJ ou documento batendo
		expect(sugerir({ linhas: [{ ...linha, descricao: 'PIX RECEBIDO', cnpj_cpf: '' }], titulos: [outro], conta, proprios }).get(721)).toBeNull();
		const exato = sugerir({ linhas: [linha], titulos: [{ ...outro, valor: 2800 }], conta, proprios }).get(721);
		expect(exato).toMatchObject({ tipo: 'T', id: 279383, nivel: 'V' });
		expect(exato.motivo).toContain('outro CPF/CNPJ');
	});

	test('mesma pessoa: diferença até 10% vira "revisar" e valor exato "sugerida"', () => {
		const daLuisa = { ...outro, codigo: 1, pessoa: 'LUISA', pessoa_doc: '58.451.017/0001-45' };
		expect(sugerir({ linhas: [linha], titulos: [daLuisa], conta, proprios }).get(721)).toMatchObject({ id: 1, nivel: 'V', diferenca: 100 });
		expect(sugerir({ linhas: [linha], titulos: [{ ...daLuisa, valor: 2800, vencimento: '2026-09-30' }], conta, proprios }).get(721)).toMatchObject({ id: 1, nivel: 'S' });
	});

	test('sem par: avisa o título da mesma pessoa já baixado com o mesmo valor', () => {
		const baixados = [
			{ tipo: 'R', codigo: 279477, documento: 'TR-000000208/01-01', valor_pago: 280, data_pgto: '2026-08-17', pessoa: 'LUISA E THEO', pessoa_doc: '58.451.017/0001-45' },
			{ tipo: 'R', codigo: 279583, documento: 'TR-000000208/01-01', valor_pago: 2520, data_pgto: '2026-08-17', pessoa: 'LUISA E THEO', pessoa_doc: '58.451.017/0001-45' },
			{ tipo: 'R', codigo: 279597, documento: 'TR-000000209/01-01', valor_pago: 2800, data_pgto: '2026-08-21', pessoa: 'LUISA E THEO', pessoa_doc: '58.451.017/0001-45' },
		];
		const r = sugerir({ linhas: [linha], titulos: [outro], conta, proprios, baixados }).get(721);
		expect(r).toMatchObject({ tipo: null, nivel: null });
		expect(r.motivo).toBe('Provavelmente já baixado: título TR-000000208/01-01 · LUISA E THEO · recebido em 17/08 · mesmo CPF/CNPJ e valor');
		// Baixado de outra pessoa não conta
		expect(sugerir({ linhas: [{ ...linha, descricao: 'PIX RECEBIDO', cnpj_cpf: '' }], conta, proprios, baixados }).get(721)).toBeNull();
	});
});

describe('Open Finance', () => {
	test('crédito/débito: lista do provedor, depois tipo exato ("CREDIT" e "PIX" não viram saída)', () => {
		expect(of.ladoDaTransacao({ type: 'CREDIT', amount: 10 })).toBe('C');
		expect(of.ladoDaTransacao({ transactionType: 'PIX', amount: 10 })).toBe('C');
		expect(of.ladoDaTransacao({ transactionType: 'PIX', amount: -10 })).toBe('D');
		expect(of.ladoDaTransacao({ creditDebitType: 'DEBITO', amount: 10 })).toBe('D');
		expect(of.ladoDaTransacao({ type: 'CREDIT', amount: 10 }, 'debit')).toBe('D');
		const lista = of.extrairTransacoes({ data: { credit: [{ transactionId: 'c1', date: '2026-10-22', amount: 5, description: 'PIX RECEBIDO', type: 'PIX' }], debit: [{ transactionId: 'd1', date: '2026-10-22', amount: 7, description: 'CREDIT CARD BILL' }] } });
		const n = lista.map((x) => of.normalizarTransacao(x.raw, x.lado));
		expect(n.map((x) => [x.chave, x.tipo, x.valor])).toEqual([['OF:c1', 'C', 5], ['OF:d1', 'D', 7]]);
		const listaProtocolo = of.extrairTransacoes({ statement: { uniqueId: 'u1', status: 'SUCCESS', credit: [{ transactionId: 'c2', date: '2026-10-23', amount: 15, description: 'TED' }], debit: [] } });
		expect(listaProtocolo).toHaveLength(1);
		expect(of.normalizarTransacao(listaProtocolo[0].raw, listaProtocolo[0].lado)).toMatchObject({ chave: 'OF:c2', tipo: 'C', valor: 15 });
		// Contraparte: no crédito quem pagou, no débito quem recebeu; o documento da transação (titular) por último
		const participantes = { documentNumber: { value: '09.419.550/0001-14' }, participantPayer: { documentNumber: { value: '58.451.017/0001-45' } }, participantReceiver: { documentNumber: { value: '09.419.550/0001-14' } } };
		expect(of.normalizarTransacao({ transactionId: 'p1', date: '2026-08-17', amount: 2800, ...participantes }, 'credit').cnpjCpf).toBe('58451017000145');
		expect(of.normalizarTransacao({ transactionId: 'p2', date: '2026-08-17', amount: 2800, ...participantes }, 'debit').cnpjCpf).toBe('09419550000114');
		expect(of.normalizarTransacao({ transactionId: 'p3', date: '2026-08-17', amount: 10, documentNumber: '09419550000114' }, 'credit').cnpjCpf).toBe('09419550000114');
	});

	test('geração automática de protocolo (POST /statement/openfinance) e rate limit de 6h', async () => {
		const antes = { ...process.env };
		const fetchOriginal = globalThis.fetch;
		process.env.MULTI_EMPRESA = 'N';
		process.env.DB_PREFIX = 'teste';
		process.env.OPEN_FINANCE_URL = 'https://staging.pagamentobancario.com.br/api/v1';
		process.env.OPEN_FINANCE_CNPJSH = '11222333000181';
		process.env.OPEN_FINANCE_TOKENSH = 'tok123';
		delete process.env.OPEN_FINANCE_SIMULADO;

		const chamadas = [];
		globalThis.fetch = jest.fn(async (url, opts) => {
			chamadas.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null, headers: opts.headers });
			return {
				ok: true,
				status: 201,
				text: async () => JSON.stringify({ uniqueId: 'prot_abc_123' }),
			};
		});

		try {
			const r1 = await of.gerarProtocoloExtrato('hash_conta_1', '12.345.678/0001-90', '2026-08-01', '2026-10-31', { forcar: true });
			expect(r1).toMatchObject({ ok: true, uniqueId: 'prot_abc_123', jaAtivo: false });
			expect(chamadas).toHaveLength(1);
			expect(chamadas[0]).toMatchObject({
				url: 'https://staging.pagamentobancario.com.br/api/v1/statement/openfinance',
				method: 'POST',
				body: { accountHash: 'hash_conta_1', dateStart: '2026-08-01', dateEnd: '2026-10-31', statementType: 'BANK' },
			});
			expect(chamadas[0].headers.payercpfcnpj).toBe('12345678000190');
			// A TecnoSpeed bloqueia requisição sem o nome e a versão do sistema no User-Agent
			expect(chamadas[0].headers['User-Agent']).toBe('MaestriaTech/1.0');

			// Segunda chamada automática dentro da janela de 6h reutiliza o protocolo ativo sem consumir cota
			const r2 = await of.gerarProtocoloExtrato('hash_conta_1', '12.345.678/0001-90', '2026-08-01', '2026-10-31');
			expect(r2).toMatchObject({ ok: true, uniqueId: 'prot_abc_123', jaAtivo: true });
			expect(chamadas).toHaveLength(1);
		} finally {
			globalThis.fetch = fetchOriginal;
			process.env = antes;
		}
	});

	test('sem configuração, cabeçalhos recusam (503) — credenciais não ficam no código', () => {
		const antes = { ...process.env };
		process.env.MULTI_EMPRESA = 'N'; process.env.DB_PREFIX = 'teste';
		delete process.env.OPEN_FINANCE_URL; delete process.env.OPEN_FINANCE_CNPJSH; delete process.env.OPEN_FINANCE_TOKENSH; delete process.env.OPEN_FINANCE_SIMULADO;
		expect(() => of.cabecalhos('123')).toThrow(/não está configurado/);
		process.env = antes;
	});

	test('interpretarErroProvedor extrai erro real em HTML, JSON ou corpo vazio com cabeçalhos de diagnóstico', () => {
		const headers = (map) => ({ get: (k) => map[String(k).toLowerCase()] || null });

		const html = '<html><head><title>403 Forbidden</title></head><body><h1>Access denied</h1><p>Error 1020 Ray ID</p></body></html>';
		const dHtml = of.interpretarErroProvedor(
			{ status: 403, statusText: 'Forbidden', headers: headers({ server: 'cloudflare', 'cf-ray': 'abc123-GRU', 'content-type': 'text/html' }) },
			html,
			null,
		);
		expect(dHtml.motivo).toMatch(/403 Forbidden.*Access denied.*Error 1020/i);
		expect(dHtml.resumoCabecalhos).toBe('server: cloudflare, cf-ray: abc123-GRU');

		const dJson = of.interpretarErroProvedor(
			{ status: 403, statusText: 'Forbidden', headers: headers({ server: 'nginx', 'content-type': 'application/json' }) },
			'{"internalCode":40012,"message":"Software House bloqueada"}',
			{ internalCode: 40012, message: 'Software House bloqueada' },
		);
		expect(dJson.motivo).toBe('Software House bloqueada (código 40012)');
		expect(dJson.cabecalhosResposta).toEqual({ server: 'nginx', 'content-type': 'application/json' });

		const dVazio = of.interpretarErroProvedor(
			{ status: 403, statusText: 'Forbidden', headers: headers({ server: 'CloudFront', 'x-cache': 'Error from cloudfront' }) },
			'',
			null,
		);
		expect(dVazio.motivo).toBe('');
		expect(dVazio.resumoCabecalhos).toBe('server: CloudFront, x-cache: Error from cloudfront');
	});
});

describe('Open Finance: só a rotina automática chama a TecnoSpeed', () => {
	const os = require('os');
	const path = require('path');
	const fs = require('fs');
	let antes;
	let fetchOriginal;
	let arquivo;
	beforeEach(() => {
		antes = { ...process.env };
		fetchOriginal = globalThis.fetch;
		arquivo = path.join(os.tmpdir(), `of_auto_${process.pid}_${Date.now()}.json`);
		Object.assign(process.env, { MULTI_EMPRESA: 'N', DB_PREFIX: 'teste', OPEN_FINANCE_URL: 'https://staging.pagamentobancario.com.br/api/v1', OPEN_FINANCE_CNPJSH: '11222333000181', OPEN_FINANCE_TOKENSH: 'tok123', OPEN_FINANCE_PROTOCOLOS_ARQUIVO: arquivo });
		delete process.env.OPEN_FINANCE_SIMULADO;
		globalThis.fetch = jest.fn();
	});
	afterEach(() => {
		globalThis.fetch = fetchOriginal;
		process.env = antes;
		try { fs.unlinkSync(arquivo); } catch (e) { /* não gravou */ }
	});
	const conta = (extra = {}) => falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :c/, [{ codigo: 4, nome: 'Bradesco', filial: 1, open_finance: 1, hash: 'HASH_AUTO', situacao: 'O', ultima_sinc: '2026-11-23 10:00:12', mensagem: '', ...extra }]);

	test('protocolo recusado (404 consentimento): a conta entra em pausa e a rotina não chama de novo', async () => {
		globalThis.fetch.mockResolvedValue({ ok: false, status: 404, text: async () => JSON.stringify({ code: 404, message: 'Verifique se a conta tem as informações de openfinanceId e openfinanceContaId preenchidas corretamente' }) });
		jest.spyOn(console, 'error').mockImplementation(() => {});
		const r1 = await of.gerarProtocoloExtrato('HASH_AUTO', '15551588000149');
		expect(r1).toMatchObject({ ok: false });
		expect(globalThis.fetch).toHaveBeenCalledTimes(1);
		const r2 = await of.gerarProtocoloExtrato('HASH_AUTO', '15551588000149');
		expect(r2).toMatchObject({ ok: false, pausado: true, mensagem: expect.stringMatching(/nova tentativa automática/) });
		expect(globalThis.fetch).toHaveBeenCalledTimes(1);
		console.error.mockRestore();
	});

	test('botão Sincronizar: traz o extrato da automática sem chamar a TecnoSpeed', async () => {
		conta();
		falso.quando(/ORIGEM = 'F' ORDER BY CODIGO DESC LIMIT 1/, [{ inicio: '2026-11-20', fim: '2026-11-23' }]);
		const r = await of.atualizarPelaAutomatica(4);
		expect(globalThis.fetch).not.toHaveBeenCalled();
		expect(r).toMatchObject({ periodo: { inicio: '2026-11-20', fim: '2026-11-23' }, mensagem: expect.stringMatching(/sincronização automática de 23\/11\/2026 10:00.*próxima sincronização automática é/) });
	});

	test('botão Sincronizar sem extrato da automática: 409 com a próxima, sem chamar a TecnoSpeed', async () => {
		conta({ situacao: 'E', mensagem: 'CNPJ ou TOKEN incorretos' });
		await expect(of.atualizarPelaAutomatica(4)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/ainda não trouxe o extrato.*falhou: CNPJ ou TOKEN incorretos/) });
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	test('Saldo do Open Finance: sem leitura da automática responde 409 sem chamar a TecnoSpeed', async () => {
		conta();
		await expect(of.lerSaldo(4)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/ainda não trouxe o saldo/) });
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});
});

describe('confirmação em lote (tudo ou nada)', () => {
	const ctx = (extra = {}) => ({
		usuario: 1, contas: [{ codigo: 4, nome: 'Banco do Brasil', filial: 1 }], filiais: null,
		filialLiberada: async () => true, exigir: jest.fn(async () => {}), ...extra,
	});
	const linha = (x) => ({ codigo: 1, conta: 4, tipo: 'C', data: '2099-10-22', valor: 100, descricao: 'PIX', conciliado: 'N', ignorada: 'N', mv: null, pagar_id: 0, ...x });
	const naLinha = (lista) => falso.quando(/FROM pub\.cad_extratobanco_linhas l LEFT JOIN pub\.cad_extratobanco_tabela tb[\s\S]*FOR UPDATE/, (r) => lista.filter((l) => l.codigo === Number(r.codigo)));

	test('linha já conciliada, ignorada ou sem sugestão recusa o lote inteiro antes de gravar', async () => {
		naLinha([linha({ codigo: 1, conciliado: 'S' }), linha({ codigo: 2, sug_tipo: 'R', sug_id: 1 })]);
		await expect(conciliacao.confirmar(ctx(), { conta: 4, itens: [{ linha: 2 }, { linha: 1 }] })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/já está conciliada/) });
		expect(falso.estado.gravacoes).toHaveLength(0);
		naLinha([linha({ codigo: 2, ignorada: 'S' })]);
		await expect(conciliacao.confirmar(ctx(), { conta: 4, itens: [{ linha: 2 }] })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/ignorada/) });
		naLinha([linha({ codigo: 3 })]);
		await expect(conciliacao.confirmar(ctx(), { conta: 4, itens: [{ linha: 3 }] })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/não tem sugestão/) });
	});

	test('pagamento menor que o título sem escolha: 409 pedindo desconto ou parcial (nada é quitado)', async () => {
		naLinha([linha({ codigo: 1, valor: 90, sug_tipo: 'T', sug_id: 10, sug_pr: 'R' })]);
		falso.quando(/FROM fin\.ct_receb WHERE CODIGO = :codigo/, [{ codigo: 10, filial: 1, documento: 'D1', pessoa: 5, valor: 100, valor_pago: 0, data_pagamento: '0000-00-00', desconto: 0, juros: 0, multa: 0, acrescimo: 0, agrup_destino: 0, agrup_origem: 0 }]);
		await expect(conciliacao.confirmar(ctx(), { conta: 4, itens: [{ linha: 1 }] })).rejects.toMatchObject({ status: 409, detalhes: expect.objectContaining({ precisa_escolha: true }) });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/)).toHaveLength(0);
	});

	test('sem a permissão de baixa, o lote é recusado (403 vindo da conferência)', async () => {
		naLinha([linha({ codigo: 1, sug_tipo: 'T', sug_id: 10, sug_pr: 'R' })]);
		const negar = jest.fn(async (c) => { if (c === '102.08') throw new b.ErroBaixa(403, 'sem 102.08'); });
		await expect(conciliacao.confirmar(ctx({ exigir: negar }), { conta: 4, itens: [{ linha: 1 }] })).rejects.toMatchObject({ status: 403 });
		expect(negar).toHaveBeenCalledWith('102.08');
	});

	test('conta não liberada ao usuário: 403', async () => {
		await expect(conciliacao.confirmar(ctx(), { conta: 99, itens: [{ linha: 1 }] })).rejects.toMatchObject({ status: 403 });
	});
});

describe('linha cujo título já foi baixado e conciliado fora da conciliação bancária', () => {
	const linhas = [
		{ codigo: 1, tipo: 'C', data: '2026-11-10', valor: 150 },
		{ codigo: 2, tipo: 'C', data: '2026-11-10', valor: 150 },
		{ codigo: 3, tipo: 'D', data: '2026-11-10', valor: 80 },
		{ codigo: 4, tipo: 'C', data: '2026-11-10', valor: 99.9 },
	];
	test('liga ao lançamento conciliado de mesmo valor e tipo, o mais próximo primeiro, um lançamento por linha', () => {
		const pares = parearJaConciliadas(linhas, [
			{ id: 10, tipo: 'C', data: '2026-11-12', valor: '150.00' },
			{ id: 11, tipo: 'C', data: '2026-11-10', valor: '150.00' },
			{ id: 12, tipo: 'C', data: '2026-11-10', valor: '80.00' },
			{ id: 13, tipo: 'C', data: '2026-11-20', valor: '99.90' },
		]);
		expect([...pares.entries()]).toEqual([[1, 11], [2, 10]]);
	});
	test('sem lançamento a mais: a segunda linha de mesmo valor continua pendente', () => {
		const pares = parearJaConciliadas(linhas, [{ id: 11, tipo: 'C', data: '2026-11-11', valor: 150 }]);
		expect([...pares.entries()]).toEqual([[1, 11]]);
	});
	test('liga também pela data de conciliação quando a data do movimento está fora dos 3 dias', () => {
		const pares = parearJaConciliadas(
			[{ codigo: 5, tipo: 'D', data: '2026-11-20', valor: 250 }],
			[{ id: 20, tipo: 'D', data: '2026-11-05', data_conciliacao: '2026-11-20', valor: '250.00' }],
		);
		expect([...pares.entries()]).toEqual([[5, 20]]);
	});
});

describe('linha ligada a lançamentos já conciliados somados por título (baixa + juros, vários títulos)', () => {
	const { parearPorTitulo } = require('../../services/financeiro/conciliacao/sugestao');
	const mv = (id, valor, dc = '2026-12-01', tipo = 'C') => ({ id, tipo, data: dc, data_conciliacao: dc, valor: String(valor) });
	const v = (mvId, titulo, data = '2026-12-01') => ({ mv: mvId, titulo, data });
	test('caso do cliente: 2 títulos com juros (4 lançamentos) numa linha de cobrança', () => {
		const pares = parearPorTitulo(
			[{ codigo: 2553, tipo: 'C', data: '2026-12-01', valor: 869.36 }],
			[mv(261764, 68.48), mv(261765, 490), mv(261766, 13.86), mv(261767, 297.02), mv(261768, 100)],
			[v(261764, 'R193894'), v(261765, 'R193894'), v(261766, 'R196128'), v(261767, 'R196128'), v(261768, 'R1')],
		);
		expect([...pares.entries()]).toEqual([[2553, [261764, 261765, 261766, 261767]]]);
	});
	test('um título só: baixa + juros, até 3 dias da linha', () => {
		const pares = parearPorTitulo([{ codigo: 1, tipo: 'C', data: '2026-12-03', valor: 110 }], [mv(1, 100), mv(2, 10)], [v(1, 'R9'), v(2, 'R9')]);
		expect([...pares.entries()]).toEqual([[1, [1, 2]]]);
	});
	test('títulos conciliados em dias diferentes não se juntam', () => {
		const pares = parearPorTitulo([{ codigo: 1, tipo: 'C', data: '2026-12-02', valor: 150 }],
			[mv(1, 100, '2026-12-01'), mv(2, 50, '2026-12-02')], [v(1, 'R1'), v(2, 'R2')]);
		expect(pares.size).toBe(0);
	});
	test('duas combinações possíveis: a linha fica como está', () => {
		const pares = parearPorTitulo([{ codigo: 1, tipo: 'C', data: '2026-12-01', valor: 150 }],
			[mv(1, 100), mv(2, 50), mv(3, 50)], [v(1, 'R1'), v(2, 'R2'), v(3, 'R3')]);
		expect(pares.size).toBe(0);
	});
	test('título com lançamento ainda não conciliado (fora da lista) não entra', () => {
		const pares = parearPorTitulo([{ codigo: 1, tipo: 'C', data: '2026-12-01', valor: 110 }], [mv(1, 100)], [v(1, 'R1'), v(2, 'R1')]);
		expect(pares.size).toBe(0);
	});
	test('lançamento sem título não entra e cada grupo serve a uma linha só', () => {
		const linhas = [{ codigo: 1, tipo: 'C', data: '2026-12-01', valor: 110 }, { codigo: 2, tipo: 'C', data: '2026-12-01', valor: 110 }];
		const pares = parearPorTitulo(linhas, [mv(1, 100), mv(2, 10), mv(3, 110)], [v(1, 'R1'), v(2, 'R1')]);
		expect([...pares.entries()]).toEqual([[1, [1, 2]]]);
	});
	test('saída só com grupos de saída', () => {
		const pares = parearPorTitulo([{ codigo: 1, tipo: 'D', data: '2026-12-01', valor: 110 }], [mv(1, 100), mv(2, 10)], [v(1, 'P1'), v(2, 'P1')]);
		expect(pares.size).toBe(0);
	});
});
