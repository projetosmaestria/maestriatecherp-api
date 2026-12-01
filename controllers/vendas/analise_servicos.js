const { comum } = require('./painel_vendas');
const { contexto } = require('./lucratividade_vendas');
const dev = require('./devolucoes_bi');

const { condicoes, consultar, iso, n, r2, pri, pub, mesAnterior, anoAnterior, comparar, comparativoAnual } = comum;

/*
 * CRM e BI > Vendas e Faturamento > Serviços (SAX Web).
 *
 *   GET /analise_servicos?data_inicial=&data_final=&filial=&escopo=&vendedor=&cliente=&servico=&grupo=&pareto=80
 *   GET /analise_servicos/opcoes?escopo=     (vendedores do escopo, serviços e grupos para os filtros)
 *
 * Serviços faturados: itens de mvto_servicos (não cancelados) das notas (cad_nf, CHAVE_MVTO = CODIGO) não canceladas
 * de transações com "Gerar BI" — as mesmas notas do painel de vendas. Valor do serviço = TOTAL - VALOR_DESCONTO do
 * item (como o relatório de venda/custo/lucro de serviços do desktop), sem impostos retidos. Quantidade = soma da
 * QUANTIDADE dos itens; ticket médio = faturamento ÷ notas com serviço. Cliente novo: a primeira nota com serviço
 * dele é do período. Lucro/margem: valor menos QUANTIDADE × CUSTO_MEDIO do item, só quando o período tem itens com
 * custo (muitas empresas não cadastram custo de serviço) e com a permissão 394.04.
 * Comparações: mesmo período do mês anterior e do ano anterior.
 * Devoluções de venda do período (devolucoes_bi.js: transação D/E, na data da devolução, como o relatório de
 * venda/custo/lucro de serviços do desktop) subtraem valor, quantidade e custo; notas, clientes e "novos" contam só
 * as vendas; o total devolvido vem em indicadores.devolucoes.
 * Serviços recorrentes: o mesmo serviço faturado para o mesmo cliente em pelo menos 3 dos 6 meses até o fim do
 * período (mensalidades, contratos, locações); mensalidade = valor na janela ÷ meses faturados.
 *
 * Permissões 394 (Dashboard de Vendas): .01 Acessar; .02/.03 ampliam o escopo; .04 lucro e margem; sem .05 o período
 * é o mês atual. Empresas: só as liberadas para o usuário (supervisor e acesso restrito: todas).
 */

const LIMITE_B = 95;
const JANELA_RECORRENCIA = 6;
const MESES_RECORRENCIA = 3;
const VALOR_BRUTO = '(ms.TOTAL - ms.VALOR_DESCONTO)';
// Venda soma, devolução de venda subtrai
const VALOR = dev.assinado(VALOR_BRUTO);
const QTD = dev.assinado('ms.QUANTIDADE');
const CUSTO = dev.assinado('(ms.QUANTIDADE * ms.CUSTO_MEDIO)');
const NOTA_VENDA = dev.soVenda('nf.CODIGO');
const CLIENTE_VENDA = dev.soVenda('nf.CODIGO_CLI_FOR');
const NOME_CLIENTE = "IFNULL(NULLIF(TRIM(c.APELIDO), ''), NULLIF(TRIM(c.NOME), ''))";
const p2 = (x) => String(x).padStart(2, '0');

/** Filtros da tela (vendedor, cliente, serviço e grupo) nos replacements; devolve o trecho do WHERE. */
function filtros(ctx, q) {
    const r = ctx.replacements;
    const partes = [];
    const numero = (campo, coluna) => {
        if (q[campo] === undefined || q[campo] === '' || isNaN(Number(q[campo]))) return;
        r[campo] = n(q[campo]);
        partes.push(`${coluna} = :${campo}`);
    };
    numero('vendedor', 'IFNULL(vn.VENDEDOR, 0)');
    numero('cliente', 'nf.CODIGO_CLI_FOR');
    numero('servico', 'ms.SERVICO');
    numero('grupo', 'IFNULL(s.GRUPO, 0)');
    return partes.length ? ` AND ${partes.join(' AND ')}` : '';
}

