const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, inteiro, dataIso, isoLocal } = require('../../../utils/valores');
const t = require('./tabelas');

/*
 * Regras puras do Relatório Contatos Efetuados (GESTAOVENDAS/u_relatorioContatosEfetuados.pas e
 * relatorioContatosEfetuadosClientes.fr3 do desktop): filtros, condições, agrupamento, rótulos, vendas líquidas e a
 * descrição dos filtros. Como o desktop:
 *   - contatos = cad_clie_auditoria com canal Telefone, WhatsApp, Skype, E-mail ou Outro, sem os "venda/faturamento";
 *   - o mesmo contato lançado para vários clientes (mesmo vendedor, canal, mensagem, data, hora e efetivado) conta uma
 *     vez só; aqui a linha diz para quantos clientes ele foi lançado;
 *   - a empresa só vale para as vendas (o contato não tem empresa);
 *   - vendas = itens faturados das notas de saída não canceladas (só as transações dos Parâmetros de Ranque de Vendas,
 *     quando houver), menos os descontos e, com "Descontar devoluções", as devoluções; divididas e truncadas como os
 *     parâmetros mandam.
 * Diferenças de propósito em relação ao desktop:
 *   - no agrupamento por vendedor valem todos os filtros (o desktop ignorava o cliente e o canal e trazia também os
 *     registros automáticos, como "PEDIDO IMPRESSO");
 *   - as devoluções descontadas são as do mesmo período, vendedor, empresa e cliente das vendas (o desktop descontava
 *     as de um único dia qualquer);
 *   - contatos sem mensagem também entram (o desktop os perdia na comparação com "venda/faturamento");
 *   - sem a permissão 482.09, só os contatos do próprio vendedor (o desktop deixava escolher qualquer vendedor).
 */

const erro = (status, mensagem) => new ErroBaixa(status, mensagem, [mensagem]);
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const diferencaDias = (de, ate) => Math.round((new Date(`${ate}T00:00:00Z`) - new Date(`${de}T00:00:00Z`)) / 86400000);

/** Primeiro e último dia do mês da data (o período inicial e o "data final = fim do mês" do desktop). */
function mesDe(hoje = new Date()) {
	return { de: isoLocal(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate: isoLocal(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0)) };
}

/**
 * Filtros normalizados. usuario = código do vendedor logado; pode.outros_vendedores = 482.09.
 * vendedor 0 = todos (só com a 482.09); sem ela, sempre o próprio usuário.
 */
function normalizarFiltros(q = {}, { usuario = 0, pode = {} } = {}, hoje = new Date()) {
	const padrao = mesDe(hoje);
	const f = {
		de: q.de === undefined ? padrao.de : dataIso(q.de),
		ate: q.ate === undefined ? padrao.ate : dataIso(q.ate),
		empresa: inteiro(q.empresa),
		vendedor: pode.outros_vendedores ? inteiro(q.vendedor) : inteiro(usuario),
		cliente: inteiro(q.cliente),
		canal: t.CANAIS[texto(q.canal).toUpperCase()] ? texto(q.canal).toUpperCase() : '',
		agrupar: t.AGRUPAMENTOS_CONTATOS[texto(q.agrupar)] ? texto(q.agrupar) : 'nenhum',
	};
	if (!f.de || !f.ate) throw erro(422, 'Informe a data inicial e a final.');
	if (f.de > f.ate) throw erro(422, 'A data inicial é depois da data final.');
	if (diferencaDias(f.de, f.ate) >= t.LIMITES.contatosDias) throw erro(422, `Escolha um período de até ${t.LIMITES.contatosDias} dias.`);
	return f;
}

