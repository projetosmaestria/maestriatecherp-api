const b = require('../baixa/banco');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');
const catalogo = require('../../../controllers/financeiro/desconto_duplicata_filtros');
const calc = require('./calculo');
const { ErroDesconto, SITUACOES, T, texto, n, SEM_DATA, COM_DATA } = require('./comum');

/*
 * Consulta do desconto de duplicatas: listagem (ExibirDados de DescDuplicatas.pas, com os totais de ZQuery1CalcFields),
 * detalhe (dados, títulos, pagamentos gerados e o prazo médio do relatório) e os títulos que podem entrar num desconto
 * (ExibirDados de CadDescDuplicatas.pas): a receber, em aberto, vencimento depois da data do desconto, não agrupados,
 * não descontados e fora de outro desconto ativo — mais os que já estão no desconto que está sendo alterado.
 */

const DE = () => `FROM ${T.desconto()} D
	LEFT JOIN ${b.FIN()}.ct_mvto M ON M.CODIGO = D.CONTA
	LEFT JOIN ${b.PUB()}.cad_forn F ON F.CODIGO = D.FORNECEDOR
	LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = D.FILIAL`;

const CAMPOS = () => `D.CODIGO AS codigo, D.SITUACAO AS situacao, D.FILIAL AS filial, TRIM(E.NOME_REDUZ) AS empresa_nome,
	DATE_FORMAT(D.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro, DATE_FORMAT(D.DATA_DESCONTO, '%Y-%m-%d') AS data_desconto,
	DATE_FORMAT(D.DATA_EFETIVACAO, '%Y-%m-%d') AS data_efetivacao, D.VALOR_DINHEIRO AS valor_dinheiro, D.VALOR_IOF AS valor_iof,
	D.VALOR_CONTRATO AS valor_contrato, D.VALOR_DOCUMENTO AS valor_documento, D.CONTA AS conta, TRIM(M.NOME) AS conta_nome,
	D.FORNECEDOR AS fornecedor, TRIM(F.RAZAO_SOCIAL) AS fornecedor_nome, TRIM(D.HISTORICO) AS historico,
	${catalogo.TOTAL_DUPLICATAS(b.FIN())} AS valor_duplicatas, ${catalogo.TOTAL_JUROS(b.FIN())} AS valor_juros, ${catalogo.QTD_TITULOS(b.FIN())} AS titulos`;

const ORDENACOES = {
	codigo: 'D.CODIGO', situacao: 'D.SITUACAO', data_desconto: 'D.DATA_DESCONTO', data_efetivacao: 'D.DATA_EFETIVACAO', data_cadastro: 'D.DATA_CADASTRO',
	conta: 'M.NOME', fornecedor: 'F.RAZAO_SOCIAL', empresa: 'D.FILIAL', historico: 'D.HISTORICO', valor_duplicatas: 'valor_duplicatas',
	encargos: '(valor_juros + D.VALOR_IOF + D.VALOR_CONTRATO + D.VALOR_DOCUMENTO)', valor_dinheiro: 'D.VALOR_DINHEIRO', titulos: 'titulos',
};

const data = (v) => b.dataValida(v) || '';
function formatar(l) {
	const juros = b.r2(l.valor_juros);
	return {
		...l, codigo: n(l.codigo), situacao_descricao: SITUACOES[l.situacao] || l.situacao, empresa_nome: texto(l.empresa_nome),
		data_cadastro: data(l.data_cadastro), data_desconto: data(l.data_desconto), data_efetivacao: data(l.data_efetivacao),
		conta_nome: texto(l.conta_nome), fornecedor_nome: texto(l.fornecedor_nome), historico: texto(l.historico),
		valor_dinheiro: b.r2(l.valor_dinheiro), valor_iof: b.r2(l.valor_iof), valor_contrato: b.r2(l.valor_contrato), valor_documento: b.r2(l.valor_documento),
		valor_duplicatas: b.r2(l.valor_duplicatas), valor_juros: juros, titulos: n(l.titulos),
		encargos: b.r2(juros + b.r2(l.valor_iof) + b.r2(l.valor_contrato) + b.r2(l.valor_documento)),
	};
}

