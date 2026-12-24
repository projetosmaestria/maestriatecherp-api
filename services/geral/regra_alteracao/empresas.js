const filiaisUsuario = require('../../../utils/filiais_usuario');
const rf = require('../regras_filiais');

/*
 * Empresas (filiais) liberadas nas alterações das regras que têm empresa (`porEmpresa` em impostos.js: ICMS, IPI e II,
 * IBS/CBS e CT-e). `filiais`: null = todas (supervisor e acesso restrito), como em regras_filiais.js. A alteração programada guarda
 * as empresas de quem a pediu: no dia, a gravação repete a mesma conferência e mantém na regra as transações das outras.
 */

/** Empresas liberadas a quem pede (null também nas regras sem empresa). */
const doUsuario = async (req, def) => (def.porEmpresa ? filiaisUsuario.permitidas(req) : null);

/** Regra de empresa não liberada = não existe (404), antes de dizer qualquer coisa sobre ela. */
async function exigirVisivel(def, codigos, filiais, erro) {
	if (!def.porEmpresa || !rf.restrito(filiais)) return;
	for (const codigo of codigos.filter(Boolean)) {
		if (!def.visivel(await def.bruta(codigo), filiais)) throw erro(404, `${def.titulo} ${codigo} não encontrada.`);
	}
}

/** O que guardar da regra (formato da tela) para saber, depois, quem pode ver a alteração e as transações dela. */
function resumo(def, regra) {
	if (!def.porEmpresa || !regra) return undefined;
	const tx = regra.transacoes;
	// A regra de IPI e II chama a empresa de `filial`
	const empresa = regra.empresa === undefined ? regra.filial : regra.empresa;
	return { empresa: Number(empresa) || 0, transacoes: tx && tx.tipo === 'E' ? tx.itens.map((x) => ({ codigo: x.codigo, filial: Number(x.filial) || 0, nome: x.nome })) : [] };
}

/** A alteração aparece se a regra é de empresa liberada antes e depois dela. */
const alteracaoVisivel = (dados, antes, filiais) => [dados, antes].every((x) => !x || !x.empresas || rf.liberada(x.empresas.empresa, filiais));

/** Texto do log para quem vê: as transações de empresas não liberadas viram só a quantidade. */
function logVisivel(parte, filiais) {
	if (!parte || !parte.log || !parte.empresas || !rf.restrito(filiais)) return parte ? parte.log : null;
	const { transacoes } = parte.empresas;
	const vistas = transacoes.filter((x) => rf.liberada(x.filial, filiais));
	const n = transacoes.length - vistas.length;
	if (!n) return parte.log;
	const texto = [...vistas.map((x) => `${x.codigo} - ${x.nome}`), `${n} de ${n === 1 ? 'empresa não liberada' : 'empresas não liberadas'} para você`].join(', ');
	return { ...parte.log, transacoes: `Específicas: ${texto}` };
}

module.exports = { doUsuario, exigirVisivel, resumo, alteracaoVisivel, logVisivel };
