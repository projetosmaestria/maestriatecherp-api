/*
 * Etiquetas: quantidade por unidade do modelo (documento, volume, item, quantidade), cópias, volumes informados,
 * volumes do produto (regra do desktop) e limite por geração. Sem banco. Rodar: npx jest test/etiquetas
 */
const { expandir, volumesDoProduto } = require('../../services/etiquetas/expansao');

const doc = (id, volumes, itens = []) => ({ id, rotulo: `Pedido ${id}`, volumes, valores: { 'pedido.numero': String(id) }, itens });
const item = (seq, quantidade, volumesProduto = 0) => ({ seq, quantidade, volumesProduto, valores: { 'item.sequencia': String(seq) } });

describe('volumes do produto (uPedidoUtils.pas)', () => {
	test('inteiro = volumes do cadastro; fracionado = trunc(volumes × quantidade); mínimo 1', () => {
		expect(volumesDoProduto(2, 10)).toBe(2);
		expect(volumesDoProduto(0.5, 10)).toBe(5);
		expect(volumesDoProduto(0.3, 2)).toBe(1); // trunc(0,6) = 0 → mínimo 1
		expect(volumesDoProduto(0, 7)).toBe(1);
		expect(volumesDoProduto(null, 7)).toBe(1);
	});
});

describe('DOCUMENTO', () => {
	test('uma por documento × cópias (padrão e por documento)', () => {
		const r = expandir({ unidade: 'DOCUMENTO', documentos: [doc(1, 0), doc(2, 0)], pedido: { copias: 2, registros: [{ id: 2, copias: 1 }] } });
		expect(r.problemas).toEqual([]);
		expect(r.etiquetas.map((e) => [e['pedido.numero'], e['geral.copia']])).toEqual([['1', '1'], ['1', '2'], ['2', '1']]);
		expect(r.porDocumento).toEqual({ 1: 2, 2: 1 });
	});
});

describe('VOLUME', () => {
	test('volumes do documento, numerados n/total, × cópias', () => {
		const r = expandir({ unidade: 'VOLUME', documentos: [doc(10, 3)], pedido: { copias: 2 } });
		expect(r.total).toBe(6);
		expect(r.etiquetas.map((e) => e['volume.texto'])).toEqual(['1/3', '1/3', '2/3', '2/3', '3/3', '3/3']);
	});
	test('volumes informados na tela valem mais que os do documento; fracionado arredonda para cima', () => {
		expect(expandir({ unidade: 'VOLUME', documentos: [doc(10, 3)], pedido: { registros: [{ id: 10, volumes: 5 }] } }).total).toBe(5);
		expect(expandir({ unidade: 'VOLUME', documentos: [doc(10, 2.5)] }).total).toBe(3);
	});
	test('documento sem volumes e sem quantidade informada: 422 pedindo a quantidade', () => {
		const r = expandir({ unidade: 'VOLUME', documentos: [doc(10, 0), doc(11, 2)] });
		expect(r.etiquetas).toEqual([]);
		expect(r.semVolume).toEqual(['Pedido 10']);
		expect(r.problemas[0]).toMatch(/Informe a quantidade de etiquetas \(volumes\) de: Pedido 10/);
	});
	test('caixa da separação: a numeração da caixa no pedido vence a sequência da geração', () => {
		const d = { ...doc(43, 2), volumesDetalhe: [{ 'caixa.texto': '2/3', 'volume.texto': '2/3' }, { 'caixa.texto': '3/3', 'volume.texto': '3/3' }] };
		const r = expandir({ unidade: 'VOLUME', documentos: [d] });
		expect(r.etiquetas.map((e) => e['volume.texto'])).toEqual(['2/3', '3/3']);
	});
});

describe('ITEM e QUANTIDADE', () => {
	const d = doc(5, 0, [item(1, 10, 2), item(2, 3, 0.5), item(3, 1)]);
	test('uma por item × cópias, numeradas n/total no documento', () => {
		const r = expandir({ unidade: 'ITEM', documentos: [d], pedido: { copias: 1, registros: [{ id: 5, itens: [{ seq: 1, copias: 2 }, { seq: 3 }] }] } });
		expect(r.etiquetas.map((e) => [e['item.sequencia'], e['volume.texto'], e['geral.copia']])).toEqual([['1', '1/2', '1'], ['1', '1/2', '2'], ['3', '2/2', '1']]);
	});
	test('com volumes do produto: 2 (inteiro) + trunc(0,5 × 3) = 1 + 1 = 4 volumes', () => {
		const r = expandir({ unidade: 'ITEM', volumesProduto: true, documentos: [d] });
		expect(r.etiquetas.map((e) => `${e['item.sequencia']}:${e['volume.texto']}`)).toEqual(['1:1/4', '1:2/4', '2:3/4', '3:4/4']);
	});
	test('volumes informados por item', () => {
		const r = expandir({ unidade: 'ITEM', documentos: [d], pedido: { registros: [{ id: 5, itens: [{ seq: 2, volumes: 3 }] }] } });
		expect(r.total).toBe(3);
	});
	test('QUANTIDADE: uma por unidade (arredonda para cima)', () => {
		const r = expandir({ unidade: 'QUANTIDADE', documentos: [doc(6, 0, [item(1, 2.5), item(2, 1)])] });
		expect(r.total).toBe(4);
		expect(r.etiquetas.map((e) => e['item.sequencia'])).toEqual(['1', '1', '1', '2']);
	});
	test('nenhum item marcado: 422', () => {
		const r = expandir({ unidade: 'ITEM', documentos: [d], pedido: { registros: [{ id: 5, itens: [] }] } });
		expect(r.problemas).toEqual(['Nenhuma etiqueta a gerar: confira os itens marcados e as cópias']);
	});
});

describe('limite', () => {
	test('acima do limite não gera nada e pede para dividir', () => {
		const r = expandir({ unidade: 'QUANTIDADE', documentos: [doc(7, 0, [item(1, 30)])], limite: 25 });
		expect(r.etiquetas).toEqual([]);
		expect(r.problemas[0]).toMatch(/passa de 25 etiquetas/);
	});
});
