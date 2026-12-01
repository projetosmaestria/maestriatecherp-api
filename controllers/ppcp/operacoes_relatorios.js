const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const visibilidade = require('../../utils/visibilidade_producao');
const filtrosOperacao = require('./operacao_filtros');

/*
 * PPCP > Operações/Apontamentos > Relatórios (decisão 9): os 4 relatórios do SAX desktop (PCP/forms_relatorio/
 * u_relOperacoes, arquivos relatorio*.fr3), com os mesmos filtros, em JSON para o PDF do SAX Web.
 *
 *   GET /operacoes/relatorio/:tipo   tipo = operacoes | producao_final | externa_pendente | externa_pagamentos   (400.03)
 *     filial, tipo_celula (I|E), producao, situacao_operacao (NAO INICIADA|EM ANDAMENTO|PAUSADA|FINALIZADO), fornecedor,
 *     celula, tipo_apontamento (entrada|saida), situacao_op (A|E), apon_inicio, apon_fim, produto, prod_inicio, prod_fim,
 *     recurso, contrato_pedido; somente_total=1 devolve só a quantidade de linhas (para a tela decidir o segundo plano).
 *
 * Diferenças do desktop, de propósito: a célula é filtrada pelo código (o desktop usava o nome); "tipo de célula" no
 * Produção final usa o tipo da célula (o .fr3 comparava o índice do rádio com o código da célula); a Produção externa
 * pendente mostra o que está no fornecedor (entradas maiores que o produzido + perdido) — o .fr3 do desktop era uma
 * cópia do Produção final. Tudo parametrizado; visibilidade das OPs como na tela (empresas liberadas e, sem a 400.12,
 * só as OPs do usuário). Sem corte de linhas: devolve tudo; `limite` (LIMITE_IMEDIATO) é o tamanho até o qual a tela gera o
 * PDF na hora — acima disso ela agenda a geração em segundo plano (sino de notificações), pelo total de somente_total=1.
 */

const LIMITE_IMEDIATO = 1000;
// Listas grandes vão ao banco em lotes, para o IN (...) não crescer sem limite
const LOTE_IN = 1000;
const TIPOS = ['operacoes', 'producao_final', 'externa_pendente', 'externa_pagamentos'];
const SITUACOES_OPERACAO = ['NAO INICIADA', 'EM ANDAMENTO', 'PAUSADA', 'FINALIZADO'];
const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements = {}) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const codigo = (v) => numero(helper.verificarDecodificarPk(v));
const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const { JOIN_APONTAMENTO, SITUACAO } = filtrosOperacao.sql;

/** Executa consulta(lote) para cada lote de `lista` e junta os resultados, na ordem. */
async function emLotes(lista, consulta) {
	const resultado = [];
	for (let i = 0; i < lista.length; i += LOTE_IN) resultado.push(...(await consulta(lista.slice(i, i + LOTE_IN))));
	return resultado;
}

/** Filtros normalizados (nada vai para o SQL sem passar por aqui). */
function lerFiltros(q = {}) {
	return {
		filial: codigo(q.filial),
		tipoCelula: ['I', 'E'].includes(String(q.tipo_celula || '').toUpperCase()) ? String(q.tipo_celula).toUpperCase() : '',
		producao: numero(q.producao),
		situacaoOperacao: SITUACOES_OPERACAO.includes(String(q.situacao_operacao || '').toUpperCase()) ? String(q.situacao_operacao).toUpperCase() : '',
		fornecedor: codigo(q.fornecedor),
		celula: codigo(q.celula),
		tipoApontamento: ['entrada', 'saida'].includes(q.tipo_apontamento) ? q.tipo_apontamento : '',
		situacaoOp: ['A', 'E'].includes(String(q.situacao_op || '').toUpperCase()) ? String(q.situacao_op).toUpperCase() : '',
		aponInicio: data(q.apon_inicio),
		aponFim: data(q.apon_fim),
		produto: codigo(q.produto),
		prodInicio: data(q.prod_inicio),
		prodFim: data(q.prod_fim),
		recurso: codigo(q.recurso),
		contratoPedido: String(q.contrato_pedido || '').trim().slice(0, 60),
	};
}

