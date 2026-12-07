const DecimalBase = require('decimal.js');
const { num, arred, naoNegativo } = require('../numero');

// Só para o modo `arredondamento: 'currency'` (conta decimal exata, sem mexer na configuração global do decimal.js)
const Decimal = DecimalBase.clone({ precision: 40, rounding: DecimalBase.ROUND_HALF_UP });

/*
 * IBS (estadual e municipal) e CBS de um item de produto ou de serviço — TItemImpostoIBSCBS.calcular
 * (uCalculadoraIBSCBS.pas:483-535) com a regra de regras/ibscbs.js (levantamento 04_servicos_ibscbs.md, seção 3.3). Pura.
 *
 * Para cada tributo (IBS estadual, IBS municipal, CBS):
 *   regime da situação tributária = NENHUM → base 0 (CST e classificação continuam no item)
 *   alíquota efetiva = alíquota − alíquota × redução ÷ 100
 *   valor cheio      = base × efetiva ÷ 100
 *   valor diferido   = valor cheio × diferimento ÷ 100
 *   valor            = valor cheio − diferido − tributo devolvido (só com a flag de devolução da regra)
 *   regular          = base × alíquota regular ÷ 100 (sem redução nem diferimento)
 *
 * A base vem de quem chama: produto = total − desconto − ICMS do item (decisão 5, como o ERP); serviço = total −
 * desconto − ISS da linha (decisão 10; ver servico.js).
 *
 * Diferenças do desktop (erros corrigidos, D28 e D29 do levantamento):
 * - Arredondamento: alíquotas efetivas com 4 casas (como o XML, pIBSUF/pIBSMun/pCBS); base, valor cheio, diferido,
 *   valor e regular com 2 casas, meio para cima, uma vez por item; valor = cheio − diferido (fecha com o XML). O desktop
 *   não arredondava na classe (Currency com 4 casas): no produto a grade formatava tudo com 2 casas (inclusive as
 *   alíquotas) e no serviço gravava direto, com o arredondamento da coluna.
 * - Devolução maior que o valor: o valor fica em 0 e o item traz o aviso (o desktop deixava negativo).
 *
 * Opção `arredondamento: 'currency'` (só a pré-nota de serviço da imobiliária, que grava o mesmo valor do desktop): como a classe do
 * desktop (Currency), cada resultado com 4 casas arredondadas ao par — alíquota efetiva, diferido, valor = cheio − diferido (o cheio
 * não é arredondado antes) e regular —, sem arredondar a 2 casas; quem grava arredonda depois (a coluna tem 2 casas). Difere do
 * padrão em 1 centavo quando a 3ª/4ª casa empata (ex.: 1.724,98 × 0,1 % = 1,72498 → 1,7250 → 1,73; no padrão, 1,72).
 */

const TRIBUTOS = [
	['ibsEstadual', 'IbsEstadual'],
	['ibsMunicipal', 'IbsMunicipal'],
	['cbs', 'Cbs'],
];

/** Alíquota efetiva com 4 casas. Pura. */
function aliquotaEfetiva(aliquota, reducao) {
	const a = num(aliquota);
	return arred(a - (a * num(reducao)) / 100, 4);
}

/**
 * @param {object} p
 * @param {number} p.base base antes do regime (total − desconto − ICMS/ISS), nunca negativa
 * @param {object} p.regra resultado de regras/ibscbs.buscar (ou SEM_REGRA)
 * @param {object} [p.devolvido] tributo devolvido no item `{ ibsEstadual, ibsMunicipal, cbs }` (devolução referenciada)
 * @param {'padrao'|'currency'} [p.arredondamento] 'padrao' (2 casas por valor, como o XML) ou 'currency' (4 casas ao par, como o
 *   desktop; ver acima)
 * @returns {object} `{ regraId, cst, classificacaoTributariaId, classificacaoTributaria, regimeTributacao, base,
 *   ibsEstadual, ibsMunicipal, cbs (cada um { aliquota, reducao, aliquotaEfetiva, diferimento, valorDiferido, devolucao,
 *   valorDevolvido, valor }), regular { cst, classificacaoTributariaId, classificacaoTributaria, ibsEstadual, ibsMunicipal,
 *   cbs (cada um { aliquota, valor }) }, avisos }`
 */
