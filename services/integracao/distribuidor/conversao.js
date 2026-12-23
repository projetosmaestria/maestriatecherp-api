const crypto = require('crypto');
const documentos = require('../../../utils/documentos');
const loja = require('../commerceplus/conversao');

/*
 * API Distribuidor — leitura do pedido do distribuidor (puro, sem banco). Um registro da lista é
 * { pedido, pedido_itens: { GRUPO: [item] }, pedido_cliente, pedido_endereco }.
 *
 * Diferenças em relação ao desktop (uIntegracaoDistribuidor.pas / uDistribuidor.pas):
 *   - todos os grupos de pedido_itens são lidos, inclusive os novos (o desktop conhecia 9 e, sem inversor, repetia itens);
 *   - "NULL" em texto vale vazio em todos os campos (o desktop só tratava o complemento);
 *   - CPF/CNPJ e e-mail são conferidos antes de gravar.
 */

const texto = (v) => { const t = String(v ?? '').replace(/\u0000/g, '').trim(); return /^null$/i.test(t) ? '' : t; };
const digitos = (v) => texto(v).replace(/\D/g, '');
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
/** Número do distribuidor: 12.5, "12.50" ou "1.234,56". */
function n(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const t = texto(v).replace(/[^\d.,-]/g, '');
    return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) || 0;
}
const objeto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const dados = (p) => objeto(p && p.pedido);

const idPedido = (p) => { const t = digitos(dados(p).id); return Number(t) > 0 ? String(Number(t)) : ''; };
const status = (p) => texto(dados(p).status).slice(0, 20);
const formaPagamento = (p) => Math.max(0, Math.trunc(n(dados(p).forma_pagamento)));
const emailVendedor = (p) => texto(dados(p).vendedor_email).toLowerCase().slice(0, 100);
const dataTexto = (v) => loja.dataLoja(texto(v));
const dataPedido = (p) => dataTexto(dados(p).data);
const frete = (p) => (/^FOB$/i.test(texto(dados(p).modalidade_frete)) ? 'F' : 'C');

/** Cancelado no distribuidor: motivo de cancelamento preenchido ou código de status da lista da configuração. */
function cancelado(p, conf = {}) {
    return !!texto(dados(p).motivo_cancelamento) || (!!status(p) && (conf.statusCancelados || []).includes(status(p)));
}

/** Itens de todos os grupos: [{ grupo, codigo (id_item), quantidade, unitario }]. */
function itens(p) {
    const grupos = p && p.pedido_itens;
    const listas = Array.isArray(grupos) ? [['', grupos]] : Object.entries(objeto(grupos));
    const saida = [];
    for (const [grupo, lista] of listas) {
        const linhas = Array.isArray(lista) ? lista : Object.values(objeto(lista)).filter((x) => x && typeof x === 'object');
        for (const i of linhas) if (i && typeof i === 'object') saida.push({ grupo: texto(grupo), codigo: texto(i.id_item), quantidade: n(i.quantidade), unitario: r2(n(i.valor)) });
    }
    return saida;
}

/** Itens + comissão + frete − desconto, para conferir com o total informado pelo distribuidor. */
function totais(p, { comComissao = true } = {}) {
    const d = dados(p);
    const produtos = r2(itens(p).reduce((s, i) => s + r2(i.quantidade * i.unitario), 0));
    const comissao = r2(Math.max(0, n(d.comissao_integrador)));
    const valorFrete = r2(Math.max(0, n(d.valor_frete)));
    const desconto = r2(Math.abs(n(d.valor_desconto)));
    return {
        produtos, comissao, frete: valorFrete, desconto, total: r2(n(d.valor_total)),
        calculado: r2(produtos + (comComissao ? comissao : 0) + valorFrete - desconto),
    };
}

function endereco(e) {
    const cep = digitos(e.cep);
    const ibge = digitos(e.cidade_codigo);
    return {
        endereco: texto(e.endereco).slice(0, 100), numero: texto(e.numero_endereco).slice(0, 10), complemento: texto(e.complemento).slice(0, 100),
        bairro: texto(e.bairro).slice(0, 100), cidade: texto(e.cidade_nome).slice(0, 50), estado: texto(e.uf_estado).toUpperCase().slice(0, 2),
        cep: cep.length === 8 && !/^0+$/.test(cep) ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '', ibge: ibge.length === 7 ? ibge : '',
    };
}

