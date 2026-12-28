const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const calculo = require('./dre_calculo');
const cmv = require('./dre_cmv');
const ajustes = require('./dre_ajustes');
const blocoVariavel = require('./dre_bloco_variavel');

const { ErroDre } = calculo;

/*
 * DRE Gerencial (Financeiro > DRE Gerencial): apuração de um modelo de DRE num período, calculada na API para a
 * tela e a exportação mostrarem o mesmo número.
 *
 *   - blocos de contas: receitas (contas a receber) menos despesas (contas a pagar) das contas escolhidas e das
 *     subcontas delas, pelo regime escolhido (competência, pagamento = valor pago, ou vencimento) e pela situação
 *     (todos, pagos, em aberto); título com rateio conta pelo rateio (plano, centro de custo e projeto de cada linha);
 *   - variáveis calculadas pelo sistema (ORIGEM 'C': cmv, faturamento e frete, das notas; juros, multas e descontos,
 *     dos títulos baixados — dre_ajustes.js) ou digitadas no DRE (ORIGEM 'D', gravadas por modelo,
 *     mês e empresa em dre_variavel_valor);
 *   - fórmulas e sinais em services/financeiro/dre_calculo.js (o sinal do bloco vale; não há mais a regra pelo
 *     nome "cancelamento/devolução" do plano, que continua só no dashboard do Financeiro);
 *   - só as empresas liberadas para o usuário (Colaboradores > Liberação de filial).
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => `\`${P()}_financeiro\``;
const consultarPrincipal = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const consultarFin = (sql, replacements) => financeiro.query(sql, { replacements, type: QueryTypes.SELECT });

/** Variáveis que o sistema calcula (identificador -> descrição). As demais são digitadas no DRE. */
const CALCULADAS = {
	cmv: 'Custo das mercadorias vendidas: custo dos produtos das notas de venda do período, das transações da variável (as marcadas com "Gerar BI" ou a lista própria), menos as devoluções (como no MaestriaTech desktop).',
	faturamento: 'Faturamento: valor dos produtos e dos serviços (total do item menos o desconto) das notas de venda do período, das transações da variável (as marcadas com "Gerar BI" ou a lista própria), menos as devoluções.',
	frete: 'Frete: frete dos produtos (rateado nos itens) das notas de venda do período, das transações da variável (as marcadas com "Gerar BI" ou a lista própria), menos as devoluções.',
	...ajustes.DESCRICOES,
};
/** Nome sugerido de cada variável calculada (lista da tela de cadastro: origem "Calculada pelo sistema"). */
const NOMES_CALCULADAS = {
	cmv: 'Custo das mercadorias vendidas (CMV)',
	faturamento: 'Faturamento',
	frete: 'Frete',
	...ajustes.NOMES,
};

/** Todos os planos financeiros (ativos ou não: conta inativa usada no modelo continua somando). */
async function planos() {
	return consultarPrincipal(`SELECT CODIGO, TRIM(COD_CONTABIL) COD_CONTABIL, TRIM(NOME) NOME, ATIVO, TIPO, RECEITA_DESPESA FROM plano_financeiro ORDER BY COD_CONTABIL`, {});
}

/**
 * Modelo com os blocos, as contas (código interno do plano), as fórmulas e as variáveis de cada bloco ("variaveis", com o
 * operador + ou -). Os campos variavel_* do bloco são os da primeira variável (formato de quando só havia uma).
 */
async function carregarModelo(codigo) {
	const [modelo] = await consultarFin(`SELECT CODIGO codigo, NOME nome, DESCRICAO descricao, ATIVO ativo FROM ${FIN()}.dre_modelo WHERE CODIGO = :codigo`, { codigo });
	if (!modelo) throw new ErroDre('nao_encontrado', `Modelo de DRE ${codigo} não encontrado.`);
	const blocos = await consultarFin(`SELECT B.CODIGO codigo, B.ORDEM ordem, B.NOME nome, B.TIPO tipo, B.SINAL sinal, B.DESTAQUE destaque,
			B.BASE_PERCENTUAL base_percentual, B.VARIAVEL_ID variavel_id, V.IDENTIFICADOR variavel_identificador, V.NOME variavel_nome,
			V.ORIGEM variavel_origem, V.ATIVO variavel_ativo, V.CALCULO variavel_calculo, V.TRANSACOES_MODO variavel_transacoes_modo
		FROM ${FIN()}.dre_modelo_bloco B LEFT JOIN ${FIN()}.dre_variavel V ON V.CODIGO = B.VARIAVEL_ID
		WHERE B.DRE_MODELO_ID = :codigo ORDER BY B.ORDEM`, { codigo });
	const ids = blocos.map((b) => b.codigo);
	const [contas, formulas] = ids.length ? await Promise.all([
		consultarFin(`SELECT BLOCO_ID bloco, PLANO_ID plano FROM ${FIN()}.dre_modelo_bloco_conta WHERE BLOCO_ID IN (:ids) ORDER BY CODIGO`, { ids }),
		consultarFin(`SELECT BLOCO_ID bloco, BLOCO_ORDEM bloco_ordem, OPERADOR operador FROM ${FIN()}.dre_modelo_bloco_formula WHERE BLOCO_ID IN (:ids) ORDER BY CODIGO`, { ids }),
	]) : [[], []];
	const variaveisPorBloco = await variaveisDosBlocos(blocos);
	// Transações da lista própria das variáveis calculadas (TRANSACOES_MODO = 'L')
	const comLista = [...new Set([].concat(...variaveisPorBloco.values()).filter((v) => v.variavel_transacoes_modo === 'L').map((v) => Number(v.variavel_id)))];
	const daLista = comLista.length
		? await consultarFin(`SELECT VARIAVEL_ID variavel, FILIAL filial, TRANSACAO codigo FROM ${FIN()}.dre_variavel_transacao WHERE VARIAVEL_ID IN (:ids) ORDER BY FILIAL, TRANSACAO`, { ids: comLista })
		: [];
	modelo.blocos = blocos.map((b) => ({
		...b,
		ordem: Number(b.ordem),
		destaque: b.destaque === 'S',
		base_percentual: b.base_percentual === 'S',
		contas: contas.filter((c) => c.bloco === b.codigo).map((c) => Number(c.plano)),
		formula: formulas.filter((f) => f.bloco === b.codigo).map((f) => ({ bloco_ordem: Number(f.bloco_ordem), operador: f.operador === '-' ? '-' : '+' })),
		variaveis: (variaveisPorBloco.get(b.codigo) || []).map((v) => ({
			...v,
			variavel_transacoes: v.variavel_transacoes_modo === 'L'
				? daLista.filter((t) => Number(t.variavel) === Number(v.variavel_id)).map((t) => ({ filial: Number(t.filial), codigo: Number(t.codigo) }))
				: null,
		})),
	}));
	return modelo;
}

