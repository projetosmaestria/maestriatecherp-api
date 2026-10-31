const visibilidade = require('../../utils/visibilidade_producao');
const helper = require('../../utils/helper.util');
const {
    n, r1, r2, variacao, textoData, pub, consultar, periodoAnterior, filtros: filtrosComuns,
    DATA_OK, ATRASADA, OPERACAO_FINALIZADA, SITUACAO_EFETIVA, CLASSE_OPERACAO,
} = require('../../utils/analise_producao');

/*
 * CRM e BI > PPCP > Ordens de produção (SAX Web): acompanhamento das OPs, como o painel "PCP > Visão Geral" do BI.
 *
 *   GET /analise_ordens_producao?data_inicial=&data_final=&data_base=inicio|previsao&situacao=A|E&filial=&finalizadas=1
 *   GET /analise_ordens_producao/lista?(mesmos filtros)&limit=&offset=
 *   GET /analise_ordens_producao/:id/operacoes
 *
 * OPs do período: data de início (INICIO) ou previsão de término (PREVISAO) no período, na situação escolhida.
 * Indicadores, comparados com o período anterior do mesmo tamanho (utils/analise_producao.js, periodoAnterior):
 *   - ordens de produção: quantidade de OPs; quantidade a produzir: soma da QUANTIDADE delas;
 *   - quantidade produzida: QUANTIDADE das OPs já encerradas (o mesmo critério da Tela inicial do PPCP: o que foi
 *     encerrado entra no estoque); em atraso: OPs em aberto com a previsão de término vencida.
 * OP por operação: as operações (etapas) dessas OPs por descrição e situação — finalizada, em andamento, pausada ou
 * não iniciada —, com a regra do Painel de operações (OP encerrada = finalizada; operação em NÃO INICIADA vale a
 * última situação apontada). As finalizadas só com finalizadas=1.
 * Por situação: abertas × encerradas.
 *
 * Acesso: 424.01 (Ordem de produção > Consultar). Empresas liberadas e, sem 400.12, só as OPs do próprio usuário.
 */

const ETAPAS_LIMITE = 12;
const SITUACOES_OP = { A: 'Aberta', E: 'Encerrada' };

async function filtros(req, res) {
    const f = await filtrosComuns(req, res, { consequencia: 'então o acompanhamento das ordens de produção não mostra os números' });
    if (!f) return null;
    const q = req.query;
    f.dataBase = q.data_base === 'previsao' ? 'previsao' : 'inicio';
    f.coluna = f.dataBase === 'previsao' ? 'p.PREVISAO' : 'p.INICIO';
    f.situacao = SITUACOES_OP[q.situacao] ? q.situacao : '';
    f.finalizadas = String(q.finalizadas || '') === '1';
    // OPs do período (apelido p); :ini/:fim com hora
    f.populacao = `${f.coluna} BETWEEN :ini AND :fim${f.situacao ? ` AND p.SITUACAO = '${f.situacao}'` : ''} ${f.base}`;
    return f;
}
const periodo = (ini, fim) => ({ ini: `${ini} 00:00:00`, fim: `${fim} 23:59:59` });

function indicadores(f, ini, fim) {
    return consultar(`SELECT COUNT(*) ordens, IFNULL(SUM(p.QUANTIDADE), 0) a_produzir,
               IFNULL(SUM(IF(p.SITUACAO = 'E', p.QUANTIDADE, 0)), 0) produzida, IFNULL(SUM(p.SITUACAO = 'E'), 0) encerradas,
               IFNULL(SUM(${ATRASADA}), 0) atrasadas, IFNULL(SUM(p.SITUACAO = 'A' AND p.URGENTE = 'S'), 0) urgentes
          FROM producoes p WHERE ${f.populacao}`, periodo(ini, fim));
}

