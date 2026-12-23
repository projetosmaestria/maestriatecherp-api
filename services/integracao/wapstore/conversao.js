const documentos = require('../../../utils/documentos');

/*
 * Wapstore — leitura do pedido da loja (item de `pedidos` em GET /orders e /orders/queue) para a importação (pedidos.js). Tudo PURO.
 *
 * Campos usados (os mesmos do desktop, uIntegracaoWapstore.pas getListaPedidosOrcamentos):
 *   numeroPedido, status { id, dataAlteracao | dataOcorrencia }, dataEmissao, previsaoEntrega, canal, parceiroCanal, canalLoja,
 *   valores { frete, descontoAdicional, descontoPromocao, descontoRevendedor, descontoBoleto, descontoCupom, juros, subtotal,
 *     totalPedido, total }
 *   cliente { cpfCnpj, nome, rgIe, sexo, nascimento, email, telefone, celular }
 *   entrega { cep, endereco, numero, bairro, complemento, cidade, uf }
 *   itens[] { id, sku, nome, quantidade, valor, tipo ('lista' = kit), idAtributoSimples, itens[] (do kit) }
 *   detalhes { seller { id, nome, cnpj } }, cupom { id, hash }, vendaInterna, promocao, frete { id, nome, transportadora }
 *   pagamento[] { gateway, quantidadeParcelas, valor, detalhes { referenciaPedido } }
 *
 * Situação na loja → SAX (decisão 5): as escolhidas na configuração. Pedido → aprovado (AI); orçamento → em aberto (EA),
 * aprovado quando a loja muda para a situação de pedido; cancelado → decisão 6.
 */

const texto = (v) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v)).replace(/\s+/g, ' ').trim();

/** Número da loja: 10.5, "10.50" ou "1.234,56". */
function n(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const t = texto(v).replace(/[^\d,.-]/g, '');
    return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) || 0;
}
const r2 = (v) => Math.round((n(v) + Number.EPSILON) * 100) / 100;
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const lista = (v) => (Array.isArray(v) ? v : (v && typeof v === 'object' ? [v] : [])).filter((x) => x && typeof x === 'object');
const codigo = (v) => { const t = texto(v); return /^\d{1,10}$/.test(t) && Number(t) > 0 ? String(Number(t)) : ''; };

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

/** Número do pedido na loja, em texto. */
const idPedido = (pedido) => texto(pedido && pedido.numeroPedido).slice(0, 40);
/** Código da situação do pedido na loja. */
const statusLoja = (pedido) => texto(obj(pedido && pedido.status).id).slice(0, 60);
const nomeStatus = (pedido) => texto(obj(pedido && pedido.status).nome || obj(pedido && pedido.status).descricao);
const modificado = (pedido) => { const s = obj(pedido && pedido.status); return texto(s.dataAlteracao || s.dataOcorrencia).slice(0, 20); };

/** 'pago' | 'aguardando' | 'cancelado' | 'outra', pelas situações escolhidas na configuração. */
function situacaoDaLoja(pedido, conf) {
    const s = Number(statusLoja(pedido)) || 0;
    if (!s) return 'outra';
    if (s === conf.statusPedido) return 'pago';
    if (s === conf.statusOrcamento) return 'aguardando';
    return s === conf.statusCancelado ? 'cancelado' : 'outra';
}

/** Situação SAX para o pedido novo: AI (aprovado), EA (orçamento) ou null (não entra). */
const situacaoSax = (situacao) => ({ pago: 'AI', aguardando: 'EA' }[situacao] || null);

/** CPF/CNPJ do pedido; '' quando não há documento válido. */
function documentoDoPedido(pedido) {
    const c = obj(pedido && pedido.cliente);
    let d = documentos.limpar(c.cpfCnpj);
    // CPF enviado como número perde os zeros da frente
    if (/^\d{8,10}$/.test(d)) d = d.padStart(11, '0');
    if (d && !/^0+$/.test(d) && documentos.valido(d)) return { documento: d };
    return { documento: '', invalido: d && !/^0+$/.test(d) ? d : '' };
}