/** Variáveis de cada bloco (código do bloco -> lista). Bloco sem linhas na tabela nova usa a coluna antiga VARIAVEL_ID. */
async function variaveisDosBlocos(blocos) {
	const deVariavel = blocos.filter((b) => calculo.usaParte(b, 'variavel'));
	const gravadas = await blocoVariavel.lerGravadas(deVariavel.map((b) => b.codigo));
	const ids = [...new Set(gravadas.map((g) => Number(g.variavel)))];
	const cadastro = ids.length ? await consultarFin(`SELECT CODIGO variavel_id, IDENTIFICADOR variavel_identificador, NOME variavel_nome, ORIGEM variavel_origem,
			ATIVO variavel_ativo, CALCULO variavel_calculo, TRANSACOES_MODO variavel_transacoes_modo
		FROM ${FIN()}.dre_variavel WHERE CODIGO IN (:ids)`, { ids }) : [];
	const porCodigo = new Map(cadastro.map((v) => [Number(v.variavel_id), v]));
	return new Map(deVariavel.map((b) => {
		const doBloco = gravadas.filter((g) => Number(g.bloco) === Number(b.codigo) && porCodigo.has(Number(g.variavel)))
			.map((g) => ({ ...porCodigo.get(Number(g.variavel)), operador: g.operador === '-' ? '-' : '+' }));
		if (doBloco.length || !b.variavel_id) return [b.codigo, doBloco];
		const { variavel_id, variavel_identificador, variavel_nome, variavel_origem, variavel_ativo, variavel_calculo, variavel_transacoes_modo } = b;
		return [b.codigo, [{ variavel_id, variavel_identificador, variavel_nome, variavel_origem, variavel_ativo, variavel_calculo, variavel_transacoes_modo, operador: '+' }]];
	}));
}

/** Variáveis de todos os blocos do modelo (a mesma pode estar em mais de um bloco). */
const variaveisDoModelo = (modelo) => [].concat(...modelo.blocos.filter((b) => calculo.usaParte(b, 'variavel')).map((b) => b.variaveis));

// ---------------------------------------------------------------------------------------------------------------
// Títulos (contas a pagar e a receber)

const EXPR_PERIODO = {
	competencia: "CONCAT(SUBSTRING(P.COMPETENCIA, 4, 4), '-', LEFT(P.COMPETENCIA, 2))",
	pagamento: "DATE_FORMAT(P.DATA_PGTO, '%Y-%m')",
	vencimento: "DATE_FORMAT(P.VENCIMENTO, '%Y-%m')",
};
const FILTRO_PERIODO = {
	competencia: 'P.COMPETENCIA IN (:competencias)',
	pagamento: 'P.DATA_PGTO BETWEEN :inicio AND :fim',
	vencimento: 'P.VENCIMENTO BETWEEN :inicio AND :fim',
};
const PAGO = "(P.VALOR_PAGO > 0 AND P.DATA_PGTO > '1900-01-01')";
const FILTRO_SITUACAO = { todos: null, pagos: PAGO, abertos: `NOT ${PAGO}` };

/** Valor considerado do título (sem rateio) e de uma linha do rateio, pelo regime. */
function expressoesValor(regime) {
	const doRateio = 'IF(ra.VALOR > 0, ra.VALOR, P.VALOR)';
	return regime === 'pagamento'
		? { titulo: 'P.VALOR_PAGO', rateio: `IF(P.VALOR > 0, ${doRateio} * P.VALOR_PAGO / P.VALOR, 0)` }
		: { titulo: 'P.VALOR', rateio: doRateio };
}

/**
 * Condições comuns de um título e dos vínculos (plano, projeto, centro de custo) do título ou do rateio.
 * filiaisLista: null = todas.
 */
function condicoes(filtros, filiaisLista, rateio, { semCartao = false, semPlano = false } = {}) {
	const lista = [
		'P.CODIGO <> 0',
		'IFNULL(P.AGRUP_DESTINO, 0) = 0',
		FILTRO_PERIODO[filtros.regime],
	];
	// Competência com cartão corporativo: os títulos das compras, encargos, saldo levado e o da fatura saem daqui e as
	// compras entram pela data delas (sqlSomaCartao), sem contar duas vezes
	if (semCartao) lista.push(EXCLUI_CARTAO);
	if (FILTRO_SITUACAO[filtros.situacao]) lista.push(FILTRO_SITUACAO[filtros.situacao]);
	if (filiaisLista !== null) lista.push('P.FILIAL + 0 IN (:filiais)');
	const [plano, projeto, centro] = rateio ? ['ra.PLANO_ID', 'ra.PROJETO_ID', 'ra.CENTROCUSTO_ID'] : ['P.CENTRO_CUSTO', 'P.ID_PROJETO', 'P.DEPART'];
	if (!semPlano) lista.push(`${plano} IN (:planos)`);
	if (filtros.projetos && filtros.projetos.length) lista.push(`${projeto} IN (:projetos)`);
	if (filtros.centrosCusto.length) lista.push(`${centro} IN (:centrosCusto)`);
	// Atividade do projeto (Previsto x realizado: a do cenário); o DRE não filtra
	if (filtros.atividades && filtros.atividades.length) lista.push(`${rateio ? 'ra.ATIVIDADE_ID' : 'P.ID_ATIVIDADE'} IN (:atividades)`);
	return lista.join('\n           AND ');
}

/**
 * SQL dos títulos de uma tabela somados por período (AAAA-MM) e plano. Como no dashboard de competência: os
 * títulos sem rateio e as linhas de rateio em duas partes (UNION ALL), sem depender de índice em RECEBER_ID/PAGAR_ID.
 */
function sqlSomaTitulos(tabela, colunaRateio, filtros, filiaisLista, { cartao = false } = {}) {
	const periodo = EXPR_PERIODO[filtros.regime];
	const valor = expressoesValor(filtros.regime);
	const opc = { semCartao: cartao && tabela === 'ct_pagar' && filtros.regime === 'competencia' };
	return `
        SELECT ${periodo} AS PERIODO, P.CENTRO_CUSTO AS PLANO, SUM(${valor.titulo}) AS VALOR
          FROM ${tabela} P
          LEFT JOIN (SELECT DISTINCT ${colunaRateio} AS ID FROM ct_rateio WHERE ${colunaRateio} > 0) com_rateio ON com_rateio.ID = P.CODIGO
         WHERE com_rateio.ID IS NULL
           AND ${condicoes(filtros, filiaisLista, false, opc)}
         GROUP BY PERIODO, PLANO
        UNION ALL
        SELECT ${periodo} AS PERIODO, ra.PLANO_ID AS PLANO, SUM(${valor.rateio}) AS VALOR
          FROM ct_rateio ra
          STRAIGHT_JOIN ${tabela} P ON P.CODIGO = ra.${colunaRateio}
         WHERE ra.${colunaRateio} > 0
           AND ${condicoes(filtros, filiaisLista, true, opc)}
         GROUP BY PERIODO, PLANO`;
}

