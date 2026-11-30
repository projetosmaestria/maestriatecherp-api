const { comum } = require('./painel_vendas');
const { contexto } = require('./lucratividade_vendas');
const dev = require('./devolucoes_bi');

const { condicoes, consultar, iso, n, r2, pri, pub } = comum;

/*
 * CRM e BI > Vendas e Faturamento > Segmentação de grade (SAX Web), no formato da página "Grade" do Power BI comercial.
 *
 *   GET /grades_vendas?data_inicial=&data_final=&filial=&escopo=&vendedor=&marca=&grupo=&pareto=80&somente_grades=S&grade=G12
 *
 * Mesmas regras de faturamento da Segmentação de produtos (produtos_vendas.js): valor líquido (TOTAL − VALOR_DESCONTO)
 * dos itens de produto (mvto_produtos TIPO 'F', não cancelados) das notas não canceladas de transações com "Gerar BI",
 * menos as devoluções de venda do período (devolucoes_bi.js: transação D/E, na data da devolução, como o relatório
 * Vendas/Custos/Lucros - Produtos do desktop), agrupado pela grade do produto (publico.grades, cad_prod.GRADE — as notas não gravam a grade; mvto_produtos.GRADE fica
 * 0). Produto sem grade entra como ele mesmo (para o total bater com o faturamento), ou fica de fora com
 * somente_grades=S. Chave de cada linha: "G<grade>" ou "P<produto>". Grade/produto com o líquido zerado ou negativo
 * (só devolução no período) fica fora do ranking e da curva ABC, mas soma no total (resumo.fora_ranking).
 *
 * Ranking de Pareto com % do total, % acumulado e classe ABC (A até o percentual escolhido, B até 95%, C o resto) e a
 * posição no mesmo período do ano anterior (subiu, caiu, igual ou novo), faturamento mensal dos 12 meses até o fim do
 * período com a média e os 10 clientes que mais compraram. Com "grade", os gráficos ficam só dela e vêm os dados da
 * grade com as variações mais vendidas (o ranking continua com todas).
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
const CHAVE = "IF(IFNULL(p.GRADE, 0) <> 0, CONCAT('G', p.GRADE), CONCAT('P', mp.PRODUTO))";

/** "G12" → { tipo: 'grade', codigo: 12 }; "P5" → produto; inválida → null. */
function lerChave(valor) {
    const m = String(valor || '').trim().toUpperCase().match(/^([GP])(\d{1,10})$/);
    return m ? { tipo: m[1] === 'G' ? 'grade' : 'produto', codigo: Number(m[2]), chave: `${m[1]}${Number(m[2])}` } : null;
}

/** "AAAA-MM-DD" um ano antes (29/02 vira 28/02). */
function anoAnterior(data) {
    const [a, m, d] = String(data).split('-').map(Number);
    const ultimo = new Date(a - 1, m, 0).getDate();
    return `${a - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, ultimo)).padStart(2, '0')}`;
}

function de(ctx, q) {
    const r = ctx.replacements;
    const filtros = [];
    for (const [campo, coluna] of [['vendedor', 'IFNULL(vn.VENDEDOR, 0)'], ['marca', 'IFNULL(p.MARCA, 0)'], ['grupo', 'IFNULL(p.GRUPO, 0)']]) {
        if (q[campo] === undefined || q[campo] === '') continue;
        r[campo] = n(q[campo]);
        filtros.push(`${coluna} = :${campo}`);
    }
    if (String(q.somente_grades || '').toUpperCase() === 'S') filtros.push('IFNULL(p.GRADE, 0) <> 0');
    return `
      FROM ${pri()}.cad_nf nf
      JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND ${dev.TRANSACAO()}
      JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND IFNULL(mp.CANCELADA, 'N') <> 'S'
      LEFT JOIN ${pri()}.vend_nf vn ON vn.COD_NF = nf.CODIGO AND vn.SEQ = 1
      LEFT JOIN ${pub()}.cad_prod p ON p.CODIGO = mp.PRODUTO
     WHERE nf.DATA_EMISSAO BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'
       ${condicoes(ctx, 'vn.VENDEDOR', 'nf.FILIAL')}${filtros.length ? ` AND ${filtros.join(' AND ')}` : ''}`;
}

