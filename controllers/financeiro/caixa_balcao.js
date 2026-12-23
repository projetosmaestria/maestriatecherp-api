const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const caixa = require('../../services/financeiro/caixa_balcao');
const b = require('../../services/financeiro/baixa/banco');
const filtrosCaixa = require('./caixa_balcao_filtros');
const contasAcesso = require('../../services/financeiro/contas_acesso');

/*
 * Financeiro > Resumo de caixa/balcão (permissão 155) e Movimento de caixa/balcão (156), sobre o serviço
 * services/financeiro/caixa_balcao.js. Saldos sempre calculados na hora.
 *
 * Permissões (permissoes_funcoes):
 *   155.01 Consultar · 155.02 Transferências (conta→caixa, caixa→conta, caixa→caixa) e encerramento · 155.03 Estornar o
 *   encerramento ("Reabrir" do Resumo do desktop) · 155.04 Excluir · 155.05 Ver todos os caixas (sem ela, só as sessões do usuário)
 *   156.01 Abrir/reabrir/fechar o próprio caixa · 156.02 Relatório do movimento · 156.03 Ver os saldos no movimento
 * Empresas: a empresa da sessão é a da conta do caixa (ct_mvto.FILIAL); só as liberadas ao usuário (404 nas demais).
 */

const PERMISSAO = {
	consultar: ['155.01', '155 - Resumo dos caixas', 'Consultar'],
	transferir: ['155.02', '155 - Resumo dos caixas', 'Transferências'],
	estornar: ['155.03', '155 - Resumo dos caixas', 'Reabrir'],
	excluir: ['155.04', '155 - Resumo dos caixas', 'Excluir'],
	todos: ['155.05', '155 - Resumo dos caixas', 'Visualiza Todos os Caixas'],
	movimento: ['156.01', '156 - Movimento de caixa', 'Abrir/Reabrir'],
	relatorio: ['156.02', '156 - Movimento de caixa', 'Relatório'],
	saldos: ['156.03', '156 - Movimento de caixa', 'Visualizar Saldos'],
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação';

const tem = (req, chave) => helper.verificarPermissao(PERMISSAO[chave][0], req.userId);
const ehSupervisor = (req) => !!(req.restrito || helper.ehSupervisor(req.supervisor));

function semPermissao(res, chave, acao) {
	const [codigo, item, funcao] = PERMISSAO[chave];
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${item} &gt; Marcar ${funcao} (${codigo})</small>`,
		permissao: codigo,
	});
}

/** Responde um ErroBaixa (status + mensagem + detalhes) ou 500. */
function responderErro(res, erro, contexto) {
	if (erro instanceof b.ErroBaixa) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Caixa/balcão (${contexto}):`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto} agora. Tente novamente.` });
}

const LOG = {
	tabela: 'mov_caixa', entidade: 'Caixa', // nome da tabela no log de auditoria — baixas-somente-leitura
	rotulos: {
		caixa: 'Caixa', operador: 'Operador', situacao: 'Situação', data_abertura: 'Abertura', data_fechamento: 'Fechamento',
		data_encerramento: 'Encerramento', conta_encerramento: 'Conta do encerramento', transferencia: 'Transferência',
		...Object.fromEntries(Object.entries(caixa.ESPECIES).map(([k, e]) => [`saldo_${k}`, `Saldo ${e.rotulo.toLowerCase()}`])),
	},
};

/** Sessão no formato do log de auditoria. */
function paraLog(s, saldos) {
	if (!s) return null;
	const r = {
		caixa: `${s.caixa} - ${s.caixa_nome || ''}`.trim(), operador: `${s.operador} - ${s.operador_nome || ''}`.trim(), situacao: s.situacao_nome,
		data_abertura: s.data_abertura ? `${s.data_abertura} ${s.hora_abertura || ''}`.trim() : '',
		data_fechamento: s.data_fechamento ? `${s.data_fechamento} ${s.hora_fechamento || ''}`.trim() : '',
		data_encerramento: s.data_encerramento ? `${s.data_encerramento} ${s.hora_encerramento || ''}`.trim() : '',
		conta_encerramento: Number(s.chave_conta) > 0 ? `lançamento ${s.chave_conta}` : '',
	};
	const valores = saldos || s.saldos_gravados || {};
	for (const k of Object.keys(caixa.ESPECIES)) r[`saldo_${k}`] = b.r2(valores[k]).toFixed(2);
	return r;
}

async function registrar(req, sessao, acao, antes, depois, descricao) {
	await auditoria.registrar(req, { ...LOG, registroId: sessao, acao, antes, depois, descricao });
}

// ---------------------------------------------------------------- visibilidade

/** Contas liberadas ao usuário (conta_vendedor) e da empresa liberada; supervisor: todas as das empresas liberadas. */
function contaPermitida(req) {
	return (c) => contasAcesso.visivel(req, c);
}

/**
 * Sessão que o usuário pode ver: da empresa liberada e, sem 155.05, só as dele. `proprio` = a sessão é do usuário.
 * Responde 404 (fora das empresas/visibilidade) e devolve null.
 */
async function sessaoVisivel(req, res, id, { exigirConsulta = true } = {}) {
	const codigo = Number(helper.verificarDecodificarPk(id)) || 0;
	const s = codigo ? await caixa.ler(null, codigo) : null;
	const proprio = !!s && Number(s.operador) === Number(req.userId);
	if (!s || !(await filiais.liberada(req, s.filial)) || (!proprio && !(await tem(req, 'todos')))) {
		res.status(404).json({ message: `Caixa ${id} não encontrado.` });
		return null;
	}
	if (exigirConsulta && !(await tem(req, 'consultar')) && !(proprio && (await tem(req, 'movimento')))) {
		semPermissao(res, 'consultar', 'consultar o resumo de caixa');
		return null;
	}
	return { ...s, proprio };
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'MC.CODIGO', caixa: 'C.NOME', operador: 'operador_nome', situacao: 'MC.STATUS', empresa: 'empresa',
	data_abertura: 'MC.DT_ABERTURA', data_fechamento: 'MC.DT_FECHAMENTO', data_encerramento: 'MC.DT_ENCERRAMENTO',
};
function ordenacao(param, catalogo, colunas) {
	try {
		const [o] = JSON.parse(param || '[]');
		const campo = o && (ORDENACOES[o.campo] || colunasGrid.ordemDa(catalogo, colunas, o.campo));
		const dir = String(o && o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (campo) return `${campo} ${dir}, MC.CODIGO ${dir}`;
	} catch (e) { /* ordem inválida: padrão */ }
	return 'MC.CODIGO DESC';
}

const JUNCOES = () => `
	  FROM ${b.FIN()}.mov_caixa MC
	  LEFT JOIN ${b.FIN()}.ct_mvto C ON C.CODIGO = MC.COD_CX
	  LEFT JOIN ${b.PUB()}.cad_vend V ON V.CODIGO = MC.COD_VEND
	  LEFT JOIN ${b.FIN()}.mv_conta MT ON MT.CODIGO = MC.CHAVE_CONTA AND MC.CHAVE_CONTA > 0
	  LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = C.FILIAL`;

/** Filtros da listagem (e dos relatórios de saldos/tipo de recebimento): { onde, valores, descricao }. */
async function filtrosDaListagem(req) {
	const q = req.query;
	const filtros = ['MC.STATUS IN (\'A\', \'F\', \'E\')'];
	const valores = {};
	const descricao = [];
	const cond = await filiais.condicao(req, 'C.FILIAL');
	if (cond) filtros.push(`(1 = 1${cond})`);
	if (!(await tem(req, 'todos'))) { filtros.push('MC.COD_VEND = :usuarioLogado'); valores.usuarioLogado = Number(req.userId) || 0; }
	const situacoes = String(q.situacao || '').toUpperCase().split(',').map((x) => x.trim()).filter((x) => caixa.SITUACOES[x]);
	if (situacoes.length) { filtros.push('MC.STATUS IN (:situacoes)'); valores.situacoes = situacoes; descricao.push(`Situação: ${situacoes.map((x) => caixa.SITUACOES[x]).join(', ')}`); }
	const colunaData = { abertura: 'MC.DT_ABERTURA', fechamento: 'MC.DT_FECHAMENTO', encerramento: 'MC.DT_ENCERRAMENTO' }[String(q.tipo_data || 'abertura')] || 'MC.DT_ABERTURA';
	const ini = b.dataValida(q.data_inicial);
	const fim = b.dataValida(q.data_final);
	if (ini) { filtros.push(`${colunaData} >= :dataInicial`); valores.dataInicial = ini; }
	if (fim) { filtros.push(`${colunaData} <= :dataFinal`); valores.dataFinal = fim; }
	if (ini || fim) descricao.push(`${String(q.tipo_data || 'abertura').replace(/^./, (c) => c.toUpperCase())}: ${ini ? b.dataBr(ini) : '...'} a ${fim ? b.dataBr(fim) : '...'}`);
	for (const [param, coluna, rotulo] of [['filial', 'C.FILIAL', 'Empresa'], ['caixa', 'MC.COD_CX', 'Caixa'], ['operador', 'MC.COD_VEND', 'Operador']]) {
		const v = String(q[param] || '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0);
		if (v.length) { filtros.push(`${coluna} IN (:f_${param})`); valores[`f_${param}`] = v; descricao.push(`${rotulo}: ${v.join(', ')}`); }
	}
	const texto = String(q.texto || '').trim();
	if (texto) {
		valores.texto = `%${texto}%`;
		const porCodigo = /^\d+$/.test(texto) ? ' OR MC.CODIGO = :codigoTexto OR MC.COD_CX = :codigoTexto' : '';
		if (porCodigo) valores.codigoTexto = Number(texto);
		filtros.push(`(C.NOME LIKE :texto OR V.NOME LIKE :texto OR V.APELIDO LIKE :texto${porCodigo})`);
		descricao.push(`Busca: ${texto}`);
	}
	if (q.avancado) {
		const avancado = compilar(q.avancado, filtrosCaixa.campos(), { permitido: await filtrosCaixa.permitido(req) });
		if (avancado.sql) { filtros.push(avancado.sql); Object.assign(valores, avancado.repl); }
		if (q.avancado_texto) descricao.push(`Filtro avançado: ${String(q.avancado_texto).slice(0, 300)}`);
	}
	return { onde: filtros.join(' AND '), valores, descricao };
}

const SELECT_LINHA = () => `
	SELECT MC.CODIGO AS codigo, MC.COD_CX AS caixa, TRIM(C.NOME) AS caixa_nome, IFNULL(C.FILIAL, 0) AS filial,
	       COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), E.NOME_REDUZ) AS empresa,
	       MC.COD_VEND AS operador, COALESCE(NULLIF(TRIM(V.NOME), ''), TRIM(V.APELIDO)) AS operador_nome, MC.STATUS AS situacao,
	       IF(MC.DT_ABERTURA > '1900-01-01', DATE_FORMAT(MC.DT_ABERTURA, '%Y-%m-%d'), NULL) AS data_abertura, IF(MC.DT_ABERTURA > '1900-01-01', TIME_FORMAT(MC.HR_ABERTURA, '%H:%i'), NULL) AS hora_abertura,
	       IF(MC.DT_FECHAMENTO > '1900-01-01', DATE_FORMAT(MC.DT_FECHAMENTO, '%Y-%m-%d'), NULL) AS data_fechamento, IF(MC.DT_FECHAMENTO > '1900-01-01', TIME_FORMAT(MC.HR_FECHAMENTO, '%H:%i'), NULL) AS hora_fechamento,
	       IF(MC.DT_ENCERRAMENTO > '1900-01-01', DATE_FORMAT(MC.DT_ENCERRAMENTO, '%Y-%m-%d'), NULL) AS data_encerramento, IF(MC.DT_ENCERRAMENTO > '1900-01-01', TIME_FORMAT(MC.HR_ENCERRAMENTO, '%H:%i'), NULL) AS hora_encerramento,
	       IF(MC.CHAVE_CONTA > 0, MC.CHAVE_CONTA, NULL) AS chave_conta`;

/** Transferências (lançamentos T sem vínculo com título) por sessão: entrada, saída e líquido. */
async function transferenciasDas(ids) {
	if (!ids.length) return new Map();
	// Vínculos lidos por junção (não por subconsulta correlacionada): bases sem o índice de caixas_mvtos.MVTO_CAIXA
	const linhas = await b.consultar(`
		SELECT t.COD_MOVCAIXA AS sessao, SUM(IF(t.CREDITO_DEBITO = 'C', t.VALOR, 0)) AS entrada, SUM(IF(t.CREDITO_DEBITO = 'D', t.VALOR, 0)) AS saida
		  FROM ${b.FIN()}.mv_caixa t
		  LEFT JOIN (SELECT DISTINCT x.MVTO_CAIXA FROM ${b.FIN()}.caixas_mvtos x JOIN ${b.FIN()}.mv_caixa y ON y.CODIGO = x.MVTO_CAIXA
		              WHERE y.COD_MOVCAIXA IN (:ids) AND y.TIPO_RECEBIMENTO = 'T') v ON v.MVTO_CAIXA = t.CODIGO
		 WHERE t.COD_MOVCAIXA IN (:ids) AND t.TIPO_RECEBIMENTO = 'T' AND v.MVTO_CAIXA IS NULL
		 GROUP BY t.COD_MOVCAIXA`, { ids });
	return new Map(linhas.map((l) => [Number(l.sessao), { entrada: b.r2(l.entrada), saida: b.r2(l.saida), liquido: b.r2(l.entrada - l.saida) }]));
}

/** Monta as linhas com os saldos calculados (ou bloqueados) e as transferências. */
async function comSaldos(linhas, { verSaldos = true } = {}) {
	const ids = linhas.map((l) => Number(l.codigo));
	const [saldos, transf] = await Promise.all([verSaldos ? caixa.saldosExibidos(null, ids) : new Map(), transferenciasDas(ids)]);
	return linhas.map((l) => {
		// Encerrada: dinheiro já descontado do transferido no encerramento (à parte em transferido_encerramento)
		const e = saldos.get(Number(l.codigo)) || caixa.descontarEncerramento(caixa.SALDOS_ZERADOS(), 0);
		const s = e.saldos;
		const t = transf.get(Number(l.codigo)) || { entrada: 0, saida: 0, liquido: 0 };
		const extra = verSaldos
			? { saldos: s, saldo_total: caixa.totalGeral(s), ...Object.fromEntries(Object.keys(caixa.ESPECIES).map((k) => [`saldo_${k}`, s[k]])),
				transferido_encerramento: e.transferido_encerramento, dinheiro_antes_encerramento: e.dinheiro_antes_encerramento }
			: { saldos: null, saldos_bloqueados: true };
		return {
			...l, codigo: helper.verificarCodificarPk(l.codigo), situacao_nome: caixa.SITUACOES[l.situacao] || l.situacao, ...extra,
			transferencias: t.liquido, transferencias_entrada: t.entrada, transferencias_saida: t.saida,
		};
	});
}

async function permissoesDoUsuario(req) {
	const lista = await Promise.all(Object.keys(PERMISSAO).map(async (k) => [k, await tem(req, k)]));
	return Object.fromEntries(lista);
}

/**
 * GET /caixa_balcao — listagem do Resumo de caixa. Filtros: texto, situacao (A,F,E), tipo_data (abertura|fechamento|
 * encerramento) + data_inicial/data_final, filial, caixa, operador, avancado (JSON), colunas=a,b,c, ordem, offset,
 * limit (-1 = todos, exportação), somente_total=1. Responde { total, totais (por espécie, dos filtros), data, permissoes }.
 */
module.exports.index = async function (req, res) {
	try {
		if (!(await tem(req, 'consultar'))) return semPermissao(res, 'consultar', 'consultar o resumo de caixa');
		const { onde, valores, descricao } = await filtrosDaListagem(req);
		const [{ total }] = await b.consultar(`SELECT COUNT(*) AS total ${JUNCOES()} WHERE ${onde}`, valores);
		if (req.query.somente_total === '1') return res.json({ total: Number(total) });
		const catalogo = filtrosCaixa.colunas();
		const colunas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : [];
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const todos = String(req.query.limit) === '-1';
		const limit = todos ? 50000 : Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
		const linhas = await b.consultar(`${SELECT_LINHA()} ${colunasGrid.selectExtra(catalogo, colunas)} ${JUNCOES()}
			WHERE ${onde} ORDER BY ${ordenacao(req.query.ordem, catalogo, colunas)} LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });
		const subconsulta = { sql: `SELECT MC.CODIGO ${JUNCOES()} WHERE ${onde}`, repl: valores };
		const totais = req.query.sem_totais === '1' ? null : await caixa.totais(null, subconsulta);
		res.json({
			total: Number(total),
			totais: totais ? { ...totais, total: caixa.totalGeral(totais) } : null,
			filtros: descricao,
			data: await comSaldos(linhas),
			permissoes: await permissoesDoUsuario(req),
		});
	} catch (erro) {
		return responderErro(res, erro, 'listar os caixas');
	}
};

