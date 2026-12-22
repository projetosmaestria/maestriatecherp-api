const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { dataValida, inteiro, literalLike } = require('../../utils/listagem_sql');

/*
 * Eventos de custos e preços (SAX desktop: Configurações > Supervisor, _Shared/LogProd.pas): cada alteração de custo,
 * margem e preço por produto e tabela de preços, gravada em xlog.log_prod pelo desktop e pelo SAX Web
 * (services/precos/tabelas.js). Só leitura.
 *
 * A prévia do evento traz o registro anterior do mesmo produto e tabela (o rodapé do desktop, para comparar) e os
 * "Detalhes de Custo Médio" (principal.historico_custo_produto) da compra ou da produção que gerou o evento.
 */

const PUBLICO = bancoEmpresa.banco('publico');
const PRINCIPAL = bancoEmpresa.banco('principal');
const XLOG = bancoEmpresa.banco('xlog');

const ORIGENS = {
	CP: 'Alteração na composição (produtos)', CS: 'Alteração na composição (serviços)', PR: 'Encerramento de produção',
	CM: 'Composição da margem do produto', G: 'Cadastro de grade', P: 'Cadastro de produto', FE: 'Faturamento de entrada',
	RA: 'Reajuste de custos e preços', RC: 'Recálculo de custos e preços', RE: 'Receita de engenharia',
};
// Origens em que CHAVE_ORIGEM é o documento do custo médio: a nota de entrada ou a ordem de produção
const COLUNA_DO_CUSTO = { FE: 'FATURAMENTO_ID', PR: 'ORDEM_PRODUCAO_ID' };

const USUARIO = "COALESCE(NULLIF(TRIM(u.APELIDO), ''), NULLIF(TRIM(u.NOME), ''), CONCAT('Colaborador ', lp.USUARIO))";
const DE = () => `FROM ${XLOG}.log_prod lp
	LEFT JOIN ${PUBLICO}.cad_prod p ON p.CODIGO = lp.PRODUTO
	LEFT JOIN ${PUBLICO}.tab_precos t ON t.CODIGO = lp.TABELA
	LEFT JOIN ${PUBLICO}.cad_vend u ON u.CODIGO = lp.USUARIO`;
// Documento da origem: série e número da nota, grade ou ordem de produção
const DOCUMENTO = () => `CASE lp.ORIGEM
	WHEN 'FE' THEN (SELECT CONCAT_WS('-', NULLIF(TRIM(s.SERIE), ''), n.NUMERO_NF) FROM ${PRINCIPAL}.cad_nf n LEFT JOIN ${PRINCIPAL}.series s ON s.CODIGO = n.SERIE WHERE n.CODIGO = lp.CHAVE_ORIGEM LIMIT 1)
	WHEN 'G' THEN (SELECT CONCAT(g.CODIGO, ' - ', TRIM(g.DESCRICAO)) FROM ${PUBLICO}.grades g WHERE g.CODIGO = lp.CHAVE_ORIGEM LIMIT 1)
	WHEN 'PR' THEN CONCAT('OP ', lp.CHAVE_ORIGEM) ELSE '' END`;
const CAMPOS = () => `lp.CODIGO codigo, CONCAT(DATE_FORMAT(lp.DATA, '%Y-%m-%d'), ' ', TIME_FORMAT(lp.HORA, '%H:%i:%s')) data,
	lp.PRODUTO produto, TRIM(COALESCE(p.DESCRICAO, '')) produto_nome, lp.TABELA tabela, TRIM(COALESCE(t.DESCRICAO, '')) tabela_nome,
	lp.USUARIO usuario, ${USUARIO} usuario_nome, lp.ORIGEM origem, lp.CHAVE_ORIGEM chave, ${DOCUMENTO()} documento,
	lp.CUSTO_MEDIO + 0e0 custo_medio, lp.ULT_CUSTO + 0e0 ult_custo, lp.PRECO + 0e0 preco, lp.COMP_MARGEM + 0e0 comp_margem, lp.LBV + 0e0 lbv,
	(lp.COMP_MARGEM + lp.LBV) + 0e0 margem, lp.PROMOCAO + 0e0 promocao, IF(lp.VALID_PROM > '1900-01-01', DATE_FORMAT(lp.VALID_PROM, '%Y-%m-%d'), NULL) valid_prom, lp.INDICE + 0e0 indice`;

