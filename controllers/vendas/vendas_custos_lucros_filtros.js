const { catalogoPublico } = require('../../utils/filtro_avancado');
const dev = require('./devolucoes_bi');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Catálogos de Vendas > Relatórios gerenciais > Vendas, custos e lucros (controllers/vendas/vendas_custos_lucros.js),
 * a versão web do relatório 321 "Vendas/Custos/Lucros - Produtos" do desktop (VENDAS/RelVendaCustoLucroProd.pas).
 *
 *   AGRUPAMENTOS  o "Sintetizado por" do desktop: chave do GROUP BY, código e nome de cada linha e as junções que usa.
 *   campos()      filtro avançado: condições sobre os itens (antes de agrupar), com os mesmos apelidos da consulta.
 *   colunas()     colunas da grid escolhidas pelo usuário (todas calculadas pela listagem; `precisa` diz o que a
 *                 consulta tem de somar para a coluna: tributos do item ou comissão).
 *
 * Apelidos da consulta: nf (cad_nf), t (transacoes), mp (os itens), p (cad_prod), c (cad_clie) e os das junções
 * de JUNCOES. Mantenha CAMPOS e COLUNAS alinhados ao acrescentar dados ao relatório.
 *
 * Itens (relatórios 321 e 337 do desktop): "produtos" lê mvto_produtos direto (mp); "servicos" e "tudo" leem uma tabela
 * derivada com as mesmas colunas (mvto_produtos e/ou mvto_servicos, com PROD_SERV 'P'/'S'). Nos serviços, o cadastro é
 * sv (cad_serv, nome em APLICACAO) e o grupo gs (cad_sgru); as colunas só de produto (frete, LBV, grade...) vêm zeradas.
 * %PS% nas expressões vira o tipo do item ('P' fixo em "produtos", mp.PROD_SERV nos demais).
 */

/** Texto do banco (latin1) junto de texto fixo com acento: converte para não misturar collations. */
const U = (expr) => `CONVERT(${expr} USING utf8mb4)`;

const P = () => bancoEmpresa.prefixo();
const pri = () => `${P()}_principal`;
const pub = () => `${P()}_publico`;
const fin = () => `${P()}_financeiro`;

const NOME_CLIENTE = "IFNULL(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME))";

/**
 * Junções opcionais (só entram quando o agrupamento, uma coluna ou o filtro avançado precisam). `depende`: outra
 * junção que precisa vir antes. p (produto) e c (cliente) entram sempre. sql(ctx): ctx.colunaData é a coluna de data
 * escolhida (DATA_SAIDA_ENTRADA ou DATA_EMISSAO).
 */
const JUNCOES = {
    m: { sql: () => `LEFT JOIN ${pub()}.cad_pmar m ON m.CODIGO = p.MARCA` },
    g: { sql: () => `LEFT JOIN ${pub()}.cad_pgru g ON g.CODIGO = p.GRUPO` },
    sg: { sql: () => `LEFT JOIN ${pub()}.subgrupos sg ON sg.COD_GRUPO = p.GRUPO AND sg.CODIGO = p.SUBGRUPO` },
    cat: { sql: () => `LEFT JOIN ${pub()}.cad_categ cat ON cat.CODIGO = p.CATEGORIA` },
    cf: { sql: () => `LEFT JOIN ${pub()}.class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL` },
    gr: { sql: () => `LEFT JOIN ${pub()}.grades gr ON gr.CODIGO = mp.GRADE` },
    pa: { sql: () => `LEFT JOIN ${pub()}.cad_padr pa ON pa.CODIGO = mp.PADRONIZADO AND pa.PROD_SERV = 'P'` },
    ca: { sql: () => `LEFT JOIN ${pub()}.cli_ativ cca ON cca.CLIENTE = c.CODIGO AND cca.SEQUENCIA = 1 LEFT JOIN ${pub()}.cad_ativ ca ON ca.CODIGO = cca.ATIVIDADE` },
    v: { sql: () => `LEFT JOIN ${pub()}.cad_vend v ON v.CODIGO = nf.VEND1` },
    vc: { sql: () => `LEFT JOIN ${pub()}.cad_vend vc ON vc.CODIGO = c.VENDEDOR` },
    s: { sql: () => `LEFT JOIN ${pri()}.series s ON s.CODIGO = nf.SERIE` },
    fp: { sql: () => `LEFT JOIN ${pub()}.cad_fpgt fp ON fp.CODIGO = nf.FORMA_PAGAMENTO` },
    e: { sql: () => `LEFT JOIN ${pri()}.empresas e ON e.FILIAL = nf.FILIAL` },
    se: { sql: () => `LEFT JOIN ${pri()}.setores se ON se.CODIGO = mp.SETOR` },
    rg: { sql: () => `LEFT JOIN ${pub()}.redes_grupos rg ON rg.CODIGO = c.REDE_GRUPO` },
    // Grupo do serviço (só com serviços: sv, o cadastro do serviço, entra com os itens de serviço)
    gs: { sql: () => `LEFT JOIN ${pub()}.cad_sgru gs ON gs.CODIGO = sv.GRUPO` },
    o: {
        sql: () => `LEFT JOIN ${pri()}.cad_orca o ON o.CODIGO = nf.PEDIDO AND nf.PEDIDO > 0
      LEFT JOIN ${pub()}.cad_forn fm ON fm.CODIGO = COALESCE(NULLIF(o.MARKETPLACE_INTERMEDIADOR_ID, 0), NULLIF(nf.MARKETPLACE_INTERMEDIADOR_ID, 0), 0) AND IFNULL(o.MARKETPLACE, 'N') = 'S'`,
    },
    // À vista / a prazo: vencimento da última parcela da nota comparado com a data dela e os dias "à vista" da empresa
    // (só as notas do período: o mesmo filtro de data da consulta principal)
    av: {
        sql: (ctx) => `LEFT JOIN (SELECT r.CHAVE_MVTO, MAX(r.VENCIMENTO) AS VENCIMENTO FROM ${fin()}.ct_receb r
                    WHERE r.PARCIAL = 'N' AND r.AGRUP_ORIGEM = 0
                      AND r.CHAVE_MVTO IN (SELECT n3.CODIGO FROM ${pri()}.cad_nf n3 WHERE n3.${ctx.colunaData} BETWEEN :ini AND :fim)
                    GROUP BY r.CHAVE_MVTO) av ON av.CHAVE_MVTO = nf.CODIGO`,
    },
};