module.exports.filtros = (req, res) => filtrosCaixa.catalogo(req, res);

// ---------------------------------------------------------------- prévia e detalhe

async function contagens(sessao) {
	const [r] = await b.consultar(`
		SELECT (SELECT COUNT(*) FROM ${b.FIN()}.ct_receb WHERE COD_CAIXA = :s) AS recebimentos,
		       (SELECT IFNULL(SUM(VALOR_PAGO), 0) FROM ${b.FIN()}.ct_receb WHERE COD_CAIXA = :s) AS recebimentos_valor,
		       (SELECT IFNULL(SUM(VALOR), 0) FROM ${b.FIN()}.ct_receb WHERE COD_CAIXA = :s AND IFNULL(VALOR_PAGO, 0) = 0) AS a_prazo,
		       (SELECT COUNT(*) FROM ${b.FIN()}.ct_pagar WHERE COD_CAIXA = :s) AS pagamentos,
		       (SELECT IFNULL(SUM(VALOR_PAGO), 0) FROM ${b.FIN()}.ct_pagar WHERE COD_CAIXA = :s) AS pagamentos_valor,
		       (SELECT COUNT(*) FROM ${b.FIN()}.mv_caixa WHERE COD_MOVCAIXA = :s) AS lancamentos,
		       (SELECT COUNT(*) FROM ${b.PRI()}.cad_nf WHERE COD_CAIXA = :s) AS faturamentos,
		       (SELECT IFNULL(SUM(TOTAL_NF), 0) FROM ${b.PRI()}.cad_nf WHERE COD_CAIXA = :s) AS faturamentos_valor`, { s: Number(sessao) });
	return {
		recebimentos: Number(r.recebimentos), recebimentos_valor: b.r2(r.recebimentos_valor), saldo_a_prazo: b.r2(r.a_prazo),
		pagamentos: Number(r.pagamentos), pagamentos_valor: b.r2(r.pagamentos_valor), lancamentos: Number(r.lancamentos),
		faturamentos: Number(r.faturamentos), faturamentos_valor: b.r2(r.faturamentos_valor),
	};
}

