const {
    n, r1, r2, p2, iso, variacao, textoData, pub, consultar, periodoAnterior, filtros: filtrosComuns,
    DATA_OK, INICIADA, RODANDO, PAUSADA, ATRASADA, OPERACAO_FINALIZADA, OPERACAO_RODANDO, SEGUNDOS_PREVISTOS, DETALHES,
} = require('../../utils/analise_producao');

/*
 * PPCP > Tela inicial (SAX Web): visão geral das ordens de produção.
 *
 *   GET /analise_ppcp?data_inicial=&data_final=&filial=
 *
 * Posição de hoje (não depende do período):
 *   - em aberto: OPs com SITUACAO = 'A';
 *   - em andamento: em aberto com alguma operação já iniciada (operacao_producao em andamento/pausada/finalizada ou
 *     apontamento diferente de "não iniciada" — o desktop só atualiza o apontamento); pausadas: com operação pausada
 *     e nenhuma em andamento; programadas: as demais em aberto;
 *   - atrasadas: em aberto com a previsão de término (PREVISAO) já vencida; urgentes: em aberto com URGENTE = 'S';
 *   - carga por célula: operações ainda não finalizadas das OPs em aberto, com o tempo previsto: soma do TEMPO_PREV
 *     de cada operação, que é o tempo total da etapa copiado do roteiro (como a previsão do desktop, CadProducao.pas:
 *     sem multiplicar pela quantidade e sem o setup);
 *   - precisa de atenção: OPs em aberto atrasadas ou urgentes.
 * Produção do período (OPs encerradas com TERMINO no período), comparada com o período anterior do mesmo tamanho:
 *   - encerradas, quantidade produzida (QUANTIDADE das OPs encerradas), encerradas no prazo (TERMINO <= PREVISAO);
 *   - perdido: soma do PERDIDO dos apontamentos (apontamento_detalhe) das OPs encerradas no período, em qualquer
 *     operação, mais as perdas apontadas no período (data do apontamento) nas OPs ainda em aberto;
 *     % de perda = perdido / (produzido + perdido);
 *   - mês a mês (12 meses até o fim do período): encerradas pelo mês do término, perdas das abertas pelo mês do
 *     apontamento; perdas por motivo (apon_perda, que não tem data): das OPs encerradas no período e das OPs em
 *     aberto com perda apontada no período.
 *
 * Acesso: 424.01 (Ordem de produção > Consultar). Empresas liberadas ao usuário e, sem 400.12 (Visualiza todas as
 * produções), só as OPs que ele criou — como a consulta de OPs do desktop (utils/visibilidade_producao.js).
 * Filtros e trechos de SQL comuns em utils/analise_producao.js.
 */

const ATENCAO_LIMITE = 50;
const filtros = (req, res) => filtrosComuns(req, res, { consequencia: 'então a tela inicial do PPCP não mostra os números' });

// Perda que conta no período: de OP encerrada no período (todas as perdas dela) ou de OP em aberto apontada no período
const PERDA_DO_PERIODO = `((p.SITUACAO = 'E' AND p.TERMINO BETWEEN :ini AND :fim)
    OR (p.SITUACAO = 'A' AND d.DATA BETWEEN DATE(:ini) AND DATE(:fim)))`;

/** Produção (OPs encerradas) entre duas datas: quantidade de OPs, produzido, perdido e no prazo. */
async function producao(base, ini, fim) {
    const valores = { ini: `${ini} 00:00:00`, fim: `${fim} 23:59:59` };
    const [[l], [x]] = await Promise.all([
        consultar(`SELECT COUNT(*) encerradas, IFNULL(SUM(p.QUANTIDADE), 0) produzido,
               IFNULL(SUM(${DATA_OK('p.PREVISAO')} AND p.TERMINO <= p.PREVISAO), 0) no_prazo,
               IFNULL(SUM(${DATA_OK('p.PREVISAO')}), 0) com_previsao
          FROM producoes p
         WHERE p.SITUACAO = 'E' AND p.TERMINO BETWEEN :ini AND :fim ${base}`, valores),
        consultar(`SELECT IFNULL(SUM(d.PERDIDO), 0) perdido, IFNULL(SUM(IF(p.SITUACAO = 'A', d.PERDIDO, 0)), 0) perdido_abertas
          FROM ${DETALHES} d JOIN producoes p ON p.CODIGO = d.PRODUCAO
         WHERE ${PERDA_DO_PERIODO} ${base}`, valores),
    ]);
    return [{ ...l, ...x }];
}

