const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const R = require('./projeto_resumo');
const filtrosProjeto = require('./projeto_filtros');
const cat = require('./projeto_carteira_filtros');
const S = require('../../utils/projeto_saude');

/*
 * Carteira de projetos do módulo Projetos (7). Decisões em docs/projetos/tela_inicial_revisao.md.
 *
 *   GET /projeto/painel           tela inicial: posição de hoje, no período (com o período anterior), para
 *                                 acompanhar, e por projeto os recebimentos, pagamentos, orçamentos/pedidos e OPs
 *   GET /projeto/resumo_projetos  Resumo dos projetos (TFRM_ConsultaResumoProjeto do desktop): uma linha por projeto
 *
 * As duas exigem 1023.01 (consultar projetos). Os números vêm das consultas agregadas de ./projeto_resumo.js (as
 * mesmas da prévia do projeto): só as empresas liberadas ao usuário (e só a empresa escolhida, quando há filtro),
 * títulos agrupados uma vez, orçamentos/pedidos cancelados fora e a visibilidade de cada tela de origem. Bloco sem a
 * permissão da tela de origem (115.01, 102.01, 017.03/019.03, 424.01, 1033.01) volta { bloqueado, mensagem }.
 *
 * Etapa 6 da gestão de projetos (docs/projetos/gestao_projetos_decisoes.md): a tela inicial ganha o bloco `saude`
 * (contagem por saúde e os 5 mais atrasados, no universo "Em acompanhamento") e o Resumo dos projetos vira o portfólio,
 * com as colunas de andamento (saúde, motivo, % físico, % financeiro, próximo marco, horas do mês, vencidas, desvio da
 * linha de base) e o filtro `saude`, calculados por utils/projeto_saude.js só quando pedidos.
 *
 * Nenhuma consulta usa parâmetros nomeados: os números e as datas entram conferidos e o texto, escapado.
 */

const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql) => db.query(sql, { type: QueryTypes.SELECT });
const escapar = (v) => db.escape(v);

const PERMISSAO_CONSULTAR = '1023.01';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1023 - Projetos (obras) &gt; Marcar Consultar (1023.01)';
const semPermissao = (res) => res.status(403).json({
	message: `Você não tem permissão para consultar projetos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO}</small>`,
});

const BLOCOS = ['pagar', 'receber', 'vendas', 'ops', 'atividades'];
const n = (v) => Number(v) || 0;
const r2 = R.valor;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

// ---------- Períodos (mesma regra das outras telas iniciais: helpers/tela_inicial.js periodoAnterior) ----------
const partes = (s) => { const [a, m, d] = s.split('-').map(Number); return { a, m: m - 1, d }; };
const mk = (a, m, d) => new Date(Date.UTC(a, m, d));
const iso = (dt) => dt.toISOString().slice(0, 10);
const ultimoDia = (a, m) => mk(a, m + 1, 0).getUTCDate();
const somarDias = (s, dias) => { const p = partes(s); return iso(mk(p.a, p.m, p.d + dias)); };
const dataValida = (s) => DATA.test(String(s || '')) && iso(mk(...Object.values(partes(String(s))))) === String(s);

/** Mesmo período deslocado: meses inteiros vão para os meses inteiros anteriores; senão, o mesmo trecho um mês/ano antes. */
function periodoAnterior(ini, fim, unidade = 'mes') {
	const i = partes(ini);
	const f = partes(fim);
	const meses = unidade === 'ano' ? 12 : 1;
	const mover = (x) => {
		const alvo = mk(x.a, x.m - meses, 1);
		const a = alvo.getUTCFullYear();
		const m = alvo.getUTCMonth();
		return mk(a, m, Math.min(x.d, ultimoDia(a, m)));
	};
	if (i.d === 1 && f.d === ultimoDia(f.a, f.m)) {
		const qtd = unidade === 'ano' ? 12 : (f.a - i.a) * 12 + f.m - i.m + 1;
		return { ini: iso(mk(i.a, i.m - qtd, 1)), fim: iso(mk(i.a, i.m - qtd + (f.a - i.a) * 12 + f.m - i.m + 1, 0)) };
	}
	return { ini: iso(mover(i)), fim: iso(mover(f)) };
}

const TIPOS_PERIODO = ['mes', 'mes_anterior', 'ano', '30d', 'personalizado'];
/** Período do painel: mes (padrão: dia 1º até hoje), mes_anterior, ano (1º/jan até hoje), 30d ou personalizado. */
function periodo(q) {
	const h = R.hoje();
	const { a, m } = partes(h);
	let tipo = TIPOS_PERIODO.includes(q.periodo) ? q.periodo : (q.data_inicial || q.data_final ? 'personalizado' : 'mes');
	let ini;
	let fim;
	let unidade = 'mes';
	let anterior = null;
	if (tipo === 'mes_anterior') { ini = iso(mk(a, m - 1, 1)); fim = iso(mk(a, m, 0)); }
	else if (tipo === 'ano') { ini = `${a}-01-01`; fim = h; unidade = 'ano'; }
	else if (tipo === '30d') { ini = somarDias(h, -29); fim = h; anterior = { ini: somarDias(h, -59), fim: somarDias(h, -30) }; }
	else if (tipo === 'personalizado') {
		ini = String(q.data_inicial || '');
		fim = String(q.data_final || '');
		const erros = [];
		if (!dataValida(ini)) erros.push('Informe a data inicial do período (AAAA-MM-DD).');
		if (!dataValida(fim)) erros.push('Informe a data final do período (AAAA-MM-DD).');
		if (!erros.length && fim < ini) erros.push('A data final é anterior à inicial.');
		if (!erros.length && (Date.parse(fim) - Date.parse(ini)) / 86400000 > 1830) erros.push('O período pode ter até 5 anos.');
		if (erros.length) return { erros };
	} else { tipo = 'mes'; ini = `${h.slice(0, 7)}-01`; fim = h; }
	return { tipo, ini, fim, unidade, anterior: anterior || periodoAnterior(ini, fim, unidade) };
}

