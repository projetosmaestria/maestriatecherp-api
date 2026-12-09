const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const F = require('./colaborador_custo_hora_filtros');

/*
 * Projetos > Horas > Custo/hora da equipe (gestão de projetos, etapa 3, decisão 13): custo de uma hora de cada
 * colaborador, com vigência (vale a partir de uma data até a próxima). O apontamento copia o custo vigente na data
 * ao ser lançado; mudar o custo depois só refaz as horas já lançadas quando pedido (atualizar_apontamentos = 1), e
 * nunca nos meses fechados. 1047.01 consulta, 1047.02 inclui, altera e exclui. Log de auditoria em tudo.
 */

const PERMISSAO = { consultar: '1047.01', alterar: '1047.02' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Gerenciamento de Projeto &gt; Cadastro &gt; 1047 - Custo/hora da equipe';
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => db.query(sql, { replacements, transaction, type: QueryTypes.SELECT });
const executar = (sql, replacements = {}, transaction, type = QueryTypes.UPDATE) => db.query(sql, { replacements, transaction, type });
const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ');
const n = (v) => Number(v) || 0;
const dataValida = (v) => {
	const s = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && s > '1900-01-01' && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s ? s : null;
};
const dataBr = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');
const moeda = (v) => (v === null || v === undefined ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
function numero(v) {
	if (v === null || v === undefined || String(v).trim() === '') return null;
	if (typeof v === 'number') return v;
	const t = String(v).trim().replace(/^R\$\s*/, '');
	return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
}

function semPermissao(res, acao, codigo) {
	const nome = codigo === PERMISSAO.consultar ? 'Consultar' : 'Alterar';
	return res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${nome} (${codigo})</small>` });
}

const ROTULOS = { colaborador: 'Colaborador', vigencia_inicio: 'Vale a partir de', custo_hora: 'Custo/hora', observacao: 'Observação' };
const LOG = { tabela: 'colaborador_custo_hora', entidade: 'Custo/hora do colaborador', rotulos: ROTULOS };
const paraLog = (c) => (c ? { colaborador: `${c.colaborador_id} - ${c.nome_colaborador || ''}`, vigencia_inicio: dataBr(c.vigencia_inicio), custo_hora: moeda(c.custo_hora), observacao: c.observacao || '' } : null);
const descricaoLog = (c) => `${c.nome_colaborador || c.colaborador_id}: ${moeda(c.custo_hora)} a partir de ${dataBr(c.vigencia_inicio)}`;

const SELECT_BASE = () => `c.ID id, c.COLABORADOR_ID colaborador_id, DATE_FORMAT(c.VIGENCIA_INICIO, '%Y-%m-%d') vigencia_inicio,
	DATE_FORMAT(${F.FIM()}, '%Y-%m-%d') vigencia_fim, c.CUSTO_HORA custo_hora, c.OBSERVACAO observacao, ${F.VIGENTE()} vigente,
	IF(c.VIGENCIA_INICIO > CURDATE(), 'S', 'N') futura, ${F.NOME.colaborador()} nome_colaborador, ${F.NOME.ativo()} colaborador_ativo,
	(SELECT TRIM(v.APELIDO) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = c.COLABORADOR_ID) apelido_colaborador,
	DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d %H:%i') data_cadastro, ${F.NOME.cadastradoPor()} nome_cadastrado_por`;

const ORDENACOES = { id: 'c.ID', nome_colaborador: 'nome_colaborador', vigencia_inicio: 'c.VIGENCIA_INICIO', custo_hora: 'c.CUSTO_HORA', vigente: 'vigente', data_cadastro: 'c.DATA_CADASTRO' };
function ordemPedida(ordem, extras) {
	let lista = [];
	try { lista = typeof ordem === 'string' ? JSON.parse(ordem) : Array.isArray(ordem) ? ordem : []; } catch (e) { lista = []; }
	const partes = [];
	for (const o of Array.isArray(lista) ? lista : []) {
		const campo = String((o && o.campo) || '').replace(/^col_/, '');
		const expr = ORDENACOES[o && o.campo] || (extras.includes(campo) ? `col_${campo}` : null);
		if (expr) partes.push(`${expr} ${String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}`);
	}
	return [...partes, 'nome_colaborador ASC', 'c.VIGENCIA_INICIO DESC'].join(', ');
}

/** GET /colaborador_custo_hora */
module.exports.index = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar o custo/hora da equipe', PERMISSAO.consultar);
		const q = req.query;
		const where = [];
		const repl = {};
		const texto = String(q.texto || '').trim();
		if (texto) {
			texto.split(/\s+/).slice(0, 6).forEach((p, i) => {
				repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
				where.push(`(${F.NOME.colaborador()} LIKE :t${i} OR c.OBSERVACAO LIKE :t${i}${/^\d+$/.test(p) ? ` OR c.COLABORADOR_ID = ${Number(p)}` : ''})`);
			});
		}
		if (Number(q.colaborador_id) > 0) { where.push('c.COLABORADOR_ID = :colaborador'); repl.colaborador = Number(q.colaborador_id); }
		if (q.vigente === 'S') where.push(`${F.VIGENTE()} = 'S'`);
		if (q.ativos === '1') where.push(`COALESCE(${F.NOME.ativo()}, 'S') <> 'N'`);
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, F.campos(), { permitido: await F.permitido(req) });
				if (compilado.sql) { where.push(compilado.sql); Object.assign(repl, compilado.repl); }
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const de = `FROM ${PUB()}.colaborador_custo_hora c ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
		const [tot] = await consultar(`SELECT COUNT(*) total ${de}`, repl);
		if (q.somente_total === '1') return res.json({ total: n(tot.total) });
		const catalogo = F.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
		const limit = q.limit === undefined || q.limit === '' || Number.isNaN(parseInt(q.limit, 10)) ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${Math.min(limit, 5000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const dados = await consultar(`SELECT ${SELECT_BASE()}${colunasGrid.selectExtra(catalogo, extras)} ${de} ORDER BY ${ordemPedida(q.ordem, extras)}${pagina}`, repl);
		res.json({ total: n(tot.total), data: dados.map((d) => ({ ...d, custo_hora: Number(d.custo_hora) })) });
	} catch (erro) {
		console.error('Erro ao listar o custo/hora da equipe:', erro);
		res.status(500).json({ message: 'Erro ao listar o custo/hora da equipe.' });
	}
};

module.exports.filtros = (req, res) => F.catalogo(req, res);

async function carregar(id, transaction) {
	const [c] = await consultar(`SELECT ${SELECT_BASE()} FROM ${PUB()}.colaborador_custo_hora c WHERE c.ID = :id`, { id }, transaction);
	return c ? { ...c, custo_hora: Number(c.custo_hora) } : null;
}

/** Histórico de um colaborador: todas as vigências, da mais nova para a mais antiga. */
async function historico(colaborador) {
	const linhas = await consultar(`SELECT ${SELECT_BASE()} FROM ${PUB()}.colaborador_custo_hora c WHERE c.COLABORADOR_ID = :colaborador ORDER BY c.VIGENCIA_INICIO DESC`, { colaborador });
	return linhas.map((d) => ({ ...d, custo_hora: Number(d.custo_hora) }));
}

/** GET /colaborador_custo_hora/:id — a vigência e o histórico do colaborador. */
module.exports.read = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar o custo/hora da equipe', PERMISSAO.consultar);
		const c = await carregar(Number(helper.verificarDecodificarPk(req.params.id)) || 0);
		if (!c) return res.status(404).json({ message: `Custo/hora ${req.params.id} não encontrado.` });
		res.json({ ...c, historico: await historico(c.colaborador_id), horas_afetadas: await horasAfetadas(c) });
	} catch (erro) {
		console.error('Erro ao ler o custo/hora:', erro);
		res.status(500).json({ message: 'Erro ao ler o custo/hora.' });
	}
};

/** GET /colaborador_custo_hora/colaborador/:id — histórico de um colaborador e o custo vigente hoje. */
module.exports.doColaborador = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar o custo/hora da equipe', PERMISSAO.consultar);
		const lista = await historico(Number(req.params.id) || 0);
		res.json({ vigente: lista.find((l) => l.vigente === 'S') || null, data: lista });
	} catch (erro) {
		console.error('Erro ao ler o histórico de custo/hora:', erro);
		res.status(500).json({ message: 'Erro ao ler o histórico de custo/hora.' });
	}
};

/** Período de uma vigência (início até o dia anterior à próxima) para refazer o custo das horas. */
async function periodo(colaborador, inicio, transaction) {
	const [p] = await consultar(`SELECT DATE_FORMAT(DATE_SUB(MIN(VIGENCIA_INICIO), INTERVAL 1 DAY), '%Y-%m-%d') fim FROM ${PUB()}.colaborador_custo_hora
		WHERE COLABORADOR_ID = :colaborador AND VIGENCIA_INICIO > :inicio`, { colaborador, inicio }, transaction);
	return { inicio, fim: (p && p.fim) || '9999-12-31' };
}

/** Horas já lançadas no período da vigência (abertas e em meses fechados) com custo diferente do cadastrado. */
async function horasAfetadas(c, transaction) {
	const p = await periodo(c.colaborador_id, c.vigencia_inicio, transaction);
	const [h] = await consultar(`SELECT COUNT(*) qtd, COALESCE(SUM(a.MINUTOS), 0) minutos,
		SUM(IF(f.MES IS NULL, 0, 1)) fechados
		FROM ${PUB()}.projeto_apontamento a LEFT JOIN ${PUB()}.projeto_periodo_fechado f ON f.MES = DATE_FORMAT(a.DATA, '%Y-%m')
		WHERE a.COLABORADOR_ID = :colaborador AND a.DATA BETWEEN :inicio AND :fim AND NOT (a.CUSTO_HORA <=> :custo)`,
	{ colaborador: c.colaborador_id, inicio: p.inicio, fim: p.fim, custo: c.custo_hora }, transaction);
	return { lancamentos: n(h.qtd), horas: Math.round(n(h.minutos) / 6) / 10, em_meses_fechados: n(h.fechados) };
}

/**
 * Refaz o custo/hora das horas do colaborador a partir de uma data (fora dos meses fechados), com o custo vigente
 * em cada dia. Devolve quantos lançamentos mudaram.
 */
async function refazerApontamentos(colaborador, desde, transaction) {
	const r = await executar(`UPDATE ${PUB()}.projeto_apontamento a SET a.CUSTO_HORA = (SELECT c.CUSTO_HORA FROM ${PUB()}.colaborador_custo_hora c
			WHERE c.COLABORADOR_ID = a.COLABORADOR_ID AND c.VIGENCIA_INICIO <= a.DATA ORDER BY c.VIGENCIA_INICIO DESC LIMIT 1)
		WHERE a.COLABORADOR_ID = :colaborador AND a.DATA >= :desde
			AND DATE_FORMAT(a.DATA, '%Y-%m') NOT IN (SELECT f.MES FROM ${PUB()}.projeto_periodo_fechado f)`, { colaborador, desde }, transaction);
	return linhasAfetadas(r);
}

/** Linhas afetadas do UPDATE cru: [undefined, n] (QueryTypes.UPDATE) ou [{ affectedRows }]. */
function linhasAfetadas(r) {
	const lista = Array.isArray(r) ? r : [r];
	for (const x of lista) {
		if (typeof x === 'number') return x;
		if (x && typeof x === 'object' && x.affectedRows !== undefined) return n(x.affectedRows);
	}
	return 0;
}

/** Confere e monta os dados. */
async function montar(body, atual) {
	const problemas = [];
	const tem = (k) => Object.prototype.hasOwnProperty.call(body, k);
	const colaborador = tem('colaborador_id') ? Number(body.colaborador_id) || 0 : n(atual && atual.colaborador_id);
	if (!colaborador) problemas.push('Informe o colaborador.');
	else {
		const [v] = await consultar(`SELECT CODIGO codigo, ATIVO ativo, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome FROM ${PUB()}.cad_vend WHERE CODIGO = :colaborador`, { colaborador });
		if (!v) problemas.push(`Colaborador ${colaborador} não encontrado.`);
		else if (v.ativo === 'N' && (!atual || n(atual.colaborador_id) !== colaborador)) problemas.push(`O colaborador ${v.nome} está inativo.`);
	}
	const vigencia = tem('vigencia_inicio') ? dataValida(body.vigencia_inicio) : atual && atual.vigencia_inicio;
	if (!vigencia) problemas.push('Informe a data a partir da qual o custo vale.');
	const custo = tem('custo_hora') ? numero(body.custo_hora) : atual ? Number(atual.custo_hora) : null;
	if (custo === null || Number.isNaN(custo)) problemas.push('Informe o custo/hora.');
	else if (custo < 0 || custo > 9999999) problemas.push('Custo/hora inválido.');
	const observacao = tem('observacao') ? String(body.observacao ?? '').trim() : (atual && atual.observacao) || '';
	if (observacao.length > 255) problemas.push('Observação: no máximo 255 caracteres.');
	if (colaborador && vigencia && !problemas.length) {
		const [dup] = await consultar(`SELECT ID id FROM ${PUB()}.colaborador_custo_hora WHERE COLABORADOR_ID = :colaborador AND VIGENCIA_INICIO = :vigencia AND ID <> :id`,
			{ colaborador, vigencia, id: atual ? atual.id : 0 });
		if (dup) problemas.push(`Já existe um custo/hora para este colaborador a partir de ${dataBr(vigencia)} (código ${dup.id}). Altere esse registro.`);
	}
	return { problemas, dados: { COLABORADOR_ID: colaborador, VIGENCIA_INICIO: vigencia, CUSTO_HORA: custo === null || Number.isNaN(custo) ? null : Math.round(custo * 100) / 100, OBSERVACAO: observacao } };
}

const atualizar = (body) => body && (body.atualizar_apontamentos === true || body.atualizar_apontamentos === 1 || body.atualizar_apontamentos === '1' || body.atualizar_apontamentos === 'S');

/** POST /colaborador_custo_hora */
module.exports.create = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'cadastrar o custo/hora da equipe', PERMISSAO.alterar);
		const { problemas, dados } = await montar(req.body || {}, null);
		if (problemas.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${problemas.join('<br>')}`, erros: problemas });
		const [id] = await executar(`INSERT INTO ${PUB()}.colaborador_custo_hora (COLABORADOR_ID, VIGENCIA_INICIO, CUSTO_HORA, OBSERVACAO, USUARIO_ID, DATA_CADASTRO)
			VALUES (:COLABORADOR_ID, :VIGENCIA_INICIO, :CUSTO_HORA, :OBSERVACAO, :usuario, :agora)`, { ...dados, usuario: Number(req.userId) || 0, agora: agora() }, undefined, QueryTypes.INSERT);
		const refeitos = atualizar(req.body) ? await refazerApontamentos(dados.COLABORADOR_ID, dados.VIGENCIA_INICIO) : 0;
		const novo = await carregar(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(novo), descricao: descricaoLog(novo) + (refeitos ? ` (${refeitos} lançamento(s) de horas refeitos)` : '') });
		res.status(201).json({ message: refeitos ? `Custo/hora gravado; ${refeitos} lançamento(s) de horas atualizados.` : 'Custo/hora gravado.', data: novo, apontamentos_atualizados: refeitos });
	} catch (erro) {
		console.error('Erro ao gravar o custo/hora:', erro);
		res.status(500).json({ message: 'Erro ao gravar o custo/hora. Nada foi gravado.' });
	}
};

