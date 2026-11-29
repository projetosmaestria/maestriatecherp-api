const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const unidades = require('../../services/estoque/unidades');

/*
 * Catálogos de Vendas > Relatórios gerenciais > Resumo de faturamentos (controllers/vendas/resumo_faturamentos.js),
 * a versão web do relatório 342 "Resumo de Faturamentos" do desktop (VENDAS/RelResumoFatur.pas).
 *
 *   AGRUPAMENTOS  o "Sintetizado por" do desktop: chave do GROUP BY, código, nome e linha secundária de cada linha e as
 *                 junções que usa. `item: true` = agrupamento pelos itens de produto das notas (produto, grupo, marca);
 *                 os demais somam os totais da nota.
 *   campos()      filtro avançado: condições sobre as notas (antes de agrupar), com os apelidos da consulta.
 *   colunas()     colunas da grid escolhidas pelo usuário (todas calculadas pela listagem).
 *
 * Apelidos da consulta: nf (cad_nf), t (transacoes), c (cad_clie, nota de cliente), f (cad_forn, nota de fornecedor),
 * mp/p (mvto_produtos/cad_prod, só nos agrupamentos por item) e os das junções de JUNCOES. Mantenha CAMPOS e COLUNAS
 * alinhados ao acrescentar dados ao relatório.
 */

const P = () => bancoEmpresa.prefixo();
const pri = () => `${P()}_principal`;
const pub = () => `${P()}_publico`;
const fin = () => `${P()}_financeiro`;

// Textos fixos com acento junto de coluna do banco (latin1) pedem CONVERT(... USING utf8mb4)
const u8 = (expr) => `CONVERT(${expr} USING utf8mb4)`;
const NOME_CLIENTE = "IFNULL(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME))";
const NOME_FORNECEDOR = "IFNULL(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL))";
const NOME_CF = `IFNULL(${u8(`IF(nf.CLI_FOR = 'F', ${NOME_FORNECEDOR}, ${NOME_CLIENTE})`)}, CONCAT(IF(nf.CLI_FOR = 'F', 'Fornecedor ', 'Cliente '), nf.CODIGO_CLI_FOR))`;
const DO_CF = (campo) => `IF(nf.CLI_FOR = 'F', f.${campo}, c.${campo})`;
const UF_CF = `IFNULL(NULLIF(TRIM(${DO_CF('ESTADO')}), ''), '')`;
const CIDADE_CF = `IFNULL(NULLIF(TRIM(${DO_CF('CIDADE')}), ''), '')`;

/**
 * Junções opcionais (só entram quando o agrupamento ou uma coluna precisam). `depende`: outra junção que precisa vir
 * antes. nf, t, c e f entram sempre; mp e p só nos agrupamentos por item.
 */
const JUNCOES = {
    m: { depende: 'p', sql: () => `LEFT JOIN ${pub()}.cad_pmar m ON m.CODIGO = p.MARCA` },
    g: { depende: 'p', sql: () => `LEFT JOIN ${pub()}.cad_pgru g ON g.CODIGO = p.GRUPO` },
    p: { sql: () => `LEFT JOIN ${pub()}.cad_prod p ON p.CODIGO = mp.PRODUTO` },
    v: { sql: () => `LEFT JOIN ${pub()}.cad_vend v ON v.CODIGO = nf.VEND1` },
    v2: {
        sql: () => `LEFT JOIN (SELECT COD_NF, MIN(VENDEDOR) AS VENDEDOR FROM ${pri()}.vend_nf WHERE SEQ = 2 GROUP BY COD_NF) vn2 ON vn2.COD_NF = nf.CODIGO
      LEFT JOIN ${pub()}.cad_vend v2 ON v2.CODIGO = vn2.VENDEDOR`,
    },
    s: { sql: () => `LEFT JOIN ${pri()}.series s ON s.CODIGO = nf.SERIE` },
    fp: { sql: () => `LEFT JOIN ${pub()}.cad_fpgt fp ON fp.CODIGO = nf.FORMA_PAGAMENTO` },
    e: { sql: () => `LEFT JOIN ${pri()}.empresas e ON e.FILIAL = nf.FILIAL` },
    cc: { sql: () => `LEFT JOIN ${pri()}.centro_custo cc ON cc.CODIGO = nf.DEPART` },
};

