const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const { colunasValidas, colunasPadrao } = require('../../utils/colunas_grid');
const dev = require('./devolucoes_bi');
const cat = require('./vendas_custos_lucros_filtros');

/*
 * Vendas > Relatórios gerenciais > Vendas, custos e lucros (SAX Web): o relatório 321 "Vendas/Custos/Lucros - Produtos"
 * do desktop (VENDAS/RelVendaCustoLucroProd.pas), agrupado pelo que o usuário escolher.
 *
 *   GET /vendas_custos_lucros?data_inicial=&data_final=&tipo_data=saida|emissao&filial=&agrupar=&custo=medio|ultimo
 *       &transacoes=bi|todas&somar_frete=S|N&abc_base=liquido|lucro|quantidade&abc_a=80&abc_b=15&avancado=&colunas=
 *       &texto=&ordem=&direcao=&offset=&limit=&somente_total=1
 *   GET /vendas_custos_lucros/opcoes    agrupamentos e empresas liberadas
 *   GET /vendas_custos_lucros/filtros   catálogo do filtro avançado
 *
 * Itens de produto (mvto_produtos TIPO 'F', não cancelados) das notas não canceladas do período (data de saída/entrada,
 * como o desktop, ou de emissão). Transações: as de venda com "Gerar BI" mais as devoluções de venda (padrão, as mesmas
 * dos painéis de vendas) ou todas as de venda (TIPO 'V') mais as devoluções, como o desktop. Itens que não movimentam
 * estoque (ENT_SAI 'X', ex.: simples faturamento de entrega futura) entram: quem decide é a transação.
 * Devolução de venda (devolucoes_bi.js: transação D/E) na data dela, com quantidade, valores, custo e impostos negativos.
 *
 * Por linha: faturamento líquido = total do item − desconto (o frete só soma com somar_frete=S); custo = quantidade ×
 * custo médio (ou último custo) gravado no item; lucro = líquido − custo; % de lucro = lucro ÷ líquido; lucro esperado =
 * preço de tabela × quantidade − custo; "deixou de ganhar no desconto" = preço de tabela × quantidade − líquido. O
 * esperado e o que deixou de ganhar consideram só os itens com preço de tabela gravado (vazios se nenhum tiver).
 * Impostos do item (mvto_tributos) e comissão (comis_ger da nota para o vendedor da nota, em % da base, aplicada ao
 * líquido do item, como o desktop) só são somados quando alguma coluna escolhida usa. Os percentuais dos totais são
 * calculados sobre os totais (o desktop somava os percentuais das linhas).
 * Curva ABC sobre o faturamento, o lucro ou a quantidade: A até abc_a% do acumulado, B até abc_a+abc_b%, C o resto;
 * linhas zeradas ou negativas ficam sem classe.
 *
 * Permissão 321.01 (Aba Venda e Faturamento > Relatório Gerencial > 321). Só as empresas liberadas ao usuário.
 * O resultado agrupado fica 3 minutos em memória por usuário e filtros: busca, ordem e páginas não consultam de novo.
 */

const PERMISSAO = '321.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Relatório Gerencial &gt; 321 - Relatório de venda/custo/lucro - Produtos';
const LIMITE_EXPORTACAO = 50000;
const LIMITE_DIAS = 731;
const CACHE_MS = 3 * 60 * 1000;
const CACHE_MAX = 40;
const cache = new Map();

const P = () => bancoEmpresa.prefixo();
const pri = () => `${P()}_principal`;
const pub = () => `${P()}_publico`;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const r2 = (v) => (v === null || v === undefined ? null : Math.round(n(v) * 100) / 100);
const q4 = (v) => Number(n(v).toFixed(4));
const p2 = (x) => String(x).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(new Date(`${v}T12:00:00`));
const pct = (parte, total) => (n(total) !== 0 ? (n(parte) / n(total)) * 100 : null);
// Percentual sobre uma base que precisa ser positiva (ex.: % de lucro de uma linha só de devoluções fica vazio, não 100%)
const pctPositivo = (parte, total) => (n(total) > 0 ? (n(parte) / n(total)) * 100 : null);
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const S = (expr) => dev.assinado(expr);
const LIQUIDO_ITEM = '(mp.TOTAL - mp.VALOR_DESCONTO)';
const FRETE_ITEM = 'IF(mp.FRETE <> 0, mp.FRETE, IF(nf.TOTAL_PRODUTOS > 0, nf.VALOR_FRETE * mp.TOTAL / nf.TOTAL_PRODUTOS, 0))';

