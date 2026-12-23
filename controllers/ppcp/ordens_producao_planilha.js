const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const visibilidade = require('../../utils/visibilidade_producao');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const filtros = require('./ordens_producao_filtros');
const { filtrosRapidos } = require('./ordens_producao_consulta');

/*
 * Planilha diária de controle (PPCP > Ordens de produção > Exportar), o relatorioPlanilhaDiariaPCP do desktop:
 * as ordens de um período (previsão, início ou término) com cliente, marca, pedido, produto, quantidade e célula.
 *
 *  - Uma linha por pedido ligado à ordem (ped_prod); ordem sem pedido também sai, numa linha só. A quantidade da linha é
 *    a ligada ao pedido e, quando o vínculo não a informa (o desktop costuma gravar nula), a da ordem.
 *  - Os totais contam cada ordem uma vez, por unidade: unidades diferentes não são somadas.
 *  - Célula: as das operações da ordem, na ordem do roteiro; com o filtro, só a escolhida.
 *  - Valem a busca, a empresa e o filtro avançado da tela; a situação e o período da tela não (a janela tem o seu).
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;

const DATAS = { previsao: 'p.PREVISAO', inicio: 'p.INICIO', termino: 'p.TERMINO' };

function dataValida(texto) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(texto || ''))) return false;
	const d = new Date(`${texto}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === texto;
}

/** Confere os dados da janela; devolve { erros, tipo, inicial, final, celula }. */
function lerParametros(q) {
	const erros = [];
	const tipo = String(q.tipo_data || 'previsao');
	if (!Object.prototype.hasOwnProperty.call(DATAS, tipo)) erros.push('Tipo de data inválido: escolha previsão, início ou término.');
	if (!dataValida(q.data_inicial) || !dataValida(q.data_final)) erros.push('Informe a data inicial e a data final do período.');
	else if (q.data_inicial > q.data_final) erros.push('A data inicial não pode ser maior que a data final.');
	const semCelula = q.celula === undefined || q.celula === '';
	if (!semCelula && !/^[1-9]\d{0,9}$/.test(String(q.celula))) erros.push('Célula de trabalho inválida.');
	return { erros, tipo, inicial: q.data_inicial, final: q.data_final, celula: semCelula ? null : Number(q.celula) };
}

/** Totais por unidade, contando cada ordem uma vez (a ordem com vários pedidos tem várias linhas). */
function totalizar(linhas) {
	const ordens = new Map();
	linhas.forEach((r) => ordens.set(r.codigo, r));
	const soma = new Map();
	ordens.forEach((r) => {
		const unidade = r.unidade || '';
		soma.set(unidade, (soma.get(unidade) || 0) + numero(r.quantidade_ordem));
	});
	return {
		ordens: ordens.size,
		unidades: [...soma].sort(([a], [b]) => a.localeCompare(b, 'pt-BR')).map(([unidade, quantidade]) => ({ unidade, quantidade: Number(quantidade.toFixed(7)) })),
	};
}