// À vista / a prazo: vencimento da última parcela (contas a receber nas saídas, a pagar nas entradas) comparado com a
// data da nota + os dias "à vista" da empresa. Subconsulta nota a nota (índice CHAVE_MVTO): o IN com subconsulta do
// período levava 9 s num ano no MySQL 5.6.
const ULTIMO_VENCIMENTO = (tabela) => `(SELECT MAX(r.VENCIMENTO) FROM ${fin()}.${tabela} r WHERE r.CHAVE_MVTO = nf.CODIGO AND r.PARCIAL = 'N' AND r.AGRUP_ORIGEM = 0)`;
const A_VISTA = () => `IF(IFNULL(IF(t.ENT_SAI = 'E', ${ULTIMO_VENCIMENTO('ct_pagar')}, ${ULTIMO_VENCIMENTO('ct_receb')}), '1900-01-01') <= DATE_ADD(DATE(nf.DATA_SAIDA_ENTRADA), INTERVAL IFNULL(e.DIAS_VISTA, 0) DAY), 'À vista', 'A prazo')`;
// Prazo médio gravado pelo desktop: negativo ou acima de dois anos é lixo de cálculo (milhares de notas na base de testes)
const PRAZO_VALIDO = 'IFNULL(nf.PRAZO_MEDIO, 0) BETWEEN 0 AND 720';
const TIPOS_TRANSACAO = { V: 'Venda / prestação', D: 'Devolução', C: 'Compra / aquisição', T: 'Transferência', O: 'Outra', L: 'Complemento', H: 'Conhecimento de transporte', P: 'Permuta' };
const NOME_TIPO = `CASE t.TIPO ${Object.entries(TIPOS_TRANSACAO).map(([k, v]) => `WHEN '${k}' THEN '${v}'`).join(' ')} ELSE 'Sem tipo' END`;
// Sem as quebras de linha que alguns cadastros de empresa têm no fim do nome
const SEM_QUEBRA = (campo) => `TRIM(REPLACE(REPLACE(${campo}, CHAR(13), ''), CHAR(10), ''))`;
const NOME_EMPRESA = `IFNULL(COALESCE(NULLIF(${SEM_QUEBRA('e.NOME_FANTASIA')}, ''), NULLIF(${SEM_QUEBRA('e.RAZAO_SOCIAL')}, '')), CONCAT('Empresa ', nf.FILIAL))`;

/*
 * Agrupamentos ("Agrupar por"). chave: expressão do GROUP BY; codigo/nome/sub: o que identifica a linha (sub = partes
 * da linha secundária, juntas com " · " pela listagem: juntar no SQL mistura collations); juncoes: as de JUNCOES que usa;
 * extra: valor guardado em `registro` para as ações da linha; ordemNatural: a ordem padrão é a da chave (períodos);
 * item: soma os itens de produto (mp) em vez dos totais da nota.
 */
