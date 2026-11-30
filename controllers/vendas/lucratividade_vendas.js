const { comum } = require('./painel_vendas');

const dev = require('./devolucoes_bi');
// Faturamento, custo e frete dos itens: os mesmos do relatório Vendas, custos e lucros (custos_lucros_calculo.js)
const calculo = require('./custos_lucros_calculo');
const mktp = require('../../services/vendas/comissao_marketplace');
const comissaoMarketplace = require('./comissao_marketplace');
const helper = require('../../utils/helper.util');

const { PERMISSAO, CAMINHO, permissoes, filiaisDoUsuario, condicoes, consultar, dataValida, iso, n, r2, pri, pub } = comum;

/*
 * CRM e BI > Vendas e Faturamento > Lucratividade de pedidos (SAX Web).
 *
 *   GET /lucratividade_vendas?data_inicial=&data_final=&filial=&escopo=&visao=&vendedor=&marca=&grupo=&cliente=
 *       &produto=&nota=&texto=&margem_abaixo=&offset=&limit=&ordem=&direcao=
 *   GET /lucratividade_vendas/opcoes   vendedores do escopo, marcas e grupos para os filtros
 *   GET /lucratividade_vendas/nota/:codigo   prévia da nota (cabeçalho, cálculo, itens e resumo do marketplace)
 *
 * Itens de produto (mvto_produtos TIPO 'F', não cancelados) das notas não canceladas de transações com "Gerar BI",
 * as mesmas do painel da tela inicial de Vendas. Por item: valor bruto (TOTAL), desconto (VALOR_DESCONTO), valor
 * líquido, custo (QUANTIDADE × CUSTO_MEDIO gravado no item), lucro = líquido − custo, % lucro = lucro / líquido e
 * frete (o do item ou o da nota rateado pelo valor dos produtos). "visao" agrupa por nota, produto, marca, grupo,
 * vendedor ou cliente; "margem_abaixo" deixa só as linhas da visão com % lucro abaixo do valor.
 * Devoluções de venda do período (devolucoes_bi.js: transação D/E, na data da devolução, como o relatório
 * Vendas/Custos/Lucros - Produtos do desktop): os itens delas entram com quantidade, valores, custo, lucro e frete
 * negativos ("devolucao" = 1 nas visões de item e nota); notas e itens contam só as vendas; resumo.devolucoes traz
 * o total devolvido.
 *
 * Canal (comissão marketplace): o pedido da nota (cad_nf.PEDIDO) com cad_orca.MARKETPLACE = 'S' é marketplace (o canal
 * leva o nome do intermediador, cad_orca ou cad_nf.MARKETPLACE_INTERMEDIADOR_ID → cad_forn); o resto é venda direta.
 * "canal" filtra (direta, marketplace ou M<intermediador>) e a visão "canais" agrupa. Comissões e tarifas, frete do
 * marketplace e outros (cupom, devoluções, diferenças) vêm do pedido pelas mesmas regras do demonstrativo da comissão
 * marketplace (services/vendas/comissao_marketplace.js: planilha importada na web > planilha/lançamento do desktop >
 * regra) e são rateados pelos itens pelo valor líquido do item ÷ valor dos produtos do pedido; as notas de devolução
 * não levam valores do marketplace (as devoluções do canal já vêm da planilha). resultado_mktp = lucro + comissoes +
 * frete_mktp + outros_mktp (negativos = custo do canal); margem_mktp = resultado_mktp ÷ líquido.
 *
 * Permissões 394 (Dashboard de Vendas): .01 Acessar e .04 Visualizar valores financeiros são obrigatórias (a tela
 * é só de valores); .02/.03 ampliam o escopo para o departamento / todos; sem .05 o período é o mês atual.
 */

const LIMITE_EXPORTACAO = 50000;

