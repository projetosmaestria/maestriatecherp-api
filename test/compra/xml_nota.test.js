/* Importação do XML na nota de entrada (services/compra/xml_nota): leitura, casamento, conferência e gravação puras. */
jest.mock('../../databases/sq_principal', () => ({ define: jest.fn(() => ({ belongsTo: jest.fn(), hasMany: jest.fn(), hasOne: jest.fn(), prototype: {} })), query: jest.fn() }));
for (const m of ['../../models/parametro/empresa', '../../models/geral/transacoes']) jest.doMock(m, () => ({}));
for (const m of ['../../services/precos', '../../services/estoque/movimento', '../../services/compra/pedido_na_nota', '../../services/estoque/unidades', '../../utils/filiais_usuario']) jest.doMock(m, () => ({}));
jest.doMock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v }));
const { lerNota, gtin, ErroXml } = require('../../services/compra/xml_nota/leitura');
const casamento = require('../../services/compra/xml_nota/casamento');
const impostos = require('../../services/compra/xml_nota/impostos');
const conferencia = require('../../services/compra/xml_nota/conferencia');
const gravacao = require('../../services/compra/xml_nota/gravacao');
const { montar, ITENS } = require('../../demo/xml_nota_exemplo');

const nota = () => lerNota(montar());

describe('leitura', () => {
	test('cabeçalho, itens, impostos, lotes e parcelas', () => {
		const n = nota();
		expect(n).toMatchObject({ numero: 8123, serie: '1', emissao: '2026-12-18', autorizada: true, homologacao: false, emitente: { documento: '42638387000156', simples: false, endereco: { uf: 'PR' } } });
		expect(n.chave).toHaveLength(44);
		expect(n.itens).toHaveLength(4);
		expect(n.itens[0]).toMatchObject({ codigo: 'NPD-04007', cfop: '5102', total: 380, frete: 20, icms: { origem: '0', situacao: '00', vBC: 400, vICMS: 48 }, ipi: null });
		expect(n.itens[2].lotes).toEqual([{ lote: 'SPU2611A', quantidade: 8, fabricacao: '2026-11-03', validade: '2027-11-03' }, { lote: 'SPU2612B', quantidade: 4, fabricacao: '2026-12-01', validade: '2027-12-01' }]);
		expect(n.parcelas.map((p) => p.vencimento)).toEqual(['2027-01-17', '2027-02-16']);
		expect(n.parcelas.reduce((s, p) => s + p.valor, 0)).toBeCloseTo(n.totais.vNF, 2);
	});
	test.each([
		['NFC-e', montar({ modelo: '65' }), /NFC-e/], ['cancelada', montar({ situacao: '101' }), /cancelada/], ['denegada', montar({ situacao: '302' }), /denegada/],
		['evento', '<procEventoNFe><evento><infEvento/></evento></procEventoNFe>', /evento/], ['CT-e', '<cteProc><CTe/></cteProc>', /CT-e/],
		['outro XML', '<nota/>', /não é o XML de uma NF-e/], ['chave errada', montar().replace(/(\d{43})\d(<\/chNFe>)/, (t, a, b) => `${a}X${b}`), /letras|inválida/],
	])('recusa %s', (_, xml, mensagem) => {
		expect(() => lerNota(xml)).toThrow(ErroXml);
		expect(() => lerNota(xml)).toThrow(mensagem);
	});
	test('sem protocolo lê, mas não está autorizada', () => expect(lerNota(montar().replace(/<protNFe.*<\/protNFe>/, '')).autorizada).toBe(false));
	test('código de barras: só com o dígito certo', () => {
		expect(gtin('7898848631066')).toBe('7898848631066');
		for (const v of ['7898848631067', 'SEM GTIN', '0000000000000', '', '123']) expect(gtin(v)).toBe('');
	});
});

