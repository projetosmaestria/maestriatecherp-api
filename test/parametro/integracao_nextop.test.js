jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'demo' }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(), liberada: jest.fn() }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));

const db = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const nextopCampo = require('../../utils/nextop_campo');
const { _teste } = require('../../controllers/parametro/integracao_nextop');

const ATUAL = { ativo: 'N', servidor: '127.0.0.1', porta: 8090, integrar_pedido: 'N', caixa_pedido: 0 };

describe('Integração Nextop: validação da configuração', () => {
	test('liga com servidor e porta; sem integrar pedidos o caixa dos pedidos fica zerado', () => {
		const r = _teste.montarDados({ ativo: 'S', servidor: '192.168.0.20', porta: '8091', caixa_pedido: 5 }, ATUAL);
		expect(r.problemas).toEqual([]);
		expect(r.dados).toEqual({ ativo: 'S', servidor: '192.168.0.20', porta: 8091, integrar_pedido: 'N', caixa_pedido: 0 });
	});

	test('integrar a separação de pedidos exige o caixa (1 a 999)', () => {
		expect(_teste.montarDados({ integrar_pedido: 'S' }, ATUAL).problemas).toEqual([expect.stringContaining('caixa da Nextop dos pedidos')]);
		expect(_teste.montarDados({ integrar_pedido: 'S', caixa_pedido: 1000 }, ATUAL).problemas).toEqual([expect.stringContaining('1 a 999')]);
		expect(_teste.montarDados({ integrar_pedido: 'S', caixa_pedido: 38 }, ATUAL).dados.caixa_pedido).toBe(38);
	});

	test('servidor sem http:// nem porta e porta válida', () => {
		const r = _teste.montarDados({ servidor: 'http://10.0.0.1:8090', porta: 70000 }, ATUAL);
		expect(r.problemas).toEqual([expect.stringContaining('Servidor'), expect.stringContaining('Porta')]);
	});

	test('campos que não vêm mantêm o gravado', () => {
		const atual = { ...ATUAL, ativo: 'S', servidor: 'nextop-loja', porta: 9000 };
		expect(_teste.montarDados({}, atual).dados).toMatchObject({ ativo: 'S', servidor: 'nextop-loja', porta: 9000 });
	});

	test('log legível', () => {
		expect(_teste.paraLog({ ...ATUAL, ativo: 'S', integrar_pedido: 'S', caixa_pedido: 38 }))
			.toEqual({ ativo: 'Sim', servidor: '127.0.0.1', porta: '8090', integrar_pedido: 'Sim', caixa_pedido: '38' });
	});
});

describe('Espécie na Nextop (tipo de recebimento)', () => {
	test('só grava quando vem no corpo; vazio volta ao padrão 99; inválida é recusada', () => {
		expect(nextopCampo.doCorpo({})).toEqual({ veio: false, valor: null, problema: null });
		expect(nextopCampo.doCorpo({ especie_nextop: '' })).toEqual({ veio: true, valor: '99', problema: null });
		expect(nextopCampo.doCorpo({ especie_nextop: '03' })).toEqual({ veio: true, valor: '3', problema: null });
		expect(nextopCampo.doCorpo({ especie_nextop: '8' }).problema).toContain('escolha uma das espécies');
		expect(nextopCampo.texto('6')).toBe('6 - Ticket / vale');
	});

	test('coluna e filtro só com a Nextop ligada numa empresa liberada ao usuário', async () => {
		db.query.mockResolvedValue([{ e: 3 }]);
		filiais.permitidas.mockResolvedValue([1]);
		let p = await nextopCampo.permitido({});
		expect(p('especie_nextop', { nextop: true })).toBe(false);
		expect(p('nome', {})).toBe(true);
		filiais.permitidas.mockResolvedValue([1, 3]);
		p = await nextopCampo.permitido({});
		expect(p('especie_nextop', { nextop: true })).toBe(true);
	});

	test('base sem a tabela da Nextop: desligada', async () => {
		db.query.mockRejectedValue(Object.assign(new Error("Table 'x.integracao_nextop' doesn't exist"), { original: { code: 'ER_NO_SUCH_TABLE' } }));
		expect(await nextopCampo.empresasAtivas()).toEqual([]);
	});
});