/** GET /ordens_producao/planilha_diaria */
async function planilhaDiaria(req, res) {
	/*
	#swagger.tags = ['PPCP']
	#swagger.summary = 'Planilha diária de controle das ordens de produção'
	#swagger.description = 'Ordens do período com cliente, marca, pedido, produto, quantidade e célula de trabalho: uma linha por pedido ligado à ordem. Os totais contam cada ordem uma vez, por unidade. Respeita as empresas liberadas e, sem a permissão 400.12, só as ordens do próprio usuário. Exige a permissão 424.04.'
	#swagger.parameters['tipo_data'] = { in: 'query', type: 'string', enum: ['previsao', 'inicio', 'termino'], description: 'Data usada no período (padrão: previsao)' }
	#swagger.parameters['data_inicial'] = { in: 'query', type: 'string', required: true, description: 'AAAA-MM-DD' }
	#swagger.parameters['data_final'] = { in: 'query', type: 'string', required: true, description: 'AAAA-MM-DD' }
	#swagger.parameters['celula'] = { in: 'query', type: 'integer', description: 'Código da célula de trabalho: só as ordens com operação nela' }
	#swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca por ordem, produto, referência, pedido ou cliente' }
	#swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da empresa' }
	#swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado da listagem (JSON)' }
	#swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 devolve só a quantidade de linhas' }
	*/
	try {
		const q = req.query;
		const p = lerParametros(q);
		if (p.erros.length) return res.status(422).json({ message: p.erros.join(' '), erros: p.erros });

		const { where, repl } = filtrosRapidos({ texto: q.texto, filial: q.filial });
		where.push(`${DATAS[p.tipo]} >= :periodoInicial`, `${DATAS[p.tipo]} < DATE_ADD(:periodoFinal, INTERVAL 1 DAY)`);
		repl.periodoInicial = p.inicial;
		repl.periodoFinal = p.final;
		if (p.celula) {
			where.push('EXISTS (SELECT 1 FROM operacao_producao oc WHERE oc.PRODUCAO = p.CODIGO AND oc.COD_CELULA_TER = :celula)');
			repl.celula = p.celula;
		}
		if (q.avancado) {
			try {
				const avancado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
				if (avancado.sql) {
					where.push(avancado.sql);
					Object.assign(repl, avancado.repl);
				}
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}

		const de = `
			FROM producoes p
			LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO
			LEFT JOIN (SELECT PRODUCAO, PEDIDO, SUM(QUANTIDADE) QUANTIDADE FROM ped_prod WHERE PEDIDO > 0 GROUP BY PRODUCAO, PEDIDO) pp ON pp.PRODUCAO = p.CODIGO`;
		const condicao = `WHERE 1 = 1${await visibilidade.condicao(req, 'p', { proprias: true })} AND ${where.join(' AND ')}`;
		if (q.somente_total === '1') {
			const [{ total }] = await consultar(`SELECT COUNT(*) total ${de} ${condicao}`, repl);
			return res.json({ total: numero(total) });
		}

		const data = await consultar(`
			SELECT p.CODIGO codigo, TRIM(p.COD_PRODUCAO) cod_producao, p.PRODUTO produto, TRIM(pr.DESCRICAO) produto_descricao,
				NULLIF(TRIM(pr.NUM_ORIGINAL), '') referencia,
				(SELECT TRIM(m.DESCRICAO) FROM ${PUB()}.cad_marc m WHERE m.CODIGO = pr.MARCA) marca,
				(SELECT TRIM(u.SIGLA) FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = p.PRODUTO AND u.PADR_SAI = 'S' ORDER BY u.ITEM LIMIT 1) unidade,
				pp.PEDIDO pedido, NULLIF(o.ID_INTERNA, 0) id_interna, COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) cliente,
				p.QUANTIDADE quantidade_ordem, pp.QUANTIDADE quantidade_pedido,
				${p.celula ? '(SELECT TRIM(ce.NOME) FROM celulas_trab ce WHERE ce.CODIGO = :celula)' : filtros.sql.CELULAS} celula,
				${filtros.sql.dataSql('p.INICIO')} inicio, ${filtros.sql.dataSql('p.PREVISAO')} previsao, ${filtros.sql.dataSql('p.TERMINO')} termino
			${de}
			LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
			${condicao} ORDER BY ${DATAS[p.tipo]} DESC, p.CODIGO DESC, pp.PEDIDO`, repl);
		data.forEach((r) => {
			r.quantidade_ordem = numero(r.quantidade_ordem);
			r.quantidade = numero(r.quantidade_pedido) > 0 ? numero(r.quantidade_pedido) : r.quantidade_ordem;
			delete r.quantidade_pedido;
		});
		res.json({ total: data.length, ...totalizar(data), data });
	} catch (erro) {
		console.error('Erro ao montar a planilha diária de produção:', erro);
		res.status(500).json({ message: 'Erro ao montar a planilha diária de produção.' });
	}
}

module.exports = { planilhaDiaria, lerParametros, totalizar };
