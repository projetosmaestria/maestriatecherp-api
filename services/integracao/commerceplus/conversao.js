const documentos = require('../../../utils/documentos');

/*
 * Commerceplus — leitura do pedido da loja (item de GET /v1/pedidos) para a importação (pedidos.js). Tudo PURO.
 *
 * Campos usados (os mesmos do desktop, uIntegracaoCommerceplus.pas getListaPedidosOrcamentos):
 *   idpedido, status, dt ("dd/mm/aaaa hh:mm:ss"), precofrete, precodesconto, precototal, precotaxas, parcelas, tipofrete,
 *   canal, cnpjintermediador, cnpjemitente, cnpjinstituicaopagamento
 *   cliente  { cpf, cnpj, nome, sobrenome, razaosocial, nomefantasia, sexo, dtnascimento, telefone, telefone2, email, endereco }
 *   endereco { cep, logradouro, numero, bairro, complemento, cidade, uf, ibge }  (entrega; sem CEP vale o do cliente)
 *   itens    [{ sku, descricao, precounit, qtd }]
 *
 * Situação na loja → SAX (decisão 5): "aprovado" → pedido aprovado (AI); "aguardando" ou "aguardando pagto" → orçamento
 * (EA), que vira pedido quando a loja aprova. Cancelado, recusado ou estornado só gera aviso (decisão 13).
 */

const texto = (v) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v)).replace(/\s+/g, ' ').trim();

/** Número da loja: 10.5, "10.50" ou "1.234,56". */
function n(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const t = texto(v).replace(/[^\d,.-]/g, '');
    return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) || 0;
}
const r2 = (v) => Math.round((n(v) + Number.EPSILON) * 100) / 100;
const digitos = (v) => texto(v).replace(/[^0-9A-Za-z]/g, '').toUpperCase();

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

/** Identificador do pedido na loja, em texto. */
const idPedido = (pedido) => texto(pedido && pedido.idpedido).slice(0, 40);

/** Status do pedido na loja, em minúsculas (a coluna STATUS_LOJA guarda até 40 caracteres). */
const statusLoja = (pedido) => texto(pedido && pedido.status).toLowerCase().slice(0, 40);

/** 'pago' | 'aguardando' | 'cancelado' | 'outra'. */
function situacaoDaLoja(pedido) {
    const s = statusLoja(pedido);
    if (s === 'aprovado') return 'pago';
    if (s === 'aguardando' || s === 'aguardando pagto' || s === 'aguardando pagamento') return 'aguardando';
    if (/cancel|reprov|recus|estorn|devolv/.test(s)) return 'cancelado';
    return 'outra';
}

/** Situação SAX para o pedido novo: AI (aprovado), EA (orçamento) ou null (não entra). */
function situacaoSax(situacao) {
    return { pago: 'AI', aguardando: 'EA' }[situacao] || null;
}

/** CPF/CNPJ do pedido; '' quando não há documento válido. */
function documentoDoPedido(pedido) {
    const c = (pedido && pedido.cliente) || {};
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
    const cep = texto(a.cep).replace(/\D/g, '');
    const uf = texto(a.uf || a.estado).toUpperCase().slice(0, 2);
    const ibge = texto(a.ibge).replace(/\D/g, '');
    return {
        endereco: texto(a.logradouro).slice(0, 100), numero: texto(a.numero).slice(0, 10), complemento: texto(a.complemento).slice(0, 255),
        bairro: texto(a.bairro).slice(0, 100), cidade: texto(a.cidade).slice(0, 50), estado: UFS.includes(uf) ? uf : '',
        cep: cep.length === 8 && !/^0+$/.test(cep) ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '', ibge: ibge.length === 7 ? ibge : '',
    };
}

/** Endereço de entrega; sem CEP nele, o do cliente (como o desktop). */
function entrega(pedido) {
    const e = endereco(pedido && pedido.endereco);
    if (e && e.cep) return e;
    const c = endereco(pedido && pedido.cliente && pedido.cliente.endereco);
    return c && c.cep ? c : (e || c || {});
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

/** Data/hora da loja ("dd/mm/aaaa hh:mm:ss", ou ISO) em "AAAA-MM-DD HH:MM:SS", ou null. */
function dataLoja(v) {
    const t = texto(v);
    const br = t.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2})(:\d{2})?)?/);
    if (br) return Number(br[2]) >= 1 && Number(br[2]) <= 12 && Number(br[1]) >= 1 && Number(br[1]) <= 31 && br[3] > '1900' ? `${br[3]}-${br[2]}-${br[1]} ${br[4] || '00:00'}${br[5] || ':00'}` : null;
    const iso = t.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(:\d{2})?)?/);
    return iso && iso[1] > '1900' ? `${iso[1]} ${iso[2] || '00:00'}${iso[3] || ':00'}` : null;
}

function nomeCliente(pedido, pj) {
    const c = (pedido && pedido.cliente) || {};
    const pessoa = [texto(c.nome), texto(c.sobrenome)].filter(Boolean).join(' ');
    return (pj && texto(c.razaosocial)) || pessoa || texto(c.razaosocial) || 'Cliente da loja';
}

