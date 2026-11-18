const regras = require('./regras');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos itens da NBS. A listagem é SQL direto sobre
 * publico.lista_servicos_nbs (apelido "n"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const DIGITOS = "REPLACE(TRIM(n.CODIGO_SERVICO_NBS), '.', '')";
const NIVEL = `(CASE CHAR_LENGTH(${DIGITOS}) ${regras.NIVEIS.map((x) => `WHEN ${x.digitos} THEN '${x.digitos}'`).join(' ')} ELSE '0' END)`;

function campos() {
	return {
		id: { rotulo: 'Código', grupo: 'Item', tipo: 'numero', sql: 'n.ID' },
		codigo_nbs: { rotulo: 'Código NBS', grupo: 'Item', tipo: 'texto', sql: 'TRIM(n.CODIGO_SERVICO_NBS)', ajuda: 'Ex.: 1.0101.11.00' },
		secao: { rotulo: 'Seção (1º dígito)', grupo: 'Item', tipo: 'texto', sql: `LEFT(${DIGITOS}, 1)`, ajuda: 'Ex.: 1 = serviços de construção' },
		nivel: { rotulo: 'Nível', grupo: 'Item', tipo: 'lista', valorTexto: true, sql: NIVEL, ajuda: 'Só o nível "Item" (código completo) entra nas notas.' },
		descricao: { rotulo: 'Descrição', grupo: 'Item', tipo: 'texto', sql: 'n.DESCRICAO' },
	};
}

/** Opções das listas do filtro avançado. */
const opcoesFiltro = () => ({
	nivel: [...regras.NIVEIS.map((x) => ({ valor: String(x.digitos), texto: `${x.nome} (${x.digitos} dígito${x.digitos > 1 ? 's' : ''})` })), { valor: '0', texto: 'Fora do formato da NBS' }],
});

/* Colunas da grid: as do desktop (código, código NBS e descrição) com o nível. */
function colunas() {
	return {
		codigo_nbs: { rotulo: 'Código NBS', grupo: 'Item', tipo: 'nbs', padrao: true, dado: 'codigo_servico_nbs', ordem: 'codigo_nbs' },
		descricao: { rotulo: 'Descrição', grupo: 'Item', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		nivel: { rotulo: 'Nível', grupo: 'Item', tipo: 'nivel', padrao: true, dado: 'nivel', ordem: 'nivel' },
		id: { rotulo: 'Cód.', grupo: 'Item', tipo: 'numero', padrao: true, dado: 'id', ordem: 'id' },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({
	codigo_nbs: [DIGITOS], descricao: ['n.DESCRICAO'], id: ['n.ID'], nivel: [`CHAR_LENGTH(${DIGITOS})`, DIGITOS],
});

const ATALHOS = [
	{ nome: 'Só os itens que entram na nota (código completo)', definicao: { op: 'E', itens: [{ campo: 'nivel', operador: 'em', valor: [String(regras.DIGITOS_ITEM)] }] } },
	{ nome: 'Só os títulos (capítulos, posições, subposições e agrupadores)', definicao: { op: 'E', itens: [{ campo: 'nivel', operador: 'em', valor: ['1', '3', '5', '6', '7', '8'] }] } },
	{ nome: 'Fora do formato da NBS', definicao: { op: 'E', itens: [{ campo: 'nivel', operador: 'em', valor: ['0'] }] } },
];

module.exports = { DIGITOS, NIVEL, campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
