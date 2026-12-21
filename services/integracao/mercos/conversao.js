/*
 * Integração Mercos — conversões puras do pedido da Mercos (GET /v2/pedidos) para o SAX, como o desktop
 * (uIntegracaoMercos.pas, getPedidoMercos e getClienteMercos). Sem banco nem rede: testadas em
 * test/integracao/mercos_pedidos.test.js.
 */

const texto = (v) => String(v ?? '').trim();
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r7 = (v) => Math.round((Number(v) || 0) * 1e7) / 1e7;
const digitos = (v) => texto(v).replace(/\D/g, '');

/** status da Mercos: 0 cancelado, 1 orçamento, 2 pedido. */
const STATUS = { 0: 'CANCELADO', 1: 'ORCAMENTO', 2: 'PEDIDO' };
function statusMercos(pedido) {
    const s = Number(pedido && pedido.status);
    return STATUS[s] || null;
}

/** Data e hora da Mercos ("2026-12-19 10:20:30" ou ISO) → "AAAA-MM-DD HH:MM:SS"; null quando inválida. */
function dataHora(v) {
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?/.exec(texto(v));
    if (m) return `${m[1]} ${m[2]}${m[3] || ':00'}`;
    return /^\d{4}-\d{2}-\d{2}$/.test(texto(v)) ? `${texto(v)} 00:00:00` : null;
}
/** Data da Mercos → "AAAA-MM-DD"; null quando inválida. */
function data(v) {
    const d = dataHora(v);
    return d ? d.slice(0, 10) : null;
}

/** CPF/CNPJ com a máscara do SAX (o desktop gravava formatado); vazio quando não tem 11 nem 14 dígitos. */
function documento(v) {
    const d = digitos(v);
    if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
    if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
    return '';
}

/** Telefone no formato do SAX: (DD)NNNNN-NNNN ou (DD)NNNN-NNNN; 0800 como (0800)NNN-NNNN. Vazio fica vazio (sem "(00)..."). */
function telefone(v) {
    const d = digitos(v);
    if (!d) return '';
    if (d.startsWith('0800') && d.length === 11) return `(${d.slice(0, 4)})${d.slice(4, 7)}-${d.slice(7)}`;
    const t = d.length > 11 ? d.slice(-11) : d;
    if (t.length === 11) return `(${t.slice(0, 2)})${t.slice(2, 7)}-${t.slice(7)}`;
    if (t.length === 10) return `(${t.slice(0, 2)})${t.slice(2, 6)}-${t.slice(6)}`;
    return t;
}

/** CEP com máscara (00000-000). */
function cep(v) {
    const d = digitos(v);
    return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : texto(v);
}

/**
 * Endereço de entrega do pedido: o endereco_entrega; sem ele, o do cliente no pedido (cliente_rua, ...), como o desktop.
 */
function enderecoEntrega(pedido) {
    const e = (pedido && pedido.endereco_entrega) || {};
    if (texto(e.endereco)) {
        return {
            endereco: texto(e.endereco), numero: texto(e.numero), complemento: texto(e.complemento), bairro: texto(e.bairro),
            cidade: texto(e.cidade), estado: texto(e.estado).toUpperCase().slice(0, 2), cep: cep(e.cep),
        };
    }
    return {
        endereco: texto(pedido.cliente_rua), numero: texto(pedido.cliente_numero), complemento: texto(pedido.cliente_complemento),
        bairro: texto(pedido.cliente_bairro), cidade: texto(pedido.cliente_cidade), estado: texto(pedido.cliente_estado).toUpperCase().slice(0, 2),
        cep: cep(pedido.cliente_cep),
    };
}

/** Itens não excluídos. */
function itens(pedido) {
    return (Array.isArray(pedido && pedido.itens) ? pedido.itens : []).filter((i) => i && i.excluido !== true);
}

/**
 * Preço do item: com "desconto explícito" e preço de tabela maior que o líquido, o unitário é o de tabela e o desconto
 * fica à parte (quantidade × diferença); senão, o unitário é o líquido, sem desconto. Como o desktop.
 */
function precoDoItem(item, descontoExplicito) {
    const quantidade = numero(item.quantidade);
    const tabela = numero(item.preco_tabela);
    const liquido = numero(item.preco_liquido);
    if (descontoExplicito && tabela > 0 && liquido > 0 && tabela > liquido) {
        return { quantidade, unitario: r7(tabela), desconto: r2(Math.max(0, quantidade * (tabela - liquido))) };
    }
    return { quantidade, unitario: r7(liquido || tabela), desconto: 0 };
}

/** Modalidade do frete pelos campos extras (com a opção): "CIF" → C, "FOB" → F, senão null. */
function freteDosExtras(pedido) {
    const t = JSON.stringify((pedido && pedido.extras) || []).toUpperCase();
    if (t.includes('CIF')) return 'C';
    if (t.includes('FOB')) return 'F';
    return null;
}

