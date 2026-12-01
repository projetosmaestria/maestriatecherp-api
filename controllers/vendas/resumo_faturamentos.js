const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const { colunasValidas, colunasPadrao } = require('../../utils/colunas_grid');
const cat = require('./resumo_faturamentos_filtros');

/*
 * Vendas > Relatórios gerenciais > Resumo de faturamentos (SAX Web): o relatório 342 "Resumo de Faturamentos" do
 * desktop (VENDAS/RelResumoFatur.pas), agrupado pelo que o usuário escolher.
 *
 *   GET /resumo_faturamentos?data_inicial=&data_final=&agrupar=&filial=&tipo_transacao=&ent_sai=&transacoes=&series=
 *       &centros=&cliente=&fornecedor=&forma_pagamento=&vendedor=&pessoa=&situacao=normais|canceladas&nfe=A,N,D,R
 *       &produto=&grupo=&so_bi=S&com_sem_estoque=S&primeiros=&avancado=&colunas=&texto=&ordem=&direcao=&offset=&limit=
 *       &somente_total=1
 *   GET /resumo_faturamentos/opcoes    agrupamentos, empresas liberadas e listas da tela
 *   GET /resumo_faturamentos/filtros   catálogo do filtro avançado
 *
 * Notas (cad_nf sem erro de gravação) com a data de saída/entrada no período, das empresas liberadas ao usuário.
 * Nos agrupamentos da nota soma os totais gravados nela; nos de produto (produto, grupo, marca) soma os itens de
 * produto (mvto_produtos TIPO 'F'), com IPI e ICMS ST do item (mvto_tributos) e o frete rateado como no 321.
 *
 * Diferenças do desktop (decisões de 29/11/2026):
 *   - à vista / a prazo pelo vencimento da última parcela comparado com a data da nota (+ dias à vista da empresa), não
 *     com a data de hoje; nas entradas o vencimento vem do contas a pagar;
 *   - a pessoa (física/jurídica) da nota de fornecedor vem do cadastro do fornecedor (o desktop lia o de cliente);
 *   - situação "Normais" ou "Canceladas" (o "(Todas)" do desktop era igual a Normais);
 *   - IPI e ICMS ST também nas entradas e nos agrupamentos de produto;
 *   - quantidade na unidade base (o item já é gravado nela; o desktop dividia pelo fator) e, à parte, na unidade da nota;
 *   - o filtro de empresa filtra as notas; só as empresas liberadas ao usuário;
 *   - "primeiros N": o total geral continua sendo de tudo (o desktop somava só os N).
 * Sinal, como o desktop: saída soma e entrada subtrai; se no resultado só houver entradas, tudo fica positivo.
 *
 * Permissão 342.01 (Aba Venda e Faturamento > Relatório Gerencial > 342). O resultado agrupado fica 3 minutos em
 * memória por usuário e filtros: busca, ordem e páginas não consultam de novo.
 */

const PERMISSAO = '342.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Relatório Gerencial &gt; 342 - Relatório de resumo de faturamentos';
const LIMITE_EXPORTACAO = 50000;
const LIMITE_DIAS = 731;
const CACHE_MS = 3 * 60 * 1000;
const CACHE_MAX = 40;
const GRAFICO_MAX = 15;
const GRAFICO_PERIODO_MAX = 60;
const NFE_PADRAO = ['A', 'N', 'D', 'R'];
const cache = new Map();

const P = () => bancoEmpresa.prefixo();
const pri = () => `${P()}_principal`;
const pub = () => `${P()}_publico`;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const r2 = (v) => (v === null || v === undefined ? null : Math.round(n(v) * 100) / 100);
const q4 = (v) => (v === null || v === undefined ? null : Number(n(v).toFixed(4)));
const p2 = (x) => String(x).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(new Date(`${v}T12:00:00`));
const pct = (parte, total) => (n(total) !== 0 ? (n(parte) / n(total)) * 100 : null);
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const inteiros = (v) => [...new Set(String(v || '').split(',').map((x) => x.trim()).filter((x) => /^\d{1,9}$/.test(x)).map(Number))];

// Somas com sinal (as demais vêm daqui) e as sem sinal
const ASSINADAS = ['produtos', 'desc_prod', 'servicos', 'desc_serv', 'total', 'ipi', 'icms_st', 'frete', 'seguro', 'outras_despesas', 'total_nf', 'quantidade', 'quantidade_nota'];
const SEM_SINAL = ['saidas', 'entradas'];
const SOMAS = [...ASSINADAS, ...SEM_SINAL];

