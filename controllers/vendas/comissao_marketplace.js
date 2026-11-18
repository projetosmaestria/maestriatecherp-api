const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const mktp = require('../../services/vendas/comissao_marketplace');

/*
 * Comissão marketplace do pedido (Mais ações de Vendas > Pedidos/Orçamentos e prévia), só leitura:
 *
 *   GET /pedidos_venda/:id/comissao_marketplace   696.01 (Gerenciador de comissão marketplace > Acessar)
 *
 * Demonstrativo como o do desktop (uFrmDemonstrativoComissaoMarketplace.pas): quadro PEDIDO (valor de venda e frete),
 * COMISSÕES/DETALHES (cada componente com a origem: regra, planilha do desktop, lançamento manual ou planilha importada
 * na web; a regra que perde para a planilha aparece como "previsto"), FRETE (real, canal e empresa), custo médio
 * (quantidade × custo médio), resultado e margem. Cálculo em services/vendas/comissao_marketplace.js.
 * Também usado pela Lucratividade de pedidos (tabelasExistentes).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;

const consultar = (sql, replacements = {}) => db_principal.query(sql, { replacements, type: QueryTypes.SELECT });

// Tabelas opcionais (a da conciliação marketplace da web só existe onde o script foi aplicado), por banco
const cacheTabelas = new Map();
async function tabelasExistentes() {
    const banco = PRI();
    const guardado = cacheTabelas.get(banco);
    if (guardado && Date.now() - guardado.em < 10 * 60 * 1000) return guardado.tabelas;
    const linhas = await consultar(`SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco
        AND TABLE_NAME IN ('comissao_marketplace', 'tipo_lancamento_comis_marketplace', 'marketplace_movimento')`, { banco });
    const nomes = new Set(linhas.map((l) => l.t));
    const tabelas = { comissao: nomes.has('comissao_marketplace'), tipos: nomes.has('tipo_lancamento_comis_marketplace'), web: nomes.has('marketplace_movimento') };
    cacheTabelas.set(banco, { em: Date.now(), tabelas });
    return tabelas;
}

/** Demonstrativo do pedido (código já conferido pela rota). null se o pedido não existe. */
async function demonstrativo(codigo) {
    const [pedido] = await consultar(`
        SELECT o.CODIGO AS codigo, o.TIPO AS tipo, o.SITUACAO AS situacao, o.FILIAL AS filial, o.ID_INTERNA AS id_interna,
               o.PEDIDO_PARCEIRO_PRECODE AS pedido_externo, IFNULL(o.MARKETPLACE, 'N') AS marketplace,
               o.MARKETPLACE_INTERMEDIADOR_ID AS intermediador_id,
               COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) AS intermediador, TRIM(f.RAZAO_SOCIAL) AS intermediador_razao,
               COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) AS cliente, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') AS data,
               o.TOTAL_PRODUTOS AS total_produtos, o.DESC_PROD AS desc_prod, o.TOTAL_IPI AS total_ipi,
               o.VALOR_FRETE AS valor_frete, o.VALOR_FRETE_API AS valor_frete_api, o.TOTAL_GERAL AS total_geral
          FROM ${PRI()}.cad_orca o
          LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = o.MARKETPLACE_INTERMEDIADOR_ID
          LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
         WHERE o.CODIGO = :codigo`, { codigo });
    if (!pedido) return null;

    const tabelas = await tabelasExistentes();
    let mk = {};
    if (tabelas.comissao || tabelas.web) {
        const pedidosCm = 'cm.PEDIDO_ID = :codigo';
        let sql;
        if (tabelas.comissao) {
            sql = mktp.sqlComponentes({ pri: PRI(), pedidosCm, pedidosWeb: 'o2.CODIGO = :codigo', web: tabelas.web, tipos: tabelas.tipos });
        } else {
            sql = `(SELECT * FROM (${mktp.sqlWeb({ pri: PRI(), pedidos: 'o2.CODIGO = :codigo' })}) w)`;
        }
        const [linha] = await consultar(`SELECT * FROM ${sql} mk WHERE mk.pedido = :codigo`, { codigo });
        mk = linha || {};
    }
    const [custo] = await consultar(`SELECT IFNULL(SUM(p.QUANTIDADE * p.CUSTO_MEDIO), 0) AS custo, COUNT(*) AS itens
        FROM ${PRI()}.pro_orca p WHERE p.ORCAMENTO = :codigo`, { codigo });

    const d = mktp.montarDemonstrativo({ pedido, mk, custo: custo.custo });
    const limpo = (t) => String(t ?? '').replace(/\0/g, '').trim();
    return {
        pedido: {
            codigo: pedido.codigo, situacao: pedido.situacao, data: pedido.data, cliente: limpo(pedido.cliente),
            id_interna: limpo(pedido.id_interna), pedido_externo: limpo(pedido.pedido_externo), marketplace: d.marketplace,
            intermediador_id: Number(pedido.intermediador_id) || null, intermediador: limpo(pedido.intermediador), intermediador_razao: limpo(pedido.intermediador_razao),
            itens: Number(custo.itens) || 0,
        },
        ...d,
        sem_dados: !d.marketplace && !d.tem_dados,
        mensagem: !d.marketplace && !d.tem_dados
            ? `O pedido ${pedido.codigo} não é de marketplace e não tem comissões nem movimentos de marketplace.`
            : (!d.tem_dados ? `O pedido ${pedido.codigo} é de marketplace, mas ainda não tem comissões calculadas pelas regras nem movimentos importados da planilha do marketplace. O resultado abaixo considera só a venda e o custo.` : ''),
    };
}

module.exports = { demonstrativo, tabelasExistentes };