// Campos somados pela consulta (o restante é calculado a partir deles em calcular())
const SOMAS = ['quantidade', 'peso', 'bruto', 'desconto', 'preco_tabela', 'custo_tabela', 'liquido_tabela', 'custo', 'frete', 'outras_despesas', 'devolvido', 'lbv',
    'icms', 'icms_st', 'ipi', 'pis', 'cofins', 'fcp', 'fcp_st', 'comissao'];

/** Colunas escolhidas que pedem tributos e/ou comissão. */
function precisa(chaves) {
    const catalogo = cat.colunas();
    const lista = new Set();
    for (const c of chaves) String((catalogo[c] && catalogo[c].precisa) || '').split(',').filter(Boolean).forEach((x) => lista.add(x));
    return { tributos: lista.has('tributos'), comissao: lista.has('comissao') };
}

const negado = () => ({
    status: 403,
    corpo: { message: `Você não tem permissão para acessar o relatório de vendas, custos e lucros.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Acessar (${PERMISSAO})</small>` },
});

/** Permissão, período, empresas, opções e filtro avançado da requisição. */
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

    const catalogoColunas = cat.colunas();
    const colunas = q.colunas ? colunasValidas(catalogoColunas, q.colunas) : colunasPadrao(catalogoColunas);
    const abcA = Math.min(Math.max(n(q.abc_a) || 80, 1), 99);
    const abcB = Math.min(Math.max(n(q.abc_b) || 15, 0), 100 - abcA);

    return {
        ini, fim, filiais: lista,
        tipoData: q.tipo_data === 'emissao' ? 'emissao' : 'saida',
        colunaData: q.tipo_data === 'emissao' ? 'DATA_EMISSAO' : 'DATA_SAIDA_ENTRADA',
        agrupar: cat.AGRUPAMENTOS[q.agrupar] ? q.agrupar : 'produto',
        custo: q.custo === 'ultimo' ? 'ultimo' : 'medio',
        transacoes: q.transacoes === 'todas' ? 'todas' : 'bi',
        somarFrete: q.somar_frete === 'S',
        abc: { base: ['lucro', 'quantidade'].includes(q.abc_base) ? q.abc_base : 'liquido', a: abcA, b: abcB },
        avancado, colunas, precisa: precisa(colunas),
        usuario: n(req.userId),
    };
}

/** Transações do relatório. */
function condicaoTransacao(ctx) {
    if (ctx.transacoes === 'todas') return `((t.ENT_SAI = 'S' AND t.TIPO = 'V') OR ${dev.DEVOLUCAO()})`;
    return dev.TRANSACAO();
}

/** Junções da consulta: as do agrupamento (com as dependências) e a dos tributos, se precisar. */
function juncoes(ctx, chaves) {
    const usadas = [];
    const incluir = (k) => {
        const j = cat.JUNCOES[k];
        if (!j || usadas.includes(k)) return;
        if (j.depende) incluir(j.depende);
        usadas.push(k);
    };
    chaves.forEach(incluir);
    return usadas.map((k) => cat.JUNCOES[k].sql(ctx)).join('\n      ');
}

