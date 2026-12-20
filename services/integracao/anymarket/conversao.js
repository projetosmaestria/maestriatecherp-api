const documentos = require('../../../utils/documentos');

/*
 * AnyMarket — leitura do pedido (GET /v2/orders/{id}) para a importação (pedidos.js). Tudo PURO (testes em
 * test/integracao_anymarket/conversao.test.js).
 *
 * Campos usados (os do desktop, uIntegracaoAnyMarket.pas getPedidosAnyMarket):
 *   id, status, fulfillment, accountName, marketPlace, marketPlaceId, marketPlaceNumber, createdAt, paymentDate
 *   discount, freight, sellerFreight, interestValue, gross, total
 *   buyer { name, email, document, documentType, phone, cellPhone, companyStateTaxId }
 *   shipping { street, address, number, comment, neighborhood, city, state, zipCode, receiverName, promisedShippingTime }
 *   billingAddress { ...shipping, shipmentUserName, shipmentUserDocument, shipmentUserDocumentType }
 *   payments [{ method, value, installments }]
 *   items [{ product { id, title }, sku { id, partnerId, title }, amount, unit, gross, discount, total, listingType,
 *            shippings [{ shippingtype, shippingCarrierNormalized, shippingCarrierTypeNormalized }] }]
 *
 * Situação na AnyMarket → SAX (decisão 5 de docs/integracao_anymarket/decisoes.md):
 *   PENDING                 → orçamento (EA), com "Sincronizar orçamentos";
 *   PAID_WAITING_SHIP       → pedido aprovado (AI), com "Sincronizar pedidos" (ou EA com "pedidos pagos entram como
 *                             orçamento"); as duas opções valem juntas (o desktop usava uma ou outra);
 *   INVOICED, PAID_WAITING_DELIVERY, CONCLUDED com fulfillment (Full) e "Sincronizar pedidos Fulfillment" → AI, com o
 *                             aviso "faturar manualmente" (decisão 14);
 *   CANCELED                → cancela no SAX o que ainda não foi faturado (com "Sincronizar cancelados").
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const texto = (v) => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim();

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const STATUS = {
    PENDENTE: 'PENDING', PAGO: 'PAID_WAITING_SHIP', FATURADO: 'INVOICED', ENVIADO: 'PAID_WAITING_DELIVERY', CONCLUIDO: 'CONCLUDED', CANCELADO: 'CANCELED',
};
const NOMES_STATUS = {
    PENDING: 'Pendente', PAID_WAITING_SHIP: 'Pago', INVOICED: 'Faturado', PAID_WAITING_DELIVERY: 'Enviado', CONCLUDED: 'Concluído', CANCELED: 'Cancelado',
};
const STATUS_FULL = [STATUS.FATURADO, STATUS.ENVIADO, STATUS.CONCLUIDO];

/** Marketplace normalizado (MERCADO_LIVRE, SHOPEE, MAGAZINE_LUIZA...). */
const marketplace = (pedido) => texto(pedido && pedido.marketPlace).toUpperCase().replace(/[\s-]+/g, '_');
const ehMercadoLivre = (mp) => ['MERCADO_LIVRE', 'MERCADOLIVRE'].includes(String(mp || '').toUpperCase().replace(/[\s-]+/g, '_'));
const ehMagalu = (mp) => ['MAGALU', 'MAGAZINE_LUIZA'].includes(String(mp || '').toUpperCase().replace(/[\s-]+/g, '_'));
const ehShopee = (mp) => String(mp || '').toUpperCase() === 'SHOPEE';

/**
 * Data/hora da AnyMarket (ISO com fuso: 2026-12-19T13:00:00Z ou 2026-12-19T10:00:00-03:00) → "AAAA-MM-DD HH:MM:SS"
 * no horário de Brasília. Sem fuso, vale como horário de Brasília. Inválida → null.
 */