/** Filtro da grade/produto escolhido para os gráficos. */
function filtroDaChave(escolhida, rp) {
    if (!escolhida) return '';
    rp.escolhida = escolhida.codigo;
    return escolhida.tipo === 'grade' ? ' AND p.GRADE = :escolhida' : ' AND mp.PRODUTO = :escolhida AND IFNULL(p.GRADE, 0) = 0';
}

module.exports.painel = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'a segmentação de grade' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        const q = req.query;
        const pareto = Math.min(99, Math.max(10, n(q.pareto) || 80));
        const r = ctx.replacements;
        const escolhida = lerChave(q.grade);

        const sqlRanking = `
            SELECT x.chave, x.notas, x.clientes, x.variacoes, x.quantidade, x.faturado, x.ultima, x.dev_notas, x.dev_valor, x.dev_quantidade
              FROM (SELECT ${CHAVE} AS chave, COUNT(DISTINCT ${dev.soVenda('nf.CODIGO')}) AS notas,
                           COUNT(DISTINCT ${dev.soVenda('nf.CODIGO_CLI_FOR')}) AS clientes, COUNT(DISTINCT ${dev.soVenda('mp.PRODUTO')}) AS variacoes,
                           SUM(${QUANTIDADE}) AS quantidade, SUM(${LIQUIDO}) AS faturado, MAX(${dev.soVenda('nf.DATA_EMISSAO')}) AS ultima,
                           ${dev.camposDevolucao({ valor: BRUTO_ITEM, quantidade: 'mp.QUANTIDADE' })}
                      ${de(ctx, q)} GROUP BY chave) x
             ORDER BY x.faturado DESC, x.chave`;
        // Ranking do período e do mesmo período do ano anterior (só a posição)
        const [todas, anteriores] = await Promise.all([
            consultar(sqlRanking, r),
            consultar(sqlRanking, { ...r, ini: anoAnterior(ctx.ini), fim: anoAnterior(ctx.fim) }),
        ]);
        const posicaoAnterior = new Map();
        anteriores.filter((l) => n(l.faturado) > 0).forEach((l, i) => posicaoAnterior.set(l.chave, i + 1));
        // Ranking só com o líquido positivo; o que ficou zerado/negativo (só devolução) soma no total
        const { ranking: linhas, fora } = dev.separarRanking(todas);
        const devolucoes = {
            notas: 0, valor: r2(todas.reduce((s, l) => s + n(l.dev_valor), 0)),
            quantidade: Number(todas.reduce((s, l) => s + n(l.dev_quantidade), 0).toFixed(4)),
        };

        // Nome, marca e grupo: da grade (publico.grades) ou do produto sem grade
        const grades = linhas.filter((l) => l.chave[0] === 'G').map((l) => Number(l.chave.slice(1)));
        const produtos = linhas.filter((l) => l.chave[0] === 'P').map((l) => Number(l.chave.slice(1)));
        const [cadGrades, cadProdutos] = await Promise.all([
            grades.length ? consultar(`
                SELECT gr.CODIGO AS codigo, TRIM(gr.DESCRICAO) AS nome, IFNULL(NULLIF(TRIM(m.DESCRICAO), ''), '') AS marca,
                       IFNULL(NULLIF(TRIM(g.NOME), ''), '') AS grupo, gr.ATIVO AS ativo
                  FROM ${pub()}.grades gr
                  LEFT JOIN ${pub()}.cad_pmar m ON m.CODIGO = gr.MARCA
                  LEFT JOIN ${pub()}.cad_pgru g ON g.CODIGO = gr.GRUPO
                 WHERE gr.CODIGO IN (:grades)`, { grades }) : [],
            produtos.length ? consultar(`
                SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS nome, IFNULL(NULLIF(TRIM(m.DESCRICAO), ''), '') AS marca,
                       IFNULL(NULLIF(TRIM(g.NOME), ''), '') AS grupo, p.ATIVO AS ativo
                  FROM ${pub()}.cad_prod p
                  LEFT JOIN ${pub()}.cad_pmar m ON m.CODIGO = p.MARCA
                  LEFT JOIN ${pub()}.cad_pgru g ON g.CODIGO = p.GRUPO
                 WHERE p.CODIGO IN (:produtos)`, { produtos }) : [],
        ]);
        const cadastro = new Map([...cadGrades.map((c) => [`G${c.codigo}`, c]), ...cadProdutos.map((c) => [`P${c.codigo}`, c])]);

        // Curva ABC sobre o ranking (líquido positivo); o total do painel inclui o que ficou fora
        const total = linhas.reduce((s, l) => s + n(l.faturado), 0);
        const totalLiquido = total + fora.faturado;
        let acumulado = 0;
        let noPareto = 0;
        let faturadoPareto = 0;
        const classes = { A: { itens: 0, faturado: 0 }, B: { itens: 0, faturado: 0 }, C: { itens: 0, faturado: 0 } };
        const ranking = linhas.map((l, i) => {
            const antes = total ? (acumulado / total) * 100 : 0;
            acumulado += n(l.faturado);
            // O item que cruza o percentual ainda entra na classe (é ele que completa a fatia)
            const classe = antes < pareto ? 'A' : antes < LIMITE_B ? 'B' : 'C';
            classes[classe].itens++;
            classes[classe].faturado += n(l.faturado);
            if (classe === 'A') { noPareto++; faturadoPareto += n(l.faturado); }
            const tipo = l.chave[0] === 'G' ? 'grade' : 'produto';
            const codigo = Number(l.chave.slice(1));
            const cad = cadastro.get(l.chave) || {};
            const quantidade = Number(n(l.quantidade).toFixed(4));
            const posicao = i + 1;
            const anterior = posicaoAnterior.get(l.chave) || null;
            return {
                posicao, chave: l.chave, tipo, codigo,
                nome: cad.nome || (tipo === 'grade' ? `Grade ${codigo}` : `Produto ${codigo}`), marca: cad.marca || '', grupo: cad.grupo || '',
                variacoes: n(l.variacoes), notas: n(l.notas), clientes: n(l.clientes), quantidade, faturado: r2(l.faturado),
                devolvido: r2(l.dev_valor), devolvido_quantidade: Number(n(l.dev_quantidade).toFixed(4)),
                preco_medio: quantidade ? r2(n(l.faturado) / quantidade) : 0,
                percentual: total ? r2((n(l.faturado) / total) * 100) : 0, acumulado: total ? r2((acumulado / total) * 100) : 0, classe,
                posicao_anterior: anterior,
                tendencia: !anterior ? 'novo' : anterior > posicao ? 'subiu' : anterior < posicao ? 'caiu' : 'igual',
                ultima: String(l.ultima || '').slice(0, 10),
            };
        });
        for (const k of Object.keys(classes)) classes[k].faturado = r2(classes[k].faturado);

        // Gráficos (da grade escolhida, ou de todas)
        const rp = { ...r };
        const filtro = filtroDaChave(escolhida, rp);
        const fimMes = new Date(`${ctx.fim}T12:00:00`);
        const ini12 = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - 11, 1));
        const [mensal, clientes, variacoes, [totDev]] = await Promise.all([
            consultar(`SELECT DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m') AS mes, SUM(${LIQUIDO}) AS faturado, SUM(${QUANTIDADE}) AS quantidade
                         ${de(ctx, q)}${filtro} GROUP BY mes ORDER BY mes`, { ...rp, ini: ini12, fim: ctx.fim }),
            consultar(`SELECT x.cliente AS codigo, ${NOME_CLIENTE} AS nome, x.quantidade, x.faturado
                         FROM (SELECT nf.CODIGO_CLI_FOR AS cliente, SUM(${QUANTIDADE}) AS quantidade, SUM(${LIQUIDO}) AS faturado
                                 ${de(ctx, q)}${filtro} GROUP BY nf.CODIGO_CLI_FOR HAVING faturado > 0 ORDER BY faturado DESC LIMIT 10) x
                         LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = x.cliente
                        ORDER BY x.faturado DESC`, rp),
            // Variações (produtos) da grade escolhida, as 10 que mais faturaram
            escolhida && escolhida.tipo === 'grade' ? consultar(`
                SELECT x.produto, TRIM(p.DESCRICAO) AS nome, x.quantidade, x.faturado, x.devolvido_quantidade,
                       (SELECT GROUP_CONCAT(CONCAT(TRIM(cg.DESCRICAO), ': ', TRIM(i.VALOR)) ORDER BY cg.ORDEM, cg.CODIGO SEPARATOR ' · ')
                          FROM ${pub()}.itens_grade i JOIN ${pub()}.carac_grade cg ON cg.CODIGO = i.CARAC
                         WHERE i.PRODUTO = x.produto AND TRIM(i.VALOR) <> '') AS caracteristicas
                  FROM (SELECT mp.PRODUTO AS produto, SUM(${QUANTIDADE}) AS quantidade, SUM(${LIQUIDO}) AS faturado,
                               SUM(${dev.daDevolucao('mp.QUANTIDADE')}) AS devolvido_quantidade
                          ${de(ctx, q)}${filtro} GROUP BY mp.PRODUTO HAVING faturado > 0 ORDER BY faturado DESC LIMIT 10) x
                  LEFT JOIN ${pub()}.cad_prod p ON p.CODIGO = x.produto
                 ORDER BY x.faturado DESC`, rp) : [],
            // Notas de devolução do período (das grades do ranking e das que ficaram fora)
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

        let detalhe = null;
        if (escolhida) {
            const linha = ranking.find((l) => l.chave === escolhida.chave) || null;
            const [qtd] = escolhida.tipo === 'grade'
                ? await consultar(`SELECT COUNT(*) AS n FROM ${pub()}.cad_prod WHERE GRADE = :g`, { g: escolhida.codigo }) : [{ n: 1 }];
            const cad = cadastro.get(escolhida.chave);
            detalhe = {
                chave: escolhida.chave, tipo: escolhida.tipo, codigo: escolhida.codigo,
                nome: cad ? cad.nome : (linha ? linha.nome : ''), marca: cad ? cad.marca : '', grupo: cad ? cad.grupo : '',
                ativo: cad ? cad.ativo !== 'N' : true, variacoes_cadastradas: n(qtd && qtd.n),
                ranking: linha, media_mensal: media,
                variacoes: variacoes.map((v) => ({ produto: v.produto, nome: v.nome || `Produto ${v.produto}`, caracteristicas: v.caracteristicas || '', quantidade: Number(n(v.quantidade).toFixed(4)), faturado: r2(v.faturado), devolvido_quantidade: Number(n(v.devolvido_quantidade).toFixed(4)) })),
            };
        }

        res.json({
            data_inicial: ctx.ini, data_final: ctx.fim, data_inicial_anterior: anoAnterior(ctx.ini), data_final_anterior: anoAnterior(ctx.fim),
            escopo: ctx.escopo, escopos_permitidos: ctx.permitidos, sem_departamento: ctx.sem_departamento, permissoes: { periodo: ctx.perm.periodo },
            pareto, limite_b: LIMITE_B, somente_grades: String(q.somente_grades || '').toUpperCase() === 'S',
            resumo: {
                faturado: r2(totalLiquido), faturado_ranking: r2(total), devolucoes, fora_ranking: fora, itens: ranking.length, grades: ranking.filter((l) => l.tipo === 'grade').length,
                quantidade: Number((ranking.reduce((s, l) => s + l.quantidade, 0) + fora.quantidade).toFixed(4)),
                itens_pareto: noPareto, percentual_itens_pareto: ranking.length ? r2((noPareto / ranking.length) * 100) : 0,
                faturado_pareto: r2(faturadoPareto), classes,
            },
            ranking, mensal: meses, media_mensal: media,
            clientes: clientes.map((c) => ({ codigo: c.codigo, nome: c.nome || `Cliente ${c.codigo}`, quantidade: Number(n(c.quantidade).toFixed(4)), faturado: r2(c.faturado) })),
            grade: detalhe,
        });
    } catch (erro) {
        console.error('Erro em grades_vendas:', erro);
        res.status(500).json({ message: 'Erro ao montar a segmentação de grade.' });
    }
};

module.exports.lerChave = lerChave;
module.exports.anoAnterior = anoAnterior;
