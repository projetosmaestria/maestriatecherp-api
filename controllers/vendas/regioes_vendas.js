const { comum } = require('./painel_vendas');
const { contexto } = require('./lucratividade_vendas');
const COORDENADAS = require('../../utils/dados/municipios_coordenadas.json');
const baseFat = require('./base_faturamento');
const dev = require('./devolucoes_bi');

const { condicoes, consultar, n, r2, pri, pub } = comum;

/*
 * CRM e BI > Vendas e Faturamento > Vendas por região (SAX Web).
 *
 *   GET /regioes_vendas?data_inicial=&data_final=&filial=&escopo=&vendedor=&uf=&cidade=&base=tudo|produtos|servicos
 *
 * Faturamento, quantidade de notas, ticket médio e clientes das notas não canceladas de transações com "Gerar BI"
 * na base escolhida (base_faturamento.js): tudo = TOTAL_NF; produtos = itens de produto (TOTAL - VALOR_DESCONTO);
 * serviços = itens de serviço (TOTAL - VALOR_DESCONTO); notas e clientes só das notas que têm itens da base; pela cidade do cadastro do cliente (COD_CIDADE_IBGE; sem código, pelo nome da cidade e UF), com o
 * mesmo período do mês anterior para comparar (como o painel de Vendas). Cada cidade vem com a coordenada do
 * município (utils/dados/municipios_coordenadas.json: IBGE → latitude/longitude, da lista pública
 * kelvins/municipios-brasileiros, licença MIT) para o mapa. Com "cidade" (código IBGE ou "UF|NOME"), também os
 * bairros dessa cidade. "uf" limita cidades e bairros ao estado (os estados continuam todos).
 * As devoluções de venda do período (devolucoes_bi.js: transação D/E, na data da devolução, como o desktop) são
 * descontadas do faturamento e da margem; notas, ticket e clientes contam só as notas de venda.
 *
 * Permissões 394 (Dashboard de Vendas): .01 Acessar; .02/.03 ampliam o escopo; sem .05 o período é o mês atual;
 * margem de lucro só com .04 (receita e custo médio dos itens da mesma base: tudo = produtos e serviços; sem custo
 * de serviço lançado, a margem de "Só serviços" não é calculada e "Tudo" avisa que os serviços entram sem custo).
 */

const CHAVE_CIDADE = "IF(IFNULL(c.COD_CIDADE_IBGE, 0) > 0, CAST(c.COD_CIDADE_IBGE AS CHAR), CONCAT(UPPER(TRIM(IFNULL(c.ESTADO, ''))), '|', UPPER(TRIM(IFNULL(c.CIDADE, '')))))";
const UF = "UPPER(TRIM(IFNULL(c.ESTADO, '')))";

