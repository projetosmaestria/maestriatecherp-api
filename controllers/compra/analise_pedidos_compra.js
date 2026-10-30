const helper = require('../../utils/helper.util');
const { comum } = require('../vendas/painel_vendas');

const { filiaisDoUsuario, consultar, dataValida, iso, n, r2, pri, pub } = comum;

/*
 * CRM e BI > Compras e Estoque > Pedidos de compra (SAX Web): análise dos pedidos de compra (cad_comp/pro_comp).
 *
 *   GET /analise_pedidos_compra?data_inicial=&data_final=&filial=&fornecedor=&comprador=&forma=&situacoes=AI,AP,FP,FI,BM
 *
 * Data da compra = data do pedido (DATA_PEDIDO; sem ela, a data de cadastro). Por padrão entram os pedidos
 * (aprovados, aprovados parcial, faturados parcial, finalizados e baixados); "situacoes" aceita outras (EA, RE, CA).
 * Devolve totais (com o mesmo período um mês antes), evolução de 12 meses, valor por forma de pagamento,
 * fornecedor, comprador e situação, os produtos mais comprados e a lista de pedidos (até 3.000).
 *
 * Permissão 027 - Orçamentos (compra): .01 Consultar. Quem não é supervisor vê só as empresas liberadas para ele.
 */

const PERMISSAO = '027.01';
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; 027 - Orçamentos';
const SITUACOES = {
    EA: 'Em aberto', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Finalizado',
    BM: 'Baixado', RE: 'Reprovado', CA: 'Cancelado',
};
const PADRAO = ['AI', 'AP', 'FP', 'FI', 'BM'];
const LIMITE_PEDIDOS = 3000;
const DATA = "IF(c.DATA_PEDIDO > '1900-01-01', c.DATA_PEDIDO, c.DATA_CADASTRO)";
const NOME_FORNECEDOR = "IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(f.NOME_FANTASIA), IFNULL(NULLIF(TRIM(f.RAZAO_SOCIAL), ''), 'Sem fornecedor'))";
const NOME_COMPRADOR = "IFNULL(NULLIF(TRIM(v.NOME), ''), IFNULL(NULLIF(TRIM(v.APELIDO), ''), 'Sem comprador'))";
const NOME_FORMA = "IFNULL(NULLIF(TRIM(fp.DESCRICAO), ''), 'Sem forma de pagamento')";

function mesAnterior(dataIso) {
    const [a, m, d] = dataIso.split('-').map(Number);
    const ultimo = new Date(a, m - 1, 0).getDate();
    return iso(new Date(a, m - 2, Math.min(d, ultimo)));
}

/** FROM/WHERE dos pedidos com os filtros (período em :ini/:fim). */
function pedidos(f) {
    const cond = [`${DATA} BETWEEN :ini AND :fim`, 'c.SITUACAO IN (:situacoes)'];
    if (f.filiais) cond.push('c.FILIAL IN (:filiais)');
    if (f.fornecedor !== null) cond.push('c.FORNECEDOR = :fornecedor');
    if (f.comprador !== null) cond.push('c.COMPRADOR = :comprador');
    if (f.forma !== null) cond.push('c.FORMA_PAGAMENTO = :forma');
    return `
      FROM ${pri()}.cad_comp c
      LEFT JOIN ${pub()}.cad_forn f ON f.CODIGO = c.FORNECEDOR
      LEFT JOIN ${pub()}.cad_vend v ON v.CODIGO = c.COMPRADOR
      LEFT JOIN ${pub()}.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0
     WHERE ${cond.join(' AND ')}`;
}

const numero = (v) => (v === undefined || v === null || v === '' || !/^\d+$/.test(String(v)) ? null : Number(v));
const variacao = (a, b) => (b ? r2(((a - b) / Math.abs(b)) * 100) : null);

