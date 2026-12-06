const b = require('../baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const emitidos = require('../cheque_emitido/consulta');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras dos cheques recebidos: listagem, um cheque com tudo o que ele carrega (lançamento do depósito, caixa,
 * depósito e desconto em que está, títulos substitutos) e a origem/destino (títulos recebidos e pagos com ele).
 *
 * `acesso` = { usuario, todos, filiais, condicaoFilial }: filiais = empresas liberadas ao usuário (null = todas).
 * A empresa do cheque é a dos títulos recebidos com ele (contas_cheques → ct_receb.FILIAL); sem título, a empresa
 * informada no cheque (FILIAL_DEPOSITO) e, sem ela, a da conta ou do caixa de origem.
 */

const LIMITE_LISTA = 500;
const LIMITE_RELATORIO = 5000;
const LIMITE_EXPORTACAO = 20000;

const EMPRESA_ORIGEM = () => `(CASE WHEN ch.COD_CAIXA > 0
	THEN (SELECT C.FILIAL FROM ${b.FIN()}.mov_caixa M JOIN ${b.FIN()}.ct_mvto C ON C.CODIGO = M.COD_CX WHERE M.CODIGO = ch.COD_CAIXA)
	ELSE (SELECT C.FILIAL FROM ${b.FIN()}.ct_mvto C WHERE C.CODIGO = ch.CONTA_ORIGEM) END)`;
const LIGADO = () => `SELECT 1 FROM ${b.FIN()}.contas_cheques CC JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = CC.CT_PAGAR_RECEB
	WHERE CC.CHEQ_EMIT_RECEB = ch.CODIGO AND CC.EMIT_RECEB = 'R' AND CC.PAGAR_RECEB = 'R'`;

/** Condição das empresas liberadas ao usuário (supervisor e acesso restrito: todas). */
function empresasVisiveis(acesso) {
	if (!Array.isArray(acesso.filiais)) return '1 = 1';
	const lista = acesso.filiais.map(Number).filter((n) => Number.isInteger(n));
	if (!lista.length) return '1 = 0';
	const em = lista.join(',');
	return `(EXISTS (${LIGADO()} AND R.FILIAL IN (${em})) OR (NOT EXISTS (${LIGADO()}) AND (ch.FILIAL_DEPOSITO IN (${em})
		OR (ch.FILIAL_DEPOSITO = 0 AND IFNULL(${EMPRESA_ORIGEM()}, 0) IN (0, ${em})))))`;
}

const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const numero = (v) => { const n = Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);
const listaSituacoes = (v) => String(v ?? 'C,X').split(',').map((s) => s.trim().toUpperCase()).filter((s) => regras.SITUACOES[s]);

/**
 * Condições da listagem (os filtros do desktop + o filtro avançado). `semSituacao`: as mesmas sem as situações (para
 * a contagem por situação). Texto: cada palavra no número, conta, emitente, cliente (código ou nome), fornecedor pago
 * ou nas contas de depósito/desconto; número também no valor e no código.
 */