/** Ações possíveis na sessão (situação + permissão), para a tela habilitar os botões; a API confere de novo. */
async function acoesDa(req, s) {
	const p = await permissoesDoUsuario(req);
	const dono = Number(s.operador) === Number(req.userId);
	return {
		transferir_conta_para_caixa: s.situacao === 'A' && p.transferir,
		transferir_caixa_para_conta: s.situacao === 'A' && p.transferir,
		transferir_caixa_para_caixa: s.situacao === 'A' && (p.transferir || (dono && p.movimento)),
		encerrar: s.situacao === 'F' && p.transferir,
		estornar_encerramento: s.situacao === 'E' && p.estornar,
		excluir: p.excluir,
		fechar: s.situacao === 'A' && p.movimento && (dono || ehSupervisor(req)),
		reabrir: s.situacao === 'F' && p.movimento && (dono || ehSupervisor(req)),
	};
}

/**
 * Campos do encerramento ao lado dos saldos exibidos (o dinheiro da sessão encerrada já vem descontado):
 * transferido_encerramento (0 sem encerramento com transferência) e dinheiro_antes_encerramento (o que o desktop mostra).
 */
function encerramentoExibido(exib) {
	return exib ? { transferido_encerramento: exib.transferido_encerramento, dinheiro_antes_encerramento: exib.dinheiro_antes_encerramento } : {};
}

/** Saldos visíveis: com 155.01 (Resumo) ou, no próprio caixa, com 156.03. */
async function podeVerSaldos(req, s) {
	return (await tem(req, 'consultar')) || (s.proprio && (await tem(req, 'saldos')));
}

/** GET /caixa_balcao/:id/resumo — prévia (painel lateral). */
module.exports.resumo = async function (req, res) {
	try {
		const s = await sessaoVisivel(req, res, req.params.id);
		if (!s) return;
		const ver = await podeVerSaldos(req, s);
		const exib = ver ? await caixa.saldosExibidosDaSessao(null, s.id) : null;
		const saldos = exib && exib.saldos;
		const encerramento = Number(s.chave_conta) > 0 ? (await b.consultar(`
			SELECT mv.CONTA AS conta, TRIM(ct.NOME) AS conta_nome, mv.VALOR AS valor, mv.CREDITO_DEBITO AS tipo, DATE_FORMAT(mv.DATA_MVTO, '%Y-%m-%d') AS data,
			       CONVERT(mv.HISTORICO USING utf8) AS historico
			  FROM ${b.FIN()}.mv_conta mv LEFT JOIN ${b.FIN()}.ct_mvto ct ON ct.CODIGO = mv.CONTA WHERE mv.CODIGO = :id`, { id: s.chave_conta }))[0] || null : null;
		const [transf] = [...(await transferenciasDas([s.id])).values()];
		res.json({
			...s, codigo: helper.verificarCodificarPk(s.id),
			saldos: ver ? saldos : { bloqueado: true, mensagem: 'Os saldos do caixa exigem a permissão Visualizar Saldos (156.03) ou Consultar o resumo (155.01).' },
			saldo_total: ver ? caixa.totalGeral(saldos) : null,
			...encerramentoExibido(exib),
			transferencias: transf || { entrada: 0, saida: 0, liquido: 0 },
			encerramento: encerramento && { ...encerramento, valor: b.r2(encerramento.valor) },
			contagens: await contagens(s.id),
			acoes: await acoesDa(req, s),
		});
	} catch (erro) {
		return responderErro(res, erro, 'carregar o resumo do caixa');
	}
};

const SQL_TITULOS = (tipo) => {
	const pessoa = tipo === 'R'
		? `r.CLIENTE AS pessoa, (SELECT TRIM(c.NOME) FROM ${b.PUB()}.cad_clie c WHERE c.CODIGO = r.CLIENTE) AS pessoa_nome`
		: `r.FORNECEDOR AS pessoa, (SELECT COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) FROM ${b.PUB()}.cad_forn f WHERE f.CODIGO = r.FORNECEDOR) AS pessoa_nome`;
	return `
		SELECT r.CODIGO AS codigo, r.FILIAL AS filial, TRIM(r.DOCUMENTO) AS documento, ${pessoa}, r.VALOR AS valor, IFNULL(r.VALOR_PAGO, 0) AS valor_pago,
		       IFNULL(r.DESCONTO, 0) AS desconto, IFNULL(r.JUROS, 0) AS juros, IFNULL(r.VALOR_MULTA, 0) AS multa,
		       IF(r.VENCIMENTO > '1900-01-01', DATE_FORMAT(r.VENCIMENTO, '%Y-%m-%d'), NULL) AS vencimento,
		       IF(r.DATA_LANCAMENTO > '1900-01-01', DATE_FORMAT(r.DATA_LANCAMENTO, '%Y-%m-%d'), NULL) AS data_lancamento,
		       IF(r.DATA_PGTO > '1900-01-01', DATE_FORMAT(r.DATA_PGTO, '%Y-%m-%d'), NULL) AS data_pagamento,
		       IF(r.PARCIAL = 'S', 'S', 'N') AS parcial, IF(r.DATA_LANCAMENTO = r.DATA_PGTO, 'S', 'N') AS a_vista,
		       r.CENTRO_CUSTO AS plano, (SELECT TRIM(p.NOME) FROM ${b.PRI()}.plano_financeiro p WHERE p.CODIGO = r.CENTRO_CUSTO) AS plano_nome
		  FROM ${b.FIN()}.${tipo === 'R' ? 'ct_receb' : 'ct_pagar'} r
		 WHERE r.COD_CAIXA = :s ORDER BY r.CODIGO LIMIT 2000`;
};

/** Lançamentos de caixa ligados aos títulos (detalhes da baixa de cada título). */
async function detalhesDaBaixa(tipo, codigos) {
	if (!codigos.length) return new Map();
	const linhas = await b.consultar(`
		SELECT x.CT_PAGAR_RECEB AS titulo, mv.CODIGO AS lancamento, mv.TIPO_RECEBIMENTO AS tipo, mv.CREDITO_DEBITO AS cd, mv.VALOR AS valor, x.COD_BAIXA AS cod_baixa
		  FROM ${b.FIN()}.caixas_mvtos x JOIN ${b.FIN()}.mv_caixa mv ON mv.CODIGO = x.MVTO_CAIXA
		 WHERE x.PAGAR_RECEB = :tipo AND x.CT_PAGAR_RECEB IN (:codigos) ORDER BY mv.CODIGO`, { tipo, codigos });
	const mapa = new Map();
	for (const l of linhas) {
		if (!mapa.has(Number(l.titulo))) mapa.set(Number(l.titulo), []);
		mapa.get(Number(l.titulo)).push({ lancamento: l.lancamento, tipo: l.tipo, tipo_nome: caixa.TIPOS_LANCAMENTO[l.tipo] || l.tipo, credito_debito: l.cd, valor: b.r2(l.valor), cod_baixa: l.cod_baixa });
	}
	return mapa;
}

