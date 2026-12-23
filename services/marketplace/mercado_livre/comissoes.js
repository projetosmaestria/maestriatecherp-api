const b = require('../../financeiro/baixa').banco;
const parametrosCliente = require('../../../utils/parametros_cliente');
const { TARIFAS_PEDIDO } = require('./tipos');

/*
 * Conciliação marketplace: conferência das tarifas do relatório com a comissão calculada do pedido.
 *
 * Parâmetro do sistema REGRAS_COMISSAO_MARKETPLACE ("Usa regras de comissão para conciliação marketplace"), lido em
 * uCadastroConciliacaoContaReceberMarketPlace.pas (validarLancamentosComissaoMarketplace). Com S, cada tarifa cobrada
 * no relatório é comparada com a comissão lançada para o pedido (comissao_marketplace: calculada pelas regras de
 * comissão ou lançada à mão no Gerenciador de comissões). Como no desktop, só entra o tipo de tarifa que veio no
 * relatório. Diferenças em relação ao desktop:
 *   - a web só avisa: não impede a baixa nem cria a comissão que falta;
 *   - a tolerância da conta também vale aqui (o desktop acusa até um centavo);
 *   - somam-se todos os lançamentos do tipo (o desktop lê só o primeiro), sem os cancelados nem os gravados pela
 *     conciliação por planilha do desktop (que já são o valor do relatório).
 */

const PARAMETRO = 'REGRAS_COMISSAO_MARKETPLACE';
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

// Tarifas do relatório (chaves de venda.despesas) e o tipo correspondente em comissao_marketplace.TIPO
const COMPARACOES = [
    { tipo: 'comissao', rotulo: 'Comissão', despesas: ['comissao', 'afiliados'], comissoes: ['PRODUTO'] },
    { tipo: 'frete', rotulo: 'Frete', despesas: ['frete'], comissoes: ['FRETE'] },
    { tipo: 'tarifa', rotulo: 'Tarifas', despesas: ['parcelamento', 'impostos', ...TARIFAS_PEDIDO.filter((t) => t !== 'afiliados')], comissoes: ['TARIFA'] },
    { tipo: 'desconto', rotulo: 'Desconto', despesas: ['cupom'], comissoes: ['DESCONTO', 'CUPOM'] },
];
// Devolvida, ignorada, sem pedido e outros créditos/débitos não têm tarifa de venda a conferir
const SITUACOES_CONFERIDAS = new Set(['CONCILIAVEL', 'DIFERENCA', 'VERIFICAR', 'JA_BAIXADA', 'CONCILIADA']);

const conferivel = (v) => Boolean(v && v.pedido && v.pedido.id && SITUACOES_CONFERIDAS.has(v.situacao));

/**
 * Compara as tarifas de uma venda com a comissão do pedido (função pura). calculadas: { TIPO: valor } do pedido.
 * → null quando não há o que conferir, ou { difere, itens: [{ tipo, rotulo, relatorio, calculado, diferenca, sem_lancamento, difere }] }
 */
function comparar(venda, calculadas = {}, tolerancia = 0) {
    if (!conferivel(venda)) return null;
    const tol = Math.max(0, r2(tolerancia));
    const itens = [];
    for (const c of COMPARACOES) {
        const relatorio = r2(c.despesas.reduce((s, d) => s + (Number((venda.despesas || {})[d]) || 0), 0));
        if (relatorio <= 0) continue;
        const lancados = c.comissoes.filter((t) => calculadas[t] !== undefined);
        const calculado = r2(lancados.reduce((s, t) => s + (Number(calculadas[t]) || 0), 0));
        const diferenca = r2(relatorio - calculado);
        itens.push({ tipo: c.tipo, rotulo: c.rotulo, relatorio, calculado, diferenca, sem_lancamento: !lancados.length, difere: !lancados.length || Math.abs(diferenca) > tol });
    }
    return itens.length ? { difere: itens.some((i) => i.difere), itens } : null;
}

/** O parâmetro está ligado? Base sem a coluna (script do desktop anterior a 16/10/2026) = não. */
async function ativo() {
    if (!(await parametrosCliente.colunasExistentes('parametros', [PARAMETRO])).length) return false;
    const [p] = await b.consultar(`SELECT ${PARAMETRO} AS valor FROM ${b.PRI()}.parametros LIMIT 1`);
    return String((p && p.valor) || 'N').toUpperCase() === 'S';
}

/** Comissão lançada por pedido e tipo: Map pedido → { TIPO: valor }. */
async function lancadas(pedidos) {
    const mapa = new Map();
    const ids = [...new Set(pedidos.map(Number).filter((n) => n > 0))];
    for (let i = 0; i < ids.length; i += 1000) {
        const linhas = await b.consultar(`SELECT PEDIDO_ID AS pedido, TIPO AS tipo, SUM(ABS(VALOR_COMISSAO)) AS valor
              FROM ${b.PRI()}.comissao_marketplace
             WHERE PEDIDO_ID IN (:ids) AND IFNULL(CONCILIACAO_FINANCEIRO_MKTP_ID, 0) = 0
               AND (DATA_CANCELAMENTO_COMISSAO IS NULL OR DATA_CANCELAMENTO_COMISSAO < '1900-01-01')
             GROUP BY PEDIDO_ID, TIPO`, { ids: ids.slice(i, i + 1000) });
        for (const l of linhas) {
            if (!mapa.has(Number(l.pedido))) mapa.set(Number(l.pedido), {});
            mapa.get(Number(l.pedido))[l.tipo] = r2(l.valor);
        }
    }
    return mapa;
}

/** Grava em cada venda conferível `comissoes` (ver comparar). Devolve se a conferência está ligada. */
async function conferir(vendas, tolerancia) {
    if (!(await ativo())) return false;
    const alvo = vendas.filter(conferivel);
    let porPedido;
    try {
        porPedido = await lancadas(alvo.map((v) => v.pedido.id));
    } catch (erro) {
        if (/doesn't exist/i.test(erro.message)) return false; // base sem as comissões de marketplace
        throw erro;
    }
    for (const v of alvo) v.comissoes = comparar(v, porPedido.get(Number(v.pedido.id)), tolerancia);
    return true;
}

module.exports = { PARAMETRO, COMPARACOES, comparar, ativo, lancadas, conferir };
