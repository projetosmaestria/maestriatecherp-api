const c = require('../comum');
const base = require('./base_contrato');

/*
 * Editora > Relatórios gerenciais > Panorama financeiro (SAX desktop: u_relatorioPanoramaContratos.pas e os layouts
 * relatorioPanoramaContratos*.fr3): os contratos cadastrados no período, as notas emitidas deles e o que foi recebido,
 * separados em Editora (item com periódico), Pedagógico (contrato de curso) e Outros.
 *
 * O sintético resume por produto/serviço e por tipo de recebimento e junta as notas sem pedido do período.
 */

const PRI = c.PRI;
const PUB = c.PUB;
const FIN = () => c.b.FIN();
const GRUPOS = [{ valor: 'EDITORA', texto: 'Editora' }, { valor: 'PEDAGOGICO', texto: 'Pedagógico' }, { valor: 'OUTROS', texto: 'Outros' }];
const LIMITE = 5000;
const GRUPO = () => `CASE WHEN ${base.CURSO} > 0 THEN 'PEDAGOGICO' WHEN ${base.comPeriodico()} THEN 'EDITORA' ELSE 'OUTROS' END`;

/** Transações marcadas: "empresa/código" (o código da transação se repete entre as empresas). */
const transacoesDe = (v) => [].concat(v ?? []).flatMap((x) => String(x).split(',')).filter((x) => /^\d+\/\d+$/.test(x));

function montarFiltro(q, { condicao, proprio }) {
	const inicio = c.data(q.cadastro_inicio);
	const fim = c.data(q.cadastro_fim);
	const situacoes = base.textos(q.situacoes, base.SITUACOES.map((s) => s.valor));
	const grupos = base.textos(q.grupos, GRUPOS.map((g) => g.valor));
	const erros = [];
	if (!inicio || !fim) erros.push('Informe o período de cadastro.');
	else if (inicio > fim) erros.push('A data inicial é maior que a final.');
	if (!situacoes.length) erros.push('Escolha ao menos uma situação.');
	if (!grupos.length) erros.push('Escolha ao menos um grupo: Editora, Pedagógico ou Outros.');
	if (erros.length) throw c.erro(422, erros.join(' '), erros);
	const repl = { inicio, fim, situacoes, grupos };
	const where = [`a.TIPO = '4' AND a.DATA_CADASTRO BETWEEN :inicio AND :fim AND a.SITUACAO IN (:situacoes) AND ${GRUPO()} IN (:grupos)${condicao('a.FILIAL')}`];
	const nota = ["nf.CANCELADA <> 'S'"];
	const avulsa = [`nf.PEDIDO = 0 AND nf.CANCELADA <> 'S' AND nf.DATA_EMISSAO BETWEEN :inicio AND :fim${condicao('nf.FILIAL')}`];
	if (Number(q.empresa) > 0) { where.push('a.FILIAL = :empresa'); avulsa.push('nf.FILIAL = :empresa'); repl.empresa = Number(q.empresa); }
	if (proprio) { where.push('a.VENDEDOR = :proprio'); avulsa.push('nf.VEND1 = :proprio'); repl.proprio = proprio; }
	const transacoes = transacoesDe(q.transacoes);
	if (transacoes.length) {
		const cond = "CONCAT(nf.FILIAL, '/', nf.TRANSACAO) IN (:transacoes)";
		nota.push(cond);
		avulsa.push(cond);
		repl.transacoes = transacoes;
	}
	return { contrato: where.join(' AND '), nota: nota.join(' AND '), avulsa: avulsa.join(' AND '), repl };
}

const comNumeros = (chaves) => (l) => ({ ...l, ...Object.fromEntries(chaves.map((k) => [k, Number(l[k]) || 0])) });
const somar = (linhas, chave) => c.b.r2(linhas.reduce((s, l) => s + (Number(l[chave]) || 0), 0));

const contratos = (f) => c.b.consultar(`SELECT ${GRUPO()} AS grupo, a.CODIGO AS codigo, a.FILIAL AS empresa, ${c.DATA('a.DATA_CADASTRO')} AS data_cadastro, a.SITUACAO AS situacao, a.CLIENTE AS cliente, TRIM(cl.NOME) AS cliente_nome,
		CONCAT_WS('/', NULLIF(TRIM(cl.CIDADE), ''), NULLIF(TRIM(cl.ESTADO), '')) AS cidade, a.TOTAL_PRODUTOS AS produtos, a.TOTAL_SERVICOS AS servicos, a.DESC_PROD + a.DESC_SERV AS desconto, a.VALOR_FRETE AS frete, a.TOTAL_GERAL AS valor
	FROM ${PRI()}.cad_orca a LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = a.CLIENTE WHERE ${f.contrato} ORDER BY a.CODIGO LIMIT ${LIMITE}`, f.repl);

const NOTA = `CONCAT(IFNULL(CONCAT(TRIM(s.NOME), '-'), ''), nf.NUMERO_NF)`;
const DE_NOTA = () => `${PRI()}.cad_orca a JOIN ${PRI()}.cad_nf nf ON nf.PEDIDO = a.CODIGO LEFT JOIN ${PRI()}.series s ON s.FILIAL = nf.FILIAL AND s.CODIGO = nf.SERIE`;

