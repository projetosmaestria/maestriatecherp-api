const l = require('../../services/vendas/cte_cadastro/lote');
const r = require('../../services/vendas/cte_cadastro/regras');

const config = (extra = {}) => ({
	filial: 1, transacao: 57, serie: 36, data_emissao: '2026-12-22', data_saida: '2026-12-22', vendedor: 1, rntrc: '40215873', frete: { tipo: 'PERCENTUAL_CARGA', valor: 4 }, tomador: { papel: '' }, ...extra,
});
const cfg = (extra) => l.configurar(config(extra)).config;
const cliente = (codigo, extra = {}) => ({ codigo, nome: `Cliente ${codigo}`, uf: 'PR', municipio: 4115200, contribuinte: '1', ...extra });
const nota = (codigo, extra = {}) => ({
	documento: { nota: codigo, tipo: 'NFE', chave: '', numero: String(codigo), total: 1100 }, remetente: cliente(7), destinatario: cliente(9), inicio: { uf: 'PR', municipio: 4115200 }, fim: { uf: 'PR', municipio: 4113700 },
	tomador: '0', frete: 'C', veiculo: 3, carga: { valor: 1000, produto: `Produto ${codigo}`, itens: [{ quantidade: 500, unidade: 'KG', unidade_original: 'KG', tipo_medida: 'PESO BRUTO' }] }, avisos: [], ...extra,
});
const semUnidade = { carga: { valor: 1000, produto: 'Bobina', itens: [{ quantidade: 12, unidade: '', unidade_original: 'CX', tipo_medida: 'QUANTIDADE' }] } };

describe('configurar', () => {
	test('configuração completa não tem problemas', () => {
		const { config: c, problemas } = l.configurar(config({ cfop: '5.353' }));
		expect(problemas).toEqual([]);
		expect(c.cfop).toBe('353');
		expect(c.servico.descricao).toBe('Frete');
	});
	test('lista tudo o que falta', () => {
		expect(l.configurar({}).problemas.length).toBeGreaterThan(7);
		expect(l.configurar(null || undefined).problemas.length).toBeGreaterThan(7);
	});
	test('percentual acima de 100, unidade do frete e cliente que paga', () => {
		expect(l.configurar(config({ frete: { tipo: 'PERCENTUAL_NOTA', valor: 101 } })).problemas.join()).toMatch(/passa de 100%/);
		expect(l.configurar(config({ frete: { tipo: 'POR_UNIDADE', valor: 10 } })).problemas.join()).toMatch(/unidade em que o frete/);
		expect(l.configurar(config({ tomador: { papel: '4' } })).problemas.join()).toMatch(/cliente que paga/);
		expect(l.configurar(config({ tomador: { papel: '1' } })).problemas.join()).toMatch(/quem paga/);
	});
});

describe('agrupar', () => {
	test('um CT-e por nota é o padrão', () => expect(l.agrupar([nota(1), nota(2)], cfg())).toHaveLength(2));
	test('juntar separa por remetente, destinatário e quem paga', () => {
		const notas = [nota(1), nota(2), nota(3, { destinatario: cliente(10) }), nota(4, { tomador: '3', frete: 'F' })];
		expect(l.agrupar(notas, cfg({ juntar: true })).map((g) => g.map((x) => x.documento.nota))).toEqual([[1, 2], [3], [4]]);
	});
	test('nota sem destinatário no cadastro fica sozinha', () => {
		expect(l.agrupar([nota(1, { destinatario: null }), nota(2, { destinatario: null })], cfg({ juntar: true }))).toHaveLength(2);
	});
});

describe('carga e frete', () => {
	test('soma a carga e usa o produto da nota de maior valor', () => {
		const c = l.cargaDoGrupo([nota(1), nota(2, { carga: { valor: 3000, produto: 'Maior', itens: [{ quantidade: 250.5, unidade: 'KG', tipo_medida: 'PESO BRUTO' }] } })], cfg());
		expect(c).toMatchObject({ valor: 4000, produto: 'Maior', itens: [{ quantidade: 750.5, unidade: 'KG' }] });
	});
	test('unidade não aceita fica pendente ou vira a do lote', () => {
		expect(l.cargaDoGrupo([nota(1, semUnidade)], cfg()).itens[0]).toMatchObject({ unidade: '', unidade_original: 'CX' });
		expect(l.cargaDoGrupo([nota(1, semUnidade)], cfg({ unidade: 'UNIDADE' })).itens[0]).toMatchObject({ quantidade: 12, unidade: 'UNIDADE', tipo_medida: 'QUANTIDADE' });
		expect(l.cargaDoGrupo([nota(1, semUnidade)], cfg({ unidade: 'KG' })).itens[0]).toMatchObject({ unidade: 'KG', tipo_medida: 'PESO BRUTO' });
	});
	const frete = (f, g = [nota(1)]) => { const c = cfg({ frete: f }); return l.freteDoGrupo(g, l.cargaDoGrupo(g, c), c); };
	test('percentual da nota e da carga, com mínimo', () => {
		expect(frete({ tipo: 'PERCENTUAL_NOTA', valor: 4 }).valor).toBe(44);
		expect(frete({ tipo: 'PERCENTUAL_CARGA', valor: '4,5' }).valor).toBe(45);
		expect(frete({ tipo: 'PERCENTUAL_CARGA', valor: 4, minimo: 80 }).valor).toBe(80);
	});
	test('por unidade converte KG e TON; sem quantidade na unidade, zero com o motivo', () => {
		expect(frete({ tipo: 'POR_UNIDADE', unidade: 'TON', valor: 48.7 }).valor).toBe(24.35);
		expect(frete({ tipo: 'POR_UNIDADE', unidade: 'KG', valor: 0.1 }).valor).toBe(50);
		const x = frete({ tipo: 'POR_UNIDADE', unidade: 'M3', valor: 10, minimo: 50 });
		expect(x.valor).toBe(0);
		expect(x.motivo).toMatch(/digite o frete/);
	});
	test('rateio do total fecha nos centavos', () => {
		const p = l.ratear(100, [1, 1, 1]);
		expect(p).toEqual([33.33, 33.33, 33.34]);
		expect(l.ratear(100, [0, 0])).toEqual([50, 50]);
		expect(l.ratear(100, [])).toEqual([]);
	});
});

describe('montarCorpo', () => {
	const montar = (grupo, extra) => {
		const c = cfg(extra);
		return l.montarCorpo({ grupo, carga: l.cargaDoGrupo(grupo, c), config: c, empresa: { uf: 'PR', municipio: 4115200, cst_padrao: 0 }, tomador: grupo[0].remetente, frete: 40, cfop: '5.353' });
	};
	test('passa na validação do cadastro', () => {
		const { dados, problemas } = r.normalizar(montar([nota(1), nota(2)], { juntar: true }));
		expect(problemas).toEqual([]);
		expect(dados.documentos.map((x) => x.nota)).toEqual([1, 2]);
		expect(dados.total).toBe(40);
		expect(dados.tomador).toMatchObject({ papel: '0', contribuinte: '1' });
	});
	test('veículo da nota só quando é o mesmo em todas; o do lote prevalece', () => {
		expect(montar([nota(1), nota(2)]).veiculo).toBe(3);
		expect(montar([nota(1), nota(2, { veiculo: 5 })]).veiculo).toBe(0);
		expect(montar([nota(1)], { veiculo: 8 }).veiculo).toBe(8);
	});
	test('outro cliente paga', () => expect(montar([nota(1)], { tomador: { papel: '4', cliente: 33 } }).tomador).toMatchObject({ papel: '4', cliente: 33 }));
});