module.exports.painel = async function (req, res) {
    try {
        const f = await filtros(req, res);
        if (!f) return;
        const { ini, fim, base } = f;
        const anteriorPeriodo = periodoAnterior(ini, fim);
        const iniAnt = anteriorPeriodo.ini;
        const fimAnt = anteriorPeriodo.fim;
        const fimMes = new Date(`${fim}T12:00:00`);
        const ini12 = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - 11, 1));
        const doPeriodo = { ini: `${ini} 00:00:00`, fim: `${fim} 23:59:59` };

        const [[posicao], [atual], [anterior], mensal, perdasMensal, celulas, motivos, atencao] = await Promise.all([
            consultar(`SELECT COUNT(*) abertas, IFNULL(SUM(p.QUANTIDADE), 0) quantidade,
                              IFNULL(SUM(${INICIADA}), 0) iniciadas,
                              IFNULL(SUM(${INICIADA} AND NOT ${RODANDO} AND ${PAUSADA}), 0) pausadas,
                              IFNULL(SUM(${ATRASADA}), 0) atrasadas,
                              IFNULL(SUM(${ATRASADA} AND NOT ${INICIADA}), 0) atrasadas_sem_inicio,
                              MIN(IF(${ATRASADA}, p.PREVISAO, NULL)) atraso_mais_antigo,
                              IFNULL(SUM(p.URGENTE = 'S'), 0) urgentes,
                              IFNULL(SUM(p.URGENTE = 'S' AND ${ATRASADA}), 0) urgentes_atrasadas,
                              IFNULL(SUM(${DATA_OK('p.INICIO')} AND p.INICIO < NOW() AND NOT ${INICIADA}), 0) inicio_vencido
                         FROM producoes p WHERE p.SITUACAO = 'A' ${base}`),
            producao(base, ini, fim),
            producao(base, iniAnt, fimAnt),
            consultar(`SELECT DATE_FORMAT(p.TERMINO, '%Y-%m') mes, COUNT(*) encerradas, SUM(p.QUANTIDADE) produzido,
                              SUM(${DATA_OK('p.PREVISAO')} AND p.TERMINO <= p.PREVISAO) no_prazo
                         FROM producoes p
                        WHERE p.SITUACAO = 'E' AND p.TERMINO BETWEEN :ini AND :fim ${base} GROUP BY mes`,
            { ini: `${ini12} 00:00:00`, fim: `${fim} 23:59:59` }),
            consultar(`SELECT DATE_FORMAT(IF(p.SITUACAO = 'E', p.TERMINO, d.DATA), '%Y-%m') mes, SUM(d.PERDIDO) perdido
                         FROM ${DETALHES} d JOIN producoes p ON p.CODIGO = d.PRODUCAO
                        WHERE ${PERDA_DO_PERIODO} ${base} GROUP BY mes`,
            { ini: `${ini12} 00:00:00`, fim: `${fim} 23:59:59` }),
            // Carga por célula: operações não finalizadas das OPs em aberto
            consultar(`SELECT IFNULL(o.COD_CELULA_TER, 0) celula, MAX(c.NOME) nome, COUNT(*) operacoes,
                              SUM(${OPERACAO_RODANDO}) em_andamento,
                              SUM(${SEGUNDOS_PREVISTOS}) segundos,
                              SUM(${ATRASADA}) de_ops_atrasadas, COUNT(DISTINCT p.CODIGO) ops
                         FROM operacao_producao o
                         JOIN producoes p ON p.CODIGO = o.PRODUCAO
                         LEFT JOIN celulas_trab c ON c.CODIGO = o.COD_CELULA_TER
                        WHERE p.SITUACAO = 'A' ${base} AND NOT ${OPERACAO_FINALIZADA}
                        GROUP BY celula ORDER BY segundos DESC, operacoes DESC`),
            consultar(`SELECT IFNULL(ap.MOTIVO, 0) motivo, MAX(m.DESCRICAO) nome, COUNT(*) ocorrencias, SUM(ap.QTDE) quantidade, COUNT(DISTINCT p.CODIGO) ops
                         FROM apon_perda ap
                         JOIN producoes p ON p.CODIGO = ap.PRODUCAO
                         LEFT JOIN motivo_perda m ON m.CODIGO = ap.MOTIVO
                        WHERE ((p.SITUACAO = 'E' AND p.TERMINO BETWEEN :ini AND :fim)
                               OR (p.SITUACAO = 'A' AND p.CODIGO IN (SELECT d.PRODUCAO FROM ${DETALHES} d WHERE d.DATA BETWEEN DATE(:ini) AND DATE(:fim)))) ${base}
                        GROUP BY motivo ORDER BY ocorrencias DESC, quantidade DESC`, doPeriodo),
            consultar(`SELECT p.CODIGO codigo, p.COD_PRODUCAO cod_producao, p.PRODUTO produto, TRIM(pr.DESCRICAO) produto_nome, p.QUANTIDADE quantidade,
                              p.INICIO inicio, p.PREVISAO previsao, p.URGENTE urgente, p.FILIAL filial,
                              ${ATRASADA} atrasada, ${INICIADA} iniciada, ${RODANDO} rodando, ${PAUSADA} pausada,
                              (SELECT COUNT(*) FROM operacao_producao o WHERE o.PRODUCAO = p.CODIGO) operacoes,
                              (SELECT COUNT(*) FROM operacao_producao o WHERE o.PRODUCAO = p.CODIGO AND ${OPERACAO_FINALIZADA}) finalizadas,
                              (SELECT TRIM(c.NOME) FROM operacao_producao o LEFT JOIN celulas_trab c ON c.CODIGO = o.COD_CELULA_TER
                                WHERE o.PRODUCAO = p.CODIGO AND NOT ${OPERACAO_FINALIZADA} ORDER BY o.SEQUENCIA, o.Id LIMIT 1) celula_atual
                         FROM producoes p
                         LEFT JOIN ${pub()}.cad_prod pr ON pr.CODIGO = p.PRODUTO
                        WHERE p.SITUACAO = 'A' ${base} AND (${ATRASADA} OR p.URGENTE = 'S')
                        ORDER BY (p.URGENTE = 'S' AND ${ATRASADA}) DESC, ${ATRASADA} DESC, p.PREVISAO, p.CODIGO
                        LIMIT ${ATENCAO_LIMITE}`),
        ]);

        const meses = [];
        for (let i = 0; i < 12; i++) {
            const d = new Date(fimMes.getFullYear(), fimMes.getMonth() - 11 + i, 1);
            const chave = `${d.getFullYear()}-${p2(d.getMonth() + 1)}`;
            const l = mensal.find((x) => x.mes === chave) || {};
            const pe = perdasMensal.find((x) => x.mes === chave) || {};
            meses.push({ mes: chave, encerradas: n(l.encerradas), produzido: r2(l.produzido), perdido: r2(pe.perdido), no_prazo: n(l.no_prazo) });
        }
        const resumoProducao = (l) => {
            const produzido = r2(l.produzido);
            const perdido = r2(l.perdido);
            return {
                encerradas: n(l.encerradas), produzido, perdido, perdido_abertas: r2(l.perdido_abertas),
                perda_pct: produzido + perdido ? r2((perdido / (produzido + perdido)) * 100) : null,
                no_prazo_pct: n(l.com_previsao) ? r1((n(l.no_prazo) / n(l.com_previsao)) * 100) : null,
            };
        };
        const a = resumoProducao(atual);
        const b = resumoProducao(anterior);
        const indicador = (campo) => ({ valor: a[campo], anterior: b[campo], variacao: variacao(a[campo], b[campo]) });
        const pontos = (campo) => ({ valor: a[campo], anterior: b[campo], diferenca: a[campo] === null || b[campo] === null ? null : r2(a[campo] - b[campo]) });
        const agora = Date.now();
        const dias = (v) => { const t = textoData(v); return t ? Math.floor((agora - new Date(t.replace(' ', 'T')).getTime()) / 86400000) : null; };

        res.json({
            data_inicial: ini, data_final: fim, hoje: f.hoje, comparado_com: { data_inicial: iniAnt, data_final: fimAnt, rotulo: anteriorPeriodo.rotulo },
            sem_empresa: f.semEmpresa, so_proprias: f.soProprias,
            posicao: {
                abertas: n(posicao.abertas), quantidade: r2(posicao.quantidade),
                em_andamento: n(posicao.iniciadas), pausadas: n(posicao.pausadas), programadas: n(posicao.abertas) - n(posicao.iniciadas),
                atrasadas: n(posicao.atrasadas), atrasadas_sem_inicio: n(posicao.atrasadas_sem_inicio),
                atraso_mais_antigo_dias: dias(posicao.atraso_mais_antigo),
                urgentes: n(posicao.urgentes), urgentes_atrasadas: n(posicao.urgentes_atrasadas), inicio_vencido: n(posicao.inicio_vencido),
            },
            producao: {
                encerradas: indicador('encerradas'), produzido: indicador('produzido'), perdido: { ...indicador('perdido'), de_abertas: a.perdido_abertas },
                perda_pct: pontos('perda_pct'), no_prazo_pct: pontos('no_prazo_pct'),
            },
            mensal: meses,
            celulas: celulas.map((c) => ({
                id: n(c.celula), nome: String(c.nome || '').trim() || (n(c.celula) ? `Célula ${n(c.celula)}` : 'Sem célula'),
                operacoes: n(c.operacoes), em_andamento: n(c.em_andamento), horas: r1(n(c.segundos) / 3600), ops: n(c.ops), de_ops_atrasadas: n(c.de_ops_atrasadas),
            })),
            motivos: motivos.map((m) => ({
                id: n(m.motivo), nome: String(m.nome || '').trim() || 'Sem motivo informado', ocorrencias: n(m.ocorrencias), quantidade: r2(m.quantidade), ops: n(m.ops),
            })),
            atencao: atencao.map((o) => {
                const previsao = textoData(o.previsao);
                const atrasada = n(o.atrasada) === 1;
                let situacao = 'programada';
                if (n(o.iniciada)) situacao = !n(o.rodando) && n(o.pausada) ? 'pausada' : 'em_andamento';
                return {
                    codigo: n(o.codigo), cod_producao: String(o.cod_producao || '').trim() || String(o.codigo), produto: n(o.produto),
                    produto_nome: o.produto_nome || '', quantidade: r2(o.quantidade), inicio: textoData(o.inicio), previsao,
                    urgente: o.urgente === 'S', atrasada, dias_atraso: atrasada ? dias(previsao) : null, situacao,
                    operacoes: n(o.operacoes), finalizadas: n(o.finalizadas), celula_atual: o.celula_atual || '', filial: n(o.filial),
                };
            }),
            atencao_limite: ATENCAO_LIMITE,
        });
    } catch (erro) {
        console.error('Erro em analise_ppcp:', erro);
        res.status(500).json({ message: 'Erro ao montar a tela inicial do PPCP.' });
    }
};