// Expressões de um item (devolução de venda com o sinal trocado)
const S = (expr) => dev.assinado(expr);
const LIQUIDO_BRUTO = calculo.LIQUIDO_ITEM;
const LIQUIDO = S(LIQUIDO_BRUTO);
const QUANTIDADE = S('mp.QUANTIDADE');
const TOTAL = S('mp.TOTAL');
const DESCONTO = S('mp.VALOR_DESCONTO');
const CUSTO = S(calculo.custoItem('medio'));
const FRETE = S(calculo.FRETE_ITEM);
const EH_DEVOLUCAO = `IF(${dev.DEVOLUCAO()}, 1, 0)`;
// Canal e valores do marketplace (o = pedido da nota, mk = componentes do pedido, fm = intermediador)
const EH_MARKETPLACE = "IFNULL(o.MARKETPLACE, 'N') = 'S'";
const INTERMEDIADOR = 'COALESCE(NULLIF(o.MARKETPLACE_INTERMEDIADOR_ID, 0), NULLIF(nf.MARKETPLACE_INTERMEDIADOR_ID, 0), 0)';
const CANAL_CHAVE = `IF(${EH_MARKETPLACE}, CONCAT('M', ${INTERMEDIADOR}), 'D')`;
const CANAL_NOME = `IF(${EH_MARKETPLACE}, IFNULL(COALESCE(NULLIF(TRIM(fm.NOME_FANTASIA), ''), NULLIF(TRIM(fm.RAZAO_SOCIAL), '')), 'Marketplace sem intermediador'), 'Venda direta')`;
// Parte do item nos valores do pedido (0 nas devoluções)
const PARTE = `IF(${dev.DEVOLUCAO()}, 0, IFNULL(${LIQUIDO_BRUTO} / NULLIF(o.TOTAL_PRODUTOS - o.DESC_PROD, 0), 0))`;
const EFEITOS = mktp.sqlEfeitos('mk', 'o');
const COMISSOES = `(${EFEITOS.comissoes}) * ${PARTE}`;
const FRETE_MKTP = `(${EFEITOS.frete}) * ${PARTE}`;
const OUTROS_MKTP = `(${EFEITOS.outros}) * ${PARTE}`;
const MARKETPLACE = `(${COMISSOES} + ${FRETE_MKTP} + ${OUTROS_MKTP})`;
const SOMAS_MKTP = `SUM(${COMISSOES}) AS comissoes, SUM(${FRETE_MKTP}) AS frete_mktp, SUM(${OUTROS_MKTP}) AS outros_mktp,
    SUM(${MARKETPLACE}) AS marketplace, SUM(${LIQUIDO} - ${CUSTO} + ${MARKETPLACE}) AS resultado_mktp`;
const NOME_CLIENTE = "IFNULL(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME))";
const NOME_VENDEDOR = "IFNULL(NULLIF(TRIM(v.NOME), ''), 'Sem vendedor')";

const SOMAS = `
    COUNT(DISTINCT ${dev.soVenda('nf.CODIGO')}) AS notas, SUM(1 - ${EH_DEVOLUCAO}) AS itens, SUM(${QUANTIDADE}) AS quantidade,
    SUM(${TOTAL}) AS bruto, SUM(${DESCONTO}) AS desconto, SUM(${LIQUIDO}) AS liquido,
    SUM(${CUSTO}) AS custo, SUM(${LIQUIDO} - ${CUSTO}) AS lucro, SUM(${FRETE}) AS frete,
    SUM(${dev.daDevolucao(LIQUIDO_BRUTO)}) AS devolvido, SUM(${dev.daDevolucao('mp.QUANTIDADE')}) AS devolvido_quantidade,
    ${SOMAS_MKTP}`;
const ORDEM_MKTP = ['comissoes', 'frete_mktp', 'outros_mktp', 'marketplace', 'resultado_mktp', 'margem_mktp'];