/** Dados do cliente para procurar/cadastrar. O cadastro existente só recebe o que estiver vazio (decisão 9). */
function dadosCliente(pedido, documento) {
    const c = (pedido && pedido.cliente) || {};
    const doCliente = endereco(c.endereco);
    const e = doCliente && doCliente.cep ? doCliente : entrega(pedido);
    const pj = documento.length === 14;
    const nome = nomeCliente(pedido, pj);
    const fones = [telefone(c.telefone), telefone(c.telefone2)].filter(Boolean);
    const celular = fones.find((f) => f.length === 14 && f[3] === ')') || '';
    const sexo = texto(c.sexo).toUpperCase().slice(0, 1);
    const nascimento = (dataLoja(c.dtnascimento) || '').slice(0, 10);
    return {
        nome: nome.slice(0, 100), apelido: ((pj && texto(c.nomefantasia)) || nome).slice(0, 100), tipo: pj ? 'J' : 'F',
        doc: documentos.formatar(documento), rg: pj ? 'ISENTO' : '', email: texto(c.email).slice(0, 100),
        telefone: fones.find((f) => f !== celular) || '', celular, sexo: !pj && ['M', 'F'].includes(sexo) ? sexo : '', nascimento: pj ? '' : nascimento,
        endereco: e.endereco || '', numero: e.numero || '', complemento: e.complemento || '', bairro: e.bairro || '',
        cidade: e.cidade || '', estado: e.estado || '', cep: e.cep || '', ibge: e.ibge || '',
    };
}

/** Itens do pedido: [{ posicao, sku, nome, quantidade, unitario }]. O produto do SAX é achado pelo SKU. */
function itens(pedido) {
    const lista = Array.isArray(pedido && pedido.itens) ? pedido.itens : [];
    return lista.filter((i) => i && typeof i === 'object')
        .map((i, k) => ({ posicao: k + 1, sku: texto(i.sku), nome: texto(i.descricao) || `Item ${k + 1}`, quantidade: n(i.qtd), unitario: r2(i.precounit) }));
}

/** Entrega: o tipo do frete identifica a transportadora (cad_forn.COMMERCEPLUS_ID). */
function envio(pedido) {
    const t = texto(pedido && pedido.tipofrete).slice(0, 50);
    return { codigo: t, nome: t, valor: r2(pedido && pedido.precofrete) };
}

/** Canal de venda: o intermediador é achado pelo CNPJ dele, pelo canal ou pelo CNPJ do emitente, nesta ordem. */
function canal(pedido) {
    const cnpj = (v) => { const d = digitos(v); return /^0*$/.test(d) ? '' : d.slice(0, 20); };
    return { nome: texto(pedido && pedido.canal).slice(0, 100), cnpj: cnpj(pedido && pedido.cnpjintermediador), emitente: cnpj(pedido && pedido.cnpjemitente) };
}

/** CNPJ da instituição de pagamento, só com números e letras ('' sem ela). */
function instituicao(pedido) {
    const d = digitos(pedido && pedido.cnpjinstituicaopagamento);
    return /^0*$/.test(d) ? '' : d.slice(0, 20);
}

/** Observação do pedido (sem a frase fixa "SOMENTE VENDA AVISTA, CLIENTE SITE" do desktop). */
function observacao(pedido) {
    const e = envio(pedido);
    const c = canal(pedido);
    return `Pedido ${idPedido(pedido)} da Commerceplus${c.nome ? ` - canal: ${c.nome}` : ''}${e.nome ? ` - envio: ${e.nome}` : ''}`;
}

/** JSON resumido para a tela (com os códigos das ligações, para o usuário ligar ali mesmo). */
function resumo(pedido, { documento = '' } = {}) {
    const pagamento = require('./pagamento');
    const e = entrega(pedido);
    const c = pedido.cliente || {};
    return {
        id: idPedido(pedido), data: dataLoja(pedido.dt), status: statusLoja(pedido), situacao: situacaoDaLoja(pedido),
        cliente: { nome: nomeCliente(pedido, documento.length === 14), documento: documento ? documentos.formatar(documento) : '', email: texto(c.email) },
        itens: itens(pedido).map((i) => ({ sku: i.sku, nome: i.nome, quantidade: i.quantidade, preco: i.unitario })),
        totais: pagamento.totais(pedido),
        pagamento: { forma: instituicao(pedido), parcelas: pagamento.numeroParcelas(pedido) },
        canal: canal(pedido),
        envio: envio(pedido),
        entrega: { cidade: e.cidade || '', estado: e.estado || '', cep: e.cep || '' },
    };
}

module.exports = {
    n, idPedido, statusLoja, situacaoDaLoja, situacaoSax, documentoDoPedido, endereco, entrega, telefone, dadosCliente, itens, envio, canal, instituicao, dataLoja,
    observacao, resumo,
};
