const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, inteiro, dataIso, r2 } = require('../../../utils/valores');
const t = require('./tabelas');

/*
 * Regras puras do Relatório Gerenciador de Faturamento (TRel_NotasFiscais do desktop): filtros, condições da consulta,
 * ordem, nomes, descrição dos filtros e totais (gerais e por grupo).
 *
 * Diferenças de propósito em relação ao desktop:
 *   - o período é obrigatório (até LIMITES.dias); o desktop aceitava a tela sem datas e lia todas as notas;
 *   - "Agrupar por" projeto, plano financeiro e CFOP funcionam (no desktop só cliente e vendedor separavam os grupos);
 *   - todas as planilhas seguem os mesmos filtros da tela (no desktop cada planilha ignorava alguns, como a faixa de
 *     números ou o plano financeiro);
 *   - o custo e o total de produtos não se multiplicam pelas parcelas e serviços da nota (o desktop juntava as tabelas
 *     e somava o custo uma vez para cada parcela e serviço).
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);
const escolha = (v, opcoes, padrao) => (Object.prototype.hasOwnProperty.call(opcoes, texto(v)) ? texto(v) : padrao);
const lista = (v) => (Array.isArray(v) ? v : texto(v).split(',')).map(texto).filter(Boolean);
const sim = (v) => ['S', 's', '1', 'true', true, 1].includes(v);
const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);

/** Filtros e opções de apresentação normalizados. Recusa (422) período ausente, invertido ou longo demais. */
function normalizarFiltros(q = {}) {
	const f = {
		empresa: inteiro(q.empresa),
		data: escolha(q.data, t.DATAS, 'emissao'),
		de: dataIso(q.de),
		ate: dataIso(q.ate),
		numero_de: inteiro(q.numero_de),
		numero_ate: inteiro(q.numero_ate),
		ent_sai: escolha(q.ent_sai, t.ENT_SAI, ''),
		tipo: escolha(q.tipo, t.TIPOS, ''),
		situacao: escolha(q.situacao, t.SITUACOES, ''),
		transacoes: [...new Set(lista(q.transacoes).filter((x) => /^\d{1,4}\/\d{1,6}$/.test(x)).map((x) => x.split('/').map(Number).join('/')))].slice(0, 500),
		series: [...new Set(lista(q.series).map(inteiro).filter(Boolean))].slice(0, 500),
		plano: inteiro(q.plano),
		centro_custo: inteiro(q.centro_custo),
		vendedor: inteiro(q.vendedor),
		cli_for: escolha(q.cli_for, { C: 1, F: 1 }, 'C'),
		clifor: inteiro(q.clifor),
		sem_compartilhadas: sim(q.sem_compartilhadas),
		projeto: inteiro(q.projeto),
		atividade: inteiro(q.atividade),
		divergencia: sim(q.divergencia),
		// Situação dos itens: só filtra quando a tela pede (no desktop, com "Exibir produtos" marcado)
		status_produtos: sim(q.filtrar_status) ? ['Z', ...new Set(lista(q.status_produtos).filter((s) => t.STATUS_PRODUTO[s]))] : null,
		grupo: inteiro(q.grupo),
		subgrupo: inteiro(q.subgrupo),
		marca: inteiro(q.marca),
		// Apresentação
		ordem: escolha(q.ordem, t.ORDENS, 'saida'),
		agrupar: escolha(q.agrupar, t.AGRUPAMENTOS, ''),
		nome_clifor: escolha(q.nome_clifor, t.NOMES_CLIFOR, ''),
		nome_vendedor: escolha(q.nome_vendedor, t.NOMES_VENDEDOR, 'nome'),
		contato: escolha(q.contato, t.CONTATOS, 'documento'),
		detalhes: [...new Set(lista(q.detalhes).filter((d) => t.DETALHES[d]))],
		codigo_produto: escolha(q.codigo_produto, t.CODIGOS_PRODUTO, 'codigo'),
		custos: sim(q.custos),
	};
	if (!f.de || !f.ate) throw erro(422, 'Informe o período (data inicial e final).');
	if (f.de > f.ate) throw erro(422, 'A data inicial é depois da data final.');
	if (diasEntre(f.de, f.ate) > t.LIMITES.dias) throw erro(422, `O período pode ter no máximo ${t.LIMITES.dias} dias.`);
	if (f.numero_de && f.numero_ate && f.numero_de > f.numero_ate) throw erro(422, 'O número inicial do faturamento é maior que o final.');
	if (f.atividade && !f.projeto) throw erro(422, 'Escolha o projeto da atividade.');
	if (f.subgrupo && !f.grupo) throw erro(422, 'Escolha o grupo do subgrupo.');
	return f;
}

// ---------------------------------------------------------------- expressões SQL (alias CN = cad_nf, T = transacoes)

