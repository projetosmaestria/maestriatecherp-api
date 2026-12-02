const { catalogoPublico } = require('../../utils/filtro_avancado');
const novidade = require('../../services/geral/novidade');

/*
 * Filtro avançado e colunas da grid da listagem de Parâmetros e Configurações > Novidades
 * (controllers/parametro/novidade.js). A listagem consulta novidade com o apelido "n" (banco público).
 * Mantenha CAMPOS e COLUNAS alinhados.
 */

const dataSql = (expr) => `DATE_FORMAT(${expr}, '%Y-%m-%d')`;
const QTD_IMAGENS = '(SELECT COUNT(*) FROM novidade_imagem i WHERE i.NOVIDADE_ID = n.ID)';
const QTD_VISTOS = '(SELECT COUNT(*) FROM novidade_visualizacao v WHERE v.NOVIDADE_ID = n.ID)';

/** Campos do filtro avançado (a situação do período usa a data de hoje da API). */
function campos() {
	return {
		titulo: { rotulo: 'Título', grupo: 'Novidade', tipo: 'texto', sql: 'n.TITULO' },
		descricao: { rotulo: 'Descrição', grupo: 'Novidade', tipo: 'texto', sql: 'n.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Novidade', tipo: 'numero', sql: 'n.ID' },
		modulo: { rotulo: 'Módulo', grupo: 'Novidade', tipo: 'lista', sql: 'n.MODULO' },
		origem: { rotulo: 'Origem', grupo: 'Novidade', tipo: 'lista', valorTexto: true, sql: 'n.ORIGEM' },
		link_wiki: { rotulo: 'Link da wiki', grupo: 'Novidade', tipo: 'texto', sql: "NULLIF(n.LINK_WIKI, '')" },
		ativo: { rotulo: 'Ativa', grupo: 'Período', tipo: 'sn', sql: 'n.ATIVO' },
		situacao: { rotulo: 'Situação do período', grupo: 'Período', tipo: 'lista', valorTexto: true, sql: novidade.sqlSituacao(novidade.hoje()) },
		data_inicio: { rotulo: 'Início', grupo: 'Período', tipo: 'data', sql: dataSql('n.DATA_INICIO') },
		data_fim: { rotulo: 'Fim', grupo: 'Período', tipo: 'data', sql: dataSql('n.DATA_FIM') },
		qtd_imagens: { rotulo: 'Quantidade de prints', grupo: 'Uso', tipo: 'numero', sql: QTD_IMAGENS },
		qtd_vistos: { rotulo: 'Usuários que já viram', grupo: 'Uso', tipo: 'numero', sql: QTD_VISTOS },
	};
}

/*
 * Colunas da grid: as padrão são Título (fixa), Módulo, Período, Origem, Vistos e Situação.
 * Tipos próprios da tela (desenhados no front): novidade, modulo, periodo, origem e situacao.
 */
function colunas() {
	return {
		titulo: { rotulo: 'Título', grupo: 'Novidade', tipo: 'novidade', fixa: true, padrao: true, dado: 'titulo', ordem: 'titulo' },
		modulo: { rotulo: 'Módulo', grupo: 'Novidade', tipo: 'modulo', padrao: true, dado: 'modulo_nome', ordem: 'modulo' },
		periodo: { rotulo: 'Período', grupo: 'Período', tipo: 'periodo', padrao: true, dado: 'data_inicio', ordem: 'data_inicio' },
		origem: { rotulo: 'Origem', grupo: 'Novidade', tipo: 'origem', padrao: true, dado: 'origem', ordem: 'origem' },
		qtd_vistos: { rotulo: 'Já viram', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_vistos', ordem: 'qtd_vistos' },
		situacao: { rotulo: 'Situação', grupo: 'Período', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		codigo: { rotulo: 'Cód.', grupo: 'Novidade', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		data_fim: { rotulo: 'Fim', grupo: 'Período', tipo: 'data', dado: 'data_fim', ordem: 'data_fim' },
		qtd_imagens: { rotulo: 'Prints', grupo: 'Uso', tipo: 'numero', dado: 'qtd_imagens', ordem: 'qtd_imagens' },
		link_wiki: { rotulo: 'Link da wiki', grupo: 'Novidade', tipo: 'texto', sql: "NULLIF(n.LINK_WIKI, '')" },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'No ar hoje', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['V'] }] } },
	{ nome: 'Agendadas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['F'] }] } },
	{ nome: 'Encerradas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Cadastradas na empresa', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['M'] }] } },
	{ nome: 'Sem link da wiki', definicao: { op: 'E', itens: [{ campo: 'link_wiki', operador: 'vazio' }] } },
];

/** Todos os campos valem para quem consulta a tela (supervisor). */
async function permitido() {
	return () => true;
}

/** GET /novidade/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			modulo: Object.entries(novidade.MODULOS).map(([valor, texto]) => ({ valor: Number(valor), texto })),
			origem: Object.entries(novidade.ORIGENS).map(([valor, texto]) => ({ valor, texto })),
			situacao: Object.entries(novidade.SITUACOES).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de novidades:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS, QTD_IMAGENS, QTD_VISTOS };
