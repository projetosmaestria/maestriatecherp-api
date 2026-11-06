/*
 * POST /celula_trabalho/impressora/imprimir com a célula do usuário em tipo API: a etiqueta vai para a fila do serviço
 * (em vez de ser enviada na hora para a impressora de rede). Banco simulado.
 */
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `x_${s}`, multiEmpresa: () => true, porEmpresa: (c) => { const o = c(); return () => o; } }));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));
jest.mock('../../services/ppcp/fila_etiquetas', () => {
	const real = jest.requireActual('../../services/ppcp/fila_etiquetas');
	return { ...real, existeTabela: jest.fn(async () => true), enfileirar: jest.fn(async () => 55) };
});
jest.mock('../../services/ppcp/etiqueta_termica', () => {
	const real = jest.requireActual('../../services/ppcp/etiqueta_termica');
	return { ...real, enviar: jest.fn(async () => ({ host: '10.0.0.5', porta: 9100 })) };
});

const db = require('../../databases/sq_producao');
const fila = require('../../services/ppcp/fila_etiquetas');
const etiqueta = require('../../services/ppcp/etiqueta_termica');
const controller = require('../../controllers/ppcp/celula_impressora');

const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (b) => { r.corpo = b; return r; };
	return r;
};
const pedido = (extra = {}) => ({ userId: 9, body: { cod_barras: 'ABC123', produto: 'Parafuso', producao: 'Prod.: 1', cliente: 'Cli', operacao: '1 - Corte', copias: 3, linguagem: 'ZPL', ...extra } });
const celula = (tipo, endereco) => db.query.mockResolvedValue([{ celula: 4, celula_nome: 'Expedição', impressora_tipo: tipo, impressora_endereco: endereco }]);

describe('imprimir com a célula em tipo API', () => {
	test('enfileira no serviço e não abre conexão com a impressora', async () => {
		celula('API', 'expedicao-1');
		const res = resposta();
		await controller.imprimir(pedido(), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ success: true, enfileirada: true, fila_id: 55, impressora: 'serviço expedicao-1' });
		expect(res.corpo.message).toMatch(/fila do serviço "expedicao-1"/);
		expect(etiqueta.enviar).not.toHaveBeenCalled();
		const dados = fila.enfileirar.mock.calls[0][0];
		expect(dados).toMatchObject({ servico: 'expedicao-1', celulaId: 4, usuarioId: 9, linguagem: 'ZPL', copias: 3 });
		expect(dados.comandos.toString()).toContain('^XA');
		expect(dados.comandos.toString()).toContain('ABC123');
		expect(dados.comandos.toString()).toContain('^PQ3');
	});

	test('célula em tipo IP continua enviando na hora', async () => {
		celula('IP', '10.0.0.5');
		const res = resposta();
		await controller.imprimir(pedido(), res);
		expect(res.statusCode).toBe(200);
		expect(etiqueta.enviar).toHaveBeenCalledWith('10.0.0.5', expect.any(Buffer));
		expect(fila.enfileirar).not.toHaveBeenCalled();
	});

	test('nome de serviço inválido é recusado e nada entra na fila', async () => {
		celula('API', 'nome com espaço');
		const res = resposta();
		await controller.imprimir(pedido(), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/nome do serviço de impressão/i);
		expect(fila.enfileirar).not.toHaveBeenCalled();
	});

	test('sem a tabela da fila, orienta rodar o script', async () => {
		celula('API', 'exp');
		fila.existeTabela.mockResolvedValueOnce(false);
		const res = resposta();
		await controller.imprimir(pedido(), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/script_fila_etiquetas/);
	});

	test('tipo LOCAL continua recusado', async () => {
		celula('LOCAL', 'Zebra');
		const res = resposta();
		await controller.imprimir(pedido(), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/LOCAL/);
	});
});

describe('linguagem padrão da célula', () => {
	beforeEach(() => jest.clearAllMocks());
	const celulaComLinguagem = (linguagem) => db.query.mockResolvedValue([{ celula: 4, celula_nome: 'UV', impressora_tipo: 'API', impressora_endereco: 'UV', impressora_linguagem: linguagem }]);

	test('a linguagem da célula vale sobre a enviada pela tela', async () => {
		celulaComLinguagem('PPLA');
		const res = resposta();
		await controller.imprimir(pedido({ linguagem: 'ZPL' }), res);
		expect(res.statusCode).toBe(200);
		const dados = fila.enfileirar.mock.calls[0][0];
		expect(dados.linguagem).toBe('PPLA');
		const texto = dados.comandos.toString('ascii');
		expect(texto.startsWith('\x02m\r\x02L\r')).toBe(true);
		expect(texto).toContain('ABC123');
		expect(texto).toContain('Q0003\rE\r');
	});

	test('célula sem linguagem usa a da tela', async () => {
		celulaComLinguagem('');
		const res = resposta();
		await controller.imprimir(pedido({ linguagem: 'ESCPOS' }), res);
		expect(fila.enfileirar.mock.calls[0][0].linguagem).toBe('ESCPOS');
	});

	test('o PPLA tira acentos e não passa de 48 caracteres por linha', () => {
		const b = etiqueta.montar('PPLA', { produto: 'LÂMINA ' + 'X'.repeat(80), producao: '', cliente: '', operacao: '', cod_barras: '123' }, 1).toString('ascii');
		expect(b).toContain('LAMINA');
		expect(b).not.toMatch(/[^\x00-\x7F]/);
		expect(b.split('\r').find((l) => l.includes('LAMINA')).length).toBeLessThanOrEqual(15 + 48);
	});
});