/** FROM/WHERE dos itens com os filtros (sem o GROUP BY). */
function base(ctx, chavesJuncoes = []) {
    const tributos = ctx.precisa.tributos
        ? `LEFT JOIN ${pri()}.mvto_tributos tt ON tt.CHAVE_MVTO = mp.CHAVE_MVTO AND tt.ITEM = mp.ITEM AND tt.PROD_SERV = 'P'`
        : '';
    const condFiliais = ctx.filiais === null ? '' : ` AND nf.FILIAL IN (${ctx.filiais.length ? ctx.filiais.join(',') : '-1'})`;
    return `
      FROM ${pri()}.cad_nf nf
      JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND ${condicaoTransacao(ctx)}
      JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND IFNULL(mp.CANCELADA, 'N') <> 'S'
      LEFT JOIN ${pub()}.cad_prod p ON p.CODIGO = mp.PRODUTO
      LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
      ${tributos}
      ${juncoes(ctx, chavesJuncoes)}
     WHERE nf.${ctx.colunaData} BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'${condFiliais}${ctx.avancado ? ` AND (${ctx.avancado.sql})` : ''}`;
}

/** Somas de cada linha agrupada. */
function camposSomas(ctx) {
    const custoUnit = ctx.custo === 'ultimo' ? 'mp.ULT_CUSTO' : 'mp.CUSTO_MEDIO';
    const bruto = ctx.somarFrete ? `(mp.TOTAL + ${FRETE_ITEM})` : 'mp.TOTAL';
    const partes = [
        `COUNT(DISTINCT ${dev.soVenda('nf.CODIGO')}) AS notas`,
        `COUNT(DISTINCT ${dev.soVenda('nf.CODIGO_CLI_FOR')}) AS clientes`,
        `SUM(${S('mp.QUANTIDADE')}) AS quantidade`,
        `SUM(${S('(mp.QUANTIDADE * IFNULL(p.PESO, 0))')}) AS peso`,
        `SUM(${S(bruto)}) AS bruto`,
        `SUM(${S('mp.VALOR_DESCONTO')}) AS desconto`,
        `SUM(${S('(mp.PRECO_TABELA * mp.QUANTIDADE)')}) AS preco_tabela`,
        // Esperado × obtido só com os itens que têm preço de tabela (sem ele, o "esperado" seria zero e distorceria a soma)
        `SUM(${S(`IF(mp.PRECO_TABELA > 0, mp.QUANTIDADE * ${custoUnit}, 0)`)}) AS custo_tabela`,
        `SUM(${S(`IF(mp.PRECO_TABELA > 0, ${LIQUIDO_ITEM}, 0)`)}) AS liquido_tabela`,
        `SUM(${S(`(mp.QUANTIDADE * ${custoUnit})`)}) AS custo`,
        `SUM(${S(FRETE_ITEM)}) AS frete`,
        `SUM(${S('IFNULL(mp.OUTRAS_DESP, 0)')}) AS outras_despesas`,
        `SUM(${dev.daDevolucao(LIQUIDO_ITEM)}) AS devolvido`,
        `SUM(${S(`(${LIQUIDO_ITEM} * IFNULL(mp.LBV, 0) / 100)`)}) AS lbv`,
    ];
    if (ctx.precisa.tributos) {
        const imposto = (coluna, nome) => `SUM(${S(`IFNULL(tt.${coluna}, 0)`)}) AS ${nome}`;
        partes.push(imposto('VALOR_ICMS', 'icms'), imposto('VALOR_SUBST', 'icms_st'), imposto('VALOR_IPI', 'ipi'), imposto('VALOR_PIS', 'pis'),
            imposto('VALOR_COFINS', 'cofins'), imposto('VALOR_FCP', 'fcp'), imposto('VALOR_FCPST', 'fcp_st'));
    }
    if (ctx.precisa.comissao) {
        // % de comissão da nota para o vendedor dela (comis_ger: comissão ÷ base), sobre o líquido do item, como o desktop
        const percentual = `IFNULL((SELECT SUM(cg.COMISSAO) / NULLIF(SUM(cg.BASE), 0) FROM ${pri()}.comis_ger cg WHERE cg.COD_NF = nf.CODIGO AND cg.VEND = nf.VEND1), 0)`;
        partes.push(`SUM(${S(`(${LIQUIDO_ITEM} * ${percentual})`)}) AS comissao`);
    }
    return partes.join(',\n        ');
}