const negado = () => ({
    status: 403,
    corpo: { message: `Você não tem permissão para acessar o relatório de resumo de faturamentos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Acessar (${PERMISSAO})</small>` },
});

/** Permissão, período, empresas, filtros, filtro avançado e colunas da requisição. */
async function contexto(req) {
    if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return { erro: negado() };
    const q = req.query || {};

    const hoje = iso(new Date());
    let ini = String(q.data_inicial || '');
    let fim = String(q.data_final || '');
    if (!dataValida(ini) || !dataValida(fim)) { ini = `${hoje.slice(0, 8)}01`; fim = hoje; }
    if (fim < ini) return { erro: { status: 422, corpo: { message: 'A data final é anterior à inicial.' } } };
    if ((new Date(fim) - new Date(ini)) / 86400000 > LIMITE_DIAS) return { erro: { status: 422, corpo: { message: 'Escolha um período de até dois anos.' } } };

    let lista = await filiais.permitidas(req);
    const filial = n(q.filial);
    if (filial) {
        if (lista && !lista.includes(filial)) return { erro: { status: 403, corpo: { message: 'Esta empresa não está liberada para você.' } } };
        lista = [filial];
    }

    let avancado = null;
    if (q.avancado) {
        try {
            avancado = compilar(q.avancado, cat.campos(), { permitido: await cat.permitido(req) });
        } catch (e) {
            if (e instanceof ErroFiltro) return { erro: { status: 422, corpo: { message: e.message } } };
            throw e;
        }
    }

    const agrupar = cat.AGRUPAMENTOS[q.agrupar] ? q.agrupar : 'vendedor';
    const catalogoColunas = cat.colunas();
    const colunas = q.colunas ? colunasValidas(catalogoColunas, q.colunas) : colunasPadrao(catalogoColunas);
    const nfe = String(q.nfe === undefined ? NFE_PADRAO.join(',') : q.nfe).split(',').map((x) => x.trim().toUpperCase()).filter((x) => NFE_PADRAO.includes(x));

    return {
        ini, fim, filiais: lista, agrupar, item: !!cat.AGRUPAMENTOS[agrupar].item, avancado, colunas,
        filtros: {
            tipo_transacao: Object.keys(cat.TIPOS_TRANSACAO).includes(q.tipo_transacao) ? q.tipo_transacao : '',
            ent_sai: ['E', 'S'].includes(q.ent_sai) ? q.ent_sai : '',
            transacoes: [...new Set(String(q.transacoes || '').split(',').map((x) => x.trim()).filter((x) => /^\d{1,4}\/\d{1,6}$/.test(x)))],
            series: inteiros(q.series),
            centros: q.centros === undefined || q.centros === '' ? [] : inteiros(q.centros),
            cliente: n(q.cliente) > 0 ? n(q.cliente) : 0,
            fornecedor: n(q.fornecedor) > 0 ? n(q.fornecedor) : 0,
            forma_pagamento: n(q.forma_pagamento) > 0 ? n(q.forma_pagamento) : 0,
            vendedor: n(q.vendedor) > 0 ? n(q.vendedor) : 0,
            pessoa: ['F', 'J'].includes(q.pessoa) ? q.pessoa : '',
            situacao: q.situacao === 'canceladas' ? 'canceladas' : 'normais',
            nfe,
            produto: n(q.produto) > 0 ? n(q.produto) : 0,
            grupo: n(q.grupo) > 0 ? n(q.grupo) : 0,
            so_bi: q.so_bi === 'S',
            // "Desconsiderar a quantidade dos produtos que não movimentaram estoque" (marcado no desktop): com_sem_estoque=S desmarca
            com_sem_estoque: q.com_sem_estoque === 'S',
        },
        usuario: n(req.userId),
    };
}