/** Colunas de cada visão (o restante vem de SOMAS) e os campos de ordenação aceitos. */
const VISOES = {
    itens: {
        campos: `nf.CODIGO AS nota_id, nf.DATA_EMISSAO AS data, nf.NUMERO_NF AS numero_nf, nf.FILIAL AS filial,
            mp.ITEM AS item, mp.PRODUTO AS produto, IFNULL(p.DESCRICAO, '') AS descricao, IFNULL(TRIM(m.DESCRICAO), '') AS marca,
            IFNULL(TRIM(g.NOME), '') AS grupo, ${NOME_CLIENTE} AS cliente, nf.CODIGO_CLI_FOR AS cliente_id,
            vn.VENDEDOR AS vendedor_id, ${NOME_VENDEDOR} AS vendedor, ${QUANTIDADE} AS quantidade, mp.VALOR_UNITARIO AS unitario,
            mp.CUSTO_MEDIO AS custo_medio, ${TOTAL} AS bruto, ${DESCONTO} AS desconto, ${LIQUIDO} AS liquido,
            ${CUSTO} AS custo, ${LIQUIDO} - ${CUSTO} AS lucro, ${FRETE} AS frete, ${EH_DEVOLUCAO} AS devolucao,
            nf.PEDIDO AS pedido, ${CANAL_NOME} AS canal, ${COMISSOES} AS comissoes, ${FRETE_MKTP} AS frete_mktp, ${OUTROS_MKTP} AS outros_mktp,
            ${MARKETPLACE} AS marketplace, ${LIQUIDO} - ${CUSTO} + ${MARKETPLACE} AS resultado_mktp`,
        agrupar: '',
        ordem: ['data', 'numero_nf', 'descricao', 'marca', 'grupo', 'cliente', 'vendedor', 'quantidade', 'unitario', 'custo_medio', 'custo', 'desconto', 'liquido', 'lucro', 'margem', 'frete', 'canal', ...ORDEM_MKTP],
        padrao: 'data',
    },
    notas: {
        campos: `nf.CODIGO AS chave, nf.DATA_EMISSAO AS data, nf.NUMERO_NF AS numero_nf, nf.FILIAL AS filial,
            MAX(${NOME_CLIENTE}) AS cliente, MAX(nf.CODIGO_CLI_FOR) AS cliente_id, MAX(vn.VENDEDOR) AS vendedor_id, MAX(${NOME_VENDEDOR}) AS vendedor,
            MAX(${EH_DEVOLUCAO}) AS devolucao, MAX(nf.PEDIDO) AS pedido, MAX(${CANAL_NOME}) AS canal, ${SOMAS}`,
        agrupar: 'nf.CODIGO',
        ordem: ['data', 'numero_nf', 'cliente', 'vendedor', 'itens', 'quantidade', 'bruto', 'desconto', 'liquido', 'custo', 'lucro', 'margem', 'frete', 'canal', ...ORDEM_MKTP],
        padrao: 'data',
    },
    produtos: {
        campos: `mp.PRODUTO AS chave, MAX(IFNULL(p.DESCRICAO, '')) AS nome, MAX(IFNULL(TRIM(m.DESCRICAO), '')) AS marca,
            MAX(IFNULL(TRIM(g.NOME), '')) AS grupo, ${SOMAS}`,
        agrupar: 'mp.PRODUTO',
        ordem: ['chave', 'nome', 'marca', 'grupo', 'notas', 'quantidade', 'bruto', 'desconto', 'liquido', 'custo', 'lucro', 'margem', 'frete'],
        padrao: 'liquido',
    },
    marcas: {
        campos: `IFNULL(p.MARCA, 0) AS chave, MAX(IFNULL(NULLIF(TRIM(m.DESCRICAO), ''), 'Sem marca')) AS nome, ${SOMAS}`,
        agrupar: 'IFNULL(p.MARCA, 0)',
        ordem: ['nome', 'notas', 'quantidade', 'bruto', 'desconto', 'liquido', 'custo', 'lucro', 'margem', 'frete'],
        padrao: 'liquido',
    },
    grupos: {
        campos: `IFNULL(p.GRUPO, 0) AS chave, MAX(IFNULL(NULLIF(TRIM(g.NOME), ''), 'Sem grupo')) AS nome, ${SOMAS}`,
        agrupar: 'IFNULL(p.GRUPO, 0)',
        ordem: ['nome', 'notas', 'quantidade', 'bruto', 'desconto', 'liquido', 'custo', 'lucro', 'margem', 'frete'],
        padrao: 'liquido',
    },
    vendedores: {
        campos: `IFNULL(vn.VENDEDOR, 0) AS chave, MAX(${NOME_VENDEDOR}) AS nome, ${SOMAS}`,
        agrupar: 'IFNULL(vn.VENDEDOR, 0)',
        ordem: ['nome', 'notas', 'quantidade', 'bruto', 'desconto', 'liquido', 'custo', 'lucro', 'margem', 'frete'],
        padrao: 'liquido',
    },
    canais: {
        campos: `${CANAL_CHAVE} AS chave, MAX(${CANAL_NOME}) AS nome, MAX(${EH_MARKETPLACE}) AS eh_marketplace, ${SOMAS}`,
        agrupar: CANAL_CHAVE,
        ordem: ['nome', 'notas', 'quantidade', 'bruto', 'desconto', 'liquido', 'custo', 'lucro', 'margem', 'frete', ...ORDEM_MKTP],
        padrao: 'liquido',
    },
    clientes: {
        campos: `nf.CODIGO_CLI_FOR AS chave, MAX(${NOME_CLIENTE}) AS nome, MAX(TRIM(c.NOME)) AS razao,
            MAX(CONCAT_WS(' - ', NULLIF(TRIM(c.CIDADE), ''), NULLIF(TRIM(c.ESTADO), ''))) AS cidade, ${SOMAS}`,
        agrupar: 'nf.CODIGO_CLI_FOR',
        ordem: ['chave', 'nome', 'cidade', 'notas', 'quantidade', 'bruto', 'desconto', 'liquido', 'custo', 'lucro', 'margem', 'frete'],
        padrao: 'liquido',
    },
};

