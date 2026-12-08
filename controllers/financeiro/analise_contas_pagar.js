const { comum } = require('../vendas/painel_vendas');
const filiaisUsuario = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const helper = require('../../utils/helper.util');
const erroBanco = require('../../utils/erro_banco');

const { consultar, dataValida, iso, n, r2, P } = comum;

/*
 * CRM e BI > Financeiro > Contas a pagar (SAX Web): análise dos títulos a pagar (ct_pagar).
 *
 *   GET /analise_contas_pagar?data_inicial=&data_final=&filial=
 *
 * Período pelo vencimento. Títulos agrupados em outro (AGRUP_DESTINO) ficam de fora (o título novo é que vale),
 * assim como os planos financeiros que não entram no resultado (TOTAL_RESULT <> 'S', ex.: remessas), como na
 * listagem de Financeiro > Contas a pagar. Pendente = sem data de pagamento.
 *   - a pagar: valor dos títulos que vencem no período; pago: o que foi pago deles (e quanto em dia);
 *   - a vencer / vencido: pendentes do período que vencem a partir de hoje / antes de hoje;
 *   - provisão: pendentes do período marcados como provisão; juros e descontos dos pagos;
 *   - comparação com o mesmo período um mês antes; 12 meses até o fim do período;
 *   - posição de hoje (todos os pendentes, sem o período): a vencer e vencidos por faixa de atraso,
 *     próximas 8 semanas e maiores fornecedores em aberto;
 *   - a pagar do período por plano financeiro, centro de custo, forma de pagamento (da nota ou do pedido de
 *     compra) e tipo de pagamento.
 *
 * Acesso: as mesmas regras de Financeiro > Contas a pagar — 115.01 (Consultar); sem 115.23 só os títulos aprovados
 * para pagamento; empresas liberadas ao usuário (usuario_filial) e lista de fornecedores do colaborador
 * (FORNECEDOR_COLABORADOR). Supervisor e acesso restrito veem tudo.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral';
const fin = () => `${P()}_financeiro`;
const pri = () => `${P()}_principal`;
const pub = () => `${P()}_publico`;
const PENDENTE = "(cp.DATA_PGTO IS NULL OR cp.DATA_PGTO <= '1900-01-01')";
const PAGO = "(cp.DATA_PGTO > '1900-01-01')";
const FAIXAS = [
    ['a_vencer', 'A vencer', null, 0], ['1_30', '1 a 30 dias', 1, 30], ['31_60', '31 a 60 dias', 31, 60],
    ['61_90', '61 a 90 dias', 61, 90], ['91_180', '91 a 180 dias', 91, 180], ['181', 'Mais de 180 dias', 181, null],
];
const SEMANAS = 8;

function mesAnterior(dataIso) {
    const [a, m, d] = dataIso.split('-').map(Number);
    const ultimo = new Date(a, m - 1, 0).getDate();
    // Último dia do mês vai para o último dia do mês anterior (30/09 → 31/08), para comparar meses inteiros
    if (d === new Date(a, m, 0).getDate()) return iso(new Date(a, m - 1, 0));
    return iso(new Date(a, m - 2, Math.min(d, ultimo)));
}
const variacao = (a, b) => (b ? r2(((a - b) / Math.abs(b)) * 100) : null);
const somaDias = (dataIso, dias) => { const d = new Date(`${dataIso}T12:00:00`); d.setDate(d.getDate() + dias); return iso(d); };

module.exports.painel = async function (req, res) {
    try {
        if (!(await helper.verificarPermissao('115.01', req.userId))) {
            return res.status(403).json({ message: `Você não tem permissão para consultar o contas a pagar.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Consultar (115.01)</small>` });
        }
        const q = req.query;
        const hoje = iso(new Date());
        let ini = dataValida(q.data_inicial) ? q.data_inicial : `${hoje.slice(0, 8)}01`;
        let fim = dataValida(q.data_final) ? q.data_final : (() => { const d = new Date(`${hoje}T12:00:00`); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); })();
        if (fim < ini) [ini, fim] = [fim, ini];
        if ((new Date(fim) - new Date(ini)) / 86400000 > 366 * 3) return res.status(422).json({ message: 'Escolha um período de até três anos.' });

        // Empresas liberadas (Colaboradores > Liberação de filial); empresa pedida fora delas → 403
        const filial = /^\d+$/.test(String(q.filial || '')) ? Number(q.filial) : null;
        if (filial !== null && !(await filiaisUsuario.liberada(req, filial))) {
            return res.status(403).json({ message: 'Esta empresa não está liberada para você (Cadastros &gt; Colaboradores &gt; Liberação de filial).' });
        }
        const permitidas = await filiaisUsuario.permitidas(req);
        const semEmpresa = Array.isArray(permitidas) && !permitidas.length;
        // Sem 115.23 só os aprovados, nas empresas que usam a aprovação (utils/aprovacao_pagar.js)
        const regraAprovacao = await require('../../utils/aprovacao_pagar').condicao(req, { liberado: 'cp.LIBERADO_PAGAMENTO', filial: 'cp.FILIAL' });

        const cond = ['IFNULL(cp.AGRUP_DESTINO, 0) = 0',
            `cp.CENTRO_CUSTO NOT IN (SELECT CODIGO FROM ${pri()}.plano_financeiro WHERE TOTAL_RESULT <> 'S')`];
        if (filial !== null) cond.push(`cp.FILIAL = ${filial}`);
        if (regraAprovacao) cond.push(regraAprovacao);
        // Origem visível (143.07 faturamento / 162.01 manuais), como a listagem de Pagamentos
        const regraOrigem = await require('./contas_pagar').condicaoOrigem(req, 'cp');
        if (regraOrigem) cond.push(regraOrigem);
        const base = cond.join(' AND ') + (await filiaisUsuario.condicao(req, 'cp.FILIAL')) + (await fornecedorColaborador.condicao(req, 'cp.FORNECEDOR'));
        const r = { hoje };
        const doPeriodo = `${base} AND cp.VENCIMENTO BETWEEN :ini AND :fim`;
        const somas = `
            IFNULL(SUM(cp.VALOR), 0) a_pagar, COUNT(*) titulos,
            IFNULL(SUM(IF(${PAGO}, cp.VALOR_PAGO, 0)), 0) pago,
            IFNULL(SUM(IF(${PAGO} AND cp.DATA_PGTO <= cp.VENCIMENTO, cp.VALOR_PAGO, 0)), 0) pago_em_dia,
            IFNULL(SUM(IF(${PENDENTE} AND cp.VENCIMENTO >= :hoje, cp.VALOR, 0)), 0) a_vencer,
            IFNULL(SUM(IF(${PENDENTE} AND cp.VENCIMENTO < :hoje, cp.VALOR, 0)), 0) vencido,
            IFNULL(SUM(IF(${PENDENTE} AND cp.PROVISAO = 'S', cp.VALOR, 0)), 0) provisao,
            IFNULL(SUM(IF(${PAGO}, cp.JUROS, 0)), 0) juros,
            IFNULL(SUM(IF(${PAGO}, cp.DESCONTO, 0)), 0) descontos,
            COUNT(DISTINCT IF(${PENDENTE} AND cp.VENCIMENTO < :hoje, cp.FORNECEDOR, NULL)) fornecedores_vencidos`;
        const iniAnt = mesAnterior(ini);
        const fimAnt = mesAnterior(fim);
        const fimMes = new Date(`${fim}T12:00:00`);
        const ini12 = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - 11, 1));
        // Forma (condição) de pagamento: da nota de entrada ou, sem ela, do pedido de compra ligado à nota
        const formaNota = `LEFT JOIN ${pri()}.cad_nf nf ON nf.CODIGO = cp.CHAVE_MVTO AND cp.CHAVE_MVTO > 0
            LEFT JOIN ${pri()}.cad_comp oc ON oc.CODIGO = (SELECT MAX(pn.PEDIDO) FROM ${pri()}.pedidos_nf pn WHERE pn.NF = nf.CODIGO AND pn.COMP_VEND = 'C')
            LEFT JOIN ${pub()}.cad_fpgt fp ON fp.CODIGO = IF(IFNULL(nf.FORMA_PAGAMENTO, 0) > 0, nf.FORMA_PAGAMENTO, oc.FORMA_PAGAMENTO)`;
        const atraso = 'DATEDIFF(:hoje, cp.VENCIMENTO)';
        const pendentes = `${base} AND ${PENDENTE} AND cp.VENCIMENTO > '1900-01-01'`;
        const fimSemanas = somaDias(hoje, SEMANAS * 7 - 1);
        const agrupar = (id, nome, juncao, semNome) => consultar(`SELECT ${id} cs_id, MAX(IFNULL(NULLIF(TRIM(${nome}), ''), '${semNome}')) nome,
                SUM(cp.VALOR) valor, SUM(IF(${PENDENTE}, cp.VALOR, 0)) pendente
              FROM ${fin()}.ct_pagar cp ${juncao}
             WHERE ${doPeriodo} GROUP BY cs_id ORDER BY valor DESC LIMIT 12`, { ...r, ini, fim });

        const [[atual], [anterior], mensal, planos, centros, formas, tipos, faixas, semanas, fornecedores, [atrasoMedio]] = await Promise.all([
            consultar(`SELECT ${somas} FROM ${fin()}.ct_pagar cp WHERE ${doPeriodo}`, { ...r, ini, fim }),
            consultar(`SELECT ${somas} FROM ${fin()}.ct_pagar cp WHERE ${doPeriodo}`, { ...r, ini: iniAnt, fim: fimAnt }),
            consultar(`SELECT DATE_FORMAT(cp.VENCIMENTO, '%Y-%m') mes, IFNULL(SUM(cp.VALOR), 0) a_pagar,
                              IFNULL(SUM(IF(${PAGO}, cp.VALOR_PAGO, 0)), 0) pago,
                              IFNULL(SUM(IF(${PENDENTE} AND cp.VENCIMENTO < :hoje, cp.VALOR, 0)), 0) vencido
                         FROM ${fin()}.ct_pagar cp WHERE ${doPeriodo} GROUP BY mes`, { ...r, ini: ini12, fim }),
            agrupar('cp.CENTRO_CUSTO', 'pf.NOME', `LEFT JOIN ${pri()}.plano_financeiro pf ON pf.CODIGO = cp.CENTRO_CUSTO`, 'Sem plano financeiro'),
            agrupar('cp.DEPART', 'cc.NOME', `LEFT JOIN ${pri()}.centro_custo cc ON cc.CODIGO = cp.DEPART`, 'Sem centro de custo'),
            agrupar('IFNULL(fp.CODIGO, 0)', 'fp.DESCRICAO', formaNota, 'Sem forma (título manual ou nota sem condição)'),
            agrupar('cp.TIPO_PAGAMENTO', 't.NOME', `LEFT JOIN ${fin()}.tip_rece t ON t.CODIGO = cp.TIPO_PAGAMENTO`, 'Sem tipo de pagamento'),
            consultar(`SELECT ${FAIXAS.map(([chave, , de, ate]) => {
                const c = de === null ? 'cp.VENCIMENTO >= :hoje' : `${atraso} BETWEEN ${de} AND ${ate === null ? 999999 : ate}`;
                return `SUM(IF(${c}, cp.VALOR, 0)) f_${chave}, SUM(IF(${c}, 1, 0)) q_${chave}`;
            }).join(', ')} FROM ${fin()}.ct_pagar cp WHERE ${pendentes}`, r),
            consultar(`SELECT FLOOR(DATEDIFF(cp.VENCIMENTO, :hoje) / 7) semana, SUM(cp.VALOR) valor, COUNT(*) titulos
                         FROM ${fin()}.ct_pagar cp WHERE ${pendentes} AND cp.VENCIMENTO BETWEEN :hoje AND :fimSemanas
                        GROUP BY semana`, { ...r, fimSemanas }),
            consultar(`SELECT x.fornecedor, IFNULL(NULLIF(TRIM(f.NOME_FANTASIA), ''), IFNULL(NULLIF(TRIM(f.RAZAO_SOCIAL), ''), CONCAT('Fornecedor ', x.fornecedor))) nome,
                              TRIM(f.RAZAO_SOCIAL) razao, x.valor, x.vencido, x.titulos, x.maior_atraso, x.proximo
                         FROM (SELECT cp.FORNECEDOR fornecedor, SUM(cp.VALOR) valor, SUM(IF(cp.VENCIMENTO < :hoje, cp.VALOR, 0)) vencido,
                                      COUNT(*) titulos, GREATEST(MAX(${atraso}), 0) maior_atraso,
                                      MIN(IF(cp.VENCIMENTO >= :hoje, cp.VENCIMENTO, NULL)) proximo
                                 FROM ${fin()}.ct_pagar cp WHERE ${pendentes}
                                GROUP BY cp.FORNECEDOR ORDER BY valor DESC LIMIT 15) x
                         LEFT JOIN ${pub()}.cad_forn f ON f.CODIGO = x.fornecedor
                        ORDER BY x.valor DESC`, r),
            consultar(`SELECT SUM(GREATEST(DATEDIFF(cp.DATA_PGTO, cp.VENCIMENTO), 0) * cp.VALOR_PAGO) / NULLIF(SUM(cp.VALOR_PAGO), 0) dias
                         FROM ${fin()}.ct_pagar cp WHERE ${doPeriodo} AND ${PAGO} AND cp.VALOR_PAGO > 0`, { ...r, ini, fim }),
        ]);

        const meses = [];
        for (let i = 0; i < 12; i++) {
            const d = new Date(fimMes.getFullYear(), fimMes.getMonth() - 11 + i, 1);
            const chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const l = mensal.find((x) => x.mes === chave) || {};
            meses.push({ mes: chave, a_pagar: r2(l.a_pagar), pago: r2(l.pago), vencido: r2(l.vencido) });
        }
        const proximas = [];
        for (let i = 0; i < SEMANAS; i++) {
            const l = semanas.find((x) => n(x.semana) === i) || {};
            proximas.push({ inicio: somaDias(hoje, i * 7), fim: somaDias(hoje, i * 7 + 6), valor: r2(l.valor), titulos: n(l.titulos) });
        }
        const indicador = (campo) => ({ valor: r2(atual[campo]), anterior: r2(anterior[campo]), variacao: variacao(r2(atual[campo]), r2(anterior[campo])) });
        const grupo = (lista) => lista.map((l) => ({ id: n(l.cs_id), nome: String(l.nome || '').split(/[\r\n]+/)[0].trim(), valor: r2(l.valor), pendente: r2(l.pendente) }));
        const pago = r2(atual.pago);
        res.json({
            data_inicial: ini, data_final: fim, hoje, comparado_com: { data_inicial: iniAnt, data_final: fimAnt },
            somente_aprovados: !!regraAprovacao, sem_empresa: semEmpresa,
            resumo: {
                a_pagar: indicador('a_pagar'), pago: indicador('pago'), a_vencer: indicador('a_vencer'),
                vencido: indicador('vencido'), provisao: indicador('provisao'), juros: indicador('juros'), descontos: indicador('descontos'),
                titulos: n(atual.titulos), fornecedores_vencidos: n(atual.fornecedores_vencidos),
                percentual_pago: r2(atual.a_pagar) ? r2((pago / r2(atual.a_pagar)) * 100) : null,
                pago_em_dia: r2(atual.pago_em_dia), percentual_em_dia: pago ? r2((r2(atual.pago_em_dia) / pago) * 100) : null,
                atraso_medio: atrasoMedio && atrasoMedio.dias !== null ? Math.round(n(atrasoMedio.dias) * 10) / 10 : null,
            },
            mensal: meses, planos: grupo(planos), centros: grupo(centros), formas: grupo(formas), tipos: grupo(tipos),
            posicao_hoje: FAIXAS.map(([chave, nome]) => ({ chave, nome, valor: r2(faixas[0][`f_${chave}`]), titulos: n(faixas[0][`q_${chave}`]) })),
            proximas_semanas: proximas,
            fornecedores: fornecedores.map((f) => ({
                fornecedor: n(f.fornecedor), nome: f.nome, razao: f.razao || '', valor: r2(f.valor), vencido: r2(f.vencido),
                titulos: n(f.titulos), maior_atraso: n(f.maior_atraso), proximo_vencimento: f.proximo ? String(f.proximo instanceof Date ? iso(f.proximo) : f.proximo).slice(0, 10) : null,
            })),
        });
    } catch (erro) {
        if (erroBanco.bancoOcupado(erro)) {
            console.error('Erro em analise_contas_pagar: banco ocupado (Operation timeout)');
            return res.status(503).json({ message: erroBanco.MENSAGEM_OCUPADO });
        }
        console.error('Erro em analise_contas_pagar:', erro);
        res.status(500).json({ message: 'Erro ao montar a análise do contas a pagar.' });
    }
};
