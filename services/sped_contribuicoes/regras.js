const { algarismos, arredondar } = require('../sped_fiscal/formatar');

/*
 * SPED PIS/COFINS: regras do item (docs/sped_contribuicoes/02_motor.md), sem banco.
 *
 * O que entra no arquivo é decidido pelo CST do PIS/COFINS do item, não pelo tipo da transação (decisão 5):
 *   RECEITA  saída com CST 01 a 09
 *   CREDITO  entrada com CST 50 a 56 e 60 a 66 na apuração não cumulativa (inclui a devolução de venda)
 *   ESTORNO  devolução de compra: sai com o CST 49, sem base; o estorno do crédito vai no bloco M (apuracao.js)
 *   DEVOLUCAO devolução de venda no regime cumulativo: CST 98, sem base; a redução da base vai no bloco M (apuracao.js)
 *   NEUTRO   os demais: só saem no arquivo quando a nota tem outro item que entra (Guia, C170: a nota vai inteira)
 */

const REGIME = { NAO_CUMULATIVO: '1', CUMULATIVO: '2', AMBOS: '3' };
const CST_RECEITA = new Set(['01', '02', '03', '04', '05', '06', '07', '08', '09']);
const CST_CREDITO = new Set(['50', '51', '52', '53', '54', '55', '56', '60', '61', '62', '63', '64', '65', '66']);
const CST_ENTRADA = new Set([...CST_CREDITO, '67', '70', '71', '72', '73', '74', '75', '98', '99']);
const CST_SAIDA = new Set([...CST_RECEITA, '49', '99']);

const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const texto = (v) => String(v ?? '').trim();
const dinheiro = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cst2 = (v) => { const t = algarismos(v); return t ? t.padStart(2, '0').slice(-2) : ''; };
const cfop4 = (v) => { const t = algarismos(v); return t ? t.padStart(4, '0').slice(-4) : ''; };

// Tabela "CFOP - Operações Geradoras de Crédito" 1.10 (13/03/2020): CFOP -> natureza da base de cálculo (tabela 4.3.7).
// O validador deduz por ela a natureza dos itens do C170: CFOP fora da tabela não entra na base do crédito (M105).
const NATUREZA_POR_CFOP = new Map();
const cfopsDa = (nat, lista) => lista.split(' ').forEach((c) => NATUREZA_POR_CFOP.set(c, nat));
cfopsDa('01', '1102 1113 1117 1118 1121 1159 1251 1403 1652 2102 2113 2117 2118 2121 2159 2251 2403 2652 3102 3251 3652');
cfopsDa('02', '1101 1111 1116 1120 1122 1126 1128 1132 1135 1401 1407 1456 1556 1651 1653 2101 2111 2116 2120 2122 2126 2128 2132 2135 2401 2407 2456 2556 2651 2653 3101 3126 3128 3556 3651 3653');
cfopsDa('03', '1124 1125 1933 2124 2125 2933');
cfopsDa('12', '1201 1202 1203 1204 1206 1207 1215 1216 1410 1411 1660 1661 1662 2201 2202 2206 2207 2215 2216 2410 2411 2660 2661 2662');
cfopsDa('13', '1922 2922');

const ehDevolucaoVenda = (cfop) => NATUREZA_POR_CFOP.get(cfop) === '12';
const ehDevolucaoCompra = (cfop) => /^[567](201|202|210|410|411|412|413|553|556|660|661|662)$/.test(cfop);
const ehEnergia = (cfop) => /^[12]25[1-7]$/.test(cfop);
const ehUsoConsumo = (cfop) => /^[123](556|407)$/.test(cfop);
const ehImobilizado = (cfop) => /^[123](551|406)$/.test(cfop);
const ehExportacao = (cfop) => cfop.startsWith('7') || /^[56]50[12]$/.test(cfop);
const ehVendaImobilizado = (cfop) => /^[567]551$/.test(cfop);

/**
 * Classifica um item. x = { entrada, cst, cstCofins, cfop, valorPis, tipoTrans (transacoes.TIPO) }.
 * Devolve { tipo, cst (como sai no arquivo), problemas: [{ grave, mensagem }] }.
 */