describe('produto e unidade', () => {
	const vazio = () => ({ proprio: new Map(), fornecedor: new Map(), barras: new Map(), outros: new Map() });
	const item = { codigo: 'abc-1', descricao: 'Luva' };
	test('ordem: código do fornecedor, depois código de barras', () => {
		const i = vazio(); i.fornecedor.set('ABC-1', [7]); i.barras.set('789', [8]);
		expect(casamento.escolher(item, ['789'], i)).toMatchObject({ situacao: 'relacionado', produtos: [7] });
		i.fornecedor.clear();
		expect(casamento.escolher(item, ['789'], i)).toMatchObject({ situacao: 'encontrado', produtos: [8] });
	});
	test('mais de um produto nunca é escolhido; achado por outro código pede confirmação', () => {
		const i = vazio(); i.fornecedor.set('ABC-1', [7, 9]);
		expect(casamento.escolher(item, [], i)).toMatchObject({ situacao: 'ambiguo', produtos: [7, 9] });
		const o = vazio(); o.outros.set('ABC-1', [3]);
		expect(casamento.escolher(item, [], o).situacao).toBe('confirmar');
		expect(casamento.escolher(item, [], vazio()).situacao).toBe('nao_encontrado');
	});
	test('unidade: mesma sigla, sinônimo único ou nenhuma', () => {
		const l = [{ sigla: 'UN' }, { sigla: 'CX' }];
		expect(casamento.unidadePelaSigla(l, 'cx').sigla).toBe('CX');
		expect(casamento.unidadePelaSigla(l, 'UND').sigla).toBe('UN');
		expect(casamento.unidadePelaSigla(l, 'KG')).toBeNull();
		expect(casamento.unidadePelaSigla([{ sigla: 'UND' }, { sigla: 'UNID' }], 'UN')).toBeNull();
	});
	test('unitário que não fecha com o total do item é tirado do total', () => {
		const m = { unidade: 'UN', quantidade: 3, unitario: 3.33, gtin: '' };
		expect(casamento.medida({ comercial: m, tributavel: m, total: 10, lotes: [] }).unitario).toBe(3.3333333);
	});
	test('medida tributável converte a quantidade dos lotes', () => {
		const x = { comercial: { unidade: 'CX', quantidade: 2, unitario: 120, gtin: '' }, tributavel: { unidade: 'UN', quantidade: 24, unitario: 10, gtin: '' }, total: 240, lotes: [{ lote: 'A', quantidade: 2 }] };
		expect(casamento.medida(x, true)).toMatchObject({ unidade: 'UN', quantidade: 24, lotes: [{ lote: 'A', quantidade: 24 }] });
	});
});

describe('impostos', () => {
	test('a transação diz o que vai pela regra', () => {
		expect(impostos.gruposCalculados({ validar_regras_icms_xml_entrada: 'S', valida_regra_pis_cofins_xml_ent: 'S' })).toEqual(['icms', 'cofins']);
		expect(impostos.tributosDoItem(nota().itens[0], ['icms', 'ipi', 'cofins'])).toBeNull();
		expect(impostos.tributosDoItem(nota().itens[0], ['icms']).valores.icms).toBeUndefined();
	});
	test('valores e alíquotas do XML; IPI da saída vira o da entrada', () => {
		const t = impostos.tributosDoItem(nota().itens[3]);
		expect(t).toMatchObject({ cst: '000', aliquota_icms: 12, incidencia_icms: 100, cst_ipi: '49', aliquota_ipi: 5, cst_pis: '01', valores: { ipi: { valor: 13.77 } } });
		expect(impostos.tributosDoItem(nota().itens[2]).incidencia_icms).toBeCloseTo(66.67, 2);
		expect(impostos.tributosDoItem(nota().itens[1])).toMatchObject({ cst: '010', margem_st: 40, aliquota_st: 19.5 });
	});
	test('CST do IPI', () => expect(['50', '51', '52', '55', '99', 'x'].map(impostos.cstIpiDaEntrada)).toEqual(['49', '01', '02', '05', '49', '']));
	test('ST já retida (60) não soma na nota', () => {
		const x = nota().itens[1];
		expect(impostos.valoresExatos({ ...x, icms: { ...x.icms, situacao: '60' } }).icmsSt).toEqual({ base: 0, valor: 0 });
	});
	test('dividir entre linhas não perde centavo nem divide alíquota', () => {
		const p = impostos.dividirValores({ icms: { valor: 10, creditoSimples: { aliquota: 2, valor: 1 } }, frete: 5 }, [1, 1, 1]);
		expect(p.map((x) => x.icms.valor)).toEqual([3.33, 3.33, 3.34]);
		expect(p.map((x) => x.icms.creditoSimples.aliquota)).toEqual([2, 2, 2]);
		expect(p.reduce((s, x) => s + x.frete, 0)).toBeCloseTo(5, 2);
	});
});