module.exports.painel = async function (req, res) {
    try {
        const f = await filtros(req, res);
        if (!f) return;
        const ant = periodoAnterior(f.ini, f.fim);
        const [[atual], [anterior], etapas] = await Promise.all([
            indicadores(f, f.ini, f.fim),
            indicadores(f, ant.ini, ant.fim),
            consultar(`SELECT x.etapa, ${CLASSE_OPERACAO('x.ef', 'x.psit')} situacao, COUNT(*) operacoes
                         FROM (SELECT IFNULL(NULLIF(TRIM(o.DESCRICAO), ''), 'Sem descrição') etapa, p.SITUACAO psit, ${SITUACAO_EFETIVA} ef
                                 FROM operacao_producao o JOIN producoes p ON p.CODIGO = o.PRODUCAO
                                WHERE ${f.populacao}) x
                        GROUP BY x.etapa, situacao`, periodo(f.ini, f.fim)),
        ]);

        // Etapas com mais operações (sem as finalizadas, quando não pedidas); o resto em "Outras etapas"
        const SITS = ['em_andamento', 'pausada', 'nao_iniciada', 'finalizada'];
        const porEtapa = new Map();
        const totais = { em_andamento: 0, pausada: 0, nao_iniciada: 0, finalizada: 0 };
        for (const l of etapas) {
            const sit = SITS.includes(l.situacao) ? l.situacao : 'nao_iniciada';
            totais[sit] += n(l.operacoes);
            if (sit === 'finalizada' && !f.finalizadas) continue;
            const e = porEtapa.get(l.etapa) || { nome: String(l.etapa).trim(), em_andamento: 0, pausada: 0, nao_iniciada: 0, finalizada: 0 };
            e[sit] += n(l.operacoes);
            porEtapa.set(l.etapa, e);
        }
        const soma = (e) => SITS.reduce((s, k) => s + e[k], 0);
        const ordenadas = [...porEtapa.values()].filter((e) => soma(e) > 0).sort((a, b) => soma(b) - soma(a) || a.nome.localeCompare(b.nome, 'pt-BR'));
        const lista = ordenadas.slice(0, ETAPAS_LIMITE);
        if (ordenadas.length > ETAPAS_LIMITE) {
            const outras = { nome: `Outras etapas (${ordenadas.length - ETAPAS_LIMITE})`, em_andamento: 0, pausada: 0, nao_iniciada: 0, finalizada: 0, outras: true };
            for (const e of ordenadas.slice(ETAPAS_LIMITE)) SITS.forEach((k) => { outras[k] += e[k]; });
            lista.push(outras);
        }

        const indicador = (campo) => ({ valor: r2(atual[campo]), anterior: r2(anterior[campo]), variacao: variacao(r2(atual[campo]), r2(anterior[campo])) });
        const ordens = n(atual.ordens);
        const encerradas = n(atual.encerradas);
        res.json({
            data_inicial: f.ini, data_final: f.fim, data_base: f.dataBase, situacao: f.situacao, hoje: f.hoje,
            comparado_com: { data_inicial: ant.ini, data_final: ant.fim, rotulo: ant.rotulo },
            sem_empresa: f.semEmpresa, so_proprias: f.soProprias, finalizadas: f.finalizadas,
            resumo: {
                ordens: indicador('ordens'), a_produzir: indicador('a_produzir'), produzida: indicador('produzida'), atrasadas: indicador('atrasadas'),
                encerradas, abertas: ordens - encerradas, urgentes: n(atual.urgentes),
                produzida_pct: r2(atual.a_produzir) ? r1((r2(atual.produzida) / r2(atual.a_produzir)) * 100) : null,
            },
            por_situacao: [{ chave: 'A', nome: 'Aberta', ordens: ordens - encerradas }, { chave: 'E', nome: 'Encerrada', ordens: encerradas }],
            por_operacao: lista,
            operacoes: totais,
        });
    } catch (erro) {
        console.error('Erro em analise_ordens_producao:', erro);
        res.status(500).json({ message: 'Erro ao montar o acompanhamento das ordens de produção.' });
    }
};

/** OPs do período (a lista do painel e a exportação), com o total dos filtros. */
module.exports.lista = async function (req, res) {
    try {
        const f = await filtros(req, res);
        if (!f) return;
        const q = req.query;
        const limit = Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 5000);
        const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
        const v = periodo(f.ini, f.fim);
        const [linhas, [totais]] = await Promise.all([
            consultar(`SELECT p.CODIGO codigo, p.COD_PRODUCAO cod_producao, p.PRODUTO produto, TRIM(pr.DESCRICAO) produto_nome, p.QUANTIDADE quantidade,
                              p.INICIO inicio, p.PREVISAO previsao, p.TERMINO termino, p.SITUACAO situacao, p.URGENTE urgente, p.FILIAL filial,
                              ${ATRASADA} atrasada,
                              (SELECT COUNT(*) FROM operacao_producao o WHERE o.PRODUCAO = p.CODIGO) operacoes,
                              (SELECT COUNT(*) FROM operacao_producao o WHERE o.PRODUCAO = p.CODIGO AND (p.SITUACAO = 'E' OR ${OPERACAO_FINALIZADA})) finalizadas
                         FROM producoes p
                         LEFT JOIN ${pub()}.cad_prod pr ON pr.CODIGO = p.PRODUTO
                        WHERE ${f.populacao}
                        ORDER BY ${f.coluna} DESC, p.CODIGO DESC LIMIT ${limit} OFFSET ${offset}`, v),
            consultar(`SELECT COUNT(*) total, IFNULL(SUM(p.QUANTIDADE), 0) quantidade FROM producoes p WHERE ${f.populacao}`, v),
        ]);
        res.json({
            total: n(totais.total), quantidade: r2(totais.quantidade),
            data: linhas.map((o) => ({
                codigo: n(o.codigo), cod_producao: String(o.cod_producao || '').trim() || String(o.codigo), produto: n(o.produto),
                produto_nome: o.produto_nome || '', quantidade: r2(o.quantidade), inicio: textoData(o.inicio), previsao: textoData(o.previsao),
                termino: o.situacao === 'E' ? textoData(o.termino) : null, situacao: o.situacao === 'E' ? 'encerrada' : 'aberta',
                atrasada: n(o.atrasada) === 1, urgente: o.urgente === 'S' && o.situacao !== 'E', filial: n(o.filial),
                operacoes: n(o.operacoes), finalizadas: n(o.finalizadas),
            })),
        });
    } catch (erro) {
        console.error('Erro em analise_ordens_producao/lista:', erro);
        res.status(500).json({ message: 'Erro ao listar as ordens de produção.' });
    }
};

