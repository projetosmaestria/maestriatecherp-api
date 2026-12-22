const b = require('./baixa/banco');

/*
 * Correção dos títulos a receber pelo índice financeiro (SAX desktop: uContaReceberUtils.pas,
 * getNovoCalculoAtualizadoPeloIndiceFinanceiro; BAIXAR_RECEBER.pas e u_consultaReceber.pas, itens 102.29 e 102.30).
 *   - só com o parâmetro do sistema ATUALIZAR_TITULOS_INDICE_FINAN = 'S' e índice no título (INDICE_FINANCEIRO_ID);
 *   - entram os meses do índice posteriores ao vencimento e até o mês da data de referência (o desktop não tinha o
 *     limite: um mês futuro já cadastrado entrava no cálculo);
 *   - SIMPLES: valor anterior + valor original × %; CAPITALIZADO: valor anterior × (1 + %);
 *   - a base é sempre o valor original (VALOR_SEM_ATUALIZACAO, quando há), então recalcular não corrige duas vezes.
 * Na baixa: VALOR = corrigido, VALOR_SEM_ATUALIZACAO = original e o mês a mês em calculo_indice_financeiro +
 * item_calculo_indice_financeiro. Os juros e a multa são calculados sobre o valor original. O estorno volta o valor
 * original e apaga o cálculo.
 *
 * Quem corrige: a janela de baixa de recebimentos e a baixa pelo retorno do banco (baixa/receber.js). As demais
 * rotinas que baixam recebimentos (conciliação do extrato, marketplace, link de pagamento, transação de pagamentos com
 * recebimentos) recebem um valor já combinado e continuam pelo valor do título.
 */

const n = (v) => Number(v) || 0;
const FORMAS = { SIMPLES: 'Simples', CAPITALIZADO: 'Capitalizado' };
const formaDe = (v) => (String(v || '').trim().toUpperCase() === 'CAPITALIZADO' ? 'CAPITALIZADO' : 'SIMPLES');
const semEstrutura = (erro) => /doesn't exist|Unknown column/i.test(String(erro && erro.message));
const seFaltar = (vazio) => (erro) => { if (semEstrutura(erro)) return vazio; throw erro; };