const COLUNA_DATA = { emissao: 'CN.DATA_EMISSAO', saida: 'CN.DATA_SAIDA_ENTRADA' };

/** Nome do cliente/fornecedor conforme a opção (C = cad_clie, F = cad_forn). */
function nomeCliFor(modo) {
	const razao = "TRIM(IF(CN.CLI_FOR = 'C', C.NOME, F.RAZAO_SOCIAL))";
	const fantasia = "TRIM(IF(CN.CLI_FOR = 'C', C.APELIDO, F.NOME_FANTASIA))";
	if (modo === 'F') return `COALESCE(NULLIF(${fantasia}, ''), ${razao})`;
	if (modo === 'RF') return `CONCAT_WS(' / ', NULLIF(${razao}, ''), NULLIF(${fantasia}, ''))`;
	if (modo === 'FR') return `CONCAT_WS(' / ', NULLIF(${fantasia}, ''), NULLIF(${razao}, ''))`;
	return `COALESCE(NULLIF(${razao}, ''), ${fantasia})`;
}

/** Nome do vendedor (CV = cad_vend do VEND1). */
const nomeVendedor = (modo) => (modo === 'apelido' ? "COALESCE(NULLIF(TRIM(CV.APELIDO), ''), TRIM(CV.NOME))" : "COALESCE(NULLIF(TRIM(CV.NOME), ''), TRIM(CV.APELIDO))");

/** Devolução de venda (entrada do tipo Devolução) desconta no relatório; compras e demais entradas seguem positivas. */
const SINAL_DEVOLUCAO = "IF(T.ENT_SAI = 'E' AND T.TIPO = 'D', -1, 1)";

/** Soma das parcelas da nota: contas a pagar nas entradas, a receber nas saídas (como o desktop). */
const somaParcelas = (fin) => `IF(T.ENT_SAI = 'E',
	(SELECT SUM(pp.VALOR) FROM ${fin}.ct_pagar pp WHERE pp.CHAVE_MVTO = CN.CODIGO),
	(SELECT SUM(pr.VALOR) FROM ${fin}.ct_receb pr WHERE pr.CHAVE_MVTO = CN.CODIGO))`;

/** Projeto da nota: o da primeira parcela com projeto (a receber para cliente, a pagar para fornecedor). */
const projetoDaNota = (fin) => `IF(CN.CLI_FOR = 'C',
	(SELECT pr.ID_PROJETO FROM ${fin}.ct_receb pr WHERE pr.CHAVE_MVTO = CN.CODIGO AND pr.ID_PROJETO > 0 ORDER BY pr.PARCELA LIMIT 1),
	(SELECT pp.ID_PROJETO FROM ${fin}.ct_pagar pp WHERE pp.CHAVE_MVTO = CN.CODIGO AND pp.ID_PROJETO > 0 ORDER BY pp.PARCELA LIMIT 1))`;

/** Condição dos itens pela situação escolhida (alias MP). */
const statusItens = (f) => (f.status_produtos ? ' AND MP.STATUS IN (:status_produtos)' : '');

/**
 * WHERE da consulta das notas. bancos = { pri, pub, fin }. Os filtros de grupo, subgrupo e marca exigem um item da nota
 * com o produto deles (as planilhas de produtos também filtram os itens).
 */