function dataBrasilia(v) {
    const t = texto(v);
    if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?/.test(t)) return null;
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(t)) return `${t.slice(0, 10)} ${t.slice(11, 19).padEnd(8, ':00').slice(0, 8)}`;
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) return null;
    const partes = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).formatToParts(d).map((p) => [p.type, p.value]));
    return `${partes.year}-${partes.month}-${partes.day} ${partes.hour === '24' ? '00' : partes.hour}:${partes.minute}:${partes.second}`;
}

/** Data/hora local "AAAA-MM-DD HH:MM:SS" → ISO com o fuso de Brasília (formato que a AnyMarket pede no retorno). */
function isoBrasilia(local) {
    const t = texto(local);
    if (!/^\d{4}-\d{2}-\d{2}/.test(t)) return null;
    const hora = /\d{2}:\d{2}:\d{2}/.test(t.slice(11)) ? t.slice(11, 19) : '00:00:00';
    return `${t.slice(0, 10)}T${hora}-03:00`;
}

/** Rateio de um valor nas bases (proporcional; a sobra de arredondamento fica no último com base). */
function ratear(valor, bases) {
    const total = bases.reduce((s, b) => s + Math.max(0, n(b)), 0);
    const v = r2(valor);
    if (!bases.length) return [];
    if (total <= 0 || !v) return bases.map((_, i) => (i === bases.length - 1 ? v : 0));
    let resto = v;
    let ultimo = -1;
    bases.forEach((b, i) => { if (n(b) > 0) ultimo = i; });
    return bases.map((b, i) => {
        if (i === ultimo) { const parte = resto; resto = 0; return r2(parte); }
        const parte = r2(v * (Math.max(0, n(b)) / total));
        resto = r2(resto - parte);
        return parte;
    });
}

/** Tipo de anúncio do pedido (calculado antes da busca do vendedor — decisão 8). */
function tipoAnuncio(pedido) {
    const itens = Array.isArray(pedido && pedido.items) ? pedido.items : [];
    const listing = texto((itens.find((i) => i && texto(i.listingType)) || {}).listingType).toLowerCase();
    if (!ehMercadoLivre(marketplace(pedido))) return 'TODOS';
    return listing === 'gold_pro' ? 'MERCADOLIVRE_PREMIUM' : 'MERCADOLIVRE_CLASSICO';
}

/**
 * Vendedor da lista da integração (vendedores_sax_anymarket): mesmo marketplace e o tipo de anúncio do pedido; sem ele,
 * o do marketplace com "Todos". Devolve a linha ({ vendedor, gerarParcela, preencherFrete... }) ou null.
 */
function escolherVendedor(lista, mp, tipo) {
    const alvo = String(mp || '').toUpperCase();
    const doMp = (lista || []).filter((v) => String(v.marketplace || '').toUpperCase().replace(/[\s-]+/g, '_') === alvo && Number(v.vendedor));
    return doMp.find((v) => v.tipoAnuncio === tipo) || doMp.find((v) => v.tipoAnuncio === 'TODOS') || null;
}

/** Códigos para procurar o intermediador, na ordem da decisão 7: marketPlace, marketPlaceId, accountName. */
function candidatosIntermediador(pedido) {
    return [...new Set([pedido && pedido.marketPlace, pedido && pedido.marketPlaceId, pedido && pedido.accountName].map(texto).filter(Boolean))];
}

/** Códigos da transportadora do pedido (1º envio do 1º item com envio), na ordem do desktop. */
function codigosTransportadora(pedido) {
    const itens = Array.isArray(pedido && pedido.items) ? pedido.items : [];
    const envio = itens.map((i) => (Array.isArray(i && i.shippings) ? i.shippings[0] : null)).find(Boolean) || {};
    return [...new Set([envio.shippingCarrierNormalized, envio.shippingCarrierTypeNormalized, envio.shippingtype].map(texto).filter((x) => x && x.toUpperCase() !== 'UNKNOWN'))];
}

