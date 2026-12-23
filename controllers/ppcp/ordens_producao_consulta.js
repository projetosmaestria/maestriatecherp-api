const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const visibilidade = require('../../utils/visibilidade_producao');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const filtros = require('./ordens_producao_filtros');
const { mensagem } = require('../../middlewares/permissao_ppcp');

/*
 * Consultas da tela PPCP > Ordens de produção do SAX Web (listagem, prévia, visualização e janelas do "Mais ações").
 * Visibilidade como no desktop (utils/visibilidade_producao.js): só as empresas liberadas e, sem a permissão 400.12
 * (Visualiza todas as produções), só as ordens do próprio usuário. OP fora disso responde 404.
 *
 *   GET /ordens_producao/lista              listagem (filtros rápidos, avancado, colunas, somente_total)
 *   GET /ordens_producao/planilha_diaria    Planilha diária de controle (ordens_producao_planilha.js)             424.04
 *   GET /ordens_producao/:id/resumo         prévia e visualização
 *   GET /ordens_producao/:id/operacoes      operações (apontamento + operacao_producao)       400.01
 *   GET /ordens_producao/:id/componentes    componentes / empenho (ajuste_empenho)
 *   GET /ordens_producao/:id/apontamentos   apontamentos de produção (apontamento_detalhe)    400.01
 *   GET /ordens_producao/:id/pedidos        pedidos de origem (ped_prod -> cad_orca)
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });
const { SITUACAO, ATRASADA, OPS_TOTAL, OPS_CONCLUIDAS, RESPONSAVEL, dataSql } = filtros.sql;
const PERMISSAO_OPERACOES = '400.01';

const naoEncontrada = (res, id) => res.status(404).json({ success: false, message: `Ordem de produção ${id} não encontrada.` });
const numero = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : v === null || v === undefined ? '' : String(v)).trim();

const SELECT_LISTA = () => `
	SELECT p.CODIGO codigo, TRIM(p.COD_PRODUCAO) cod_producao, p.PRODUTO produto, TRIM(pr.DESCRICAO) produto_descricao,
		NULLIF(TRIM(pr.NUM_ORIGINAL), '') referencia,
		(SELECT TRIM(u.SIGLA) FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = p.PRODUTO AND u.PADR_SAI = 'S' ORDER BY u.ITEM LIMIT 1) unidade,
		p.QUANTIDADE quantidade, p.SITUACAO situacao, ${SITUACAO} situacao_calc, IF(${ATRASADA}, 'S', 'N') atrasada,
		IF(${ATRASADA}, DATEDIFF(NOW(), p.PREVISAO), 0) dias_atraso, IF(p.URGENTE = 'S', 'S', 'N') urgente,
		${dataSql('p.INICIO')} inicio, ${dataSql('p.PREVISAO')} previsao, ${dataSql('p.TERMINO')} termino, p.FILIAL filial,
		${OPS_TOTAL} ops_total, ${OPS_CONCLUIDAS} ops_concluidas, p.PRODUCAO_USUARIO_ID responsavel, ${RESPONSAVEL()} responsavel_nome
	FROM producoes p
	LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO`;

const ORDENACOES = {
	codigo: 'p.CODIGO', cod_producao: 'p.COD_PRODUCAO', produto_descricao: 'pr.DESCRICAO', quantidade: 'p.QUANTIDADE',
	situacao_calc: 'situacao_calc', inicio: 'p.INICIO', previsao: 'p.PREVISAO', termino: 'p.TERMINO', urgente: 'p.URGENTE',
	responsavel_nome: 'responsavel_nome',
};

/** Filtros rápidos da barra da tela: texto, situação, empresa e período de início. */
function filtrosRapidos(q) {
	const where = [];
	const repl = {};
	const busca = String(q.texto || '').trim().slice(0, 100);
	if (busca) {
		repl.like = `%${busca.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const partes = [
			'p.COD_PRODUCAO LIKE :like', 'pr.DESCRICAO LIKE :like', 'pr.NUM_ORIGINAL LIKE :like',
			`EXISTS (SELECT 1 FROM ped_prod pp JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
				WHERE pp.PRODUCAO = p.CODIGO AND (c.NOME LIKE :like OR c.APELIDO LIKE :like))`,
		];
		if (/^\d{1,10}$/.test(busca)) {
			repl.numero = Number(busca);
			partes.push('p.CODIGO = :numero', `EXISTS (SELECT 1 FROM ped_prod pp LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO
				WHERE pp.PRODUCAO = p.CODIGO AND (pp.PEDIDO = :numero OR o.ID_INTERNA = :numero))`);
		}
		where.push(`(${partes.join(' OR ')})`);
	}
	// Busca exata pelo ID (p.CODIGO) ou pelo código da produção (p.COD_PRODUCAO), usada pelo aplicativo
	if (/^\d{1,10}$/.test(String(q.id || '').trim())) { where.push('p.CODIGO = :idProducao'); repl.idProducao = Number(q.id); }
	const codProducao = String(q.cod_producao || '').trim().slice(0, 50);
	if (codProducao) { where.push('TRIM(p.COD_PRODUCAO) LIKE :codProducao'); repl.codProducao = `%${codProducao.replace(/[\\%_]/g, (c) => '\\' + c)}%`; }
	switch (q.situacao) {
		case 'abertas': where.push("p.SITUACAO = 'A'"); break;
		case 'A': case 'N': case 'P': where.push(`p.SITUACAO = 'A' AND ${SITUACAO} = :situacao`); repl.situacao = q.situacao; break;
		case 'atrasadas': where.push(ATRASADA); break;
		case 'E': where.push("p.SITUACAO = 'E'"); break;
		default: break;
	}
	if (q.urgente === 'S') where.push("p.URGENTE = 'S'");
	if (q.filial !== undefined && q.filial !== '' && Number.isInteger(Number(q.filial))) {
		where.push('p.FILIAL = :filial');
		repl.filial = Number(q.filial);
	}
	if (/^\d{4}-\d{2}-\d{2}$/.test(String(q.data_inicial || ''))) { where.push('p.INICIO >= :di'); repl.di = q.data_inicial; }
	if (/^\d{4}-\d{2}-\d{2}$/.test(String(q.data_final || ''))) { where.push('p.INICIO <= :df'); repl.df = `${q.data_final} 23:59:59`; }
	return { where, repl };
}
module.exports.filtrosRapidos = filtrosRapidos;

/** GET /ordens_producao/lista */
module.exports.lista = async function (req, res) {
	try {
		const q = req.query;
		const { where, repl } = filtrosRapidos(q);
		let sqlWhere = `WHERE 1 = 1${await visibilidade.condicao(req, 'p', { proprias: true })}${where.length ? ` AND ${where.join(' AND ')}` : ''}`;

		if (q.avancado) {
			try {
				const avancado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
				if (avancado.sql) {
					sqlWhere += ` AND ${avancado.sql}`;
					Object.assign(repl, avancado.repl);
				}
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}

		const COLUNAS = filtros.colunas();
		const colunas = q.colunas ? colunasGrid.colunasValidas(COLUNAS, q.colunas, await filtros.permitido(req)) : [];

		let order = 'p.CODIGO DESC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const expressao = pedida && (ORDENACOES[pedida.campo] || colunasGrid.ordemDa(COLUNAS, colunas, pedida.campo));
			if (expressao) order = `${expressao} ${String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}, p.CODIGO DESC`;
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM producoes p LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO ${sqlWhere}`, repl);
		if (q.somente_total === '1') return res.json({ total });

		let limite = '';
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			limite = ' LIMIT :limit OFFSET :offset';
			repl.limit = limit;
			repl.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}
		const select = SELECT_LISTA().replace('\n\tFROM producoes p', `${colunasGrid.selectExtra(COLUNAS, colunas)}\n\tFROM producoes p`);
		const data = await consultar(`${select} ${sqlWhere} ORDER BY ${order}${limite}`, repl);
		data.forEach((r) => { r.quantidade = numero(r.quantidade); });
		res.json({ total, data });
	} catch (erro) {
		console.error('Erro ao listar ordens de produção:', erro);
		res.status(500).json({ message: 'Erro ao listar as ordens de produção.' });
	}
};