// ---------- Filtros da carteira (sobre publico.projeto, apelido "projeto") ----------
const RESP = (u) => `COALESCE(projeto.LIG_ID_RESPONSAVEL, 0) = ${u}`;
const INTER = (u) => `EXISTS (SELECT 1 FROM ${PUB()}.projeto_interessado ip WHERE ip.LIG_ID_PROJETO = projeto.ID_PROJETO AND ip.LIG_ID_COLABORADOR = ${u})`;
/** Papel do usuário no projeto: responsavel, interessado, ambos ou null. */
const PAPEL = (u) => `CASE WHEN ${RESP(u)} AND ${INTER(u)} THEN 'ambos' WHEN ${RESP(u)} THEN 'responsavel' WHEN ${INTER(u)} THEN 'interessado' ELSE NULL END`;
const SIM = ['1', 'S', 's', 'true', 'sim'];

/**
 * Filtros comuns às duas rotas. Devolve { cond, empresa, aplicados } ou { naoLiberada } / { erros }.
 *   empresa (ou filial)   só o movimento dessa empresa (precisa estar liberada: senão 404)
 *   ativo                 S (padrão), N ou todos
 *   status                códigos separados por vírgula; "sem" = sem status
 *   responsavel           eu, sem ou o código do colaborador
 *   meus                  1 = responsável ou interessado é o usuário
 *   cliente_id, texto, cadastro_inicial, cadastro_final (data de cadastro, como o Resumo do desktop)
 */
async function filtroCarteira(req, q) {
	const u = n(req.userId);
	const conds = [];
	const erros = [];
	const aplicados = {};
	const empresa = n(q.empresa || q.filial);
	if (empresa) {
		if (!(await filiais.liberada(req, empresa))) return { naoLiberada: true };
		aplicados.empresa = empresa;
	}
	// Modelos de projeto ficam fora da carteira e do Resumo dos projetos
	const semModelos = await filtrosProjeto.condicaoModelo('projeto');
	if (semModelos) conds.push(semModelos);
	const ativo = q.ativo === undefined || q.ativo === '' ? 'S' : String(q.ativo);
	if (ativo === 'S' || ativo === 'N') conds.push(`IF(projeto.ATIVO = 'N', 'N', 'S') = '${ativo}'`);
	aplicados.ativo = ['S', 'N'].includes(ativo) ? ativo : 'todos';
	if (q.status !== undefined && q.status !== '') {
		const lista = String(q.status).split(',').map((s) => s.trim()).filter(Boolean);
		const codigos = lista.map(Number).filter((c) => Number.isInteger(c) && c > 0);
		const ou = [];
		if (codigos.length) ou.push(`projeto.LIG_ID_STATUS IN (${codigos.join(',')})`);
		if (lista.includes('sem')) ou.push('COALESCE(projeto.LIG_ID_STATUS, 0) = 0');
		if (!ou.length) erros.push('Status inválido.');
		else { conds.push(`(${ou.join(' OR ')})`); aplicados.status = lista; }
	}
	const resp = String(q.responsavel || '').trim();
	if (resp === 'eu') conds.push(RESP(u));
	else if (resp === 'sem') conds.push('COALESCE(projeto.LIG_ID_RESPONSAVEL, 0) = 0');
	else if (n(resp) > 0) conds.push(RESP(n(resp)));
	else if (resp && resp !== 'todos') erros.push('Responsável inválido (use eu, sem, todos ou o código do colaborador).');
	if (resp && resp !== 'todos') aplicados.responsavel = resp;
	if (SIM.includes(String(q.meus || ''))) { conds.push(`(${RESP(u)} OR ${INTER(u)})`); aplicados.meus = true; }
	if (n(q.cliente_id) > 0) conds.push(`projeto.LIG_ID_CLIENTE = ${n(q.cliente_id)}`);
	const texto = String(q.texto || '').trim();
	if (texto) {
		const exato = /^(\d+)[,.*]$/.exec(texto);
		if (exato) conds.push(`projeto.ID_PROJETO = ${n(exato[1])}`);
		else {
			const like = escapar(`%${texto}%`);
			const codigo = /^\d+$/.test(texto) ? ` OR projeto.ID_PROJETO = ${n(texto)}` : '';
			conds.push(`(projeto.DESCRICAO LIKE ${like}${codigo} OR EXISTS (SELECT 1 FROM ${PUB()}.cad_clie bc WHERE bc.CODIGO = projeto.LIG_ID_CLIENTE AND (bc.NOME LIKE ${like} OR bc.APELIDO LIKE ${like} OR bc.CIDADE LIKE ${like})) OR EXISTS (SELECT 1 FROM ${PUB()}.cad_vend bv WHERE bv.CODIGO = projeto.LIG_ID_RESPONSAVEL AND (bv.NOME LIKE ${like} OR bv.APELIDO LIKE ${like})))`);
		}
	}
	for (const [campo, op] of [['cadastro_inicial', '>='], ['cadastro_final', '<=']]) {
		if (q[campo]) {
			if (!dataValida(q[campo])) erros.push('Data de cadastro inválida (AAAA-MM-DD).');
			else conds.push(`projeto.DATA_CADASTRO ${op} '${q[campo]}'`);
		}
	}
	if (erros.length) return { erros };
	return { cond: conds.map((c) => ` AND ${c}`).join(''), empresa, aplicados };
}