function condicoes(q, acesso, { semSituacao = false } = {}) {
	const where = [empresasVisiveis(acesso)];
	const repl = {};
	if (!semSituacao) {
		const situacoes = listaSituacoes(q.situacoes);
		where.push(situacoes.length ? 'ch.SITUACAO IN (:situacoes)' : '1 = 0');
		repl.situacoes = situacoes;
	}
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		repl[`t${i}`] = `%${escaparLike(p)}%`;
		const ou = [`ch.NUM_CHEQUE LIKE :t${i}`, `ch.CONTA LIKE :t${i}`, `ch.EMITENTE LIKE :t${i}`, `cl.NOME LIKE :t${i}`, `fo.RAZAO_SOCIAL LIKE :t${i}`,
			`cd.NOME LIKE :t${i}`, `ct.NOME LIKE :t${i}`];
		const n = p.replace(/\./g, '').replace(',', '.');
		if (/^\d+(\.\d{1,2})?$/.test(n)) {
			repl[`n${i}`] = Number(n);
			ou.push(`ch.VALOR = :n${i}`);
			if (/^\d+$/.test(n)) ou.push(`ch.CODIGO = :n${i}`, `ch.CLIENTE = :n${i}`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	const historico = String(q.historico || '').trim();
	if (historico) { where.push(`${cat.HISTORICO} LIKE :historico`); repl.historico = `%${escaparLike(historico)}%`; }
	if (q.alinea !== undefined && q.alinea !== '' && Number.isInteger(Number(q.alinea))) { where.push('ch.ALINEA = :alinea'); repl.alinea = Number(q.alinea); }
	if (Number(q.cliente) > 0) { where.push('ch.CLIENTE = :cliente'); repl.cliente = Number(q.cliente); }
	if (Number(q.filial) > 0) { where.push('ch.FILIAL_DEPOSITO = :filial'); repl.filial = Number(q.filial); }
	const periodo = (campo, coluna) => {
		if (dataIso(q[`${campo}_inicial`])) { where.push(`${coluna} >= :${campo}_ini`); repl[`${campo}_ini`] = q[`${campo}_inicial`]; }
		if (dataIso(q[`${campo}_final`])) { where.push(`${coluna} <= :${campo}_fim`); repl[`${campo}_fim`] = q[`${campo}_final`]; }
	};
	periodo('vencimento', 'ch.VENCIMENTO');
	periodo('cadastro', 'ch.DATA_CADASTRO');
	periodo('baixa', 'ch.DATA_BAIXA');
	if (numero(q.valor_inicial) > 0) { where.push('ch.VALOR >= :vmin'); repl.vmin = numero(q.valor_inicial); }
	if (numero(q.valor_final) > 0) { where.push('ch.VALOR <= :vmax'); repl.vmax = numero(q.valor_final); }
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

const COLUNAS_LINHA = () => `ch.CODIGO AS codigo, TRIM(ch.NUM_CHEQUE) AS numero, ch.SITUACAO AS situacao, ch.VALOR AS valor,
	DATE_FORMAT(${cat.data('ch.DATA_CADASTRO')}, '%Y-%m-%d') AS cadastro, DATE_FORMAT(${cat.data('ch.VENCIMENTO')}, '%Y-%m-%d') AS vencimento,
	DATE_FORMAT(${cat.data('ch.DATA_BAIXA')}, '%Y-%m-%d') AS baixa, ch.CLIENTE AS cliente, ${cat.CLIENTE} AS cliente_nome,
	TRIM(ch.BANCO) AS banco, TRIM(ch.AGENCIA) AS agencia, TRIM(ch.CONTA) AS conta, TRIM(ch.EMITENTE) AS emitente, ch.ALINEA AS alinea,
	${cat.HISTORICO} AS historico, ${cat.DESTINO} AS destino, ch.FILIAL_DEPOSITO AS filial,
	${cat.CONTA_DESTINO} AS conta_destino, ${cat.CONTA_DESTINO_NOME} AS conta_destino_nome, ${cat.CONTA_DESTINO_TIPO} AS conta_destino_tipo`;

const linha = (l) => ({
	...l, codigo: Number(l.codigo), valor: b.r2(l.valor), cliente: Number(l.cliente) || 0, cliente_nome: l.cliente_nome || '',
	alinea: Number(l.alinea) || 0, alinea_texto: regras.textoAlinea(l.alinea), situacao_texto: regras.SITUACOES[l.situacao] || l.situacao,
	historico: l.historico || '', destino: l.destino || '', filial: Number(l.filial) || 0,
	conta_destino: Number(l.conta_destino) || 0, conta_destino_nome: l.conta_destino_nome || '', conta_destino_tipo: l.conta_destino_tipo || '',
});

/** Ordem pedida pela grid (`[{campo, ordem}]`); padrão do desktop: vencimento e código. */
function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, ch.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, ch.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return `${cat.ORDENACOES.vencimento}, ch.CODIGO`;
}

/**
 * Listagem: { total, data, resumo }. `extras`: chaves de colunas do catálogo com SQL próprio (col_<chave>).
 * Resumo: quantidade e valor do resultado e, para os botões de situação, quantos há em cada uma com os outros filtros.
 */
async function listar(q, acesso, { extras = [], limiteMaximo = LIMITE_LISTA } = {}) {
	const cond = condicoes(q, acesso);
	const catalogo = cat.colunas();
	const [[contagem], porSituacao] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS total, IFNULL(SUM(ch.VALOR), 0) AS valor ${cat.FROM()} WHERE ${cond.where}`, cond.repl),
		q.sem_resumo === '1' ? [] : (() => {
			const s = condicoes(q, acesso, { semSituacao: true });
			return b.consultar(`SELECT ch.SITUACAO AS situacao, COUNT(*) AS qtd, IFNULL(SUM(ch.VALOR), 0) AS valor ${cat.FROM()} WHERE ${s.where} GROUP BY ch.SITUACAO`, s.repl);
		})(),
	]);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedidoLimite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedidoLimite > 0 ? Math.min(pedidoLimite, limiteMaximo) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${COLUNAS_LINHA()} ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		${cat.FROM()} WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const situacoes = Object.fromEntries(Object.keys(regras.SITUACOES).map((s) => [s, { qtd: 0, valor: 0 }]));
	for (const s of porSituacao) if (situacoes[s.situacao]) situacoes[s.situacao] = { qtd: Number(s.qtd), valor: b.r2(s.valor) };
	return { total, data: linhas.map(linha), resumo: { quantidade: total, valor: b.r2(contagem.valor), situacoes } };
}

/** Linhas para o relatório (até LIMITE_RELATORIO), com a origem e o destino de cada cheque quando `detalhado`. */
async function relatorio(q, acesso, { detalhado = false } = {}) {
	const limite = Math.min(parseInt(q.limit, 10) > 0 ? parseInt(q.limit, 10) : LIMITE_RELATORIO, LIMITE_RELATORIO);
	const { total, data, resumo } = await listar({ ...q, limit: limite, offset: 0, sem_resumo: '1' }, acesso, { limiteMaximo: LIMITE_RELATORIO });
	const titulos = detalhado ? await titulosDe(data.map((c) => c.codigo)) : new Map();
	return { total, limite: LIMITE_RELATORIO, resumo, data: data.map((c) => ({ ...c, titulos: titulos.get(c.codigo) || [] })) };
}

/**
 * Título substituto (ct_receb 'R' / ct_pagar 'P') com a situação da baixa; null quando não existe. Com `atual`
 * (gravações, depois da trava do cheque), a existência e a baixa vêm de uma leitura atual (LOCK IN SHARE MODE, só na
 * linha do título): no REPEATABLE READ a leitura comum usaria o retrato do início da transação.
 */
async function substituto(t, tipo, codigo, { atual = false } = {}) {
	if (!(Number(codigo) > 0)) return null;
	const tabela = tipo === 'R' ? 'ct_receb' : 'ct_pagar';
	const pessoa = tipo === 'R'
		? `(SELECT TRIM(X.NOME) FROM ${b.PUB()}.cad_clie X WHERE X.CODIGO = T.CLIENTE)`
		: `(SELECT COALESCE(NULLIF(TRIM(X.RAZAO_SOCIAL), ''), TRIM(X.NOME_FANTASIA)) FROM ${b.PUB()}.cad_forn X WHERE X.CODIGO = T.FORNECEDOR)`;
	const [r] = await b.consultar(`SELECT T.CODIGO AS codigo, TRIM(T.DOCUMENTO) AS documento, T.VALOR AS valor, T.VALOR_PAGO AS valor_pago, T.FILIAL AS filial,
			DATE_FORMAT(T.VENCIMENTO, '%Y-%m-%d') AS vencimento, DATE_FORMAT(IF(T.DATA_PGTO > '1900-01-01', T.DATA_PGTO, NULL), '%Y-%m-%d') AS data_pgto,
			${pessoa} AS pessoa
		FROM ${b.FIN()}.${tabela} T WHERE T.CODIGO = :codigo`, { codigo: Number(codigo) }, t);
	let dados = r;
	if (atual) {
		const [cur] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DOCUMENTO) AS documento, VALOR AS valor, VALOR_PAGO AS valor_pago, FILIAL AS filial,
				DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento, DATE_FORMAT(IF(DATA_PGTO > '1900-01-01', DATA_PGTO, NULL), '%Y-%m-%d') AS data_pgto
			FROM ${b.FIN()}.${tabela} WHERE CODIGO = :codigo LOCK IN SHARE MODE`, { codigo: Number(codigo) }, t);
		dados = cur ? { pessoa: r ? r.pessoa : null, ...cur } : null;
	}
	if (!dados) return { codigo: Number(codigo), excluido: true };
	return { ...dados, valor: b.r2(dados.valor), valor_pago: b.r2(dados.valor_pago), baixado: Number(dados.valor_pago) > 0 || !!dados.data_pgto };
}

