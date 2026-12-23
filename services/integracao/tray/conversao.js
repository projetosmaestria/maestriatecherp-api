const documentos = require('../../../utils/documentos');

/*
 * Tray — leitura do pedido da loja (GET /orders/:id/complete, conteúdo de { Order: {...} }) para a importação (pedidos.js).
 * Tudo PURO. As listas da Tray vêm "embrulhadas" (ProductsSold: [{ ProductsSold: {...} }]) e os números, em texto.
 *
 * Campos usados (os mesmos do desktop, uIntegracaoTray.pas getListaPedidosOrcamentos):
 *   id, status (ou OrderStatus.status), date, hour, modified, shipment, shipment_value, taxes, discount, total,
 *   payment_method, installment, point_sale, partner_id, external_code, store_note, estimated_delivery_date
 *   MlOrder.shipping_mode e MarketplaceOrder.marketplace_order_id
 *   Customer { name, company_name, cpf, cnpj, rg, state_inscription, email, gender, birth_date, phone, cellphone, address, number,
 *     complement, neighborhood, city, state, zip_code, CustomerAddresses[] { type 0 cobrança, 1 entrega } }
 *   ProductsSold[] { product_id, variant_id, reference, ean, name, price, quantity }
 *
 * Situação na loja → SAX (decisão 6): as escolhidas na configuração. "Viram pedido" → aprovado (AI); "viram orçamento" →
 * em aberto (EA), aprovado quando a loja muda para uma situação de pedido. Cancelado: decisão 7.
 */

const texto = (v) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v)).replace(/\s+/g, ' ').trim();

/** Número da loja: 10.5, "10.50" ou "1.234,56". */
function n(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const t = texto(v).replace(/[^\d,.-]/g, '');
    return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) || 0;
}
const r2 = (v) => Math.round((n(v) + Number.EPSILON) * 100) / 100;

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

/** Tira o embrulho das listas da Tray: [{ Nome: {...} }] ou { Nome: {...} } → [{...}]. */
function lista(v, nome) {
    const itens = Array.isArray(v) ? v : (v && typeof v === 'object' ? [v] : []);
    return itens.map((x) => (x && typeof x === 'object' && x[nome] && typeof x[nome] === 'object' ? x[nome] : x)).filter((x) => x && typeof x === 'object');
}

/** O pedido dentro de { Order: {...} }. */
const abrir = (json) => (json && json.Order && typeof json.Order === 'object' ? json.Order : json);

/** Identificador do pedido na loja, em texto. */
const idPedido = (pedido) => texto(pedido && pedido.id).slice(0, 40);

/** Situação do pedido na loja, como a loja escreve (a coluna STATUS_LOJA guarda até 60 caracteres). */
const statusLoja = (pedido) => (texto(pedido && pedido.status) || texto(pedido && pedido.OrderStatus && pedido.OrderStatus.status)).slice(0, 60);
const modificado = (pedido) => texto(pedido && pedido.modified).slice(0, 20);

const cancelada = (status) => /cancelad|estornad|devolvid/i.test(texto(status));

/** 'pago' | 'aguardando' | 'cancelado' | 'outra', pelas situações escolhidas na configuração. */
function situacaoDaLoja(pedido, conf) {
    const s = statusLoja(pedido).toUpperCase();
    const esta = (l) => (l || []).some((x) => texto(x).toUpperCase() === s);
    if (s && esta(conf.statusPedido)) return 'pago';
    if (s && esta(conf.statusOrcamento)) return 'aguardando';
    return cancelada(s) ? 'cancelado' : 'outra';
}

/** Situação SAX para o pedido novo: AI (aprovado), EA (orçamento) ou null (não entra). */
function situacaoSax(situacao) {
    return { pago: 'AI', aguardando: 'EA' }[situacao] || null;
}

/** CPF/CNPJ do pedido; '' quando não há documento válido. */
function documentoDoPedido(pedido) {
    const c = (pedido && pedido.Customer) || {};
    const candidatos = [c.cnpj, c.cpf];
    for (const v of candidatos) {
        const d = documentos.limpar(v);
        if (d && !/^0+$/.test(d) && documentos.valido(d)) return { documento: d };
    }
    const informado = candidatos.map((v) => documentos.limpar(v)).find((d) => d && !/^0+$/.test(d)) || '';
    return { documento: '', invalido: informado };
}