/** Cabeçalho da OP (sem as listas), já conferida a visibilidade. */
async function lerOrdem(id) {
	const [op] = await consultar(`${SELECT_LISTA().replace('\n\tFROM producoes p', `,
		TRIM(p.LOTE) lote, p.LOTE_PRODUCAO lote_producao, p.OBSERVACOES observacoes, p.SETOR_PRODUTO_ACABADO_ID setor_acabado,
		(SELECT TRIM(s.NOME) FROM ${PRI()}.setores s WHERE s.CODIGO = p.SETOR_PRODUTO_ACABADO_ID) setor_acabado_nome,
		(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) FROM ${PRI()}.empresas e WHERE e.FILIAL = p.FILIAL) empresa,
		pr.NUM_FABRICANTE num_fabricante, pr.GRUPO grupo_produto
	FROM producoes p`)} WHERE p.CODIGO = :id`, { id });
	if (!op) return null;
	op.quantidade = numero(op.quantidade);
	op.observacoes = texto(op.observacoes);
	return op;
}
module.exports.lerOrdem = lerOrdem;

async function idVisivel(req, res) {
	const id = Number(helper.verificarDecodificarPk(req.params.id));
	if (!(await visibilidade.liberada(req, id, { proprias: true }))) {
		naoEncontrada(res, req.params.id);
		return null;
	}
	return id;
}