/**
 * Colunas do próprio cheque que as regras usam, sem JOIN: na gravação são lidas junto com a trava (SELECT ... FOR
 * UPDATE só na linha do cheque), que é leitura atual — a leitura comum da transação pode devolver o retrato antigo.
 */
const COLUNAS_PROPRIAS = () => `ch.CODIGO AS codigo, TRIM(ch.NUM_CHEQUE) AS numero, ch.SITUACAO AS situacao, ch.VALOR AS valor,
	DATE_FORMAT(${cat.data('ch.VENCIMENTO')}, '%Y-%m-%d') AS vencimento, DATE_FORMAT(${cat.data('ch.DATA_BAIXA')}, '%Y-%m-%d') AS baixa,
	ch.CLIENTE AS cliente, TRIM(ch.BANCO) AS banco, TRIM(ch.AGENCIA) AS agencia, TRIM(ch.CONTA) AS conta, TRIM(ch.EMITENTE) AS emitente,
	ch.ALINEA AS alinea, ch.FILIAL_DEPOSITO AS filial, ch.JUROS AS juros, ch.CHAVE_MVTO AS chave_mvto, ch.CONTA_DEPOSITO AS conta_deposito,
	ch.CONTA_DESCONTO AS conta_desconto, ch.CONTA_ORIGEM AS conta_origem, ch.CONTA_DESTINO AS conta_destino, ch.FORNEC_PAGO AS fornecedor,
	ch.RECEB_SUBST AS receb_subst, ch.PGTO_SUBST AS pgto_subst, ch.COD_CAIXA AS cod_caixa, ch.COD_TROCA AS cod_troca, ch.COD_DESC_JUROS AS cod_desc_juros,
	DATE_FORMAT(${cat.data('ch.DATA_ULT_DEVOL')}, '%Y-%m-%d') AS devolucao`;