/** Parâmetro do sistema ATUALIZAR_TITULOS_INDICE_FINAN ligado (base sem a coluna: desligado). */
async function ligado(t = null) {
	const [p] = await b.consultar(`SELECT ATUALIZAR_TITULOS_INDICE_FINAN AS v FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(seFaltar([]));
	return String((p && p.v) || '').trim().toUpperCase() === 'S';
}

/**
 * Cálculo mês a mês (puro). meses: [{ mes: 'AAAA-MM-DD', percentual }]; ate: data de referência.
 * Devolve { original, corrigido, meses: [{ mes, percentual, base, calculado }] }.
 */
function calcular({ valor, vencimento, forma, meses, ate }) {
	const original = b.r2(valor);
	const venc = b.dataValida(vencimento);
	const limite = b.dataValida(ate);
	let atual = original;
	const linhas = !venc || !limite ? [] : (meses || [])
		.filter((m) => m.mes > venc && m.mes <= limite)
		.sort((x, y) => (x.mes < y.mes ? -1 : 1))
		.map((m) => {
			const base = atual;
			const p = n(m.percentual);
			atual = b.r2(formaDe(forma) === 'CAPITALIZADO' ? base * (1 + p / 100) : base + original * (p / 100));
			return { mes: m.mes, percentual: p, base, calculado: atual };
		});
	return { original, corrigido: atual, meses: linhas };
}

/** Índice de cada título: Map(codigo → { indice, nome, forma, valor, vencimento, meses }). Título sem índice fica fora. */
async function doTitulos(t, codigos) {
	const lista = [...new Set((codigos || []).map(n).filter((c) => c > 0))];
	if (!lista.length) return new Map();
	const titulos = await b.consultar(`SELECT R.CODIGO AS codigo, R.INDICE_FINANCEIRO_ID AS indice, TRIM(I.DESCRICAO) AS nome, R.CALCULO_INDICE_FINANCEIRO AS forma,
			COALESCE(R.VALOR_SEM_ATUALIZACAO, R.VALOR) AS valor, DATE_FORMAT(R.VENCIMENTO, '%Y-%m-%d') AS vencimento
		FROM ${b.FIN()}.ct_receb R JOIN ${b.FIN()}.indice_financeiro I ON I.ID = R.INDICE_FINANCEIRO_ID WHERE R.CODIGO IN (:lista)`, { lista }, t).catch(seFaltar([]));
	if (!titulos.length) return new Map();
	const itens = await b.consultar(`SELECT INDICE_FINANCEIRO_ID AS indice, DATE_FORMAT(MES_REFERENCIA, '%Y-%m-%d') AS mes, VALOR AS percentual
		FROM ${b.FIN()}.item_indice_financeiro WHERE INDICE_FINANCEIRO_ID IN (:indices) ORDER BY MES_REFERENCIA`, { indices: [...new Set(titulos.map((x) => n(x.indice)))] }, t);
	return new Map(titulos.map((x) => [n(x.codigo), { ...x, forma: formaDe(x.forma), meses: itens.filter((i) => n(i.indice) === n(x.indice)) }]));
}

/**
 * Corrige os títulos lidos pela baixa (objetos de baixa/titulo.js ler()): `valor` passa a ser o corrigido e
 * `correcao` = { indice, nome, forma, vencimento, original, corrigido, meses }. Sem o parâmetro, sem índice ou sem mês a
 * aplicar, o título não muda.
 */
async function corrigir(t, titulos, ate) {
	const abertos = titulos.filter((x) => x && !x.baixado);
	if (!abertos.length || !(await ligado(t))) return;
	const indices = await doTitulos(t, abertos.map((x) => x.codigo));
	for (const tit of abertos) {
		const i = indices.get(n(tit.codigo));
		if (!i) continue;
		const c = calcular({ ...i, ate });
		if (!c.meses.length) continue;
		tit.correcao = { indice: n(i.indice), nome: i.nome || '', forma: i.forma, vencimento: i.vencimento, ...c };
		tit.valor = c.corrigido;
	}
}

/** Parte do valor original em cada real do corrigido (1 quando não houve correção). */
const fatorOriginal = (correcao) => (correcao && correcao.corrigido > 0 ? correcao.original / correcao.corrigido : 1);

/** Apaga os cálculos gravados dos títulos (estorno ou cálculo refeito). */
async function apagar(t, codigos) {
	const lista = [...new Set((codigos || []).map(n).filter((c) => c > 0))];
	if (!lista.length) return;
	const F = b.FIN();
	await b.executar(`DELETE X FROM ${F}.item_calculo_indice_financeiro X JOIN ${F}.calculo_indice_financeiro C ON C.ID = X.CALCULO_INDICE_FINANCEIRO_ID
		WHERE C.CONTA_RECEBER_ID IN (:lista)`, { lista }, t).catch(seFaltar(0));
	await b.executar(`DELETE FROM ${F}.calculo_indice_financeiro WHERE CONTA_RECEBER_ID IN (:lista)`, { lista }, t).catch(seFaltar(0));
}

/**
 * Grava a correção no título baixado. `valor`: o valor que ficou no título (menor que o corrigido na baixa parcial): o
 * original e o mês a mês são os dessa parte, para o estorno não voltar o título inteiro com o restante já em outro.
 * Devolve { valor, valor_sem_atualizacao }.
 */
async function gravar(t, codigo, correcao, valor = correcao.corrigido) {
	const F = b.FIN();
	const inteiro = Math.abs(b.r2(valor) - correcao.corrigido) < 0.005;
	const original = inteiro ? correcao.original : b.r2(valor * fatorOriginal(correcao));
	const meses = inteiro ? correcao.meses : calcular({ valor: original, vencimento: correcao.vencimento, forma: correcao.forma, ate: '9999-12-31', meses: correcao.meses }).meses;
	await b.executar(`UPDATE ${F}.ct_receb SET VALOR = :valor, VALOR_SEM_ATUALIZACAO = :original WHERE CODIGO = :codigo`, { valor: b.r2(valor), original, codigo: n(codigo) }, t);
	await apagar(t, [codigo]);
	const id = await b.inserir(`INSERT INTO ${F}.calculo_indice_financeiro (DATA_CALCULO, DATA_BASE, CONTA_RECEBER_ID, FORMA_CALCULO) VALUES (:hoje, :base, :codigo, :forma)`,
		{ hoje: b.agora().data, base: correcao.vencimento, codigo: n(codigo), forma: correcao.forma }, t);
	let anterior = null;
	for (const m of meses) {
		anterior = await b.inserir(`INSERT INTO ${F}.item_calculo_indice_financeiro (VALOR_BASE, CALCULO_INDICE_FINANCEIRO_ID, PERCENTUAL, MES_REFERENCIA, ITEM_CALCULO_ANTERIOR_ID, VALOR_CALCULADO)
			VALUES (:base, :id, :percentual, :mes, :anterior, :calculado)`, { base: m.base, id, percentual: m.percentual, mes: m.mes, anterior, calculado: m.calculado }, t);
	}
	return { valor: b.r2(valor), valor_sem_atualizacao: original };
}

/** Valor de antes da correção dos títulos baixados com índice: Map(codigo → valor), para o histórico do estorno. */
async function valoresOriginais(t, codigos) {
	const lista = [...new Set((codigos || []).map(n).filter((c) => c > 0))];
	if (!lista.length) return new Map();
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, VALOR_SEM_ATUALIZACAO AS original FROM ${b.FIN()}.ct_receb WHERE CODIGO IN (:lista) AND VALOR_SEM_ATUALIZACAO IS NOT NULL`,
		{ lista }, t).catch(seFaltar([]));
	return new Map(linhas.map((l) => [n(l.codigo), b.r2(l.original)]));
}