// ---------- Projeto como item de lista ----------
const dataSql = (coluna, apelido) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL) ${apelido}`;
function campoItem(u, E) {
	return `projeto.ID_PROJETO codigo, TRIM(projeto.DESCRICAO) descricao, IF(projeto.ATIVO = 'N', 'N', 'S') ativo,
		NULLIF(projeto.LIG_ID_STATUS, 0) status_codigo, ${filtrosProjeto.NOME.status()} status_nome,
		(SELECT st.COR FROM ${PUB()}.cad_status st WHERE st.CODIGO = projeto.LIG_ID_STATUS AND projeto.LIG_ID_STATUS > 0) status_cor,
		NULLIF(projeto.LIG_ID_RESPONSAVEL, 0) responsavel_codigo, ${filtrosProjeto.NOME.responsavel()} responsavel_nome,
		NULLIF(projeto.LIG_ID_CLIENTE, 0) cliente_codigo, ${filtrosProjeto.NOME.cliente()} cliente_nome,
		${dataSql('projeto.DATA_INICIO_ESTIMADO', 'inicio_estimado')}, ${dataSql('projeto.DATA_FIM_ESTIMADO', 'fim_estimado')},
		${dataSql('projeto.DATA_INICIO_REAL', 'inicio_real')}, ${dataSql('projeto.DATA_FIM_REAL', 'fim_real')},
		IF(${E.atrasado}, 'S', 'N') atrasado, ${E.dias_atraso} dias_atraso, ${PAPEL(u)} papel`;
}
function item(l) {
	return {
		codigo: n(l.codigo), descricao: l.descricao, ativo: l.ativo,
		status: l.status_codigo ? { codigo: n(l.status_codigo), nome: l.status_nome || null, cor: l.status_cor === null || l.status_cor === undefined ? null : n(l.status_cor) } : null,
		responsavel: l.responsavel_codigo ? { codigo: n(l.responsavel_codigo), nome: l.responsavel_nome || null } : null,
		cliente: l.cliente_codigo ? { codigo: n(l.cliente_codigo), nome: l.cliente_nome || null } : null,
		papel: l.papel || null,
		prazos: {
			inicio_estimado: l.inicio_estimado || null, fim_estimado: l.fim_estimado || null, inicio_real: l.inicio_real || null, fim_real: l.fim_real || null,
			atrasado: l.atrasado === 'S', dias_atraso: n(l.dias_atraso),
			andamento: l.fim_real ? 'concluido' : l.inicio_real ? 'em_andamento' : 'nao_iniciado',
		},
	};
}
const variacao = (atual, anterior) => (anterior ? r2(((atual - anterior) / Math.abs(anterior)) * 100) : null);
const comparar = (l, chave, moeda = false) => {
	const atual = moeda ? r2(l[`${chave}_p`]) : n(l[`${chave}_p`]);
	const anterior = moeda ? r2(l[`${chave}_a`]) : n(l[`${chave}_a`]);
	return { valor: atual, anterior, variacao: variacao(atual, anterior) };
};
const limiteDe = (v, padrao, max) => { const x = parseInt(v, 10); return Number.isInteger(x) && x > 0 ? Math.min(x, max) : padrao; };
const somas = (cols) => cols.map((c) => `COALESCE(SUM(d.${c}), 0) ${c}`).join(', ');

/**
 * Bloco "Saúde dos projetos" da tela inicial (etapa 6, decisão 13): contagem por saúde e os 5 atrasados com mais dias de
 * atraso, no universo "Em acompanhamento" e com os demais filtros da tela. null sem as tabelas ou se a leitura falhar.
 */
async function saudeDaCarteira(req, { hoje, h, W, ITEM }) {
	try {
		if (!(await S.disponivel())) return null;
		const [ver, condPago] = await Promise.all([S.condicaoVerTarefas(req), filiais.condicao(req, 'x.FILIAL')]);
		const e = S.expressoes(hoje);
		const FROM = `FROM ${PUB()}.projeto projeto${S.juntar({ hoje, condPago })} ${W} AND ${e.em_acompanhamento}`;
		const [contagem, piores] = await Promise.all([
			consultar(`SELECT ${e.saude} situacao, COUNT(*) quantidade ${FROM} GROUP BY situacao`),
			consultar(`SELECT ${ITEM}, ${S.colunasComponentes(hoje, ver)} ${FROM} AND ${e.saude} = 'atrasado'
				ORDER BY sd_dias_atraso DESC, projeto.DATA_FIM_ESTIMADO, projeto.ID_PROJETO DESC LIMIT 5`),
		]);
		const porSituacao = Object.fromEntries(S.SITUACOES.map((s) => [s.valor, 0]));
		for (const l of contagem) if (l.situacao in porSituacao) porSituacao[l.situacao] = n(l.quantidade);
		return {
			universo: 'em_acompanhamento',
			total: Object.values(porSituacao).reduce((a, b) => a + b, 0),
			contagem: porSituacao,
			piores: piores.map((l) => {
				const r = S.classificar(S.componentes(l, h));
				return {
					...item(l), id: helper.verificarCodificarPk(n(l.codigo)),
					situacao: r.situacao, motivo: r.motivo, dias_atraso: n(l.sd_dias_atraso),
				};
			}),
		};
	} catch (erro) {
		console.error('Tela inicial de projetos: saúde indisponível:', erro && erro.message);
		return null;
	}
}

/** GET /projeto/painel — tela inicial do módulo Projetos (carteira). */
module.exports.painel = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId))) return semPermissao(res);
	try {
		const q = req.query || {};
		const per = periodo(q);
		if (per.erros) return res.status(422).json({ message: per.erros.join(' '), erros: per.erros });
		const f = await filtroCarteira(req, q);
		if (f.naoLiberada) return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você.' });
		if (f.erros) return res.status(422).json({ message: f.erros.join(' '), erros: f.erros });
		const limite = limiteDe(q.limite, 10, 50);
		const ctx = await R.contexto(req, { empresa: f.empresa });
		const u = ctx.usuario;
		const h = R.hoje();
		const hoje = R.lit(h);
		const E = cat.expressoes(hoje);
		const periodos = { atual: per, anterior: per.anterior };
		const entre = (coluna, s) => { const p = s === 'p' ? per : per.anterior; return `${coluna} BETWEEN ${R.lit(p.ini)} AND ${R.lit(p.fim)}`; };
		const BASE = `FROM ${PUB()}.projeto projeto`;
		const W = `WHERE projeto.ID_PROJETO > 0${f.cond}`;
		const FIM = R.preenchida('projeto.DATA_FIM_REAL');
		const INI = R.preenchida('projeto.DATA_INICIO_REAL');
		const ITEM = campoItem(u, E);
		const lib = (b) => !ctx[b].bloqueado;
		const derivado = {
			pagar: () => R.sqlPagar(ctx.pagar, { periodos }), receber: () => R.sqlReceber(ctx.receber, { periodos }),
			vendas: () => R.sqlVendas(ctx.vendas, { periodos }), ops: () => R.sqlOps(ctx.ops, { periodos }), atividades: () => R.sqlAtividades({ periodos }),
		};
		const JUNTAR = (b) => `${BASE} JOIN (${derivado[b]()}) d ON d.projeto = projeto.ID_PROJETO`;
		const lista = (sql) => consultar(`${sql} LIMIT ${limite}`).then((linhas) => linhas);

		const COL = {
			titulo: ['titulos', 'total', 'pago', 'valor_pagos', 'titulos_pagos', 'descontos', 'acrescimos', 'aberto', 'vencido', 'titulos_abertos', 'titulos_vencidos', 'pago_p', 'titulos_pagos_p', 'vence_p', 'pago_a', 'titulos_pagos_a', 'vence_a'],
			vendas: ['quantidade', 'valor_total', 'pedidos', 'valor_vendido', 'faturados', 'valor_faturados', 'em_aberto', 'valor_em_aberto', 'reprovados', 'valor_reprovados',
				'aprovados', 'valor_aprovados', 'baixa_manual', 'valor_baixa_manual', 'cancelados', 'notas', 'valor_faturado_nf', 'valor_faturado_nf_p', 'valor_faturado_nf_a',
				'lancados_p', 'valor_lancados_p', 'faturados_p', 'valor_faturados_p', 'lancados_a', 'valor_lancados_a', 'faturados_a', 'valor_faturados_a'],
			ops: ['total', 'abertas', 'encerradas', 'atrasadas', 'iniciadas_p', 'encerradas_p', 'iniciadas_a', 'encerradas_a'],
			atividades: ['total', 'concluidas', 'em_andamento', 'nao_iniciadas', 'vencidas', 'concluidas_p', 'concluidas_a'],
		};
		const MOV_TITULO = '(d.pago_p > 0 OR d.aberto > 0)';
		const MOV_VENDAS = '(d.quantidade > 0 OR d.lancados_p > 0)';
		const MOV_OPS = '(d.abertas > 0 OR d.iniciadas_p > 0 OR d.encerradas_p > 0)';
		// Custo estimado do planejamento ou, vazio, das atividades (decisão 13); pago = valor efetivamente pago (decisão 11)
		const CUSTO_EST = R.CUSTO_ESTIMADO_SQL();
		const ESTOURO = `${CUSTO_EST} > 0 AND d.pago > ${CUSTO_EST}`;
		const consultas = {
			projetos: consultar(`SELECT COUNT(*) total, SUM(${E.atrasado}) atrasados,
					SUM(${R.preenchida('projeto.DATA_FIM_ESTIMADO')} AND projeto.DATA_FIM_ESTIMADO >= ${hoje} AND projeto.DATA_FIM_ESTIMADO <= DATE_ADD(${hoje}, INTERVAL 30 DAY) AND NOT ${FIM}) a_vencer_30d,
					SUM(NOT ${R.preenchida('projeto.DATA_FIM_ESTIMADO')} AND NOT ${FIM}) sem_prazo,
					SUM(${FIM}) concluidos, SUM(${INI} AND NOT ${FIM}) em_andamento, SUM(NOT ${INI} AND NOT ${FIM}) nao_iniciados,
					SUM(COALESCE(projeto.LIG_ID_STATUS, 0) = 0) sem_status, SUM(COALESCE(projeto.LIG_ID_RESPONSAVEL, 0) = 0) sem_responsavel,
					SUM(NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_interessado si WHERE si.LIG_ID_PROJETO = projeto.ID_PROJETO)) sem_interessados,
					SUM(${RESP(u)} AND NOT ${INTER(u)}) meu_responsavel, SUM(${INTER(u)} AND NOT (${RESP(u)})) meu_interessado, SUM(${RESP(u)} AND ${INTER(u)}) meu_ambos,
					SUM(${entre('projeto.DATA_INICIO_REAL', 'p')}) iniciados_p, SUM(${entre('projeto.DATA_INICIO_REAL', 'a')}) iniciados_a,
					SUM(${entre('projeto.DATA_FIM_REAL', 'p')}) concluidos_p, SUM(${entre('projeto.DATA_FIM_REAL', 'a')}) concluidos_a,
					SUM(${entre('projeto.DATA_CADASTRO', 'p')}) cadastrados_p, SUM(${entre('projeto.DATA_CADASTRO', 'a')}) cadastrados_a
				${BASE} ${W}`),
			porStatus: consultar(`SELECT NULLIF(projeto.LIG_ID_STATUS, 0) codigo, ${filtrosProjeto.NOME.status()} nome,
					(SELECT st.COR FROM ${PUB()}.cad_status st WHERE st.CODIGO = projeto.LIG_ID_STATUS AND projeto.LIG_ID_STATUS > 0) cor, COUNT(*) quantidade
				${BASE} ${W} GROUP BY projeto.LIG_ID_STATUS ORDER BY quantidade DESC, nome`),
			atrasados: lista(`SELECT ${ITEM} ${BASE} ${W} AND ${E.atrasado} ORDER BY projeto.DATA_FIM_ESTIMADO, projeto.ID_PROJETO`),
			semStatus: lista(`SELECT ${ITEM} ${BASE} ${W} AND COALESCE(projeto.LIG_ID_STATUS, 0) = 0 ORDER BY projeto.ID_PROJETO DESC`),
			semResponsavel: lista(`SELECT ${ITEM} ${BASE} ${W} AND COALESCE(projeto.LIG_ID_RESPONSAVEL, 0) = 0 ORDER BY projeto.ID_PROJETO DESC`),
			semInteressados: lista(`SELECT ${ITEM} ${BASE} ${W} AND NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_interessado si WHERE si.LIG_ID_PROJETO = projeto.ID_PROJETO) ORDER BY projeto.ID_PROJETO DESC`),
			semPrazo: lista(`SELECT ${ITEM} ${BASE} ${W} AND NOT ${R.preenchida('projeto.DATA_FIM_ESTIMADO')} AND NOT ${FIM} ORDER BY projeto.ID_PROJETO DESC`),
		};
		for (const b of ['pagar', 'receber']) {
			if (!lib(b)) continue;
			const extra = b === 'pagar' ? `, SUM(${ESTOURO}) custo_estourado` : '';
			consultas[`${b}Total`] = consultar(`SELECT COUNT(*) projetos, SUM(${MOV_TITULO}) com_movimento, ${somas(COL.titulo)}${extra} ${JUNTAR(b)} ${W}`);
			consultas[`${b}Lista`] = lista(`SELECT ${ITEM}, d.* ${JUNTAR(b)} ${W} AND ${MOV_TITULO} ORDER BY d.pago_p DESC, d.vencido DESC, d.aberto DESC, projeto.ID_PROJETO DESC`);
		}
		if (lib('pagar')) consultas.estouro = lista(`SELECT ${ITEM}, d.pago, ${CUSTO_EST} custo_estimado ${JUNTAR('pagar')} ${W} AND ${ESTOURO} ORDER BY d.pago - ${CUSTO_EST} DESC`);
		if (lib('vendas')) {
			consultas.vendasTotal = consultar(`SELECT COUNT(*) projetos, SUM(${MOV_VENDAS}) com_movimento, ${somas(COL.vendas)} ${JUNTAR('vendas')} ${W}`);
			consultas.vendasLista = lista(`SELECT ${ITEM}, d.* ${JUNTAR('vendas')} ${W} AND ${MOV_VENDAS} ORDER BY d.valor_lancados_p DESC, d.valor_total - d.valor_faturados DESC, projeto.ID_PROJETO DESC`);
		}
		if (lib('ops')) {
			consultas.opsTotal = consultar(`SELECT COUNT(*) projetos, SUM(${MOV_OPS}) com_movimento, ${somas(COL.ops)} ${JUNTAR('ops')} ${W}`);
			consultas.opsLista = lista(`SELECT ${ITEM}, d.* ${JUNTAR('ops')} ${W} AND ${MOV_OPS} ORDER BY d.atrasadas DESC, d.abertas DESC, projeto.ID_PROJETO DESC`);
		}
		if (lib('atividades')) {
			consultas.atividadesTotal = consultar(`SELECT COUNT(*) projetos, SUM(d.vencidas > 0) projetos_com_vencidas, ${somas(COL.atividades)} ${JUNTAR('atividades')} ${W}`);
			consultas.atividadesLista = lista(`SELECT ${ITEM}, d.* ${JUNTAR('atividades')} ${W} AND d.vencidas > 0 ORDER BY d.vencidas DESC, projeto.ID_PROJETO DESC`);
		}
		consultas.saude = saudeDaCarteira(req, { hoje, h, W, ITEM });
		const chaves = Object.keys(consultas);
		const resultados = Object.fromEntries((await Promise.all(Object.values(consultas))).map((v, i) => [chaves[i], v]));
		const um = (k) => (resultados[k] && resultados[k][0]) || {};

		const p = um('projetos');
		const tituloHoje = (l) => ({ projetos: n(l.projetos), ...R.numerosTitulo(l) });
		const pagarT = lib('pagar') ? um('pagarTotal') : null;
		const receberT = lib('receber') ? um('receberTotal') : null;
		const vendasT = lib('vendas') ? um('vendasTotal') : null;
		const opsT = lib('ops') ? um('opsTotal') : null;
		const ativT = lib('atividades') ? um('atividadesTotal') : null;
		const listaDe = (k, total, extra) => ({ total: n(total), itens: (resultados[k] || []).map((l) => ({ ...item(l), ...(extra ? extra(l) : {}) })) });
		const titulosDoProjeto = (l) => ({
			no_periodo: r2(l.pago_p), titulos_no_periodo: n(l.titulos_pagos_p), a_vencer_no_periodo: r2(l.vence_p),
			aberto: r2(l.aberto), vencido: r2(l.vencido), realizado: r2(l.pago), total: r2(l.total),
		});

		const resposta = {
			periodo: { tipo: per.tipo, ini: per.ini, fim: per.fim, anterior: per.anterior },
			filtros: f.aplicados,
			limite,
			usuario: u,
			permissoes: Object.fromEntries(BLOCOS.map((b) => [b, lib(b)])),
			hoje: {
				data: h,
				projetos: {
					total: n(p.total), atrasados: n(p.atrasados), a_vencer_30d: n(p.a_vencer_30d), sem_prazo: n(p.sem_prazo),
					andamento: { nao_iniciado: n(p.nao_iniciados), em_andamento: n(p.em_andamento), concluido: n(p.concluidos) },
					sem_status: n(p.sem_status), sem_responsavel: n(p.sem_responsavel), sem_interessados: n(p.sem_interessados),
					meus: { total: n(p.meu_responsavel) + n(p.meu_interessado) + n(p.meu_ambos), responsavel: n(p.meu_responsavel), interessado: n(p.meu_interessado), ambos: n(p.meu_ambos) },
				},
				por_status: (resultados.porStatus || []).map((l) => ({ codigo: l.codigo ? n(l.codigo) : null, nome: l.nome || null, cor: l.cor === null || l.cor === undefined ? null : n(l.cor), quantidade: n(l.quantidade) })),
				receber: receberT ? { ...tituloHoje(receberT), so_os_seus: ctx.receber.so_os_seus } : ctx.receber,
				pagar: pagarT ? { ...tituloHoje(pagarT), custo_estourado: n(pagarT.custo_estourado) } : ctx.pagar,
				saldo: pagarT && receberT ? r2(r2(receberT.pago) - r2(pagarT.pago)) : null,
				vendas: vendasT ? { projetos: n(vendasT.projetos), ...R.numerosVendas(vendasT), so_os_seus: ctx.vendas.so_os_seus, so_produtos_do_resumo: ctx.vendas.so_produtos_do_resumo } : ctx.vendas,
				ops: opsT ? { projetos: n(opsT.projetos), ...R.numerosOps(opsT) } : ctx.ops,
				atividades: ativT ? { ...R.numerosAtividades(ativT), projetos_com_vencidas: n(ativT.projetos_com_vencidas) } : ctx.atividades,
			},
			no_periodo: {
				projetos: { iniciados: comparar(p, 'iniciados'), concluidos: comparar(p, 'concluidos'), cadastrados: comparar(p, 'cadastrados') },
				receber: receberT ? { recebido: comparar(receberT, 'pago', true), titulos: comparar(receberT, 'titulos_pagos'), a_vencer: comparar(receberT, 'vence', true) } : ctx.receber,
				pagar: pagarT ? { pago: comparar(pagarT, 'pago', true), titulos: comparar(pagarT, 'titulos_pagos'), a_vencer: comparar(pagarT, 'vence', true) } : ctx.pagar,
				vendas: vendasT ? {
					lancados: comparar(vendasT, 'lancados'), valor_lancado: comparar(vendasT, 'valor_lancados', true),
					valor_faturado_nf: comparar(vendasT, 'valor_faturado_nf', true),
					faturados: comparar(vendasT, 'faturados'), valor_faturado: comparar(vendasT, 'valor_faturados', true),
				} : ctx.vendas,
				ops: opsT ? { iniciadas: comparar(opsT, 'iniciadas'), encerradas: comparar(opsT, 'encerradas') } : ctx.ops,
				atividades: ativT ? { concluidas: comparar(ativT, 'concluidas') } : ctx.atividades,
			},
			acompanhar: {
				atrasados: listaDe('atrasados', p.atrasados),
				custo_estourado: pagarT ? listaDe('estouro', pagarT.custo_estourado, (l) => ({ custo_estimado: r2(l.custo_estimado), pago: r2(l.pago), excedente: r2(r2(l.pago) - r2(l.custo_estimado)) })) : ctx.pagar,
				atividades_vencidas: ativT ? listaDe('atividadesLista', ativT.projetos_com_vencidas, (l) => ({ atividades: R.numerosAtividades(l) })) : ctx.atividades,
				sem_status: listaDe('semStatus', p.sem_status),
				sem_responsavel: listaDe('semResponsavel', p.sem_responsavel),
				sem_interessados: listaDe('semInteressados', p.sem_interessados),
				sem_prazo: listaDe('semPrazo', p.sem_prazo),
			},
			// Etapa 6: saúde dos projetos em acompanhamento (null na base sem as tabelas das tarefas e horas)
			saude: resultados.saude || null,
			carteira: {
				recebimentos: receberT ? listaDe('receberLista', receberT.com_movimento, titulosDoProjeto) : ctx.receber,
				pagamentos: pagarT ? listaDe('pagarLista', pagarT.com_movimento, titulosDoProjeto) : ctx.pagar,
				vendas: vendasT ? listaDe('vendasLista', vendasT.com_movimento, (l) => ({
					vendas: R.numerosVendas(l), lancados_no_periodo: n(l.lancados_p), valor_lancado_no_periodo: r2(l.valor_lancados_p),
					faturados_no_periodo: n(l.faturados_p), valor_faturado_no_periodo: r2(l.valor_faturados_p),
				})) : ctx.vendas,
				ops: opsT ? listaDe('opsLista', opsT.com_movimento, (l) => ({ ops: R.numerosOps(l), iniciadas_no_periodo: n(l.iniciadas_p), encerradas_no_periodo: n(l.encerradas_p) })) : ctx.ops,
			},
		};
		res.json(resposta);
	} catch (erro) {
		console.error('Erro ao montar o painel de projetos:', erro);
		res.status(500).json({ message: 'Erro ao carregar a tela inicial de projetos.' });
	}
};

// ---------- Resumo dos projetos ----------
// Colunas numéricas somadas no rodapé (totais de todos os projetos filtrados, como o painel de totais do desktop)
const TOTAIS = ['pedidos_faturados', 'pedidos_nao_faturados', 'pedidos_total', 'vendas_total', 'vendas_faturadas', 'vendas_nao_faturadas',
	'orcamentos_abertos', 'valor_orcamentos_abertos', 'orcamentos_reprovados', 'pedidos_baixa_manual', 'faturado_nf',
	'a_pagar', 'pago', 'pagar_vencido', 'a_receber', 'recebido', 'receber_vencido', 'saldo', 'ops_abertas', 'ops_atrasadas', 'atividades_vencidas'];
// Colunas de andamento somadas no rodapé quando pedidas (etapa 6)
const TOTAIS_INDICADORES = ['horas_mes', 'tarefas_vencidas', 'marcos_vencidos'];
const MOEDA = new Set(['vendas_total', 'vendas_faturadas', 'vendas_nao_faturadas', 'valor_orcamentos_abertos', 'faturado_nf',
	'a_pagar', 'pago', 'pagar_vencido', 'a_receber', 'recebido', 'receber_vencido', 'saldo', 'custo_estimado']);

/** Linha do resumo (campos planos, para a grid e a exportação). ind: indicadores calculados; h: hoje (AAAA-MM-DD). */
function linhaResumo(l, liberados, ind = [], h = R.hoje()) {
	const it = item(l);
	const r = {
		codigo: it.codigo, descricao: it.descricao, ativo: it.ativo,
		status_codigo: it.status ? it.status.codigo : null, status_nome: it.status ? it.status.nome : null, status_cor: it.status ? it.status.cor : null,
		cliente_codigo: it.cliente ? it.cliente.codigo : null, cliente_nome: it.cliente ? it.cliente.nome : null, cliente_cidade: l.cliente_cidade || null,
		responsavel_codigo: it.responsavel ? it.responsavel.codigo : null, responsavel_nome: it.responsavel ? it.responsavel.nome : null,
		papel: it.papel, data_cadastro: l.data_cadastro || null,
		inicio_estimado: it.prazos.inicio_estimado, fim_estimado: it.prazos.fim_estimado, inicio_real: it.prazos.inicio_real, fim_real: it.prazos.fim_real,
		atrasado: it.prazos.atrasado ? 'S' : 'N', dias_atraso: it.prazos.dias_atraso, andamento: it.prazos.andamento,
		custo_estimado: l.custo_estimado === null || l.custo_estimado === undefined ? null : r2(l.custo_estimado),
		receita_estimada: l.receita_estimada === null || l.receita_estimada === undefined ? null : r2(l.receita_estimada),
	};
	for (const [k, bloco] of Object.entries(cat.BLOCO_DA_EXPRESSAO)) {
		if (!cat.blocoLiberado(liberados, bloco)) r[k] = null;
		else if (k === 'custo_estourado') r[k] = l[k] || 'N';
		else r[k] = MOEDA.has(k) ? r2(l[k]) : n(l[k]);
	}
	// Andamento (etapa 6): null quando a coluna não foi pedida
	const num = (v) => (v === null || v === undefined ? null : Number(v));
	for (const k of [...cat.INDICADORES, 'saude_nome']) r[k] = null;
	const tem = (k) => ind.includes(k);
	if (tem('saude')) { r.saude = l.saude || null; r.saude_nome = S.NOME_SITUACAO[l.saude] || null; }
	if (tem('saude_motivo') || tem('proximo_marco')) {
		const c = S.componentes(l, h);
		if (tem('saude_motivo')) {
			const s = S.classificar(c);
			r.saude_motivo = s.motivo;
			if (c.saude_sql && c.saude_sql !== s.situacao) console.error(`[Projeto] Saúde do projeto ${r.codigo} diverge entre o SQL (${c.saude_sql}) e o JS (${s.situacao}).`);
		}
		if (tem('proximo_marco')) r.proximo_marco = c.proximo_marco_titulo;
	}
	for (const k of ['fisico', 'financeiro', 'horas_mes', 'desvio_base']) if (tem(k)) r[k] = num(l[k]);
	for (const k of ['tarefas_vencidas', 'marcos_vencidos']) if (tem(k)) r[k] = n(l[k]);
	if (tem('proximo_marco_data')) r.proximo_marco_data = l.proximo_marco_data || null;
	return r;
}

/** GET /projeto/resumo_projetos — uma linha por projeto (paginada no servidor), com totais, colunas e filtro avançado. */
module.exports.resumoProjetos = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId))) return semPermissao(res);
	try {
		const q = req.query || {};
		const f = await filtroCarteira(req, q);
		if (f.naoLiberada) return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você.' });
		if (f.erros) return res.status(422).json({ message: f.erros.join(' '), erros: f.erros });
		const ctx = await R.contexto(req, { empresa: f.empresa });
		const liberados = Object.fromEntries(BLOCOS.map((b) => [b, !ctx[b].bloqueado]));
		req._blocosProjeto = liberados;
		const h = R.hoje();
		const hoje = R.lit(h);
		const E = cat.expressoes(hoje);
		const expr = (k) => (cat.blocoLiberado(liberados, cat.BLOCO_DA_EXPRESSAO[k]) ? E[k] : 'NULL');

		// Ordem: [{campo, ordem}] com a chave da coluna ou o campo da linha; padrão: código decrescente
		const catalogo = cat.colunas();
		let ordem = 'projeto.ID_PROJETO DESC';
		let ordemIndicador = null;
		try {
			let pedida = typeof q.ordem === 'string' ? JSON.parse(q.ordem || '[]') : q.ordem;
			if (pedida && !Array.isArray(pedida)) pedida = [pedida];
			const p = pedida && pedida[0];
			const chave = p && (catalogo[p.campo] ? p.campo : Object.keys(catalogo).find((k) => catalogo[k].ordem === p.campo));
			const col = chave && catalogo[chave];
			if (col && col.ordem && cat.blocoLiberado(liberados, col.bloco)) {
				const dir = String(p.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
				ordem = `\`${col.ordem}\` ${dir}, projeto.ID_PROJETO DESC`;
				if (col.indicador) ordemIndicador = chave;
			}
		} catch (e) { /* ordem inválida: a padrão */ }

		// Andamento (etapa 6, decisão 15): só as colunas pedidas (sem `colunas`, as padrão), a da ordem, e as derivadas
		// de projeto_saude só quando alguma coluna, o filtro `saude` ou o filtro avançado precisam delas
		const pedidas = q.colunas !== undefined && q.colunas !== '' ? String(q.colunas).split(',').map((c) => c.trim()) : null;
		let ind = cat.INDICADORES.filter((k) => (pedidas ? pedidas.includes(k) : catalogo[k].padrao));
		if (ordemIndicador && !ind.includes(ordemIndicador)) ind.push(ordemIndicador);
		let filtroSaude = null;
		if (q.saude !== undefined && q.saude !== '') {
			const lista = [...new Set(String(q.saude).split(',').map((s) => s.trim()).filter(Boolean))];
			const validas = S.SITUACOES.map((s) => s.valor);
			if (!lista.length || lista.some((s) => !validas.includes(s))) {
				const m = `Saúde inválida. Use: ${validas.join(', ')} (separadas por vírgula).`;
				return res.status(422).json({ message: m, erros: [m] });
			}
			filtroSaude = lista;
		}
		const usaAvancado = !!q.avancado && cat.avancadoUsaIndicador(q.avancado);
		const temTabelas = await S.disponivel();
		if (!temTabelas) {
			if (filtroSaude || usaAvancado) {
				const m = 'A saúde e os indicadores de andamento precisam das tabelas de tarefas, horas e cronograma (scripts das etapas 1 a 4 da gestão de projetos).';
				return res.status(422).json({ message: m, erros: [m] });
			}
			ind = [];
		}
		const S_E = S.expressoes(hoje);
		const IND_E = cat.indicadores(hoje);
		const precisaDerivadas = temTabelas && (ind.length > 0 || !!filtroSaude || usaAvancado);

		const juntar = [];
		if (liberados.pagar) juntar.push(`LEFT JOIN (${R.sqlPagar(ctx.pagar)}) pg ON pg.projeto = projeto.ID_PROJETO`);
		if (liberados.receber) juntar.push(`LEFT JOIN (${R.sqlReceber(ctx.receber)}) rc ON rc.projeto = projeto.ID_PROJETO`);
		if (liberados.vendas) juntar.push(`LEFT JOIN (${R.sqlVendas(ctx.vendas)}) vd ON vd.projeto = projeto.ID_PROJETO`);
		if (liberados.ops) juntar.push(`LEFT JOIN (${R.sqlOps(ctx.ops)}) op ON op.projeto = projeto.ID_PROJETO`);
		if (liberados.atividades) juntar.push(`LEFT JOIN (${R.sqlAtividades()}) at ON at.projeto = projeto.ID_PROJETO`);
		if (precisaDerivadas) juntar.push(S.juntar({ hoje, condPago: await filiais.condicao(req, 'x.FILIAL') }));

		let where = `projeto.ID_PROJETO > 0${f.cond}`;
		if (filtroSaude) where += ` AND ${S_E.saude} IN (${filtroSaude.map((s) => `'${s}'`).join(', ')})`;
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, cat.campos(hoje), { permitido: await cat.permitido(req) });
				if (compilado.sql) where += ` AND (${sqlComValores(compilado, escapar)})`;
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const FROM = `FROM ${PUB()}.projeto projeto ${juntar.join(' ')} WHERE ${where}`;
		const totaisInd = TOTAIS_INDICADORES.filter((k) => ind.includes(k));
		const [t = {}] = await consultar(`SELECT COUNT(*) total, ${[...TOTAIS.map((k) => `SUM(${expr(k)}) ${k}`), ...totaisInd.map((k) => `SUM(${IND_E[k]}) ${k}`)].join(', ')} ${FROM}`);
		const total = n(t && t.total);
		if (q.somente_total === '1') return res.json({ total });

		// Colunas de andamento pedidas (saude com a ordem por gravidade; motivo e próximo marco pelos componentes)
		const selInd = [];
		for (const k of ind) {
			if (k === 'saude') selInd.push(`${S_E.saude} saude`, `${S_E.saude_ordem} saude_ordem`);
			else if (IND_E[k]) selInd.push(`${IND_E[k]} ${k}`);
		}
		if (ind.includes('saude_motivo') || ind.includes('proximo_marco')) selInd.push(S.colunasComponentes(hoje, await S.condicaoVerTarefas(req)));

		const limit = q.limit === undefined || q.limit === '' ? 100 : parseInt(q.limit, 10);
		const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		const pagina = limit > 0 ? ` LIMIT ${Math.min(limit, 1000)} OFFSET ${offset}` : '';
		const linhas = await consultar(`SELECT ${campoItem(n(req.userId), E)},
				${dataSql('projeto.DATA_CADASTRO', 'data_cadastro')}, ${R.CUSTO_ESTIMADO_SQL()} custo_estimado, projeto.RECE_ESTIMADO receita_estimada,
				(SELECT CONCAT(TRIM(cc.CIDADE), IF(TRIM(cc.ESTADO) <> '', CONCAT('/', TRIM(cc.ESTADO)), '')) FROM ${PUB()}.cad_clie cc WHERE cc.CODIGO = projeto.LIG_ID_CLIENTE AND projeto.LIG_ID_CLIENTE > 0) cliente_cidade,
				${Object.keys(cat.BLOCO_DA_EXPRESSAO).map((k) => `${expr(k)} ${k}`).join(', ')}${selInd.length ? `,\n\t\t\t\t${selInd.join(', ')}` : ''}
			${FROM} ORDER BY ${ordem}${pagina}`);

		const totais = { projetos: total };
		for (const k of TOTAIS) totais[k] = cat.blocoLiberado(liberados, cat.BLOCO_DA_EXPRESSAO[k]) ? (MOEDA.has(k) ? r2(t[k]) : n(t[k])) : null;
		for (const k of TOTAIS_INDICADORES) totais[k] = totaisInd.includes(k) ? (k === 'horas_mes' ? r2(t[k]) : n(t[k])) : null;
		res.json({
			total,
			data: linhas.map((l) => linhaResumo(l, liberados, ind, h)),
			totais,
			filtros: { ...f.aplicados, ...(filtroSaude ? { saude: filtroSaude } : {}) },
			indicadores: ind,
			// Blocos sem permissão: as colunas vêm null e o front mostra o cadeado com a mensagem
			bloqueios: Object.fromEntries(BLOCOS.filter((b) => !liberados[b]).map((b) => [b, ctx[b]])),
			so_os_seus: { receber: !!(ctx.receber && ctx.receber.so_os_seus), vendas: !!(ctx.vendas && ctx.vendas.so_os_seus) },
		});
	} catch (erro) {
		console.error('Erro ao montar o resumo dos projetos:', erro);
		res.status(500).json({ message: 'Erro ao carregar o resumo dos projetos.' });
	}
};

/** GET /projeto/resumo_projetos/filtros — catálogo do filtro avançado. */
module.exports.filtrosResumo = (req, res) => cat.catalogo(req, res);

module.exports._interno = { periodo, periodoAnterior, filtroCarteira, PAPEL, saudeDaCarteira };
