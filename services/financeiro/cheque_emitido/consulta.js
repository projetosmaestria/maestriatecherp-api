const b = require('../baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras dos cheques emitidos: listagem, um cheque com o lançamento de conta e o que ele permite, folhas em
 * branco do talão, contas que o usuário pode usar e o destino do cheque (títulos pagos/recebidos com ele).
 *
 * `acesso` = { usuario, todos, condicaoFilial }: quem não é supervisor só vê e usa as contas liberadas a ele em
 * Colaboradores > Contas do colaborador (conta_vendedor), e todos só as das empresas liberadas (cm.FILIAL / C.FILIAL).
 * O desktop limitava só a lista de contas do filtro: com "Todas", mostrava os cheques de qualquer conta.
 */

const LIMITE_LISTA = 500;
const LIMITE_RELATORIO = 5000;
const LIMITE_EXPORTACAO = 20000; // limit <= 0 (exportação): todas as linhas, até este teto

const liberadaAoUsuario = (alias, todos) => (todos ? ''
	: `AND EXISTS (SELECT 1 FROM ${b.FIN()}.conta_vendedor CV WHERE CV.CONTA = ${alias}.CODIGO AND CV.VENDEDOR = :usuario)`);

/** Condição das contas que o usuário pode ver (cheques de conta zerada, de cadastros antigos, também aparecem). */
const contasVisiveis = (acesso) => `(ce.CONTA = 0 OR (cm.CODIGO IS NOT NULL ${String(acesso.condicaoFilial || '').replace(/C\.FILIAL/g, 'cm.FILIAL')} ${liberadaAoUsuario('cm', acesso.todos)}))`;

const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const numero = (v) => { const n = Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const listaSituacoes = (v) => String(v ?? 'A').split(',').map((s) => s.trim().toUpperCase()).filter((s) => regras.SITUACOES[s]);

/**
 * Condições da listagem (os filtros do desktop + o filtro avançado). `semSituacao`: as mesmas sem as situações (para a
 * contagem por situação dos botões da tela). Busca por texto: cada palavra no número do cheque, no fornecedor (razão,
 * fantasia, CNPJ) ou no cliente; número também no valor e no código.
 */
function condicoes(q, acesso, { semSituacao = false } = {}) {
	const where = [contasVisiveis(acesso)];
	const repl = { usuario: Number(acesso.usuario) || 0 };
	if (!semSituacao) {
		const situacoes = listaSituacoes(q.situacoes);
		where.push(situacoes.length ? 'ce.SITUACAO IN (:situacoes)' : '1 = 0');
		repl.situacoes = situacoes;
	}
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`ce.NUM_CHEQUE LIKE :t${i}`, `fo.RAZAO_SOCIAL LIKE :t${i}`, `fo.NOME_FANTASIA LIKE :t${i}`, `fo.CNPJ LIKE :t${i}`, `cl.NOME LIKE :t${i}`];
		const n = p.replace(/\./g, '').replace(',', '.');
		if (/^\d+(\.\d{1,2})?$/.test(n)) { repl[`n${i}`] = Number(n); ou.push(`ce.VALOR = :n${i}`); if (/^\d+$/.test(n)) ou.push(`ce.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const historico = String(q.historico || '').trim();
	if (historico) { where.push(`${cat.HISTORICO} LIKE :historico`); repl.historico = `%${historico.replace(/[\\%_]/g, (c) => '\\' + c)}%`; }
	if (Number(q.conta) > 0) { where.push('ce.CONTA = :conta'); repl.conta = Number(q.conta); }
	if (q.alinea !== undefined && q.alinea !== '' && Number.isInteger(Number(q.alinea))) { where.push('ce.ALINEA = :alinea'); repl.alinea = Number(q.alinea); }
	const periodo = (campo, coluna) => {
		if (dataIso(q[`${campo}_inicial`])) { where.push(`${coluna} >= :${campo}_ini`); repl[`${campo}_ini`] = q[`${campo}_inicial`]; }
		if (dataIso(q[`${campo}_final`])) { where.push(`${coluna} <= :${campo}_fim`); repl[`${campo}_fim`] = q[`${campo}_final`]; }
	};
	periodo('vencimento', 'ce.VENCIMENTO');
	periodo('emissao', 'ce.DATA_CADASTRO');
	if (numero(q.valor_inicial) > 0) { where.push('ce.VALOR >= :vmin'); repl.vmin = numero(q.valor_inicial); }
	if (numero(q.valor_final) > 0) { where.push('ce.VALOR <= :vmax'); repl.vmax = numero(q.valor_final); }
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

const COLUNAS_LINHA = () => `ce.CODIGO AS codigo, TRIM(ce.NUM_CHEQUE) AS numero, ce.SITUACAO AS situacao, ce.VALOR AS valor,
	DATE_FORMAT(${cat.data('ce.DATA_CADASTRO')}, '%Y-%m-%d') AS emissao, DATE_FORMAT(${cat.data('ce.VENCIMENTO')}, '%Y-%m-%d') AS vencimento,
	DATE_FORMAT(${cat.data('ce.DATA_BAIXA')}, '%Y-%m-%d') AS baixa, ${cat.FAVORECIDO} AS favorecido, ${cat.TIPO_FAVORECIDO} AS tipo_favorecido,
	ce.FORNECEDOR AS fornecedor, ce.CLIENTE AS cliente, ce.ALINEA AS alinea, ce.CONTA AS conta, TRIM(cm.NOME) AS conta_nome, TRIM(cm.BANCO) AS banco,
	TRIM(cm.AGENCIA) AS agencia, TRIM(cm.CONTA) AS conta_corrente, ${cat.HISTORICO} AS historico, IF(${cat.EM_BRANCO}, 1, 0) AS em_branco,
	ce.USADO_CT_PAGAR AS usado_ct_pagar`;

const linha = (l) => ({
	...l, codigo: Number(l.codigo), valor: b.r2(l.valor), alinea: Number(l.alinea) || 0, alinea_texto: regras.textoAlinea(l.alinea),
	situacao_texto: regras.SITUACOES[l.situacao] || l.situacao, em_branco: Number(l.em_branco) === 1, historico: l.historico || '',
	fornecedor: Number(l.fornecedor) || 0, cliente: Number(l.cliente) || 0, conta: Number(l.conta) || 0,
});

/** Ordem pedida pela grid (`[{campo, ordem}]`); padrão do desktop: vencimento. */
function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, ce.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, ce.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return `${cat.ORDENACOES.vencimento}, CAST(ce.NUM_CHEQUE AS UNSIGNED), ce.CODIGO`;
}

/**
 * Listagem: { total, data, resumo }. `extras`: chaves de colunas do catálogo com SQL próprio (col_<chave>).
 * Resumo: quantidade e valor do resultado e, para os botões de situação, quantos há em cada uma com os outros filtros.
 */
async function listar(q, acesso, { extras = [], limiteMaximo = LIMITE_LISTA } = {}) {
	const cond = condicoes(q, acesso);
	const catalogo = cat.colunas();
	const [[contagem], porSituacao] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS total, IFNULL(SUM(ce.VALOR), 0) AS valor ${cat.FROM()} WHERE ${cond.where}`, cond.repl),
		q.sem_resumo === '1' ? [] : (() => { const s = condicoes(q, acesso, { semSituacao: true }); return b.consultar(`SELECT ce.SITUACAO AS situacao, COUNT(*) AS qtd, IFNULL(SUM(ce.VALOR), 0) AS valor ${cat.FROM()} WHERE ${s.where} GROUP BY ce.SITUACAO`, s.repl); })(),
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

/** Linhas para o relatório (até `limit`, no máximo LIMITE_RELATORIO), com os destinos de cada cheque quando `detalhado`. */
async function relatorio(q, acesso, { detalhado = false } = {}) {
	const limite = Math.min(parseInt(q.limit, 10) > 0 ? parseInt(q.limit, 10) : LIMITE_RELATORIO, LIMITE_RELATORIO);
	const { total, data, resumo } = await listar({ ...q, limit: limite, offset: 0, sem_resumo: '1' }, acesso, { limiteMaximo: LIMITE_RELATORIO });
	const destinos = detalhado ? await destinosDe(data.map((c) => c.codigo)) : new Map();
	return { total, limite: LIMITE_RELATORIO, resumo, data: data.map((c) => ({ ...c, destinos: destinos.get(c.codigo) || [] })) };
}

/**
 * Cheque para a tela e para as gravações (com `travar`, SELECT ... FOR UPDATE na transação). Traz o lançamento de
 * conta (plano, centro, conciliado), a origem (baixa de pagamento 'P', de recebimento 'R' ou avulso ''), quantos
 * outros cheques estão no mesmo lançamento e o que a situação permite. null quando não existe ou a conta não é do usuário.
 */
async function ler(codigo, acesso, { t = null, travar = false } = {}) {
	const repl = { codigo: Number(codigo) || 0, usuario: Number(acesso.usuario) || 0 };
	const [c] = await b.consultar(`SELECT ${COLUNAS_LINHA()}, ce.CHAVE_MVTO AS chave_mvto, ce.CONTA_DESCONTO AS conta_desconto, TRIM(cd.NOME) AS conta_desconto_nome,
			DATE_FORMAT(${cat.data('ce.DATA_DESCONTO')}, '%Y-%m-%d') AS desconto, DATE_FORMAT(${cat.data('ce.DATA_TALAO')}, '%Y-%m-%d') AS data_talao,
			DATE_FORMAT(${cat.data('ce.DATA_ULT_DEVOL')}, '%Y-%m-%d') AS devolucao, ce.MVTO_PAGAR AS mvto_pagar, ce.LIG_ID_CENTROCUSTO AS centro_cheque,
			cm.FILIAL AS filial, cm.TIPO_CONTA AS tipo_conta, ${cat.ORIGEM()} AS origem
		${cat.FROM()} WHERE ce.CODIGO = :codigo AND ${contasVisiveis(acesso)} ${travar ? 'FOR UPDATE' : ''}`, repl, t);
	if (!c) return null;
	const cheque = {
		...linha(c), chave_mvto: Number(c.chave_mvto) || 0, conta_desconto: Number(c.conta_desconto) || 0, conta_desconto_nome: c.conta_desconto_nome || '',
		desconto: c.desconto, data_talao: c.data_talao, devolucao: c.devolucao, mvto_pagar: Number(c.mvto_pagar) || 0, filial: Number(c.filial) || 0,
		tipo_conta: c.tipo_conta || '', origem: c.origem === 'N' ? '' : c.origem,
	};
	cheque.lancamento = cheque.chave_mvto ? await lancamento(cheque.chave_mvto, t) : null;
	const [comp] = cheque.chave_mvto
		? await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.che_emit WHERE CHAVE_MVTO = :mv AND CODIGO <> :codigo`, { mv: cheque.chave_mvto, codigo: cheque.codigo }, t)
		: [{ qtd: 0 }];
	cheque.mvto_compartilhado = Number(comp.qtd) || 0;
	cheque.acoes = regras.acoes(cheque);
	cheque.campos_alteraveis = regras.camposAlteraveis(cheque);
	cheque.opcoes_devolucao = regras.opcoesDevolucao(cheque, cheque.alinea);
	return cheque;
}

/** Lançamento de conta do cheque com os nomes do plano e do centro de custo. */
async function lancamento(id, t = null) {
	const [mv] = await b.consultar(`SELECT mv.CODIGO AS id, mv.CONTA AS conta, DATE_FORMAT(mv.DATA_MVTO, '%Y-%m-%d') AS data, mv.CREDITO_DEBITO AS tipo, mv.VALOR AS valor,
			CONVERT(mv.HISTORICO USING utf8) AS historico, mv.CONCILIADO AS conciliado, mv.CENTRO_CUSTO AS plano, mv.LIG_ID_CENTROCUSTO AS centro,
			(SELECT TRIM(p.NOME) FROM ${b.PRI()}.plano_financeiro p WHERE p.CODIGO = mv.CENTRO_CUSTO AND mv.CENTRO_CUSTO > 0) AS plano_nome,
			(SELECT TRIM(cc.NOME) FROM ${b.PRI()}.centro_custo cc WHERE cc.CODIGO = mv.LIG_ID_CENTROCUSTO AND mv.LIG_ID_CENTROCUSTO > 0) AS centro_nome
		FROM ${b.FIN()}.mv_conta mv WHERE mv.CODIGO = :id`, { id: Number(id) || 0 }, t);
	return mv ? { ...mv, valor: b.r2(mv.valor), plano: Number(mv.plano) || 0, centro: Number(mv.centro) || 0 } : null;
}

/**
 * Títulos pagos (P) ou recebidos (R) com os cheques (Destino... do desktop, que só mostrava os pagamentos):
 * Map código do cheque → [{ tipo, titulo, documento, pessoa, valor, vencimento, valor_pago, data_pgto }].
 */
async function destinosDe(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) return new Map();
	const linhas = await b.consultar(`SELECT x.CHEQ_EMIT_RECEB AS cheque, x.PAGAR_RECEB AS tipo, x.CT_PAGAR_RECEB AS titulo, x.COD_BAIXA AS cod_baixa,
			COALESCE(TRIM(cp.DOCUMENTO), TRIM(cr.DOCUMENTO)) AS documento,
			IF(x.PAGAR_RECEB = 'P', COALESCE(NULLIF(TRIM(fo.RAZAO_SOCIAL), ''), TRIM(fo.NOME_FANTASIA)), TRIM(cl.NOME)) AS pessoa,
			IF(x.PAGAR_RECEB = 'P', cp.FORNECEDOR, cr.CLIENTE) AS pessoa_codigo,
			COALESCE(cp.VALOR, cr.VALOR) AS valor, COALESCE(cp.VALOR_PAGO, cr.VALOR_PAGO) AS valor_pago,
			DATE_FORMAT(COALESCE(cp.VENCIMENTO, cr.VENCIMENTO), '%Y-%m-%d') AS vencimento,
			DATE_FORMAT(IF(COALESCE(cp.DATA_PGTO, cr.DATA_PGTO) > '1900-01-01', COALESCE(cp.DATA_PGTO, cr.DATA_PGTO), NULL), '%Y-%m-%d') AS data_pgto
		FROM ${b.FIN()}.contas_cheques x
		LEFT JOIN ${b.FIN()}.ct_pagar cp ON cp.CODIGO = x.CT_PAGAR_RECEB AND x.PAGAR_RECEB = 'P'
		LEFT JOIN ${b.FIN()}.ct_receb cr ON cr.CODIGO = x.CT_PAGAR_RECEB AND x.PAGAR_RECEB = 'R'
		LEFT JOIN ${b.PUB()}.cad_forn fo ON fo.CODIGO = cp.FORNECEDOR
		LEFT JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = cr.CLIENTE
		WHERE x.EMIT_RECEB = 'E' AND x.CHEQ_EMIT_RECEB IN (:lista)
		ORDER BY x.CHEQ_EMIT_RECEB, COALESCE(cp.VENCIMENTO, cr.VENCIMENTO), x.CT_PAGAR_RECEB`, { lista });
	const mapa = new Map();
	for (const l of linhas) {
		const k = Number(l.cheque);
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push({
			tipo: l.tipo, titulo: Number(l.titulo), cod_baixa: Number(l.cod_baixa) || 0, documento: l.documento || '', pessoa: l.pessoa || '',
			pessoa_codigo: Number(l.pessoa_codigo) || 0, valor: b.r2(l.valor), valor_pago: b.r2(l.valor_pago), vencimento: l.vencimento, data_pgto: l.data_pgto,
		});
	}
	return mapa;
}

/** Folhas em branco do talão de uma conta liberada ao usuário (para o Novo e para trocar o número). */
async function folhas({ conta, texto = '' }, acesso) {
	const repl = { conta: Number(conta) || 0, usuario: Number(acesso.usuario) || 0, termo: `%${String(texto || '').trim()}%` };
	return b.consultar(`SELECT ce.CODIGO AS codigo, TRIM(ce.NUM_CHEQUE) AS numero, DATE_FORMAT(${cat.data('ce.DATA_TALAO')}, '%Y-%m-%d') AS data_talao
		FROM ${b.FIN()}.che_emit ce JOIN ${b.FIN()}.ct_mvto cm ON cm.CODIGO = ce.CONTA
		WHERE ce.CONTA = :conta AND ${cat.EM_BRANCO} AND ${contasVisiveis(acesso)} ${String(texto || '').trim() ? 'AND ce.NUM_CHEQUE LIKE :termo' : ''}
		ORDER BY CAST(ce.NUM_CHEQUE AS UNSIGNED), ce.CODIGO LIMIT 300`, repl);
}

/**
 * Contas que o usuário pode usar: ativas, das empresas liberadas e (quem não é supervisor) liberadas a ele.
 * `caixa`: inclui as contas do tipo caixa (destino do desconto); sem ele, só as que têm talão (não caixa).
 */
async function contas({ texto = '', caixa = false, limite = 50, deslocamento = 0 }, acesso) {
	const busca = String(texto || '').trim();
	const repl = { usuario: Number(acesso.usuario) || 0, termo: `%${busca}%`, codigo: Number(busca) || 0 };
	const de = `FROM ${b.FIN()}.ct_mvto C LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = C.FILIAL
		WHERE COALESCE(C.ATIVA, 'S') <> 'N' ${caixa ? '' : "AND C.TIPO_CONTA <> 'C'"} ${acesso.condicaoFilial || ''} ${liberadaAoUsuario('C', acesso.todos)}
		${busca ? `AND (C.NOME LIKE :termo OR C.BANCO LIKE :termo OR C.AGENCIA LIKE :termo OR C.CONTA LIKE :termo${/^\d+$/.test(busca) ? ' OR C.CODIGO = :codigo' : ''})` : ''}`;
	const [linhas, [contagem]] = await Promise.all([
		b.consultar(`SELECT C.CODIGO AS codigo, TRIM(C.NOME) AS nome, TRIM(C.BANCO) AS banco, TRIM(C.AGENCIA) AS agencia, TRIM(C.CONTA) AS conta_corrente,
			C.TIPO_CONTA AS tipo, C.FILIAL AS filial, COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), TRIM(E.NOME_REDUZ)) AS empresa,
			C.SALDO_SISTEMA AS saldo_sistema, C.SALDO_CONCILIADO AS saldo_conciliado
			${de} ORDER BY C.NOME LIMIT ${Math.min(Number(limite) || 50, 200)} OFFSET ${Math.max(Number(deslocamento) || 0, 0)}`, repl),
		b.consultar(`SELECT COUNT(*) AS total ${de}`, repl),
	]);
	return { total: Number(contagem && contagem.total) || 0, data: linhas.map((c) => ({ ...c, saldo_sistema: b.r2(c.saldo_sistema), saldo_conciliado: b.r2(c.saldo_conciliado) })) };
}

/** Uma conta liberada ao usuário (mesmas regras de `contas`) ou null. */
async function conta(codigo, acesso, { caixa = false, t = null } = {}) {
	const [c] = await b.consultar(`SELECT C.CODIGO AS codigo, TRIM(C.NOME) AS nome, C.TIPO_CONTA AS tipo, C.FILIAL AS filial, TRIM(C.BANCO) AS banco,
			TRIM(C.AGENCIA) AS agencia, TRIM(C.CONTA) AS conta_corrente
		FROM ${b.FIN()}.ct_mvto C WHERE C.CODIGO = :codigo AND COALESCE(C.ATIVA, 'S') <> 'N' ${caixa ? '' : "AND C.TIPO_CONTA <> 'C'"}
		${acesso.condicaoFilial || ''} ${liberadaAoUsuario('C', acesso.todos)}`, { codigo: Number(codigo) || 0, usuario: Number(acesso.usuario) || 0 }, t);
	return c || null;
}

module.exports = { LIMITE_LISTA, LIMITE_RELATORIO, condicoes, listar, relatorio, ler, lancamento, destinosDe, folhas, contas, conta, listaSituacoes };
