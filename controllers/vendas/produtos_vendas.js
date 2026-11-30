const { comum } = require('./painel_vendas');
const { contexto } = require('./lucratividade_vendas');
const dev = require('./devolucoes_bi');

const { condicoes, consultar, iso, n, r2, pri, pub } = comum;

/*
 * CRM e BI > Vendas e Faturamento > Segmentação de produtos (SAX Web).
 *
 *   GET /produtos_vendas?data_inicial=&data_final=&filial=&escopo=&vendedor=&marca=&grupo=&pareto=80&produto=
 *
 * Faturamento por produto: valor líquido (TOTAL − VALOR_DESCONTO) dos itens de produto (mvto_produtos TIPO 'F', não
 * cancelados) das notas não canceladas de transações com "Gerar BI", menos as devoluções de venda do período
 * (devolucoes_bi.js: transação D/E, na data da devolução, como o relatório Vendas/Custos/Lucros - Produtos do
 * desktop; produto só com devolução fica fora do ranking e soma no total — resumo.fora_ranking). Ranking de Pareto com % do total, % acumulado e
 * classe ABC (A até o percentual escolhido, B até 95%, C o resto), faturamento mensal dos 12 meses até o fim do
 * período com a média, os 10 clientes que mais compraram e, com "produto", os dados desse produto e os gráficos só
 * dele (o ranking continua com todos).
 *
 * Permissões 394 (Dashboard de Vendas): .01 Acessar; .02/.03 ampliam o escopo; sem .05 o período é o mês atual.
 * Não mostra custos, então não exige .04.
 */

const LIMITE_B = 95;
const NOME_CLIENTE = "IFNULL(NULLIF(TRIM(c.APELIDO), ''), NULLIF(TRIM(c.NOME), ''))";
const BRUTO_ITEM = '(mp.TOTAL - mp.VALOR_DESCONTO)';
// Venda soma, devolução de venda subtrai
const LIQUIDO = dev.assinado(BRUTO_ITEM);
const QUANTIDADE = dev.assinado('mp.QUANTIDADE');

function de(ctx, q) {
    const r = ctx.replacements;
    const filtros = [];
    for (const [campo, coluna] of [['vendedor', 'IFNULL(vn.VENDEDOR, 0)'], ['marca', 'IFNULL(p.MARCA, 0)'], ['grupo', 'IFNULL(p.GRUPO, 0)']]) {
        if (q[campo] === undefined || q[campo] === '') continue;
        r[campo] = n(q[campo]);
        filtros.push(`${coluna} = :${campo}`);
    }
    return `
      FROM ${pri()}.cad_nf nf
      JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND ${dev.TRANSACAO()}
      JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND IFNULL(mp.CANCELADA, 'N') <> 'S'
      LEFT JOIN ${pri()}.vend_nf vn ON vn.COD_NF = nf.CODIGO AND vn.SEQ = 1
      LEFT JOIN ${pub()}.cad_prod p ON p.CODIGO = mp.PRODUTO
     WHERE nf.DATA_EMISSAO BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'
       ${condicoes(ctx, 'vn.VENDEDOR', 'nf.FILIAL')}${filtros.length ? ` AND ${filtros.join(' AND ')}` : ''}`;
}