const negado = (texto, funcao) => ({
    status: 403,
    corpo: { message: `${texto}<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao}</small>` },
});

/**
 * Permissões, período, escopo e filiais da requisição (as mesmas regras do painel de Vendas). Também usado pela
 * Segmentação de clientes (clientes_vendas.js), que não mostra custos e por isso não exige 394.04.
 */
async function contexto(req, { financeiro = true, rotulo = 'a lucratividade de pedidos' } = {}) {
    const perm = await permissoes(req);
    if (!perm.acessar) return { erro: negado(`Você não tem permissão para acessar ${rotulo}.`, `Acessar (${PERMISSAO.acessar})`) };
    if (financeiro && !perm.financeiro) return { erro: negado('Você não tem permissão para ver custos e lucro das vendas.', `Visualizar valores financeiros (${PERMISSAO.financeiro})`) };

    const hoje = iso(new Date());
    let ini = String(req.query.data_inicial || '');
    let fim = String(req.query.data_final || '');
    if (!perm.periodo || !dataValida(ini) || !dataValida(fim)) { ini = `${hoje.slice(0, 8)}01`; fim = hoje; }
    if (fim < ini) return { erro: { status: 422, corpo: { message: 'A data final é anterior à inicial.' } } };
    if ((new Date(fim) - new Date(ini)) / 86400000 > 366) return { erro: { status: 422, corpo: { message: 'Escolha um período de até um ano.' } } };

    const permitidos = ['minhas'];
    if (perm.vendedores || perm.departamentos) permitidos.push('departamento');
    if (perm.departamentos) permitidos.push('todos');
    const pedido = permitidos.includes(req.query.escopo) ? req.query.escopo : permitidos[permitidos.length - 1];

    const usuario = n(req.userId);
    const [vend] = await consultar(`SELECT IFNULL(DEPARTAMENTO_ID, 0) AS dep FROM ${pub()}.cad_vend WHERE CODIGO = :u`, { u: usuario });
    const departamento = vend ? n(vend.dep) : 0;
    let filiais = await filiaisDoUsuario(req, perm.tudo);
    const filial = n(req.query.filial);
    if (filial) {
        if (filiais && !filiais.includes(filial)) return { erro: { status: 403, corpo: { message: 'Esta empresa não está liberada para você.' } } };
        filiais = [filial];
    }
    if (filiais && !filiais.length) filiais = [-1];
    const escopo = pedido === 'departamento' && !departamento ? 'minhas' : pedido;
    return {
        ini, fim, filiais, escopo, permitidos, perm, usuario, departamento,
        sem_departamento: pedido === 'departamento' && !departamento,
        replacements: { usuario, departamento, filiais, ini, fim },
    };
}

/**
 * Componentes do marketplace por pedido (services/vendas/comissao_marketplace.js) só dos pedidos das notas do período;
 * sem as tabelas no banco, uma tabela vazia com as mesmas colunas.
 */
function componentesMarketplace(ctx) {
    const t = ctx.tabelasMktp || {};
    const pedidos = (campo) => `${campo} IN (SELECT n2.PEDIDO FROM ${pri()}.cad_nf n2 WHERE n2.DATA_EMISSAO BETWEEN :ini AND :fim AND n2.PEDIDO > 0)`;
    if (t.comissao) return mktp.sqlComponentes({ pri: pri(), pedidosCm: pedidos('cm.PEDIDO_ID'), pedidosWeb: pedidos('o2.CODIGO'), web: !!t.web, tipos: !!t.tipos });
    const cols = ['d_linhas', 'w_linhas', 'w_bruto', 'w_credito', 'w_conciliados'];
    for (const c of mktp.COMPONENTES) {
        if (c.desktop) cols.push(`r_${c.chave}`, `p_${c.chave}`, `m_${c.chave}`);
        if (c.web || c.webTipos || c.webOutros) cols.push(`w_${c.chave}`);
    }
    return `(SELECT NULL AS pedido, ${cols.map((c) => `NULL AS ${c}`).join(', ')} FROM DUAL WHERE 1 = 0)`;
}

