const documentos = require('../../../utils/documentos');
const pagamento = require('./pagamento');

/*
 * Magento 2 — leitura do pedido da loja (formato do GET /V1/orders) para a importação (services/integracao/magento2/pedidos.js).
 * Tudo aqui é PURO (sem banco e sem rede), para os testes.
 *
 * Situação na loja → o que acontece no SAX (decisão do usuário, 19/11/2026):
 *   pago       (state processing/complete, ou total pago = total)         → pedido aprovado (cad_orca.SITUACAO AI)
 *   pendente   (new, pending_payment, payment_review, holded)             → orçamento (EA)
 *   cancelado  (state canceled; closed = estornado/devolvido na loja)     → cancela no SAX o que ainda não foi faturado
 * São as mesmas situações que o desktop gravava (EA para "pending", AI para "processing"/"aprovado_clearsale").
 *
 * CPF/CNPJ do cliente, nesta ordem (o desktop lia customer_taxvat e, sem ele, o atributo "cpf" do cliente):
 *   customer_taxvat → billing_address.vat_id → vat_id do endereço de entrega → taxvat do cliente → atributo configurável
 *   (integracao_magento2.ATRIBUTO_DOCUMENTO, padrão "cpf") nos custom_attributes do cliente.
 *
 * Itens: entram os produtos de verdade (simple, virtual, downloadable). O item "configurable" (grade) não entra: a variação
 * vendida é o item filho (simple), com o SKU da variação; preço e desconto vêm do pai quando o filho vem zerado (como o
 * desktop). O "bundle" (serviço padronizado) não entra: entram os filhos, marcados com o SKU do bundle; no bundle de preço
 * fixo (filhos zerados) o valor do pai é dividido entre os filhos pela quantidade.
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const texto = (v) => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim();
const semNulo = (v) => (/^null$/i.test(texto(v)) ? '' : texto(v));

const TIPOS_PRODUTO = ['simple', 'virtual', 'downloadable'];
const TIPOS_PAI = ['configurable', 'bundle', 'grouped'];

/** 'pago' | 'pendente' | 'cancelado' */
function situacaoDaLoja(pedido) {
    const estado = String(pedido && pedido.state || '').toLowerCase();
    const status = String(pedido && pedido.status || '').toLowerCase();
    if (estado === 'canceled' || estado === 'closed' || status === 'canceled' || status === 'closed') return 'cancelado';
    if (pagamento.pago(pedido)) return 'pago';
    return 'pendente';
}

/** Situação do cad_orca para a situação da loja (null = cancelado). */
const situacaoSax = (s) => ({ pago: 'AI', pendente: 'EA' }[s] || null);

function atributo(cliente, codigo) {
    const lista = cliente && Array.isArray(cliente.custom_attributes) ? cliente.custom_attributes : [];
    const a = lista.find((x) => x && String(x.attribute_code).toLowerCase() === String(codigo || '').toLowerCase());
    return a ? texto(a.value) : '';
}

function enderecoEntrega(pedido) {
    const ea = pedido && pedido.extension_attributes;
    const sa = ea && Array.isArray(ea.shipping_assignments) ? ea.shipping_assignments[0] : null;
    return (sa && sa.shipping && sa.shipping.address) || null;
}

/** CPF/CNPJ (só letras e números) e de onde veio; '' quando não há documento válido. */
function documentoDoPedido(pedido, clienteLoja = null, atributoDocumento = 'cpf') {
    const entrega = enderecoEntrega(pedido);
    const candidatos = [
        ['customer_taxvat', pedido && pedido.customer_taxvat],
        ['billing_address.vat_id', pedido && pedido.billing_address && pedido.billing_address.vat_id],
        ['shipping.vat_id', entrega && entrega.vat_id],
        ['cliente.taxvat', clienteLoja && clienteLoja.taxvat],
        [`atributo ${atributoDocumento || 'cpf'}`, atributo(clienteLoja, atributoDocumento || 'cpf')],
    ];
    for (const [origem, v] of candidatos) {
        const d = documentos.limpar(v);
        if (d && d !== '0' && documentos.valido(d)) return { documento: d, origem };
    }
    const informado = candidatos.map(([, v]) => documentos.limpar(v)).find((d) => d && d !== '0') || '';
    return { documento: '', origem: '', invalido: informado };
}