const AGRUPAMENTOS = {
    cliente_fornecedor: {
        rotulo: 'Cliente / fornecedor', assunto: 'Cliente / fornecedor', chave: "CONCAT(nf.CLI_FOR, ':', nf.CODIGO_CLI_FOR)", codigo: 'nf.CODIGO_CLI_FOR', nome: NOME_CF,
        sub: ["IF(nf.CLI_FOR = 'F', 'Fornecedor', 'Cliente')", `IF(nf.CLI_FOR = 'F', IF(TRIM(f.NOME_FANTASIA) <> '' AND TRIM(f.NOME_FANTASIA) <> TRIM(f.RAZAO_SOCIAL), TRIM(f.RAZAO_SOCIAL), NULL), IF(TRIM(c.APELIDO) <> '' AND TRIM(c.APELIDO) <> TRIM(c.NOME), TRIM(c.NOME), NULL))`, `CONCAT_WS('/', NULLIF(${CIDADE_CF}, ''), NULLIF(${UF_CF}, ''))`],
        extra: "CONCAT(nf.CLI_FOR, ':', nf.CODIGO_CLI_FOR)",
    },
    uf: { rotulo: 'UF do cliente / fornecedor', assunto: 'Cliente / fornecedor', chave: UF_CF, codigo: "''", nome: `IF(${UF_CF} = '', 'Sem UF', ${UF_CF})` },
    cidade: {
        rotulo: 'Cidade / UF do cliente / fornecedor', assunto: 'Cliente / fornecedor', chave: `CONCAT(${CIDADE_CF}, '/', ${UF_CF})`, codigo: "''",
        nome: `IF(${CIDADE_CF} = '', 'Sem cidade', ${CIDADE_CF})`, sub: [UF_CF],
    },
    pessoa: {
        rotulo: 'Pessoa física / jurídica', assunto: 'Cliente / fornecedor', chave: `IFNULL(${DO_CF('FIS_JUR')}, '')`, codigo: "''",
        nome: `CASE ${DO_CF('FIS_JUR')} WHEN 'F' THEN 'Pessoa física' WHEN 'J' THEN 'Pessoa jurídica' ELSE 'Não informado' END`,
    },
    faturamento: {
        rotulo: 'Faturamento (nota a nota)', assunto: 'Faturamento', chave: 'nf.CODIGO', codigo: 'nf.NUMERO_NF',
        nome: `CONCAT(IFNULL(${u8("NULLIF(TRIM(s.NOME), '')")}, 'Nota'), ' ', nf.NUMERO_NF)`,
        sub: ["DATE_FORMAT(nf.DATA_SAIDA_ENTRADA, '%d/%m/%Y')", NOME_CF, "TRIM(t.NOME)"], juncoes: ['s'], extra: 'nf.CODIGO',
    },
    transacao: {
        rotulo: 'Transação', assunto: 'Faturamento', chave: "CONCAT(nf.FILIAL, '/', nf.TRANSACAO)", codigo: "CONCAT(nf.FILIAL, '/', nf.TRANSACAO)",
        nome: `IFNULL(${u8("NULLIF(TRIM(t.NOME), '')")}, CONCAT('Transação ', nf.TRANSACAO))`, sub: [NOME_EMPRESA, "IF(t.ENT_SAI = 'E', 'Entrada', 'Saída')"],
        juncoes: ['e'], extra: "CONCAT(nf.FILIAL, '/', nf.TRANSACAO)",
    },
    tipo_transacao: { rotulo: 'Tipo de transação', assunto: 'Faturamento', chave: "IFNULL(t.TIPO, '')", codigo: "''", nome: NOME_TIPO },
    entrada_saida: { rotulo: 'Entrada / saída', assunto: 'Faturamento', chave: 't.ENT_SAI', codigo: "''", nome: "IF(t.ENT_SAI = 'E', 'Entradas', 'Saídas')" },
    serie: {
        rotulo: 'Série', assunto: 'Faturamento', chave: 'IFNULL(nf.SERIE, 0)', codigo: "IFNULL(NULLIF(TRIM(s.SERIE), ''), '')",
        nome: `IFNULL(${u8("NULLIF(TRIM(s.NOME), '')")}, 'Sem série')`, sub: [NOME_EMPRESA], juncoes: ['s', 'e'], extra: 'IFNULL(nf.SERIE, 0)',
    },
    empresa: { rotulo: 'Empresa', assunto: 'Faturamento', chave: 'nf.FILIAL', codigo: 'nf.FILIAL', nome: NOME_EMPRESA, juncoes: ['e'], extra: 'nf.FILIAL' },
    centro_custo: {
        rotulo: 'Centro de custo', assunto: 'Faturamento', chave: 'IFNULL(nf.DEPART, 0)', codigo: 'IFNULL(nf.DEPART, 0)',
        nome: `IFNULL(${u8("NULLIF(TRIM(cc.NOME), '')")}, 'Sem centro de custo')`, juncoes: ['cc'],
    },
    forma_pagamento: {
        rotulo: 'Forma de pagamento', assunto: 'Pagamento', chave: 'IFNULL(nf.FORMA_PAGAMENTO, 0)', codigo: 'IFNULL(nf.FORMA_PAGAMENTO, 0)',
        nome: "IFNULL(NULLIF(TRIM(fp.DESCRICAO), ''), '(Personalizada)')", juncoes: ['fp'],
    },
    a_vista_prazo: { rotulo: 'À vista / a prazo', assunto: 'Pagamento', get chave() { return A_VISTA(); }, codigo: "''", get nome() { return A_VISTA(); }, juncoes: ['e'] },
    prazo_medio: {
        rotulo: 'Prazo médio', assunto: 'Pagamento', chave: `IF(${PRAZO_VALIDO}, ROUND(IFNULL(nf.PRAZO_MEDIO, 0)), 99999)`, codigo: "''",
        nome: `IF(${PRAZO_VALIDO}, IF(ROUND(IFNULL(nf.PRAZO_MEDIO, 0)) = 0, '0 dias (à vista)', CONCAT(ROUND(nf.PRAZO_MEDIO), ' dias')), 'Sem prazo médio calculado')`, ordemNatural: true,
    },
    vendedor: {
        rotulo: 'Vendedor / comprador principal', assunto: 'Vendedor', chave: 'IFNULL(nf.VEND1, 0)', codigo: 'IFNULL(nf.VEND1, 0)',
        nome: `IFNULL(${u8("NULLIF(TRIM(v.NOME), '')")}, 'Sem vendedor')`, sub: ["NULLIF(TRIM(v.TELEFONE), '')"], juncoes: ['v'], extra: 'IFNULL(nf.VEND1, 0)',
    },
    vendedor_secundario: {
        rotulo: 'Vendedor / comprador secundário', assunto: 'Vendedor', chave: 'IFNULL(vn2.VENDEDOR, 0)', codigo: 'IFNULL(vn2.VENDEDOR, 0)',
        nome: `IFNULL(${u8("NULLIF(TRIM(v2.NOME), '')")}, 'Sem vendedor secundário')`, sub: ["NULLIF(TRIM(v2.TELEFONE), '')"], juncoes: ['v2'],
    },
    dia: { rotulo: 'Data da saída / entrada', assunto: 'Período', chave: "DATE_FORMAT(nf.DATA_SAIDA_ENTRADA, '%Y-%m-%d')", codigo: "''", nome: "DATE_FORMAT(nf.DATA_SAIDA_ENTRADA, '%d/%m/%Y')", ordemNatural: true },
    mes: { rotulo: 'Mês / ano da saída / entrada', assunto: 'Período', chave: "DATE_FORMAT(nf.DATA_SAIDA_ENTRADA, '%Y-%m')", codigo: "''", nome: "DATE_FORMAT(nf.DATA_SAIDA_ENTRADA, '%m/%Y')", ordemNatural: true },
    ano: { rotulo: 'Ano da saída / entrada', assunto: 'Período', chave: 'YEAR(nf.DATA_SAIDA_ENTRADA)', codigo: "''", nome: 'YEAR(nf.DATA_SAIDA_ENTRADA)', ordemNatural: true },
    produto: {
        rotulo: 'Produto', assunto: 'Produto', item: true, chave: 'mp.PRODUTO', codigo: 'mp.PRODUTO',
        nome: "IFNULL(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', mp.PRODUTO))", sub: ['TRIM(p.NUM_FABRICANTE)', 'TRIM(g.NOME)', 'TRIM(m.DESCRICAO)'],
        juncoes: ['g', 'm'], extra: 'mp.PRODUTO',
    },
    grupo_produto: {
        rotulo: 'Grupo do produto', assunto: 'Produto', item: true, chave: 'IFNULL(p.GRUPO, 0)', codigo: 'IFNULL(p.GRUPO, 0)',
        nome: "IFNULL(NULLIF(TRIM(g.NOME), ''), 'Sem grupo')", juncoes: ['g'],
    },
    marca: {
        rotulo: 'Marca do produto', assunto: 'Produto', item: true, chave: 'IFNULL(p.MARCA, 0)', codigo: 'IFNULL(p.MARCA, 0)',
        nome: "IFNULL(NULLIF(TRIM(m.DESCRICAO), ''), 'Sem marca')", juncoes: ['m'],
    },
};

