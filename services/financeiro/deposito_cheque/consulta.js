const b = require('../baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const chequesConsulta = require('../cheque_recebido/consulta');
const regrasCheque = require('../cheque_recebido/regras');
const cat = require('./catalogo');

/*
 * Leituras dos depósitos de cheques (DepositoCheques.pas e CadDepositoCheques.pas do desktop): listagem, um depósito
 * com os cheques e o que a situação permite, e os cheques que podem entrar num depósito.
 *
 * `acesso` = { usuario, todos, filiais, condicaoFilial }: filiais = empresas liberadas ao usuário (null = todas); o
 * depósito é da empresa D.FILIAL, e os cheques seguem a visibilidade da tela de cheques recebidos.
 */

const LIMITE_LISTA = 500;
const LIMITE_RELATORIO = 2000;
const LIMITE_EXPORTACAO = 20000;
const LIMITE_DISPONIVEIS = 1000;

const n = (v) => Number(v) || 0;
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const numero = (v) => { const x = Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(x) ? x : 0; };
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);

/** Empresas liberadas ao usuário sobre D.FILIAL (supervisor e acesso restrito: todas). */
function empresasVisiveis(acesso) {
	if (!Array.isArray(acesso.filiais)) return '1 = 1';
	const lista = acesso.filiais.map(Number).filter((x) => Number.isInteger(x));
	return lista.length ? `D.FILIAL IN (${lista.join(',')})` : '1 = 0';
}

/**
 * Condições da listagem. Texto: cada palavra no código, empresa, conta, plano ou histórico; número também no valor e
 * nos números dos cheques do depósito.
 */
