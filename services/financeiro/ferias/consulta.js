const b = require('../baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const cat = require('./catalogo');
const regras = require('./regras');

/*
 * Leituras do controle de férias (u_consultaFerias.pas, uFolhaFerias.pas e relatorioAvisoFerias.fr3 do desktop):
 * listagem com o resumo por situação, um lançamento com os demais períodos do colaborador, a busca de colaborador
 * do cadastro (com a sugestão do próximo período aquisitivo) e os dados do aviso de férias.
 *
 * `acesso` = { verRh }: a remuneração só vai para quem vê os dados de RH do colaborador (1011.01).
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PRAZO_PADRAO = 30;

const n = (v) => Number(v) || 0;
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);
const dataSql = (coluna) => `DATE_FORMAT(${cat.data(coluna)}, '%Y-%m-%d')`;

/** Condições da listagem (filtros da consulta do desktop e os novos do SAX Web). */
function condicoes(q, { permitido = () => true, prazo = PRAZO_PADRAO } = {}) {
	const where = ['F.ID > 0'];
	const repl = {};
	if (q.colaboradores !== 'todos') where.push(cat.ATIVO);
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		repl[`t${i}`] = `%${escaparLike(p)}%`;
		const ou = [`V.NOME LIKE :t${i}`, `V.APELIDO LIKE :t${i}`, `V.FUNCAO LIKE :t${i}`, `D.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`F.ID_COLABORADOR = :n${i}`, `F.ID = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (['A', 'P', 'T'].includes(q.situacao)) { where.push('F.SITUACAO_FERIAS = :situacao'); repl.situacao = q.situacao; }
	if (q.vencimento === 'vencidos') where.push(cat.VENCIDO);
	if (q.vencimento === 'a_vencer') {
		where.push(`F.SITUACAO_FERIAS <> 'T' AND F.DATA_LIMITE >= CURRENT_DATE() AND F.DATA_LIMITE <= DATE_ADD(CURRENT_DATE(), INTERVAL :prazo DAY)`);
		repl.prazo = Math.max(n(prazo), 1);
	}
	const de = regras.data(q.aquisicao_de);
	const ate = regras.data(q.aquisicao_ate);
	if (de) { where.push('F.DATA_AQUISICAO_FINAL >= :aquisicao_de'); repl.aquisicao_de = de; }
	if (ate) { where.push('F.DATA_AQUISICAO_FINAL <= :aquisicao_ate'); repl.aquisicao_ate = ate; }
	if (n(q.departamento) > 0) { where.push('V.DEPARTAMENTO_ID = :departamento'); repl.departamento = n(q.departamento); }
	if (n(q.colaborador) > 0) { where.push('F.ID_COLABORADOR = :colaborador'); repl.colaborador = n(q.colaborador); }
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

const COLUNAS_LINHA = () => `F.ID AS codigo, F.ID_COLABORADOR AS colaborador, TRIM(V.NOME) AS colaborador_nome, TRIM(V.APELIDO) AS apelido,
	TRIM(V.FUNCAO) AS funcao, V.DEPARTAMENTO_ID AS departamento_id, TRIM(D.DESCRICAO) AS departamento, V.ATIVO AS ativo,
	${dataSql('V.DATA_CONTRAT')} AS contratacao, ${dataSql('V.DATA_DEMISSAO')} AS demissao,
	${dataSql('V.ULT_FERIAS_INICIO')} AS ult_ferias_inicio, ${dataSql('V.ULT_FERIAS_FIM')} AS ult_ferias_fim,
	${dataSql('F.DATA_AQUISICAO_INICIAL')} AS aquisicao_inicial, ${dataSql('F.DATA_AQUISICAO_FINAL')} AS aquisicao_final,
	${dataSql('F.DATA_LIMITE')} AS data_limite, ${dataSql('F.DATA_FERIAS_INICIAL')} AS ferias_inicial, ${dataSql('F.DATA_FERIAS_FINAL')} AS ferias_final,
	F.DIAS_FERIAS AS dias_ferias, ${dataSql('F.DATA_ABONO_INICIAL')} AS abono_inicial, ${dataSql('F.DATA_ABONO_FINAL')} AS abono_final,
	${cat.DIAS_ABONO} AS dias_abono, F.SITUACAO_FERIAS AS situacao, ${cat.DIAS_ATRASO} AS dias_atraso`;

const periodo = (inicio, fim) => (inicio ? `${regras.br(inicio)} a ${regras.br(fim)}` : '');

/** Linha da API a partir do SQL; a remuneração (col_remuneracao) só sai com `verRh`. */
function linha(l, { verRh = false } = {}) {
	const r = {
		...l, codigo: n(l.codigo), colaborador: n(l.colaborador), colaborador_nome: l.colaborador_nome || '', apelido: l.apelido || '',
		funcao: l.funcao || '', departamento_id: n(l.departamento_id), departamento: l.departamento || '', ativo: l.ativo === 'S' && !l.demissao,
		contratacao: l.contratacao || '', demissao: l.demissao || '',
		ult_ferias_inicio: l.ult_ferias_inicio || '', ult_ferias_fim: l.ult_ferias_fim || '', ult_ferias_texto: periodo(l.ult_ferias_inicio, l.ult_ferias_fim),
		aquisicao_inicial: l.aquisicao_inicial || '', aquisicao_final: l.aquisicao_final || '', data_limite: l.data_limite || '',
		ferias_inicial: l.ferias_inicial || '', ferias_final: l.ferias_final || '', dias_ferias: n(l.dias_ferias),
		abono_inicial: l.abono_inicial || '', abono_final: l.abono_final || '', dias_abono: n(l.dias_abono),
		situacao: ['T', 'P'].includes(l.situacao) ? l.situacao : 'A', dias_atraso: n(l.dias_atraso),
	};
	r.situacao_texto = regras.textoSituacao(r.situacao);
	r.vencido = r.dias_atraso > 0;
	if (!verRh) delete r.col_remuneracao;
	return r;
}

/** Ordem pedida pela grid (`[{campo, ordem}]`); padrão: data limite mais próxima primeiro (como o desktop). */
function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, F.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, F.ID ${direcao}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 'F.DATA_LIMITE ASC, V.NOME ASC, F.ID ASC';
}

/** Listagem: { total, data, resumo: { aberto, parcial, total, vencidos, a_vencer, prazo } }. */
async function listar(q, acesso, { extras = [], permitido = () => true, prazo = PRAZO_PADRAO, limiteMaximo = LIMITE_LISTA } = {}) {
	const cond = condicoes(q, { permitido, prazo });
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total,
			COALESCE(SUM(F.SITUACAO_FERIAS NOT IN ('P', 'T')), 0) AS aberto, COALESCE(SUM(F.SITUACAO_FERIAS = 'P'), 0) AS parcial,
			COALESCE(SUM(F.SITUACAO_FERIAS = 'T'), 0) AS completo, COALESCE(SUM(${cat.VENCIDO}), 0) AS vencidos,
			COALESCE(SUM(F.SITUACAO_FERIAS <> 'T' AND F.DATA_LIMITE >= CURRENT_DATE() AND F.DATA_LIMITE <= DATE_ADD(CURRENT_DATE(), INTERVAL :prazo_resumo DAY)), 0) AS a_vencer
		${cat.FROM()} WHERE ${cond.where}`, { ...cond.repl, prazo_resumo: Math.max(n(prazo), 1) });
	const total = n(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedidoLimite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedidoLimite > 0 ? Math.min(pedidoLimite, limiteMaximo) : LIMITE_EXPORTACAO;
	const pedidas = extras.filter((c) => catalogo[c] && catalogo[c].sql && (acesso.verRh || !catalogo[c].rh));
	const linhas = await b.consultar(`SELECT ${COLUNAS_LINHA()} ${pedidas.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		${cat.FROM()} WHERE ${cond.where} ORDER BY ${ordem(q, pedidas)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return {
		total,
		data: linhas.map((l) => linha(l, acesso)),
		resumo: {
			quantidade: total, aberto: n(contagem.aberto), parcial: n(contagem.parcial), total: n(contagem.completo),
			vencidos: n(contagem.vencidos), a_vencer: n(contagem.a_vencer), prazo: Math.max(n(prazo), 1),
		},
	};
}

/** Um lançamento (com a remuneração para quem vê RH), ou null. */
async function cabecalho(codigo, acesso, transaction = null) {
	const [l] = await b.consultar(`SELECT ${COLUNAS_LINHA()}, V.REMUNERACAO1 AS col_remuneracao ${cat.FROM()} WHERE F.ID = :codigo`, { codigo: n(codigo) }, transaction);
	return l ? linha(l, acesso) : null;
}

/** Todos os lançamentos do colaborador, do período aquisitivo mais recente para o mais antigo. */
async function periodosDoColaborador(colaborador, transaction = null) {
	const linhas = await b.consultar(`SELECT ${COLUNAS_LINHA()} ${cat.FROM()} WHERE F.ID_COLABORADOR = :colaborador
		ORDER BY F.DATA_AQUISICAO_INICIAL DESC, F.DATA_FERIAS_INICIAL DESC, F.ID DESC`, { colaborador: n(colaborador) }, transaction);
	return linhas.map((l) => linha(l));
}

/** Dias já usados (gozo + abono) no período aquisitivo, sem contar o lançamento `exceto`. */
function diasUsados(periodos, aquisicaoInicial, exceto = 0) {
	return periodos.filter((p) => p.aquisicao_inicial === aquisicaoInicial && p.codigo !== n(exceto))
		.reduce((t, p) => t + p.dias_ferias + p.dias_abono, 0);
}

/** Resumo de um lançamento para as listas de períodos do colaborador. */
const resumoPeriodo = (p) => ({
	codigo: p.codigo, aquisicao_inicial: p.aquisicao_inicial, aquisicao_final: p.aquisicao_final, data_limite: p.data_limite,
	ferias_inicial: p.ferias_inicial, ferias_final: p.ferias_final, dias_ferias: p.dias_ferias, dias_abono: p.dias_abono,
	situacao: p.situacao, situacao_texto: p.situacao_texto, dias_atraso: p.dias_atraso,
});

/** Lançamento com os demais períodos do colaborador e os dias usados no mesmo período aquisitivo (prévia e cadastro). */
async function ler(codigo, acesso) {
	const f = await cabecalho(codigo, acesso);
	if (!f) return null;
	const periodos = await periodosDoColaborador(f.colaborador);
	const outros = diasUsados(periodos, f.aquisicao_inicial, f.codigo);
	return {
		...f,
		remuneracao: acesso.verRh ? Number(f.col_remuneracao) || 0 : null,
		dias_outros_lancamentos: outros,
		dias_restantes: Math.max(regras.DIAS_FERIAS - outros - f.dias_ferias - f.dias_abono, 0),
		periodos: periodos.map(resumoPeriodo),
	};
}

/** Sugestão do período aquisitivo de um colaborador: o seguinte ao último lançado ou, sem nenhum, a partir da contratação. */
function sugestaoPeriodo(ultimoInicio, contratacao) {
	if (ultimoInicio) return regras.proximoPeriodo(ultimoInicio);
	if (!contratacao) return null;
	return { inicial: contratacao, final: regras.fimAquisitivo(contratacao), limite: regras.dataLimite(contratacao) };
}

/**
 * Busca de colaborador do cadastro (modal padrão): ativos e não desligados por padrão (como o desktop), com função,
 * departamento, contratação, o último período aquisitivo lançado, os dias já usados nele e a sugestão do próximo.
 */
async function colaboradores(q) {
	const where = ['V.CODIGO > 0'];
	const repl = {};
	if (q.ativo !== 'todos') where.push(cat.ATIVO);
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = `%${escaparLike(p)}%`;
		const ou = [`V.NOME LIKE :t${i}`, `V.APELIDO LIKE :t${i}`, `V.FUNCAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`V.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (n(q.codigo) > 0) { where.push('V.CODIGO = :codigo'); repl.codigo = n(q.codigo); }
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 50);
	const de = `FROM ${cat.PUB()}.cad_vend V LEFT JOIN ${cat.PRI()}.departamento D ON D.ID = V.DEPARTAMENTO_ID AND V.DEPARTAMENTO_ID > 0 WHERE ${where.join(' AND ')}`;
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total ${de}`, repl);
	const linhas = await b.consultar(`SELECT V.CODIGO AS codigo, TRIM(V.NOME) AS nome, TRIM(V.APELIDO) AS apelido, TRIM(V.FUNCAO) AS funcao,
			TRIM(D.DESCRICAO) AS departamento, V.ATIVO AS ativo, ${dataSql('V.DATA_CONTRAT')} AS contratacao, ${dataSql('V.DATA_DEMISSAO')} AS demissao,
			(SELECT DATE_FORMAT(MAX(X.DATA_AQUISICAO_INICIAL), '%Y-%m-%d') FROM ${cat.FIN()}.folha_ferias X
				WHERE X.ID_COLABORADOR = V.CODIGO AND X.DATA_AQUISICAO_INICIAL > '1900-01-01') AS ultimo_inicio
		${de} ORDER BY V.NOME, V.CODIGO LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, repl);
	const data = [];
	for (const l of linhas) {
		const periodos = l.ultimo_inicio ? await periodosDoColaborador(l.codigo) : [];
		const usados = l.ultimo_inicio ? diasUsados(periodos, l.ultimo_inicio) : 0;
		const ultimo = periodos.find((p) => p.aquisicao_inicial === l.ultimo_inicio) || null;
		data.push({
			codigo: n(l.codigo), nome: l.nome || '', apelido: l.apelido || '', funcao: l.funcao || '', departamento: l.departamento || '',
			ativo: l.ativo === 'S' && !l.demissao ? 'S' : 'N', contratacao: l.contratacao || '',
			ultimo_periodo: ultimo ? { inicial: ultimo.aquisicao_inicial, final: ultimo.aquisicao_final, limite: ultimo.data_limite, dias_usados: usados } : null,
			periodos: periodos.map(resumoPeriodo),
			// Período incompleto: sugere completar o mesmo; completo (ou sem lançamentos): o seguinte / o da contratação
			sugestao: ultimo && usados < regras.DIAS_FERIAS
				? { inicial: ultimo.aquisicao_inicial, final: ultimo.aquisicao_final, limite: ultimo.data_limite, dias_usados: usados }
				: { ...(sugestaoPeriodo(l.ultimo_inicio, l.contratacao) || {}), dias_usados: 0 },
		});
	}
	return { total: n(contagem.total), data };
}

/** Dados do aviso de férias (relatorioAvisoFerias.fr3): o lançamento com CTPS, CPF e salário (só com RH). */
async function aviso(codigo, acesso) {
	const f = await cabecalho(codigo, acesso);
	if (!f) return null;
	const [v] = await b.consultar(`SELECT TRIM(CTPS_NUM) AS ctps_num, TRIM(CTPS_SERIE) AS ctps_serie, TRIM(CPF) AS cpf, TRIM(RG) AS rg
		FROM ${cat.PUB()}.cad_vend WHERE CODIGO = :c`, { c: f.colaborador });
	return {
		...f, ctps_num: (v && v.ctps_num) || '', ctps_serie: (v && v.ctps_serie) || '', cpf: (v && v.cpf) || '', rg: (v && v.rg) || '',
		retorno: f.ferias_final ? regras.somarDias(f.ferias_final, 1) : '',
		// O desktop sugere avisar até 30 dias antes do início (CLT art. 135)
		avisar_ate: f.ferias_inicial ? regras.somarDias(f.ferias_inicial, -30) : '',
		remuneracao: acesso.verRh ? Number(f.col_remuneracao) || 0 : null,
	};
}

/** Departamentos para o filtro da listagem. */
async function departamentos() {
	const linhas = await b.consultar(`SELECT ID AS codigo, TRIM(DESCRICAO) AS nome FROM ${cat.PRI()}.departamento WHERE ID > 0 ORDER BY DESCRICAO`);
	return linhas.map((l) => ({ codigo: n(l.codigo), nome: l.nome || '' }));
}

module.exports = {
	LIMITE_EXPORTACAO, PRAZO_PADRAO, condicoes, linha, listar, cabecalho, periodosDoColaborador, diasUsados, ler, sugestaoPeriodo,
	colaboradores, aviso, departamentos,
};
