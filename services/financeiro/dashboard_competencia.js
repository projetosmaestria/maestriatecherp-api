const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const db_financeiro = require('../../databases/sq_financeiro');

/*
 * Dashboard de competência (e DRE / dashboard anual, que usam o mesmo cálculo).
 *
 * Os lançamentos de contas a pagar (despesas) e a receber (receitas) vêm já somados por mês e plano
 * financeiro, em uma consulta por tabela para todos os meses pedidos. Antes eram trazidos linha a linha,
 * um mês por requisição (o dashboard anual disparava 12 em paralelo), e em bases grandes cada mês
 * passava de 1 minuto: o pool de conexões esgotava ("Operation timeout") e os meses que falhavam
 * apareciam zerados.
 *
 * Cuidados com o plano de execução (MySQL 5.6, bases com centenas de milhares de títulos):
 * - `IFNULL(AGRUP_DESTINO, 0) = 0` em vez de `AGRUP_DESTINO IS NULL OR = 0`: com a forma antiga o MySQL
 *   usava o índice AGRUP_DESTINO, que casa com quase toda a tabela, e lia título a título fora de ordem
 *   (126 s para um mês de ct_receb na eletran2015, contra ~1,5 s lendo a tabela direto);
 * - `FILIAL + 0` pelo mesmo motivo (o índice FILIAL tem 4 ou 5 valores distintos);
 * - o valor pago do rateio (mv_conta_rateio) não entra no cálculo e não é mais lido: a junção duplicava
 *   o rateio a receber quando ele tinha mais de uma baixa; no regime de caixa o rateio leva a parte proporcional
 *   do valor pago do título.
 */

const MESES = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];

class ErroParametro extends Error {}

function listaDeInteiros(valor) {
    if (valor === undefined || valor === null || valor === '') return [];
    const partes = Array.isArray(valor) ? valor : String(valor).split(',');
    return partes.map((c) => parseInt(String(c).trim(), 10)).filter((c) => !isNaN(c));
}

function mesValido(valor) {
    const numero = parseInt(valor, 10);
    if (isNaN(numero) || numero < 1 || numero > 12) return null;
    return String(numero).padStart(2, '0');
}

/**
 * Lê os filtros da querystring. `meses` (lista separada por vírgula) vale no dashboard anual; sem ela,
 * `mes` é obrigatório (dashboard do mês e DRE). Sem nenhum dos dois no anual, vale o ano inteiro.
 */
function lerFiltros(query, { anual = false } = {}) {
    const ano = String(query.ano || '').trim();
    if (!/^\d{4}$/.test(ano)) {
        throw new ErroParametro(anual ? 'Parâmetro ano é obrigatório' : 'Parâmetros mês e ano são obrigatórios');
    }

    let meses;
    if (anual) {
        const pedidos = query.meses !== undefined && query.meses !== '' ? listaDeInteiros(query.meses).map(mesValido) : MESES;
        if (pedidos.some((m) => !m)) throw new ErroParametro('Parâmetro meses inválido (use números de 1 a 12)');
        meses = [...new Set(pedidos)].sort();
        if (meses.length === 0) meses = MESES;
    } else {
        const mes = mesValido(query.mes);
        if (!mes) throw new ErroParametro('Parâmetros mês e ano são obrigatórios');
        meses = [mes];
    }

    const projeto = parseInt(query.projeto, 10);
    const filial = parseInt(query.filial, 10);

    return {
        ano,
        meses,
        filial: isNaN(filial) ? null : filial,
        projeto: isNaN(projeto) ? null : projeto,
        centrosCusto: listaDeInteiros(query.centro_custo),
        todosPlanos: query.todos_planos === 'S',
        porPagamento: query.competencia_pagamento === 'S',
    };
}

class ErroAcesso extends Error {}

/**
 * Filiais consideradas (null = todas): as liberadas para o usuário em Colaboradores > Liberação de filial
 * (supervisor e acesso restrito: todas). Filial escolhida que não está liberada é recusada (403).
 */
