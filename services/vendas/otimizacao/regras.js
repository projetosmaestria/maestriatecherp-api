const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, inteiro, dataIso } = require('../../../utils/valores');
const t = require('./tabelas');

/*
 * Regras puras da limpeza de vendas: filtros e condições das listas (SpeedButton2Click do ExcluirPed e ExibirDados do
 * ExcluirNotas, com SQL parametrizado), conferência dos códigos a excluir e a tradução do erro de chave estrangeira.
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);
const lista = (v) => (Array.isArray(v) ? v : texto(v).split(',')).map(texto).filter(Boolean);
const sim = (v) => v === true || v === 'S' || v === '1' || v === 1 || v === 'true';

/** Filtros da lista de orçamentos/pedidos. Sem situação marcada: nada (como o desktop, que só tinha o "Z"). */
function filtrosPedido(tipo, q = {}) {
	if (!t.TIPOS[tipo]) throw erro(404, 'Tela de limpeza inexistente.');
	const marcadas = q.situacoes === undefined ? Object.keys(t.SITUACOES[tipo]) : lista(q.situacoes).filter((s) => t.SITUACOES[tipo][s]);
	const f = {
		tipo, de: dataIso(q.de), ate: dataIso(q.ate), cliente: inteiro(q.cliente), vendedor: inteiro(q.vendedor), situacoes: [...new Set(marcadas)],
		destacados: sim(q.destacados), pronta_entrega: sim(q.pronta_entrega), garantia: tipo === 'orcamento' && sim(q.garantia),
	};
	if (f.de && f.ate && f.de > f.ate) throw erro(422, 'A data inicial é depois da data final.');
	return f;
}

/** WHERE e HAVING da lista de orçamentos/pedidos (alias co = cad_orca; DT = data de cadastro ou do pedido). */
function condicoesPedido(f, { filiais = '' } = {}) {
	const sql = ["co.TIPO IN ('1', '2')", 'co.CODIGO <> 0'];
	const params = {};
	if (f.cliente) { sql.push('co.CLIENTE = :cliente'); params.cliente = f.cliente; }
	if (f.vendedor) { sql.push('co.VENDEDOR = :vendedor'); params.vendedor = f.vendedor; }
	const situacoes = [...new Set(f.situacoes.map((s) => t.SITUACOES[f.tipo][s].situacao))];
	if (!situacoes.length) sql.push('1 = 0');
	else { sql.push('co.SITUACAO IN (:situacoes)'); params.situacoes = situacoes; }
	if (f.tipo === 'orcamento') {
		// Em aberto gerado no sistema (TIPO 1) e/ou fora dele; o reprovado vale com qualquer TIPO
		const sistema = f.situacoes.includes('sistema');
		const fora = f.situacoes.includes('fora');
		if (sistema !== fora) sql.push(`(co.SITUACAO <> 'EA' OR co.TIPO ${sistema ? "= '1'" : "<> '1'"})`);
		if (f.garantia) sql.push("(co.COM_CONTRATO = 'S' OR co.COM_CORTESIA = 'S' OR co.COM_GARANTIA = 'S')");
	}
	if (f.pronta_entrega) sql.push("co.PRONTA_ENTREGA = 'S'");
	if (f.destacados) sql.push("co.DESTACAR = 'S'");
	const data = "IF(co.SITUACAO IN ('EA', 'RE'), co.DATA_CADASTRO, co.DATA_PEDIDO)";
	if (f.de) { sql.push(`${data} >= :de`); params.de = f.de; }
	if (f.ate) { sql.push(`${data} <= :ate`); params.ate = `${f.ate} 23:59:59`; }
	return { sql: sql.join(' AND ') + filiais, params, data };
}

/** Filtros da lista de notas. Período de entrada/saída obrigatório (o desktop listava tudo sem ele). */
function filtrosNota(q = {}) {
	const f = {
		empresa: inteiro(q.empresa), de: dataIso(q.de), ate: dataIso(q.ate), transacao: texto(q.transacao), serie: inteiro(q.serie),
		cli_for: ['C', 'F'].includes(texto(q.cli_for)) ? texto(q.cli_for) : '', codigo_cli_for: inteiro(q.codigo_cli_for), vendedor: inteiro(q.vendedor),
	};
	const problemas = [];
	if (!f.de || !f.ate) problemas.push('Informe o período de entrada/saída das notas.');
	else if (f.de > f.ate) problemas.push('A data inicial é depois da data final.');
	if (f.transacao && !/^\d+-\d+$/.test(f.transacao)) problemas.push('Transação inválida.');
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return f;
}

/** WHERE da lista de notas (alias n = cad_nf, s = series, tr = transacoes). */
function condicoesNota(f, { filiais = '' } = {}) {
	const sql = ['n.CODIGO <> 0', 'n.DATA_SAIDA_ENTRADA >= :de', 'n.DATA_SAIDA_ENTRADA <= :ate'];
	const params = { de: f.de, ate: f.ate };
	if (f.empresa) { sql.push('n.FILIAL = :empresa'); params.empresa = f.empresa; }
	if (f.transacao) {
		const [filial, codigo] = f.transacao.split('-').map(Number);
		sql.push('tr.FILIAL = :tr_filial AND tr.CODIGO = :tr_codigo');
		Object.assign(params, { tr_filial: filial, tr_codigo: codigo });
	}
	if (f.serie) { sql.push('n.SERIE = :serie'); params.serie = f.serie; }
	if (f.cli_for && f.codigo_cli_for) { sql.push('n.CLI_FOR = :cli_for AND n.CODIGO_CLI_FOR = :cod_cf'); Object.assign(params, { cli_for: f.cli_for, cod_cf: f.codigo_cli_for }); }
	if (f.vendedor) { sql.push('n.VEND1 = :vendedor'); params.vendedor = f.vendedor; }
	return { sql: sql.join(' AND ') + filiais, params };
}

/** Códigos a processar: inteiros positivos, sem repetir, até LIMITE_LOTE por vez. */
function codigos(v) {
	const c = [...new Set(lista(v).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
	if (!c.length) throw erro(422, 'Marque ao menos um registro.');
	if (c.length > t.LIMITE_LOTE) throw erro(422, `Mande no máximo ${t.LIMITE_LOTE} registros por vez.`);
	return c;
}

/** Motivo legível do erro de chave estrangeira do MySQL (registro ligado a outra tabela), ou null se não for esse erro. */
function motivoChaveEstrangeira(e) {
	const m = String((e && (e.original && e.original.sqlMessage)) || (e && e.message) || '');
	if (!/foreign key constraint fails/i.test(m) || !/Cannot delete or update a parent row/i.test(m)) return null;
	const tabela = (m.match(/\(`[^`]+`\.`([^`]+)`/) || [])[1];
	return `está ligado a ${tabela || 'outro registro'} e o banco não deixa excluir`;
}

module.exports = { erro, filtrosPedido, condicoesPedido, filtrosNota, condicoesNota, codigos, motivoChaveEstrangeira, sim };
