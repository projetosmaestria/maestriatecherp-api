const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * RELATÓRIO COMISSÃO SOBRE MONTAGEM (desktop _Shared/forms_relatorio/u_relatorioComissaoMontagem.pas +
 * RELATORIO/arquivos_de_relatorio/relatorioComissaoMontagem.fr3; menu Compras > Relatórios > Relatório Comissão s/Montagem).
 *
 * Uma linha por responsável × produto do lote (resp_lote × pro_lote), como a consulta ProLote do fr3, com o valor
 * unitário da comissão de prod_comis_montagem (empresa do setor de origem + setor + produto) e a regra do lote grande
 * (calcularComissao). Diferenças de propósito (docs/estoque/comissao_montagem.md):
 *   - a unidade (unid_prod PADR_SAI = 'S') vem numa subconsulta: o JOIN do fr3 tirava do relatório o produto sem
 *     unidade padrão de saída e duplicava a linha quando havia mais de uma;
 *   - o valor da comissão também numa subconsulta (a primeira, como o fr3 lia o primeiro registro); lote sem setor de
 *     origem fica com valor 0 (no desktop a consulta quebrava);
 *   - o subtotal da quantidade por lote soma os produtos do lote que estão no filtro (o fr3 somava o lote inteiro,
 *     mesmo filtrando um produto).
 *
 * Só leitura. A visibilidade (empresas liberadas) vem pronta do controller em `f.condicaoVisivel`.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const arred = (v, casas) => {
	const f = 10 ** casas;
	return Math.round((numero(v) + Number.EPSILON) * f) / f;
};

// Lote aberto tem DATA_FECHAMENTO '0000-00-00'
const semZeros = (data) => (data && !String(data).startsWith('0000') ? data : '');

// rdgPeriodo do desktop (padrão: Data de finalização)
const PERIODOS = { finalizacao: 'Data de finalização', abertura: 'Data de abertura' };
// cmbSituacaoLote
const SITUACOES = { todos: 'Todos', A: 'Aberto', F: 'Finalizado' };
// cmbAgrupar: "<Nenhum>" do desktop também agrupava por lote
const AGRUPAMENTOS = { lote: 'Lote', produto: 'Produto', responsavel: 'Responsável' };

/*
 * Regra fixa do fr3 (MasterData1OnBeforePrint): produto do grupo 1, subgrupo 2 com 250 ou mais produzidos divide a
 * quantidade entre os responsáveis do lote; com mais de um responsável o valor unitário é fixo em 1,82, com um só vale o
 * da tabela. A linha leva a marca "(*)".
 */
const REGRA_LOTE_GRANDE = Object.freeze({ grupo: 1, subgrupo: 2, minimo: 250, valorDividido: 1.82 });

/** Comissão de uma linha (responsável × produto do lote), como o fr3. `valor_tabela` null = sem cadastro. */
function calcularComissao({ produzido, num_div: divisor, grupo, subgrupo, valor_tabela: valorTabela }) {
	const qtde = numero(produzido);
	const responsaveis = Math.max(numero(divisor), 1);
	const tabela = valorTabela === null || valorTabela === undefined ? null : numero(valorTabela);
	const r = REGRA_LOTE_GRANDE;
	const loteGrande = numero(grupo) === r.grupo && numero(subgrupo) === r.subgrupo && qtde >= r.minimo;
	if (loteGrande) {
		const creditada = qtde / responsaveis;
		const unitario = responsaveis > 1 ? r.valorDividido : (tabela ?? 0);
		return { qtde_creditada: creditada, valor_unitario: unitario, comissao: creditada * unitario, lote_grande: true, sem_valor: tabela === null && responsaveis === 1 };
	}
	const unitario = tabela ?? 0;
	return { qtde_creditada: qtde, valor_unitario: unitario, comissao: qtde * unitario, lote_grande: false, sem_valor: tabela === null };
}

/** WHERE do relatório. `f` = filtros já validados pelo controller. */
function montarCondicoes(f) {
	const coluna = f.periodo === 'abertura' ? 'a.DATA_ABERTURA' : 'a.DATA_FECHAMENTO';
	const partes = [`${coluna} BETWEEN :data_inicial AND :data_final`];
	const params = { data_inicial: f.data_inicial, data_final: f.data_final };
	if (f.situacao === 'A' || f.situacao === 'F') { partes.push('a.SITUACAO = :situacao'); params.situacao = f.situacao; }
	if (f.produto) { partes.push('c.PRODUTO = :produto'); params.produto = f.produto; }
	if (f.setor) { partes.push('a.ORIGEM = :setor'); params.setor = f.setor; }
	if (f.responsavel) { partes.push('b.ID_RESPONSAVEL = :responsavel'); params.responsavel = f.responsavel; }
	if (f.lote) { partes.push('b.LOTE = :lote'); params.lote = f.lote; }
	return { where: partes.join(' AND ') + (f.condicaoVisivel || ''), params };
}

