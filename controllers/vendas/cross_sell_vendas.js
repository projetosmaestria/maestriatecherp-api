const { comum } = require('./painel_vendas');
const { contexto } = require('./lucratividade_vendas');

const { condicoes, consultar, n, r2, pri, pub } = comum;

/*
 * CRM e BI > Vendas e Faturamento > Cross-sell (SAX Web): análise de cesta de compras.
 *
 *   GET /cross_sell_vendas?data_inicial=&data_final=&filial=&escopo=&vendedor=&tipo=grupo|marca|produto&item=&dimensao=grupo|marca
 *
 * Considera as notas não canceladas de transações com "Gerar BI" (as mesmas do painel de Vendas) e os itens de
 * produto delas (mvto_produtos TIPO 'F', não cancelados). Para o item analisado (um grupo, marca ou produto):
 *   - vendas com o item: notas que têm o item, faturamento (TOTAL_NF) e ticket dessas notas;
 *   - associados: para cada grupo ou marca ("dimensao"), em quantas dessas notas ele também aparece (sem contar as
 *     linhas do próprio item), o % sobre as vendas com o item e a força da associação (lift = % junto ÷ % do
 *     associado em todas as vendas; acima de 1, aparece junto mais do que o normal);
 *   - os 20 produtos que mais aparecem junto.
 * Sem "item", analisa o mais vendido do tipo. "itens" traz as opções do tipo (até 500, pelas vendas).
 *
 * Permissões 394 (Dashboard de Vendas): .01 Acessar; .02/.03 ampliam o escopo; sem .05 o período é o mês atual.
 */

const TIPOS = {
    grupo: { coluna: 'IFNULL(p.GRUPO, 0)', nome: (a) => `IFNULL(NULLIF(TRIM(${a}.NOME), ''), 'Sem grupo')`, tabela: 'cad_pgru', chave: 'CODIGO' },
    marca: { coluna: 'IFNULL(p.MARCA, 0)', nome: (a) => `IFNULL(NULLIF(TRIM(${a}.DESCRICAO), ''), 'Sem marca')`, tabela: 'cad_pmar', chave: 'CODIGO' },
    produto: { coluna: 'mp.PRODUTO', nome: (a) => `IFNULL(NULLIF(TRIM(${a}.DESCRICAO), ''), 'Produto sem cadastro')`, tabela: 'cad_prod', chave: 'CODIGO' },
};
const LIMITE_ITENS = 500;

/** Notas do período (escopo, empresa, vendedor) com os itens de produto. */
function itens(ctx, q) {
    const r = ctx.replacements;
    let filtro = '';
    if (q.vendedor !== undefined && q.vendedor !== '') {
        r.vendedor = n(q.vendedor);
        filtro = ' AND IFNULL(vn.VENDEDOR, 0) = :vendedor';
    }
    return `
      FROM ${pri()}.cad_nf nf
      JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.GERAR_BI = 'S'
      JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND IFNULL(mp.CANCELADA, 'N') <> 'S'
      LEFT JOIN ${pri()}.vend_nf vn ON vn.COD_NF = nf.CODIGO AND vn.SEQ = 1
      LEFT JOIN ${pub()}.cad_prod p ON p.CODIGO = mp.PRODUTO
     WHERE nf.DATA_EMISSAO BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'
       ${condicoes(ctx, 'vn.VENDEDOR', 'nf.FILIAL')}${filtro}`;
}