const faturas = (f) => c.b.consultar(`SELECT ${GRUPO()} AS grupo, nf.CODIGO AS codigo, a.CODIGO AS contrato, ${NOTA} AS nota, ${c.DATA('nf.DATA_EMISSAO')} AS emissao, TRIM(cl.NOME) AS cliente_nome, nf.TOTAL_NF AS valor
	FROM ${DE_NOTA()} LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C' WHERE ${f.contrato} AND ${f.nota} ORDER BY a.CODIGO, nf.CODIGO LIMIT ${LIMITE}`, f.repl);

const recebimentos = (f) => c.b.consultar(`SELECT ${GRUPO()} AS grupo, r.CODIGO AS codigo, a.CODIGO AS contrato, ${NOTA} AS nota, TRIM(r.DOCUMENTO) AS documento, r.PARCELA AS parcela, ${c.DATA('r.VENCIMENTO')} AS vencimento,
		${c.DATA('r.DATA_PGTO')} AS pagamento, TRIM(cl.NOME) AS cliente_nome, r.VALOR AS valor, r.VALOR_PAGO AS pago
	FROM ${DE_NOTA()} JOIN ${FIN()}.ct_receb r ON r.CHAVE_MVTO = nf.CODIGO LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = r.CLIENTE WHERE ${f.contrato} AND ${f.nota} ORDER BY a.CODIGO, nf.CODIGO, r.PARCELA LIMIT ${LIMITE}`, f.repl);

/** Itens (produtos e serviços) dos contratos, somados por descrição. */
const itens = (f) => c.b.consultar(`SELECT grupo, tipo, codigo, nome, COUNT(*) AS qtd, SUM(quantidade) AS quantidade, ROUND(SUM(valor), 2) AS valor FROM (
		SELECT ${GRUPO()} AS grupo, 'PRODUTO' AS tipo, i.PRODUTO AS codigo, TRIM(p.DESCRICAO) AS nome, i.QUANTIDADE AS quantidade, i.QUANTIDADE * i.UNITARIO - i.DESCONTO AS valor
			FROM ${PRI()}.cad_orca a JOIN ${PRI()}.pro_orca i ON i.ORCAMENTO = a.CODIGO LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = i.PRODUTO WHERE ${f.contrato}
		UNION ALL
		SELECT ${GRUPO()}, 'SERVICO', i.SERVICO, TRIM(p.APLICACAO), i.QUANTIDADE, i.QUANTIDADE * i.UNITARIO - i.DESCONTO
			FROM ${PRI()}.cad_orca a JOIN ${PRI()}.ser_orca i ON i.ORCAMENTO = a.CODIGO LEFT JOIN ${PUB()}.cad_serv p ON p.CODIGO = i.SERVICO WHERE ${f.contrato}) x
	GROUP BY grupo, tipo, codigo, nome ORDER BY grupo, tipo, nome`, f.repl);

const TIPO_RECEBIMENTO = () => `LEFT JOIN (SELECT CODIGO, MAX(TRIM(NOME)) AS nome FROM ${FIN()}.tip_rece GROUP BY CODIGO) tp ON tp.CODIGO = r.TIPO_RECEBIMENTO`;
const SOMAS = 'COUNT(*) AS titulos, SUM(r.VALOR) AS valor, SUM(r.DESCONTO) AS desconto, SUM(r.JUROS + r.VALOR_MULTA + r.ACRESCIMO) AS acrescimo, SUM(r.VALOR_PAGO) AS pago';
const porRecebimento = (f) => c.b.consultar(`SELECT ${GRUPO()} AS grupo, r.TIPO_RECEBIMENTO AS codigo, tp.nome AS nome, ${SOMAS} FROM ${DE_NOTA()} JOIN ${FIN()}.ct_receb r ON r.CHAVE_MVTO = nf.CODIGO ${TIPO_RECEBIMENTO()}
	WHERE ${f.contrato} AND ${f.nota} GROUP BY 1, 2, 3 ORDER BY 1, 3`, f.repl);