module.exports.painel = async function (req, res) {
    try {
        if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
            return res.status(403).json({ message: `Você não tem permissão para consultar os pedidos de compra.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Consultar (${PERMISSAO})</small>` });
        }
        const q = req.query;
        const hoje = iso(new Date());
        let ini = dataValida(q.data_inicial) ? q.data_inicial : `${hoje.slice(0, 8)}01`;
        let fim = dataValida(q.data_final) ? q.data_final : hoje;
        if (fim < ini) [ini, fim] = [fim, ini];
        if ((new Date(fim) - new Date(ini)) / 86400000 > 366 * 3) return res.status(422).json({ message: 'Escolha um período de até três anos.' });

        const tudo = helper.ehSupervisor(req.supervisor) || req.restrito;
        let filiais = await filiaisDoUsuario(req, tudo);
        const filial = numero(q.filial);
        if (filial !== null) {
            if (filiais && !filiais.includes(filial)) return res.status(403).json({ message: 'Esta empresa não está liberada para você.' });
            filiais = [filial];
        }
        if (filiais && !filiais.length) filiais = [-1];
        const pedidas = String(q.situacoes || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => SITUACOES[s]);
        const f = {
            filiais, situacoes: pedidas.length ? pedidas : PADRAO,
            fornecedor: numero(q.fornecedor), comprador: numero(q.comprador), forma: numero(q.forma),
        };
        const r = { filiais: filiais || [], situacoes: f.situacoes, fornecedor: f.fornecedor, comprador: f.comprador, forma: f.forma };
        const de = pedidos(f);
        const iniAnt = mesAnterior(ini);
        const fimAnt = mesAnterior(fim);
        const fimMes = new Date(`${fim}T12:00:00`);
        const ini12 = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - 11, 1));
        const itens = `SELECT p.ORDEM, SUM(p.QUANTIDADE) AS quantidade, COUNT(*) AS itens FROM ${pri()}.pro_comp p GROUP BY p.ORDEM`;

        const [[atual], [anterior], mensal, porForma, porFornecedor, porComprador, porSituacao, produtos, lista, [contagem]] = await Promise.all([
            consultar(`SELECT COUNT(*) pedidos, IFNULL(SUM(c.TOTAL_GERAL), 0) valor, COUNT(DISTINCT c.FORNECEDOR) fornecedores,
                              IFNULL((SELECT SUM(p.QUANTIDADE) FROM ${pri()}.pro_comp p WHERE p.ORDEM IN (SELECT c.CODIGO ${de})), 0) quantidade
                         ${de}`, { ...r, ini, fim }),
            consultar(`SELECT COUNT(*) pedidos, IFNULL(SUM(c.TOTAL_GERAL), 0) valor,
                              IFNULL((SELECT SUM(p.QUANTIDADE) FROM ${pri()}.pro_comp p WHERE p.ORDEM IN (SELECT c.CODIGO ${de})), 0) quantidade
                         ${de}`, { ...r, ini: iniAnt, fim: fimAnt }),
            consultar(`SELECT DATE_FORMAT(${DATA}, '%Y-%m') mes, COUNT(*) pedidos, SUM(c.TOTAL_GERAL) valor ${de} GROUP BY mes`, { ...r, ini: ini12, fim }),
            consultar(`SELECT c.FORMA_PAGAMENTO cs_id, MAX(${NOME_FORMA}) nome, COUNT(*) pedidos, SUM(c.TOTAL_GERAL) valor ${de} GROUP BY cs_id ORDER BY valor DESC`, { ...r, ini, fim }),
            consultar(`SELECT c.FORNECEDOR cs_id, MAX(${NOME_FORNECEDOR}) nome, COUNT(*) pedidos, SUM(c.TOTAL_GERAL) valor ${de} GROUP BY cs_id ORDER BY valor DESC`, { ...r, ini, fim }),
            consultar(`SELECT c.COMPRADOR cs_id, MAX(${NOME_COMPRADOR}) nome, COUNT(*) pedidos, SUM(c.TOTAL_GERAL) valor ${de} GROUP BY cs_id ORDER BY valor DESC`, { ...r, ini, fim }),
            consultar(`SELECT c.SITUACAO cs_id, COUNT(*) pedidos, SUM(c.TOTAL_GERAL) valor ${de} GROUP BY cs_id ORDER BY valor DESC`, { ...r, ini, fim }),
            consultar(`SELECT p.PRODUTO cs_id, MAX(IFNULL(NULLIF(TRIM(pr.DESCRICAO), ''), CONCAT('Produto ', p.PRODUTO))) nome,
                              SUM(p.QUANTIDADE) quantidade, SUM(p.QUANTIDADE * p.UNITARIO - p.DESCONTO) valor, COUNT(DISTINCT p.ORDEM) pedidos
                         FROM ${pri()}.pro_comp p
                         JOIN (SELECT c.CODIGO ${de}) x ON x.CODIGO = p.ORDEM
                         LEFT JOIN ${pub()}.cad_prod pr ON pr.CODIGO = p.PRODUTO
                        GROUP BY cs_id ORDER BY valor DESC LIMIT 15`, { ...r, ini, fim }),
            consultar(`SELECT c.CODIGO codigo, DATE_FORMAT(${DATA}, '%Y-%m-%d') data, IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) recebimento,
                              c.TOTAL_GERAL valor, c.SITUACAO situacao, c.FORNECEDOR fornecedor_id, ${NOME_FORNECEDOR} fornecedor, ${NOME_COMPRADOR} comprador,
                              ${NOME_FORMA} forma, IFNULL(i.itens, 0) itens, IFNULL(i.quantidade, 0) quantidade
                         ${de.replace('WHERE', `LEFT JOIN (${itens}) i ON i.ORDEM = c.CODIGO\n     WHERE`)}
                        ORDER BY data DESC, c.CODIGO DESC LIMIT ${LIMITE_PEDIDOS}`, { ...r, ini, fim }),
            consultar(`SELECT COUNT(*) total ${de}`, { ...r, ini, fim }),
        ]);

        const meses = [];
        for (let i = 0; i < 12; i++) {
            const d = new Date(fimMes.getFullYear(), fimMes.getMonth() - 11 + i, 1);
            const chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const l = mensal.find((x) => x.mes === chave) || {};
            meses.push({ mes: chave, pedidos: n(l.pedidos), valor: r2(l.valor) });
        }
        const grupo = (lista) => lista.map((l) => ({ id: n(l.cs_id), nome: l.nome, pedidos: n(l.pedidos), valor: r2(l.valor) }));
        const pedidosAtu = n(atual.pedidos);
        const valorAtu = r2(atual.valor);
        res.json({
            data_inicial: ini, data_final: fim, comparado_com: { data_inicial: iniAnt, data_final: fimAnt },
            situacoes: f.situacoes, situacoes_nomes: SITUACOES,
            resumo: {
                valor: { valor: valorAtu, anterior: r2(anterior.valor), variacao: variacao(valorAtu, r2(anterior.valor)) },
                pedidos: { valor: pedidosAtu, anterior: n(anterior.pedidos), variacao: variacao(pedidosAtu, n(anterior.pedidos)) },
                quantidade: { valor: Number(n(atual.quantidade).toFixed(4)), anterior: Number(n(anterior.quantidade).toFixed(4)), variacao: variacao(n(atual.quantidade), n(anterior.quantidade)) },
                ticket: pedidosAtu ? r2(valorAtu / pedidosAtu) : 0,
                fornecedores: n(atual.fornecedores),
            },
            mensal: meses,
            formas: grupo(porForma), fornecedores: grupo(porFornecedor), compradores: grupo(porComprador),
            situacoes_valor: porSituacao.map((l) => ({ id: l.cs_id, nome: SITUACOES[l.cs_id] || l.cs_id, pedidos: n(l.pedidos), valor: r2(l.valor) })),
            produtos: produtos.map((p) => ({ id: n(p.cs_id), nome: p.nome, quantidade: Number(n(p.quantidade).toFixed(4)), valor: r2(p.valor), pedidos: n(p.pedidos) })),
            pedidos: lista.map((l) => ({
                codigo: l.codigo, data: l.data, recebimento: l.recebimento, valor: r2(l.valor), situacao: l.situacao, situacao_nome: SITUACOES[l.situacao] || l.situacao,
                fornecedor_id: l.fornecedor_id, fornecedor: l.fornecedor, comprador: l.comprador, forma: l.forma, itens: n(l.itens), quantidade: Number(n(l.quantidade).toFixed(4)),
            })),
            total_pedidos: n(contagem.total), limitado: n(contagem.total) > LIMITE_PEDIDOS,
        });
    } catch (erro) {
        console.error('Erro em analise_pedidos_compra:', erro);
        res.status(500).json({ message: 'Erro ao montar a análise de pedidos de compra.' });
    }
};
