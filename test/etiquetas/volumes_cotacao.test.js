/*
 * Etiquetas de pedido por volume com o peso e as medidas dos volumes da cotação de frete (item_cotacao_frete_pedido,
 * gravados pelo SAX Separação ou pelo desktop): catálogo só na origem PEDIDO, formatação (cm e metro, cubagem em m³),
 * leitura junto dos pedidos só quando o layout usa as variáveis, e expansão volume n = ITEM n. Sem banco.
 * Rodar: npx jest test/etiquetas/volumes_cotacao
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: async () => '' }));

const principal = require('../../databases/sq_principal');
const variaveis = require('../../services/etiquetas/variaveis');
const dados = require('../../services/etiquetas/dados');
const { expandir } = require('../../services/etiquetas/expansao');

const NOVAS = ['volume.peso', 'volume.largura', 'volume.altura', 'volume.comprimento', 'volume.medidas', 'volume.cubagem'];

describe('catálogo', () => {
	test('peso e medidas do volume só nas etiquetas de pedido, no grupo Volume', () => {
		for (const c of NOVAS) {
			expect(variaveis.variavel('PEDIDO', c)).toMatchObject({ nivel: 'volume', grupo: 'Volume' });
			expect(variaveis.variavel('FATURAMENTO', c)).toBeUndefined();
			expect(variaveis.variavel('CAIXA', c)).toBeUndefined();
		}
		expect(variaveis.variavel('PEDIDO', 'volume.texto')).toBeTruthy();
	});
});

describe('formatação', () => {
	test('centímetros: medidas, peso e cubagem em m³', () => {
		expect(dados.valoresVolumeCotacao({ PESO: 12.5, LARGURA: 40, ALTURA: 30, COMPRIMENTO: 60, UNIDADE: null })).toEqual({
			'volume.peso': '12,50', 'volume.largura': '40,00', 'volume.altura': '30,00', 'volume.comprimento': '60,00',
			'volume.medidas': '40 x 30 x 60 cm', 'volume.cubagem': '0,0720',
		});
	});
	test('metro e campos zerados', () => {
		const v = dados.valoresVolumeCotacao({ PESO: 0, LARGURA: 0.5, ALTURA: 0.4, COMPRIMENTO: 0.3, UNIDADE: 'METRO' });
		expect(v['volume.medidas']).toBe('0,50 x 0,40 x 0,30 m');
		expect(v['volume.cubagem']).toBe('0,0600');
		expect(v['volume.peso']).toBe('');
		expect(dados.valoresVolumeCotacao({ PESO: 1, LARGURA: 0, ALTURA: 1, COMPRIMENTO: 1 })['volume.medidas']).toBe('');
	});
});

describe('leitura com os pedidos e expansão', () => {
	const pedido = { CODIGO: 144, FILIAL: 1, VOLUMES: 0, TOTAL_GERAL: 10 };
	beforeEach(() => {
		principal.query.mockReset();
		principal.query.mockImplementation(async (sql) => {
			if (/FROM x_principal\.cad_orca CO\s/.test(sql) && !/cotacao_frete_pedido/.test(sql)) return [pedido];
			if (/cotacao_frete_pedido/.test(sql)) return [
				{ PEDIDO_ID: 144, ITEM: 1, PESO: 41.5, LARGURA: 40, ALTURA: 30, COMPRIMENTO: 60, UNIDADE: null },
				{ PEDIDO_ID: 144, ITEM: 2, PESO: 0.8, LARGURA: 20, ALTURA: 10, COMPRIMENTO: 25, UNIDADE: null },
			];
			return [];
		});
	});
	test('sem as variáveis no layout, a cotação não é lida', async () => {
		const [d] = await dados.pedidos({}, [144], { usadas: new Set(['pedido.numero', 'volume.texto']) });
		expect(d.volumesDetalhe).toBeUndefined();
		expect(principal.query.mock.calls.some(([sql]) => /cotacao_frete_pedido/.test(sql))).toBe(false);
	});
	test('com as variáveis: uma etiqueta por volume da cotação, com o peso e as medidas de cada um', async () => {
		const docs = await dados.pedidos({}, [144], { usadas: new Set(['volume.texto', 'volume.peso', 'volume.medidas']) });
		expect(docs[0].volumes).toBe(2); // pedido sem volumes no cadastro: vale a quantidade da cotação
		const r = expandir({ unidade: 'VOLUME', documentos: docs });
		expect(r.etiquetas.map((e) => [e['volume.texto'], e['volume.peso'], e['volume.medidas']])).toEqual([
			['1/2', '41,50', '40 x 30 x 60 cm'],
			['2/2', '0,80', '20 x 10 x 25 cm'],
		]);
	});
	test('mais etiquetas que volumes na cotação: as que sobram saem sem peso e medidas', async () => {
		const docs = await dados.pedidos({}, [144], { usadas: new Set(['volume.peso']) });
		const r = expandir({ unidade: 'VOLUME', documentos: docs, pedido: { registros: [{ id: 144, volumes: 3 }] } });
		expect(r.etiquetas.map((e) => e['volume.peso'])).toEqual(['41,50', '0,80', undefined]);
	});
});