const SQL_OPERACOES = () => `
	SELECT a.ID_REGISTRO id, a.PRIORIDADE sequencia, TRIM(a.COD_BARRAS) cod_barras, a.SITUACAO situacao,
		COALESCE(NULLIF(CONVERT(TRIM(o.DESCRICAO) USING utf8mb4), ''), CONCAT('Operação ', a.PRIORIDADE)) descricao,
		TRIM(r.NOME) recurso, TRIM(ce.NOME) celula, TIME_FORMAT(a.TEMPO_PREV, '%H:%i') tempo_previsto, TIME_FORMAT(a.TEMPO_GASTO, '%H:%i') tempo_gasto,
		TIME_TO_SEC(a.TEMPO_PREV) segundos_previstos, TIME_TO_SEC(a.TEMPO_GASTO) segundos_gastos,
		IF(o.DATA_INICIO > '1900-01-01', DATE_FORMAT(o.DATA_INICIO, '%Y-%m-%d %H:%i'), NULL) inicio_previsto,
		IF(o.DATA_FIM > '1900-01-01', DATE_FORMAT(o.DATA_FIM, '%Y-%m-%d %H:%i'), NULL) fim_previsto,
		(SELECT COALESCE(SUM(d.PRODUZIDO), 0) FROM apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = a.COD_BARRAS) produzido,
		(SELECT COALESCE(SUM(d.PERDIDO), 0) FROM apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = a.COD_BARRAS) perdido,
		(SELECT COUNT(*) FROM apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = a.COD_BARRAS) apontamentos
	FROM apontamento a
	LEFT JOIN operacao_producao o ON o.COD_BARRAS = a.COD_BARRAS AND o.PRODUCAO = a.PRODUCAO
	LEFT JOIN recursos r ON r.CODIGO = o.COD_RECURSO
	LEFT JOIN celulas_trab ce ON ce.CODIGO = o.COD_CELULA_TER
	WHERE a.PRODUCAO = :id ORDER BY a.PRIORIDADE, a.ID_REGISTRO`;

async function lerOperacoes(id) {
	const lista = await consultar(SQL_OPERACOES(), { id });
	lista.forEach((o) => { o.produzido = numero(o.produzido); o.perdido = numero(o.perdido); });
	return lista;
}

const SQL_COMPONENTES = () => `
	SELECT ae.ITEM item, ae.PRODUTO produto, TRIM(pr.DESCRICAO) descricao, NULLIF(TRIM(pr.NUM_ORIGINAL), '') referencia,
		(SELECT TRIM(u.SIGLA) FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = ae.PRODUTO AND u.PADR_SAI = 'S' ORDER BY u.ITEM LIMIT 1) unidade,
		ae.QUANTIDADE previsto, ae.UTILIZADO utilizado, ae.PERDIDO perdido, ae.SUBST substituido, ae.PROD_SUBST produto_substituto,
		(SELECT TRIM(x.DESCRICAO) FROM ${PUB()}.cad_prod x WHERE x.CODIGO = ae.PROD_SUBST AND ae.PROD_SUBST > 0) substituto_descricao,
		ae.SETOR setor, (SELECT TRIM(s.NOME) FROM ${PRI()}.setores s WHERE s.CODIGO = ae.SETOR) setor_nome,
		NULLIF(NULLIF(TRIM(ae.LOTE_PRODUTO), '0'), '') lote, IF(pr.CONTR_LOTE_SERIE = 'S', 1, 0) lote_serie,
		(SELECT COALESCE(SUM(o.QTDE_SEPARADA), 0) FROM ${PRI()}.lotes_series_orca o WHERE o.LIG_ID_PRODUCAO = ae.PRODUCAO AND o.SEQUENCIA = ae.ITEM) separado
	FROM ajuste_empenho ae
	LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = ae.PRODUTO
	WHERE ae.PRODUCAO = :id ORDER BY ae.ITEM, ae.PRODUTO`;

