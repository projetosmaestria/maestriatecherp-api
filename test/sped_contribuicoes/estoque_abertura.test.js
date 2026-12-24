/*
 * Testes do estoque de abertura da CBS (F150): classificação, cobertura do estoque e conferência, sem banco. Dados inventados.
 * Rodar: npx jest test/sped_contribuicoes/estoque_abertura
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn() }));

const R = require('../../services/sped_contribuicoes/estoque_abertura/regras');
const f150 = require('../../services/sped_contribuicoes/estoque_abertura/f150');
const { custoDosInsumos, aplicarMudanca } = require('../../services/sped_contribuicoes/estoque_abertura');
const { gruposPis } = require('../../services/sped_contribuicoes/estoque_abertura/leitura');

const compra = (extra) => ({ filial: 1, id_nota: 10, numero: 100, id_mvto: 1, item: 1, produto: 7, data: '2026-10-01', quantidade: 10, devolvida: 0, cfop: '1102', pessoa: 'J', cst_xml: '01', crt: '3', cst_entrada: '98', ...extra });
const item = (extra) => ({ filial: 1, produto: 7, tipo: 8, ncm: '94036000', quantidade: 10, custo: 10, ...extra });
const montar = (i, compras, regime = 'CUMULATIVO', extra = {}) => R.montarItem(i, R.cobrir([i], compras).get(i.filial), { regime, ...extra });
const cum = { regime: 'CUMULATIVO', ncm: '94036000' };
const real = { regime: 'NAO_CUMULATIVO', ncm: '94036000' };

describe('NCM', () => {
	test.each([['3004.90.99', 'MEDICAMENTOS', true], ['30049046', undefined, false], ['4011.10.00', 'VEICULOS_AUTOPECAS_PNEUS', true], ['87112010', 'MOTOCICLETAS', true], ['24022000', 'CIGARROS', true], ['24021000', null, true],
		['40169990', 'VEICULOS_AUTOPECAS_PNEUS', false], ['33051000', 'MEDICAMENTOS', false], ['85071010', 'VEICULOS_AUTOPECAS_PNEUS', false], ['33061000', undefined, false], ['94036000', undefined, false], ['', undefined, false]])('%s', (ncm, descricao, certo) => {
		expect(R.grupoDoNcm(ncm)).toEqual(descricao === undefined ? null : { descricao, certo });
	});
});

describe('direito de cada compra', () => {
	test.each([
		['tributada, cumulativo', {}, cum, true, 'CUMULATIVO_NACIONAL', null],
		['tributada, lucro real', {}, real, false, null, 'CREDITO_NORMAL'],
		['alíquota zero', { cst_xml: '06' }, cum, false, 'CUMULATIVO_NACIONAL', 'ALIQUOTA_ZERO'],
		['pessoa física', { pessoa: 'F' }, cum, false, 'CUMULATIVO_NACIONAL', 'PESSOA_FISICA'],
		['uso e consumo', { cfop: '2.556' }, cum, false, 'CUMULATIVO_NACIONAL', 'USO_CONSUMO_OU_ATIVO'],
		['sem XML e CST 98', { cst_xml: undefined, crt: undefined }, cum, false, 'CUMULATIVO_NACIONAL', 'SEM_PROVA_TRIBUTACAO'],
		['sem XML, entrada com CST 73', { cst_xml: undefined, crt: undefined, cst_entrada: '73' }, cum, false, 'CUMULATIVO_NACIONAL', 'ALIQUOTA_ZERO'],
		['fornecedor do Simples', { cst_xml: '99', crt: '1' }, cum, true, 'CUMULATIVO_NACIONAL', null],
		['monofásico de revenda, lucro real', { cst_xml: '04' }, { ...real, ncm: '40111000' }, true, 'VEICULOS_AUTOPECAS_PNEUS', null],
		['monofásico de revenda, cumulativo', { cst_xml: '04' }, { ...cum, ncm: '40111000' }, true, 'VEICULOS_AUTOPECAS_PNEUS', null],
		['autopeça comprada como tributada, lucro real', {}, { ...real, ncm: '40111000' }, false, null, 'CREDITO_NORMAL'],
		['monofásico fora das leis (bebida)', { cst_xml: '04' }, { ...real, ncm: '22021000' }, false, null, 'MONOFASICO_SEM_PREVISAO'],
		['cigarrilha', { cst_xml: '05' }, { ...real, ncm: '24021000' }, false, null, 'SEM_CODIGO_NA_TABELA'],
		['importado, cumulativo', { cfop: '3102', valor_pis: 21, valor_cofins: 96.5 }, cum, true, 'CUMULATIVO_IMPORTADO', null],
		['importado sem o valor pago', { cfop: '3102' }, cum, false, 'CUMULATIVO_IMPORTADO', 'IMPORTACAO_SEM_VALOR'],
		['importado, lucro real', { cfop: '3102', valor_pis: 21, valor_cofins: 96.5 }, real, false, null, 'CREDITO_NORMAL'],
	])('%s', (_, extra, ctx, direito, descricao, motivo) => {
		expect(R.classificarCompra(compra(extra), ctx)).toMatchObject({ direito, descricao, motivo });
	});
	test('NCM monofásico sem prova na nota não ganha crédito sozinho', () => {
		expect(R.classificarCompra(compra({ cst_xml: '', crt: '3' }), { ...real, ncm: '40111000' })).toEqual({ direito: false, descricao: 'VEICULOS_AUTOPECAS_PNEUS', motivo: 'SEM_PROVA_TRIBUTACAO', conferir: true });
	});
});

describe('cobertura do estoque', () => {
	test('da mais nova para a mais antiga, sem o que foi devolvido', () => {
		const m = R.cobrir([{ filial: 1, quantidade: 8 }], [compra({ id_mvto: 1, data: '2026-01-01' }), compra({ id_mvto: 2, data: '2026-05-01', quantidade: 6, devolvida: 1 })]);
		expect(m.get(1).usadas.map((u) => [u.compra.id_mvto, u.quantidade])).toEqual([[2, 5], [1, 3]]);
		expect(m.get(1).falta).toBe(0);
	});
	test('mercadoria transferida: usa a sobra da outra empresa, sem contar a mesma compra duas vezes', () => {
		const m = R.cobrir([{ filial: 1, quantidade: 4 }, { filial: 2, quantidade: 8 }], [compra({ filial: 1, quantidade: 10 })]);
		expect(m.get(1)).toMatchObject({ falta: 0 });
		expect(m.get(2).usadas[0].quantidade).toBe(6);
		expect(m.get(2).falta).toBe(2);
	});
	test('devolução só abate a compra da nota referenciada', () => {
		const mapa = R.devolvidas([{ produto: 7, quantidade: 3, nota_item: 10 }, { produto: 7, quantidade: 2, nota_item: 0, notas_referidas: ['99'] }], [compra()]);
		expect([...mapa]).toEqual([[1, 3]]);
	});
});

describe('linhas do item', () => {
	test('parte coberta tem crédito; o que não tem compra fica sem direito', () => {
		const [l] = montar(item({ quantidade: 15 }), [compra()]);
		expect(l).toMatchObject({ valor_estoque: 150, valor_sem_direito: 50, valor_base: 100, motivo: 'SEM_COMPRA', situacao: 'CONFERIR', valor_pis: 1.65, valor_cofins: 7.6 });
		expect(l.compras).toHaveLength(1);
	});
	test('nacional e importado do mesmo produto saem em linhas separadas, com a COFINS sem o adicional', () => {
		const importada = compra({ id_mvto: 2, data: '2026-11-01', quantidade: 5, cfop: '3102', valor_pis: 21, valor_cofins: 102.5, aliquota_pis: 2.1, aliquota_cofins: 10.25 });
		const linhas = montar(item(), [compra(), importada]);
		expect(linhas.map((l) => [l.origem_compra, l.descricao_estoque, l.quantidade, l.valor_base, l.valor_pis, l.valor_cofins])).toEqual([['MERCADO_INTERNO', 'CUMULATIVO_NACIONAL', 5, 50, 0.83, 3.8], ['IMPORTACAO', 'CUMULATIVO_IMPORTADO', 5, 50, 21, 96.5]]);
		expect(linhas[1]).toMatchObject({ situacao: 'CONFERIR', aliquota_cofins: 9.65 });
	});
	test('os centavos das partes somam o valor do item', () => {
		const compras = [1, 2, 3].map((id_mvto) => compra({ id_mvto, quantidade: 1, cst_xml: id_mvto === 1 ? '06' : '01' }));
		const [l] = montar(item({ quantidade: 3, custo: 3.3333333 }), compras);
		expect(R.r2(l.compras.reduce((t, c) => t + c.valor, 0))).toBe(10);
		expect(R.r2(l.valor_base + l.valor_sem_direito)).toBe(10);
	});
	test('tipo sem direito não olha as compras; lucro real comum fica fora do arquivo', () => {
		expect(montar(item({ tipo: 2 }), [compra()])[0]).toMatchObject({ valor_base: 0, motivo: 'TIPO_DO_PRODUTO', descricao_estoque: 'CUMULATIVO_NACIONAL' });
		expect(montar(item(), [compra()], 'NAO_CUMULATIVO')[0]).toMatchObject({ valor_base: 0, motivo: 'CREDITO_NORMAL', descricao_estoque: null, situacao: 'SUGERIDO' });
	});
	test('produto acabado espera o custo dos insumos', () => {
		expect(montar(item({ tipo: 7 }), [], 'CUMULATIVO', { insumos: 6 })[0]).toMatchObject({ motivo: 'INFORMAR_INSUMOS', custo_insumos: 6, valor_base: 0, situacao: 'CONFERIR' });
	});
});

test('custo dos insumos desce a estrutura; sem o custo de um componente não sugere; ciclo não trava', () => {
	const e = new Map([[1, [{ produto: 2, quantidade: 2 }, { produto: 3, quantidade: 1 }]], [3, [{ produto: 4, quantidade: 0.5 }]], [2, []], [4, []], [5, [{ produto: 5, quantidade: 1 }]]]);
	expect(custoDosInsumos(1, e, new Map([[2, 3], [4, 10]]))).toBe(11);
	expect(custoDosInsumos(1, e, new Map([[2, 3]]))).toBeNull();
	expect(custoDosInsumos(5, e, new Map([[5, 1]]))).toBeNull();
});

describe('conferência do usuário', () => {
	const [base] = montar(item({ quantidade: 15 }), [compra()]);
	test('dar direito ao valor todo', () => expect(aplicarMudanca(base, { com_direito: 'S' }, 'CUMULATIVO')).toMatchObject({ erros: [], linha: { valor_base: 150, motivo: null, situacao: 'CONFERIDO', valor_cofins: 11.4 } }));
	test('só confirmar mantém os valores', () => expect(aplicarMudanca(base, {}, 'CUMULATIVO')).toMatchObject({ erros: [], linha: { valor_base: 100, valor_sem_direito: 50, motivo: 'SEM_COMPRA' } }));
	test('descrição de outro regime e valor maior que o estoque', () => {
		expect(aplicarMudanca(base, { descricao_estoque: 'MISTO_NACIONAL' }, 'CUMULATIVO').erros).toHaveLength(1);
		expect(aplicarMudanca(base, { valor_sem_direito: 151 }, 'CUMULATIVO').erros).toHaveLength(1);
		expect(aplicarMudanca(base, { descricao_estoque: 'CUMULATIVO_IMPORTADO' }, 'CUMULATIVO').erros[0]).toMatch(/origem/);
	});
	test('lucro real: direito pede a descrição', () => {
		const [l] = montar(item(), [compra()], 'NAO_CUMULATIVO');
		expect(aplicarMudanca(l, { com_direito: 'S' }, 'NAO_CUMULATIVO').erros).toEqual(['Escolha a descrição do estoque.']);
		expect(aplicarMudanca(l, { com_direito: 'S', descricao_estoque: 'MEDICAMENTOS' }, 'NAO_CUMULATIVO')).toMatchObject({ erros: [], linha: { valor_base: 100 } });
	});
	test('acabado: com o custo dos insumos, o estoque vale só ele', () => {
		const [l] = montar(item({ tipo: 7 }), []);
		expect(aplicarMudanca(l, { com_direito: 'S' }, 'CUMULATIVO').erros[0]).toMatch(/matéria-prima/);
		expect(aplicarMudanca(l, { com_direito: 'S', custo_insumos: 6 }, 'CUMULATIVO')).toMatchObject({ erros: [], linha: { valor_inventario: 100, valor_estoque: 60, valor_base: 60 } });
		expect(aplicarMudanca(l, { com_direito: 'S', custo_insumos: 11 }, 'CUMULATIVO').erros).toHaveLength(1);
	});
	test('importado sem o valor pago', () => {
		const [l] = montar(item(), [compra({ cfop: '3102' })]);
		expect(aplicarMudanca(l, { com_direito: 'S' }, 'CUMULATIVO').erros[0]).toMatch(/pagos na importação/);
		expect(aplicarMudanca(l, { com_direito: 'S', valor_pis: 2, valor_cofins: 9, aliquota_pis: 2.1, aliquota_cofins: 9.65 }, 'CUMULATIVO')).toMatchObject({ erros: [], linha: { valor_pis: 2, valor_cofins: 9 } });
	});
});

test('totais como no F150: 1/12 arredondado, vezes a alíquota, vezes 12', () => {
	const linhas = [...montar(item({ quantidade: 15 }), [compra()]), ...montar(item({ produto: 8 }), [compra()], 'NAO_CUMULATIVO')];
	const r = R.resumir(linhas);
	expect(r.grupos).toHaveLength(1);
	expect(r.grupos[0]).toMatchObject({ codigo: '1', valor_estoque: 150, valor_sem_direito: 50, valor_base: 100, base_mensal: 8.33, pis_mensal: 0.14, cofins_mensal: 0.63, credito: 9.24 });
	expect(r).toMatchObject({ itens: 2, conferir: 1, fora_do_arquivo: { itens: 1, valor: 100 } });
});

describe('contas do F150', () => {
	const importado = (extra) => ({ descricao_estoque: 'CUMULATIVO_IMPORTADO', valor_estoque: 1500, valor_base: 1500, aliquota_pis: 2.1, aliquota_cofins: 9.65, valor_pis: 25.2, valor_cofins: 115.8, ...extra });
	test('importado: a base é o valor pago dividido pelas alíquotas', () => {
		const bloqueios = [];
		const avisos = [];
		const [r] = f150.registros([importado()], bloqueios, avisos);
		expect(r).toMatchObject({ VL_TOT_EST: 1500, EST_IMP: 300, VL_BC_EST: 1200, VL_BC_MEN_EST: 100, ALIQ_PIS: 2.1, VL_CRED_PIS: 2.1, ALIQ_COFINS: 9.65, VL_CRED_COFINS: 9.65, DESC_EST: '2' });
		expect([bloqueios, avisos]).toEqual([[], []]);
		expect(R.resumir([importado()]).grupos[0]).toMatchObject({ pis_mensal: 2.1, cofins_mensal: 9.65, credito: 141 });
	});
	test('um registro por par de alíquotas; o item sem direito soma no maior', () => {
		const r = f150.registros([importado(), importado({ aliquota_pis: 3.12, aliquota_cofins: 14.37, valor_pis: 3.12, valor_cofins: 14.37, valor_estoque: 200, valor_base: 200 }), importado({ valor_estoque: 50, valor_base: 0, aliquota_pis: 0, aliquota_cofins: 0, valor_pis: 0, valor_cofins: 0 })]);
		expect(r.map((x) => [x.ALIQ_PIS, x.VL_TOT_EST, x.EST_IMP, x.VL_BC_EST])).toEqual([[2.1, 1550, 350, 1200], [3.12, 200, 100, 100]]);
	});
	test('base maior que o estoque bloqueia; PIS e COFINS que não combinam avisam', () => {
		const bloqueios = [];
		const avisos = [];
		f150.registros([importado({ valor_estoque: 1000, valor_base: 1000 })], bloqueios, avisos);
		expect(bloqueios[0].mensagem).toContain('base maior que o valor do estoque');
		f150.registros([importado({ valor_pis: 12 })], [], avisos);
		expect(avisos[0].mensagem).toContain('não combinam');
	});
	test('descrição só com itens sem direito não gera registro', () => expect(f150.registros([{ descricao_estoque: 'CUMULATIVO_NACIONAL', valor_estoque: 10, valor_base: 0 }])).toEqual([]));
	test('fora de janeiro a junho de 2027 nem consulta o banco', async () => { expect(await f150.ler('11222333', '2026-12-01')).toBeNull(); expect(await f150.ler('11222333', '2027-07-01')).toBeNull(); });
});

test('PIS e COFINS do XML', () => {
	const xml = '<NFe><infNFe><emit><CRT>3</CRT></emit><det nItem="1"><prod><vProd>100.00</vProd></prod><imposto><PIS><PISAliq><CST>01</CST><pPIS>1.65</pPIS><vPIS>1.65</vPIS></PISAliq></PIS><COFINS><COFINSAliq><CST>01</CST><pCOFINS>7.60</pCOFINS><vCOFINS>7.60</vCOFINS></COFINSAliq></COFINS></imposto></det></infNFe></NFe>';
	expect(gruposPis(xml)).toEqual([{ item: 1, valor: 100, desconto: 0, crt: '3', cst_xml: '01', valor_pis: 1.65, aliquota_pis: 1.65, valor_cofins: 7.6, aliquota_cofins: 7.6 }]);
});
