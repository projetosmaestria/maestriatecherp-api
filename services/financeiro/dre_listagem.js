const { Op } = require('sequelize');
const Sequelize = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const { ErroDre } = require('./dre_calculo');

/*
 * Listagem das telas Modelos de DRE e Variáveis de DRE: busca por texto (ou código), situação, data de cadastro,
 * filtro avançado (catálogo da tela), colunas escolhidas na grid, ordem só por campos conhecidos e paginação.
 *
 *   listar(Model, req.query, { filtros, textos: ['nome', ...], ordenacoes: ['codigo', ...], padrao: ['nome', 'ASC'] })
 *   -> { total, data } ou { total } com somente_total=1
 */

function ordenacao(ordemPedida, ordenacoes, extras, padrao) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ordenacoes.includes(pedida.campo)) return [[pedida.campo, direcao], ['codigo', 'ASC']];
		if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['nome', 'ASC']];
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return [padrao, ['codigo', 'ASC']];
}

async function listar(Model, q, { filtros, textos, ordenacoes, padrao = ['nome', 'ASC'], permitido = () => true, extra = [] }) {
	q = q || {};
	const where = [...helper.tratarBuscaTextoOuCodigo(q.texto, textos, []), ...extra];
	if (q.ativo === 'S' || q.ativo === 'N') where.push({ ativo: q.ativo });
	if (/^\d{4}-\d{2}-\d{2}$/.test(String(q.data_inicial || ''))) where.push({ data_cadastro: { [Op.gte]: `${q.data_inicial} 00:00:00` } });
	if (/^\d{4}-\d{2}-\d{2}$/.test(String(q.data_final || ''))) where.push({ data_cadastro: { [Op.lte]: `${q.data_final} 23:59:59` } });
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => financeiro.escape(v))) });
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroDre('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = { [Op.and]: where };
	if (String(q.somente_total) === '1') return { total: await Model.count({ where: condicao }) };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const consulta = {
		where: condicao,
		order: ordenacao(q.ordem, ordenacoes, extras, padrao),
		attributes: { include: extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]) },
	};
	const limit = parseInt(q.limit, 10);
	if (limit !== -1) {
		consulta.limit = Math.min(Math.max(Number.isInteger(limit) ? limit : 100, 1), 1000);
		consulta.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	}
	const [data, total] = await Promise.all([Model.findAll(consulta), Model.count({ where: condicao })]);
	return { total, data: data.map((r) => r.get({ plain: true })) };
}

module.exports = { listar, ordenacao };
