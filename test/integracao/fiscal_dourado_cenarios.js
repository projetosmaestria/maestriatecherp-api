/*
 * Cenários do teste dourado do cálculo de impostos (docs/fiscal/09_teste_dourado.md), com o resultado ESPERADO feito
 * à mão (a conta está em `conta`, a mesma do documento). Dados fictícios do ambiente demo, gravados por
 * demo/dados/fiscal_dourado.js: empresas 11 (SP, regime normal, desconto explícito), 12 (SP, Simples) e 13 (SP, regime
 * normal, desconto implícito); transações 901 (venda), 902 (devolução de venda) e 903 (venda sem tributos); clientes
 * 9001–9008; produtos 9001–9011. Pontos do fiscal aprovados em 11/11/2026 (docs/fiscal/levantamento/00_decisoes.md):
 * S09 (FCP do destino zerado no modo ZERO), S10 (sem FCP próprio na interestadual), S11 (CST 49 sem base), S15/S15b
 * (IPI devolvido) e os cenários novos S22 (ST sem alíquota de subtração), S23a/S23b (FCP no divisor da base dupla) e
 * S24 (transação sem tributos com IBS/CBS).
 *
 * `esperado.itens[i]` e `esperado.totais` usam caminhos com ponto sobre a saída de calcular() (produtos.itens[i] e
 * produtos.totais); `esperado.total` = total.total (nota); `esperado.avisos` = trechos que precisam aparecer.
 * Valores em R$ com 2 casas (alíquotas como na regra).
 */

const DATA = '2026-11-10';
const venda = (empresa, cliente, produtos, extra = {}) => ({
	empresa_id: empresa, cliente_id: cliente, transacao: 901, data_emissao: DATA, presenca: 9, frete: 0, produtos, ...extra,
});
const item = (produto, quantidade, unitario, extra = {}) => ({ produto, quantidade, valor_unitario: unitario, ...extra });

/** IBS 0,1 % e CBS 0,9 % sobre a base (regra "Teste dourado: IBS/CBS 2026"), arredondados como o leiaute. */
const ibs = (base, ibsEst, cbs) => ({ 'ibscbs.base': base, 'ibscbs.ibsEstadual.valor': ibsEst, 'ibscbs.ibsMunicipal.valor': 0, 'ibscbs.cbs.valor': cbs });