function calcularIbsCbs({ base, regra, devolvido = {}, arredondamento = 'padrao' }) {
	const r = regra || {};
	const avisos = [];
	const nenhum = String(r.regimeTributacao || '').trim().toUpperCase() === 'NENHUM';
	const currency = arredondamento === 'currency';
	const b = nenhum ? 0 : currency ? naoNegativo(base) : arred(naoNegativo(base));

	const resultado = {
		regraId: num(r.regraId),
		cst: String(r.situacaoTributaria || ''),
		classificacaoTributariaId: num(r.classificacaoTributariaId),
		classificacaoTributaria: String(r.classificacaoTributariaCodigo || ''),
		regimeTributacao: String(r.regimeTributacao || ''),
		base: b,
	};
	const regular = {
		cst: String(r.situacaoTributariaRegular || ''),
		classificacaoTributariaId: num(r.classificacaoTributariaRegularId),
		classificacaoTributaria: String(r.classificacaoTributariaRegularCodigo || ''),
	};

	for (const [chave, sufixo] of TRIBUTOS) {
		const aliquota = num(r[`aliquota${sufixo}`]);
		const reducao = num(r[`reducaoAliquota${sufixo}`]);
		const diferimento = num(r[`diferimento${sufixo}`]);
		const devolucao = String(r[`devolucao${sufixo}`] || 'N').toUpperCase() === 'S' ? 'S' : 'N';
		const aliquotaRegular = num(r[`aliquota${sufixo}Regular`]);
		let efetiva;
		let valorDiferido;
		let valorDevolvido;
		let valor;
		let valorRegular;
		if (currency) {
			({ efetiva, valorDiferido, valorDevolvido, valor, valorRegular } = valoresCurrency({
				base: b, aliquota, reducao, diferimento, devolvido: devolucao === 'S' ? num(devolvido[chave]) : 0, aliquotaRegular,
			}));
		} else {
			efetiva = aliquotaEfetiva(aliquota, reducao);
			const cheio = arred((b * efetiva) / 100);
			valorDiferido = arred((cheio * diferimento) / 100);
			valorDevolvido = devolucao === 'S' ? arred(devolvido[chave]) : 0;
			valor = arred(cheio - valorDiferido - valorDevolvido);
			valorRegular = arred((b * aliquotaRegular) / 100);
		}
		if (valor < 0) {
			avisos.push(`Tributo devolvido maior que o ${chave === 'cbs' ? 'CBS' : `IBS ${chave === 'ibsEstadual' ? 'estadual' : 'municipal'}`} do item: valor 0`);
			valor = 0;
		}
		resultado[chave] = { aliquota, reducao, aliquotaEfetiva: efetiva, diferimento, valorDiferido, devolucao, valorDevolvido, valor };
		regular[chave] = { aliquota: aliquotaRegular, valor: valorRegular };
	}
	resultado.regular = regular;
	resultado.avisos = avisos;
	return resultado;
}

/**
 * Um tributo no modo 'currency' (TItemImpostoIBSCBS.calcular do desktop, campos Currency): conta decimal exata e 4 casas ao par em
 * cada resultado guardado. Pura.
 */
function valoresCurrency({ base, aliquota, reducao, diferimento, devolvido, aliquotaRegular }) {
	const d = (v) => new Decimal(String(num(v)));
	const c4 = (v) => v.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
	const b = d(base);
	const efetiva = c4(d(aliquota).minus(d(aliquota).times(d(reducao)).div(100)));
	const valorDiferido = c4(b.times(efetiva.div(100)).times(d(diferimento).div(100)));
	const valorDevolvido = c4(d(devolvido));
	const valor = c4(c4(b.times(efetiva.div(100)).minus(valorDiferido)).minus(valorDevolvido));
	return {
		efetiva: efetiva.toNumber(),
		valorDiferido: valorDiferido.toNumber(),
		valorDevolvido: valorDevolvido.toNumber(),
		valor: valor.toNumber(),
		valorRegular: c4(b.times(d(aliquotaRegular).div(100))).toNumber(),
	};
}

/** IBS/CBS zerado (item sem tributos ou sem cadastro). */
function zerado() {
	return calcularIbsCbs({ base: 0, regra: null });
}

/**
 * Totais de IBS/CBS de uma lista de itens (soma dos valores já arredondados). Pura.
 * Diferença do desktop (D25): o CBS regular soma o CBS regular (o desktop somava o CBS devido).
 * @param {object[]} lista resultados de calcularIbsCbs (itens sem IBS/CBS são ignorados)
 */
function totalizar(lista) {
	const itens = (lista || []).filter(Boolean);
	const soma = (fn) => arred(itens.reduce((s, i) => s + num(fn(i)), 0));
	return {
		base: soma((i) => i.base),
		ibsEstadual: soma((i) => i.ibsEstadual.valor),
		ibsMunicipal: soma((i) => i.ibsMunicipal.valor),
		ibs: soma((i) => i.ibsEstadual.valor + i.ibsMunicipal.valor),
		cbs: soma((i) => i.cbs.valor),
		diferidoIbsEstadual: soma((i) => i.ibsEstadual.valorDiferido),
		diferidoIbsMunicipal: soma((i) => i.ibsMunicipal.valorDiferido),
		diferidoCbs: soma((i) => i.cbs.valorDiferido),
		devolvidoIbsEstadual: soma((i) => i.ibsEstadual.valorDevolvido),
		devolvidoIbsMunicipal: soma((i) => i.ibsMunicipal.valorDevolvido),
		devolvidoCbs: soma((i) => i.cbs.valorDevolvido),
		regularIbsEstadual: soma((i) => i.regular.ibsEstadual.valor),
		regularIbsMunicipal: soma((i) => i.regular.ibsMunicipal.valor),
		regularCbs: soma((i) => i.regular.cbs.valor),
	};
}

/** Soma dois totais de IBS/CBS (produtos + serviços). Pura. */
function somarTotais(a, b) {
	const t = {};
	for (const k of Object.keys(a || b || {})) t[k] = arred(num(a && a[k]) + num(b && b[k]));
	return t;
}

module.exports = { calcularIbsCbs, aliquotaEfetiva, zerado, totalizar, somarTotais };