const NOMES_SITUACAO_NFE = { A: 'Autorizada', N: 'Não transmitida', P: 'Pendente de transmissão', T: 'Transmitida (aguardando a SEFAZ)', D: 'Denegada', R: 'Rejeitada', C: 'Cancelada' };

/** Campos do filtro avançado (condições sobre as notas, antes de agrupar). */
function campos() {
    return {
        cliente: {
            rotulo: 'Cliente', grupo: 'Cliente / fornecedor', tipo: 'lista', sql: 'nf.CODIGO_CLI_FOR', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' },
            emLista: (valores) => `(nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR IN (${valores}))`,
        },
        fornecedor: {
            rotulo: 'Fornecedor', grupo: 'Cliente / fornecedor', tipo: 'lista', sql: 'nf.CODIGO_CLI_FOR', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
            emLista: (valores) => `(nf.CLI_FOR = 'F' AND nf.CODIGO_CLI_FOR IN (${valores}))`,
        },
        cli_for: { rotulo: 'Nota de cliente ou de fornecedor', grupo: 'Cliente / fornecedor', tipo: 'lista', valorTexto: true, sql: "IFNULL(nf.CLI_FOR, '')" },
        uf: { rotulo: 'UF do cliente / fornecedor', grupo: 'Cliente / fornecedor', tipo: 'lista', valorTexto: true, sql: UF_CF, semValor: `(${UF_CF} = '')` },
        cidade: { rotulo: 'Cidade do cliente / fornecedor', grupo: 'Cliente / fornecedor', tipo: 'texto', sql: CIDADE_CF },
        pessoa: { rotulo: 'Pessoa física / jurídica', grupo: 'Cliente / fornecedor', tipo: 'lista', valorTexto: true, sql: `IFNULL(${DO_CF('FIS_JUR')}, '')` },
        consumidor_final: { rotulo: 'Cliente consumidor final', grupo: 'Cliente / fornecedor', tipo: 'sn', sql: "IF(nf.CLI_FOR = 'C', IFNULL(c.CONSUMIDOR_FINAL, 'N'), 'N')" },
        vendedor: {
            rotulo: 'Vendedor / comprador principal', grupo: 'Faturamento', tipo: 'lista', sql: 'IFNULL(nf.VEND1, 0)', semValor: '(IFNULL(nf.VEND1, 0) = 0)',
            busca: { endpoint: '/colaborador/', titulo: 'Selecionar vendedor' },
        },
        transacao: { rotulo: 'Transação', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: "CONCAT(nf.FILIAL, '/', nf.TRANSACAO)" },
        tipo_transacao: { rotulo: 'Tipo de transação', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: "IFNULL(t.TIPO, '')" },
        ent_sai: { rotulo: 'Entrada ou saída', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: "IFNULL(t.ENT_SAI, '')" },
        gerar_bi: { rotulo: 'Transação com "Gerar BI"', grupo: 'Faturamento', tipo: 'sn', sql: "IFNULL(t.GERAR_BI, 'N')" },
        serie: { rotulo: 'Série', grupo: 'Faturamento', tipo: 'lista', sql: 'IFNULL(nf.SERIE, 0)' },
        numero_nf: { rotulo: 'Número da nota', grupo: 'Faturamento', tipo: 'numero', sql: 'nf.NUMERO_NF' },
        pedido: { rotulo: 'Pedido de origem', grupo: 'Faturamento', tipo: 'numero', sql: 'nf.PEDIDO' },
        centro_custo: { rotulo: 'Centro de custo', grupo: 'Faturamento', tipo: 'lista', sql: 'IFNULL(nf.DEPART, 0)', semValor: '(IFNULL(nf.DEPART, 0) = 0)' },
        situacao_nfe: { rotulo: 'Situação da NF-e', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: "IFNULL(nf.SITUACAO_NFE, '')" },
        situacao_nfse: { rotulo: 'Situação da NFS-e', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: "IFNULL(nf.SITUACAO_NFSE, '')" },
        data_emissao: { rotulo: 'Data de emissão', grupo: 'Faturamento', tipo: 'data', sql: 'nf.DATA_EMISSAO' },
        forma_pagamento: { rotulo: 'Forma de pagamento', grupo: 'Pagamento', tipo: 'lista', sql: 'IFNULL(nf.FORMA_PAGAMENTO, 0)' },
        prazo_medio: {
            rotulo: 'Prazo médio (dias)', grupo: 'Pagamento', tipo: 'numero', sql: `IF(${PRAZO_VALIDO}, IFNULL(nf.PRAZO_MEDIO, 0), NULL)`,
            ajuda: 'Notas com o prazo médio não calculado (negativo ou acima de dois anos) não entram nesta condição.',
        },
        parcelas: { rotulo: 'Quantidade de parcelas', grupo: 'Pagamento', tipo: 'numero', sql: 'IFNULL(nf.QTDE_PARCELAS, 0)' },
        total_nf: { rotulo: 'Valor total da nota', grupo: 'Valores da nota', tipo: 'numero', unidade: 'R$', sql: 'nf.TOTAL_NF' },
        total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores da nota', tipo: 'numero', unidade: 'R$', sql: 'nf.TOTAL_PRODUTOS' },
        total_servicos: { rotulo: 'Total dos serviços', grupo: 'Valores da nota', tipo: 'numero', unidade: 'R$', sql: 'nf.TOTAL_SERVICOS' },
        desconto: { rotulo: 'Desconto da nota', grupo: 'Valores da nota', tipo: 'numero', unidade: 'R$', sql: '(nf.DESC_PROD + nf.DESC_SERV)' },
        frete: { rotulo: 'Frete da nota', grupo: 'Valores da nota', tipo: 'numero', unidade: 'R$', sql: 'nf.VALOR_FRETE' },
        ipi: { rotulo: 'IPI da nota', grupo: 'Valores da nota', tipo: 'numero', unidade: 'R$', sql: 'nf.VALOR_IPI' },
        icms_st: { rotulo: 'ICMS ST da nota', grupo: 'Valores da nota', tipo: 'numero', unidade: 'R$', sql: 'nf.VALOR_ICMS_SUB' },
    };
}