async function lerComponentes(id) {
	const lista = await consultar(SQL_COMPONENTES(), { id });
	lista.forEach((c) => ['previsto', 'utilizado', 'perdido', 'substituido', 'separado', 'lote_serie'].forEach((k) => { c[k] = numero(c[k]); }));
	return lista;
}

const SQL_PEDIDOS = () => `
	SELECT pp.PEDIDO pedido, NULLIF(o.ID_INTERNA, 0) numero, pp.ITEM item, pp.QUANTIDADE quantidade, o.TIPO tipo, TRIM(o.SITUACAO) situacao,
		o.CLIENTE cliente, COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) cliente_nome, TRIM(c.NOME) cliente_razao,
		(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = o.VENDEDOR) vendedor,
		IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), IF(o.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d'), NULL)) data,
		IF(o.PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(o.PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) previsao_entrega
	FROM ped_prod pp
	LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO
	LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
	WHERE pp.PRODUCAO = :id AND pp.PEDIDO > 0 ORDER BY pp.PEDIDO, pp.ITEM`;

// OP sem linha em ped_prod (criada pelo SAX Web a partir da OS): o COD_PRODUCAO guarda o número da OS (cad_orca.CODIGO)
const SQL_PEDIDOS_POR_COD_PRODUCAO = () => `
	SELECT o.CODIGO pedido, NULLIF(o.ID_INTERNA, 0) numero, NULL item, pr.QUANTIDADE quantidade, o.TIPO tipo, TRIM(o.SITUACAO) situacao,
		o.CLIENTE cliente, COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) cliente_nome, TRIM(c.NOME) cliente_razao,
		(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = o.VENDEDOR) vendedor,
		IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), IF(o.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d'), NULL)) data,
		IF(o.PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(o.PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) previsao_entrega
	FROM producoes pr
	JOIN ${PRI()}.cad_orca o ON o.CODIGO = CAST(TRIM(pr.COD_PRODUCAO) AS UNSIGNED)
	LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
	WHERE pr.CODIGO = :id AND TRIM(pr.COD_PRODUCAO) REGEXP '^[0-9]+$' AND CAST(TRIM(pr.COD_PRODUCAO) AS UNSIGNED) > 0`;

async function lerPedidos(id) {
	let lista = await consultar(SQL_PEDIDOS(), { id });
	if (!lista.length) lista = await consultar(SQL_PEDIDOS_POR_COD_PRODUCAO(), { id });
	lista.forEach((p) => { p.quantidade = p.quantidade === null ? null : numero(p.quantidade); });
	return lista;
}

/*
 * Roteiro de origem da OP: operacao_producao.OPERACAO = operacoes.CODIGO (gravado pelo SAX Web; o desktop grava 0).
 * Devolve { codigo, numero, origem: 'produto' | 'grupo', grupo, existe } ou null (OP do desktop ou sem operações).
 */
async function roteiroDaOrdem(id) {
	const [o] = await consultar('SELECT MAX(OPERACAO) operacao FROM operacao_producao WHERE PRODUCAO = :id AND OPERACAO > 0', { id });
	const codigo = numero(o && o.operacao);
	if (!codigo) return null;
	const comGrupo = await require('../../services/ppcp/roteiro').temRoteiroGrupo();
	const [r] = await consultar(`SELECT r.ROTEIRO numero, r.COD_PRODUTO produto, ${comGrupo ? 'r.GRUPO_ID' : '0'} grupo,
		${comGrupo ? `(SELECT TRIM(g.NOME) FROM ${PUB()}.cad_pgru g WHERE g.CODIGO = r.GRUPO_ID)` : 'NULL'} grupo_nome
		FROM operacoes r WHERE r.CODIGO = :codigo`, { codigo });
	if (!r) return { codigo: helper.verificarCodificarPk(codigo), numero: null, origem: null, grupo: '', existe: false };
	const deGrupo = numero(r.produto) === 0 && numero(r.grupo) > 0;
	return { codigo: helper.verificarCodificarPk(codigo), numero: numero(r.numero), origem: deGrupo ? 'grupo' : 'produto', grupo: deGrupo ? texto(r.grupo_nome) : '', existe: true };
}

