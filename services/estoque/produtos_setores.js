const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const unidades = require('./unidades');

/*
 * RELATÓRIO PRODUTOS NOS SETORES (desktop VENDAS/RelProdutoSetor.pas + relatorioProdutosSetor*.fr3, permissão 051.02).
 *
 * Mesma consulta do fr3: principal.prod_setor com o setor, o cadastro do produto e a unidade ligada ao saldo
 * (sem unidade: "UND"), em ordem de setor e descrição. Diferenças de propósito (docs/estoque/produtos_setores.md):
 *   - paginação no banco e subtotais por setor numa consulta agregada (o desktop lia tudo para o FastReport);
 *   - lotes/séries da página numa consulta só (o desktop fazia uma por linha);
 *   - valores de custo e preço pela unidade base (saldo × fator × custo da unidade base), como a Planilha do estoque.
 *
 * Só leitura. `setores` sempre vem já restrito aos liberados ao usuário (controller).
 */

const PRINCIPAL = bancoEmpresa.banco('principal');
const PUBLICO = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 4) => unidades.arredondar(v, casas);

// cmbSituEstoque do desktop (TODAS, NEGATIVO, POSITIVO, ZERADO)
const SITUACOES_ESTOQUE = { todas: 'Todas', negativo: 'Negativo', positivo: 'Positivo', zerado: 'Zerado' };
// cmbAtivos do desktop ((Todos), Ativos, Inativos); o padrão do desktop é Ativos
const SITUACOES_CADASTRO = { ativos: 'Ativos', inativos: 'Inativos', todos: 'Todos' };

const COMPARACAO_ESTOQUE = { negativo: '< 0', positivo: '> 0', zerado: '= 0' };

/** Condição da situação do estoque sobre uma coluna (arredonda para não tratar resíduo de ponto flutuante como saldo). */
function condicaoEstoque(coluna, situacao) {
	const op = COMPARACAO_ESTOQUE[situacao];
	return op ? `ROUND(${coluna}, 7) ${op}` : '';
}

