const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const projetoFiltros = require('../geral/projeto_filtros');
const redeFiltros = require('../geral/rede_grupo_filtros');
const filtros = require('./previsao_carregamento_filtros');
const datas = require('./previsao_carregamento_datas');

/*
 * PPCP > Previsão de carregamento (1028): itens dos pedidos de venda com ordem de produção, agrupados por pedido,
 * com a situação de cada item (carregado, concluído, aguardando informações, pendente) e o checklist de carregamento.
 * Consulta base e regras em ./previsao_carregamento_filtros.js. Só os pedidos das empresas liberadas para o usuário.
 *
 *   GET /previsao_carregamento             pedidos da página com os itens + indicadores (modo=itens: itens sem agrupar, para exportar;
 *                                          ordem=carregamento: por data programada, pedido e item, para a planilha de carregamento)
 *   GET /previsao_carregamento/filtros     catálogo do filtro avançado e listas dos filtros rápidos
 *   GET /previsao_carregamento/checklist   checklist dos pedidos informados (cabeçalho, itens e insumos)   1028.02
 * Edição do survey e da data programada na grid e o histórico simplificado: ./previsao_carregamento_datas.js.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });
const MAX_CHECKLIST = 10;
const NUMERICOS = ['quantidade', 'ops', 'ops_encerradas', 'etapas', 'etapas_finalizadas', 'etapas_carregamento', 'carregamento_finalizadas'];
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const escaparLike = (t) => `%${String(t).replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const listaCodigos = (v, max) => [...new Set(String(v || '').split(',').map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))].slice(0, max);

const ORDENS_PEDIDO = {
	pedido: 'MAX(b.pedido)',
	data_pedido: 'MAX(b.data_pedido)',
	cliente: 'MAX(b.cliente_nome)',
	data_programada: 'MIN(b.data_programada) IS NULL, MIN(b.data_programada)',
};

/** Filtros rápidos da barra da tela (sobre a linha "b" da consulta base). */
function filtrosRapidos(q) {
	const where = [];
	const repl = {};
	const busca = String(q.texto || '').trim().slice(0, 100);
	if (busca) {
		repl.busca = escaparLike(busca);
		where.push(`(CONCAT_WS(' ', b.pedido, b.pedido_numero, b.cliente_nome, b.cliente_apelido, b.descricao, b.complemento, b.projeto, b.ops_lista, b.produto) LIKE :busca)`);
	}
	const pedido = String(q.pedido || '').trim().slice(0, 60);
	if (pedido) { repl.pedido = escaparLike(pedido); where.push("CONCAT_WS(' ', b.pedido, b.pedido_numero) LIKE :pedido"); }
	const cliente = String(q.cliente || '').trim().slice(0, 100);
	if (cliente) { repl.cliente = escaparLike(cliente); where.push("CONCAT_WS(' ', b.cliente_nome, b.cliente_apelido) LIKE :cliente"); }
	if (Number(q.dealer) > 0) { repl.dealer = Number(q.dealer); where.push('b.dealer_id = :dealer'); }
	if (q.dealer === 'sem') where.push('b.dealer_id IS NULL');
	if (filtros.SITUACOES[q.situacao]) { repl.situacao = q.situacao; where.push('b.situacao = :situacao'); }
	// Situação do pedido: abertos (aprovados, ainda não faturados por inteiro) ou todos
	if (q.pedidos !== 'todos') where.push("b.situacao_pedido IN ('AI', 'AP', 'FP')");
	if (q.filial !== undefined && q.filial !== '' && Number.isInteger(Number(q.filial))) { repl.filial = Number(q.filial); where.push('b.filial = :filial'); }
	if (dataValida(q.data_de)) { repl.data_de = q.data_de; where.push('b.data_programada >= :data_de'); }
	if (dataValida(q.data_ate)) { repl.data_ate = q.data_ate; where.push('b.data_programada <= :data_ate'); }
	const ids = listaCodigos(q.ids, 1000);
	if (ids.length) { repl.ids = ids; where.push('b.pedido IN (:ids)'); }
	return { where, repl };
}

/** Monta FROM + WHERE (filtros rápidos e avançado) sobre a consulta base. Lança ErroFiltro (422). */
async function montarConsulta(req) {
	const q = req.query;
	const { where, repl } = filtrosRapidos(q);
	if (q.avancado) {
		const avancado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
		if (avancado.sql) {
			where.push(avancado.sql);
			Object.assign(repl, avancado.repl);
		}
	}
	const base = filtros.base({ comDatas: await projetoFiltros.temDatasImplantacao(), comCores: await redeFiltros.temCores(), comLogo: await redeFiltros.temLogo(), filial: await filiais.condicao(req, 'o.FILIAL') });
	return { from: `FROM (${base}) b`, where: where.length ? `WHERE ${where.join(' AND ')}` : '', repl };
}