const bloqueio = (codigo) => ({ bloqueado: true, mensagem: mensagem(codigo) });
const horas = (segundos) => {
	const s = Math.max(0, Math.round(numero(segundos)));
	return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
};

/** GET /ordens_producao/:id/resumo — dados da prévia e da visualização. */
module.exports.resumo = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const op = await lerOrdem(id);
		if (!op) return naoEncontrada(res, req.params.id);

		const [componentes, pedidos, verOperacoes] = await Promise.all([
			lerComponentes(id), lerPedidos(id), helper.verificarPermissao(PERMISSAO_OPERACOES, req.userId),
		]);
		op.pedidos = pedidos;
		op.roteiro = await roteiroDaOrdem(id);
		op.consumo = {
			itens: componentes.length,
			previsto: componentes.reduce((s, c) => s + c.previsto, 0),
			utilizado: componentes.reduce((s, c) => s + c.utilizado, 0),
			perdido: componentes.reduce((s, c) => s + c.perdido, 0),
			componentes: componentes.slice(0, 8),
		};

		if (verOperacoes) {
			const operacoes = await lerOperacoes(id);
			const atual = operacoes.find((o) => o.situacao !== 'FINALIZADO');
			const ultima = operacoes[operacoes.length - 1];
			op.operacoes = {
				total: operacoes.length,
				concluidas: operacoes.filter((o) => o.situacao === 'FINALIZADO').length,
				atual: op.situacao === 'A' && atual ? { descricao: atual.descricao, recurso: atual.recurso, celula: atual.celula, situacao: atual.situacao, sequencia: atual.sequencia } : null,
				lista: operacoes.map((o) => ({ sequencia: o.sequencia, descricao: o.descricao, situacao: o.situacao })),
			};
			const [ap] = await consultar(`
				SELECT COUNT(*) quantidade, MAX(CONCAT(d.DATA_INICIO, ' ', COALESCE(d.HORA_INICIO, '00:00:00'))) ultimo,
					SUM(IF(d.ENCERRAMENTO_PARCIAL = 'S', 1, 0)) parciais
				FROM apontamento_detalhe d JOIN apontamento a ON a.COD_BARRAS = d.LIG_ID_OPERACAO WHERE a.PRODUCAO = :id`, { id });
			op.apontamentos = {
				quantidade: numero(ap.quantidade),
				ultimo: ap.ultimo ? String(ap.ultimo).slice(0, 16) : null,
				encerramentos_parciais: numero(ap.parciais),
				tempo_previsto: horas(operacoes.reduce((s, o) => s + numero(o.segundos_previstos), 0)),
				tempo_gasto: horas(operacoes.reduce((s, o) => s + numero(o.segundos_gastos), 0)),
				produzido: ultima ? ultima.produzido : 0,
				perdido: operacoes.reduce((s, o) => s + o.perdido, 0),
			};
		} else {
			op.operacoes = bloqueio(PERMISSAO_OPERACOES);
			op.apontamentos = bloqueio(PERMISSAO_OPERACOES);
		}
		const [et] = await consultar('SELECT COALESCE(SUM(QUANTIDADE_ETIQUETAS_IMPRESSAS), 0) impressas FROM etiquetas_producoes WHERE PRODUCOES_ID = :id', { id });
		op.etiquetas_impressas = numero(et.impressas);
		res.json(op);
	} catch (erro) {
		console.error('Erro ao montar o resumo da ordem de produção:', erro);
		res.status(500).json({ message: 'Erro ao carregar a ordem de produção.' });
	}
};

/** GET /ordens_producao/:id/operacoes */
module.exports.operacoes = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_OPERACOES, req.userId))) return res.status(403).json({ message: mensagem(PERMISSAO_OPERACOES) });
		const id = await idVisivel(req, res);
		if (id === null) return;
		const [data, roteiro] = await Promise.all([lerOperacoes(id), roteiroDaOrdem(id)]);
		res.json({ data, total: data.length, roteiro });
	} catch (erro) {
		console.error('Erro ao listar as operações da ordem de produção:', erro);
		res.status(500).json({ message: 'Erro ao carregar as operações.' });
	}
};