/** SELECT agrupado da tela. */
function sqlAgrupado(ctx) {
    const a = cat.AGRUPAMENTOS[ctx.agrupar];
    const d = (expr) => String(expr).split('%DATA%').join(`nf.${ctx.colunaData}`);
    const unidade = (cat.colunas().unidade.so || []).includes(ctx.agrupar) && ctx.colunas.includes('unidade')
        ? ", MAX(IFNULL(NULLIF(TRIM(mp.UNIDADE), ''), '')) AS unidade" : '';
    return `SELECT ${d(a.chave)} AS chave, MAX(${d(a.codigo)}) AS codigo, MAX(${d(a.nome)}) AS nome,
        ${(a.sub || []).map((x, i) => `MAX(${d(x)}) AS sub${i}, `).join('')}'' AS sub${a.extra ? `, MAX(${a.extra}) AS registro` : ''}${unidade},
        ${camposSomas(ctx)}
      ${base(ctx, a.juncoes || [])}
     GROUP BY ${d(a.chave)}
     LIMIT ${LIMITE_EXPORTACAO + 1}`;
}

/** Notas, clientes e quantidade por unidade do período inteiro (sem o agrupamento). */
function sqlGeral(ctx) {
    return {
        geral: `SELECT COUNT(DISTINCT ${dev.soVenda('nf.CODIGO')}) AS notas, COUNT(DISTINCT ${dev.soVenda('nf.CODIGO_CLI_FOR')}) AS clientes,
            COUNT(DISTINCT IF(${dev.DEVOLUCAO()}, nf.CODIGO, NULL)) AS notas_devolucao ${base({ ...ctx, precisa: {} })}`,
        unidades: `SELECT IFNULL(NULLIF(TRIM(mp.UNIDADE), ''), '—') AS unidade, SUM(${S('mp.QUANTIDADE')}) AS quantidade
            ${base({ ...ctx, precisa: {} })} GROUP BY 1 ORDER BY 2 DESC LIMIT 20`,
    };
}

/** Indicadores calculados a partir das somas (linha ou total). */
function calcular(s, totalLiquido = null) {
    const o = { ...s };
    for (const k of SOMAS) o[k] = n(s[k]);
    o.liquido = o.bruto - o.desconto;
    o.lucro = o.liquido - o.custo;
    o.unitario = o.quantidade ? o.liquido / o.quantidade : null;
    o.preco_tabela_unit = o.quantidade ? o.preco_tabela / o.quantidade : null;
    o.custo_unit = o.quantidade ? o.custo / o.quantidade : null;
    o.margem = pctPositivo(o.lucro, o.liquido);
    o.markup = pctPositivo(o.lucro, o.custo);
    // Esperado pelo preço de tabela, comparado com o obtido nos mesmos itens (os que têm preço de tabela)
    const comTabela = o.preco_tabela !== 0;
    o.lucro_esperado = comTabela ? o.preco_tabela - o.custo_tabela : null;
    o.margem_esperada = comTabela ? pctPositivo(o.lucro_esperado, o.preco_tabela) : null;
    o.perda_desconto = comTabela ? o.preco_tabela - o.liquido_tabela : null;
    const margemNaTabela = pctPositivo(o.liquido_tabela - o.custo_tabela, o.liquido_tabela);
    o.dif_margem = margemNaTabela !== null && o.margem_esperada !== null ? margemNaTabela - o.margem_esperada : null;
    o.impostos_venda = o.icms + o.pis + o.cofins + o.fcp;
    o.pct_comissao = pctPositivo(o.comissao, o.liquido);
    o.contribuicao = o.lucro - o.impostos_venda - o.comissao;
    o.pct_contribuicao = pctPositivo(o.contribuicao, o.liquido);
    o.pct_lbv = pctPositivo(o.lbv, o.liquido);
    if (totalLiquido !== null) o.participacao = pct(o.liquido, totalLiquido);
    return o;
}