/** Operações (etapas) de uma OP, com a situação e o início/término apontados (ou os previstos). */
module.exports.operacoes = async function (req, res) {
    try {
        const f = await filtrosComuns(req, res, { consequencia: 'então não é possível ver as operações da OP' });
        if (!f) return;
        const id = Number(helper.verificarDecodificarPk(req.params.id));
        if (!(await visibilidade.liberada(req, id, { proprias: true }))) {
            return res.status(404).json({ message: 'Ordem de produção não encontrada (ou de uma empresa não liberada para você).' });
        }
        const linhas = await consultar(`SELECT x.*, ${CLASSE_OPERACAO('x.ef', 'x.psit')} situacao
              FROM (SELECT o.Id id, o.SEQUENCIA sequencia, TRIM(o.DESCRICAO) descricao, TRIM(c.NOME) celula, o.TEMPO_PREV tempo_previsto,
                           o.DATA_INICIO inicio_previsto, o.DATA_FIM fim_previsto, p.SITUACAO psit, ${SITUACAO_EFETIVA} ef,
                           (SELECT MIN(TIMESTAMP(a.DATA_INICIO, a.HORA_INICIO)) FROM apontamento a
                             WHERE a.PRODUCAO = o.PRODUCAO AND (a.OPERACAO_PRODUCAO_ID = o.Id OR a.COD_BARRAS = o.COD_BARRAS)
                               AND UPPER(TRIM(a.SITUACAO)) NOT IN ('NAO INICIADA', 'NÃO INICIADA', '') AND ${DATA_OK('a.DATA_INICIO')}) inicio_real,
                           (SELECT MAX(IF(${DATA_OK('a.DATA_TERMINO')}, TIMESTAMP(a.DATA_TERMINO, a.HORA_TERMINO), TIMESTAMP(a.DATA_INICIO, a.HORA_INICIO)))
                              FROM apontamento a
                             WHERE a.PRODUCAO = o.PRODUCAO AND (a.OPERACAO_PRODUCAO_ID = o.Id OR a.COD_BARRAS = o.COD_BARRAS)
                               AND UPPER(TRIM(a.SITUACAO)) IN ('FINALIZADA', 'FINALIZADO') AND (${DATA_OK('a.DATA_TERMINO')} OR ${DATA_OK('a.DATA_INICIO')})) fim_real
                      FROM operacao_producao o
                      JOIN producoes p ON p.CODIGO = o.PRODUCAO
                      LEFT JOIN celulas_trab c ON c.CODIGO = o.COD_CELULA_TER
                     WHERE o.PRODUCAO = :id) x
             ORDER BY x.sequencia, x.id`, { id });
        res.json({
            data: linhas.map((o) => ({
                sequencia: n(o.sequencia), descricao: o.descricao || 'Sem descrição', celula: o.celula || '', situacao: o.situacao,
                tempo_previsto: o.tempo_previsto || '',
                inicio: textoData(o.inicio_real) || textoData(o.inicio_previsto), inicio_apontado: Boolean(textoData(o.inicio_real)),
                termino: o.situacao === 'finalizada' ? (textoData(o.fim_real) || textoData(o.fim_previsto)) : textoData(o.fim_previsto),
                termino_apontado: o.situacao === 'finalizada' && Boolean(textoData(o.fim_real)),
            })),
        });
    } catch (erro) {
        console.error('Erro em analise_ordens_producao/operacoes:', erro);
        res.status(500).json({ message: 'Erro ao listar as operações da ordem de produção.' });
    }
};