const CENARIOS = [
	{
		id: 'S01',
		nome: 'Venda interna (SP → SP) a contribuinte revendedor: ICMS 18 %, IPI 10 % fora da base do ICMS, PIS/COFINS sem o ICMS',
		entrada: venda(11, 9001, [item(9001, 10, 100)]),
		conta: [
			'V = 10 × 100,00 = 1.000,00; IPI = 1.000,00 × 10 % = 100,00 (CST 50); revenda (não consumidor final) → IPI fora da base do ICMS',
			'ICMS = 1.000,00 × 18 % = 180,00',
			'PIS = (1.000,00 − 180,00) × 1,65 % = 820,00 × 1,65 % = 13,53; COFINS = 820,00 × 7,6 % = 62,32',
			'IBS/CBS: base = 1.000,00 − 0 − 180,00 = 820,00; IBS = 0,82; CBS = 7,38',
			'Total = 1.000,00 + 100,00 = 1.100,00',
		],
		esperado: {
			itens: [{
				'icms.cst': '000', 'icms.base': 1000, 'icms.aliquota': 18, 'icms.valor': 180,
				'ipi.cst': '50', 'ipi.base': 1000, 'ipi.valor': 100,
				'pis.cst': '01', 'pis.base': 820, 'pis.valor': 13.53, 'cofins.base': 820, 'cofins.valor': 62.32,
				'icmsSt.valor': 0, 'difal.aplica': false, 'fcp.valor': 0, ...ibs(820, 0.82, 7.38), total: 1100,
			}],
			totais: { baseIcms: 1000, icms: 180, ipi: 100, pis: 13.53, cofins: 62.32, totalNota: 1100 },
			total: 1100,
		},
	},
	{
		id: 'S02',
		nome: 'Interestadual (SP → MG) a contribuinte para uso e consumo: IPI na base do ICMS 12 %, sem DIFAL na nota',
		entrada: venda(11, 9003, [item(9001, 10, 100)]),
		conta: [
			'IPI = 100,00; consumidor final do regime normal → IPI entra na base do ICMS',
			'ICMS = (1.000,00 + 100,00) × 12 % = 1.100,00 × 12 % = 132,00',
			'DIFAL: destinatário contribuinte → não sai na NF-e (recolhido pelo destinatário)',
			'PIS = (1.000,00 − 132,00) × 1,65 % = 868,00 × 1,65 % = 14,322 → 14,32; COFINS = 868,00 × 7,6 % = 65,968 → 65,97',
			'IBS/CBS: base 868,00 → IBS 0,868 → 0,87; CBS 7,812 → 7,81',
			'Total = 1.100,00',
		],
		esperado: {
			itens: [{
				'icms.base': 1100, 'icms.aliquota': 12, 'icms.valor': 132, 'ipi.valor': 100, 'difal.aplica': false, 'difal.valor': 0,
				'pis.base': 868, 'pis.valor': 14.32, 'cofins.valor': 65.97, ...ibs(868, 0.87, 7.81), total: 1100,
			}],
			totais: { baseIcms: 1100, icms: 132, totalNota: 1100 },
		},
	},
	{
		id: 'S03',
		nome: 'ST por MVA interna (SP): MVA 40 %, alíquota interna 18 %, ICMS próprio deduzido uma vez (decisão 1)',
		entrada: venda(11, 9001, [item(9004, 10, 50)]),
		conta: [
			'V = 10 × 50,00 = 500,00; ICMS próprio = 500,00 × 18 % = 90,00',
			'Base ST = 500,00 × (1 + 40 %) = 700,00; ST = 700,00 × 18 % − 90,00 = 126,00 − 90,00 = 36,00',
			'PIS = (500,00 − 90,00) × 1,65 % = 410,00 × 1,65 % = 6,765 → 6,77; COFINS = 410,00 × 7,6 % = 31,16',
			'IBS/CBS: base 410,00 → 0,41 / 3,69',
			'Total = 500,00 + 36,00 = 536,00',
		],
		esperado: {
			itens: [{
				'icms.cst': '010', 'icms.valor': 90, 'icmsSt.base': 700, 'icmsSt.margem': 40, 'icmsSt.aliquota': 18, 'icmsSt.valor': 36,
				'icmsSt.modalidade': 4, 'pis.valor': 6.77, 'cofins.valor': 31.16, ...ibs(410, 0.41, 3.69), total: 536,
			}],
			totais: { baseIcmsSt: 700, icmsSt: 36, totalNota: 536 },
		},
	},
	{
		id: 'S04',
		nome: 'ST por MVA com redução de base (CST 70): ICMS próprio e ST com incidência de 70 %, MVA 60 %',
		entrada: venda(11, 9001, [item(9005, 10, 50)]),
		conta: [
			'ICMS próprio: base = 500,00 × 70 % = 350,00; ICMS = 350,00 × 18 % = 63,00 (redução 30 %)',
			'Base ST = 500,00 × (1 + 60 %) × 70 % = 800,00 × 70 % = 560,00; ST = 560,00 × 18 % − 63,00 = 100,80 − 63,00 = 37,80',
			'PIS = (500,00 − 63,00) × 1,65 % = 437,00 × 1,65 % = 7,2105 → 7,21; COFINS = 437,00 × 7,6 % = 33,212 → 33,21',
			'IBS/CBS: base 437,00 → 0,437 → 0,44 / 3,933 → 3,93',
			'Total = 500,00 + 37,80 = 537,80',
		],
		esperado: {
			itens: [{
				'icms.cst': '070', 'icms.base': 350, 'icms.reducao': 30, 'icms.valor': 63, 'icmsSt.base': 560, 'icmsSt.reducao': 30,
				'icmsSt.valor': 37.8, 'pis.valor': 7.21, 'cofins.valor': 33.21, ...ibs(437, 0.44, 3.93), total: 537.8,
			}],
			totais: { icmsSt: 37.8, totalNota: 537.8 },
		},
	},
	{
		id: 'S05',
		nome: 'ST com base dupla (DUPLA_1) SP → MG para uso e consumo de contribuinte (ST do diferencial)',
		entrada: venda(11, 9003, [item(9006, 10, 100)]),
		conta: [
			'ICMS próprio = 1.000,00 × 12 % = 120,00',
			'Base dupla: (1.000,00 − 1.000,00 × 12 %) ÷ (1 − 18 %) = 880,00 ÷ 0,82 = 1.073,1707 → 1.073,17',
			'ST = 1.073,1707 × 18 % − 1.000,00 × 12 % = 193,1707 − 120,00 = 73,1707 → 73,17',
			'PIS = 880,00 × 1,65 % = 14,52; COFINS = 880,00 × 7,6 % = 66,88; IBS/CBS base 880,00 → 0,88 / 7,92',
			'Total = 1.000,00 + 73,17 = 1.073,17',
		],
		esperado: {
			itens: [{
				'icms.valor': 120, 'icmsSt.baseDupla': 'DUPLA_1', 'icmsSt.base': 1073.17, 'icmsSt.valor': 73.17, 'difal.aplica': false,
				'pis.valor': 14.52, 'cofins.valor': 66.88, ...ibs(880, 0.88, 7.92), total: 1073.17,
			}],
			totais: { icmsSt: 73.17, totalNota: 1073.17 },
		},
	},
	{
		id: 'S06',
		nome: 'DIFAL a consumidor final não contribuinte (SP → MG), base dupla (LC 190/2022), IPI na base',
		entrada: venda(11, 9004, [item(9001, 10, 100)], { presenca: 2 }),
		conta: [
			'IPI = 100,00 na base (consumidor final); ICMS = 1.100,00 × 12 % = 132,00',
			'Base do DIFAL = (1.100,00 − 132,00) ÷ (1 − 18 %) = 968,00 ÷ 0,82 = 1.180,4878 → 1.180,49',
			'DIFAL = 1.180,4878 × 18 % − 132,00 = 212,4878 − 132,00 = 80,4878 → 80,49 (100 % para MG)',
			'Sem regra de FCP para MG → FCP do destino 0',
			'PIS = 868,00 × 1,65 % = 14,32; COFINS = 65,97; IBS/CBS base 868,00 → 0,87 / 7,81',
			'Total = 1.100,00 (o DIFAL não entra no total da nota)',
		],
		esperado: {
			itens: [{
				'icms.base': 1100, 'icms.valor': 132, 'difal.aplica': true, 'difal.tipoBase': 'DUPLA', 'difal.base': 1180.49,
				'difal.aliquotaInterna': 18, 'difal.aliquotaInterestadual': 12, 'difal.valor': 80.49, 'difal.valorRemetente': 0,
				'difal.fcp.valor': 0, 'pis.valor': 14.32, 'cofins.valor': 65.97, total: 1100,
			}],
			totais: { baseDifal: 1180.49, difal: 80.49, fcpDestino: 0, totalNota: 1100 },
		},
	},
	{
		id: 'S07',
		nome: 'DIFAL a consumidor final não contribuinte (SP → RJ), base única, com FCP do destino 2 %',
		entrada: venda(11, 9005, [item(9006, 10, 100)], { presenca: 2 }),
		conta: [
			'ICMS = 1.000,00 × 12 % = 120,00',
			'Base única: DIFAL = 1.000,00 × (18 % − 12 %) = 60,00',
			'FCP do destino = 1.000,00 × 2 % = 20,00 (sem FCP próprio: vai para o grupo do destino)',
			'PIS = 880,00 × 1,65 % = 14,52; COFINS = 66,88; IBS/CBS 0,88 / 7,92',
			'Total = 1.000,00',
		],
		esperado: {
			itens: [{
				'icms.valor': 120, 'difal.tipoBase': 'UNICA', 'difal.base': 1000, 'difal.valor': 60, 'difal.fcp.base': 1000,
				'difal.fcp.aliquota': 2, 'difal.fcp.valor': 20, 'fcp.valor': 0, 'fcpSt.valor': 0, total: 1000,
			}],
			totais: { difal: 60, fcpDestino: 20, fcp: 0, totalNota: 1000 },
		},
	},
	{
		id: 'S08',
		nome: 'Produto importado (origem 1) SP → MG a não contribuinte: ICMS 4 % e DIFAL base dupla com 4 % (decisão 6)',
		entrada: venda(11, 9004, [item(9002, 10, 100)], { presenca: 2 }),
		conta: [
			'ICMS = 1.000,00 × 4 % = 40,00 (Resolução do Senado 13/2012, CST 100)',
			'Base do DIFAL = (1.000,00 − 40,00) ÷ 0,82 = 1.170,7317 → 1.170,73',
			'DIFAL = 1.170,7317 × 18 % − 40,00 = 210,7317 − 40,00 = 170,7317 → 170,73',
			'PIS = 960,00 × 1,65 % = 15,84; COFINS = 960,00 × 7,6 % = 72,96; IBS/CBS 0,96 / 8,64',
		],
		esperado: {
			itens: [{
				'icms.cst': '100', 'icms.aliquota': 4, 'icms.valor': 40, 'difal.aliquotaInterestadual': 4, 'difal.base': 1170.73,
				'difal.valor': 170.73, 'pis.valor': 15.84, 'cofins.valor': 72.96, ...ibs(960, 0.96, 8.64), total: 1000,
			}],
			totais: { difal: 170.73, totalNota: 1000 },
		},
	},
	{
		id: 'S09',
		nome: 'Modo ZERO do CALCULO_DIFAL_INTERESTADUAL (mesma nota do S07): base e alíquotas informadas, DIFAL 0',
		entrada: venda(11, 9005, [item(9006, 10, 100)], { presenca: 2 }),
		opcoes: { parametros: { calculoDifal: 'ZERO' } },
		conta: [
			'Decisão 6: ZERO = base e alíquotas informadas, valor 0 → base 1.000,00, 18 % e 12 %, DIFAL 0,00',
			'FCP do destino: base 1.000,00 e alíquota 2 % informadas, valor 0,00 (ponto 3 do fiscal, aprovado em 11/11/2026)',
		],
		esperado: {
			itens: [{
				'difal.aplica': true, 'difal.base': 1000, 'difal.aliquotaInterna': 18, 'difal.aliquotaInterestadual': 12,
				'difal.valor': 0, 'difal.fcp.base': 1000, 'difal.fcp.aliquota': 2, 'difal.fcp.valor': 0, 'icms.valor': 120, total: 1000,
			}],
			totais: { difal: 0, fcpDestino: 0, totalNota: 1000 },
		},
	},
	{
		id: 'S10',
		nome: 'RJ contribuinte revendedor: FCP-ST 2 % da tinta (somado no total); parafuso sem FCP próprio na interestadual (ponto 5)',
		entrada: venda(11, 9006, [item(9004, 10, 50), item(9001, 10, 100)]),
		conta: [
			'Tinta: ICMS = 500,00 × 12 % = 60,00; base ST = 500,00 × 1,40 = 700,00; ST = 700,00 × 20 % − 60,00 = 80,00',
			'Tinta: FCP-ST = 700,00 × 2 % = 14,00 (regra manda somar no total); total do item = 500,00 + 80,00 + 14,00 = 594,00',
			'Tinta: PIS = 440,00 × 1,65 % = 7,26; COFINS = 440,00 × 7,6 % = 33,44',
			'Parafuso: IPI 100,00 fora da base; ICMS = 1.000,00 × 12 % = 120,00; FCP próprio 0,00: SP → RJ é interestadual (ponto 5 do fiscal: a regra de FCP do RJ vale só na operação interna)',
			'Parafuso: PIS = 880,00 × 1,65 % = 14,52; COFINS = 66,88; total do item = 1.100,00',
			'Total da nota = 594,00 + 1.100,00 = 1.694,00',
		],
		esperado: {
			itens: [
				{ 'icms.valor': 60, 'icmsSt.base': 700, 'icmsSt.aliquota': 20, 'icmsSt.valor': 80, 'fcpSt.base': 700, 'fcpSt.aliquota': 2, 'fcpSt.valor': 14, 'fcpSt.somarTotalNota': true, 'fcp.valor': 0, 'pis.valor': 7.26, 'cofins.valor': 33.44, total: 594 },
				{ 'icms.valor': 120, 'fcp.base': 0, 'fcp.aliquota': 0, 'fcp.valor': 0, 'fcpSt.valor': 0, 'ipi.valor': 100, 'pis.valor': 14.52, 'cofins.valor': 66.88, total: 1100 },
			],
			totais: { icms: 180, icmsSt: 80, baseFcpSt: 700, fcpSt: 14, fcpStSomadoTotal: 14, baseFcp: 0, fcp: 0, ipi: 100, totalNota: 1694 },
		},
	},
	{
		id: 'S11',
		nome: 'Simples Nacional (CSOSN 101) com crédito pela alíquota mensal de novembro (2,56 %)',
		entrada: venda(12, 9001, [item(9001, 10, 100)]),
		conta: [
			'Regra do Simples com alíquota mensal: último mês até a emissão (10/11/2026) = novembro, 2,56 % (dezembro, 9,99 %, é futuro)',
			'Crédito = 1.000,00 × 2,56 % = 25,60; ICMS destacado 0 (base 0)',
			'IPI: regra só do regime normal → sem IPI; PIS/COFINS CST 49 sem alíquota → base 0,00 e valor 0,00 (ponto 9 do fiscal, aprovado em 11/11/2026)',
			'IBS/CBS: sem regra para o Simples → base calculada (1.000,00) e valores 0 (decisão 9 da etapa 3)',
			'Total = 1.000,00',
		],
		esperado: {
			itens: [{
				'icms.cst': '0101', 'icms.base': 0, 'icms.valor': 0, 'icms.creditoSimples.aliquota': 2.56, 'icms.creditoSimples.valor': 25.6,
				'ipi.valor': 0, 'pis.cst': '49', 'pis.base': 0, 'pis.valor': 0, 'cofins.cst': '49', 'cofins.base': 0, 'cofins.valor': 0, 'ibscbs.regraId': 0, 'ibscbs.base': 1000, 'ibscbs.cbs.valor': 0, total: 1000,
			}],
			totais: { icms: 0, creditoSimples: 25.6, totalNota: 1000 },
		},
	},
	{
		id: 'S12',
		nome: 'Desoneração (CST 40, regra com "usar desoneração", sem valor no cabeçalho): 18 % sobre a base calculada',
		entrada: venda(11, 9001, [item(9007, 10, 100)]),
		conta: [
			'Decisão 3 da etapa 2: sem valor no cabeçalho → desonerado = base calculada × alíquota = 1.000,00 × 18 % = 180,00',
			'ICMS do item: base 0, valor 0; total = 1.000,00 − 180,00 = 820,00 (deduz o desonerado)',
			'PIS = 1.000,00 × 1,65 % = 16,50; COFINS = 76,00 (sem ICMS destacado); IBS/CBS base 1.000,00 → 1,00 / 9,00',
		],
		esperado: {
			itens: [{
				'icms.cst': '040', 'icms.base': 0, 'icms.valor': 0, 'icms.desoneracao.valor': 180, 'difal.aplica': false,
				'pis.base': 1000, 'pis.valor': 16.5, 'cofins.valor': 76, ...ibs(1000, 1, 9), total: 820,
			}],
			totais: { icmsDesonerado: 180, totalNota: 820 },
		},
	},
	{
		id: 'S13',
		nome: 'Frete no cabeçalho rateado, redução de base (CST 20) e PIS/COFINS sem o ICMS por item (decisão 4)',
		entrada: venda(11, 9001, [item(9001, 10, 100), item(9003, 5, 200)], { cabecalho: { frete: 100 } }),
		conta: [
			'Rateio do frete pelo líquido (1.000,00 e 1.000,00): 50,00 e 50,00',
			'Parafuso: IPI = 1.000,00 × 10 % = 100,00 (frete fora da base do IPI); ICMS = (1.000,00 + 50,00) × 18 % = 189,00',
			'Parafuso: PIS = (1.000,00 − 189,00) × 1,65 % = 811,00 × 1,65 % = 13,3815 → 13,38; COFINS = 811,00 × 7,6 % = 61,636 → 61,64',
			'Parafuso: IBS/CBS base 811,00 → 0,811 → 0,81 / 7,299 → 7,30; total = 1.000,00 + 50,00 + 100,00 = 1.150,00',
			'Piso: ICMS: base = 1.050,00 × 70 % = 735,00; ICMS = 132,30',
			'Piso: PIS = (1.000,00 − 132,30) × 1,65 % = 867,70 × 1,65 % = 14,317 → 14,32; COFINS = 867,70 × 7,6 % = 65,945 → 65,95',
			'Piso: IBS/CBS base 867,70 → 0,8677 → 0,87 / 7,8093 → 7,81; total = 1.050,00',
			'Nota: base ICMS 1.785,00, ICMS 321,30, PIS 27,70, COFINS 127,59, total 2.200,00',
		],
		esperado: {
			itens: [
				{ frete: 50, 'ipi.base': 1000, 'ipi.valor': 100, 'icms.base': 1050, 'icms.valor': 189, 'pis.base': 811, 'pis.valor': 13.38, 'cofins.valor': 61.64, ...ibs(811, 0.81, 7.3), total: 1150 },
				{ frete: 50, 'icms.cst': '020', 'icms.base': 735, 'icms.reducao': 30, 'icms.valor': 132.3, 'pis.base': 867.7, 'pis.valor': 14.32, 'cofins.valor': 65.95, ...ibs(867.7, 0.87, 7.81), total: 1050 },
			],
			totais: { frete: 100, baseIcms: 1785, icms: 321.3, pis: 27.7, cofins: 127.59, totalNota: 2200 },
		},
	},
	{
		id: 'S14a',
		nome: 'Desconto explícito (empresa 11): desconto fora da base do ICMS (regra), dentro da base do IPI',
		entrada: venda(11, 9001, [item(9001, 10, 100, { desconto: 100 })]),
		conta: [
			'Explícito: IPI só tira o desconto com SUBTRAI_DESCONTO_BASE_IPI (N) → base 1.000,00, IPI 100,00',
			'ICMS: regra com SUBTRAI_DESCONTO_BASE_ICMS = S → base 900,00, ICMS 162,00',
			'PIS = (900,00 − 162,00) × 1,65 % = 738,00 × 1,65 % = 12,177 → 12,18; COFINS = 738,00 × 7,6 % = 56,088 → 56,09',
			'IBS/CBS base = 1.000,00 − 100,00 − 162,00 = 738,00 → 0,738 → 0,74 / 6,642 → 6,64',
			'Total = 1.000,00 − 100,00 + 100,00 = 1.000,00',
		],
		esperado: {
			itens: [{
				desconto: 100, 'ipi.base': 1000, 'ipi.valor': 100, 'icms.base': 900, 'icms.valor': 162, 'pis.base': 738,
				'pis.valor': 12.18, 'cofins.valor': 56.09, ...ibs(738, 0.74, 6.64), total: 1000,
			}],
			totais: { desconto: 100, ipi: 100, icms: 162, totalNota: 1000 },
		},
	},
	{
		id: 'S14b',
		nome: 'Desconto implícito (empresa 13): o desconto sai da base de todos os impostos',
		entrada: { ...venda(13, 9001, [item(9001, 10, 100, { desconto: 100 })]) },
		conta: [
			'Implícito: IPI = 900,00 × 10 % = 90,00; ICMS = 900,00 × 18 % = 162,00',
			'PIS/COFINS e IBS/CBS iguais ao S14a (base 738,00)',
			'Total = 1.000,00 − 100,00 + 90,00 = 990,00',
		],
		esperado: {
			itens: [{
				'ipi.base': 900, 'ipi.valor': 90, 'icms.base': 900, 'icms.valor': 162, 'pis.base': 738, 'pis.valor': 12.18,
				'cofins.valor': 56.09, ...ibs(738, 0.74, 6.64), total: 990,
			}],
			totais: { ipi: 90, totalNota: 990 },
		},
	},
	{
		id: 'S15',
		nome: 'Devolução de venda com a nota de origem fictícia 99001 (2 de 10 parafusos): regras copiadas do item de origem',
		entrada: {
			empresa_id: 11, cliente_id: 9001, transacao: 902, data_emissao: DATA, presenca: 9, frete: 9,
			produtos: [{ produto: 9001, quantidade: 2, origem: { nota: 99001, item: 1 } }],
		},
		conta: [
			'Quantidade 2, unitário da origem 100,00 → 200,00; desconto proporcional 0',
			'IPI copiado com o CST invertido (50 → 00): 200,00 × 10 % = 20,00, informado como IPI devolvido (vIPIDevol; ponto 17 do fiscal), vIPI 0,00',
			'ICMS copiado (CST 000, 18 %): 200,00 × 18 % = 36,00',
			'PIS = (200,00 − 36,00) × 1,65 % = 164,00 × 1,65 % = 2,706 → 2,71; COFINS = 164,00 × 7,6 % = 12,464 → 12,46',
			'IBS/CBS copiado do item de origem: base 164,00 → 0,164 → 0,16 / 1,476 → 1,48',
			'Saldo da origem: 10 − 0 = 10; total = 200,00 + 20,00 = 220,00',
		],
		esperado: {
			itens: [{
				valorProdutos: 200, 'ipi.cst': '00', 'ipi.base': 200, 'ipi.valor': 0, 'ipi.valorDevolvido': 20, 'devolucao.ipiDevolvido': true, 'icms.cst': '000', 'icms.valor': 36, 'pis.valor': 2.71,
				'cofins.valor': 12.46, ...ibs(164, 0.16, 1.48), 'devolucao.nota': 99001, 'devolucao.saldo': 10, total: 220,
			}],
			totais: { icms: 36, ipi: 0, ipiDevolvido: 20, totalNota: 220 },
		},
	},
	{
		id: 'S15b',
		nome: 'Devolução acima do saldo (12 de 10): só aviso no cálculo (decisão 7 da etapa 4)',
		entrada: {
			empresa_id: 11, cliente_id: 9001, transacao: 902, data_emissao: DATA, presenca: 9, frete: 9,
			produtos: [{ produto: 9001, quantidade: 12, origem: { nota: 99001, item: 1 } }],
		},
		conta: ['12 × 100,00 = 1.200,00; ICMS 216,00; IPI devolvido 120,00 (ponto 17); aviso "maior que o saldo"'],
		esperado: {
			itens: [{ valorProdutos: 1200, 'icms.valor': 216, 'ipi.valor': 0, 'ipi.valorDevolvido': 120 }],
			avisos: ['maior que o saldo'],
		},
	},
	{
		id: 'S16',
		nome: 'Consumidor final não contribuinte em SP, presencial (NFC-e): IPI na base do ICMS',
		entrada: venda(11, 9007, [item(9001, 10, 100)], { presenca: 1, frete: 9 }),
		conta: [
			'ICMS = (1.000,00 + 100,00) × 18 % = 198,00',
			'PIS = (1.000,00 − 198,00) × 1,65 % = 802,00 × 1,65 % = 13,233 → 13,23; COFINS = 802,00 × 7,6 % = 60,952 → 60,95',
			'IBS/CBS base 802,00 → 0,80 / 7,218 → 7,22; total 1.100,00',
		],
		esperado: {
			itens: [{ 'icms.base': 1100, 'icms.valor': 198, 'pis.valor': 13.23, 'cofins.valor': 60.95, ...ibs(802, 0.8, 7.22), total: 1100 }],
			totais: { totalNota: 1100 },
		},
	},
	{
		id: 'S17',
		nome: 'Não contribuinte de MG comprando presencialmente sem frete: operação interna (18 %), sem DIFAL',
		entrada: venda(11, 9004, [item(9006, 10, 100)], { presenca: 1, frete: 9 }),
		conta: [
			'Consumidor final + presencial (1) + sem frete (9) → UF de destino efetiva = SP (uFuncoesRegrasImpostos)',
			'ICMS = 1.000,00 × 18 % = 180,00 (regra interna do tubo); DIFAL não se aplica (mesma UF)',
			'PIS = 820,00 × 1,65 % = 13,53; COFINS = 62,32; IBS/CBS 0,82 / 7,38',
		],
		esperado: {
			cabecalho: { presencialSemFrete: true, ufDestinoEfetiva: 'SP' },
			itens: [{ 'icms.aliquota': 18, 'icms.valor': 180, 'difal.aplica': false, 'pis.valor': 13.53, 'cofins.valor': 62.32, ...ibs(820, 0.82, 7.38), total: 1000 }],
		},
	},
	{
		id: 'S18',
		nome: 'ST pela carga tributária média (CTM 5 % do CNAE do cliente)',
		entrada: venda(11, 9008, [item(9009, 10, 100)]),
		conta: [
			'ICMS próprio = 1.000,00 × 18 % = 180,00',
			'CTM: valor da ST = 1.000,00 × 5 % = 50,00; base da ST = (180,00 + 50,00) ÷ 18 % = 1.277,7778 → 1.277,78',
			'PIS = 820,00 × 1,65 % = 13,53; COFINS = 62,32; total = 1.000,00 + 50,00 = 1.050,00',
		],
		esperado: {
			itens: [{ 'icms.valor': 180, 'icmsSt.ctm': 5, 'icmsSt.valor': 50, 'icmsSt.base': 1277.78, 'pis.valor': 13.53, 'cofins.valor': 62.32, total: 1050 }],
			totais: { icmsSt: 50, totalNota: 1050 },
		},
	},
	{
		id: 'S19',
		nome: 'ICMS monofásico cobrado anteriormente (CST 61): R$ 1,12 por litro (decisão 14), PIS/COFINS CST 04',
		entrada: venda(11, 9001, [item(9008, 100, 6)]),
		conta: [
			'qBCMonoRet = 100 × 1 = 100; vICMSMonoRet = 100 × 1,12 = 112,00 (informativo, fora do total)',
			'ICMS próprio 0 (incidência 0); PIS/COFINS CST 04 → base e valor 0 (decisão 11 da etapa 4)',
			'IBS/CBS base 600,00 → 0,60 / 5,40; total 600,00',
		],
		esperado: {
			itens: [{
				'icms.cst': '061', 'icms.valor': 0, 'monofasico.quantidadeBase': 100, 'monofasico.aliquotaAdRem': 1.12, 'monofasico.valor': 112,
				'pis.cst': '04', 'pis.base': 0, 'pis.valor': 0, 'cofins.base': 0, ...ibs(600, 0.6, 5.4), total: 600,
			}],
			totais: { monofasico: 112, totalNota: 600 },
		},
	},
	{
		id: 'S20',
		nome: 'Desconto do cabeçalho (R$ 10,00) rateado entre 3 itens iguais: truncado, sobra no último',
		entrada: venda(11, 9001, [item(9001, 1, 100), item(9001, 1, 100), item(9001, 1, 100)], { cabecalho: { desconto: 10 } }),
		conta: [
			'Rateio truncado: 10,00 × 100 ÷ 300 = 3,333 → 3,33; 3,33; último = 10,00 − 6,66 = 3,34',
			'ICMS (desconto fora da base pela regra): 96,67 × 18 % = 17,4006 → 17,40; 17,40; 96,66 × 18 % = 17,3988 → 17,40',
			'IPI (explícito, sem subtrair): 100,00 × 10 % = 10,00 em cada item',
			'PIS: (96,67 − 17,40) × 1,65 % = 79,27 × 1,65 % = 1,3080 → 1,31; 1,31; (96,66 − 17,40) = 79,26 → 1,3078 → 1,31',
			'COFINS: 79,27 × 7,6 % = 6,0245 → 6,02; 6,02; 79,26 × 7,6 % = 6,0238 → 6,02',
			'Nota: desconto 10,00, ICMS 52,20, IPI 30,00, PIS 3,93, COFINS 18,06, total = 300,00 − 10,00 + 30,00 = 320,00',
		],
		esperado: {
			itens: [
				{ desconto: 3.33, 'icms.base': 96.67, 'icms.valor': 17.4, 'ipi.valor': 10, 'pis.base': 79.27, 'pis.valor': 1.31, 'cofins.valor': 6.02, total: 106.67 },
				{ desconto: 3.33, 'icms.valor': 17.4, 'pis.valor': 1.31, total: 106.67 },
				{ desconto: 3.34, 'icms.base': 96.66, 'icms.valor': 17.4, 'pis.base': 79.26, 'pis.valor': 1.31, 'cofins.valor': 6.02, total: 106.66 },
			],
			totais: { desconto: 10, icms: 52.2, ipi: 30, pis: 3.93, cofins: 18.06, totalNota: 320 },
		},
	},
	{
		id: 'S21',
		nome: 'ST por MVA com o IPI na base da ST (SOMAR_TOTAL_IPI_BASE_ICMSST), venda interna a revendedor',
		entrada: venda(11, 9001, [item(9010, 10, 100)]),
		conta: [
			'IPI = 1.000,00 × 5 % = 50,00 (fora da base do ICMS próprio: revenda)',
			'ICMS próprio = 1.000,00 × 18 % = 180,00',
			'Base ST = (1.000,00 + 50,00) × 1,40 = 1.470,00; ST = 1.470,00 × 18 % − 180,00 = 264,60 − 180,00 = 84,60',
			'PIS = 820,00 × 1,65 % = 13,53; COFINS = 62,32; total = 1.000,00 + 50,00 + 84,60 = 1.134,60',
		],
		esperado: {
			itens: [{ 'ipi.valor': 50, 'icms.base': 1000, 'icms.valor': 180, 'icmsSt.base': 1470, 'icmsSt.valor': 84.6, 'pis.valor': 13.53, 'cofins.valor': 62.32, total: 1134.6 }],
			totais: { icmsSt: 84.6, totalNota: 1134.6 },
		},
	},
	{
		id: 'S22',
		nome: 'ST por MVA sem alíquota de subtração na regra: deduz o ICMS próprio (ponto 1 do fiscal)',
		entrada: venda(11, 9001, [item(9011, 10, 50)]),
		conta: [
			'V = 10 × 50,00 = 500,00; ICMS próprio = 500,00 × 18 % = 90,00',
			'Regra sem ALIQ_SUBTR: dedução = ICMS próprio do item (antes: nenhuma, ST cheia de 126,00)',
			'Base ST = 500,00 × 1,40 = 700,00; ST = 700,00 × 18 % − 90,00 = 126,00 − 90,00 = 36,00',
			'PIS = 410,00 × 1,65 % = 6,765 → 6,77; COFINS = 410,00 × 7,6 % = 31,16; IBS/CBS base 410,00 → 0,41 / 3,69',
			'Total = 500,00 + 36,00 = 536,00',
		],
		esperado: {
			itens: [{
				'icms.cst': '010', 'icms.valor': 90, 'icmsSubtracao.aliquota': 0, 'icmsSt.base': 700, 'icmsSt.aliquota': 18,
				'icmsSt.deducao': 90, 'icmsSt.valor': 36, 'pis.valor': 6.77, 'cofins.valor': 31.16, ...ibs(410, 0.41, 3.69), total: 536,
			}],
			totais: { icmsSt: 36, totalNota: 536 },
		},
	},
	{
		id: 'S23a',
		nome: 'DIFAL base dupla SP → RJ com FCP do destino 2 %, sem o RJ no parâmetro: divisor sem o FCP (como antes)',
		entrada: venda(11, 9005, [item(9001, 10, 100)], { presenca: 2 }),
		opcoes: { parametros: { ufsFcpDivisorDifal: [] } },
		conta: [
			'IPI = 100,00 na base (consumidor final); ICMS = 1.100,00 × 12 % = 132,00',
			'Base dupla = (1.100,00 − 132,00) ÷ (1 − 18 %) = 968,00 ÷ 0,82 = 1.180,4878 → 1.180,49',
			'DIFAL = 1.180,4878 × 18 % − 132,00 = 212,4878 − 132,00 = 80,4878 → 80,49',
			'FCP do destino = 1.180,4878 × 2 % = 23,6098 → 23,61; sem FCP próprio (o FCP vai para o destino)',
			'PIS = 868,00 × 1,65 % = 14,32; COFINS = 65,97; total = 1.100,00',
		],
		esperado: {
			itens: [{
				'icms.base': 1100, 'icms.valor': 132, 'difal.aplica': true, 'difal.tipoBase': 'DUPLA', 'difal.fcpNoDivisor': false,
				'difal.base': 1180.49, 'difal.valor': 80.49, 'difal.fcp.base': 1180.49, 'difal.fcp.aliquota': 2, 'difal.fcp.valor': 23.61,
				'fcp.valor': 0, 'pis.valor': 14.32, 'cofins.valor': 65.97, total: 1100,
			}],
			totais: { difal: 80.49, fcpDestino: 23.61, totalNota: 1100 },
		},
	},
	{
		id: 'S23b',
		nome: 'DIFAL base dupla SP → RJ com o RJ no parâmetro "UFs que somam o FCP no divisor" (ponto 4 do fiscal)',
		entrada: venda(11, 9005, [item(9001, 10, 100)], { presenca: 2 }),
		opcoes: { parametros: { ufsFcpDivisorDifal: ['RJ'] } },
		conta: [
			'ICMS = 1.100,00 × 12 % = 132,00',
			'Base dupla = (1.100,00 − 132,00) ÷ (1 − (18 % + 2 %)) = 968,00 ÷ 0,80 = 1.210,00',
			'DIFAL = 1.210,00 × 18 % − 132,00 = 217,80 − 132,00 = 85,80',
			'FCP do destino = 1.210,00 × 2 % = 24,20',
			'Total = 1.100,00 (o DIFAL e o FCP do destino não entram no total da nota)',
		],
		esperado: {
			itens: [{
				'difal.fcpNoDivisor': true, 'difal.base': 1210, 'difal.valor': 85.8, 'difal.fcp.base': 1210, 'difal.fcp.valor': 24.2, total: 1100,
			}],
			totais: { difal: 85.8, fcpDestino: 24.2, totalNota: 1100 },
		},
	},
	{
		id: 'S24',
		nome: 'Transação que não calcula tributos (903): ICMS, IPI e PIS/COFINS zerados e IBS/CBS pela regra (ponto 14 do fiscal)',
		entrada: venda(11, 9001, [item(9001, 10, 100)], { transacao: 903 }),
		conta: [
			'Transação 903 com TRIBUT = N: sem ICMS, IPI, PIS/COFINS (aviso "não calcula tributos")',
			'IBS/CBS pela regra "Teste dourado: IBS/CBS 2026": base = 1.000,00 − 0 − 0 de ICMS = 1.000,00; IBS 1,00; CBS 9,00',
			'Total = 1.000,00',
		],
		esperado: {
			itens: [{ 'icms.valor': 0, 'ipi.valor': 0, 'pis.valor': 0, 'cofins.valor': 0, 'ibscbs.cst': '000', ...ibs(1000, 1, 9), total: 1000 }],
			totais: { icms: 0, ipi: 0, totalNota: 1000 },
			total: 1000,
			avisos: ['não calcula tributos'],
		},
	},
];

