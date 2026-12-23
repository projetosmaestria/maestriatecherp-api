const b = require('./baixa/banco');

/*
 * Rateio de títulos (ct_rateio) por plano financeiro, centro de custo, projeto e atividade — serviço único da API,
 * portado do SAX desktop:
 *   - gravação: uFrmCadastroRateioPagar.pas / uFrmCadastroRateioReceber.pas (btnGravarClick) + uContaRateio.pas
 *     (apaga as linhas do título e grava de novo; percentual = valor × 100 / VALOR do título, a última linha fecha 100%);
 *   - recálculo pelo percentual quando o valor do título muda: uRateioUtils.recalcularRateios;
 *   - rateio da baixa (mv_conta_rateio): uRateioUtils.gerarMovimentoBaixaPagar / gerarMovimentoBaixaReceber
 *     (baixa do valor do título: o valor de cada linha; outro valor: percentual de cada linha, a última com a diferença).
 *
 * "Sem vínculo" é 0 em todas as colunas (o desktop grava 0, nunca NULL). Não grava filial nem histórico. O título
 * (CENTRO_CUSTO = plano, DEPART = centro, ID_PROJETO, ID_ATIVIDADE) não é alterado pelo rateio.
 *
 * Usado por: PUT /contas_pagar/:id/rateios e /contas_receber/:id/rateios (controllers/financeiro/*_acoes.js),
 * título novo da conciliação bancária (services/financeiro/conciliacao), edição do valor do título
 * (controllers/financeiro/contas_pagar.js e contas_receber.js) e o serviço de baixa (baixa/titulo.js, vincularConta).
 */

const TIPOS = {
	P: { tabela: 'ct_pagar', coluna: 'PAGAR_ID', nome: 'título a pagar', entidade: 'Conta a pagar', filtro: 'RECEBER_ID = 0' },
	R: { tabela: 'ct_receb', coluna: 'RECEBER_ID', nome: 'título a receber', entidade: 'Conta a receber', filtro: 'PAGAR_ID = 0 AND ORDEM_COMPRA_ID = 0' },
};
const LIMITE_LINHAS = 100;
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const r3 = (v) => Math.round(n(v) * 1000) / 1000;
const inteiro = (v) => { const x = Number(v); return Number.isInteger(x) && x > 0 ? x : 0; };
const tipoDe = (tipo) => {
	if (!TIPOS[tipo]) throw new b.ErroBaixa(422, 'Tipo de título inválido (R = a receber, P = a pagar).');
	return TIPOS[tipo];
};

/** Valores pelos percentuais sobre o total, em centavos; a última linha leva a diferença. */
function valoresPorPercentual(percentuais, total) {
	const t = r2(total);
	let soma = 0;
	return percentuais.map((p, i) => {
		const v = i === percentuais.length - 1 ? r2(t - soma) : r2((t * n(p)) / 100);
		soma = r2(soma + v);
		return v;
	});
}

/** Percentuais (3 casas) dos valores sobre o total; a última linha fecha 100% (como o desktop). */
function percentuaisDosValores(valores, total) {
	const t = r2(total);
	let soma = 0;
	return valores.map((v, i) => {
		const p = i === valores.length - 1 ? r3(100 - soma) : (t ? r3((n(v) * 100) / t) : 0);
		soma = r3(soma + p);
		return p;
	});
}

