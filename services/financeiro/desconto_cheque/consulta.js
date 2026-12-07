const b = require('../baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const chequesConsulta = require('../cheque_recebido/consulta');
const regrasCheque = require('../cheque_recebido/regras');
const calc = require('./calculo');
const cat = require('./catalogo');

/*
 * Leituras dos descontos de cheques (DescCheques.pas e CadDescCheques.pas do desktop): listagem, um desconto com os
 * cheques, os cheques de entrada, os pagamentos dos encargos e o que a situação permite, e os cheques que podem entrar
 * num desconto.
 *
 * `acesso` = { usuario, todos, filiais, condicaoFilial }: filiais = empresas liberadas ao usuário (null = todas); o
 * desconto é da empresa D.FILIAL, e os cheques seguem a visibilidade da tela de cheques recebidos.
 */

const LIMITE_LISTA = 500;
const LIMITE_RELATORIO = 2000;
const LIMITE_EXPORTACAO = 20000;
const LIMITE_DISPONIVEIS = 1000;
const CAMPOS_DATA = { cadastro: 'D.DATA_CADASTRO', desconto: 'D.DATA_DESCONTO', efetivacao: 'D.DATA_EFETIVACAO' };

const n = (v) => Number(v) || 0;
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const numero = (v) => { const x = Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(x) ? x : 0; };
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);
const COM_DATA = (c) => `(${c} > '1900-01-01')`;
const SEM_DATA = (c) => `(${c} IS NULL OR ${c} <= '1900-01-01')`;

/** Empresas liberadas ao usuário sobre D.FILIAL (supervisor e acesso restrito: todas). */
function empresasVisiveis(acesso) {
	if (!Array.isArray(acesso.filiais)) return '1 = 1';
	const lista = acesso.filiais.map(Number).filter((x) => Number.isInteger(x));
	return lista.length ? `D.FILIAL IN (${lista.join(',')})` : '1 = 0';
}

/**
 * Condições da listagem. Texto: cada palavra no código, empresa, fornecedor (código, razão social, fantasia), conta ou
 * histórico; número também no valor em dinheiro, no total dos cheques e nos números dos cheques do desconto.
 */