/** Origem do cheque (catalogo.ORIGEM) por leitura atual: 'R' baixa de recebimento, 'D' entrada de desconto, 'N' avulso. */
async function origemAtual(t, codigo) {
	const [r] = await b.consultar(`SELECT 1 AS x FROM ${b.FIN()}.contas_cheques WHERE EMIT_RECEB = 'R' AND PAGAR_RECEB = 'R' AND CHEQ_EMIT_RECEB = :c LIMIT 1 LOCK IN SHARE MODE`,
		{ c: codigo }, t);
	if (r) return 'R';
	const [d] = await b.consultar(`SELECT 1 AS x FROM ${b.FIN()}.ent_desc WHERE COD_CHEQUE = :c LIMIT 1 LOCK IN SHARE MODE`, { c: codigo }, t);
	return d ? 'D' : 'N';
}

/**
 * Cheque para a tela e para as gravações: lançamento do depósito, caixa, conta de origem, depósito e desconto em que
 * está, títulos substitutos e o que a situação permite. null quando não existe ou é de empresa não liberada.
 * Com `travar` (dentro da transação de uma gravação): trava só a linha do cheque (SELECT ... FOR UPDATE sem JOIN, que
 * travaria também cliente, fornecedor, contas e empresa) e lê com leitura atual o que as regras usam — as colunas do
 * cheque, a origem, o lançamento do depósito, a sessão de caixa e os títulos substitutos. No REPEATABLE READ a leitura
 * comum seguinte usaria o retrato do início da transação; ela fica só para os nomes exibidos.
 */