/** Endereço de entrega (o pedido da loja só tem este). */
function entrega(pedido) {
    const a = obj(pedido && pedido.entrega);
    const cep = texto(a.cep).replace(/\D/g, '');
    const uf = texto(a.uf).toUpperCase().slice(0, 2);
    return {
        endereco: texto(a.endereco).slice(0, 100), numero: texto(a.numero).slice(0, 10), complemento: texto(a.complemento).slice(0, 255),
        bairro: texto(a.bairro).slice(0, 100), cidade: texto(a.cidade).slice(0, 50), estado: UFS.includes(uf) ? uf : '',
        cep: cep.length === 8 && !/^0+$/.test(cep) ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '',
    };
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
    const iso = br ? null : t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2})(:\d{2})?)?/);
    const [ano, mes, dia, hora, seg] = br ? [br[3], br[2], br[1], br[4], br[5]] : (iso ? iso.slice(1) : []);
    if (!ano || ano <= '1900' || !(Number(mes) >= 1 && Number(mes) <= 12) || !(Number(dia) >= 1 && Number(dia) <= 31)) return null;
    return `${ano}-${mes}-${dia} ${hora || '00:00'}${seg || ':00'}`;
}
const dataPedido = (pedido) => dataLoja(pedido && pedido.dataEmissao);
const previsaoEntrega = (pedido) => (dataLoja(pedido && pedido.previsaoEntrega) || '').slice(0, 10);

/** Dados do cliente para procurar/cadastrar. O cadastro existente só recebe o que estiver vazio (decisão 7). */
function dadosCliente(pedido, documento) {
    const c = obj(pedido && pedido.cliente);
    const e = entrega(pedido);
    const pj = documento.length === 14;
    const nome = texto(c.nome) || 'Cliente da loja';
    const fones = [telefone(c.celular), telefone(c.telefone)].filter(Boolean);
    const celular = fones.find((f) => f.length === 14 && f[3] === ')') || '';
    const rg = texto(c.rgIe);
    const rgUtil = rg && documentos.limpar(rg) !== documento && !/^0+$/.test(rg) ? rg.slice(0, 20) : '';
    const isento = pj && !/\d/.test(rgUtil);
    return {
        nome: nome.slice(0, 100), apelido: nome.slice(0, 100), tipo: pj ? 'J' : 'F', doc: documentos.formatar(documento),
        rg: isento ? 'ISENTO' : rgUtil, consumidor_final: !pj || isento, email: texto(c.email).slice(0, 100),
        telefone: fones.find((f) => f !== celular) || '', celular, sexo: pj ? '' : ({ M: 'M', F: 'F' }[texto(c.sexo).toUpperCase().slice(0, 1)] || ''),
        nascimento: pj ? '' : (dataLoja(c.nascimento) || '').slice(0, 10),
        endereco: e.endereco, numero: e.numero, complemento: e.complemento, bairro: e.bairro, cidade: e.cidade, estado: e.estado, cep: e.cep,
    };
}

const limparSku = (v) => texto(v).replace(/[\u0000-\u001f]/g, '').slice(0, 150);
const item = (i, posicao) => ({
    posicao, produto_loja: codigo(i.id), variacao: codigo(i.idAtributoSimples), sku: limparSku(i.sku), nome: texto(i.nome) || `Item ${posicao}`, quantidade: n(i.quantidade), unitario: r2(i.valor),
});

/**
 * Itens: [{ posicao (contada também nos itens do kit), produto_loja, variacao, sku, nome, quantidade, unitario, kit, filhos }]. Kit (tipo 'lista'): os filhos vêm com
 * quantidade e valor próprios. A quantidade deles é a do pedido todo (como o desktop usa), a não ser que a conta só feche
 * multiplicando pela quantidade de kits.
 */
function itens(pedido) {
    let posicao = 0;
    const ler = (i) => { posicao += 1; return item(i, posicao); };
    return lista(pedido && pedido.itens).map((i) => {
        const it = ler(i);
        const kit = texto(i.tipo).toLowerCase() === 'lista';
        let filhos = kit ? lista(i.itens).map(ler) : [];
        if (filhos.length && it.quantidade > 1) {
            const total = r2(it.quantidade * it.unitario);
            const soma = r2(filhos.reduce((s, f) => s + r2(f.quantidade * f.unitario), 0));
            if (Math.abs(soma - total) > 0.05 && Math.abs(r2(soma * it.quantidade) - total) <= 0.05 * it.quantidade) filhos = filhos.map((f) => ({ ...f, quantidade: f.quantidade * it.quantidade }));
        }
        return { ...it, kit, filhos };
    });
}

