const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas das tabelas por UF da GNRe (produtos_gnre e detalhamentos_gnre): mesma estrutura
 * (ID, UF, CODIGO, DESCRICAO) e os mesmos usos (guias GNRe e parâmetros GNRe por estado), mudando só a tabela
 * e a coluna que guarda o vínculo. A listagem usa o Sequelize sobre a tabela, com o próprio nome como apelido.
 */

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

// Filtros prontos
const ATALHOS = [
	{ nome: 'Paraná', definicao: { op: 'E', itens: [{ campo: 'uf', operador: 'em', valor: ['PR'] }] } },
	{ nome: 'São Paulo', definicao: { op: 'E', itens: [{ campo: 'uf', operador: 'em', valor: ['SP'] }] } },
];

/**
 * Catálogos de uma tabela por UF da GNRe.
 *   tabela: 'produtos_gnre'; colunaUso: 'PRODUTO_GNRE_ID' (em gnre e parametro_gnre_padrao_estado);
 *   rotuloCodigo: 'Código do produto'; rotuloGrid / tipoGrid: título e tipo próprio da coluna da descrição;
 *   nomePlural: 'produtos GNRe' (mensagens de erro).
 */
function criarFiltrosGnre({ tabela, colunaUso, rotuloCodigo, rotuloGrid, tipoGrid, nomePlural }) {
	// Usos (sem a tabela no banco do cliente, o service troca a expressão por 0)
	const GUIAS = () => `(SELECT COUNT(*) FROM gnre g WHERE g.${colunaUso} = ${tabela}.ID)`;
	const PARAMETROS = () => `(SELECT COUNT(*) FROM parametro_gnre_padrao_estado p WHERE p.${colunaUso} = ${tabela}.ID)`;

	/** Campos do filtro avançado. */
	function campos() {
		return {
			descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: `${tabela}.DESCRICAO` },
			codigo_gnre: { rotulo: rotuloCodigo, grupo: 'Identificação', tipo: 'texto', sql: `IFNULL(${tabela}.CODIGO, '')` },
			uf: { rotulo: 'UF', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: `${tabela}.UF` },
			codigo: { rotulo: 'Código interno', grupo: 'Identificação', tipo: 'numero', sql: `${tabela}.ID` },
		};
	}

	/*
	 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, tipoGrid (descrição) e contagem.
	 * As contagens de uso não são padrão: só entram na consulta quando o usuário as escolhe.
	 */
	function colunas() {
		return {
			codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
			uf: { rotulo: 'UF', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'uf', ordem: 'uf' },
			codigo_gnre: { rotulo: 'Código', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'codigo_gnre', ordem: 'codigo_gnre' },
			descricao: { rotulo: rotuloGrid, grupo: 'Identificação', tipo: tipoGrid, fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
			guias: { rotulo: 'Guias GNRe', grupo: 'Uso', tipo: 'contagem', sql: GUIAS() },
			parametros: { rotulo: 'Parâmetros por estado', grupo: 'Uso', tipo: 'contagem', sql: PARAMETROS() },
		};
	}

	/** Todos os campos valem para quem consulta a tela. */
	async function permitido() {
		return () => true;
	}

	/** GET /<rota>/filtros — campos, operadores, opções das listas e filtros prontos. */
	async function catalogo(req, res) {
		try {
			const opcoes = { uf: UFS.map((uf) => ({ valor: uf, texto: uf })) };
			const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
			res.json({ campos: lista, atalhos: ATALHOS });
		} catch (erro) {
			console.error(`Erro ao montar o catálogo de filtros de ${nomePlural}:`, erro);
			res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
		}
	}

	return { campos, colunas, permitido, catalogo, UFS };
}

module.exports = { criarFiltrosGnre, UFS };
