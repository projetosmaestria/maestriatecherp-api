/*
 * Cobrança registrada: perfil da Cresol (133) e adaptador da API (Governar TI), sem banco de dados.
 *  - nosso número: carteira 09 + 11 dígitos + DV módulo 11 (pesos 2 a 7; resto 1 = "P"), como os boletos da estefani
 *  - título normalizado → corpo do POST /titulos/ (juros por dia, multa percentual, número do endereço separado)
 *  - consulta → eventos (liquidação com crédito e tarifa, baixas por motivo)
 *  - adaptador contra o simulador (demo/cresol_simulado.js): token por usuário e senha, registro, consulta, vencimento,
 *    baixa, recusas, alteração de valor recusada e a lista de movimentos paginada
 */
const cresol = require('../../services/financeiro/cobranca_bancaria/bancos/cresol');
const bancos = require('../../services/financeiro/cobranca_bancaria/bancos');
const simulador = require('../../demo/cresol_simulado');

const p2 = (n) => String(n).padStart(2, '0');
const dia = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`; };

describe('Cresol: nosso número', () => {
	test.each([[738, '5'], [737, '7'], [736, '9'], [735, '0'], [734, '2'], [733, '4']])('DV de %i é %s (boletos reais)', (nn, dv) => {
		expect(cresol.dv(nn)).toBe(dv);
		expect(cresol.formatarNossoNumero(nn)).toBe(`0900000000${String(nn).padStart(3, '0')}-${dv}`);
	});

	test('resto 1 dá "P", como o desktop grava', () => {
		const comP = Array.from({ length: 200 }, (_, i) => i + 1).find((x) => cresol.dv(x) === 'P');
		expect(comP).toBeDefined();
		expect(cresol.formatarNossoNumero(comP)).toMatch(/^09\d{11}-P$/);
		expect(cresol.lerNossoNumero(cresol.formatarNossoNumero(comP))).toBe(comP);
	});

	test('lê o NUM_BLOQUETO do desktop e o nosso número que a API devolve', () => {
		expect(cresol.lerNossoNumero('0900000007807-3')).toBe(7807);
		expect(cresol.lerNossoNumero('00000007807')).toBe(7807);
		expect(cresol.lerNossoNumero('0063296-6')).toBeNull();
		expect(cresol.numeroDaApi('00000000738')).toBe(738);
		expect(cresol.numeroDaApi('0900000000738')).toBe(738);
		expect(cresol.numeroDaApi('09000000007385')).toBe(738);
		expect(cresol.numeroDaApi('000000007385')).toBe(738);
	});

	test('perfil registrado no índice de bancos, sem Pix, sem webhook e sem alterar valor', () => {
		const p = bancos.perfil('133-0');
		expect(p.nome).toBe('Cresol');
		expect(p.capacidades).toMatchObject({ api: true, pix: false, webhook: false, alterarValor: false, credenciais: 'usuario_senha', nossoNumeroBanco: false });
		expect(bancos.disponiveis().map((b) => b.codigo)).toContain('133');
	});
});

const boleto = (extra = {}) => ({
	seuNumero: 'NF 1234/1', valor: 1500.5, vencimento: dia(10), emissao: dia(0), nossoNumero: 7808,
	juros: { valorDia: 0.5, data: dia(11) }, multa: { percentual: 2, data: dia(11) }, desconto: null, protesto: null,
	pagador: { documento: '12345678000195', nome: 'Comércio Exemplo Ltda', endereco: 'Rua das Flores, 120', logradouro: 'Rua das Flores', numero: '120', bairro: 'Centro', cidade: 'Maringá', cep: '87010000', uf: 'PR' },
	...extra,
});

describe('Cresol: corpo do registro', () => {
	test('título normalizado → campos da API (como o ACBr do desktop)', () => {
		const c = cresol.montarInclusao(boleto());
		expect(c).toMatchObject({
			idEmissao: 2, idEspecie: 2, tipoPagador: '1', docPagador: '12345678000195', pagadorNome: 'Comercio Exemplo Ltda',
			pagadorEndereco: 'Rua das Flores', pagadorEnderecoNumero: '120', pagadorCep: 87010000, pagadorCidade: 'Maringa', pagadorUf: 'PR',
			numeroDocumento: 'NF 1234/1', valorNominal: 1500.5, nossoNumero: '00000007808',
			cdTipoJuros: 'VALOR_FIXO', valorJuros: 0.5, cdTipoMulta: 'VALOR_PERCENTUAL', valorMulta: 2,
		});
		expect(c).not.toHaveProperty('valorDesconto');
	});

	test('CPF, sem juros/multa, desconto e protesto', () => {
		const c = cresol.montarInclusao(boleto({ juros: null, multa: null, desconto: { valor: 10, data: dia(10) }, protesto: { dias: 5 }, pagador: { ...boleto().pagador, documento: '12345678909', numero: '' } }));
		expect(c).toMatchObject({ tipoPagador: '0', cdTipoJuros: 'ISENTO', valorJuros: 0, cdTipoMulta: 'ISENTO', valorMulta: 0, valorDesconto: 10, nrProtestoDias: 5, pagadorEnderecoNumero: 'S/N' });
	});
});

describe('Cresol: consulta → eventos', () => {
	test('liquidado: data, crédito, valor pago, juros pela diferença e tarifa', () => {
		const ev = cresol.traduzirMovimento({
			id: '44515804', nossoNumero: '00000000738', status: 'LIQUIDADO', valorNominal: 100, numeroDocumento: '55',
			ocorrencias: [{ tipo: 'C', dtOcorrencia: '2026-12-01', dtCredito: '2026-12-02', valor: 101.5 }, { tipo: 'D', valor: 1.9 }],
		});
		expect(ev).toMatchObject({ tipo: 'LIQUIDACAO', nossoNumero: 738, dataOcorrencia: '2026-12-01', dataCredito: '2026-12-02', valorPago: 101.5, juros: 1.5, desconto: 0, tarifa: 1.9 });
		expect(ev.chave).toBe('LIQ:44515804:101.50');
	});

	test('pago a menor vira desconto; baixas trazem o motivo; em aberto não interessa', () => {
		const pago = cresol.traduzirMovimento({ id: '1', nossoNumero: '00000000010', status: 'LIQUIDADO', valorNominal: 100, ocorrencias: [{ tipo: 'C', dtOcorrencia: '2026-12-01', valor: 95 }] });
		expect(pago).toMatchObject({ desconto: 5, juros: 0, dataCredito: '2026-12-01' });
		expect(cresol.traduzirMovimento({ id: '2', nossoNumero: '00000000011', status: 'BAIXADO_DECURSO_DE_PRAZO', dtProcessamento: '2026-12-01' })).toMatchObject({ tipo: 'BAIXA', canal: 'Decurso de prazo', chave: 'BX:2:BAIXADO_DECURSO_DE_PRAZO' });
		expect(cresol.traduzirMovimento({ id: '3', nossoNumero: '00000000012', status: 'BAIXADO_MANUALMENTE' }).canal).toMatch(/benefici/);
		expect(cresol.traduzirMovimento({ id: '4', nossoNumero: '00000000013', status: 'EM_ABERTO' })).toBeNull();
	});

	test('erro da API em lista ou objeto; 5xx é transitório', () => {
		const e = cresol.erroDaResposta({ status: 400, json: [{ code: 'X1', message: 'CEP inválido' }] });
		expect(e).toMatchObject({ status: 422, transitorio: false });
		expect(e.message).toBe('Cresol: CEP inválido (X1)');
		expect(cresol.erroDaResposta({ status: 503, json: { message: 'fora' } })).toMatchObject({ status: 502, transitorio: true });
	});
});

describe('Cresol: adaptador contra o simulador', () => {
	let sim; let porta; let api;
	const ambiente = { ...process.env };
	const simular = (rota, corpo) => fetch(`http://127.0.0.1:${porta}/_simular/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) }).then((r) => r.json());
	beforeAll(async () => {
		sim = simulador.criar();
		porta = await sim.ouvir(0);
		process.env.COBRANCA_CRESOL_URL = `http://127.0.0.1:${porta}`;
		process.env.COBRANCA_CRESOL_TOKEN_URL = `http://127.0.0.1:${porta}/token`;
		process.env.COBRANCA_CRESOL_APP_SECRET = simulador.APP_SECRET;
		api = cresol.criarCliente({ chave: 'teste:9', tipo: 36, ambiente: 'P', usuario: simulador.USUARIO, senha: simulador.SENHA });
	});
	afterAll(async () => { process.env = ambiente; await sim.fechar(); });

	test('senha errada: autenticação recusada com mensagem clara', async () => {
		const outro = cresol.criarCliente({ chave: 'teste:10', tipo: 36, ambiente: 'P', usuario: simulador.USUARIO, senha: 'errada' });
		await expect(outro.registrar(boleto())).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/recusou a autenticação.*usuário e a senha/) });
	});

	test('sem a identificação do aplicativo no servidor: 503', async () => {
		delete process.env.COBRANCA_CRESOL_APP_SECRET;
		const outro = cresol.criarCliente({ chave: 'teste:11', tipo: 36, ambiente: 'P', usuario: 'a', senha: 'b' });
		await expect(outro.testar()).rejects.toMatchObject({ status: 503 });
		process.env.COBRANCA_CRESOL_APP_SECRET = simulador.APP_SECRET;
	});

	test('registra, consulta pelo id e pelo vencimento, prorroga e baixa', async () => {
		const r = await api.registrar(boleto());
		expect(r.idBanco).toMatch(/^\d+$/);
		expect(r.nossoNumero).toBe(7808);
		expect(r.linhaDigitavel).toHaveLength(47);
		const porId = await api.consultar(7808, { idBanco: r.idBanco });
		expect(porId).toMatchObject({ id: r.idBanco, nossoNumero: 7808, situacao: 'EM_ABERTO' });
		const porVenc = await api.consultar(7808, { vencimento: dia(10) });
		expect(porVenc && porVenc.id).toBe(r.idBanco);
		expect(await api.consultar(9999, { vencimento: dia(10) })).toBeNull();
		await api.alterar(7808, { vencimento: dia(20) }, { idBanco: r.idBanco });
		const depois = await api.consultar(7808, { idBanco: r.idBanco });
		expect(depois.vencimento).toBe(dia(20));
		expect(depois.linhaDigitavel).not.toBe(r.linhaDigitavel);
		await expect(api.alterar(7808, { valor: 10 }, { idBanco: r.idBanco })).rejects.toMatchObject({ status: 422, transitorio: false });
		await api.baixar(7808, { idBanco: r.idBanco });
		expect((await api.consultar(7808, { idBanco: r.idBanco })).situacao).toBe('BAIXADO_MANUALMENTE');
	});

	test('recusa do banco (nosso número repetido) e indisponível transitório', async () => {
		await expect(api.registrar(boleto({ nossoNumero: 7808 }))).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/já cadastrado/) });
		await simular('falhar', { vezes: 1, status: 503 });
		await expect(api.registrar(boleto({ nossoNumero: 7809 }))).rejects.toMatchObject({ transitorio: true });
	});

	test('movimentos: liquidados e baixados do período, em várias páginas', async () => {
		await api.registrar(boleto({ nossoNumero: 8000, valor: 10 }));
		await simular('pagar', { nossoNumero: 8000, valor: 10.2, data: dia(0), tarifa: 1.5 });
		// Títulos que o simulador cria pagos (ex.: registrados pelo desktop): enchem mais de uma página
		for (let i = 1; i < 103; i++) await simular('pagar', { nossoNumero: 8000 + i, valor: 10.2, vencimento: dia(5), data: dia(0) });
		await api.registrar(boleto({ nossoNumero: 8104, valor: 10 }));
		await simular('vencer', { nossoNumero: 8104 });
		const regs = await api.listarMovimentos(dia(-1), dia(0));
		const evs = regs.map(cresol.traduzirMovimento).filter(Boolean);
		expect(evs.filter((e) => e.tipo === 'LIQUIDACAO')).toHaveLength(103);
		expect(evs.find((e) => e.nossoNumero === 8000)).toMatchObject({ valorPago: 10.2, juros: 0.2, tarifa: 1.5 });
		expect(evs.filter((e) => e.tipo === 'BAIXA').map((e) => e.nossoNumero)).toEqual(expect.arrayContaining([7808, 8104]));
		expect(await api.listarMovimentos(dia(-10), dia(-5))).toHaveLength(0);
	});

	test('teste de conexão', async () => {
		const etapas = await api.testar();
		expect(etapas.every((x) => x.ok)).toBe(true);
	});
});