/** FROM/WHERE dos itens de serviço faturados no período :ini–:fim, com o escopo, as empresas e os filtros. */
const DE = (ctx) => `
      FROM ${pri()}.cad_nf nf
      JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND ${dev.TRANSACAO()}
      JOIN ${pri()}.mvto_servicos ms ON ms.CHAVE_MVTO = nf.CODIGO AND IFNULL(ms.CANCELADA, 'N') <> 'S'
      LEFT JOIN ${pri()}.vend_nf vn ON vn.COD_NF = nf.CODIGO AND vn.SEQ = 1
      LEFT JOIN ${pub()}.cad_serv s ON s.CODIGO = ms.SERVICO
     WHERE nf.DATA_EMISSAO BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'
       ${condicoes(ctx, 'vn.VENDEDOR', 'nf.FILIAL')}${ctx.filtros}`;

/** Indicadores de um período. */
async function indicadores(ctx, ini, fim) {
    const r = { ...ctx.replacements, ini, fim };
    const [[a], [novos]] = await Promise.all([
        consultar(`
            SELECT COUNT(DISTINCT ${NOTA_VENDA}) AS notas, IFNULL(SUM(${VALOR}), 0) AS faturado, IFNULL(SUM(${QTD}), 0) AS quantidade,
                   IFNULL(SUM(${dev.DEVOLUCAO()} = 0), 0) AS itens, COUNT(DISTINCT ${CLIENTE_VENDA}) AS clientes,
                   COUNT(DISTINCT ${dev.soVenda('ms.SERVICO')}) AS servicos,
                   IFNULL(SUM(${CUSTO}), 0) AS custo, IFNULL(SUM(ms.CUSTO_MEDIO > 0), 0) AS com_custo,
                   ${dev.camposDevolucao({ valor: VALOR_BRUTO, quantidade: 'ms.QUANTIDADE' })}
            ${DE(ctx)}`, r),
        // Primeira nota com serviço do cliente dentro do período (em qualquer empresa e vendedor)
        consultar(`
            SELECT COUNT(*) AS novos
              FROM (SELECT DISTINCT nf.CLI_FOR AS cf, nf.CODIGO_CLI_FOR AS cli ${DE(ctx)} AND NOT ${dev.DEVOLUCAO()}) x
             WHERE NOT EXISTS (
                   SELECT 1 FROM ${pri()}.cad_nf a
                     JOIN ${pri()}.transacoes ta ON ta.CODIGO = a.TRANSACAO AND ta.FILIAL = a.FILIAL AND ta.GERAR_BI = 'S'
                     JOIN ${pri()}.mvto_servicos ma ON ma.CHAVE_MVTO = a.CODIGO AND IFNULL(ma.CANCELADA, 'N') <> 'S'
                    WHERE a.CLI_FOR = x.cf AND a.CODIGO_CLI_FOR = x.cli AND a.DATA_EMISSAO < :ini AND IFNULL(a.CANCELADA, 'N') <> 'S')`, r),
    ]);
    const res = {
        faturado: r2(a.faturado), notas: n(a.notas), quantidade: r2(a.quantidade), itens: n(a.itens), clientes: n(a.clientes),
        servicos: n(a.servicos), novos: n(novos.novos), com_custo: n(a.com_custo), devolucoes: dev.resumoDevolucao(a),
    };
    res.recorrentes = res.clientes - res.novos;
    res.ticket = res.notas ? r2(res.faturado / res.notas) : 0;
    res.ticket_cliente = res.clientes ? r2(res.faturado / res.clientes) : 0;
    res.recompra = res.clientes ? r2((res.recorrentes / res.clientes) * 100) : 0;
    if (ctx.financeiro && res.com_custo) {
        res.lucro = r2(res.faturado - n(a.custo));
        res.margem = res.faturado ? r2((res.lucro / res.faturado) * 100) : 0;
    } else {
        res.lucro = null;
        res.margem = null;
    }
    return res;
}