/** Notas do período sem pedido: por produto/serviço e por tipo de recebimento. */
async function notasAvulsas(f) {
	const [itensNota, recebidos, [total]] = await Promise.all([
		c.b.consultar(`SELECT 'PRODUTO' AS tipo, m.PRODUTO AS codigo, TRIM(p.DESCRICAO) AS nome, SUM(m.QUANTIDADE) AS quantidade, SUM(m.TOTAL - m.VALOR_DESCONTO) AS valor
				FROM ${PRI()}.cad_nf nf JOIN ${PRI()}.mvto_produtos m ON m.CHAVE_MVTO = nf.CODIGO AND m.TIPO = 'F' LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO WHERE ${f.avulsa} GROUP BY m.PRODUTO, p.DESCRICAO
			UNION ALL SELECT 'SERVICO', m.SERVICO, TRIM(p.APLICACAO), SUM(m.QUANTIDADE), SUM(m.TOTAL - m.VALOR_DESCONTO)
				FROM ${PRI()}.cad_nf nf JOIN ${PRI()}.mvto_servicos m ON m.CHAVE_MVTO = nf.CODIGO LEFT JOIN ${PUB()}.cad_serv p ON p.CODIGO = m.SERVICO WHERE ${f.avulsa} GROUP BY m.SERVICO, p.APLICACAO ORDER BY 1, 3`, f.repl),
		c.b.consultar(`SELECT r.TIPO_RECEBIMENTO AS codigo, tp.nome AS nome, ${SOMAS} FROM ${PRI()}.cad_nf nf JOIN ${FIN()}.ct_receb r ON r.CHAVE_MVTO = nf.CODIGO ${TIPO_RECEBIMENTO()} WHERE ${f.avulsa} GROUP BY 1, 2 ORDER BY 2`, f.repl),
		c.b.consultar(`SELECT COUNT(*) AS notas, IFNULL(SUM(nf.TOTAL_NF), 0) AS valor FROM ${PRI()}.cad_nf nf WHERE ${f.avulsa}`, f.repl),
	]);
	return { notas: Number(total.notas), valor: Number(total.valor), itens: itensNota.map(comNumeros(['quantidade', 'valor'])), recebimentos: recebidos.map(comNumeros(['titulos', 'valor', 'desconto', 'acrescimo', 'pago'])) };
}

/** Totais de um grupo a partir das listas. */
function resumir(grupo, { listaContratos, listaFaturas, listaRecebimentos }) {
	const [ct, fa, re] = [listaContratos, listaFaturas, listaRecebimentos].map((l) => l.filter((x) => x.grupo === grupo));
	return { grupo, contratos: ct.length, contratado: somar(ct, 'valor'), notas: fa.length, faturado: somar(fa, 'valor'), titulos: re.length, a_receber: c.b.r2(somar(re, 'valor')), recebido: somar(re, 'pago') };
}

async function relatorio(q, acesso) {
	await base.exigirEstrutura();
	const f = montarFiltro(q, acesso);
	const sintetico = q.sintetico === 'S';
	const [ct, fa, re, it] = await Promise.all([contratos(f), faturas(f), recebimentos(f), sintetico || q.itens === 'S' ? itens(f) : []]);
	const listaContratos = ct.map(comNumeros(['codigo', 'empresa', 'cliente', 'produtos', 'servicos', 'desconto', 'frete', 'valor'])).map((l) => ({ ...l, situacao_nome: base.nomeSituacao(l.situacao) }));
	const listaFaturas = fa.map(comNumeros(['codigo', 'contrato', 'valor']));
	const listaRecebimentos = re.map(comNumeros(['codigo', 'contrato', 'parcela', 'valor', 'pago']));
	const grupos = GRUPOS.filter((g) => f.repl.grupos.includes(g.valor)).map((g) => ({
		...resumir(g.valor, { listaContratos, listaFaturas, listaRecebimentos }), nome: g.texto,
		...(sintetico ? {} : { lista_contratos: listaContratos.filter((x) => x.grupo === g.valor), lista_faturas: listaFaturas.filter((x) => x.grupo === g.valor), lista_recebimentos: listaRecebimentos.filter((x) => x.grupo === g.valor) }),
		itens: it.filter((x) => x.grupo === g.valor).map(comNumeros(['codigo', 'qtd', 'quantidade', 'valor'])),
	}));
	if (sintetico) {
		const tipos = (await porRecebimento(f)).map(comNumeros(['titulos', 'valor', 'desconto', 'acrescimo', 'pago']));
		grupos.forEach((g) => { g.por_recebimento = tipos.filter((x) => x.grupo === g.grupo); });
	}
	const chaves = ['contratos', 'contratado', 'notas', 'faturado', 'titulos', 'a_receber', 'recebido'];
	return {
		sintetico, grupos, totais: Object.fromEntries(chaves.map((k) => [k, somar(grupos, k)])), notas_avulsas: sintetico ? await notasAvulsas(f) : null,
		cortado: [ct, fa, re].some((l) => l.length >= LIMITE), limite: LIMITE,
	};
}

async function opcoes(condicao) {
	const [empresas, transacoes] = await Promise.all([
		c.b.consultar(`SELECT e.FILIAL AS codigo, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) AS nome FROM ${PRI()}.empresas e WHERE 1 = 1${condicao('e.FILIAL')} ORDER BY e.FILIAL`),
		c.b.consultar(`SELECT CONCAT(t.FILIAL, '/', t.CODIGO) AS codigo, t.FILIAL AS empresa, TRIM(t.NOME) AS nome FROM ${PRI()}.transacoes t WHERE t.CODIGO > 0${condicao('t.FILIAL')} ORDER BY t.FILIAL, t.NOME`),
	]);
	return { situacoes: base.SITUACOES, grupos: GRUPOS, empresas, transacoes };
}

module.exports = { GRUPOS, montarFiltro, relatorio, opcoes };
