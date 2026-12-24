/*
 * Testes do motor do SPED PIS/COFINS (motor.js, documentos.js, blocos.js, bloco0.js, contas.js e validacao.js) sem banco: as
 * notas entram por ctx.dados e os cadastros são respondidos por mock. Todos os dados são inventados.
 *   - separação A100, C100 (C120, C170, C175), C500, D100 e D500; o que fica de fora e por quê;
 *   - soma dos filhos igual ao documento; cadastros por estabelecimento (0140); 0110 e 0111; contas (0500);
 *   - lucro presumido, duas filiais, frete marcado, natureza trocada e validação prévia.
 * Rodar: npx jest test/sped_contribuicoes/motor
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo',
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));

const principal = require('../../databases/sq_principal');
const motor = require('../../services/sped_contribuicoes/motor');
const validacao = require('../../services/sped_contribuicoes/validacao');
const leitura = require('../../services/sped_contribuicoes/leitura');
const leiaute = require('../../services/sped_contribuicoes/leiaute');
const { digitoChave } = (() => ({
	digitoChave(c43) { let s = 0; let p = 2; for (let i = 42; i >= 0; i--) { s += Number(c43[i]) * p; p = p === 9 ? 2 : p + 1; } const r = 11 - (s % 11); return r > 9 ? 0 : r; },
}))();
const chave = (modelo, numero) => { const c = `35260911222333000181${modelo}001${String(numero).padStart(9, '0')}1${String(numero).padStart(8, '0')}`; return c + digitoChave(c); };

const EMPRESA = {
	FILIAL: 1, RAZAO_SOCIAL: 'Indústria Teste Ltda', CNPJ: '11.222.333/0001-81', INSCRICAO: '9012345678', ESTADO: 'PR', COD_CIDADE_IBGE: 4115200, CMC: '123', SUFRAMA: '', CNAE: '2511000',
	REGIME_TRIBUT: 'N', LUCRO: 'R', NOME_CON: 'Contador', CPF_CON: '529.982.247-25', CRC_CON: 'PR0123456', CNPJ_CON: '', CEP_CON: '87000000', END_CON: 'Rua B', NUM_CON: '1', COM_CON: '',
	BAI_CON: 'Centro', TEL_CON: '4432222222', FAX_CON: '', EMA_CON: 'c@x.com', COD_CIDCON_IBGE: '4115200',
};
const FILIAL2 = { ...EMPRESA, FILIAL: 2, CNPJ: '11.222.333/0002-62' };
const pessoa = (CODIGO, extra) => ({ CODIGO, NOME: `Pessoa ${CODIGO}`, FIS_JUR: 'J', DOC: '11444777000161', IE: '', SUFRAMA: '', PAIS: '1058', ESTADO: 'PR', COD_CIDADE_IBGE: 4115200, ENDERECO: 'Rua C', NUMERO: '1', COMPLEMENTO: '', BAIRRO: 'B', ...extra });
const CONTAS = [
	{ CODIGO: 50, NOME: 'Receita de vendas', ANA_SIN: 'A', NIVEL: 3, COD_CONTABIL: '3.01.01', TIPO_CONTA: 'R', DATA_CADASTRO: '2020-01-01', DATA_ALTERACAO: '0000-00-00' },
	{ CODIGO: 60, NOME: 'Compras', ANA_SIN: 'A', NIVEL: 3, COD_CONTABIL: '4.01.01', TIPO_CONTA: 'R', DATA_CADASTRO: '0000-00-00', DATA_ALTERACAO: '0000-00-00' },
	{ CODIGO: 61, NOME: 'Energia', ANA_SIN: 'A', NIVEL: 3, COD_CONTABIL: '4.02.01', TIPO_CONTA: 'R', DATA_CADASTRO: '2020-01-01', DATA_ALTERACAO: '2021-02-03' },
];
function responder(sql, { replacements = {} } = {}) {
	const lote = (replacements.lote || []).map(Number);
	const do_ = (lista) => lista.filter((x) => lote.includes(x.CODIGO));
	if (/cad_clie/.test(sql)) return do_([pessoa(1), pessoa(2)]);
	if (/cad_forn/.test(sql)) return do_([pessoa(7), pessoa(8)]);
	if (/FROM demo_publico\.cad_prod/.test(sql)) return do_([10, 11].map((CODIGO) => ({ CODIGO, DESCRICAO: `Produto ${CODIGO}`, TIPO: 0, TIPO_ITEM_SPED: null, CEST: '', NCM: '73181500', EX: '' })));
	if (/unid_prod U LEFT JOIN/.test(sql)) return lote.map((PRODUTO) => ({ PRODUTO, ITEM: 1, SIGLA: 'UN', FATOR_QTDE: 1, FATOR_VAL: 1, PADR_ENT: 'S', CODIGO_BARRAS: '', DESCRICAO: 'UN' }));
	if (/cad_serv/.test(sql)) return do_([{ CODIGO: 3, APLICACAO: 'Serviço de corte', COD_LISTA: '1401' }]);
	if (/plano_contabil/.test(sql)) return do_(CONTAS);
	return [];
}
beforeEach(() => { principal.query.mockReset(); principal.query.mockImplementation(async (sql, o) => responder(sql, o)); });

let codigo;
beforeEach(() => { codigo = 100; });
const tributos = (cst, base, real = true) => { const [p, c] = real ? [1.65, 7.6] : [0.65, 3]; const v = (a) => Math.round(base * a) / 100; return { CST_PIS: cst, CST_COFINS: cst, BASE_PIS: base, ALIQ_PIS: p, VALOR_PIS: v(p), BASE_COFINS: base, ALIQ_COFINS: c, VALOR_COFINS: v(c) }; };
const produto = (ITEM, CFOP, total, imposto, extra = {}) => ({ ITEM, PRODUTO: 10, CFOP, SIGLA: 'UN', FATOR_QTDE: 1, QUANTIDADE: 2, TOTAL: total, VALOR_DESCONTO: 0, FRETE: 0, SEGURO: 0, OUTRAS_DESP: 0, CST: '000', BASE_ICMS: 0, ALIQ_ICMS: 0, VALOR_ICMS: 0, ...imposto, ...extra });
const servico = (ITEM, CFOP, total, imposto, extra = {}) => ({ ITEM, SERVICO: 3, CFOP, QUANTIDADE: 1, TOTAL: total, VALOR_DESCONTO: 0, ...imposto, ...extra });
function nota(MODELO, ENT_SAI, { itens = [], servicos = [], ...extra }) {
	codigo++;
	const entrada = ENT_SAI === 'E';
	return {
		CODIGO: codigo, NUMERO_NF: codigo, MODELO, ENT_SAI, ORIGEM: entrada ? 'T' : 'P', SITUACAO_NFE: entrada ? 'N' : 'T', CANCELADA: 'N', TIPO_TRANS: entrada ? 'C' : 'V', TRANSACAO: entrada ? 20 : 10,
		NOME_TRANSACAO: entrada ? 'Compra' : 'Venda', NATUREZA_CREDITO: '13', CLI_FOR: entrada ? 'F' : 'C', CODIGO_CLI_FOR: entrada ? 7 : 1, ESTADO_CLI_FOR: 'PR', SERIE_FISCAL: '1',
		CHAVE_NFE: ['55', '57', '65', '66'].includes(MODELO) ? chave(MODELO, codigo) : '', FORMA_PAGAMENTO: 1, PRAZO_MEDIO: 0, DATA_EMISSAO: '2026-09-10', DATA_SAIDA_ENTRADA: '2026-09-10', FRETE: 'C',
		CFOP: (itens[0] || servicos[0] || {}).CFOP || '', TOTAL_NF: [...itens, ...servicos].reduce((s, i) => s + i.TOTAL - i.VALOR_DESCONTO, 0), VALOR_ICMS: 0, BASE_ICMS: 0, PIS_SUBTR: 0, COFINS_SUBTR: 0, ISSQN: 0,
		itens, servicos, dis: [], ...extra,
	};
}
const CONTAS_OK = { receita: 50, credito: 60, cfop: { 1252: 61 } };
const ctx = (notas, opcoes = {}, outros = {}) => {
	const estabelecimentos = outros.estabelecimentos || [{ empresa: { ...EMPRESA, ...outros.empresa }, notas, ctes: outros.ctes || [] }];
	return { filial: 1, ano: 2026, mes: 9, leiaute: leiaute.doArquivo('006'), dados: { matriz: estabelecimentos[0].empresa, estabelecimentos }, opcoes: { contas: CONTAS_OK, ...opcoes }, pendentes: { 1: { notas: 0, ctes: 0, noEspelho: 1 }, 2: { notas: 0, ctes: 0, noEspelho: 0 } } ,
		informados: { contas: {}, lancamentos: [], naturezas: [{ CST: '08', NCM: '', NATUREZA: '001' }], creditos: { arquivo: '2026-08-01', linhas: [] }, ...outros.informados } };
};
const porReg = (r, reg) => r.registros.filter((x) => x.REG === reg);
const textos = (lista) => lista.map((x) => x.mensagem).join(' | ');

test('lucro real: cada nota no registro dela, somas iguais e arquivo sem erros', async () => {
	const venda = nota('55', 'S', { itens: [produto(1, '5102', 1000, tributos('01', 900), { VALOR_DESCONTO: 100, BASE_ICMS: 900, ALIQ_ICMS: 18, VALOR_ICMS: 162 }), produto(2, '7102', 500, tributos('08', 0))] });
	const compra = nota('55', 'E', { itens: [produto(1, '1102', 200, tributos('50', 200)), produto(2, '1949', 10, { CST_PIS: '98', CST_COFINS: '98' }, { PRODUTO: 11 })] });
	const tomado = nota('99', 'E', { servicos: [servico(1, '1933', 300, tributos('50', 300))] });
	const luz = nota('66', 'E', { itens: [produto(1, '1252', 400, tributos('50', 400))] });
	const fone = nota('22', 'E', { servicos: [servico(1, '1303', 100, tributos('50', 100))] });
	const frete = nota('57', 'E', { servicos: [servico(1, '1353', 80, tributos('50', 80))], NATUREZA_CREDITO: '07' });
	const remessa = nota('55', 'S', { itens: [produto(1, '5901', 50, { CST_PIS: '49', CST_COFINS: '49' })], TIPO_TRANS: 'R' });
	const r = await motor.gerar(ctx([venda, compra, tomado, luz, fone, frete, remessa]));
	expect(r.erros).toEqual([]);
	expect(r.bloqueios).toEqual([]);
	expect(r.completo).toBe(true);
	expect(r.resumo.documentos).toEqual({ A100: 1, C100: 2, C500: 1, D100: 1, D500: 1 });
	expect(r.resumo.excluidas).toEqual({ 'sem receita nem crédito': 1 });

	const [c100Venda] = porReg(r, 'C100');
	expect(c100Venda).toMatchObject({ IND_OPER: '1', VL_MERC: 1500, VL_DESC: 100, VL_PIS: 14.85, VL_COFINS: 68.4, VL_ICMS: 162 });
	const itens = porReg(r, 'C170');
	expect(itens).toHaveLength(4); // a nota vai inteira, com o item sem crédito
	expect(itens.map((i) => i.COD_CTA)).toEqual(['3.01.01', '3.01.01', '4.01.01', '4.01.01']);
	expect(porReg(r, 'A170')[0]).toMatchObject({ NAT_BC_CRED: '03', IND_ORIG_CRED: '0', COD_ITEM: 'S3' });
	expect(porReg(r, 'C501')[0]).toMatchObject({ NAT_BC_CRED: '04', VL_PIS: 6.6, COD_CTA: '4.02.01' });
	expect(porReg(r, 'D101')[0]).toMatchObject({ IND_NAT_FRT: '0', NAT_BC_CRED: '07', VL_PIS: 1.32 });
	expect(porReg(r, 'D501')[0]).toMatchObject({ NAT_BC_CRED: '13' });

	expect(porReg(r, '0110')[0]).toMatchObject({ COD_INC_TRIB: '1', IND_APRO_CRED: '2', IND_REG_CUM: '' });
	expect(porReg(r, '0111')[0]).toMatchObject({ REC_BRU_NCUM_TRIB_MI: 900, REC_BRU_NCUM_EXP: 500, REC_BRU_TOTAL: 1400 });
	expect(porReg(r, '0190')[0].DESCR).toBe('UNIDADE UN');
	expect(porReg(r, '0400').map((x) => x.COD_NAT)).toEqual(['10', '20']);
	// 0500: data zerada do plano vira a do cadastro ou o início do período
	expect(porReg(r, '0500').map((x) => [x.COD_CTA, x.DT_ALT])).toEqual([['3.01.01', '2020-01-01'], ['4.01.01', '2026-09-01'], ['4.02.01', '2021-02-03']]);
	// blocos na ordem; sem lançamentos, F e I saem vazios
	expect(r.texto.split('\r\n').filter((l) => /^\|[0A-Z1]001\|/.test(l))).toEqual(['|0001|0|', '|A001|0|', '|C001|0|', '|D001|0|', '|F001|1|', '|I001|1|', '|M001|0|', '|1001|0|']);
});

test('o que fica de fora: cancelada, não transmitida, sem itens e modelo não montado', async () => {
	const linha = () => [produto(1, '5102', 100, tributos('01', 100))];
	const r = await motor.gerar(ctx([
		nota('55', 'S', { itens: linha(), CANCELADA: 'S' }), nota('55', 'S', { itens: linha(), SITUACAO_NFE: 'N' }), nota('55', 'E', {}),
		nota('62', 'S', { itens: linha() }), nota('62', 'E', { itens: [produto(1, '1303', 100, tributos('50', 100))] }),
	], {}, { ctes: [{ SITUACAO_CTE: 'T' }, { SITUACAO_CTE: 'C' }] }));
	expect(r.resumo.excluidas).toEqual({ cancelada: 1, 'própria não transmitida': 1, 'sem itens': 1, 'modelo 62 não montado': 2 });
	expect(textos(r.bloqueios)).toMatch(/Receita em documento de modelo 62/);
	expect(textos(r.bloqueios)).toMatch(/CT-e emitidos/);
	expect(textos(r.avisos)).toMatch(/Crédito em documento de modelo 62/);
	expect(porReg(r, 'C100')).toEqual([]);
});

test('frete sem PIS/COFINS: só entra marcado, com a base sem o ICMS', async () => {
	const cte = () => nota('57', 'E', { CFOP: '1.352', TOTAL_NF: 1000, VALOR_ICMS: 120, BASE_ICMS: 1000 });
	const fora = await motor.gerar(ctx([cte()]));
	expect(fora.resumo.fretesSemCredito).toEqual([expect.objectContaining({ codigo: 101, total: 1000, icms: 120 })]);
	expect(porReg(fora, 'D100')).toEqual([]);
	codigo = 100;
	const dentro = await motor.gerar(ctx([cte()], { fretes: { 101: { indNatFrt: '0' } } }));
	expect(dentro.erros).toEqual([]);
	expect(porReg(dentro, 'D101')[0]).toMatchObject({ IND_NAT_FRT: '0', NAT_BC_CRED: '07', VL_ITEM: 1000, VL_BC_PIS: 880, VL_PIS: 14.52 });
	expect(porReg(dentro, 'D105')[0]).toMatchObject({ VL_COFINS: 66.88 });
});

test('NFC-e resumida no C175, sem participante e sem 0200', async () => {
	const r = await motor.gerar(ctx([nota('65', 'S', { itens: [produto(1, '5102', 10, tributos('01', 10)), produto(2, '5102', 20, tributos('01', 20)), produto(3, '5405', 5, tributos('04', 0))] })]));
	expect(r.erros).toEqual([]);
	expect(porReg(r, 'C100')[0]).toMatchObject({ COD_PART: '', VL_PIS: '' });
	expect(porReg(r, 'C175').map((x) => [x.CFOP, x.VL_OPR, x.VL_BC_PIS, x.VL_PIS])).toEqual([['5102', 30, 30, 0.5], ['5405', 5, 0, 0]]);
	expect(porReg(r, '0200')).toEqual([]);
	expect(r.resumo.receitaBruta).toMatchObject({ tributada: 30, naoTributada: 5 });
});

test('importação leva o C120 da DI; sem DI bloqueia', async () => {
	const importada = (dis) => nota('55', 'E', { ORIGEM: 'P', SITUACAO_NFE: 'T', dis, itens: [produto(1, '3101', 1000, tributos('50', 1000))] });
	const com = await motor.gerar(ctx([importada([{ DOCUMENTO: '2612345678', ITEM: 1 }])]));
	expect(com.erros).toEqual([]);
	expect(porReg(com, 'C120')).toEqual([expect.objectContaining({ COD_DOC_IMP: '0', NUM_DOC_IMP: '2612345678', VL_PIS_IMP: 16.5, VL_COFINS_IMP: 76 })]);
	const sem = await motor.gerar(ctx([importada([])]));
	expect(textos(sem.bloqueios)).toMatch(/sem o número da DI/);
});

test('devoluções: a de compra vira estorno e a de venda, crédito; as duas ficam no resumo', async () => {
	const deCompra = nota('55', 'S', { TIPO_TRANS: 'D', CLI_FOR: 'F', CODIGO_CLI_FOR: 7, itens: [produto(1, '5202', 100, tributos('50', 100))] });
	const deVenda = nota('55', 'E', { ORIGEM: 'P', SITUACAO_NFE: 'T', CLI_FOR: 'C', CODIGO_CLI_FOR: 1, itens: [produto(1, '1202', 60, tributos('50', 60))] });
	const r = await motor.gerar(ctx([deCompra, deVenda]));
	expect(r.erros).toEqual([]);
	expect(porReg(r, 'C170').map((i) => [i.CFOP, i.CST_PIS, i.VL_PIS])).toEqual([['5202', '49', 0], ['1202', '50', 0.99]]);
	expect(r.resumo.devolucoesCompra).toEqual([expect.objectContaining({ bcPis: 100, pis: 1.65 })]);
	expect(r.resumo.creditos['50|12']).toMatchObject({ bcPis: 60 });
	expect(r.resumo.receitaBruta.tributada).toBe(0);
});

test('lucro presumido: sem 0111, sem crédito, devolução de venda com CST 98', async () => {
	const venda = nota('55', 'S', { itens: [produto(1, '5102', 1000, tributos('01', 1000, false))] });
	const compra = nota('55', 'E', { itens: [produto(1, '1102', 200, { CST_PIS: '70', CST_COFINS: '70' })] });
	const devolucao = nota('55', 'E', { itens: [produto(1, '1202', 100, { CST_PIS: '98', CST_COFINS: '98' })] });
	const r = await motor.gerar(ctx([venda, compra, devolucao], { contas: {}, dispensaEcd: true }, { empresa: { LUCRO: 'P' } }));
	expect(r.erros).toEqual([]);
	expect(r.bloqueios).toEqual([]);
	expect(porReg(r, '0110')[0]).toMatchObject({ COD_INC_TRIB: '2', IND_APRO_CRED: '', IND_REG_CUM: '9' });
	expect(porReg(r, '0111')).toEqual([]);
	expect(porReg(r, 'C170').map((i) => [i.CST_PIS, i.VL_PIS])).toEqual([['01', 6.5], ['98', 0]]);
	expect(porReg(r, 'C170')[0].COD_CTA).toMatch(/^Dispensa de ECD/);
	expect(r.resumo.devolucoesVenda).toHaveLength(1);
	expect(r.resumo.receitaBruta.cumulativa).toBe(1000);
});

test('duas filiais: um arquivo, cada uma com o 0140 e os cadastros dela; filial sem movimento não sai', async () => {
	const a = nota('55', 'S', { itens: [produto(1, '5102', 100, tributos('01', 100))] });
	const b = nota('55', 'S', { CODIGO_CLI_FOR: 2, itens: [produto(1, '5102', 50, tributos('01', 50), { PRODUTO: 11 })] });
	const r = await motor.gerar(ctx([], {}, { estabelecimentos: [{ empresa: EMPRESA, notas: [a], ctes: [] }, { empresa: FILIAL2, notas: [b], ctes: [] }] }));
	expect(r.erros).toEqual([]);
	expect(r.registros.filter((x) => ['0140', '0150', '0200'].includes(x.REG)).map((x) => x.CNPJ && x.REG === '0140' ? x.CNPJ : x.COD_PART || x.COD_ITEM)).toEqual(['11222333000181', 'C1', 'P10', '11222333000262', 'C2', 'P11']);
	expect(porReg(r, 'C010').map((x) => x.CNPJ)).toEqual(['11222333000181', '11222333000262']);
	expect(porReg(r, '0111')[0].REC_BRU_TOTAL).toBe(150);
	const vazia = await motor.gerar(ctx([], {}, { estabelecimentos: [{ empresa: EMPRESA, notas: [a], ctes: [] }, { empresa: { ...FILIAL2, LUCRO: 'P' }, notas: [], ctes: [] }] }));
	expect(porReg(vazia, '0140')).toHaveLength(1);
	expect(textos(vazia.bloqueios)).toMatch(/regime tributário diferente/);
});

test('opções: natureza trocada, conta por CFOP, conta que falta e retificadora sem recibo', async () => {
	const tomado = nota('99', 'E', { servicos: [servico(1, '1933', 300, tributos('50', 300))] });
	const r = await motor.gerar(ctx([tomado], { naturezas: { '101|1': '05' }, contas: { receita: 50 }, finalidade: '1' }));
	expect(porReg(r, 'A170')[0].NAT_BC_CRED).toBe('05');
	expect(textos(r.bloqueios)).toMatch(/Falta a conta contábil das compras/);
	expect(textos(r.bloqueios)).toMatch(/sem o número do recibo/);
	const certo = await motor.gerar(ctx([tomado], { contas: { cfop: { 1933: 61 } }, finalidade: '1', reciboAnterior: 'A'.repeat(41) }));
	expect(porReg(certo, 'A170')[0].COD_CTA).toBe('4.02.01');
	expect(certo.bloqueios).toEqual([]);
	expect(porReg(certo, '0000')[0]).toMatchObject({ TIPO_ESCRIT: '1', NOME: 'Industria Teste Ltda' });
});

test('empresa do Simples e sem tipo de lucro bloqueiam', async () => {
	expect(textos((await motor.gerar(ctx([], {}, { empresa: { REGIME_TRIBUT: 'S' } }))).bloqueios)).toMatch(/Simples Nacional/);
	expect(textos((await motor.gerar(ctx([], {}, { empresa: { LUCRO: '' } }))).bloqueios)).toMatch(/sem o tipo de lucro/);
});

/* ---------------------------------------------------------------- blocos F, M e 1 no arquivo */