const escaparLike = (v) => `%${String(v).replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const TEM_FORNECEDOR = (alias) => `(EXISTS (SELECT 1 FROM apontamento_detalhe sai WHERE sai.COD_FORNECEDOR = :fornecedor AND sai.LIG_ID_OPERACAO = ${alias}.COD_BARRAS)
	OR EXISTS (SELECT 1 FROM apontamento_entrada ent WHERE ent.COD_FORNECEDOR = :fornecedor AND ent.LIG_ID_OPERACAO = ${alias}.COD_BARRAS))`;
const CONTRATO = () => `p.CODIGO IN (SELECT pp.PRODUCAO FROM ped_prod pp JOIN ${PRI()}.cad_orca co ON co.CODIGO = pp.PEDIDO
	WHERE co.CODIGO LIKE :contrato OR co.CONTATO LIKE :contrato OR co.ID_INTERNA LIKE :contrato)`;

/**
 * Condições por operação (op = operacao_producao, p = producoes, a = cabeçalho do apontamento, c = célula), como o
 * relatório de operações do desktop. `opcoes.semFornecedor` deixa o fornecedor de fora (quem chama aplica).
 */
function condicoesOperacao(f, opcoes = {}) {
	const where = [];
	const repl = {};
	if (f.filial) { where.push('p.FILIAL = :filial'); repl.filial = f.filial; }
	if (f.producao) { where.push('p.CODIGO = :producao'); repl.producao = f.producao; }
	if (f.tipoCelula) { where.push('c.TIPO = :tipoCelula'); repl.tipoCelula = f.tipoCelula; }
	if (f.situacaoOp) { where.push('p.SITUACAO = :situacaoOp'); repl.situacaoOp = f.situacaoOp; }
	if (f.situacaoOperacao) { where.push(`${SITUACAO} = :situacaoOperacao`); repl.situacaoOperacao = f.situacaoOperacao; }
	if (f.celula) { where.push('op.COD_CELULA_TER = :celula'); repl.celula = f.celula; }
	if (f.fornecedor && !opcoes.semFornecedor) { where.push(TEM_FORNECEDOR('op')); repl.fornecedor = f.fornecedor; }
	if (f.aponInicio) { where.push('a.DATA_INICIO >= :aponInicio'); repl.aponInicio = f.aponInicio; }
	if (f.aponFim) { where.push("a.DATA_TERMINO <= :aponFim AND a.DATA_TERMINO > '1900-01-01'"); repl.aponFim = f.aponFim; }
	if (f.produto) { where.push('p.PRODUTO = :produto'); repl.produto = f.produto; }
	if (f.prodInicio) { where.push('p.INICIO >= :prodInicio'); repl.prodInicio = f.prodInicio; }
	if (f.prodFim) { where.push('p.INICIO <= :prodFim'); repl.prodFim = `${f.prodFim} 23:59:59`; }
	if (f.recurso) { where.push('op.COD_RECURSO = :recurso'); repl.recurso = f.recurso; }
	if (f.contratoPedido) { where.push(CONTRATO()); repl.contrato = escaparLike(f.contratoPedido); }
	return { where, repl };
}

const FROM_OPERACAO = () => `FROM operacao_producao op
	JOIN producoes p ON p.CODIGO = op.PRODUCAO
	${JOIN_APONTAMENTO}
	LEFT JOIN celulas_trab c ON c.CODIGO = op.COD_CELULA_TER
	LEFT JOIN recursos r ON r.CODIGO = op.COD_RECURSO
	LEFT JOIN ${PUB()}.cad_prod cp ON cp.CODIGO = p.PRODUTO`;

const somaPor = (tabela, campo, fornecedor) => `(SELECT COALESCE(SUM(x.${campo}), 0) FROM ${tabela} x WHERE x.LIG_ID_OPERACAO = op.COD_BARRAS${fornecedor ? ' AND x.COD_FORNECEDOR = :fornecedor' : ''})`;
const dataHora = (d, h) => `IF(${d} > '1900-01-01', CONCAT(DATE_FORMAT(${d}, '%Y-%m-%d'), ' ', COALESCE(TIME_FORMAT(${h}, '%H:%i'), '')), NULL)`;

async function operacoes(req, f, { somenteTotal, comFornecedor = false }) {
	const { where, repl } = condicoesOperacao(f);
	const sqlWhere = `WHERE p.CODIGO > 0${await visibilidade.condicao(req, 'p', { proprias: true })}${where.length ? ` AND ${where.join(' AND ')}` : ''}`;
	if (somenteTotal) {
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${FROM_OPERACAO()} ${sqlWhere}`, repl);
		return { total: numero(total) };
	}
	const fornecedor = comFornecedor && f.fornecedor;
	const linhas = await consultar(`SELECT op.ID id, op.COD_BARRAS cod_barras, p.CODIGO producao, TRIM(p.COD_PRODUCAO) cod_producao, p.PRODUTO produto,
			TRIM(cp.DESCRICAO) produto_descricao, p.QUANTIDADE quantidade, IF(p.SITUACAO = 'E', 'Encerrada', 'Aberta') situacao_op,
			DATE_FORMAT(p.INICIO, '%Y-%m-%d') inicio_op, p.FILIAL filial, TRIM(p.LOTE_PRODUCAO) lote_producao,
			COALESCE(NULLIF(a.OPERACAO, 0), op.CODIGO_OP) operacao_codigo, COALESCE(NULLIF(TRIM(op.DESCRICAO), ''), 'Indefinido') operacao, op.SEQUENCIA prioridade,
			TRIM(c.NOME) celula, c.TIPO celula_tipo, TRIM(r.NOME) recurso, ${SITUACAO} situacao,
			${dataHora('a.DATA_INICIO', 'a.HORA_INICIO')} inicio, ${dataHora('a.DATA_TERMINO', 'a.HORA_TERMINO')} termino,
			${somaPor('apontamento_detalhe', 'PRODUZIDO', fornecedor)} produzido, ${somaPor('apontamento_detalhe', 'PERDIDO', fornecedor)} perdido,
			${somaPor('apontamento_entrada', 'QUANTIDADE', fornecedor)} entradas
		${FROM_OPERACAO()} ${sqlWhere}
		ORDER BY p.CODIGO, op.SEQUENCIA`, fornecedor ? { ...repl, fornecedor } : repl);
	linhas.forEach((l) => ['quantidade', 'produzido', 'perdido', 'entradas'].forEach((k) => { l[k] = numero(l[k]); }));
	return { linhas };
}