const ORDENACOES = {
	codigo: 'lp.CODIGO', data: 'lp.CODIGO', produto: 'produto_nome', tabela: 'lp.TABELA', usuario: 'usuario_nome', origem: 'lp.ORIGEM',
	custo_medio: 'lp.CUSTO_MEDIO', ult_custo: 'lp.ULT_CUSTO', preco: 'lp.PRECO', margem: '(lp.COMP_MARGEM + lp.LBV)', comp_margem: 'lp.COMP_MARGEM',
	lbv: 'lp.LBV', promocao: 'lp.PROMOCAO', valid_prom: 'lp.VALID_PROM', indice: 'lp.INDICE', produto_codigo: 'lp.PRODUTO',
};

const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const semTabela = (erro) => (erro && (erro.original || erro).errno) === 1146;
const numero = (v) => Number(v) || 0;

/** Cada palavra da busca precisa aparecer no produto (código exato ou descrição) ou na tabela de preços, como no desktop. */
function condicaoTexto(texto, valores) {
	return String(texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).map((palavra, i) => {
		valores[`t${i}`] = `%${literalLike(palavra.slice(0, 60))}%`;
		const codigo = inteiro(palavra);
		if (codigo) valores[`c${i}`] = codigo;
		return `(p.DESCRICAO LIKE :t${i} OR t.DESCRICAO LIKE :t${i}${codigo ? ` OR lp.PRODUTO = :c${i}` : ''})`;
	});
}

function condicoes(q) {
	const valores = {};
	const where = condicaoTexto(q.texto, valores);
	if (dataValida(q.data_inicio)) { where.push('lp.DATA >= :inicio'); valores.inicio = q.data_inicio; }
	if (dataValida(q.data_fim)) { where.push('lp.DATA <= :fim'); valores.fim = q.data_fim; }
	if (Object.prototype.hasOwnProperty.call(ORIGENS, q.origem)) { where.push('lp.ORIGEM = :origem'); valores.origem = q.origem; }
	const POR_CODIGO = { produto: 'lp.PRODUTO', tabela: 'lp.TABELA', usuario: 'lp.USUARIO' };
	for (const [filtro, coluna] of Object.entries(POR_CODIGO)) {
		if (inteiro(q[filtro])) { where.push(`${coluna} = :${filtro}`); valores[filtro] = inteiro(q[filtro]); }
	}
	return { sql: where.length ? where.join(' AND ') : '1 = 1', valores };
}

const comOrigem = (linha) => ({ ...linha, origem_nome: ORIGENS[linha.origem] || linha.origem });