function endereco(a) {
    if (!a || typeof a !== 'object') return null;
    const cep = texto(a.zip_code).replace(/\D/g, '');
    const uf = texto(a.state).toUpperCase().slice(0, 2);
    return {
        endereco: texto(a.address).slice(0, 100), numero: texto(a.number).slice(0, 10), complemento: texto(a.complement).slice(0, 255),
        bairro: texto(a.neighborhood).slice(0, 100), cidade: texto(a.city).slice(0, 50), estado: UFS.includes(uf) ? uf : '',
        cep: cep.length === 8 && !/^0+$/.test(cep) ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '',
    };
}

/** Endereço de entrega (o do tipo 1); sem CEP nele, o do cadastro do cliente. */
function entrega(pedido) {
    const c = (pedido && pedido.Customer) || {};
    const e = endereco(lista(c.CustomerAddresses, 'CustomerAddress').find((a) => texto(a.type) === '1'));
    if (e && e.cep) return e;
    const p = endereco(c);
    return p && p.cep ? p : (e || p || {});
}

/** Telefone no formato do SAX; vazio quando não há número. */
function telefone(v) {
    let d = texto(v).replace(/\D/g, '');
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    if (/^0+$/.test(d)) return '';
    if (/^0800/.test(d) && d.length === 11) return `(${d.slice(0, 4)})${d.slice(4, 7)}-${d.slice(7)}`;
    if (d.length === 11) return `(${d.slice(0, 2)})${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)})${d.slice(2, 6)}-${d.slice(6)}`;
    return '';
}

/** Data/hora da loja ("aaaa-mm-dd", com ou sem hora, ou "dd/mm/aaaa") em "AAAA-MM-DD HH:MM:SS", ou null. */
function dataLoja(v) {
    const t = texto(v);
    const br = t.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2})(:\d{2})?)?/);
    if (br) return Number(br[2]) >= 1 && Number(br[2]) <= 12 && Number(br[1]) >= 1 && Number(br[1]) <= 31 && br[3] > '1900' ? `${br[3]}-${br[2]}-${br[1]} ${br[4] || '00:00'}${br[5] || ':00'}` : null;
    const iso = t.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(:\d{2})?)?/);
    return iso && iso[1] > '1900' ? `${iso[1]} ${iso[2] || '00:00'}${iso[3] || ':00'}` : null;
}

/** Data e hora do pedido (date + hour), ou null. */
function dataPedido(pedido) {
    const d = dataLoja(pedido && pedido.date);
    const hora = texto(pedido && pedido.hour).match(/(\d{2}:\d{2})(:\d{2})?$/);
    return d && hora && d.endsWith('00:00:00') ? `${d.slice(0, 10)} ${hora[1]}${hora[2] || ':00'}` : d;
}

function nomeCliente(pedido, pj) {
    const c = (pedido && pedido.Customer) || {};
    return (pj && texto(c.company_name)) || texto(c.name) || texto(c.company_name) || texto(c.nickname) || 'Cliente da loja';
}

/** Dados do cliente para procurar/cadastrar. O cadastro existente só recebe o que estiver vazio (decisão 9). */
function dadosCliente(pedido, documento) {
    const c = (pedido && pedido.Customer) || {};
    const doCliente = endereco(c);
    const e = doCliente && doCliente.cep ? doCliente : entrega(pedido);
    const pj = documento.length === 14;
    const nome = nomeCliente(pedido, pj);
    const fones = [telefone(c.cellphone), telefone(c.phone)].filter(Boolean);
    const celular = fones.find((f) => f.length === 14 && f[3] === ')') || '';
    const nascimento = (dataLoja(c.birth_date) || '').slice(0, 10);
    const ie = texto(c.state_inscription);
    return {
        nome: nome.slice(0, 100), apelido: ((pj && texto(c.name)) || nome).slice(0, 100), tipo: pj ? 'J' : 'F',
        doc: documentos.formatar(documento), rg: pj ? (/\d/.test(ie) ? ie.slice(0, 20) : 'ISENTO') : texto(c.rg).slice(0, 20), email: texto(c.email).slice(0, 100),
        telefone: fones.find((f) => f !== celular) || '', celular, sexo: pj ? '' : ({ 0: 'M', 1: 'F' }[texto(c.gender)] || ''), nascimento: pj ? '' : nascimento,
        endereco: e.endereco || '', numero: e.numero || '', complemento: e.complemento || '', bairro: e.bairro || '',
        cidade: e.cidade || '', estado: e.estado || '', cep: e.cep || '',
    };
}

