const http = require('./http');
const config = require('./config');
const tipos = require('./tipos');
const leitor = require('./leitor_liberacoes');

/*
 * Conciliação marketplace — faturamento mensal do Mercado Livre (/billing/integration): as cobranças que o
 * Mercado Livre e o Mercado Pago fazem do vendedor (tarifas fora da venda, Full: armazenagem e coleta, publicidade,
 * notas de crédito). Entra em "Outros movimentos" (decisão 1). Documentação:
 * https://developers.mercadolivre.com.br/pt_br/relatorios-de-faturamento
 *
 *   await faturamento.periodos(acesso, { grupo: 'ML' })                       // [{ chave: '2026-10-01', situacao }]
 *   await faturamento.detalhes(acesso, { chave, grupo: 'ML' | 'MP' | 'FULL' }) // todas as páginas (from_id/last_id)
 *   faturamento.paraMovimentos(detalhes, { grupo, chave })                   // linhas para marketplace_movimento
 *
 * A documentação pede consumo sequencial e o resumo uma vez por dia; 206 = conteúdo parcial (http.js tenta de
 * novo) e 429 = bloqueio por IP. Os nomes dos campos do detalhe abaixo seguem a documentação; os que ela não
 * descreve por completo (id do detalhe, valor, data) têm alternativas e precisam ser conferidos numa resposta real.
 */

const LIMITE = 1000;
const MAX_PAGINAS = 200;

const base = (env) => `${config.ler(env).apiMercadoLivre}/billing/integration`;
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());

async function periodos(acesso, { grupo = 'ML', tipoDocumento = 'BILL', env = process.env } = {}) {
    const q = new URLSearchParams({ group: grupo, document_type: tipoDocumento, limit: '12', offset: '0' });
    const { dados } = await http.requisitar({ url: `${base(env)}/monthly/periods?${q}`, token: acesso });
    const lista = (dados && (dados.results || dados.periods)) || (Array.isArray(dados) ? dados : []);
    return lista.map((p) => ({ chave: texto(p.key || p.period_key), situacao: texto(p.period_status || p.status), inicio: p.period_date_from || null, fim: p.period_date_to || null }))
        .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.chave));
}

function caminhoDetalhes(grupo) {
    const g = String(grupo || 'ML').toUpperCase();
    if (g === 'FULL') return 'group/ML/full/details';
    if (g === 'FLEX') return 'group/ML/flex/details';
    if (g === 'MP') return 'group/MP/details';
    return 'group/ML/details';
}

/** Todas as páginas do detalhe do período (paginação por from_id = last_id da página anterior). */
async function detalhes(acesso, { chave, grupo = 'ML', env = process.env } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(chave || ''))) throw new Error('Período do faturamento inválido (use o primeiro dia do mês, AAAA-MM-DD).');
    const todos = [];
    let fromId = null;
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
        const q = new URLSearchParams({ limit: String(LIMITE) });
        if (fromId !== null) q.set('from_id', String(fromId));
        const { dados } = await http.requisitar({ url: `${base(env)}/periods/key/${chave}/${caminhoDetalhes(grupo)}?${q}`, token: acesso });
        const lista = (dados && dados.results) || [];
        todos.push(...lista);
        const ultimo = dados && (dados.last_id ?? (lista.length ? lista[lista.length - 1].detail_id ?? (lista[lista.length - 1].charge_info || {}).detail_id : null));
        if (lista.length < LIMITE || ultimo === null || ultimo === undefined || String(ultimo) === String(fromId)) break;
        fromId = ultimo;
    }
    return todos;
}

const primeiro = (...v) => v.find((x) => x !== undefined && x !== null && texto(x) !== '');

/** Detalhes do faturamento → linhas no mesmo formato do leitor de liberações (fonte FATURAMENTO). */
function paraMovimentos(lista, { grupo = 'ML', chave = '' } = {}) {
    return (lista || []).map((d, i) => {
        const ci = d.charge_info || {};
        const venda = (Array.isArray(d.sales_info) ? d.sales_info[0] : d.sales_info) || {};
        const envio = d.shipping_info || {};
        const doc = d.document_info || {};
        const valor = leitor.numero(primeiro(ci.detail_amount, ci.amount, d.amount, d.detail_amount, 0));
        const bonificacao = /BONIF|CREDIT/.test(texto(primeiro(ci.transaction_detail, ci.detail_type)).toUpperCase()) || valor < 0;
        const tipoCobranca = texto(primeiro(ci.detail_type, ci.type, d.type)).slice(0, 30);
        const subtipo = texto(primeiro(ci.detail_sub_type, ci.sub_type, ci.subtype)).slice(0, 30);
        const quando = leitor.data(primeiro(ci.creation_date_time, ci.date_created, d.date_created, `${chave}`));
        return {
            linha: i + 1,
            dados: d,
            detalheId: texto(primeiro(ci.detail_id, d.detail_id, d.id)),
            tipoRegistro: 'faturamento',
            descricao: texto(primeiro(ci.transaction_detail, tipoCobranca)).toLowerCase().slice(0, 60),
            tipo: tipos.tipoDoFaturamento({ grupo, tipo: tipoCobranca, subtipo, bonificacao }),
            dataLiberacao: quando ? quando.local : null,
            dataLiberacaoUtc: quando ? quando.utc : null,
            dataTransacao: null,
            dataAprovacao: null,
            pagamentoId: leitor.identificador(primeiro(venda.operation_id, venda.payment_id, '')),
            referenciaExterna: '',
            pedidoExterno: leitor.identificador(primeiro(venda.order_id, '')),
            carrinhoExterno: leitor.identificador(primeiro(envio.pack_id, venda.pack_id, '')),
            envioExterno: leitor.identificador(primeiro(envio.shipping_id, '')),
            modoEnvio: '', itemExterno: leitor.identificador(primeiro(d.item_id, (d.item_info || {}).item_id, '')), sku: '',
            meioPagamento: '', tipoMeioPagamento: '', parcelas: 0, moeda: 'BRL',
            // Cobrança: débito do vendedor (bonificação/nota de crédito: crédito)
            valorBruto: 0, valorVendedor: 0,
            valorCredito: valor < 0 ? Math.abs(valor) : 0,
            valorDebito: valor > 0 ? valor : 0,
            tarifaMarketplace: 0, tarifaParcelamento: 0, tarifaFrete: 0, impostos: 0, cupom: 0, cupomVendedor: 0,
            saldo: null,
            periodo: String(chave || '').slice(0, 10),
            cobrancaTipo: tipoCobranca,
            cobrancaSubtipo: subtipo,
            documentoExterno: texto(primeiro(doc.document_id, d.document_id, '')).slice(0, 40),
        };
    });
}

module.exports = { periodos, detalhes, paraMovimentos, caminhoDetalhes };