/*
 * Colunas da grid. Todas vêm calculadas pela listagem (dado = campo da linha). Tipos: os padrão (quantidade, moeda,
 * numero, texto) e os da tela: agrupamento (nome em destaque com a linha secundária) e percentual.
 * so: agrupamentos em que a coluna tem valor (nos demais sai vazia). padrao: as colunas do desktop.
 */
const SO_ITEM = ['produto', 'grupo_produto', 'marca'];
function colunas() {
    return {
        nome: { rotulo: 'Agrupamento', grupo: 'Identificação', tipo: 'agrupamento', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
        codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'texto', dado: 'codigo', ordem: 'codigo' },
        notas: { rotulo: 'Notas', grupo: 'Volume', tipo: 'numero', padrao: true, dado: 'notas', ordem: 'notas' },
        quantidade: { rotulo: 'Quantidade (unidade base)', grupo: 'Volume', tipo: 'quantidade', padrao: true, dado: 'quantidade', ordem: 'quantidade', so: SO_ITEM },
        unidade: { rotulo: 'Unidade base', grupo: 'Volume', tipo: 'texto', dado: 'unidade', so: ['produto'] },
        quantidade_nota: { rotulo: 'Quantidade na unidade da nota', grupo: 'Volume', tipo: 'quantidade', dado: 'quantidade_nota', ordem: 'quantidade_nota', so: SO_ITEM },
        produtos: { rotulo: 'Produtos', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'produtos', ordem: 'produtos' },
        desc_prod: { rotulo: 'Desconto dos produtos', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'desc_prod', ordem: 'desc_prod' },
        servicos: { rotulo: 'Serviços', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'servicos', ordem: 'servicos' },
        desc_serv: { rotulo: 'Desconto dos serviços', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'desc_serv', ordem: 'desc_serv' },
        total: { rotulo: 'Total com desconto', grupo: 'Valores', tipo: 'moeda', fixa: true, padrao: true, dado: 'total', ordem: 'total' },
        participacao: { rotulo: '% do total', grupo: 'Valores', tipo: 'percentual', padrao: true, dado: 'participacao', ordem: 'participacao' },
        ticket: { rotulo: 'Ticket médio (total ÷ notas)', grupo: 'Valores', tipo: 'moeda', dado: 'ticket', ordem: 'ticket' },
        saidas: { rotulo: 'Saídas (total com desconto)', grupo: 'Entradas e saídas', tipo: 'moeda', dado: 'saidas', ordem: 'saidas' },
        entradas: { rotulo: 'Entradas (total com desconto)', grupo: 'Entradas e saídas', tipo: 'moeda', dado: 'entradas', ordem: 'entradas' },
        ipi: { rotulo: 'IPI', grupo: 'Impostos e despesas', tipo: 'moeda', padrao: true, dado: 'ipi', ordem: 'ipi' },
        icms_st: { rotulo: 'ICMS ST', grupo: 'Impostos e despesas', tipo: 'moeda', padrao: true, dado: 'icms_st', ordem: 'icms_st' },
        frete: { rotulo: 'Frete', grupo: 'Impostos e despesas', tipo: 'moeda', dado: 'frete', ordem: 'frete' },
        seguro: { rotulo: 'Seguro', grupo: 'Impostos e despesas', tipo: 'moeda', dado: 'seguro', ordem: 'seguro' },
        outras_despesas: { rotulo: 'Outras despesas', grupo: 'Impostos e despesas', tipo: 'moeda', dado: 'outras_despesas', ordem: 'outras_despesas' },
        total_nf: { rotulo: 'Valor total da nota', grupo: 'Impostos e despesas', tipo: 'moeda', dado: 'total_nf', ordem: 'total_nf' },
    };
}