/** Seções do caixa (detalhe e relatórios). */
async function secoes(s) {
	const id = s.id;
	const [recebimentos, pagamentos, lancamentos, chequesRecebidos, chequesEmitidos, cartoesTotais, cartoes, faturamentos, chequesUsados] = await Promise.all([
		b.consultar(SQL_TITULOS('R'), { s: id }),
		b.consultar(SQL_TITULOS('P'), { s: id }),
		b.consultar(`
			SELECT mv.CODIGO AS codigo, mv.TIPO_RECEBIMENTO AS tipo, mv.CREDITO_DEBITO AS credito_debito, mv.VALOR AS valor,
			       CONVERT(mv.HISTORICO USING utf8) AS historico, NULLIF(mv.ID_CONTA_PIX, 0) AS conta_pix
			  FROM ${b.FIN()}.mv_caixa mv WHERE mv.COD_MOVCAIXA = :s ORDER BY mv.CODIGO LIMIT 5000`, { s: id }),
		b.consultar(`
			SELECT DISTINCT CH.CODIGO AS codigo, TRIM(CH.NUM_CHEQUE) AS numero, CH.BANCO AS banco, TRIM(CH.AGENCIA) AS agencia, TRIM(CH.CONTA) AS conta,
			       CH.VALOR AS valor, TRIM(CH.EMITENTE) AS emitente, IF(CH.VENCIMENTO > '1900-01-01', DATE_FORMAT(CH.VENCIMENTO, '%Y-%m-%d'), NULL) AS vencimento,
			       IF(CC.PAGAR_RECEB = 'P', 'Pagamento', 'Recebimento') AS utilizado, 'baixa' AS origem
			  FROM ${b.FIN()}.mv_caixa MV
			  JOIN ${b.FIN()}.caixas_mvtos CM ON CM.MVTO_CAIXA = MV.CODIGO
			  JOIN ${b.FIN()}.contas_cheques CC ON CC.CT_PAGAR_RECEB = CM.CT_PAGAR_RECEB AND CC.EMIT_RECEB = 'R'
			  JOIN ${b.FIN()}.cheques CH ON CH.CODIGO = CC.CHEQ_EMIT_RECEB
			 WHERE MV.COD_MOVCAIXA = :s AND MV.TIPO_RECEBIMENTO = 'R'
			UNION
			SELECT h.CODIGO, TRIM(h.NUM_CHEQUE), h.BANCO, TRIM(h.AGENCIA), TRIM(h.CONTA), h.VALOR, TRIM(h.EMITENTE),
			       IF(h.VENCIMENTO > '1900-01-01', DATE_FORMAT(h.VENCIMENTO, '%Y-%m-%d'), NULL), h.SITUACAO, 'manual'
			  FROM ${b.FIN()}.cheques h WHERE h.COD_CAIXA = :s AND h.SITUACAO <> 'P'`, { s: id }),
		b.consultar(`
			SELECT DISTINCT C.CODIGO AS codigo, TRIM(C.NUM_CHEQUE) AS numero, CT.BANCO AS banco, TRIM(CT.AGENCIA) AS agencia, TRIM(CT.CONTA) AS conta,
			       C.VALOR AS valor, TRIM(CT.NOME) AS conta_nome, IF(C.VENCIMENTO > '1900-01-01', DATE_FORMAT(C.VENCIMENTO, '%Y-%m-%d'), NULL) AS vencimento,
			       IF(CC.PAGAR_RECEB = 'P', 'Pagamento', 'Recebimento') AS utilizado
			  FROM ${b.FIN()}.mv_caixa MV
			  JOIN ${b.FIN()}.caixas_mvtos CM ON CM.MVTO_CAIXA = MV.CODIGO
			  JOIN ${b.FIN()}.contas_cheques CC ON CC.CT_PAGAR_RECEB = CM.CT_PAGAR_RECEB AND CC.EMIT_RECEB = 'E'
			  JOIN ${b.FIN()}.che_emit C ON C.CODIGO = CC.CHEQ_EMIT_RECEB
			  LEFT JOIN ${b.FIN()}.ct_mvto CT ON CT.CODIGO = C.CONTA
			 WHERE MV.COD_MOVCAIXA = :s AND MV.TIPO_RECEBIMENTO = 'E'`, { s: id }),
		b.consultar(`
			SELECT IFNULL(SUM(IF(CA.TIPO_CAR = 'D', C.VALOR_BRUTO, 0)), 0) AS debito, IFNULL(SUM(IF(CA.TIPO_FIN = 'A', C.VALOR_BRUTO, 0)), 0) AS adm,
			       IFNULL(SUM(IF(CA.TIPO_FIN = 'L', C.VALOR_BRUTO, 0)), 0) AS loja
			  FROM ${b.FIN()}.cartao_mvtos C LEFT JOIN ${b.FIN()}.ct_cartao CA ON CA.CARTAO = C.CARTAO AND CA.CONTA = C.CONTA
			 WHERE C.CODIGO IN (SELECT CC.CARTAO FROM ${b.FIN()}.mv_caixa MV
			                      JOIN ${b.FIN()}.caixas_mvtos CM ON CM.MVTO_CAIXA = MV.CODIGO AND CM.PAGAR_RECEB = 'R'
			                      JOIN ${b.FIN()}.contas_cartoes CC ON CC.CT_RECEB = CM.CT_PAGAR_RECEB
			                      LEFT JOIN ${b.FIN()}.ct_receb CR ON CR.CODIGO = CM.CT_PAGAR_RECEB
			                     WHERE MV.COD_MOVCAIXA = :s AND MV.TIPO_RECEBIMENTO = 'C' AND IFNULL(CR.AGRUP_DESTINO, 0) = 0)`, { s: id }),
		b.consultar(`
			SELECT TRIM(CT.NOME) AS conta, TRIM(CA.NOME) AS cartao, SUM(C.VALOR_BRUTO) AS total, COUNT(C.CODIGO) AS parcelas
			  FROM ${b.FIN()}.cartao_mvtos C LEFT JOIN ${b.FIN()}.ct_mvto CT ON CT.CODIGO = C.CONTA
			  LEFT JOIN ${b.FIN()}.ct_cartao CA ON CA.CARTAO = C.CARTAO AND CA.CONTA = C.CONTA
			 WHERE C.CODIGO IN (SELECT CC.CARTAO FROM ${b.FIN()}.mv_caixa MV
			                      JOIN ${b.FIN()}.caixas_mvtos CM ON CM.MVTO_CAIXA = MV.CODIGO AND CM.PAGAR_RECEB = 'R'
			                      JOIN ${b.FIN()}.contas_cartoes CC ON CC.CT_RECEB = CM.CT_PAGAR_RECEB
			                      LEFT JOIN ${b.FIN()}.ct_receb CR ON CR.CODIGO = CM.CT_PAGAR_RECEB
			                     WHERE MV.COD_MOVCAIXA = :s AND MV.TIPO_RECEBIMENTO = 'C' AND IFNULL(CR.AGRUP_DESTINO, 0) = 0)
			 GROUP BY C.CONTA, C.CARTAO, CT.NOME, CA.NOME ORDER BY CT.NOME, CA.NOME`, { s: id }),
		b.consultar(`
			SELECT CN.CODIGO AS codigo, CN.FILIAL AS filial, CN.NUMERO_NF AS numero, TRIM(SE.NOME) AS serie, t.ENT_SAI AS entrada_saida,
			       IF(CN.DATA_EMISSAO > '1900-01-01', DATE_FORMAT(CN.DATA_EMISSAO, '%Y-%m-%d'), NULL) AS data_emissao,
			       IF(CN.DATA_SAIDA_ENTRADA > '1900-01-01', DATE_FORMAT(CN.DATA_SAIDA_ENTRADA, '%Y-%m-%d'), NULL) AS data_saida_entrada,
			       CN.CFOP AS cfop, CN.TOTAL_NF AS total, TRIM(pg.DESCRICAO) AS forma_pagamento, TRIM(t.NOME) AS transacao,
			       CN.VEND1 AS vendedor, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) AS vendedor_nome,
			       CN.CLI_FOR AS cli_for, CN.CODIGO_CLI_FOR AS pessoa, IF(CN.CLI_FOR = 'C', TRIM(c.NOME), TRIM(f.RAZAO_SOCIAL)) AS pessoa_nome
			  FROM ${b.PRI()}.cad_nf CN
			  LEFT JOIN ${b.PRI()}.transacoes t ON t.FILIAL = CN.FILIAL AND t.CODIGO = CN.TRANSACAO
			  LEFT JOIN ${b.PRI()}.series SE ON SE.FILIAL = CN.FILIAL AND SE.CODIGO = CN.SERIE
			  LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = CN.VEND1
			  LEFT JOIN ${b.PUB()}.cad_fpgt pg ON pg.CODIGO = CN.FORMA_PAGAMENTO
			  LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = CN.CODIGO_CLI_FOR AND CN.CLI_FOR = 'C'
			  LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = CN.CODIGO_CLI_FOR AND CN.CLI_FOR = 'F'
			 WHERE CN.COD_CAIXA = :s ORDER BY t.ENT_SAI, CN.VEND1, CN.DATA_EMISSAO LIMIT 2000`, { s: id }),
		// Cheques recebidos neste caixa e já usados em pagamentos (relatório "Simples" do desktop)
		b.consultar(`
			SELECT h.CODIGO AS codigo, TRIM(h.NUM_CHEQUE) AS numero, h.BANCO AS banco, TRIM(h.AGENCIA) AS agencia, TRIM(h.CONTA) AS conta, h.VALOR AS valor, TRIM(h.EMITENTE) AS emitente,
			       IF(h.VENCIMENTO > '1900-01-01', DATE_FORMAT(h.VENCIMENTO, '%Y-%m-%d'), NULL) AS vencimento, TRIM(f.RAZAO_SOCIAL) AS fornecedor
			  FROM ${b.FIN()}.cheques h LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = h.FORNEC_PAGO AND h.FORNEC_PAGO > 0
			 WHERE h.COD_CAIXA = :s AND h.SITUACAO = 'P' ORDER BY h.VENCIMENTO, h.CODIGO`, { s: id }),
	]);
	const [detR, detP, vinculos] = await Promise.all([
		detalhesDaBaixa('R', recebimentos.map((r) => r.codigo)), detalhesDaBaixa('P', pagamentos.map((r) => r.codigo)),
		b.consultar(`SELECT x.MVTO_CAIXA AS lancamento, x.PAGAR_RECEB AS tipo, x.CT_PAGAR_RECEB AS codigo FROM ${b.FIN()}.caixas_mvtos x
			JOIN ${b.FIN()}.mv_caixa y ON y.CODIGO = x.MVTO_CAIXA WHERE y.COD_MOVCAIXA = :s`, { s: id }),
	]);
	const titulosDoLancamento = new Map();
	for (const v of vinculos) {
		if (!titulosDoLancamento.has(Number(v.lancamento))) titulosDoLancamento.set(Number(v.lancamento), []);
		titulosDoLancamento.get(Number(v.lancamento)).push({ tipo: v.tipo, codigo: Number(v.codigo) });
	}
	const titulos = (lista, det) => lista.map((r) => ({
		...r, valor: b.r2(r.valor), valor_pago: b.r2(r.valor_pago), desconto: b.r2(r.desconto), juros: b.r2(r.juros), multa: b.r2(r.multa),
		detalhes: det.get(Number(r.codigo)) || [],
	}));
	const [ct] = cartoesTotais;
	return {
		recebimentos: titulos(recebimentos, detR),
		pagamentos: titulos(pagamentos, detP),
		lancamentos: lancamentos.map((l) => ({
			...l, valor: b.r2(l.valor), tipo_nome: caixa.TIPOS_LANCAMENTO[l.tipo] || l.tipo,
			titulos: titulosDoLancamento.get(Number(l.codigo)) || [],
			transferencia: l.tipo === 'T' && !titulosDoLancamento.has(Number(l.codigo)),
		})),
		cheques_recebidos: chequesRecebidos.map((c) => ({ ...c, valor: b.r2(c.valor) })),
		cheques_emitidos: chequesEmitidos.map((c) => ({ ...c, valor: b.r2(c.valor) })),
		cheques_usados: chequesUsados.map((c) => ({ ...c, valor: b.r2(c.valor) })),
		cartoes: { debito: b.r2(ct && ct.debito), credito_loja: b.r2(ct && ct.loja), credito_adm: b.r2(ct && ct.adm), por_cartao: cartoes.map((c) => ({ ...c, total: b.r2(c.total), parcelas: Number(c.parcelas) })) },
		faturamentos: faturamentos.map((f) => ({ ...f, total: b.r2(f.total) })),
	};
}