/** Classe ABC e % acumulado de cada linha (no lugar), pelo campo base. */
function aplicarAbc(linhas, { base: campo, a, b }) {
    const positivas = linhas.filter((l) => n(l[campo]) > 0).sort((x, y) => n(y[campo]) - n(x[campo]));
    const total = positivas.reduce((t, l) => t + n(l[campo]), 0);
    let acumulado = 0;
    for (const l of positivas) {
        const antes = total ? (acumulado / total) * 100 : 0;
        acumulado += n(l[campo]);
        l.pct_abc = total ? (acumulado / total) * 100 : null;
        l.abc = antes < a ? 'A' : antes < a + b ? 'B' : 'C';
    }
    for (const l of linhas) if (l.abc === undefined) { l.abc = null; l.pct_abc = null; }
    return linhas;
}

/** Soma das linhas (para o rodapé e os quadros) com os percentuais calculados sobre os totais. */
function totalizar(linhas) {
    const soma = {};
    for (const k of SOMAS) soma[k] = linhas.reduce((t, l) => t + n(l[k]), 0);
    return calcular(soma);
}

const ARREDONDAR_4 = new Set(['quantidade', 'peso', 'unitario', 'preco_tabela_unit', 'custo_unit']);
const SEM_ARREDONDAR = new Set(['chave', 'codigo', 'nome', 'sub', 'registro', 'unidade', 'abc']);

function saida(l) {
    const o = {};
    for (const [k, v] of Object.entries(l)) {
        if (SEM_ARREDONDAR.has(k)) o[k] = v === null || v === undefined ? '' : String(v);
        else if (['notas', 'clientes'].includes(k)) o[k] = n(v);
        else if (v === null || v === undefined) o[k] = null;
        else o[k] = ARREDONDAR_4.has(k) ? q4(v) : r2(v);
    }
    if (l.abc === null) o.abc = '';
    return o;
}