const lancamento = (TIPO, extra) => ({ FILIAL: 1, TIPO, COMPETENCIA: '2026-09-01', COMPETENCIA_FIM: null, DATA_OPERACAO: null, DESCRICAO: `Lançamento ${TIPO}`, VALOR: 0, VALOR_EXCLUIDO: 0, RECEITA_BRUTA: 'N', CUMULATIVO: 'N', IMPORTADO: 'N', ...extra });
const ALIQUOTAS = { ALIQUOTA_PIS: 1.65, ALIQUOTA_COFINS: 7.6 };

test('lançamentos no bloco F, apuração e saldo de créditos no arquivo', async () => {
	const venda = nota('55', 'S', { itens: [produto(1, '5102', 10000, tributos('01', 10000)), produto(2, '7102', 500, tributos('08', 0))] });
	const compra = nota('55', 'E', { itens: [produto(1, '1102', 2000, tributos('50', 2000))] });
	const lancamentos = [
		lancamento('OUTRA_OPERACAO', { CST: '50', VALOR: 1000, BASE_PIS: 1000, BASE_COFINS: 1000, ...ALIQUOTAS, NATUREZA_CREDITO: '05', PARTICIPANTE_TIPO: 'FORNECEDOR', PARTICIPANTE: 8, CONTA: 61, DESCRICAO: 'Aluguel do prédio' }),
		lancamento('OUTRA_OPERACAO', { CST: '02', VALOR: 300, BASE_PIS: 300, BASE_COFINS: 300, ALIQUOTA_PIS: 0.65, ALIQUOTA_COFINS: 4, DESCRICAO: 'Juros recebidos' }),
		lancamento('DEPRECIACAO', { CST: '50', VALOR: 500, VALOR_EXCLUIDO: 100, ...ALIQUOTAS, BEM: 'MAQUINA', UTILIZACAO: 'PRODUCAO', NATUREZA_CREDITO: '09' }),
		lancamento('AQUISICAO_IMOBILIZADO', { CST: '50', VALOR: 1000, ...ALIQUOTAS, BEM: 'EQUIPAMENTO', UTILIZACAO: 'PRODUCAO', PARCELAS: 3, MES_AQUISICAO: '2026-07-01', COMPETENCIA: '2026-07-01' }),
		lancamento('RETENCAO', { NATUREZA_RETENCAO: 'EMPRESA_PRIVADA', CODIGO_RECEITA: '5952', CNPJ: '11444777000161', VALOR: 1000, VALOR_PIS: 6.5, VALOR_COFINS: 30 }),
		lancamento('DEDUCAO', { ORIGEM_DEDUCAO: 'OUTRA', CNPJ: '11444777000161', VALOR_PIS: 1, VALOR_COFINS: 2 }),
		lancamento('DEDUCAO', { ORIGEM_DEDUCAO: 'OUTRA', CNPJ: '11444777000161', VALOR_PIS: 2, VALOR_COFINS: 3 }),
	];
	const anterior = (tributo, saldo) => ({ origem: '2026-08-01', tributo, codigo: '101', apurado: 30, descontado: 30 - saldo, ressarcido: 0, compensado: 0, outros: 0, saldo });
	const r = await motor.gerar(ctx([venda, compra], {}, { informados: { lancamentos, creditos: { arquivo: '2026-08-01', linhas: [anterior('PIS', 10), anterior('COFINS', 20)] } } }));
	expect(r.erros).toEqual([]);
	expect(r.bloqueios).toEqual([]);
	expect(r.texto.split('\r\n').filter((l) => /^\|[FM1]001\|/.test(l))).toEqual(['|F001|0|', '|M001|0|', '|1001|0|']);
	expect(porReg(r, 'F100')).toMatchObject([{ IND_OPER: '0', COD_PART: 'F8', NAT_BC_CRED: '05', COD_CTA: '4.02.01', VL_PIS: 16.5 }, { IND_OPER: '1', COD_CTA: '3.01.01', VL_PIS: 1.95, VL_COFINS: 12 }]);
	expect(porReg(r, 'F120')[0]).toMatchObject({ IDENT_BEM_IMOB: '04', VL_BC_PIS: 400, VL_PIS: 6.6 });
	expect(porReg(r, 'F130')[0]).toMatchObject({ MES_OPER_AQUIS: '072026', IND_NR_PARC: '9', VL_BC_CRED: 1000, VL_BC_PIS: 333.34 }); // última parcela leva o resíduo
	expect(porReg(r, 'F700')).toMatchObject([{ VL_DED_PIS: 3, VL_DED_COFINS: 5 }]);
	expect(porReg(r, '0150').map((x) => x.COD_PART)).toContain('F8');
	expect(porReg(r, '0110')[0].COD_TIPO_CONT).toBe('2');
	expect(porReg(r, '0111')[0].REC_BRU_TOTAL).toBe(10500); // os juros ficam fora do rateio
	// PIS: 165,00 + 1,95; créditos de (2000 + 1000 + 400 + 333,34) x 1,65% = 61,60
	expect(porReg(r, 'M100')).toMatchObject([{ COD_CRED: '101', VL_BC_PIS: 3733.34, VL_CRED: 61.6, VL_CRED_DESC: 61.6, IND_DESC_CRED: '0', SLD_CRED: 0 }]);
	expect(porReg(r, 'M105').map((x) => [x.NAT_BC_CRED, x.VL_BC_PIS])).toEqual([['01', 2000], ['05', 1000], ['09', 400], ['10', 333.34]]);
	expect(porReg(r, 'M210').map((x) => [x.COD_CONT, x.VL_BC_CONT, x.VL_CONT_PER])).toEqual([['01', 10000, 165], ['02', 300, 1.95]]);
	expect(porReg(r, 'M200')[0]).toMatchObject({ VL_TOT_CONT_NC_PER: 166.95, VL_TOT_CRED_DESC_ANT: 10, VL_TOT_CRED_DESC: 61.6, VL_TOT_CONT_NC_DEV: 95.35, VL_RET_NC: 6.5, VL_OUT_DED_NC: 3, VL_CONT_NC_REC: 85.85, VL_TOT_CONT_REC: 85.85 });
	expect(porReg(r, 'M205')).toMatchObject([{ NUM_CAMPO: '08', COD_REC: '691201', VL_DEBITO: 85.85 }]);
	expect(porReg(r, 'M410')).toMatchObject([{ NAT_REC: '001', VL_REC: 500 }]);
	expect(porReg(r, 'M800')).toMatchObject([{ CST_COFINS: '08', VL_TOT_REC: 500 }]);
	expect(porReg(r, '1100')).toMatchObject([{ PER_APU_CRED: '082026', SD_CRED_DISP_EFD: 10, VL_CRED_DESC_EFD: 10, SLD_CRED_FIM: 0 }]);
	expect(r.saldos).toHaveLength(2);
});