const A_VISTA = "IF(av.VENCIMENTO IS NULL OR av.VENCIMENTO <= DATE_ADD(nf.DATA_EMISSAO, INTERVAL IFNULL(e.DIAS_VISTA, 0) DAY), 'À vista', 'A prazo')";
const CANAL_NOME = "IF(IFNULL(o.MARKETPLACE, 'N') = 'S', IFNULL(COALESCE(NULLIF(TRIM(fm.NOME_FANTASIA), ''), NULLIF(TRIM(fm.RAZAO_SOCIAL), '')), 'Marketplace sem intermediador'), 'Venda direta')";
const MES = "DATE_FORMAT(%DATA%, '%Y-%m')";

/*
 * Agrupamentos ("Agrupar por"). chave: expressão do GROUP BY; codigo/nome/sub: o que identifica a linha (sub = partes
 * da linha secundária na grid, juntas com " · " pela listagem: juntar no SQL mistura collations; textos fixos com acento
 * junto de coluna do banco (latin1) pedem CONVERT(... USING utf8mb4)); juncoes: as de JUNCOES que usa; data: usa a data escolhida (%DATA% vira a coluna).
 * ordem: posição na lista da tela.
 */
const AGRUPAMENTOS = {
    produto: {
        rotulo: 'Produto', assunto: 'Produto', chave: 'mp.PRODUTO', codigo: 'mp.PRODUTO', nome: "IFNULL(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', mp.PRODUTO))",
        sub: ['TRIM(p.NUM_FABRICANTE)', 'TRIM(g.NOME)', 'TRIM(m.DESCRICAO)'], juncoes: ['g', 'm'],
        // Com serviços: o código leva o tipo (P-12 e S-12 são itens diferentes)
        misto: {
            rotulo: { servicos: 'Serviço', tudo: 'Produto / serviço' },
            chave: "CONCAT(mp.PROD_SERV, '-', mp.PRODUTO)", codigo: 'mp.PRODUTO',
            nome: `IF(mp.PROD_SERV = 'S', IFNULL(${U("NULLIF(TRIM(sv.APLICACAO), '')")}, CONCAT('Serviço ', mp.PRODUTO)), IFNULL(${U("NULLIF(TRIM(p.DESCRICAO), '')")}, CONCAT('Produto ', mp.PRODUTO)))`,
            sub: [`IF(mp.PROD_SERV = 'S', 'Serviço', ${U('TRIM(p.NUM_FABRICANTE)')})`, `IF(mp.PROD_SERV = 'S', ${U('TRIM(gs.NOME)')}, ${U('TRIM(g.NOME)')})`, "IF(mp.PROD_SERV = 'S', NULL, TRIM(m.DESCRICAO))"],
            juncoes: ['g', 'm', 'gs'],
        },
    },
    tipo_item: {
        rotulo: 'Produtos e serviços', assunto: 'Produto', so: ['tudo'], chave: '%PS%', codigo: "''",
        nome: "IF(%PS% = 'S', 'Serviços', 'Produtos')",
    },
    grade: { soProdutos: true, rotulo: 'Grade', assunto: 'Produto', chave: 'IFNULL(mp.GRADE, 0)', codigo: 'IFNULL(mp.GRADE, 0)', nome: "IFNULL(NULLIF(TRIM(gr.DESCRICAO), ''), 'Sem grade')", juncoes: ['gr'] },
    padronizado: { soProdutos: true, rotulo: 'Padronizado', assunto: 'Produto', chave: 'IFNULL(mp.PADRONIZADO, 0)', codigo: 'IFNULL(mp.PADRONIZADO, 0)', nome: "IFNULL(NULLIF(TRIM(pa.DESCRICAO), ''), 'Sem padronizado')", juncoes: ['pa'] },
    marca: { soProdutos: true, rotulo: 'Marca', assunto: 'Produto', chave: 'IFNULL(p.MARCA, 0)', codigo: 'IFNULL(p.MARCA, 0)', nome: "IFNULL(NULLIF(TRIM(m.DESCRICAO), ''), 'Sem marca')", juncoes: ['m'] },
    grupo: {
        rotulo: 'Grupo', assunto: 'Produto', chave: 'IFNULL(p.GRUPO, 0)', codigo: 'IFNULL(p.GRUPO, 0)', nome: "IFNULL(NULLIF(TRIM(g.NOME), ''), 'Sem grupo')", juncoes: ['g'],
        // Com serviços: grupo de serviço (cad_sgru), com códigos próprios
        misto: {
            chave: "CONCAT(mp.PROD_SERV, '-', IFNULL(IF(mp.PROD_SERV = 'S', sv.GRUPO, p.GRUPO), 0))", codigo: "IFNULL(IF(mp.PROD_SERV = 'S', sv.GRUPO, p.GRUPO), 0)",
            nome: `IF(mp.PROD_SERV = 'S', IFNULL(${U("NULLIF(TRIM(gs.NOME), '')")}, 'Sem grupo de serviço'), IFNULL(${U("NULLIF(TRIM(g.NOME), '')")}, 'Sem grupo'))`,
            sub: ["IF(mp.PROD_SERV = 'S', 'Grupo de serviço', 'Grupo de produto')"], juncoes: ['g', 'gs'],
        },
    },
    subgrupo: {
        soProdutos: true, rotulo: 'Subgrupo', assunto: 'Produto', chave: "CONCAT(IFNULL(p.GRUPO, 0), '.', IFNULL(p.SUBGRUPO, 0))", codigo: "CONCAT(IFNULL(p.GRUPO, 0), '.', IFNULL(p.SUBGRUPO, 0))",
        nome: "IFNULL(NULLIF(TRIM(sg.DESCRICAO), ''), 'Sem subgrupo')", sub: ["IFNULL(NULLIF(TRIM(g.NOME), ''), 'Sem grupo')"], juncoes: ['g', 'sg'],
    },
    categoria: { soProdutos: true, rotulo: 'Categoria', assunto: 'Produto', chave: 'IFNULL(p.CATEGORIA, 0)', codigo: 'IFNULL(p.CATEGORIA, 0)', nome: "IFNULL(NULLIF(TRIM(cat.DESCRICAO), ''), 'Sem categoria')", juncoes: ['cat'] },
    classificacao_fiscal: {
        soProdutos: true, rotulo: 'Classificação fiscal (NCM)', assunto: 'Produto', chave: 'IFNULL(p.CLASS_FISCAL, 0)', codigo: "IFNULL(NULLIF(TRIM(cf.NCM), ''), '')",
        nome: "IFNULL(CONVERT(NULLIF(TRIM(cf.DESCRICAO), '') USING utf8mb4), 'Sem classificação fiscal')", juncoes: ['cf'],
    },
    cliente: {
        rotulo: 'Cliente', assunto: 'Cliente', chave: 'nf.CODIGO_CLI_FOR', codigo: 'nf.CODIGO_CLI_FOR', nome: `IFNULL(${NOME_CLIENTE}, CONCAT('Cliente ', nf.CODIGO_CLI_FOR))`,
        sub: ["IF(TRIM(c.APELIDO) <> '' AND TRIM(c.APELIDO) <> TRIM(c.NOME), TRIM(c.NOME), NULL)", "CONCAT_WS('/', NULLIF(TRIM(c.CIDADE), ''), NULLIF(TRIM(c.ESTADO), ''))"],
    },
    atividade: { rotulo: 'Atividade / profissão do cliente', assunto: 'Cliente', chave: 'IFNULL(cca.ATIVIDADE, 0)', codigo: 'IFNULL(cca.ATIVIDADE, 0)', nome: "IFNULL(NULLIF(TRIM(ca.NOME), ''), 'Sem atividade')", juncoes: ['ca'] },
    rede: { rotulo: 'Rede / grupo de clientes', assunto: 'Cliente', chave: 'IFNULL(c.REDE_GRUPO, 0)', codigo: 'IFNULL(c.REDE_GRUPO, 0)', nome: "IFNULL(NULLIF(TRIM(rg.NOME), ''), 'Sem rede / grupo')", juncoes: ['rg'] },
    estado: { rotulo: 'Estado (UF) do cliente', assunto: 'Cliente', chave: "IFNULL(NULLIF(TRIM(c.ESTADO), ''), '')", codigo: "IFNULL(NULLIF(TRIM(c.ESTADO), ''), '')", nome: "IFNULL(NULLIF(TRIM(c.ESTADO), ''), 'Sem UF')" },
    cidade: {
        rotulo: 'Cidade do cliente', assunto: 'Cliente', chave: "CONCAT(IFNULL(TRIM(c.CIDADE), ''), '/', IFNULL(TRIM(c.ESTADO), ''))", codigo: "IFNULL(TRIM(c.ESTADO), '')",
        nome: "IFNULL(NULLIF(TRIM(c.CIDADE), ''), 'Sem cidade')", sub: ['TRIM(c.ESTADO)'],
    },
    pessoa: { rotulo: 'Pessoa física / jurídica', assunto: 'Cliente', chave: "IFNULL(c.FIS_JUR, '')", codigo: "''", nome: "IF(c.FIS_JUR = 'F', 'Pessoa física', IF(c.FIS_JUR = 'J', 'Pessoa jurídica', 'Não informado'))" },
    vendedor: { rotulo: 'Vendedor (da nota)', assunto: 'Venda', chave: 'IFNULL(nf.VEND1, 0)', codigo: 'IFNULL(nf.VEND1, 0)', nome: "IFNULL(NULLIF(TRIM(v.NOME), ''), 'Sem vendedor')", juncoes: ['v'] },
    vendedor_cliente: { rotulo: 'Vendedor (do cliente)', assunto: 'Cliente', chave: 'IFNULL(c.VENDEDOR, 0)', codigo: 'IFNULL(c.VENDEDOR, 0)', nome: "IFNULL(NULLIF(TRIM(vc.NOME), ''), 'Sem vendedor')", juncoes: ['vc'] },
    nota: {
        rotulo: 'Nota fiscal', assunto: 'Venda', chave: 'nf.CODIGO', codigo: 'nf.NUMERO_NF', nome: "CONCAT(IFNULL(NULLIF(TRIM(s.NOME), ''), 'Nota'), ' ', nf.NUMERO_NF)",
        sub: ["DATE_FORMAT(%DATA%, '%d/%m/%Y')", NOME_CLIENTE, `IF(${dev.DEVOLUCAO()}, 'Devolução', NULL)`], juncoes: ['s'], data: true, extra: 'nf.CODIGO',
    },
    transacao: {
        rotulo: 'Transação', assunto: 'Venda', chave: "CONCAT(nf.FILIAL, '/', nf.TRANSACAO)", codigo: "CONCAT(nf.FILIAL, '/', nf.TRANSACAO)",
        nome: "IFNULL(CONVERT(NULLIF(TRIM(t.NOME), '') USING utf8mb4), CONCAT('Transação ', nf.TRANSACAO))",
    },
    serie: { rotulo: 'Série', assunto: 'Venda', chave: 'IFNULL(nf.SERIE, 0)', codigo: "IFNULL(NULLIF(TRIM(s.SERIE), ''), '')", nome: "IFNULL(CONVERT(NULLIF(TRIM(s.NOME), '') USING utf8mb4), 'Sem série')", juncoes: ['s'] },
    forma_pagamento: {
        rotulo: 'Forma de pagamento', assunto: 'Venda', chave: 'IFNULL(nf.FORMA_PAGAMENTO, 0)', codigo: 'IFNULL(nf.FORMA_PAGAMENTO, 0)',
        nome: "IFNULL(NULLIF(TRIM(fp.DESCRICAO), ''), '(Personalizada)')", juncoes: ['fp'],
    },
    a_vista_prazo: { rotulo: 'À vista / a prazo', assunto: 'Venda', chave: A_VISTA, codigo: "''", nome: A_VISTA, juncoes: ['e', 'av'] },
    venda_devolucao: { rotulo: 'Venda / devolução', assunto: 'Venda', chave: `IF(${dev.DEVOLUCAO()}, 'D', 'V')`, codigo: "''", nome: `IF(${dev.DEVOLUCAO()}, 'Devoluções', 'Vendas')` },
    canal: { rotulo: 'Canal (venda direta / marketplace)', assunto: 'Venda', chave: CANAL_NOME, codigo: "''", nome: CANAL_NOME, juncoes: ['o'] },
    empresa: {
        rotulo: 'Empresa', assunto: 'Venda', chave: 'nf.FILIAL', codigo: 'nf.FILIAL',
        nome: "IFNULL(COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), '')), CONCAT('Empresa ', nf.FILIAL))", juncoes: ['e'],
    },
    setor: { soProdutos: true, rotulo: 'Setor (estoque)', assunto: 'Venda', chave: 'IFNULL(mp.SETOR, 0)', codigo: 'IFNULL(mp.SETOR, 0)', nome: "IFNULL(NULLIF(TRIM(se.NOME), ''), 'Sem setor')", juncoes: ['se'] },
    dia: { rotulo: 'Dia', assunto: 'Período', chave: "DATE_FORMAT(%DATA%, '%Y-%m-%d')", codigo: "''", nome: "DATE_FORMAT(%DATA%, '%d/%m/%Y')", data: true, ordemNatural: true },
    mes: { rotulo: 'Mês', assunto: 'Período', chave: MES, codigo: "''", nome: "DATE_FORMAT(%DATA%, '%m/%Y')", data: true, ordemNatural: true },
    ano: { rotulo: 'Ano', assunto: 'Período', chave: 'YEAR(%DATA%)', codigo: "''", nome: 'YEAR(%DATA%)', data: true, ordemNatural: true },
};