/** GET /caixa_balcao/:id — sessão com saldos e as seções (recebimentos, pagamentos, lançamentos, cheques, cartões, faturamentos). */
module.exports.read = async function (req, res) {
	try {
		const s = await sessaoVisivel(req, res, req.params.id);
		if (!s) return;
		const ver = await podeVerSaldos(req, s);
		const exib = ver ? await caixa.saldosExibidosDaSessao(null, s.id) : null;
		const saldos = exib && exib.saldos;
		res.json({
			sessao: { ...s, codigo: helper.verificarCodificarPk(s.id) },
			saldos: ver ? saldos : { bloqueado: true, mensagem: 'Os saldos do caixa exigem a permissão Visualizar Saldos (156.03) ou Consultar o resumo (155.01).' },
			saldo_total: ver ? caixa.totalGeral(saldos) : null,
			...encerramentoExibido(exib),
			contagens: await contagens(s.id),
			...(await secoes(s)),
			acoes: await acoesDa(req, s),
		});
	} catch (erro) {
		return responderErro(res, erro, 'carregar o caixa');
	}
};

// ---------------------------------------------------------------- relatórios

/** Créditos de cliente e de fornecedor por pessoa (relatório simplificado do desktop). */
async function creditosPorPessoa(sessao) {
	const linhas = await b.consultar(`
		SELECT CM.PAGAR_RECEB AS tipo, IF(CM.PAGAR_RECEB = 'R', CR.CLIENTE, CP.FORNECEDOR) AS pessoa,
		       IF(CM.PAGAR_RECEB = 'R', (SELECT TRIM(c.NOME) FROM ${b.PUB()}.cad_clie c WHERE c.CODIGO = CR.CLIENTE),
		          (SELECT TRIM(f.RAZAO_SOCIAL) FROM ${b.PUB()}.cad_forn f WHERE f.CODIGO = CP.FORNECEDOR)) AS nome,
		       SUM(IF(MV.CREDITO_DEBITO = 'C', MV.VALOR, 0)) AS credito, SUM(IF(MV.CREDITO_DEBITO = 'D', MV.VALOR, 0)) AS debito
		  FROM ${b.FIN()}.mv_caixa MV
		  JOIN ${b.FIN()}.caixas_mvtos CM ON CM.MVTO_CAIXA = MV.CODIGO
		  LEFT JOIN ${b.FIN()}.ct_receb CR ON CR.CODIGO = CM.CT_PAGAR_RECEB AND CM.PAGAR_RECEB = 'R'
		  LEFT JOIN ${b.FIN()}.ct_pagar CP ON CP.CODIGO = CM.CT_PAGAR_RECEB AND CM.PAGAR_RECEB = 'P'
		 WHERE MV.COD_MOVCAIXA = :s AND MV.TIPO_RECEBIMENTO IN ('F', 'T')
		 GROUP BY CM.PAGAR_RECEB, pessoa, nome ORDER BY nome`, { s: Number(sessao) });
	const mapear = (l) => ({ codigo: l.pessoa, nome: l.nome, credito: b.r2(l.credito), debito: b.r2(l.debito), saldo: b.r2(l.credito - l.debito) });
	return { clientes: linhas.filter((l) => l.tipo === 'R').map(mapear), fornecedores: linhas.filter((l) => l.tipo === 'P').map(mapear) };
}

/** Resumo por tipo de lançamento (crédito e débito de cada espécie). */
async function resumoPorTipo(sessao) {
	const linhas = await b.consultar(`SELECT TIPO_RECEBIMENTO AS tipo, SUM(IF(CREDITO_DEBITO = 'C', VALOR, 0)) AS credito, SUM(IF(CREDITO_DEBITO = 'D', VALOR, 0)) AS debito
		FROM ${b.FIN()}.mv_caixa WHERE COD_MOVCAIXA = :s GROUP BY TIPO_RECEBIMENTO ORDER BY TIPO_RECEBIMENTO`, { s: Number(sessao) });
	return linhas.map((l) => ({ tipo: l.tipo, tipo_nome: caixa.TIPOS_LANCAMENTO[l.tipo] || l.tipo, credito: b.r2(l.credito), debito: b.r2(l.debito) }));
}