/** Mesmo dia um mês antes (o dia 31 vira o último dia do mês anterior). */
function mesAnterior(dataIso) {
    const [a, m, d] = dataIso.split('-').map(Number);
    const ultimo = new Date(a, m - 1, 0).getDate();
    const dt = new Date(a, m - 2, Math.min(d, ultimo));
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function de(ctx, q, extra = '') {
    const r = ctx.replacements;
    let filtro = '';
    if (q.vendedor !== undefined && q.vendedor !== '') {
        r.vendedor = n(q.vendedor);
        filtro = ' AND IFNULL(vn.VENDEDOR, 0) = :vendedor';
    }
    return `
      FROM ${pri()}.cad_nf nf
      JOIN ${pri()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND ${dev.TRANSACAO()}
      LEFT JOIN ${pri()}.vend_nf vn ON vn.COD_NF = nf.CODIGO AND vn.SEQ = 1${baseFat.juncao(ctx.base)}
      LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
     WHERE nf.DATA_EMISSAO BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'
       ${condicoes(ctx, 'vn.VENDEDOR', 'nf.FILIAL')}${filtro}${extra}`;
}

const somas = (ctx) => `SUM(${baseFat.valor(ctx.base)}) AS faturado, COUNT(DISTINCT ${dev.soVenda('nf.CODIGO')}) AS notas,
    COUNT(DISTINCT ${dev.soVenda('nf.CODIGO_CLI_FOR')}) AS clientes`;

function variacao(atual, anterior) {
    return anterior ? r2(((atual - anterior) / Math.abs(anterior)) * 100) : null;
}

/** Junta período atual e anterior por chave; mantém só o que vendeu em algum dos dois. */
function juntar(atual, anterior, montar) {
    const mapa = new Map();
    for (const l of anterior) mapa.set(l.chave, { ant: l });
    for (const l of atual) mapa.set(l.chave, { ...(mapa.get(l.chave) || {}), atu: l });
    return [...mapa.values()].map(({ atu, ant }) => {
        const faturado = r2(atu ? atu.faturado : 0);
        const notas = n(atu && atu.notas);
        const anteriorValor = r2(ant ? ant.faturado : 0);
        return {
            ...montar(atu || ant), faturado, faturado_anterior: anteriorValor, variacao: variacao(faturado, anteriorValor),
            notas, clientes: n(atu && atu.clientes), ticket: notas ? r2(faturado / notas) : 0,
        };
    }).sort((a, b) => b.faturado - a.faturado || b.faturado_anterior - a.faturado_anterior);
}

/** Margem da base escolhida; "sem_custo_servico" quando há receita de serviço e nenhum serviço com custo lançado. */
async function margem(ctx, q, ini, fim) {
    const [l] = await consultar(`SELECT ${baseFat.margemCampos(ctx.base)} ${de(ctx, q)}`, { ...ctx.replacements, ini, fim });
    const semCustoServico = n(l.servicos_receita) > 0 && !n(l.servicos_com_custo);
    if (ctx.base === 'servicos' && semCustoServico) return { valor: null, sem_custo_servico: true };
    return { valor: n(l.receita) ? r2(((n(l.receita) - n(l.custo)) / n(l.receita)) * 100) : null, sem_custo_servico: semCustoServico };
}

module.exports.painel = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'as vendas por região' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        const q = req.query;
        const r = ctx.replacements;
        ctx.base = baseFat.normalizar(q.base);
        const iniAnt = mesAnterior(ctx.ini);
        const fimAnt = mesAnterior(ctx.fim);
        const uf = String(q.uf || '').trim().toUpperCase().slice(0, 2);
        const filtroUf = uf ? ` AND ${UF} = :uf` : '';
        if (uf) r.uf = uf;

        const sqlCidades = `SELECT ${CHAVE_CIDADE} AS chave, MAX(IFNULL(c.COD_CIDADE_IBGE, 0)) AS ibge, MAX(TRIM(c.CIDADE)) AS cidade,
                                   MAX(${UF}) AS uf, ${somas(ctx)}
                              ${de(ctx, q, filtroUf)} GROUP BY chave`;
        const sqlEstados = `SELECT ${UF} AS chave, ${somas(ctx)} ${de(ctx, q)} GROUP BY chave`;
        const sqlTotal = `SELECT ${somas(ctx)}, ${dev.camposDevolucao({ valor: baseFat.valorBruto(ctx.base) })} ${de(ctx, q)}`;
        const atual = { ...r, ini: ctx.ini, fim: ctx.fim };
        const anterior = { ...r, ini: iniAnt, fim: fimAnt };

        const [cidAtu, cidAnt, estAtu, estAnt, [totAtu], [totAnt], margemAtu, margemAnt] = await Promise.all([
            consultar(sqlCidades, atual), consultar(sqlCidades, anterior),
            consultar(sqlEstados, atual), consultar(sqlEstados, anterior),
            consultar(sqlTotal, atual), consultar(sqlTotal, anterior),
            ctx.perm.financeiro ? margem(ctx, q, ctx.ini, ctx.fim) : null,
            ctx.perm.financeiro ? margem(ctx, q, iniAnt, fimAnt) : null,
        ]);

        const cidades = juntar(cidAtu, cidAnt, (l) => {
            const ibge = n(l.ibge) ? String(n(l.ibge)) : '';
            const coord = ibge ? COORDENADAS[ibge] : null;
            return {
                chave: l.chave, ibge, cidade: String(l.cidade || '').trim() || 'Sem cidade', uf: l.uf || '',
                lat: coord ? coord[0] : null, lng: coord ? coord[1] : null,
            };
        });
        const estados = juntar(estAtu, estAnt, (l) => ({ uf: l.chave || '', nome: l.chave || 'Sem UF' }));

        // Bairros da cidade escolhida
        let bairros = null;
        let cidade = null;
        if (q.cidade) {
            const chave = String(q.cidade).slice(0, 80);
            const sqlBairros = `SELECT IFNULL(NULLIF(UPPER(TRIM(c.BAIRRO)), ''), '') AS chave, MAX(TRIM(c.BAIRRO)) AS bairro, ${somas(ctx)}
                                  ${de(ctx, q, ` AND ${CHAVE_CIDADE} = :cidade`)} GROUP BY chave`;
            const [bAtu, bAnt] = await Promise.all([
                consultar(sqlBairros, { ...atual, cidade: chave }), consultar(sqlBairros, { ...anterior, cidade: chave }),
            ]);
            bairros = juntar(bAtu, bAnt, (l) => ({ chave: l.chave, bairro: String(l.bairro || '').trim() || 'Sem bairro' }));
            cidade = cidades.find((c) => c.chave === chave) || { chave, cidade: chave, uf: '' };
        }

        const faturado = r2(totAtu.faturado);
        const faturadoAnt = r2(totAnt.faturado);
        const notas = n(totAtu.notas);
        const notasAnt = n(totAnt.notas);
        const ticket = notas ? r2(faturado / notas) : 0;
        const ticketAnt = notasAnt ? r2(faturadoAnt / notasAnt) : 0;
        const semLocal = cidades.filter((c) => c.lat === null);
        res.json({
            data_inicial: ctx.ini, data_final: ctx.fim, comparado_com: { data_inicial: iniAnt, data_final: fimAnt },
            base: ctx.base, base_rotulo: baseFat.ROTULOS[ctx.base],
            escopo: ctx.escopo, escopos_permitidos: ctx.permitidos, sem_departamento: ctx.sem_departamento,
            permissoes: { periodo: ctx.perm.periodo, financeiro: ctx.perm.financeiro },
            resumo: {
                faturado: { valor: faturado, anterior: faturadoAnt, variacao: variacao(faturado, faturadoAnt) },
                notas: { valor: notas, anterior: notasAnt, variacao: variacao(notas, notasAnt) },
                ticket: { valor: ticket, anterior: ticketAnt, variacao: variacao(ticket, ticketAnt) },
                clientes: n(totAtu.clientes),
                devolucoes: dev.resumoDevolucao(totAtu),
                margem: ctx.perm.financeiro ? {
                    valor: margemAtu.valor, anterior: margemAnt.valor,
                    pontos: margemAtu.valor !== null && margemAnt.valor !== null ? r2(margemAtu.valor - margemAnt.valor) : null,
                    sem_custo_servico: margemAtu.sem_custo_servico,
                } : null,
                cidades: cidades.filter((c) => c.faturado).length,
                sem_localizacao: { cidades: semLocal.length, faturado: r2(semLocal.reduce((s, c) => s + c.faturado, 0)) },
            },
            uf: uf || null, estados, cidades, cidade, bairros,
        });
    } catch (erro) {
        console.error('Erro em regioes_vendas:', erro);
        res.status(500).json({ message: 'Erro ao montar as vendas por região.' });
    }
};

/** Vendedores do escopo para o filtro da tela. */
module.exports.opcoes = async function (req, res) {
    try {
        const ctx = await contexto(req, { financeiro: false, rotulo: 'as vendas por região' });
        if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
        let vendedores;
        if (ctx.escopo === 'todos') vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend ORDER BY NOME`);
        else if (ctx.escopo === 'departamento') {
            vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE DEPARTAMENTO_ID = :d ORDER BY NOME`, { d: ctx.departamento });
        } else vendedores = await consultar(`SELECT CODIGO AS codigo, NOME AS nome, ATIVO AS ativo FROM ${pub()}.cad_vend WHERE CODIGO = :u`, { u: ctx.usuario });
        res.json({ vendedores, escopo: ctx.escopo, escopos_permitidos: ctx.permitidos, permissoes: { periodo: ctx.perm.periodo } });
    } catch (erro) {
        console.error('Erro em regioes_vendas/opcoes:', erro);
        res.status(500).json({ message: 'Erro ao carregar os filtros das vendas por região.' });
    }
};
