const documentos = require('../../../utils/documentos');
const pagamento = require('./pagamento');

/*
 * Loja Integrada — leitura do pedido da loja (GET /v1/pedido/{numero}) para a importação (pedidos.js). Tudo PURO.
 *
 * Campos usados (os mesmos do desktop, uIntegracaoLojaIntegrada.pas getListaPedidosOrcamentos, mais o e-mail e o
 * pagamento, que o desktop não lia):
 *   numero, data_criacao, data_modificacao, situacao { codigo, nome, aprovado, cancelado }
 *   valor_subtotal, valor_envio, valor_desconto, valor_total, cupom_desconto { codigo }
 *   cliente { nome, razao_social, cpf, cnpj, email, sexo, data_nascimento, telefone_principal, telefone_celular }
 *   endereco_entrega { nome, cep, endereco, numero, complemento, bairro, cidade, estado, referencia, cpf, cnpj }
 *   itens [{ produto (URI /api/v1/produto/<id>), sku, nome, quantidade, preco_venda, preco_cheio }]
 *   envios [{ id, prazo, objeto, forma_envio { code, nome } }], pagamentos [...] (pagamento.js)
 *
 * Situação na loja → SAX (decisão 2 de docs/integracao_lojaintegrada/decisoes.md):
 *   pago (aprovado; pedido_pago, em separação, enviado...) → pedido aprovado (AI) — ou orçamento (EA) com a opção do
 *                desktop "pedidos pagos entram como orçamento" (SINCRONIZAR_PEDIDOS_ORCAMENTOS = ORCAMENTO);
 *   aguardando_pagamento e pagamento_em_analise          → orçamento (EA);
 *   cancelado (pedido_cancelado, devolvido...)           → cancela no SAX o que ainda não foi faturado (opção do desktop
 *                SINCRONIZAR_CANCELADOS, que o desktop não lia).
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const texto = (v) => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim();

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

/** Id do produto da loja no item: o trecho final da URI "produto" (como o desktop), senão produto_id/id. */
function idProdutoDoItem(item) {
    const uri = texto(item && (typeof item.produto === 'object' && item.produto ? item.produto.resource_uri || item.produto.id : item.produto));
    const m = uri.match(/(\d+)\/?$/);
    if (m) return m[1];
    return texto(item && (item.produto_id || item.id_produto));
}