/** FROM/WHERE dos itens com o escopo e os filtros da tela. */
function base(ctx, q) {
    const r = ctx.replacements;
    const filtros = [];
    const numero = (campo, coluna) => {
        if (q[campo] === undefined || q[campo] === '') return;
        r[campo] = n(q[campo]);
        filtros.push(`${coluna} = :${campo}`);
    };
    numero('vendedor', 'IFNULL(vn.VENDEDOR, 0)');
    numero('marca', 'IFNULL(p.MARCA, 0)');
    numero('grupo', 'IFNULL(p.GRUPO, 0)');
    numero('cliente', 'nf.CODIGO_CLI_FOR');
    numero('produto', 'mp.PRODUTO');
    numero('nota', 'nf.CODIGO');
    const canal = String(q.canal || '');
    if (canal === 'direta') filtros.push(`NOT (${EH_MARKETPLACE})`);
    else if (canal === 'marketplace') filtros.push(EH_MARKETPLACE);
    else if (/^M\d+$/.test(canal)) {
        r.canal_intermediador = Number(canal.slice(1));
        filtros.push(`${EH_MARKETPLACE} AND ${INTERMEDIADOR} = :canal_intermediador`);
    }
    const texto = String(q.texto || '').trim();
    if (texto) {
        r.texto = `%${texto}%`;
        r.texto_num = /^\d+$/.test(texto) ? Number(texto) : -1;
        filtros.push(`(p.DESCRICAO LIKE :texto OR c.NOME LIKE :texto OR c.APELIDO LIKE :texto OR v.NOME LIKE :texto
            OR m.DESCRICAO LIKE :texto OR g.NOME LIKE :texto OR nf.NUMERO_NF = :texto_num OR mp.PRODUTO = :texto_num)`);
    }
    return `
      FROM ${pri()}.cad_nf nf
      JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND ${dev.TRANSACAO()}
      JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND IFNULL(mp.CANCELADA, 'N') <> 'S'
      LEFT JOIN ${pri()}.vend_nf vn ON vn.COD_NF = nf.CODIGO AND vn.SEQ = 1
      LEFT JOIN ${pub()}.cad_prod p ON p.CODIGO = mp.PRODUTO
      LEFT JOIN ${pub()}.cad_pmar m ON m.CODIGO = p.MARCA
      LEFT JOIN ${pub()}.cad_pgru g ON g.CODIGO = p.GRUPO
      LEFT JOIN ${pub()}.cad_vend v ON v.CODIGO = vn.VENDEDOR
      LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
      LEFT JOIN ${pri()}.cad_orca o ON o.CODIGO = nf.PEDIDO AND nf.PEDIDO > 0
      LEFT JOIN ${componentesMarketplace(ctx)} mk ON mk.pedido = o.CODIGO
      LEFT JOIN ${pub()}.cad_forn fm ON fm.CODIGO = ${INTERMEDIADOR} AND ${EH_MARKETPLACE}
     WHERE nf.DATA_EMISSAO BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'
       ${condicoes(ctx, 'vn.VENDEDOR', 'nf.FILIAL')}${filtros.length ? ` AND ${filtros.join(' AND ')}` : ''}`;
}

const MARGEM = 'IF(x.liquido <> 0, x.lucro / x.liquido * 100, NULL)';
const MARGEM_MKTP = 'IF(x.liquido <> 0, x.resultado_mktp / x.liquido * 100, NULL)';

function linha(l) {
    const saida = { ...l };
    for (const k of ['quantidade', 'unitario', 'custo_medio', 'bruto', 'desconto', 'liquido', 'custo', 'lucro', 'frete', 'devolvido', 'devolvido_quantidade',
        'comissoes', 'frete_mktp', 'outros_mktp', 'marketplace', 'resultado_mktp']) {
        if (k in saida) saida[k] = k === 'quantidade' || k === 'devolvido_quantidade' || k === 'unitario' || k === 'custo_medio' ? Number(n(saida[k]).toFixed(4)) : r2(saida[k]);
    }
    for (const k of ['notas', 'itens', 'devolucao', 'eh_marketplace']) if (k in saida) saida[k] = n(saida[k]);
    saida.margem = saida.margem === null || saida.margem === undefined ? null : r2(saida.margem);
    saida.margem_mktp = saida.margem_mktp === null || saida.margem_mktp === undefined ? null : r2(saida.margem_mktp);
    if (saida.data) saida.data = String(saida.data).slice(0, 10);
    return saida;
}