/** WHERE dos contatos (a = cad_clie_auditoria). */
function condicoesContatos(f) {
	const sql = [
		'a.DATA_REGISTRO BETWEEN :de AND :ate',
		'a.`STATUS` IN (:canais)',
		"(a.MENSAGEM IS NULL OR LOWER(TRIM(a.MENSAGEM)) <> 'venda/faturamento')",
	];
	const params = { de: f.de, ate: f.ate, canais: f.canal ? [f.canal] : Object.keys(t.CANAIS) };
	if (f.vendedor) { sql.push('a.LIG_ID_USUARIO = :vendedor'); params.vendedor = f.vendedor; }
	if (f.cliente) { sql.push('a.LIG_ID_CLIENTE = :cliente'); params.cliente = f.cliente; }
	return { sql: sql.join(' AND '), params };
}

/** Chave do grupo (sobre a linha do contato) e a ordem das linhas, como o GroupHeader e o ORDER BY do desktop. */
function agrupamento(agrupar) {
	const dataHora = 'a.DATA_REGISTRO, a.HORA_REGISTRO, a.ID_AUDITORIA';
	return {
		nenhum: { chave: "''", ordem: 'a.ID_AUDITORIA' },
		data: { chave: "DATE_FORMAT(a.DATA_REGISTRO, '%Y-%m-%d')", ordem: dataHora },
		vendedor: { chave: 'a.LIG_ID_USUARIO', ordem: `b.NOME, a.LIG_ID_USUARIO, ${dataHora}` },
		cliente: { chave: 'a.LIG_ID_CLIENTE', ordem: `c.NOME, a.LIG_ID_CLIENTE, ${dataHora}` },
	}[agrupar];
}

/** Nome do vendedor como o parâmetro "Exibir apelido do vendedor" manda (sem apelido, o nome). */
const nomeVendedor = (nome, apelido, exibirApelido) => (exibirApelido && texto(apelido) ? texto(apelido) : texto(nome));

/** Rótulo do grupo (CAB_AGRUPA do desktop). */
function rotuloGrupo(agrupar, { chave, vendedor_nome: vendedor = '', cliente_nome: cliente = '' }) {
	if (agrupar === 'data') return `Data do contato: ${br(chave)}`;
	if (agrupar === 'vendedor') return `Vendedor: ${chave} - ${vendedor}`;
	if (agrupar === 'cliente') return `Cliente: ${chave} - ${cliente}`;
	return '';
}

/** Trunca nas casas (o Truncate(valor, casas) do desktop), sem o erro de ponto flutuante. */
function truncar(valor, casas) {
	const fator = 10 ** casas;
	return Math.trunc(Math.round((Number(valor) || 0) * fator * 1e6) / 1e6) / fator;
}

/** Vendas líquidas para exibir: (bruto - devoluções - descontos) / divisor, truncado nas casas dos parâmetros. */
function vendaLiquida({ bruto = 0, desconto = 0, devolucao = 0 }, p) {
	const devol = p.descontar_devolucoes ? Number(devolucao) || 0 : 0;
	return truncar(((Number(bruto) || 0) - devol - (Number(desconto) || 0)) / (p.divisor || 1), p.casas_decimais);
}

/** Texto dos filtros (o [FILTRO] do desktop, com os nomes). */
function descricaoFiltros(f, nomes = {}) {
	const partes = [`Período: ${br(f.de)} a ${br(f.ate)}`, `Empresa: ${f.empresa ? nomes.empresa || f.empresa : 'todas'}`];
	partes.push(`Vendedor: ${f.vendedor ? `${f.vendedor} - ${nomes.vendedor || ''}`.trim() : 'todos'}`);
	if (f.cliente) partes.push(`Cliente: ${`${f.cliente} - ${nomes.cliente || ''}`.trim()}`);
	partes.push(`Canal: ${f.canal ? t.CANAIS[f.canal] : 'todos'}`);
	if (f.agrupar !== 'nenhum') partes.push(`Agrupado por ${t.AGRUPAMENTOS_CONTATOS[f.agrupar].toLowerCase()}`);
	return partes.join(' · ');
}

module.exports = { erro, br, mesDe, normalizarFiltros, condicoesContatos, agrupamento, nomeVendedor, rotuloGrupo, truncar, vendaLiquida, descricaoFiltros };