/** GET /ordens_producao/:id/componentes */
module.exports.componentes = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const data = await lerComponentes(id);
		res.json({ data, total: data.length });
	} catch (erro) {
		console.error('Erro ao listar os componentes da ordem de produção:', erro);
		res.status(500).json({ message: 'Erro ao carregar os componentes.' });
	}
};

/** GET /ordens_producao/:id/pedidos */
module.exports.pedidos = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const data = await lerPedidos(id);
		res.json({ data, total: data.length });
	} catch (erro) {
		console.error('Erro ao listar os pedidos da ordem de produção:', erro);
		res.status(500).json({ message: 'Erro ao carregar os pedidos de origem.' });
	}
};

/**
 * GET /ordens_producao/:id/ordem_servico
 * OS (cad_orca) de origem da OP, ligada por ped_prod: cabeçalho (número = CODIGO, data, cliente) e todos os itens do
 * orçamento (pro_orca) com a produção associada a cada item (ped_prod.ITEM = pro_orca.SEQUENCIA; na falta do vínculo
 * por item, usa a produção do mesmo produto entre as OPs do orçamento).
 */
module.exports.ordemServico = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;

		const pedidos = await consultar(`
			SELECT DISTINCT o.CODIGO numero, TRIM(o.SITUACAO) situacao, o.TIPO tipo, o.CLIENTE cliente_codigo,
				TRIM(c.NOME) cliente_nome, NULLIF(TRIM(c.APELIDO), '') cliente_apelido,
				IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), IF(o.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d'), NULL)) data,
				IF(o.PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(o.PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) previsao_entrega
			FROM ped_prod pp
			JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
			WHERE pp.PRODUCAO = :id AND pp.PEDIDO > 0
			UNION
			-- OP sem linha em ped_prod: o COD_PRODUCAO guarda o número do pedido (cad_orca.CODIGO)
			SELECT o.CODIGO numero, TRIM(o.SITUACAO) situacao, o.TIPO tipo, o.CLIENTE cliente_codigo,
				TRIM(c.NOME) cliente_nome, NULLIF(TRIM(c.APELIDO), '') cliente_apelido,
				IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), IF(o.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d'), NULL)) data,
				IF(o.PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(o.PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) previsao_entrega
			FROM producoes pr
			JOIN ${PRI()}.cad_orca o ON o.CODIGO = CAST(TRIM(pr.COD_PRODUCAO) AS UNSIGNED)
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
			WHERE pr.CODIGO = :id AND TRIM(pr.COD_PRODUCAO) REGEXP '^[0-9]+$' AND CAST(TRIM(pr.COD_PRODUCAO) AS UNSIGNED) > 0
			ORDER BY numero`, { id });

		console.log(`[LOG-TEMP ordem_servico] id=${id} prefixo=${bancoEmpresa.prefixo()} pedidos_achados=${pedidos.length} numeros=${pedidos.map((p) => p.numero).join(',')}`); // LOG-TEMP
		const data = [];
		for (const p of pedidos) {
			const [itens, producoes] = await Promise.all([
				consultar(`
					SELECT i.SEQUENCIA item, i.PRODUTO produto, TRIM(d.DESCRICAO) descricao, TRIM(i.UNIDADE) unidade, i.QUANTIDADE quantidade
					FROM ${PRI()}.pro_orca i LEFT JOIN ${PUB()}.cad_prod d ON d.CODIGO = i.PRODUTO
					WHERE i.ORCAMENTO = :pedido ORDER BY i.SEQUENCIA`, { pedido: p.numero }),
				consultar(`
					SELECT pp.ITEM item, pr.CODIGO id, TRIM(pr.COD_PRODUCAO) cod_producao, pr.PRODUTO produto, pp.QUANTIDADE quantidade
					FROM ped_prod pp JOIN producoes pr ON pr.CODIGO = pp.PRODUCAO
					WHERE pp.PEDIDO = :pedido
					UNION
					SELECT NULL item, pr.CODIGO id, TRIM(pr.COD_PRODUCAO) cod_producao, pr.PRODUTO produto, pr.QUANTIDADE quantidade
					FROM producoes pr
					WHERE TRIM(pr.COD_PRODUCAO) = CAST(:pedido AS CHAR)
						AND pr.CODIGO NOT IN (SELECT x.PRODUCAO FROM ped_prod x WHERE x.PEDIDO = :pedido)
					ORDER BY id`, { pedido: p.numero }),
			]);
			const itensOs = itens.map((i) => {
				let vinc = producoes.filter((x) => Number(x.item) === Number(i.item));
				if (!vinc.length) vinc = producoes.filter((x) => Number(x.produto) === Number(i.produto) && !itens.some((o) => Number(o.item) === Number(x.item)));
				return {
					item: i.item, produto: i.produto, descricao: texto(i.descricao), unidade: texto(i.unidade), quantidade: numero(i.quantidade),
					producoes: vinc.map((x) => ({ id: x.id, cod_producao: texto(x.cod_producao), atual: Number(x.id) === Number(id) })),
				};
			});
			data.push({
				numero: p.numero, data: p.data, previsao_entrega: p.previsao_entrega, situacao: texto(p.situacao), tipo: p.tipo,
				cliente_codigo: p.cliente_codigo, cliente_nome: texto(p.cliente_nome) || texto(p.cliente_apelido), itens: itensOs,
			});
		}
		res.json({ data, total: data.length });
	} catch (erro) {
		console.error('Erro ao consultar a OS da ordem de produção:', erro);
		res.status(500).json({ message: 'Erro ao carregar a Ordem de Serviço da produção.' });
	}
};