test('lucro presumido: devolução de venda reduz a base e crédito digitado não entra', async () => {
	const imposto = tributos('01', 1000, false);
	const venda = nota('55', 'S', { itens: [produto(1, '5102', 1000, imposto)] });
	const devolucao = nota('55', 'E', { itens: [produto(1, '1202', 200, { ...tributos('01', 200, false), CST_PIS: '98', CST_COFINS: '98' })] });
	const r = await motor.gerar(ctx([venda, devolucao], {}, { empresa: { LUCRO: 'P' }, informados: { creditos: { arquivo: null, linhas: [] }, lancamentos: [lancamento('DEPRECIACAO', { CST: '50', VALOR: 500, ...ALIQUOTAS })] } }));
	expect(r.erros).toEqual([]);
	expect(r.bloqueios).toEqual([]);
	expect(porReg(r, 'F120')).toEqual([]);
	expect(textos(r.avisos)).toMatch(/lucro presumido: o regime cumulativo não tem crédito/);
	expect(porReg(r, 'M210')[0]).toMatchObject({ COD_CONT: '51', VL_BC_CONT: 1000, VL_AJUS_REDUC_BC_PIS: 200, VL_BC_CONT_AJUS: 800, VL_CONT_PER: 5.2 });
	expect(porReg(r, 'M215')[0]).toMatchObject({ IND_AJ_BC: '0', VL_AJ_BC: 200, COD_AJ_BC: '02', CNPJ: '11222333000181', COD_CTA: '3.01.01' });
	expect(porReg(r, 'M605')).toMatchObject([{ NUM_CAMPO: '12', COD_REC: '217201', VL_DEBITO: 24 }]);
	expect(porReg(r, 'M100')).toEqual([]);
});