const NOMES_SITUACAO_NFE = { A: 'Autorizada', N: 'Não transmitida', P: 'Em processamento', T: 'Transmitida', D: 'Denegada', R: 'Rejeitada', C: 'Cancelada' };

/**
 * Campos do filtro avançado (condições sobre os itens, antes de agrupar). ctx.itens muda o SQL dos campos de produto e de
 * serviço (sem ctx, o de produtos: basta para validar um filtro salvo).
 */
function campos(ctx = {}) {
    const misto = ctx.itens === 'servicos' || ctx.itens === 'tudo';
    const ps = misto ? 'mp.PROD_SERV' : "'P'";
    return {
        tipo_item: { rotulo: 'Tipo do item (produto ou serviço)', grupo: 'Produto', tipo: 'lista', valorTexto: true, sql: ps },
        produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: `IF(${ps} = 'P', mp.PRODUTO, NULL)`, busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
        servico: { rotulo: 'Serviço', grupo: 'Serviço', tipo: 'lista', sql: `IF(${ps} = 'S', mp.PRODUTO, NULL)` },
        grupo_servico: { rotulo: 'Grupo de serviço', grupo: 'Serviço', tipo: 'lista', sql: misto ? "IF(mp.PROD_SERV = 'S', IFNULL(sv.GRUPO, 0), NULL)" : 'NULL' },
        descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
        marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'lista', sql: 'IFNULL(p.MARCA, 0)', semValor: '(IFNULL(p.MARCA, 0) = 0)' },
        grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'lista', sql: 'IFNULL(p.GRUPO, 0)', semValor: '(IFNULL(p.GRUPO, 0) = 0)' },
        categoria: { rotulo: 'Categoria', grupo: 'Produto', tipo: 'lista', sql: 'IFNULL(p.CATEGORIA, 0)', semValor: '(IFNULL(p.CATEGORIA, 0) = 0)' },
        ultimo_fornecedor: {
            rotulo: 'Último fornecedor do produto', grupo: 'Produto', tipo: 'lista', sql: 'IFNULL(p.ULT_FORNECEDOR, 0)', semValor: '(IFNULL(p.ULT_FORNECEDOR, 0) = 0)',
            busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' }, ajuda: 'O fornecedor da última compra gravado no cadastro do produto.',
        },
        setor: { rotulo: 'Setor (estoque) do item', grupo: 'Produto', tipo: 'lista', sql: 'IFNULL(mp.SETOR, 0)', semValor: '(IFNULL(mp.SETOR, 0) = 0)' },
        sem_estoque: {
            rotulo: 'Item que não movimenta estoque', grupo: 'Produto', tipo: 'sn', sql: "IF(mp.ENT_SAI = 'X', 'S', 'N')",
            ajuda: 'Ex.: simples faturamento de venda para entrega futura, em que o estoque sai na remessa.',
        },
        cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'lista', sql: 'nf.CODIGO_CLI_FOR', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
        uf: { rotulo: 'Estado (UF) do cliente', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: "IFNULL(TRIM(c.ESTADO), '')", semValor: "(IFNULL(TRIM(c.ESTADO), '') = '')" },
        cidade: { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'c.CIDADE' },
        pessoa: { rotulo: 'Pessoa física / jurídica', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: "IFNULL(c.FIS_JUR, '')" },
        atacado_varejo: { rotulo: 'Atacado / varejo', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: "IFNULL(c.ATAC_VAREJO, '')" },
        consumidor_final: { rotulo: 'Consumidor final', grupo: 'Cliente', tipo: 'sn', sql: "IFNULL(c.CONSUMIDOR_FINAL, 'N')" },
        rede: { rotulo: 'Rede / grupo de clientes', grupo: 'Cliente', tipo: 'lista', sql: 'IFNULL(c.REDE_GRUPO, 0)', semValor: '(IFNULL(c.REDE_GRUPO, 0) = 0)' },
        vendedor_cliente: {
            rotulo: 'Vendedor do cliente', grupo: 'Cliente', tipo: 'lista', sql: 'IFNULL(c.VENDEDOR, 0)', semValor: '(IFNULL(c.VENDEDOR, 0) = 0)',
            busca: { endpoint: '/colaborador/', titulo: 'Selecionar vendedor' },
        },
        vendedor: {
            rotulo: 'Vendedor da nota', grupo: 'Venda', tipo: 'lista', sql: 'IFNULL(nf.VEND1, 0)', semValor: '(IFNULL(nf.VEND1, 0) = 0)',
            busca: { endpoint: '/colaborador/', titulo: 'Selecionar vendedor' },
        },
        transacao: {
            rotulo: 'Transação', grupo: 'Venda', tipo: 'lista', valorTexto: true, sql: "CONCAT(nf.FILIAL, '/', nf.TRANSACAO)",
            ajuda: 'Para tirar ou incluir transações (ex.: devolução de sucata, bonificação, venda entre lojas). Em "Opções" escolha "Todas as transações de venda" para ver também as sem "Gerar BI".',
        },
        devolucao: { rotulo: 'É devolução de venda', grupo: 'Venda', tipo: 'sn', sql: `IF(${dev.DEVOLUCAO()}, 'S', 'N')` },
        serie: { rotulo: 'Série', grupo: 'Venda', tipo: 'lista', sql: 'IFNULL(nf.SERIE, 0)' },
        numero_nf: { rotulo: 'Número da nota', grupo: 'Venda', tipo: 'numero', sql: 'nf.NUMERO_NF' },
        forma_pagamento: { rotulo: 'Forma de pagamento', grupo: 'Venda', tipo: 'lista', sql: 'IFNULL(nf.FORMA_PAGAMENTO, 0)' },
        centro_custo: { rotulo: 'Centro de custo', grupo: 'Venda', tipo: 'lista', sql: 'IFNULL(nf.DEPART, 0)', semValor: '(IFNULL(nf.DEPART, 0) = 0)' },
        tipo_pedido: {
            rotulo: 'Tipo de pedido', grupo: 'Venda', tipo: 'lista',
            sql: `IFNULL((SELECT MAX(o2.TIPO_PEDIDO) FROM ${pri()}.pedidos_nf pn JOIN ${pri()}.cad_orca o2 ON o2.CODIGO = pn.PEDIDO WHERE pn.NF = nf.CODIGO), 0)`,
        },
        marketplace: { rotulo: 'Venda de marketplace', grupo: 'Venda', tipo: 'sn', sql: `IFNULL((SELECT o3.MARKETPLACE FROM ${pri()}.cad_orca o3 WHERE o3.CODIGO = nf.PEDIDO AND nf.PEDIDO > 0), 'N')` },
        situacao_nfe: { rotulo: 'Situação da NF-e', grupo: 'Venda', tipo: 'lista', valorTexto: true, sql: "IFNULL(nf.SITUACAO_NFE, '')" },
        data_emissao: { rotulo: 'Data de emissão', grupo: 'Venda', tipo: 'data', sql: 'nf.DATA_EMISSAO' },
        data_saida: { rotulo: 'Data de saída / entrada', grupo: 'Venda', tipo: 'data', sql: 'nf.DATA_SAIDA_ENTRADA' },
        valor_unitario: { rotulo: 'Valor unitário do item', grupo: 'Valores do item', tipo: 'numero', sql: 'mp.VALOR_UNITARIO' },
        desconto_item: { rotulo: 'Desconto do item (R$)', grupo: 'Valores do item', tipo: 'numero', sql: 'mp.VALOR_DESCONTO' },
        margem_item: {
            rotulo: '% de lucro do item', grupo: 'Valores do item', tipo: 'numero', unidade: '%',
            sql: '((mp.TOTAL - mp.VALOR_DESCONTO - mp.QUANTIDADE * mp.CUSTO_MEDIO) / NULLIF(mp.TOTAL - mp.VALOR_DESCONTO, 0) * 100)',
            ajuda: 'Lucro do item pelo custo médio, dividido pelo valor líquido. Ex.: "menor que 0" mostra os itens vendidos com prejuízo.',
        },
        sem_custo: {
            rotulo: 'Item sem custo lançado', grupo: 'Valores do item', tipo: 'sn', sql: "IF(IFNULL(mp.CUSTO_MEDIO, 0) = 0, 'S', 'N')",
            ajuda: 'Itens com custo médio zerado na nota: o lucro deles aparece igual ao faturamento.',
        },
    };
}

