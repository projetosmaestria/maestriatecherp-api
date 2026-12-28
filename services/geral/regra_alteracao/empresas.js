const filiaisUsuario = require('../../../utils/filiais_usuario');
const rf = require('../regras_filiais');

/*
 * Empresas (filiais) liberadas nas alterações das regras que têm empresa (`porEmpresa` em impostos.js: ICMS, IPI e II,
 * IBS/CBS e CT-e) e das que valem para todas mas têm itens de empresas (`itensDeEmpresas`: Cofins, CFOP e ISS). `filiais`: null = todas (supervisor e acesso restrito), como em regras_filiais.js. A alteração programada guarda
 * as empresas de quem a pediu: no dia, a gravação repete a mesma conferência e mantém na regra as transações das outras.
 */

const temEmpresas = (def) => !!(def.porEmpresa || def.itensDeEmpresas);

/** Empresas liberadas a quem pede (null também nas regras sem empresa). */
const doUsuario = async (req, def) => (temEmpresas(def) ? filiaisUsuario.permitidas(req) : null);

/** Regra de empresa não liberada = não existe (404), antes de dizer qualquer coisa sobre ela. Sem `visivel`, todos veem a regra. */
async function exigirVisivel(def, codigos, filiais, erro) {
	if (!def.visivel || !rf.restrito(filiais)) return;
	for (const codigo of codigos.filter(Boolean)) {
		if (!def.visivel(await def.bruta(codigo), filiais)) throw erro(404, `${def.titulo} ${def.codificar ? def.codificar(codigo) : codigo} não encontrada.`);
	}
}

/** O que guardar da regra (formato da tela) para saber, depois, quem pode ver a alteração e as transações dela. */
function resumo(def, regra) {
	if (!temEmpresas(def) || !regra) return undefined;
	const tx = regra.transacoes;
	// A regra de IPI e II chama a empresa de `filial`
	const empresa = regra.empresa === undefined ? regra.filial : regra.empresa;
	const filiais = def.filiaisDaRegra ? { filiais: def.filiaisDaRegra(regra).map((x) => ({ codigo: Number(x.codigo) || 0, nome: x.nome })) } : {};
	return { empresa: Number(empresa) || 0, ...filiais, transacoes: tx && tx.tipo === 'E' ? tx.itens.map((x) => ({ codigo: x.codigo, filial: Number(x.filial) || 0, nome: x.nome })) : [] };
}

/** A alteração aparece se a regra é de empresa liberada (ou tem alguma filial liberada na lista) antes e depois dela. */
const alteracaoVisivel = (dados, antes, filiais) => [dados, antes].every((x) => !x || !x.empresas
	|| (rf.liberada(x.empresas.empresa, filiais) && rf.listaVisivel(x.empresas.filiais || [], filiais, (f) => f.codigo)));

/** Os itens que o usuário vê e a quantidade dos outros; null quando ele vê todos. */
function textoVisivel(itens, filiais, filialDe, separador) {
	const { liberadas, ocultas } = rf.separar(itens, filiais, filialDe);
	const n = ocultas.length;
	return n ? [...liberadas.map((x) => `${x.codigo} - ${x.nome}`), `${n} de ${n === 1 ? 'empresa não liberada' : 'empresas não liberadas'} para você`].join(separador) : null;
}

/** Texto do log para quem vê: as transações e as filiais de empresas não liberadas viram só a quantidade. */
function logVisivel(parte, filiais) {
	if (!parte || !parte.log || !parte.empresas || !rf.restrito(filiais)) return parte ? parte.log : null;
	const transacoes = textoVisivel(parte.empresas.transacoes, filiais, (x) => x.filial, ', ');
	const itens = textoVisivel(parte.empresas.filiais || [], filiais, (x) => x.codigo, '; ');
	return { ...parte.log, ...(transacoes && { transacoes: `Específicas: ${transacoes}` }), ...(itens && { itens }) };
}

module.exports = { doUsuario, exigirVisivel, resumo, alteracaoVisivel, logVisivel };
