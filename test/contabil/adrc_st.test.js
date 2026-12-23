/*
 * Arquivo ADRC-ST do Paraná (services/contabil/ressarcimento_st/adrc_arquivo.js e adrc_validar.js), sem banco:
 *   - montagem: campos na ordem do leiaute 110, totais iguais aos da apuração, devoluções, Fecop, guia e caracteres;
 *   - conferência: cada regra do manual 1.6 é testada estragando um campo de um arquivo certo.
 * Rodar: npx jest test/contabil/adrc_st
 */
process.env.MULTI_EMPRESA = 'N';
const { montar, textoAceito } = require('../../services/contabil/ressarcimento_st/adrc_arquivo');
const { validar, iePrValida } = require('../../services/contabil/ressarcimento_st/adrc_validar');
const { LEIAUTE } = require('../../services/contabil/ressarcimento_st/adrc_leiaute');
const { calcular } = require('../../services/contabil/ressarcimento_st/regras_pr');
const { cstDoLancamento, aliquotaInterna } = require('../../services/contabil/ressarcimento_st/adrc');
const { digitoChave } = require('../../services/contabil/espelho_fiscal_auditoria');

const EMPRESA = { cnpj: '11222333000181', ie: '1234567850', nome: 'Comércio Fictício Ltda' };
const FORNECEDOR = '11444777000161';
const chave = (uf, data, cnpj, numero) => { const c = `${uf}${data.slice(2, 4)}${data.slice(5, 7)}${cnpj}55001${String(numero).padStart(9, '0')}1${String(numero).padStart(8, '0')}`; return c + digitoChave(c); };
const doc = (uf, cnpj, data, numero, x = {}) => ({ id_mvto: numero, data, numero, chave: chave(uf, data, cnpj, numero), item: 1, ...x });
const compra = (data, numero, x = {}) => doc(42, FORNECEDOR, data, numero, { cst: '10', cfop: '6403', unitario: 85.555, responsavel: 'REMETENTE_DIRETO', quantidade: 10, quantidade_devolvida: 0, base_st: 1200, valor_icms: 100, valor_st: 134, valor_fcp_st: 0, ...x });
const venda = (data, numero, x = {}) => doc(41, EMPRESA.cnpj, data, numero, { cst: '00', cfop: '6102', unitario: 150, doc_dest: FORNECEDOR, uf_dest: 'SP', quantidade: 4, quantidade_devolvida: 0, icms_destacado: 72, ...x });
const produto = (x = {}) => ({ cod: 'P12', gtin: '7891234567895', ncm: '85362000', cest: '1200100', descricao: 'Disjuntor 63 A', unidade: 'UN', aliquota: 18, vendas: [venda('2026-11-12', 501)], compras: [compra('2026-11-03', 901), compra('2026-10-20', 900, { unitario: 80 })], devolucoesVenda: [], devolucoesCompra: [], ...x });
const arquivo = (produtos = [produto()], x = {}) => montar({ mes: '2026-11', finalidade: 'ORIGINAL', empresa: EMPRESA, produtos, ...x });
const HOJE = { hoje: '2026-12-22' };
const linhas = (texto, reg) => texto.split('\r\n').filter((l) => l.startsWith(`${reg}|`)).map((l) => l.split('|').slice(1));
const campos = (texto, reg, i = 0) => Object.fromEntries(LEIAUTE[reg].map(([c], k) => [c, linhas(texto, reg)[i][k]]));

const comDevolucoes = () => produto({
	compras: [compra('2026-11-03', 901, { quantidade_devolvida: 3 }), compra('2026-11-05', 902)],
	vendas: [venda('2026-11-12', 501, { quantidade_devolvida: 1 })],
	devolucoesCompra: [
		doc(41, EMPRESA.cnpj, '2026-11-20', 701, { cst: '10', cfop: '6411', unitario: 85.555, doc_dest: FORNECEDOR, uf_dest: 'SC', ligacoes: [{ id_mvto: 901, quantidade: 1 }] }),
		doc(41, EMPRESA.cnpj, '2026-11-18', 700, { cst: '10', cfop: '6411', unitario: 85.555, doc_dest: FORNECEDOR, uf_dest: 'SC', ligacoes: [{ id_mvto: 901, quantidade: 2 }] }),
	],
	devolucoesVenda: [doc(35, FORNECEDOR, '2026-11-25', 77, { cst: '00', cfop: '6202', unitario: 150, doc_dest: EMPRESA.cnpj, uf_dest: 'PR', ligacoes: [{ id_mvto: 501, quantidade: 1 }] })],
});

