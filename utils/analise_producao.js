const { QueryTypes } = require('sequelize');
const dbProducao = require('../databases/sq_producao');
const bancoEmpresa = require('./banco_empresa');
const filiaisUsuario = require('./filiais_usuario');
const visibilidade = require('./visibilidade_producao');
const helper = require('./helper.util');

/*
 * Peças comuns das análises do PPCP (PPCP > Tela inicial — controllers/ppcp/analise_ppcp.js — e CRM e BI > PPCP >
 * Ordens de produção — controllers/ppcp/analise_ordens_producao.js): filtros com a permissão 424.01, período e
 * empresa; período de comparação; e os trechos de SQL com a situação das OPs e das operações.
 *
 * Situação de uma operação, como no Painel de operações (controllers/ppcp/operacoes.js, painel): OP encerrada conta
 * como finalizada; com a operação em NÃO INICIADA (o desktop só atualiza o apontamento), vale a última situação
 * apontada; pausada já começou. Os trechos usam os apelidos p (producoes), o (operacao_producao) e a (apontamento).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba PPCP &gt; Cadastro &gt; 424 - Ordem de Produção';
const DATA_OK = (c) => `${c} > '1900-01-01'`;
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const r1 = (v) => Math.round(n(v) * 10) / 10;
const p2 = (x) => String(x).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(new Date(`${v}T12:00:00`));
const variacao = (a, b) => (b ? r1(((a - b) / Math.abs(b)) * 100) : null);
const pub = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });
const textoData = (v) => {
    if (!v) return null;
    const s = v instanceof Date ? `${iso(v)} ${p2(v.getHours())}:${p2(v.getMinutes())}:${p2(v.getSeconds())}` : String(v);
    return s.slice(0, 4) > '1900' ? s.slice(0, 19).replace('T', ' ') : null;
};

/**
 * Período de comparação: o imediatamente anterior, do mesmo tamanho. Meses inteiros comparam com os mesmos tantos meses
 * antes (este mês → mês anterior; este ano → ano anterior); outros períodos, com os mesmos tantos dias antes.
 */
function periodoAnterior(ini, fim) {
    const [ai, mi, di] = ini.split('-').map(Number);
    const [af, mf, df] = fim.split('-').map(Number);
    if (di === 1 && df === new Date(af, mf, 0).getDate()) {
        const meses = (af - ai) * 12 + (mf - mi) + 1;
        return { ini: iso(new Date(ai, mi - 1 - meses, 1)), fim: iso(new Date(ai, mi - 1, 0)), rotulo: meses === 1 ? 'mês anterior' : 'período anterior' };
    }
    const dias = Math.round((new Date(`${fim}T12:00:00`) - new Date(`${ini}T12:00:00`)) / 86400000) + 1;
    const fimAnt = new Date(`${ini}T12:00:00`); fimAnt.setDate(fimAnt.getDate() - 1);
    const iniAnt = new Date(fimAnt); iniAnt.setDate(iniAnt.getDate() - dias + 1);
    return { ini: iso(iniAnt), fim: iso(fimAnt), rotulo: 'período anterior' };
}

// OP iniciada / pausada / em andamento, pelo operacao_producao ou pelo apontamento (o desktop só grava este)
const OP_SIT = (valores) => `UPPER(TRIM(o.SITUACAO)) IN (${valores})`;
const AP_SIT = (valores) => `UPPER(TRIM(a.SITUACAO)) IN (${valores})`;
const INICIADA = `(EXISTS (SELECT 1 FROM operacao_producao o WHERE o.PRODUCAO = p.CODIGO AND ${OP_SIT("'EM ANDAMENTO','PAUSADO','PAUSADA','FINALIZADA','FINALIZADO'")})
    OR EXISTS (SELECT 1 FROM apontamento a WHERE a.PRODUCAO = p.CODIGO AND ${AP_SIT("'EM ANDAMENTO','PAUSADO','PAUSADA','FINALIZADA','FINALIZADO'")}))`;
