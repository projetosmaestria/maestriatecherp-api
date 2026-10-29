/*
 * Colunas configuráveis das grids de listagem do SAX Web: cada tela tem um catálogo das colunas possíveis
 * (as padrão marcadas com `padrao`, as que não podem sair com `fixa`) e cada usuário escolhe quais exibir e
 * em que ordem (preferência gravada por controllers/geral/grid_preferencia.js).
 *
 * Catálogo: { chave: { rotulo, tipo, padrao?, fixa?, permissao?, dado?, sql?, ordem? } }
 *   tipo: texto | numero | quantidade | moeda | data | sn | e tipos próprios da tela (ex.: produto, grupo, situacao)
 *   dado: campo da linha devolvida pela listagem; com `sql`, a listagem acrescenta a expressão como `col_<chave>`
 *   ordem: campo de ordenação da listagem (sem ele, as colunas com `sql` ordenam pelo próprio valor)
 * A tela só pede chaves do catálogo; nada vira SQL fora dele.
 */

const MAX_COLUNAS = 40;

const dadoDa = (chave, c) => c.dado || (c.sql ? `col_${chave}` : chave);

/** Chaves válidas na ordem pedida, com as fixas sempre presentes (no início, se faltarem). */
function colunasValidas(catalogo, pedidas, permitido = () => true) {
	const lista = (Array.isArray(pedidas) ? pedidas : String(pedidas || '').split(','))
		.map((c) => String(c).trim())
		.filter((c, i, todas) => c && catalogo[c] && permitido(c, catalogo[c]) && todas.indexOf(c) === i)
		.slice(0, MAX_COLUNAS);
	const fixas = Object.keys(catalogo).filter((c) => catalogo[c].fixa && !lista.includes(c));
	return [...fixas, ...lista];
}

/** Colunas padrão da tela, na ordem do catálogo. */
function colunasPadrao(catalogo, permitido = () => true) {
	return Object.keys(catalogo).filter((c) => (catalogo[c].padrao || catalogo[c].fixa) && permitido(c, catalogo[c]));
}

/** Trecho do SELECT com as expressões das colunas escolhidas que não estão na listagem base. */
function selectExtra(catalogo, chaves) {
	return chaves.filter((c) => catalogo[c] && catalogo[c].sql).map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('');
}

/** Expressão de ordenação de uma coluna escolhida (null se não ordena). */
function ordemDa(catalogo, chaves, campo) {
	const c = catalogo[campo];
	if (!c || !chaves.includes(campo) || !c.sql || c.ordem === false) return null;
	return `\`col_${campo}\``;
}

/** Catálogo para a tela (sem SQL), só com o que o usuário pode ver. */
function catalogoPublico(catalogo, permitido = () => true) {
	return Object.entries(catalogo)
		.filter(([chave, c]) => permitido(chave, c))
		.map(([chave, c]) => ({
			coluna: chave, rotulo: c.rotulo, tipo: c.tipo, grupo: c.grupo || '', padrao: !!c.padrao, fixa: !!c.fixa,
			dado: dadoDa(chave, c), ordem: c.ordem === false ? null : (c.ordem || (c.sql ? chave : null)), unidade: c.unidade || '',
		}));
}

module.exports = { colunasValidas, colunasPadrao, selectExtra, ordemDa, catalogoPublico, MAX_COLUNAS };