/** Endereço da loja → campos do SAX (street: 0 logradouro, 1 número, 2 complemento, 3 bairro — como o desktop). */
function endereco(a) {
    if (!a) return null;
    let linhas = Array.isArray(a.street) ? a.street : String(a.street || '').split(/\r?\n/);
    linhas = linhas.map(semNulo);
    const cep = String(a.postcode || '').replace(/\D/g, '');
    const uf = texto(a.region_code || (a.region && typeof a.region === 'object' ? a.region.region_code : '')).toUpperCase().slice(0, 2);
    return {
        endereco: (linhas[0] || '').slice(0, 100), numero: (linhas[1] || '').slice(0, 10), complemento: (linhas[2] || '').slice(0, 255),
        bairro: (linhas[3] || '').slice(0, 100), cidade: texto(a.city).slice(0, 50), estado: uf,
        cep: cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '', telefone: texto(a.telephone),
        nome: texto(`${a.firstname || ''} ${a.lastname || ''}`), empresa: texto(a.company),
    };
}

/** Telefone no formato do SAX ((41)99999-9999); vazio quando não há dígitos suficientes. */
function telefone(v) {
    let d = String(v || '').replace(/\D/g, '');
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    if (d.length === 11) return `(${d.slice(0, 2)})${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)})${d.slice(2, 6)}-${d.slice(6)}`;
    return '';
}

/** Dados do cliente para procurar/cadastrar (o cadastro existente só recebe o que estiver vazio). */
function dadosCliente(pedido, clienteLoja, documento) {
    const cobranca = endereco(pedido.billing_address) || {};
    const entrega = endereco(enderecoEntrega(pedido)) || cobranca;
    const pj = documento.length === 14;
    const pessoa = texto(`${pedido.customer_firstname || (clienteLoja && clienteLoja.firstname) || ''} ${pedido.customer_lastname || (clienteLoja && clienteLoja.lastname) || ''}`)
        || cobranca.nome || entrega.nome;
    const nome = (pj && (cobranca.empresa || entrega.empresa)) || pessoa || 'Cliente da loja';
    const fone = telefone(cobranca.telefone || entrega.telefone);
    const celular = fone.length === 14 ? fone : '';
    const end = cobranca.endereco ? cobranca : entrega;
    return {
        nome: nome.slice(0, 100), apelido: (pj ? (pessoa || nome) : nome).slice(0, 100), tipo: pj ? 'J' : 'F',
        doc: documentos.formatar(documento), email: texto(pedido.customer_email || (clienteLoja && clienteLoja.email)).slice(0, 100),
        telefone: celular ? '' : fone, celular,
        endereco: end.endereco || '', numero: end.numero || '', complemento: end.complemento || '', bairro: end.bairro || '',
        cidade: end.cidade || '', estado: end.estado || '', cep: end.cep || '',
        visitante: !Number(pedido.customer_id) || Number(pedido.customer_is_guest) === 1,
    };
}

/** Itens do pedido para o SAX: [{ sku, nome, quantidade, unitario, desconto, bundle, item_id }]. */
function itens(pedido) {
    const todos = Array.isArray(pedido && pedido.items) ? pedido.items : [];
    const porId = new Map(todos.map((i) => [Number(i.item_id), i]));
    const pai = (i) => (i.parent_item && typeof i.parent_item === 'object' ? i.parent_item : porId.get(Number(i.parent_item_id))) || null;
    const lista = [];
    for (const i of todos) {
        const tipo = String(i.product_type || 'simple').toLowerCase();
        if (TIPOS_PAI.includes(tipo) || !TIPOS_PRODUTO.includes(tipo)) continue;
        const p = pai(i);
        const tipoPai = p ? String(p.product_type || '').toLowerCase() : '';
        const quantidade = n(i.qty_ordered) || (p ? n(p.qty_ordered) : 0);
        let unitario = n(i.price);
        let desconto = n(i.discount_amount);
        if (tipoPai === 'configurable') {
            if (!unitario) unitario = n(p.price);
            if (!desconto) desconto = n(p.discount_amount);
        }
        lista.push({
            item_id: Number(i.item_id) || null, sku: texto(i.sku), nome: texto(i.name), quantidade, unitario: r2(unitario), desconto: r2(desconto),
            bundle: tipoPai === 'bundle' ? { sku: texto(p.sku), item_id: Number(p.item_id) || null, nome: texto(p.name) } : null,
            _pai: tipoPai === 'bundle' ? p : null,
        });
    }
    // Bundle de preço fixo: os filhos vêm zerados; o valor do pai é dividido entre eles pela quantidade
    const bundles = [...new Set(lista.filter((x) => x._pai).map((x) => x._pai))];
    for (const b of bundles) {
        const filhos = lista.filter((x) => x._pai === b);
        if (filhos.some((x) => x.unitario > 0)) continue;
        const valor = r2(n(b.row_total) || n(b.price) * n(b.qty_ordered));
        const desc = r2(b.discount_amount);
        const qtd = filhos.reduce((s, x) => s + x.quantidade, 0) || 1;
        let restoV = valor; let restoD = desc;
        filhos.forEach((f, k) => {
            const ultimo = k === filhos.length - 1;
            const parteV = ultimo ? restoV : r2(valor * (f.quantidade / qtd));
            const parteD = ultimo ? restoD : r2(desc * (f.quantidade / qtd));
            restoV = r2(restoV - parteV); restoD = r2(restoD - parteD);
            f.unitario = f.quantidade ? Math.round((parteV / f.quantidade) * 1e7) / 1e7 : 0;
            f.desconto = parteD;
        });
    }
    lista.forEach((x) => { delete x._pai; });
    return lista;
}

