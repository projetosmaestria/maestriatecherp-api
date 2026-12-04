const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Vendas > Tributações > Tabela Camex (controllers/geral/camex.js).
 * A listagem usa a tabela camex do banco principal (apelido "x") ligada ao resumo de produtos por NCM (apelido "u",
 * montado em camex.js com cad_prod + class_fiscal do banco público). Mantenha CAMPOS e COLUNAS alinhados ao incluir
 * campos no cadastro.
 */

// NCM com os 8 dígitos (a coluna é numérica no banco e perde o zero à esquerda)
const NCM = "LPAD(x.CODIGO_NCM, 8, '0')";
// Origens do produto consideradas importadas pela regra dos 4% da emissão de notas do desktop
const ORIGENS_IMPORTADAS = ['1', '2', '3', '6', '7', '8'];
const TIPOS = { M: 'Manual', S: 'Script do MaestriaTech' };

/** Campos do filtro avançado. */
function campos() {
	return {
		ncm: { rotulo: 'NCM', grupo: 'Identificação', tipo: 'texto', normalizar: 'digitos', sql: NCM, ajuda: 'Com ou sem pontos; "começa com 3004" pega a posição inteira.' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'x.DESCRICAO' },
		ex: { rotulo: 'EX', grupo: 'Identificação', tipo: 'numero', sql: 'x.EX' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'x.ID' },
		aliquota: { rotulo: 'Alíquota (%)', grupo: 'Identificação', tipo: 'numero', sql: 'x.ALIQUOTA', unidade: '%' },
		tipo: {
			rotulo: 'Origem do registro', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: "COALESCE(NULLIF(TRIM(x.TIPO), ''), 'S')",
			ajuda: 'Manual: incluído pela tela. Script do MaestriaTech: carregado pela atualização da tabela no MaestriaTech desktop.',
		},
		produtos: { rotulo: 'Produtos com o NCM', grupo: 'Uso', tipo: 'numero', sql: 'COALESCE(u.produtos, 0)' },
		importados: {
			rotulo: 'Produtos importados com o NCM', grupo: 'Uso', tipo: 'numero', sql: 'COALESCE(u.importados, 0)',
			ajuda: 'Produtos com origem 1, 2, 3, 6, 7 ou 8 no cadastro.',
		},
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, ncm, item (descrição com o NCM abaixo),
 * aliquota, origem e contagem ("Nenhum" quando zero).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		ncm: { rotulo: 'NCM', grupo: 'Identificação', tipo: 'ncm', padrao: true, dado: 'ncm', ordem: 'ncm' },
		ex: { rotulo: 'EX', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'ex', ordem: 'ex' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'item', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		ncm_descricao: { rotulo: 'Descrição do NCM', grupo: 'Identificação', tipo: 'texto', dado: 'ncm_descricao', ordem: false },
		aliquota: { rotulo: 'Alíquota', grupo: 'Identificação', tipo: 'aliquota', padrao: true, dado: 'aliquota', ordem: 'aliquota' },
		tipo: { rotulo: 'Origem do registro', grupo: 'Identificação', tipo: 'origem', padrao: true, dado: 'tipo', ordem: 'tipo' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'produtos', ordem: 'produtos' },
		importados: { rotulo: 'Produtos importados', grupo: 'Uso', tipo: 'contagem', dado: 'importados', ordem: 'importados' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com produtos importados cadastrados', definicao: { op: 'E', itens: [{ campo: 'importados', operador: 'maior', valor: 0 }] } },
	{ nome: 'Incluídos manualmente', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['M'], rotulos: { M: TIPOS.M } }] } },
	{ nome: 'Alíquota zero', definicao: { op: 'E', itens: [{ campo: 'aliquota', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /camex/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const campos_ = catalogoPublico(campos(), await permitido(req)).map((c) => (c.campo === 'tipo'
			? { ...c, opcoes: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })) }
			: c));
		res.json({ campos: campos_, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da tabela Camex:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, NCM, ORIGENS_IMPORTADAS, TIPOS };