// ---------------------------------------------------------------------------------------------------------------
// Cartão corporativo (Financeiro > Cartões corporativos) no regime de competência
//
// A fatura fechada é um agrupamento de contas a pagar: os títulos das compras ficam com AGRUP_DESTINO e o título da
// fatura (com o rateio por plano) leva a competência do fechamento. No regime de competência o DRE da web troca isso
// pela DATA DA COMPRA: os títulos das compras/parcelas, encargos, tarifas e do saldo levado e o título da fatura saem
// da soma dos títulos (EXCLUI_CARTAO) e cada item da fatura entra pela data dele (compra: data da compra, inclusive as
// parcelas; encargo/tarifa: data do lançamento; estorno/crédito: negativo, na data dele), pelo plano/centro/projeto do
// título (ou do rateio dele). O saldo levado de um pagamento parcial não entra: a compra já está na data dela.
// Pagamento e vencimento seguem os títulos (a saída é a da fatura). O DRE do SAX desktop não faz essa troca.

const EXCLUI_CARTAO = `NOT EXISTS (SELECT 1 FROM cartao_fatura_item cx WHERE cx.TITULO_ID = P.CODIGO)
           AND NOT EXISTS (SELECT 1 FROM cartao_fatura fx WHERE fx.TITULO_ID = P.CODIGO)`;
// Item pago: a fatura dele foi fechada e paga (sem título: nada a pagar); paga em parte, quando o saldo levado também
// foi pago na fatura seguinte
const ITEM_PAGO = `(f.SITUACAO = 'F' AND (f.TITULO_ID IS NULL OR (IFNULL(tf.VALOR_PAGO, 0) > 0 AND (f.SALDO_TITULO_ID IS NULL OR EXISTS (
	SELECT 1 FROM cartao_fatura_item i2 JOIN cartao_fatura f2 ON f2.ID = i2.FATURA_ID JOIN ct_pagar t2 ON t2.CODIGO = f2.TITULO_ID
	 WHERE i2.TITULO_ID = f.SALDO_TITULO_ID AND IFNULL(t2.VALOR_PAGO, 0) > 0 AND f2.SALDO_LEVADO = 0)))))`;

function condicoesCartao(filtros, filiaisLista, rateio) {
	const lista = ["i.TIPO <> 'saldo'", 'i.DATA BETWEEN :inicio AND :fim'];
	if (filtros.situacao === 'pagos') lista.push(ITEM_PAGO);
	if (filtros.situacao === 'abertos') lista.push(`NOT ${ITEM_PAGO}`);
	if (filiaisLista !== null) lista.push('cc.FILIAL + 0 IN (:filiais)');
	const [plano, projeto, centro] = rateio
		? ['ra.PLANO_ID', 'ra.PROJETO_ID', 'ra.CENTROCUSTO_ID']
		: ['COALESCE(P.CENTRO_CUSTO, i.PLANO_ID)', 'IFNULL(P.ID_PROJETO, 0)', 'COALESCE(P.DEPART, i.CENTRO_CUSTO_ID, 0)'];
	lista.push(`${plano} IN (:planos)`);
	if (filtros.projetos && filtros.projetos.length) lista.push(`${projeto} IN (:projetos)`);
	if (filtros.centrosCusto.length) lista.push(`${centro} IN (:centrosCusto)`);
	if (filtros.atividades && filtros.atividades.length) lista.push(`${rateio ? 'ra.ATIVIDADE_ID' : 'IFNULL(P.ID_ATIVIDADE, 0)'} IN (:atividades)`);
	return lista.join('\n           AND ');
}

const FROM_CARTAO = `JOIN cartao_fatura f ON f.ID = i.FATURA_ID JOIN cartao_corporativo cc ON cc.ID = f.CARTAO_ID
          LEFT JOIN ct_pagar tf ON tf.CODIGO = f.TITULO_ID`;
const FROM_CARTAO_SEM_RATEIO = `FROM cartao_fatura_item i ${FROM_CARTAO}
          LEFT JOIN ct_pagar P ON P.CODIGO = i.TITULO_ID
          LEFT JOIN (SELECT DISTINCT PAGAR_ID AS ID FROM ct_rateio WHERE PAGAR_ID > 0) com_rateio ON com_rateio.ID = i.TITULO_ID
         WHERE com_rateio.ID IS NULL AND (i.TITULO_ID IS NULL OR P.CODIGO IS NOT NULL)`;
const FROM_CARTAO_RATEIO = `FROM ct_rateio ra
          JOIN cartao_fatura_item i ON i.TITULO_ID = ra.PAGAR_ID
          JOIN ct_pagar P ON P.CODIGO = i.TITULO_ID ${FROM_CARTAO}
         WHERE ra.PAGAR_ID > 0`;

/** SQL dos itens do cartão somados pelo mês da data de cada um e pelo plano (só no regime de competência). */
function sqlSomaCartao(filtros, filiaisLista) {
	return `
        SELECT DATE_FORMAT(i.DATA, '%Y-%m') AS PERIODO, COALESCE(P.CENTRO_CUSTO, i.PLANO_ID) AS PLANO, SUM(IFNULL(P.VALOR, i.VALOR)) AS VALOR
          ${FROM_CARTAO_SEM_RATEIO}
           AND ${condicoesCartao(filtros, filiaisLista, false)}
         GROUP BY PERIODO, PLANO
        UNION ALL
        SELECT DATE_FORMAT(i.DATA, '%Y-%m') AS PERIODO, ra.PLANO_ID AS PLANO, SUM(IF(ra.VALOR > 0, ra.VALOR, P.VALOR)) AS VALOR
          ${FROM_CARTAO_RATEIO}
           AND ${condicoesCartao(filtros, filiaisLista, true)}
         GROUP BY PERIODO, PLANO`;
}