async function filiaisPermitidas(req, filial) {
    const filiais = require('../../utils/filiais_usuario');
    if (filial) {
        if (!await filiais.liberada(req, filial)) throw new ErroAcesso(`A empresa ${filial} não está liberada para você. Peça a liberação em Colaboradores &gt; Liberação de filial.`);
        return null; // o filtro da própria filial já restringe
    }
    const lista = await filiais.permitidas(req);
    if (lista === null) return null;
    return lista.length > 0 ? lista : [-1]; // sem nenhuma filial liberada não vê nada
}

function ultimoDiaDoMes(ano, mes) {
    const dia = new Date(Date.UTC(Number(ano), Number(mes), 0)).getUTCDate();
    return `${ano}-${mes}-${String(dia).padStart(2, '0')}`;
}

/**
 * SQL de uma tabela de títulos (ct_pagar ou ct_receb) somado por mês e plano.
 *
 * Título com rateio conta pelo rateio (plano, centro de custo e projeto de cada linha de ct_rateio, valor
 * do rateio ou, sem valor, o do título); sem rateio, pelo próprio título. Em vez de `ct_receb LEFT JOIN
 * ct_rateio`, são duas partes (UNION ALL): os títulos sem rateio e os rateios ligados ao título pela chave
 * primária. Muitas bases não têm índice em ct_rateio.RECEBER_ID/PAGAR_ID (scripts_banco/script_contas_receber.sql)
 * e, sem ele, a junção comparava cada título do ano com todos os rateios (na dp, 434 mil títulos × 28 mil
 * rateios: a consulta passava de 5 minutos; assim leva ~3 s). Uma mesma chave mês/plano pode vir das
 * duas partes: porMesEPlano soma.
 */
function sqlTitulos(tabela, colunaRateio, filtros, filiais) {
    const mes = filtros.porPagamento ? "DATE_FORMAT(P.DATA_PGTO, '%m')" : 'LEFT(P.COMPETENCIA, 2)';
    const doTitulo = [
        'P.CODIGO <> 0',
        'IFNULL(P.AGRUP_DESTINO, 0) = 0',
        filtros.porPagamento ? 'P.DATA_PGTO BETWEEN :dataInicial AND :dataFinal' : 'P.COMPETENCIA IN (:competencias)',
    ];
    if (filtros.filial) doTitulo.push('P.FILIAL + 0 = :filial');
    else if (filiais) doTitulo.push('P.FILIAL + 0 IN (:filiais)');

    // Plano, projeto e centro de custo: do título (sem rateio) ou do rateio
    const vinculos = (plano, projeto, centro) => [
        `${plano} IN (:planos)`,
        ...(filtros.projeto ? [`${projeto} = :projeto`] : []),
        ...(filtros.centrosCusto.length > 0 ? [`${centro} IN (:centrosCusto)`] : []),
    ];
    const onde = (lista) => lista.join('\n           AND ');
    // Regime de caixa (data de pagamento): o valor pago (com juros e descontos), como o SAX desktop; o rateio
    // leva a parte proporcional do valor pago
    const doRateio = 'IF(ra.VALOR > 0, ra.VALOR, P.VALOR)';
    const valorTitulo = filtros.porPagamento ? 'P.VALOR_PAGO' : 'P.VALOR';
    const valorRateio = filtros.porPagamento ? `IF(P.VALOR > 0, ${doRateio} * P.VALOR_PAGO / P.VALOR, 0)` : doRateio;

    return `
        SELECT ${mes} AS MES, P.CENTRO_CUSTO AS PLANO, SUM(${valorTitulo}) AS VALOR
          FROM ${tabela} P
          LEFT JOIN (SELECT DISTINCT ${colunaRateio} AS ID FROM ct_rateio WHERE ${colunaRateio} > 0) com_rateio ON com_rateio.ID = P.CODIGO
         WHERE com_rateio.ID IS NULL
           AND ${onde([...doTitulo, ...vinculos('P.CENTRO_CUSTO', 'P.ID_PROJETO', 'P.DEPART')])}
         GROUP BY MES, PLANO
        UNION ALL
        SELECT ${mes} AS MES, ra.PLANO_ID AS PLANO, SUM(${valorRateio}) AS VALOR
          FROM ct_rateio ra
          STRAIGHT_JOIN ${tabela} P ON P.CODIGO = ra.${colunaRateio}
         WHERE ra.${colunaRateio} > 0
           AND ${onde([...doTitulo, ...vinculos('ra.PLANO_ID', 'ra.PROJETO_ID', 'ra.CENTROCUSTO_ID')])}
         GROUP BY MES, PLANO`;
}