const from = () => `FROM ${PRINCIPAL()}.resp_lote b
	JOIN ${PRINCIPAL()}.pro_lote c ON c.LOTE = b.LOTE
	JOIN ${PUBLICO()}.cad_vend v ON v.CODIGO = b.ID_RESPONSAVEL
	JOIN ${PUBLICO()}.cad_prod p ON p.CODIGO = c.PRODUTO
	JOIN ${PRINCIPAL()}.cad_lote a ON a.CODIGO = b.LOTE
	LEFT JOIN ${PRINCIPAL()}.setores s ON s.CODIGO = a.ORIGEM`;

const ORDENS = {
	lote: 'b.LOTE, c.PRODUTO, c.ITEM, b.ID_RESPONSAVEL',
	produto: 'c.PRODUTO, b.LOTE, c.ITEM, b.ID_RESPONSAVEL',
	responsavel: 'b.ID_RESPONSAVEL, b.LOTE, c.ITEM',
};

async function contar(f) {
	const { where, params } = montarCondicoes(f);
	const [r] = await consultar(`SELECT COUNT(*) n ${from()} WHERE ${where}`, params);
	return numero(r && r.n);
}

/** Todas as linhas do filtro, já calculadas, na ordem do agrupamento. */
async function listar(f) {
	const { where, params } = montarCondicoes(f);
	const linhas = await consultar(`SELECT b.ID id, b.LOTE lote, b.ID_RESPONSAVEL responsavel, TRIM(v.NOME) responsavel_nome, TRIM(v.APELIDO) apelido,
			c.ITEM item, c.PRODUTO produto, c.QTDE qtde, c.PRODUZIDO produzido, TRIM(p.DESCRICAO) descricao, p.GRUPO grupo, p.SUBGRUPO subgrupo,
			(SELECT TRIM(u.SIGLA) FROM ${PUBLICO()}.unid_prod u WHERE u.PRODUTO = c.PRODUTO AND u.PADR_SAI = 'S' ORDER BY u.CODIGO LIMIT 1) unidade,
			DATE_FORMAT(a.DATA_ABERTURA, '%Y-%m-%d') data_abertura, DATE_FORMAT(a.DATA_FECHAMENTO, '%Y-%m-%d') data_fechamento, a.SITUACAO situacao,
			a.ORIGEM setor, s.FILIAL filial, TRIM(s.NOME) setor_nome,
			(SELECT COUNT(re.ID_RESPONSAVEL) FROM ${PRINCIPAL()}.resp_lote re WHERE re.LOTE = b.LOTE) num_div,
			(SELECT pc.VALOR_COMISSAO FROM ${PUBLICO()}.prod_comis_montagem pc WHERE pc.FILIAL = s.FILIAL AND pc.SETOR = a.ORIGEM AND pc.PRODUTO_ID = c.PRODUTO
				ORDER BY pc.ID LIMIT 1) valor_tabela
		${from()}
		WHERE ${where}
		ORDER BY ${ORDENS[f.agrupar] || ORDENS.lote}`, params);
	return linhas.map(montarLinha);
}

function montarLinha(l) {
	const calculo = calcularComissao(l);
	return {
		id: numero(l.id), lote: numero(l.lote), item: numero(l.item),
		data_abertura: l.data_abertura || '', data_fechamento: semZeros(l.data_fechamento), situacao: l.situacao === 'F' ? 'F' : 'A',
		setor: numero(l.setor), setor_nome: l.setor_nome || '', filial: numero(l.filial),
		produto: numero(l.produto), descricao: l.descricao || '', unidade: l.unidade || '', grupo: numero(l.grupo), subgrupo: numero(l.subgrupo),
		responsavel: numero(l.responsavel), responsavel_nome: l.responsavel_nome || l.apelido || `Colaborador ${numero(l.responsavel)}`, apelido: l.apelido || '',
		num_div: numero(l.num_div), qtde: numero(l.qtde), produzido: numero(l.produzido),
		valor_tabela: l.valor_tabela === null || l.valor_tabela === undefined ? null : numero(l.valor_tabela),
		qtde_creditada: arred(calculo.qtde_creditada, 7), valor_unitario: arred(calculo.valor_unitario, 7), comissao: arred(calculo.comissao, 4),
		lote_grande: calculo.lote_grande, sem_valor: calculo.sem_valor,
	};
}