const pegar = (obj, caminho) => caminho.split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);

/**
 * Diferenças entre o esperado do cenário e a saída de calcular() (lista vazia = igual). Números comparados exatamente
 * (a saída já vem arredondada em 2 casas; alíquotas como na regra).
 */
function comparar(cenario, r) {
	const dif = [];
	const conferir = (rotulo, obtido, esperado) => {
		if (obtido !== esperado) dif.push(`${rotulo}: esperado ${JSON.stringify(esperado)}, obtido ${JSON.stringify(obtido)}`);
	};
	const e = cenario.esperado;
	const itens = (r.produtos && r.produtos.itens) || [];
	(e.itens || []).forEach((esp, i) => {
		for (const [k, v] of Object.entries(esp)) conferir(`item ${i + 1} ${k}`, pegar(itens[i], k), v);
	});
	for (const [k, v] of Object.entries(e.totais || {})) conferir(`totais ${k}`, pegar(r.produtos && r.produtos.totais, k), v);
	for (const [k, v] of Object.entries(e.cabecalho || {})) conferir(`cabeçalho ${k}`, pegar(r.cabecalho, k), v);
	if (e.total !== undefined) conferir('total da nota', r.total && r.total.total, e.total);
	for (const a of e.avisos || []) if (!(r.avisos || []).some((x) => x.includes(a))) dif.push(`aviso esperado não apareceu: "${a}"`);
	return dif;
}

module.exports = { CENARIOS, DATA, comparar, pegar };