/** Ranking de clientes (Pareto/ABC) com a posição no mesmo período do ano anterior. */
async function clientes(ctx, pareto, iniAno, fimAno) {
    const r = ctx.replacements;
    const agrupado = `SELECT nf.CODIGO_CLI_FOR AS cliente, SUM(${VALOR}) AS faturado, COUNT(DISTINCT ${NOTA_VENDA}) AS notas,
                             SUM(${QTD}) AS quantidade, MAX(${dev.soVenda('nf.DATA_EMISSAO')}) AS ultima ${DE(ctx)} GROUP BY nf.CODIGO_CLI_FOR`;
    const [todas, anteriores] = await Promise.all([
        consultar(`
            SELECT x.*, ${NOME_CLIENTE} AS nome, TRIM(c.NOME) AS razao,
                   CONCAT_WS(' - ', NULLIF(TRIM(c.CIDADE), ''), NULLIF(TRIM(c.ESTADO), '')) AS cidade
              FROM (${agrupado}) x LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = x.cliente
             ORDER BY x.faturado DESC, x.cliente`, r),
        consultar(`SELECT x.cliente, x.faturado FROM (${agrupado}) x ORDER BY x.faturado DESC, x.cliente`, { ...r, ini: iniAno, fim: fimAno }),
    ]);
    const posicaoAnterior = new Map(anteriores.filter((l) => n(l.faturado) > 0).map((l, i) => [n(l.cliente), { posicao: i + 1, faturado: r2(l.faturado) }]));
    // Ranking e curva ABC só com o líquido positivo; cliente só com devolução no período soma no total
    const { ranking: linhas, fora } = dev.separarRanking(todas);
    const total = linhas.reduce((s, l) => s + n(l.faturado), 0);
    let acumulado = 0;
    const classes = { A: { clientes: 0, faturado: 0 }, B: { clientes: 0, faturado: 0 }, C: { clientes: 0, faturado: 0 } };
    const ranking = linhas.map((l, i) => {
        const antes = total ? (acumulado / total) * 100 : 0;
        acumulado += n(l.faturado);
        // O cliente que cruza o percentual ainda entra na classe (é ele que completa a fatia), como na Segmentação de clientes
        const classe = antes < pareto ? 'A' : antes < LIMITE_B ? 'B' : 'C';
        classes[classe].clientes++;
        classes[classe].faturado += n(l.faturado);
        const ant = posicaoAnterior.get(n(l.cliente)) || null;
        const posicao = i + 1;
        return {
            posicao, cliente: n(l.cliente), nome: l.nome || l.razao || `Cliente ${l.cliente}`, razao: l.razao || '', cidade: l.cidade || '',
            notas: n(l.notas), quantidade: r2(l.quantidade), faturado: r2(l.faturado), ticket: n(l.notas) ? r2(n(l.faturado) / n(l.notas)) : 0,
            percentual: total ? r2((n(l.faturado) / total) * 100) : 0, acumulado: total ? r2((acumulado / total) * 100) : 0, classe,
            ultima: String(l.ultima || '').slice(0, 10),
            posicao_anterior: ant ? ant.posicao : null, faturado_anterior: ant ? ant.faturado : 0,
            movimento: !ant ? 'novo' : ant.posicao > posicao ? 'subiu' : ant.posicao < posicao ? 'desceu' : 'manteve',
        };
    });
    for (const k of Object.keys(classes)) classes[k].faturado = r2(classes[k].faturado);
    return {
        ranking, classes, total: r2(total + fora.faturado), total_ranking: r2(total), fora_ranking: fora,
        clientes_pareto: classes.A.clientes, faturado_pareto: classes.A.faturado,
        percentual_clientes_pareto: ranking.length ? r2((classes.A.clientes / ranking.length) * 100) : 0,
    };
}

