const { lerNota } = require('./leitura');
const impostos = require('./impostos');
const conferencia = require('./conferencia');
const tributacao = require('../../fiscal/tributacao');
const { arred } = require('../../fiscal/tributacao/numero');

/*
 * Diferenças entre os impostos do XML do fornecedor e os da regra fiscal (entrega 7 da nota de entrada, 23/12/2026;
 * desktop: uFrmDiferencaImpostosNotaFiscal). Só leitura. Os dois lados saem do mesmo cálculo da nota: um com os impostos
 * do documento e outro só com as regras fiscais da transação.
 *   corpo = o do POST /fiscal/impostos, com `xml` e `produtos[].xml_item` (e `produtos[].cfop`, o CFOP que está na nota)
 */

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const digitos = (v) => texto(v).replace(/\D/g, '');

// [imposto, campo, tipo, leitura do item calculado]
const CAMPOS = [
	['ICMS', 'CST', 'texto', (i) => i.icms.cst],
	['ICMS', 'Base', 'moeda', (i) => i.icms.base], ['ICMS', 'Alíquota', 'percentual', (i) => i.icms.aliquota], ['ICMS', 'Valor', 'moeda', (i) => i.icms.valor],
	['ICMS-ST', 'Base', 'moeda', (i) => i.icmsSt.base], ['ICMS-ST', 'Alíquota', 'percentual', (i) => i.icmsSt.aliquota],
	['ICMS-ST', 'MVA', 'percentual', (i) => i.icmsSt.margem], ['ICMS-ST', 'Valor', 'moeda', (i) => i.icmsSt.valor],
	['FCP', 'Valor', 'moeda', (i) => i.fcp.valor], ['FCP-ST', 'Valor', 'moeda', (i) => i.fcpSt.valor],
	['IPI', 'CST', 'texto', (i) => i.ipi.cst], ['IPI', 'Alíquota', 'percentual', (i) => i.ipi.aliquota], ['IPI', 'Valor', 'moeda', (i) => i.ipi.valor],
	['PIS', 'CST', 'texto', (i) => i.pis.cst], ['PIS', 'Alíquota', 'percentual', (i) => i.pis.aliquota], ['PIS', 'Valor', 'moeda', (i) => i.pis.valor],
	['COFINS', 'CST', 'texto', (i) => i.cofins.cst], ['COFINS', 'Alíquota', 'percentual', (i) => i.cofins.aliquota], ['COFINS', 'Valor', 'moeda', (i) => i.cofins.valor],
	['IBS/CBS', 'CST', 'texto', (i) => i.ibscbs.cst], ['IBS/CBS', 'Classificação', 'texto', (i) => i.ibscbs.classificacaoTributaria],
	['IBS', 'Valor', 'moeda', (i) => num(i.ibscbs.ibsEstadual.valor) + num(i.ibscbs.ibsMunicipal.valor)], ['CBS', 'Valor', 'moeda', (i) => i.ibscbs.cbs.valor],
];

/** Compara dois itens calculados: [{ imposto, campo, tipo, xml, regra, diferente }], só com o que tem valor em um dos lados. Pura. */
function comparar(doXml, daRegra, { cfop = '', cfopRegra = '' } = {}) {
	const ler = (fn, i) => { try { return fn(i); } catch (e) { return undefined; } };
	const linhas = CAMPOS.map(([imposto, campo, tipo, fn]) => {
		const [a, b] = [ler(fn, doXml), ler(fn, daRegra)];
		if (tipo === 'texto') return { imposto, campo, tipo, xml: texto(a), regra: texto(b), diferente: texto(a) !== texto(b) };
		const casas = tipo === 'moeda' ? 2 : 4;
		const [x, r] = [arred(num(a), casas), arred(num(b), casas)];
		return { imposto, campo, tipo, xml: x, regra: r, diferente: Math.abs(x - r) >= (tipo === 'moeda' ? 0.005 : 0.0001) };
	});
	linhas.unshift({ imposto: 'CFOP', campo: '', tipo: 'texto', xml: texto(cfop), regra: texto(cfopRegra), diferente: !!digitos(cfopRegra) && digitos(cfop) !== digitos(cfopRegra) });
	return linhas.filter((l) => l.xml || l.regra);
}

/** Impostos do documento para cada linha da nota; o item do XML dividido em várias linhas é repartido pelo valor. Pura. */
function tributosDasLinhas(nota, produtos) {
	const doXml = new Map(nota.itens.map((x) => [x.item, x]));
	const saida = produtos.map(() => null);
	const linhas = new Map();
	produtos.forEach((p, n) => { const k = num(p && p.xml_item); if (doXml.has(k)) linhas.set(k, [...(linhas.get(k) || []), n]); });
	for (const [k, indices] of linhas) {
		// Tudo do documento, sem o que a transação manda calcular pela regra: é essa a comparação
		const t = impostos.tributosDoItem(doXml.get(k), []);
		if (!t) continue;
		const partes = indices.length > 1 ? impostos.dividirValores(t.valores, indices.map((n) => num(produtos[n].quantidade) * num(produtos[n].valor_unitario))) : [t.valores];
		indices.forEach((n, i) => { saida[n] = { ...t, valores: partes[i] }; });
	}
	return saida;
}

async function diferencas(corpo, { req }) {
	const nota = lerNota(corpo.xml);
	const produtos = (Array.isArray(corpo.produtos) ? corpo.produtos : []).filter((p) => p && num(p.xml_item) && num(p.produto));
	if (!produtos.length) throw new conferencia.ErroXml('Não há itens do XML com produto cadastrado para comparar.');
	const { xml, servicos, servico, ...entrada } = corpo; // eslint-disable-line no-unused-vars
	const limpos = produtos.map(({ tributos, ibscbs, xml_item: item, cfop, ...p }) => p); // eslint-disable-line no-unused-vars
	const documento = tributosDasLinhas(nota, produtos);
	const calcular = async (lista) => {
		try {
			return await tributacao.calcular({ ...entrada, produtos: lista }, { req, incluirRegras: true });
		} catch (e) {
			if (e instanceof tributacao.ErroCalculo) throw new conferencia.ErroXml([e.message, ...(e.detalhes || [])].join('. '), e.status || 422);
			throw e;
		}
	};
	const doXml = await calcular(limpos.map((p, i) => (documento[i] ? { ...p, tributos: documento[i] } : p)));
	const daRegra = await calcular(limpos);
	const itensXml = new Map(nota.itens.map((x) => [x.item, x]));
	const itens = produtos.map((p, i) => {
		const x = itensXml.get(num(p.xml_item));
		const regra = daRegra.produtos.itens[i];
		const cfopRegra = regra.regras && regra.regras.cfop ? regra.regras.cfop.cfopFormatado || regra.regras.cfop.cfop : '';
		const linhas = comparar(doXml.produtos.itens[i], regra, { cfop: p.cfop, cfopRegra });
		return {
			sequencia: num(p.sequencia) || i + 1, xml_item: num(p.xml_item), produto: num(p.produto), codigo_fornecedor: x ? x.codigo : '', descricao: x ? x.descricao : '', cfop_fornecedor: x ? x.cfop : '',
			sem_regra: !(regra.regras && regra.regras.icms && regra.regras.icms.regraId > 0), linhas, diferencas: linhas.filter((l) => l.diferente).length,
		};
	});
	return { itens, com_diferenca: itens.filter((i) => i.diferencas).length, total_xml: num(doXml.total.total), total_regra: num(daRegra.total.total), avisos: daRegra.avisos };
}

module.exports = { diferencas, comparar, tributosDasLinhas };
