/*
 * Empresas (filiais) liberadas ao usuário nas regras de tributação (ICMS, IBS/CBS, ICMS e PIS/COFINS do CT-e), a partir
 * de utils/filiais_usuario.js `permitidas(req)`: null = todas (supervisor e acesso restrito), [] = nenhuma. O usuário vê
 * as regras de todas as empresas (empresa 0) e as das empresas liberadas; a de outra empresa é "não encontrada" (404).
 * Numa regra de todas as empresas, as transações de empresa não liberada aparecem só como quantidade (`ocultas`) e
 * continuam na regra ao gravar. O cálculo do imposto não passa por aqui. Funções puras, sem banco.
 *
 * Regras com listas de empresas, transações ou séries (comissão, comissão marketplace, ISS): a regra aparece quando a
 * lista é geral ou tem ao menos um item de empresa liberada (`condicaoLista` no SQL e `listaVisivel` no código, que
 * precisam concordar). Os itens de empresa não liberada seguem a mesma ideia: só a quantidade, e ficam na regra.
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
 * `comEmpresa: false` = a regra não tem o campo da empresa (Cofins).
 */
function aplicarTransacoes(dados, { ocultas, filiais, erro, comEmpresa = true }) {
	if (!restrito(filiais)) return dados;
	const trans = dados.transacoes || {};
	const itens = Array.isArray(trans.itens) ? trans.itens : [];
	const recusadas = trans.tipo === 'E' ? itens.filter((x) => x && typeof x === 'object' && !liberada(x.filial, filiais)) : [];
	if (recusadas.length) {
		const texto = `Transações: ${recusadas.map((x) => Number(x.codigo) || 0).join(', ')} de empresa não liberada para você.`;
		throw erro(422, texto, [texto]);
	}
	if (!ocultas.length) return dados;
	if ((comEmpresa && Number(dados.empresa)) || trans.tipo !== 'E') {
		const texto = `A regra tem ${nTransacoes(ocultas.length)} para você: mantenha ${comEmpresa ? '"Todas as empresas" e ' : ''}as transações específicas, ou peça a alteração a quem tem acesso a essas empresas.`;
		throw erro(422, texto, [texto]);
	}
	return { ...dados, transacoes: { ...trans, itens: [...itens, ...ocultas.map((x) => ({ codigo: x.codigo, filial: x.filial }))] } };
}

/**
 * Condição SQL da regra visível por uma lista. `especifica`: condição SQL de "a lista vale" (ex.: "r.APLIC_TRANS = 'E'");
 * `de`: "FROM ... WHERE ..." dos itens da regra; `filial`: a coluna da empresa do item. '' = sem restrição.
 */
function condicaoLista(filiais, { especifica, de, filial }) {
	if (!restrito(filiais)) return '';
	return `(NOT (${especifica}) OR NOT EXISTS (SELECT 1 ${de}) OR EXISTS (SELECT 1 ${de} AND ${condicaoRegras(filiais, filial)}))`;
}

/** Separa os itens em { liberadas, ocultas } pela empresa de cada um (`filialDe(item)`). */
function separar(itens, filiais, filialDe) {
	if (!restrito(filiais)) return { liberadas: itens, ocultas: [] };
	return { liberadas: itens.filter((x) => liberada(filialDe(x), filiais)), ocultas: itens.filter((x) => !liberada(filialDe(x), filiais)) };
}

/** A lista deixa a regra visível? (sem itens ou com algum de empresa liberada) */
const listaVisivel = (itens, filiais, filialDe) => !itens.length || separar(itens, filiais, filialDe).liberadas.length > 0;

/**
 * Itens a gravar numa lista: os que o usuário mandou mais as `ocultas` que a regra já tinha. Recusa (422) o item de
 * empresa não liberada, a troca do tipo da lista e a lista só com ocultas. `nome`: ['série de empresa não liberada', 'séries de empresas não liberadas'];
 * `mantidos`: códigos que a regra já mostrava ao usuário (aceitos como estão).
 */
function aplicarLista({ especifica, itens }, { ocultas, filiais, filialDe, rotulo, nome, mantidos = [], erro }) {
	if (!restrito(filiais)) return itens;
	const recusar = (texto) => { throw erro(422, texto, [texto]); };
	const recusadas = itens.filter((x) => !liberada(filialDe(x), filiais) && !mantidos.includes(x.codigo));
	if (recusadas.length) recusar(`${rotulo}: ${recusadas.map((x) => x.codigo).join(', ')} de empresa não liberada para você.`);
	if (!ocultas.length) return itens;
	if (!especifica || !itens.length) {
		const n = ocultas.length;
		recusar(`${rotulo}: a regra também vale para ${n} ${nome[n === 1 ? 0 : 1]} para você. Mantenha a aplicação específica com ao menos um item da lista, ou peça a alteração a quem tem acesso a essas empresas.`);
	}
	return [...itens, ...ocultas];
}

/** Recusa (422) a exclusão das regras com itens de empresas não liberadas. `titulos`: ['12 - VENDA', ...]. */
function recusarExclusaoLista(titulos, erro) {
	if (!titulos.length) return;
	throw erro(422, `Nenhuma regra foi excluída: ${titulos.join('; ')} também vale para empresas não liberadas para você. Peça a exclusão a quem tem acesso a essas empresas.`, { bloqueados: titulos });
}

/** Recusa (422) a exclusão das regras com transações de empresas não liberadas. `titulos`: ['12 - VENDA', ...]. */
function recusarExclusao(titulos, erro) {
	if (!titulos.length) return;
	throw erro(422, `Nenhuma regra foi excluída: ${titulos.join('; ')} também tem transações de empresas não liberadas para você. Peça a exclusão a quem tem acesso a essas empresas.`, { bloqueados: titulos });
}

module.exports = { restrito, condicaoRegras, condicaoCadastro, liberada, conferirEmpresa, aplicarTransacoes, recusarExclusao, condicaoLista, separar, listaVisivel, aplicarLista, recusarExclusaoLista };