describe('conferência', () => {
	test('destinatário: a própria empresa passa, outra pede confirmação', () => {
		expect(conferencia.conferirDestinatario(nota(), '11.222.333/0001-81', 'Exemplo')).toBe('');
		expect(conferencia.conferirDestinatario(nota(), '11.222.333/0002-62', 'Ex. Mat.')).toMatch(/Exemplo Materiais Ltda \(11\.222\.333\/0001-81\), e não para Ex\. Mat\.$/);
	});
	test('CFOP: relação da transação, estado e exterior', () => {
		const relacao = new Map([[102, '101']]);
		expect(conferencia.cfopDaEntrada('5102', relacao, { ufEmitente: 'PR', ufEmpresa: 'PR' })).toEqual({ cfop: '1.101', relacionado: true });
		expect(conferencia.cfopDaEntrada('6102', new Map(), { ufEmitente: 'SP', ufEmpresa: 'PR' })).toEqual({ cfop: '2.102', relacionado: false });
		expect(conferencia.cfopDaEntrada('7102', new Map(), { ufEmitente: 'EX', ufEmpresa: 'PR' }).cfop).toBe('3.102');
	});
	test('pedidos: divide a linha pelo saldo e o resto fica sem pedido', () => {
		const itens = [{ produto: { codigo: 5 }, unidade: { fator_qtde: 1 }, quantidade: 10 }, { produto: { codigo: 5 }, unidade: { fator_qtde: 1 }, quantidade: 3 }];
		const pedidos = [{ pedido: 1, item: 1, produto: 5, disponivel: 6, fator_qtde: 1 }, { pedido: 2, item: 1, produto: 5, disponivel: 5, fator_qtde: 1 }];
		expect(conferencia.ligarPedidos(itens, pedidos)).toEqual([
			[{ quantidade: 6, pedido: { codigo: 1, item: 1 } }, { quantidade: 4, pedido: { codigo: 2, item: 1 } }],
			[{ quantidade: 1, pedido: { codigo: 2, item: 1 } }, { quantidade: 2, pedido: null }],
		]);
	});
	test('pedido em outra unidade: compara na unidade base e respeita a que não fraciona', () => {
		const itens = [{ produto: { codigo: 5 }, unidade: { fator_qtde: 12, fracionavel: 'N' }, quantidade: 2 }];
		expect(conferencia.ligarPedidos(itens, [{ pedido: 1, item: 1, produto: 5, disponivel: 18, fator_qtde: 1 }])[0]).toEqual([{ quantidade: 1, pedido: { codigo: 1, item: 1 } }, { quantidade: 1, pedido: null }]);
	});
	test('lotes seguem a divisão das linhas', () => {
		expect(conferencia.repartirLotes([{ lote: 'A', quantidade: 8 }, { lote: 'B', quantidade: 4 }], [{ quantidade: 10 }, { quantidade: 2 }]))
			.toEqual([[{ lote: 'A', quantidade: 8 }, { lote: 'B', quantidade: 2 }], [{ lote: 'B', quantidade: 2 }]]);
	});
	test('desconto e impostos seguem a divisão das linhas', () => {
		const x = nota().itens[2];
		const r = conferencia.repartirValores(x, [{ quantidade: 8 }, { quantidade: 4 }], impostos.tributosDoItem(x));
		expect(r.map((l) => l.desconto)).toEqual([5.33, 2.67]);
		expect(r[0].tributos.valores.icms.valor + r[1].tributos.valores.icms.valor).toBeCloseTo(x.icms.vICMS, 2);
		expect(r[1].tributos.cst).toBe('020');
	});
	test('impedimentos e origem', () => {
		expect(conferencia.impedimento({ codigo: 1, grade: 2, tipo: 1 }, {}, new Set())).toMatch(/grade/);
		expect(conferencia.impedimento({ codigo: 1, grade: 0, tipo: 1 }, { tipos_prod: 'SN' }, new Set())).toMatch(/tipo/);
		expect(conferencia.impedimento({ codigo: 1, grade: 0, tipo: 1 }, {}, new Set([1]))).toMatch(/bloqueado/);
		expect(['0', '1', '6', '', '9'].map(conferencia.origemDaEntrada)).toEqual(['0', '2', '7', '0', '0']);
	});
});

