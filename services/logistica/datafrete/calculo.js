/*
 * Datafrete — regras puras do cálculo de frete (sem banco nem rede), as mesmas do desktop
 * (uIntegracaoDatafrete.pas: TIntegracaoDatafrete.calcularFrete, TCalculoDataFrete.toJSONString e TFreteDataFrete.Create).
 *
 * A Datafrete recebe o peso em quilos e as medidas em metros:
 *   - produto cadastrado: peso do cadastro (com o parâmetro "Unidade do peso do produto" = Gramas, dividido por 1.000);
 *     largura, altura e comprimento das características escolhidas na integração (em centímetros, divididas por 100,
 *     salvo a integração em metros); volumes do cadastro (parte inteira); SKU conforme a integração (código,
 *     identificação 1 ou identificação 2);
 *   - volume informado na cotação de volumes: peso em quilos; medidas na unidade da integração (centímetros divididos
 *     por 100); quantidade e volume 1; SKU CAIXA-<n>.
 * Todo item precisa de quantidade, preço, peso, largura, altura, comprimento e volume maiores que zero.
 */

const TIPOS_ENTREGA = { RETIRA: 'Retira', ENTREGA_DIRETA: 'Entrega direta' };

const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const arred = (v, casas = 4) => { const f = 10 ** casas; return Math.round((Number(v) || 0) * f) / f; };

/** Número do banco ou da tela ("12,5", "1.234,50", 12.5) → número (inválido = 0). */
function numero(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    let t = String(v ?? '').trim();
    if (!t) return 0;
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    const n = Number(t);
    return Number.isFinite(n) ? n : 0;
}

/** SKU do produto conforme a integração. */
function sku(produto, tipoSku) {
    if (tipoSku === 'IDENTIFICACAO_1') return String(produto.num_original ?? '').trim();
    if (tipoSku === 'IDENTIFICACAO_2') return String(produto.outro_cod ?? '').trim();
    return String(produto.codigo);
}

/** Medida da característica ou do volume → metros. */
const metros = (valor, unidade) => (unidade === 'METRO' ? numero(valor) : numero(valor) / 100);

/**
 * Item do produto cadastrado.
 * produto: { codigo, descricao, peso, volumes, num_original, outro_cod, largura, altura, comprimento } (medidas = valor cru da característica)
 */
function itemProduto(produto, { quantidade, valor }, conf, { pesoEmGramas = false } = {}) {
    const peso = numero(produto.peso);
    return {
        sku: sku(produto, conf.sku),
        qtd: Math.trunc(numero(quantidade)),
        preco: arred(numero(valor), 2),
        peso: arred(pesoEmGramas ? peso / 1000 : peso),
        largura: arred(metros(produto.largura, conf.unidade)),
        altura: arred(metros(produto.altura, conf.unidade)),
        comprimento: arred(metros(produto.comprimento, conf.unidade)),
        volume: Math.trunc(numero(produto.volumes)),
    };
}

/** Item de um volume (caixa) da cotação de volumes: peso em kg, medidas na unidade da integração. */
function itemVolume(volume, indice, valorPorVolume, conf) {
    return {
        sku: `CAIXA-${indice + 1}`,
        qtd: 1,
        preco: arred(numero(valorPorVolume), 2),
        peso: arred(numero(volume.peso)),
        largura: arred(metros(volume.largura, conf.unidade)),
        altura: arred(metros(volume.altura, conf.unidade)),
        comprimento: arred(metros(volume.comprimento, conf.unidade)),
        volume: 1,
    };
}

const CAMPOS_ITEM = [
    ['qtd', 'quantidade'], ['preco', 'preço'], ['peso', 'peso'], ['largura', 'largura'],
    ['altura', 'altura'], ['comprimento', 'comprimento'], ['volume', 'volumes'],
];

/** O que falta no item para a Datafrete calcular (lista vazia = item pronto). */
function problemasDoItem(item) {
    const faltam = CAMPOS_ITEM.filter(([c]) => !(Number(item[c]) > 0)).map(([, nome]) => nome);
    if (!String(item.sku || '').trim()) faltam.unshift('código (SKU)');
    return faltam;
}

/** Corpo do POST de cálculo, no formato do desktop. */
function montarCorpo({ token, cepOrigem, cepDestino, documentoEmpresa, documentoDestinatario, ordem, itens }) {
    return {
        token,
        cepOrigem: Number(digitos(cepOrigem)),
        cepDestino: Number(digitos(cepDestino)),
        produtos: itens.map((i) => ({
            sku: i.sku, qtd: i.qtd, preco: i.preco, peso: i.peso, largura: i.largura, altura: i.altura, comprimento: i.comprimento, volume: i.volume,
        })),
        infComp: {
            doc_empresa: digitos(documentoEmpresa),
            doc_destinatario: digitos(documentoDestinatario),
            tipo_ordenacao: ordem === 'MENOR_PRAZO' ? 1 : 0,
        },
    };
}

const isoData = (d) => {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/**
 * Resposta do cálculo → { id_cotacao, opcoes }. Como o desktop: sem id_cotacao ou sem opções é erro.
 * A previsão de entrega é hoje + prazo de exibição (dias corridos).
 */
function lerResposta(json, hoje = new Date()) {
    if (!json || typeof json !== 'object' || !String(json.id_cotacao ?? '').trim()) {
        const msg = json && (json.mensagem || json.message || json.erro);
        throw new Error(msg ? `A Datafrete não devolveu uma cotação: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}` : 'A Datafrete não devolveu uma cotação (resposta sem id_cotacao).');
    }
    const lista = Array.isArray(json.data) ? json.data : [];
    const opcoes = lista.map((d, indice) => {
        const prazo = Math.trunc(numero(d.prazo_exibicao ?? d.prazo));
        const previsao = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + prazo);
        const tipo = String(d.tp_entrega ?? '').trim();
        return {
            indice,
            cod_tabela: String(d.cod_tabela ?? '').trim(),
            transportador: String(d.nome_transportador ?? '').trim(),
            cnpj: String(d.cnpj_transportador ?? '').trim(),
            tipo,
            tipo_texto: TIPOS_ENTREGA[tipo] || tipo,
            descricao: String(d.descricao ?? '').trim(),
            prazo,
            previsao: isoData(previsao),
            valor: arred(numero(d.valor_frete_exibicao ?? d.valor_frete), 2),
            valor_frete: arred(numero(d.valor_frete), 2),
            valor_icms: arred(numero(d.valor_icms), 2),
            json: JSON.stringify(d),
        };
    });
    return { id_cotacao: String(json.id_cotacao).trim(), codigo_retorno: numero(json.codigo_retorno), opcoes };
}

/** Corpo do envio da nota (POST /cotacao), como TIntegracaoDatafrete.integrarNotaFiscal. */
function corpoNota({ token, codTabela, pedidoId, serie, cotacaoId }) {
    return { token, cod_tabela: Number(codTabela) || 0, pedido: String(pedidoId ?? ''), serie_documento: String(serie ?? ''), cotacao_id: String(cotacaoId ?? '') };
}

module.exports = { TIPOS_ENTREGA, numero, sku, itemProduto, itemVolume, problemasDoItem, montarCorpo, lerResposta, corpoNota };