/** Ranking de serviços do período com o faturamento do mesmo período do ano anterior; e o agrupado por grupo. */
async function servicos(ctx, iniAno, fimAno) {
    const r = ctx.replacements;
    const sql = `SELECT ms.SERVICO AS codigo, MAX(TRIM(s.APLICACAO)) AS nome, MAX(IFNULL(s.GRUPO, 0)) AS grupo, MAX(TRIM(g.NOME)) AS grupo_nome,
                        SUM(${VALOR}) AS faturado, SUM(${QTD}) AS quantidade, COUNT(DISTINCT ${NOTA_VENDA}) AS notas,
                        COUNT(DISTINCT ${CLIENTE_VENDA}) AS clientes, SUM(${CUSTO}) AS custo, SUM(ms.CUSTO_MEDIO > 0) AS com_custo
                   ${DE(ctx).replace('WHERE', `LEFT JOIN ${pub()}.cad_sgru g ON g.CODIGO = s.GRUPO\n     WHERE`)}
                  GROUP BY ms.SERVICO`;
    const [linhas, anteriores] = await Promise.all([consultar(sql, r), consultar(sql, { ...r, ini: iniAno, fim: fimAno })]);
    const antes = new Map(anteriores.map((l) => [n(l.codigo), l]));
    const total = linhas.reduce((s, l) => s + n(l.faturado), 0);
    const lista = linhas.map((l) => {
        const a = antes.get(n(l.codigo));
        const faturado = r2(l.faturado);
        const item = {
            codigo: n(l.codigo), nome: l.nome || `Serviço ${l.codigo}`, grupo: n(l.grupo), grupo_nome: l.grupo_nome || 'Sem grupo',
            faturado, quantidade: r2(l.quantidade), notas: n(l.notas), clientes: n(l.clientes),
            ticket: n(l.notas) ? r2(faturado / n(l.notas)) : 0, percentual: total ? r2((faturado / total) * 100) : 0,
            faturado_ano_anterior: a ? r2(a.faturado) : 0,
            variacao_ano: a && n(a.faturado) ? r2(((faturado - n(a.faturado)) / Math.abs(n(a.faturado))) * 100) : null,
            custo: r2(l.custo), com_custo: n(l.com_custo),
        };
        return item;
    });
    // Serviços que só tiveram faturamento no ano anterior entram com zero (para não sumirem da comparação)
    for (const [codigo, a] of antes) {
        if (!lista.some((x) => x.codigo === codigo)) {
            lista.push({
                codigo, nome: a.nome || `Serviço ${codigo}`, grupo: n(a.grupo), grupo_nome: a.grupo_nome || 'Sem grupo', faturado: 0, quantidade: 0, notas: 0,
                clientes: 0, ticket: 0, percentual: 0, faturado_ano_anterior: r2(a.faturado), variacao_ano: -100, custo: 0, com_custo: 0,
            });
        }
    }
    lista.sort((x, y) => y.faturado - x.faturado || y.faturado_ano_anterior - x.faturado_ano_anterior);
    const grupos = new Map();
    for (const s of lista) {
        const g = grupos.get(s.grupo) || { codigo: s.grupo, nome: s.grupo_nome, faturado: 0, quantidade: 0, faturado_ano_anterior: 0, servicos: 0, custo: 0, com_custo: 0 };
        g.faturado += s.faturado; g.quantidade += s.quantidade; g.faturado_ano_anterior += s.faturado_ano_anterior; g.custo += s.custo; g.com_custo += s.com_custo;
        if (s.faturado) g.servicos++;
        grupos.set(s.grupo, g);
    }
    const porGrupo = [...grupos.values()].map((g) => ({
        ...g, faturado: r2(g.faturado), quantidade: r2(g.quantidade), faturado_ano_anterior: r2(g.faturado_ano_anterior), custo: r2(g.custo),
        percentual: total ? r2((g.faturado / total) * 100) : 0,
        variacao_ano: g.faturado_ano_anterior ? r2(((g.faturado - g.faturado_ano_anterior) / g.faturado_ano_anterior) * 100) : null,
    })).sort((x, y) => y.faturado - x.faturado);
    // Lucro por serviço/grupo só com a permissão e quando há custo lançado
    const lucro = (x) => {
        if (ctx.financeiro && x.com_custo) { x.lucro = r2(x.faturado - x.custo); x.margem = x.faturado ? r2((x.lucro / x.faturado) * 100) : null; } else { x.lucro = null; x.margem = null; }
        delete x.custo; delete x.com_custo;
        return x;
    };
    return { servicos: lista.map(lucro), grupos: porGrupo.map(lucro) };
}

