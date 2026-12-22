const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const catalogo = require('../../controllers/ppcp/retrabalho_filtros');

/*
 * PPCP > Retrabalhos (docs/retrabalhos/decisoes.md; scripts_banco/script_retrabalhos.sql): leitura, listagem, análise,
 * vínculo com o pedido/OP, validação e custos. A gravação fica no controller (controllers/ppcp/retrabalho.js), com a
 * auditoria. Cliente, dealer, cidade e UF não são gravados: vêm do pedido (cad_orca → cad_clie → redes_grupos).
 * O retrabalho segue a empresa (FILIAL) do pedido ou da OP: só as empresas liberadas ao usuário (filiais.condicao).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const PROD = () => `${P()}_producao`;
const consultar = (sql, replacements = {}, transaction) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction) => db.query(sql, { replacements, transaction });

const SITUACOES = { A: 'Aberto', P: 'Em produção', E: 'Enviado', R: 'Resolvido' };
const ORIGENS = { W: 'MaestriaTech', A: 'Aplicativo', I: 'Importação da planilha' };
const MAX_DESCRICAO = 5000;
const MAX_ID_ORIGEM = 30;
const MAX_ANEXO = 5 * 1024 * 1024;
const LIMITE_ANEXOS = 20;
const TIPOS_ANEXO = {
	jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
	pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime',
	doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain',
};

const ROTULOS = {
	pedido: 'Pedido', op: 'OP original', produto: 'Produto', item: 'Item do pedido', empresa: 'Empresa',
	data_abertura: 'Data de abertura', data_ocorrencia: 'Data da ocorrência', classificacao: 'Classificação', descricao: 'Descrição',
	situacao: 'Situação', data_resolucao: 'Data da resolução', op_retrabalho: 'OP de retrabalho', origem: 'Origem', id_origem: 'ID da planilha', anexos: 'Fotos e arquivos',
};

const pad2 = (n) => String(n).padStart(2, '0');
function hoje() {
	const d = new Date();
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function agora() {
	const d = new Date();
	return `${hoje()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
const texto = (v) => (v === undefined || v === null ? '' : String(v).replace(/\r\n/g, '\n').trim());
const inteiro = (v) => { const n = parseInt(String(v === undefined || v === null ? '' : v).trim(), 10); return Number.isInteger(n) && n > 0 ? n : 0; };
const dinheiro = (v) => Math.round((Number(v) || 0) * 100) / 100;
const escaparLike = (t) => `%${String(t).replace(/[\\%_]/g, (c) => '\\' + c)}%`;

/** Data AAAA-MM-DD válida (ou null). */
function dataValida(v) {
	const t = String(v || '').trim().slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
	const d = new Date(`${t}T12:00:00`);
	return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t ? null : t;
}

/** Número com vírgula ou ponto ("1.234,56", "1234.56", 12). null se inválido. */
function numeroBr(v) {
	if (v === undefined || v === null || v === '') return 0;
	if (typeof v === 'number') return Number.isFinite(v) ? v : null;
	const t = String(v).trim().replace(/^R\$\s*/i, '');
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : null;
}

/* ---------------------------------------------------------------- consulta base */

const SELECT = () => `
	r.CODIGO codigo, r.FILIAL filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.NOME_REDUZ)) empresa,
	r.PEDIDO pedido, ${catalogo.SQL.pedidoNumero()} pedido_numero, NULLIF(TRIM(o.ID_INTERNA), '') id_interna, TRIM(o.SITUACAO) pedido_situacao,
	IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
	r.OP op, r.PRODUTO produto, TRIM(pr.DESCRICAO) produto_descricao, r.ITEM item, NULLIF(TRIM(sg.DESCRICAO), '') subgrupo,
	o.CLIENTE cliente_id, TRIM(c.NOME) cliente_nome, NULLIF(TRIM(c.APELIDO), '') cliente_apelido,
	NULLIF(TRIM(c.CIDADE), '') cidade, NULLIF(TRIM(c.ESTADO), '') uf, NULLIF(c.REDE_GRUPO, 0) dealer_id, NULLIF(TRIM(rg.NOME), '') dealer,
	DATE_FORMAT(r.DATA_ABERTURA, '%Y-%m-%d') data_abertura, DATE_FORMAT(r.DATA_OCORRENCIA, '%Y-%m-%d') data_ocorrencia,
	r.CLASSIFICACAO classificacao, k.NOME classificacao_nome, r.DESCRICAO descricao, r.SITUACAO situacao,
	DATE_FORMAT(r.DATA_RESOLUCAO, '%Y-%m-%d') data_resolucao, r.OP_RETRABALHO op_retrabalho, opr.SITUACAO op_retrabalho_situacao,
	${catalogo.SQL.despesas()} despesas, ${catalogo.SQL.despesasPendentes()} despesas_pendentes, r.ORIGEM origem, r.ID_ORIGEM id_origem,
	${catalogo.SQL.anexos()} qtd_anexos, ${catalogo.SQL.termo()} termo_situacao,
	r.CRIADO_POR criado_por, COALESCE(NULLIF(TRIM(vc.APELIDO), ''), TRIM(vc.NOME)) criado_por_nome, DATE_FORMAT(r.CRIADO_EM, '%Y-%m-%d %H:%i:%s') criado_em,
	r.ALTERADO_POR alterado_por, COALESCE(NULLIF(TRIM(va.APELIDO), ''), TRIM(va.NOME)) alterado_por_nome, DATE_FORMAT(r.ALTERADO_EM, '%Y-%m-%d %H:%i:%s') alterado_em`;

const FROM = () => `
	FROM ${PRI()}.retrabalho r
	LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = r.PEDIDO AND r.PEDIDO > 0
	LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE AND o.CLIENTE > 0
	LEFT JOIN ${PUB()}.redes_grupos rg ON rg.CODIGO = c.REDE_GRUPO AND c.REDE_GRUPO > 0
	LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = r.PRODUTO AND r.PRODUTO > 0
	LEFT JOIN ${PUB()}.subgrupos sg ON sg.COD_GRUPO = pr.GRUPO AND sg.CODIGO = pr.SUBGRUPO
	LEFT JOIN ${PRI()}.retrabalho_classificacao k ON k.CODIGO = r.CLASSIFICACAO
	LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = r.FILIAL
	LEFT JOIN ${PROD()}.producoes opr ON opr.CODIGO = r.OP_RETRABALHO AND r.OP_RETRABALHO > 0
	LEFT JOIN ${PUB()}.cad_vend vc ON vc.CODIGO = r.CRIADO_POR AND r.CRIADO_POR > 0
	LEFT JOIN ${PUB()}.cad_vend va ON va.CODIGO = r.ALTERADO_POR AND r.ALTERADO_POR > 0`;

/** Linha do banco -> objeto da API. */
function formatar(l) {
	const nums = ['codigo', 'filial', 'pedido', 'op', 'produto', 'item', 'op_retrabalho', 'qtd_anexos', 'despesas_pendentes', 'criado_por', 'alterado_por'];
	const r = { ...l };
	nums.forEach((k) => { r[k] = Number(r[k]) || 0; });
	r.cliente_id = Number(r.cliente_id) || null;
	r.dealer_id = Number(r.dealer_id) || null;
	r.classificacao = Number(r.classificacao) || null;
	r.classificacao_nome = r.classificacao_nome || null;
	r.despesas = dinheiro(r.despesas);
	r.situacao_nome = SITUACOES[r.situacao] || r.situacao;
	r.origem_nome = ORIGENS[r.origem] || r.origem;
	r.termo_situacao = r.termo_situacao || 'N';
	r.termo_situacao_nome = (catalogo.TERMOS.find((t) => t.valor === r.termo_situacao) || {}).texto || '';
	r.pedido_numero = r.pedido ? r.pedido_numero : null;
	r.descricao = String(r.descricao || '');
	return r;
}