async function buscarPlanos(todosPlanos) {
    return db_principal.query(
        `SELECT PL.CODIGO, PL.COD_CONTABIL, PL.NOME, PL.TIPO, PL.RECEITA_DESPESA
           FROM plano_financeiro PL
          WHERE PL.ATIVO = 'S'
            AND PL.TIPO IN ('T', 'O')
            ${todosPlanos ? '' : "AND PL.TOTAL_RESULT = 'S'"}
          ORDER BY PL.COD_CONTABIL`,
        { type: QueryTypes.SELECT }
    );
}

/** Mapa mês → (plano → valor) a partir das linhas somadas. */
function porMesEPlano(linhas) {
    const mapa = new Map();
    linhas.forEach((linha) => {
        if (!linha.MES) return;
        const mes = String(linha.MES).padStart(2, '0');
        if (!mapa.has(mes)) mapa.set(mes, new Map());
        const valores = mapa.get(mes);
        const plano = parseInt(linha.PLANO, 10);
        valores.set(plano, (valores.get(plano) || 0) + (parseFloat(linha.VALOR) || 0));
    });
    return mapa;
}

/**
 * Soma pagar e receber de todos os meses dos filtros: { despesas, receitas } como mês → (plano → valor).
 */
async function somarTitulos(filtros, filiais, planoIds) {
    const replacements = {
        planos: planoIds,
        competencias: filtros.meses.map((m) => `${m}/${filtros.ano}`),
        dataInicial: `${filtros.ano}-${filtros.meses[0]}-01`,
        dataFinal: ultimoDiaDoMes(filtros.ano, filtros.meses[filtros.meses.length - 1]),
        projeto: filtros.projeto,
        centrosCusto: filtros.centrosCusto.length > 0 ? filtros.centrosCusto : [-1],
        filial: filtros.filial,
        filiais: filiais || [-1],
    };
    const opcoes = { replacements, type: QueryTypes.SELECT };

    const [despesas, receitas] = await Promise.all([
        db_financeiro.query(sqlTitulos('ct_pagar', 'PAGAR_ID', filtros, filiais), opcoes),
        db_financeiro.query(sqlTitulos('ct_receb', 'RECEBER_ID', filtros, filiais), opcoes),
    ]);
    return { despesas: porMesEPlano(despesas), receitas: porMesEPlano(receitas) };
}

function codigoContabil(plano) {
    return String(plano.COD_CONTABIL || '');
}

/** Hierarquia dos planos (calculada uma vez e usada em todos os meses). */
function prepararPlanos(planos) {
    const codigos = new Set(planos.map(codigoContabil));
    const filhos = new Map(planos.map((p) => [codigoContabil(p), []]));

    planos.forEach((plano) => {
        const partes = codigoContabil(plano).split('.');
        if (partes.length > 1) {
            partes.pop();
            const pai = partes.join('.');
            if (filhos.has(pai)) filhos.get(pai).push(codigoContabil(plano));
        }
    });

    // Filhos antes dos pais: o saldo de um pai soma o dos filhos diretos já acumulados
    const ordemDeSoma = [...filhos.keys()].sort((a, b) => b.split('.').length - a.split('.').length);

    // Totais dos cards: só planos sem nenhum descendente na lista
    const lista = [...codigos];
    const folhas = new Set(lista.filter((c) => !lista.some((outro) => outro.startsWith(c + '.'))));

    return { planos, filhos, ordemDeSoma, folhas };
}

function ehCancelamento(plano) {
    const nome = plano.NOME ? plano.NOME.toLowerCase() : '';
    return nome.includes('cancelamento') || nome.includes('devoluç');
}