describe('montagem', () => {
	test('registros na ordem do manual, sem barra no início, com CR e LF, e contagem de linhas do Apêndice I', () => {
		const { texto, linhas: total } = arquivo();
		expect(texto.split('\r\n').slice(0, -1).map((l) => l.split('|')[0])).toEqual(['0000', '1000', '1100', '1110', '1110', '1300', '1310', '1999', '9000', '9999']);
		expect(texto.endsWith('9999|10\r\n')).toBe(true);
		expect(texto).toContain('\r\n1999|8\r\n');
		expect(total).toBe(10);
		expect(texto.split('\r\n')[0]).toBe('0000|110|112026|11222333000181|1234567850|Comércio Fictício Ltda|0|||||0||');
		expect(validar(texto, HOJE)).toEqual([]);
	});

	test('totais: menor valor unitário, médias de 2 casas e recuperação igual à da apuração', () => {
		const p = produto();
		const { texto, valor } = arquivo([p]);
		expect(campos(texto, '1100')).toEqual({ QTD_TOT_ENTRADA: '20,000', MENOR_VL_UNIT_ITEM: '80,00', VL_BC_ICMSST_UNIT_MED: '120,00', VL_TOT_ICMS_SUPORT_ENTR: '468,00', VL_UNIT_MED_ICMS_SUPORT_ENTR: '23,40' });
		expect(campos(texto, '1300')).toMatchObject({ QTD_TOT_SAIDA: '4,000', VL_TOT_ICMS_EFETIVO: '72,00', APUR_ICMSST_RECUPERAR_RESSARCIR: '93,60' });
		expect(valor).toBe(93.6);
		const itens = calcular('PR', p.vendas.map((v) => ({ ...v, produto: 12 })), p.compras.map((c) => ({ ...c, id: c.numero, produto: 12, origem: 'NOTA', quantidade: 10 })), { mes: '2026-11' });
		const [i] = itens; // só a compra de novembro cobre a venda: a de outubro não entra na apuração
		expect(i.valor_icms + i.valor_st).toBeCloseTo(arquivo([produto({ compras: [p.compras[0]] })]).valor, 2);
	});

	test('compras em ordem de emissão, com emitente e UF lidos da chave', () => {
		const { texto } = arquivo();
		expect(linhas(texto, '1110').map((l) => l[0])).toEqual(['20102026', '03112026']);
		expect(campos(texto, '1110', 1)).toMatchObject({ COD_RESP_RET: '1', CST_CSOSN: '10', N_NF: '901', CNPJ_EMIT: FORNECEDOR, UF_EMIT: 'SC', CNPJ_DEST: EMPRESA.cnpj, UF_DEST: 'PR', CFOP: '6403', VL_UNIT_ITEM: '85,56' });
	});

	test('devoluções: repartidas entre as notas, somam o total e apontam a origem; o destinatário da venda devolvida é a empresa', () => {
		const { texto } = arquivo([comDevolucoes()]);
		expect(validar(texto, HOJE)).toEqual([]);
		expect(linhas(texto, '1120')).toHaveLength(2);
		expect(campos(texto, '1120', 0)).toMatchObject({ N_NF: '700', QTD_DEVOLVIDA: '2,000', VL_BC_ICMS_ST: '240,00', VL_ICMS_SUPORT_ENTR: '46,80', CHAVE_REF: chave(42, '2026-11-03', FORNECEDOR, 901), N_ITEM_REF: '1' });
		expect(campos(texto, '1100')).toMatchObject({ QTD_TOT_ENTRADA: '17,000', VL_TOT_ICMS_SUPORT_ENTR: '397,80' });
		expect(campos(texto, '1320')).toMatchObject({ CNPJ_EMIT: FORNECEDOR, UF_EMIT: 'SP', CNPJ_CPF_DEST: EMPRESA.cnpj, UF_DEST: 'PR', QTD_DEVOLVIDA: '1,000', VL_ICMS_EFET: '18,00' });
		expect(campos(texto, '1300')).toMatchObject({ QTD_TOT_SAIDA: '3,000', VL_TOT_ICMS_EFETIVO: '54,00' });
	});

	test('uma linha de devolução que abate dois itens sai uma vez só, com a soma, e quantidades quebradas fecham', () => {
		const p = comDevolucoes();
		p.compras = [compra('2026-11-03', 901, { quantidade_devolvida: 1.3333333, valor_icms: 100.01 }), compra('2026-11-05', 902, { quantidade_devolvida: 2.6666667, valor_st: 77.77 })];
		p.devolucoesCompra = [{ ...p.devolucoesCompra[0], ligacoes: [{ id_mvto: 901, quantidade: 1.3333333 }, { id_mvto: 902, quantidade: 2.6666667 }] }];
		const { texto } = arquivo([p]);
		expect(linhas(texto, '1120')).toHaveLength(1);
		expect(campos(texto, '1120')).toMatchObject({ QTD_DEVOLVIDA: '4,000', CHAVE_REF: chave(42, '2026-11-05', FORNECEDOR, 902) });
		expect(validar(texto, HOJE)).toEqual([]);
	});

	test('Fecop: indicador, alíquota somada e o valor descontado da recuperação', () => {
		const { texto, valor, fecop } = arquivo([produto({ compras: [compra('2026-11-03', 901, { valor_fcp_st: 24 })] })]);
		expect(campos(texto, '1000')).toMatchObject({ IND_FECOP: '1', ALIQ_ICMS_ITEM: '20,00', ALIQ_FECOP: '2,00' });
		expect([valor, fecop]).toEqual([93.6, 9.6]); // 4 × 25,80 = 103,20; 4 × 120 × 2% = 9,60
		expect(validar(texto, HOJE)).toEqual([]);
	});

	test('guia de recolhimento logo depois da compra', () => {
		const guia = { tipo: 'GNRE', numero: '1234567890123456', emissao: '2026-11-03', pagamento: '2026-11-04', codigo: '100099', valor: 134 };
		const { texto } = arquivo([produto({ compras: [compra('2026-11-03', 901, { responsavel: 'PROPRIO_DECLARANTE', guia })] })]);
		expect(texto).toContain('\r\n1115|1|1234567890123456|03112026|04112026|100099|134,00\r\n1300|');
		expect(validar(texto, HOJE)).toEqual([]);
	});

	test('dois produtos, substituto e valores grandes', () => {
		const outro = produto({ cod: 'P13', vendas: [venda('2026-11-14', 502, { quantidade: 1234.567 })], compras: [compra('2026-11-04', 903, { quantidade: 5000, base_st: 1234567.89, valor_icms: 98765.43 })] });
		const r = arquivo([produto(), outro], { finalidade: 'SUBSTITUTO' });
		expect(campos(r.texto, '0000').CD_FIN).toBe('1');
		expect(campos(r.texto, '9000').REG1300_ICMSST_RECUPERAR_RESSARCIR).toBe(r.valor.toFixed(2).replace('.', ','));
		expect(validar(r.texto, HOJE)).toEqual([]);
	});

	test('texto só com os caracteres do Anexo II', () => {
		expect(textoAceito(' Cabo 10 mm² "flexível" | nº 5\\ü ', 150)).toBe('Cabo 10 mm2 flexível no 5 u');
		expect(textoAceito('abc def', 4)).toBe('abc');
	});
});