function classificar(x, regime) {
	const cst = cst2(x.cst);
	const cofins = cst2(x.cstCofins);
	const problemas = [];
	const grave = (mensagem) => problemas.push({ grave: true, mensagem });
	const aviso = (mensagem) => problemas.push({ grave: false, mensagem });
	const temValor = n(x.valorPis) > 0;
	if (x.entrada) {
		const credito = CST_CREDITO.has(cst);
		if ((credito || CST_CREDITO.has(cofins)) && cst !== cofins) {
			grave('Item com o CST do PIS diferente do CST da COFINS: corrija a nota.');
			return { tipo: 'NEUTRO', cst: '98', problemas };
		}
		if (ehDevolucaoVenda(x.cfop) && regime === REGIME.CUMULATIVO) return { tipo: 'DEVOLUCAO', cst: '98', problemas };
		if (credito && regime === REGIME.CUMULATIVO) {
			aviso('Entrada com CST de crédito numa empresa do lucro presumido: o regime cumulativo não tem crédito e o item não entrou.');
			return { tipo: 'NEUTRO', cst: '98', problemas };
		}
		if (credito) return { tipo: 'CREDITO', cst, problemas };
		if (!CST_ENTRADA.has(cst) && temValor) grave('Entrada com CST de saída (ou fora da tabela) e com valor de PIS: corrija o CST.');
		if (ehDevolucaoVenda(x.cfop)) aviso('Devolução de venda sem crédito (CST que não dá direito): confira se a venda foi tributada.');
		return { tipo: 'NEUTRO', cst: CST_ENTRADA.has(cst) ? cst : '98', problemas };
	}
	if (ehDevolucaoCompra(x.cfop)) {
		const estorna = regime !== REGIME.CUMULATIVO && (CST_CREDITO.has(cst) || cst === '49');
		return { tipo: estorna ? 'ESTORNO' : 'NEUTRO', cst: '49', problemas };
	}
	if (CST_RECEITA.has(cst) || CST_RECEITA.has(cofins)) {
		if (cst !== cofins) {
			grave('Item com o CST do PIS diferente do CST da COFINS: corrija a nota.');
			return { tipo: 'NEUTRO', cst: '49', problemas };
		}
		if (cst === '03') grave('CST 03 (imposto por unidade de medida) ainda não é montado pelo MaestriaTech.');
		if (x.tipoTrans && x.tipoTrans !== 'V') aviso('Saída que não é venda com CST de receita: ela entra como receita. Confira o CST.');
		return { tipo: 'RECEITA', cst, problemas };
	}
	if (temValor) grave('Saída com CST de entrada (ou fora da tabela) e com valor de PIS: corrija o CST.');
	else if (x.tipoTrans === 'V') aviso('Venda com CST sem receita (49, 99 ou de entrada): ela fica fora do arquivo. Confira o CST.');
	return { tipo: 'NEUTRO', cst: CST_SAIDA.has(cst) ? cst : '49', problemas };
}

/** Base, alíquota e valor de cada contribuição como saem no arquivo (valor = base x alíquota, regra do Guia). */
function valores(tipo, cst, it) {
	const zero = { bcPis: 0, aliqPis: 0, pis: 0, bcCofins: 0, aliqCofins: 0, cofins: 0 };
	const tributado = tipo === 'CREDITO' || (tipo === 'RECEITA' && ['01', '02'].includes(cst)) || (tipo === 'RECEITA' && cst === '05' && n(it.VALOR_PIS) > 0);
	if (!tributado) return zero;
	const bcPis = r2(it.BASE_PIS);
	const bcCofins = r2(it.BASE_COFINS);
	const aliqPis = arredondar(n(it.ALIQ_PIS), 4);
	const aliqCofins = arredondar(n(it.ALIQ_COFINS), 4);
	return { bcPis, aliqPis, pis: r2((bcPis * aliqPis) / 100), bcCofins, aliqCofins, cofins: r2((bcCofins * aliqCofins) / 100) };
}

