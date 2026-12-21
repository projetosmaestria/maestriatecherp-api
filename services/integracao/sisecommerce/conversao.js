const documentos = require('../../../utils/documentos');
const pagamento = require('./pagamento');

/*
 * SIS eCommerce — leitura do pedido da loja (item de GET /pedidos) para a importação (pedidos.js). Tudo PURO.
 *
 * Campos usados (os mesmos do desktop, uIntegracaoSISeCommerce.pas getListaPedidosOrcamentos, mais o pagamento, que o
 * desktop não lia):
 *   id, data ("AAAA-MM-DD HH:MM:SS"), status_codigo, canal_venda_id, canal_venda_nome, marketplace_codigo_venda,
 *   codigo_cupom, codigo_vale_compra, totais { subtotal, descontos, envio, total }
 *   cliente { nome, sobrenome, apelido, cpf, cnpj, rg, email, telefone }
 *   endereco_entrega { cep, logradouro, numero, complemento, bairro, cidade, estado }
 *   itens [{ id, id_sku, sku, nome, qtd, valor_unitario, valor_total }]
 *   envio { forma_de_envio_id, forma_de_envio_nome }, pagamento (pagamento.js)
 *
 * Situação na loja → SAX (decisão 2): status igual ao "status dos pedidos" → pedido aprovado (AI); igual ao "status dos
 * orçamentos" → orçamento (EA); orçamento importado que aparece depois no status dos pedidos → aprovado no SAX.
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const texto = (v) => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim();

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

/** Identificador do pedido na loja (id), em texto. */
const idPedido = (pedido) => texto(pedido && pedido.id).slice(0, 40);

/** CPF/CNPJ do pedido; '' quando não há documento válido. */
function documentoDoPedido(pedido) {
    const c = (pedido && pedido.cliente) || {};
    const candidatos = [c.cpf, c.cnpj];
    for (const v of candidatos) {
        const d = documentos.limpar(v);
        if (d && d !== '0' && documentos.valido(d)) return { documento: d };
    }
    const informado = candidatos.map((v) => documentos.limpar(v)).find((d) => d && d !== '0') || '';
    return { documento: '', invalido: informado };
}

function endereco(a) {
    if (!a || typeof a !== 'object') return null;
    const cep = String(a.cep || '').replace(/\D/g, '');
    const uf = texto(a.estado).toUpperCase().slice(0, 2);
    return {
        endereco: texto(a.logradouro).slice(0, 100), numero: texto(a.numero).slice(0, 10), complemento: texto(a.complemento).slice(0, 255),
        bairro: texto(a.bairro).slice(0, 100), cidade: texto(a.cidade).slice(0, 50), estado: UFS.includes(uf) ? uf : '',
        cep: cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '', nome: texto(a.nome || a.destinatario),
    };
}

/** Telefone no formato do SAX; vazio quando não há número (o desktop gravava "(00)00000-0000"). */
function telefone(v) {
    let d = String(v || '').replace(/\D/g, '');
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    if (/^0+$/.test(d)) return '';
    if (/^0800/.test(d) && d.length === 11) return `(${d.slice(0, 4)})${d.slice(4, 7)}-${d.slice(7)}`;
    if (d.length === 11) return `(${d.slice(0, 2)})${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)})${d.slice(2, 6)}-${d.slice(6)}`;
    return '';
}

/** Dados do cliente para procurar/cadastrar. O cadastro existente só recebe o que estiver vazio (decisão 5). */
function dadosCliente(pedido, documento) {
    const c = (pedido && pedido.cliente) || {};
    const e = endereco(pedido && pedido.endereco_entrega) || {};
    const pj = documento.length === 14;
    const nome = [texto(c.nome), texto(c.sobrenome)].filter(Boolean).join(' ') || e.nome || 'Cliente da loja';
    const fone = telefone(c.telefone);
    const celular = telefone(c.celular) || (fone.length === 14 ? fone : '');
    const rg = texto(c.rg);
    return {
        nome: nome.slice(0, 100), apelido: (texto(c.apelido) || nome).slice(0, 100), tipo: pj ? 'J' : 'F',
        doc: documentos.formatar(documento), rg: rg || (pj ? 'ISENTO' : ''), email: texto(c.email).slice(0, 100),
        telefone: fone && fone !== celular ? fone : '', celular, sexo: '', nascimento: '',
        endereco: e.endereco || '', numero: e.numero || '', complemento: e.complemento || '', bairro: e.bairro || '',
        cidade: e.cidade || '', estado: e.estado || '', cep: e.cep || '',
    };
}