module.exports.listar = async function (req, res) {
    try {
        const ctx = await contexto(req);
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        ctx.tabelasMktp = await comissaoMarketplace.tabelasExistentes();
        const q = req.query;
        const visao = VISOES[q.visao] ? q.visao : 'itens';
        const def = VISOES[visao];
        const de = base(ctx, q);
        const interna = `SELECT ${def.campos} ${de}${def.agrupar ? ` GROUP BY ${def.agrupar}` : ''}`;
        const r = ctx.replacements;
        let corte = '';
        if (q.margem_abaixo !== undefined && q.margem_abaixo !== '' && !isNaN(Number(q.margem_abaixo))) {
            r.margem_abaixo = Number(q.margem_abaixo);
            // Mesma margem dos quadros e da grade: já descontando o marketplace (sem marketplace é igual à margem)
            corte = ` WHERE ${MARGEM_MKTP} < :margem_abaixo`;
        }
        const campo = def.ordem.includes(q.ordem) ? q.ordem : def.padrao;
        const direcao = q.direcao === 'asc' ? 'ASC' : (q.direcao === 'desc' ? 'DESC' : (campo === 'data' || def.padrao === 'liquido' ? 'DESC' : 'ASC'));
        const desempate = visao === 'itens' ? ', x.numero_nf DESC, x.item' : (visao === 'notas' ? ', x.numero_nf DESC' : ', x.liquido DESC');
        const expressaoOrdem = { margem: MARGEM, margem_mktp: MARGEM_MKTP }[campo] || `x.${campo}`;
        const ordem = `${expressaoOrdem} ${direcao}${desempate}`;
        let limite = Math.min(n(q.limit) || 25, 500);
        if (q.limit === '-1') limite = LIMITE_EXPORTACAO;
        const offset = Math.max(0, n(q.offset));

        const [linhas, [resumo]] = await Promise.all([
            consultar(`SELECT x.*, ${MARGEM} AS margem, ${MARGEM_MKTP} AS margem_mktp FROM (${interna}) x${corte} ORDER BY ${ordem} LIMIT ${limite} OFFSET ${offset}`, r),
            consultar(`SELECT COUNT(*) AS total, SUM(x.bruto) AS bruto, SUM(x.desconto) AS desconto, SUM(x.liquido) AS liquido,
                    SUM(x.custo) AS custo, SUM(x.lucro) AS lucro, SUM(x.frete) AS frete, SUM(x.quantidade) AS quantidade,
                    SUM(x.comissoes) AS comissoes, SUM(x.frete_mktp) AS frete_mktp, SUM(x.outros_mktp) AS outros_mktp,
                    SUM(x.marketplace) AS marketplace, SUM(x.resultado_mktp) AS resultado_mktp,
                    ${visao === 'itens' ? 'SUM(IF(x.devolucao = 1, -x.liquido, 0))' : 'SUM(x.devolvido)'} AS devolvido,
                    ${visao === 'itens' ? 'SUM(IF(x.devolucao = 1, -x.quantidade, 0))' : 'SUM(x.devolvido_quantidade)'} AS devolvido_quantidade
                  FROM (${interna}) x${corte}`, r),
        ]);
        const liquido = r2(resumo.liquido);
        const lucro = r2(resumo.lucro);
        res.json({
            data: linhas.map(linha),
            total: n(resumo.total),
            resumo: {
                bruto: r2(resumo.bruto), desconto: r2(resumo.desconto), liquido, custo: r2(resumo.custo), lucro,
                margem: liquido ? r2((lucro / liquido) * 100) : null, frete: r2(resumo.frete), quantidade: Number(n(resumo.quantidade).toFixed(4)),
                devolvido: r2(resumo.devolvido), devolvido_quantidade: Number(n(resumo.devolvido_quantidade).toFixed(4)),
                comissoes: r2(resumo.comissoes), frete_mktp: r2(resumo.frete_mktp), outros_mktp: r2(resumo.outros_mktp),
                marketplace: r2(resumo.marketplace), resultado_mktp: r2(resumo.resultado_mktp),
                margem_mktp: liquido ? r2((n(resumo.resultado_mktp) / liquido) * 100) : null,
            },
            visao, data_inicial: ctx.ini, data_final: ctx.fim, escopo: ctx.escopo, escopos_permitidos: ctx.permitidos,
            sem_departamento: ctx.sem_departamento, permissoes: { periodo: ctx.perm.periodo },
            limitado: q.limit === '-1' && n(resumo.total) > LIMITE_EXPORTACAO,
        });
    } catch (erro) {
        console.error('Erro em lucratividade_vendas:', erro);
        res.status(500).json({ message: 'Erro ao montar a lucratividade de pedidos.' });
    }
};