/** O banco desta empresa tem as tabelas do cartão corporativo? (guardado por empresa durante 10 minutos) */
const cacheCartao = new Map();
async function temCartao() {
	const chave = P();
	const guardado = cacheCartao.get(chave);
	if (guardado && Date.now() - guardado.em < 600000) return guardado.tem;
	const [r] = await consultarFin(`SELECT COUNT(*) AS qtd FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN ('cartao_fatura', 'cartao_fatura_item', 'cartao_corporativo')`,
		{ banco: `${P()}_financeiro` }).catch(() => [{ qtd: 0 }]);
	const tem = Number(r && r.qtd) === 3;
	cacheCartao.set(chave, { tem, em: Date.now() });
	return tem;
}
const usaCartao = async (filtros) => filtros.regime === 'competencia' && temCartao();

function substituicoes(filtros, filiaisLista, planoIds) {
	return {
		planos: planoIds.length ? planoIds : [-1],
		competencias: filtros.periodos.map(calculo.competenciaDoTitulo),
		inicio: `${filtros.periodos[0]}-01`,
		fim: calculo.ultimoDia(filtros.periodos[filtros.periodos.length - 1]),
		projetos: filtros.projetos && filtros.projetos.length ? filtros.projetos : [-1],
		centrosCusto: filtros.centrosCusto.length ? filtros.centrosCusto : [-1],
		atividades: filtros.atividades && filtros.atividades.length ? filtros.atividades : [-1],
		filiais: filiaisLista && filiaisLista.length ? filiaisLista : [-1],
	};
}

/** Saldo (receitas − despesas) por período e plano: Map periodo -> Map plano -> valor. */
async function somarTitulos(filtros, filiaisLista, planoIds) {
	const saldos = new Map();
	if (!planoIds.length) return saldos;
	const opcoes = substituicoes(filtros, filiaisLista, planoIds);
	const cartao = await usaCartao(filtros);
	const [pagar, receber, doCartao] = await Promise.all([
		consultarFin(sqlSomaTitulos('ct_pagar', 'PAGAR_ID', filtros, filiaisLista, { cartao }), opcoes),
		consultarFin(sqlSomaTitulos('ct_receb', 'RECEBER_ID', filtros, filiaisLista), opcoes),
		cartao ? consultarFin(sqlSomaCartao(filtros, filiaisLista), opcoes) : [],
	]);
	const somar = (linhas, sinal) => linhas.forEach((l) => {
		if (!l.PERIODO) return;
		if (!saldos.has(l.PERIODO)) saldos.set(l.PERIODO, new Map());
		const m = saldos.get(l.PERIODO);
		const plano = Number(l.PLANO);
		m.set(plano, (m.get(plano) || 0) + sinal * (parseFloat(l.VALOR) || 0));
	});
	somar(receber, 1);
	somar(pagar, -1);
	somar(doCartao, -1);
	return saldos;
}

/**
 * Juros, multas e descontos dos títulos baixados, por período: { 'AAAA-MM': { juros_pagos: 0, ... } }. Só consulta as
 * tabelas dos cálculos pedidos; vazio quando os filtros não deixam calcular (ajustes.motivoZerada).
 */
async function somarAjustes(filtros, filiaisLista, calculos) {
	const tabelas = ajustes.TABELAS.filter((t) => calculos.some((c) => ajustes.AJUSTES[c].tabela === t));
	if (!tabelas.length || ajustes.motivoZerada(filtros)) return {};
	const pagos = { ...filtros, situacao: 'pagos' };
	const porRateio = (filtros.projetos || []).length > 0 || filtros.centrosCusto.length > 0;
	const opcoes = substituicoes(filtros, filiaisLista, []);
	const partes = await Promise.all(tabelas.map((t) => consultarFin(ajustes.sqlSoma(t, {
		periodo: EXPR_PERIODO[filtros.regime], porRateio, condicoes: (rateio) => condicoes(pagos, filiaisLista, rateio, { semPlano: true }),
	}), opcoes)));
	return ajustes.juntar([].concat(...partes));
}

// ---------------------------------------------------------------------------------------------------------------
// Variáveis digitadas (dre_variavel_valor)

/** Valores digitados: variavel_id -> periodo -> valor. filial 0 = todas as empresas. */
async function valoresDigitados(modelo, periodos, filial) {
	const linhas = await consultarFin(`SELECT VARIAVEL_ID variavel, COMPETENCIA periodo, VALOR valor FROM ${FIN()}.dre_variavel_valor
		WHERE DRE_MODELO_ID = :modelo AND FILIAL = :filial AND COMPETENCIA IN (:periodos)`, { modelo, filial: filial || 0, periodos });
	const mapa = {};
	linhas.forEach((l) => {
		mapa[l.variavel] = mapa[l.variavel] || {};
		mapa[l.variavel][l.periodo] = parseFloat(l.valor) || 0;
	});
	return mapa;
}

/** O que a variável calcula: a coluna CALCULO (desde 26/11/2026) ou, nas antigas, o identificador. */
const calculoDe = (b) => String(b.variavel_calculo || b.variavel_identificador || '').trim().toLowerCase();
const variavelCalculada = (b) => b.variavel_origem === 'C' && CALCULADAS[calculoDe(b)];
/** Variável calculada com lista própria de transações (ignora "Gerar BI" e o filtro de transações da tela). */
const comListaPropria = (b) => variavelCalculada(b) && !ajustes.ehAjuste(calculoDe(b)) && b.variavel_transacoes_modo === 'L';

// ---------------------------------------------------------------------------------------------------------------
// Apuração

/** Lê os filtros com o regime padrão da empresa (Empresas > Parâmetros da empresa, "Regime padrão do DRE"). */
async function filtrosDaRequisicao(query) {
	return calculo.lerFiltros(query, { regimePadrao: await regimePadrao() });
}

async function regimePadrao() {
	try {
		const empresa = await require('../../utils/parametros_cliente').empresaDoLogin();
		if (!empresa) return 'competencia';
		const [linha] = await consultarPrincipal('SELECT dre_regime_padrao regime FROM empresa_parametros WHERE empresa_id = :e', { e: empresa.filial });
		return linha && calculo.REGIMES[linha.regime] ? linha.regime : 'competencia';
	} catch (e) {
		return 'competencia'; // banco sem a coluna (script_dre_revisao.sql não aplicado)
	}
}

/**
 * Apura o modelo: { modelo, filtros, periodos, base, linhas, cmv, avisos }.
 * Cada linha: ordem, nome, tipo, sinal, destaque, variaveis, editavel (tem variável digitada), valores/brutos/percentuais por
 * período, acumulado e % do acumulado.
 */