/**
 * Itens do pedido: [{ posicao, sku, id_loja, id_sku, nome, quantidade, unitario }]. O produto do SAX é achado pelo "sku"
 * (como o desktop: produto_sisecommerce_ids / padronizado_sisecommerce_ids). O desconto do pedido é rateado na gravação.
 */
function itens(pedido) {
    const lista = Array.isArray(pedido && pedido.itens) ? pedido.itens : [];
    return lista.filter((i) => i && typeof i === 'object').map((i, k) => {
        const quantidade = n(i.qtd ?? i.quantidade);
        const unitario = i.valor_unitario !== undefined ? r2(i.valor_unitario) : (quantidade ? r2(n(i.valor_total) / quantidade) : 0);
        return {
            posicao: k + 1, sku: texto(i.sku), id_loja: texto(i.id), id_sku: texto(i.id_sku), nome: texto(i.nome) || `Item ${k + 1}`, quantidade, unitario,
        };
    });
}

function envio(pedido) {
    const e = (pedido && pedido.envio) || {};
    return { codigo: Number(e.forma_de_envio_id) > 0 ? texto(e.forma_de_envio_id) : '', nome: texto(e.forma_de_envio_nome), valor: r2(pedido && pedido.totais && pedido.totais.envio) };
}

/** Canal de venda (marketplace) do pedido: define o intermediador, a filial e o centro de custo, como o desktop. */
function canal(pedido) {
    return { id: texto(pedido && pedido.canal_venda_id), nome: texto(pedido && pedido.canal_venda_nome) };
}

/** Código do cupom de desconto (define o vendedor, como o desktop). */
const cupom = (pedido) => texto(pedido && pedido.codigo_cupom);

/** Data/hora da loja ("AAAA-MM-DD HH:MM:SS") ou null. */
function dataLoja(v) {
    const m = String(v || '').match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(:\d{2})?)?/);
    return m ? `${m[1]} ${m[2] || '00:00'}${m[3] || ':00'}` : null;
}

/** Situação SAX para o pedido novo: AI (pedido aprovado), EA (orçamento) ou null (não entra). */
function situacaoSax(situacaoLoja) {
    if (situacaoLoja === 'pago') return 'AI';
    if (situacaoLoja === 'aguardando') return 'EA';
    return null;
}

/** Observação do pedido, com os códigos que o desktop gravava. */
function observacao(pedido) {
    const e = envio(pedido);
    const c = canal(pedido);
    return [
        `Pedido ${idPedido(pedido)} da SIS eCommerce${c.nome ? ` - canal: ${c.nome}` : ''}${e.nome ? ` - envio: ${e.nome}` : ''}`,
        texto(pedido.marketplace_codigo_venda) ? `Código da venda no marketplace: ${texto(pedido.marketplace_codigo_venda)}` : '',
        cupom(pedido) ? `Cupom: ${cupom(pedido)}` : '',
        texto(pedido.codigo_vale_compra) ? `Vale-compra: ${texto(pedido.codigo_vale_compra)}` : '',
    ].filter(Boolean).join('\n');
}

/** JSON resumido para a tela. */
function resumo(pedido, { documento = '', conf = null } = {}) {
    const e = endereco(pedido.endereco_entrega) || {};
    const c = pedido.cliente || {};
    return {
        id: idPedido(pedido), data: dataLoja(pedido.data), status: pagamento.codigoStatus(pedido),
        situacao: conf ? pagamento.situacaoDaLoja(pedido, conf) : null,
        cliente: { nome: [texto(c.nome), texto(c.sobrenome)].filter(Boolean).join(' '), documento: documento ? documentos.formatar(documento) : '', email: texto(c.email) },
        itens: itens(pedido).map((i) => ({ sku: i.sku, id_sku: i.id_sku, nome: i.nome, quantidade: i.quantidade, preco: i.unitario })),
        totais: pagamento.totais(pedido),
        pagamento: { forma: pagamento.codigoForma(pedido), forma_nome: pagamento.nomeForma(pedido), parcelas: pagamento.numeroParcelas(pedido) },
        canal: canal(pedido),
        marketplace_codigo_venda: texto(pedido.marketplace_codigo_venda),
        cupom: cupom(pedido),
        envio: envio(pedido),
        entrega: { cidade: e.cidade || '', estado: e.estado || '', cep: e.cep || '' },
    };
}

module.exports = { idPedido, documentoDoPedido, endereco, telefone, dadosCliente, itens, envio, canal, cupom, dataLoja, situacaoSax, observacao, resumo };
