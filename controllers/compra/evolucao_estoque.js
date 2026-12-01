const helper = require('../../utils/helper.util');
const { comum } = require('./movimentacao_estoque');
const unidadesEstoque = require('../../services/estoque/unidades');

const { semPermissao, lerFiltros, consultar, PERMISSAO_CUSTOS, PRINCIPAL, PUBLICO, num, hoje } = comum;

/*
 * CRM e BI > Compras e Estoque > Evolução do estoque (SAX Web).
 *
 *   GET /evolucao_estoque?ano=&mes=&filial=&setor=&marca=&grupo=&fornecedor=
 *
 * Saldo do estoque no fim de cada um dos 12 meses até o mês escolhido (o mês atual vai até hoje), com o valor pelo
 * custo médio e pelo último custo, e a distribuição no fim do mês escolhido por marca, fornecedor (último
 * fornecedor do produto), setor e grupo, mais os produtos de maior valor.
 *
 * Saldo numa data = estoque atual do setor (prod_setor.ESTOQUE, o saldo oficial, como em Compras > Movimentação de
 * estoque) menos as entradas e mais as saídas registradas depois dela (mvto_produtos, E/S, não canceladas), na
 * unidade base (mvto_produtos.QUANTIDADE já está nela; saldo do setor = ESTOQUE × FATOR_QTDE). Custo de cada mês: o custo médio (e o último custo) gravado no último
 * movimento do produto até o fim do mês; sem movimento até ali, o custo atual do cadastro.
 *
 * Permissões: 051 - Produtos nos setores > Consultar (051.01) para ver; 009.11 (Visualizar custos) para os valores.
 * Quem não é supervisor e tem setores vinculados só vê esses setores.
 */

const p2 = (n) => String(n).padStart(2, '0');
const r2 = (v) => Math.round(num(v) * 100) / 100;
const r4 = (v) => Math.round(num(v) * 10000) / 10000;
const MESES_GRAFICO = 12;

/** Fim de cada mês (o mês corrente termina hoje), do mais antigo ao escolhido. */
function fimDosMeses(ano, mes) {
    const hj = hoje();
    const lista = [];
    for (let i = MESES_GRAFICO - 1; i >= 0; i--) {
        const d = new Date(ano, mes - 1 - i + 1, 0);
        const fim = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
        lista.push({ mes: fim.slice(0, 7), fim: fim > hj ? hj : fim });
    }
    return lista;
}

/** Último custo gravado nos movimentos (por produto) até a data ou dentro de cada mês. */
function custoUltimo(campo) {
    return `SUBSTRING_INDEX(GROUP_CONCAT(IF(m.${campo} > 0, m.${campo}, NULL) ORDER BY m.DATA_MVTO DESC, m.CODIGO DESC SEPARATOR '|'), '|', 1)`;
}

