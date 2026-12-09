const { num, arred } = require('../numero');
const rateio = require('./rateio');

/*
 * Importação completa (etapa 4): reajuste do valor do item pela TEC, despesas aduaneiras, IOF, Siscomex e AFRMM e o
 * "total da nota igual à base do ICMS". Funções puras. O II e a base do ICMS "por dentro" ficam em ipi.js e icms.js.
 *
 * Como o desktop faz (NF.pas; levantamento 02_produtos_tela.md, seções 3.1, 4.3 e 5.1):
 * - Reajuste pela TEC (RecalcTributos l. 6851-6876): na entrada do exterior, quando a TEC da regra de IPI/II é diferente
 *   da TEC com que o item foi digitado, o total do item é tratado como "com o II por dentro" da TEC antiga e refeito com
 *   a nova: L = total (− desconto no implícito); II antigo = L × TEC_ant ÷ (TEC_ant + 100); base do II = L − II antigo;
 *   II novo = base × TEC_nova ÷ 100 (2 casas); total = base + II novo (+ desconto no implícito); unitário = total ÷
 *   quantidade. Com os tributos desligados (l. 7236-7256) o II sai do total (TEC nova = 0).
 * - Aduaneiras e IOF (TotalizaProd l. 18140-18207): as colunas do item são rateadas de DESP_ADUAN e DESP_IOF, que o
 *   desktop zera ao iniciar ou refazer a nota (l. 14149, 16822, 20644, 20888) e que só a composição de outras despesas
 *   preenche (botão ao lado de "Outras despesas", _Shared/EditOutrasDesp.pas: soma das despesas de tipo aduaneira e
 *   IOF; também na nota de entrada do SAX Web, services/vendas/composicao_despesa.js paraNota). Sem a composição ficam
 *   0; com ela, o valor já está incluso em "Outras despesas acessórias", como diz a dica da coluna (l. 48116). O
 *   usuário lança aduaneiras, Siscomex e AFRMM em "outras despesas", que só entram na base do ICMS com "somar outras
 *   despesas na base do ICMS" (cad_nf.SOMAR_OUTRAS_DESPESAS_BASE_ICMS). No XML: vDespAdu = DESP_ADUAN do item e vIOF =
 *   IOF do item; o AFRMM vai só na DI (di_fatur.VALOR_AFRMM → vAFRMM). Siscomex não existe no desktop.
 * - Cálculo de importação na base do ICMS (CALCULO_IMPORTACAO_BASE_ICMS da regra): base ÷ (1 − alíquota) — em icms.js.
 *   Com CALCULO_IMPORTACAO_TOTAL_NF também marcado (no 1º item), o total da nota passa a ser a base do ICMS
 *   (TotalizaNF l. 19451-19460).
 *
 * Aqui (ponto 16 do fiscal, aprovado em 11/11/2026; antes questão fiscal 13):
 * - Aduaneiras, IOF, Siscomex e AFRMM podem ser informados no cabeçalho (rateados pelo líquido do item, como frete) ou no
 *   item; saem no item e nos totais (para o XML: vDespAdu, vIOF; AFRMM da DI) e não entram no total da nota.
 * - Aduaneiras, Siscomex e AFRMM entram na base do ICMS da importação (LC 87/96, art. 13, V: "quaisquer despesas
 *   aduaneiras"), antes do "por dentro", POR PADRÃO; o IOF continua fora. Opção `despesasImportacaoNaBaseIcms`:
 *   omitida ou true = essas três; false = nenhuma (como antes); lista (ex.: ['aduaneiras']) = só as escolhidas (o IOF
 *   só entra quando listado).
 * - Diferença do desktop: no desktop essas colunas só têm valor com a composição de outras despesas, e as despesas só
 *   entram na base quando o usuário as lança em "outras despesas" com "somar outras despesas na base do ICMS".
 *
 * Diferenças do desktop:
 * - Reajuste pela TEC só quando o II incide no total dos produtos (II_INCIDE_TOTAL_PRODUTOS): sem isso o II não está
 *   dentro do valor e o desktop o tirava mesmo assim.
 * - "Total da nota = base do ICMS" por item (cada item marcado vale a sua base), em vez de decidir pelo 1º item e trocar
 *   o total inteiro: com todos os itens marcados o resultado é o mesmo. Item sem base do ICMS (suspensão/isenção,
 *   incidência 0) fica com o total calculado — o desktop zeraria o total da nota (na engepad a nota 25124, CST 550 com
 *   incidência 0 e as duas marcas, gravou o total normal).
 */