/** Condições e parâmetros dos filtros da tela (sem o avançado). */
function condicoes(ctx) {
    const f = ctx.filtros;
    const cond = ["nf.ERRO_GRAV = 'N'", 'nf.DATA_SAIDA_ENTRADA BETWEEN :ini AND :fim_hora'];
    const repl = { ini: ctx.ini, fim_hora: `${ctx.fim} 23:59:59` };
    if (ctx.filiais !== null) cond.push(`nf.FILIAL IN (${ctx.filiais.length ? ctx.filiais.join(',') : '-1'})`);

    if (f.situacao === 'canceladas') {
        cond.push("nf.CANCELADA = 'S'");
    } else {
        cond.push("IFNULL(nf.CANCELADA, 'N') = 'N'");
        // Como o desktop: P e T (em transmissão) sempre entram; A, N, D e R conforme as marcadas
        const lista = ['P', 'T', ...f.nfe].map((s) => `'${s}'`).join(',');
        cond.push(`((IFNULL(nf.SITUACAO_NFE, 'N') IN (${lista}) AND IFNULL(nf.SITUACAO_NFSE, 'N') = 'N') OR (IFNULL(nf.SITUACAO_NFSE, 'N') IN (${lista}) AND IFNULL(nf.SITUACAO_NFE, 'N') = 'N'))`);
        if (ctx.item) cond.push("IFNULL(mp.CANCELADA, 'N') <> 'S'");
    }
    if (f.tipo_transacao) { cond.push('t.TIPO = :tipo_transacao'); repl.tipo_transacao = f.tipo_transacao; }
    if (f.ent_sai) { cond.push('t.ENT_SAI = :ent_sai'); repl.ent_sai = f.ent_sai; }
    if (f.so_bi) cond.push("IFNULL(t.GERAR_BI, 'N') = 'S'");
    if (f.transacoes.length) { cond.push("CONCAT(nf.FILIAL, '/', nf.TRANSACAO) IN (:transacoes)"); repl.transacoes = f.transacoes; }
    if (f.series.length) { cond.push('nf.SERIE IN (:series)'); repl.series = f.series; }
    if (f.centros.length) { cond.push('IFNULL(nf.DEPART, 0) IN (:centros)'); repl.centros = f.centros; }
    if (f.cliente) { cond.push("nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR = :cliente"); repl.cliente = f.cliente; }
    if (f.fornecedor) { cond.push("nf.CLI_FOR = 'F' AND nf.CODIGO_CLI_FOR = :fornecedor"); repl.fornecedor = f.fornecedor; }
    if (f.forma_pagamento) { cond.push('nf.FORMA_PAGAMENTO = :forma_pagamento'); repl.forma_pagamento = f.forma_pagamento; }
    if (f.vendedor) {
        // Em qualquer posição da nota, como o desktop (vend_nf), ou o vendedor principal
        cond.push(`(nf.VEND1 = :vendedor OR nf.CODIGO IN (SELECT vf.COD_NF FROM ${pri()}.vend_nf vf WHERE vf.VENDEDOR = :vendedor))`);
        repl.vendedor = f.vendedor;
    }
    if (f.pessoa) { cond.push("IF(nf.CLI_FOR = 'F', f.FIS_JUR, c.FIS_JUR) = :pessoa"); repl.pessoa = f.pessoa; }
    if (f.produto || f.grupo) {
        if (f.produto) repl.produto = f.produto;
        if (f.grupo) repl.grupo = f.grupo;
        if (ctx.item) {
            if (f.produto) cond.push('mp.PRODUTO = :produto');
            if (f.grupo) cond.push('p.GRUPO = :grupo');
        } else {
            // Nos agrupamentos da nota: as notas que têm o produto / um produto do grupo (com os totais da nota inteira)
            const sub = [f.produto ? 'mx.PRODUTO = :produto' : '', f.grupo ? 'px.GRUPO = :grupo' : ''].filter(Boolean).join(' AND ');
            cond.push(`EXISTS (SELECT 1 FROM ${pri()}.mvto_produtos mx LEFT JOIN ${pub()}.cad_prod px ON px.CODIGO = mx.PRODUTO
                WHERE mx.CHAVE_MVTO = nf.CODIGO AND mx.TIPO = 'F' AND ${sub})`);
        }
    }
    if (ctx.avancado) { cond.push(`(${ctx.avancado.sql})`); Object.assign(repl, ctx.avancado.repl); }
    return { cond, repl };
}

/** Junções da consulta: as do agrupamento (com as dependências). */
function juncoes(chaves) {
    const usadas = [];
    const incluir = (k) => {
        const j = cat.JUNCOES[k];
        if (!j || usadas.includes(k)) return;
        if (j.depende) incluir(j.depende);
        usadas.push(k);
    };
    chaves.forEach(incluir);
    return usadas.map((k) => cat.JUNCOES[k].sql()).join('\n      ');
}

