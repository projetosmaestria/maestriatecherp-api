const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Tela inicial do módulo Vendas (SAX Web) — painel "Visão comercial".
 *
 *   GET /painel_vendas?data_inicial=&data_final=&filial=&escopo=minhas|departamento|todos
 *
 * Faturado = notas fiscais (cad_nf) não canceladas de transações com "Gerar BI" (transacoes.GERAR_BI = 'S').
 * Lucro = receita líquida das notas (produtos e serviços menos descontos) menos o custo médio dos itens
 * (mvto_produtos TIPO 'F': QUANTIDADE × CUSTO_MEDIO, como o CMV do DRE). Vendedor da nota: vend_nf.
 *
 * Permissões (Aba Venda e Faturamento > Faturamento > Comissões > 394 - Dashboard de Vendas):
 *   .01 Acessar · .02 ver vendas de outros vendedores do departamento · .03 de outros departamentos (todos)
 *   .04 valores financeiros (lucro e margem) · .05 filtrar o período (sem ela, o mês atual)
 * Supervisor e acesso restrito: tudo. Quem não é supervisor vê só as filiais liberadas para ele.
 */

const PERMISSAO = { acessar: '394.01', vendedores: '394.02', departamentos: '394.03', financeiro: '394.04', periodo: '394.05' };
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; Comissões &gt; 394 - Dashboard de Vendas';
const CACHE_MS = 3 * 60 * 1000;
const cache = new Map();

const P = () => bancoEmpresa.prefixo();
const pri = () => `${P()}_principal`;
const pub = () => `${P()}_publico`;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const p2 = (x) => String(x).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(new Date(`${v}T12:00:00`));
const somaDias = (dataIso, dias) => { const d = new Date(`${dataIso}T12:00:00`); d.setDate(d.getDate() + dias); return iso(d); };

/** Mesmo período um mês antes (o dia 31 vira o último dia do mês anterior). */
function mesAnterior(dataIso) {
    const [a, m, d] = dataIso.split('-').map(Number);
    const ultimo = new Date(a, m - 1, 0).getDate();
    return iso(new Date(a, m - 2, Math.min(d, ultimo)));
}

async function permissoes(req) {
    const tudo = helper.ehSupervisor(req.supervisor) || req.restrito;
    const tem = async (codigo) => tudo || helper.verificarPermissao(codigo, req.userId);
    return {
        tudo,
        acessar: await tem(PERMISSAO.acessar),
        vendedores: await tem(PERMISSAO.vendedores),
        departamentos: await tem(PERMISSAO.departamentos),
        financeiro: await tem(PERMISSAO.financeiro),
        periodo: await tem(PERMISSAO.periodo),
    };
}

/** Filiais que o usuário vê (null = todas). */
async function filiaisDoUsuario(req, tudo) {
    if (tudo) return null;
    const linhas = await consultar(`SELECT LIG_ID_FILIAL AS f FROM ${pri()}.usuario_filial WHERE LIG_ID_USUARIO = :u`, { u: n(req.userId) });
    return linhas.map((l) => n(l.f)).filter(Boolean);
}

/**
 * Condições de escopo para uma coluna de vendedor (ex.: 'vn.VENDEDOR') e de filial. Sem vendedor ligado à nota,
 * ela só entra em "todos".
 */
function condicoes(ctx, colVendedor, colFilial) {
    const partes = [];
    if (ctx.filiais) partes.push(`${colFilial} IN (:filiais)`);
    if (ctx.escopo === 'minhas') partes.push(`${colVendedor} = :usuario`);
    if (ctx.escopo === 'departamento') partes.push(`${colVendedor} IN (SELECT CODIGO FROM ${pub()}.cad_vend WHERE DEPARTAMENTO_ID = :departamento)`);
    return partes.length ? ` AND ${partes.join(' AND ')}` : '';
}

const NOTAS = (ctx) => `
      FROM ${pri()}.cad_nf nf
      JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.GERAR_BI = 'S'
      LEFT JOIN ${pri()}.vend_nf vn ON vn.COD_NF = nf.CODIGO
     WHERE nf.DATA_EMISSAO BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'${condicoes(ctx, 'vn.VENDEDOR', 'nf.FILIAL')}`;