/** Busca rápida (como o desktop): código, empresa, código ou nome do fornecedor; também conta e histórico. */
function condicaoTexto(valor, repl) {
	const palavras = String(valor || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (!palavras.length) return null;
	const partes = palavras.map((p, i) => {
		repl[`p${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		repl[`c${i}`] = /^\d+$/.test(p) ? Number(p) : -1;
		return `(D.CODIGO = :c${i} OR D.FORNECEDOR = :c${i} OR E.NOME_REDUZ LIKE :p${i} OR F.RAZAO_SOCIAL LIKE :p${i} OR F.NOME_FANTASIA LIKE :p${i}
			OR M.NOME LIKE :p${i} OR D.HISTORICO LIKE :p${i})`;
	});
	return `(${partes.join(' AND ')})`;
}

/** Listagem: situacao (A|D), texto, data_inicial/data_final (data do desconto), conta, avancado, colunas, ordem e página. */
async function listar(q, { escopo = '', permitido }) {
	const where = ['D.CODIGO > 0'];
	const repl = {};
	const busca = condicaoTexto(q.texto, repl);
	if (busca) where.push(busca);
	if (SITUACOES[q.situacao]) { where.push('D.SITUACAO = :situacao'); repl.situacao = q.situacao; }
	if (b.dataValida(q.data_inicial)) { where.push('D.DATA_DESCONTO >= :ini'); repl.ini = b.dataValida(q.data_inicial); }
	if (b.dataValida(q.data_final)) { where.push('D.DATA_DESCONTO <= :fim'); repl.fim = b.dataValida(q.data_final); }
	if (n(q.conta) > 0) { where.push('D.CONTA = :conta'); repl.conta = n(q.conta); }
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, catalogo.campos(b.FIN()), { permitido });
			if (compilado.sql) where.push(sqlComValores(compilado, (v) => require('../../../databases/sq_financeiro').escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroDesconto(422, erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = `WHERE ${where.join(' AND ')}${escopo}`;
	const [{ total }] = await b.consultar(`SELECT COUNT(*) AS total ${DE()} ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) };
	const cols = catalogo.colunas(b.FIN());
	const extras = q.colunas ? colunasGrid.colunasValidas(cols, q.colunas).filter((c) => cols[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const [linhas, resumo] = await Promise.all([
		b.consultar(`SELECT ${CAMPOS()}${extras.map((c) => `, ${cols[c].sql} AS col_${c}`).join('')} ${DE()} ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl),
		b.consultar(`SELECT D.SITUACAO AS situacao, COUNT(*) AS qtd ${DE()} WHERE ${where.filter((w) => !w.startsWith('D.SITUACAO')).join(' AND ')}${escopo} GROUP BY D.SITUACAO`,
			repl),
	]);
	const por = Object.fromEntries(resumo.map((r) => [r.situacao, Number(r.qtd)]));
	return { total: Number(total), contagem: { todos: (por.A || 0) + (por.D || 0), A: por.A || 0, D: por.D || 0 }, data: linhas.map(formatar) };
}

function ordenacao(ordemPedida, extras) {
	try {
		const p = JSON.parse(ordemPedida || '[]')[0];
		const dir = p && String(p.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (p && ORDENACOES[p.campo]) return `${ORDENACOES[p.campo]} ${dir}, D.CODIGO DESC`;
		if (p && extras.includes(p.campo)) return `col_${p.campo} ${dir}, D.CODIGO DESC`;
	} catch (e) { /* ordem inválida */ }
	return 'D.CODIGO DESC';
}

// ---------- detalhe ----------

async function nomes(d) {
	const um = async (sql, c) => {
		if (!(n(c) > 0)) return '';
		const [r] = await b.consultar(sql, { c: n(c) }).catch(() => [null]);
		return r ? texto(r.nome) : '';
	};
	const plano = (c) => um(`SELECT TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) AS nome FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, c);
	const centro = (c) => um(`SELECT TRIM(NOME) AS nome FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, c);
	return {
		plano_dinheiro_nome: await plano(d.plano_dinheiro), plano_juros_nome: await plano(d.plano_juros), plano_iof_nome: await plano(d.plano_iof),
		plano_contrato_nome: await plano(d.plano_contrato), plano_documento_nome: await plano(d.plano_documento),
		centro_juros_nome: await centro(d.centro_juros), centro_iof_nome: await centro(d.centro_iof), centro_nome: await centro(d.centro),
	};
}

/** Títulos de um desconto (com cliente e o cancelamento). */
async function titulosDoDesconto(codigo, t = null) {
	const linhas = await b.consultar(`SELECT S.CODIGO AS id, S.COD_DUPLIC AS codigo, S.VALOR_JUROS AS valor_juros, S.MOVIMENTO AS movimento,
			DATE_FORMAT(S.DATA_CANCEL, '%Y-%m-%d') AS data_cancel, R.FILIAL AS filial, TRIM(R.DOCUMENTO) AS documento, TRIM(R.NUM_BLOQUETO) AS bloqueto,
			R.VALOR AS valor, DATE_FORMAT(R.VENCIMENTO, '%Y-%m-%d') AS vencimento, DATE_FORMAT(R.DATA_LANCAMENTO, '%Y-%m-%d') AS lancamento,
			IFNULL(R.VALOR_PAGO, 0) AS valor_pago, DATE_FORMAT(R.DATA_PGTO, '%Y-%m-%d') AS data_pagamento, R.CLIENTE AS cliente,
			TRIM(C.NOME) AS cliente_nome, TRIM(C.CPF) AS cliente_documento, TRIM(C.CIDADE) AS cliente_cidade, TRIM(C.ESTADO) AS cliente_uf,
			R.TIPO_RECEBIMENTO AS tipo_recebimento, TRIM(TR.NOME) AS tipo_nome, TRIM(E.NOME_REDUZ) AS empresa_nome
		FROM ${T.titulos()} S
		LEFT JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = S.COD_DUPLIC
		LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = R.CLIENTE
		LEFT JOIN ${b.FIN()}.tip_rece TR ON TR.CODIGO = R.TIPO_RECEBIMENTO
		LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = R.FILIAL
		WHERE S.COD_DESC = :codigo ORDER BY R.VENCIMENTO, S.COD_DUPLIC`, { codigo: n(codigo) }, t);
	return linhas.map((x) => ({
		...x, documento: texto(x.documento), bloqueto: texto(x.bloqueto), cliente_nome: texto(x.cliente_nome), cliente_documento: texto(x.cliente_documento),
		cliente_cidade: texto(x.cliente_cidade), cliente_uf: texto(x.cliente_uf), tipo_nome: texto(x.tipo_nome), empresa_nome: texto(x.empresa_nome),
		valor: b.r2(x.valor), valor_juros: b.r2(x.valor_juros), valor_pago: b.r2(x.valor_pago), data_cancel: b.dataValida(x.data_cancel),
		data_pagamento: b.dataValida(x.data_pagamento), percentual: calc.percentualDe(x.valor, x.valor_juros), existe: x.documento !== null || n(x.valor) > 0,
	}));
}

/** Desconto com tudo o que a tela, o borderô e o relatório mostram. 404 fora das empresas liberadas. */
async function detalhe(codigo, { escopo = '', t = null } = {}) {
	const [l] = await b.consultar(`SELECT ${CAMPOS()}, D.CONTA_ENTRADA AS plano_dinheiro, D.CONTA_JUROS AS plano_juros, D.CONTA_IOF AS plano_iof,
			D.CONTA_CONTRATO AS plano_contrato, D.CONTA_DOCUMENTO AS plano_documento, D.CENTRO_JUROS AS centro_juros, D.CENTRO_IOF AS centro_iof,
			IFNULL(D.LIG_ID_CENTROCUSTO, 0) AS centro, D.PGTO_JUROS AS pgto_juros, D.PGTO_IOF AS pgto_iof, D.PGTO_CONTRATO AS pgto_contrato,
			D.PGTO_DOCUMENTO AS pgto_documento, IFNULL(M.TIPO_CONTA, '') AS conta_tipo, TRIM(M.AGENCIA) AS conta_agencia, TRIM(M.CONTA) AS conta_numero,
			M.BANCO AS conta_banco, F.CNPJ AS fornecedor_documento
		${DE()} WHERE D.CODIGO = :codigo${escopo}`, { codigo: n(codigo) }, t);
	if (!l) throw new ErroDesconto(404, `Desconto de duplicatas ${codigo} não encontrado.`);
	const d = formatar(l);
	Object.assign(d, {
		plano_dinheiro: n(l.plano_dinheiro), plano_juros: n(l.plano_juros), plano_iof: n(l.plano_iof), plano_contrato: n(l.plano_contrato),
		plano_documento: n(l.plano_documento), centro_juros: n(l.centro_juros), centro_iof: n(l.centro_iof), centro: n(l.centro),
		conta_agencia: texto(l.conta_agencia), conta_numero: texto(l.conta_numero), fornecedor_documento: texto(l.fornecedor_documento),
	});
	Object.assign(d, await nomes(d));
	// Borderô: banco, convênio (cedente do tipo de recebimento da conta) e a empresa descontante
	const [banco] = await b.consultar(`SELECT TRIM(NOME) AS nome FROM ${b.PUB()}.bancos WHERE CODIGO = :c`, { c: l.conta_banco }, t).catch(() => [null]);
	const [conv] = await b.consultar(`SELECT TRIM(CEDENTE) AS cedente FROM ${b.FIN()}.tip_rece WHERE CONTA = :c AND IFNULL(TRIM(CEDENTE), '') NOT IN ('', '0') LIMIT 1`,
		{ c: d.conta }, t).catch(() => [null]);
	const [emp] = await b.consultar(`SELECT TRIM(RAZAO_SOCIAL) AS razao, TRIM(CNPJ) AS cnpj, TRIM(CIDADE) AS cidade, TRIM(ESTADO) AS uf, TRIM(CEP) AS cep
		FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: d.filial }, t).catch(() => [null]);
	Object.assign(d, {
		banco_nome: banco ? texto(banco.nome) : '', convenio: conv ? texto(conv.cedente) : '',
		empresa: emp ? { razao_social: texto(emp.razao), cnpj: texto(emp.cnpj), cidade: texto(emp.cidade), uf: texto(emp.uf), cep: texto(emp.cep) } : null,
	});
	const titulos = await titulosDoDesconto(d.codigo, t);
	const pagamentos = [];
	for (const [campo, rotulo] of [['pgto_juros', 'Juros'], ['pgto_iof', 'IOF'], ['pgto_contrato', 'Contrato'], ['pgto_documento', 'Documento']]) {
		if (!(n(l[campo]) > 0)) continue;
		const [p] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DOCUMENTO) AS documento, VALOR AS valor, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') AS data_pagamento
			FROM ${b.FIN()}.ct_pagar WHERE CODIGO = :c`, { c: n(l[campo]) }, t);
		pagamentos.push({ tipo: rotulo, codigo: n(l[campo]), existe: !!p, documento: p ? texto(p.documento) : '', valor: p ? b.r2(p.valor) : 0, data_pagamento: p ? b.dataValida(p.data_pagamento) : '' });
	}
	const ativos = titulos.filter((x) => !x.data_cancel);
	return {
		...d, titulos, pagamentos,
		resumo: {
			...calc.totais(titulos, { iof: d.valor_iof, contrato: d.valor_contrato, documento: d.valor_documento }, d.data_desconto),
			cancelados: titulos.length - ativos.length, sem_juros: titulos.filter((x) => !(x.valor_juros > 0)).length,
			pagos: titulos.filter((x) => x.valor_pago > 0).length,
		},
		pode: { alterar: d.situacao === 'A', efetuar: d.situacao === 'A' && titulos.length > 0, estornar: d.situacao === 'D', excluir: true },
	};
}

/**
 * Títulos que podem entrar no desconto (ExibirDados do cadastro). filtros: { desconto (código em alteração), data_desconto,
 * texto, tipo_recebimento, campo_data ('lancamento'|'vencimento'), data_inicial, data_final }; `escopo` sobre R.FILIAL.
 */
async function titulosDisponiveis(filtros = {}, { escopo = '', limite = 3000 } = {}) {
	const dataDesconto = b.dataValida(filtros.data_desconto) || b.agora().data;
	const desconto = n(filtros.desconto);
	const repl = { dataDesconto, desconto };
	const livres = `(R.VENCIMENTO > :dataDesconto AND IFNULL(R.AGRUP_DESTINO, 0) = 0 AND IFNULL(R.VALOR_PAGO, 0) = 0 AND ${SEM_DATA('R.DATA_DESCONTO')}
		AND NOT EXISTS (SELECT 1 FROM ${T.titulos()} X WHERE X.COD_DUPLIC = R.CODIGO AND ${SEM_DATA('X.DATA_CANCEL')} AND X.COD_DESC <> :desconto))`;
	const cond = [desconto > 0 ? `(${livres} OR S.COD_DESC IS NOT NULL)` : livres];
	if (n(filtros.tipo_recebimento) > 0) { cond.push('R.TIPO_RECEBIMENTO = :tipo'); repl.tipo = n(filtros.tipo_recebimento); }
	const campo = filtros.campo_data === 'lancamento' ? 'R.DATA_LANCAMENTO' : 'R.VENCIMENTO';
	if (b.dataValida(filtros.data_inicial)) { cond.push(`${campo} >= :di`); repl.di = b.dataValida(filtros.data_inicial); }
	if (b.dataValida(filtros.data_final)) { cond.push(`${campo} <= :df`); repl.df = b.dataValida(filtros.data_final); }
	const palavras = String(filtros.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	palavras.forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		cond.push(`(R.DOCUMENTO LIKE :t${i} OR R.NUM_BLOQUETO LIKE :t${i} OR C.NOME LIKE :t${i} OR C.APELIDO LIKE :t${i} OR R.NOME_REMESSA LIKE :t${i}
			OR CAST(R.VALOR AS CHAR) LIKE :t${i} OR CAST(R.CODIGO AS CHAR) = :t${i}x)`);
		repl[`t${i}x`] = p;
	});
	const linhas = await b.consultar(`SELECT R.CODIGO AS codigo, TRIM(R.DOCUMENTO) AS documento, TRIM(R.NUM_BLOQUETO) AS bloqueto, DATE_FORMAT(R.VENCIMENTO, '%Y-%m-%d') AS vencimento,
			R.VALOR AS valor, TRIM(R.NOME_REMESSA) AS remessa, R.CLIENTE AS cliente, TRIM(C.NOME) AS cliente_nome, TRIM(C.APELIDO) AS cliente_apelido,
			R.TIPO_RECEBIMENTO AS tipo_recebimento, TRIM(TR.NOME) AS tipo_nome, DATE_FORMAT(R.DATA_LANCAMENTO, '%Y-%m-%d') AS lancamento, R.FILIAL AS filial,
			IF(S.COD_DESC IS NULL, 0, 1) AS no_desconto, IFNULL(S.VALOR_JUROS, 0) AS valor_juros, IFNULL(S.PROCESSADO, 'N') AS processado
		FROM ${b.FIN()}.ct_receb R
		LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = R.CLIENTE
		LEFT JOIN ${b.FIN()}.tip_rece TR ON TR.CODIGO = R.TIPO_RECEBIMENTO
		LEFT JOIN ${T.titulos()} S ON S.COD_DUPLIC = R.CODIGO AND S.COD_DESC = :desconto
		WHERE ${cond.join(' AND ')}${escopo}
		ORDER BY R.VENCIMENTO, R.CODIGO LIMIT ${Number(limite) + 1}`, repl);
	const lista = linhas.slice(0, limite).map((x) => ({
		...x, documento: texto(x.documento), bloqueto: texto(x.bloqueto), remessa: texto(x.remessa), cliente_nome: texto(x.cliente_nome),
		cliente_apelido: texto(x.cliente_apelido), tipo_nome: texto(x.tipo_nome), valor: b.r2(x.valor), valor_juros: b.r2(x.valor_juros),
		percentual: calc.percentualDe(x.valor, x.valor_juros), dias: calc.dias(x.vencimento, dataDesconto), no_desconto: n(x.no_desconto) === 1,
	}));
	return { data_desconto: dataDesconto, data: lista, mais: linhas.length > limite };
}

module.exports = { listar, detalhe, titulosDoDesconto, titulosDisponiveis, formatar, DE, COM_DATA };
