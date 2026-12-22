const permissao = require('../../utils/permissao_supervisor');
const listagem = require('../../utils/listagem_sql');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const { respondeuFiltroInvalido } = require('../../utils/listagem_cadastro');
const { configuracao } = require('../../services/precos/tabelas');
const servico = require('../../services/parametro/eventos_custos');
const filtros = require('./eventos_custos_filtros');

/*
 * Parâmetros e Configurações > Eventos de custos e preços (permissão 338.01, a do desktop):
 *   GET /eventos_custos          texto, data_inicio, data_fim, origem, tabela, usuario, produto, avancado, colunas, ordem, offset, limit, somente_total
 *   GET /eventos_custos/filtros  catálogo do filtro avançado, opções dos filtros rápidos e as casas decimais da empresa
 *   GET /eventos_custos/:id      o evento, o anterior do mesmo produto e tabela e os detalhes do custo médio
 */

/** GET /eventos_custos */
module.exports.index = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.EVENTOS_CUSTOS))) return;
		const pagina = listagem.preparar(req.query, {
			campos: filtros.campos(), colunas: filtros.colunas(), permitido: await filtros.permitido(req),
			ordenacoes: servico.ORDENACOES, padrao: 'lp.CODIGO DESC', desempate: 'lp.CODIGO',
		});
		res.json(await servico.listar(req.query, pagina));
	} catch (erro) {
		if (respondeuFiltroInvalido(erro, res)) return;
		console.error('Eventos de custos e preços:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os eventos de custos e preços agora.' });
	}
};

/** GET /eventos_custos/filtros */
module.exports.filtros = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.EVENTOS_CUSTOS))) return;
		const [opcoes, { casas }] = await Promise.all([servico.opcoes(), configuracao()]);
		const { grupos, subgrupos, marcas, categorias, ...rapidos } = opcoes;
		const daLista = {
			grupo: grupos, subgrupo: subgrupos, marca: marcas, categoria: categorias,
			origem: rapidos.origens, usuario: rapidos.usuarios, tabela: rapidos.tabelas,
		};
		const campos = catalogoPublico(filtros.campos(), await filtros.permitido(req)).map((c) => (daLista[c.campo] ? { ...c, opcoes: daLista[c.campo] } : c));
		res.json({ campos, atalhos: filtros.ATALHOS, opcoes: rapidos, casas: Math.max(casas, 2) });
	} catch (erro) {
		console.error('Filtros dos eventos de custos e preços:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os filtros agora.' });
	}
};

/** GET /eventos_custos/:id */
module.exports.read = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.EVENTOS_CUSTOS))) return;
		const evento = await servico.detalhar(listagem.inteiro(req.params.id));
		if (!evento) return res.status(404).json({ message: 'Evento não encontrado.' });
		res.json(evento);
	} catch (erro) {
		console.error('Detalhe do evento de custos e preços:', erro);
		res.status(500).json({ message: 'Não foi possível carregar o evento agora.' });
	}
};