/** Entradas e saídas (apontamentos) das operações, pelo código de barras; com fornecedor, só as dele. */
async function movimentos(codigos, f) {
	if (!codigos.length) return { entradas: [], saidas: [] };
	const repl = (lote) => ({ codigos: lote, fornecedor: f.fornecedor });
	const forn = (alias) => (f.fornecedor ? ` AND ${alias}.COD_FORNECEDOR = :fornecedor` : '');
	const [entradas, saidas] = await Promise.all([
		f.tipoApontamento === 'saida' ? [] : emLotes(codigos, (lote) => consultar(`SELECT e.LIG_ID_OPERACAO cod_barras, e.ID_ENTRADA id, TRIM(e.COD_BARRAS_ENTRADA) cod_barras_entrada,
				DATE_FORMAT(e.DATA_CADASTRO, '%Y-%m-%d %H:%i') data, e.QUANTIDADE quantidade, TRIM(fo.RAZAO_SOCIAL) fornecedor
			FROM apontamento_entrada e LEFT JOIN ${PUB()}.cad_forn fo ON fo.CODIGO = e.COD_FORNECEDOR AND e.COD_FORNECEDOR > 0
			WHERE e.LIG_ID_OPERACAO IN (:codigos)${forn('e')} ORDER BY e.ID_ENTRADA`, repl(lote))),
		f.tipoApontamento === 'entrada' ? [] : emLotes(codigos, (lote) => consultar(`SELECT d.LIG_ID_OPERACAO cod_barras, d.ID_APONTAMENTO id, TRIM(d.COD_BARRAS_APONTAMENTO) cod_barras_apontamento,
				DATE_FORMAT(d.DATA_CADASTRO, '%Y-%m-%d %H:%i') data, d.PRODUZIDO produzido, d.PERDIDO perdido, TRIM(fo.RAZAO_SOCIAL) fornecedor
			FROM apontamento_detalhe d LEFT JOIN ${PUB()}.cad_forn fo ON fo.CODIGO = d.COD_FORNECEDOR AND d.COD_FORNECEDOR > 0
			WHERE d.LIG_ID_OPERACAO IN (:codigos)${forn('d')} ORDER BY d.ID_APONTAMENTO`, repl(lote))),
	]);
	entradas.forEach((e) => { e.quantidade = numero(e.quantidade); });
	saidas.forEach((s) => { s.produzido = numero(s.produzido); s.perdido = numero(s.perdido); });
	return { entradas, saidas };
}