/** Último cálculo gravado do título, ou null: { data_calculo, forma, original, corrigido, meses }. */
async function gravado(codigo) {
	const F = b.FIN();
	const [c] = await b.consultar(`SELECT ID AS id, DATE_FORMAT(DATA_CALCULO, '%Y-%m-%d') AS data_calculo, FORMA_CALCULO AS forma
		FROM ${F}.calculo_indice_financeiro WHERE CONTA_RECEBER_ID = :codigo ORDER BY ID DESC LIMIT 1`, { codigo: n(codigo) }).catch(seFaltar([]));
	if (!c) return null;
	const meses = (await b.consultar(`SELECT DATE_FORMAT(MES_REFERENCIA, '%Y-%m-%d') AS mes, PERCENTUAL AS percentual, VALOR_BASE AS base, VALOR_CALCULADO AS calculado
		FROM ${F}.item_calculo_indice_financeiro WHERE CALCULO_INDICE_FINANCEIRO_ID = :id ORDER BY MES_REFERENCIA, ID`, { id: c.id }))
		.map((m) => ({ mes: m.mes, percentual: n(m.percentual), base: b.r2(m.base), calculado: b.r2(m.calculado) }));
	if (!meses.length) return null;
	return { data_calculo: c.data_calculo, forma: formaDe(c.forma), original: meses[0].base, corrigido: meses[meses.length - 1].calculado, meses };
}

/**
 * O que o "Mais ações" precisa saber dos títulos: Map(codigo → { moeda, indice }), com moeda e índice só quando o título
 * tem; e se as ações de índice aparecem (parâmetro ligado). Base sem as colunas: nada.
 */
async function marcas(tipo, codigos) {
	const lista = [...new Set((codigos || []).map(n).filter((c) => c > 0))];
	const comIndice = tipo === 'R' && (await ligado());
	if (!lista.length) return { usa_indice: comIndice, titulos: new Map() };
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, IFNULL(MOEDA_ID, 0) > 0 AS moeda, ${comIndice ? 'IFNULL(INDICE_FINANCEIRO_ID, 0) > 0' : '0'} AS indice
		FROM ${b.FIN()}.${tipo === 'R' ? 'ct_receb' : 'ct_pagar'} WHERE CODIGO IN (:lista)`, { lista }).catch(seFaltar([]));
	return { usa_indice: comIndice, titulos: new Map(linhas.map((l) => [n(l.codigo), { tem_moeda: n(l.moeda) > 0, tem_indice: n(l.indice) > 0 }])) };
}

module.exports = { FORMAS, ligado, calcular, doTitulos, corrigir, fatorOriginal, gravar, apagar, valoresOriginais, gravado, marcas };