/** Frete da loja: valor, método (código usado para achar a transportadora) e descrição. */
function frete(pedido) {
    const ea = pedido && pedido.extension_attributes;
    const sa = ea && Array.isArray(ea.shipping_assignments) ? ea.shipping_assignments[0] : null;
    return {
        valor: r2(pedido && pedido.shipping_amount), metodo: texto(sa && sa.shipping && sa.shipping.method) || texto(pedido && pedido.shipping_method),
        descricao: texto(pedido && pedido.shipping_description),
    };
}

/** Nomes para comparar com o de-para de vendedores (store_name com quebras de linha, como o desktop, e o store_id). */
function chavesDaLoja(pedido) {
    const nome = String(pedido && pedido.store_name || '');
    return [...new Set([nome.replace(/\n/g, ' ').trim(), ...nome.split('\n').map((x) => x.trim()), String(pedido && pedido.store_id || '')].filter(Boolean))];
}

/** Data/hora da loja ("AAAA-MM-DD HH:MM:SS", UTC) ou null. */
const dataLoja = (v) => (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(String(v || '')) ? String(v).slice(0, 19).replace('T', ' ') : null);

/** JSON resumido para a tela (o que o usuário precisa para entender a pendência). */
function resumo(pedido, { documento = '' } = {}) {
    const entrega = endereco(enderecoEntrega(pedido)) || {};
    const t = pagamento.totais(pedido);
    const pg = pedido.payment || {};
    return {
        increment_id: texto(pedido.increment_id), entity_id: Number(pedido.entity_id) || null, criado_em: dataLoja(pedido.created_at), alterado_em: dataLoja(pedido.updated_at),
        state: texto(pedido.state), status: texto(pedido.status), loja: chavesDaLoja(pedido)[0] || '', store_id: Number(pedido.store_id) || null,
        cliente: {
            nome: texto(`${pedido.customer_firstname || ''} ${pedido.customer_lastname || ''}`) || (endereco(pedido.billing_address) || {}).nome || '',
            documento: documento ? documentos.formatar(documento) : '', email: texto(pedido.customer_email), visitante: !Number(pedido.customer_id),
        },
        itens: (Array.isArray(pedido.items) ? pedido.items : []).map((i) => ({
            sku: texto(i.sku), nome: texto(i.name), tipo: texto(i.product_type), quantidade: n(i.qty_ordered), preco: r2(i.price), desconto: r2(i.discount_amount),
            pai: i.parent_item_id ? Number(i.parent_item_id) : null, item_id: Number(i.item_id) || null,
        })),
        totais: t,
        pagamento: { metodo: texto(pg.method), parcelas: pagamento.numeroParcelas(pg), pago: n(pedido.total_paid ?? pg.amount_paid) },
        frete: frete(pedido),
        entrega: { cidade: entrega.cidade || '', estado: entrega.estado || '', cep: entrega.cep || '' },
    };
}

module.exports = {
    situacaoDaLoja, situacaoSax, documentoDoPedido, endereco, enderecoEntrega, telefone, dadosCliente, itens, frete, chavesDaLoja, dataLoja, resumo,
    TIPOS_PRODUTO, TIPOS_PAI,
};