function condicoes(f, bancos) {
	const { pri, pub, fin } = bancos;
	const col = COLUNA_DATA[f.data];
	const sql = ['CN.CODIGO <> 0', `${col} >= :de`, `${col} <= :ate`];
	const params = { de: f.de, ate: f.ate };
	const se = (cond, frag, p = {}) => { if (cond) { sql.push(frag); Object.assign(params, p); } };
	se(f.empresa, 'CN.FILIAL = :empresa', { empresa: f.empresa });
	se(f.numero_de, 'CN.NUMERO_NF >= :numero_de', { numero_de: f.numero_de });
	se(f.numero_ate, 'CN.NUMERO_NF <= :numero_ate', { numero_ate: f.numero_ate });
	se(f.ent_sai, 'T.ENT_SAI = :ent_sai', { ent_sai: f.ent_sai });
	se(f.tipo, 'T.TIPO = :tipo', { tipo: f.tipo });
	if (f.situacao === 'C') sql.push("CN.CANCELADA = 'S'");
	else if (f.situacao === 'normal') sql.push("IFNULL(CN.CANCELADA, 'N') <> 'S' AND IFNULL(CN.SITUACAO_NFE, '') NOT IN ('D', 'R')");
	else se(f.situacao, 'CN.SITUACAO_NFE = :situacao', { situacao: f.situacao });
	se(f.transacoes.length, "CONCAT(CN.FILIAL, '/', CN.TRANSACAO) IN (:transacoes)", { transacoes: f.transacoes });
	se(f.series.length, 'CN.SERIE IN (:series)', { series: f.series });
	se(f.plano, 'CN.CENTRO_CUSTO = :plano', { plano: f.plano });
	se(f.centro_custo, 'CN.DEPART = :centro_custo', { centro_custo: f.centro_custo });
	se(f.vendedor, `EXISTS (SELECT 1 FROM ${pri}.vend_nf vv WHERE vv.COD_NF = CN.CODIGO AND vv.VENDEDOR = :vendedor)`, { vendedor: f.vendedor });
	se(f.clifor, 'CN.CODIGO_CLI_FOR = :clifor AND CN.CLI_FOR = :cli_for', { clifor: f.clifor, cli_for: f.cli_for });
	se(f.sem_compartilhadas, `NOT EXISTS (SELECT 1 FROM ${pri}.vend_nf vc WHERE vc.COD_NF = CN.CODIGO AND vc.SEQ = 2)`);
	if (f.projeto) {
		const atividade = f.atividade ? ' AND x.ID_ATIVIDADE = :atividade' : '';
		sql.push(`IF(CN.CLI_FOR = 'C',
			EXISTS (SELECT 1 FROM ${fin}.ct_receb x WHERE x.CHAVE_MVTO = CN.CODIGO AND x.ID_PROJETO = :projeto${atividade}),
			EXISTS (SELECT 1 FROM ${fin}.ct_pagar x WHERE x.CHAVE_MVTO = CN.CODIGO AND x.ID_PROJETO = :projeto${atividade}))`);
		Object.assign(params, { projeto: f.projeto, atividade: f.atividade });
	}
	if (f.status_produtos) {
		sql.push(`EXISTS (SELECT 1 FROM ${pri}.mvto_produtos MP WHERE MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F'${statusItens(f)})`);
		params.status_produtos = f.status_produtos;
	}
	const produto = condicoesProduto(f);
	if (produto.sql) {
		sql.push(`EXISTS (SELECT 1 FROM ${pri}.mvto_produtos MP JOIN ${pub}.cad_prod CP ON CP.CODIGO = MP.PRODUTO WHERE MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F'${produto.sql})`);
		Object.assign(params, produto.params);
	}
	if (f.divergencia) {
		const parcelas = somaParcelas(fin);
		sql.push(`((${parcelas}) IS NULL AND T.GERA_FINANCEIRO = 'S' OR ROUND(CN.TOTAL_NF, 2) <> ROUND((${parcelas}), 2))`);
	}
	return { sql: sql.join(' AND '), params };
}

/** Condição dos produtos (alias CP = cad_prod): grupo, subgrupo e marca. */
function condicoesProduto(f) {
	const sql = [];
	const params = {};
	if (f.grupo) { sql.push('CP.GRUPO = :grupo'); params.grupo = f.grupo; }
	if (f.subgrupo) { sql.push('CP.SUBGRUPO = :subgrupo'); params.subgrupo = f.subgrupo; }
	if (f.marca) { sql.push('CP.MARCA = :marca'); params.marca = f.marca; }
	return { sql: sql.map((s) => ` AND ${s}`).join(''), params };
}

/*
 * A consulta das notas é uma tabela derivada "x" (uma linha por nota, com as colunas já nomeadas) e o projeto "PP".
 * O agrupamento e a ordem usam esses nomes.
 */

/** Chave e nome do grupo escolhido em "Agrupar por" (null = sem grupo). */
function expressaoGrupo(agrupar) {
	switch (agrupar) {
	case 'cliente': return { chave: 'CONCAT(x.cli_for, x.clifor)', nome: 'x.clifor_nome' };
	case 'vendedor': return { chave: 'x.vendedor', nome: 'x.vendedor_nome' };
	case 'projeto': return { chave: 'x.projeto', nome: 'PP.DESCRICAO' };
	case 'plano': return { chave: 'x.plano', nome: 'x.plano_nome' };
	case 'cfop': return { chave: 'x.cfop', nome: 'x.cfop' };
	default: return null;
	}
}

/** ORDER BY: o grupo (pelo nome) primeiro e depois a ordem escolhida, como o desktop. */
function ordemSql(f) {
	const data = f.data === 'saida' ? 'x.saida' : 'x.emissao';
	const porOrdem = {
		cliente: `x.clifor_nome, ${data}, x.serie_nome, x.numero`,
		saida: 'x.saida, x.serie_nome, x.numero',
		numero: `x.serie_nome, x.numero, ${data}`,
		emissao: 'x.emissao, x.saida, x.serie_nome, x.numero',
		codigo: `x.clifor, ${data}, x.serie_nome, x.numero`,
		cfop: `x.cfop, ${data}, x.serie_nome, x.numero`,
	};
	const grupo = expressaoGrupo(f.agrupar);
	return `${grupo ? `${grupo.nome}, ${grupo.chave}, ` : ''}${porOrdem[f.ordem]}, x.id`;
}

