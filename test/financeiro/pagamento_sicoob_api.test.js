const simulador = require('../../demo/sicoob_pagamentos_simulado');

/*
 * Pagamentos a fornecedores pela API do Sicoob: montagem, leitura das respostas e, principalmente, a separação entre
 * "não enviado", "recusado" e "sem resposta" (que evita o pagamento em dobro). Contra o simulador, sem banco de dados.
 */

const sim = simulador.criar();
let sicoob;
let base;
const post = (caminho, corpo = {}) => fetch(`${base}${caminho}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });

beforeAll(async () => {
	base = `http://127.0.0.1:${await sim.ouvir(0)}`;
	process.env.PAGAMENTO_SICOOB_URL = base;
	process.env.PAGAMENTO_SICOOB_TOKEN_URL = `${base}/token`;
	sicoob = require('../../services/financeiro/remessa_pagamento/sicoob_api');
});
afterAll(() => sim.fechar());
beforeEach(() => post('/_simular/limpar'));

const empresa = { documento: '11222333000181', nome: 'Comércio Exemplo & Cia 2 Ltda', agencia: '3021', conta: '12345', contaDv: '6' };
const hoje = () => new Date().toLocaleDateString('sv-SE');
const amanha = () => new Date(Date.now() + 86400000).toLocaleDateString('sv-SE');
const cliente = (extra = {}) => sicoob.criarCliente({ chave: 'teste:1', ambiente: 'PRODUCAO', clientId: simulador.CLIENT_ID, ...extra });
const pix = (extra = {}) => ({ forma: 'PIX', valor: 1234.5, data: hoje(), mensagem: 'Doc 10/1', favorecido: { nome: 'João D\'Ávila 3º', documento: '11144477735', pixChave: 'joao@exemplo.com.br' }, ...extra });
const ted = (extra = {}) => ({ forma: 'TED', valor: 80, data: amanha(), mensagem: 'Doc 11', favorecido: { nome: 'Fornecedor Exemplo', documento: '11222333000181', banco: '341', ispb: '60701190', agencia: '113', conta: '97454', contaDv: '7', tipoConta: 'CC' }, ...extra });
const barras = '00190000000000150000000002819136009662813131'.slice(0, 44);
const boleto = (extra = {}) => ({ forma: 'BOLETO', valor: 150, data: amanha(), mensagem: 'Doc 12', boleto: { codigoBarras: barras }, ...extra });

describe('montagem', () => {
	test('PIX por chave: valor com vírgula, nome só com letras, conta com o dígito', () => {
		const [i] = sicoob.corpoPix(empresa, [{ chave: 'x', pagamento: pix() }]).lote;
		expect(i).toMatchObject({ valor: '1234,50', meioIniciacao: 'CHAVE', dataAgendamento: hoje(), destino: { chavePix: 'joao@exemplo.com.br', cpfCnpj: '11144477735', nome: "Joao D'Avila" } });
		expect(i.origem).toEqual({ cpfCnpj: '11222333000181', nome: 'Comercio Exemplo E Cia Ltda', ispb: '02038232', conta: '123456', agencia: '3021', tipo: 'CORRENTE' });
	});
	test('PIX por dados bancários quando não há chave', () => {
		const [i] = sicoob.corpoPix(empresa, [{ chave: 'x', pagamento: { ...ted(), forma: 'PIX', favorecido: { ...ted().favorecido, tipoConta: 'PG' } } }]).lote;
		expect(i).toMatchObject({ meioIniciacao: 'MANUAL', destino: { ispb: '60701190', conta: '974547', agencia: '0113', tipo: 'CONTAPAGAMENTO' } });
	});
	test('forma pela conta do fornecedor', () => {
		expect(sicoob.formaDaConta('756', 'CC')).toBe('CREDITO');
		expect(sicoob.formaDaConta('756', 'PP')).toBe('PIX');
		expect(sicoob.formaDaConta('260', 'PG')).toBe('PIX');
		expect(sicoob.formaDaConta('341', 'CC')).toBe('TED');
	});
	test('só PIX e transferência esperam o dia', () => {
		expect(['PIX', 'CREDITO', 'BOLETO', 'TED'].map(sicoob.soNoDia)).toEqual([true, true, false, false]);
	});
	test('boleto: valor diferente do título só vai se o boleto aceita outro valor; bloqueado nunca', () => {
		const b = { identificadorConsulta: 'a', valorBoleto: 150, valorPagamento: 153 };
		expect(sicoob.corpoBoleto(empresa, boleto(), b).recusa).toMatch('R$ 153,00');
		expect(sicoob.corpoBoleto(empresa, boleto(), { ...b, permiteAlterarValor: true }).corpo).toMatchObject({ amount: 150, aceitaValorDivergente: true });
		expect(sicoob.corpoBoleto(empresa, boleto(), { ...b, valorPagamento: 150 }).corpo).toMatchObject({ aceitaValorDivergente: false, debtorAccount: { issuer: '3021', number: '123456', personType: 1 } });
		expect(sicoob.corpoBoleto(empresa, boleto(), { ...b, valorPagamento: 150, bloquearPagamento: true, mensagemBloqueioPagamento: 'Boleto já pago' })).toEqual({ recusa: 'Boleto já pago' });
	});
	test('pendências: TED sem ISPB, conta de consumo', () => {
		expect(sicoob.problemas(ted())).toEqual([]);
		expect(sicoob.problemas(ted({ favorecido: { ...ted().favorecido, ispb: '' } }))[0].mensagem).toMatch('ISPB');
		expect(sicoob.problemas(boleto({ boleto: { codigoBarras: `8${barras.slice(1)}` } }))[0].mensagem).toMatch('tributo');
	});
});