/** Situação SAX para o pedido novo: AI, EA ou null (não entra). */
function situacaoSax(pedido, conf) {
    const st = texto(pedido && pedido.status).toUpperCase();
    if (pedido && pedido.fulfillment && STATUS_FULL.includes(st)) return conf.importarFulfillment ? 'AI' : null;
    if (st === STATUS.PAGO) return conf.importarPagos ? (conf.pagosComo === 'ORCAMENTO' ? 'EA' : 'AI') : null;
    if (st === STATUS.PENDENTE) return conf.importarPendentes ? 'EA' : null;
    return null;
}

const ehFull = (pedido) => !!(pedido && pedido.fulfillment);

/** CPF/CNPJ do comprador (ou do endereço de cobrança, com a opção do desktop); '' quando não há documento válido. */
function documentoDoPedido(pedido, conf = {}) {
    const b = (pedido && pedido.buyer) || {};
    const c = (pedido && pedido.billingAddress) || {};
    const candidatos = conf.nomeCobranca ? [c.shipmentUserDocument, b.document] : [b.document, c.shipmentUserDocument];
    for (const v of candidatos) {
        const d = documentos.limpar(v);
        if (d && d !== '0' && documentos.valido(d)) return { documento: d };
    }
    const informado = candidatos.map((v) => documentos.limpar(v)).find((d) => d && d !== '0') || '';
    return { documento: '', invalido: informado };
}

function endereco(a) {
    if (!a || typeof a !== 'object') return null;
    const cep = String(a.zipCode || '').replace(/\D/g, '');
    const uf = texto(a.state).toUpperCase().slice(0, 2);
    return {
        endereco: texto(a.street || a.address).slice(0, 100), numero: texto(a.number).slice(0, 10) || 'S/N', complemento: texto(a.comment).slice(0, 255),
        bairro: texto(a.neighborhood).slice(0, 100), cidade: texto(a.city).slice(0, 50), estado: UFS.includes(uf) ? uf : '',
        cep: cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '', referencia: texto(a.reference).slice(0, 255),
        nome: texto(a.receiverName || a.shipmentUserName),
    };
}

function telefone(v) {
    let d = String(v || '').replace(/\D/g, '');
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    if (/^0+$/.test(d)) return '';
    if (d.length === 11) return `(${d.slice(0, 2)})${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)})${d.slice(2, 6)}-${d.slice(6)}`;
    return '';
}

/**
 * Dados do cliente para procurar/cadastrar. O cadastro existente só recebe o que estiver vazio (decisão 6).
 * Nome e endereço do cadastro: do comprador e da entrega, ou do endereço de cobrança com as opções do desktop.
 */
function dadosCliente(pedido, documento, conf = {}) {
    const b = (pedido && pedido.buyer) || {};
    const cobranca = (pedido && pedido.billingAddress) || null;
    const usarCobranca = conf.enderecoCobranca && cobranca && texto(cobranca.zipCode);
    const e = endereco(usarCobranca ? cobranca : pedido && pedido.shipping) || {};
    const pj = documento.length === 14;
    const nomeCobranca = conf.nomeCobranca && cobranca ? texto(cobranca.shipmentUserName) : '';
    const nome = nomeCobranca || texto(b.name) || e.nome || 'Cliente da AnyMarket';
    const fone = telefone(b.phone);
    const celular = telefone(b.cellPhone) || (fone.length === 14 ? fone : '');
    const email = texto(b.email);
    return {
        nome: nome.slice(0, 100), apelido: nome.slice(0, 100), tipo: pj ? 'J' : 'F', doc: documentos.formatar(documento),
        // E-mail mascarado do marketplace (ex.: ...@mail.mercadolivre.com) não serve para o cadastro
        email: /@(mail\.)?(mercadolivre|mercadolibre|marketplace|anymarket)\./i.test(email) ? '' : email.slice(0, 100),
        telefone: fone && fone !== celular ? fone : '', celular,
        inscricao: pj ? texto(b.companyStateTaxId).slice(0, 20) : '',
        endereco: e.endereco || '', numero: e.numero || '', complemento: e.complemento || '', bairro: e.bairro || '',
        cidade: e.cidade || '', estado: e.estado || '', cep: e.cep || '',
    };
}

