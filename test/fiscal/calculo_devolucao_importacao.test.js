/*
 * Etapa 4: devolução/retorno com a nota de origem, importação completa e permuta
 * (services/fiscal/tributacao/calculo/devolucao.js, importacao.js, permuta.js, devolucao.js, permuta.js e produtos.js)
 * com o banco simulado. Contas conferidas à mão no título de cada teste. Rodar: npx jest test/fiscal
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => 'teste_publico', PRI: () => 'teste_principal', FIN: () => 'teste_financeiro',
	consultar: jest.fn(), primeira: jest.fn(),
}));

const banco = require('../../services/fiscal/tributacao/banco');
const dev = require('../../services/fiscal/tributacao/calculo/devolucao');
const imp = require('../../services/fiscal/tributacao/calculo/importacao');
const perm = require('../../services/fiscal/tributacao/calculo/permuta');
const { calcularItem } = require('../../services/fiscal/tributacao/calculo/item');
const { calcularTotais } = require('../../services/fiscal/tributacao/calculo/totais');
const { calcularProdutos } = require('../../services/fiscal/tributacao/produtos');
const { calcularPermuta } = require('../../services/fiscal/tributacao/permuta');
const devolucaoBanco = require('../../services/fiscal/tributacao/devolucao');
const regraIcms = require('../../services/fiscal/tributacao/regras/icms');
const regraIpi = require('../../services/fiscal/tributacao/regras/ipi');
const regraFcp = require('../../services/fiscal/tributacao/regras/fcp');
const regraCofins = require('../../services/fiscal/tributacao/regras/cofins');
const regraIbsCbs = require('../../services/fiscal/tributacao/regras/ibscbs');
const { montarCabecalho } = require('../../services/fiscal/tributacao/contexto');

const EMPRESA = { FILIAL: 1, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'I', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 3550308, INDICADOR_PRESENCA: 0, FRETE: 'C', TIPO_DESC_TRIBUT: 'E' };
const cliente = (c = {}) => ({ CODIGO: 10, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'R', REGIME_TRIBUT: 'N', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 3550308, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: -1, FRETE: 'C', ...c });
const fornecedor = (c = {}) => ({ CODIGO: 20, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'C', REGIME_TRIBUT: 'N', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 3550308, PARA_CONSUMO: 'N', ...c });
const transacao = (t) => ({ ID: 1, CODIGO: 51, TIPO: 'D', ENT_SAI: 'E', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', ...t });
const PARAMETROS = { calculoDifal: 'REGRA', vendaEstadualPresencial: false, tipoDescontoTributos: 'E' };
const PRODUTO = { CODIGO: 123, GRUPO: 1, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 7, TIPO: 0, ORIGEM: '0', CEST: '', PPB: '' };

/** Item de origem (mvto_produtos + colunas do SQL de devolucao.js): venda de 10 × 100,00, desconto 50,00. */
const linhaOrigem = (c = {}) => ({
	CHAVE_MVTO: 500, ITEM: 1, CODIGO: 9001, FILIAL: 1, TRANSACAO: 18, PRODUTO: 123, GRADE: 0, PADRONIZADO: 0,
	QUANTIDADE: 10, FATOR_QTDE: 1, VALOR_UNITARIO: 100, VALOR_DESCONTO: 50, TOTAL: 1000, FRETE: 20, SEGURO: 0, OUTRAS_DESP: 0,
	REGRA_ICMS: 1, CST: '000', IND_ALIQ_ECF: '', ALIQ_ICMS: 18, REC_ICMS: 0, INCI_ICMS: 100, DIFER: 0, JUST_ICMS: '',
	ALIQ_SUBST: 0, INCID_SUBST: 0, MARG_SUBST: 0, APLIC_MVA: 'A', ALIQ_SUBTR: 0, INCID_SUBTR: 0, PAUTA_SUBST: 0, JUST_SUBST: '',
	SOMA_FRETE_BASE_ICMS: 'S', SUBTRAIR_DESCONTO_BASE_ICMS: 'N', CALCULAR_ALIQUOTA_DIFAL: 'N', INCIDENCIA_DIFAL: 100,
	REGRA_IPI: 2, CST_IPI: '50', TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 10, FRETE_IPI: 'N', SUBTRAI_DESCONTO_BASE_IPI: 'N', IPI_DEVOLVIDO: 'N',
	REGRA_COFINS: 4, CST_PIS: '01', CST_COFINS: '01', ALIQ_PIS: 1.65, ALIQ_COFINS: 7.6, INCIDENCIA_PIS: 1, INCIDENCIA_COFINS: 1,
	INCIDENCIA_IPI_PIS: null, INCIDENCIA_IPI_COFINS: null, FRETE_COFINS: 'N', RETER_VALOR: 'N',
	REGRA_FCP: 0, ALIQ_FCP: 0, REGRA_ICMS_CTM: '', FCP_BASE_ALIQUOTA: null, FCP_SOMAR_TOTAL_NOTA: null,
	...c,
});
const TRIBUTOS_ORIGEM = { CHAVE_MVTO: 500, ITEM: 1, BASE_ICMS: 1000, VALOR_ICMS: 180, BASE_IPI: 1000, VALOR_IPI: 100, BASE_PIS: 770, VALOR_PIS: 12.71, BASE_COFINS: 770, VALOR_COFINS: 58.52 };
const IBSCBS_ORIGEM = { MOVIMENTO_PRODUTO_ID: 9001, REGRA_IBSCBS_ID: 3, SITUACAO_TRIBUTARIA_IBSCBS: '000', REGIME_TRIBUTACAO: 'TRIBUTACAO_PADRAO', CLASSIFICACAO_TRIBUTARIA_IBSCBS: '000001', CLASSIFICACAO_TRIBUTARIA_ID: 1, ALIQUOTA_IBS_ESTADUAL: 0.1, ALIQUOTA_IBS_MUNICIPAL: 0, ALIQUOTA_CBS: 0.9, DEVOLUCAO_IBS_ESTADUAL: 'N', DEVOLUCAO_IBS_MUNICIPAL: 'N', DEVOLUCAO_CBS: 'N' };