/** FROM/WHERE (sem o GROUP BY). */
function base(ctx, chavesJuncoes = []) {
    const { cond, repl } = condicoes(ctx);
    const itens = ctx.item
        ? `JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F'
      LEFT JOIN ${pri()}.mvto_tributos tt ON tt.CHAVE_MVTO = mp.CHAVE_MVTO AND tt.ITEM = mp.ITEM AND tt.PROD_SERV = 'P'`
        : '';
    const chaves = ctx.item ? ['p', ...chavesJuncoes] : chavesJuncoes.filter((k) => !['p', 'g', 'm'].includes(k));
    return {
        sql: `
      FROM ${pri()}.cad_nf nf
      JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL
      LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
      LEFT JOIN ${pub()}.cad_forn f ON f.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'F'
      ${itens}
      ${juncoes(chaves)}
     WHERE ${cond.join('\n       AND ')}`,
        repl,
    };
}

/** Expressões dos valores: totais da nota ou dos itens de produto. */
function valores(ctx) {
    if (!ctx.item) {
        return {
            produtos: 'nf.TOTAL_PRODUTOS', desc_prod: 'nf.DESC_PROD', servicos: 'nf.TOTAL_SERVICOS', desc_serv: 'nf.DESC_SERV',
            ipi: 'nf.VALOR_IPI', icms_st: 'nf.VALOR_ICMS_SUB', frete: 'nf.VALOR_FRETE', seguro: 'nf.VALOR_SEGURO',
            outras_despesas: 'nf.VALOR_OUTRAS_DESPESAS', total_nf: 'nf.TOTAL_NF',
        };
    }
    const frete = 'IF(IFNULL(mp.FRETE, 0) <> 0, mp.FRETE, IF(nf.TOTAL_PRODUTOS > 0, IFNULL(nf.VALOR_FRETE, 0) * mp.TOTAL / nf.TOTAL_PRODUTOS, 0))';
    const v = {
        produtos: 'mp.TOTAL', desc_prod: 'mp.VALOR_DESCONTO', servicos: '0', desc_serv: '0',
        ipi: 'tt.VALOR_IPI', icms_st: 'tt.VALOR_SUBST', frete, seguro: 'mp.SEGURO', outras_despesas: 'mp.OUTRAS_DESP',
    };
    // No item não há "total da nota": produtos − desconto + IPI + ICMS ST + frete + seguro + outras despesas
    v.total_nf = `(IFNULL(mp.TOTAL, 0) - IFNULL(mp.VALOR_DESCONTO, 0) + IFNULL(tt.VALOR_IPI, 0) + IFNULL(tt.VALOR_SUBST, 0) + IFNULL(${frete}, 0) + IFNULL(mp.SEGURO, 0) + IFNULL(mp.OUTRAS_DESP, 0))`;
    return v;
}

const S = (expr) => `IF(t.ENT_SAI = 'E', -(${expr}), (${expr}))`;
const z = (expr) => `IFNULL(${expr}, 0)`;

/** Somas de cada linha agrupada (também usadas no total geral). */
function camposSomas(ctx) {
    const v = valores(ctx);
    const liquido = `(${z(v.produtos)} - ${z(v.desc_prod)} + ${z(v.servicos)} - ${z(v.desc_serv)})`;
    const partes = [
        'COUNT(DISTINCT nf.CODIGO) AS notas',
        ...['produtos', 'desc_prod', 'servicos', 'desc_serv', 'ipi', 'icms_st', 'frete', 'seguro', 'outras_despesas', 'total_nf'].map((k) => `SUM(${S(z(v[k]))}) AS ${k}`),
        `SUM(${S(liquido)}) AS total`,
        `SUM(IF(t.ENT_SAI = 'E', 0, ${liquido})) AS saidas`,
        `SUM(IF(t.ENT_SAI = 'E', ${liquido}, 0)) AS entradas`,
    ];
    if (ctx.item) {
        const qtd = (expr) => (ctx.filtros.com_sem_estoque ? expr : `IF(mp.ENT_SAI = 'X', 0, ${expr})`);
        partes.push(`SUM(${S(qtd(z('mp.QUANTIDADE')))}) AS quantidade`);
        partes.push(`SUM(${S(qtd(`${z('mp.QUANTIDADE')} / IF(IFNULL(mp.FATOR_QTDE, 0) > 0, mp.FATOR_QTDE, 1)`))}) AS quantidade_nota`);
    }
    return partes.join(',\n        ');
}