/**
 * Itens do pedido com o desconto (decisão 9): o do item + a diferença do desconto do cabeçalho rateada pelo líquido de
 * cada item (o desktop só rateava quando o item vinha sem desconto e jogava o saldo no último — errado na Shopee).
 * Devolve [{ posicao, sku_id, partner_id, produto_id, nome, quantidade, unitario, bruto, desconto, listing }].
 */
function itens(pedido) {
    const lista = (Array.isArray(pedido && pedido.items) ? pedido.items : []).filter((i) => i && typeof i === 'object');
    const base = lista.map((i, k) => {
        const quantidade = n(i.amount);
        const unitario = n(i.unit);
        const bruto = r2(n(i.gross) || quantidade * unitario);
        const sku = i.sku || {};
        const produto = i.product || {};
        return {
            posicao: k + 1, sku_id: texto(sku.id), partner_id: texto(sku.partnerId), produto_id: texto(produto.id),
            nome: texto(sku.title || produto.title) || `Item ${k + 1}`, quantidade, unitario, bruto,
            desconto: Math.min(bruto, r2(Math.abs(n(i.discount)))), listing: texto(i.listingType),
        };
    });
    const descontoItens = r2(base.reduce((s, i) => s + i.desconto, 0));
    const descontoPedido = r2(Math.abs(n(pedido && pedido.discount)));
    const diferenca = r2(descontoPedido - descontoItens);
    if (diferenca > 0.005 && base.length) {
        const partes = ratear(diferenca, base.map((i) => i.bruto - i.desconto));
        base.forEach((i, k) => { i.desconto = r2(Math.min(i.bruto, i.desconto + partes[k])); });
    }
    return base;
}

/**
 * Totais do pedido. PREENCHER_FRETE = 'N' no vendedor (como o desktop): o frete vai só para as observações e sai do
 * total. Devolve { produtos, desconto, frete, frete_vendedor, outras_despesas, total, frete_fora }.
 */
function totais(pedido, { preencherFrete = true } = {}) {
    const lista = itens(pedido);
    const produtos = r2(lista.reduce((s, i) => s + i.bruto, 0));
    const desconto = r2(lista.reduce((s, i) => s + i.desconto, 0));
    const frete = r2(n(pedido && pedido.freight));
    const outras = r2(n(pedido && pedido.interestValue));
    let total = r2(n(pedido && pedido.total)) || r2(produtos - desconto + frete + outras);
    let freteFora = 0;
    let freteGravado = frete;
    if (!preencherFrete && frete > 0) { freteFora = frete; total = r2(total - frete); freteGravado = 0; }
    return { produtos, desconto, frete: freteGravado, frete_vendedor: r2(n(pedido && pedido.sellerFreight)), outras_despesas: outras, total, frete_fora: freteFora };
}