describe('leitura da situação', () => {
	test.each([
		['EFETIVADA', 'PG'], ['Liquidada', 'PG'], ['AGENDADA', 'AG'], ['NAO_EFETIVADA', 'ER'], ['REJEITADA', 'ER'], ['DEVOLVIDA', 'ER'], ['CANCELADA', 'CA'],
		['EM PROCESSAMENTO', 'EN'], ['SITUACAO NOVA', 'EN'], ['EFETIVADA PARCIALMENTE', 'EN'],
	])('TED "%s" → %s (só palavra inequívoca dá baixa)', (situacao, esperado) => {
		expect(sicoob.lerTed({ situacao }).situacao).toBe(esperado);
	});
	test('boleto "Não efetivado" não é pago', () => {
		expect(sicoob.lerComprovante({ situacaoPagamento: 'Não efetivado' }).situacao).toBe('EN');
		expect(sicoob.lerComprovante({ situacaoPagamento: 'REJEITADO', descricaoDetalheSituacao: 'Saldo' })).toMatchObject({ situacao: 'ER', mensagem: 'Saldo' });
	});
	test('PIX só é pago com FINALIZADO', () => {
		const a = sicoob.lerItemPix({ status: 'PROCESSADO_SUCESSO', endToEndId: 'E1', idItem: 'x' });
		expect(sicoob.lerPix({ estado: 'EM_PROCESSAMENTO' }, a).situacao).toBe('EN');
		expect(sicoob.lerPix({ estado: 'REJEITADO', detalheRejeicao: 'Conta encerrada' }, a)).toMatchObject({ situacao: 'ER', mensagem: 'Conta encerrada' });
		expect(sicoob.lerPix({ estado: 'FINALIZADO', valor: '1.99', dataHoraAtualizacao: '2026-12-30T10:00:00-03:00' }, a)).toMatchObject({ situacao: 'PG', valorReal: 1.99, dataReal: '2026-12-30' });
	});
});

describe('erros: o que pode e o que não pode ser reenviado', () => {
	const tipo = (status, json = {}) => sicoob.erroDaResposta({ status, json }).tipo;
	test('pela resposta HTTP', () => {
		expect([401, 403, 429].map((s) => tipo(s))).toEqual(['NAO_ENVIADO', 'NAO_ENVIADO', 'NAO_ENVIADO']);
		expect([400, 404, 422].map((s) => tipo(s))).toEqual(['RECUSADO', 'RECUSADO', 'RECUSADO']);
		expect([408, 409, 500, 503].map((s) => tipo(s))).toEqual(['SEM_RESPOSTA', 'SEM_RESPOSTA', 'SEM_RESPOSTA', 'SEM_RESPOSTA']);
	});
	test('chave ou número repetido: o banco já recebeu', () => {
		expect(tipo(400, { mensagens: [{ codigo: 'TED-45', mensagem: 'x' }] })).toBe('SEM_RESPOSTA');
		expect(tipo(400, { mensagens: [{ codigo: 'TED-71', mensagem: 'x' }] })).toBe('SEM_RESPOSTA');
	});
	test('pela rede: só a falha de conexão é "não enviado"', () => {
		expect(sicoob.erroDaRede({ message: 'x', status: 502, codigoRede: 'ECONNREFUSED' }).tipo).toBe('NAO_ENVIADO');
		expect(sicoob.erroDaRede({ message: 'x', status: 502, codigoRede: 'ETIMEDOUT' }).tipo).toBe('SEM_RESPOSTA');
		expect(sicoob.erroDaRede({ message: 'x', status: 502, codigoRede: 'ECONNRESET' }).tipo).toBe('SEM_RESPOSTA');
		expect(sicoob.erroDaRede({ message: 'x', status: 502 }).tipo).toBe('SEM_RESPOSTA');
	});
});