const RODANDO = `(EXISTS (SELECT 1 FROM operacao_producao o WHERE o.PRODUCAO = p.CODIGO AND ${OP_SIT("'EM ANDAMENTO'")})
    OR EXISTS (SELECT 1 FROM apontamento a WHERE a.PRODUCAO = p.CODIGO AND ${AP_SIT("'EM ANDAMENTO'")}
               AND NOT EXISTS (SELECT 1 FROM apontamento a2 WHERE a2.PRODUCAO = a.PRODUCAO AND a2.COD_BARRAS = a.COD_BARRAS AND a2.ID_REGISTRO > a.ID_REGISTRO)))`;
const PAUSADA = `(EXISTS (SELECT 1 FROM operacao_producao o WHERE o.PRODUCAO = p.CODIGO AND ${OP_SIT("'PAUSADO','PAUSADA'")})
    OR EXISTS (SELECT 1 FROM apontamento a WHERE a.PRODUCAO = p.CODIGO AND ${AP_SIT("'PAUSADO','PAUSADA'")}
               AND NOT EXISTS (SELECT 1 FROM apontamento a2 WHERE a2.PRODUCAO = a.PRODUCAO AND a2.COD_BARRAS = a.COD_BARRAS AND a2.ID_REGISTRO > a.ID_REGISTRO)))`;
// OP em aberto com a previsão de término vencida
const ATRASADA = `(p.SITUACAO = 'A' AND ${DATA_OK('p.PREVISAO')} AND p.PREVISAO < NOW())`;
// Operação já finalizada (na própria operação ou no apontamento dela)
const OPERACAO_FINALIZADA = `(UPPER(TRIM(o.SITUACAO)) IN ('FINALIZADA','FINALIZADO')
    OR EXISTS (SELECT 1 FROM apontamento a WHERE a.PRODUCAO = o.PRODUCAO AND (a.OPERACAO_PRODUCAO_ID = o.Id OR a.COD_BARRAS = o.COD_BARRAS)
               AND ${AP_SIT("'FINALIZADA','FINALIZADO'")}))`;
const OPERACAO_RODANDO = `(UPPER(TRIM(o.SITUACAO)) IN ('EM ANDAMENTO','PAUSADO','PAUSADA')
    OR EXISTS (SELECT 1 FROM apontamento a WHERE a.PRODUCAO = o.PRODUCAO AND (a.OPERACAO_PRODUCAO_ID = o.Id OR a.COD_BARRAS = o.COD_BARRAS)
               AND ${AP_SIT("'EM ANDAMENTO','PAUSADO','PAUSADA'")}))`;
// Situação de cada operação ('finalizada', 'pausada', 'em_andamento' ou 'nao_iniciada'), a regra do Painel de operações
// (OP encerrada já é finalizada: não consulta o apontamento — a maioria das OPs, e a consulta fica rápida)
const SITUACAO_EFETIVA = `IF(p.SITUACAO = 'E', 'FINALIZADA', IF(UPPER(TRIM(IFNULL(o.SITUACAO, ''))) IN ('', 'NÃO INICIADA', 'NAO INICIADA'),
       IFNULL((SELECT UPPER(TRIM(a.SITUACAO)) FROM apontamento a
                WHERE a.PRODUCAO = o.PRODUCAO AND (a.OPERACAO_PRODUCAO_ID = o.Id OR a.COD_BARRAS = o.COD_BARRAS)
                ORDER BY a.ID_REGISTRO DESC LIMIT 1), 'NAO INICIADA'),
       UPPER(TRIM(o.SITUACAO))))`;
// Classe da operação a partir da situação efetiva (ef) e da situação da OP (psit)
const CLASSE_OPERACAO = (ef, psit = 'p.SITUACAO') => `(CASE WHEN ${psit} = 'E' THEN 'finalizada'
         WHEN ${ef} IN ('FINALIZADA','FINALIZADO','CONCLUÍDA','CONCLUIDA','CONCLUIDO','FIM') THEN 'finalizada'
         WHEN ${ef} IN ('PAUSADO','PAUSADA') THEN 'pausada'
         WHEN ${ef} IN ('EM ANDAMENTO','EM_ANDAMENTO','INICIADA','INICIADO') THEN 'em_andamento'
         ELSE 'nao_iniciada' END)`;