module.exports.painel = async function (req, res) {
    try {
        if (await semPermissao(req, res)) return;
        const q = req.query;
        const verCustos = await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId);
        const f = await lerFiltros(q, req.userId);

        const agora = hoje();
        let ano = parseInt(q.ano, 10);
        let mes = parseInt(q.mes, 10);
        if (!(ano > 1990 && ano < 2100)) ano = Number(agora.slice(0, 4));
        if (!(mes >= 1 && mes <= 12)) mes = Number(agora.slice(5, 7));
        if (`${ano}-${p2(mes)}` > agora.slice(0, 7)) { ano = Number(agora.slice(0, 4)); mes = Number(agora.slice(5, 7)); }
        const meses = fimDosMeses(ano, mes);
        const inicio = (() => { const d = new Date(`${meses[0].mes}-01T12:00:00`); d.setDate(0); return d.toLocaleDateString('sv-SE'); })();

        const base = {
            ano, mes, meses: meses.map((m) => m.mes), data_referencia: meses[meses.length - 1].fim, custos: verCustos,
            setores: f.setores.length,
        };
        if (!f.setores.length) return res.json({ ...base, serie: [], resumo: null, marcas: [], fornecedores: [], setores_lista: [], grupos: [], produtos: [] });

        // Filtros de produto
        const filtrosProduto = [];
        for (const [campo, coluna] of [['marca', 'IFNULL(p.MARCA, 0)'], ['grupo', 'IFNULL(p.GRUPO, 0)'], ['fornecedor', 'IFNULL(p.ULT_FORNECEDOR, 0)']]) {
            if (q[campo] === undefined || q[campo] === '' || !/^\d+$/.test(String(q[campo]))) continue;
            f[campo] = Number(q[campo]);
            filtrosProduto.push(`${coluna} = :${campo}`);
        }
        const juntaProduto = filtrosProduto.length ? `JOIN ${PUBLICO()}.cad_prod p ON p.CODIGO = {col} AND ${filtrosProduto.join(' AND ')}` : '';
        f.inicio = inicio;

        // Estoque atual por produto e setor, movimentos depois do início por mês e custos
        const [atuais, movimentos, custoAntes, custoMes] = await Promise.all([
            // Unidade base: saldo × fator da linha (zerado: o da unidade do setor, ou 1); mvto_produtos.QUANTIDADE já está nela
            consultar(`SELECT ps.PRODUTO produto, ps.SETOR setor, SUM(${unidadesEstoque.sql.saldoBase('ps', 'ups')}) qtd
                         FROM ${PRINCIPAL()}.prod_setor ps ${juntaProduto.replace('{col}', 'ps.PRODUTO')}
                         LEFT JOIN ${PUBLICO()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
                        WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores)
                        GROUP BY ps.PRODUTO, ps.SETOR`, f),
            consultar(`SELECT m.PRODUTO produto, m.SETOR setor, DATE_FORMAT(m.DATA_MVTO, '%Y-%m') mes,
                              SUM(IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE) liquido
                         FROM ${PRINCIPAL()}.mvto_produtos m ${juntaProduto.replace('{col}', 'm.PRODUTO')}
                        WHERE m.DATA_MVTO > :inicio AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S') AND m.SETOR IN (:setores)
                        GROUP BY m.PRODUTO, m.SETOR, mes`, f),
            verCustos ? consultar(`SELECT m.PRODUTO produto, ${custoUltimo('CUSTO_MEDIO')} medio, ${custoUltimo('ULT_CUSTO')} ultimo
                         FROM ${PRINCIPAL()}.mvto_produtos m ${juntaProduto.replace('{col}', 'm.PRODUTO')}
                        WHERE m.DATA_MVTO <= :inicio AND m.DATA_MVTO >= '1900-01-01' AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')
                        GROUP BY m.PRODUTO`, f) : [],
            verCustos ? consultar(`SELECT m.PRODUTO produto, DATE_FORMAT(m.DATA_MVTO, '%Y-%m') mes, ${custoUltimo('CUSTO_MEDIO')} medio, ${custoUltimo('ULT_CUSTO')} ultimo
                         FROM ${PRINCIPAL()}.mvto_produtos m ${juntaProduto.replace('{col}', 'm.PRODUTO')}
                        WHERE m.DATA_MVTO > :inicio AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')
                        GROUP BY m.PRODUTO, mes`, f) : [],
        ]);

        // Saldo de cada (produto, setor) no fim de cada mês
        const chave = (p, s) => `${p}|${s}`;
        const itens = new Map();
        for (const a of atuais) itens.set(chave(a.produto, a.setor), { produto: a.produto, setor: a.setor, atual: num(a.qtd), depois: {} });
        for (const m of movimentos) {
            const k = chave(m.produto, m.setor);
            if (!itens.has(k)) itens.set(k, { produto: m.produto, setor: m.setor, atual: 0, depois: {} });
            itens.get(k).depois[m.mes] = num(m.liquido);
        }
        const mesesChaves = meses.map((m) => m.mes);
        for (const it of itens.values()) {
            // saldo(fim do mês M) = atual − movimentos dos meses depois de M
            let acumulado = 0;
            const mesesDepois = Object.entries(it.depois).sort((a, b) => (a[0] < b[0] ? 1 : -1));
            it.saldo = {};
            let idx = 0;
            for (let i = mesesChaves.length - 1; i >= 0; i--) {
                const mesAtual = mesesChaves[i];
                while (idx < mesesDepois.length && mesesDepois[idx][0] > mesAtual) { acumulado += mesesDepois[idx][1]; idx++; }
                it.saldo[mesAtual] = it.atual - acumulado;
            }
        }
        const produtosUsados = [...new Set([...itens.values()].filter((it) => Object.values(it.saldo).some((v) => Math.abs(v) > 1e-6)).map((it) => it.produto))];

        // Cadastro (custos atuais, marca, grupo, fornecedor) dos produtos com saldo em algum mês
        const cadastro = new Map();
        for (let i = 0; i < produtosUsados.length; i += 5000) {
            const parte = produtosUsados.slice(i, i + 5000);
            const linhas = await consultar(`
                SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, p.CUSTO_MEDIO medio, p.ULT_CUSTO ultimo,
                       IFNULL(p.MARCA, 0) marca, IFNULL(NULLIF(TRIM(ma.DESCRICAO), ''), 'Sem marca') marca_nome,
                       IFNULL(p.GRUPO, 0) grupo, IFNULL(NULLIF(TRIM(g.NOME), ''), 'Sem grupo') grupo_nome,
                       IFNULL(p.ULT_FORNECEDOR, 0) fornecedor,
                       IFNULL(NULLIF(TRIM(fo.NOME_FANTASIA), ''), IFNULL(NULLIF(TRIM(fo.RAZAO_SOCIAL), ''), 'Sem fornecedor')) fornecedor_nome
                  FROM ${PUBLICO()}.cad_prod p
                  LEFT JOIN ${PUBLICO()}.cad_pmar ma ON ma.CODIGO = p.MARCA
                  LEFT JOIN ${PUBLICO()}.cad_pgru g ON g.CODIGO = p.GRUPO
                  LEFT JOIN ${PUBLICO()}.cad_forn fo ON fo.CODIGO = p.ULT_FORNECEDOR
                 WHERE p.CODIGO IN (:codigos)`, { codigos: parte });
            for (const l of linhas) cadastro.set(l.codigo, l);
        }
        const nomesSetores = new Map((await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRINCIPAL()}.setores WHERE CODIGO IN (:setores)`, f)).map((s) => [s.codigo, s.nome]));

        // Custo de cada produto no fim de cada mês
        const custos = new Map(); // produto -> { mes: [medio, ultimo] }
        if (verCustos) {
            const antes = new Map(custoAntes.map((c) => [c.produto, [num(c.medio), num(c.ultimo)]]));
            const porMes = new Map();
            for (const c of custoMes) {
                if (!porMes.has(c.produto)) porMes.set(c.produto, {});
                porMes.get(c.produto)[c.mes] = [num(c.medio), num(c.ultimo)];
            }
            for (const codigo of produtosUsados) {
                const cad = cadastro.get(codigo) || {};
                let [medio, ultimo] = antes.get(codigo) || [0, 0];
                const pm = porMes.get(codigo) || {};
                const doMes = {};
                // movimentos entre o início e o primeiro mês do gráfico (não há: o início é o fim do mês anterior)
                for (const m of mesesChaves) {
                    if (pm[m]) { if (pm[m][0] > 0) medio = pm[m][0]; if (pm[m][1] > 0) ultimo = pm[m][1]; }
                    doMes[m] = [medio > 0 ? medio : num(cad.medio), ultimo > 0 ? ultimo : num(cad.ultimo)];
                }
                custos.set(codigo, doMes);
            }
        }

        // Série mensal e agrupamentos no mês escolhido
        const serie = mesesChaves.map((m) => ({ mes: m, quantidade: 0, valor_medio: 0, valor_ultimo: 0, negativos: 0 }));
        const ref = mesesChaves[mesesChaves.length - 1];
        const anterior = mesesChaves[mesesChaves.length - 2];
        const grupos = { marcas: new Map(), fornecedores: new Map(), setores_lista: new Map(), grupos: new Map() };
        const porProduto = new Map();
        const somar = (mapa, id, nome, qtd, vm, vu, produto) => {
            if (!mapa.has(id)) mapa.set(id, { id, nome, quantidade: 0, valor_medio: 0, valor_ultimo: 0, produtos: new Set() });
            const g = mapa.get(id);
            g.quantidade += qtd; g.valor_medio += vm; g.valor_ultimo += vu;
            if (Math.abs(qtd) > 1e-6) g.produtos.add(produto);
        };
        const negativosRef = new Set();
        for (const it of itens.values()) {
            const cad = cadastro.get(it.produto);
            if (!cad) continue;
            const cp = custos.get(it.produto) || {};
            serie.forEach((s) => {
                const qtd = it.saldo[s.mes];
                const [cm, cu] = cp[s.mes] || [0, 0];
                s.quantidade += qtd;
                s.valor_medio += qtd * cm;
                s.valor_ultimo += qtd * cu;
            });
            const qtd = it.saldo[ref];
            const [cm, cu] = cp[ref] || [0, 0];
            const vm = qtd * cm;
            const vu = qtd * cu;
            somar(grupos.marcas, cad.marca, cad.marca_nome, qtd, vm, vu, it.produto);
            somar(grupos.fornecedores, cad.fornecedor, cad.fornecedor_nome, qtd, vm, vu, it.produto);
            somar(grupos.setores_lista, it.setor, nomesSetores.get(it.setor) || `Setor ${it.setor}`, qtd, vm, vu, it.produto);
            somar(grupos.grupos, cad.grupo, cad.grupo_nome, qtd, vm, vu, it.produto);
            if (!porProduto.has(it.produto)) porProduto.set(it.produto, { produto: it.produto, descricao: cad.descricao, marca: cad.marca_nome, grupo: cad.grupo_nome, quantidade: 0, anterior: 0, custo_medio: cm, ultimo_custo: cu });
            const pp = porProduto.get(it.produto);
            pp.quantidade += qtd;
            pp.anterior += it.saldo[anterior] || 0;
        }
        // Produtos com saldo negativo no mês escolhido (somando os setores)
        let valorNegativos = 0;
        for (const pp of porProduto.values()) {
            if (pp.quantidade < -1e-6) { negativosRef.add(pp.produto); valorNegativos += pp.quantidade * pp.custo_medio; }
        }
        serie.forEach((s) => {
            s.quantidade = r4(s.quantidade);
            s.valor_medio = verCustos ? r2(s.valor_medio) : null;
            s.valor_ultimo = verCustos ? r2(s.valor_ultimo) : null;
        });

        const lista = (mapa) => [...mapa.values()].map((g) => ({
            id: g.id, nome: g.nome, quantidade: r4(g.quantidade), produtos: g.produtos.size,
            valor_medio: verCustos ? r2(g.valor_medio) : null, valor_ultimo: verCustos ? r2(g.valor_ultimo) : null,
        })).filter((g) => Math.abs(g.quantidade) > 1e-6 || g.produtos).sort((a, b) => b.quantidade - a.quantidade);
        const atualS = serie[serie.length - 1];
        const antS = serie[serie.length - 2];
        const variacao = (a, b) => (b ? r2(((a - b) / Math.abs(b)) * 100) : null);
        const produtos = [...porProduto.values()].map((p) => ({
            produto: p.produto, descricao: p.descricao, marca: p.marca, grupo: p.grupo,
            quantidade: r4(p.quantidade), anterior: r4(p.anterior),
            custo_medio: verCustos ? r4(p.custo_medio) : null, valor_medio: verCustos ? r2(p.quantidade * p.custo_medio) : null,
            ultimo_custo: verCustos ? r4(p.ultimo_custo) : null, valor_ultimo: verCustos ? r2(p.quantidade * p.ultimo_custo) : null,
        })).filter((p) => Math.abs(p.quantidade) > 1e-6)
            .sort((a, b) => (verCustos ? Math.abs(b.valor_medio) - Math.abs(a.valor_medio) : Math.abs(b.quantidade) - Math.abs(a.quantidade)))
            .slice(0, 50);

        res.json({
            ...base, serie,
            resumo: {
                quantidade: { valor: atualS.quantidade, anterior: antS.quantidade, variacao: variacao(atualS.quantidade, antS.quantidade) },
                valor_medio: verCustos ? { valor: atualS.valor_medio, anterior: antS.valor_medio, variacao: variacao(atualS.valor_medio, antS.valor_medio) } : null,
                valor_ultimo: verCustos ? { valor: atualS.valor_ultimo, anterior: antS.valor_ultimo, variacao: variacao(atualS.valor_ultimo, antS.valor_ultimo) } : null,
                produtos: [...porProduto.values()].filter((p) => p.quantidade > 1e-6).length,
                negativos: negativosRef.size, valor_negativos: verCustos ? r2(valorNegativos) : null,
            },
            marcas: lista(grupos.marcas), fornecedores: lista(grupos.fornecedores), setores_lista: lista(grupos.setores_lista), grupos: lista(grupos.grupos),
            produtos,
        });
    } catch (erro) {
        console.error('Erro em evolucao_estoque:', erro);
        res.status(500).json({ message: 'Erro ao montar a evolução do estoque.' });
    }
};

/** Marcas, grupos e fornecedores para os filtros da tela. */
module.exports.opcoes = async function (req, res) {
    try {
        if (await semPermissao(req, res)) return;
        const [marcas, grupos] = await Promise.all([
            consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${PUBLICO()}.cad_pmar WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`, {}),
            consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PUBLICO()}.cad_pgru WHERE TRIM(NOME) <> '' ORDER BY NOME`, {}),
        ]);
        res.json({ marcas, grupos, custos: await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId) });
    } catch (erro) {
        console.error('Erro em evolucao_estoque/opcoes:', erro);
        res.status(500).json({ message: 'Erro ao carregar os filtros da evolução do estoque.' });
    }
};