/** Chave e título do grupo da linha (cabeçalho do GroupHeader1 do fr3). */
function grupoDaLinha(l, agrupar) {
	if (agrupar === 'produto') return { chave: `p${l.produto}`, titulo: `Produto: ${l.produto} - ${l.descricao}` };
	if (agrupar === 'responsavel') return { chave: `r${l.responsavel}`, titulo: `Responsável: ${l.responsavel} - ${l.responsavel_nome}` };
	const setor = l.setor ? `${l.setor}/${l.setor_nome}` : 'sem setor';
	return { chave: `l${l.lote}`, titulo: `Lote: ${l.lote} · Setor: ${setor}${l.filial ? ` · Empresa ${l.filial}` : ''}` };
}

/**
 * Subtotais por grupo e total geral (GroupFooter1 e rodapé do fr3): comissão somada; quantidade por lote = produzido
 * de cada produto do lote uma vez só; nos outros agrupamentos, a quantidade creditada de cada linha.
 */
function totalizar(linhas, agrupar) {
	const grupos = new Map();
	for (const l of linhas) {
		const { chave, titulo } = grupoDaLinha(l, agrupar);
		if (!grupos.has(chave)) grupos.set(chave, { chave, titulo, registros: 0, produzido: 0, comissao: 0, itens: new Set() });
		const g = grupos.get(chave);
		g.registros += 1;
		g.comissao += l.comissao;
		if (agrupar === 'lote' || !agrupar) {
			if (!g.itens.has(l.item)) { g.itens.add(l.item); g.produzido += l.produzido; }
		} else {
			g.produzido += l.qtde_creditada;
		}
	}
	const lista = [...grupos.values()].map(({ itens, ...g }) => ({ ...g, produzido: arred(g.produzido, 7), comissao: arred(g.comissao, 2) }));
	const totais = {
		registros: linhas.length,
		grupos: lista.length,
		lotes: new Set(linhas.map((l) => l.lote)).size,
		produzido: arred(lista.reduce((a, g) => a + g.produzido, 0), 7),
		comissao: arred(linhas.reduce((a, l) => a + l.comissao, 0), 2),
		sem_valor: linhas.filter((l) => l.sem_valor).length,
		lote_grande: linhas.filter((l) => l.lote_grande).length,
	};
	return { grupos: lista, totais };
}

/** Responsáveis de cada lote, por apelido, separados por "/" (NOMES do fr3). Uma consulta para todos os lotes. */
async function responsaveisDosLotes(lotes) {
	const unicos = [...new Set(lotes.map(numero).filter((x) => x > 0))];
	const mapa = new Map();
	for (let i = 0; i < unicos.length; i += 1000) {
		const parte = unicos.slice(i, i + 1000);
		const r = await consultar(`SELECT re.LOTE lote, GROUP_CONCAT(COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) ORDER BY v.APELIDO SEPARATOR '/') nomes
			FROM ${PRINCIPAL()}.resp_lote re JOIN ${PUBLICO()}.cad_vend v ON v.CODIGO = re.ID_RESPONSAVEL
			WHERE re.LOTE IN (:lotes) GROUP BY re.LOTE`, { lotes: parte });
		for (const x of r) mapa.set(numero(x.lote), x.nomes || '');
	}
	return mapa;
}

/** Abertura e fechamento do lote filtrado (rótulo do campo Lote no desktop). */
async function dadosDoLote(codigo) {
	const [l] = await consultar(`SELECT CODIGO codigo, DATE_FORMAT(DATA_ABERTURA, '%Y-%m-%d') data_abertura, DATE_FORMAT(DATA_FECHAMENTO, '%Y-%m-%d') data_fechamento,
		SITUACAO situacao FROM ${PRINCIPAL()}.cad_lote WHERE CODIGO = :codigo`, { codigo });
	return l ? { codigo: numero(l.codigo), data_abertura: l.data_abertura || '', data_fechamento: semZeros(l.data_fechamento), situacao: l.situacao === 'F' ? 'F' : 'A' } : null;
}

module.exports = {
	PERIODOS, SITUACOES, AGRUPAMENTOS, REGRA_LOTE_GRANDE,
	calcularComissao, montarCondicoes, contar, listar, montarLinha, grupoDaLinha, totalizar, responsaveisDosLotes, dadosDoLote,
};