/** Título com o que o rateio precisa (FOR UPDATE dentro da transação). */
async function lerTitulo(t, tipo, codigo, { travar = false } = {}) {
	const x = tipoDe(tipo);
	const [linha] = await b.consultar(`SELECT CODIGO AS codigo, FILIAL AS filial, TRIM(DOCUMENTO) AS documento, VALOR AS valor, IFNULL(VALOR_PAGO, 0) AS valor_pago,
		DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') AS data_pagamento, IFNULL(PARCIAL, 'N') AS parcial, IFNULL(AGRUP_ORIGEM, 0) AS agrup_origem, IFNULL(AGRUP_DESTINO, 0) AS agrup_destino,
		IFNULL(CENTRO_CUSTO, 0) AS plano, IFNULL(DEPART, 0) AS centro, IFNULL(ID_PROJETO, 0) AS projeto, IFNULL(ID_ATIVIDADE, 0) AS atividade
		FROM ${b.FIN()}.${x.tabela} WHERE CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo: n(codigo) }, t);
	return linha || null;
}

/**
 * Motivo que impede ratear o título (ou ''): baixado (valor pago ou data de pagamento), baixa parcial (PARCIAL = 'S')
 * ou agrupamento/desmembramento (original agrupado: AGRUP_DESTINO; gerado: AGRUP_ORIGEM).
 */
function bloqueio(tipo, tit) {
	if (!tit) return '';
	const nome = tipoDe(tipo).nome;
	const ident = `O ${nome} ${tit.codigo}${tit.documento ? ` (doc. ${tit.documento})` : ''}`;
	if (n(tit.valor_pago) > 0 || b.dataValida(tit.data_pagamento)) {
		return `${ident} já foi ${tipo === 'R' ? 'recebido' : 'pago'}${b.dataValida(tit.data_pagamento) ? ` em ${b.dataBr(tit.data_pagamento)}` : ''}: o rateio de título baixado não é alterado. Para ratear, estorne a baixa antes.`;
	}
	if (String(tit.parcial || '').toUpperCase() === 'S') return `${ident} teve baixa parcial: o rateio dele não é alterado.`;
	if (n(tit.agrup_destino) > 0) return `${ident} foi agrupado ou desmembrado (grupo ${n(tit.agrup_destino)}): ele não é mais pago diretamente e o rateio vale no título gerado.`;
	if (n(tit.agrup_origem) > 0) return `${ident} foi gerado por agrupamento/desmembramento (grupo ${n(tit.agrup_origem)}): o rateio dele veio dos títulos de origem e é refeito pelo agrupamento.`;
	return '';
}

/** Linhas gravadas do título (como o desktop as apaga: pagar com RECEBER_ID = 0; receber com PAGAR_ID e ORDEM_COMPRA_ID = 0). */
async function ler(t, tipo, codigo, { nomes = false } = {}) {
	const x = tipoDe(tipo);
	const colunas = `r.ID AS id, r.PLANO_ID AS plano, r.CENTROCUSTO_ID AS centro, r.PROJETO_ID AS projeto, r.ATIVIDADE_ID AS atividade, r.VALOR AS valor,
		r.PERCENTUAL AS percentual, r.BASE_CALCULO AS base, r.PARCELA_PAGAR AS parcela, r.ORDEM_COMPRA_ID AS ordem_compra, r.FATURA_ID AS fatura,
		r.AGRUP_ORIGEM AS agrup_origem, r.AGRUP_DESTINO AS agrup_destino`;
	const juncoes = nomes ? `, TRIM(SUBSTRING_INDEX(pf.NOME, '\\r', 1)) AS plano_nome, TRIM(cc.NOME) AS centro_nome, TRIM(pj.DESCRICAO) AS projeto_nome, TRIM(pa.DESCRICAO) AS atividade_nome
		FROM ${b.FIN()}.ct_rateio r
		LEFT JOIN ${b.PRI()}.plano_financeiro pf ON pf.CODIGO = r.PLANO_ID AND r.PLANO_ID > 0
		LEFT JOIN ${b.PRI()}.centro_custo cc ON cc.CODIGO = r.CENTROCUSTO_ID AND r.CENTROCUSTO_ID > 0
		LEFT JOIN ${b.PUB()}.projeto pj ON pj.ID_PROJETO = r.PROJETO_ID AND r.PROJETO_ID > 0
		LEFT JOIN ${b.PUB()}.projeto_atividades pa ON pa.ID_ATIVIDADE = r.ATIVIDADE_ID AND r.ATIVIDADE_ID > 0` : ` FROM ${b.FIN()}.ct_rateio r`;
	const linhas = await b.consultar(`SELECT ${colunas}${juncoes} WHERE r.${x.coluna} = :codigo AND r.${x.filtro.replace(/ AND /g, ' AND r.')} ORDER BY r.ID`, { codigo: n(codigo) }, t);
	return linhas.map((l) => ({
		...l, id: n(l.id), plano: n(l.plano), centro: n(l.centro), projeto: n(l.projeto), atividade: n(l.atividade), valor: r2(l.valor), percentual: r3(l.percentual),
	}));
}

/** Nomes de plano, centro, projeto e atividade (para a tela e o log). */
async function nomes(t, { plano = 0, centro = 0, projeto = 0, atividade = 0 }) {
	const [r] = await b.consultar(`SELECT
		(SELECT TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :plano AND :plano > 0) AS plano_nome,
		(SELECT TRIM(NOME) FROM ${b.PRI()}.centro_custo WHERE CODIGO = :centro AND :centro > 0) AS centro_nome,
		(SELECT TRIM(DESCRICAO) FROM ${b.PUB()}.projeto WHERE ID_PROJETO = :projeto AND :projeto > 0) AS projeto_nome,
		(SELECT TRIM(DESCRICAO) FROM ${b.PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :atividade AND :atividade > 0) AS atividade_nome`,
	{ plano: n(plano), centro: n(centro), projeto: n(projeto), atividade: n(atividade) }, t);
	return r || {};
}

/**
 * Confere as linhas recebidas da tela contra o valor do título (sem banco). Cada linha: { id?, plano, centro?, projeto?,
 * atividade?, valor?, percentual? } — sem valor, ele vem do percentual. Devolve { linhas, erros } com o percentual
 * recalculado sobre o valor (a última linha fecha 100%). Lista vazia = remover o rateio. `alvo`: de quem é o valor nas
 * mensagens ("da parcela" no rateio do pedido de compra).
 */
function normalizar(lista, valorTitulo, alvo = 'do título') {
	const total = r2(valorTitulo);
	const erros = [];
	if (!Array.isArray(lista)) return { linhas: [], erros: ['Envie as linhas do rateio (lista vazia remove o rateio).'] };
	if (lista.length > LIMITE_LINHAS) return { linhas: [], erros: [`Rateie em até ${LIMITE_LINHAS} linhas.`] };
	if (lista.length && !(total > 0)) return { linhas: [], erros: [`Está sem valor: informe o valor ${alvo} antes de ratear.`] };
	const linhas = lista.map((bruta, i) => {
		const l = bruta || {};
		const num = i + 1;
		const linha = { id: inteiro(l.id), plano: inteiro(l.plano), centro: inteiro(l.centro), projeto: inteiro(l.projeto), atividade: inteiro(l.atividade) };
		const temValor = l.valor !== undefined && l.valor !== null && l.valor !== '';
		linha.valor = temValor ? r2(l.valor) : r2((total * n(l.percentual)) / 100);
		if (!linha.plano) erros.push(`Linha ${num}: escolha o plano financeiro.`);
		if (linha.atividade && !linha.projeto) erros.push(`Linha ${num}: escolha o projeto da atividade.`);
		if (!(linha.valor > 0)) erros.push(`Linha ${num}: informe um valor (ou percentual) maior que zero.`);
		return linha;
	});
	const vistos = new Map();
	linhas.forEach((l, i) => {
		const chave = [l.plano, l.centro, l.projeto, l.atividade].join('|');
		if (vistos.has(chave)) erros.push(`Linhas ${vistos.get(chave) + 1} e ${i + 1}: a mesma combinação de plano financeiro, centro de custo, projeto e atividade aparece mais de uma vez. Junte os valores numa linha só.`);
		else vistos.set(chave, i);
	});
	const soma = r2(linhas.reduce((s, l) => s + l.valor, 0));
	if (linhas.length && Math.abs(soma - total) > 0.004) {
		erros.push(`A soma do rateio (R$ ${b.moeda(soma)}) tem de ser igual ao valor ${alvo} (R$ ${b.moeda(total)}): ${soma > total ? 'sobram' : 'faltam'} R$ ${b.moeda(Math.abs(total - soma))}.`);
	}
	const percentuais = percentuaisDosValores(linhas.map((l) => l.valor), total);
	return { linhas: linhas.map((l, i) => ({ ...l, percentual: percentuais[i] })), erros };
}

/** Plano, centro, projeto e atividade existentes; a atividade tem de ser do projeto da linha. */
async function conferirVinculos(t, linhas) {
	const erros = [];
	const lista = (campo) => [...new Set(linhas.map((l) => l[campo]).filter((v) => v > 0))];
	const existentes = async (sql, valores) => (valores.length ? new Set((await b.consultar(sql, { lista: valores }, t)).map((r) => n(r.c))) : new Set());
	const planos = await existentes(`SELECT CODIGO AS c FROM ${b.PRI()}.plano_financeiro WHERE CODIGO IN (:lista)`, lista('plano'));
	const centros = await existentes(`SELECT CODIGO AS c FROM ${b.PRI()}.centro_custo WHERE CODIGO IN (:lista)`, lista('centro'));
	const projetos = await existentes(`SELECT ID_PROJETO AS c FROM ${b.PUB()}.projeto WHERE ID_PROJETO IN (:lista)`, lista('projeto'));
	const ativ = lista('atividade');
	const atividades = ativ.length ? await b.consultar(`SELECT ID_ATIVIDADE AS a, LIG_ID_PROJETO AS p FROM ${b.PUB()}.projeto_atividades WHERE ID_ATIVIDADE IN (:lista)`, { lista: ativ }, t) : [];
	linhas.forEach((l, i) => {
		const num = i + 1;
		if (l.plano && !planos.has(l.plano)) erros.push(`Linha ${num}: plano financeiro ${l.plano} não encontrado.`);
		if (l.centro && !centros.has(l.centro)) erros.push(`Linha ${num}: centro de custo ${l.centro} não encontrado.`);
		if (l.projeto && !projetos.has(l.projeto)) erros.push(`Linha ${num}: projeto ${l.projeto} não encontrado.`);
		if (l.atividade) {
			const a = atividades.find((x) => n(x.a) === l.atividade);
			if (!a) erros.push(`Linha ${num}: atividade ${l.atividade} não encontrada.`);
			else if (l.projeto && n(a.p) !== l.projeto) erros.push(`Linha ${num}: a atividade ${l.atividade} não é do projeto ${l.projeto}.`);
		}
	});
	return erros;
}

/** Texto de uma linha para o log ("Plano · Centro · Projeto · Atividade: R$ x (y%)"). */
function textoLinha(l) {
	const partes = [
		l.plano ? `${l.plano}${l.plano_nome ? ` - ${l.plano_nome}` : ''}` : 'sem plano',
		l.centro ? `centro ${l.centro}${l.centro_nome ? ` - ${l.centro_nome}` : ''}` : '',
		l.projeto ? `projeto ${l.projeto}${l.projeto_nome ? ` - ${l.projeto_nome}` : ''}` : '',
		l.atividade ? `atividade ${l.atividade}${l.atividade_nome ? ` - ${l.atividade_nome}` : ''}` : '',
	].filter(Boolean);
	return `${partes.join(' · ')}: R$ ${b.moeda(l.valor)} (${String(r3(l.percentual)).replace('.', ',')}%)`;
}
/** Rateio inteiro como um campo do log do título (antes/depois). */
const paraLog = (linhas) => ({ rateio: linhas.length ? linhas.map((l, i) => `${i + 1}) ${textoLinha(l)}`).join('; ') : '' });
const ROTULOS = { rateio: 'Rateio' };

/** Apaga e grava as linhas (como o desktop). Linha que já existia (id) mantém parcela, ordem de compra, fatura e agrupamento. */
async function gravarLinhas(t, tipo, tit, linhas, { usuario = 0, existentes = [] } = {}) {
	const x = tipoDe(tipo);
	await b.executar(`DELETE FROM ${b.FIN()}.ct_rateio WHERE ${x.coluna} = :codigo AND ${x.filtro}`, { codigo: n(tit.codigo) }, t);
	const porId = new Map(existentes.map((e) => [e.id, e]));
	const ids = [];
	for (const l of linhas) {
		const antiga = porId.get(l.id) || {};
		ids.push(await b.inserir(`INSERT INTO ${b.FIN()}.ct_rateio (PAGAR_ID, RECEBER_ID, PLANO_ID, CENTROCUSTO_ID, PROJETO_ID, ATIVIDADE_ID, VALOR, BASE_CALCULO, PERCENTUAL,
			USUARIO_ID, PARCELA_PAGAR, ORDEM_COMPRA_ID, FATURA_ID, AGRUP_ORIGEM, AGRUP_DESTINO)
			VALUES (:pagar, :receber, :plano, :centro, :projeto, :atividade, :valor, :base, :percentual, :usuario, :parcela, :ordem, :fatura, :origem, :destino)`, {
			pagar: tipo === 'P' ? n(tit.codigo) : 0, receber: tipo === 'R' ? n(tit.codigo) : 0, plano: l.plano, centro: l.centro, projeto: l.projeto, atividade: l.atividade,
			valor: r2(l.valor), base: r2(tit.valor), percentual: r3(l.percentual), usuario: n(usuario),
			parcela: n(antiga.parcela), ordem: n(antiga.ordem_compra), fatura: n(antiga.fatura), origem: n(antiga.agrup_origem), destino: n(antiga.agrup_destino),
		}, t));
	}
	return ids;
}

/**
 * Grava o rateio do título (lista vazia remove). Recusa: título inexistente (404), baixado/parcial/agrupado (409),
 * linhas inválidas, soma diferente do valor, combinação repetida ou vínculo inexistente (422, com `erros`).
 * `titulo`: o título já lido (ex.: recém-inserido pela conciliação, sem precisar reler). Devolve { titulo, antes, depois, log }.
 */
async function salvar(t, { tipo, codigo, linhas: brutas, usuario = 0, titulo = null }) {
	const x = tipoDe(tipo);
	const tit = titulo || await lerTitulo(t, tipo, codigo, { travar: true });
	if (!tit) throw new b.ErroBaixa(404, `O ${x.nome} ${codigo} não foi encontrado.`);
	const motivo = bloqueio(tipo, tit);
	if (motivo) throw new b.ErroBaixa(409, motivo, { erros: [motivo] });
	const { linhas, erros } = normalizar(brutas, tit.valor);
	if (!erros.length && linhas.length) erros.push(...(await conferirVinculos(t, linhas)));
	if (erros.length) throw new b.ErroBaixa(422, `Não foi possível gravar o rateio. ${erros.join(" ")}`, { erros });
	const existentes = await ler(t, tipo, tit.codigo, { nomes: true });
	await gravarLinhas(t, tipo, tit, linhas, { usuario, existentes });
	const depois = await ler(t, tipo, tit.codigo, { nomes: true });
	return {
		titulo: tit, antes: existentes, depois,
		log: { tabela: x.tabela, entidade: x.entidade, registroId: n(tit.codigo), acao: 'A', antes: paraLog(existentes), depois: paraLog(depois), rotulos: ROTULOS,
			descricao: `${tit.documento ? `doc. ${tit.documento} - ` : ''}${depois.length ? `rateio gravado (${depois.length} ${depois.length === 1 ? 'linha' : 'linhas'})` : 'rateio removido'}` },
	};
}

/**
 * Valor do título mudou (edição pela web): refaz VALOR e BASE_CALCULO de cada linha pelo percentual gravado, a última
 * com a diferença (uRateioUtils.recalcularRateios). Sem rateio devolve null; senão { antes, depois, log }.
 */
async function recalcular(t, tipo, codigo) {
	const x = tipoDe(tipo);
	const tit = await lerTitulo(t, tipo, codigo);
	if (!tit) return null;
	const antes = await ler(t, tipo, codigo, { nomes: true });
	if (!antes.length) return null;
	// Linha com valor ou percentual zerado fica com o que falta para 100% (como o desktop)
	let acumulado = 0;
	const percentuais = antes.map((l) => {
		const p = l.percentual > 0 && l.valor > 0 ? l.percentual : r3(100 - acumulado);
		acumulado = r3(acumulado + p);
		return p;
	});
	const valores = valoresPorPercentual(percentuais, tit.valor);
	for (const [i, l] of antes.entries()) {
		await b.executar(`UPDATE ${b.FIN()}.ct_rateio SET VALOR = :valor, PERCENTUAL = :percentual, BASE_CALCULO = :base WHERE ID = :id`,
			{ valor: valores[i], percentual: percentuais[i], base: r2(tit.valor), id: l.id }, t);
	}
	const depois = antes.map((l, i) => ({ ...l, valor: valores[i], percentual: percentuais[i] }));
	return {
		antes, depois,
		log: { tabela: x.tabela, entidade: x.entidade, registroId: n(codigo), acao: 'A', antes: paraLog(antes), depois: paraLog(depois), rotulos: ROTULOS,
			descricao: `${tit.documento ? `doc. ${tit.documento} - ` : ''}rateio recalculado pelo novo valor do título (R$ ${b.moeda(tit.valor)})` },
	};
}

const semTabela = (erro) => { if (!/doesn't exist/i.test(String(erro && erro.message))) throw erro; };

/**
 * Rateio do lançamento de conta da baixa (mv_conta_rateio): uma linha por linha do rateio do título. Baixa do valor do
 * título: o valor de cada linha; outro valor (juros, desconto, parcial): o percentual de cada linha sobre o valor
 * baixado, a última com a diferença. Título sem rateio não grava nada. Devolve os ids gravados.
 */
async function gerarMovimentoBaixa(t, { tipo, titulo, lancamento, valor }) {
	if (!(n(lancamento) > 0) || !(r2(valor) > 0) || !TIPOS[tipo]) return [];
	const linhas = await b.consultar(`SELECT ID AS id, VALOR AS valor, PERCENTUAL AS percentual FROM ${b.FIN()}.ct_rateio WHERE ${TIPOS[tipo].coluna} = :titulo ORDER BY ID`,
		{ titulo: n(titulo) }, t);
	if (!linhas.length) return [];
	const [tit] = await b.consultar(`SELECT VALOR AS valor FROM ${b.FIN()}.${TIPOS[tipo].tabela} WHERE CODIGO = :titulo`, { titulo: n(titulo) }, t);
	const cheio = tit && Math.abs(r2(tit.valor) - r2(valor)) < 0.005;
	const valores = cheio ? linhas.map((l) => r2(l.valor)) : valoresPorPercentual(linhas.map((l) => l.percentual), valor);
	const ids = [];
	try {
		for (const [i, l] of linhas.entries()) {
			ids.push(await b.inserir(`INSERT INTO ${b.FIN()}.mv_conta_rateio (MV_CONTA_ID, RATEIO_ID, VALOR) VALUES (:mv, :rateio, :valor)`,
				{ mv: n(lancamento), rateio: n(l.id), valor: valores[i] }, t));
		}
	} catch (erro) { semTabela(erro); }
	return ids;
}

/**
 * Estorno de um título cujo lançamento de conta continua (lançamento de vários títulos, ex.: uma linha do extrato
 * pagando dois títulos): apaga só o rateio deste título no lançamento. O lançamento excluído leva todo o rateio
 * dele em baixa/conta.js (excluir).
 */
async function excluirMovimentoTitulo(t, { tipo, titulo, lancamento }) {
	if (!TIPOS[tipo] || !(n(lancamento) > 0)) return 0;
	return b.executar(`DELETE FROM ${b.FIN()}.mv_conta_rateio WHERE MV_CONTA_ID = :mv
		AND RATEIO_ID IN (SELECT ID FROM ${b.FIN()}.ct_rateio WHERE ${TIPOS[tipo].coluna} = :titulo)`, { mv: n(lancamento), titulo: n(titulo) }, t).catch((e) => { semTabela(e); return 0; });
}

/**
 * Dados da janela de rateio (GET /contas_pagar|contas_receber/:id/rateios): valor do título, motivo do bloqueio (ou ''),
 * plano/centro/projeto/atividade do título (a janela já abre com eles quando não há rateio) e as linhas com os nomes.
 */
async function consultaTela(t, tipo, codigo) {
	const tit = await lerTitulo(t, tipo, codigo);
	if (!tit) return null;
	const [linhas, doTitulo] = await Promise.all([ler(t, tipo, codigo, { nomes: true }), nomes(t, tit)]);
	const texto = (v) => (v === null || v === undefined ? '' : String(v));
	return {
		valor_titulo: r2(tit.valor), documento: tit.documento || '', bloqueio: bloqueio(tipo, tit),
		titulo: {
			plano: n(tit.plano), plano_nome: texto(doTitulo.plano_nome), centro: n(tit.centro), centro_nome: texto(doTitulo.centro_nome),
			projeto: n(tit.projeto), projeto_nome: texto(doTitulo.projeto_nome), atividade: n(tit.atividade), atividade_nome: texto(doTitulo.atividade_nome),
		},
		data: linhas.map((l) => ({
			id: l.id, plano: l.plano, plano_nome: texto(l.plano_nome), centro: l.centro, centro_nome: texto(l.centro_nome), projeto: l.projeto, projeto_nome: texto(l.projeto_nome),
			atividade: l.atividade, atividade_nome: texto(l.atividade_nome), valor: l.valor, percentual: l.percentual,
		})),
	};
}

module.exports = {
	consultaTela,
	TIPOS, LIMITE_LINHAS, valoresPorPercentual, percentuaisDosValores, lerTitulo, bloqueio, ler, nomes, normalizar, conferirVinculos,
	salvar, recalcular, gerarMovimentoBaixa, excluirMovimentoTitulo, paraLog, ROTULOS,
};