/* ---------------------------------------------------------------- filtros da listagem */

/**
 * Condições da listagem e da análise: texto/busca, situacao (uma ou várias separadas por vírgula), classificacao
 * (código ou "sem"), dealer (código ou "sem"), cliente (código ou parte do nome), projeto (códigos separados por vírgula
 * ou "sem"; regra em retrabalho_filtros.js SQL.projeto), pedido, op, filial, data_inicio/
 * data_fim (data da ocorrência; sem ela, a de abertura), origem, ids e o filtro avançado. Lança ErroFiltro (422).
 */
async function condicoes(req, q = {}) {
	const where = [`1 = 1${await filiais.condicao(req, 'r.FILIAL')}`];
	const repl = {};
	const busca = String(q.busca ?? q.texto ?? (q.search && q.search.value) ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
	if (busca) {
		const palavras = busca.split(' ').slice(0, 8);
		palavras.forEach((t, i) => {
			repl[`b${i}`] = escaparLike(t);
			where.push(`CONCAT_WS(' ', r.CODIGO, r.ID_ORIGEM, r.PEDIDO, o.ID_INTERNA, r.OP, r.OP_RETRABALHO, c.NOME, c.APELIDO, rg.NOME, c.CIDADE, pr.DESCRICAO, k.NOME, r.DESCRICAO) LIKE :b${i}`);
		});
	}
	const situacoes = String(q.situacao || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => SITUACOES[s]);
	if (situacoes.length) { repl.situacoes = situacoes; where.push('r.SITUACAO IN (:situacoes)'); }
	if (q.classificacao === 'sem') where.push('r.CLASSIFICACAO IS NULL');
	else if (inteiro(q.classificacao)) { repl.classificacao = inteiro(q.classificacao); where.push('r.CLASSIFICACAO = :classificacao'); }
	if (q.dealer === 'sem') where.push('IFNULL(c.REDE_GRUPO, 0) = 0');
	else if (inteiro(q.dealer)) { repl.dealer = inteiro(q.dealer); where.push('c.REDE_GRUPO = :dealer'); }
	const cliente = String(q.cliente || '').trim().slice(0, 100);
	if (/^\d+$/.test(cliente)) { repl.cliente = Number(cliente); where.push('o.CLIENTE = :cliente'); } else if (cliente) { repl.clienteTexto = escaparLike(cliente); where.push("CONCAT_WS(' ', c.NOME, c.APELIDO) LIKE :clienteTexto"); }
	if (q.projeto === 'sem') where.push(`${catalogo.SQL.projeto()} IS NULL`);
	else {
		const projetos = [...new Set(String(q.projeto || '').split(',').map(inteiro).filter(Boolean))].slice(0, 100);
		if (projetos.length) { repl.projetos = projetos; where.push(catalogo.SQL.doProjeto('projetos')); }
	}
	if (inteiro(q.pedido)) { repl.pedido = inteiro(q.pedido); where.push('r.PEDIDO = :pedido'); }
	if (inteiro(q.op)) { repl.op = inteiro(q.op); where.push('(r.OP = :op OR r.OP_RETRABALHO = :op)'); }
	if (q.filial !== undefined && q.filial !== '' && inteiro(q.filial)) { repl.filial = inteiro(q.filial); where.push('r.FILIAL = :filial'); }
	if (q.origem && ORIGENS[String(q.origem).toUpperCase()]) { repl.origem = String(q.origem).toUpperCase(); where.push('r.ORIGEM = :origem'); }
	const di = dataValida(q.data_inicio || q.data_inicial);
	const df = dataValida(q.data_fim || q.data_final);
	if (di) { repl.di = di; where.push(`${catalogo.SQL.dataPeriodo()} >= :di`); }
	if (df) { repl.df = df; where.push(`${catalogo.SQL.dataPeriodo()} <= :df`); }
	const ids = [...new Set(String(q.ids || '').split(',').map(inteiro).filter(Boolean))].slice(0, 1000);
	if (ids.length) { repl.ids = ids; where.push('r.CODIGO IN (:ids)'); }
	if (q.avancado) {
		const c = compilar(q.avancado, catalogo.campos(), { permitido: await catalogo.permitido(req) });
		if (c.sql) { where.push(c.sql); Object.assign(repl, c.repl); }
	}
	return { where: where.join(' AND '), repl };
}

const ORDENS = {
	codigo: 'r.CODIGO', data_ocorrencia: `${'r.DATA_OCORRENCIA IS NULL'}, r.DATA_OCORRENCIA`, data_abertura: 'r.DATA_ABERTURA', data_resolucao: 'r.DATA_RESOLUCAO',
	pedido: 'o.ID_INTERNA', cliente: "COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME)", dealer: 'rg.NOME', classificacao: 'k.NOME', situacao: "FIELD(r.SITUACAO, 'A', 'P', 'E', 'R')",
	produto: 'pr.DESCRICAO', op: 'r.OP', id_origem: 'r.ID_ORIGEM', op_retrabalho: 'r.OP_RETRABALHO',
	// Funções: o prefixo do banco só existe com a empresa da requisição
	despesas: () => catalogo.SQL.despesas(), despesas_pendentes: () => catalogo.SQL.despesasPendentes(),
};

/** Ordem pedida: `ordem` em JSON [{campo, ordem}] ou `ordem=campo` + `direcao`. Padrão: os mais recentes primeiro. */
function ordemSql(q, cat, escolhidas) {
	let pedida = null;
	try {
		const o = typeof q.ordem === 'string' && q.ordem.trim().startsWith('[') ? JSON.parse(q.ordem) : q.ordem;
		pedida = Array.isArray(o) ? o[0] : (typeof o === 'string' && o ? { campo: o, ordem: q.direcao } : null);
	} catch (e) { pedida = null; }
	if (!pedida || !pedida.campo) return 'r.CODIGO DESC';
	const dir = String(pedida.ordem || pedida.direcao || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
	// Termo de entrega: os que pedem atenção primeiro (com problema, falha, sem resposta, aguardando)
	if (pedida.campo === 'termo') return `FIELD(${catalogo.SQL.termo()}, 'D', 'F', 'X', 'A', 'G', 'C', 'N') ${dir}, r.CODIGO DESC`;
	// Subconsultas (despesas): expressão única, sem separar por vírgula
	if (typeof ORDENS[pedida.campo] === 'function') return `${ORDENS[pedida.campo]()} ${dir}, r.CODIGO DESC`;
	const base = ORDENS[pedida.campo];
	const expr = base || colunasGrid.ordemDa(cat, escolhidas, pedida.campo);
	if (!expr) return 'r.CODIGO DESC';
	return `${expr.split(', ').map((e) => (e.endsWith('IS NULL') ? e : `${e} ${dir}`)).join(', ')}, r.CODIGO DESC`;
}

/**
 * GET /retrabalho — { total, indicadores: { A, P, E, R }, colunas, data }. Página por `start`/`length` (DataTables) ou
 * `offset`/`limit` (padrão 50; -1 = todos, para exportar). `somente_total=1` devolve só { total, indicadores }.
 */
async function listar(req, q = {}) {
	const { where, repl } = await condicoes(req, q);
	const [ind] = await consultar(`SELECT COUNT(*) total, SUM(r.SITUACAO = 'A') A, SUM(r.SITUACAO = 'P') P, SUM(r.SITUACAO = 'E') E, SUM(r.SITUACAO = 'R') R
		${FROM()} WHERE ${where}`, repl);
	const indicadores = { A: Number(ind.A) || 0, P: Number(ind.P) || 0, E: Number(ind.E) || 0, R: Number(ind.R) || 0 };
	const total = Number(ind.total) || 0;
	if (String(q.somente_total) === '1') return { total, indicadores };
	const cat = catalogo.colunas();
	const permitido = await catalogo.permitido(req);
	const escolhidas = q.colunas ? colunasGrid.colunasValidas(cat, q.colunas, permitido) : colunasGrid.colunasPadrao(cat, permitido);
	const limite = parseInt(q.length ?? q.limit ?? 50, 10);
	const inicio = Math.max(parseInt(q.start ?? q.offset ?? 0, 10) || 0, 0);
	const pagina = limite === -1 ? '' : ` LIMIT ${limite > 0 ? Math.min(limite, 1000) : 50} OFFSET ${inicio}`;
	const linhas = await consultar(`SELECT ${SELECT()}${colunasGrid.selectExtra(cat, escolhidas)} ${FROM()} WHERE ${where} ORDER BY ${ordemSql(q, cat, escolhidas)}${pagina}`, repl);
	return { total, recordsTotal: total, recordsFiltered: total, indicadores, colunas: escolhidas, data: linhas.map(formatar) };
}

/** Retrabalhos pelos códigos (só das empresas liberadas, com `req`). */
async function carregarVarios(codigos, { req = null, transaction, travar = false } = {}) {
	const lista = [...new Set((codigos || []).map(inteiro).filter(Boolean))];
	if (!lista.length) return [];
	const visivel = req ? await filiais.condicao(req, 'r.FILIAL') : '';
	const linhas = await consultar(`SELECT ${SELECT()} ${FROM()} WHERE r.CODIGO IN (:lista)${visivel}${travar ? ' FOR UPDATE' : ''}`, { lista }, transaction);
	return linhas.map(formatar);
}

async function carregar(codigo, opcoes = {}) {
	const [r] = await carregarVarios([codigo], opcoes);
	return r || null;
}

/** Anexos (sem o conteúdo) de um retrabalho. */
async function anexos(codigo, transaction) {
	const linhas = await consultar(`SELECT a.ID id, a.NOME_ORIGINAL nome, a.TIPO tipo, a.TAMANHO tamanho, a.ORIGEM origem,
		DATE_FORMAT(a.CRIADO_EM, '%Y-%m-%d %H:%i:%s') criado_em, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) criado_por_nome
		FROM ${PRI()}.retrabalho_anexo a LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = a.CRIADO_POR AND a.CRIADO_POR > 0
		WHERE a.RETRABALHO = :codigo AND a.DESPESA IS NULL ORDER BY a.ID`, { codigo }, transaction);
	return linhas.map((a) => ({ ...a, id: Number(a.id), tamanho: Number(a.tamanho) || 0, imagem: /^image\//.test(a.tipo) }));
}

/* ---------------------------------------------------------------- custos */

/**
 * Custos de um retrabalho: material = empenho da OP de retrabalho (custo × utilizado, ou × previsto se ainda não
 * utilizado), horas = apontamentos da OP (TEMPO_GASTO), mão de obra = horas × custo da hora da empresa do retrabalho
 * (parâmetro "Custo da hora de retrabalho"), mais as despesas lançadas (pendentes e aprovadas; recusadas ficam fora).
 */
async function custos(r) {
	const op = Number(r.op_retrabalho) || 0;
	const [par] = await consultar(`SELECT retrabalho_custo_hora v FROM ${PRI()}.empresa_parametros WHERE empresa_id = :f LIMIT 1`, { f: r.filial }).catch(() => []);
	const custoHora = dinheiro(par && par.v);
	let componentes = [];
	let apontamentos = [];
	let ordem = null;
	if (op) {
		[[ordem], componentes, apontamentos] = await Promise.all([
			consultar(`SELECT p.CODIGO codigo, TRIM(p.COD_PRODUCAO) cod_producao, p.SITUACAO situacao, p.PRODUTO produto, TRIM(pr.DESCRICAO) descricao,
				p.QUANTIDADE quantidade, p.FILIAL filial FROM ${PROD()}.producoes p LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO WHERE p.CODIGO = :op`, { op }),
			consultar(`SELECT ae.PRODUTO produto, TRIM(pr.DESCRICAO) descricao, ae.QUANTIDADE previsto, ae.UTILIZADO utilizado, ae.PERDIDO perdido, ae.CUSTO custo
				FROM ${PROD()}.ajuste_empenho ae LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = ae.PRODUTO WHERE ae.PRODUCAO = :op ORDER BY ae.ITEM, ae.PRODUTO`, { op }),
			consultar(`SELECT ap.ID_REGISTRO id, ap.OPERACAO etapa, COALESCE(NULLIF(TRIM(o.DESCRICAO), ''), CONCAT('Etapa ', ap.ITEM)) descricao, ap.SITUACAO situacao,
				TIME_TO_SEC(ap.TEMPO_GASTO) segundos FROM ${PROD()}.apontamento ap LEFT JOIN ${PROD()}.operacao_producao o ON o.Id = ap.OPERACAO_PRODUCAO_ID
				WHERE ap.PRODUCAO = :op ORDER BY ap.ITEM, ap.ID_REGISTRO`, { op }),
		]);
	}
	const comp = componentes.map((c) => {
		const utilizado = Number(c.utilizado) || 0;
		const previsto = Number(c.previsto) || 0;
		const quantidade = utilizado > 0 ? utilizado : previsto;
		return { produto: Number(c.produto), descricao: c.descricao || `Produto ${c.produto}`, previsto, utilizado, perdido: Number(c.perdido) || 0,
			custo: Number(c.custo) || 0, base: utilizado > 0 ? 'utilizado' : 'previsto', total: dinheiro((Number(c.custo) || 0) * quantidade) };
	});
	const segundos = apontamentos.reduce((s, a) => s + (Number(a.segundos) || 0), 0);
	const horas = Math.round((segundos / 3600) * 100) / 100;
	const material = dinheiro(comp.reduce((s, c) => s + c.total, 0));
	const maoObra = dinheiro((segundos / 3600) * custoHora);
	const [desp, vinculados] = await Promise.all([require('./retrabalho_despesa').totais(r.codigo), require('./retrabalho_vinculos').gastosVinculados(r.codigo)]);
	return {
		material, horas, custo_hora: custoHora, mao_obra: maoObra,
		despesas: desp.total, despesas_pendentes: desp.pendentes, despesas_aprovadas: desp.aprovadas, despesas_quantidade: desp.quantidade,
		despesas_pendentes_quantidade: desp.pendentes_quantidade,
		outros: desp.total, // compatibilidade com o aplicativo anterior (era "Outros custos")
		gastos_vinculados: vinculados, // contas a pagar vinculadas, fora as das despesas (services/ppcp/retrabalho_vinculos.js)
		total: dinheiro(material + maoObra + desp.total + vinculados),
		op_retrabalho: ordem ? { ...ordem, codigo: Number(ordem.codigo), produto: Number(ordem.produto), quantidade: Number(ordem.quantidade) || 0, situacao_nome: ordem.situacao === 'E' ? 'Encerrada' : 'Aberta' } : null,
		componentes: comp,
		apontamentos: apontamentos.map((a) => ({ id: Number(a.id), etapa: Number(a.etapa) || 0, descricao: a.descricao, situacao: a.situacao, horas: Math.round(((Number(a.segundos) || 0) / 3600) * 100) / 100 })),
		sem_custo_hora: custoHora <= 0,
	};
}

/* ---------------------------------------------------------------- análise */

/**
 * GET /retrabalho/analise — totais por classificação, situação, dealer, cliente, mês, produto, subgrupo e projeto, com os
 * custos. `projetos`: quantos projetos distintos têm retrabalho e quantos retrabalhos ficaram sem projeto; `por_projeto`
 * vem completo (sem "Outros"), com "Sem projeto" (código 0), para os rankings por quantidade e por custo.
 */
async function analise(req, q = {}) {
	const { where, repl } = await condicoes(req, q);
	const S = catalogo.SQL;
	const linhas = await consultar(`SELECT r.CODIGO codigo, r.SITUACAO situacao, r.CLASSIFICACAO classificacao, k.NOME classificacao_nome,
			NULLIF(c.REDE_GRUPO, 0) dealer_id, NULLIF(TRIM(rg.NOME), '') dealer, o.CLIENTE cliente_id, ${S.cliente()} cliente,
			r.PRODUTO produto, TRIM(pr.DESCRICAO) produto_descricao, NULLIF(TRIM(sg.DESCRICAO), '') subgrupo,
			DATE_FORMAT(${S.dataPeriodo()}, '%Y-%m') mes, ${S.projeto()} projeto_id,
			${S.material()} material, ${S.horas()} horas, ${S.custoHora()} custo_hora, ${S.despesas()} outros, ${S.gastosVinculados()} vinculados
		${FROM()} WHERE ${where}`, repl);
	const custosDe = (l) => {
		const material = Number(l.material) || 0;
		const maoObra = (Number(l.horas) || 0) * (Number(l.custo_hora) || 0);
		const outros = Number(l.outros) || 0;
		const vinculados = Number(l.vinculados) || 0;
		return { material, horas: Number(l.horas) || 0, mao_obra: maoObra, outros, vinculados, total: material + maoObra + outros + vinculados };
	};
	const agrupar = (chave, nome, { limite = 0, ordenarPor = 'quantidade' } = {}) => {
		const mapa = new Map();
		for (const l of linhas) {
			const k = chave(l);
			if (!mapa.has(k)) mapa.set(k, { codigo: k, nome: nome(l), quantidade: 0, custo_total: 0 });
			const g = mapa.get(k);
			g.quantidade += 1;
			g.custo_total += custosDe(l).total;
		}
		let lista = [...mapa.values()].map((g) => ({ ...g, custo_total: dinheiro(g.custo_total) }));
		lista.sort(ordenarPor === 'codigo' ? (a, b) => String(a.codigo).localeCompare(String(b.codigo)) : (a, b) => b.quantidade - a.quantidade || b.custo_total - a.custo_total);
		const resto = limite && lista.length > limite ? lista.slice(limite) : [];
		if (resto.length) lista = [...lista.slice(0, limite), { codigo: 'outros', nome: `Outros (${resto.length})`, quantidade: resto.reduce((s, g) => s + g.quantidade, 0), custo_total: dinheiro(resto.reduce((s, g) => s + g.custo_total, 0)) }];
		return lista;
	};
	const somas = linhas.reduce((s, l) => {
		const c = custosDe(l);
		Object.keys(s).forEach((k) => { s[k] += c[k]; });
		return s;
	}, { material: 0, horas: 0, mao_obra: 0, outros: 0, vinculados: 0, total: 0 });
	const idsProjeto = [...new Set(linhas.map((l) => Number(l.projeto_id) || 0).filter(Boolean))];
	const nomesProjeto = new Map(idsProjeto.length ? (await consultar(`SELECT ID_PROJETO id, TRIM(DESCRICAO) descricao, ATIVO ativo
		FROM ${PUB()}.projeto WHERE ID_PROJETO IN (:ids)`, { ids: idsProjeto })).map((p) => [Number(p.id), p]) : []);
	const porProjeto = agrupar((l) => Number(l.projeto_id) || 0, (l) => {
		const id = Number(l.projeto_id) || 0;
		if (!id) return 'Sem projeto';
		const p = nomesProjeto.get(id);
		return `${id} - ${(p && p.descricao) || 'Projeto não encontrado'}`;
	}).map((g) => ({ ...g, ativo: g.codigo ? ((nomesProjeto.get(g.codigo) || {}).ativo || 'S') : null }));
	const semProjeto = porProjeto.find((g) => !g.codigo);
	return {
		total: linhas.length,
		custos: { material: dinheiro(somas.material), horas: Math.round(somas.horas * 100) / 100, mao_obra: dinheiro(somas.mao_obra), outros: dinheiro(somas.outros), despesas: dinheiro(somas.outros), gastos_vinculados: dinheiro(somas.vinculados), total: dinheiro(somas.total) },
		por_classificacao: agrupar((l) => Number(l.classificacao) || 0, (l) => l.classificacao_nome || 'Sem classificação'),
		por_situacao: Object.keys(SITUACOES).map((s) => {
			const doGrupo = linhas.filter((l) => l.situacao === s);
			return { codigo: s, nome: SITUACOES[s], quantidade: doGrupo.length, custo_total: dinheiro(doGrupo.reduce((t, l) => t + custosDe(l).total, 0)) };
		}),
		por_dealer: agrupar((l) => Number(l.dealer_id) || 0, (l) => l.dealer || 'Sem dealer', { limite: 20 }),
		por_cliente: agrupar((l) => Number(l.cliente_id) || 0, (l) => l.cliente || 'Sem pedido', { limite: 20 }),
		por_mes: agrupar((l) => l.mes || '', (l) => l.mes || 'Sem data', { ordenarPor: 'codigo' }),
		por_produto: agrupar((l) => Number(l.produto) || 0, (l) => (Number(l.produto) ? `${l.produto} - ${l.produto_descricao || ''}` : 'Sem produto'), { limite: 20 }),
		por_subgrupo: agrupar((l) => l.subgrupo || '', (l) => l.subgrupo || 'Sem subgrupo', { limite: 20 }),
		projetos: { quantidade: idsProjeto.length, retrabalhos_com_projeto: linhas.length - (semProjeto ? semProjeto.quantidade : 0), sem_projeto: semProjeto ? semProjeto.quantidade : 0 },
		por_projeto: porProjeto,
	};
}

/* ---------------------------------------------------------------- vínculo com pedido e OP */

/**
 * Pedido pelo código ou pelo número interno (ID_INTERNA, ex.: "042.26.001-01" — a "OP" da planilha). Só pedidos e
 * ordens de serviço (TIPO 1 e 3). Devolve { pedido, outros } (outros = demais com o mesmo número interno) ou null.
 */
async function acharPedido(valor, transaction, { porCodigo = false } = {}) {
	const t = texto(valor).slice(0, 40);
	if (!t) return null;
	const numero = /^\d{1,9}$/.test(t) ? Number(t) : -1;
	const linhas = await consultar(`SELECT o.CODIGO codigo, o.FILIAL filial, NULLIF(TRIM(o.ID_INTERNA), '') id_interna, TRIM(o.SITUACAO) situacao, o.TIPO tipo,
			IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido, o.CLIENTE cliente_id
		FROM ${PRI()}.cad_orca o WHERE o.TIPO IN ('1', '3') AND ${porCodigo ? 'o.CODIGO = :numero' : '(o.CODIGO = :numero OR TRIM(o.ID_INTERNA) = :t)'}
		ORDER BY (TRIM(o.ID_INTERNA) = :t) DESC, o.DATA_PEDIDO DESC, o.CODIGO DESC`, { numero, t }, transaction);
	if (!linhas.length && !porCodigo && numero < 0) {
		// Número interno com complemento depois de um espaço (ex.: "066.25.017-01 NF1368" para "066.25.017-01")
		const aprox = await consultar(`SELECT o.CODIGO codigo, o.FILIAL filial, NULLIF(TRIM(o.ID_INTERNA), '') id_interna, TRIM(o.SITUACAO) situacao, o.TIPO tipo,
				IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido, o.CLIENTE cliente_id
			FROM ${PRI()}.cad_orca o WHERE o.TIPO IN ('1', '3') AND o.ID_INTERNA LIKE :prefixo ORDER BY o.DATA_PEDIDO DESC, o.CODIGO DESC`,
		{ prefixo: `${t.replace(/[\\%_]/g, (c) => '\\' + c)} %` }, transaction);
		if (aprox.length) {
			const [pedido, ...outros] = aprox;
			return { aproximado: true, pedido: { ...pedido, codigo: Number(pedido.codigo), filial: Number(pedido.filial) }, outros: outros.map((o) => ({ codigo: Number(o.codigo), id_interna: o.id_interna, data_pedido: o.data_pedido })) };
		}
	}
	if (!linhas.length) return null;
	// Número interno exato vale antes do código (um número puro pode ser os dois); com o mesmo número interno, o mais recente
	const [pedido, ...outros] = linhas;
	return { pedido: { ...pedido, codigo: Number(pedido.codigo), filial: Number(pedido.filial) }, outros: outros.map((o) => ({ codigo: Number(o.codigo), id_interna: o.id_interna, data_pedido: o.data_pedido })) };
}

/** Cabeçalho do pedido para a tela: cliente, dealer, cidade, UF, empresa. */
async function cabecalhoPedido(codigo, transaction) {
	const [p] = await consultar(`SELECT o.CODIGO codigo, ${catalogo.SQL.pedidoNumero()} numero, NULLIF(TRIM(o.ID_INTERNA), '') id_interna, o.FILIAL filial,
			COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.NOME_REDUZ)) empresa, TRIM(o.SITUACAO) situacao, o.TIPO tipo,
			IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
			o.CLIENTE cliente_id, TRIM(c.NOME) cliente_nome, NULLIF(TRIM(c.APELIDO), '') cliente_apelido, NULLIF(TRIM(c.CIDADE), '') cidade, NULLIF(TRIM(c.ESTADO), '') uf,
			NULLIF(c.REDE_GRUPO, 0) dealer_id, NULLIF(TRIM(rg.NOME), '') dealer
		FROM ${PRI()}.cad_orca o LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE AND o.CLIENTE > 0
		LEFT JOIN ${PUB()}.redes_grupos rg ON rg.CODIGO = c.REDE_GRUPO AND c.REDE_GRUPO > 0
		LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = o.FILIAL WHERE o.CODIGO = :codigo`, { codigo }, transaction);
	if (!p) return null;
	return { ...p, codigo: Number(p.codigo), filial: Number(p.filial), cliente_id: Number(p.cliente_id) || null, dealer_id: Number(p.dealer_id) || null };
}

/** Itens do pedido (sequência, produto, descrição, quantidade) com as OPs de cada produto. */
async function itensPedido(codigo, transaction) {
	const [itens, ops] = await Promise.all([
		consultar(`SELECT i.SEQUENCIA item, i.PRODUTO produto, TRIM(pr.DESCRICAO) descricao, NULLIF(TRIM(i.COMPLEMENTO), '') complemento, i.QUANTIDADE quantidade, NULLIF(TRIM(i.UNIDADE), '') unidade
			FROM ${PRI()}.pro_orca i LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = i.PRODUTO WHERE i.ORCAMENTO = :codigo ORDER BY i.SEQUENCIA`, { codigo }, transaction),
		consultar(`SELECT p.CODIGO codigo, TRIM(p.COD_PRODUCAO) cod_producao, p.PRODUTO produto, TRIM(pr.DESCRICAO) descricao, p.SITUACAO situacao, pp.ITEM item
			FROM ${PROD()}.ped_prod pp JOIN ${PROD()}.producoes p ON p.CODIGO = pp.PRODUCAO LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO
			WHERE pp.PEDIDO = :codigo ORDER BY p.CODIGO`, { codigo }, transaction),
	]);
	const opsFmt = ops.map((o) => ({ codigo: Number(o.codigo), cod_producao: o.cod_producao, produto: Number(o.produto), descricao: o.descricao, situacao: o.situacao, item: Number(o.item) || null }));
	return {
		itens: itens.map((i) => ({
			item: Number(i.item), produto: Number(i.produto), descricao: i.descricao || `Produto ${i.produto}`, complemento: i.complemento, quantidade: Number(i.quantidade) || 0, unidade: i.unidade,
			ops: opsFmt.filter((o) => (o.item ? o.item === Number(i.item) : o.produto === Number(i.produto))).map((o) => o.codigo),
		})),
		ops: opsFmt,
	};
}

/** OP (producoes) com os pedidos ligados (ped_prod). */
async function lerOp(codigo, transaction) {
	const [op] = await consultar(`SELECT p.CODIGO codigo, TRIM(p.COD_PRODUCAO) cod_producao, p.PRODUTO produto, TRIM(pr.DESCRICAO) descricao, p.SITUACAO situacao, p.FILIAL filial, p.QUANTIDADE quantidade
		FROM ${PROD()}.producoes p LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO WHERE p.CODIGO = :codigo`, { codigo }, transaction);
	if (!op) return null;
	const pedidos = await consultar(`SELECT DISTINCT pp.PEDIDO pedido, pp.ITEM item FROM ${PROD()}.ped_prod pp WHERE pp.PRODUCAO = :codigo AND pp.PEDIDO > 0 ORDER BY pp.PEDIDO`, { codigo }, transaction);
	return { ...op, codigo: Number(op.codigo), produto: Number(op.produto), filial: Number(op.filial), quantidade: Number(op.quantidade) || 0,
		situacao_nome: op.situacao === 'E' ? 'Encerrada' : 'Aberta', pedidos: pedidos.map((x) => ({ pedido: Number(x.pedido), item: Number(x.item) || null })) };
}

/**
 * GET /retrabalho/pedidos?busca= — busca de pedidos para abrir o retrabalho (aplicativo e tela), pela permissão do
 * retrabalho (1048.02/.03) e não pela de pedidos de venda: número interno, código ou cliente; empresas liberadas;
 * sem texto, os mais recentes. Até 30.
 */
async function buscarPedidos(req, q = {}) {
	const t = texto(q.busca || q.texto).slice(0, 60);
	const numero = /^\d{1,9}$/.test(t) ? Number(t) : -1;
	const like = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
	const linhas = await consultar(`SELECT o.CODIGO codigo, NULLIF(TRIM(o.ID_INTERNA), '') id_interna, o.FILIAL filial,
			IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
			TRIM(c.NOME) cliente_nome, NULLIF(TRIM(c.APELIDO), '') cliente_apelido, NULLIF(TRIM(c.CIDADE), '') cliente_cidade,
			NULLIF(TRIM(c.ESTADO), '') cliente_uf, NULLIF(TRIM(rg.NOME), '') dealer
		FROM ${PRI()}.cad_orca o LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE AND o.CLIENTE > 0
		LEFT JOIN ${PUB()}.redes_grupos rg ON rg.CODIGO = c.REDE_GRUPO AND c.REDE_GRUPO > 0
		WHERE o.TIPO IN ('1', '3')${await filiais.condicao(req, 'o.FILIAL')}
		${t ? 'AND (o.CODIGO = :numero OR o.ID_INTERNA LIKE :like OR c.NOME LIKE :like OR c.APELIDO LIKE :like)' : ''}
		ORDER BY ${t ? '(TRIM(o.ID_INTERNA) = :t) DESC, ' : ''}o.DATA_PEDIDO DESC, o.CODIGO DESC LIMIT 30`, { numero, like, t });
	return linhas.map((l) => ({ ...l, codigo: Number(l.codigo), filial: Number(l.filial) }));
}

/**
 * GET /retrabalho/vinculo?pedido=<código ou número interno> | ?op=<código da OP>. Devolve o pedido (cliente, dealer,
 * cidade, UF), a OP, os itens do pedido com as OPs e os retrabalhos anteriores do mesmo pedido. 404 se não achar ou se
 * for de empresa não liberada.
 */
async function vinculo(req, q = {}) {
	let op = null;
	let pedidoCodigo = 0;
	let outros = [];
	let aproximado = false;
	if (inteiro(q.op) && !texto(q.pedido)) {
		op = await lerOp(inteiro(q.op));
		if (!op || !(await filiais.liberada(req, op.filial))) return { status: 404, message: `Ordem de produção ${inteiro(q.op)} não encontrada.` };
		pedidoCodigo = op.pedidos.length ? op.pedidos[0].pedido : 0;
	} else if (texto(q.pedido)) {
		const achado = await acharPedido(q.pedido);
		if (!achado || !(await filiais.liberada(req, achado.pedido.filial))) return { status: 404, message: `Pedido ${texto(q.pedido)} não encontrado.` };
		pedidoCodigo = achado.pedido.codigo;
		outros = achado.outros;
		aproximado = !!achado.aproximado;
		if (inteiro(q.op)) op = await lerOp(inteiro(q.op));
	} else {
		return { status: 422, message: 'Informe o pedido ou a OP.', erros: ['Informe o pedido ou a OP.'] };
	}
	const pedido = pedidoCodigo ? await cabecalhoPedido(pedidoCodigo) : null;
	const { itens, ops } = pedidoCodigo ? await itensPedido(pedidoCodigo) : { itens: [], ops: [] };
	const anteriores = pedidoCodigo ? await consultar(`SELECT r.CODIGO codigo, DATE_FORMAT(r.DATA_ABERTURA, '%Y-%m-%d') data_abertura, DATE_FORMAT(r.DATA_OCORRENCIA, '%Y-%m-%d') data_ocorrencia,
			r.SITUACAO situacao, k.NOME classificacao_nome, LEFT(r.DESCRICAO, 200) descricao
		FROM ${PRI()}.retrabalho r LEFT JOIN ${PRI()}.retrabalho_classificacao k ON k.CODIGO = r.CLASSIFICACAO
		WHERE r.PEDIDO = :p${await filiais.condicao(req, 'r.FILIAL')} ORDER BY r.CODIGO DESC LIMIT 20`, { p: pedidoCodigo }) : [];
	return {
		pedido,
		pedido_pelo_inicio_do_numero: aproximado,
		outros_pedidos_mesmo_numero: outros,
		op,
		itens,
		ops,
		retrabalhos_anteriores: anteriores.map((a) => ({ ...a, codigo: Number(a.codigo), situacao_nome: SITUACOES[a.situacao] || a.situacao })),
	};
}

/* ---------------------------------------------------------------- validação da gravação */

/**
 * Valida e completa o corpo (inclusão ou alteração). `atual` = registro gravado (alteração: os campos não enviados
 * ficam como estão). Devolve { erros: [texto], dados } com os valores a gravar.
 *   pedido (código ou número interno) e/ou op — um dos dois é obrigatório; com a OP sem pedido, o pedido vem da OP
 *   produto e item (do pedido ou da OP), data_ocorrencia (não futura), data_abertura (padrão hoje), classificacao,
 *   descricao (obrigatória), situacao (A/P/E/R), op_retrabalho, id_origem (único), origem (W/A/I).
 *   "Outros custos" viraram despesas do retrabalho (services/ppcp/retrabalho_despesa.js): outros_custos é ignorado.
 */
async function validar(req, corpo = {}, { atual = null, transaction, codigo = 0 } = {}) {
	const erros = [];
	const tem = (k) => Object.prototype.hasOwnProperty.call(corpo, k) && corpo[k] !== undefined;
	const v = (k, padrao) => (tem(k) ? corpo[k] : (atual ? atual[k] : padrao));

	// Pedido e OP. `pedido` numérico = código do pedido; texto = número interno (ID_INTERNA, ex.: "042.26.001-01")
	const pedidoEntrada = tem('pedido') ? texto(corpo.pedido) : (atual && atual.pedido ? String(atual.pedido) : '');
	const opEntrada = inteiro(v('op', 0));
	let pedido = null;
	let op = null;
	if (pedidoEntrada && pedidoEntrada !== '0') {
		const achado = await acharPedido(pedidoEntrada, transaction, { porCodigo: /^\d+$/.test(pedidoEntrada) });
		if (!achado) erros.push(`Pedido ${pedidoEntrada} não encontrado.`);
		else pedido = achado.pedido;
	}
	if (opEntrada) {
		op = await lerOp(opEntrada, transaction);
		if (!op) erros.push(`Ordem de produção ${opEntrada} não encontrada.`);
	}
	if ((!pedidoEntrada || pedidoEntrada === '0') && !opEntrada) erros.push('Informe o pedido ou a OP do retrabalho.');
	if (op && !pedido && op.pedidos.length) pedido = { codigo: op.pedidos[0].pedido, filial: op.filial };
	if (op && pedido && op.pedidos.length && !op.pedidos.some((x) => x.pedido === pedido.codigo)) {
		erros.push(`A OP ${op.codigo} não é do pedido ${pedidoEntrada}: ela é ${op.pedidos.length > 1 ? 'dos pedidos' : 'do pedido'} ${op.pedidos.map((x) => x.pedido).join(', ')}.`);
	}
	const filial = pedido ? Number(pedido.filial) : (op ? op.filial : (atual ? atual.filial : 0));
	if (filial && !(await filiais.liberada(req, filial))) erros.push(`A empresa ${filial} do pedido não está liberada para você (Cadastros > Colaboradores > Liberação de filial).`);

	// Item (sequência do item do pedido) e produto: o item manda no produto; sem item, o produto informado ou o da OP.
	// Trocou o pedido sem mandar o item: o item antigo não vale mais.
	const trocouPedido = atual && pedido && Number(atual.pedido) !== pedido.codigo;
	let item = trocouPedido && !tem('item') ? 0 : inteiro(v('item', 0));
	let produto = trocouPedido && !tem('produto') && !tem('item') ? 0 : inteiro(v('produto', 0));
	if (!pedido) item = 0;
	if (pedido && item) {
		const [i] = await consultar(`SELECT PRODUTO produto FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :p AND SEQUENCIA = :s`, { p: pedido.codigo, s: item }, transaction);
		if (!i) erros.push(`O pedido ${pedidoEntrada || pedido.codigo} não tem o item ${item}.`);
		else produto = Number(i.produto);
	}
	if (!produto && op) produto = op.produto;
	if (produto && !item) {
		const [p] = await consultar(`SELECT CODIGO c FROM ${PUB()}.cad_prod WHERE CODIGO = :p`, { p: produto }, transaction);
		if (!p) erros.push(`Produto ${produto} não encontrado.`);
	}

	// Datas
	const dataAbertura = tem('data_abertura') ? dataValida(corpo.data_abertura) : (atual ? atual.data_abertura : hoje());
	if (tem('data_abertura') && corpo.data_abertura && !dataAbertura) erros.push('Data de abertura inválida.');
	const ocorrenciaBruta = v('data_ocorrencia', null);
	const dataOcorrencia = ocorrenciaBruta ? dataValida(ocorrenciaBruta) : null;
	if (ocorrenciaBruta && !dataOcorrencia) erros.push('Data da ocorrência inválida.');
	else if (dataOcorrencia && dataOcorrencia > hoje() && dataOcorrencia !== (atual && atual.data_ocorrencia)) erros.push('A data da ocorrência não pode ser futura.');
	if (dataAbertura && dataAbertura > hoje() && dataAbertura !== (atual && atual.data_abertura)) erros.push('A data de abertura não pode ser futura.');

	// Classificação
	let classificacao = v('classificacao', null);
	classificacao = classificacao === '' || classificacao === null || classificacao === undefined || Number(classificacao) === 0 ? null : inteiro(classificacao);
	if (tem('classificacao') && corpo.classificacao && !classificacao) erros.push('Classificação inválida.');
	if (classificacao) {
		const [k] = await consultar(`SELECT NOME nome, ATIVO ativo FROM ${PRI()}.retrabalho_classificacao WHERE CODIGO = :c`, { c: classificacao }, transaction);
		if (!k) erros.push(`Classificação ${classificacao} não encontrada.`);
		else if (k.ativo === 'N' && !(atual && atual.classificacao === classificacao)) erros.push(`A classificação ${k.nome} está inativa.`);
	}

	// Descrição, situação, custos e origem
	const descricao = texto(v('descricao', ''));
	if (!descricao) erros.push('Descreva o retrabalho.');
	else if (descricao.length > MAX_DESCRICAO) erros.push(`A descrição aceita até ${MAX_DESCRICAO} caracteres.`);
	const situacao = String(v('situacao', 'A') || 'A').trim().toUpperCase();
	if (!SITUACOES[situacao]) erros.push('Situação inválida (use A, P, E ou R).');
	const origem = String(v('origem', 'W') || 'W').trim().toUpperCase();
	if (!ORIGENS[origem]) erros.push('Origem inválida (use W, A ou I).');
	const idOrigem = texto(v('id_origem', '')).slice(0, 60) || null;
	if (idOrigem && idOrigem.length > MAX_ID_ORIGEM) erros.push(`O ID da planilha aceita até ${MAX_ID_ORIGEM} caracteres.`);
	else if (idOrigem) {
		const [u] = await consultar(`SELECT CODIGO c FROM ${PRI()}.retrabalho WHERE ID_ORIGEM = :id AND CODIGO <> :codigo`, { id: idOrigem, codigo: codigo || 0 }, transaction);
		if (u) erros.push(`O ID da planilha ${idOrigem} já está no retrabalho ${u.c}.`);
	}

	// OP de retrabalho (vincular uma existente)
	const opRetrabalho = inteiro(v('op_retrabalho', 0));
	if (opRetrabalho && opRetrabalho !== (atual ? atual.op_retrabalho : 0)) {
		const o = await lerOp(opRetrabalho, transaction);
		if (!o) erros.push(`OP de retrabalho ${opRetrabalho} não encontrada.`);
		else {
			if (!(await filiais.liberada(req, o.filial))) erros.push(`A OP de retrabalho ${opRetrabalho} é de uma empresa não liberada para você.`);
			if (opEntrada && opRetrabalho === opEntrada) erros.push('A OP de retrabalho precisa ser diferente da OP original.');
			const [u] = await consultar(`SELECT CODIGO c FROM ${PRI()}.retrabalho WHERE OP_RETRABALHO = :op AND CODIGO <> :codigo`, { op: opRetrabalho, codigo: codigo || 0 }, transaction);
			if (u) erros.push(`A OP ${opRetrabalho} já é a OP de retrabalho do retrabalho ${u.c}.`);
		}
	}

	const resolucao = situacao === 'R' ? ((atual && atual.situacao === 'R' && atual.data_resolucao) || hoje()) : null;
	return {
		erros,
		dados: {
			filial, pedido: pedido ? pedido.codigo : 0, op: opEntrada, produto, item, data_abertura: dataAbertura || hoje(), data_ocorrencia: dataOcorrencia,
			classificacao, descricao: descricao.slice(0, MAX_DESCRICAO), situacao, data_resolucao: resolucao, op_retrabalho: opRetrabalho,
			origem, id_origem: idOrigem,
		},
	};
}

/** INSERT do retrabalho já validado. Devolve o código. */
async function inserir(d, usuario, transaction) {
	const [id] = await db.query(`INSERT INTO ${PRI()}.retrabalho (FILIAL, PEDIDO, OP, PRODUTO, ITEM, DATA_ABERTURA, DATA_OCORRENCIA, CLASSIFICACAO, DESCRICAO, SITUACAO,
			DATA_RESOLUCAO, OP_RETRABALHO, ORIGEM, ID_ORIGEM, CRIADO_POR, CRIADO_EM)
		VALUES (:filial, :pedido, :op, :produto, :item, :data_abertura, :data_ocorrencia, :classificacao, :descricao, :situacao, :data_resolucao,
			:op_retrabalho, :origem, :id_origem, :usuario, :agora)`,
	{ replacements: { ...d, usuario, agora: agora() }, transaction, type: QueryTypes.INSERT });
	return Number(id);
}

/** UPDATE do retrabalho já validado. */
async function atualizar(codigo, d, usuario, transaction) {
	await executar(`UPDATE ${PRI()}.retrabalho SET FILIAL = :filial, PEDIDO = :pedido, OP = :op, PRODUTO = :produto, ITEM = :item, DATA_ABERTURA = :data_abertura,
			DATA_OCORRENCIA = :data_ocorrencia, CLASSIFICACAO = :classificacao, DESCRICAO = :descricao, SITUACAO = :situacao, DATA_RESOLUCAO = :data_resolucao,
			OP_RETRABALHO = :op_retrabalho, ORIGEM = :origem, ID_ORIGEM = :id_origem,
			ALTERADO_POR = :usuario, ALTERADO_EM = :agora WHERE CODIGO = :codigo`, { ...d, codigo, usuario, agora: agora() }, transaction);
}

/**
 * Anexos novos do corpo: [{ nome, tipo?, conteudo (base64 ou data URL) }]. Devolve { erros, anexos: [{ nome, tipo, tamanho, conteudo }] }.
 */
function lerAnexos(lista, { existentes = 0 } = {}) {
	const erros = [];
	const lidos = [];
	const brutos = Array.isArray(lista) ? lista : [];
	if (existentes + brutos.length > LIMITE_ANEXOS) erros.push(`Até ${LIMITE_ANEXOS} fotos ou arquivos por retrabalho.`);
	for (const a of brutos.slice(0, LIMITE_ANEXOS)) {
		const nome = texto(a && a.nome).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 150) || 'foto.jpg';
		const ext = (nome.match(/\.([a-z0-9]{1,5})$/i) || [])[1];
		const tipo = ext ? TIPOS_ANEXO[ext.toLowerCase()] : null;
		if (!tipo) { erros.push(`O arquivo ${nome} não é de um tipo aceito (foto, vídeo, PDF, Word, Excel ou texto).`); continue; }
		let conteudo = null;
		try { conteudo = Buffer.from(String((a && a.conteudo) || '').replace(/^data:[^,]*,/, ''), 'base64'); } catch (e) { conteudo = null; }
		if (!conteudo || !conteudo.length) { erros.push(`O arquivo ${nome} está vazio.`); continue; }
		if (conteudo.length > MAX_ANEXO) { erros.push(`O arquivo ${nome} passa de 5 MB.`); continue; }
		lidos.push({ nome, tipo, tamanho: conteudo.length, conteudo });
	}
	return { erros, anexos: lidos };
}

async function gravarAnexos(codigo, lista, { usuario, origem = 'W' }, transaction) {
	for (const a of lista) {
		await db.query(`INSERT INTO ${PRI()}.retrabalho_anexo (RETRABALHO, NOME_ORIGINAL, TIPO, TAMANHO, CONTEUDO, ORIGEM, CRIADO_POR, CRIADO_EM)
			VALUES (:codigo, :nome, :tipo, :tamanho, :conteudo, :origem, :usuario, :agora)`,
		{ replacements: { codigo, nome: a.nome, tipo: a.tipo, tamanho: a.tamanho, conteudo: a.conteudo, origem: origem === 'A' ? 'A' : 'W', usuario, agora: agora() }, transaction, type: QueryTypes.INSERT });
	}
}

/**
 * O que impede excluir o retrabalho: OP de retrabalho com movimento (apontamento com tempo ou iniciado, empenho
 * utilizado/perdido, ou OP encerrada). Devolve o motivo ou ''.
 */
async function bloqueioExclusao(r, transaction) {
	// Compras, solicitações e contas a pagar vinculadas: desvincular antes (services/ppcp/retrabalho_vinculos.js)
	const vinc = require('./retrabalho_vinculos');
	const usado = vinc.textoUsos((await vinc.usos(r.codigo, transaction)).get(Number(r.codigo)));
	if (usado) return usado;
	const op = Number(r.op_retrabalho) || 0;
	if (!op) return '';
	const [m] = await consultar(`SELECT p.SITUACAO situacao,
			(SELECT COUNT(*) FROM ${PROD()}.apontamento a WHERE a.PRODUCAO = p.CODIGO AND (TIME_TO_SEC(a.TEMPO_GASTO) > 0 OR a.SITUACAO NOT IN ('NAO INICIADA', 'NÃO INICIADA'))) apontamentos,
			(SELECT COUNT(*) FROM ${PROD()}.ajuste_empenho ae WHERE ae.PRODUCAO = p.CODIGO AND (ae.UTILIZADO > 0 OR ae.PERDIDO > 0)) empenho
		FROM ${PROD()}.producoes p WHERE p.CODIGO = :op`, { op }, transaction);
	if (!m) return '';
	const motivos = [];
	if (m.situacao === 'E') motivos.push('encerrada');
	if (Number(m.apontamentos)) motivos.push('com apontamentos');
	if (Number(m.empenho)) motivos.push('com material utilizado ou perdido no empenho');
	return motivos.length ? `a OP de retrabalho ${op} já tem movimento (${motivos.join(', ')})` : '';
}

/** Registro no formato do log de auditoria (nomes por extenso). */
function paraLog(r, listaAnexos) {
	if (!r) return null;
	return {
		pedido: r.pedido ? `${r.pedido_numero || r.pedido}${r.cliente_nome ? ` - ${r.cliente_apelido || r.cliente_nome}` : ''}` : '',
		op: r.op || '', produto: r.produto ? `${r.produto} - ${r.produto_descricao || ''}` : '', item: r.item || '', empresa: r.filial ? `${r.filial} - ${r.empresa || ''}` : '',
		data_abertura: r.data_abertura || '', data_ocorrencia: r.data_ocorrencia || '', classificacao: r.classificacao_nome || 'Sem classificação', descricao: r.descricao,
		situacao: SITUACOES[r.situacao] || r.situacao, data_resolucao: r.data_resolucao || '', op_retrabalho: r.op_retrabalho || '',
		origem: ORIGENS[r.origem] || r.origem, id_origem: r.id_origem || '',
		...(listaAnexos ? { anexos: listaAnexos.map((a) => a.nome).join(', ') } : {}),
	};
}

/* ---------------------------------------------------------------- engenharia (OP de retrabalho de um subproduto) */

const NIVEIS_ENGENHARIA = 10; // como a estrutura do produto e o Gerador de OPs
const LIMITE_ENGENHARIA = 2000;

/** Por que o produto não pode ter OP ('' = pode): inativo, sem estrutura ou sem roteiro (o serviço de OP recusaria). */
function motivoSemOp({ existe = true, ativo, tem_estrutura: estrutura, tem_roteiro: roteiro }) {
	if (!existe) return 'Produto não encontrado';
	if (ativo === 'N') return 'Inativo';
	if (!estrutura) return 'Sem estrutura';
	return roteiro ? '' : 'Sem roteiro';
}

/**
 * Engenharia do produto em lista, na ordem da árvore (o produto na posição 0, nível 0). Cada item: { indice, pai (índice),
 * nivel, produto, descricao, unidade, fracionavel, quantidade (por unidade do pai), quantidade_total (por unidade do
 * produto principal), tem_estrutura, tem_roteiro, pode_op, motivo, ciclo }. Função pura: `filhos` (Map produto →
 * [{ produto, quantidade }]), `info` (Map produto → cadastro) e `comRoteiro` (Set). Produto que se repete no próprio caminho não reabre.
 */
function montarEngenharia(raiz, { filhos, info, comRoteiro }) {
	const itens = [];
	let truncado = false;
	const abrir = (produto, pai, nivel, quantidade, total, caminho) => {
		if (itens.length >= LIMITE_ENGENHARIA) { truncado = true; return; }
		const p = info.get(produto);
		const componentes = filhos.get(produto) || [];
		const dados = { existe: !!p, ativo: p && p.ativo === 'N' ? 'N' : 'S', tem_estrutura: componentes.length > 0, tem_roteiro: comRoteiro.has(produto) };
		const motivo = motivoSemOp(dados);
		const ciclo = caminho.includes(produto);
		const indice = itens.length;
		itens.push({
			indice, pai, nivel, produto, descricao: (p && p.descricao) || `Produto ${produto}`, unidade: (p && p.unidade) || '', fracionavel: p && p.fracionavel === 'N' ? 'N' : 'S',
			quantidade, quantidade_total: total, tem_estrutura: dados.tem_estrutura, tem_roteiro: dados.tem_roteiro, pode_op: !motivo, motivo, ciclo,
		});
		if (ciclo || !componentes.length) return;
		if (nivel >= NIVEIS_ENGENHARIA) { truncado = true; return; }
		componentes.forEach((c) => abrir(c.produto, indice, nivel + 1, c.quantidade, Math.round(total * c.quantidade * 1e7) / 1e7, [...caminho, produto]));
	};
	abrir(Number(raiz), null, 0, 1, 1, []);
	return { itens, truncado };
}

/** Engenharia do produto com o que cada item precisa para ter OP (estrutura e roteiro), lida um nível por vez. */
async function engenharia(produto) {
	const raiz = Number(produto);
	const filhos = new Map();
	const todos = new Set([raiz]);
	let nivel = [raiz];
	for (let i = 0; i <= NIVEIS_ENGENHARIA && nivel.length; i += 1) {
		const linhas = await consultar(`SELECT c.PRODUTO pai, c.SUBPRODUTO filho, c.QUANTIDADE quantidade FROM ${PUB()}.com_prod c WHERE c.PRODUTO IN (:nivel) ORDER BY c.PRODUTO, c.SEQ, c.CODIGO`, { nivel });
		const novos = [];
		for (const l of linhas) {
			const pai = Number(l.pai);
			const filho = Number(l.filho);
			if (!filhos.has(pai)) filhos.set(pai, []);
			filhos.get(pai).push({ produto: filho, quantidade: Number(l.quantidade) || 0 });
			if (!todos.has(filho)) { todos.add(filho); novos.push(filho); }
		}
		nivel = novos;
	}
	const lista = [...todos];
	const unidade = (campo) => `(SELECT ${campo} FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1 ORDER BY u.ITEM LIMIT 1)`;
	const [cadastros, comRoteiro] = await Promise.all([
		consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, COALESCE(p.ATIVO, 'S') ativo, ${unidade('TRIM(u.SIGLA)')} unidade, ${unidade('u.FRACIONAVEL')} fracionavel
			FROM ${PUB()}.cad_prod p WHERE p.CODIGO IN (:lista)`, { lista }),
		require('./roteiro').produtosComRoteiro(lista),
	]);
	return montarEngenharia(raiz, { filhos, info: new Map(cadastros.map((c) => [Number(c.codigo), c])), comRoteiro });
}

/** Descrição do produto ('' = não existe). */
async function nomeProduto(codigo) {
	const [p] = await consultar(`SELECT TRIM(DESCRICAO) d FROM ${PUB()}.cad_prod WHERE CODIGO = :codigo`, { codigo });
	return p ? p.d || '' : '';
}

module.exports = {
	SITUACOES, ORIGENS, ROTULOS, MAX_ANEXO, LIMITE_ANEXOS, TIPOS_ANEXO, ErroFiltro,
	hoje, agora, texto, inteiro, dataValida, numeroBr, dinheiro,
	condicoes, listar, carregar, carregarVarios, anexos, custos, analise, acharPedido, cabecalhoPedido, itensPedido, lerOp, vinculo, buscarPedidos,
	validar, inserir, atualizar, lerAnexos, gravarAnexos, bloqueioExclusao, paraLog, consultar, executar,
	engenharia, montarEngenharia, nomeProduto,
};