/** Banco simulado: responde pelo texto do SQL. */
function simular({ origens = [linhaOrigem()], tributos = [TRIBUTOS_ORIGEM], ibscbs = [IBSCBS_ORIGEM], devolvidas = [], regrasIcms = [], produtos = [PRODUTO] } = {}) {
	banco.primeira.mockResolvedValue(null);
	banco.consultar.mockImplementation(async (sql) => {
		if (/cad_prod WHERE CODIGO IN/.test(sql)) return produtos;
		if (/FROM teste_principal\.mvto_produtos mp\s+JOIN teste_principal\.cad_nf n ON n\.CODIGO = mp\.CHAVE_MVTO\s+LEFT JOIN/.test(sql)) return origens;
		if (/mvto_tributos WHERE CHAVE_MVTO IN/.test(sql)) return tributos;
		if (/mvto_produtos_ibscbs/.test(sql)) return ibscbs;
		if (/NF_DEVOLVIDA IN/.test(sql)) return devolvidas;
		if (/FROM teste_publico\.regras_icms ri/.test(sql)) return regrasIcms;
		return [];
	});
}

beforeEach(() => { banco.consultar.mockReset(); banco.primeira.mockReset(); });

describe('devolução com a nota de origem — funções puras', () => {
	test('CST do IPI invertido entre entrada e saída: 00→50, 03→53, 49→99, 50→00, 99→49, vazio fica vazio', () => {
		expect(['00', '03', '49', '50', '53', '99', ''].map(dev.inverterCstIpi)).toEqual(['50', '53', '99', '00', '03', '49', '']);
	});
	test('item de origem na unidade de venda: 24 na unidade de estoque com fator 12 = 2; unitário 5 × 12 = 60', () => {
		const o = dev.normalizarOrigem(linhaOrigem({ QUANTIDADE: 24, FATOR_QTDE: 12, VALOR_UNITARIO: 5 }));
		expect(o).toMatchObject({ notaId: 500, item: 1, movimentoId: 9001, quantidade: 2, valorUnitario: 60, fatorQtde: 12 });
	});
	test('regras copiadas: ICMS 051 19,5 % com diferimento 38,46; IPI 53 → 03; PIS/COFINS com incidência vazia = incide; FCP sem ICMS = sem regra', () => {
		const o = dev.normalizarOrigem(linhaOrigem({ CST: '051', ALIQ_ICMS: 19.5, DIFER: 38.46, CST_IPI: '53', ALIQ_VAL_IPI: 0, ALIQ_FCP: 2, REGRA_FCP: 5 }));
		const r = dev.regrasDaOrigem(o);
		expect(r.icms).toMatchObject({ regraId: 1, origem: '0', tratamento: '51', cst: '051', aliquota: 19.5, diferimento: 38.46, usarDesoneracao: false, copiadaDaOrigem: true });
		expect(r.ipi).toMatchObject({ regraId: 2, cst: '03', tec: 0 });
		expect(r.cofins).toMatchObject({ regraId: 4, cstPis: '01', aliquotaPis: 1.65, ipiNaBasePis: true, iiNaBaseCofins: true });
		expect(r.fcp).toMatchObject({ regraId: 5, aliquota: 2 });
		expect(dev.regrasDaOrigem(dev.normalizarOrigem(linhaOrigem({ ALIQ_ICMS: 0, ALIQ_FCP: 2, REGRA_FCP: 5 }))).fcp.regraId).toBe(0);
		expect(r.ibscbs).toBeNull();
	});
	test('devolução parcial: 4 de 10 com desconto de origem 50,00 → desconto 20,00; unitário de origem 100; despesas só com a opção (frete 20 × 0,4 = 8)', () => {
		const o = dev.normalizarOrigem(linhaOrigem());
		expect(dev.valoresDaDevolucao(o, { quantidade: 4 })).toEqual({ quantidade: 4, valorUnitario: 100, fator: 0.4, desconto: 20 });
		expect(dev.valoresDaDevolucao(o, { quantidade: 4 }, { despesasDaOrigem: true })).toMatchObject({ frete: 8, seguro: 0, outras: 0 });
		// sem quantidade: o saldo; desconto informado prevalece
		expect(dev.valoresDaDevolucao({ ...o, devolvidaBase: 6 }, { desconto: 3 })).toEqual({ quantidade: 4, valorUnitario: 100, fator: 0.4 });
	});
	test('saldo: 10 − 6 já devolvidos = 4; pedir 5 excede; já devolvido distribuído pela ordem dos itens (12 em 10 + 5 → 10 e 2)', () => {
		const o = dev.normalizarOrigem(linhaOrigem(), { devolvidaBase: 6 });
		expect(dev.saldo(o, 5)).toEqual({ quantidadeOrigem: 10, devolvida: 6, saldo: 4, excede: true });
		expect(dev.saldo(o, 4).excede).toBe(false);
		const itens = dev.distribuirDevolvido([
			dev.normalizarOrigem(linhaOrigem({ ITEM: 2, QUANTIDADE: 5 })), dev.normalizarOrigem(linhaOrigem({ ITEM: 1, QUANTIDADE: 10 })),
		], 12);
		expect(itens.map((x) => [x.item, x.devolvidaBase])).toEqual([[1, 10], [2, 2]]);
	});
	test('regime diferente: regra de devolução 77 (tratamento 00) com a origem copiada 1 → CST 100; sem regra fica o copiado', () => {
		const regras = dev.regrasDaOrigem(dev.normalizarOrigem(linhaOrigem({ CST: '1101' })));
		const com = dev.aplicarRegraDevolucao(regras, { ...regraIcms.semRegra('0'), regraId: 77, tratamento: '00', aliquota: 12 });
		expect(com.semRegra).toBe(false);
		expect(com.regras.icms).toMatchObject({ regraId: 77, cst: '100', aliquota: 12 });
		const sem = dev.aplicarRegraDevolucao(regras, regraIcms.semRegra('0'));
		expect(sem).toMatchObject({ semRegra: true, regras: { icms: { cst: '1101', regraId: 1 } } });
	});
	test('tributos de origem proporcionais (conferência): ICMS 180 × 0,4 = 72; base 1.000 × 0,4 = 400; PIS 12,71 × 0,4 = 5,084 → 5,08', () => {
		expect(dev.tributosProporcionais(TRIBUTOS_ORIGEM, 0.4)).toMatchObject({ baseIcms: 400, icms: 72, pis: 5.08, ipi: 40 });
		expect(dev.tributosProporcionais(null, 0.4)).toBeNull();
	});
	test('IBS/CBS copiado de mvto_produtos_ibscbs: CST 000, cClassTrib 000001, IBS UF 0,1 % e CBS 0,9 %', () => {
		const r = dev.regrasDaOrigem(dev.normalizarOrigem(linhaOrigem(), { ibscbs: IBSCBS_ORIGEM }));
		expect(r.ibscbs).toMatchObject({ regraId: 3, situacaoTributaria: '000', classificacaoTributariaCodigo: '000001', aliquotaIbsEstadual: 0.1, aliquotaCbs: 0.9, regimeTributacao: 'TRIBUTACAO_PADRAO' });
	});
	test('referência do item: origem do item, campos soltos ou a nota do cabeçalho', () => {
		expect(devolucaoBanco.referencia({ origem: { nota: 500, item: 2 } }, 0)).toEqual({ nota: 500, item: 2, movimento: 0 });
		expect(devolucaoBanco.referencia({ nota_origem: 7, item_origem: 1 }, 0)).toEqual({ nota: 7, item: 1, movimento: 0 });
		expect(devolucaoBanco.referencia({}, 9)).toEqual({ nota: 9, item: 0, movimento: 0 });
		expect(devolucaoBanco.referencia({}, 0)).toBeNull();
	});
});