/** Indicadores das notas de um período. */
async function indicadores(ctx, ini, fim) {
    const r = { ...ctx.replacements, ini, fim };
    const [a] = await consultar(`
        SELECT COUNT(*) AS notas, IFNULL(SUM(nf.TOTAL_NF), 0) AS faturado,
               IFNULL(SUM(nf.TOTAL_PRODUTOS - nf.DESC_PROD + nf.TOTAL_SERVICOS - nf.DESC_SERV), 0) AS receita,
               COUNT(DISTINCT nf.CODIGO_CLI_FOR) AS clientes,
               COUNT(DISTINCT IF(NOT EXISTS (
                   SELECT 1 FROM ${pri()}.cad_nf ant
                     JOIN ${pri()}.transacoes ta ON ta.CODIGO = ant.TRANSACAO AND ta.FILIAL = ant.FILIAL AND ta.GERAR_BI = 'S'
                    WHERE ant.CODIGO_CLI_FOR = nf.CODIGO_CLI_FOR AND ant.DATA_EMISSAO < :ini AND IFNULL(ant.CANCELADA, 'N') <> 'S'
               ), nf.CODIGO_CLI_FOR, NULL)) AS novos
        ${NOTAS(ctx)}`, r);
    const resultado = { notas: n(a.notas), faturado: r2(a.faturado), clientes: n(a.clientes), novos: n(a.novos) };
    resultado.recorrentes = resultado.clientes - resultado.novos;
    resultado.ticket = resultado.notas ? r2(resultado.faturado / resultado.notas) : 0;
    resultado.recompra = resultado.clientes ? r2((resultado.recorrentes / resultado.clientes) * 100) : 0;
    if (ctx.financeiro) {
        const [c] = await consultar(`
            SELECT IFNULL(SUM(mp.QUANTIDADE * mp.CUSTO_MEDIO), 0) AS custo
              FROM (SELECT nf.CODIGO ${NOTAS(ctx)}) x
              JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = x.CODIGO AND mp.TIPO = 'F'`, r);
        resultado.lucro = r2(n(a.receita) - n(c.custo));
        resultado.margem = n(a.receita) ? r2((resultado.lucro / n(a.receita)) * 100) : 0;
    }
    // Conversão: orçamentos cadastrados no período que já foram aprovados
    const [o] = await consultar(`
        SELECT COUNT(*) AS criados, SUM(c.DATA_APROV > '1900-01-01') AS aprovados
          FROM ${pri()}.cad_orca c
         WHERE c.TIPO = '1' AND c.DATA_CADASTRO BETWEEN :ini AND :fim${condicoes(ctx, 'c.VENDEDOR', 'c.FILIAL')}`, r);
    resultado.orcamentos = n(o.criados);
    resultado.conversao = n(o.criados) ? r2((n(o.aprovados) / n(o.criados)) * 100) : 0;
    return resultado;
}

const variacao = (atual, anterior) => (anterior ? r2(((atual - anterior) / Math.abs(anterior)) * 100) : null);