const codigo = (v) => { const t = texto(v); return /^\d+$/.test(t) && Number(t) > 0 ? String(Number(t)) : ''; };

/** Itens: [{ posicao, produto_loja, variacao, referencia, ean, nome, quantidade, unitario }]. */
function itens(pedido) {
    return lista(pedido && pedido.ProductsSold, 'ProductsSold').map((i, k) => ({
        posicao: k + 1, produto_loja: codigo(i.product_id), variacao: codigo(i.variant_id), referencia: texto(i.reference).slice(0, 150), ean: texto(i.ean).slice(0, 50),
        nome: texto(i.name) || `Item ${k + 1}`, quantidade: n(i.quantity), unitario: r2(i.price),
    }));
}

/** Envio: no Mercado Livre vale o modo de envio dele (shipping_mode); nos outros, a forma de entrega (shipment). */
function envio(pedido) {
    const ml = lista(pedido && pedido.MlOrder, 'MlOrder')[0];
    const t = (texto(ml && ml.shipping_mode) || texto(pedido && pedido.shipment)).slice(0, 100);
    return { codigo: t, nome: t, valor: r2(pedido && pedido.shipment_value) };
}

/** Canal de venda (point_sale). */
const canal = (pedido) => ({ nome: texto(pedido && pedido.point_sale).slice(0, 100) });

/** Número do pedido no marketplace de origem. */
function numeroMarketplace(pedido) {
    const m = lista(pedido && pedido.MarketplaceOrder, 'MarketplaceOrder')[0];
    return (texto(m && m.marketplace_order_id) || texto(pedido && pedido.external_code)).slice(0, 50);
}

/** Forma de pagamento escrita pela loja (payment_method, ou a do primeiro pagamento). */
function formaPagamento(pedido) {
    const p = lista(pedido && pedido.Payment, 'Payment')[0];
    return (texto(pedido && pedido.payment_method) || texto(pedido && pedido.payment_form) || texto(p && p.method)).slice(0, 100);
}

const previsaoEntrega = (pedido) => (dataLoja(pedido && pedido.estimated_delivery_date) || '').slice(0, 10);

/** Observação do pedido, como o desktop: a anotação da loja e o canal com o parceiro. */
function observacao(pedido) {
    const c = canal(pedido);
    const parceiro = texto(pedido && pedido.partner_id);
    return [texto(pedido && pedido.store_note), c.nome ? `Afiliado:${c.nome}-${parceiro}` : '', `Pedido ${idPedido(pedido)} da Tray`].filter(Boolean).join(' ');
}

/** JSON resumido para a tela (com os códigos das ligações, para o usuário ligar ali mesmo). */
function resumo(pedido, { documento = '' } = {}) {
    const pagamento = require('./pagamento');
    const e = entrega(pedido);
    const c = pedido.Customer || {};
    return {
        id: idPedido(pedido), data: dataPedido(pedido), status: statusLoja(pedido), marketplace: numeroMarketplace(pedido),
        cliente: { nome: nomeCliente(pedido, documento.length === 14), documento: documento ? documentos.formatar(documento) : '', email: texto(c.email) },
        itens: itens(pedido).map((i) => ({ codigo: i.produto_loja, variacao: i.variacao, referencia: i.referencia, nome: i.nome, quantidade: i.quantidade, preco: i.unitario })),
        totais: pagamento.totais(pedido),
        pagamento: { forma: formaPagamento(pedido), parcelas: pagamento.numeroParcelas(pedido) },
        canal: canal(pedido),
        envio: envio(pedido),
        entrega: { cidade: e.cidade || '', estado: e.estado || '', cep: e.cep || '' },
    };
}

module.exports = {
    texto, n, lista, abrir, idPedido, statusLoja, modificado, cancelada, situacaoDaLoja, situacaoSax, documentoDoPedido, endereco, entrega, telefone, dataLoja, dataPedido,
    dadosCliente, itens, envio, canal, numeroMarketplace, formaPagamento, previsaoEntrega, observacao, resumo,
};