async function empresaDa(filial) {
	const [e] = await b.consultar(`SELECT FILIAL AS filial, TRIM(RAZAO_SOCIAL) AS razao_social, TRIM(NOME_FANTASIA) AS nome_fantasia, CNPJ AS cnpj,
		TRIM(ENDERECO) AS endereco, TRIM(CIDADE) AS cidade, ESTADO AS uf FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: Number(filial) || 0 });
	return e || null;
}

/**
 * GET /caixa_balcao/:id/relatorio — dados dos relatórios de um caixa: detalhado, simplificado e recibo de resumo em
 * 80 colunas (o front gera o PDF). Do Resumo (155.01) ou do próprio caixa no Movimento (156.02).
 */
module.exports.relatorio = async function (req, res) {
	try {
		const s = await sessaoVisivel(req, res, req.params.id, { exigirConsulta: false });
		if (!s) return;
		if (!(await tem(req, 'consultar')) && !(s.proprio && (await tem(req, 'relatorio')))) return semPermissao(res, 'relatorio', 'emitir o relatório do caixa');
		const ver = await podeVerSaldos(req, s) || (s.proprio && (await tem(req, 'relatorio')));
		const exib = ver ? await caixa.saldosExibidosDaSessao(null, s.id) : null;
		const saldos = exib && exib.saldos;
		const { data, hora } = b.agora();
		res.json({
			emitido_em: `${data} ${hora}`, empresa: await empresaDa(s.filial),
			sessao: { ...s, codigo: helper.verificarCodificarPk(s.id) },
			saldos, saldo_total: saldos ? caixa.totalGeral(saldos) : null, ...encerramentoExibido(exib),
			contagens: await contagens(s.id),
			resumo_por_tipo: await resumoPorTipo(s.id),
			creditos_por_pessoa: await creditosPorPessoa(s.id),
			transferencias: [...(await transferenciasDas([s.id])).values()][0] || { entrada: 0, saida: 0, liquido: 0 },
			...(await secoes(s)),
		});
	} catch (erro) {
		return responderErro(res, erro, 'montar o relatório do caixa');
	}
};

/**
 * Operações de cartão recebidas no caixa, como o resumo da maquininha: as parcelas (cartao_mvtos) dos títulos baixados
 * com cartão na sessão (mesma ligação do relatório detalhado, sem os títulos agrupados), juntadas em operações pelo NSU
 * e autorização (sem eles, pelos títulos e pela data) e agrupadas por cartão/bandeira de cada conta (maquininha).
 */
async function operacoesDeCartao(sessao) {
	const linhas = await b.consultar(`
		SELECT C.CODIGO AS codigo, C.CONTA AS conta, TRIM(CT.NOME) AS conta_nome, C.CARTAO AS cartao, TRIM(CA.NOME) AS cartao_nome,
		       CA.TIPO_CAR AS tipo, CA.TIPO_FIN AS financiamento, C.PARCELA AS parcela, C.VALOR_BRUTO AS valor, IF(C.DATA_LANCAMENTO > '1900-01-01', DATE_FORMAT(C.DATA_LANCAMENTO, '%Y-%m-%d'), NULL) AS data,
		       TRIM(IFNULL(C.DOC_CARTAO, '')) AS nsu, TRIM(IFNULL(C.AUTORIZACAO_CARTAO, '')) AS autorizacao,
		       CR.CODIGO AS titulo, TRIM(CR.DOCUMENTO) AS documento, CR.CLIENTE AS cliente,
		       (SELECT TRIM(cl.NOME) FROM ${b.PUB()}.cad_clie cl WHERE cl.CODIGO = CR.CLIENTE) AS cliente_nome
		  FROM ${b.FIN()}.mv_caixa MV
		  JOIN ${b.FIN()}.caixas_mvtos CM ON CM.MVTO_CAIXA = MV.CODIGO AND CM.PAGAR_RECEB = 'R'
		  JOIN ${b.FIN()}.contas_cartoes CC ON CC.CT_RECEB = CM.CT_PAGAR_RECEB
		  JOIN ${b.FIN()}.cartao_mvtos C ON C.CODIGO = CC.CARTAO
		  LEFT JOIN ${b.FIN()}.ct_receb CR ON CR.CODIGO = CM.CT_PAGAR_RECEB
		  LEFT JOIN ${b.FIN()}.ct_mvto CT ON CT.CODIGO = C.CONTA
		  LEFT JOIN ${b.FIN()}.ct_cartao CA ON CA.CARTAO = C.CARTAO AND CA.CONTA = C.CONTA
		 WHERE MV.COD_MOVCAIXA = :s AND MV.TIPO_RECEBIMENTO = 'C' AND IFNULL(CR.AGRUP_DESTINO, 0) = 0
		 ORDER BY C.DATA_LANCAMENTO, C.CODIGO LIMIT 20000`, { s: sessao });

	// Uma parcela pode aparecer mais de uma vez (título com vários lançamentos de cartão): conta uma vez só
	const parcelas = new Map();
	for (const l of linhas) {
		const p = parcelas.get(Number(l.codigo)) || { ...l, titulos: [] };
		if (l.titulo && !p.titulos.some((t) => t.codigo === Number(l.titulo))) {
			p.titulos.push({ codigo: Number(l.titulo), documento: l.documento || '', cliente: Number(l.cliente) || null, cliente_nome: l.cliente_nome || '' });
		}
		parcelas.set(Number(l.codigo), p);
	}

	// Operação = parcelas com o mesmo NSU/autorização. Sem eles: débito e crédito da administradora gravam uma linha por
	// operação (services/financeiro/baixa/cartao.js, parcelas()); o crédito loja grava uma linha por parcela (1..N, em
	// sequência), então uma operação nova começa na parcela 1.
	const operacoes = new Map();
	const loja = (p) => p.tipo !== 'D' && p.financiamento === 'L';
	const abertas = new Map();
	for (const p of [...parcelas.values()].sort((x, y) => Number(x.codigo) - Number(y.codigo))) {
		let chave;
		if (p.nsu !== '' || p.autorizacao !== '') chave = `${p.conta}|${p.cartao}|${p.nsu}|${p.autorizacao}`;
		else if (!loja(p)) chave = `linha|${p.codigo}`;
		else {
			const grupo = `${p.conta}|${p.cartao}|${p.data}|${p.titulos.map((t) => t.codigo).sort().join(',')}`;
			if (Number(p.parcela) <= 1 || !abertas.has(grupo)) abertas.set(grupo, `loja|${p.codigo}`);
			chave = abertas.get(grupo);
		}
		let o = operacoes.get(chave);
		if (!o) {
			o = {
				conta: p.conta, conta_nome: p.conta_nome || '', cartao: p.cartao, cartao_nome: p.cartao_nome || `Cartão ${p.cartao}`,
				tipo: p.tipo === 'D' ? 'D' : 'C', loja: loja(p), data: p.data, nsu: p.nsu, autorizacao: p.autorizacao, parcelas: 0, valor: 0, titulos: [],
			};
			operacoes.set(chave, o);
		}
		o.parcelas += 1;
		o.valor += Number(p.valor) || 0;
		if (p.data && (!o.data || p.data < o.data)) o.data = p.data;
		for (const t of p.titulos) if (!o.titulos.some((x) => x.codigo === t.codigo)) o.titulos.push(t);
	}

	const grupos = new Map();
	for (const o of operacoes.values()) {
		o.valor = b.r2(o.valor);
		// Crédito da administradora não guarda o número de parcelas: só "Crédito"
		o.forma = o.tipo === 'D' ? 'Débito' : (o.parcelas > 1 ? `Crédito ${o.parcelas}x` : (o.loja ? 'Crédito à vista' : 'Crédito'));
		delete o.loja;
		const chave = `${o.conta}|${o.cartao}`;
		if (!grupos.has(chave)) {
			grupos.set(chave, { conta: o.conta, conta_nome: o.conta_nome, cartao: o.cartao, cartao_nome: o.cartao_nome, tipo: o.tipo, quantidade: 0, total: 0, operacoes: [] });
		}
		const g = grupos.get(chave);
		g.quantidade += 1;
		g.total += o.valor;
		g.operacoes.push(o);
	}
	const lista = [...grupos.values()]
		.map((g) => ({ ...g, total: b.r2(g.total), operacoes: g.operacoes.sort((x, y) => String(x.data || '').localeCompare(String(y.data || '')) || x.nsu.localeCompare(y.nsu)) }))
		.sort((x, y) => x.conta_nome.localeCompare(y.conta_nome) || x.tipo.localeCompare(y.tipo) || x.cartao_nome.localeCompare(y.cartao_nome));
	const total = b.r2(lista.reduce((s, g) => s + g.total, 0));
	return {
		grupos: lista,
		total,
		quantidade: lista.reduce((s, g) => s + g.quantidade, 0),
		por_tipo: {
			debito: b.r2(lista.filter((g) => g.tipo === 'D').reduce((s, g) => s + g.total, 0)),
			credito: b.r2(lista.filter((g) => g.tipo !== 'D').reduce((s, g) => s + g.total, 0)),
		},
		sem_nsu: lista.reduce((s, g) => s + g.operacoes.filter((o) => !o.nsu).length, 0),
	};
}

/**
 * GET /caixa_balcao/:id/cartoes — comprovante das operações de cartão do caixa (valor, NSU e autorização de cada
 * operação), para o resumo em 80 colunas e a conferência em A4 (o front gera o PDF). Mesmas permissões do relatório:
 * Resumo (155.01) ou o próprio caixa no Movimento (156.02).
 */
module.exports.cartoes = async function (req, res) {
	try {
		const s = await sessaoVisivel(req, res, req.params.id, { exigirConsulta: false });
		if (!s) return;
		if (!(await tem(req, 'consultar')) && !(s.proprio && (await tem(req, 'relatorio')))) return semPermissao(res, 'relatorio', 'emitir o comprovante de cartões do caixa');
		const { data, hora } = b.agora();
		res.json({
			emitido_em: `${data} ${hora}`, empresa: await empresaDa(s.filial),
			sessao: { ...s, codigo: helper.verificarCodificarPk(s.id) },
			...(await operacoesDeCartao(s.id)),
		});
	} catch (erro) {
		return responderErro(res, erro, 'montar o comprovante de cartões do caixa');
	}
};

/**
 * GET /caixa_balcao/relatorios/saldos — relatório de saldo dos caixas (relatorioSaldoCaixas.fr3): as sessões dos
 * filtros da listagem (mesmos parâmetros, sem paginação), com saldos calculados, transferências e totais.
 */
module.exports.relatorioSaldos = async function (req, res) {
	try {
		if (!(await tem(req, 'consultar'))) return semPermissao(res, 'consultar', 'emitir o relatório de saldos dos caixas');
		const { onde, valores, descricao } = await filtrosDaListagem(req);
		const linhas = await b.consultar(`${SELECT_LINHA()} ${JUNCOES()} WHERE ${onde} ORDER BY C.FILIAL, MC.COD_CX, MC.CODIGO LIMIT 20000`, valores);
		const data = await comSaldos(linhas);
		const totais = caixa.SALDOS_ZERADOS();
		let transf = 0;
		let transferidoEncerramento = 0;
		for (const l of data) {
			for (const k of Object.keys(totais)) totais[k] += l.saldos[k];
			transf += l.transferencias;
			transferidoEncerramento += l.transferido_encerramento;
		}
		for (const k of Object.keys(totais)) totais[k] = b.r2(totais[k]);
		const { data: dia, hora } = b.agora();
		res.json({ emitido_em: `${dia} ${hora}`, filtros: descricao, total: data.length,
			totais: { ...totais, total: caixa.totalGeral(totais), transferencias: b.r2(transf), transferido_encerramento: b.r2(transferidoEncerramento) }, data });
	} catch (erro) {
		return responderErro(res, erro, 'montar o relatório de saldos');
	}
};

/**
 * GET /caixa_balcao/relatorios/tipo_recebimento — relatório de caixas por tipo de recebimento: por sessão, os
 * recebimentos (lançamentos ligados a títulos a receber; crédito +, débito −) e os pagamentos (ligados a títulos a
 * pagar; débito +, crédito −) por espécie, com o percentual de cada uma e o resultado.
 */
module.exports.relatorioTipoRecebimento = async function (req, res) {
	try {
		if (!(await tem(req, 'consultar'))) return semPermissao(res, 'consultar', 'emitir o relatório por tipo de recebimento');
		const { onde, valores, descricao } = await filtrosDaListagem(req);
		const linhas = await b.consultar(`${SELECT_LINHA()} ${JUNCOES()} WHERE ${onde} ORDER BY MC.CODIGO DESC LIMIT 20000`, valores);
		const ids = linhas.map((l) => l.codigo);
		const porTipo = ids.length ? await b.consultar(`
			SELECT MV.COD_MOVCAIXA AS sessao, x.PAGAR_RECEB AS lado, MV.TIPO_RECEBIMENTO AS tipo,
			       SUM(IF(MV.CREDITO_DEBITO = 'C', MV.VALOR, -MV.VALOR)) AS liquido
			  FROM ${b.FIN()}.mv_caixa MV
			  JOIN (SELECT DISTINCT MVTO_CAIXA, PAGAR_RECEB FROM ${b.FIN()}.caixas_mvtos y
			         WHERE y.MVTO_CAIXA IN (SELECT CODIGO FROM ${b.FIN()}.mv_caixa WHERE COD_MOVCAIXA IN (:ids))) x ON x.MVTO_CAIXA = MV.CODIGO
			 WHERE MV.COD_MOVCAIXA IN (:ids) GROUP BY MV.COD_MOVCAIXA, x.PAGAR_RECEB, MV.TIPO_RECEBIMENTO`, { ids }) : [];
		const GRUPO = { D: 'dinheiro', S: 'dinheiro', R: 'cheque', E: 'cheque', C: 'cartao', X: 'pix', T: 'credito', F: 'credito' };
		const vazio = () => ({ dinheiro: 0, cheque: 0, cartao: 0, pix: 0, credito: 0, outros: 0, total: 0 });
		const mapa = new Map(ids.map((i) => [Number(i), { recebimentos: vazio(), pagamentos: vazio() }]));
		for (const l of porTipo) {
			const alvo = mapa.get(Number(l.sessao));
			const lado = l.lado === 'R' ? alvo.recebimentos : alvo.pagamentos;
			const v = l.lado === 'R' ? Number(l.liquido) : -Number(l.liquido);
			lado[GRUPO[l.tipo] || 'outros'] += v;
			lado.total += v;
		}
		const comPercentual = (g) => {
			const r = {};
			for (const k of Object.keys(g)) r[k] = b.r2(g[k]);
			r.percentuais = Object.fromEntries(Object.keys(g).filter((k) => k !== 'total').map((k) => [k, g.total ? b.r2((g[k] / g.total) * 100) : 0]));
			return r;
		};
		let receber = 0;
		let pagar = 0;
		const data = linhas.map((l) => {
			const m = mapa.get(Number(l.codigo));
			receber += m.recebimentos.total;
			pagar += m.pagamentos.total;
			return { ...l, codigo: helper.verificarCodificarPk(l.codigo), situacao_nome: caixa.SITUACOES[l.situacao], recebimentos: comPercentual(m.recebimentos), pagamentos: comPercentual(m.pagamentos) };
		});
		const { data: dia, hora } = b.agora();
		res.json({ emitido_em: `${dia} ${hora}`, filtros: descricao, total: data.length, total_receber: b.r2(receber), total_pagar: b.r2(pagar), resultado: b.r2(receber - pagar), data });
	} catch (erro) {
		return responderErro(res, erro, 'montar o relatório por tipo de recebimento');
	}
};

// ---------------------------------------------------------------- ações do Resumo

async function emTransacao(rotina) {
	return b.emTransacao(null, rotina);
}

/**
 * POST /caixa_balcao/:id/transferencias — { tipo: 'conta_para_caixa' | 'caixa_para_conta' | 'caixa_para_caixa',
 * conta, destino (sessão aberta, no caixa→caixa), valor, plano, centro, data, historico }. 155.02; a transferência
 * entre caixas a partir do próprio caixa aberto também vale com 156.01 (botão Transferir do Movimento do desktop).
 */
module.exports.transferir = async function (req, res) {
	try {
		const s = await sessaoVisivel(req, res, req.params.id, { exigirConsulta: false });
		if (!s) return;
		const d = req.body || {};
		const tipo = String(d.tipo || '');
		if (!['conta_para_caixa', 'caixa_para_conta', 'caixa_para_caixa'].includes(tipo)) return res.status(422).json({ message: 'Informe o tipo da transferência (conta_para_caixa, caixa_para_conta ou caixa_para_caixa).' });
		const pode = (await tem(req, 'transferir')) || (tipo === 'caixa_para_caixa' && s.proprio && (await tem(req, 'movimento')));
		if (!pode) return semPermissao(res, 'transferir', 'fazer transferências de caixa');
		const permitida = contaPermitida(req);
		if (tipo === 'caixa_para_caixa') {
			const destino = await caixa.ler(null, Number(helper.verificarDecodificarPk(d.destino)) || 0);
			if (!destino || !(await filiais.liberada(req, destino.filial))) return res.status(422).json({ message: 'Escolha um caixa de destino aberto.' });
		}
		const r = await emTransacao((t) => {
			const dados = { sessao: s.id, conta: Number(d.conta) || 0, valor: d.valor, plano: Number(d.plano) || 0, centro: Number(d.centro) || 0, data: d.data, historico: d.historico, permitida };
			if (tipo === 'conta_para_caixa') return caixa.transferirContaParaCaixa(t, dados);
			if (tipo === 'caixa_para_conta') return caixa.transferirCaixaParaConta(t, dados);
			return caixa.transferirCaixaParaCaixa(t, { sessao: s.id, destino: Number(helper.verificarDecodificarPk(d.destino)) || 0, valor: d.valor, historico: d.historico });
		});
		const texto = { conta_para_caixa: `entrada de R$ ${b.moeda(r.valor)} vinda da conta ${r.conta && r.conta.nome}`, caixa_para_conta: `saída de R$ ${b.moeda(r.valor)} para a conta ${r.conta && r.conta.nome}`, caixa_para_caixa: `saída de R$ ${b.moeda(r.valor)} para o caixa ${r.destino && r.destino.id}` }[tipo];
		await registrar(req, s.id, 'A', { transferencia: '' }, { transferencia: texto }, `transferência: ${texto}`);
		if (tipo === 'caixa_para_caixa') await registrar(req, r.destino.id, 'A', { transferencia: '' }, { transferencia: `entrada de R$ ${b.moeda(r.valor)} vinda do caixa ${s.id}` }, 'transferência entre caixas');
		await auditoria.logDesktop(req, '5', r.log);
		res.status(201).json({ message: 'Transferência realizada com sucesso!', valor: r.valor, saldos: r.saldos, lancamento_caixa: r.lancamento_caixa || r.lancamento_saida, lancamento_conta: r.lancamento_conta || null });
	} catch (erro) {
		return responderErro(res, erro, 'fazer a transferência');
	}
};

/** POST /caixa_balcao/:id/encerrar — { conta, plano (padrão: parâmetro TRANSFERENCIAS), centro, data, historico }. 155.02. */
module.exports.encerrar = async function (req, res) {
	try {
		const s = await sessaoVisivel(req, res, req.params.id, { exigirConsulta: false });
		if (!s) return;
		if (!(await tem(req, 'transferir'))) return semPermissao(res, 'transferir', 'encerrar o caixa');
		const d = req.body || {};
		const r = await emTransacao((t) => caixa.encerrar(t, {
			sessao: s.id, conta: Number(d.conta) || 0, plano: Number(d.plano) || 0, centro: Number(d.centro) || 0, data: d.data, historico: d.historico, permitida: contaPermitida(req),
		}));
		await registrar(req, s.id, 'A', paraLog(r.antes), paraLog(r.depois, r.saldos),
			r.transferencia ? `encerramento com R$ ${b.moeda(r.transferencia.valor)} para a conta ${r.transferencia.conta.nome}` : 'encerramento sem dinheiro a transferir');
		if (r.transferencia) await auditoria.logDesktop(req, '5', `TRANSFERÊNCIA DA CAIXA PARA CONTA - Caixa origem: ${s.id}/${s.caixa_nome}; Conta destino: ${r.transferencia.conta.codigo}/${r.transferencia.conta.nome}; Valor: R$ ${b.moeda(r.transferencia.valor)}`);
		await auditoria.logDesktop(req, '5', `ENCERRAMENTO DO CAIXA: ${s.id}`);
		res.json({ message: r.transferencia ? 'Caixa encerrado e dinheiro transferido com sucesso!' : 'Não havia saldo em dinheiro para transferir: o caixa foi encerrado.', saldos: r.saldos, transferencia: r.transferencia, cheques_liberados: r.cheques_liberados });
	} catch (erro) {
		return responderErro(res, erro, 'encerrar o caixa');
	}
};

/** POST /caixa_balcao/:id/estornar_encerramento — { data }. 155.03. */
module.exports.estornarEncerramento = async function (req, res) {
	try {
		const s = await sessaoVisivel(req, res, req.params.id, { exigirConsulta: false });
		if (!s) return;
		if (!(await tem(req, 'estornar'))) return semPermissao(res, 'estornar', 'estornar o encerramento do caixa');
		const r = await emTransacao((t) => caixa.estornarEncerramento(t, { sessao: s.id, data: (req.body || {}).data }));
		await registrar(req, s.id, 'A', paraLog(r.antes), paraLog(r.depois), r.estorno ? `encerramento estornado (R$ ${b.moeda(r.estorno.valor)} de volta para o caixa)` : 'encerramento estornado');
		await auditoria.logDesktop(req, '5', `REABERTURA DO CAIXA - Cód: ${s.id}; Nome: ${s.caixa_nome}`);
		res.json({ message: 'Encerramento estornado: o caixa voltou a ficar fechado.', estorno: r.estorno });
	} catch (erro) {
		return responderErro(res, erro, 'estornar o encerramento');
	}
};

/** DELETE /caixa_balcao/:ids — exclui sessões sem nenhum vínculo (tudo ou nada: 409 com os vínculos). 155.04. */
module.exports.excluir = async function (req, res) {
	try {
		if (!(await tem(req, 'excluir'))) return semPermissao(res, 'excluir', 'excluir caixas');
		const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v.trim())) || 0).filter((v) => v > 0))];
		if (!ids.length) return res.status(422).json({ message: 'Informe os caixas a excluir.' });
		const sessoes = [];
		for (const id of ids) {
			const s = await sessaoVisivel(req, res, id, { exigirConsulta: false });
			if (!s) return;
			sessoes.push(s);
		}
		const bloqueios = [];
		for (const s of sessoes) {
			const usos = await caixa.vinculosDaSessao(null, s.id);
			if (usos.length) bloqueios.push({ codigo: s.id, caixa: s.caixa_nome, situacao: s.situacao_nome, vinculos: usos });
		}
		if (bloqueios.length) {
			return res.status(409).json({
				message: `Nenhum caixa foi excluído: ${bloqueios.map((x) => `o caixa ${x.codigo} (${x.caixa}) tem ${x.vinculos.map((u) => `${u.qtd} ${u.nome}`).join(', ')}`).join('; ')}.`,
				bloqueios,
			});
		}
		await emTransacao(async (t) => { for (const s of sessoes) await caixa.excluir(t, { sessao: s.id }); });
		for (const s of sessoes) {
			await registrar(req, s.id, 'E', paraLog(s), null, `${s.caixa_nome} (${s.situacao_nome.toLowerCase()})`);
			await auditoria.logDesktop(req, '3', `MOVIMENTO DE CAIXA - Cód.: ${s.id}`);
		}
		res.json({ message: sessoes.length > 1 ? `${sessoes.length} caixas excluídos.` : 'Caixa excluído com sucesso!', excluidos: sessoes.map((s) => s.id) });
	} catch (erro) {
		return responderErro(res, erro, 'excluir o caixa');
	}
};

/**
 * GET /caixa_balcao/opcoes_transferencia — contas para transferir/encerrar (não caixa; para quem não é supervisor, só
 * as de conta_vendedor; só das empresas liberadas), caixas abertos (destino do caixa→caixa) e o plano padrão do
 * parâmetro TRANSFERENCIAS.
 */
module.exports.opcoesTransferencia = async function (req, res) {
	try {
		if (!(await tem(req, 'transferir')) && !(await tem(req, 'movimento'))) return semPermissao(res, 'transferir', 'fazer transferências de caixa');
		const cond = await filiais.condicao(req, 'C.FILIAL');
		const condContas = await contasAcesso.condicaoCompleta(req, 'C');
		const [contas, abertos, planoPadrao] = await Promise.all([
			b.consultar(`SELECT C.CODIGO AS codigo, TRIM(C.NOME) AS nome, C.TIPO_CONTA AS tipo, C.FILIAL AS filial
				FROM ${b.FIN()}.ct_mvto C WHERE C.TIPO_CONTA <> 'C' AND COALESCE(C.ATIVA, 'S') <> 'N' ${condContas} ORDER BY C.NOME`),
			b.consultar(`SELECT MC.CODIGO AS codigo, MC.COD_CX AS caixa, TRIM(C.NOME) AS caixa_nome, MC.COD_VEND AS operador,
				COALESCE(NULLIF(TRIM(V.NOME), ''), TRIM(V.APELIDO)) AS operador_nome
				FROM ${b.FIN()}.mov_caixa MC JOIN ${b.FIN()}.ct_mvto C ON C.CODIGO = MC.COD_CX LEFT JOIN ${b.PUB()}.cad_vend V ON V.CODIGO = MC.COD_VEND
				WHERE MC.STATUS = 'A' ${cond} ORDER BY C.NOME`),
			caixa.planoPadraoTransferencias(null),
		]);
		const [plano] = planoPadrao ? await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :p`, { p: planoPadrao }) : [];
		res.json({ contas, caixas_abertos: abertos, plano_padrao: plano || null });
	} catch (erro) {
		return responderErro(res, erro, 'carregar as opções de transferência');
	}
};