describe('validação prévia', () => {
	const venda = (extra) => nota('55', 'S', { itens: [produto(1, '5102', 100, tributos('01', 100))], ...extra });

	test('período certo passa sem bloqueio', async () => {
		const v = await validacao.validar(ctx([venda()]));
		expect(v.bloqueios).toEqual([]);
		expect(v.avisos).toEqual([]);
	});

	test('espelho pendente, chave inválida, documento repetido, CFOP trocado e data inválida bloqueiam', async () => {
		const primeira = venda();
		const repetida = { ...primeira, CODIGO: 999 };
		const compra = (extra) => nota('55', 'E', { itens: [produto(1, '5102', 10, tributos('50', 10))], ...extra });
		const c = ctx([primeira, repetida, venda({ CHAVE_NFE: '1'.repeat(44) }), venda({ CHAVE_NFE: '' }), compra(), compra({ CODIGO_CLI_FOR: 0, DATA_EMISSAO: '0226-09-11' })]);
		c.pendentes[1].notas = 2;
		const { bloqueios } = await validacao.validar(c);
		const t = textos(bloqueios);
		for (const m of [/não sincronizado/, /dígito verificador/, /sem a chave/, /Documento repetido/, /CFOP de saída numa nota de entrada/, /data inválida/]) expect(t).toMatch(m);
	});

	test('valor zerado no item e uso e consumo viram avisos; o total vai no resumo', async () => {
		const v = await validacao.validar(ctx([nota('55', 'E', { itens: [produto(1, '1124', 1000, { ...tributos('50', 1000), VALOR_PIS: 0, VALOR_COFINS: 0 }), produto(2, '1556', 10, tributos('50', 10)), produto(3, '1551', 10, tributos('50', 10))] })]));
		expect(v.bloqueios).toEqual([]);
		const t = textos(v.avisos);
		for (const m of [/zerado na nota/, /uso e consumo/, /imobilizado com CST de crédito/]) expect(t).toMatch(m);
		expect(v.resultado.resumo.valorZerado).toEqual({ itens: 1, pis: 16.5, cofins: 76 });
	});
});