/** SELECT agrupado da tela. */
function sqlAgrupado(ctx) {
    const a = cat.AGRUPAMENTOS[ctx.agrupar];
    const b = base(ctx, a.juncoes || []);
    return {
        sql: `SELECT ${a.chave} AS chave, MAX(${a.codigo}) AS codigo, MAX(${a.nome}) AS nome,
        ${(a.sub || []).map((x, i) => `MAX(${x}) AS sub${i}, `).join('')}'' AS sub${a.extra ? `, MAX(${a.extra}) AS registro` : ''},
        ${camposSomas(ctx)}
      ${b.sql}
     GROUP BY ${a.chave}
     LIMIT ${LIMITE_EXPORTACAO + 1}`,
        repl: b.repl,
    };
}

/**
 * Unidade base dos produtos das linhas (só da página ou da exportação: calcular no agrupamento custava segundos).
 */
async function preencherUnidades(ctx, linhas) {
    // A unidade aparece na coluna própria e ao lado da quantidade
    if (ctx.agrupar !== 'produto' || !(ctx.colunas.includes('unidade') || ctx.colunas.includes('quantidade')) || !linhas.length) return linhas;
    const codigos = [...new Set(linhas.map((l) => n(l.chave)).filter(Boolean))];
    if (!codigos.length) return linhas;
    const siglas = await consultar(`SELECT mp.PRODUTO AS produto, ${cat.SIGLA_BASE()} AS unidade FROM (SELECT CODIGO AS PRODUTO FROM ${pub()}.cad_prod WHERE CODIGO IN (:codigos)) mp`, { codigos });
    const mapa = new Map(siglas.map((s) => [String(s.produto), s.unidade || '']));
    return linhas.map((l) => ({ ...l, unidade: mapa.get(String(l.chave)) || '' }));
}

/** Notas do período inteiro (sem o agrupamento): total, de saída e de entrada (decide o sinal). */
function sqlGeral(ctx) {
    const b = base(ctx);
    return {
        sql: `SELECT COUNT(DISTINCT nf.CODIGO) AS notas, COUNT(DISTINCT IF(t.ENT_SAI = 'E', NULL, nf.CODIGO)) AS notas_saida,
            COUNT(DISTINCT IF(t.ENT_SAI = 'E', nf.CODIGO, NULL)) AS notas_entrada ${b.sql}`,
        repl: b.repl,
    };
}

/** Só entradas no resultado: tudo positivo (como o desktop com só transações de entrada marcadas). */
function aplicarSinal(linhas, sinal) {
    if (sinal === 1) return linhas;
    return linhas.map((l) => {
        const o = { ...l };
        for (const k of ASSINADAS) if (o[k] !== undefined && o[k] !== null) o[k] = -n(o[k]);
        return o;
    });
}

/** Indicadores calculados a partir das somas (linha ou total). */
function calcular(s, totalGeral = null, item = false) {
    const o = { ...s };
    for (const k of SOMAS) o[k] = s[k] === undefined || s[k] === null ? (item || !['quantidade', 'quantidade_nota'].includes(k) ? 0 : null) : n(s[k]);
    if (!item) { o.quantidade = null; o.quantidade_nota = null; }
    o.notas = n(s.notas);
    o.ticket = o.notas ? o.total / o.notas : null;
    if (totalGeral !== null) o.participacao = pct(o.total, totalGeral);
    return o;
}

/** Soma das linhas (para o rodapé). */
function totalizar(linhas, item) {
    const soma = { notas: linhas.reduce((t, l) => t + n(l.notas), 0) };
    for (const k of SOMAS) soma[k] = linhas.reduce((t, l) => t + n(l[k]), 0);
    return calcular(soma, null, item);
}

const ARREDONDAR_4 = new Set(['quantidade', 'quantidade_nota']);
const TEXTOS = new Set(['chave', 'codigo', 'nome', 'sub', 'registro', 'unidade']);

function saida(l) {
    const o = {};
    for (const [k, v] of Object.entries(l)) {
        if (TEXTOS.has(k)) o[k] = v === null || v === undefined ? '' : String(v);
        else if (k === 'notas') o[k] = n(v);
        else if (v === null || v === undefined) o[k] = null;
        else o[k] = ARREDONDAR_4.has(k) ? q4(v) : r2(v);
    }
    return o;
}

