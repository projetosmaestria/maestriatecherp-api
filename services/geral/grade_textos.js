const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const regrasGrade = require('./grade_regras');

/*
 * Refaz os textos das variações (descrição, descrição do e-commerce e Identificação 1/2) pelo modelo da grade, com a
 * mesma regra da tela de grades (grade_regras.textosVariacao, usada por controllers/geral/grade_cadastro.js ao gravar a
 * grade). Usado quando o texto de um valor ou o nome de uma característica muda fora da tela de grades (Cadastros >
 * Produtos > Características de grade: renomear valor, substituir valor fora da lista, renomear característica).
 *
 * Como a tela de grades: os eixos seguem a ordem da característica (ORDEM, depois o nome), o valor reduzido vem da
 * lista da característica, e só os campos que o modelo preenche são trocados (Identificação 1/2 apenas nos tipos 1 e 2).
 * Só grava o produto quando algum texto muda (DATA_RECAD = hoje).
 */

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const texto = (v) => (v === null || v === undefined ? '' : String(v));

/** Ordem dos eixos da grade, como lerGrade (grade_cadastro.js): ORDEM (sem ordem por último) e o nome. */
function ordenarEixos(eixos) {
	return [...eixos].sort((a, b) => (a.ordem ?? 9999) - (b.ordem ?? 9999) || String(a.descricao).localeCompare(String(b.descricao)));
}

/**
 * Refaz os textos dos produtos informados (todos devem ser variações de grade). Devolve { alterados, avisos }:
 * alterados = produtos gravados; avisos = descrições montadas que passaram do tamanho do campo.
 */
async function refazer(produtos, transaction) {
	const lista = [...new Set((produtos || []).map(Number).filter(Boolean))];
	const resultado = { alterados: [], avisos: [] };
	if (!lista.length) return resultado;
	for (let i = 0; i < lista.length; i += 500) {
		const lote = lista.slice(i, i + 500);
		const atuais = await consultar(`SELECT p.CODIGO produto, p.GRADE grade, p.DESCRICAO descricao, p.DESCRICAO_ECOMMERCE descricao_ecommerce,
			p.NUM_ORIGINAL num_original, p.OUTRO_COD outro_cod FROM cad_prod p WHERE p.CODIGO IN (:lote) AND p.GRADE > 0`, { lote }, transaction);
		if (!atuais.length) continue;
		const codigosGrades = [...new Set(atuais.map((p) => Number(p.grade)))];
		const grades = await consultar(`SELECT g.CODIGO codigo, g.DESCRICAO descricao, g.DESCR_REDUZ descr_reduz, g.DESCRICAO_ECOMMERCE descricao_ecommerce,
				g.TIPO_IDENTIFICACAO tipo, g.CONFIGURACAO_NOME_PRODUTO modelo,
				g.GRUPO grupo, TRIM(gr.NOME) grupo_nome, TRIM(COALESCE(gr.NOME_REDUZIDO, '')) grupo_nome_reduzido,
				g.SUBGRUPO subgrupo, TRIM(s.DESCRICAO) subgrupo_descricao, TRIM(COALESCE(s.DESCRICAO_REDUZIDA, '')) subgrupo_descricao_reduzida
			FROM grades g
			LEFT JOIN cad_pgru gr ON gr.CODIGO = g.GRUPO
			LEFT JOIN subgrupos s ON s.COD_GRUPO = g.GRUPO AND s.CODIGO = g.SUBGRUPO AND g.SUBGRUPO <> 0
			WHERE g.CODIGO IN (:grades)`, { grades: codigosGrades }, transaction);
		const itens = await consultar(`SELECT ig.PRODUTO produto, ig.CARAC carac, TRIM(ig.VALOR) valor, TRIM(c.DESCRICAO) descricao,
				TRIM(COALESCE(c.DESCRICAO_REDUZIDA, '')) descricao_reduzida, c.ORDEM ordem,
				(SELECT TRIM(COALESCE(i.VALOR_REDUZIDO, '')) FROM itens_carac i WHERE i.CARAC = ig.CARAC AND i.VALOR = ig.VALOR ORDER BY i.ITEM LIMIT 1) valor_reduzido
			FROM itens_grade ig LEFT JOIN carac_grade c ON c.CODIGO = ig.CARAC WHERE ig.PRODUTO IN (:lote)`, { lote }, transaction);
		const porGrade = new Map(grades.map((g) => [Number(g.codigo), g]));
		for (const p of atuais) {
			const g = porGrade.get(Number(p.grade));
			if (!g) continue;
			const detalhes = ordenarEixos(itens.filter((x) => Number(x.produto) === Number(p.produto)).map((x) => ({ ...x, descricao: x.descricao || `Característica ${x.carac}` })))
				.map((x) => ({ descricao: x.descricao, descricao_reduzida: x.descricao_reduzida, valor: x.valor, valor_reduzido: x.valor_reduzido || '' }));
			const t = regrasGrade.textosVariacao({
				tipo: g.tipo, modelo: g.modelo,
				grade: { codigo: g.codigo, descricao: g.descricao, descr_reduz: g.descr_reduz, descricao_ecommerce: g.descricao_ecommerce },
				grupo: { codigo: g.grupo, nome: g.grupo_nome, nome_reduzido: g.grupo_nome_reduzido },
				subgrupo: { codigo: g.subgrupo, descricao: g.subgrupo_descricao, descricao_reduzida: g.subgrupo_descricao_reduzida },
				caracteristicas: detalhes,
			});
			const sets = [];
			const repl = { produto: p.produto };
			const trocar = (coluna, campo, novo) => {
				if (novo === null || texto(novo) === texto(p[campo])) return;
				sets.push(`${coluna} = :${campo}`);
				repl[campo] = novo;
			};
			trocar('DESCRICAO', 'descricao', t.descricao);
			trocar('DESCRICAO_ECOMMERCE', 'descricao_ecommerce', t.descricao_ecommerce);
			trocar('NUM_ORIGINAL', 'num_original', t.num_original);
			trocar('OUTRO_COD', 'outro_cod', t.outro_cod);
			if (!sets.length) continue;
			if (t.longa) resultado.avisos.push(`A descrição montada do produto ${p.produto} passou do tamanho do campo e foi cortada.`);
			await publico.query(`UPDATE cad_prod SET ${sets.join(', ')}, DATA_RECAD = CURDATE() WHERE CODIGO = :produto`, { replacements: repl, transaction });
			resultado.alterados.push(Number(p.produto));
		}
	}
	return resultado;
}

module.exports = { refazer, ordenarEixos };
