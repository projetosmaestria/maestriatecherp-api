const permissao = require('../../utils/permissao_supervisor');
const listagem = require('../../utils/listagem_sql');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const { respondeuFiltroInvalido } = require('../../utils/listagem_cadastro');
const servico = require('../../services/parametro/eventos_impressao');
const filtros = require('./eventos_impressao_filtros');

/*
 * Parâmetros e Configurações > Eventos de impressão de usuário (permissão 065.01, a do desktop):
 *   GET /eventos_impressao          texto, data_inicio, data_fim, modulo, usuario, avancado, colunas, ordem, offset, limit, somente_total
 *   GET /eventos_impressao/filtros  catálogo do filtro avançado e as opções dos filtros rápidos
 */

/** GET /eventos_impressao */
module.exports.index = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.EVENTOS_IMPRESSAO))) return;
		const pagina = listagem.preparar(req.query, {
			campos: filtros.campos(), colunas: filtros.colunas(), permitido: await filtros.permitido(req),
			ordenacoes: servico.ORDENACOES, padrao: 'i.ID DESC', desempate: 'i.ID',
		});
		res.json(await servico.listar(req.query, pagina));
	} catch (erro) {
		if (respondeuFiltroInvalido(erro, res)) return;
		console.error('Eventos de impressão:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os eventos de impressão agora.' });
	}
};

/** GET /eventos_impressao/filtros */
module.exports.filtros = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.EVENTOS_IMPRESSAO))) return;
		const opcoes = await servico.opcoes();
		const daLista = { modulo: opcoes.modulos, usuario: opcoes.usuarios };
		const campos = catalogoPublico(filtros.campos(), await filtros.permitido(req)).map((c) => (daLista[c.campo] ? { ...c, opcoes: daLista[c.campo] } : c));
		res.json({ campos, atalhos: filtros.ATALHOS, opcoes });
	} catch (erro) {
		console.error('Filtros dos eventos de impressão:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os filtros agora.' });
	}
};