/** Prazo de entrega: valor_data do campo extra configurado. */
function prazoDosExtras(pedido, campoId) {
    if (!Number(campoId)) return null;
    const e = ((pedido && pedido.extras) || []).find((x) => Number(x && x.campo_extra_id) === Number(campoId) && texto(x.valor_data));
    return e ? data(e.valor_data) : null;
}

/** Observação 2 do pedido: representada e contato (texto do desktop). */
function observacoes2(pedido) {
    return `(REPRESENTADA: ID:${texto(pedido.representada_id)} RAZÃO SOCIAL:${texto(pedido.representada_razao_social)}`
        + ` NOME FANTASIA:${texto(pedido.representada_nome_fantasia)}) (CONTATO: ${texto(pedido.contato_nome)})`;
}

/**
 * Situação do pedido NOVO no SAX: orçamento (1) → EA com "Importar os orçamentos"; pedido (2) → AI com "Importar os
 * pedidos" (EA com "Pedidos entram como orçamento"); cancelado (0) não entra. null = não importa.
 */
function situacaoSax(status, conf) {
    const v = conf.valores || {};
    if (status === 'ORCAMENTO') return v.importar_orcamentos === 'S' ? 'EA' : null;
    if (status === 'PEDIDO') {
        if (v.importar_pedidos !== 'S') return null;
        return conf.pedidosComo === 'ORCAMENTO' ? 'EA' : 'AI';
    }
    return null;
}

/** Cliente da Mercos (GET /v1/clientes/{id}) → dados do SAX (primeiro e-mail e até três telefones, como o desktop). */
function dadosCliente(c, pedido) {
    const emails = (Array.isArray(c.emails) ? c.emails : []).map((e) => texto(e && (e.email ?? e))).filter(Boolean);
    const fones = (Array.isArray(c.telefones) ? c.telefones : []).map((t) => texto(t && (t.numero ?? t))).filter(Boolean);
    const doc = documento(c.cnpj);
    const tipo = digitos(c.cnpj).length === 11 || texto(c.tipo).toUpperCase() === 'F' ? 'F' : 'J';
    const temEndereco = !!texto(c.rua);
    const entrega = enderecoEntrega(pedido || {});
    const endereco = temEndereco ? {
        endereco: texto(c.rua), numero: texto(c.numero), complemento: texto(c.complemento), bairro: texto(c.bairro),
        cidade: texto(c.cidade), estado: texto(c.estado).toUpperCase().slice(0, 2), cep: cep(c.cep),
    } : entrega;
    return {
        mercos_id: Number(c.id) || 0, tipo, nome: texto(c.razao_social) || texto(c.nome_fantasia), apelido: texto(c.nome_fantasia) || texto(c.razao_social),
        doc, rg: texto(c.inscricao_estadual) || (tipo === 'F' ? '0' : 'ISENTO'), email: emails[0] || '',
        telefone: telefone(fones[0]), celular: telefone(fones[1]), telefone_res: telefone(fones[2]),
        segmento: Number(c.segmento_id) || 0, ...endereco,
    };
}

/** Resumo do pedido para a tela "Pedidos da Mercos" (gravado em RESUMO). */
function resumo(pedido) {
    const e = enderecoEntrega(pedido);
    return {
        id: Number(pedido.id) || 0, numero: texto(pedido.numero), status: statusMercos(pedido), data_emissao: data(pedido.data_emissao),
        ultima_alteracao: dataHora(pedido.ultima_alteracao),
        cliente: {
            id: Number(pedido.cliente_id) || 0, razao_social: texto(pedido.cliente_razao_social), nome_fantasia: texto(pedido.cliente_nome_fantasia),
            documento: documento(pedido.cliente_cnpj), contato: texto(pedido.contato_nome),
        },
        representada: texto(pedido.representada_nome_fantasia) || texto(pedido.representada_razao_social),
        criador_id: Number(pedido.criador_id) || 0, tipo_pedido_id: Number(pedido.tipo_pedido_id) || 0,
        condicao_pagamento: texto(pedido.condicao_pagamento), condicao_pagamento_id: Number(pedido.condicao_pagamento_id) || 0,
        forma_pagamento_id: Number(pedido.forma_pagamento_id) || 0, transportadora: texto(pedido.transportadora_nome),
        transportadora_id: Number(pedido.transportadora_id) || 0, valor_frete: r2(pedido.valor_frete), total: r2(pedido.total),
        observacoes: texto(pedido.observacoes).slice(0, 2000), entrega: e,
        itens: itens(pedido).map((i) => ({
            produto_id: Number(i.produto_id) || 0, codigo: texto(i.produto_codigo), nome: texto(i.produto_nome), quantidade: numero(i.quantidade),
            preco_tabela: numero(i.preco_tabela), preco_liquido: numero(i.preco_liquido), subtotal: r2(i.subtotal),
        })),
    };
}

module.exports = {
    STATUS, texto, numero, r2, r7, digitos, statusMercos, dataHora, data, documento, telefone, cep, enderecoEntrega, itens, precoDoItem,
    freteDosExtras, prazoDosExtras, observacoes2, situacaoSax, dadosCliente, resumo,
};