describe('devolução com a nota de origem — calcularProdutos', () => {
	const ctxDevVenda = () => montarCabecalho({ empresa: EMPRESA, parceiro: cliente(), tipoParceiro: 'C', transacao: transacao({}) });

	test('devolução de venda de 5 de 10 (4 já devolvidos): vProd 500, desconto 25, IPI devolvido 00 10 % = 50 (ponto 17), ICMS 18 % = 90, PIS (475 − 90) × 1,65 % = 6,35, COFINS 29,26; total 525', async () => {
		simular({ devolvidas: [{ ORIGEM: 500, PRODUTO: 123, GRADE: 0, QUANTIDADE: 4 }] });
		const r = await calcularProdutos(ctxDevVenda(), [{ produto: 123, quantidade: 5, origem: { nota: 500, item: 1 } }], { parametros: PARAMETROS });
		const it = r.itens[0];
		expect(it).toMatchObject({ valorProdutos: 500, desconto: 25, total: 525 });
		// Ponto 17 do fiscal: devolução de venda com origem → vIPIDevol (a origem tem IPI_DEVOLVIDO = N)
		expect(it.ipi).toMatchObject({ regraId: 2, cst: '00', base: 500, valor: 0, valorDevolvido: 50 });
		expect(it.devolucao.ipiDevolvido).toBe(true);
		expect(r.totais).toMatchObject({ ipi: 0, ipiDevolvido: 50, totalNota: 525 });
		expect(it.icms).toMatchObject({ regraId: 1, cst: '000', base: 500, valor: 90 });
		expect([it.pis.base, it.pis.valor, it.cofins.valor]).toEqual([385, 6.35, 29.26]);
		expect(it.devolucao).toMatchObject({ nota: 500, item: 1, movimento: 9001, quantidadeOrigem: 10, devolvida: 4, saldo: 6, regimeDiferente: false });
		expect(it.devolucao.tributosOrigemProporcionais).toMatchObject({ baseIcms: 500, icms: 90 });
		// IBS/CBS copiado: base 475 − 90 = 385; CBS 0,9 % = 3,465 → 3,47
		expect(it.ibscbs).toMatchObject({ regraId: 3, base: 385, cbs: { valor: 3.47 } });
		expect(r.avisos).toEqual([]);
	});
	test('IPI devolvido: o informado no item prevalece; devolução de compra copia a marcação da origem; o IPI devolvido continua nas bases', async () => {
		simular({ devolvidas: [] });
		const r = await calcularProdutos(ctxDevVenda(), [{ produto: 123, quantidade: 5, origem: { nota: 500, item: 1 }, ipiDevolvido: false }], { parametros: PARAMETROS });
		expect(r.itens[0].ipi).toMatchObject({ valor: 50, valorDevolvido: 0 });
		expect(r.itens[0].devolucao.ipiDevolvido).toBe(false);
		expect(dev.ipiDevolvidoNaDevolucao({ transacao: { tipo: 'D', entSai: 'E' } }, false)).toBe(true);
		expect(dev.ipiDevolvidoNaDevolucao({ transacao: { tipo: 'D', entSai: 'S' } }, false)).toBe(false);
		expect(dev.ipiDevolvidoNaDevolucao({ transacao: { tipo: 'R', entSai: 'E' } }, true)).toBe(true);
		// IPI devolvido na base do ICMS do consumidor final (como o IPI da venda de origem): (500 + 50) × 18 % = 99
		const ctxCf = montarCabecalho({ empresa: EMPRESA, parceiro: cliente({ CONSUMIDOR_FINAL: 'S' }), tipoParceiro: 'C', transacao: transacao({}) });
		simular({ devolvidas: [] });
		const cf = await calcularProdutos(ctxCf, [{ produto: 123, quantidade: 5, origem: { nota: 500, item: 1 } }], { parametros: PARAMETROS });
		expect(cf.itens[0].ipi.valorDevolvido).toBe(50);
		expect(cf.itens[0].icms).toMatchObject({ base: 550, valor: 99 });
	});
	test('quantidade maior que o saldo: avisa (7 > 6) e calcula; sem o item, liga pelo produto; sem quantidade, devolve o saldo', async () => {
		simular({ devolvidas: [{ ORIGEM: 500, PRODUTO: 123, GRADE: 0, QUANTIDADE: 4 }] });
		const r = await calcularProdutos(ctxDevVenda(), [{ produto: 123, quantidade: 7, origem: { nota: 500 } }], { parametros: PARAMETROS });
		expect(r.avisos[0]).toMatch(/quantidade devolvida \(7\) maior que o saldo a devolver do item 1 da nota de origem 500 \(6 de 10; já devolvido 4\)/);
		expect(r.itens[0].valorProdutos).toBe(700);
		simular({ devolvidas: [{ ORIGEM: 500, PRODUTO: 123, GRADE: 0, QUANTIDADE: 4 }] });
		const s = await calcularProdutos(ctxDevVenda(), [{ produto: 123 }], { parametros: PARAMETROS, devolucao: { notaOrigem: 500 } });
		expect(s.itens[0]).toMatchObject({ quantidade: 6, valorProdutos: 600, desconto: 30 });
	});
	test('dois itens da chamada no mesmo item de origem: o segundo vê o saldo consumido pelo primeiro (6 − 4 = 2 < 3)', async () => {
		simular({ devolvidas: [{ ORIGEM: 500, PRODUTO: 123, GRADE: 0, QUANTIDADE: 4 }] });
		const r = await calcularProdutos(ctxDevVenda(), [
			{ produto: 123, quantidade: 4, origem: { nota: 500, item: 1 } }, { produto: 123, quantidade: 3, origem: { nota: 500, item: 1 } },
		], { parametros: PARAMETROS });
		expect(r.avisos).toHaveLength(1);
		expect(r.avisos[0]).toMatch(/^Item 2: quantidade devolvida \(3\) maior que o saldo .*\(2 de 10; já devolvido 8\)/);
	});
	test('item de origem inexistente: aviso e busca de regras (decisão 3) — sem regra, ICMS zerado', async () => {
		simular();
		const r = await calcularProdutos(ctxDevVenda(), [{ produto: 123, quantidade: 1, valorUnitario: 100, origem: { nota: 500, item: 9 } }], { parametros: PARAMETROS });
		expect(r.avisos).toEqual(['Item 1: item 9 não encontrado na nota de origem 500: impostos pela busca de regras', 'Sem regra de ICMS para a transação 51']);
		expect(r.itens[0].icms.valor).toBe(0);
		expect(r.itens[0].devolucao).toBeUndefined();
	});
	test('devolução de compra a fornecedor do Simples (regimes diferentes): ICMS da regra de devolução 77 (12 % de 500 = 60), IPI e PIS/COFINS copiados', async () => {
		const ctx = montarCabecalho({ empresa: EMPRESA, parceiro: fornecedor({ REGIME_TRIBUT: 'S' }), tipoParceiro: 'F', transacao: transacao({ CODIGO: 3, ENT_SAI: 'S', CLI_FOR: 'F' }) });
		expect(regraIcms.usaRegraDevolucao(ctx)).toBe(true);
		const regra = {
			CODIGO: 77, FILIAL: 0, TIPO_TRANS: 'D', ORIGEM_CST: '*', INVERTER_DESTINATARIO_EMITENTE: 'N', UF_EMIT: '*', REGIME_EMIT: '*', SUFR_EMIT: '*', ATIV_EMIT: '*',
			CONTRIB: '*', CONSUM_FINAL: '*', REGIME_DEST: '*', SUFR_DEST: '*', ATIV_DEST: '*', UF_DESTINO_OK: 1, APLIC_LOCAL: 'G', APLIC_TRANS: 'G', APLIC_PROD: 'G',
			APLIC_ATIVIDADE: 'G', TRAT_TRIBUT: '00', ALIQ_ICMS: 12, INCID_ICMS: 100, SOMA_FRETE_BASE_ICMS: 'S',
		};
		simular({ origens: [linhaOrigem({ CST: '0101', ALIQ_ICMS: 0, VALOR_DESCONTO: 0, CST_IPI: '' })], regrasIcms: [regra] });
		const r = await calcularProdutos(ctx, [{ produto: 123, quantidade: 5, origem: { nota: 500, item: 1 } }], { parametros: PARAMETROS });
		expect(r.itens[0].icms).toMatchObject({ regraId: 77, cst: '000', base: 500, valor: 60 });
		// PIS copiado: (500 − 60) × 1,65 % = 7,26
		expect(r.itens[0].pis).toMatchObject({ cst: '01', base: 440, valor: 7.26 });
		expect(r.itens[0].devolucao.regimeDiferente).toBe(true);
		// sem regra de devolução: fica o ICMS copiado (CST 0101, alíquota 0) e o aviso
		simular({ origens: [linhaOrigem({ CST: '0101', ALIQ_ICMS: 0, VALOR_DESCONTO: 0, CST_IPI: '' })], regrasIcms: [] });
		const s = await calcularProdutos(ctx, [{ produto: 123, quantidade: 5, origem: { nota: 500, item: 1 } }], { parametros: PARAMETROS });
		expect(s.itens[0].icms).toMatchObject({ regraId: 1, cst: '0101', valor: 0 });
		expect(s.avisos[0]).toMatch(/sem regra de ICMS de devolução para a transação 3/);
	});
});