/** Envio: frete { id, nome, transportadora }. */
function envio(pedido) {
    const f = obj(pedido && pedido.frete);
    const id = codigo(f.id);
    return { codigo: id, nome: (texto(f.nome) || texto(f.transportadora) || (id ? `código ${id}` : '')).slice(0, 100), valor: r2(obj(pedido && pedido.valores).frete) };
}

/** Canal de venda, o parceiro dele e a loja do canal. */
const canal = (pedido) => ({
    nome: texto(pedido && pedido.canal).slice(0, 100), parceiro: texto(pedido && pedido.parceiroCanal).slice(0, 100), loja: texto(pedido && pedido.canalLoja).slice(0, 100),
});

/** De quem é a venda: o cupom (vendedor ligado ao cupom) ou o vendedor da loja. */
function vendedor(pedido) {
    const c = obj(pedido && pedido.cupom);
    const s = obj(obj(pedido && pedido.detalhes).seller);
    return { cupom: codigo(c.id), hash: texto(c.hash).slice(0, 100), seller: codigo(s.id), nome: texto(s.nome).slice(0, 100) };
}

const pagamentos = (pedido) => lista(pedido && pedido.pagamento);
/** Forma de pagamento da loja (gateway do primeiro pagamento). */
const formaPagamento = (pedido) => texto(obj(pagamentos(pedido)[0]).gateway).slice(0, 50);
const referenciaPagamento = (pedido) => texto(obj(obj(pagamentos(pedido)[0]).detalhes).referenciaPedido).slice(0, 50);

/** Observação do pedido, como o desktop: cupom, venda interna, promoção e detalhes, em JSON. */
function observacao(pedido) {
    const o = {};
    for (const k of ['cupom', 'vendaInterna', 'promocao', 'detalhes']) {
        const v = pedido && pedido[k];
        if (v !== undefined && v !== null && v !== '' && JSON.stringify(v) !== '{}' && JSON.stringify(v) !== '[]') o[k] = v;
    }
    return `Pedido ${idPedido(pedido)} da Wapstore${Object.keys(o).length ? ` ${JSON.stringify(o)}` : ''}`;
}

/** JSON resumido para a tela (com os códigos das ligações, para o usuário ligar ali mesmo). */
function resumo(pedido, { documento = '' } = {}) {
    const pagamento = require('./pagamento');
    const e = entrega(pedido);
    const c = obj(pedido && pedido.cliente);
    const paraTela = (i) => ({ posicao: i.posicao, codigo: i.produto_loja, variacao: i.variacao, sku: i.sku, nome: i.nome, quantidade: i.quantidade, preco: i.unitario });
    return {
        id: idPedido(pedido), data: dataPedido(pedido), status: statusLoja(pedido), status_nome: nomeStatus(pedido),
        cliente: { nome: texto(c.nome) || 'Cliente da loja', documento: documento ? documentos.formatar(documento) : '', email: texto(c.email) },
        itens: itens(pedido).map((i) => ({ ...paraTela(i), ...(i.kit ? { kit: true, itens: i.filhos.map(paraTela) } : {}) })),
        totais: pagamento.totais(pedido),
        pagamento: { forma: formaPagamento(pedido), parcelas: pagamento.numeroParcelas(pedido) },
        canal: canal(pedido), envio: envio(pedido), vendedor: vendedor(pedido),
        entrega: { cidade: e.cidade, estado: e.estado, cep: e.cep },
    };
}

module.exports = {
    texto, n, codigo, limparSku, idPedido, statusLoja, nomeStatus, modificado, situacaoDaLoja, situacaoSax, documentoDoPedido, entrega, telefone, dataLoja, dataPedido, previsaoEntrega,
    dadosCliente, itens, envio, canal, vendedor, pagamentos, formaPagamento, referenciaPagamento, observacao, resumo,
};