/*
 * Colunas da grid. Todas vêm calculadas pela listagem (dado = campo da linha). Tipos: os padrão (quantidade, moeda,
 * numero, texto) e os da tela: agrupamento (nome em destaque com a linha secundária), percentual e abc.
 * precisa: 'tributos' (impostos do item, mvto_tributos) ou 'comissao' (comis_ger) — só somados quando escolhidos.
 * so: agrupamentos em que a coluna tem valor (nos demais sai vazia).
 */
function colunas() {
    return {
        nome: { rotulo: 'Agrupamento', grupo: 'Identificação', tipo: 'agrupamento', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
        codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'texto', dado: 'codigo', ordem: 'codigo' },
        abc: { rotulo: 'Curva ABC', grupo: 'Participação', tipo: 'abc', padrao: true, dado: 'abc', ordem: 'abc' },
        participacao: { rotulo: '% do faturamento', grupo: 'Participação', tipo: 'percentual', dado: 'participacao', ordem: 'participacao' },
        pct_abc: { rotulo: '% na curva ABC', grupo: 'Participação', tipo: 'percentual', dado: 'pct_abc', ordem: 'pct_abc' },
        notas: { rotulo: 'Notas', grupo: 'Volume', tipo: 'numero', dado: 'notas', ordem: 'notas' },
        clientes: { rotulo: 'Clientes', grupo: 'Volume', tipo: 'numero', dado: 'clientes', ordem: 'clientes' },
        quantidade: { rotulo: 'Quantidade', grupo: 'Volume', tipo: 'quantidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
        unidade: { rotulo: 'Unidade', grupo: 'Volume', tipo: 'texto', dado: 'unidade', so: ['produto', 'grade', 'padronizado'] },
        peso: { rotulo: 'Peso (kg)', grupo: 'Volume', tipo: 'quantidade', dado: 'peso', ordem: 'peso' },
        bruto: { rotulo: 'Total sem desconto', grupo: 'Faturamento', tipo: 'moeda', dado: 'bruto', ordem: 'bruto' },
        desconto: { rotulo: 'Descontos', grupo: 'Faturamento', tipo: 'moeda', dado: 'desconto', ordem: 'desconto' },
        liquido: { rotulo: 'Faturamento líquido', grupo: 'Faturamento', tipo: 'moeda', padrao: true, dado: 'liquido', ordem: 'liquido' },
        unitario: { rotulo: 'Preço médio', grupo: 'Faturamento', tipo: 'moeda', padrao: true, dado: 'unitario', ordem: 'unitario' },
        preco_tabela: { rotulo: 'Total pelo preço de tabela', grupo: 'Faturamento', tipo: 'moeda', dado: 'preco_tabela', ordem: 'preco_tabela' },
        preco_tabela_unit: { rotulo: 'Preço de tabela médio', grupo: 'Faturamento', tipo: 'moeda', dado: 'preco_tabela_unit', ordem: 'preco_tabela_unit' },
        frete: { rotulo: 'Frete', grupo: 'Faturamento', tipo: 'moeda', dado: 'frete', ordem: 'frete' },
        outras_despesas: { rotulo: 'Outras despesas', grupo: 'Faturamento', tipo: 'moeda', dado: 'outras_despesas', ordem: 'outras_despesas' },
        devolvido: { rotulo: 'Devoluções', grupo: 'Faturamento', tipo: 'moeda', dado: 'devolvido', ordem: 'devolvido' },
        custo: { rotulo: 'Custo', grupo: 'Custo e lucro', tipo: 'moeda', padrao: true, dado: 'custo', ordem: 'custo' },
        custo_unit: { rotulo: 'Custo unitário médio', grupo: 'Custo e lucro', tipo: 'moeda', dado: 'custo_unit', ordem: 'custo_unit' },
        lucro: { rotulo: 'Lucro bruto', grupo: 'Custo e lucro', tipo: 'moeda', padrao: true, dado: 'lucro', ordem: 'lucro' },
        margem: { rotulo: '% de lucro', grupo: 'Custo e lucro', tipo: 'percentual', padrao: true, dado: 'margem', ordem: 'margem' },
        markup: { rotulo: '% sobre o custo (markup)', grupo: 'Custo e lucro', tipo: 'percentual', dado: 'markup', ordem: 'markup' },
        lucro_esperado: { rotulo: 'Lucro esperado (preço de tabela)', grupo: 'Esperado × obtido', tipo: 'moeda', dado: 'lucro_esperado', ordem: 'lucro_esperado' },
        margem_esperada: { rotulo: '% de lucro esperado', grupo: 'Esperado × obtido', tipo: 'percentual', padrao: true, dado: 'margem_esperada', ordem: 'margem_esperada' },
        perda_desconto: { rotulo: 'Deixou de ganhar no desconto', grupo: 'Esperado × obtido', tipo: 'moeda', dado: 'perda_desconto', ordem: 'perda_desconto' },
        dif_margem: { rotulo: 'Diferença de % (obtido − esperado)', grupo: 'Esperado × obtido', tipo: 'percentual', dado: 'dif_margem', ordem: 'dif_margem' },
        icms: { rotulo: 'ICMS', grupo: 'Impostos', tipo: 'moeda', dado: 'icms', ordem: 'icms', precisa: 'tributos' },
        icms_st: { rotulo: 'ICMS-ST', grupo: 'Impostos', tipo: 'moeda', dado: 'icms_st', ordem: 'icms_st', precisa: 'tributos' },
        ipi: { rotulo: 'IPI', grupo: 'Impostos', tipo: 'moeda', dado: 'ipi', ordem: 'ipi', precisa: 'tributos' },
        pis: { rotulo: 'PIS', grupo: 'Impostos', tipo: 'moeda', dado: 'pis', ordem: 'pis', precisa: 'tributos' },
        cofins: { rotulo: 'COFINS', grupo: 'Impostos', tipo: 'moeda', dado: 'cofins', ordem: 'cofins', precisa: 'tributos' },
        fcp: { rotulo: 'FCP', grupo: 'Impostos', tipo: 'moeda', dado: 'fcp', ordem: 'fcp', precisa: 'tributos' },
        iss: { rotulo: 'ISS', grupo: 'Impostos', tipo: 'moeda', dado: 'iss', ordem: 'iss', precisa: 'tributos' },
        fcp_st: { rotulo: 'FCP-ST', grupo: 'Impostos', tipo: 'moeda', dado: 'fcp_st', ordem: 'fcp_st', precisa: 'tributos' },
        impostos_venda: { rotulo: 'Impostos sobre a venda', grupo: 'Impostos', tipo: 'moeda', dado: 'impostos_venda', ordem: 'impostos_venda', precisa: 'tributos' },
        comissao: { rotulo: 'Comissão', grupo: 'Comissão', tipo: 'moeda', dado: 'comissao', ordem: 'comissao', precisa: 'comissao' },
        pct_comissao: { rotulo: '% de comissão', grupo: 'Comissão', tipo: 'percentual', dado: 'pct_comissao', ordem: 'pct_comissao', precisa: 'comissao' },
        contribuicao: { rotulo: 'Lucro após impostos e comissão', grupo: 'Margem de contribuição', tipo: 'moeda', dado: 'contribuicao', ordem: 'contribuicao', precisa: 'tributos,comissao' },
        pct_contribuicao: { rotulo: '% após impostos e comissão', grupo: 'Margem de contribuição', tipo: 'percentual', dado: 'pct_contribuicao', ordem: 'pct_contribuicao', precisa: 'tributos,comissao' },
        lbv: { rotulo: 'LBV gravado na venda (R$)', grupo: 'LBV', tipo: 'moeda', dado: 'lbv', ordem: 'lbv' },
        pct_lbv: { rotulo: 'LBV gravado na venda (%)', grupo: 'LBV', tipo: 'percentual', dado: 'pct_lbv', ordem: 'pct_lbv' },
    };
}

// Filtros prontos
const ATALHOS = [
    { nome: 'Itens vendidos com prejuízo', definicao: { op: 'E', itens: [{ campo: 'margem_item', operador: 'menor', valor: 0 }] } },
    { nome: 'Só vendas (sem devoluções)', definicao: { op: 'E', itens: [{ campo: 'devolucao', operador: 'nao' }] } },
    { nome: 'Itens sem custo lançado', definicao: { op: 'E', itens: [{ campo: 'sem_custo', operador: 'sim' }] } },
    { nome: 'Vendas de marketplace', definicao: { op: 'E', itens: [{ campo: 'marketplace', operador: 'sim' }] } },
    { nome: 'Pessoa jurídica', definicao: { op: 'E', itens: [{ campo: 'pessoa', operador: 'em', valor: ['J'] }] } },
];

/** A tela inteira é custo e lucro: quem tem 321.01 usa todos os campos e colunas. */
async function permitido() {
    return () => true;
}

const consultaLista = (consultar, sql) => consultar(sql).catch(() => []);

/** Catálogo do filtro avançado (GET /vendas_custos_lucros/filtros) com as opções das listas. */
async function montarCatalogo(req, consultar) {
    const [marcas, grupos, categorias, setores, transacoes, series, formas, centros, tipos, redes, servicos, gruposServico] = await Promise.all([
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(DESCRICAO) AS texto FROM ${pub()}.cad_pmar ORDER BY DESCRICAO`),
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(NOME) AS texto FROM ${pub()}.cad_pgru ORDER BY NOME`),
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(DESCRICAO) AS texto FROM ${pub()}.cad_categ ORDER BY DESCRICAO`),
        consultaLista(consultar, `SELECT CODIGO AS valor, CONCAT(TRIM(NOME), ' (empresa ', FILIAL, ')') AS texto FROM ${pri()}.setores ORDER BY NOME`),
        consultaLista(consultar, `SELECT CONCAT(t.FILIAL, '/', t.CODIGO) AS valor, CONCAT(t.FILIAL, '/', t.CODIGO, ' - ', TRIM(t.NOME),
                IF(${dev.DEVOLUCAO()}, ' (devolução)', IF(IFNULL(t.GERAR_BI, 'N') = 'S', '', ' (sem Gerar BI)'))) AS texto
            FROM ${pri()}.transacoes t WHERE (t.ENT_SAI = 'S' AND t.TIPO = 'V') OR ${dev.DEVOLUCAO()} ORDER BY t.FILIAL, t.NOME`),
        consultaLista(consultar, `SELECT CODIGO AS valor, CONCAT(TRIM(NOME), ' - série ', TRIM(SERIE), ' (empresa ', FILIAL, ')') AS texto FROM ${pri()}.series ORDER BY FILIAL, NOME`),
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(DESCRICAO) AS texto FROM ${pub()}.cad_fpgt ORDER BY DESCRICAO`),
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(NOME) AS texto FROM ${pri()}.centro_custo ORDER BY NOME`),
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(TIPO) AS texto FROM ${pub()}.tipos_pedidos ORDER BY TIPO`),
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(NOME) AS texto FROM ${pub()}.redes_grupos ORDER BY NOME`),
        consultaLista(consultar, `SELECT CODIGO AS valor, CONCAT(CODIGO, ' - ', TRIM(APLICACAO)) AS texto FROM ${pub()}.cad_serv ORDER BY APLICACAO LIMIT 3000`),
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(NOME) AS texto FROM ${pub()}.cad_sgru ORDER BY NOME`),
    ]);
    const ufs = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO EX'.split(' ').map((uf) => ({ valor: uf, texto: uf }));
    const opcoes = {
        marca: marcas, grupo: grupos, categoria: categorias, setor: setores, transacao: transacoes, serie: series, forma_pagamento: formas,
        centro_custo: centros, tipo_pedido: tipos, rede: redes, uf: ufs, servico: servicos, grupo_servico: gruposServico,
        tipo_item: [{ valor: 'P', texto: 'Produto' }, { valor: 'S', texto: 'Serviço' }],
        pessoa: [{ valor: 'F', texto: 'Pessoa física' }, { valor: 'J', texto: 'Pessoa jurídica' }],
        atacado_varejo: [{ valor: 'A', texto: 'Atacado' }, { valor: 'V', texto: 'Varejo' }],
        situacao_nfe: Object.entries(NOMES_SITUACAO_NFE).map(([valor, texto]) => ({ valor, texto })),
    };
    const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
    return { campos: lista, atalhos: ATALHOS };
}

