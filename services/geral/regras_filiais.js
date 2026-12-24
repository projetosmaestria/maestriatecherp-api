/*
 * Empresas (filiais) liberadas ao usuário nas regras de tributação (ICMS, IBS/CBS, ICMS e PIS/COFINS do CT-e), a partir
 * de utils/filiais_usuario.js `permitidas(req)`: null = todas (supervisor e acesso restrito), [] = nenhuma. O usuário vê
 * as regras de todas as empresas (empresa 0) e as das empresas liberadas; a de outra empresa é "não encontrada" (404).
 * Numa regra de todas as empresas, as transações de empresa não liberada aparecem só como quantidade (`ocultas`) e
 * continuam na regra ao gravar. O cálculo do imposto não passa por aqui. Funções puras, sem banco.
 */

const restrito = (filiais) => filiais !== null && filiais !== undefined;
const numeros = (filiais) => filiais.map(Number).filter(Number.isInteger);

/** Condição SQL das regras visíveis pela coluna da empresa ('' = sem restrição). */
const condicaoRegras = (filiais, coluna) => (restrito(filiais) ? `IFNULL(${coluna}, 0) IN (${[0, ...numeros(filiais)].join(',')})` : '');

/** Condição SQL de um cadastro que é sempre de uma empresa (empresas, transações): '' = sem restrição, '1 = 0' = nenhuma. */
function condicaoCadastro(filiais, coluna) {
	if (!restrito(filiais)) return '';
	const lista = numeros(filiais);
	return lista.length ? `${coluna} IN (${lista.join(',')})` : '1 = 0';
}

/** A empresa (0 = todas) está liberada? */
const liberada = (filial, filiais) => !restrito(filiais) || !Number(filial) || numeros(filiais).includes(Number(filial));

const nTransacoes = (n) => (n === 1 ? '1 transação de empresa não liberada' : `${n} transações de empresas não liberadas`);

/** A empresa escolhida para a regra precisa estar liberada (422). `erro(status, mensagem, detalhes)` é o da regra. */
function conferirEmpresa(empresa, filiais, erro) {
	if (liberada(empresa, filiais)) return;
	const texto = `Empresa ${Number(empresa)} não liberada para você.`;
	throw erro(422, texto, [texto]);
}

/**
 * Confere as transações que o usuário mandou (só das empresas liberadas) e devolve o corpo com as `ocultas` que a regra
 * já tinha de volta na lista. Enquanto existirem, a regra segue de todas as empresas e por transações específicas (422).
 */
function aplicarTransacoes(dados, { ocultas, filiais, erro }) {
	if (!restrito(filiais)) return dados;
	const trans = dados.transacoes || {};
	const itens = Array.isArray(trans.itens) ? trans.itens : [];
	const recusadas = trans.tipo === 'E' ? itens.filter((x) => x && typeof x === 'object' && !liberada(x.filial, filiais)) : [];
	if (recusadas.length) {
		const texto = `Transações: ${recusadas.map((x) => Number(x.codigo) || 0).join(', ')} de empresa não liberada para você.`;
		throw erro(422, texto, [texto]);
	}
	if (!ocultas.length) return dados;
	if (Number(dados.empresa) || trans.tipo !== 'E') {
		const texto = `A regra tem ${nTransacoes(ocultas.length)} para você: mantenha "Todas as empresas" e as transações específicas, ou peça a alteração a quem tem acesso a essas empresas.`;
		throw erro(422, texto, [texto]);
	}
	return { ...dados, transacoes: { ...trans, itens: [...itens, ...ocultas.map((x) => ({ codigo: x.codigo, filial: x.filial }))] } };
}

/** Recusa (422) a exclusão das regras com transações de empresas não liberadas. `titulos`: ['12 - VENDA', ...]. */
function recusarExclusao(titulos, erro) {
	if (!titulos.length) return;
	throw erro(422, `Nenhuma regra foi excluída: ${titulos.join('; ')} também tem transações de empresas não liberadas para você. Peça a exclusão a quem tem acesso a essas empresas.`, { bloqueados: titulos });
}

module.exports = { restrito, condicaoRegras, condicaoCadastro, liberada, conferirEmpresa, aplicarTransacoes, recusarExclusao };
