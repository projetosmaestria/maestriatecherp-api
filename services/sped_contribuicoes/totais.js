const regras = require('./regras');

/*
 * SPED PIS/COFINS: totais do período a partir dos itens que entraram no arquivo. Alimenta o 0110/0111 (tipo de contribuição
 * e receita bruta do rateio) e a conferência; as listas de devoluções são a base dos ajustes do bloco M (apuracao.js).
 */

const { n, r2, cst2, REGIME } = regras;
const isoData = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

const novo = () => ({
	notas: 0, excluidas: {}, documentos: { A100: 0, C100: 0, C500: 0, D100: 0, D500: 0 }, fretesSemCredito: [], fretesMarcados: [], creditosConferiveis: [], receitas: {}, creditos: {},
	devolucoesVenda: [], devolucoesCompra: [], valorZerado: { itens: 0, pis: 0, cofins: 0 }, receitaBruta: { tributada: 0, naoTributada: 0, exportacao: 0, cumulativa: 0 }, aliquotaEspecifica: false,
});

function somar(destino, chave, i, valor) {
	if (!destino[chave]) destino[chave] = { itens: 0, valor: 0, bcPis: 0, pis: 0, bcCofins: 0, cofins: 0 };
	const g = destino[chave];
	g.itens++;
	g.valor = r2(g.valor + valor);
	for (const c of ['bcPis', 'pis', 'bcCofins', 'cofins']) g[c] = r2(g[c] + i[c]);
}

/** Acumula um documento que entrou. As naturezas dos créditos já estão em i.nat. */
function acumular(resumo, reg, doc, regime, filial) {
	const { nota, itens } = doc;
	resumo.documentos[reg]++;
	const devolucao = (lista) => (i) => lista.push({ codigo: Number(nota.CODIGO), numero: Number(nota.NUMERO_NF), item: Number(i.it.ITEM), cfop: i.cfop, valor: r2(i.total - i.desc), cst: cst2(i.it.CST_PIS), data: isoData(nota.DATA_SAIDA_ENTRADA), filial,
		bcPis: r2(i.it.BASE_PIS), pis: r2(i.it.VALOR_PIS), bcCofins: r2(i.it.BASE_COFINS), cofins: r2(i.it.VALOR_COFINS), aliqPis: n(i.it.ALIQ_PIS), aliqCofins: n(i.it.ALIQ_COFINS) });
	for (const i of itens) {
		if (i.tipo === 'ESTORNO') devolucao(resumo.devolucoesCompra)(i);
		if (i.tipo === 'DEVOLUCAO') devolucao(resumo.devolucoesVenda)(i);
		// fora do C170 (em que o validador usa o CFOP), a natureza do crédito pode ser trocada na conferência
		if (i.tipo === 'CREDITO' && reg !== 'C100') {
			resumo.creditosConferiveis.push({ codigo: Number(nota.CODIGO), item: Number(i.it.ITEM), registro: reg, filial, numero: Number(nota.NUMERO_NF), data: isoData(nota.DATA_SAIDA_ENTRADA), participante: `${nota.CLI_FOR}${nota.CODIGO_CLI_FOR}`,
				cfop: i.cfop, natureza: i.nat || '', valor: r2(i.total - i.desc), pis: i.pis, cofins: i.cofins });
		}
		if (i.tipo === 'CREDITO') somar(resumo.creditos, `${i.cst}|${i.nat || ''}`, i, r2(i.total - i.desc));
		if (i.tipo !== 'RECEITA') continue;
		const valor = r2(i.total - i.desc + i.frete + i.seguro + i.outras);
		somar(resumo.receitas, i.cst, i, valor);
		if (i.cst === '02' || (i.aliqPis && ![1.65, 0.65].includes(i.aliqPis))) resumo.aliquotaEspecifica = true;
		if (regras.ehVendaImobilizado(i.cfop)) continue; // não é receita bruta (Guia, 0111)
		const b = resumo.receitaBruta;
		const cumulativa = regime === REGIME.CUMULATIVO || (regime === REGIME.AMBOS && i.aliqPis === 0.65);
		const campo = cumulativa ? 'cumulativa' : regras.ehExportacao(i.cfop) ? 'exportacao' : ['01', '02', '03'].includes(i.cst) ? 'tributada' : 'naoTributada';
		b[campo] = r2(b[campo] + valor);
	}
}

module.exports = { novo, acumular };