describe('devolução sem a nota de origem (decisão 3)', () => {
	test('sentido da regra de IPI: compra E, venda S, devolução de compra (saída) E, devolução de venda (entrada) S', () => {
		const ctx = (tipo, entSai) => ({ transacao: { tipo, entSai } });
		expect([ctx('C', 'E'), ctx('V', 'S'), ctx('D', 'S'), ctx('D', 'E')].map(regraIpi.sentido)).toEqual(['E', 'S', 'E', 'S']);
		expect(regraIpi.parametros(ctx('D', 'S'), { produto: { codigo: 1 } }).entSai).toBe('E');
	});
	test('regra de devolução com a mesma ordem da venda: a específica da transação vence a geral (o desktop não priorizava)', () => {
		const base = {
			FILIAL: 0, TIPO_TRANS: 'D', ORIGEM_CST: '*', INVERTER_DESTINATARIO_EMITENTE: 'N', UF_EMIT: '*', REGIME_EMIT: '*', SUFR_EMIT: '*', ATIV_EMIT: '*',
			CONTRIB: '*', CONSUM_FINAL: '*', REGIME_DEST: '*', SUFR_DEST: '*', ATIV_DEST: '*', UF_DESTINO_OK: 1, APLIC_LOCAL: 'G', APLIC_PROD: 'G', APLIC_ATIVIDADE: 'G',
		};
		// entrada da busca (regras/icms montarEntrada) de uma devolução de compra a fornecedor do Simples
		const entrada = { devolucao: true, empresaId: 1, tipoTransacao: 'D', codigoTransacao: 3, ufOrigem: 'SP', ufDestino: 'SP', regimeOrigem: 'S', regimeDestino: 'N', suframaOrigem: 'N', suframaDestino: 'N', atividadeOrigem: 'C', atividadeDestino: 'I', contribuinte: 'S', consumidorFinal: 'N', origem: '0', tipoProduto: 0 };
		const linhas = [{ ...base, CODIGO: 1, APLIC_TRANS: 'G' }, { ...base, CODIGO: 9, APLIC_TRANS: 'E', TRANSACAO_OK: 1 }];
		expect(regraIcms.escolher(linhas, entrada).CODIGO).toBe(9);
	});
});