/** Serviços recorrentes: o mesmo serviço para o mesmo cliente em pelo menos 3 dos últimos 6 meses até o fim. */
async function recorrentes(ctx) {
    const fimMes = new Date(`${ctx.fim}T12:00:00`);
    const ini = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - (JANELA_RECORRENCIA - 1), 1));
    const ultimoMes = ctx.fim.slice(0, 7);
    const penultimo = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - 1, 1)).slice(0, 7);
    const linhas = await consultar(`
        SELECT x.*, ${NOME_CLIENTE} AS cliente_nome, TRIM(s2.APLICACAO) AS servico_nome
          FROM (SELECT nf.CODIGO_CLI_FOR AS cliente, ms.SERVICO AS servico, COUNT(DISTINCT ${dev.soVenda("DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m')")}) AS meses,
                       SUM(${VALOR}) AS faturado, MIN(${dev.soVenda('nf.DATA_EMISSAO')}) AS primeira, MAX(${dev.soVenda('nf.DATA_EMISSAO')}) AS ultima
                  ${DE(ctx)} GROUP BY nf.CODIGO_CLI_FOR, ms.SERVICO HAVING meses >= ${MESES_RECORRENCIA}) x
          LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = x.cliente
          LEFT JOIN ${pub()}.cad_serv s2 ON s2.CODIGO = x.servico
         ORDER BY x.faturado / x.meses DESC`, { ...ctx.replacements, ini, fim: ctx.fim });
    const lista = linhas.map((l) => {
        const ultima = String(l.ultima || '').slice(0, 10);
        return {
            cliente: n(l.cliente), cliente_nome: l.cliente_nome || `Cliente ${l.cliente}`, servico: n(l.servico), servico_nome: l.servico_nome || `Serviço ${l.servico}`,
            meses: n(l.meses), faturado: r2(l.faturado), mensalidade: r2(n(l.faturado) / n(l.meses)),
            primeira: String(l.primeira || '').slice(0, 10), ultima,
            // Ativo: faturou no mês do fim do período ou no anterior
            ativo: ultima.slice(0, 7) === ultimoMes || ultima.slice(0, 7) === penultimo,
        };
    });
    const ativos = lista.filter((x) => x.ativo);
    const porServico = new Map();
    for (const x of ativos) {
        const s = porServico.get(x.servico) || { codigo: x.servico, nome: x.servico_nome, mensalidade: 0, contratos: 0 };
        s.mensalidade += x.mensalidade; s.contratos++;
        porServico.set(x.servico, s);
    }
    const servicosLista = [...porServico.values()].map((s) => ({ ...s, mensalidade: r2(s.mensalidade) })).sort((a, b) => b.mensalidade - a.mensalidade);
    return {
        janela: { data_inicial: ini, data_final: ctx.fim, meses: JANELA_RECORRENCIA, minimo: MESES_RECORRENCIA },
        contratos: lista.length, ativos: ativos.length, clientes: new Set(ativos.map((x) => x.cliente)).size,
        receita_mensal: r2(ativos.reduce((s, x) => s + x.mensalidade, 0)),
        por_servico: servicosLista, lista: lista.slice(0, 300),
    };
}

