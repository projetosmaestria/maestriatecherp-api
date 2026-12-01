const { comum } = require('./painel_vendas');
const { contexto } = require('./lucratividade_vendas');
const dev = require('./devolucoes_bi');

const { condicoes, consultar, iso, n, r2, pri, pub } = comum;

/*
 * CRM e BI > Vendas e Faturamento > Segmentação de clientes (SAX Web).
 *
 *   GET /clientes_vendas?data_inicial=&data_final=&filial=&escopo=&vendedor=&pareto=80&cliente=
 *
 * Faturamento por cliente das notas não canceladas de transações com "Gerar BI" (TOTAL_NF, como o painel de Vendas):
 * ranking de Pareto com % do total, % acumulado e classe ABC (A até o percentual escolhido, B até 95%, C o resto),
 * faturamento mensal dos 12 meses até o fim do período com a média, os 10 produtos mais vendidos (itens, valor
 * líquido) e, com "cliente", os dados desse cliente e os gráficos só dele (o ranking continua com todos).
 * As devoluções de venda do período (devolucoes_bi.js: transação D/E, na data da devolução, como o desktop) são
 * descontadas; cliente só com devolução no período fica fora do ranking e soma no total (resumo.fora_ranking).
 *
 * Permissões 394 (Dashboard de Vendas): .01 Acessar; .02/.03 ampliam o escopo; sem .05 o período é o mês atual.
 * Não mostra custos, então não exige .04.
 */

const LIMITE_B = 95;
const NOME_CLIENTE = "IFNULL(NULLIF(TRIM(c.APELIDO), ''), NULLIF(TRIM(c.NOME), ''))";
// Venda soma, devolução de venda subtrai
const TOTAL = dev.assinado('nf.TOTAL_NF');

function de(ctx, q, { itens = false } = {}) {
    const r = ctx.replacements;
    let extra = '';
    if (q.vendedor !== undefined && q.vendedor !== '') {
        r.vendedor = n(q.vendedor);
        extra = ' AND IFNULL(vn.VENDEDOR, 0) = :vendedor';
    }
    return `
      FROM ${pri()}.cad_nf nf
      JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND ${dev.TRANSACAO()}
      LEFT JOIN ${pri()}.vend_nf vn ON vn.COD_NF = nf.CODIGO AND vn.SEQ = 1${itens ? `
      JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND IFNULL(mp.CANCELADA, 'N') <> 'S'
      LEFT JOIN ${pub()}.cad_prod p ON p.CODIGO = mp.PRODUTO` : ''}
     WHERE nf.DATA_EMISSAO BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'
       ${condicoes(ctx, 'vn.VENDEDOR', 'nf.FILIAL')}${extra}`;
}