// Filtros prontos
const ATALHOS = [
    { nome: 'Só notas de cliente', definicao: { op: 'E', itens: [{ campo: 'cli_for', operador: 'em', valor: ['C'] }] } },
    { nome: 'Só notas de fornecedor', definicao: { op: 'E', itens: [{ campo: 'cli_for', operador: 'em', valor: ['F'] }] } },
    { nome: 'Notas com IPI ou ICMS ST', definicao: { op: 'OU', itens: [{ campo: 'ipi', operador: 'maior', valor: 0 }, { campo: 'icms_st', operador: 'maior', valor: 0 }] } },
    { nome: 'Pessoa jurídica', definicao: { op: 'E', itens: [{ campo: 'pessoa', operador: 'em', valor: ['J'] }] } },
];

/** Quem tem 342.01 usa todos os campos e colunas (o relatório não tem custo). */
async function permitido() {
    return () => true;
}

const consultaLista = (consultar, sql) => consultar(sql).catch(() => []);
const UFS = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO EX'.split(' ').map((uf) => ({ valor: uf, texto: uf }));

/** Listas da tela e do filtro avançado: transações, séries, centros de custo, formas de pagamento e grupos. */
async function listas(consultar, permitidas) {
    const naFilial = (campo) => (permitidas === null ? '' : ` WHERE ${campo} IN (${permitidas.length ? permitidas.join(',') : '-1'})`);
    const [transacoes, series, centros, formas, grupos] = await Promise.all([
        consultaLista(consultar, `SELECT CONCAT(t.FILIAL, '/', t.CODIGO) AS valor, CONCAT(t.FILIAL, '/', t.CODIGO, ' - ', TRIM(t.NOME)) AS texto,
                t.FILIAL AS filial, t.TIPO AS tipo, t.ENT_SAI AS ent_sai, IFNULL(t.GERAR_BI, 'N') AS gerar_bi,
                CONCAT_WS(',', NULLIF(t.SERIE1, 0), NULLIF(t.SERIE2, 0), NULLIF(t.SERIE3, 0), NULLIF(t.SERIE4, 0), NULLIF(t.SERIE5, 0)) AS series
            FROM ${pri()}.transacoes t${naFilial('t.FILIAL').replace('WHERE', 'WHERE t.CODIGO <> 0 AND') || ' WHERE t.CODIGO <> 0'} ORDER BY t.FILIAL, t.NOME`),
        consultaLista(consultar, `SELECT CODIGO AS valor, CONCAT(FILIAL, ' - ', TRIM(NOME), ' (série ', TRIM(SERIE), ')') AS texto, FILIAL AS filial FROM ${pri()}.series${naFilial('FILIAL')} ORDER BY FILIAL, NOME`),
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(NOME) AS texto FROM ${pri()}.centro_custo ORDER BY NOME`),
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(DESCRICAO) AS texto FROM ${pub()}.cad_fpgt ORDER BY DESCRICAO`),
        consultaLista(consultar, `SELECT CODIGO AS valor, TRIM(NOME) AS texto FROM ${pub()}.cad_pgru ORDER BY NOME`),
    ]);
    return { transacoes, series, centros, formas, grupos };
}