// ---------------------------------------------------------------- Movimento de caixa (156)

/** GET /caixa_balcao/meu — caixa aberto do usuário (saldos com 156.03), ou os caixas que ele pode abrir. */
module.exports.meu = async function (req, res) {
	try {
		if (!(await tem(req, 'movimento'))) return semPermissao(res, 'movimento', 'usar o movimento de caixa');
		const s = await caixa.abertaDoUsuario(null, req.userId);
		const permissoes = await permissoesDoUsuario(req);
		if (!s) {
			const disponiveis = await caixa.caixasDisponiveis(null, { usuario: req.userId, todos: ehSupervisor(req), condicaoFilial: await filiais.condicao(req, 'C.FILIAL') });
			return res.json({ sessao: null, caixas_disponiveis: disponiveis, permissoes });
		}
		const ver = permissoes.saldos || permissoes.consultar;
		const saldos = ver ? (await caixa.saldosExibidosDaSessao(null, s.id)).saldos : null;
		res.json({
			sessao: { ...s, codigo: helper.verificarCodificarPk(s.id), proprio: true },
			saldos: ver ? saldos : { bloqueado: true, mensagem: 'Os saldos do caixa exigem a permissão Visualizar Saldos (156.03).' },
			saldo_total: ver ? caixa.totalGeral(saldos) : null,
			contagens: await contagens(s.id),
			...(await secoes(s)),
			acoes: await acoesDa(req, { ...s, proprio: true }),
			permissoes,
		});
	} catch (erro) {
		return responderErro(res, erro, 'carregar o movimento de caixa');
	}
};