/** Soma dias a uma data "AAAA-MM-DD" (meio-dia, sem efeito de fuso). */
function somaDias(data, dias) {
    const d = new Date(`${String(data).slice(0, 10)}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
}
function somaMeses(data, meses) {
    const [a, m, d] = String(data).slice(0, 10).split('-').map(Number);
    const alvo = new Date(Date.UTC(a, m - 1 + meses, 1, 12));
    const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0, 12)).getUTCDate();
    alvo.setUTCDate(Math.min(d, ultimoDia));
    return alvo.toISOString().slice(0, 10);
}

/**
 * Parcelas como o desktop: "Todas as parcelas" (vendedor) usa payments[0].installments, senão uma; uma parcela vence
 * em hoje + dias da 1ª parcela da forma de pagamento; várias, mês a mês; a menor parcela é a primeira.
 */
function parcelas(pedido, total, { todas = false, hoje, diasPrimeira = 0 } = {}) {
    const pg = Array.isArray(pedido && pedido.payments) && pedido.payments.length ? pedido.payments[0] : null;
    const q = todas ? Math.max(1, Math.min(99, parseInt(pg && pg.installments, 10) || 1)) : 1;
    const v = r2(total);
    if (q === 1) return [{ parcela: 1, valor: v, vencimento: somaDias(hoje, Math.max(0, n(diasPrimeira))) }];
    const cada = r2(v / q);
    return Array.from({ length: q }, (_, i) => ({
        parcela: i + 1, valor: i === 0 ? r2(v - cada * (q - 1)) : cada, vencimento: somaMeses(hoje, i + 1),
    }));
}

/** Previsão de entrega (shipping.promisedShippingTime) em "AAAA-MM-DD" ou null. */
function previsaoEntrega(pedido) {
    const d = dataBrasilia(pedido && pedido.shipping && pedido.shipping.promisedShippingTime);
    return d ? d.slice(0, 10) : null;
}

/** Observação do pedido (como o desktop): conta / id e número no marketplace / marketplace. */
function observacao(pedido, { freteFora = 0 } = {}) {
    const partes = [`Pedido ${texto(pedido.id)} da AnyMarket`, texto(pedido.accountName), texto(pedido.marketPlaceId), texto(pedido.marketPlaceNumber), texto(pedido.marketPlace)].filter(Boolean);
    let obs = partes.join(' / ');
    if (freteFora > 0) obs = `Valor de Frete do Pedido: ${freteFora.toFixed(2).replace('.', ',')}\n${obs}`;
    return obs;
}

/** JSON resumido para a tela (sem e-mail nem telefone). */
function resumo(pedido, { documento = '' } = {}) {
    const e = endereco(pedido.shipping) || {};
    const t = totais(pedido);
    const pg = Array.isArray(pedido.payments) ? pedido.payments : [];
    return {
        id: Number(pedido.id) || null, status: texto(pedido.status), status_nome: NOMES_STATUS[texto(pedido.status)] || texto(pedido.status),
        marketplace: texto(pedido.marketPlace), conta: texto(pedido.accountName), numero_marketplace: texto(pedido.marketPlaceNumber),
        fulfillment: ehFull(pedido), criado_em: dataBrasilia(pedido.createdAt), pago_em: dataBrasilia(pedido.paymentDate),
        cliente: { nome: texto(pedido.buyer && pedido.buyer.name) || e.nome || '', documento: documento ? documentos.formatar(documento) : '' },
        itens: itens(pedido).map((i) => ({ sku: i.partner_id || i.sku_id, nome: i.nome, quantidade: i.quantidade, preco: i.unitario, desconto: i.desconto })),
        totais: { produtos: t.produtos, desconto: t.desconto, frete: r2(pedido.freight), outras_despesas: t.outras_despesas, total: r2(pedido.total) },
        pagamentos: pg.map((p) => ({ forma: texto(p.method || p.paymentMethodNormalized), parcelas: Number(p.installments) || 1, valor: r2(p.value) })),
        transportadora: codigosTransportadora(pedido)[0] || '',
        entrega: { cidade: e.cidade || '', estado: e.estado || '', cep: e.cep || '', previsao: previsaoEntrega(pedido) },
        tipo_anuncio: tipoAnuncio(pedido),
    };
}

module.exports = {
    STATUS, NOMES_STATUS, STATUS_FULL, marketplace, ehMercadoLivre, ehMagalu, ehShopee, ehFull, dataBrasilia, isoBrasilia, ratear, tipoAnuncio,
    escolherVendedor, candidatosIntermediador, codigosTransportadora, situacaoSax, documentoDoPedido, endereco, telefone, dadosCliente,
    itens, totais, somaDias, somaMeses, parcelas, previsaoEntrega, observacao, resumo,
};
