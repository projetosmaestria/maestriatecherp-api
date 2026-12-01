const { comum } = require('../vendas/painel_vendas');
const { acessoRecebimentos, condicaoAcesso } = require('./contas_receber');

const { filiaisDoUsuario, consultar, dataValida, iso, n, r2, P } = comum;
const helper = require('../../utils/helper.util');
const erroBanco = require('../../utils/erro_banco');

/*
 * CRM e BI > Financeiro > Contas a receber (SAX Web): análise dos títulos a receber (ct_receb).
 *
 *   GET /analise_contas_receber?data_inicial=&data_final=&filial=
 *
 * Período pelo vencimento. Títulos agrupados em outro (AGRUP_DESTINO) ficam de fora (o título novo é que vale).
 * Pendente = sem data de pagamento (como em Financeiro > Contas a receber).
 *   - a receber: valor dos títulos que vencem no período; recebido: o que foi pago deles (e quanto em dia);
 *   - a vencer / vencido: pendentes do período que vencem a partir de hoje / antes de hoje;
 *   - provisão: pendentes do período marcados como provisão; inadimplência: pendentes marcados como inadimplentes;
 *   - comparação com o mesmo período um mês antes; 12 meses até o fim do período;
 *   - posição de hoje (todos os pendentes, sem o período): a vencer e vencidos por faixa de atraso, maiores devedores;
 *   - a receber do período por plano financeiro, forma de pagamento (da nota ou do pedido) e tipo de recebimento.
 *
 * Acesso: as mesmas regras de Contas a receber (102.01; sem 102.14 só os títulos do próprio vendedor; com 142.04
 * os baixados não aparecem). Quem não é supervisor vê só as empresas liberadas para ele.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral';
const fin = () => `${P()}_financeiro`;
const pri = () => `${P()}_principal`;
const pub = () => `${P()}_publico`;
const PENDENTE = "(cr.DATA_PGTO IS NULL OR cr.DATA_PGTO <= '1900-01-01')";
const PAGO = "(cr.DATA_PGTO > '1900-01-01')";
const DATA_VALIDA = (c) => `(${c} IS NOT NULL AND ${c} > '1900-01-01')`;
const FAIXAS = [
    ['a_vencer', 'A vencer', null, 0], ['1_30', '1 a 30 dias', 1, 30], ['31_60', '31 a 60 dias', 31, 60],
    ['61_90', '61 a 90 dias', 61, 90], ['91_180', '91 a 180 dias', 91, 180], ['181', 'Mais de 180 dias', 181, null],
];

function mesAnterior(dataIso) {
    const [a, m, d] = dataIso.split('-').map(Number);
    const ultimo = new Date(a, m - 1, 0).getDate();
    return iso(new Date(a, m - 2, Math.min(d, ultimo)));
}
const variacao = (a, b) => (b ? r2(((a - b) / Math.abs(b)) * 100) : null);

module.exports.painel = async function (req, res) {
    try {
        const acesso = await acessoRecebimentos(req);
        if (!acesso.permitido && !req.restrito) {
            return res.status(403).json({ message: `Você não tem permissão para consultar o contas a receber.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Consultar (102.01)</small>` });
        }
        const q = req.query;
        const hoje = iso(new Date());
        let ini = dataValida(q.data_inicial) ? q.data_inicial : `${hoje.slice(0, 8)}01`;
        let fim = dataValida(q.data_final) ? q.data_final : (() => { const d = new Date(`${hoje}T12:00:00`); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); })();
        if (fim < ini) [ini, fim] = [fim, ini];
        if ((new Date(fim) - new Date(ini)) / 86400000 > 366 * 3) return res.status(422).json({ message: 'Escolha um período de até três anos.' });

        const tudo = helper.ehSupervisor(req.supervisor) || req.restrito;
        let filiais = await filiaisDoUsuario(req, tudo);
        const filial = /^\d+$/.test(String(q.filial || '')) ? Number(q.filial) : null;
        if (filial !== null) {
            if (filiais && !filiais.includes(filial)) return res.status(403).json({ message: 'Esta empresa não está liberada para você.' });
            filiais = [filial];
        }
        if (filiais && !filiais.length) filiais = [-1];
        const restrito = !tudo && acesso.restritoAoProprio;
        const ocultarBaixados = !tudo && acesso.ocultarBaixados;

        const cond = ['IFNULL(cr.AGRUP_DESTINO, 0) = 0'];
        if (filiais) cond.push('cr.FILIAL IN (:filiais)');
        // Visibilidade do contas a receber: vendedor/departamento (102.14/102.39), origem (141.07/154.01) e baixados (142.04)
        const regra = tudo ? '' : condicaoAcesso(acesso, 'cr').replace(/^ AND /, '');
        if (regra) cond.push(regra);
        const base = cond.join(' AND ');
        const r = { filiais: filiais || [], usuario: n(req.userId), hoje };
        const doPeriodo = `${base} AND cr.VENCIMENTO BETWEEN :ini AND :fim`;
        const somas = `
            IFNULL(SUM(cr.VALOR), 0) a_receber, COUNT(*) titulos,
            IFNULL(SUM(IF(${PAGO}, cr.VALOR_PAGO, 0)), 0) recebido,
            IFNULL(SUM(IF(${PAGO} AND cr.DATA_PGTO <= cr.VENCIMENTO, cr.VALOR_PAGO, 0)), 0) recebido_em_dia,
            IFNULL(SUM(IF(${PENDENTE} AND cr.VENCIMENTO >= :hoje, cr.VALOR, 0)), 0) a_vencer,
            IFNULL(SUM(IF(${PENDENTE} AND cr.VENCIMENTO < :hoje, cr.VALOR, 0)), 0) vencido,
            IFNULL(SUM(IF(${PENDENTE} AND cr.PROVISAO = 'S', cr.VALOR, 0)), 0) provisao,
            IFNULL(SUM(IF(${PENDENTE} AND ${DATA_VALIDA('cr.INADIMPLENCIA')}, cr.VALOR, 0)), 0) inadimplencia,
            COUNT(DISTINCT IF(${PENDENTE} AND cr.VENCIMENTO < :hoje, cr.CLIENTE, NULL)) clientes_vencidos`;
        const iniAnt = mesAnterior(ini);
        const fimAnt = mesAnterior(fim);
        const fimMes = new Date(`${fim}T12:00:00`);
        const ini12 = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - 11, 1));
        const formaNota = `LEFT JOIN ${pri()}.cad_nf nf ON nf.CODIGO = cr.CHAVE_MVTO AND cr.CHAVE_MVTO > 0
            LEFT JOIN ${pri()}.cad_orca o ON o.CODIGO = nf.PEDIDO AND nf.PEDIDO > 0
            LEFT JOIN ${pub()}.cad_fpgt fp ON fp.CODIGO = IF(IFNULL(nf.FORMA_PAGAMENTO, 0) > 0, nf.FORMA_PAGAMENTO, o.FORMA_PAGAMENTO)`;
        const atraso = 'DATEDIFF(:hoje, cr.VENCIMENTO)';

        const [[atual], [anterior], mensal, planos, formas, tipos, faixas, devedores, [atrasoMedio]] = await Promise.all([
            consultar(`SELECT ${somas} FROM ${fin()}.ct_receb cr WHERE ${doPeriodo}`, { ...r, ini, fim }),
            consultar(`SELECT ${somas} FROM ${fin()}.ct_receb cr WHERE ${doPeriodo}`, { ...r, ini: iniAnt, fim: fimAnt }),
            consultar(`SELECT DATE_FORMAT(cr.VENCIMENTO, '%Y-%m') mes, IFNULL(SUM(cr.VALOR), 0) a_receber,
                              IFNULL(SUM(IF(${PAGO}, cr.VALOR_PAGO, 0)), 0) recebido,
                              IFNULL(SUM(IF(${PENDENTE} AND cr.VENCIMENTO < :hoje, cr.VALOR, 0)), 0) vencido
                         FROM ${fin()}.ct_receb cr WHERE ${doPeriodo} GROUP BY mes`, { ...r, ini: ini12, fim }),
            consultar(`SELECT cr.CENTRO_CUSTO cs_id, MAX(IFNULL(NULLIF(TRIM(pf.NOME), ''), 'Sem plano financeiro')) nome, SUM(cr.VALOR) valor,
                              SUM(IF(${PENDENTE}, cr.VALOR, 0)) pendente
                         FROM ${fin()}.ct_receb cr LEFT JOIN ${pri()}.plano_financeiro pf ON pf.CODIGO = cr.CENTRO_CUSTO
                        WHERE ${doPeriodo} GROUP BY cs_id ORDER BY valor DESC LIMIT 12`, { ...r, ini, fim }),
            consultar(`SELECT IFNULL(fp.CODIGO, 0) cs_id, MAX(IFNULL(NULLIF(TRIM(fp.DESCRICAO), ''), 'Sem forma de pagamento')) nome, SUM(cr.VALOR) valor,
                              SUM(IF(${PENDENTE}, cr.VALOR, 0)) pendente
                         FROM ${fin()}.ct_receb cr ${formaNota}
                        WHERE ${doPeriodo} GROUP BY cs_id ORDER BY valor DESC LIMIT 12`, { ...r, ini, fim }),
            consultar(`SELECT cr.TIPO_RECEBIMENTO cs_id, MAX(IFNULL(NULLIF(TRIM(t.NOME), ''), 'Sem tipo de recebimento')) nome, SUM(cr.VALOR) valor,
                              SUM(IF(${PENDENTE}, cr.VALOR, 0)) pendente
                         FROM ${fin()}.ct_receb cr LEFT JOIN ${fin()}.tip_rece t ON t.CODIGO = cr.TIPO_RECEBIMENTO
                        WHERE ${doPeriodo} GROUP BY cs_id ORDER BY valor DESC LIMIT 12`, { ...r, ini, fim }),
            consultar(`SELECT ${FAIXAS.map(([chave, , de, ate]) => {
                const c = de === null ? `cr.VENCIMENTO >= :hoje` : `${atraso} BETWEEN ${de} AND ${ate === null ? 999999 : ate}`;
                return `SUM(IF(${c}, cr.VALOR, 0)) f_${chave}, SUM(IF(${c}, 1, 0)) q_${chave}`;
            }).join(', ')}
                         FROM ${fin()}.ct_receb cr WHERE ${base} AND ${PENDENTE} AND cr.VENCIMENTO > '1900-01-01'`, r),
            consultar(`SELECT x.cliente, IFNULL(NULLIF(TRIM(c.APELIDO), ''), IFNULL(NULLIF(TRIM(c.NOME), ''), CONCAT('Cliente ', x.cliente))) nome,
                              TRIM(c.NOME) razao, x.valor, x.titulos, x.maior_atraso
                         FROM (SELECT cr.CLIENTE cliente, SUM(cr.VALOR) valor, COUNT(*) titulos, MAX(${atraso}) maior_atraso
                                 FROM ${fin()}.ct_receb cr WHERE ${base} AND ${PENDENTE} AND cr.VENCIMENTO < :hoje AND cr.VENCIMENTO > '1900-01-01'
                                GROUP BY cr.CLIENTE ORDER BY valor DESC LIMIT 15) x
                         LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = x.cliente
                        ORDER BY x.valor DESC`, r),
            consultar(`SELECT SUM(GREATEST(DATEDIFF(cr.DATA_PGTO, cr.VENCIMENTO), 0) * cr.VALOR_PAGO) / NULLIF(SUM(cr.VALOR_PAGO), 0) dias,
                              SUM(IF(DATEDIFF(cr.DATA_PGTO, cr.VENCIMENTO) > 0, cr.VALOR_PAGO, 0)) atrasado
                         FROM ${fin()}.ct_receb cr WHERE ${doPeriodo} AND ${PAGO}`, { ...r, ini, fim }),
        ]);

        const meses = [];
        for (let i = 0; i < 12; i++) {
            const d = new Date(fimMes.getFullYear(), fimMes.getMonth() - 11 + i, 1);
            const chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const l = mensal.find((x) => x.mes === chave) || {};
            meses.push({ mes: chave, a_receber: r2(l.a_receber), recebido: r2(l.recebido), vencido: r2(l.vencido) });
        }
        const indicador = (campo) => ({ valor: r2(atual[campo]), anterior: r2(anterior[campo]), variacao: variacao(r2(atual[campo]), r2(anterior[campo])) });
        const grupo = (lista) => lista.map((l) => ({ id: n(l.cs_id), nome: l.nome, valor: r2(l.valor), pendente: r2(l.pendente) }));
        const recebido = r2(atual.recebido);
        res.json({
            data_inicial: ini, data_final: fim, hoje, comparado_com: { data_inicial: iniAnt, data_final: fimAnt },
            restrito_ao_proprio: restrito, ocultar_baixados: ocultarBaixados,
            resumo: {
                a_receber: indicador('a_receber'), recebido: indicador('recebido'), a_vencer: indicador('a_vencer'),
                vencido: indicador('vencido'), provisao: indicador('provisao'), inadimplencia: indicador('inadimplencia'),
                titulos: n(atual.titulos), clientes_vencidos: n(atual.clientes_vencidos),
                percentual_recebido: r2(atual.a_receber) ? r2((recebido / r2(atual.a_receber)) * 100) : null,
                recebido_em_dia: r2(atual.recebido_em_dia), percentual_em_dia: recebido ? r2((r2(atual.recebido_em_dia) / recebido) * 100) : null,
                atraso_medio: atrasoMedio && atrasoMedio.dias !== null ? Math.round(n(atrasoMedio.dias) * 10) / 10 : null,
            },
            mensal: meses, planos: grupo(planos), formas: grupo(formas), tipos: grupo(tipos),
            posicao_hoje: FAIXAS.map(([chave, nome]) => ({ chave, nome, valor: r2(faixas[0][`f_${chave}`]), titulos: n(faixas[0][`q_${chave}`]) })),
            devedores: devedores.map((d) => ({ cliente: d.cliente, nome: d.nome, razao: d.razao || '', valor: r2(d.valor), titulos: n(d.titulos), maior_atraso: n(d.maior_atraso) })),
        });
    } catch (erro) {
        if (erroBanco.bancoOcupado(erro)) {
            console.error('Erro em analise_contas_receber: banco ocupado (Operation timeout)');
            return res.status(503).json({ message: erroBanco.MENSAGEM_OCUPADO });
        }
        console.error('Erro em analise_contas_receber:', erro);
        res.status(500).json({ message: 'Erro ao montar a análise do contas a receber.' });
    }
};