/** Endereço de entrega; sem a cidade nele, o do cliente (como o desktop). */
function entrega(p) {
    const e = objeto(p && p.pedido_endereco);
    const c = objeto(p && p.pedido_cliente);
    return Number(digitos(e.cidade_codigo)) > 0 ? endereco(e) : endereco(c);
}

/** { documento } válido, ou { documento: '', invalido }. */
function documentoDoPedido(p) {
    const d = documentos.limpar(texto(objeto(p && p.pedido_cliente).documento));
    if (d && documentos.valido(d)) return { documento: d };
    return { documento: '', invalido: d };
}

const nomeCliente = (p) => texto(objeto(p && p.pedido_cliente).nome).slice(0, 100);

/** Dados para procurar ou cadastrar o cliente (o cadastro existente só recebe o que estiver vazio). */
function dadosCliente(p, documento) {
    const c = objeto(p && p.pedido_cliente);
    const pj = documento.length === 14;
    const email = texto(c.email);
    return {
        nome: nomeCliente(p) || 'Cliente do distribuidor', apelido: nomeCliente(p) || 'Cliente do distribuidor', tipo: pj ? 'J' : 'F', doc: documentos.formatar(documento),
        rg: texto(c.rg).slice(0, 20), email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.slice(0, 100) : '',
        telefone: loja.telefone(texto(c.telefone)), celular: loja.telefone(texto(c.celular)), ...endereco(c),
    };
}

/** Integrador (revenda) do pedido: vira fornecedor e projeto. null quando o pedido não traz o CNPJ. */
function integrador(p) {
    const d = dados(p);
    const doc = documentos.limpar(texto(d.cnpj_empresa));
    if (!doc || /^0+$/.test(doc)) return null;
    const nome = texto(d.nome_empresa).slice(0, 100);
    const fantasia = texto(d.nome_fantasia_empresa).slice(0, 100);
    return { documento: doc, valido: documentos.valido(doc), nome: nome || fantasia, fantasia: fantasia || nome };
}

/** Só o que muda o pedido no SAX: comparar com a assinatura da importação diz se o distribuidor alterou o pedido. */
function assinatura(p) {
    const d = dados(p);
    const t = totais(p);
    const base = [
        itens(p).map((i) => [i.codigo, i.quantidade, i.unitario]).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
        [t.comissao, t.frete, t.desconto, t.total], formaPagamento(p), frete(p), emailVendedor(p), texto(d.observacoes),
        documentoDoPedido(p).documento, integrador(p) ? integrador(p).documento : '', entrega(p),
    ];
    return crypto.createHash('sha1').update(JSON.stringify(base)).digest('hex');
}

/** Resumo para a tela. */
function resumo(p, conf = {}) {
    const d = dados(p);
    const t = totais(p, { comComissao: !!conf.produtoComissao });
    const e = entrega(p);
    const { documento } = documentoDoPedido(p);
    const i = integrador(p);
    return {
        id: idPedido(p), data: dataPedido(p), status: status(p), cancelado: cancelado(p, conf), motivo_cancelamento: texto(d.motivo_cancelamento),
        descricao: texto(d.descricao_pedido), observacoes: texto(d.observacoes),
        cliente: { nome: nomeCliente(p), documento: documento ? documentos.formatar(documento) : '', email: texto(objeto(p && p.pedido_cliente).email) },
        integrador: i ? { nome: i.fantasia, documento: documentos.formatar(i.documento) } : null,
        vendedor_email: emailVendedor(p), forma_pagamento: formaPagamento(p), itens: itens(p), totais: t,
        entrega: { cidade: e.cidade, estado: e.estado, cep: e.cep },
    };
}

module.exports = {
    n, r2, texto, idPedido, status, formaPagamento, emailVendedor, dataTexto, dataPedido, frete, cancelado, itens, totais, endereco, entrega, documentoDoPedido, nomeCliente,
    dadosCliente, integrador, assinatura, resumo, dados,
};
