const { comum } = require('../vendas/painel_vendas');
const filiaisUsuario = require('../../utils/filiais_usuario');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const helper = require('../../utils/helper.util');

const { consultar, dataValida, iso, n, r2, P } = comum;

/*
 * CRM e BI > Financeiro > Cartões (SAX Web): análise dos lançamentos de cartão de crédito e débito (cartao_mvtos),
 * os mesmos de Financeiro > Movimentação > Movimento de cartões do desktop.
 *
 *   GET /analise_cartoes?data_inicial=&data_final=&data_base=lancamento|credito&filial=&conta=&cartao=
 *   GET /analise_cartoes/lancamentos?(mesmos filtros)&situacao=recebido|a_receber|atrasado&limit=&offset=
 *
 * Período pela data de lançamento (venda) ou pela data prevista de crédito. Em cada lançamento (uma parcela):
 *   - bruto: VALOR_BRUTO; líquido: VALOR_LIQ (sem ele, o bruto menos a taxa do lançamento); taxa (R$): bruto − líquido
 *     (a coluna JUROS é a taxa em %, não um valor);
 *   - recebido: baixado (conciliado no extrato); a receber: não baixado com crédito previsto a partir de hoje;
 *     atrasado: não baixado com crédito previsto antes de hoje (a operadora não pagou ou falta conciliar);
 *   - comparação com o mesmo período um mês antes; 12 meses até o fim do período;
 *   - por cartão (nome do cartão na conta), por conta, crédito × débito;
 *   - agenda (sem o período): o que falta receber nas próximas 8 semanas e os atrasados por faixa de dias.
 *
 * Acesso: 158.01 (Movimento de cartões > Consultar), as empresas liberadas ao usuário (empresa da conta movimento;
 * usuario_filial). Supervisor e acesso restrito veem tudo.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de cartões &gt; 158 - Conciliar';
const fin = () => `${P()}_financeiro`;
const LIQUIDO = 'IFNULL(cm.VALOR_LIQ, cm.VALOR_BRUTO * (1 - cm.JUROS / 100))';
const RECEBIDO = "cm.BAIXADO = 'S'";
const ABERTO = "cm.BAIXADO = 'N'";
const FAIXAS = [['1_7', '1 a 7 dias', 1, 7], ['8_30', '8 a 30 dias', 8, 30], ['31_90', '31 a 90 dias', 31, 90], ['91', 'Mais de 90 dias', 91, null]];
const SEMANAS = 8;
const TIPOS = { C: 'Crédito', D: 'Débito' };

function mesAnterior(dataIso) {
    const [a, m, d] = dataIso.split('-').map(Number);
    // Último dia do mês vai para o último dia do mês anterior (30/09 → 31/08), para comparar meses inteiros
    if (d === new Date(a, m, 0).getDate()) return iso(new Date(a, m - 1, 0));
    return iso(new Date(a, m - 2, Math.min(d, new Date(a, m - 1, 0).getDate())));
}
const variacao = (a, b) => (b ? r2(((a - b) / Math.abs(b)) * 100) : null);
const somaDias = (dataIso, dias) => { const d = new Date(`${dataIso}T12:00:00`); d.setDate(d.getDate() + dias); return iso(d); };
const dataTexto = (v) => (v ? String(v instanceof Date ? iso(v) : v).slice(0, 10) : null);

/** Filtros comuns: permissão, período, empresa, conta e cartão. Devolve null quando já respondeu (403/422). */
async function filtros(req, res) {
    if (!(await helper.verificarPermissao('158.01', req.userId))) {
        res.status(403).json({ message: `Você não tem permissão para consultar o movimento de cartões.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Consultar (158.01)</small>` });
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
        res.status(403).json({ message: 'Esta empresa não está liberada para você (Cadastros &gt; Colaboradores &gt; Liberação de filial).' });
        return null;
    }
    const conta = /^\d+$/.test(String(q.conta || '')) ? Number(q.conta) : null;
    const cartao = String(q.cartao || '').trim().slice(0, 40);
    const permitidas = await filiaisUsuario.permitidas(req);

    const cond = ['1 = 1'];
    const valores = { hoje };
    if (filial !== null) cond.push(`m.FILIAL = ${filial}`);
    if (conta !== null) cond.push(`cm.CONTA = ${conta}`);
    if (cartao) { cond.push('c.NOME = :cartao'); valores.cartao = cartao; }
    return {
        hoje, ini, fim, filial, conta, cartao, valores,
        coluna: q.data_base === 'credito' ? 'cm.DATA_CREDITO' : 'cm.DATA_LANCAMENTO',
        dataBase: q.data_base === 'credito' ? 'credito' : 'lancamento',
        semEmpresa: Array.isArray(permitidas) && !permitidas.length,
        // Empresas liberadas e contas liberadas ao usuário (Contas do colaborador; supervisor: todas)
        base: cond.join(' AND ') + (await contasAcesso.condicaoCompleta(req, 'm')),
    };
}

