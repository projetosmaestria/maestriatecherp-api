const c = require('../comum');
const regras = require('./regras');

/*
 * Cálculo das comissões de direitos autorais (u_cadastroComissaoDireitosAutorais.pas): junta os itens apurados que ainda
 * não viraram comissão, por projeto + atividade + produto + autor, desconta as despesas do projeto e as retenções.
 *
 * As despesas são os títulos a pagar do projeto e da atividade que ainda não foram descontados daquele autor
 * (direitosautorais_despesas) e que não são, eles mesmos, pagamento de comissão.
 */

const DIAS_APURACAO_ANTIGA = 10;
const FIN = () => c.b.FIN();

/** Filtros conferidos; `recebidos` = só parcelas já recebidas. */
function validarFiltros(f) {
	const filtros = {
		empresa: Number(f.empresa) || 0, autor: Number(f.autor) || 0, projeto: Number(f.projeto) || 0, atividade: Number(f.atividade) || 0, produto: Number(f.produto) || 0,
		inicio: c.data(f.inicio), fim: c.data(f.fim), recebidos: ['S', '1', 'true'].includes(String(f.recebidos)),
	};
	if (!filtros.fim) throw c.erro(422, 'Informe até que vencimento as parcelas entram na comissão.');
	if (filtros.inicio && filtros.inicio > filtros.fim) throw c.erro(422, 'A data inicial do vencimento é maior que a final.');
	return filtros;
}

/** Itens que já viraram comissão. Tabela derivada: lida uma vez só, pois direitosautorais_apurados não tem índice pelo título. */
const COMISSIONADOS = () => `(SELECT DISTINCT FATURA_ID, PROJETO_ID, ATIVIDADE_ID, RECEB_ID, PRODUTO_ID, AUTOR_ID, PARCELA
			FROM ${c.PRI()}.direitosautorais_apurados WHERE LIG_ID_COMIS > 0)`;

async function itensPendentes(f, t) {
	const where = ["a.LIG_ID_COMIS = 0 AND a.AUTOR_ID > 0 AND o.LIG_ID_FILIAL = :empresa AND r.VENCIMENTO <= :fim"];
	if (f.inicio) where.push('r.VENCIMENTO >= :inicio');
	if (f.recebidos) where.push('r.VALOR_PAGO > 0');
	for (const [campo, coluna] of [['autor', 'AUTOR_ID'], ['projeto', 'PROJETO_ID'], ['atividade', 'ATIVIDADE_ID'], ['produto', 'PRODUTO_ID']]) if (f[campo]) where.push(`a.${coluna} = :${campo}`);
	return c.b.consultar(`SELECT a.ID AS id, a.PROJETO_ID AS projeto_id, a.ATIVIDADE_ID AS atividade_id, a.PRODUTO_ID AS produto_id, a.AUTOR_ID AS autor_id, a.PARCELA AS parcela,
			n.NUMERO_NF AS numero_nf, a.PERC_COMIS AS perc_comis, a.VALOR_BASE AS valor_base, TRIM(f.RAZAO_SOCIAL) AS autor, TRIM(p.DESCRICAO) AS produto,
			CONCAT_WS('|', a.FATURA_ID, a.PROJETO_ID, a.ATIVIDADE_ID, a.RECEB_ID, a.PRODUTO_ID, a.AUTOR_ID, a.PARCELA) AS chave,
			x.RECEB_ID IS NOT NULL AS ja_comissionado
		FROM ${c.PRI()}.direitosautorais_apurados a
		JOIN ${c.PRI()}.direitosautorais_ordem o ON o.ID_ORDEM = a.LIG_ID_ORDEM
		JOIN ${FIN()}.ct_receb r ON r.CODIGO = a.RECEB_ID
		LEFT JOIN ${COMISSIONADOS()} x ON x.FATURA_ID = a.FATURA_ID AND x.PROJETO_ID = a.PROJETO_ID AND x.ATIVIDADE_ID = a.ATIVIDADE_ID
			AND x.RECEB_ID = a.RECEB_ID AND x.PRODUTO_ID = a.PRODUTO_ID AND x.AUTOR_ID = a.AUTOR_ID AND x.PARCELA = a.PARCELA
		LEFT JOIN ${c.PRI()}.cad_nf n ON n.CODIGO = a.FATURA_ID
		LEFT JOIN ${c.PUB()}.cad_forn f ON f.CODIGO = a.AUTOR_ID
		LEFT JOIN ${c.PUB()}.cad_prod p ON p.CODIGO = a.PRODUTO_ID
		WHERE ${where.join(' AND ')} ORDER BY a.PROJETO_ID, a.ATIVIDADE_ID, a.PRODUTO_ID, a.AUTOR_ID, a.ID DESC`, f, t);
}