async function listar(q, listagem) {
	const filtro = condicoes(q);
	const valores = { ...filtro.valores, ...listagem.valores };
	const where = `WHERE ${filtro.sql}${listagem.condicao}`;
	try {
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${DE()} ${where}`, valores);
		if (q.somente_total === '1') return { total: Number(total) };
		const linhas = await consultar(`SELECT ${CAMPOS()}${listagem.extras} ${DE()} ${where} ORDER BY ${listagem.ordem} LIMIT :limite OFFSET :inicio_pagina`,
			{ ...valores, limite: listagem.limit, inicio_pagina: listagem.offset });
		return { total: Number(total), data: linhas.map(comOrigem) };
	} catch (erro) {
		if (semTabela(erro)) return { total: 0, data: [] };
		throw erro;
	}
}

/** Evento anterior do mesmo produto e tabela de preços (null no primeiro). */
async function anterior(evento) {
	const [linha] = await consultar(`SELECT ${CAMPOS()} ${DE()} WHERE lp.PRODUTO = :produto AND lp.TABELA = :tabela AND lp.CODIGO < :codigo ORDER BY lp.CODIGO DESC LIMIT 1`,
		{ produto: evento.produto, tabela: evento.tabela, codigo: evento.codigo });
	return linha ? comOrigem(linha) : null;
}

/** Composição do custo de aquisição (THistoricoCustoProduto e a tela "Detalhes de Custo Médio" do desktop). */
function composicao(h) {
	const unitario = numero(h.unitario);
	const parcela = (rotulo, valor, sinal) => ({ rotulo, sinal, valor: numero(valor), percentual: unitario ? (numero(valor) / unitario) * 100 : 0 });
	const parcelas = [
		parcela('Desconto', h.desconto, -1), parcela('COFINS', h.cofins, -1), parcela('PIS/PASEP', h.pis, -1), parcela('ICMS', h.icms, -1),
		parcela('ICMS recolhido', h.icms_recolhido, 1), parcela('ICMS/ST', h.icms_st, 1), parcela('IPI', h.ipi, 1),
		parcela('Outras despesas', h.outras_despesas, 1), parcela('Frete e seguro', numero(h.frete) + numero(h.seguro), 1), parcela('DIFAL', h.difal, 1),
	];
	return { parcelas, custo_liquido: unitario - numero(h.desconto), custo_aquisicao: parcelas.reduce((soma, p) => soma + p.sinal * p.valor, unitario) };
}

/** Detalhes do custo médio da compra ou da produção do evento; null quando o evento não mudou o custo médio. */
async function detalhesDoCusto(evento) {
	const coluna = COLUNA_DO_CUSTO[evento.origem];
	if (!coluna || !evento.chave) return null;
	const [h] = await consultar(`SELECT DATE_FORMAT(h.DATA, '%Y-%m-%d') data, h.QUANTIDADE + 0e0 quantidade, h.VALOR_UNITARIO + 0e0 unitario, h.VALOR_DESCONTO + 0e0 desconto,
			h.VALOR_COFINS + 0e0 cofins, h.VALOR_PIS + 0e0 pis, h.VALOR_ICMS + 0e0 icms, h.VALOR_ICMS_RECOLHIDO + 0e0 icms_recolhido, h.VALOR_ICMS_ST + 0e0 icms_st,
			h.VALOR_IPI + 0e0 ipi, h.VALOR_OUTRAS_DESPESAS + 0e0 outras_despesas, h.VALOR_FRETE + 0e0 frete, h.VALOR_SEGURO + 0e0 seguro, h.VALOR_DIFAL + 0e0 difal,
			h.VALOR_CUSTO_MEDIO_ATUAL + 0e0 custo_medio_anterior, h.VALOR_CUSTO_MEDIO_NOVO + 0e0 custo_medio_novo, h.CONSIDERAR_IPI_CALCULO_ICMS_ST ipi_no_icms_st,
			n.FILIAL filial, TRIM(COALESCE(e.NOME_FANTASIA, '')) empresa, tr.CODIGO transacao, TRIM(COALESCE(tr.NOME, '')) transacao_nome
		FROM ${PRINCIPAL}.historico_custo_produto h
			LEFT JOIN ${PRINCIPAL}.cad_nf n ON n.CODIGO = h.FATURAMENTO_ID
			LEFT JOIN ${PRINCIPAL}.transacoes tr ON tr.CODIGO = n.TRANSACAO AND tr.FILIAL = n.FILIAL
			LEFT JOIN ${PRINCIPAL}.empresas e ON e.FILIAL = n.FILIAL
		WHERE h.PRODUTO_ID = :produto AND h.${coluna} = :chave ORDER BY h.ID DESC LIMIT 1`, { produto: evento.produto, chave: evento.chave });
	return h ? { ...h, ...composicao(h) } : null;
}

async function detalhar(codigo) {
	const [linha] = await consultar(`SELECT ${CAMPOS()} ${DE()} WHERE lp.CODIGO = :codigo`, { codigo });
	if (!linha) return null;
	const evento = comOrigem(linha);
	const [registroAnterior, custo] = await Promise.all([anterior(evento), detalhesDoCusto(evento)]);
	return { ...evento, anterior: registroAnterior, custo };
}

/** Opções dos filtros da tela e do filtro avançado. */
async function opcoes() {
	const [tabelas, usuarios, grupos, subgrupos, marcas, categorias] = await Promise.all([
		consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(DESCRICAO)) texto FROM ${PUBLICO}.tab_precos ORDER BY CODIGO`),
		consultar(`SELECT u.CODIGO valor, COALESCE(NULLIF(TRIM(u.APELIDO), ''), TRIM(u.NOME)) texto FROM ${PUBLICO}.cad_vend u
			JOIN (SELECT DISTINCT USUARIO FROM ${XLOG}.log_prod) l ON l.USUARIO = u.CODIGO ORDER BY texto`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUBLICO}.cad_pgru ORDER BY NOME`),
		consultar(`SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(s.DESCRICAO), ' (', TRIM(g.NOME), ')') texto
			FROM ${PUBLICO}.subgrupos s JOIN ${PUBLICO}.cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO`),
		consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUBLICO}.cad_pmar ORDER BY DESCRICAO`),
		consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUBLICO}.cad_categ ORDER BY DESCRICAO`),
	]);
	return { origens: Object.entries(ORIGENS).map(([valor, texto]) => ({ valor, texto })), tabelas, usuarios, grupos, subgrupos, marcas, categorias };
}

module.exports = { listar, detalhar, opcoes, composicao, ORDENACOES, ORIGENS, USUARIO };