/** Pedidos (O.S./contrato) de origem das OPs. */
async function pedidos(producoes) {
	if (!producoes.length) return [];
	return emLotes(producoes, (lote) => consultar(`SELECT DISTINCT pp.PRODUCAO producao, COALESCE(NULLIF(co.ID_INTERNA, 0), co.CODIGO) ordem_servico, TRIM(co.CONTATO) contrato,
			COALESCE(NULLIF(TRIM(cl.APELIDO), ''), cl.NOME) cliente, DATE_FORMAT(co.PREVISAO_ENTREGA, '%Y-%m-%d') previsao_entrega
		FROM ped_prod pp JOIN ${PRI()}.cad_orca co ON co.CODIGO = pp.PEDIDO LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = co.CLIENTE
		WHERE pp.PRODUCAO IN (:producoes) AND pp.PEDIDO > 0 ORDER BY pp.PRODUCAO`, { producoes: lote }));
}

const agrupar = (lista, chave) => lista.reduce((m, x) => { (m[x[chave]] = m[x[chave]] || []).push(x); return m; }, {});
const saldo = (entradas, saidas) => ({ saldo: Math.abs(entradas - saidas), sinal: entradas > saidas ? '+' : saidas > entradas ? '-' : '' });

/** Relatório de Operações: por OP, as operações com as entradas e saídas de cada uma e os totais. */
async function relatorioOperacoes(req, f, somenteTotal) {
	const r = await operacoes(req, f, { somenteTotal });
	if (somenteTotal) return r;
	const { entradas, saidas } = await movimentos(r.linhas.map((l) => l.cod_barras), f);
	const porEntrada = agrupar(entradas, 'cod_barras');
	const porSaida = agrupar(saidas, 'cod_barras');
	const peds = agrupar(await pedidos([...new Set(r.linhas.map((l) => l.producao))]), 'producao');
	const ordens = [];
	let atual = null;
	for (const l of r.linhas) {
		if (!atual || atual.producao !== l.producao) {
			atual = { producao: l.producao, cod_producao: l.cod_producao, produto: l.produto, produto_descricao: l.produto_descricao, quantidade: l.quantidade,
				situacao_op: l.situacao_op, inicio_op: l.inicio_op, pedidos: peds[l.producao] || [], operacoes: [], entradas: 0, saidas: 0, perdidos: 0 };
			ordens.push(atual);
		}
		const ent = porEntrada[l.cod_barras] || [];
		const sai = porSaida[l.cod_barras] || [];
		atual.operacoes.push({ ...l, lista_entradas: ent, lista_saidas: sai });
		atual.entradas += ent.reduce((s, x) => s + x.quantidade, 0);
		atual.saidas += sai.reduce((s, x) => s + x.produzido, 0);
		atual.perdidos += sai.reduce((s, x) => s + x.perdido, 0);
	}
	ordens.forEach((o) => Object.assign(o, saldo(o.entradas, o.saidas)));
	const tot = ordens.reduce((t, o) => ({ entradas: t.entradas + o.entradas, saidas: t.saidas + o.saidas, perdidos: t.perdidos + o.perdidos }), { entradas: 0, saidas: 0, perdidos: 0 });
	return { ordens, totais: { producoes: ordens.length, ...tot, ...saldo(tot.entradas, tot.saidas) } };
}