module.exports.opcoes = async function (req, res) {
    try {
        const ctx = await contexto(req);
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        let vendedores;
        if (ctx.escopo === 'todos') vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend ORDER BY NOME`);
        else if (ctx.escopo === 'departamento') {
            vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE DEPARTAMENTO_ID = :d ORDER BY NOME`, { d: ctx.departamento });
        } else vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE CODIGO = :u`, { u: ctx.usuario });
        const [marcas, grupos, canais] = await Promise.all([
            consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome FROM ${pub()}.cad_pmar WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`),
            consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${pub()}.cad_pgru WHERE TRIM(NOME) <> '' ORDER BY NOME`),
            // Marketplaces (intermediadores) dos pedidos de marketplace, para o filtro Canal
            consultar(`SELECT CONCAT('M', x.id) AS codigo, IFNULL(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), NULLIF(TRIM(f.RAZAO_SOCIAL), '')), 'Marketplace sem intermediador') AS nome
                  FROM (SELECT DISTINCT IFNULL(NULLIF(o.MARKETPLACE_INTERMEDIADOR_ID, 0), 0) AS id FROM ${pri()}.cad_orca o WHERE o.MARKETPLACE = 'S') x
                  LEFT JOIN ${pub()}.cad_forn f ON f.CODIGO = x.id ORDER BY nome`).catch(() => []),
        ]);
        res.json({ vendedores, marcas, grupos, canais, escopo: ctx.escopo, escopos_permitidos: ctx.permitidos, permissoes: { periodo: ctx.perm.periodo } });
    } catch (erro) {
        console.error('Erro em lucratividade_vendas/opcoes:', erro);
        res.status(500).json({ message: 'Erro ao carregar os filtros da lucratividade de pedidos.' });
    }
};

/**
 * GET /lucratividade_vendas/nota/:codigo: prévia da nota (painel lateral da tela). Mesmas permissões, escopo de
 * vendedor e filiais da listagem (fora deles, ou fora do período permitido sem 394.05, responde 404) e os mesmos
 * números: a linha da visão "notas" e as linhas da visão "itens" da nota, pela mesma base(), com o período fixado no
 * dia da nota (as devoluções contam na data delas, como na listagem). Pedido de marketplace: resumo das fontes e dos
 * totais do demonstrativo do pedido (o demonstrativo completo, na tela, segue exigindo 696.01).
 */
const PERMISSAO_DEMONSTRATIVO = '696.01';
const limpo = (t) => String(t ?? '').replace(/\0/g, '').trim();

module.exports.nota = async function (req, res) {
    try {
        const codigo = n(req.params.codigo);
        const naoEncontrada = () => res.status(404).json({ message: 'Nota não encontrada na lucratividade de pedidos (ou fora do que você pode consultar).' });
        if (codigo <= 0) return naoEncontrada();
        const ctx = await contexto(req);
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);

        const [cab] = await consultar(`
            SELECT nf.CODIGO AS codigo, nf.NUMERO_NF AS numero_nf, TRIM(nf.SERIE) AS serie, DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') AS data,
                   nf.FILIAL AS filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.NOME_REDUZ)) AS empresa,
                   nf.TRANSACAO AS transacao, TRIM(t.NOME) AS transacao_nome, ${EH_DEVOLUCAO} AS devolucao,
                   nf.CODIGO_CLI_FOR AS cliente_id, ${NOME_CLIENTE} AS cliente, TRIM(c.NOME) AS cliente_razao,
                   CONCAT_WS(' - ', NULLIF(TRIM(c.CIDADE), ''), NULLIF(TRIM(c.ESTADO), '')) AS cliente_cidade,
                   IF(nf.PEDIDO > 0, nf.PEDIDO, NULL) AS pedido, IF(${EH_MARKETPLACE}, 1, 0) AS eh_marketplace,
                   IF(${EH_MARKETPLACE}, ${INTERMEDIADOR}, NULL) AS intermediador_id, ${CANAL_NOME} AS canal
              FROM ${pri()}.cad_nf nf
              JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL
              LEFT JOIN ${pri()}.empresas e ON e.FILIAL = nf.FILIAL
              LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
              LEFT JOIN ${pri()}.cad_orca o ON o.CODIGO = nf.PEDIDO AND nf.PEDIDO > 0
              LEFT JOIN ${pub()}.cad_forn fm ON fm.CODIGO = ${INTERMEDIADOR} AND ${EH_MARKETPLACE}
             WHERE nf.CODIGO = :codigo`, { codigo });
        if (!cab || !cab.data) return naoEncontrada();
        // Sem 394.05 a listagem fica no mês atual: a nota de fora dele também não abre
        if (!ctx.perm.periodo && (cab.data < ctx.ini || cab.data > ctx.fim)) return naoEncontrada();

        ctx.tabelasMktp = await comissaoMarketplace.tabelasExistentes();
        ctx.replacements.ini = cab.data;
        ctx.replacements.fim = cab.data;
        const de = base(ctx, { nota: codigo });
        const r = ctx.replacements;
        const [[soma], itens, vendedores] = await Promise.all([
            consultar(`SELECT x.*, ${MARGEM} AS margem, ${MARGEM_MKTP} AS margem_mktp FROM (SELECT ${VISOES.notas.campos} ${de} GROUP BY ${VISOES.notas.agrupar}) x`, r),
            consultar(`SELECT x.*, ${MARGEM} AS margem, ${MARGEM_MKTP} AS margem_mktp FROM (SELECT ${VISOES.itens.campos} ${de}) x ORDER BY x.item`, r),
            consultar(`SELECT DISTINCT vn.VENDEDOR AS codigo, ${NOME_VENDEDOR} AS nome FROM ${pri()}.vend_nf vn
                LEFT JOIN ${pub()}.cad_vend v ON v.CODIGO = vn.VENDEDOR WHERE vn.COD_NF = :codigo ORDER BY nome`, { codigo }),
        ]);
        // Nenhum item no escopo (vendedor, filial, transação sem "Gerar BI", nota cancelada): o usuário não vê a nota
        if (!soma) return naoEncontrada();

        const calculo = linha(soma);
        delete calculo.chave;
        const eh = n(cab.eh_marketplace) === 1;
        const saida = {
            nota: {
                codigo: n(cab.codigo), numero_nf: cab.numero_nf, serie: limpo(cab.serie), data: cab.data, filial: n(cab.filial), empresa: limpo(cab.empresa),
                transacao: n(cab.transacao), transacao_nome: limpo(cab.transacao_nome), devolucao: n(cab.devolucao),
                cliente_id: n(cab.cliente_id) || null, cliente: limpo(cab.cliente), cliente_razao: limpo(cab.cliente_razao), cliente_cidade: limpo(cab.cliente_cidade),
                vendedores: vendedores.map((v) => ({ codigo: n(v.codigo), nome: limpo(v.nome) })),
                pedido: cab.pedido ? n(cab.pedido) : null, eh_marketplace: eh ? 1 : 0, intermediador_id: n(cab.intermediador_id) || null, canal: limpo(cab.canal),
            },
            calculo,
            itens: itens.map(linha),
            marketplace: null,
        };

        if (eh && saida.nota.pedido && !saida.nota.devolucao) {
            const d = await comissaoMarketplace.demonstrativo(saida.nota.pedido).catch((erro) => {
                console.error('Erro no resumo da comissão marketplace (lucratividade/nota):', erro);
                return null;
            });
            const pode = ctx.perm.tudo || await helper.verificarPermissao(PERMISSAO_DEMONSTRATIVO, req.userId);
            if (d) {
                saida.marketplace = {
                    pedido: saida.nota.pedido, intermediador: d.pedido.intermediador || saida.nota.canal, pedido_externo: d.pedido.pedido_externo,
                    fontes: d.fontes, tem_dados: d.tem_dados, mensagem: d.mensagem,
                    // Totais do pedido inteiro; a nota leva a parte dela (líquido da nota ÷ produtos do pedido)
                    pedido_resumo: {
                        venda: d.resumo.venda, comissoes: d.resumo.comissoes, frete: d.resumo.frete, outros: d.resumo.outros,
                        custo: d.resumo.custo, resultado: d.resumo.resultado, margem: d.resumo.margem,
                    },
                    pode_demonstrativo: !!pode,
                };
            }
        }
        res.json(saida);
    } catch (erro) {
        console.error('Erro em lucratividade_vendas/nota:', erro);
        res.status(500).json({ message: 'Erro ao montar a prévia da nota.' });
    }
};

module.exports.contexto = contexto;

module.exports.interno = { VISOES, base, MARGEM, MARGEM_MKTP, linha };