test('leitura: estabelecimentos da mesma raiz do CNPJ, matriz primeiro, e só SELECT', async () => {
	const sqls = [];
	principal.query.mockImplementation(async (sql) => { sqls.push(sql); return /principal\.empresas/.test(sql) ? [{ ...FILIAL2 }, { ...EMPRESA }, { ...EMPRESA, FILIAL: 3, CNPJ: '99.888.777/0001-00' }] : []; });
	const d = await leitura.ler({ filial: 2, dtIni: '2026-09-01', dtFin: '2026-09-30' });
	expect(d.estabelecimentos.map((e) => e.empresa.FILIAL)).toEqual([1, 2]);
	expect(d.matriz.FILIAL).toBe(1);
	expect(sqls.every((s) => /^\s*SELECT/.test(s))).toBe(true);
	await expect(leitura.ler({ filial: 9, dtIni: '2026-09-01', dtFin: '2026-09-30' })).rejects.toThrow('não encontrada');
});

describe('estoque de abertura da CBS (F150)', () => {
	const nacional = { descricao_estoque: 'CUMULATIVO_NACIONAL', valor_estoque: 1500, valor_base: 1200, valor_pis: 19.8, valor_cofins: 91.2 };
	const pedido = (estoque, outros = {}) => ({ ...ctx([], {}, { empresa: { LUCRO: 'P' }, ...outros, informados: { creditos: { arquivo: '2026-12-01', linhas: [] }, ...outros.informados } }), ano: 2027, mes: 1, leiaute: leiaute.comEstoque('006'), estoque });
	const fechado = (linhas) => ({ id: 9, fechado: true, fechado_em: '2027-01-05 10:00:00', linhas });

	test('sai debaixo do F010 da matriz no lucro presumido e não entra na apuração', async () => {
		const r = await motor.gerar(pedido(fechado([nacional])));
		expect([r.erros, r.bloqueios]).toEqual([[], []]);
		expect(r.texto).toContain('|F010|11222333000181|\r\n|F150|18|1500,00|300,00|1200,00|100,00|50|1,6500|1,65|50|7,6000|7,60|1||\r\n');
		expect(r.estoque).toEqual({ id: 9, fechado_em: '2027-01-05 10:00:00', credito: 111 });
		expect(r.totais.F150).toBe(1);
		expect(porReg(r, 'M100')).toEqual([]);
		expect(r.saldos).toEqual([]);
	});
	test('com outros lançamentos fica entre o F100 e o F600, no F010 que já existe', async () => {
		const lancamento = (TIPO, FILIAL) => ({ TIPO, FILIAL, DESCRICAO: 'Teste', CST: '01', VALOR: 10, BASE_PIS: 10, BASE_COFINS: 10, ALIQUOTA_PIS: 0.65, ALIQUOTA_COFINS: 3, VALOR_PIS: 1, VALOR_COFINS: 2, CNPJ: '11444777000161', CONTA: 50 });
		const r = await motor.gerar(pedido(fechado([nacional]), {
			estabelecimentos: [{ empresa: { ...EMPRESA, LUCRO: 'P' }, notas: [], ctes: [] }, { empresa: { ...FILIAL2, LUCRO: 'P' }, notas: [], ctes: [] }],
			informados: { lancamentos: [lancamento('OUTRA_OPERACAO', 1), lancamento('RETENCAO', 1), lancamento('OUTRA_OPERACAO', 2)] },
		}));
		expect(r.registros.filter((x) => x.REG[0] === 'F').map((x) => x.REG)).toEqual(['F010', 'F100', 'F150', 'F600', 'F010', 'F100']);
		expect(r.erros).toEqual([]);
	});
	test('sem o F150 no leiaute do banco, o mês do estoque fica bloqueado', async () => {
		const v = await validacao.validar({ ...pedido(fechado([nacional])), leiaute: leiaute.doArquivo('006') });
		expect(v.bloqueios.map((x) => x.mensagem).join()).toContain('falta a versão de 2027 do programa validador');
		expect(v.resultado.registros.some((x) => x.REG === 'F150')).toBe(false);
		expect(v.resultado.estoque).toBeNull();
	});
	test('estoque ainda aberto não entra e avisa; mês sem estoque não muda nada', async () => {
		const aberto = await motor.gerar(pedido({ id: 9, fechado: false, linhas: [] }));
		expect(textos(aberto.avisos)).toContain('ainda não foi fechado');
		expect([aberto.bloqueios, aberto.estoque]).toEqual([[], null]);
		const nada = await motor.gerar(pedido(null));
		expect([porReg(nada, 'F010'), nada.estoque]).toEqual([[], null]);
	});
});