/** Problemas de valor de um item que entra: { grave, mensagem }[]. */
function conferirValores(tipo, cst, v, it, regime) {
	const p = [];
	if (tipo === 'CREDITO') {
		if (!v.bcPis && !v.bcCofins) p.push({ grave: false, mensagem: 'Item com CST de crédito e sem base de cálculo: não gera crédito.' });
		else if (!v.aliqPis || !v.aliqCofins) p.push({ grave: true, mensagem: 'Item com CST de crédito e sem a alíquota do PIS ou da COFINS: corrija a nota.' });
	} else if (tipo === 'RECEITA' && ['01', '02'].includes(cst)) {
		if (!v.aliqPis || !v.aliqCofins) p.push({ grave: true, mensagem: 'Receita tributada (CST 01 ou 02) sem a alíquota do PIS ou da COFINS: corrija a nota.' });
		else if (!v.bcPis || !v.bcCofins) p.push({ grave: false, mensagem: 'Receita tributada (CST 01 ou 02) com a base de cálculo zerada.' });
		const cumulativa = v.aliqPis === 0.65;
		if (regime === REGIME.CUMULATIVO && v.aliqPis === 1.65) p.push({ grave: false, mensagem: 'Receita com as alíquotas do lucro real (1,65% e 7,6%) numa empresa do lucro presumido.' });
		if (regime === REGIME.NAO_CUMULATIVO && cumulativa) p.push({ grave: true, mensagem: 'Receita com a alíquota cumulativa (0,65%) numa empresa só do regime não cumulativo: corrija a nota ou informe os dois regimes.' });
	}
	if (Math.abs(v.pis - r2(it.VALOR_PIS)) > 0.02 || Math.abs(v.cofins - r2(it.VALOR_COFINS)) > 0.02) {
		const zerado = !r2(it.VALOR_PIS) || !r2(it.VALOR_COFINS);
		if (tipo !== 'NEUTRO' && (v.pis || v.cofins)) {
			p.push({ grave: false, zerado, detalhe: `PIS ${dinheiro(v.pis)} e COFINS ${dinheiro(v.cofins)} calculados; ${dinheiro(it.VALOR_PIS)} e ${dinheiro(it.VALOR_COFINS)} na nota`, mensagem: zerado
				? 'Item com base e alíquota e com o valor do PIS ou da COFINS zerado na nota: no arquivo vai a base vezes a alíquota. Confira.'
				: 'Valor do PIS ou da COFINS na nota diferente da base vezes a alíquota: no arquivo vai o calculado.' });
		}
	}
	return p;
}

/** Naturezas aceitas em cada registro (Guia). O A170 aceita qualquer uma da tabela 4.3.7. */
const NATUREZAS = {
	C501: new Set(['01', '02', '04', '13']),
	D101: null,
	D501: new Set(['03', '13']),
	A170: null,
};

/**
 * Natureza da base do crédito (decisão 6): a escolhida pelo usuário; senão a do serviço ou da transação quando específica
 * ("13 - outras" é só o valor inicial do cadastro); senão a do CFOP; senão a do modelo; senão 13.
 */
function natureza({ escolhida, servico, transacao, cfop, modelo, registro }) {
	const aceita = (v) => /^(0[1-9]|1[0-8])$/.test(v) && (!NATUREZAS[registro] || NATUREZAS[registro].has(v));
	const especifica = (v) => { const t = v ? cst2(v) : ''; return t && t !== '13' && aceita(t) ? t : ''; };
	const daEscolha = escolhida ? cst2(escolhida) : '';
	if (daEscolha && aceita(daEscolha)) return daEscolha;
	if (registro === 'C501' && (['06', '66'].includes(modelo) || ehEnergia(cfop))) return '04';
	const doCfop = NATUREZA_POR_CFOP.get(cfop) || '';
	return especifica(servico) || especifica(transacao) || (doCfop && aceita(doCfop) ? doCfop : '') || '13';
}

module.exports = {
	REGIME, CST_RECEITA, CST_CREDITO, NATUREZA_POR_CFOP, classificar, valores, conferirValores, natureza, cst2, cfop4, n, r2, texto,
	ehDevolucaoVenda, ehDevolucaoCompra, ehEnergia, ehUsoConsumo, ehImobilizado, ehExportacao, ehVendaImobilizado,
};