const DE = () => `${fin()}.cartao_mvtos cm
    JOIN ${fin()}.ct_mvto m ON m.CODIGO = cm.CONTA
    LEFT JOIN ${fin()}.ct_cartao c ON c.CONTA = cm.CONTA AND c.CARTAO = cm.CARTAO`;

module.exports.painel = async function (req, res) {
    try {
        const f = await filtros(req, res);
        if (!f) return;
        const { hoje, ini, fim, coluna, base } = f;
        const doPeriodo = `${base} AND ${coluna} BETWEEN :ini AND :fim`;
        const somas = `
            IFNULL(SUM(cm.VALOR_BRUTO), 0) bruto, IFNULL(SUM(${LIQUIDO}), 0) liquido, COUNT(*) lancamentos,
            IFNULL(SUM(IF(${RECEBIDO}, ${LIQUIDO}, 0)), 0) recebido,
            IFNULL(SUM(IF(${ABERTO} AND cm.DATA_CREDITO >= :hoje, ${LIQUIDO}, 0)), 0) a_receber,
            IFNULL(SUM(IF(${ABERTO} AND cm.DATA_CREDITO < :hoje, ${LIQUIDO}, 0)), 0) atrasado,
            IFNULL(SUM(IF(c.TIPO_CAR = 'D', cm.VALOR_BRUTO, 0)), 0) debito,
            IFNULL(AVG(DATEDIFF(cm.DATA_CREDITO, cm.DATA_LANCAMENTO)), 0) prazo`;
        const iniAnt = mesAnterior(ini);
        const fimAnt = mesAnterior(fim);
        const fimMes = new Date(`${fim}T12:00:00`);
        const ini12 = iso(new Date(fimMes.getFullYear(), fimMes.getMonth() - 11, 1));
        const abertos = `${base} AND ${ABERTO} AND cm.DATA_CREDITO > '1900-01-01'`;
        const fimSemanas = somaDias(hoje, SEMANAS * 7 - 1);
        const v = f.valores;
        const agrupar = (id, nome, semNome) => consultar(`SELECT ${id} cs_id, MAX(IFNULL(NULLIF(TRIM(${nome}), ''), '${semNome}')) nome,
                SUM(cm.VALOR_BRUTO) bruto, SUM(${LIQUIDO}) liquido, SUM(IF(${ABERTO}, ${LIQUIDO}, 0)) pendente, COUNT(*) lancamentos
              FROM ${DE()} WHERE ${doPeriodo} GROUP BY cs_id ORDER BY bruto DESC LIMIT 12`, { ...v, ini, fim });

        const [[atual], [anterior], mensal, cartoes, contas, faixas, semanas, opcoes] = await Promise.all([
            consultar(`SELECT ${somas} FROM ${DE()} WHERE ${doPeriodo}`, { ...v, ini, fim }),
            consultar(`SELECT ${somas} FROM ${DE()} WHERE ${doPeriodo}`, { ...v, ini: iniAnt, fim: fimAnt }),
            consultar(`SELECT DATE_FORMAT(${coluna}, '%Y-%m') mes, IFNULL(SUM(cm.VALOR_BRUTO), 0) bruto, IFNULL(SUM(${LIQUIDO}), 0) liquido,
                              IFNULL(SUM(IF(${RECEBIDO}, ${LIQUIDO}, 0)), 0) recebido
                         FROM ${DE()} WHERE ${doPeriodo} GROUP BY mes`, { ...v, ini: ini12, fim }),
            agrupar("IFNULL(c.NOME, '')", 'c.NOME', 'Cartão não cadastrado'),
            agrupar('cm.CONTA', 'm.NOME', 'Conta sem nome'),
            consultar(`SELECT ${FAIXAS.map(([chave, , de, ate]) => {
                const c = `DATEDIFF(:hoje, cm.DATA_CREDITO) BETWEEN ${de} AND ${ate === null ? 999999 : ate}`;
                return `SUM(IF(${c}, ${LIQUIDO}, 0)) f_${chave}, SUM(IF(${c}, 1, 0)) q_${chave}`;
            }).join(', ')} FROM ${DE()} WHERE ${abertos} AND cm.DATA_CREDITO < :hoje`, v),
            consultar(`SELECT FLOOR(DATEDIFF(cm.DATA_CREDITO, :hoje) / 7) semana, SUM(${LIQUIDO}) valor, COUNT(*) lancamentos
                         FROM ${DE()} WHERE ${abertos} AND cm.DATA_CREDITO BETWEEN :hoje AND :fimSemanas
                        GROUP BY semana`, { ...v, fimSemanas }),
            // Contas e cartões oferecidos nos filtros: só os das empresas e contas liberadas
            consultar(`SELECT m.CODIGO conta, m.NOME conta_nome, m.FILIAL filial, c.NOME cartao, c.TIPO_CAR tipo
                         FROM ${fin()}.ct_cartao c JOIN ${fin()}.ct_mvto m ON m.CODIGO = c.CONTA
                        WHERE 1 = 1 ${await contasAcesso.condicaoCompleta(req, 'm')}
                        ORDER BY m.NOME, c.NOME`, {}),
        ]);

        const meses = [];
        for (let i = 0; i < 12; i++) {
            const d = new Date(fimMes.getFullYear(), fimMes.getMonth() - 11 + i, 1);
            const chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const l = mensal.find((x) => x.mes === chave) || {};
            meses.push({ mes: chave, bruto: r2(l.bruto), liquido: r2(l.liquido), taxas: r2(n(l.bruto) - n(l.liquido)), recebido: r2(l.recebido) });
        }
        const proximas = [];
        for (let i = 0; i < SEMANAS; i++) {
            const l = semanas.find((x) => n(x.semana) === i) || {};
            proximas.push({ inicio: somaDias(hoje, i * 7), fim: somaDias(hoje, i * 7 + 6), valor: r2(l.valor), lancamentos: n(l.lancamentos) });
        }
        const valor = (linha, campo) => (campo === 'taxas' ? r2(n(linha.bruto) - n(linha.liquido)) : r2(linha[campo]));
        const indicador = (campo) => ({ valor: valor(atual, campo), anterior: valor(anterior, campo), variacao: variacao(valor(atual, campo), valor(anterior, campo)) });
        const grupo = (lista) => lista.map((l) => ({
            id: typeof l.cs_id === 'number' ? l.cs_id : String(l.cs_id || ''), nome: String(l.nome || '').trim(), bruto: r2(l.bruto), liquido: r2(l.liquido),
            taxas: r2(n(l.bruto) - n(l.liquido)), taxa_media: n(l.bruto) ? r2(((n(l.bruto) - n(l.liquido)) / n(l.bruto)) * 100) : null,
            pendente: r2(l.pendente), lancamentos: n(l.lancamentos),
        }));
        const bruto = r2(atual.bruto);
        const debito = r2(atual.debito);
        const contasOpcoes = [];
        for (const o of opcoes) {
            if (!contasOpcoes.find((c) => c.codigo === n(o.conta))) contasOpcoes.push({ codigo: n(o.conta), nome: String(o.conta_nome || '').trim(), filial: n(o.filial) });
        }
        res.json({
            data_inicial: ini, data_final: fim, data_base: f.dataBase, hoje, comparado_com: { data_inicial: iniAnt, data_final: fimAnt },
            sem_empresa: f.semEmpresa,
            resumo: {
                bruto: indicador('bruto'), liquido: indicador('liquido'), taxas: indicador('taxas'), recebido: indicador('recebido'),
                a_receber: indicador('a_receber'), atrasado: indicador('atrasado'),
                lancamentos: n(atual.lancamentos), taxa_media: bruto ? r2(((bruto - r2(atual.liquido)) / bruto) * 100) : null,
                prazo_medio: atual.lancamentos ? Math.round(n(atual.prazo) * 10) / 10 : null,
            },
            tipos: [['C', bruto - debito], ['D', debito]].map(([t, b]) => ({ tipo: t, nome: TIPOS[t], bruto: r2(b) })),
            mensal: meses, cartoes: grupo(cartoes), contas: grupo(contas),
            atrasados: FAIXAS.map(([chave, nome]) => ({ chave, nome, valor: r2(faixas[0][`f_${chave}`]), lancamentos: n(faixas[0][`q_${chave}`]) })),
            proximas_semanas: proximas,
            opcoes: {
                contas: contasOpcoes,
                cartoes: [...new Set(opcoes.filter((o) => !f.conta || n(o.conta) === f.conta).map((o) => String(o.cartao || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
            },
        });
    } catch (erro) {
        console.error('Erro em analise_cartoes:', erro);
        res.status(500).json({ message: 'Erro ao montar a análise de cartões.' });
    }
};

const SITUACOES = {
    recebido: RECEBIDO,
    a_receber: `${ABERTO} AND cm.DATA_CREDITO >= :hoje`,
    atrasado: `${ABERTO} AND cm.DATA_CREDITO < :hoje`,
};
const ORDENS = {
    lancamento: 'cm.DATA_LANCAMENTO', credito: 'cm.DATA_CREDITO', conta: 'm.NOME', cartao: 'c.NOME', bruto: 'cm.VALOR_BRUTO', liquido: LIQUIDO,
};

/** Lançamentos do período (a tabela do painel e a exportação), com os totais dos filtros. */
module.exports.lancamentos = async function (req, res) {
    try {
        const f = await filtros(req, res);
        if (!f) return;
        const q = req.query;
        let where = `${f.base} AND ${f.coluna} BETWEEN :ini AND :fim`;
        if (SITUACOES[q.situacao]) where += ` AND ${SITUACOES[q.situacao]}`;
        const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 5000);
        const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
        const ordem = `${ORDENS[q.ordem] || f.coluna} ${q.direcao === 'asc' ? 'ASC' : 'DESC'}, cm.CODIGO DESC`;
        const v = { ...f.valores, ini: f.ini, fim: f.fim };
        const [linhas, [totais]] = await Promise.all([
            consultar(`SELECT cm.CODIGO codigo, cm.DATA_LANCAMENTO lancamento, cm.DATA_CREDITO credito, cm.CONTA conta, TRIM(m.NOME) conta_nome,
                              m.FILIAL filial, TRIM(c.NOME) cartao, c.TIPO_CAR tipo, cm.PARCELA parcela, cm.DOC_CARTAO nsu,
                              cm.AUTORIZACAO_CARTAO autorizacao, cm.VALOR_BRUTO bruto, ${LIQUIDO} liquido, cm.JUROS taxa, cm.BAIXADO baixado
                         FROM ${DE()} WHERE ${where} ORDER BY ${ordem} LIMIT ${limit} OFFSET ${offset}`, v),
            consultar(`SELECT COUNT(*) total, IFNULL(SUM(cm.VALOR_BRUTO), 0) bruto, IFNULL(SUM(${LIQUIDO}), 0) liquido FROM ${DE()} WHERE ${where}`, v),
        ]);
        res.json({
            total: n(totais.total), bruto: r2(totais.bruto), liquido: r2(totais.liquido), taxas: r2(n(totais.bruto) - n(totais.liquido)),
            data: linhas.map((l) => {
                const credito = dataTexto(l.credito);
                const situacao = l.baixado === 'S' ? 'recebido' : (credito && credito < f.hoje ? 'atrasado' : 'a_receber');
                return {
                    codigo: n(l.codigo), lancamento: dataTexto(l.lancamento), credito, conta: n(l.conta), conta_nome: l.conta_nome || '',
                    filial: n(l.filial), cartao: l.cartao || '', tipo: TIPOS[l.tipo] || '', parcela: n(l.parcela),
                    nsu: (l.nsu || '').trim(), autorizacao: (l.autorizacao || '').trim(),
                    bruto: r2(l.bruto), liquido: r2(l.liquido), taxas: r2(n(l.bruto) - n(l.liquido)), taxa: r2(l.taxa), situacao,
                };
            }),
        });
    } catch (erro) {
        console.error('Erro em analise_cartoes/lancamentos:', erro);
        res.status(500).json({ message: 'Erro ao listar os lançamentos de cartão.' });
    }
};