function condicoes(q, acesso, { semSituacao = false } = {}) {
	const where = ['D.CODIGO > 0', empresasVisiveis(acesso)];
	const repl = {};
	if (!semSituacao && cat.SITUACOES[q.situacao]) { where.push('D.SITUACAO = :situacao'); repl.situacao = q.situacao; }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${escaparLike(p)}%`;
		const ou = [`E.NOME_REDUZ LIKE :t${i}`, `E.NOME_FANTASIA LIKE :t${i}`, `F.RAZAO_SOCIAL LIKE :t${i}`, `F.NOME_FANTASIA LIKE :t${i}`, `M.NOME LIKE :t${i}`,
			`${cat.HISTORICO} LIKE :t${i}`];
		const v = p.replace(/\./g, '').replace(',', '.');
		if (/^\d+(\.\d{1,2})?$/.test(v)) {
			repl[`n${i}`] = Number(v);
			ou.push(`D.VALOR_DINHEIRO = :n${i}`, `${cat.TOTAL_CHEQUES()} = :n${i}`);
			if (/^\d+$/.test(v)) {
				repl[`s${i}`] = p;
				ou.push(`D.CODIGO = :n${i}`, `D.FORNECEDOR = :n${i}`, `EXISTS (SELECT 1 FROM ${b.FIN()}.sai_desc X JOIN ${b.FIN()}.cheques Y ON Y.CODIGO = X.COD_CHEQUE
					WHERE X.COD_DESC = D.CODIGO AND TRIM(Y.NUM_CHEQUE) = :s${i})`);
			}
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	if (n(q.conta) > 0) { where.push('D.CONTA = :conta'); repl.conta = n(q.conta); }
	if (n(q.filial) > 0) { where.push('D.FILIAL = :filial'); repl.filial = n(q.filial); }
	if (n(q.fornecedor) > 0) { where.push('D.FORNECEDOR = :fornecedor'); repl.fornecedor = n(q.fornecedor); }
	const coluna = CAMPOS_DATA[q.campo_data] || CAMPOS_DATA.desconto;
	if (dataIso(q.data_inicial)) { where.push(`${coluna} >= :data_ini`); repl.data_ini = q.data_inicial; }
	if (dataIso(q.data_final)) { where.push(`${coluna} <= :data_fim`); repl.data_fim = q.data_final; }
	if (numero(q.valor_inicial) > 0) { where.push(`${cat.TOTAL_CHEQUES()} >= :vmin`); repl.vmin = numero(q.valor_inicial); }
	if (numero(q.valor_final) > 0) { where.push(`${cat.TOTAL_CHEQUES()} <= :vmax`); repl.vmax = numero(q.valor_final); }
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

const COLUNAS_LINHA = () => `D.CODIGO AS codigo, D.SITUACAO AS situacao, D.FILIAL AS filial, ${cat.EMPRESA} AS empresa,
	DATE_FORMAT(${cat.data('D.DATA_CADASTRO')}, '%Y-%m-%d') AS data_cadastro, DATE_FORMAT(${cat.data('D.DATA_DESCONTO')}, '%Y-%m-%d') AS data_desconto,
	DATE_FORMAT(${cat.data('D.DATA_EFETIVACAO')}, '%Y-%m-%d') AS data_efetivacao, D.VALOR_DINHEIRO AS dinheiro, D.VALOR_IOF AS iof, D.VALOR_TARIFAS AS tarifas,
	D.CONTA AS conta, TRIM(M.NOME) AS conta_nome, TRIM(M.BANCO) AS conta_banco, TRIM(M.AGENCIA) AS conta_agencia, TRIM(M.CONTA) AS conta_numero,
	IFNULL(D.FORNECEDOR, 0) AS fornecedor, ${cat.FORNECEDOR} AS fornecedor_nome, TRIM(F.RAZAO_SOCIAL) AS fornecedor_razao,
	IFNULL(D.CLIENTE, 0) AS cliente, TRIM(CL.NOME) AS cliente_nome, IFNULL(D.LIG_ID_CENTROCUSTO, 0) AS centro, TRIM(CC.NOME) AS centro_nome,
	${cat.HISTORICO} AS historico, ${cat.QTD_CHEQUES()} AS cheques, ${cat.TOTAL_CHEQUES()} AS total_cheques, ${cat.JUROS()} AS juros,
	${cat.ENCARGOS()} AS encargos, ${cat.ENTRADA()} AS entrada, ${cat.TOTAL_ENTRADA()} AS total_entrada, ${cat.QTD_CANCELADOS()} AS cancelados`;

function linha(l) {
	const centro = n(l.centro);
	return {
		...l, codigo: n(l.codigo), situacao_texto: cat.SITUACOES[l.situacao] || l.situacao, filial: n(l.filial), empresa: l.empresa || '',
		dinheiro: b.r2(l.dinheiro), iof: b.r2(l.iof), tarifas: b.r2(l.tarifas), conta: n(l.conta), conta_nome: l.conta_nome || '',
		fornecedor: n(l.fornecedor), fornecedor_nome: l.fornecedor_nome || '', fornecedor_razao: l.fornecedor_razao || '', cliente: n(l.cliente),
		cliente_nome: l.cliente_nome || '', centro, centro_nome: l.centro_nome || '', centro_texto: centro ? `${centro} - ${l.centro_nome || '(não existe mais)'}` : '',
		historico: l.historico || '', cheques: n(l.cheques), total_cheques: b.r2(l.total_cheques), juros: b.r2(l.juros), encargos: b.r2(l.encargos),
		entrada: b.r2(l.entrada), total_entrada: b.r2(l.total_entrada), cancelados: n(l.cancelados),
	};
}

/** Ordem pedida pela grid (`[{campo, ordem}]`); padrão do desktop: do mais novo para o mais antigo. */
function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, D.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, D.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 'D.CODIGO DESC';
}

/** Listagem: { total, data, resumo: { quantidade, valor (total dos cheques), situacoes: { A: {qtd, valor}, D } } }. */
async function listar(q, acesso, { extras = [], limiteMaximo = LIMITE_LISTA } = {}) {
	const cond = condicoes(q, acesso);
	const catalogo = cat.colunas();
	const s = condicoes(q, acesso, { semSituacao: true });
	const [[contagem], porSituacao] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS total, IFNULL(SUM(${cat.TOTAL_CHEQUES()}), 0) AS valor ${cat.FROM()} WHERE ${cond.where}`, cond.repl),
		q.sem_resumo === '1' ? [] : b.consultar(`SELECT D.SITUACAO AS situacao, COUNT(*) AS qtd, IFNULL(SUM(${cat.TOTAL_CHEQUES()}), 0) AS valor ${cat.FROM()} WHERE ${s.where} GROUP BY D.SITUACAO`, s.repl),
	]);
	const total = n(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedidoLimite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedidoLimite > 0 ? Math.min(pedidoLimite, limiteMaximo) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${COLUNAS_LINHA()} ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		${cat.FROM()} WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const situacoes = Object.fromEntries(Object.keys(cat.SITUACOES).map((x) => [x, { qtd: 0, valor: 0 }]));
	for (const x of porSituacao) if (situacoes[x.situacao]) situacoes[x.situacao] = { qtd: n(x.qtd), valor: b.r2(x.valor) };
	return { total, data: linhas.map(linha), resumo: { quantidade: total, valor: b.r2(contagem.valor), situacoes } };
}