/**
 * Análise salva (Filtros salvos, tela vendas_custos_lucros_analises): definicao.analise guarda a configuração da tela
 * (agrupamento, período, empresa, custo, opções, colunas e o caminho do detalhamento). Só confere o formato; a tela
 * aplica apenas os valores que ainda existem (agrupamento, coluna, empresa liberada).
 */
function validarAnalise(definicao) {
    const a = definicao && definicao.analise;
    if (!a || typeof a !== 'object' || Array.isArray(a)) return ['A análise precisa trazer a configuração da tela.'];
    if (JSON.stringify(a).length > 20000) return ['A configuração da análise é grande demais.'];
    const erros = [];
    if (!AGRUPAMENTOS[a.agrupar]) erros.push('Agrupamento inválido na análise.');
    if (a.colunas !== undefined && (!Array.isArray(a.colunas) || a.colunas.some((c) => typeof c !== 'string'))) erros.push('Colunas inválidas na análise.');
    if (a.detalhe !== undefined && (!Array.isArray(a.detalhe) || a.detalhe.length > 6 || a.detalhe.some((n) => !n || !AGRUPAMENTOS[n.agrupar]))) {
        erros.push('Detalhamento inválido na análise.');
    }
    return erros;
}

/** Agrupamentos para a tela: [{ valor, texto, assunto }] na ordem do catálogo. */
function agrupamentosPublicos() {
    return Object.entries(AGRUPAMENTOS).map(([valor, a]) => ({
        valor, texto: a.rotulo, assunto: a.assunto, so_produtos: !!a.soProdutos, so: a.so || null,
        rotulos: a.misto && a.misto.rotulo ? a.misto.rotulo : null,
    }));
}

module.exports = { AGRUPAMENTOS, JUNCOES, campos, colunas, permitido, montarCatalogo, agrupamentosPublicos, validarAnalise, ATALHOS, NOME_CLIENTE };