async function ler(codigo, acesso, { t = null, travar = false } = {}) {
	const cod = Number(codigo) || 0;
	let atual = null;
	if (travar) {
		[atual] = await b.consultar(`SELECT ${COLUNAS_PROPRIAS()} FROM ${b.FIN()}.cheques ch WHERE ch.CODIGO = :codigo FOR UPDATE`, { codigo: cod }, t);
		if (!atual) return null;
	}
	const [lido] = await b.consultar(`SELECT ${COLUNAS_LINHA()}, ch.JUROS AS juros, ch.CHAVE_MVTO AS chave_mvto, ch.CONTA_DEPOSITO AS conta_deposito,
			TRIM(cd.NOME) AS conta_deposito_nome, ch.CONTA_DESCONTO AS conta_desconto, TRIM(ct.NOME) AS conta_desconto_nome, ch.CONTA_ORIGEM AS conta_origem,
			ch.CONTA_DESTINO AS conta_destino, ch.FORNEC_PAGO AS fornecedor, ${cat.FORNECEDOR} AS fornecedor_nome, ch.RECEB_SUBST AS receb_subst,
			ch.PGTO_SUBST AS pgto_subst, ch.COD_CAIXA AS cod_caixa, ch.COD_TROCA AS cod_troca, ch.COD_DESC_JUROS AS cod_desc_juros,
			DATE_FORMAT(${cat.data('ch.DATA_ULT_DEVOL')}, '%Y-%m-%d') AS devolucao, ${cat.EMPRESA} AS empresa, ${cat.ORIGEM()} AS origem,
			NULLIF(TRIM(cl.CPF), '') AS cliente_documento
		${cat.FROM()} WHERE ch.CODIGO = :codigo AND ${empresasVisiveis(acesso)}`, { codigo: cod }, t);
	if (!lido) return null;
	const c = atual ? { ...lido, ...atual, origem: await origemAtual(t, cod) } : lido;
	const n = (v) => Number(v) || 0;
	const cheque = {
		...linha(c), juros: b.r2(c.juros), chave_mvto: n(c.chave_mvto), conta_deposito: n(c.conta_deposito), conta_deposito_nome: c.conta_deposito_nome || '',
		conta_desconto: n(c.conta_desconto), conta_desconto_nome: c.conta_desconto_nome || '', conta_origem: n(c.conta_origem), conta_destino: n(c.conta_destino),
		fornecedor: n(c.fornecedor), fornecedor_nome: c.fornecedor_nome || '', receb_subst: n(c.receb_subst), pgto_subst: n(c.pgto_subst),
		cod_caixa: n(c.cod_caixa), cod_troca: n(c.cod_troca), cod_desc_juros: n(c.cod_desc_juros), devolucao: c.devolucao, empresa: c.empresa || '',
		origem: c.origem === 'N' ? '' : c.origem, cliente_documento: c.cliente_documento || '',
	};
	const [lanc, caixa, origemConta, deposito, desconto, descontoCancelado, recebimento, pagamento] = await Promise.all([
		cheque.chave_mvto ? lancamentoDoCheque(t, cheque.chave_mvto, travar) : null,
		cheque.cod_caixa ? b.consultar(`SELECT M.CODIGO AS id, M.STATUS AS situacao, M.COD_VEND AS operador, M.COD_CX AS caixa, TRIM(C.NOME) AS caixa_nome,
				COALESCE(NULLIF(TRIM(V.NOME), ''), TRIM(V.APELIDO)) AS operador_nome
			FROM ${b.FIN()}.mov_caixa M LEFT JOIN ${b.FIN()}.ct_mvto C ON C.CODIGO = M.COD_CX LEFT JOIN ${b.PUB()}.cad_vend V ON V.CODIGO = M.COD_VEND
			WHERE M.CODIGO = :id`, { id: cheque.cod_caixa }, t).then((r) => r[0] || null).then((cx) => (travar ? sessaoAtual(t, cheque.cod_caixa, cx) : cx)) : null,
		!cheque.cod_caixa && cheque.conta_origem
			? b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :c`, { c: cheque.conta_origem }, t).then((r) => r[0] || null) : null,
		b.consultar(`SELECT D.CODIGO AS codigo, D.SITUACAO AS situacao, DATE_FORMAT(IF(D.DATA_DEPOSITO > '1900-01-01', D.DATA_DEPOSITO, NULL), '%Y-%m-%d') AS data
			FROM ${b.FIN()}.depos_cheques DC JOIN ${b.FIN()}.depositos D ON D.CODIGO = DC.DEPOSITO WHERE DC.CHEQUE = :c ORDER BY D.CODIGO DESC LIMIT 1`, { c: cheque.codigo }, t)
			.then((r) => r[0] || null),
		b.consultar(`SELECT D.CODIGO AS codigo, D.SITUACAO AS situacao, DATE_FORMAT(IF(D.DATA_DESCONTO > '1900-01-01', D.DATA_DESCONTO, NULL), '%Y-%m-%d') AS data,
				S.VALOR_JUROS AS juros
			FROM ${b.FIN()}.sai_desc S JOIN ${b.FIN()}.desc_cheques D ON D.CODIGO = S.COD_DESC
			WHERE S.COD_CHEQUE = :c AND (S.DATA_CANCEL IS NULL OR S.DATA_CANCEL <= '1899-12-30') ORDER BY D.CODIGO DESC LIMIT 1`, { c: cheque.codigo }, t)
			.then((r) => r[0] || null),
		// Último desconto em que o cheque teve o desconto cancelado (Estornar cancelamento de desconto)
		b.consultar(`SELECT D.CODIGO AS codigo, D.SITUACAO AS situacao, S.CODIGO AS id, DATE_FORMAT(S.DATA_CANCEL, '%Y-%m-%d') AS data_cancel
			FROM ${b.FIN()}.sai_desc S JOIN ${b.FIN()}.desc_cheques D ON D.CODIGO = S.COD_DESC
			WHERE S.COD_CHEQUE = :c AND S.DATA_CANCEL > '1900-01-01' ORDER BY S.CODIGO DESC LIMIT 1`, { c: cheque.codigo }, t)
			.then((r) => r[0] || null),
		substituto(t, 'R', cheque.receb_subst, { atual: travar }),
		substituto(t, 'P', cheque.pgto_subst, { atual: travar }),
	]);
	cheque.lancamento = lanc;
	cheque.caixa = caixa ? { ...caixa, id: n(caixa.id), operador: n(caixa.operador), caixa: n(caixa.caixa) } : null;
	const nomeCaixa = caixa ? String(caixa.caixa_nome || caixa.caixa) : '';
	cheque.conta_origem_nome = caixa ? `${/^caixa\b/i.test(nomeCaixa) ? '' : 'Caixa '}${nomeCaixa} (sessão ${caixa.id})` : (origemConta ? origemConta.nome : '');
	cheque.deposito = deposito;
	cheque.desconto = desconto ? { ...desconto, juros: b.r2(desconto.juros) } : null;
	cheque.desconto_cancelado = descontoCancelado ? { ...descontoCancelado, codigo: n(descontoCancelado.codigo), id: n(descontoCancelado.id) } : null;
	cheque.recebimento_substituto = recebimento;
	cheque.pagamento_substituto = pagamento;
	cheque.acoes = regras.acoes(cheque, acesso.usuario);
	cheque.campos_alteraveis = regras.camposAlteraveis(cheque);
	cheque.opcoes_devolucao = regras.opcoesDevolucao(cheque, cheque.situacao === 'C' ? 0 : 11);
	return cheque;
}

/**
 * Lançamento do depósito/desconto do cheque. Com `atual`, conta, valor, centro e conciliação vêm de leitura atual
 * (LOCK IN SHARE MODE na linha do mv_conta); null quando o lançamento não existe mais.
 */
async function lancamentoDoCheque(t, id, atual) {
	const exibido = await emitidos.lancamento(id, t);
	if (!atual) return exibido;
	const [cur] = await b.consultar(`SELECT CODIGO AS id, CONTA AS conta, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data, CREDITO_DEBITO AS tipo, VALOR AS valor,
			CONCILIADO AS conciliado, CENTRO_CUSTO AS plano, LIG_ID_CENTROCUSTO AS centro
		FROM ${b.FIN()}.mv_conta WHERE CODIGO = :id LOCK IN SHARE MODE`, { id: Number(id) || 0 }, t);
	if (!cur) return null;
	return { ...(exibido || {}), ...cur, valor: b.r2(cur.valor), plano: Number(cur.plano) || 0, centro: Number(cur.centro) || 0 };
}

/**
 * Situação e operador da sessão de caixa do cheque por leitura atual (FOR UPDATE na linha da sessão: as gravações do
 * cheque em caixa — trocar, excluir — regravam os saldos da sessão em seguida).
 */
async function sessaoAtual(t, id, exibida) {
	const [cur] = await b.consultar(`SELECT CODIGO AS id, STATUS AS situacao, COD_VEND AS operador, COD_CX AS caixa FROM ${b.FIN()}.mov_caixa WHERE CODIGO = :id FOR UPDATE`,
		{ id: Number(id) || 0 }, t);
	return cur ? { ...(exibida || {}), ...cur } : null;
}

/**
 * Títulos recebidos (R, origem) e pagos (P, destino) com os cheques (Origem/Destino... do desktop):
 * Map código do cheque → [{ tipo, titulo, documento, pessoa, valor, vencimento, valor_pago, data_pgto }].
 * Títulos que viraram outro por agrupamento (AGRUP_DESTINO) ficam fora, como no desktop.
 */
async function titulosDe(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((x) => x > 0))];
	if (!lista.length) return new Map();
	const linhas = await b.consultar(`SELECT x.CHEQ_EMIT_RECEB AS cheque, x.PAGAR_RECEB AS tipo, x.CT_PAGAR_RECEB AS titulo,
			COALESCE(TRIM(cr.DOCUMENTO), TRIM(cp.DOCUMENTO)) AS documento,
			IF(x.PAGAR_RECEB = 'R', TRIM(cl.NOME), COALESCE(NULLIF(TRIM(fo.RAZAO_SOCIAL), ''), TRIM(fo.NOME_FANTASIA))) AS pessoa,
			IF(x.PAGAR_RECEB = 'R', cr.CLIENTE, cp.FORNECEDOR) AS pessoa_codigo, COALESCE(cr.FILIAL, cp.FILIAL) AS filial,
			COALESCE(cr.VALOR, cp.VALOR) AS valor, COALESCE(cr.VALOR_PAGO, cp.VALOR_PAGO) AS valor_pago,
			DATE_FORMAT(COALESCE(cr.VENCIMENTO, cp.VENCIMENTO), '%Y-%m-%d') AS vencimento,
			DATE_FORMAT(IF(COALESCE(cr.DATA_PGTO, cp.DATA_PGTO) > '1900-01-01', COALESCE(cr.DATA_PGTO, cp.DATA_PGTO), NULL), '%Y-%m-%d') AS data_pgto
		FROM ${b.FIN()}.contas_cheques x
		LEFT JOIN ${b.FIN()}.ct_receb cr ON cr.CODIGO = x.CT_PAGAR_RECEB AND x.PAGAR_RECEB = 'R'
		LEFT JOIN ${b.FIN()}.ct_pagar cp ON cp.CODIGO = x.CT_PAGAR_RECEB AND x.PAGAR_RECEB = 'P'
		LEFT JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = cr.CLIENTE
		LEFT JOIN ${b.PUB()}.cad_forn fo ON fo.CODIGO = cp.FORNECEDOR
		WHERE x.EMIT_RECEB = 'R' AND x.CHEQ_EMIT_RECEB IN (:lista)
		  AND IFNULL(IF(x.PAGAR_RECEB = 'R', cr.AGRUP_DESTINO, cp.AGRUP_DESTINO), 0) = 0
		ORDER BY x.CHEQ_EMIT_RECEB, x.PAGAR_RECEB DESC, COALESCE(cr.VENCIMENTO, cp.VENCIMENTO), x.CT_PAGAR_RECEB`, { lista });
	const mapa = new Map();
	for (const l of linhas) {
		const k = Number(l.cheque);
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push({
			tipo: l.tipo, titulo: Number(l.titulo), documento: l.documento || '', pessoa: l.pessoa || '', pessoa_codigo: Number(l.pessoa_codigo) || 0,
			filial: Number(l.filial) || 0, valor: b.r2(l.valor), valor_pago: b.r2(l.valor_pago), vencimento: l.vencimento, data_pgto: l.data_pgto,
		});
	}
	return mapa;
}

/** Origem (títulos recebidos) e destino (pagamentos, depósito ou desconto) de um cheque já lido. */
async function origemDestino(cheque) {
	const titulos = (await titulosDe([cheque.codigo])).get(cheque.codigo) || [];
	let conta = null;
	if (cheque.lancamento) {
		const [mv] = await b.consultar(`SELECT TRIM(C.NOME) AS nome, TRIM(C.BANCO) AS banco, TRIM(C.AGENCIA) AS agencia, TRIM(C.CONTA) AS conta
			FROM ${b.FIN()}.ct_mvto C WHERE C.CODIGO = :c`, { c: cheque.lancamento.conta });
		conta = { ...(mv || {}), lancamento: cheque.lancamento.id, data: cheque.lancamento.data, conciliado: cheque.lancamento.conciliado === 'S',
			tipo: cheque.conta_desconto ? 'desconto' : 'deposito' };
	}
	return {
		origem: titulos.filter((x) => x.tipo === 'R'),
		pagamentos: titulos.filter((x) => x.tipo === 'P'),
		conta, deposito: cheque.deposito, desconto: cheque.desconto,
		recebimento_substituto: cheque.recebimento_substituto, pagamento_substituto: cheque.pagamento_substituto,
	};
}

/**
 * Cheques já cadastrados com o mesmo banco, agência, conta e número; `exceto`: o próprio. As colunas são latin1 sem
 * diferenciar maiúsculas (e o MySQL ignora espaços à direita), e a busca usa o índice (AGENCIA, NUM_CHEQUE).
 */
async function repetidos(t, { banco, agencia, conta, numero }, exceto = 0) {
	return b.consultar(`SELECT CODIGO AS codigo, TRIM(NUM_CHEQUE) AS numero, TRIM(BANCO) AS banco, TRIM(AGENCIA) AS agencia, TRIM(CONTA) AS conta,
			VALOR AS valor, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento, SITUACAO AS situacao
		FROM ${b.FIN()}.cheques
		WHERE AGENCIA = :agencia AND NUM_CHEQUE = :numero AND CONTA = :conta AND LEFT(TRIM(BANCO), 3) = LEFT(:banco, 3) AND CODIGO <> :exceto LIMIT 5`,
	{ banco: String(banco || ''), agencia: String(agencia || '').trim(), conta: String(conta || '').trim(), numero: String(numero || '').trim(), exceto: Number(exceto) || 0 }, t);
}

module.exports = {
	LIMITE_LISTA, LIMITE_RELATORIO, condicoes, ordem, listar, relatorio, ler, titulosDe, origemDestino, repetidos, empresasVisiveis, listaSituacoes,
	contas: emitidos.contas, conta: emitidos.conta,
};