const SQL_CHEQUES = () => `SELECT S.COD_DESC AS desconto, S.CODIGO AS id, S.VALOR_JUROS AS valor_juros, DATE_FORMAT(IF(S.DATA_CANCEL > '1900-01-01', S.DATA_CANCEL, NULL), '%Y-%m-%d') AS data_cancel,
		ch.CODIGO AS codigo, TRIM(ch.NUM_CHEQUE) AS numero, ch.SITUACAO AS situacao, ch.VALOR AS valor,
		DATE_FORMAT(IF(ch.VENCIMENTO > '1900-01-01', ch.VENCIMENTO, NULL), '%Y-%m-%d') AS vencimento, TRIM(ch.BANCO) AS banco, TRIM(ch.AGENCIA) AS agencia,
		TRIM(ch.CONTA) AS conta, TRIM(ch.EMITENTE) AS emitente, ch.CLIENTE AS cliente, IF(ch.CLIENTE = 0, '(Múltiplos clientes)', TRIM(cl.NOME)) AS cliente_nome,
		ch.ALINEA AS alinea, ch.CHAVE_MVTO AS chave_mvto, ch.CONTA_DESCONTO AS conta_desconto, ch.COD_DESC_JUROS AS cod_desc_juros,
		ch.RECEB_SUBST AS receb_subst, ch.PGTO_SUBST AS pgto_subst, mv.CODIGO AS mv_id, mv.CONCILIADO AS mv_conciliado,
		DATE_FORMAT(mv.DATA_MVTO, '%Y-%m-%d') AS mv_data, mv.VALOR AS mv_valor, mv.CONTA AS mv_conta
	FROM ${b.FIN()}.sai_desc S
	JOIN ${b.FIN()}.cheques ch ON ch.CODIGO = S.COD_CHEQUE
	LEFT JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = ch.CLIENTE AND ch.CLIENTE > 0
	LEFT JOIN ${b.FIN()}.mv_conta mv ON mv.CODIGO = ch.CHAVE_MVTO AND ch.CHAVE_MVTO > 0`;

function chequeDaLinha(c, dataDesconto) {
	const cheque = {
		id: n(c.id), codigo: n(c.codigo), numero: c.numero || '', situacao: c.situacao, situacao_texto: regrasCheque.SITUACOES[c.situacao] || c.situacao,
		valor: b.r2(c.valor), valor_juros: b.r2(c.valor_juros), vencimento: c.vencimento || '', banco: c.banco || '', agencia: c.agencia || '',
		conta: c.conta || '', emitente: c.emitente || '', cliente: n(c.cliente), cliente_nome: c.cliente_nome || '', alinea: n(c.alinea),
		alinea_texto: regrasCheque.textoAlinea(c.alinea), chave_mvto: n(c.chave_mvto), conta_desconto: n(c.conta_desconto), cod_desc_juros: n(c.cod_desc_juros),
		receb_subst: n(c.receb_subst), pgto_subst: n(c.pgto_subst), data_cancel: c.data_cancel || '', cancelado: !!c.data_cancel,
		lancamento: c.mv_id ? { id: n(c.mv_id), conciliado: c.mv_conciliado === 'S', data: c.mv_data, valor: b.r2(c.mv_valor), conta: n(c.mv_conta) } : null,
	};
	cheque.dias = dataDesconto && cheque.vencimento ? calc.dias(cheque, dataDesconto) : 0;
	cheque.percentual = calc.percentualDe(cheque.valor, cheque.valor_juros);
	return cheque;
}

/**
 * Cheques de um desconto (sai_desc + cheques), com o lançamento de crédito de cada um. Com `atual` (gravações, depois
 * da trava do desconto): sai_desc e cheques lidos com FOR UPDATE (sem os JOIN de nomes) e os lançamentos com FOR
 * UPDATE — no REPEATABLE READ a leitura comum usaria o retrato do início da transação.
 */