/** Catálogo do filtro avançado (GET /resumo_faturamentos/filtros) com as opções das listas. */
async function montarCatalogo(req, consultar, permitidas) {
    const l = await listas(consultar, permitidas);
    const opcoes = {
        transacao: l.transacoes.map(({ valor, texto }) => ({ valor, texto })),
        serie: l.series.map(({ valor, texto }) => ({ valor, texto })),
        centro_custo: [{ valor: 0, texto: '(Sem centro de custo)' }, ...l.centros],
        forma_pagamento: l.formas,
        uf: UFS,
        cli_for: [{ valor: 'C', texto: 'Cliente' }, { valor: 'F', texto: 'Fornecedor' }],
        pessoa: [{ valor: 'F', texto: 'Pessoa física' }, { valor: 'J', texto: 'Pessoa jurídica' }],
        ent_sai: [{ valor: 'S', texto: 'Saída' }, { valor: 'E', texto: 'Entrada' }],
        tipo_transacao: Object.entries(TIPOS_TRANSACAO).map(([valor, texto]) => ({ valor, texto })),
        situacao_nfe: Object.entries(NOMES_SITUACAO_NFE).map(([valor, texto]) => ({ valor, texto })),
        situacao_nfse: Object.entries(NOMES_SITUACAO_NFE).map(([valor, texto]) => ({ valor, texto })),
    };
    const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
    return { campos: lista, atalhos: ATALHOS };
}

/** Agrupamentos para a tela: [{ valor, texto, assunto, item }] na ordem do catálogo. */
function agrupamentosPublicos() {
    return Object.entries(AGRUPAMENTOS).map(([valor, a]) => ({ valor, texto: a.rotulo, assunto: a.assunto, item: !!a.item }));
}

const SIGLA_BASE = () => unidades.sql.siglaBase('mp.PRODUTO');

module.exports = {
    AGRUPAMENTOS, JUNCOES, TIPOS_TRANSACAO, NOMES_SITUACAO_NFE, SO_ITEM, campos, colunas, permitido, listas, montarCatalogo, agrupamentosPublicos, ATALHOS, SIGLA_BASE,
};