async function apurar(req, codigo, query) {
	const filtros = await filtrosDaRequisicao(query);
	const lista = await cmv.empresasDaApuracao(req, filtros.empresas);
	const modelo = await carregarModelo(codigo);
	const todosPlanos = await planos();
	const avisos = [];

	// Planos de cada bloco com contas (as contas escolhidas e as subcontas, sem contar duas vezes)
	const planosPorBloco = new Map();
	modelo.blocos.filter((b) => calculo.usaParte(b, 'contas')).forEach((b) => planosPorBloco.set(b.ordem, calculo.planosDoBloco(b.contas, todosPlanos)));
	const todosIds = [...new Set([].concat(...planosPorBloco.values()))];
	const saldos = await somarTitulos(filtros, lista, todosIds);

	// CMV, faturamento e frete saem da mesma consulta das notas: calcula uma vez para as variáveis que seguem o
	// "Gerar BI" (e o filtro de transações da tela) e uma vez por lista própria diferente
	const todasCalculadas = variaveisDoModelo(modelo).filter(variavelCalculada);
	const calculadas = todasCalculadas.filter((v) => !ajustes.ehAjuste(calculoDe(v)));
	// Juros, multas e descontos: dos títulos baixados, não das notas
	const deAjuste = todasCalculadas.filter((v) => ajustes.ehAjuste(calculoDe(v)));
	const valoresAjustes = await somarAjustes(filtros, lista, [...new Set(deAjuste.map(calculoDe))]);
	const zerada = deAjuste.length ? ajustes.motivoZerada(filtros) : null;
	if (zerada) avisos.push(`Variáveis zeradas (${[...new Set(deAjuste.map((v) => v.variavel_nome))].join(', ')}): ${zerada}.`);
	const custo = calculadas.some((b) => !comListaPropria(b)) ? await cmv.calcular(req, filtros) : null;
	const custosLista = new Map();
	const listas = [];
	const paresDaLista = new Map(); // variável → { chave, pares } da lista própria
	for (const b of calculadas.filter(comListaPropria)) {
		const transacoes = b.variavel_transacoes || [];
		const chave = transacoes.map((t) => `${t.filial}:${t.codigo}`).sort().join(',');
		if (!custosLista.has(chave)) custosLista.set(chave, await cmv.calcular(req, { ...filtros, transacoes }, { lista: true }));
		b.chave_lista = chave;
		if (!listas.some((l) => l.variavel === b.variavel_id)) {
			const r = custosLista.get(chave);
			paresDaLista.set(b.variavel_id, { chave, pares: transacoes });
			listas.push({ variavel: b.variavel_id, nome: b.variavel_nome, calculo: calculoDe(b), transacoes: r.transacoes, totais: r.totais, devolucoes_sem_origem: r.devolucoes_sem_origem || 0 });
		}
		const vazia = `A variável "${b.variavel_nome}" usa uma lista própria de transações, mas a lista está vazia; ela fica zerada.`;
		if (!transacoes.length && !avisos.includes(vazia)) avisos.push(vazia);
	}
	// Devoluções sem a nota de venda de origem: as variáveis com lista própria não sabem a qual venda pertencem
	const semOrigem = Math.max(0, ...listas.map((l) => l.devolucoes_sem_origem));
	if (semOrigem && filtros.descontarDevolucoes) {
		avisos.push(`${semOrigem} nota(s) de devolução do período não indicam a nota de venda devolvida e não foram abatidas nas variáveis com lista própria de transações (${listas.map((l) => l.nome).join(', ')}). Para abater, faça a devolução a partir da nota de venda ou use uma variável com a transação de devolução de venda na lista, subtraindo no modelo.`);
	}
	// A mesma devolução de venda em duas variáveis do mesmo cálculo: abatida numa (pela nota de venda de origem) e
	// somada na outra (a transação de devolução foi escolhida nela)
	if (filtros.descontarDevolucoes) {
		const datas = { inicio: `${filtros.periodos[0]}-01`, fim: calculo.ultimoDia(filtros.periodos[filtros.periodos.length - 1]) };
		for (const a of listas) {
			for (const b of listas) {
				const [la, lb] = [paresDaLista.get(a.variavel), paresDaLista.get(b.variavel)];
				if (a === b || la.chave === lb.chave || a.calculo !== b.calculo) continue;
				const notas = await cmv.devolucoesRepetidas({ vendas: la.pares, devolucoes: lb.pares, filiaisLista: lista, ...datas });
				if (notas) avisos.push(`${notas} nota(s) de devolução de venda do período entraram em duas variáveis: foram abatidas em "${a.nome}" (pela nota de venda de origem) e somadas em "${b.nome}" (pela transação de devolução). Se "${b.nome}" entra subtraindo no modelo, a devolução é descontada duas vezes: desmarque "Abater devoluções de venda" nas opções do DRE ou deixe a devolução em uma só das variáveis.`);
			}
		}
	}
	const digitados = await valoresDigitados(modelo.codigo, filtros.periodos, filtros.filial);

	// Valor da variável no período, antes da operação (+/-) e do sinal do bloco
	const valorDaVariavel = (v, p) => {
		if (!variavelCalculada(v)) return (digitados[v.variavel_id] || {})[p] || 0;
		if (ajustes.ehAjuste(calculoDe(v))) return (valoresAjustes[p] || {})[calculoDe(v)] || 0;
		const campo = cmv.CAMPO_DA_VARIAVEL[calculoDe(v)];
		const fonte = comListaPropria(v) ? custosLista.get(v.chave_lista) : custo;
		return fonte && fonte.periodos[p] && campo ? fonte.periodos[p][campo] : 0;
	};
	const brutosPorPeriodo = {};
	const contasPorPeriodo = {}; // só a parte das contas (composição do bloco misto)
	filtros.periodos.forEach((p) => {
		const brutos = {};
		contasPorPeriodo[p] = {};
		const doPeriodo = saldos.get(p) || new Map();
		modelo.blocos.forEach((b) => {
			if (b.tipo === 'formula') return;
			const contas = calculo.usaParte(b, 'contas') ? (planosPorBloco.get(b.ordem) || []).reduce((s, id) => s + (doPeriodo.get(id) || 0), 0) : 0;
			const variaveis = calculo.usaParte(b, 'variavel') ? b.variaveis.reduce((s, v) => s + (v.operador === '-' ? -1 : 1) * valorDaVariavel(v, p), 0) : 0;
			contasPorPeriodo[p][b.ordem] = Math.round(contas * 100) / 100;
			brutos[b.ordem] = Math.round((contas + variaveis) * 100) / 100;
		});
		brutosPorPeriodo[p] = brutos;
	});

	variaveisDoModelo(modelo).forEach((v) => {
		if (v.variavel_origem === 'C' && !variavelCalculada(v)) {
			const aviso = `A variável "${v.variavel_nome}" está marcada como calculada pelo sistema, mas o sistema não sabe calcular "${calculoDe(v) || v.variavel_identificador}"; ela fica zerada.`;
			if (!avisos.includes(aviso)) avisos.push(aviso);
		}
	});
	const variavelParaTela = (v) => ({
		codigo: v.variavel_id, identificador: v.variavel_identificador, nome: v.variavel_nome, origem: v.variavel_origem, ativo: v.variavel_ativo,
		calculo: variavelCalculada(v) ? calculoDe(v) : null, lista_propria: !!comListaPropria(v),
	});

	const { base, linhas } = calculo.montarLinhas(modelo.blocos, filtros.periodos, brutosPorPeriodo);
	// Bloco misto: quanto vem das contas, das variáveis e dos blocos da fórmula
	const contasBrutas = (l) => Object.fromEntries(filtros.periodos.map((p) => [p, contasPorPeriodo[p][l.ordem] || 0]));
	linhas.filter((l) => l.tipo === 'misto').forEach((l) => { l.composicao = calculo.comporMisto(l, linhas, filtros.periodos, contasBrutas(l)); });
	const temVariaveis = (l) => calculo.usaParte(l, 'variavel') && l.variaveis.length > 0;
	return {
		modelo: { codigo: modelo.codigo, nome: modelo.nome, descricao: modelo.descricao, ativo: modelo.ativo },
		filtros: { ...filtros, filiais: lista },
		// Nomes das empresas, projetos e centros de custo escolhidos (descrição dos filtros na exportação)
		rotulos: await rotulosDosFiltros(req, filtros),
		periodos: filtros.periodos,
		base,
		linhas: linhas.map((l) => ({
			ordem: l.ordem, nome: l.nome, tipo: l.tipo, sinal: l.sinal, destaque: l.destaque, base_percentual: l.base_percentual,
			formula: l.formula, contas: l.contas,
			// Contas do plano financeiro que compõem a linha, em árvore (só nos blocos com contas)
			arvore: calculo.usaParte(l, 'contas') ? calculo.arvoreDoBloco(l, todosPlanos, saldos, filtros.periodos, l.composicao ? l.composicao.totais : l.brutos, { exibirZeradas: filtros.exibirZeradas }) : null,
			// Variáveis do bloco, com o valor de cada uma antes da operação; "variavel" é a primeira (formato antigo)
			variaveis: calculo.usaParte(l, 'variavel') ? l.variaveis.map((v) => ({
				...variavelParaTela(v), operador: v.operador, editavel: !variavelCalculada(v),
				valores: Object.fromEntries(filtros.periodos.map((p) => [p, valorDaVariavel(v, p)])),
			})) : null,
			variavel: temVariaveis(l) ? variavelParaTela(l.variaveis[0]) : null,
			// Bloco misto: valor de cada parte e de cada bloco da fórmula (com o sinal), e as contas antes do sinal
			composicao: l.composicao ? { ...l.composicao, contas_brutas: contasBrutas(l) } : null,
			editavel: temVariaveis(l) && l.variaveis.some((v) => !variavelCalculada(v)),
			valores: l.valores, brutos: l.brutos, percentuais: l.percentuais, acumulado: l.acumulado, percentual_acumulado: l.percentual_acumulado,
		})),
		cmv: custo,
		// Variáveis calculadas com lista própria de transações: totais de cada uma (rodapé do DRE)
		cmv_listas: listas,
		avisos,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Títulos que compõem uma linha do DRE

/** SQL da lista de títulos (pagar e receber, com e sem rateio) de uma linha de contas. */
function sqlListaTitulos(filtros, filiaisLista, { cartao = false } = {}) {
	const valor = expressoesValor(filtros.regime);
	const opc = { semCartao: cartao && filtros.regime === 'competencia' };
	const parte = (tabela, colunaRateio, origem, pessoa, rateio) => `
        SELECT '${origem}' AS origem, P.CODIGO codigo, P.DOCUMENTO documento, P.PARCELA parcela, P.FILIAL filial,
               ${pessoa} pessoa, ${rateio ? 'ra.PLANO_ID' : 'P.CENTRO_CUSTO'} plano,
               P.VENCIMENTO vencimento, P.COMPETENCIA competencia, P.DATA_PGTO data_pagamento,
               P.VALOR valor, P.VALOR_PAGO valor_pago, P.JUROS juros, P.DESCONTO desconto,
               ${rateio ? valor.rateio : valor.titulo} considerado, ${rateio ? 1 : 0} rateio, ${EXPR_PERIODO[filtros.regime]} periodo
          FROM ${rateio ? `ct_rateio ra STRAIGHT_JOIN ${tabela} P ON P.CODIGO = ra.${colunaRateio}` : `${tabela} P
          LEFT JOIN (SELECT DISTINCT ${colunaRateio} AS ID FROM ct_rateio WHERE ${colunaRateio} > 0) com_rateio ON com_rateio.ID = P.CODIGO`}
         WHERE ${rateio ? `ra.${colunaRateio} > 0` : 'com_rateio.ID IS NULL'}
           AND ${condicoes(filtros, filiaisLista, rateio, origem === 'P' ? opc : {})}`;
	const fornecedor = `(SELECT COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL) FROM \`${P()}_publico\`.cad_forn f WHERE f.CODIGO = P.FORNECEDOR)`;
	const cliente = `(SELECT TRIM(c.NOME) FROM \`${P()}_publico\`.cad_clie c WHERE c.CODIGO = P.CLIENTE)`;
	return [
		parte('ct_receb', 'RECEBER_ID', 'R', cliente, false),
		parte('ct_receb', 'RECEBER_ID', 'R', cliente, true),
		parte('ct_pagar', 'PAGAR_ID', 'P', fornecedor, false),
		parte('ct_pagar', 'PAGAR_ID', 'P', fornecedor, true),
		...(opc.semCartao ? [parteCartao(false), parteCartao(true)] : []),
	].join('\n        UNION ALL');

	// Itens do cartão corporativo pela data de cada um (competência); estorno/crédito sem título aparece com código 0
	function parteCartao(rateio) {
		const quem = `COALESCE((SELECT COALESCE(NULLIF(TRIM(fo.NOME_FANTASIA), ''), fo.RAZAO_SOCIAL) FROM \`${P()}_publico\`.cad_forn fo WHERE fo.CODIGO = P.FORNECEDOR), CONVERT(cc.DESCRICAO USING latin1))`;
		return `
        SELECT 'P' AS origem, IFNULL(P.CODIGO, 0) codigo, COALESCE(P.DOCUMENTO, CONVERT(CONCAT('Cartao ', TRIM(cc.FINAL)) USING latin1)) documento, i.PARCELA parcela,
               cc.FILIAL filial, ${quem} pessoa, ${rateio ? 'ra.PLANO_ID' : 'COALESCE(P.CENTRO_CUSTO, i.PLANO_ID)'} plano,
               f.DATA_VENCIMENTO vencimento, DATE_FORMAT(i.DATA, '%m/%Y') competencia, tf.DATA_PGTO data_pagamento,
               IFNULL(P.VALOR, i.VALOR) valor, IF(${ITEM_PAGO}, IFNULL(P.VALOR, i.VALOR), 0) valor_pago, 0 juros, 0 desconto,
               ${rateio ? 'IF(ra.VALOR > 0, ra.VALOR, P.VALOR)' : 'IFNULL(P.VALOR, i.VALOR)'} considerado, ${rateio ? 1 : 0} rateio, DATE_FORMAT(i.DATA, '%Y-%m') periodo
          ${rateio ? FROM_CARTAO_RATEIO : FROM_CARTAO_SEM_RATEIO}
           AND ${condicoesCartao(filtros, filiaisLista, rateio)}`;
	}
}

/**
 * Títulos de uma linha de contas do DRE (bloco `ordem`), no período inteiro ou num mês (`periodo`), paginados.
 * { data, total, soma, planos } — soma é o valor considerado no DRE (receitas positivas, despesas negativas).
 */
async function titulos(req, codigo, query) {
	const filtros = await filtrosDaRequisicao(query);
	const periodo = calculo.anoMes(query.periodo);
	if (periodo) {
		if (!filtros.periodos.includes(periodo)) throw new ErroDre('invalido', 'O mês escolhido está fora do período do DRE.');
		filtros.periodos = [periodo];
	}
	const lista = await cmv.empresasDaApuracao(req, filtros.empresas);
	const modelo = await carregarModelo(codigo);
	const bloco = modelo.blocos.find((b) => b.ordem === Number(query.bloco));
	if (!bloco) throw new ErroDre('nao_encontrado', 'Linha do DRE não encontrada.');
	if (!calculo.usaParte(bloco, 'contas') || !bloco.contas.length) throw new ErroDre('invalido', 'Só as linhas com contas do plano financeiro têm títulos.');
	const todosPlanos = await planos();
	let ids = calculo.planosDoBloco(bloco.contas, todosPlanos);
	// Uma conta da árvore da linha: só ela e as subcontas dela (dentro do bloco)
	const planoId = parseInt(query.plano, 10);
	let contaEscolhida = null;
	if (planoId > 0) {
		contaEscolhida = todosPlanos.find((p) => Number(p.CODIGO) === planoId);
		if (!contaEscolhida || !ids.includes(planoId)) throw new ErroDre('invalido', 'Esta conta não faz parte da linha do DRE.');
		const cod = String(contaEscolhida.COD_CONTABIL || '');
		ids = ids.filter((id) => {
			const p = todosPlanos.find((x) => Number(x.CODIGO) === id);
			const c = String((p && p.COD_CONTABIL) || '');
			return id === planoId || (cod && c.startsWith(cod + '.'));
		});
	}
	const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 500);
	const offset = Math.max(parseInt(query.offset, 10) || 0, 0);
	const repl = { ...substituicoes(filtros, lista, ids), limit, offset };
	const uniao = sqlListaTitulos(filtros, lista, { cartao: await usaCartao(filtros) });
	const [[resumo], data] = await Promise.all([
		consultarFin(`SELECT COUNT(*) total, IFNULL(SUM(IF(t.origem = 'R', 1, -1) * t.considerado), 0) soma FROM (${uniao}) t`, repl),
		consultarFin(`SELECT t.* FROM (${uniao}) t ORDER BY t.periodo, t.origem DESC, t.vencimento, t.codigo LIMIT :limit OFFSET :offset`, repl),
	]);
	const porCodigo = new Map(todosPlanos.map((p) => [Number(p.CODIGO), p]));
	const dataIso = (d) => (d && String(d) > '1900-01-01' ? String(d).slice(0, 10) : '');
	return {
		total: Number(resumo.total) || 0,
		soma: Math.round((parseFloat(resumo.soma) || 0) * 100) / 100,
		bloco: { ordem: bloco.ordem, nome: bloco.nome, tipo: bloco.tipo },
		conta: contaEscolhida ? { codigo: Number(contaEscolhida.CODIGO), cod_contabil: contaEscolhida.COD_CONTABIL, nome: contaEscolhida.NOME } : null,
		planos: (contaEscolhida ? [planoId] : bloco.contas).map((id) => porCodigo.get(id)).filter(Boolean).map((p) => ({ codigo: Number(p.CODIGO), cod_contabil: p.COD_CONTABIL, nome: p.NOME })),
		// Contas escolhidas e subcontas (para abrir Contas a pagar/receber já filtradas pelo plano)
		planos_todos: ids.map((id) => porCodigo.get(id)).filter(Boolean).map((p) => ({ codigo: Number(p.CODIGO), rotulo: `${p.COD_CONTABIL} - ${p.NOME}` })),
		filtros: { regime: filtros.regime, situacao: filtros.situacao, de: filtros.periodos[0], ate: filtros.periodos[filtros.periodos.length - 1], filial: filtros.filial, empresas: filtros.empresas, projetos: filtros.projetos },
		data: data.map((t) => {
			const plano = porCodigo.get(Number(t.plano));
			return {
				origem: t.origem, codigo: Number(t.codigo), documento: t.documento || '', parcela: t.parcela, filial: Number(t.filial),
				pessoa: t.pessoa || '', plano: plano ? `${plano.COD_CONTABIL} - ${plano.NOME}` : String(t.plano),
				vencimento: dataIso(t.vencimento), competencia: t.competencia || '', data_pagamento: dataIso(t.data_pagamento),
				valor: parseFloat(t.valor) || 0, valor_pago: parseFloat(t.valor_pago) || 0, juros: parseFloat(t.juros) || 0, desconto: parseFloat(t.desconto) || 0,
				considerado: Math.round((t.origem === 'R' ? 1 : -1) * (parseFloat(t.considerado) || 0) * 100) / 100, rateio: Number(t.rateio) === 1,
			};
		}),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Gravação dos valores digitados

/**
 * Grava os valores digitados das variáveis do modelo: body { filial, valores: [{ variavel_id, periodo, valor }] }.
 * Devolve [{ antes, depois, chave }] para a auditoria. Só variáveis digitadas que estão no modelo.
 */
async function gravarValores(req, codigo, body) {
	const modelo = await carregarModelo(codigo);
	const filial = parseInt(body && body.filial, 10) > 0 ? parseInt(body.filial, 10) : 0;
	if (filial && !await filiais.liberada(req, filial)) throw new ErroDre('proibido', `A empresa ${filial} não está liberada para você.`);
	const permitidas = new Map(variaveisDoModelo(modelo).filter((v) => !variavelCalculada(v)).map((v) => [Number(v.variavel_id), v]));
	const problemas = [];
	const itens = [];
	(Array.isArray(body && body.valores) ? body.valores : []).forEach((v) => {
		const variavel = Number(v && v.variavel_id);
		const periodo = calculo.anoMes(v && v.periodo);
		const valor = Number(String(v && v.valor).replace(',', '.'));
		if (!permitidas.has(variavel)) problemas.push(`A variável ${variavel} não é digitada neste modelo.`);
		else if (!periodo) problemas.push('Mês inválido.');
		else if (!Number.isFinite(valor) || Math.abs(valor) > 999999999999) problemas.push(`Valor inválido para "${permitidas.get(variavel).variavel_nome}" em ${periodo}.`);
		else itens.push({ variavel, periodo, valor: Math.round(valor * 100) / 100 });
	});
	if (problemas.length) throw new ErroDre('invalido', [...new Set(problemas)].join(' '), { erros: problemas });
	if (itens.length > 500) throw new ErroDre('invalido', 'Grave até 500 valores por vez.');

	const alteracoes = [];
	const usuario = Number(req.userId) || 0;
	for (const item of itens) {
		const [atual] = await consultarFin(`SELECT CODIGO codigo, VALOR valor FROM ${FIN()}.dre_variavel_valor
			WHERE DRE_MODELO_ID = :m AND VARIAVEL_ID = :v AND COMPETENCIA = :p AND FILIAL = :f`, { m: modelo.codigo, v: item.variavel, p: item.periodo, f: filial });
		const antes = atual ? Math.round(parseFloat(atual.valor) * 100) / 100 : null;
		if (antes === item.valor) continue;
		if (atual) {
			await financeiro.query(`UPDATE ${FIN()}.dre_variavel_valor SET VALOR = :valor, USUARIO_ID = :u, DATA_ALTERACAO = NOW() WHERE CODIGO = :c`,
				{ replacements: { valor: item.valor, u: usuario, c: atual.codigo } });
		} else {
			await financeiro.query(`INSERT INTO ${FIN()}.dre_variavel_valor (DRE_MODELO_ID, VARIAVEL_ID, COMPETENCIA, FILIAL, VALOR, USUARIO_ID, DATA_ALTERACAO)
				VALUES (:m, :v, :p, :f, :valor, :u, NOW())`, { replacements: { m: modelo.codigo, v: item.variavel, p: item.periodo, f: filial, valor: item.valor, u: usuario } });
		}
		const [gravado] = await consultarFin(`SELECT CODIGO codigo FROM ${FIN()}.dre_variavel_valor WHERE DRE_MODELO_ID = :m AND VARIAVEL_ID = :v AND COMPETENCIA = :p AND FILIAL = :f`,
			{ m: modelo.codigo, v: item.variavel, p: item.periodo, f: filial });
		const bloco = permitidas.get(item.variavel);
		const descricao = `${modelo.nome} · ${bloco.variavel_nome} · ${item.periodo.slice(5, 7)}/${item.periodo.slice(0, 4)} · ${filial ? `empresa ${filial}` : 'todas as empresas'}`;
		alteracoes.push({ registroId: gravado ? gravado.codigo : 0, descricao, antes: antes === null ? null : { valor: antes, descricao }, depois: { valor: item.valor, descricao } });
	}
	return { modelo, alteracoes, gravados: alteracoes.length };
}

// ---------------------------------------------------------------------------------------------------------------
// Opções da tela

/** Nomes dos filtros escolhidos: { empresas: ['1 - Matriz'], projetos: [...], centros_custo: [...] }. */
async function rotulosDosFiltros(req, filtros) {
	const detalhe = await require('./dre_filtros_padrao').detalhar(req, { empresas: filtros.empresas, projetos: filtros.projetos, centros_custo: filtros.centrosCusto });
	const texto = (lista) => lista.map((i) => `${i.codigo} - ${i.nome}`);
	return { empresas: texto(detalhe.empresas), projetos: texto(detalhe.projetos), centros_custo: texto(detalhe.centros_custo) };
}

/** Empresas liberadas ao usuário, com o nome conforme o parâmetro "Nome das empresas nas listas". */
async function empresasLiberadas(req) {
	const lista = await filiais.permitidas(req);
	let exibir = 'Z';
	try {
		const [p] = await consultarPrincipal('SELECT EXIBIR_NOME_FILIAL e FROM parametros LIMIT 1', {});
		if (p && ['R', 'F', 'Z'].includes(String(p.e || '').toUpperCase())) exibir = String(p.e).toUpperCase();
	} catch (e) { /* base sem a coluna: nome reduzido, como o desktop */ }
	const coluna = { R: 'RAZAO_SOCIAL', F: 'NOME_FANTASIA', Z: 'NOME_REDUZ' }[exibir];
	const filtro = lista === null ? '' : `WHERE FILIAL IN (${lista.length ? lista.join(',') : '-1'})`;
	const empresas = await consultarPrincipal(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(${coluna}), ''), NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome,
		COALESCE(ATIVO, 'S') ativo FROM empresas ${filtro} ORDER BY FILIAL`, {});
	return { lista, empresas, todas_liberadas: lista === null };
}

/** Empresas liberadas, transações de venda e regime padrão. */
async function opcoes(req) {
	const { lista, empresas } = await empresasLiberadas(req);
	const transacoes = await cmv.transacoesDeVenda(lista);
	return {
		empresas,
		todas_liberadas: lista === null,
		transacoes: transacoes.map((t) => ({ valor: `${t.filial}:${t.codigo}`, filial: Number(t.filial), codigo: Number(t.codigo), nome: t.nome })),
		regime_padrao: await regimePadrao(),
		regimes: calculo.REGIMES,
		situacoes: calculo.SITUACOES,
		custos: calculo.CUSTOS,
		max_meses: calculo.MAX_MESES,
	};
}

module.exports = {
	CALCULADAS, NOMES_CALCULADAS, ErroDre, planos, carregarModelo, sqlSomaTitulos, sqlListaTitulos, somarTitulos, somarAjustes, apurar, titulos, sqlSomaCartao,
	gravarValores, opcoes, empresasLiberadas, rotulosDosFiltros, valoresDigitados, regimePadrao, expressoesValor, substituicoes, usaCartao,
};