// (TIME_TO_SEC direto na coluna texto: com NULLIF/TRIM o MySQL 5.6 converte '00:30:00' em número e devolve 0)
const SEGUNDOS_PREVISTOS = 'IFNULL(TIME_TO_SEC(o.TEMPO_PREV), 0)';

// Apontamentos (produzido/perdido) com a OP: o desktop nem sempre grava PRODUCAO no detalhe — vem pelo código de
// barras da operação (apontamento ou operacao_producao)
const DETALHES = `(SELECT d.PERDIDO, d.PRODUZIDO, IF(d.PRODUCAO > 0, d.PRODUCAO, COALESCE(b.PRODUCAO, ob.PRODUCAO)) PRODUCAO,
           IF(d.DATA_FIM > '1900-01-01', d.DATA_FIM, d.DATA_INICIO) DATA
      FROM apontamento_detalhe d
      LEFT JOIN (SELECT COD_BARRAS, MAX(PRODUCAO) PRODUCAO FROM apontamento GROUP BY COD_BARRAS) b ON b.COD_BARRAS = d.LIG_ID_OPERACAO
      LEFT JOIN (SELECT COD_BARRAS, MAX(PRODUCAO) PRODUCAO FROM operacao_producao GROUP BY COD_BARRAS) ob ON ob.COD_BARRAS = d.LIG_ID_OPERACAO
     WHERE d.PERDIDO <> 0)`;

/**
 * Permissão 424.01, período (padrão: este mês; até três anos) e empresa (liberada). Devolve null quando já respondeu
 * (403/422). base: condição das OPs visíveis (apelido p): empresa escolhida, empresas liberadas e, sem 400.12, só as
 * OPs do próprio usuário.
 */
async function filtros(req, res, { consequencia = 'então este painel não mostra os números' } = {}) {
    if (!(await helper.verificarPermissao('424.01', req.userId))) {
        res.status(403).json({ message: `Você não tem permissão para consultar as ordens de produção, ${consequencia}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Consultar (424.01)</small>` });
        return null;
    }
    const q = req.query;
    const hoje = iso(new Date());
    let ini = dataValida(q.data_inicial) ? q.data_inicial : `${hoje.slice(0, 8)}01`;
    let fim = dataValida(q.data_final) ? q.data_final : (() => { const d = new Date(`${hoje}T12:00:00`); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); })();
    if (fim < ini) [ini, fim] = [fim, ini];
    if ((new Date(fim) - new Date(ini)) / 86400000 > 366 * 3) {
        res.status(422).json({ message: 'Escolha um período de até três anos.' });
        return null;
    }
    const filial = /^\d+$/.test(String(q.filial || '')) ? Number(q.filial) : null;
    if (filial !== null && !(await filiaisUsuario.liberada(req, filial))) {
        res.status(403).json({ message: 'Esta empresa não está liberada para você (Parâmetros &gt; Colaboradores &gt; Liberação de filial).' });
        return null;
    }
    const permitidas = await filiaisUsuario.permitidas(req);
    const base = (filial !== null ? ` AND p.FILIAL = ${filial}` : '') + (await visibilidade.condicao(req, 'p', { proprias: true }));
    const todas = helper.ehSupervisor(req.supervisor) || req.restrito || (await helper.verificarPermissao('400.12', req.userId));
    return { hoje, ini, fim, filial, base, semEmpresa: Array.isArray(permitidas) && !permitidas.length, soProprias: !todas };
}

module.exports = {
    n, r1, r2, p2, iso, dataValida, variacao, textoData, pub, consultar, periodoAnterior, filtros,
    DATA_OK, INICIADA, RODANDO, PAUSADA, ATRASADA, OPERACAO_FINALIZADA, OPERACAO_RODANDO, SITUACAO_EFETIVA, CLASSE_OPERACAO, SEGUNDOS_PREVISTOS, DETALHES,
};