/** Separa os itens repetidos (o mesmo título, produto, autor e parcela): só um entra na comissão. */
function separarRepetidos(itens) {
	const vistos = new Set();
	const validos = [];
	const repetidos = [];
	for (const i of itens) {
		const repetido = Number(i.ja_comissionado) === 1 || vistos.has(i.chave);
		vistos.add(i.chave);
		(repetido ? repetidos : validos).push(i);
	}
	return { validos, repetidos };
}

/** Títulos a pagar do projeto/atividade ainda não descontados do autor. */
function despesasDoProjeto({ autor_id, projeto_id, atividade_id }, t) {
	return c.b.consultar(`SELECT p.CODIGO AS codigo, TRIM(p.DOCUMENTO) AS documento, p.VALOR AS valor FROM ${FIN()}.ct_pagar p
		WHERE p.ID_PROJETO = :projeto_id AND IFNULL(p.ID_ATIVIDADE, 0) = :atividade_id
			AND NOT EXISTS (SELECT 1 FROM ${c.PRI()}.direitosautorais_despesas x WHERE x.LIG_ID_PAGAR = p.CODIGO AND x.LIG_ID_AUTOR = :autor_id)
			AND NOT EXISTS (SELECT 1 FROM ${c.PRI()}.direitosautorais_comissao y WHERE y.LIG_ID_PAGAR = p.CODIGO)`, { autor_id, projeto_id, atividade_id }, t);
}

/**
 * Comissões do filtro: { comissoes, repetidos }. Percentuais diferentes do mesmo autor e produto formam comissões
 * separadas; nesse caso a despesa é descontada uma vez só, na ordem dos grupos.
 */
async function calcular(f, t = null) {
	const { validos, repetidos } = separarRepetidos(await itensPendentes(f, t));
	const saldoDespesa = new Map();
	const comissoes = [];
	for (const g of regras.agrupar(validos)) {
		const chave = regras.chaveComissao(g);
		if (!saldoDespesa.has(chave)) {
			const lista = g.projeto_id > 0 && g.produto_id > 0 ? await despesasDoProjeto(g, t) : [];
			saldoDespesa.set(chave, { lista, valor: regras.r2(lista.reduce((s, d) => s + Number(d.valor), 0)), restantes: validos.filter((i) => regras.chaveComissao(i) === chave).length });
		}
		const despesa = saldoDespesa.get(chave);
		despesa.restantes -= g.itens.length;
		// O último grupo da chave fica com o que sobrar; os outros descontam até o valor das vendas deles
		const despesas = despesa.restantes > 0 ? Math.min(despesa.valor, g.vendas) : despesa.valor;
		despesa.valor = regras.r2(despesa.valor - despesas);
		comissoes.push({ ...g, itens: g.itens.map((i) => Number(i.id)), despesas, titulos_despesa: despesa.lista, ...regras.calcularComissao({ vendas: g.vendas, despesas, percentual: g.percentual }) });
	}
	return { comissoes, repetidos };
}

const totalizar = (comissoes) => Object.fromEntries(['vendas', 'despesas', 'comissao', 'irrf', 'pis', 'cofins', 'csll', 'pagar'].map((k) => [k, regras.r2(comissoes.reduce((s, x) => s + Number(x[k]), 0))]));

/** Dias desde a última apuração da empresa (o desktop avisa quando passa de 10: pode faltar nota a apurar). */
async function avisoApuracao(empresa) {
	const [u] = await c.b.consultar(`SELECT DATE_FORMAT(MAX(DATA_CADASTRO), '%Y-%m-%d') AS data, DATEDIFF(CURDATE(), MAX(DATA_CADASTRO)) AS dias FROM ${c.PRI()}.direitosautorais_ordem WHERE LIG_ID_FILIAL = :empresa`, { empresa });
	if (!u || !u.data) return 'Esta empresa ainda não tem apuração de direitos autorais.';
	return Number(u.dias) > DIAS_APURACAO_ANTIGA ? `A última apuração desta empresa foi em ${c.dataLog(u.data)}, há ${u.dias} dias. Pode haver nota ainda não apurada.` : '';
}

async function previa(filtros) {
	const f = validarFiltros(filtros);
	const [{ comissoes, repetidos }, aviso] = [await calcular(f), await avisoApuracao(f.empresa)];
	return {
		comissoes: comissoes.map(({ itens, titulos_despesa, ...x }) => ({ ...x, itens: itens.length, qtd_despesas: titulos_despesa.length })),
		totais: totalizar(comissoes), aviso,
		repetidos: repetidos.map((i) => ({ id: Number(i.id), numero_nf: Number(i.numero_nf) || 0, produto: i.produto, autor: i.autor, parcela: Number(i.parcela) })),
	};
}

module.exports = { validarFiltros, separarRepetidos, calcular, totalizar, previa };
