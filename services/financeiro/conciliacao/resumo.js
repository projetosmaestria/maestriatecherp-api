const b = require('../baixa/banco');
const listagem = require('./listagem');
const conciliacao = require('./index');

/*
 * Prévia do registro da Conciliação bancária (painel lateral da tela, sem sair da listagem). Endpoints leves, com as
 * mesmas regras da tela (contas do colaborador nas empresas liberadas, conferidas pelo controller):
 *   lancamento()  um lançamento da conta: dados da grid, empresa, saldo da conta depois dele (conciliados), títulos
 *                 baixados (120.08) e origem (120.09) — sem a permissão o bloco volta { bloqueado, mensagem } — e as
 *                 linhas do extrato ligadas a ele
 *   linha()       uma linha do extrato: dados da grid (sugestão ou vínculo), a importação de onde veio e, nas pendentes,
 *                 outros pares possíveis com o mesmo valor (títulos em aberto e lançamentos não conciliados)
 */

const MAX_TITULOS = 5;
const MAX_CANDIDATOS = 5;

async function empresaDaConta(conta) {
	if (!Number(conta.filial)) return null;
	const [e] = await b.consultar(`SELECT FILIAL AS codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) AS nome
		FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: Number(conta.filial) }).catch(() => []);
	return e ? { codigo: Number(e.codigo), nome: String(e.nome || '').trim() } : null;
}

/** Saldo conciliado da conta logo depois do lançamento (mesma ordem da coluna Saldo: data da conciliação e código). */
async function saldoApos(conta, mv) {
	if (mv.conciliado !== 'S' || !mv.data_conciliacao) return null;
	const [s] = await b.consultar(`SELECT IFNULL(SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)), 0) AS v FROM ${b.FIN()}.mv_conta
		WHERE CONTA = :conta AND CONCILIADO = 'S' AND DATA_CONCILIACAO > '1900-01-01'
		  AND (DATA_CONCILIACAO < :d OR (DATA_CONCILIACAO = :d AND CODIGO <= :id))`, { conta: conta.codigo, d: mv.data_conciliacao, id: mv.codigo });
	return b.r2(s && s.v);
}

async function linhasDoExtrato(id) {
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, DATE_FORMAT(DATA, '%Y-%m-%d') AS data, TIPO AS tipo, ABS(VALOR) AS valor, CONVERT(DESCRICAO USING utf8) AS descricao,
		IFNULL(ORIGEM_EXTRATO, 'O') AS origem, CONCILIACAO_ACAO AS acao
		FROM ${b.PUB()}.cad_extratobanco_linhas WHERE MV_CONTA_ID = :s OR CONCAT(';', REPLACE(MV_CONTA_ID, ' ', ''), ';') LIKE :like
		ORDER BY DATA, CODIGO LIMIT 10`, { s: String(id), like: `%;${id};%` });
	return linhas.map((l) => ({ ...l, valor: b.r2(l.valor), acao_texto: conciliacao.ACOES[l.acao] || '' }));
}

/**
 * Resumo de um lançamento. `permissoes` = { detalhes: aviso|'' , origem: aviso|'' } (texto do aviso quando falta a
 * permissão; vazio quando liberada).
 */
async function lancamento(ctx, conta, id, permissoes) {
	const r = await listagem.lancamentos(conta, { situacao: 'todos', lancamento: id, limit: 1 });
	const mv = r.data[0];
	if (!mv) return null;
	const [empresa, saldo, extrato] = await Promise.all([empresaDaConta(conta), saldoApos(conta, mv), linhasDoExtrato(mv.codigo)]);
	let titulos;
	if (permissoes.detalhes) titulos = { bloqueado: true, mensagem: permissoes.detalhes };
	else {
		const d = await conciliacao.detalhes(ctx, mv.codigo);
		titulos = { total: d.titulos.length, data: d.titulos.slice(0, MAX_TITULOS).map((t) => ({ ...t, valor: b.r2(t.valor), valor_pago: b.r2(t.valor_pago) })), ocultos: d.ocultos };
	}
	let origens;
	if (permissoes.origem) origens = { bloqueado: true, mensagem: permissoes.origem };
	else origens = { data: (await conciliacao.origem(ctx, mv.codigo)).origens };
	return {
		lancamento: { ...mv, saldo_apos: saldo },
		conta: { codigo: conta.codigo, nome: conta.nome, banco: conta.banco, agencia: conta.agencia, conta: conta.conta },
		empresa, titulos, origens, extrato,
	};
}