function condicoes(q, acesso, { semSituacao = false } = {}) {
	const where = ['D.CODIGO > 0', empresasVisiveis(acesso)];
	const repl = {};
	if (!semSituacao && cat.SITUACOES[q.situacao]) { where.push('D.SITUACAO = :situacao'); repl.situacao = q.situacao; }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		repl[`t${i}`] = `%${escaparLike(p)}%`;
		const ou = [`E.NOME_REDUZ LIKE :t${i}`, `E.NOME_FANTASIA LIKE :t${i}`, `M.NOME LIKE :t${i}`, `P.NOME LIKE :t${i}`, `${cat.HISTORICO} LIKE :t${i}`];
		const v = p.replace(/\./g, '').replace(',', '.');
		if (/^\d+(\.\d{1,2})?$/.test(v)) {
			repl[`n${i}`] = Number(v);
			ou.push(`D.VALOR_TOTAL = :n${i}`);
			if (/^\d+$/.test(v)) {
				repl[`s${i}`] = p;
				ou.push(`D.CODIGO = :n${i}`, `EXISTS (SELECT 1 FROM ${b.FIN()}.depos_cheques X JOIN ${b.FIN()}.cheques Y ON Y.CODIGO = X.CHEQUE
					WHERE X.DEPOSITO = D.CODIGO AND TRIM(Y.NUM_CHEQUE) = :s${i})`);
			}
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	if (n(q.conta) > 0) { where.push('D.CONTA = :conta'); repl.conta = n(q.conta); }
	if (n(q.filial) > 0) { where.push('D.FILIAL = :filial'); repl.filial = n(q.filial); }
	if (n(q.plano) > 0) { where.push('D.PLANO_CONTA = :plano'); repl.plano = n(q.plano); }
	const periodo = (campo, coluna) => {
		if (dataIso(q[`${campo}_inicial`])) { where.push(`${coluna} >= :${campo}_ini`); repl[`${campo}_ini`] = q[`${campo}_inicial`]; }
		if (dataIso(q[`${campo}_final`])) { where.push(`${coluna} <= :${campo}_fim`); repl[`${campo}_fim`] = q[`${campo}_final`]; }
	};
	periodo('deposito', 'D.DATA_DEPOSITO');
	periodo('cadastro', 'D.DATA_CADASTRO');
	if (numero(q.valor_inicial) > 0) { where.push('D.VALOR_TOTAL >= :vmin'); repl.vmin = numero(q.valor_inicial); }
	if (numero(q.valor_final) > 0) { where.push('D.VALOR_TOTAL <= :vmax'); repl.vmax = numero(q.valor_final); }
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

const COLUNAS_LINHA = () => `D.CODIGO AS codigo, D.SITUACAO AS situacao, D.FILIAL AS filial, ${cat.EMPRESA} AS empresa,
	DATE_FORMAT(${cat.data('D.DATA_CADASTRO')}, '%Y-%m-%d') AS data_cadastro, DATE_FORMAT(${cat.data('D.DATA_DEPOSITO')}, '%Y-%m-%d') AS data_deposito,
	D.VALOR_TOTAL AS valor_total, D.CONTA AS conta, TRIM(M.NOME) AS conta_nome, TRIM(M.BANCO) AS conta_banco, TRIM(M.AGENCIA) AS conta_agencia,
	TRIM(M.CONTA) AS conta_numero, IFNULL(D.PLANO_CONTA, 0) AS plano, TRIM(SUBSTRING_INDEX(P.NOME, '\\r', 1)) AS plano_nome,
	IFNULL(D.LIG_ID_CENTROCUSTO, 0) AS centro, TRIM(CC.NOME) AS centro_nome, ${cat.HISTORICO} AS historico, ${cat.QTD_CHEQUES()} AS cheques`;

function linha(l) {
	const plano = n(l.plano);
	const centro = n(l.centro);
	return {
		...l, codigo: n(l.codigo), situacao_texto: cat.SITUACOES[l.situacao] || l.situacao, filial: n(l.filial), empresa: l.empresa || '',
		valor_total: b.r2(l.valor_total), conta: n(l.conta), conta_nome: l.conta_nome || '', plano, plano_nome: l.plano_nome || '',
		plano_texto: plano ? `${plano} - ${l.plano_nome || '(não existe mais)'}` : '', centro, centro_nome: l.centro_nome || '',
		centro_texto: centro ? `${centro} - ${l.centro_nome || '(não existe mais)'}` : '', historico: l.historico || '', cheques: n(l.cheques),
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

/** Listagem: { total, data, resumo: { valor, situacoes: { A: {qtd, valor}, D } } }. */
async function listar(q, acesso, { extras = [], limiteMaximo = LIMITE_LISTA } = {}) {
	const cond = condicoes(q, acesso);
	const catalogo = cat.colunas();
	const s = condicoes(q, acesso, { semSituacao: true });
	const [[contagem], porSituacao] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS total, IFNULL(SUM(D.VALOR_TOTAL), 0) AS valor ${cat.FROM()} WHERE ${cond.where}`, cond.repl),
		q.sem_resumo === '1' ? [] : b.consultar(`SELECT D.SITUACAO AS situacao, COUNT(*) AS qtd, IFNULL(SUM(D.VALOR_TOTAL), 0) AS valor ${cat.FROM()} WHERE ${s.where} GROUP BY D.SITUACAO`, s.repl),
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

/** Cheques de um depósito, com o lançamento de crédito de cada um (depois de efetuado). */
async function chequesDoDeposito(codigo, t = null) {
	const linhas = await b.consultar(`SELECT ch.CODIGO AS codigo, TRIM(ch.NUM_CHEQUE) AS numero, ch.SITUACAO AS situacao, ch.VALOR AS valor,
			DATE_FORMAT(IF(ch.VENCIMENTO > '1900-01-01', ch.VENCIMENTO, NULL), '%Y-%m-%d') AS vencimento, TRIM(ch.BANCO) AS banco, TRIM(ch.AGENCIA) AS agencia,
			TRIM(ch.CONTA) AS conta, TRIM(ch.EMITENTE) AS emitente, ch.CLIENTE AS cliente, IF(ch.CLIENTE = 0, '(Múltiplos clientes)', TRIM(cl.NOME)) AS cliente_nome,
			ch.ALINEA AS alinea, ch.CHAVE_MVTO AS chave_mvto, ch.CONTA_DEPOSITO AS conta_deposito, mv.CODIGO AS mv_id, mv.CONCILIADO AS mv_conciliado,
			DATE_FORMAT(mv.DATA_MVTO, '%Y-%m-%d') AS mv_data, mv.VALOR AS mv_valor, mv.CONTA AS mv_conta
		FROM ${b.FIN()}.depos_cheques dc
		JOIN ${b.FIN()}.cheques ch ON ch.CODIGO = dc.CHEQUE
		LEFT JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = ch.CLIENTE AND ch.CLIENTE > 0
		LEFT JOIN ${b.FIN()}.mv_conta mv ON mv.CODIGO = ch.CHAVE_MVTO AND ch.CHAVE_MVTO > 0
		WHERE dc.DEPOSITO = :codigo ORDER BY ch.VENCIMENTO, ch.CODIGO`, { codigo: n(codigo) }, t);
	return linhas.map((c) => ({
		codigo: n(c.codigo), numero: c.numero || '', situacao: c.situacao, situacao_texto: regrasCheque.SITUACOES[c.situacao] || c.situacao, valor: b.r2(c.valor),
		vencimento: c.vencimento || '', banco: c.banco || '', agencia: c.agencia || '', conta: c.conta || '', emitente: c.emitente || '', cliente: n(c.cliente),
		cliente_nome: c.cliente_nome || '', alinea: n(c.alinea), alinea_texto: regrasCheque.textoAlinea(c.alinea), chave_mvto: n(c.chave_mvto),
		conta_deposito: n(c.conta_deposito),
		lancamento: c.mv_id ? { id: n(c.mv_id), conciliado: c.mv_conciliado === 'S', data: c.mv_data, valor: b.r2(c.mv_valor), conta: n(c.mv_conta) } : null,
	}));
}

/** O que a situação do depósito permite: { alterar, efetuar, estornar, excluir } com { pode, motivo }. */
function acoes(d) {
	const sim = { pode: true, motivo: '' };
	const nao = (motivo) => ({ pode: false, motivo });
	const aberto = d.situacao === 'A';
	const conciliados = d.cheques_lista.filter((c) => c.lancamento && c.lancamento.conciliado);
	return {
		alterar: aberto ? sim : nao('Depósito já efetuado: estorne o depósito antes de alterar.'),
		efetuar: !aberto ? nao('Este depósito já foi efetuado.') : (d.cheques_lista.length ? sim : nao('O depósito não tem cheques.')),
		estornar: aberto ? nao('Este depósito ainda não foi efetuado.')
			: (conciliados.length ? nao(`O crédito de ${conciliados.length === 1 ? 'um cheque' : `${conciliados.length} cheques`} deste depósito já está conciliado na conta: desfaça a conciliação antes de estornar.`) : sim),
		excluir: aberto ? sim : nao('Depósito já efetuado: estorne o depósito antes de excluir.'),
	};
}

/** Um depósito com os cheques, o que a situação permite e os totais. null fora das empresas liberadas. */
async function ler(codigo, acesso, { t = null, travar = false } = {}) {
	// A trava fica só na linha do depósito (FOR UPDATE com os LEFT JOIN travaria também conta, empresa e plano)
	if (travar) await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.depositos WHERE CODIGO = :codigo FOR UPDATE`, { codigo: n(codigo) }, t);
	const [l] = await b.consultar(`SELECT ${COLUNAS_LINHA()}, M.TIPO_CONTA AS conta_tipo ${cat.FROM()} WHERE D.CODIGO = :codigo AND ${empresasVisiveis(acesso)}`,
		{ codigo: n(codigo) }, t);
	if (!l) return null;
	const d = linha(l);
	d.cheques_lista = await chequesDoDeposito(d.codigo, t);
	d.acoes = acoes(d);
	d.resumo = {
		quantidade: d.cheques_lista.length, valor: b.r2(d.cheques_lista.reduce((s, c) => s + c.valor, 0)),
		conciliados: d.cheques_lista.filter((c) => c.lancamento && c.lancamento.conciliado).length,
		lancados: d.cheques_lista.filter((c) => c.lancamento).length,
	};
	return d;
}

/**
 * Cheques que podem entrar no depósito (ExibirDadosGrid1 do cadastro): em carteira, fora de outro depósito e visíveis
 * ao usuário — mais os que já estão no depósito em alteração. filtros: { deposito, texto, filial (empresa do cheque),
 * vencimento_inicial, vencimento_final }.
 */
async function chequesDisponiveis(filtros, acesso, { limite = LIMITE_DISPONIVEIS } = {}) {
	const deposito = n(filtros.deposito);
	const repl = { deposito };
	const livres = `(ch.SITUACAO = 'C' AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.depos_cheques X WHERE X.CHEQUE = ch.CODIGO AND X.DEPOSITO <> :deposito))`;
	const cond = [deposito > 0 ? `(${livres} OR EXISTS (SELECT 1 FROM ${b.FIN()}.depos_cheques X WHERE X.CHEQUE = ch.CODIGO AND X.DEPOSITO = :deposito))` : livres,
		chequesConsulta.empresasVisiveis(acesso)];
	if (n(filtros.filial) > 0) { cond.push('ch.FILIAL_DEPOSITO = :filial'); repl.filial = n(filtros.filial); }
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
			IF(EXISTS (SELECT 1 FROM ${b.FIN()}.depos_cheques X WHERE X.CHEQUE = ch.CODIGO AND X.DEPOSITO = :deposito), 1, 0) AS no_deposito
		FROM ${b.FIN()}.cheques ch
		LEFT JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = ch.CLIENTE AND ch.CLIENTE > 0
		WHERE ${cond.join(' AND ')}
		ORDER BY ch.VENCIMENTO, ch.CODIGO LIMIT ${Number(limite) + 1}`, repl);
	return {
		data: linhas.slice(0, limite).map((c) => ({
			codigo: n(c.codigo), numero: c.numero || '', situacao: c.situacao, valor: b.r2(c.valor), vencimento: c.vencimento || '', banco: c.banco || '',
			agencia: c.agencia || '', conta: c.conta || '', emitente: c.emitente || '', cliente: n(c.cliente), cliente_nome: c.cliente_nome || '',
			alinea: n(c.alinea), alinea_texto: regrasCheque.textoAlinea(c.alinea), filial: n(c.filial), no_deposito: n(c.no_deposito) === 1,
		})),
		mais: linhas.length > limite,
	};
}

/** Linhas do relatório (até LIMITE_RELATORIO) com os cheques de cada depósito quando `detalhado`. */
async function relatorio(q, acesso, { detalhado = false } = {}) {
	const { total, data, resumo } = await listar({ ...q, limit: LIMITE_RELATORIO, offset: 0, sem_resumo: '1' }, acesso, { limiteMaximo: LIMITE_RELATORIO });
	if (detalhado) for (const d of data) d.cheques_lista = await chequesDoDeposito(d.codigo);
	return { total, data, resumo, limite: LIMITE_RELATORIO };
}

module.exports = { LIMITE_LISTA, LIMITE_DISPONIVEIS, empresasVisiveis, condicoes, listar, ler, chequesDoDeposito, chequesDisponiveis, relatorio, acoes };