async function montar(ctx) {
    const { ini, fim } = ctx;
    const iniAnt = mesAnterior(ini);
    const fimAnt = mesAnterior(fim);
    const [atual, anterior] = await Promise.all([indicadores(ctx, ini, fim), indicadores(ctx, iniAnt, fimAnt)]);
    const indicadoresSaida = {};
    for (const k of ['faturado', 'notas', 'ticket', 'clientes', 'novos', 'recorrentes', 'lucro', 'orcamentos']) {
        if (atual[k] === undefined) continue;
        indicadoresSaida[k] = { valor: atual[k], anterior: anterior[k], variacao: variacao(atual[k], anterior[k]) };
    }
    // Percentuais: diferença em pontos percentuais
    for (const k of ['margem', 'recompra', 'conversao']) {
        if (atual[k] === undefined) continue;
        indicadoresSaida[k] = { valor: atual[k], anterior: anterior[k], pontos: r2(atual[k] - anterior[k]) };
    }

    const r = ctx.replacements;
    const hoje = iso(new Date());
    const [abertos] = await consultar(`
        SELECT COUNT(*) AS qtd, IFNULL(SUM(c.TOTAL_GERAL), 0) AS valor FROM ${pri()}.cad_orca c
         WHERE c.TIPO = '1' AND c.SITUACAO = 'EA'${condicoes(ctx, 'c.VENDEDOR', 'c.FILIAL')}`, r);
    indicadoresSaida.orcamentos_abertos = { quantidade: n(abertos.qtd), valor: r2(abertos.valor) };

    // Evolução: 12 meses até o mês do fim do período, e os dias do período
    const fimMes = new Date(`${fim}T12:00:00`);
    const ini12 = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - 11, 1));
    const mensal = await consultar(`
        SELECT DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m') AS mes, COUNT(*) AS notas, IFNULL(SUM(nf.TOTAL_NF), 0) AS faturado
        ${NOTAS(ctx)} GROUP BY mes ORDER BY mes`, { ...r, ini: ini12, fim });
    const meses = [];
    for (let i = 0; i < 12; i++) {
        const d = new Date(fimMes.getFullYear(), fimMes.getMonth() - 11 + i, 1);
        const chave = `${d.getFullYear()}-${p2(d.getMonth() + 1)}`;
        const l = mensal.find((x) => x.mes === chave) || {};
        meses.push({ periodo: chave, notas: n(l.notas), faturado: r2(l.faturado) });
    }
    const diario = await consultar(`
        SELECT DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') AS dia, COUNT(*) AS notas, IFNULL(SUM(nf.TOTAL_NF), 0) AS faturado
        ${NOTAS(ctx)} GROUP BY dia ORDER BY dia`, { ...r, ini, fim });
    const ini7 = somaDias(hoje, -6);
    const sete = await consultar(`
        SELECT DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') AS dia, COUNT(*) AS notas, IFNULL(SUM(nf.TOTAL_NF), 0) AS faturado
        ${NOTAS(ctx)} GROUP BY dia ORDER BY dia`, { ...r, ini: ini7, fim: hoje });
    const ultimos7 = Array.from({ length: 7 }, (_, i) => {
        const dia = somaDias(ini7, i);
        const l = sete.find((x) => x.dia === dia) || {};
        return { dia, notas: n(l.notas), faturado: r2(l.faturado) };
    });

    // Por marca e por grupo/subgrupo (itens de produto das notas)
    const ranking = async (nome, juncao) => {
        const linhas = await consultar(`
            SELECT ${nome} AS nome, IFNULL(SUM(mp.TOTAL), 0) AS faturado, COUNT(DISTINCT x.CODIGO) AS notas, COUNT(DISTINCT x.CLIENTE) AS positivacao
              FROM (SELECT nf.CODIGO, nf.CODIGO_CLI_FOR AS CLIENTE ${NOTAS(ctx)}) x
              JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = x.CODIGO AND mp.TIPO = 'F'
              LEFT JOIN ${pub()}.cad_prod p ON p.CODIGO = mp.PRODUTO
              ${juncao}
             GROUP BY nome ORDER BY faturado DESC`, { ...r, ini, fim });
        const top = linhas.slice(0, 8).map((l) => ({ nome: String(l.nome || '').trim() || 'Sem cadastro', faturado: r2(l.faturado), notas: n(l.notas), ticket: n(l.notas) ? r2(n(l.faturado) / n(l.notas)) : 0, positivacao: n(l.positivacao) }));
        const resto = linhas.slice(8);
        if (resto.length) {
            top.push({ nome: `Outros (${resto.length})`, faturado: r2(resto.reduce((t, l) => t + n(l.faturado), 0)), notas: null, ticket: null, positivacao: null });
        }
        const [total] = await consultar(`
            SELECT IFNULL(SUM(mp.TOTAL), 0) AS faturado, COUNT(DISTINCT x.CODIGO) AS notas, COUNT(DISTINCT x.CLIENTE) AS positivacao
              FROM (SELECT nf.CODIGO, nf.CODIGO_CLI_FOR AS CLIENTE ${NOTAS(ctx)}) x
              JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = x.CODIGO AND mp.TIPO = 'F'`, { ...r, ini, fim });
        for (const l of top) l.ticket = l.notas ? r2(l.faturado / l.notas) : null;
        return { linhas: top, total: { faturado: r2(total.faturado), notas: n(total.notas), positivacao: n(total.positivacao), ticket: n(total.notas) ? r2(n(total.faturado) / n(total.notas)) : 0 } };
    };
    const [marcas, grupos] = await Promise.all([
        ranking('m.DESCRICAO', `LEFT JOIN ${pub()}.cad_pmar m ON m.CODIGO = p.MARCA`),
        ranking(`CONCAT(IFNULL(TRIM(g.NOME), 'Sem grupo'), IF(s.DESCRICAO IS NULL OR TRIM(s.DESCRICAO) = '', '', CONCAT(' / ', TRIM(s.DESCRICAO))))`,
            `LEFT JOIN ${pub()}.cad_pgru g ON g.CODIGO = p.GRUPO LEFT JOIN ${pub()}.subgrupos s ON s.CODIGO = p.SUBGRUPO AND s.COD_GRUPO = p.GRUPO`),
    ]);

    // Para hoje (registros de venda do escopo)
    const esc = condicoes(ctx, 'c.VENDEDOR', 'c.FILIAL');
    const [hojeQ] = await consultar(`
        SELECT
          SUM(c.TIPO = '1' AND c.SITUACAO = 'EA' AND c.DATA_VALIDADE BETWEEN :hoje AND :hoje3) AS vencendo,
          SUM(c.SITUACAO IN ('AI', 'AP') AND IFNULL(c.SIT_SEPAR, 'N') <> 'I') AS separar,
          SUM(c.TIPO = '3' AND c.SITUACAO = 'EA' AND c.DATA_INICIO > '1900-01-01' AND c.DATA_INICIO <= :hoje
              AND (c.DATA_TERMINO IS NULL OR c.DATA_TERMINO <= '1900-01-01')) AS os_execucao,
          SUM(c.SITUACAO IN ('AI', 'AP') AND c.DATA_APROV > '1900-01-01' AND c.DATA_APROV <= :hoje7) AS sem_faturar
          FROM ${pri()}.cad_orca c
         WHERE c.SITUACAO IN ('EA', 'AI', 'AP')${esc}`, { ...r, hoje, hoje3: somaDias(hoje, 3), hoje7: somaDias(hoje, -7) });

    return {
        data_inicial: ini, data_final: fim, comparado_com: { data_inicial: iniAnt, data_final: fimAnt },
        escopo: ctx.escopo, financeiro: ctx.financeiro, gerado_em: new Date().toISOString(),
        indicadores: indicadoresSaida,
        evolucao: { meses, dias: diario.map((d) => ({ dia: d.dia, notas: n(d.notas), faturado: r2(d.faturado) })) },
        ultimos7, marcas, grupos,
        para_hoje: {
            orcamentos_vencendo: n(hojeQ.vencendo), pedidos_a_separar: n(hojeQ.separar),
            os_em_execucao: n(hojeQ.os_execucao), aprovados_sem_faturar: n(hojeQ.sem_faturar),
        },
    };
}