describe('conferência', () => {
	/** Troca um campo do arquivo certo e devolve as regras acusadas. */
	const estragar = (reg, campo, valor, { base = [comDevolucoes()], i = 0 } = {}) => {
		const { texto } = arquivo(base);
		let k = -1;
		const novo = texto.split('\r\n').map((l) => {
			const partes = l.split('|');
			if (partes[0] !== reg || (k += 1) !== i) return l;
			partes[LEIAUTE[reg].findIndex(([c]) => c === campo) + 1] = valor;
			return partes.join('|');
		}).join('\r\n');
		expect(novo).not.toBe(texto);
		return validar(novo, HOJE).map((e) => e.regra);
	};
	const CNPJ_ERRADO = '11222333000182';
	const CHAVE_ERRADA = chave(41, '2026-11-12', EMPRESA.cnpj, 501).replace(/\d$/, (d) => (Number(d) + 1) % 10);

	test.each([
		['0000', 'COD_VERSAO', '100', 'A02-10'], ['0000', 'MES_ANO', '012027', 'A03-10'], ['0000', 'CNPJ', CNPJ_ERRADO, 'A04-10'], ['0000', 'IE', '1234567851', 'A05-10'], ['0000', 'CD_FIN', '2', 'A07-10'],
		['0000', 'OPCAO_R1300', '', 'A12-10'], ['0000', 'OPCAO_R1200', '0', 'A11-10'], ['0000', 'NOME', '', 'formato'],
		['1000', 'NCM', '00000000', 'B06-10'], ['1000', 'CEST', '', 'formato'], ['1000', 'ALIQ_FECOP', '2', 'B11-10'], ['1000', 'ALIQ_ICMS_ITEM', '0', 'B10'], ['1000', 'QTD_TOT_ENTRADA', '18', 'B12-10'], ['1000', 'QTD_TOT_SAIDA', '99', 'B13-20'], ['1000', 'QTD_TOT_SAIDA', '2', 'B13-10'], ['1000', 'DESCR_ITEM', 'Cabo "x"', 'formato'],
		['1100', 'QTD_TOT_ENTRADA', '17,5', 'D02-10'], ['1100', 'MENOR_VL_UNIT_ITEM', '1', 'D03-10'], ['1100', 'VL_BC_ICMSST_UNIT_MED', '120,02', 'D04-10'], ['1100', 'VL_TOT_ICMS_SUPORT_ENTR', '397,81', 'D05-10'], ['1100', 'VL_UNIT_MED_ICMS_SUPORT_ENTR', '23,42', 'D06-10'],
		['1110', 'DT_DOC', '03122026', 'E02-10'], ['1110', 'DT_DOC', '06112026', 'E02-20'], ['1110', 'DT_DOC', '03102026', 'E02-30'], ['1110', 'DT_DOC', '31112026', 'formato'], ['1110', 'COD_RESP_RET', '4', 'E03-10'], ['1110', 'CHAVE', CHAVE_ERRADA, 'E05-10'], ['1110', 'N_NF', '1', 'E06-10'],
		['1110', 'CNPJ_EMIT', CNPJ_ERRADO, 'E07-10'], ['1110', 'UF_EMIT', 'XX', 'E08-10'], ['1110', 'CNPJ_DEST', CNPJ_ERRADO, 'E09-10'], ['1110', 'CNPJ_DEST', FORNECEDOR, 'E09-20'], ['1110', 'UF_DEST', 'SC', 'E10-10'], ['1110', 'CFOP', '7102', 'E11-10'], ['1110', 'CFOP', '6411', 'E11-20'], ['1110', 'UNID_ITEM', 'CX', 'E13-10'],
		['1120', 'CFOP', '6102', 'E10d-20'], ['1120', 'CHAVE_REF', CHAVE_ERRADA, 'E17d-10'], ['1120', 'N_ITEM_REF', '9', 'E18d-40'], ['1120', 'DT_DOC', '21112026', 'E02d-20'],
		['1300', 'QTD_TOT_SAIDA', '4', 'H02-10'], ['1300', 'VL_TOT_ICMS_EFETIVO', '72', 'H03-10'], ['1300', 'VL_CONFRONTO_ICMS_ENTRADA', '70,30', 'H04-10'], ['1300', 'RESULT_RECUPERAR_RESSARCIR', '1', 'H05-10'], ['1300', 'APUR_FECOP_RESSARCIR', '1', 'H07-10'], ['1300', 'APUR_ICMSST_RECUPERAR_RESSARCIR', '1', 'H06-10'],
		['1310', 'DT_DOC', '12102026', 'I02-10'], ['1310', 'UF_EMIT', 'SC', 'I07-10'], ['1310', 'CNPJ_CPF_DEST', CNPJ_ERRADO, 'I08-10'], ['1310', 'UF_DEST', 'EX', 'I09-10'], ['1310', 'CFOP', '5102', 'I10-20'], ['1310', 'CFOP', '6202', 'I10-30'], ['1310', 'VL_ICMS_EFET', '0', 'I15-10'],
		['1320', 'UF_DEST', 'SP', 'I09d-10'], ['1320', 'CFOP', '6102', 'I10d-20'], ['1320', 'N_ITEM_REF', '2', 'I18d-40'],
		['1999', 'QTD_LIN', '9', 'R02-10'], ['9000', 'REG1300_ICMSST_RECUPERAR_RESSARCIR', '1', 'X04-10'], ['9000', 'REG9000_FECOP_RESSARCIR', '1', 'X07-10'], ['9999', 'QTD_LIN', '9', 'Z02-10'],
	])('%s %s = %s acusa %s', (reg, campo, valor, regra) => {
		expect(estragar(reg, campo, valor)).toContain(regra);
	});

	test('tolerância de R$ 0,01 nas médias e ICMS zero aceito na Zona Franca', () => {
		expect(estragar('1100', 'VL_BC_ICMSST_UNIT_MED', '120,01')).toEqual([]);
		expect(validar(arquivo([produto({ vendas: [venda('2026-11-12', 501, { cfop: '6110', icms_destacado: 0 })] })]).texto, HOJE)).toEqual([]);
	});

	test('mesma nota e item em dois registros; produto repetido; CPF do cliente aceito', () => {
		const regras = validar(arquivo([produto(), produto()]).texto, HOJE).map((e) => e.regra);
		expect(regras).toEqual(expect.arrayContaining(['A99-10', 'B03-20']));
		expect(validar(arquivo([produto({ vendas: [venda('2026-11-12', 501, { doc_dest: '52998224725' })] })]).texto, HOJE)).toEqual([]);
	});

	test('estrutura: registro desconhecido, fora de ordem, campo a mais e quebra de linha', () => {
		const { texto } = arquivo();
		const regra = (t) => validar(t, HOJE)[0].mensagem;
		expect(regra(texto.replace('\r\n1100|', '\r\n1200|'))).toMatch(/não previsto/);
		expect(regra(texto.replace(/\r\n1300\|[^\r]*/, ''))).toMatch(/fora de ordem/);
		expect(regra(texto.replace('9999|10', '9999|10|'))).toMatch(/são 2 campos e há 3/);
		expect(regra(texto.replace(/\r\n/g, '\n'))).toMatch(/CR e LF/);
		expect(regra('')).toBeTruthy();
	});

	test('a mensagem diz o produto, a nota e o que fazer', () => {
		expect(validar(arquivo([produto({ cest: '' })]).texto, HOJE)).toEqual([{ linha: 2, registro: '1000', regra: 'formato', mensagem: 'Produto P12: campo CEST não preenchido (informe no cadastro do produto)' }]);
		expect(validar(arquivo([produto({ vendas: [venda('2026-11-12', 501, { chave: '' })] })]).texto, HOJE)[0].mensagem).toBe('Produto P12, nota 501, item 1: campo CHAVE não preenchido (só NF-e entra no arquivo)');
	});
});