/** CPF/CNPJ do pedido (cliente, depois endereço de entrega); '' quando não há documento válido. */
function documentoDoPedido(pedido) {
    const c = (pedido && pedido.cliente) || {};
    const e = (pedido && pedido.endereco_entrega) || {};
    const candidatos = [c.cnpj, c.cpf, e.cnpj, e.cpf];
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
        endereco: texto(a.endereco).slice(0, 100), numero: texto(a.numero).slice(0, 10), complemento: texto(a.complemento).slice(0, 255),
        bairro: texto(a.bairro).slice(0, 100), cidade: texto(a.cidade).slice(0, 50), estado: UFS.includes(uf) ? uf : '',
        cep: cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '', referencia: texto(a.referencia).slice(0, 255), nome: texto(a.nome),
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

/** Dados do cliente para procurar/cadastrar. O cadastro existente só recebe o que estiver vazio (decisão 4). */
function dadosCliente(pedido, documento) {
    const c = (pedido && pedido.cliente) || {};
    const e = endereco(pedido && pedido.endereco_entrega) || {};
    const pj = documento.length === 14;
    const pessoa = texto(c.nome) || e.nome;
    const nome = (pj && texto(c.razao_social)) || pessoa || 'Cliente da loja';
    const fone = telefone(c.telefone_principal);
    const celular = telefone(c.telefone_celular) || (fone.length === 14 ? fone : '');
    const nascimento = texto(c.data_nascimento).slice(0, 10);
    return {
        nome: nome.slice(0, 100), apelido: (pj ? (pessoa || nome) : nome).slice(0, 100), tipo: pj ? 'J' : 'F',
        doc: documentos.formatar(documento), email: texto(c.email).slice(0, 100),
        telefone: fone && fone !== celular ? fone : '', celular,
        sexo: ['M', 'F'].includes(texto(c.sexo).toUpperCase().slice(0, 1)) ? texto(c.sexo).toUpperCase().slice(0, 1) : '',
        nascimento: /^\d{4}-\d{2}-\d{2}$/.test(nascimento) ? nascimento : '',
        endereco: e.endereco || '', numero: e.numero || '', complemento: e.complemento || '', bairro: e.bairro || '',
        cidade: e.cidade || '', estado: e.estado || '', cep: e.cep || '',
    };
}

/** Itens do pedido: [{ id_loja, sku, nome, quantidade, unitario }]. O desconto do pedido é rateado na gravação. */
function itens(pedido) {
    const lista = Array.isArray(pedido && pedido.itens) ? pedido.itens : [];
    return lista.filter((i) => i && typeof i === 'object').map((i, k) => ({
        posicao: k + 1, id_loja: idProdutoDoItem(i), sku: texto(i.sku), nome: texto(i.nome) || `Item ${k + 1}`,
        quantidade: n(i.quantidade), unitario: r2(i.preco_venda), cheio: r2(i.preco_cheio),
    }));
}

function envio(pedido) {
    const e = Array.isArray(pedido && pedido.envios) && pedido.envios.length ? pedido.envios[0] : null;
    const f = (e && e.forma_envio) || {};
    return {
        id: e && Number(e.id) ? Number(e.id) : null, prazo: Math.max(0, parseInt(e && e.prazo, 10) || 0), objeto: texto(e && e.objeto),
        codigo: texto(f.code || f.codigo), nome: texto(f.nome || f.name), valor: r2(pedido && pedido.valor_envio),
    };
}

/** Código do cupom de desconto (define o vendedor, como o desktop). */
function cupom(pedido) {
    const c = pedido && pedido.cupom_desconto;
    return texto(c && typeof c === 'object' ? c.codigo : c);
}

/**
 * Data/hora da loja ("AAAA-MM-DD HH:MM:SS") ou null. A Loja Integrada devolve no horário de Brasília (ex.:
 * 2026-12-17T10:20:30.123456 ou com -03:00); o fuso, quando vem, é descartado.
 */
const dataLoja = (v) => (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(String(v || '')) ? String(v).slice(0, 19).replace('T', ' ') : null);

/** Situação SAX para o pedido novo: AI (pedido aprovado), EA (orçamento) ou null (não entra). */
function situacaoSax(situacaoLoja, conf) {
    if (situacaoLoja === 'pago') return conf.importarPagos ? (conf.pagosComo === 'ORCAMENTO' ? 'EA' : 'AI') : null;
    if (situacaoLoja === 'aguardando') return conf.importarAguardando ? 'EA' : null;
    if (situacaoLoja === 'em_analise') return conf.importarAguardando && conf.importarEmAnalise ? 'EA' : null;
    return null;
}

/** JSON resumido para a tela. */
function resumo(pedido, { documento = '' } = {}) {
    const e = endereco(pedido.endereco_entrega) || {};
    const pg = pagamento.pagamentoPrincipal(pedido);
    const c = pedido.cliente || {};
    return {
        numero: Number(pedido.numero) || null, criado_em: dataLoja(pedido.data_criacao), alterado_em: dataLoja(pedido.data_modificacao),
        situacao: pagamento.codigoSituacao(pedido), situacao_nome: texto(pedido.situacao && pedido.situacao.nome),
        cliente: { nome: texto(c.nome) || e.nome || '', documento: documento ? documentos.formatar(documento) : '', email: texto(c.email) },
        itens: itens(pedido).map((i) => ({ id_loja: i.id_loja, sku: i.sku, nome: i.nome, quantidade: i.quantidade, preco: i.unitario })),
        totais: pagamento.totais(pedido),
        pagamento: { forma: pagamento.codigoForma(pg), forma_nome: pagamento.nomeForma(pg), parcelas: pg ? pagamento.numeroParcelas(pg) : 0, valor: r2(pg && pg.valor) },
        cupom: cupom(pedido),
        envio: envio(pedido),
        entrega: { cidade: e.cidade || '', estado: e.estado || '', cep: e.cep || '' },
    };
}

module.exports = { idProdutoDoItem, documentoDoPedido, endereco, telefone, dadosCliente, itens, envio, cupom, dataLoja, situacaoSax, resumo };