/** Outros pares com o mesmo valor da linha pendente: títulos em aberto (empresas liberadas) e lançamentos não conciliados. */
async function candidatos(conta, l, condFilial) {
	const pr = l.tipo === 'C' ? 'R' : 'P';
	const tab = pr === 'R' ? 'ct_receb' : 'ct_pagar';
	const devido = `(t.VALOR - IFNULL(t.DESCONTO, 0) + IFNULL(t.JUROS, 0) + IFNULL(t.VALOR_MULTA, 0) ${pr === 'R' ? '+ IFNULL(t.ACRESCIMO, 0)' : ''})`;
	const sug = l.sugestao || {};
	const repl = { valor: Number(l.valor), data: l.data, conta: conta.codigo, tipo: l.tipo, semT: sug.tipo === 'T' ? Number(sug.codigo) || 0 : 0, semL: sug.tipo === 'L' ? Number(sug.id) || 0 : 0, limite: MAX_CANDIDATOS };
	const [titulos, lancs] = await Promise.all([
		b.consultar(`SELECT t.CODIGO AS id, TRIM(t.DOCUMENTO) AS documento, DATE_FORMAT(t.VENCIMENTO, '%Y-%m-%d') AS vencimento, ${devido} AS valor,
			${pr === 'R' ? 'p.NOME' : "COALESCE(NULLIF(TRIM(p.NOME_FANTASIA), ''), p.RAZAO_SOCIAL)"} AS pessoa
			FROM ${b.FIN()}.${tab} t LEFT JOIN ${b.PUB()}.${pr === 'R' ? 'cad_clie' : 'cad_forn'} p ON p.CODIGO = t.${pr === 'R' ? 'CLIENTE' : 'FORNECEDOR'}
			WHERE IFNULL(t.VALOR_PAGO, 0) <= 0 AND (t.DATA_PGTO IS NULL OR t.DATA_PGTO < '1900-01-01') AND IFNULL(t.AGRUP_DESTINO, 0) = 0 ${condFilial}
			  AND ABS(${devido} - :valor) < 0.005 AND t.CODIGO <> :semT
			ORDER BY ABS(DATEDIFF(t.VENCIMENTO, :data)), t.CODIGO DESC LIMIT :limite`, repl),
		b.consultar(`SELECT CODIGO AS id, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data, VALOR AS valor, CONVERT(HISTORICO USING utf8) AS historico
			FROM ${b.FIN()}.mv_conta WHERE CONTA = :conta AND IFNULL(CONCILIADO, 'N') <> 'S' AND CREDITO_DEBITO = :tipo AND ABS(VALOR - :valor) < 0.005 AND CODIGO <> :semL
			ORDER BY ABS(DATEDIFF(DATA_MVTO, :data)), CODIGO DESC LIMIT :limite`, repl),
	]);
	return [
		...lancs.map((x) => ({ tipo: 'L', id: Number(x.id), data: x.data, valor: b.r2(x.valor), historico: x.historico || '' })),
		...titulos.map((x) => ({ tipo: 'T', pr, id: Number(x.id), documento: x.documento || '', pessoa: x.pessoa || '', vencimento: x.vencimento, valor: b.r2(x.valor) })),
	];
}

/** Resumo de uma linha do extrato. */
async function linha(conta, id, condFilial) {
	const r = await listagem.extrato(conta, { situacao: 'todas', linha: id, limit: 1 });
	const l = r.data[0];
	if (!l) return null;
	const [[imp], empresa] = await Promise.all([
		b.consultar(`SELECT tb.CODIGO AS codigo, tb.ARQUIVO AS arquivo, DATE_FORMAT(tb.DATA_IMPORTACAO, '%Y-%m-%d %H:%i') AS data_importacao, IFNULL(tb.ORIGEM, 'O') AS origem,
			DATE_FORMAT(tb.DATA_INICIO, '%Y-%m-%d') AS inicio, DATE_FORMAT(tb.DATA_FINAL, '%Y-%m-%d') AS fim, TRIM(v.APELIDO) AS usuario
			FROM ${b.PUB()}.cad_extratobanco_linhas x JOIN ${b.PUB()}.cad_extratobanco_tabela tb ON tb.CODIGO = x.CAD_EXTRATOBANCO_ID
			LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = tb.USUARIO_ID WHERE x.CODIGO = :id`, { id: l.codigo }).catch(() => []),
		empresaDaConta(conta),
	]);
	const pendente = l.conciliado !== 'S' && l.ignorada !== 'S';
	return {
		linha: l,
		conta: { codigo: conta.codigo, nome: conta.nome, banco: conta.banco, agencia: conta.agencia, conta: conta.conta },
		empresa,
		importacao: imp || null,
		candidatos: pendente ? await candidatos(conta, l, condFilial) : [],
	};
}

module.exports = { lancamento, linha };