describe('importação completa', () => {
	test('reajuste pela TEC: 1.100 formado com TEC 10 % → base 1.000; TEC 20 % → 1.200; tributos desligados (TEC 0) → 1.000', () => {
		expect(imp.reajustarPelaTec({ valor: 1100, tecAnterior: 10, tecNova: 20 })).toEqual({ reajustado: true, valor: 1200, baseII: 1000, iiAnterior: 100, iiNovo: 200 });
		expect(imp.reajustarPelaTec({ valor: 1100, tecAnterior: 10, tecNova: 0 }).valor).toBe(1000);
		expect(imp.reajustarPelaTec({ valor: 1100, tecAnterior: 10, tecNova: 10 }).reajustado).toBe(false);
		expect(imp.reajustarPelaTec({ valor: 1100, tecAnterior: 10, tecNova: 20, incideTotal: false }).reajustado).toBe(false);
	});
	test('reajuste no desconto implícito: L = 1.100 − 100 = 1.000; II antigo 90,909; base 909,0909; II novo 181,82; total 909,0909 + 181,82 + 100 = 1.190,91', () => {
		expect(imp.reajustarPelaTec({ valor: 1100, desconto: 100, tipoDesconto: 'I', tecAnterior: 10, tecNova: 20 })).toMatchObject({ valor: 1190.91, baseII: 909.09, iiNovo: 181.82 });
	});
	test('despesas de importação rateadas pelo líquido: aduaneiras 100 em 300/700 → 30/70; IOF 10,01 → 3,00 e 7,01 (sobra no último)', () => {
		const r = imp.ratearDespesas([300, 700], { aduaneiras: 100, iof: 10.01 }, [{ siscomex: 5 }, {}]);
		expect(r).toEqual([{ aduaneiras: 30, iof: 3, siscomex: 5, afrmm: 0 }, { aduaneiras: 70, iof: 7.01, siscomex: 0, afrmm: 0 }]);
	});
	test('despesas na base do ICMS (ponto 16 do fiscal): padrão e true = aduaneiras + Siscomex + AFRMM 30 + 5 + 2 = 37 (IOF fora); lista escolhe; false = 0', () => {
		const d = { aduaneiras: 30, iof: 3, siscomex: 5, afrmm: 2 };
		expect([imp.despesasNaBaseIcms(d), imp.despesasNaBaseIcms(d, true), imp.despesasNaBaseIcms(d, ['aduaneiras', 'siscomex']),
			imp.despesasNaBaseIcms(d, ['iof']), imp.despesasNaBaseIcms(d, false)]).toEqual([37, 37, 35, 3, 0]);
	});

	const ctxImportacao = () => montarCabecalho({ empresa: EMPRESA, parceiro: fornecedor({ ESTADO: 'EX', CONTRIB: 'N', COD_CIDADE_IBGE: 9999999 }), tipoParceiro: 'F', transacao: transacao({ CODIGO: 45, TIPO: 'C', ENT_SAI: 'E', CLI_FOR: 'F' }) });
	const regrasImportacao = (icms = {}) => ({
		icms: { ...regraIcms.semRegra('1'), regraId: 1, tratamento: '00', cst: '100', aliquota: 18, incidencia: 100, importacaoBaseIcms: true, somarFreteBaseIcms: true, ...icms },
		ipi: { ...regraIpi.SEM_REGRA, regraId: 2, tec: 10, iiIncideTotalProdutos: true },
		fcp: { ...regraFcp.SEM_REGRA },
		cofins: regraCofins.semRegra(),
		cfop: { regraId: 0, cfop: '3102' },
		ibscbs: { ...regraIbsCbs.SEM_REGRA },
	});
	test('importação 1.100 com II por dentro (TEC 10 %): II 100 sobre 1.000; padrão (ponto 16): (1.100 + 50 + 32) ÷ 0,82 = 1.441,46 → 259,46; despesas fora do total', () => {
		const ctx = ctxImportacao();
		expect(ctx.importacao).toBe(true);
		const r = calcularItem(ctx, { quantidade: 1, valorUnitario: 1100, despesasImportacao: { aduaneiras: 50, siscomex: 32, iof: 10 } }, regrasImportacao());
		expect(r.ii).toMatchObject({ base: 1000, valor: 100 });
		expect(r.icms).toMatchObject({ base: 1441.46, valor: 259.46 });
		expect(r.importacao).toMatchObject({ aduaneiras: 50, siscomex: 32, iof: 10, naBaseIcms: 82, totalIgualBaseIcms: false });
		expect(r.total).toBe(1100);
		// opção desligada (false): fora da base, como antes: 1.100 ÷ 0,82 = 1.341,46 → 241,46
		const fora = calcularItem(ctx, { quantidade: 1, valorUnitario: 1100, despesasImportacao: { aduaneiras: 50, siscomex: 32 } }, regrasImportacao(), { despesasImportacaoNaBaseIcms: false });
		expect(fora.icms).toMatchObject({ base: 1341.46, valor: 241.46 });
		expect(fora.importacao.naBaseIcms).toBe(0);
	});
	test('com a opção ligada: base (1.100 + 50 + 32) ÷ 0,82 = 1.441,46 → ICMS 259,46; com "total da nota = base do ICMS" o item vale 1.441,46', () => {
		const r = calcularItem(ctxImportacao(), { quantidade: 1, valorUnitario: 1100, despesasImportacao: { aduaneiras: 50, siscomex: 32 } },
			regrasImportacao({ importacaoTotalNfIgualBaseIcms: true }), { despesasImportacaoNaBaseIcms: true });
		expect(r.icms).toMatchObject({ base: 1441.46, valor: 259.46 });
		expect(r.importacao).toMatchObject({ naBaseIcms: 82, totalIgualBaseIcms: true, totalCalculado: 1100 });
		expect(r.total).toBe(1441.46);
		// totais: item marcado (1.441,46) + item normal (500) = 1.941,46; despesas somadas à parte
		const outro = calcularItem(ctxImportacao(), { quantidade: 1, valorUnitario: 500, despesasImportacao: { iof: 7 } }, regrasImportacao(), { despesasImportacaoNaBaseIcms: ['aduaneiras'] });
		const t = calcularTotais([r, outro]);
		expect(t.totalNota).toBe(1941.46);
		expect(t.importacao).toMatchObject({ aduaneiras: 50, iof: 7, siscomex: 32, afrmm: 0, naBaseIcms: 82, totalIgualBaseIcms: true });
	});
	test('calcularProdutos: TEC informada 10 e regra 20 → valor reajustado 1.200 (unitário 600); aduaneiras do cabeçalho 90 rateadas 1:2 → 30/60', async () => {
		simular({ produtos: [PRODUTO, { ...PRODUTO, CODIGO: 124 }] });
		const regras = regrasImportacao();
		regras.ipi = { ...regras.ipi, tec: 20 };
		const mapa = new Map([[123, regras], [124, regrasImportacao()]]);
		const r = await calcularProdutos(ctxImportacao(), [
			{ produto: 123, quantidade: 2, valorUnitario: 550, tecInformada: 10 }, { produto: 124, quantidade: 1, valorUnitario: 2400 },
		], { parametros: PARAMETROS, regras: mapa, cabecalho: { importacao: { aduaneiras: 90 } } });
		expect(r.itens[0]).toMatchObject({ valorProdutos: 1200, valorUnitario: 600 });
		expect(r.itens[0].importacao.reajusteTec).toMatchObject({ tecAnterior: 10, tecNova: 20, baseII: 1000, iiNovo: 200 });
		expect(r.itens[0].ii).toMatchObject({ base: 1000, valor: 200 });
		expect([r.itens[0].importacao.aduaneiras, r.itens[1].importacao.aduaneiras]).toEqual([30, 60]);
		expect(r.totais.importacao.aduaneiras).toBe(90);
	});
});