async function chequesDoDesconto(codigo, dataDesconto, t = null, { atual = false } = {}) {
	if (!atual) {
		const linhas = await b.consultar(`${SQL_CHEQUES()} WHERE S.COD_DESC = :codigo ORDER BY ch.VENCIMENTO, ch.CODIGO`, { codigo: n(codigo) }, t);
		return linhas.map((c) => chequeDaLinha(c, dataDesconto));
	}
	const linhas = await b.consultar(`SELECT S.CODIGO AS id, S.VALOR_JUROS AS valor_juros, DATE_FORMAT(IF(S.DATA_CANCEL > '1900-01-01', S.DATA_CANCEL, NULL), '%Y-%m-%d') AS data_cancel,
			ch.CODIGO AS codigo, TRIM(ch.NUM_CHEQUE) AS numero, ch.SITUACAO AS situacao, ch.VALOR AS valor,
			DATE_FORMAT(IF(ch.VENCIMENTO > '1900-01-01', ch.VENCIMENTO, NULL), '%Y-%m-%d') AS vencimento, TRIM(ch.BANCO) AS banco, TRIM(ch.AGENCIA) AS agencia,
			TRIM(ch.CONTA) AS conta, TRIM(ch.EMITENTE) AS emitente, ch.CLIENTE AS cliente, ch.ALINEA AS alinea, ch.CHAVE_MVTO AS chave_mvto,
			ch.CONTA_DESCONTO AS conta_desconto, ch.COD_DESC_JUROS AS cod_desc_juros, ch.RECEB_SUBST AS receb_subst, ch.PGTO_SUBST AS pgto_subst
		FROM ${b.FIN()}.sai_desc S JOIN ${b.FIN()}.cheques ch ON ch.CODIGO = S.COD_CHEQUE
		WHERE S.COD_DESC = :codigo ORDER BY ch.VENCIMENTO, ch.CODIGO FOR UPDATE`, { codigo: n(codigo) }, t);
	if (!linhas.length) return [];
	const chaves = [...new Set(linhas.map((c) => n(c.chave_mvto)).filter((x) => x > 0))];
	const [lancamentos, nomes] = await Promise.all([
		chaves.length ? b.consultar(`SELECT CODIGO AS mv_id, CONCILIADO AS mv_conciliado, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS mv_data, VALOR AS mv_valor, CONTA AS mv_conta
			FROM ${b.FIN()}.mv_conta WHERE CODIGO IN (:chaves) FOR UPDATE`, { chaves }, t) : [],
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PUB()}.cad_clie WHERE CODIGO IN (:clientes)`,
			{ clientes: [...new Set(linhas.map((c) => n(c.cliente)).filter((x) => x > 0))].concat([0]) }, t),
	]);
	const porChave = new Map(lancamentos.map((l) => [n(l.mv_id), l]));
	const nomePor = new Map(nomes.map((x) => [n(x.codigo), x.nome]));
	return linhas.map((c) => chequeDaLinha({
		...c, cliente_nome: n(c.cliente) === 0 ? '(Múltiplos clientes)' : nomePor.get(n(c.cliente)) || '', ...(porChave.get(n(c.chave_mvto)) || {}),
	}, dataDesconto));
}

/**
 * Cheques de entrada do desconto (ent_desc) com a situação do cheque criado ao efetuar. `movimentado`: o cheque criado
 * já saiu da carteira (depositado, usado, descontado, no caixa, devolvido ou em outro desconto) e impede o estorno.
 */
async function entradasDoDesconto(codigo, t = null, { atual = false } = {}) {
	const linhas = await b.consultar(`SELECT CODIGO AS id, SEQ AS seq, TRIM(BANCO) AS banco, TRIM(AGENCIA) AS agencia, TRIM(CONTA) AS conta, TRIM(NUM_CHEQUE) AS numero,
			VALOR AS valor, DATE_FORMAT(IF(VENCIMENTO > '1900-01-01', VENCIMENTO, NULL), '%Y-%m-%d') AS vencimento, TRIM(EMITENTE) AS emitente, COD_CHEQUE AS cheque
		FROM ${b.FIN()}.ent_desc WHERE COD_DESC = :codigo ORDER BY SEQ, CODIGO ${atual ? 'FOR UPDATE' : ''}`, { codigo: n(codigo) }, t);
	const criados = [...new Set(linhas.map((l) => n(l.cheque)).filter((x) => x > 0))];
	const lidos = criados.length ? await b.consultar(`SELECT ch.CODIGO AS codigo, ch.SITUACAO AS situacao, ch.CHAVE_MVTO AS chave_mvto, ch.COD_CAIXA AS cod_caixa,
			ch.RECEB_SUBST AS receb_subst, ch.PGTO_SUBST AS pgto_subst, ch.ALINEA AS alinea
		FROM ${b.FIN()}.cheques ch WHERE ch.CODIGO IN (:criados) ${atual ? 'FOR UPDATE' : ''}`, { criados }, t) : [];
	const usos = criados.length ? await b.consultar(`SELECT COD_CHEQUE AS cheque FROM ${b.FIN()}.sai_desc WHERE COD_CHEQUE IN (:criados)
		UNION ALL SELECT CHEQUE AS cheque FROM ${b.FIN()}.depos_cheques WHERE CHEQUE IN (:criados) ${atual ? 'LOCK IN SHARE MODE' : ''}`, { criados }, t) : [];
	const porCodigo = new Map(lidos.map((c) => [n(c.codigo), c]));
	const usados = new Set(usos.map((u) => n(u.cheque)));
	return linhas.map((l) => {
		const c = porCodigo.get(n(l.cheque));
		const movimentado = !!c && (c.situacao !== 'C' || n(c.chave_mvto) > 0 || n(c.cod_caixa) > 0 || n(c.receb_subst) > 0 || n(c.pgto_subst) > 0
			|| n(c.alinea) > 0 || usados.has(n(c.codigo)));
		return {
			id: n(l.id), seq: n(l.seq), banco: l.banco || '', agencia: l.agencia || '', conta: l.conta || '', numero: l.numero || '', valor: b.r2(l.valor),
			vencimento: l.vencimento || '', emitente: l.emitente || '', cheque: n(l.cheque), cheque_existe: !!c,
			cheque_situacao: c ? c.situacao : '', cheque_situacao_texto: c ? regrasCheque.SITUACOES[c.situacao] || c.situacao : '', movimentado,
		};
	});
}

/** Pagamentos gerados ao efetuar (juros, IOF e tarifas), com o lançamento de cada um e se já está conciliado. */
async function pagamentosDoDesconto(d, t = null, { atual = false } = {}) {
	const lista = [['juros', 'Juros', d.pgto_juros], ['iof', 'IOF', d.pgto_iof], ['tarifas', 'Outras tarifas', d.pgto_tarifas]].filter(([, , c]) => n(c) > 0);
	if (!lista.length) return [];
	const codigos = lista.map(([, , c]) => n(c));
	const [titulos, vinculos] = await Promise.all([
		b.consultar(`SELECT CODIGO AS codigo, VALOR AS valor, DATE_FORMAT(IF(DATA_PGTO > '1900-01-01', DATA_PGTO, NULL), '%Y-%m-%d') AS data_pagamento
			FROM ${b.FIN()}.ct_pagar WHERE CODIGO IN (:codigos)`, { codigos }, t),
		// Lançamentos dos pagamentos (contas_mvtos → mv_conta); nas gravações, o mv_conta é lido atual (FOR UPDATE)
		b.consultar(`SELECT X.CT_PAGAR_RECEB AS titulo, X.MVTO_CONTA AS lancamento, Z.CONCILIADO AS conciliado
			FROM ${b.FIN()}.contas_mvtos X LEFT JOIN ${b.FIN()}.mv_conta Z ON Z.CODIGO = X.MVTO_CONTA
			WHERE X.PAGAR_RECEB = 'P' AND X.CT_PAGAR_RECEB IN (:codigos) ${atual ? 'FOR UPDATE' : ''}`, { codigos }, t),
	]);
	const porCodigo = new Map(titulos.map((x) => [n(x.codigo), x]));
	return lista.map(([chave, tipo, codigo]) => {
		const x = porCodigo.get(n(codigo));
		const v = vinculos.filter((y) => n(y.titulo) === n(codigo));
		return {
			chave, tipo, codigo: n(codigo), existe: !!x, valor: x ? b.r2(x.valor) : 0, data_pagamento: x ? x.data_pagamento : '',
			lancamentos: v.map((y) => n(y.lancamento)), conciliado: v.some((y) => y.conciliado === 'S'),
		};
	});
}

/** O que a situação do desconto permite: { alterar, efetuar, estornar, excluir } com { pode, motivo }. */
function acoes(d) {
	const sim = { pode: true, motivo: '' };
	const nao = (motivo) => ({ pode: false, motivo });
	const aberto = d.situacao === 'A';
	const cancelados = d.cheques_lista.filter((c) => c.cancelado);
	const conciliados = d.cheques_lista.filter((c) => !c.cancelado && c.lancamento && c.lancamento.conciliado).length
		+ (d.movimento && d.movimento.conciliado ? 1 : 0) + d.pagamentos.filter((p) => p.conciliado).length;
	const movimentados = d.entradas.filter((e) => e.movimentado);
	const estornar = (() => {
		if (aberto) return nao('Este desconto ainda não foi efetuado.');
		if (cancelados.length) return nao(`${cancelados.length === 1 ? 'Um cheque deste desconto teve' : `${cancelados.length} cheques deste desconto tiveram`} o desconto cancelado: estorne o cancelamento em Cheques recebidos antes de estornar o desconto.`);
		if (conciliados) return nao(`${conciliados === 1 ? 'Um lançamento' : `${conciliados} lançamentos`} deste desconto já ${conciliados === 1 ? 'está conciliado' : 'estão conciliados'} na conta: desfaça a conciliação antes de estornar.`);
		if (movimentados.length) return nao(`${movimentados.length === 1 ? 'O cheque de entrada' : `${movimentados.length} cheques de entrada`} nº ${movimentados.map((e) => e.numero).join(', ')} já ${movimentados.length === 1 ? 'foi movimentado' : 'foram movimentados'} (depositado, usado, devolvido ou em outro desconto): desfaça esse movimento antes de estornar.`);
		return sim;
	})();
	return {
		alterar: aberto ? sim : nao('Desconto já efetuado: estorne o desconto antes de alterar.'),
		efetuar: !aberto ? nao('Este desconto já foi efetuado.') : (d.cheques_lista.length ? sim : nao('O desconto não tem cheques.')),
		estornar,
		excluir: aberto ? sim : nao('Desconto já efetuado: estorne o desconto antes de excluir.'),
	};
}

const PLANO = (alias, coluna) => `(SELECT TRIM(SUBSTRING_INDEX(${alias}.NOME, '\\r', 1)) FROM ${b.PRI()}.plano_financeiro ${alias} WHERE ${alias}.CODIGO = D.${coluna} AND D.${coluna} > 0)`;
const COLUNAS_PROPRIAS = () => `D.CODIGO AS codigo, D.SITUACAO AS situacao, D.FILIAL AS filial, DATE_FORMAT(${cat.data('D.DATA_DESCONTO')}, '%Y-%m-%d') AS data_desconto,
	D.CONTA AS conta, D.CONTA_ENTRADA AS plano_dinheiro, D.CONTA_JUROS AS plano_juros, D.CONTA_IOF AS plano_iof, D.CONTA_TARIFAS AS plano_tarifas,
	IFNULL(D.LIG_ID_CENTROCUSTO, 0) AS centro, IFNULL(D.FORNECEDOR, 0) AS fornecedor, IFNULL(D.CLIENTE, 0) AS cliente, D.VALOR_DINHEIRO AS dinheiro,
	D.VALOR_IOF AS iof, D.VALOR_TARIFAS AS tarifas, D.MOVIMENTO AS movimento_id, D.PGTO_JUROS AS pgto_juros, D.PGTO_IOF AS pgto_iof, D.PGTO_TARIFAS AS pgto_tarifas,
	${cat.HISTORICO} AS historico`;

/**
 * Um desconto com os cheques, os cheques de entrada, os pagamentos dos encargos, o que a situação permite e os totais.
 * null fora das empresas liberadas. Com `travar` (gravações): FOR UPDATE só na linha do desconto, e as colunas que as
 * regras usam vêm dessa leitura atual; cheques, entradas e lançamentos também são lidos atuais (na ordem desconto →
 * cheques → conta).
 */
async function ler(codigo, acesso, { t = null, travar = false } = {}) {
	let atual = null;
	if (travar) {
		[atual] = await b.consultar(`SELECT ${COLUNAS_PROPRIAS()} FROM ${b.FIN()}.desc_cheques D WHERE D.CODIGO = :codigo FOR UPDATE`, { codigo: n(codigo) }, t);
		if (!atual) return null;
	}
	const [lido] = await b.consultar(`SELECT ${COLUNAS_LINHA()}, D.CONTA_ENTRADA AS plano_dinheiro, D.CONTA_JUROS AS plano_juros, D.CONTA_IOF AS plano_iof,
			D.CONTA_TARIFAS AS plano_tarifas, D.MOVIMENTO AS movimento_id, D.PGTO_JUROS AS pgto_juros, D.PGTO_IOF AS pgto_iof, D.PGTO_TARIFAS AS pgto_tarifas,
			M.TIPO_CONTA AS conta_tipo, ${PLANO('P1', 'CONTA_ENTRADA')} AS plano_dinheiro_nome, ${PLANO('P2', 'CONTA_JUROS')} AS plano_juros_nome,
			${PLANO('P3', 'CONTA_IOF')} AS plano_iof_nome, ${PLANO('P4', 'CONTA_TARIFAS')} AS plano_tarifas_nome
		${cat.FROM()} WHERE D.CODIGO = :codigo AND ${empresasVisiveis(acesso)}`, { codigo: n(codigo) }, t);
	if (!lido) return null;
	if (atual && Array.isArray(acesso.filiais) && !acesso.filiais.map(Number).includes(n(atual.filial))) return null;
	const base = atual ? { ...lido, ...atual } : lido;
	const d = linha(base);
	for (const k of ['plano_dinheiro', 'plano_juros', 'plano_iof', 'plano_tarifas', 'pgto_juros', 'pgto_iof', 'pgto_tarifas', 'movimento_id']) d[k] = n(base[k]);
	for (const k of ['plano_dinheiro', 'plano_juros', 'plano_iof', 'plano_tarifas']) {
		d[`${k}_nome`] = base[`${k}_nome`] || '';
		d[`${k}_texto`] = d[k] ? `${d[k]} - ${d[`${k}_nome`] || '(não existe mais)'}` : '';
	}
	d.cheques_lista = await chequesDoDesconto(d.codigo, d.data_desconto, t, { atual: travar });
	d.entradas = await entradasDoDesconto(d.codigo, t, { atual: travar });
	d.pagamentos = await pagamentosDoDesconto(d, t, { atual: travar });
	d.movimento = null;
	if (d.movimento_id > 0) {
		const [mv] = await b.consultar(`SELECT CODIGO AS id, CONCILIADO AS conciliado, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data, VALOR AS valor, CONTA AS conta
			FROM ${b.FIN()}.mv_conta WHERE CODIGO = :id ${travar ? 'FOR UPDATE' : ''}`, { id: d.movimento_id }, t);
		d.movimento = mv ? { id: n(mv.id), conciliado: mv.conciliado === 'S', data: mv.data, valor: b.r2(mv.valor), conta: n(mv.conta) } : null;
	}
	const ativos = d.cheques_lista;
	d.totais = calc.totais(ativos, { iof: d.iof, tarifas: d.tarifas, entrada: d.entradas.reduce((s, e) => s + e.valor, 0) }, d.data_desconto);
	d.acoes = acoes(d);
	d.resumo = {
		quantidade: ativos.length, cancelados: ativos.filter((c) => c.cancelado).length,
		lancados: ativos.filter((c) => c.lancamento).length + (d.movimento ? 1 : 0),
		conciliados: ativos.filter((c) => c.lancamento && c.lancamento.conciliado).length + (d.movimento && d.movimento.conciliado ? 1 : 0),
	};
	return d;
}

/**
 * Cheques que podem entrar no desconto (ExibirDadosGrid1 do cadastro): em carteira, fora de outro desconto ativo e de
 * depósito, visíveis ao usuário e, quando o cheque tem empresa (FILIAL_DEPOSITO), só os da empresa do desconto — mais
 * os que já estão no desconto em alteração. filtros: { desconto, filial, texto, vencimento_inicial, vencimento_final }.
 */
async function chequesDisponiveis(filtros, acesso, { limite = LIMITE_DISPONIVEIS } = {}) {
	const desconto = n(filtros.desconto);
	const repl = { desconto };
	const livres = `(ch.SITUACAO = 'C' AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.sai_desc X WHERE X.COD_CHEQUE = ch.CODIGO AND ${SEM_DATA('X.DATA_CANCEL')})
		AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.depos_cheques X WHERE X.CHEQUE = ch.CODIGO))`;
	const deste = `EXISTS (SELECT 1 FROM ${b.FIN()}.sai_desc X WHERE X.COD_CHEQUE = ch.CODIGO AND X.COD_DESC = :desconto AND ${SEM_DATA('X.DATA_CANCEL')})`;
	const cond = [desconto > 0 ? `(${livres} OR ${deste})` : livres, chequesConsulta.empresasVisiveis(acesso)];
	if (n(filtros.filial) > 0) { cond.push('(ch.FILIAL_DEPOSITO = 0 OR ch.FILIAL_DEPOSITO = :filial)'); repl.filial = n(filtros.filial); }
	if (dataIso(filtros.vencimento_inicial)) { cond.push('ch.VENCIMENTO >= :vi'); repl.vi = filtros.vencimento_inicial; }
	if (dataIso(filtros.vencimento_final)) { cond.push('ch.VENCIMENTO <= :vf'); repl.vf = filtros.vencimento_final; }
	String(filtros.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		repl[`t${i}`] = `%${escaparLike(p)}%`;
		const ou = [`ch.NUM_CHEQUE LIKE :t${i}`, `ch.AGENCIA LIKE :t${i}`, `ch.CONTA LIKE :t${i}`, `ch.EMITENTE LIKE :t${i}`, `cl.NOME LIKE :t${i}`];
		const v = p.replace(/\./g, '').replace(',', '.');
		if (/^\d+(\.\d{1,2})?$/.test(v)) { repl[`n${i}`] = Number(v); ou.push(`ch.VALOR = :n${i}`, `ch.CODIGO = :n${i}`); }
		cond.push(`(${ou.join(' OR ')})`);
	});
	const linhas = await b.consultar(`SELECT ch.CODIGO AS codigo, TRIM(ch.NUM_CHEQUE) AS numero, ch.SITUACAO AS situacao, ch.VALOR AS valor,
			DATE_FORMAT(IF(ch.VENCIMENTO > '1900-01-01', ch.VENCIMENTO, NULL), '%Y-%m-%d') AS vencimento, TRIM(ch.BANCO) AS banco, TRIM(ch.AGENCIA) AS agencia,
			TRIM(ch.CONTA) AS conta, TRIM(ch.EMITENTE) AS emitente, ch.CLIENTE AS cliente, IF(ch.CLIENTE = 0, '(Múltiplos clientes)', TRIM(cl.NOME)) AS cliente_nome,
			ch.ALINEA AS alinea, ch.FILIAL_DEPOSITO AS filial,
			IF(${desconto > 0 ? deste : '0 = 1'}, 1, 0) AS no_desconto,
			(SELECT X.VALOR_JUROS FROM ${b.FIN()}.sai_desc X WHERE X.COD_CHEQUE = ch.CODIGO AND X.COD_DESC = :desconto LIMIT 1) AS valor_juros
		FROM ${b.FIN()}.cheques ch
		LEFT JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = ch.CLIENTE AND ch.CLIENTE > 0
		WHERE ${cond.join(' AND ')}
		ORDER BY ch.VENCIMENTO, ch.CODIGO LIMIT ${Number(limite) + 1}`, repl);
	return {
		data: linhas.slice(0, limite).map((c) => ({
			codigo: n(c.codigo), numero: c.numero || '', situacao: c.situacao, valor: b.r2(c.valor), vencimento: c.vencimento || '', banco: c.banco || '',
			agencia: c.agencia || '', conta: c.conta || '', emitente: c.emitente || '', cliente: n(c.cliente), cliente_nome: c.cliente_nome || '',
			alinea: n(c.alinea), alinea_texto: regrasCheque.textoAlinea(c.alinea), filial: n(c.filial), no_desconto: n(c.no_desconto) === 1,
			valor_juros: b.r2(c.valor_juros),
		})),
		mais: linhas.length > limite,
	};
}

/**
 * Descontos para o relatório "Visualizar..." (um, os selecionados ou os filtrados, até `limite`), cada um com os
 * cheques (dias, % e juros), os totais, o prazo médio e a taxa mensal.
 */
async function relatorio(q, acesso, { limite = LIMITE_RELATORIO } = {}) {
	const maximo = Math.min(parseInt(q.limit, 10) > 0 ? parseInt(q.limit, 10) : limite, LIMITE_RELATORIO);
	const codigos = String(q.codigos || '').split(',').map(n).filter((x) => x > 0);
	const filtro = codigos.length ? { ...q, avancado: '' } : q;
	const cond = condicoes(filtro, acesso);
	if (codigos.length) { cond.where += ' AND D.CODIGO IN (:codigos)'; cond.repl.codigos = codigos; }
	const [[contagem]] = await Promise.all([b.consultar(`SELECT COUNT(*) AS total ${cat.FROM()} WHERE ${cond.where}`, cond.repl)]);
	const linhas = await b.consultar(`SELECT ${COLUNAS_LINHA()} ${cat.FROM()} WHERE ${cond.where} ORDER BY ${ordem(q, [])} LIMIT ${maximo}`, cond.repl);
	const data = linhas.map(linha);
	const lista = data.map((d) => d.codigo);
	const cheques = lista.length ? await b.consultar(`${SQL_CHEQUES()} WHERE S.COD_DESC IN (:lista) ORDER BY S.COD_DESC, ch.VENCIMENTO, ch.CODIGO`, { lista }) : [];
	const entradas = lista.length ? await b.consultar(`SELECT COD_DESC AS desconto, TRIM(BANCO) AS banco, TRIM(AGENCIA) AS agencia, TRIM(CONTA) AS conta, TRIM(NUM_CHEQUE) AS numero,
			VALOR AS valor, DATE_FORMAT(IF(VENCIMENTO > '1900-01-01', VENCIMENTO, NULL), '%Y-%m-%d') AS vencimento, TRIM(EMITENTE) AS emitente
		FROM ${b.FIN()}.ent_desc WHERE COD_DESC IN (:lista) ORDER BY COD_DESC, SEQ`, { lista }) : [];
	for (const d of data) {
		d.cheques_lista = cheques.filter((c) => n(c.desconto) === d.codigo).map((c) => chequeDaLinha(c, d.data_desconto));
		d.entradas = entradas.filter((e) => n(e.desconto) === d.codigo).map((e) => ({ ...e, valor: b.r2(e.valor) }));
		d.totais = calc.totais(d.cheques_lista, { iof: d.iof, tarifas: d.tarifas, entrada: d.entrada }, d.data_desconto);
	}
	return { total: n(contagem.total), data, limite: maximo };
}

module.exports = {
	LIMITE_LISTA, LIMITE_DISPONIVEIS, LIMITE_RELATORIO, COM_DATA, SEM_DATA, empresasVisiveis, condicoes, listar, ler, chequesDoDesconto, entradasDoDesconto,
	chequesDisponiveis, relatorio, acoes,
};