/** WHERE comum à lista e aos subtotais. `f` = filtros já validados; `setores` = códigos liberados (nunca vazio). */
function montarCondicoes(f, setores) {
	const partes = ['PS.CODIGO > 0', 'PS.SETOR IN (:setores)'];
	const params = { setores };
	const lista = (chave, coluna) => {
		if (!f[chave] || !f[chave].length) return;
		partes.push(`${coluna} IN (:${chave})`);
		params[chave] = f[chave];
	};
	if (f.produto) { partes.push('PS.PRODUTO = :produto'); params.produto = f.produto; }
	lista('marca', 'CP.MARCA');
	lista('grupo', 'CP.GRUPO');
	lista('fornecedor', 'CP.ULT_FORNECEDOR');
	if (f.subgrupo && f.subgrupo.length) {
		const ors = f.subgrupo.map((gs, i) => {
			const [g, s] = gs.split(':').map(Number);
			params[`sg_g${i}`] = g;
			params[`sg_s${i}`] = s;
			return `(CP.GRUPO = :sg_g${i} AND CP.SUBGRUPO = :sg_s${i})`;
		});
		partes.push(`(${ors.join(' OR ')})`);
	}
	const estoque = condicaoEstoque('PS.ESTOQUE', f.estoque);
	if (estoque) partes.push(estoque);
	if (f.cadastro === 'ativos') partes.push("CP.ATIVO = 'S'");
	if (f.cadastro === 'inativos') partes.push("COALESCE(CP.ATIVO, '') <> 'S'");
	if (f.texto) {
		partes.push(`(CP.DESCRICAO LIKE :texto OR CP.NUM_ORIGINAL LIKE :texto OR CP.OUTRO_COD LIKE :texto
			OR CP.NUM_FABRICANTE LIKE :texto OR PS.LOCAL_PRODUTO LIKE :texto${/^\d{1,10}$/.test(f.texto) ? ' OR PS.PRODUTO = :textoCodigo' : ''})`);
		params.texto = `%${f.texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		if (/^\d{1,10}$/.test(f.texto)) params.textoCodigo = Number(f.texto);
	}
	return { where: partes.join(' AND '), params };
}

const from = () => `FROM ${PRINCIPAL}.prod_setor PS
	LEFT JOIN ${PRINCIPAL}.setores S ON S.CODIGO = PS.SETOR
	LEFT JOIN ${PUBLICO}.cad_prod CP ON CP.CODIGO = PS.PRODUTO
	LEFT JOIN ${PUBLICO}.unid_prod U ON U.CODIGO = PS.ID_UNID_PROD`;

const joinPreco = () => `LEFT JOIN ${PUBLICO}.prod_tabprecos PT ON PT.TABELA = :tabela AND PT.PRODUTO = PS.PRODUTO AND PT.LIG_PROD_REFERENCIA = 0`;
const SALDO_BASE = unidades.sql.saldoBase('PS', 'U');

/** Linhas da página (limit <= 0: todas, para exportar). */
async function listar(f, setores, { offset = 0, limit = 50, custos = false } = {}) {
	const { where, params } = montarCondicoes(f, setores);
	const valores = custos
		? `, CP.CUSTO_MEDIO custo_medio, CP.ULT_CUSTO ult_custo, PT.PRECO preco, ${SALDO_BASE} saldo_base`
		: '';
	const pagina = limit > 0 ? 'LIMIT :limit OFFSET :offset' : '';
	const linhas = await consultar(`SELECT PS.CODIGO id, PS.SETOR setor, TRIM(S.NOME) setor_nome, S.FILIAL filial, PS.PRODUTO produto,
			TRIM(CP.DESCRICAO) descricao, TRIM(CP.NUM_ORIGINAL) identificacao_1, TRIM(CP.OUTRO_COD) identificacao_2,
			TRIM(CP.NUM_FABRICANTE) num_fabricante, TRIM(PS.LOCAL_PRODUTO) local, PS.LIG_COD_REFERENCIA referencia,
			COALESCE(NULLIF(TRIM(U.SIGLA), ''), 'UND') unidade, IF(PS.FATOR_QTDE > 0, PS.FATOR_QTDE, IF(IFNULL(U.FATOR_QTDE, 0) > 0, U.FATOR_QTDE, 1)) fator,
			PS.ESTOQUE estoque, CP.CONTR_LOTE_SERIE contr_lote_serie, IF(CP.ATIVO = 'S', 'S', 'N') ativo${valores}
		${from()} ${custos ? joinPreco() : ''}
		WHERE ${where}
		ORDER BY PS.SETOR, CP.DESCRICAO, PS.CODIGO ${pagina}`, { ...params, tabela: f.tabela, limit, offset });
	return linhas.map((l) => montarLinha(l, custos));
}

/** Linha da resposta; com custos, valores unitários na unidade do saldo e totais pela unidade base. */
function montarLinha(l, custos) {
	const linha = {
		id: numero(l.id), setor: numero(l.setor), setor_nome: l.setor_nome || `Setor ${l.setor}`, filial: numero(l.filial),
		produto: numero(l.produto), descricao: l.descricao || '', identificacao_1: l.identificacao_1 || '', identificacao_2: l.identificacao_2 || '',
		num_fabricante: l.num_fabricante || '', local: l.local || '', referencia: numero(l.referencia), unidade: l.unidade,
		estoque: numero(l.estoque), lote_serie: l.contr_lote_serie === 'S', ativo: l.ativo === 'S',
	};
	if (!custos) return linha;
	const fator = numero(l.fator) || 1;
	const base = numero(l.saldo_base);
	return {
		...linha,
		custo_medio: arred(numero(l.custo_medio) * fator), custo_medio_total: arred(numero(l.custo_medio) * base, 2),
		ult_custo: arred(numero(l.ult_custo) * fator), ult_custo_total: arred(numero(l.ult_custo) * base, 2),
		preco: arred(numero(l.preco) * fator), preco_total: arred(numero(l.preco) * base, 2),
	};
}

/** Subtotais por setor (quantidade de registros, saldo e, com custos, valores) de todo o filtro. */
async function subtotais(f, setores, { custos = false } = {}) {
	const { where, params } = montarCondicoes(f, setores);
	const valores = custos
		? `, SUM(CP.CUSTO_MEDIO * ${SALDO_BASE}) custo_medio_total, SUM(CP.ULT_CUSTO * ${SALDO_BASE}) ult_custo_total, SUM(IFNULL(PT.PRECO, 0) * ${SALDO_BASE}) preco_total`
		: '';
	const linhas = await consultar(`SELECT PS.SETOR setor, TRIM(MAX(S.NOME)) setor_nome, MAX(S.FILIAL) filial, COUNT(*) registros, SUM(PS.ESTOQUE) estoque${valores}
		${from()} ${custos ? joinPreco() : ''}
		WHERE ${where}
		GROUP BY PS.SETOR ORDER BY PS.SETOR`, { ...params, tabela: f.tabela });
	const porSetor = linhas.map((l) => {
		const s = { setor: numero(l.setor), setor_nome: l.setor_nome || `Setor ${l.setor}`, filial: numero(l.filial), registros: numero(l.registros), estoque: arred(l.estoque, 7) };
		if (custos) Object.assign(s, { custo_medio_total: arred(l.custo_medio_total, 2), ult_custo_total: arred(l.ult_custo_total, 2), preco_total: arred(l.preco_total, 2) });
		return s;
	});
	return { porSetor, geral: somar(porSetor, custos) };
}

/** Total geral a partir dos subtotais. */
function somar(porSetor, custos = false) {
	const chaves = ['registros', 'estoque', ...(custos ? ['custo_medio_total', 'ult_custo_total', 'preco_total'] : [])];
	const total = Object.fromEntries(chaves.map((c) => [c, 0]));
	for (const s of porSetor) for (const c of chaves) total[c] += numero(s[c]);
	for (const c of chaves) total[c] = c === 'registros' ? total[c] : arred(total[c], c === 'estoque' ? 7 : 2);
	return total;
}

/**
 * Lotes/séries das linhas (cbxExibirLoteSerie): só os com lote ou série preenchidos, com o saldo no setor da linha
 * e a mesma situação de estoque do filtro. Uma consulta para todas as linhas; devolve as linhas com `lotes`.
 */
async function anexarLotes(linhas, situacaoEstoque) {
	const pares = linhas.filter((l) => l.lote_serie);
	if (!pares.length) return linhas.map((l) => ({ ...l, lotes: [] }));
	const produtos = [...new Set(pares.map((l) => l.produto))];
	const setores = [...new Set(pares.map((l) => l.setor))];
	const estoque = condicaoEstoque('B.ESTOQUE', situacaoEstoque);
	const lotes = await consultar(`SELECT B.PRODUTO produto, B.SETOR setor, TRIM(A.LOTE) lote, TRIM(A.SERIE) serie, B.ESTOQUE estoque,
			COALESCE(NULLIF(TRIM(U.SIGLA), ''), 'UND') unidade
		FROM ${PUBLICO}.lotes_series A
		JOIN ${PRINCIPAL}.lote_serie_setor B ON B.PRODUTO = A.PRODUTO AND B.LOTE_SERIE = A.CODIGO
		LEFT JOIN ${PUBLICO}.unid_prod U ON U.CODIGO = B.ID_UNID_PROD
		WHERE (A.LOTE <> '' OR A.SERIE <> '') AND B.PRODUTO IN (:produtos) AND B.SETOR IN (:setores)${estoque ? ` AND ${estoque}` : ''}
		ORDER BY B.PRODUTO, B.SETOR, A.SERIE, A.LOTE`, { produtos, setores });
	const mapa = new Map();
	for (const l of lotes) {
		const chave = `${numero(l.produto)}:${numero(l.setor)}`;
		if (!mapa.has(chave)) mapa.set(chave, []);
		// Como o fr3: a série quando preenchida, senão o lote
		mapa.get(chave).push({ lote_serie: l.serie || l.lote || '', lote: l.lote || '', serie: l.serie || '', unidade: l.unidade, estoque: numero(l.estoque) });
	}
	return linhas.map((l) => ({ ...l, lotes: l.lote_serie ? (mapa.get(`${l.produto}:${l.setor}`) || []) : [] }));
}

module.exports = { SITUACOES_ESTOQUE, SITUACOES_CADASTRO, montarCondicoes, condicaoEstoque, listar, montarLinha, subtotais, somar, anexarLotes };