const numerico = (v) => v !== null && v !== undefined && v !== '' && /^-?\d+(\.\d+)?$/.test(String(v));

/** Ordena as linhas pelo campo pedido (nulos por último), com desempate pelo nome. Chaves de período em ordem natural. */
function ordenar(linhas, campo, direcao) {
    const fator = direcao === 'asc' ? 1 : -1;
    const texto = ['nome', 'codigo', 'unidade', 'chave'].includes(campo);
    return linhas.sort((x, y) => {
        const a = x[campo];
        const b = y[campo];
        const vazioA = a === null || a === undefined || a === '';
        const vazioB = b === null || b === undefined || b === '';
        if (vazioA !== vazioB) return vazioA ? 1 : -1;
        let r = 0;
        if (!vazioA) {
            if (texto && !(numerico(a) && numerico(b))) r = String(a).localeCompare(String(b), 'pt-BR', { numeric: true }) * fator;
            else r = (n(a) - n(b)) * fator;
        }
        return r || String(x.nome).localeCompare(String(y.nome), 'pt-BR');
    });
}

/** Linha secundária: as partes sub0, sub1... preenchidas, juntas com " · ". */
function juntarSub(l) {
    const o = { ...l };
    const partes = [];
    for (let i = 0; `sub${i}` in o; i++) {
        const v = String(o[`sub${i}`] ?? '').trim();
        if (v && !partes.includes(v)) partes.push(v);
        delete o[`sub${i}`];
    }
    o.sub = partes.join(' · ');
    return o;
}

/** Barras do gráfico: os maiores totais (ou, nos períodos, a sequência do período). */
function grafico(linhas, natural) {
    const lista = natural
        ? ordenar([...linhas], 'chave', 'asc').slice(-GRAFICO_PERIODO_MAX)
        : [...linhas].sort((a, b) => Math.abs(n(b.total)) - Math.abs(n(a.total))).slice(0, GRAFICO_MAX);
    return lista.map((l) => ({ nome: l.nome || '(sem nome)', total: r2(l.total) }));
}

/** Resultado agrupado (com cache de 3 minutos por usuário e filtros). */
async function resultado(ctx, req) {
    const chave = JSON.stringify([P(), ctx.usuario, ctx.ini, ctx.fim, ctx.filiais, ctx.agrupar, ctx.filtros, ctx.colunas.includes('unidade'), req.query.avancado || '']);
    const guardado = cache.get(chave);
    if (guardado && Date.now() - guardado.em < CACHE_MS) return guardado;

    const ag = sqlAgrupado(ctx);
    const ge = sqlGeral(ctx);
    const [linhas, [geral]] = await Promise.all([consultar(ag.sql, ag.repl), consultar(ge.sql, ge.repl)]);
    const novo = { em: Date.now(), linhas, geral: geral || {}, limitado: linhas.length > LIMITE_EXPORTACAO };
    if (novo.limitado) linhas.length = LIMITE_EXPORTACAO;
    novo.sinal = n(novo.geral.notas_saida) === 0 && n(novo.geral.notas_entrada) > 0 ? -1 : 1;
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(chave, novo);
    return novo;
}