/** GET /caixa_balcao/caixas_disponiveis — contas do tipo caixa que o usuário pode abrir. */
module.exports.caixasDisponiveis = async function (req, res) {
	try {
		if (!(await tem(req, 'movimento'))) return semPermissao(res, 'movimento', 'abrir o caixa');
		res.json(await caixa.caixasDisponiveis(null, { usuario: req.userId, todos: ehSupervisor(req), condicaoFilial: await filiais.condicao(req, 'C.FILIAL') }));
	} catch (erro) {
		return responderErro(res, erro, 'carregar os caixas');
	}
};

/** GET /caixa_balcao/fechados — caixas fechados que o usuário pode reabrir (os dele; supervisor: todos), mais recentes primeiro. */
module.exports.fechados = async function (req, res) {
	try {
		if (!(await tem(req, 'movimento'))) return semPermissao(res, 'movimento', 'reabrir o caixa');
		const cond = await filiais.condicao(req, 'C.FILIAL');
		const linhas = await b.consultar(`${caixa.SQL_SESSAO()} WHERE MC.STATUS = 'F' ${cond} ${ehSupervisor(req) ? '' : 'AND MC.COD_VEND = :u'}
			ORDER BY MC.CODIGO DESC LIMIT :limite`, { u: Number(req.userId) || 0, limite: Math.min(parseInt(req.query.limit, 10) || 50, 200) });
		res.json(linhas.map(caixa.montarSessao).map((s) => ({ ...s, codigo: helper.verificarCodificarPk(s.id) })));
	} catch (erro) {
		return responderErro(res, erro, 'carregar os caixas fechados');
	}
};

/** POST /caixa_balcao/abrir — { caixa, data }. 156.01. */
module.exports.abrir = async function (req, res) {
	try {
		if (!(await tem(req, 'movimento'))) return semPermissao(res, 'movimento', 'abrir o caixa');
		const d = req.body || {};
		const conta = await b.consultar(`SELECT FILIAL AS filial FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :c`, { c: Number(d.caixa) || 0 });
		if (conta[0] && !(await filiais.liberada(req, conta[0].filial))) return res.status(422).json({ message: 'O caixa escolhido é de uma empresa não liberada para você.' });
		const s = await emTransacao((t) => caixa.abrir(t, { usuario: req.userId, caixa: Number(d.caixa) || 0, data: d.data, todos: ehSupervisor(req) }));
		await registrar(req, s.id, 'I', null, paraLog(s), `abertura do caixa ${s.caixa_nome}`);
		await auditoria.logDesktop(req, '5', `ABERTURA DO CAIXA - Cód: ${s.id}; Nome: ${s.caixa_nome}`);
		res.status(201).json({ message: `Caixa ${s.caixa_nome} aberto!`, sessao: { ...s, codigo: helper.verificarCodificarPk(s.id) } });
	} catch (erro) {
		return responderErro(res, erro, 'abrir o caixa');
	}
};

/** POST /caixa_balcao/:id/fechar — o próprio caixa aberto (supervisor: qualquer um). 156.01. */
module.exports.fechar = async function (req, res) {
	try {
		if (!(await tem(req, 'movimento'))) return semPermissao(res, 'movimento', 'fechar o caixa');
		const s = await sessaoVisivel(req, res, req.params.id, { exigirConsulta: false });
		if (!s) return;
		if (!s.proprio && !ehSupervisor(req)) return res.status(403).json({ message: 'Só o operador do caixa (ou um supervisor) pode fechá-lo.' });
		const r = await emTransacao((t) => caixa.fechar(t, { sessao: s.id }));
		await registrar(req, s.id, 'A', paraLog(r.antes), paraLog(r.depois, r.saldos), `fechamento do caixa ${s.caixa_nome}`);
		await auditoria.logDesktop(req, '5', `FECHAMENTO DO CAIXA - Cód: ${s.caixa}; Nome: ${s.caixa_nome}`);
		res.json({ message: 'Caixa fechado!', saldos: (await tem(req, 'saldos')) || (await tem(req, 'consultar')) ? r.saldos : null });
	} catch (erro) {
		return responderErro(res, erro, 'fechar o caixa');
	}
};

/** POST /caixa_balcao/:id/reabrir — caixa fechado do próprio usuário (supervisor: qualquer um, e passa a ser o operador). 156.01. */
module.exports.reabrir = async function (req, res) {
	try {
		if (!(await tem(req, 'movimento'))) return semPermissao(res, 'movimento', 'reabrir o caixa');
		const s = await sessaoVisivel(req, res, req.params.id, { exigirConsulta: false });
		if (!s) return;
		const r = await emTransacao((t) => caixa.reabrir(t, { sessao: s.id, usuario: req.userId, supervisor: ehSupervisor(req) }));
		await registrar(req, s.id, 'A', paraLog(r.antes), paraLog(r.depois), `reabertura do caixa ${s.caixa_nome}`);
		await auditoria.logDesktop(req, '5', `REABERTURA DO CAIXA - Cód: ${s.id}; Usuario: ${req.userId}`);
		res.json({ message: 'Caixa reaberto!', sessao: { ...r.depois, codigo: helper.verificarCodificarPk(r.depois.id) } });
	} catch (erro) {
		return responderErro(res, erro, 'reabrir o caixa');
	}
};

module.exports.PERMISSAO = PERMISSAO;