const DESPESAS = ['aduaneiras', 'iof', 'siscomex', 'afrmm'];
/** Despesas que entram na base do ICMS da importação por padrão (ponto 16 do fiscal; o IOF fica fora). */
const DESPESAS_NA_BASE_PADRAO = ['aduaneiras', 'siscomex', 'afrmm'];

/**
 * Reajuste do valor do item pela TEC da regra (pura).
 * @param {object} p
 * @param {number} p.valor vProd do item como digitado
 * @param {number} [p.desconto] desconto do item
 * @param {string} [p.tipoDesconto] TIPO_DESC_TRIBUT ('I' implícito, 'E' explícito)
 * @param {number} p.tecAnterior TEC com que o valor foi formado
 * @param {number} p.tecNova TEC da regra (0 = tirar o II do valor)
 * @param {boolean} [p.incideTotal] II incide no total dos produtos (padrão true)
 * @returns {{ reajustado: boolean, valor: number, baseII: number, iiAnterior: number, iiNovo: number }}
 */
function reajustarPelaTec({ valor, desconto = 0, tipoDesconto = 'E', tecAnterior, tecNova, incideTotal = true }) {
	const v = num(valor);
	const ant = num(tecAnterior);
	const nova = num(tecNova);
	const igual = { reajustado: false, valor: v, baseII: 0, iiAnterior: 0, iiNovo: 0 };
	if (!incideTotal || arred(ant) === arred(nova)) return igual;
	const implicito = String(tipoDesconto || '').toUpperCase() === 'I';
	const d = num(desconto);
	const l = implicito ? v - d : v;
	const iiAnterior = (l * ant) / (ant + 100);
	const baseII = l - iiAnterior;
	const iiNovo = arred((baseII * nova) / 100);
	return {
		reajustado: true,
		valor: arred(baseII + iiNovo + (implicito ? d : 0)),
		baseII: arred(baseII),
		iiAnterior: arred(iiAnterior),
		iiNovo,
	};
}

/**
 * Despesas de importação do cabeçalho rateadas pelos itens (líquido = produtos − desconto, arredondado, sobra no último
 * com valor), como o rateio de aduaneiras/IOF do desktop. Valores do item (informados) prevalecem quando o cabeçalho não
 * traz a despesa. Pura.
 * @param {number[]} liquidos líquido de cada item
 * @param {object} [cabecalho] `{ aduaneiras, iof, siscomex, afrmm }`
 * @param {object[]} [doItem] `{ aduaneiras, iof, siscomex, afrmm }` informados em cada item
 * @returns {object[]} por item `{ aduaneiras, iof, siscomex, afrmm }`
 */
function ratearDespesas(liquidos, cabecalho = {}, doItem = []) {
	const partes = liquidos.map((_, i) => {
		const d = doItem[i] || {};
		return Object.fromEntries(DESPESAS.map((k) => [k, arred(d[k])]));
	});
	for (const k of DESPESAS) {
		const v = cabecalho && cabecalho[k];
		if (v === undefined || v === null || v === '') continue;
		rateio.ratearDespesa(liquidos, v).forEach((p, i) => { partes[i][k] = p; });
	}
	return partes;
}

/**
 * Parte das despesas de importação que entra na base do ICMS (pura). Só na importação (ctx.importacao).
 * @param {object} despesas `{ aduaneiras, iof, siscomex, afrmm }` do item
 * @param {boolean|string[]} [opcao] `despesasImportacaoNaBaseIcms`: omitida ou true = aduaneiras, Siscomex e AFRMM;
 *   false = nenhuma; lista = só as escolhidas
 * @returns {number}
 */
function despesasNaBaseIcms(despesas, opcao) {
	if (opcao === false || opcao === null || !despesas) return 0;
	const lista = Array.isArray(opcao) ? opcao.filter((k) => DESPESAS.includes(k)) : DESPESAS_NA_BASE_PADRAO;
	return arred(lista.reduce((s, k) => s + num(despesas[k]), 0));
}

module.exports = { DESPESAS, DESPESAS_NA_BASE_PADRAO, reajustarPelaTec, ratearDespesas, despesasNaBaseIcms };