module.exports.painel = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'a análise de cross-sell' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        const q = req.query;
        const tipo = TIPOS[q.tipo] ? q.tipo : 'grupo';
        const dimensao = q.dimensao === 'marca' ? 'marca' : 'grupo';
        const T = TIPOS[tipo];
        const D = TIPOS[dimensao];
        const r = ctx.replacements;
        const de = itens(ctx, q);

        // Opções do tipo (as mais vendidas primeiro) e o total de vendas com produto no período
        const [opcoes, [total]] = await Promise.all([
            consultar(`SELECT x.cs_id AS id, ${T.nome('c')} AS nome, x.notas
                         FROM (SELECT ${T.coluna} AS cs_id, COUNT(DISTINCT nf.CODIGO) AS notas ${de} GROUP BY cs_id ORDER BY notas DESC LIMIT ${LIMITE_ITENS}) x
                         LEFT JOIN ${pub()}.${T.tabela} c ON c.${T.chave} = x.cs_id
                        ORDER BY x.notas DESC, nome`, r),
            consultar(`SELECT COUNT(DISTINCT nf.CODIGO) AS notas ${de}`, r),
        ]);
        const totalNotas = n(total.notas);
        let item = q.item !== undefined && q.item !== '' ? n(q.item) : (opcoes.length ? n(opcoes[0].id) : null);
        const base = {
            data_inicial: ctx.ini, data_final: ctx.fim, escopo: ctx.escopo, escopos_permitidos: ctx.permitidos,
            sem_departamento: ctx.sem_departamento, permissoes: { periodo: ctx.perm.periodo },
            tipo, dimensao, total_notas: totalNotas,
            itens: opcoes.map((o) => ({ id: n(o.id), nome: o.nome, notas: n(o.notas) })),
        };
        if (item === null) return res.json({ ...base, item: null, associados: [], produtos: [] });

        // Notas que têm o item analisado
        r.item = item;
        const alvo = `SELECT DISTINCT nf.CODIGO AS nota ${de} AND ${T.coluna} = :item`;
        const semItem = tipo === 'produto' ? 'mp.PRODUTO <> :item' : `${T.coluna} <> :item`;
        const [[resumo], [cadastro], juntos, geral, produtos] = await Promise.all([
            consultar(`SELECT COUNT(*) AS notas, IFNULL(SUM(n2.TOTAL_NF), 0) AS faturado,
                              IFNULL(AVG((SELECT COUNT(DISTINCT x.PRODUTO) FROM ${pri()}.mvto_produtos x
                                           WHERE x.CHAVE_MVTO = n2.CODIGO AND x.TIPO = 'F' AND IFNULL(x.CANCELADA, 'N') <> 'S')), 0) AS produtos_por_venda
                         FROM (${alvo}) a JOIN ${pri()}.cad_nf n2 ON n2.CODIGO = a.nota`, r),
            consultar(`SELECT ${T.nome('c')} AS nome FROM (SELECT :item AS id) x LEFT JOIN ${pub()}.${T.tabela} c ON c.${T.chave} = x.id`, r),
            consultar(`SELECT ${D.coluna} AS cs_id, COUNT(DISTINCT nf.CODIGO) AS notas
                         ${de} AND nf.CODIGO IN (SELECT a.nota FROM (${alvo}) a) AND ${semItem}
                        GROUP BY cs_id`, r),
            consultar(`SELECT ${D.coluna} AS cs_id, COUNT(DISTINCT nf.CODIGO) AS notas ${de} GROUP BY cs_id`, r),
            consultar(`SELECT x.cs_id AS id, ${TIPOS.produto.nome('c')} AS nome, x.notas
                         FROM (SELECT mp.PRODUTO AS cs_id, COUNT(DISTINCT nf.CODIGO) AS notas
                                 ${de} AND nf.CODIGO IN (SELECT a.nota FROM (${alvo}) a) AND ${semItem}
                                GROUP BY mp.PRODUTO ORDER BY notas DESC LIMIT 20) x
                         LEFT JOIN ${pub()}.cad_prod c ON c.CODIGO = x.cs_id
                        ORDER BY x.notas DESC, nome`, r),
        ]);
        const notasCom = n(resumo.notas);
        const nomes = new Map((await consultar(`SELECT ${D.chave} AS id, ${D.nome('c')} AS nome FROM ${pub()}.${D.tabela} c`)).map((l) => [n(l.id), l.nome]));
        const geralPorId = new Map(geral.map((l) => [n(l.cs_id), n(l.notas)]));
        const associados = juntos.map((l) => {
            const id = n(l.cs_id);
            const notas = n(l.notas);
            const percentual = notasCom ? (notas / notasCom) * 100 : 0;
            const notasGeral = geralPorId.get(id) || 0;
            const presencaGeral = totalNotas ? (notasGeral / totalNotas) * 100 : 0;
            return {
                id, nome: nomes.get(id) || (id ? `Código ${id}` : dimensao === 'grupo' ? 'Sem grupo' : 'Sem marca'),
                notas, percentual: r2(percentual), presenca_geral: r2(presencaGeral), notas_geral: notasGeral,
                lift: presencaGeral ? r2(percentual / presencaGeral) : null,
            };
        }).sort((a, b) => b.notas - a.notas || a.nome.localeCompare(b.nome));

        res.json({
            ...base,
            item: {
                id: item, nome: (cadastro && cadastro.nome) || String(item), notas: notasCom,
                percentual_vendas: totalNotas ? r2((notasCom / totalNotas) * 100) : 0,
                faturado: r2(resumo.faturado), ticket: notasCom ? r2(n(resumo.faturado) / notasCom) : 0,
                produtos_por_venda: r2(resumo.produtos_por_venda),
            },
            associados,
            produtos: produtos.map((p) => ({ id: n(p.id), nome: p.nome, notas: n(p.notas), percentual: notasCom ? r2((n(p.notas) / notasCom) * 100) : 0 })),
        });
    } catch (erro) {
        console.error('Erro em cross_sell_vendas:', erro);
        res.status(500).json({ message: 'Erro ao montar a análise de cross-sell.' });
    }
};

/** Vendedores do escopo para o filtro da tela. */
module.exports.opcoes = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'a análise de cross-sell' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        let vendedores;
        if (ctx.escopo === 'todos') vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend ORDER BY NOME`);
        else if (ctx.escopo === 'departamento') {
            vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE DEPARTAMENTO_ID = :d ORDER BY NOME`, { d: ctx.departamento });
        } else vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE CODIGO = :u`, { u: ctx.usuario });
        res.json({ vendedores, escopo: ctx.escopo, escopos_permitidos: ctx.permitidos, permissoes: { periodo: ctx.perm.periodo } });
    } catch (erro) {
        console.error('Erro em cross_sell_vendas/opcoes:', erro);
        res.status(500).json({ message: 'Erro ao carregar os filtros da análise de cross-sell.' });
    }
};