/** Produção final: OPs encerradas no período, por produto, com as operações (lote, OP, recurso, quantidade). */
async function relatorioProducaoFinal(req, f, somenteTotal) {
	const where = ["p.SITUACAO = 'E'", 'p.INICIO BETWEEN :prodInicio AND :prodFim'];
	const repl = { prodInicio: f.prodInicio, prodFim: `${f.prodFim} 23:59:59` };
	if (f.filial) { where.push('p.FILIAL = :filial'); repl.filial = f.filial; }
	if (f.produto) { where.push('p.PRODUTO = :produto'); repl.produto = f.produto; }
	if (f.recurso) { where.push('op.COD_RECURSO = :recurso'); repl.recurso = f.recurso; }
	if (f.tipoCelula) { where.push('c.TIPO = :tipoCelula'); repl.tipoCelula = f.tipoCelula; }
	if (f.fornecedor) { where.push(TEM_FORNECEDOR('op')); repl.fornecedor = f.fornecedor; }
	if (f.contratoPedido) { where.push(CONTRATO()); repl.contrato = escaparLike(f.contratoPedido); }
	const sqlWhere = `WHERE ${where.join(' AND ')}${await visibilidade.condicao(req, 'p', { proprias: true })}`;
	const from = `FROM operacao_producao op JOIN producoes p ON p.CODIGO = op.PRODUCAO LEFT JOIN celulas_trab c ON c.CODIGO = op.COD_CELULA_TER
		LEFT JOIN recursos r ON r.CODIGO = op.COD_RECURSO LEFT JOIN ${PUB()}.cad_prod cp ON cp.CODIGO = p.PRODUTO`;
	if (somenteTotal) {
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${from} ${sqlWhere}`, repl);
		return { total: numero(total) };
	}
	const linhas = await consultar(`SELECT p.PRODUTO produto, TRIM(cp.DESCRICAO) descricao, NULLIF(TRIM(cp.NUM_ORIGINAL), '') referencia, p.CODIGO producao,
			TRIM(p.COD_PRODUCAO) cod_producao, p.QUANTIDADE quantidade_op, COALESCE(NULLIF(TRIM(op.DESCRICAO), ''), 'Indefinido') operacao,
			COALESCE(NULLIF(TRIM(r.NOME), ''), 'Indefinido') recurso, ${somaPor('apontamento_detalhe', 'PRODUZIDO', !!f.fornecedor)} produzido,
			(SELECT b.LOTE FROM ${PRI()}.mvto_lotes_series ml JOIN ${PUB()}.lotes_series b ON b.CODIGO = ml.LOTE_SERIE WHERE ml.PRODUCAO_ID = p.CODIGO LIMIT 1) lote
		${from} ${sqlWhere} ORDER BY cp.DESCRICAO, p.PRODUTO, p.CODIGO, op.SEQUENCIA`, repl);
	const codigos = [...new Set(linhas.map((l) => l.produto))];
	const [totais, unidades] = codigos.length ? await Promise.all([
		// Quantidade total das OPs do produto (cada OP uma vez), com os mesmos filtros
		emLotes(codigos, (lote) => consultar(`SELECT x.produto, SUM(x.quantidade) total FROM (SELECT DISTINCT p.PRODUTO produto, p.CODIGO, p.QUANTIDADE quantidade ${from} ${sqlWhere} AND p.PRODUTO IN (:codigos)) x GROUP BY x.produto`, { ...repl, codigos: lote })),
		emLotes(codigos, (lote) => consultar(`SELECT PRODUTO produto, TRIM(SIGLA) sigla, PADR_SAI padrao_saida FROM ${PUB()}.unid_prod WHERE PRODUTO IN (:codigos)`, { codigos: lote })).catch(() => []),
	]) : [[], []];
	const totalDe = Object.fromEntries(totais.map((t) => [t.produto, numero(t.total)]));
	const produtos = [];
	let atual = null;
	for (const l of linhas) {
		if (!atual || atual.produto !== l.produto) {
			const un = unidades.filter((u) => u.produto === l.produto);
			atual = { produto: l.produto, descricao: l.descricao, referencia: l.referencia, quantidade: totalDe[l.produto] || 0,
				unidade: (un.find((u) => u.padrao_saida === 'S') || un[0] || {}).sigla || '', outra_unidade: (un.find((u) => u.padrao_saida !== 'S') || {}).sigla || '', operacoes: [], produzido: 0 };
			produtos.push(atual);
		}
		const produzido = numero(l.produzido);
		atual.operacoes.push({ lote: l.lote || '', producao: l.producao, cod_producao: l.cod_producao, recurso: l.recurso, operacao: l.operacao, produzido });
		atual.produzido += produzido;
	}
	return { produtos, totais: { produtos: produtos.length } };
}

async function dadosFornecedor(id) {
	const [f] = await consultar(`SELECT CODIGO codigo, TRIM(RAZAO_SOCIAL) razao_social, NULLIF(TRIM(NOME_FANTASIA), '') nome_fantasia, TRIM(CNPJ) cnpj, TRIM(TELEFONE) telefone,
			TRIM(ENDERECO) endereco, TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CAST(OBSERVACOES AS CHAR)) observacoes, TRIM(CAST(OBSERVACOES2 AS CHAR)) observacoes2
		FROM ${PUB()}.cad_forn WHERE CODIGO = :id`, { id });
	return f || null;
}

/** Produção externa (fornecedor obrigatório): pendente = o que está no fornecedor; pagamentos = com as contas a pagar. */
async function relatorioExterna(req, f, somenteTotal, comPagamentos) {
	const fornecedor = await dadosFornecedor(f.fornecedor);
	if (!fornecedor) return { erro: 'Fornecedor não encontrado.' };
	const r = await operacoes(req, f, { somenteTotal, comFornecedor: true });
	if (somenteTotal) return r;
	let linhas = r.linhas;
	if (!comPagamentos) linhas = linhas.filter((l) => l.entradas > l.produzido + l.perdido);
	linhas.forEach((l) => {
		const s = saldo(l.entradas, l.produzido);
		l.saldo = s.saldo; l.sinal = s.sinal;
		l.pendente = Math.max(0, l.entradas - l.produzido - l.perdido);
	});
	let totalValor = 0;
	let totalPago = 0;
	if (comPagamentos && linhas.length) {
		const contas = await emLotes(linhas.map((l) => l.cod_barras), (lote) => consultar(`SELECT d.LIG_ID_OPERACAO cod_barras, cp.CODIGO codigo, TRIM(cp.DOCUMENTO) documento, DATE_FORMAT(cp.VENCIMENTO, '%Y-%m-%d') vencimento,
				cp.VALOR valor, DATE_FORMAT(cp.DATA_PGTO, '%Y-%m-%d') pagamento, cp.VALOR_PAGO valor_pago, TRIM(pr.LOTE_PRODUCAO) lote_producao, d.PRODUZIDO produzido,
				cp.COMPETENCIA competencia, IF(d.ENCERRAMENTO_PARCIAL = 'S', 'S', 'N') parcial
			FROM apontamento_detalhe d JOIN apontamento aa ON aa.ID_REGISTRO = (SELECT MIN(x.ID_REGISTRO) FROM apontamento x WHERE x.COD_BARRAS = d.LIG_ID_OPERACAO)
			JOIN producoes pr ON pr.CODIGO = aa.PRODUCAO JOIN ${FIN()}.ct_pagar cp ON cp.ID_APONTAMENTO = d.ID_APONTAMENTO
			WHERE d.LIG_ID_OPERACAO IN (:codigos) AND d.COD_FORNECEDOR = :fornecedor ORDER BY cp.VENCIMENTO`, { codigos: lote, fornecedor: f.fornecedor })).catch((erro) => {
			console.error('[RELATORIO EXTERNA] contas a pagar:', erro.message);
			return [];
		});
		const porOperacao = agrupar(contas, 'cod_barras');
		linhas.forEach((l) => {
			l.pagamentos = (porOperacao[l.cod_barras] || []).map((c) => ({ ...c, valor: numero(c.valor), valor_pago: numero(c.valor_pago), produzido: numero(c.produzido) }));
			l.pagamentos.forEach((c) => { totalValor += c.valor; totalPago += c.valor_pago; });
		});
	}
	const tot = linhas.reduce((t, l) => ({ entradas: t.entradas + l.entradas, saidas: t.saidas + l.produzido, perdidos: t.perdidos + l.perdido, pendente: t.pendente + l.pendente }),
		{ entradas: 0, saidas: 0, perdidos: 0, pendente: 0 });
	return {
		fornecedor: { ...fornecedor, codigo: helper.verificarCodificarPk(fornecedor.codigo), codigo_original: fornecedor.codigo },
		linhas, totais: { operacoes: linhas.length, ...tot, ...saldo(tot.entradas, tot.saidas), valor: totalValor, pago: totalPago },
	};
}

/** GET /operacoes/relatorio/:tipo */
module.exports.relatorio = async function (req, res) {
	try {
		const tipo = String(req.params.tipo || '');
		if (!TIPOS.includes(tipo)) return res.status(404).json({ success: false, message: 'Relatório não encontrado.' });
		const f = lerFiltros(req.query);
		const somenteTotal = req.query.somente_total === '1';
		const problemas = [];
		if (tipo.startsWith('externa_') && !f.fornecedor) problemas.push('Escolha o fornecedor: os relatórios de produção externa são de um fornecedor.');
		if (tipo === 'producao_final' && (!f.prodInicio || !f.prodFim)) problemas.push('Informe o período da produção (de e até).');
		if (f.prodInicio && f.prodFim && f.prodInicio > f.prodFim) problemas.push('O início do período da produção é depois do fim.');
		if (f.aponInicio && f.aponFim && f.aponInicio > f.aponFim) problemas.push('O início do período do apontamento é depois do fim.');
		if (problemas.length) return res.status(422).json({ success: false, message: problemas.join(' '), erros: problemas });

		let dados;
		if (tipo === 'operacoes') dados = await relatorioOperacoes(req, f, somenteTotal);
		else if (tipo === 'producao_final') dados = await relatorioProducaoFinal(req, f, somenteTotal);
		else dados = await relatorioExterna(req, f, somenteTotal, tipo === 'externa_pagamentos');
		if (dados.erro) return res.status(422).json({ success: false, message: dados.erro });
		res.json({ success: true, tipo, limite: LIMITE_IMEDIATO, ...dados });
	} catch (erro) {
		console.error('Erro ao gerar o relatório de operações:', erro);
		res.status(500).json({ success: false, message: 'Erro ao gerar o relatório.' });
	}
};

module.exports.lerFiltros = lerFiltros;
module.exports.condicoesOperacao = condicoesOperacao;
module.exports.LIMITE_IMEDIATO = LIMITE_IMEDIATO;
module.exports.LOTE_IN = LOTE_IN;