test('inscrição estadual do Paraná', () => {
	expect(iePrValida('1234567850')).toBe(true);
	['1234567851', '1234567860', '0000000000', '123456785', '12345678-50'].forEach((ie) => expect(iePrValida(ie)).toBe(false));
});

test('CST do lançamento sem a origem; alíquota da última compra sem o erro de centavos', () => {
	expect(['060', '60', '0500', '500', '102', '110', '100', '200', '900', ''].map(cstDoLancamento)).toEqual(['60', '60', '500', '500', '102', '10', '00', '00', '900', '']);
	expect(aliquotaInterna([{ data: '2026-11-01', aliquota_st: 19.49 }, { data: '2026-10-01', aliquota_st: 12 }])).toBe(19.5);
	expect(aliquotaInterna([{ data: '2026-11-01', aliquota_st: 8.8 }])).toBe(8.8);
	expect(aliquotaInterna([])).toBe(0);
});

describe('ICMS ST médio do estoque (H030)', () => {
	const { mediaDasCompras } = require('../../services/contabil/ressarcimento_st/estoque');
	const compra = (quantidade, icms, st, base, x = {}) => ({ numero: 1, quantidade, valores: { origem: 'NOTA', valor_icms: icms, valor_st: st, base_st: base, valor_fcp_st: 0, ...x } });

	test('média ponderada com 6 casas', () => {
		expect(mediaDasCompras([compra(10, 120, 153, 1400), compra(20, 100, 50, 1000, { valor_fcp_st: 10 })], true)).toEqual({ icms: 7.333333, base_st: 80, st: 6.766667, fcp: 0.333333, cobre: true, semValor: [], semNenhum: false });
	});
	test('compra sem valor fica fora da conta e é apontada', () => {
		expect(mediaDasCompras([compra(10, 120, 153, 1400), compra(5, 0, 0, 0, { origem: 'PENDENTE' })], false)).toMatchObject({ icms: 12, semValor: [1], semNenhum: false, cobre: false });
		expect(mediaDasCompras([{ numero: 7, quantidade: 5, valores: null }], true)).toMatchObject({ icms: 0, semValor: [7], semNenhum: true });
	});
});