module.exports.painel = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'a segmentação de produtos' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        const q = req.query;
        const pareto = Math.min(99, Math.max(10, n(q.pareto) || 80));
        const r = ctx.replacements;
        const produto = q.produto !== undefined && q.produto !== '' ? n(q.produto) : null;

        // Ranking de todos os produtos do período (o produto escolhido só filtra os gráficos)
        const todas = await consultar(`
            SELECT x.produto, IFNULL(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', x.produto)) AS nome,
                   IFNULL(NULLIF(TRIM(m.DESCRICAO), ''), '') AS marca, IFNULL(NULLIF(TRIM(g.NOME), ''), '') AS grupo,
                   x.notas, x.clientes, x.quantidade, x.faturado, x.ultima, x.dev_valor, x.dev_quantidade
              FROM (SELECT mp.PRODUTO AS produto, COUNT(DISTINCT ${dev.soVenda('nf.CODIGO')}) AS notas,
                           COUNT(DISTINCT ${dev.soVenda('nf.CODIGO_CLI_FOR')}) AS clientes, SUM(${QUANTIDADE}) AS quantidade,
                           SUM(${LIQUIDO}) AS faturado, MAX(${dev.soVenda('nf.DATA_EMISSAO')}) AS ultima,
                           ${dev.camposDevolucao({ valor: BRUTO_ITEM, quantidade: 'mp.QUANTIDADE' })}
                      ${de(ctx, q)} GROUP BY mp.PRODUTO) x
              LEFT JOIN ${pub()}.cad_prod p ON p.CODIGO = x.produto
              LEFT JOIN ${pub()}.cad_pmar m ON m.CODIGO = p.MARCA
              LEFT JOIN ${pub()}.cad_pgru g ON g.CODIGO = p.GRUPO
             ORDER BY x.faturado DESC, x.produto`, r);
        // Ranking e curva ABC só com o líquido positivo; o que ficou zerado/negativo (só devolução) soma no total
        const { ranking: linhas, fora } = dev.separarRanking(todas);
        const total = linhas.reduce((s, l) => s + n(l.faturado), 0);
        const devolucoes = {
            notas: 0, valor: r2(todas.reduce((s, l) => s + n(l.dev_valor), 0)),
            quantidade: Number(todas.reduce((s, l) => s + n(l.dev_quantidade), 0).toFixed(4)),
        };
        let acumulado = 0;
        let noPareto = 0;
        let faturadoPareto = 0;
        const classes = { A: { produtos: 0, faturado: 0 }, B: { produtos: 0, faturado: 0 }, C: { produtos: 0, faturado: 0 } };
        const ranking = linhas.map((l, i) => {
            const antes = total ? (acumulado / total) * 100 : 0;
            acumulado += n(l.faturado);
            // O produto que cruza o percentual ainda entra na classe (é ele que completa a fatia)
            const classe = antes < pareto ? 'A' : antes < LIMITE_B ? 'B' : 'C';
            classes[classe].produtos++;
            classes[classe].faturado += n(l.faturado);
            if (classe === 'A') { noPareto++; faturadoPareto += n(l.faturado); }
            const quantidade = Number(n(l.quantidade).toFixed(4));
            return {
                posicao: i + 1, produto: l.produto, nome: l.nome, marca: l.marca, grupo: l.grupo,
                notas: n(l.notas), clientes: n(l.clientes), quantidade, faturado: r2(l.faturado),
                devolvido: r2(l.dev_valor), devolvido_quantidade: Number(n(l.dev_quantidade).toFixed(4)),
                preco_medio: quantidade ? r2(n(l.faturado) / quantidade) : 0,
                percentual: total ? r2((n(l.faturado) / total) * 100) : 0, acumulado: total ? r2((acumulado / total) * 100) : 0, classe,
                ultima: String(l.ultima || '').slice(0, 10),
            };
        });
        for (const k of Object.keys(classes)) classes[k].faturado = r2(classes[k].faturado);

        // Gráficos (do produto escolhido, ou de todos)
        const rp = { ...r };
        let filtroProduto = '';
        if (produto !== null) { rp.produto = produto; filtroProduto = ' AND mp.PRODUTO = :produto'; }
        const fimMes = new Date(`${ctx.fim}T12:00:00`);
        const ini12 = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - 11, 1));
        const [mensal, clientes, [totDev]] = await Promise.all([
            consultar(`SELECT DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m') AS mes, SUM(${LIQUIDO}) AS faturado, SUM(${QUANTIDADE}) AS quantidade
                         ${de(ctx, q)}${filtroProduto} GROUP BY mes ORDER BY mes`, { ...rp, ini: ini12, fim: ctx.fim }),
            consultar(`SELECT x.cliente AS codigo, ${NOME_CLIENTE} AS nome, x.quantidade, x.faturado
                         FROM (SELECT nf.CODIGO_CLI_FOR AS cliente, SUM(${QUANTIDADE}) AS quantidade, SUM(${LIQUIDO}) AS faturado
                                 ${de(ctx, q)}${filtroProduto} GROUP BY nf.CODIGO_CLI_FOR HAVING faturado > 0 ORDER BY faturado DESC LIMIT 10) x
                         LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = x.cliente
                        ORDER BY x.faturado DESC`, rp),
            consultar(`SELECT COUNT(DISTINCT IF(${dev.DEVOLUCAO()}, nf.CODIGO, NULL)) AS dev_notas ${de(ctx, q)}`, r),
        ]);
        devolucoes.notas = n(totDev && totDev.dev_notas);
        const meses = [];
        for (let i = 0; i < 12; i++) {
            const d = new Date(fimMes.getFullYear(), fimMes.getMonth() - 11 + i, 1);
            const chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const l = mensal.find((x) => x.mes === chave) || {};
            meses.push({ mes: chave, faturado: r2(l.faturado), quantidade: Number(n(l.quantidade).toFixed(4)) });
        }
        const media = r2(meses.reduce((s, m) => s + m.faturado, 0) / meses.length);

        // Dados do produto escolhido
        let detalhe = null;
        if (produto !== null) {
            const [cad] = await consultar(`
                SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS nome, IFNULL(NULLIF(TRIM(m.DESCRICAO), ''), '') AS marca,
                       IFNULL(NULLIF(TRIM(g.NOME), ''), '') AS grupo, p.ATIVO AS ativo,
                       (SELECT MIN(nf.DATA_EMISSAO) FROM ${pri()}.mvto_produtos x
                          JOIN ${pri()}.cad_nf nf ON nf.CODIGO = x.CHAVE_MVTO AND IFNULL(nf.CANCELADA, 'N') <> 'S'
                          JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.GERAR_BI = 'S'
                         WHERE x.PRODUTO = p.CODIGO AND x.TIPO = 'F') AS vendido_desde
                  FROM ${pub()}.cad_prod p
                  LEFT JOIN ${pub()}.cad_pmar m ON m.CODIGO = p.MARCA
                  LEFT JOIN ${pub()}.cad_pgru g ON g.CODIGO = p.GRUPO
                 WHERE p.CODIGO = :produto`, { produto });
            detalhe = cad ? {
                ...cad, vendido_desde: cad.vendido_desde ? String(cad.vendido_desde).slice(0, 10) : null,
                ranking: ranking.find((l) => l.produto === produto) || null, media_mensal: media,
            } : null;
        }

        res.json({
            data_inicial: ctx.ini, data_final: ctx.fim, escopo: ctx.escopo, escopos_permitidos: ctx.permitidos,
            sem_departamento: ctx.sem_departamento, permissoes: { periodo: ctx.perm.periodo },
            pareto, limite_b: LIMITE_B,
            resumo: {
                faturado: r2(total + fora.faturado), faturado_ranking: r2(total), devolucoes, fora_ranking: fora, produtos: ranking.length,
                quantidade: Number((ranking.reduce((s, l) => s + l.quantidade, 0) + fora.quantidade).toFixed(4)),
                produtos_pareto: noPareto, percentual_produtos_pareto: ranking.length ? r2((noPareto / ranking.length) * 100) : 0,
                faturado_pareto: r2(faturadoPareto), classes,
            },
            ranking, mensal: meses, media_mensal: media,
            clientes: clientes.map((c) => ({ codigo: c.codigo, nome: c.nome || `Cliente ${c.codigo}`, quantidade: Number(n(c.quantidade).toFixed(4)), faturado: r2(c.faturado) })),
            produto: detalhe,
        });
    } catch (erro) {
        console.error('Erro em produtos_vendas:', erro);
        res.status(500).json({ message: 'Erro ao montar a segmentação de produtos.' });
    }
};

/** Vendedores do escopo, marcas e grupos para os filtros da tela. */
module.exports.opcoes = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'a segmentação de produtos' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        let vendedores;
        if (ctx.escopo === 'todos') vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend ORDER BY NOME`);
        else if (ctx.escopo === 'departamento') {
            vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE DEPARTAMENTO_ID = :d ORDER BY NOME`, { d: ctx.departamento });
        } else vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE CODIGO = :u`, { u: ctx.usuario });
        const [marcas, grupos] = await Promise.all([
            consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome FROM ${pub()}.cad_pmar WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`),
            consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${pub()}.cad_pgru WHERE TRIM(NOME) <> '' ORDER BY NOME`),
        ]);
        res.json({ vendedores, marcas, grupos, escopo: ctx.escopo, escopos_permitidos: ctx.permitidos, permissoes: { periodo: ctx.perm.periodo } });
    } catch (erro) {
        console.error('Erro em produtos_vendas/opcoes:', erro);
        res.status(500).json({ message: 'Erro ao carregar os filtros da segmentação de produtos.' });
    }
};