module.exports.painel = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'a segmentação de clientes' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        const q = req.query;
        const pareto = Math.min(99, Math.max(10, n(q.pareto) || 80));
        const r = ctx.replacements;
        const cliente = q.cliente !== undefined && q.cliente !== '' ? n(q.cliente) : null;

        // Ranking de todos os clientes do período (o filtro de cliente só vale para os gráficos)
        const todas = await consultar(`
            SELECT x.cliente, ${NOME_CLIENTE} AS nome, TRIM(c.NOME) AS razao,
                   CONCAT_WS(' - ', NULLIF(TRIM(c.CIDADE), ''), NULLIF(TRIM(c.ESTADO), '')) AS cidade,
                   x.notas, x.faturado, x.primeira, x.ultima, x.dev_notas, x.dev_valor
              FROM (SELECT nf.CODIGO_CLI_FOR AS cliente, COUNT(DISTINCT ${dev.soVenda('nf.CODIGO')}) AS notas, SUM(${TOTAL}) AS faturado,
                           MIN(${dev.soVenda('nf.DATA_EMISSAO')}) AS primeira, MAX(${dev.soVenda('nf.DATA_EMISSAO')}) AS ultima,
                           ${dev.camposDevolucao({ valor: 'nf.TOTAL_NF' })}
                      ${de(ctx, q)} GROUP BY nf.CODIGO_CLI_FOR) x
              LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = x.cliente
             ORDER BY x.faturado DESC, x.cliente`, r);
        // Ranking e curva ABC só com o líquido positivo; cliente só com devolução no período soma no total
        const { ranking: linhas, fora } = dev.separarRanking(todas);
        const devolucoes = {
            notas: todas.reduce((s, l) => s + n(l.dev_notas), 0), valor: r2(todas.reduce((s, l) => s + n(l.dev_valor), 0)),
        };
        const total = linhas.reduce((s, l) => s + n(l.faturado), 0);
        let acumulado = 0;
        let noPareto = 0;
        let faturadoPareto = 0;
        const classes = { A: { clientes: 0, faturado: 0 }, B: { clientes: 0, faturado: 0 }, C: { clientes: 0, faturado: 0 } };
        const ranking = linhas.map((l, i) => {
            const faturado = r2(l.faturado);
            const antes = total ? (acumulado / total) * 100 : 0;
            acumulado += n(l.faturado);
            const depois = total ? (acumulado / total) * 100 : 0;
            // O cliente que cruza o percentual ainda entra na classe (é ele que completa a fatia)
            const classe = antes < pareto ? 'A' : antes < LIMITE_B ? 'B' : 'C';
            classes[classe].clientes++;
            classes[classe].faturado += n(l.faturado);
            if (classe === 'A') { noPareto++; faturadoPareto += n(l.faturado); }
            return {
                posicao: i + 1, cliente: l.cliente, nome: l.nome || l.razao || `Cliente ${l.cliente}`, razao: l.razao || '', cidade: l.cidade || '',
                notas: n(l.notas), faturado, ticket: n(l.notas) ? r2(n(l.faturado) / n(l.notas)) : 0, devolvido: r2(l.dev_valor),
                percentual: total ? r2((n(l.faturado) / total) * 100) : 0, acumulado: r2(depois), classe,
                primeira: String(l.primeira || '').slice(0, 10), ultima: String(l.ultima || '').slice(0, 10),
            };
        });
        for (const k of Object.keys(classes)) classes[k].faturado = r2(classes[k].faturado);

        // Gráficos (do cliente escolhido, ou de todos)
        const rc = { ...r };
        let filtroCliente = '';
        if (cliente !== null) { rc.cliente = cliente; filtroCliente = ' AND nf.CODIGO_CLI_FOR = :cliente'; }
        const fimMes = new Date(`${ctx.fim}T12:00:00`);
        const ini12 = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - 11, 1));
        const [mensal, produtos] = await Promise.all([
            consultar(`SELECT DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m') AS mes, SUM(${TOTAL}) AS faturado, COUNT(DISTINCT ${dev.soVenda('nf.CODIGO')}) AS notas
                         ${de(ctx, q)}${filtroCliente} GROUP BY mes ORDER BY mes`, { ...rc, ini: ini12, fim: ctx.fim }),
            consultar(`SELECT mp.PRODUTO AS codigo, MAX(IFNULL(p.DESCRICAO, '')) AS nome, SUM(${dev.assinado('mp.QUANTIDADE')}) AS quantidade,
                              SUM(${dev.assinado('(mp.TOTAL - mp.VALOR_DESCONTO)')}) AS faturado
                         ${de(ctx, q, { itens: true })}${filtroCliente}
                        GROUP BY mp.PRODUTO HAVING faturado > 0 ORDER BY faturado DESC LIMIT 10`, rc),
        ]);
        const meses = [];
        for (let i = 0; i < 12; i++) {
            const d = new Date(fimMes.getFullYear(), fimMes.getMonth() - 11 + i, 1);
            const chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const l = mensal.find((x) => x.mes === chave) || {};
            meses.push({ mes: chave, faturado: r2(l.faturado), notas: n(l.notas) });
        }
        const media = r2(meses.reduce((s, m) => s + m.faturado, 0) / meses.length);

        // Dados do cliente escolhido
        let detalhe = null;
        if (cliente !== null) {
            const [cad] = await consultar(`
                SELECT c.CODIGO AS codigo, ${NOME_CLIENTE} AS nome, TRIM(c.NOME) AS razao,
                       CONCAT_WS(' - ', NULLIF(TRIM(c.CIDADE), ''), NULLIF(TRIM(c.ESTADO), '')) AS cidade,
                       NULLIF(TRIM(c.CELULAR), '') AS celular, NULLIF(TRIM(c.TELEFONE_COM), '') AS telefone, NULLIF(TRIM(c.EMAIL), '') AS email,
                       (SELECT MIN(nf.DATA_EMISSAO) FROM ${pri()}.cad_nf nf
                          JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.GERAR_BI = 'S'
                         WHERE nf.CODIGO_CLI_FOR = c.CODIGO AND IFNULL(nf.CANCELADA, 'N') <> 'S') AS cliente_desde
                  FROM ${pub()}.cad_clie c WHERE c.CODIGO = :cliente`, { cliente });
            const noRanking = ranking.find((l) => l.cliente === cliente) || null;
            detalhe = cad ? {
                ...cad, nome: cad.nome || cad.razao, cliente_desde: cad.cliente_desde ? String(cad.cliente_desde).slice(0, 10) : null,
                ranking: noRanking, media_mensal: media,
            } : null;
        }

        res.json({
            data_inicial: ctx.ini, data_final: ctx.fim, escopo: ctx.escopo, escopos_permitidos: ctx.permitidos,
            sem_departamento: ctx.sem_departamento, permissoes: { periodo: ctx.perm.periodo },
            pareto, limite_b: LIMITE_B,
            resumo: {
                faturado: r2(total + fora.faturado), faturado_ranking: r2(total), devolucoes, fora_ranking: fora,
                clientes: ranking.length, ticket_cliente: ranking.length ? r2(total / ranking.length) : 0,
                clientes_pareto: noPareto, percentual_clientes_pareto: ranking.length ? r2((noPareto / ranking.length) * 100) : 0,
                faturado_pareto: r2(faturadoPareto), classes,
            },
            ranking, mensal: meses, media_mensal: media, produtos: produtos.map((p) => ({
                codigo: p.codigo, nome: p.nome, quantidade: Number(n(p.quantidade).toFixed(4)), faturado: r2(p.faturado),
            })),
            cliente: detalhe,
        });
    } catch (erro) {
        console.error('Erro em clientes_vendas:', erro);
        res.status(500).json({ message: 'Erro ao montar a segmentação de clientes.' });
    }
};

/** Vendedores do escopo do usuário para o filtro da tela (sem exigir 394.04, como o painel). */
module.exports.opcoes = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'a segmentação de clientes' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        let vendedores;
        if (ctx.escopo === 'todos') vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend ORDER BY NOME`);
        else if (ctx.escopo === 'departamento') {
            vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE DEPARTAMENTO_ID = :d ORDER BY NOME`, { d: ctx.departamento });
        } else vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE CODIGO = :u`, { u: ctx.usuario });
        res.json({ vendedores, escopo: ctx.escopo, escopos_permitidos: ctx.permitidos, permissoes: { periodo: ctx.perm.periodo } });
    } catch (erro) {
        console.error('Erro em clientes_vendas/opcoes:', erro);
        res.status(500).json({ message: 'Erro ao carregar os filtros da segmentação de clientes.' });
    }
};