/** GET /ordens_producao/:id/apontamentos?limit=&offset= */
module.exports.apontamentos = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_OPERACOES, req.userId))) return res.status(403).json({ message: mensagem(PERMISSAO_OPERACOES) });
		const id = await idVisivel(req, res);
		if (id === null) return;
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const base = `FROM apontamento_detalhe d JOIN apontamento a ON a.COD_BARRAS = d.LIG_ID_OPERACAO
			LEFT JOIN operacao_producao o ON o.COD_BARRAS = a.COD_BARRAS AND o.PRODUCAO = a.PRODUCAO
			WHERE a.PRODUCAO = :id`;
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${base}`, { id });
		const data = await consultar(`
			SELECT d.ID_APONTAMENTO id, a.PRIORIDADE sequencia, COALESCE(NULLIF(CONVERT(TRIM(o.DESCRICAO) USING utf8mb4), ''), CONCAT('Operação ', a.PRIORIDADE)) operacao,
				IF(d.DATA_INICIO > '1900-01-01', CONCAT(DATE_FORMAT(d.DATA_INICIO, '%Y-%m-%d'), ' ', TIME_FORMAT(COALESCE(d.HORA_INICIO, '00:00:00'), '%H:%i')), NULL) inicio,
				IF(d.DATA_FIM > '1900-01-01', CONCAT(DATE_FORMAT(d.DATA_FIM, '%Y-%m-%d'), ' ', TIME_FORMAT(COALESCE(d.HORA_FIM, '00:00:00'), '%H:%i')), NULL) fim,
				d.PRODUZIDO produzido, d.PERDIDO perdido, IF(d.ENCERRAMENTO_PARCIAL = 'S', 'S', 'N') encerramento_parcial, TRIM(d.COD_BARRAS_APONTAMENTO) cod_barras
			${base} ORDER BY d.DATA_INICIO DESC, d.HORA_INICIO DESC, d.ID_APONTAMENTO DESC LIMIT :limit OFFSET :offset`, { id, limit, offset });
		data.forEach((d) => { d.produzido = numero(d.produzido); d.perdido = numero(d.perdido); });
		res.json({ data, total: numero(total) });
	} catch (erro) {
		console.error('Erro ao listar os apontamentos da ordem de produção:', erro);
		res.status(500).json({ message: 'Erro ao carregar os apontamentos.' });
	}
};

/**
 * GET /ordens_producao/:id/albuns
 * Álbuns da OP na pasta de produção do servidor (<PRODUCAO_DIR>/<cliente>/<OS>/<OP>/<álbum>): nome de cada álbum e dos
 * arquivos JPG/JPEG/PNG dentro dele (a pasta PDF não é álbum). O caminho em disco não sai da API.
 */
module.exports.albuns = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const listagem = await require('../../services/ppcp/albuns_producao').listar(id, await lerPedidos(id));
		res.json({ success: true, ...listagem });
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ success: false, message: erro.message });
		console.error('Erro ao listar os álbuns da ordem de produção:', erro);
		res.status(500).json({ success: false, message: 'Não foi possível consultar os álbuns da ordem de produção.' });
	}
};

module.exports.interno = { lerOperacoes, lerComponentes, lerPedidos, idVisivel, naoEncontrada, consultar };