module.exports.painel = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'a análise de serviços' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        const q = req.query;
        ctx.financeiro = ctx.perm.financeiro;
        ctx.filtros = filtros(ctx, q);
        const pareto = Math.min(99, Math.max(10, n(q.pareto) || 80));
        const { ini, fim } = ctx;
        const r = ctx.replacements;
        const iniAnt = mesAnterior(ini);
        const fimAnt = mesAnterior(fim);
        const iniAno = anoAnterior(ini);
        const fimAno = anoAnterior(fim);

        const porMes = (de, ate) => consultar(`
            SELECT DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m') AS mes, COUNT(DISTINCT ${NOTA_VENDA}) AS notas, SUM(${VALOR}) AS faturado,
                   SUM(${QTD}) AS quantidade
            ${DE(ctx)} GROUP BY mes ORDER BY mes`, { ...r, ini: de, fim: ate });
        const fimData = new Date(`${fim}T12:00:00`);
        const anoFim = fimData.getFullYear();
        const ini12 = iso(new Date(anoFim, fimData.getMonth() - 11, 1));

        const [atual, anterior, doAno, mensal, diario, anual, comparativo, cli, serv, rec] = await Promise.all([
            indicadores(ctx, ini, fim), indicadores(ctx, iniAnt, fimAnt), indicadores(ctx, iniAno, fimAno),
            porMes(ini12, fim),
            consultar(`SELECT DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') AS dia, COUNT(DISTINCT ${NOTA_VENDA}) AS notas, SUM(${VALOR}) AS faturado,
                              SUM(${QTD}) AS quantidade ${DE(ctx)} GROUP BY dia ORDER BY dia`, r),
            consultar(`SELECT YEAR(nf.DATA_EMISSAO) AS ano, COUNT(DISTINCT ${NOTA_VENDA}) AS notas, SUM(${VALOR}) AS faturado,
                              SUM(${QTD}) AS quantidade ${DE(ctx)} GROUP BY ano ORDER BY ano`, { ...r, ini: `${anoFim - 4}-01-01`, fim }),
            comparativoAnual(porMes, anoFim),
            clientes(ctx, pareto, iniAno, fimAno),
            servicos(ctx, iniAno, fimAno),
            recorrentes(ctx),
        ]);

        const serie = (l) => ({ notas: n(l.notas), faturado: r2(l.faturado), quantidade: r2(l.quantidade) });
        const meses = Array.from({ length: 12 }, (_, i) => {
            const d = new Date(anoFim, fimData.getMonth() - 11 + i, 1);
            const chave = `${d.getFullYear()}-${p2(d.getMonth() + 1)}`;
            return { periodo: chave, ...serie(mensal.find((x) => x.mes === chave) || {}) };
        });
        const anos = Array.from({ length: 5 }, (_, i) => ({ periodo: String(anoFim - 4 + i), ...serie(anual.find((x) => n(x.ano) === anoFim - 4 + i) || {}) }));
        const media = r2(meses.reduce((s, m) => s + m.faturado, 0) / 12);

        const indicadoresSaida = comparar(atual, anterior, doAno,
            ['faturado', 'quantidade', 'notas', 'ticket', 'clientes', 'novos', 'recorrentes', 'lucro', 'itens'], ['margem', 'recompra']);
        indicadoresSaida.devolucoes = { ...atual.devolucoes, anterior: anterior.devolucoes.valor, ano_anterior: doAno.devolucoes.valor };

        res.json({
            data_inicial: ini, data_final: fim,
            comparado_com: { data_inicial: iniAnt, data_final: fimAnt }, comparado_com_ano: { data_inicial: iniAno, data_final: fimAno },
            escopo: ctx.escopo, escopos_permitidos: ctx.permitidos, sem_departamento: ctx.sem_departamento,
            permissoes: { periodo: ctx.perm.periodo, financeiro: ctx.perm.financeiro },
            custo_disponivel: atual.com_custo > 0,
            indicadores: indicadoresSaida,
            evolucao: { dias: diario.map((d) => ({ dia: d.dia, ...serie(d) })), meses, anos, media_mensal: media },
            comparativo_anual: comparativo,
            servicos: serv.servicos, grupos: serv.grupos,
            pareto, limite_b: LIMITE_B,
            clientes: {
                total: cli.total, quantidade: cli.ranking.length, classes: cli.classes, clientes_pareto: cli.clientes_pareto,
                faturado_pareto: cli.faturado_pareto, percentual_clientes_pareto: cli.percentual_clientes_pareto, ranking: cli.ranking,
            },
            recorrentes: rec,
        });
    } catch (erro) {
        console.error('Erro em analise_servicos:', erro);
        res.status(500).json({ message: 'Erro ao montar a análise de serviços.' });
    }
};

/** Vendedores do escopo, serviços e grupos de serviço para os filtros da tela. */
module.exports.opcoes = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'a análise de serviços' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        let vendedores;
        if (ctx.escopo === 'todos') vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend ORDER BY NOME`);
        else if (ctx.escopo === 'departamento') {
            vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE DEPARTAMENTO_ID = :d ORDER BY NOME`, { d: ctx.departamento });
        } else vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE CODIGO = :u`, { u: ctx.usuario });
        const [servicosLista, grupos] = await Promise.all([
            consultar(`SELECT CODIGO AS codigo, TRIM(APLICACAO) AS nome, GRUPO AS grupo, ATIVO AS ativo FROM ${pub()}.cad_serv ORDER BY APLICACAO`),
            consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${pub()}.cad_sgru ORDER BY NOME`),
        ]);
        res.json({ vendedores, servicos: servicosLista, grupos, escopo: ctx.escopo, escopos_permitidos: ctx.permitidos, permissoes: { periodo: ctx.perm.periodo } });
    } catch (erro) {
        console.error('Erro em analise_servicos/opcoes:', erro);
        res.status(500).json({ message: 'Erro ao carregar os filtros da análise de serviços.' });
    }
};