/** "Outros" do desktop: o total da nota menos produtos, serviços e frete, somando de volta os descontos. */
const outros = (l) => r2(l.total - (l.total_produtos_nota + l.servicos + l.frete - l.desc_prod - l.desc_serv));

// ---------------------------------------------------------------- totais

const CAMPOS_SOMA = ['produtos', 'desc_prod', 'servicos', 'desc_serv', 'frete', 'outros', 'total', 'icms', 'custo_prod', 'custo_serv', 'parcelas'];
const zerado = () => ({ quantidade: 0, entradas: 0, saidas: 0, ...Object.fromEntries(CAMPOS_SOMA.map((c) => [c, 0])) });
function somar(alvo, l) {
	alvo.quantidade += 1;
	for (const c of CAMPOS_SOMA) alvo[c] = r2(alvo[c] + (Number(l[c]) || 0));
	if (l.ent_sai === 'E') alvo.entradas = r2(alvo.entradas + l.total);
	else alvo.saidas = r2(alvo.saidas + l.total);
}

/** Totais por grupo (na ordem das linhas, que já vêm agrupadas) e o geral. */
function totalizar(linhas, agrupar) {
	const geral = zerado();
	const grupos = new Map();
	for (const l of linhas) {
		somar(geral, l);
		if (!agrupar) continue;
		const chave = String(l.grupo_chave ?? '');
		if (!grupos.has(chave)) grupos.set(chave, { chave, nome: l.grupo_nome || '', ...zerado() });
		somar(grupos.get(chave), l);
	}
	return { grupos: [...grupos.values()], geral };
}

// ---------------------------------------------------------------- descrição

/** Texto dos filtros para o cabeçalho do relatório e das planilhas. nomes = textos já resolvidos (empresa, cliente...). */
function descricaoFiltros(f, nomes = {}) {
	const br = (d) => d.split('-').reverse().join('/');
	const partes = [`${t.DATAS[f.data]}: ${br(f.de)} a ${br(f.ate)}`, `Empresa: ${f.empresa ? nomes.empresa || f.empresa : 'todas'}`];
	if (f.numero_de || f.numero_ate) partes.push(`Número: ${f.numero_de || 'início'} a ${f.numero_ate || 'fim'}`);
	if (f.ent_sai) partes.push(t.ENT_SAI[f.ent_sai]);
	if (f.tipo) partes.push(`Tipo: ${t.TIPOS[f.tipo]}`);
	if (f.situacao) partes.push(`Situação: ${t.SITUACOES[f.situacao]}`);
	if (f.transacoes.length) partes.push(`${f.transacoes.length} transação(ões)`);
	if (f.series.length) partes.push(`${f.series.length} série(s)`);
	if (f.plano) partes.push(`Plano financeiro: ${nomes.plano || f.plano}`);
	if (f.centro_custo) partes.push(`Centro de custo: ${nomes.centro_custo || f.centro_custo}`);
	if (f.vendedor) partes.push(`Vendedor: ${nomes.vendedor || f.vendedor}`);
	if (f.clifor) partes.push(`${f.cli_for === 'C' ? 'Cliente' : 'Fornecedor'}: ${nomes.clifor || f.clifor}`);
	if (f.sem_compartilhadas) partes.push('Sem vendas compartilhadas');
	if (f.projeto) partes.push(`Projeto: ${nomes.projeto || f.projeto}${f.atividade ? ` · atividade ${nomes.atividade || f.atividade}` : ''}`);
	if (f.status_produtos) partes.push(`Itens: ${f.status_produtos.filter((s) => s !== 'Z').map((s) => t.STATUS_PRODUTO[s]).join(', ') || 'só sem situação'}`);
	if (f.grupo) partes.push(`Grupo: ${nomes.grupo || f.grupo}${f.subgrupo ? ` · subgrupo ${nomes.subgrupo || f.subgrupo}` : ''}`);
	if (f.marca) partes.push(`Marca: ${nomes.marca || f.marca}`);
	if (f.divergencia) partes.push('Só com parcelas em divergência');
	if (f.agrupar) partes.push(`Agrupado por ${t.AGRUPAMENTOS[f.agrupar].toLowerCase()}`);
	return partes.join(' · ');
}

module.exports = {
	normalizarFiltros, condicoes, condicoesProduto, nomeCliFor, nomeVendedor, somaParcelas, projetoDaNota, statusItens, expressaoGrupo, ordemSql,
	outros, totalizar, descricaoFiltros, erro, COLUNA_DATA, SINAL_DEVOLUCAO,
};
