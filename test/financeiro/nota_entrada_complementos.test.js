/* Nota de entrada, entrega 7: textos do item, diferenças entre o XML e a regra e rateio sugerido pelo pedido. Regras puras. */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
const textos = require('../../services/financeiro/nota_entrada_textos');
const { rateioSugerido } = require('../../services/compra/pedido_na_nota');
const { comparar, tributosDasLinhas } = require('../../services/compra/xml_nota/diferencas');

describe('complemento e observações do item', () => {
	test('lê, tira os espaços e respeita os limites', () => {
		expect(textos.ler({ complemento: ' Lote A ', observacoes: 'Conferir' }, 'Item 1')).toEqual({ complemento: 'Lote A', observacoes: 'Conferir', erros: [] });
		expect(textos.ler({}, 'Item 1')).toEqual({ complemento: '', observacoes: '', erros: [] });
		expect(textos.ler({ complemento: 'x'.repeat(256), observacoes: 'x'.repeat(2001) }, 'Item 3').erros).toHaveLength(2);
	});
	const transacao = (existente) => { const query = jest.fn(async (sql) => [/^SELECT/.test(sql) ? existente : []]); return { query, sequelize: { query } }; };
	test('grava uma linha, troca a da própria nota e não mexe na de outro movimento', async () => {
		const nova = transacao([]);
		expect(await textos.gravarObservacoes(5, 1, 'abc', nova)).toEqual([]);
		expect(nova.query.mock.calls[1][0]).toMatch(/^INSERT/);
		const propria = transacao([{ CODIGO: 9, TIPO: 'F' }]);
		await textos.gravarObservacoes(5, 1, 'abc', propria);
		expect(propria.query.mock.calls[1][0]).toMatch(/^UPDATE/);
		const outra = transacao([{ CODIGO: 9, TIPO: 'A' }]);
		expect((await textos.gravarObservacoes(5, 1, 'abc', outra))[0]).toMatch(/não foram gravadas/);
		expect(outra.query).toHaveBeenCalledTimes(1);
		const vazia = transacao([]);
		expect(await textos.gravarObservacoes(5, 1, '', vazia)).toEqual([]);
		expect(vazia.query).not.toHaveBeenCalled();
	});
});

describe('rateio sugerido pelo pedido', () => {
	const l = (parcela, plano, valor, x = {}) => ({ parcela, plano, centro: 0, projeto: 0, atividade: 0, plano_nome: `Plano ${plano}`, valor, ...x });
	test('sem rateio nos pedidos, não sugere', () => expect(rateioSugerido([{ codigo: 1, linhas: [] }])).toBeNull());
	test('mesma divisão em todas as parcelas, com a diferença de centavos', () => {
		const r = rateioSugerido([{ codigo: 1, linhas: [l(1, 10, 200), l(1, 20, 133.33), l(2, 10, 200), l(2, 20, 133.34)] }]);
		expect(r.media).toBe(false);
		expect(r.partes.map((p) => p.plano)).toEqual([10, 20]);
		expect(r.partes[0].fracao).toBeCloseTo(0.6, 4);
		expect(r.partes.reduce((s, p) => s + p.fracao, 0)).toBeCloseTo(1, 6);
	});
	test('parcelas ou pedidos com divisões diferentes viram a média, e o pedido sem rateio é avisado', () => {
		const r = rateioSugerido([{ codigo: 1, linhas: [l(1, 10, 300)] }, { codigo: 2, linhas: [l(1, 20, 100, { centro: 4 })] }, { codigo: 3, linhas: [] }]);
		expect(r).toMatchObject({ media: true, pedidos: [1, 2], sem_rateio: [3] });
		expect(r.partes.map((p) => [p.plano, p.centro, p.fracao])).toEqual([[10, 0, 0.75], [20, 4, 0.25]]);
	});
});

describe('diferenças entre o XML e a regra', () => {
	const item = (x = {}) => ({
		icms: { cst: '000', base: 100, aliquota: 12, valor: 12 }, icmsSt: { base: 0, aliquota: 0, margem: 0, valor: 0 }, fcp: { valor: 0 }, fcpSt: { valor: 0 }, ipi: { cst: '', aliquota: 0, valor: 0 },
		pis: { cst: '50', aliquota: 1.65, valor: 1.65 }, cofins: { cst: '50', aliquota: 7.6, valor: 7.6 },
		ibscbs: { cst: '000', classificacaoTributaria: '000001', ibsEstadual: { valor: 0.1 }, ibsMunicipal: { valor: 0 }, cbs: { valor: 0.9 } }, ...x,
	});
	test('impostos iguais: nenhuma diferença, e só aparece o que tem valor', () => {
		const r = comparar(item(), item(), { cfop: '1.102', cfopRegra: '1102' });
		expect(r.filter((x) => x.diferente)).toEqual([]);
		expect(r.some((x) => x.imposto === 'IPI')).toBe(false);
	});
	test('alíquota, valor e CST diferentes', () => {
		const r = comparar(item(), item({ icms: { cst: '020', base: 100, aliquota: 18, valor: 18 } }), { cfop: '1.102', cfopRegra: '1.101' });
		expect(r.filter((x) => x.diferente).map((x) => `${x.imposto} ${x.campo}`.trim())).toEqual(['CFOP', 'ICMS CST', 'ICMS Alíquota', 'ICMS Valor']);
	});
	test('sem CFOP na regra, o CFOP não é diferença', () => expect(comparar(item(), item(), { cfop: '1.102' })[0].diferente).toBe(false));
	test('item do XML em duas linhas da nota: valores repartidos e alíquota mantida', () => {
		const x = { item: 1, total: 100, frete: 0, seguro: 0, outras: 0, ipi_devolvido: 0, icms: { origem: '0', situacao: '00', pICMS: 12, vBC: 100, vICMS: 12, vICMSDif: 0, pCredSN: 0, vCredICMSSN: 0, vBCFCP: 0, vFCP: 0, pFCP: 0, vBCFCPST: 0, vFCPST: 0, pFCPST: 0, qBCMonoRet: 0, vICMSMonoRet: 0, adRemICMSRet: 0 } };
		const r = tributosDasLinhas({ itens: [x] }, [{ xml_item: 1, quantidade: 1, valor_unitario: 25 }, { xml_item: 1, quantidade: 3, valor_unitario: 25 }, { xml_item: 9 }]);
		expect(r[2]).toBeNull();
		expect(r.slice(0, 2).map((t) => t.valores.icms.valor)).toEqual([3, 9]);
		expect(r[0]).toMatchObject({ cst: '000', aliquota_icms: 12, calcular: [] });
	});
});