/** Ordena as linhas pelo campo pedido (nulos por último), com desempate pelo nome. */
function ordenar(linhas, campo, direcao) {
    const fator = direcao === 'asc' ? 1 : -1;
    const texto = ['nome', 'codigo', 'abc', 'unidade'].includes(campo);
    return linhas.sort((x, y) => {
        const a = x[campo];
        const b = y[campo];
        const vazioA = a === null || a === undefined || a === '';
        const vazioB = b === null || b === undefined || b === '';
        if (vazioA !== vazioB) return vazioA ? 1 : -1;
        let r = 0;
        if (!vazioA) r = texto ? String(a).localeCompare(String(b), 'pt-BR', { numeric: true }) * fator : (n(a) - n(b)) * fator;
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

/** Resultado agrupado (com cache de 3 minutos por usuário e filtros). */
async function resultado(ctx, req) {
    const chave = JSON.stringify([P(), ctx.usuario, ctx.ini, ctx.fim, ctx.tipoData, ctx.filiais, ctx.agrupar, ctx.custo, ctx.transacoes,
        ctx.somarFrete, ctx.precisa, ctx.colunas.includes('unidade'), req.query.avancado || '']);
    const guardado = cache.get(chave);
    if (guardado && Date.now() - guardado.em < CACHE_MS) return guardado;

    const repl = { ini: ctx.ini, fim: ctx.fim, ...(ctx.avancado ? ctx.avancado.repl : {}) };
    const g = sqlGeral(ctx);
    const [linhas, [geral], unidades] = await Promise.all([consultar(sqlAgrupado(ctx), repl), consultar(g.geral, repl), consultar(g.unidades, repl)]);
    const novo = { em: Date.now(), linhas, geral: geral || {}, unidades, limitado: linhas.length > LIMITE_EXPORTACAO };
    if (novo.limitado) linhas.length = LIMITE_EXPORTACAO;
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

        // Busca nas linhas do agrupamento (nome, código e linha secundária)
        const texto = semAcento(String(q.texto || '').trim());
        let linhas = r.linhas.map(juntarSub);
        if (texto) linhas = linhas.filter((l) => semAcento(`${l.nome} ${l.codigo} ${l.sub}`).includes(texto));
        if (q.somente_total === '1') return res.json({ total: linhas.length });

        const total = totalizar(linhas);
        linhas = aplicarAbc(linhas.map((l) => calcular(l, total.liquido)), ctx.abc);

        const a = cat.AGRUPAMENTOS[ctx.agrupar];
        const ordens = new Set(['nome', 'codigo', 'chave', ...Object.values(cat.colunas()).map((c) => c.ordem).filter(Boolean)]);
        let campo = ordens.has(q.ordem) ? q.ordem : (a.ordemNatural ? 'chave' : 'liquido');
        if (a.ordemNatural && campo === 'nome') campo = 'chave';
        const direcao = q.direcao === 'asc' || q.direcao === 'desc' ? q.direcao : (campo === 'chave' || campo === 'nome' || campo === 'codigo' || campo === 'abc' ? 'asc' : 'desc');
        ordenar(linhas, campo, direcao);

        const offset = Math.max(0, n(q.offset));
        const limite = q.limit === '-1' ? LIMITE_EXPORTACAO : Math.min(n(q.limit) || 25, 500);
        const pagina = linhas.slice(offset, offset + limite).map(saida);

        res.json({
            data: pagina,
            total: linhas.length,
            resumo: {
                ...saida(total),
                notas: texto ? null : n(r.geral.notas),
                clientes: texto ? null : n(r.geral.clientes),
                notas_devolucao: texto ? null : n(r.geral.notas_devolucao),
                unidades: texto ? [] : r.unidades.map((u) => ({ unidade: u.unidade, quantidade: q4(u.quantidade) })),
                linhas_ganho: linhas.filter((l) => l.lucro > 0).length,
                linhas_prejuizo: linhas.filter((l) => l.lucro < 0).length,
            },
            agrupar: ctx.agrupar, agrupamento: a.rotulo, custo: ctx.custo, transacoes: ctx.transacoes, somar_frete: ctx.somarFrete ? 'S' : 'N',
            tipo_data: ctx.tipoData, data_inicial: ctx.ini, data_final: ctx.fim, abc: ctx.abc, colunas: ctx.colunas,
            ordem: campo, direcao, limitado: r.limitado,
        });
    } catch (erro) {
        console.error('Erro em vendas_custos_lucros:', erro);
        res.status(500).json({ message: 'Erro ao montar o relatório de vendas, custos e lucros.' });
    }
};

module.exports.opcoes = async function (req, res) {
    try {
        if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
            const e = negado();
            return res.status(e.status).json(e.corpo);
        }
        const permitidas = await filiais.permitidas(req);
        const empresas = await consultar(`SELECT FILIAL AS valor, CONCAT(FILIAL, ' - ', IFNULL(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL))) AS texto
            FROM ${pri()}.empresas${permitidas === null ? '' : ` WHERE FILIAL IN (${permitidas.length ? permitidas.join(',') : '-1'})`} ORDER BY FILIAL`);
        res.json({ agrupamentos: cat.agrupamentosPublicos(), empresas, abc: { a: 80, b: 15 }, limite_dias: LIMITE_DIAS });
    } catch (erro) {
        console.error('Erro em vendas_custos_lucros/opcoes:', erro);
        res.status(500).json({ message: 'Erro ao carregar as opções do relatório.' });
    }
};

module.exports.filtros = async function (req, res) {
    try {
        if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
            const e = negado();
            return res.status(e.status).json(e.corpo);
        }
        res.json(await cat.montarCatalogo(req, (sql) => consultar(sql)));
    } catch (erro) {
        console.error('Erro em vendas_custos_lucros/filtros:', erro);
        res.status(500).json({ message: 'Erro ao carregar o filtro avançado.' });
    }
};

// Para os testes
module.exports._interno = { contexto, sqlAgrupado, sqlGeral, calcular, aplicarAbc, totalizar, ordenar, precisa, cache };