/** PUT /colaborador_custo_hora/:id */
module.exports.update = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'alterar o custo/hora da equipe', PERMISSAO.alterar);
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await carregar(id);
		if (!atual) return res.status(404).json({ message: `Custo/hora ${req.params.id} não encontrado.` });
		const { problemas, dados } = await montar(req.body || {}, atual);
		if (problemas.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${problemas.join('<br>')}`, erros: problemas });
		await executar(`UPDATE ${PUB()}.colaborador_custo_hora SET COLABORADOR_ID = :COLABORADOR_ID, VIGENCIA_INICIO = :VIGENCIA_INICIO, CUSTO_HORA = :CUSTO_HORA,
			OBSERVACAO = :OBSERVACAO, ALTERADO_POR = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`, { ...dados, usuario: Number(req.userId) || 0, agora: agora(), id });
		let refeitos = 0;
		if (atualizar(req.body)) {
			const desde = [atual.vigencia_inicio, dados.VIGENCIA_INICIO].sort()[0];
			refeitos = await refazerApontamentos(dados.COLABORADOR_ID, desde);
			if (n(atual.colaborador_id) !== n(dados.COLABORADOR_ID)) refeitos += await refazerApontamentos(atual.colaborador_id, atual.vigencia_inicio);
		}
		const novo = await carregar(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes: paraLog(atual), depois: paraLog(novo), descricao: descricaoLog(novo) + (refeitos ? ` (${refeitos} lançamento(s) de horas refeitos)` : '') });
		res.json({ message: refeitos ? `Custo/hora alterado; ${refeitos} lançamento(s) de horas atualizados.` : 'Custo/hora alterado.', data: novo, apontamentos_atualizados: refeitos });
	} catch (erro) {
		console.error('Erro ao alterar o custo/hora:', erro);
		res.status(500).json({ message: 'Erro ao alterar o custo/hora. Nada foi gravado.' });
	}
};

/**
 * DELETE /colaborador_custo_hora/:id (vários separados por vírgula). As horas já lançadas guardam o custo copiado
 * e não mudam, salvo com ?atualizar_apontamentos=1 (passam a usar a vigência anterior, fora dos meses fechados).
 */
module.exports.delete = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'excluir o custo/hora da equipe', PERMISSAO.alterar);
		const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))].slice(0, 500);
		if (!ids.length) return res.status(422).json({ message: 'Informe os registros a excluir.' });
		const lista = (await Promise.all(ids.map((id) => carregar(id)))).filter(Boolean);
		if (lista.length !== ids.length) return res.status(404).json({ message: 'Algum registro não foi encontrado. Nada foi excluído.' });
		await executar(`DELETE FROM ${PUB()}.colaborador_custo_hora WHERE ID IN (:ids)`, { ids });
		let refeitos = 0;
		if (atualizar(req.query) || atualizar(req.body)) {
			const porPessoa = new Map();
			for (const c of lista) if (!porPessoa.has(c.colaborador_id) || c.vigencia_inicio < porPessoa.get(c.colaborador_id)) porPessoa.set(c.colaborador_id, c.vigencia_inicio);
			for (const [colaborador, desde] of porPessoa) refeitos += await refazerApontamentos(colaborador, desde);
		}
		await auditoria.registrarLote(req, lista.map((c) => ({ ...LOG, registroId: c.id, acao: 'E', antes: paraLog(c), descricao: descricaoLog(c) })));
		res.json({ message: `${ids.length === 1 ? 'Registro excluído' : `${ids.length} registros excluídos`}${refeitos ? `; ${refeitos} lançamento(s) de horas atualizados` : ''}.`, excluidos: ids.length, apontamentos_atualizados: refeitos });
	} catch (erro) {
		console.error('Erro ao excluir o custo/hora:', erro);
		res.status(500).json({ message: 'Erro ao excluir o custo/hora. Nada foi excluído.' });
	}
};

/** GET /colaborador_custo_hora/previa?colaborador_id&vigencia_inicio&custo_hora&id — quantas horas mudariam ao "atualizar". */
module.exports.previa = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar o custo/hora da equipe', PERMISSAO.consultar);
		const colaborador = Number(req.query.colaborador_id) || 0;
		const inicio = dataValida(req.query.vigencia_inicio);
		const custo = numero(req.query.custo_hora);
		if (!colaborador || !inicio || custo === null || Number.isNaN(custo)) return res.json({ lancamentos: 0, horas: 0, em_meses_fechados: 0 });
		const id = Number(req.query.id) || 0;
		const [p] = await consultar(`SELECT DATE_FORMAT(DATE_SUB(MIN(VIGENCIA_INICIO), INTERVAL 1 DAY), '%Y-%m-%d') fim FROM ${PUB()}.colaborador_custo_hora
			WHERE COLABORADOR_ID = :colaborador AND VIGENCIA_INICIO > :inicio AND ID <> :id`, { colaborador, inicio, id });
		const fim = (p && p.fim) || '9999-12-31';
		const [h] = await consultar(`SELECT COUNT(*) qtd, COALESCE(SUM(a.MINUTOS), 0) minutos, SUM(IF(f.MES IS NULL, 0, 1)) fechados
			FROM ${PUB()}.projeto_apontamento a LEFT JOIN ${PUB()}.projeto_periodo_fechado f ON f.MES = DATE_FORMAT(a.DATA, '%Y-%m')
			WHERE a.COLABORADOR_ID = :colaborador AND a.DATA BETWEEN :inicio AND :fim AND NOT (a.CUSTO_HORA <=> :custo)`, { colaborador, inicio, fim, custo });
		res.json({ lancamentos: n(h.qtd), horas: Math.round(n(h.minutos) / 6) / 10, em_meses_fechados: n(h.fechados) });
	} catch (erro) {
		console.error('Erro na prévia do custo/hora:', erro);
		res.status(500).json({ message: 'Erro ao calcular as horas afetadas.' });
	}
};

module.exports._interno = { montar, refazerApontamentos, PERMISSAO, LOG };