describe('contra o simulador', () => {
	test('autentica nas quatro APIs; client_id errado não chega a enviar', async () => {
		expect((await cliente().testar()).every((x) => x.ok)).toBe(true);
		const ruim = cliente({ clientId: 'outro' });
		expect((await ruim.testar()).some((x) => x.ok)).toBe(false);
		await expect(ruim.transferir(empresa, ted(), 'k')).rejects.toMatchObject({ tipo: 'NAO_ENVIADO' });
	});
	test('PIX: assinatura, pagamento e confirmação', async () => {
		const c = cliente(); const lote = sicoob.uuid(); const chave = sicoob.uuid();
		expect((await c.enviarPix(lote, empresa, [{ chave, pagamento: pix() }])).get(chave).situacao).toBe('EN');
		expect((await c.consultarPix(lote)).get(chave)).toMatchObject({ situacao: 'EN', assinatura: true });
		await post('/_simular/assinar');
		expect((await c.consultarPix(lote)).get(chave)).toMatchObject({ situacao: 'PG', valorReal: 1234.5, dataReal: hoje() });
	});
	test('PIX recusado na validação do banco', async () => {
		await expect(cliente().enviarPix(sicoob.uuid(), empresa, [{ chave: 'sem-uuid', pagamento: pix() }])).rejects.toMatchObject({ tipo: 'RECUSADO' });
	});
	test('conexão perdida depois de o banco gravar: sem resposta, e a consulta pela chave acha o pagamento', async () => {
		const c = cliente(); const chave = sicoob.chaveBoleto(empresa); const p = boleto();
		const { corpo } = sicoob.corpoBoleto(empresa, p, await c.consultarBoleto(barras, empresa, p.data));
		await post('/_simular/falhar', { vezes: 1, perder: true });
		await expect(c.pagarBoleto(barras, corpo, chave)).rejects.toMatchObject({ tipo: 'SEM_RESPOSTA' });
		expect(sim.estado().pagamentos).toHaveLength(1);
		await post('/_simular/assinar');
		const r = await c.consultarPagamentoBoleto({ chave, idBanco: '' }, empresa);
		expect(r.situacao).toBe('AG');
		await c.cancelarBoleto(r.idBanco, empresa);
		expect((await c.consultarPagamentoBoleto({ chave, idBanco: r.idBanco }, empresa)).situacao).toBe('CA');
	});
	test('TED: agenda, cancela e repete o número', async () => {
		const c = cliente(); const dados = { idExterno: 77, finalidade: '00005', chave: sicoob.uuid() };
		expect(await c.enviarTed(empresa, ted(), dados)).toMatchObject({ situacao: 'EN', assinatura: true });
		await expect(c.enviarTed(empresa, ted(), dados)).rejects.toMatchObject({ tipo: 'SEM_RESPOSTA' });
		await post('/_simular/assinar');
		expect(await c.consultarTed(77)).toMatchObject({ situacao: 'AG', valorInformado: 80 });
		await c.cancelarTed(77);
		expect((await c.consultarTed(77)).situacao).toBe('CA');
	});
	test('transferência entre contas Sicoob: 201 é a confirmação', async () => {
		expect(await cliente().transferir(empresa, ted({ data: hoje() }), sicoob.uuid())).toMatchObject({ situacao: 'PG', valorReal: 80, dataReal: hoje() });
	});
	test('banco de verdade bloqueado sem PAGAMENTO_BANCARIO_LIBERADO, mesmo com a cobrança liberada', async () => {
		const { liberado } = require('../../services/financeiro/cobranca_bancaria/http');
		const antes = { ...process.env };
		process.env.COBRANCA_BANCARIA_LIBERADO = 'S'; delete process.env.PAGAMENTO_BANCARIO_LIBERADO;
		expect(liberado('https://api.sicoob.com.br/x')).toBe(true);
		expect(liberado('https://api.sicoob.com.br/x', 'PAGAMENTO_BANCARIO_LIBERADO')).toBe(false);
		if (antes.COBRANCA_BANCARIA_LIBERADO === undefined) delete process.env.COBRANCA_BANCARIA_LIBERADO; else process.env.COBRANCA_BANCARIA_LIBERADO = antes.COBRANCA_BANCARIA_LIBERADO;
	});
});