describe('permuta', () => {
	const ctxVenda = () => montarCabecalho({ empresa: EMPRESA, parceiro: cliente({ ESTADO: 'MG' }), tipoParceiro: 'C', transacao: transacao({ ID: 5, CODIGO: 18, TIPO: 'V', ENT_SAI: 'S' }) });
	const PERMUTA = { ID: 70, CODIGO: 70, TIPO: 'P', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', TRANS_PERMUTA: 18, TOTAL_ENTRADA_DESCONTO_PERMUTA: 'N' };

	test('cabeçalho da entrada: cliente de MG como origem, empresa de SP como destino, transação 70 (ID próprio), não consumidor final', () => {
		const e = perm.cabecalhoEntrada(ctxVenda(), PERMUTA);
		expect(e).toMatchObject({ origem: { uf: 'MG' }, destino: { uf: 'SP' }, transacao: { id: 70, codigo: 70, tipo: 'P', entSai: 'E' }, consumidorFinal: 'N', interestadual: true, importacao: false, ufDestinoEfetiva: 'SP' });
	});
	test('desconto da permuta: 250 em 300/700 → 75/175 (truncado); entrada 1.500 limitada ao líquido 1.000 → 300/700', () => {
		expect(perm.descontoPermuta([300, 700], 250)).toEqual({ total: 250, partes: [75, 175] });
		expect(perm.descontoPermuta([300, 700], 1500)).toEqual({ total: 1000, partes: [300, 700] });
	});
	test('total da entrada: 1.200 − PIS/COFINS retidos 30 − INSS 5 = 1.165; crédito sobre a venda de 1.000 = 165; com 500 usados como desconto = 665', () => {
		const totais = { totalNota: 1200, pisRetido: 10, cofinsRetido: 20 };
		expect(perm.totaisPermuta({ totaisEntrada: totais, totalVenda: 1000, inss: 5 })).toEqual({ totalEntrada: 1165, retencoes: 35, credito: 165 });
		expect(perm.totaisPermuta({ totaisEntrada: totais, totalVenda: 500, descontoAplicado: 500, inss: 5 }).credito).toBe(665);
		// retidos maiores que o total não saem (OS 757_2)
		expect(perm.totaisPermuta({ totaisEntrada: { totalNota: 20, pisRetido: 10, cofinsRetido: 20 }, totalVenda: 0 }).totalEntrada).toBe(20);
	});

	const regrasSimples = (aliquota) => ({
		icms: { ...regraIcms.semRegra('0'), regraId: 1, tratamento: '00', cst: '000', aliquota, incidencia: 100, somarFreteBaseIcms: true },
		ipi: { ...regraIpi.SEM_REGRA }, fcp: { ...regraFcp.SEM_REGRA }, cofins: regraCofins.semRegra(), cfop: { regraId: 0, cfop: '' }, ibscbs: { ...regraIbsCbs.SEM_REGRA },
	});
	test('venda 1.000 e entrada 300 (ICMS 12 % = 36 da troca de MG): total da entrada 300, crédito 0; com o total como desconto (implícito) a venda cai para 700 e o ICMS 18 % para 126', async () => {
		simular({ produtos: [PRODUTO, { ...PRODUTO, CODIGO: 456 }] });
		const regras = new Map([[123, regrasSimples(18)], [456, regrasSimples(12)]]);
		const opcoes = { parametros: { ...PARAMETROS, tipoDescontoTributos: 'I' }, regras, transacaoPermuta: PERMUTA };
		const venda = [{ produto: 123, quantidade: 1, valorUnitario: 1000 }];
		const entrada = [{ produto: 456, quantidade: 3, valorUnitario: 100 }];
		const r = await calcularPermuta(ctxVenda(), { venda, entrada }, opcoes);
		expect(r.entrada.itens[0].icms).toMatchObject({ base: 300, valor: 36 });
		expect(r.entrada.cabecalho.origem.uf).toBe('MG');
		expect(r.permuta).toMatchObject({ totalEntrada: 300, totalVenda: 1000, credito: 0, desconto: { aplicado: false }, transacao: { id: 70, transacaoVenda: 18 } });
		const d = await calcularPermuta(ctxVenda(), { venda, entrada }, { ...opcoes, totalEntradaComoDesconto: true });
		expect(d.venda.itens[0]).toMatchObject({ desconto: 300, liquido: 700 });
		expect(d.venda.itens[0].icms).toMatchObject({ base: 700, valor: 126 });
		expect(d.permuta).toMatchObject({ totalEntrada: 300, totalVenda: 700, credito: 0, desconto: { aplicado: true, total: 300 } });
		// entrada maior que a venda: 1.200 − 1.000 = 200 de crédito
		const c = await calcularPermuta(ctxVenda(), { venda, entrada: [{ produto: 456, quantidade: 12, valorUnitario: 100 }] }, opcoes);
		expect(c.permuta.credito).toBe(200);
	});
	test('transação de permuta inexistente: só a venda, com aviso', async () => {
		simular();
		const r = await calcularPermuta(ctxVenda(), { venda: [{ produto: 123, quantidade: 1, valorUnitario: 10 }], entrada: [] }, { parametros: PARAMETROS, regras: new Map([[123, regrasSimples(18)]]), transacaoPermuta: 99 });
		expect(r.permuta).toBeNull();
		expect(r.avisos[0]).toBe('Transação de permuta 99 não encontrada na empresa 1: só a venda foi calculada');
	});
});

describe('devolução: item de origem sem CST de ICMS', () => {
	test('CST vazio no item de origem: ICMS pela busca de regras (regra automática do desktop); sem regra, aviso e ICMS zerado', async () => {
		simular({ origens: [linhaOrigem({ CST: '', REGRA_ICMS: 0 })] });
		const ctx = montarCabecalho({ empresa: EMPRESA, parceiro: cliente(), tipoParceiro: 'C', transacao: transacao({}) });
		const r = await calcularProdutos(ctx, [{ produto: 123, quantidade: 1, origem: { nota: 500, item: 1 } }], { parametros: PARAMETROS });
		expect(r.itens[0].devolucao.icmsBuscado).toBe(true);
		expect(r.itens[0].icms).toMatchObject({ regraId: 0, valor: 0 });
		expect(r.itens[0].ipi.cst).toBe('00');
		expect(r.avisos).toEqual(['Sem regra de ICMS para a transação 51']);
	});
});

describe('regra de IPI na devolução sem a nota de origem', () => {
	test('devolução de compra: busca a regra de entrada (sentido E) e converte o CST 49 → 99 e 00 → 50 para a saída', async () => {
		const ctx = montarCabecalho({ empresa: EMPRESA, parceiro: fornecedor(), tipoParceiro: 'F', transacao: transacao({ CODIGO: 3, ENT_SAI: 'S', CLI_FOR: 'F' }) });
		banco.consultar.mockResolvedValueOnce([{ CODIGO: 7, CST_IPI: '49', TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 0, APLIC_LOCAL: 'G', APLIC_TRANS: 'G', APLIC_PROD: 'G', SUBAPLIC_PROD: '' }]);
		const r = await regraIpi.buscar(ctx, { produto: { codigo: 123 } });
		expect(banco.consultar.mock.calls[0][1].entSai).toBe('E');
		expect(r).toMatchObject({ regraId: 7, cst: '99' });
		// venda normal: sem conversão
		banco.consultar.mockResolvedValueOnce([{ CODIGO: 8, CST_IPI: '50', TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 10 }]);
		const v = await regraIpi.buscar(montarCabecalho({ empresa: EMPRESA, parceiro: cliente(), tipoParceiro: 'C', transacao: transacao({ CODIGO: 18, TIPO: 'V', ENT_SAI: 'S' }) }), { produto: { codigo: 123 } });
		expect(v.cst).toBe('50');
	});
});