module.exports.listar = async function (req, res) {
    try {
        const ctx = await contexto(req);
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        const q = req.query;
        const r = await resultado(ctx, req);
        const a = cat.AGRUPAMENTOS[ctx.agrupar];

        // Busca nas linhas do agrupamento (nome, código e linha secundária)
        const texto = semAcento(String(q.texto || '').trim());
        let linhas = aplicarSinal(r.linhas, r.sinal).map(juntarSub);
        if (texto) linhas = linhas.filter((l) => semAcento(`${l.nome} ${l.codigo} ${l.sub}`).includes(texto));
        if (q.somente_total === '1') return res.json({ total: linhas.length });

        const total = totalizar(linhas, ctx.item);
        linhas = linhas.map((l) => calcular(l, total.total, ctx.item));

        const ordens = new Set(['nome', 'codigo', 'chave', ...Object.values(cat.colunas()).map((c) => c.ordem).filter(Boolean)]);
        let campo = ordens.has(q.ordem) ? q.ordem : (a.ordemNatural ? 'chave' : 'total');
        if (a.ordemNatural && campo === 'nome') campo = 'chave';
        const direcao = q.direcao === 'asc' || q.direcao === 'desc' ? q.direcao : (['chave', 'nome', 'codigo'].includes(campo) ? 'asc' : 'desc');
        ordenar(linhas, campo, direcao);
        const graficoLinhas = grafico(linhas, !!a.ordemNatural);

        // "Primeiros N" (o limite do desktop): a grid mostra só eles; o total geral continua sendo de todas as linhas
        const primeiros = Math.max(0, Math.min(n(q.primeiros), LIMITE_EXPORTACAO));
        const totalLinhas = linhas.length;
        if (primeiros && linhas.length > primeiros) linhas = linhas.slice(0, primeiros);

        const offset = Math.max(0, n(q.offset));
        const limite = q.limit === '-1' ? LIMITE_EXPORTACAO : Math.min(n(q.limit) || 25, 500);
        const pagina = (await preencherUnidades(ctx, linhas.slice(offset, offset + limite))).map(saida);

        res.json({
            data: pagina,
            total: linhas.length,
            total_linhas: totalLinhas,
            resumo: {
                ...saida(total),
                notas: texto ? total.notas : n(r.geral.notas),
                notas_saida: texto ? null : n(r.geral.notas_saida),
                notas_entrada: texto ? null : n(r.geral.notas_entrada),
                ticket: (texto ? total.notas : n(r.geral.notas)) ? r2(total.total / (texto ? total.notas : n(r.geral.notas))) : null,
                participacao: 100,
            },
            mostrados: primeiros && totalLinhas > primeiros ? { ...saida(totalizar(linhas, ctx.item)), participacao: pct(totalizar(linhas, ctx.item).total, total.total) } : null,
            grafico: graficoLinhas,
            sinal: r.sinal === -1 ? 'so_entradas' : 'assinado',
            agrupar: ctx.agrupar, agrupamento: a.rotulo, item: ctx.item, data_inicial: ctx.ini, data_final: ctx.fim, colunas: ctx.colunas,
            situacao: ctx.filtros.situacao, ordem: campo, direcao, primeiros: primeiros || null, limitado: r.limitado,
        });
    } catch (erro) {
        console.error('Erro em resumo_faturamentos:', erro);
        res.status(500).json({ message: 'Erro ao montar o resumo de faturamentos.' });
    }
};

module.exports.opcoes = async function (req, res) {
    try {
        if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
            const e = negado();
            return res.status(e.status).json(e.corpo);
        }
        const permitidas = await filiais.permitidas(req);
        const [empresas, listas] = await Promise.all([
            consultar(`SELECT FILIAL AS valor, CONCAT(FILIAL, ' - ', IFNULL(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL))) AS texto
                FROM ${pri()}.empresas${permitidas === null ? '' : ` WHERE FILIAL IN (${permitidas.length ? permitidas.join(',') : '-1'})`} ORDER BY FILIAL`),
            cat.listas((sql) => consultar(sql), permitidas),
        ]);
        res.json({
            agrupamentos: cat.agrupamentosPublicos(),
            empresas,
            ...listas,
            tipos_transacao: Object.entries(cat.TIPOS_TRANSACAO).map(([valor, texto]) => ({ valor, texto })),
            situacoes_nfe: NFE_PADRAO.map((valor) => ({ valor, texto: cat.NOMES_SITUACAO_NFE[valor] })),
            limite_dias: LIMITE_DIAS,
        });
    } catch (erro) {
        console.error('Erro em resumo_faturamentos/opcoes:', erro);
        res.status(500).json({ message: 'Erro ao carregar as opções do relatório.' });
    }
};

module.exports.filtros = async function (req, res) {
    try {
        if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
            const e = negado();
            return res.status(e.status).json(e.corpo);
        }
        res.json(await cat.montarCatalogo(req, (sql) => consultar(sql), await filiais.permitidas(req)));
    } catch (erro) {
        console.error('Erro em resumo_faturamentos/filtros:', erro);
        res.status(500).json({ message: 'Erro ao carregar o filtro avançado.' });
    }
};

// Para os testes
module.exports._interno = { preencherUnidades, contexto, condicoes, sqlAgrupado, sqlGeral, calcular, totalizar, ordenar, aplicarSinal, grafico, juntarSub, cache };