module.exports.painel = async function (req, res) {
    try {
        const perm = await permissoes(req);
        if (!perm.acessar) {
            return res.status(403).json({
                message: `Você não tem permissão para acessar o painel de vendas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Acessar (${PERMISSAO.acessar})</small>`,
            });
        }
        // Período: sem a permissão de filtrar, o mês atual até hoje
        const hoje = iso(new Date());
        let ini = String(req.query.data_inicial || '');
        let fim = String(req.query.data_final || '');
        if (!perm.periodo || !dataValida(ini) || !dataValida(fim)) { ini = `${hoje.slice(0, 8)}01`; fim = hoje; }
        if (fim < ini) return res.status(422).json({ message: 'A data final é anterior à inicial.' });
        if ((new Date(fim) - new Date(ini)) / 86400000 > 366) return res.status(422).json({ message: 'Escolha um período de até um ano.' });

        // Escopo: o mais amplo permitido, ou o pedido se couber
        const permitidos = ['minhas'];
        if (perm.vendedores || perm.departamentos) permitidos.push('departamento');
        if (perm.departamentos) permitidos.push('todos');
        const escopo = permitidos.includes(req.query.escopo) ? req.query.escopo : permitidos[permitidos.length - 1];

        const usuario = n(req.userId);
        const [vend] = await consultar(`SELECT IFNULL(DEPARTAMENTO_ID, 0) AS dep FROM ${pub()}.cad_vend WHERE CODIGO = :u`, { u: usuario });
        const departamento = vend ? n(vend.dep) : 0;
        let filiais = await filiaisDoUsuario(req, perm.tudo);
        const filial = n(req.query.filial);
        if (filial) {
            if (filiais && !filiais.includes(filial)) return res.status(403).json({ message: 'Esta empresa não está liberada para você.' });
            filiais = [filial];
        }
        if (filiais && !filiais.length) filiais = [-1];

        // Sem departamento cadastrado, "meu departamento" fica só com as próprias vendas
        const ctx = {
            ini, fim, filiais, financeiro: perm.financeiro,
            escopo: escopo === 'departamento' && !departamento ? 'minhas' : escopo,
            replacements: { usuario, departamento, filiais },
        };
        const chave = `${bancoEmpresa.chave()}|${usuario}|${ctx.escopo}|${(filiais || []).join(',')}|${ini}|${fim}|${perm.financeiro ? 1 : 0}`;
        const guardado = cache.get(chave);
        let dados;
        if (guardado && Date.now() - guardado.quando < CACHE_MS && req.query.atualizar !== '1') dados = guardado.dados;
        else {
            dados = await montar(ctx);
            cache.set(chave, { quando: Date.now(), dados });
            if (cache.size > 200) cache.delete(cache.keys().next().value);
        }
        res.json({
            ...dados, escopos_permitidos: permitidos, sem_departamento: escopo === 'departamento' && !departamento,
            permissoes: { periodo: perm.periodo, financeiro: perm.financeiro, vendedores: perm.vendedores, departamentos: perm.departamentos },
        });
    } catch (erro) {
        console.error('Erro em painel_vendas:', erro);
        res.status(500).json({ message: 'Erro ao montar o painel de vendas.' });
    }
};

module.exports.PERMISSAO = PERMISSAO;

// Regras compartilhadas com a Lucratividade de pedidos (CRM e BI): permissões 394, filiais liberadas e escopo
module.exports.comum = { PERMISSAO, CAMINHO, permissoes, filiaisDoUsuario, condicoes, consultar, dataValida, iso, n, r2, pri, pub, P };