function tratarItem(r) {
	NUMERICOS.forEach((c) => { r[c] = Number(r[c]) || 0; });
	r.situacao_texto = filtros.SITUACOES[r.situacao] || '';
	r.etapa_atual = filtros.etapaAtual(r);
	r.projeto_planilha = filtros.projetoPlanilha(r);
	return r;
}

/** Ordem dos itens dentro do pedido: a coluna pedida na grid ou a sequência do item. */
function ordemItens(q) {
	const COLUNAS = filtros.colunas();
	try {
		const pedida = JSON.parse(q.ordem_itens || '[]')[0];
		const expressao = pedida && colunasGrid.ordemDa(COLUNAS, Object.keys(COLUNAS), pedida.campo);
		if (expressao) return `${expressao} ${String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, b.sequencia`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'b.sequencia';
}

/** Cabeçalho do pedido a partir dos itens (todos têm os mesmos dados do pedido). */
function cabecalho(itens) {
	const p = itens[0];
	const contagem = Object.fromEntries(Object.keys(filtros.SITUACOES).map((s) => [s, itens.filter((i) => i.situacao === s).length]));
	return {
		pedido: p.pedido, pedido_numero: p.pedido_numero, filial: p.filial, situacao_pedido: p.situacao_pedido,
		situacao_pedido_texto: filtros.SITUACOES_PEDIDO[p.situacao_pedido] || p.situacao_pedido, data_pedido: p.data_pedido,
		cliente_id: p.cliente_id, cliente_nome: p.cliente_nome, cliente_apelido: p.cliente_apelido, cidade: p.cidade, uf: p.uf, regiao: p.regiao,
		dealer_id: p.dealer_id, dealer: p.dealer, dealer_cor_fundo: p.dealer_cor_fundo, dealer_cor_texto: p.dealer_cor_texto,
		rede_tem_logo: p.rede_tem_logo || 'N', rede_logo_versao: p.rede_logo_versao || null, projeto_id: p.projeto_id, projeto: p.projeto,
		data_vt: p.data_vt, data_survey: p.data_survey, data_projeto: p.data_projeto,
		qtd_itens: itens.length, contagem, atrasados: itens.filter((i) => i.atrasado === 'S').length,
		proxima_data: itens.map((i) => i.data_programada).filter(Boolean).sort()[0] || null,
	};
}

/** GET /previsao_carregamento */
module.exports.lista = async function (req, res) {
	try {
		const q = req.query;
		const { from, where, repl } = await montarConsulta(req);

		// Itens sem agrupar (exportação): todos os filtrados, na ordem do pedido e do item
		if (q.modo === 'itens') {
			// Planilha de carregamento: por dia programado, dentro do dia por pedido e pela sequência do item
			if (q.ordem === 'carregamento') {
				const data = (await consultar(`SELECT b.* ${from} ${where} ORDER BY b.data_programada IS NULL, b.data_programada, b.pedido, b.sequencia`, repl)).map(tratarItem);
				return res.json({ total: data.length, data });
			}
			const ordem = ORDENS_PEDIDO[q.ordem] ? q.ordem : 'pedido';
			const direcao = q.direcao === 'asc' ? 'ASC' : 'DESC';
			const campoPedido = { pedido: 'b.pedido', data_pedido: 'b.data_pedido', cliente: 'b.cliente_nome', data_programada: 'b.data_programada IS NULL, b.data_programada' }[ordem];
			const data = (await consultar(`SELECT b.* ${from} ${where} ORDER BY ${campoPedido} ${direcao}, b.pedido DESC, ${ordemItens(q)}`, repl)).map(tratarItem);
			return res.json({ total: data.length, data });
		}

		const [ind] = await consultar(`SELECT COUNT(DISTINCT b.pedido) pedidos, COUNT(*) itens,
			SUM(b.situacao = 'carregado') carregado, SUM(b.situacao = 'concluido') concluido,
			SUM(b.situacao = 'aguardando') aguardando, SUM(b.situacao = 'pendente') pendente, SUM(b.atrasado = 'S') atrasados
			${from} ${where}`, repl);
		const indicadores = Object.fromEntries(Object.entries(ind || {}).map(([k, v]) => [k, Number(v) || 0]));
		if (q.somente_total === '1') return res.json({ total: indicadores.pedidos, indicadores });

		const ordem = ORDENS_PEDIDO[q.ordem] || ORDENS_PEDIDO.pedido;
		const direcao = q.direcao === 'asc' ? 'ASC' : 'DESC';
		const limit = q.limit === undefined ? 20 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${Math.min(limit, 200)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		// ORDER BY com várias expressões (data programada: sem data por último) recebe a direção em cada uma
		const ordemSql = ordem.split(', ').map((e) => (e.endsWith('IS NULL') ? e : `${e} ${direcao}`)).join(', ');
		const pedidos = (await consultar(`SELECT b.pedido ${from} ${where} GROUP BY b.pedido ORDER BY ${ordemSql}, b.pedido DESC${pagina}`, repl)).map((r) => r.pedido);

		let data = [];
		if (pedidos.length) {
			const itens = (await consultar(`SELECT b.* ${from} ${where ? `${where} AND` : 'WHERE'} b.pedido IN (:pagina) ORDER BY ${ordemItens(q)}`, { ...repl, pagina: pedidos })).map(tratarItem);
			data = pedidos.map((p) => {
				const doPedido = itens.filter((i) => i.pedido === p);
				return { ...cabecalho(doPedido), itens: doPedido };
			});
			// Ícone de "data já alterada" (survey e data programada): uma consulta ao log para a página
			await datas.marcarAlteradas(data);
		}
		res.json({ total: indicadores.pedidos, indicadores, data });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao listar a previsão de carregamento:', erro);
		res.status(500).json({ message: 'Erro ao carregar a previsão de carregamento.' });
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/*
 * GET /previsao_carregamento/checklist?pedidos=1,2 — até 10 pedidos: cabeçalho (com a empresa), todos os itens do pedido
 * e os insumos empenhados nas OPs do pedido (ajuste_empenho), somados por produto.
 */
module.exports.checklist = async function (req, res) {
	try {
		const codigos = listaCodigos(req.query.pedidos, MAX_CHECKLIST + 1);
		if (!codigos.length) return res.status(422).json({ message: 'Escolha ao menos um pedido para o checklist.' });
		if (codigos.length > MAX_CHECKLIST) return res.status(422).json({ message: `Gere o checklist de até ${MAX_CHECKLIST} pedidos por vez.` });

		const base = filtros.base({ comDatas: await projetoFiltros.temDatasImplantacao(), comCores: await redeFiltros.temCores(), comLogo: await redeFiltros.temLogo(), filial: await filiais.condicao(req, 'o.FILIAL') });
		const itens = (await consultar(`SELECT b.* FROM (${base}) b WHERE b.pedido IN (:codigos) ORDER BY b.pedido, b.sequencia`, { codigos })).map(tratarItem);
		const encontrados = [...new Set(itens.map((i) => i.pedido))];
		// Pedido de empresa não liberada ou sem OP: não encontrado
		if (!encontrados.length) return res.status(404).json({ message: 'Pedido não encontrado na previsão de carregamento.' });

		const insumos = await consultar(`
			SELECT pp.PEDIDO pedido, ae.PRODUTO produto, TRIM(pr.DESCRICAO) descricao,
				(SELECT TRIM(u.SIGLA) FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = ae.PRODUTO AND u.PADR_SAI = 'S' ORDER BY u.ITEM LIMIT 1) unidade,
				SUM(ae.QUANTIDADE) quantidade
			FROM ped_prod pp
			JOIN ajuste_empenho ae ON ae.PRODUCAO = pp.PRODUCAO
			LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = ae.PRODUTO
			WHERE pp.PEDIDO IN (:codigos)
			GROUP BY pp.PEDIDO, ae.PRODUTO
			ORDER BY pp.PEDIDO, pr.DESCRICAO`, { codigos: encontrados });
		const empresas = await consultar(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ) nome FROM ${PRI()}.empresas`).catch(() => []);
		const nomeEmpresa = Object.fromEntries(empresas.map((e) => [e.filial, e.nome]));

		const pedidos = codigos.filter((c) => encontrados.includes(c)).map((p) => {
			const doPedido = itens.filter((i) => i.pedido === p);
			return {
				...cabecalho(doPedido),
				empresa: nomeEmpresa[doPedido[0].filial] || null,
				itens: doPedido,
				insumos: insumos.filter((x) => x.pedido === p).map((x) => ({ ...x, quantidade: Number(x.quantidade) || 0 })),
			};
		});
		res.json({ data: pedidos, nao_encontrados: codigos.filter((c) => !encontrados.includes(c)) });
	} catch (erro) {
		console.error('Erro ao montar o checklist de carregamento:', erro);
		res.status(500).json({ message: 'Erro ao montar o checklist de carregamento.' });
	}
};
