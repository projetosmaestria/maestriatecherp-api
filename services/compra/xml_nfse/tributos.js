const { servicoDigitado } = require('../../fiscal/tributacao/digitados');
const ibscbsDigitado = require('../../fiscal/tributacao/ibscbs_digitado');

/*
 * Impostos da NFS-e no formato do serviço da nota (servico.tributos e retencoes, nota_entrada_servicos.js). Usado na
 * conferência e de novo ao salvar, para a nota gravada ser a que a pessoa conferiu.
 */

const num = (v) => Number(v) || 0;
const r2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const reais = (v) => `R$ ${num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Impostos do serviço pela NFS-e, por grupo: { iss, pis_cofins, ibscbs } (só os que o XML traz). Pura. */
function dosValores(nota) {
	const t = {};
	const { iss, contribuicoes: c, valores: v } = nota;
	const percentual = v.bruto > 0 && iss.base > 0 && iss.base < v.bruto - 0.004 ? r2((iss.base / v.bruto) * 100) : 0;
	if (iss.aliquota > 0) t.iss = { aliquota: iss.aliquota, reter: iss.retido ? 'S' : 'N', ...(percentual ? { percentual_base: percentual } : {}), ...(iss.valor > 0 ? { valor: iss.valor } : {}) };
	// Só as contribuições retidas: as que o prestador paga não são da nota de quem compra, e o crédito é o da regra fiscal
	if (c.pis + c.cofins + c.csll > 0) {
		const aliquota = (x) => (v.bruto > 0 ? r2((x / v.bruto) * 100) : 0);
		t.pis_cofins = {
			cst_pis: '99', aliquota_pis: aliquota(c.pis), cst_cofins: '99', aliquota_cofins: aliquota(c.cofins), aliquota_csll: aliquota(c.csll), reter: 'S', totaliza_em_csll: 'N',
			valor_pis: c.pis, valor_cofins: c.cofins, valor_csll: c.csll,
		};
	}
	if (nota.ibscbs) t.ibscbs = nota.ibscbs.digitado;
	return t;
}

/** Retenções da nota: o que o XML desconta do valor a pagar. Pura. */
function retencoes(nota) {
	const { iss, inss, irrf, contribuicoes: c } = nota;
	return {
		iss: { subtrair: iss.retido ? 'S' : 'N' }, inss: { valor: inss, subtrair: inss > 0 ? 'S' : 'N' }, irrf: { valor: irrf, subtrair: irrf > 0 ? 'S' : 'N' },
		csll: { subtrair: c.pis + c.cofins + c.csll > 0 ? 'S' : 'N' },
	};
}

/**
 * Impostos que o SAX aceita: o grupo recusado (alíquota fora da faixa, CST ou classificação que não está na tabela) fica
 * com a regra fiscal e vira aviso. transacao = linha de models/geral/transacoes.
 */
async function aceitos(nota, transacao) {
	const avisos = [];
	const t = dosValores(nota);
	if (String((transacao && transacao.tribut) || '').trim().toUpperCase() === 'N') {
		if (t.iss || t.pis_cofins) avisos.push('A transação não calcula tributos: o ISS e as contribuições do XML não entram na nota.');
		delete t.iss;
		delete t.pis_cofins;
	}
	for (const [grupo, nome] of [['iss', 'ISS'], ['pis_cofins', 'PIS/COFINS/CSLL'], ['ibscbs', 'IBS/CBS']]) {
		if (!t[grupo]) continue;
		const { digitados, erros } = servicoDigitado({ [grupo]: t[grupo] }, nome);
		const problemas = [...erros];
		if (!problemas.length && grupo === 'ibscbs') problemas.push(...await ibscbsDigitado.completar([{ digitado: digitados.ibscbs, rotulo: nome }]));
		if (problemas.length) {
			delete t[grupo];
			avisos.push(`${nome} do XML não usado, vale a regra fiscal: ${problemas.map((p) => p.replace(`${nome}: `, '')).join('; ')}.`);
		}
	}
	if (t.pis_cofins) avisos.push('PIS e COFINS retidos: o CST ficou 99. Se o serviço dá direito a crédito, troque no menu do serviço.');
	return { tributos: Object.keys(t).length ? t : null, avisos };
}

/** Quanto o SAX vai descontar do total e se fecha com o líquido do XML ('' = fecha). Pura. */
function diferencaDoLiquido(nota) {
	const { valores: v } = nota;
	const esperado = r2(v.bruto - v.retencoes);
	const diferenca = r2(esperado - v.liquido - v.desconto_condicionado);
	if (Math.abs(diferenca) < 0.02) return '';
	return `O valor líquido do XML é ${reais(v.liquido)} e, pelos impostos retidos que ele informa, seria ${reais(esperado)}: confira as retenções.`;
}

module.exports = { dosValores, retencoes, aceitos, diferencaDoLiquido, reais, r2 };
