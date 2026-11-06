const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Serviços > Tipos de serviços (controllers/geral/tipo_servico.js).
 * A listagem consulta publico.tipos_serv com o apelido "t".
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const SERVICOS = '(SELECT COUNT(*) FROM cad_serv s WHERE s.TIPO_SERV = t.CODIGO)';
// Descrição do item na lista da LC 116 (lista_servicos grava "01.01"; tipos_serv grava " 1.01")
const ITEM_LC = "(SELECT l.DESCRICAO FROM lista_servicos l WHERE l.CODIGO_SERVICO = LPAD(TRIM(t.COD_LISTA), 5, '0') LIMIT 1)";

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 't.DESCRICAO' },
		cod_lista: { rotulo: 'Código na LC 116/03', grupo: 'Identificação', tipo: 'texto', sql: 'TRIM(t.COD_LISTA)' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 't.CODIGO' },
		servicos: { rotulo: 'Serviços com o tipo', grupo: 'Uso', tipo: 'numero', sql: SERVICOS },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, tipo e contagem. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		cod_lista: { rotulo: 'LC 116/03', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'cod_lista', ordem: 'cod_lista' },
		descricao: { rotulo: 'Tipo de serviço', grupo: 'Identificação', tipo: 'tipo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		servicos: { rotulo: 'Serviços', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: SERVICOS },
		item_lc: { rotulo: 'Item na LC 116/03', grupo: 'Identificação', tipo: 'texto', sql: ITEM_LC, ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem serviços', definicao: { op: 'E', itens: [{ campo: 'servicos', operador: 'igual', valor: '0' }] } },
	{ nome: 'Usados em serviços', definicao: { op: 'E', itens: [{ campo: 'servicos', operador: 'maior', valor: '0' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /tipo_servico/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de tipos de serviços:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