/**
 * Monta a resposta de um mês: planos com saldo (receitas − despesas, pais somando os filhos, folhas
 * zeradas ocultas) e os totais de receitas e despesas dos cards.
 */
function montarMes(estrutura, despesasPorPlano, receitasPorPlano, competencia) {
    const despesas = despesasPorPlano || new Map();
    const receitas = receitasPorPlano || new Map();

    const planosComSaldos = estrutura.planos.map((original) => {
        const plano = { ...original };
        const totalDespesa = despesas.get(plano.CODIGO) || 0;
        const totalReceita = receitas.get(plano.CODIGO) || 0;
        let saldo = totalReceita - totalDespesa;

        // Cancelamentos/devoluções são sempre despesa (negativo)
        if (ehCancelamento(plano)) {
            saldo = -Math.abs(saldo);
            plano.RECEITA_DESPESA = 'D';
            plano.is_cancelamento = true;
        }

        return {
            ...plano,
            saldo: saldo.toFixed(2),
            totalReceita: totalReceita.toFixed(2),
            totalDespesa: totalDespesa.toFixed(2),
        };
    });

    const saldos = new Map(planosComSaldos.map((p) => [codigoContabil(p), parseFloat(p.saldo)]));
    estrutura.ordemDeSoma.forEach((codigo) => {
        (estrutura.filhos.get(codigo) || []).forEach((filho) => {
            saldos.set(codigo, (saldos.get(codigo) || 0) + (saldos.get(filho) || 0));
        });
    });

    const planos = planosComSaldos
        .filter((plano) => {
            const codigo = codigoContabil(plano);
            return Math.abs(saldos.get(codigo) || 0) > 0.01 || (estrutura.filhos.get(codigo) || []).length > 0;
        })
        .map((plano) => {
            const saldo = saldos.get(codigoContabil(plano)) || 0;
            return {
                ...plano,
                saldo: saldo.toFixed(2),
                totalReceita: (saldo > 0 ? saldo : 0).toFixed(2),
                totalDespesa: (saldo < 0 ? Math.abs(saldo) : 0).toFixed(2),
            };
        });

    let totalReceitas = 0;
    let totalDespesas = 0;
    planosComSaldos.forEach((plano) => {
        if (!estrutura.folhas.has(codigoContabil(plano))) return;
        const saldo = parseFloat(plano.saldo);
        if (plano.RECEITA_DESPESA === 'R' || plano.is_cancelamento) {
            totalReceitas += saldo; // cancelamento é negativo e abate da receita
        } else if (plano.RECEITA_DESPESA === 'D') {
            totalDespesas += saldo; // despesas já são negativas
        } else if (saldo > 0) {
            totalReceitas += saldo;
        } else if (saldo < 0) {
            totalDespesas += saldo;
        }
    });

    return {
        planos,
        competencia,
        totalReceitas: totalReceitas.toFixed(2),
        totalDespesas: totalDespesas.toFixed(2),
    };
}

/**
 * Calcula o dashboard de cada mês dos filtros. Devolve [{ mes, competencia, planos, totalReceitas, totalDespesas }].
 */
async function calcular(filtros, req) {
    const filiais = await filiaisPermitidas(req, filtros.filial);
    const planos = await buscarPlanos(filtros.todosPlanos);

    if (planos.length === 0) {
        return filtros.meses.map((mes) => ({
            mes,
            competencia: `${mes}/${filtros.ano}`,
            planos: [],
            totalReceitas: 0,
            totalDespesas: 0,
        }));
    }

    const { despesas, receitas } = await somarTitulos(filtros, filiais, planos.map((p) => p.CODIGO));
    const estrutura = prepararPlanos(planos);

    return filtros.meses.map((mes) => ({
        mes,
        ...montarMes(estrutura, despesas.get(mes), receitas.get(mes), `${mes}/${filtros.ano}`),
    }));
}

module.exports = { MESES, ErroParametro, ErroAcesso, filiaisPermitidas, lerFiltros, calcular, sqlTitulos, porMesEPlano, prepararPlanos, montarMes, ultimoDiaDoMes };