describe('gravação', () => {
	const linhas = () => ITENS.map((i, n) => ({ xml_item: n + 1, quantidade: i.quantidade, valor_unitario: i.unitario, valor_desconto: i.desconto || 0 }));
	test('todas as linhas do XML e iguais: valores exatos', () => {
		const r = gravacao.conferirLinhas(nota(), linhas());
		expect(r.erros).toEqual([]);
		expect([...r.exatos]).toEqual([1, 2, 3, 4]);
	});
	test('item faltando, inexistente, extra e alterado', () => {
		const l = linhas();
		expect(gravacao.conferirLinhas(nota(), l.slice(1)).erros[0]).toMatch(/Falta na nota o item do XML: 1 -/);
		expect(gravacao.conferirLinhas(nota(), [...l, { xml_item: 9 }]).erros[0]).toMatch(/item 9 não existe/);
		expect(gravacao.conferirLinhas(nota(), [...l, { produto_id: 1 }]).avisos[0]).toMatch(/1 item que não está/);
		l[0].valor_unitario = 40;
		const r = gravacao.conferirLinhas(nota(), l);
		expect(r.exatos.has(1)).toBe(false);
		expect(r.avisos[0]).toMatch(/foi alterado/);
	});
	test('linha dividida continua exata', () => {
		const l = linhas(); l[0].quantidade = 6;
		expect(gravacao.conferirLinhas(nota(), [...l, { xml_item: 1, quantidade: 4, valor_unitario: 38, valor_desconto: 0 }]).exatos.has(1)).toBe(true);
	});
	test('código do fornecedor: nada, preenche, inclui ou mantém o do outro produto', () => {
		const par = { produto: 5, codigo: 'X1' };
		expect(gravacao.acaoDoCodigo([{ PRODUTO: 5, COD_PROD: 'x1' }], par)).toBe('nada');
		expect(gravacao.acaoDoCodigo([{ PRODUTO: 5, COD_PROD: '' }], par)).toBe('preencher');
		expect(gravacao.acaoDoCodigo([{ PRODUTO: 5, COD_PROD: 'Y' }], par)).toBe('incluir');
		expect(gravacao.acaoDoCodigo([{ PRODUTO: 6, COD_PROD: 'X1' }], par)).toBe('outro');
	});
	test('XML guardado só com ASCII, sem mudar o conteúdo', () => {
		const x = gravacao.xmlAscii(montar());
		expect(/^[\x00-\x7f]*$/.test(x)).toBe(true);
		expect(lerNota(x).emitente.razao_social).toBe('Distribuidora Norte Paraná de Materiais Ltda');
	});
});
