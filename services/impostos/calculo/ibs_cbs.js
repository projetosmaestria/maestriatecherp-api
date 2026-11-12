const { D, currency } = require('../dinheiro');

/*
 * Cálculo de IBS e CBS de um item. Função pura.
 * Conversão de TItemImpostoIBSCBS.calcular e TImpostoIBSCBS.totalizar (sax/_Shared/Classes/uCalculadoraIBSCBS.pas:483 e 416).
 * Todos os campos são Currency (4 casas) no Delphi; cada resultado guardado passa por currency() e é lido assim nas contas seguintes.
 *
 * Base de cálculo do item (tela de NF, NF.pas calcularIBSCBS:6383): total do item − desconto − ICMS do item. Quem chama monta a base
 * com baseIbsCbsProduto().
 */

const CEM = D(100);
const SEM_REGIME = 'NENHUM';   // TEnumRegimeTributacaoIBSCBS.trtIBSCBSNenhum

/** Base do IBS/CBS de um produto: total − desconto − ICMS (como a tela de NF). */
const baseIbsCbsProduto = (bruto, desconto, valorICMS) => D(bruto).minus(D(desconto)).minus(D(valorICMS));

/**
 * @param {Decimal} valorBase                                         base do item (ver baseIbsCbsProduto)
 * @param {object} regra                                              saída de regras/ibs_cbs.js
 * @param {{ibsEstadual?: Decimal, ibsMunicipal?: Decimal, cbs?: Decimal}} [devolvido]  tributo devolvido informado (só conta se a regra marca devolução)
 */
function calcularItemIbsCbs(valorBase, regra, devolvido = {}) {
	const base = regra.regimeTributacao === SEM_REGIME ? D(0) : D(valorBase);
	const efetiva = (aliq, red) => currency(D(aliq).minus(D(aliq).times(D(red)).div(CEM)));
	const aliqEfIbsEst = efetiva(regra.aliquotaIbsEstadual, regra.reducaoAliquotaIbsEstadual);
	const aliqEfIbsMun = efetiva(regra.aliquotaIbsMunicipal, regra.reducaoAliquotaIbsMunicipal);
	const aliqEfCbs = efetiva(regra.aliquotaCbs, regra.reducaoAliquotaCbs);

	const difer = (ef, dif) => currency(base.times(ef.div(CEM)).times(D(dif).div(CEM)));
	const difIbsEst = difer(aliqEfIbsEst, regra.diferimentoIbsEstadual);
	const difIbsMun = difer(aliqEfIbsMun, regra.diferimentoIbsMunicipal);
	const difCbs = difer(aliqEfCbs, regra.diferimentoCbs);

	let valIbsEst = currency(base.times(aliqEfIbsEst.div(CEM)).minus(difIbsEst));
	let valIbsMun = currency(base.times(aliqEfIbsMun.div(CEM)).minus(difIbsMun));
	let valCbs = currency(base.times(aliqEfCbs.div(CEM)).minus(difCbs));

	const dev = { ibsEstadual: D(devolvido.ibsEstadual), ibsMunicipal: D(devolvido.ibsMunicipal), cbs: D(devolvido.cbs) };
	if (regra.devolucaoIbsEstadual) valIbsEst = currency(valIbsEst.minus(dev.ibsEstadual));
	if (regra.devolucaoIbsMunicipal) valIbsMun = currency(valIbsMun.minus(dev.ibsMunicipal));
	if (regra.devolucaoCbs) valCbs = currency(valCbs.minus(dev.cbs));

	return {
		valorBaseCalculo: currency(base),
		aliquotaEfetivaIbsEstadual: aliqEfIbsEst, aliquotaEfetivaIbsMunicipal: aliqEfIbsMun, aliquotaEfetivaCbs: aliqEfCbs,
		valorDiferimentoIbsEstadual: difIbsEst, valorDiferimentoIbsMunicipal: difIbsMun, valorDiferimentoCbs: difCbs,
		valorIbsEstadual: valIbsEst, valorIbsMunicipal: valIbsMun, valorCbs: valCbs,
		valorTributoDevolvidoIbsEstadual: currency(dev.ibsEstadual), valorTributoDevolvidoIbsMunicipal: currency(dev.ibsMunicipal), valorTributoDevolvidoCbs: currency(dev.cbs),
		valorIbsEstadualRegular: currency(base.times(D(regra.aliquotaIbsEstadualRegular).div(CEM))),
		valorIbsMunicipalRegular: currency(base.times(D(regra.aliquotaIbsMunicipalRegular).div(CEM))),
		valorCbsRegular: currency(base.times(D(regra.aliquotaCbsRegular).div(CEM))),
	};
}

const CAMPOS_TOTAL = ['valorBaseCalculo', 'valorDiferimentoIbsEstadual', 'valorDiferimentoIbsMunicipal', 'valorDiferimentoCbs', 'valorTributoDevolvidoIbsEstadual',
	'valorTributoDevolvidoIbsMunicipal', 'valorTributoDevolvidoCbs', 'valorIbsEstadual', 'valorIbsMunicipal', 'valorCbs', 'valorIbsEstadualRegular', 'valorIbsMunicipalRegular', 'valorCbsRegular'];

/** Soma dos itens (TImpostoIBSCBS.totalizar). */
function totalizarIbsCbs(itens) {
	const t = {};
	for (const c of CAMPOS_TOTAL) t[c] = itens.reduce((a, i) => a.plus(i[c]), D(0));
	return t;
}

module.exports = { calcularItemIbsCbs, totalizarIbsCbs, baseIbsCbsProduto, SEM_REGIME };
