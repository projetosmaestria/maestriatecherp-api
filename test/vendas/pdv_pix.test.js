const brcode = require('../../services/vendas/pdv/pix/brcode');
const bancos = require('../../services/vendas/pdv/pix/bancos');
const simulador = require('../../demo/pix_simulado');

// SAX PDV, etapa 5: PIX com QR Code (BR Code estático e cobrança dinâmica nos quatro bancos, contra o simulador)
describe('MaestriaTech PDV: BR Code do PIX', () => {
	test('CRC16 CCITT-FALSE', () => {
		expect(brcode.crc16('123456789')).toBe('29B1');
		// Exemplo do Manual de Padrões para Iniciação do Pix (BACEN)
		const exemplo = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304';
		expect(brcode.crc16(exemplo)).toBe('1D3D');
	});

	test('QR estático com chave, valor, txid, nome e cidade sem acento', () => {
		const q = brcode.estatico({ chave: '(44) 99999-1234', valor: 41.2, txid: 'PDV-abc_123', nome: 'Comércio São João Materiais de Construção', cidade: 'Maringá' });
		const c = brcode.ler(q);
		expect(c['00']).toBe('01');
		expect(c['26']).toBe('0014br.gov.bcb.pix0114+5544999991234');
		expect(c['54']).toBe('41.20');
		expect(c['53']).toBe('986');
		expect(c['59']).toBe('COMERCIO SAO JOAO MATERIA');
		expect(c['60']).toBe('MARINGA');
		expect(c['62']).toBe('0509PDVabc123');
		expect(q.slice(-4)).toBe(brcode.crc16(q.slice(0, -4)));
	});

	test('QR dinâmico pelo location', () => {
		const q = brcode.dinamico({ location: 'https://pix.banco.com.br/qr/v2/abc', nome: 'Loja', cidade: 'Curitiba' });
		const c = brcode.ler(q);
		expect(c['01']).toBe('12');
		expect(c['26']).toBe('0014br.gov.bcb.pix2526pix.banco.com.br/qr/v2/abc');
		expect(c['54']).toBeUndefined();
	});

	test('chaves PIX', () => {
		expect(brcode.normalizarChave('529.982.247-25')).toEqual({ chave: '52998224725', tipo: 'cpf' });
		expect(brcode.normalizarChave('11.222.333/0001-81')).toEqual({ chave: '11222333000181', tipo: 'cnpj' });
		expect(brcode.normalizarChave('Caixa@Loja.com.br')).toEqual({ chave: 'caixa@loja.com.br', tipo: 'email' });
		expect(brcode.normalizarChave('+55 44 99999-1234')).toEqual({ chave: '+5544999991234', tipo: 'celular' });
		expect(brcode.normalizarChave('123E4567-E12B-12D1-A456-426655440000')).toEqual({ chave: '123e4567-e12b-12d1-a456-426655440000', tipo: 'aleatoria' });
		expect(brcode.normalizarChave('111.111.111-11')).toBeNull();
		expect(brcode.normalizarChave('abc')).toBeNull();
		expect(brcode.normalizarChave('')).toBeNull();
	});

	test('txid só com letras e números', () => {
		const t = brcode.novoTxid(32);
		expect(t).toMatch(/^PDV[A-Za-z0-9]{29}$/);
		expect(brcode.novoTxid(25)).toHaveLength(25);
	});
});

describe('MaestriaTech PDV: cobrança PIX nos bancos (simulador)', () => {
	let sim;
	beforeAll(async () => {
		sim = simulador.criar();
		const porta = await sim.ouvir(0);
		process.env.PDV_PIX_SIMULADOR_URL = `http://127.0.0.1:${porta}`;
	});
	afterAll(async () => {
		delete process.env.PDV_PIX_SIMULADOR_URL;
		await sim.fechar();
	});

	test.each(['SICREDI', 'SICOOB', 'INTER', 'ITAU'])('%s: cria, consulta, paga e cancela', async (provedor) => {
		const api = bancos.criarCliente({ provedor, ambiente: 'P', clientId: `id-${provedor}`, clientSecret: 'segredo', contaCorrente: '123-4', chaveCache: 'teste' });
		const txid = brcode.novoTxid(32);
		const cob = await api.criar(txid, { valor: 12.5, expiracao: 600, chave: '+5544999991234', solicitacao: 'Compra' });
		expect(cob.txid).toBe(txid);
		expect(cob.status).toBe('ATIVA');
		expect(cob.copiaCola).toMatch(/^000201/);
		const put = sim.chamadas.find((c) => c.metodo === 'PUT' && c.caminho.includes(txid));
		expect(put.corpo).toMatchObject({ calendario: { expiracao: 600 }, valor: { original: '12.50' }, chave: '+5544999991234' });
		if (provedor === 'SICOOB') expect(put.cabecalhos.client_id).toBe('id-SICOOB');
		if (provedor === 'INTER') expect(put.cabecalhos['x-conta-corrente']).toBe('1234');
		if (provedor === 'ITAU') expect(put.cabecalhos['x-correlationid']).toBeTruthy();
		expect(await api.consultar(txid)).toMatchObject({ status: 'ATIVA', pago: false });
		sim.pagar(txid);
		const pago = await api.consultar(txid);
		expect(pago).toMatchObject({ status: 'CONCLUIDA', pago: true, valorPago: 12.5 });
		expect(pago.e2eid).toMatch(/^E/);
		// Cancelar depois de pago devolve pago (o PDV recusa o cancelamento)
		expect((await api.cancelar(txid)).pago).toBe(true);
		const outro = brcode.novoTxid(32);
		await api.criar(outro, { valor: 1, expiracao: 600, chave: 'a@b.com' });
		expect(await api.cancelar(outro)).toMatchObject({ status: 'REMOVIDA_PELO_USUARIO_RECEBEDOR', pago: false });
	});

	test('Sicredi pede o token com Basic e os escopos na URL', async () => {
		bancos._tokens.clear();
		const api = bancos.criarCliente({ provedor: 'SICREDI', ambiente: 'P', clientId: 'cli', clientSecret: 'seg', chaveCache: 'basic' });
		await api.criar(brcode.novoTxid(32), { valor: 2, expiracao: 600, chave: 'a@b.com' });
		const tk = sim.chamadas.filter((c) => c.caminho === '/sicredi/token').pop();
		expect(tk.cabecalhos.authorization).toBe(`Basic ${Buffer.from('cli:seg').toString('base64')}`);
	});

	test('erro do banco vira ErroPix com a mensagem', async () => {
		const api = bancos.criarCliente({ provedor: 'SICOOB', ambiente: 'P', clientId: 'x', chaveCache: 'erro' });
		await fetch(`${process.env.PDV_PIX_SIMULADOR_URL}/_simular/falhar`, { method: 'POST', body: JSON.stringify({ vezes: 1, status: 503 }) });
		await expect(api.criar(brcode.novoTxid(32), { valor: 1, expiracao: 600, chave: 'a@b.com' })).rejects.toMatchObject({ status: 502, transitorio: true });
		await expect(api.criar('curto', { valor: 1, expiracao: 600, chave: 'a@b.com' })).rejects.toMatchObject({ status: 422 });
	});

	test('interpretar sem pix[]', () => {
		expect(bancos.interpretar({ status: 'REMOVIDA_PELO_PSP' })).toMatchObject({ status: 'REMOVIDA_PELO_PSP', pago: false });
		expect(bancos.interpretar({ status: 'CONCLUIDA' })).toMatchObject({ status: 'CONCLUIDA', pago: true });
	});
});
