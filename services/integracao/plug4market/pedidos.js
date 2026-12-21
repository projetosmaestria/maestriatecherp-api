const { QueryTypes } = require('sequelize');
const documentos = require('../../../utils/documentos');

/*
 * Xkey Marketplace (Plug4Market) — importação dos pedidos (etapa 4), com as regras do desktop
 * (uIntegracaoPlug4Market.getListaPedidosOrcamentos e sincronizarPedidos). Levantamento: docs/xkey_marketplace/README.md.
 *
 * Leitura (GET /orders?status=...&_page=N até vir vazia; depois GET /orders/{id} de cada um; resposta { status: 429 } no
 * corpo é ignorada, como o desktop — o cliente HTTP já repete o 429):
 *   CREATED    só com "Importar pedidos criados (orçamentos)"          → orçamento (EA)
 *   APPROVED   só com "Importar pedidos aprovados"; integratedStore=False, salvo "Importar de novo os já integrados"
 *              → pedido aprovado (AI) ou orçamento (EA) conforme "Gravar os pedidos aprovados como"
 *   CANCELED   só com "Cancelar os pedidos cancelados no marketplace"; integratedStore=True e updatedStartDate =
 *              "Cancelados a partir de" (avança até o maior updatedAt lido) → cancela no SAX o orçamento/pedido (EA/AI)
 *   INVOICED / SHIPPED / COMPLETED  só com "Importar pedidos fulfillment faturados"; integratedStore=False (etapa 5, como o
 *              desktop: todos os pedidos já faturados no marketplace) → pedido aprovado (AI) faturado em seguida pelo
 *              "Faturamento por canal" (faturamento.js); sem linha para o canal, fica aprovado com aviso (o desktop o marcava
 *              faturado sem nota). Empresa do pedido e da nota: a do CNPJ emitente do XML do marketplace, quando achada.
 *   Faturamento automático (etapa 5): todo pedido gravado como aprovado (AI), inclusive o APPROVED comum, é faturado quando o
 *   canal tem linha no "Faturamento por canal" (FULFILLMENT 'N'; 'S' para o OrderType 1 com a opção do fulfillment).
 *   Falha no faturamento não desfaz o pedido: fica a pendência e "Reprocessar" tenta de novo.
 *   Comissão marketplace (decisão 11 da etapa 5, como o desktop TComissaoMarketplaceUtils): calculada quando o pedido entra
 *   aprovado (AI), antes do faturamento, e quando o orçamento vira pedido; recalculada no cancelamento de um pedido aprovado.
 *   Usa o recálculo do Gerenciador (recalculo.recalcularPedido: só os lançamentos da regra, conciliada não muda). Falha não
 *   desfaz nada: vira uma linha na MENSAGEM do pedido (comissaoDepois).
 *
 * Controle: cada pedido lido vira uma linha de principal.pedido_plug4market (única por empresa + id da Plug4Market),
 * ligada ao cad_orca por PEDIDO_ID. Pedido que o SAX já tem (cad_orca.PLUG4MARKET_ID, inclusive importado pelo desktop)
 * NÃO é gravado de novo: a linha é ligada a ele e entra no relatório como "já importado anteriormente" (a não ser o
 * orçamento que virou pedido aprovado, como o desktop). Pedido repetido na mesma leitura conta uma vez só.
 *   SITUACAO  P aguardando · I importado · E com erro (não gravado; até MAX_TENTATIVAS automáticas) · G descartado · C cancelado
 *   PENDENCIA texto para o usuário: em E o que impede a gravação (SKU não encontrado, SKU repetido no cadastro, sem
 *             vendedor do canal, sem intermediador...); em I só um aviso.
 *
 * Montagem (como o desktop): cliente pelo CPF/CNPJ do billing (ou, sem documento, pelo e-mail) — novo é cadastrado; o
 * existente recebe o endereço do pedido ("Endereço do pedido": entrega ou cobrança), como o desktop; itens pelo SKU nos
 * anúncios da empresa (produto_plug4market_anuncio; SKU de serviço padronizado → os itens do padronizado; kit → os
 * componentes); SKU ligado a mais de um produto na empresa → erro claro (o pedido não entra); vendedor, tipo de
 * recebimento e forma de pagamento pelo canal (vendedores_sax_plug4market; sem canal ligado: o vendedor padrão da
 * integração — decisão da web, o desktop parava); intermediador pelo canal (fornecedor_marketplaces_ids, MARKETPLACE =
 * PLUG4MARKET, obrigatório como no desktop); transportadora por estado (com a opção), pelo nome do envio
 * (cad_forn.PLUG4MARKET_ID) ou a padrão; frete só se o canal "importa o valor do frete"; juros em outras despesas; uma
 * parcela com o total, vencimento pelos dias de entrada da forma de pagamento.
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`), numa transação:
 * cad_orca + pro_orca + par_orca, impostos pelo serviço de tributação, auditoria. Depois: STATUS_PEDIDO na fila (confirma a
 * importação no marketplace) e, com "Enviar o estoque ao importar os pedidos", ESTOQUE_PRODUTO dos itens.
 *
 * Trava: só empresas com a integração ativa e PROCESSADO_POR = 'WEB'; uma importação por empresa por vez neste processo,
 * e a linha do pedido é travada (FOR UPDATE) na gravação contra outra instância.
 */

/** Canais da Plug4Market que são loja virtual própria, não marketplace (mesma lista do desktop: Magento 1, Climba, WooCommerce,
 * VTEX, Tray Corp, Iset, Loja Integrada, Magento 2, Tray Commerce, Linx, Nuvem Shop; Wapstore pelo nome). */
const CANAIS_LOJA_VIRTUAL = new Set([11, 17, 23, 24, 25, 29, 31, 32, 38, 39, 70]);
const lojaVirtual = (canal, nome) => CANAIS_LOJA_VIRTUAL.has(Number(canal) || 0) || /wapstore|nuvem/i.test(String(nome || ''));

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const MAX_PAGINAS = 100;
// Endereço oculto pelo marketplace (ex.: Mercado Livre nos primeiros minutos do pedido: rua "XXXXXXX", CEP 00000000):
// o pedido espera e é lido de novo a cada ESPERA_ENDERECO_OCULTO_MIN (sem gastar as tentativas); passadas
// LIMITE_ENDERECO_OCULTO_HORAS do pedido, entra assim mesmo, sem trocar o endereço de um cliente já cadastrado (como o desktop).
const ESPERA_ENDERECO_OCULTO_MIN = 30;
const LIMITE_ENDERECO_OCULTO_HORAS = 24;
const MENSAGEM_ENDERECO_OCULTO = 'Endereço oculto pelo marketplace (XXXXXXX): o pedido será importado quando o endereço for liberado';
const SITUACOES = { P: 'Aguardando', I: 'Importado', E: 'Com erro', G: 'Descartado', C: 'Cancelado' };
const STATUS_FATURADOS = ['INVOICED', 'SHIPPED', 'COMPLETED'];
const SITUACOES_MARKETPLACE = { CREATED: 'Criado', APPROVED: 'Aprovado', INVOICED: 'Faturado', SHIPPED: 'Enviado', COMPLETED: 'Entregue', CANCELED: 'Cancelado' };
const MARKETPLACE = 'PLUG4MARKET';
const MSG_FULFILLMENT_ML = 'Fulfillment do Mercado Livre: importado só depois de faturado no marketplace';
const UF_CODIGO = {
    RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29,
    MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53,
};
const UF_NOME = {
    RONDONIA: 'RO', ACRE: 'AC', AMAZONAS: 'AM', RORAIMA: 'RR', PARA: 'PA', AMAPA: 'AP', TOCANTINS: 'TO', MARANHAO: 'MA', PIAUI: 'PI', CEARA: 'CE',
    'RIO GRANDE DO NORTE': 'RN', PARAIBA: 'PB', PERNAMBUCO: 'PE', ALAGOAS: 'AL', SERGIPE: 'SE', BAHIA: 'BA', 'MINAS GERAIS': 'MG', 'ESPIRITO SANTO': 'ES',
    'RIO DE JANEIRO': 'RJ', 'SAO PAULO': 'SP', PARANA: 'PR', 'SANTA CATARINA': 'SC', 'RIO GRANDE DO SUL': 'RS', 'MATO GROSSO DO SUL': 'MS',
    'MATO GROSSO': 'MT', GOIAS: 'GO', 'DISTRITO FEDERAL': 'DF',
};

class Pendencia extends Error {
    /** aguardarMin: lê de novo depois desse tempo, sem contar como tentativa (ex.: endereço oculto pelo marketplace). */
    constructor(mensagens, { bloqueia = true, aguardarMin = 0 } = {}) {
        const lista = Array.isArray(mensagens) ? mensagens : [mensagens];
        super(lista.join(' · '));
        this.lista = lista;
        this.bloqueia = bloqueia;
        this.aguardarMin = aguardarMin;
    }
}
class ErroImportacao extends Error {
    constructor(mensagem, status = 409) { super(mensagem); this.status = status; }
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').replace(/\u0000/g, '').trim();
const semAcento = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const emAndamento = new Set();

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const prefixo = () => require('../../../utils/banco_empresa').prefixo();
const gravacao = () => require('../../../controllers/vendas/pedido_venda_gravacao').interno;
const vendas = () => require('../../../controllers/vendas/pedido_venda').interno;
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'MaestriaTech PLUG4MARKET' };
const faturamento = () => require('./faturamento');

/** Data da Plug4Market (ISO, UTC) → 'AAAA-MM-DD HH:MM:SS' (UTC); null quando vazia. */
function dataMarketplace(v) {
    const t = texto(v);
    if (!t) return null;
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 19).replace('T', ' ');
}
function horaLocal(somaMin = 0) {
    const d = new Date(Date.now() + somaMin * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const isoUtc = (d) => `${String(d).replace(' ', 'T').slice(0, 19)}Z`;

// ------------------------------------------------------------------------------------------------- conversão (pura)

function uf(v) {
    const t = semAcento(texto(v));
    if (t.length <= 2) return t;
    return UF_NOME[t] || t.slice(0, 2);
}

/** Telefone no formato do SAX ((41)99999-9999); '' sem dígitos suficientes. */
function telefone(v) {
    let d = String(v || '').replace(/\D/g, '');
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    if (d.length === 11) return `(${d.slice(0, 2)})${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)})${d.slice(2, 6)}-${d.slice(6)}`;
    return '';
}

/** Endereço oculto pelo marketplace: rua só com "X" (ex.: "XXXXXXX") ou CEP só com zeros. */
function enderecoOculto(a) {
    if (!a || typeof a !== 'object') return false;
    const rua = texto(a.street).toUpperCase();
    const cep = String(a.zipCode || '').replace(/\D/g, '');
    return /^X{3,}$/.test(rua) || /^0+$/.test(cep);
}

/** Endereço da Plug4Market (billing/shipping) no formato do SAX. */
function endereco(a) {
    if (!a || typeof a !== 'object') return null;
    const cep = String(a.zipCode || '').replace(/\D/g, '');
    return {
        oculto: enderecoOculto(a),
        endereco: texto(a.street).slice(0, 100), numero: texto(a.streetNumber).slice(0, 10), complemento: texto(a.streetComplement).slice(0, 255),
        bairro: texto(a.district).slice(0, 100), cidade: texto(a.city).slice(0, 50), estado: uf(a.state),
        cep: cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '', ibge: /^\d{7}$/.test(texto(a.ibge)) ? texto(a.ibge) : '', nome: texto(a.name),
    };
}

/** Endereço do pedido pela opção "Endereço do pedido" (entrega ou cobrança), como o desktop. */
function enderecoDoPedido(conf, pedido) {
    const e = conf.enderecoPedido === 'COBRANCA' && pedido.billing ? pedido.billing : pedido.shipping;
    return endereco(e) || endereco(pedido.shipping) || endereco(pedido.billing) || {};
}

/** Endereço do pedido oculto pelo marketplace e o pedido ainda dentro do prazo de espera (sem data: não espera). */
function aguardarEnderecoOculto(conf, pedido, agora = Date.now()) {
    if (!enderecoDoPedido(conf, pedido).oculto) return false;
    const criado = new Date(texto(pedido.createdAt)).getTime();
    return Number.isFinite(criado) && agora - criado < LIMITE_ENDERECO_OCULTO_HORAS * 3600000;
}

/** Dados do cliente (billing). */
function dadosCliente(conf, pedido) {
    const b = pedido.billing || {};
    const doc = documentos.limpar(b.documentId);
    const end = enderecoDoPedido(conf, pedido);
    const fone = telefone(b.phone);
    const pj = doc.length === 14;
    const nome = (texto(b.name) || end.nome || 'Cliente do marketplace').slice(0, 100);
    return {
        tipo: pj ? 'J' : 'F', nome, apelido: nome, doc: doc ? documentos.formatar(doc) : '', docDigitos: doc, email: texto(b.email).slice(0, 100),
        telefone: fone.length === 13 ? fone : '', celular: fone.length === 14 ? fone : '', rg: texto(b.stateRegistrationId) || (pj ? 'ISENTO' : ''),
        ...end,
    };
}

/** Itens do pedido: [{ sku, nome, quantidade, unitario, desconto, kit? }] (kit → componentes, como o desktop). */
function itens(pedido) {
    const lista = [];
    for (const i of Array.isArray(pedido.orderItems) ? pedido.orderItems : []) {
        const q = n(i.quantity);
        const componentes = i.isKit && i.kitDetails && Array.isArray(i.kitDetails.components) ? i.kitDetails.components : null;
        if (componentes && componentes.length) {
            for (const c of componentes) {
                const qc = n(c.quantity) || 1;
                lista.push({ sku: texto(c.productId), nome: texto(i.name), quantidade: q * qc, unitario: r2(n(c.price) / qc), desconto: 0, kit: texto(i.sku) });
            }
            continue;
        }
        const discount = r2(i.discount);
        const unitDiscount = n(i.unitDiscount);
        const confere = discount > 0 && Math.abs(r2(unitDiscount * q) - discount) < 0.01;
        lista.push({
            sku: texto(i.sku), nome: texto(i.name), quantidade: q, unitario: r2(confere ? n(i.originalPrice) : n(i.originalPrice) - unitDiscount),
            desconto: confere ? discount : 0, original: n(i.originalPrice),
        });
    }
    return lista;
}

/** Resumo para a tela (sem o JSON inteiro, sem e-mail/telefone). */
function resumo(conf, pedido) {
    const c = dadosCliente(conf, pedido);
    const e = enderecoDoPedido(conf, pedido);
    return {
        numero: texto(pedido.orderId), status: texto(pedido.status), criado_em: dataMarketplace(pedido.createdAt),
        canal: { id: n(pedido.saleChannel) || null, nome: texto(pedido.saleChannelName), pedido: texto(pedido.saleChannelOrderId) },
        cliente: { nome: c.nome, documento: c.doc },
        entrega: { cidade: e.cidade, estado: e.estado, cep: e.cep, transportadora: texto(pedido.shipping && pedido.shipping.shippingName) },
        itens: itens(pedido).map((i) => ({ sku: i.sku, nome: i.nome, quantidade: i.quantidade, preco: i.unitario, desconto: i.desconto, kit: i.kit || null })),
        totais: { frete: r2(pedido.shippingCost), juros: r2(pedido.interest), desconto: r2(pedido.discount), total: r2(pedido.totalAmount) },
        pagamento: (Array.isArray(pedido.payments) ? pedido.payments : []).map((p) => ({ metodo: texto(p.method), parcelas: n(p.installments) || 1, valor: r2(p.value) })),
    };
}

// ------------------------------------------------------------------------------------------------- pedido_plug4market

async function registroDo(empresaId, idMarketplace, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ID, EMPRESA_ID, PLUG4MARKET_ID, NUMERO_PEDIDO, PEDIDO_ID, SITUACAO, PENDENCIA, MENSAGEM, TENTATIVAS, STATUS_PLUG4MARKET,
            DATE_FORMAT(UPDATED_AT_PLUG4MARKET, '%Y-%m-%d %H:%i:%s') AS UPDATED_AT_PLUG4MARKET,
            IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR
          FROM ${B('principal')}.pedido_plug4market WHERE EMPRESA_ID = :empresa AND PLUG4MARKET_ID = :id ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: Number(empresaId), id: String(idMarketplace) }, transaction);
    return l || null;
}

async function registrarLeitura(conf, pedido) {
    const r = resumo(conf, pedido);
    await executar(`INSERT INTO ${B('principal')}.pedido_plug4market (EMPRESA_ID, PLUG4MARKET_ID, NUMERO_PEDIDO, PEDIDO_CANAL, CANAL_VENDA_ID, CANAL_NOME,
            STATUS_PLUG4MARKET, DATA_PEDIDO_PLUG4MARKET, CLIENTE_NOME, CLIENTE_DOCUMENTO, VALOR_TOTAL, RESUMO, SITUACAO, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :id, :numero, :canalPedido, :canal, :canalNome, :status, :criado, :nome, :doc, :total, :resumo, 'P', 0, NOW())
        ON DUPLICATE KEY UPDATE NUMERO_PEDIDO = VALUES(NUMERO_PEDIDO), PEDIDO_CANAL = VALUES(PEDIDO_CANAL), CANAL_VENDA_ID = VALUES(CANAL_VENDA_ID),
            CANAL_NOME = VALUES(CANAL_NOME), STATUS_PLUG4MARKET = VALUES(STATUS_PLUG4MARKET), DATA_PEDIDO_PLUG4MARKET = VALUES(DATA_PEDIDO_PLUG4MARKET),
            CLIENTE_NOME = VALUES(CLIENTE_NOME), CLIENTE_DOCUMENTO = IFNULL(VALUES(CLIENTE_DOCUMENTO), CLIENTE_DOCUMENTO), VALOR_TOTAL = VALUES(VALOR_TOTAL), RESUMO = VALUES(RESUMO)`, {
        empresa: conf.empresaId, id: String(pedido.id).slice(0, 100), numero: texto(pedido.orderId).slice(0, 50), canalPedido: texto(pedido.saleChannelOrderId).slice(0, 60) || null,
        canal: n(pedido.saleChannel) || null, canalNome: texto(pedido.saleChannelName).slice(0, 60) || null, status: texto(pedido.status).slice(0, 20) || null,
        criado: dataMarketplace(pedido.createdAt), nome: r.cliente.nome.slice(0, 100) || null, doc: r.cliente.documento || null, total: r2(pedido.totalAmount),
        resumo: JSON.stringify(r),
    });
    return registroDo(conf.empresaId, pedido.id);
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_plug4market SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
}

const textoPendencia = (lista) => {
    const t = [...new Set(lista.filter(Boolean))].join(' · ');
    return t ? (t.length > 200 ? `${t.slice(0, 197)}...` : t) : null;
};

async function registrarErro(registro, pedido, erro) {
    const tentativas = Math.min(255, (Number(registro.TENTATIVAS) || 0) + 1);
    const espera = ESPERAS_MINUTOS[tentativas - 1];
    const lista = erro instanceof Pendencia ? erro.lista : [`Erro ao importar: ${erro && erro.message ? erro.message : erro}`];
    // Espera sem gastar tentativa (endereço oculto): volta a ser lido em aguardarMin
    const aguardar = erro instanceof Pendencia && erro.aguardarMin > 0;
    await marcar(registro.ID, {
        SITUACAO: 'E', PENDENCIA: textoPendencia(lista), MENSAGEM: lista.join('\n').slice(0, 5000),
        TENTATIVAS: aguardar ? Math.min(255, Number(registro.TENTATIVAS) || 0) : tentativas,
        PROXIMA_TENTATIVA: aguardar ? horaLocal(erro.aguardarMin) : (tentativas < MAX_TENTATIVAS && espera ? horaLocal(espera) : null),
        UPDATED_AT_PLUG4MARKET: dataMarketplace(pedido.updatedAt),
    });
    return { resultado: 'erro', pendencia: textoPendencia(lista) };
}

// ------------------------------------------------------------------------------------------------- cadastros do pedido

/**
 * SKUs → produtos (produto_plug4market_anuncio) ou serviços padronizados (padronizado_plug4market_anuncio) da empresa.
 * Devolve { produtos: Map(sku → produto), padronizados: Map(sku → padronizado), problemas: [] }. SKU ligado a mais de um
 * produto (ou padronizado) na empresa é problema: o desktop pegava o primeiro.
 */
async function itensDosSkus(empresaId, lista) {
    const skus = [...new Set(lista.map((i) => i.sku).filter(Boolean))];
    const problemas = [];
    const produtos = new Map();
    const padronizados = new Map();
    const prods = skus.length ? await consultar(`SELECT DISTINCT TRIM(a.PLUG4MARKET_ID) AS sku, a.PRODUTO_ID AS id FROM ${B('publico')}.produto_plug4market_anuncio a
        JOIN ${B('publico')}.cad_prod p ON p.CODIGO = a.PRODUTO_ID WHERE a.EMPRESA_ID = :empresa AND TRIM(a.PLUG4MARKET_ID) IN (:skus)`, { empresa: Number(empresaId), skus }) : [];
    const pads = skus.length ? await consultar(`SELECT DISTINCT TRIM(a.PLUG4MARKET_ID) AS sku, a.PADRONIZADO_ID AS id FROM ${B('publico')}.padronizado_plug4market_anuncio a
        WHERE a.EMPRESA_ID = :empresa AND TRIM(a.PLUG4MARKET_ID) IN (:skus)`, { empresa: Number(empresaId), skus }).catch(() => []) : [];
    for (const i of lista) {
        if (!i.sku) { problemas.push(`Item "${i.nome}" sem SKU no marketplace`); continue; }
        if (produtos.has(i.sku) || padronizados.has(i.sku)) continue;
        const p = [...new Set(prods.filter((l) => String(l.sku) === i.sku).map((l) => Number(l.id)))];
        const s = [...new Set(pads.filter((l) => String(l.sku) === i.sku).map((l) => Number(l.id)))];
        if (p.length > 1) problemas.push(`SKU ${i.sku} repetido no cadastro: ligado aos produtos ${p.join(', ')} nesta empresa — deixe o SKU em um anúncio só`);
        else if (p.length === 1) produtos.set(i.sku, p[0]);
        else if (s.length > 1) problemas.push(`SKU ${i.sku} repetido no cadastro: ligado aos serviços padronizados ${s.join(', ')} nesta empresa — deixe o SKU em um anúncio só`);
        else if (s.length === 1) padronizados.set(i.sku, s[0]);
        else problemas.push(`Produto não encontrado: SKU ${i.sku}${i.kit ? ` (componente do kit ${i.kit})` : ''} (${i.nome}) — ligue o SKU a um anúncio do produto nesta empresa`);
    }
    return { produtos, padronizados, problemas };
}

async function itensDoPadronizado(padronizado) {
    return consultar(`SELECT PROD_SERV AS produto, QUANTIDADE AS quantidade, IFNULL(VALOR_TOTAL, 0) AS total FROM ${B('publico')}.ite_padr
        WHERE PADRONIZADO = :p ORDER BY SEQ`, { p: Number(padronizado) });
}

/** Vendedor, tipo de recebimento e forma de pagamento pelo canal (vendedores_sax_plug4market). */
async function vendedorDoCanal(conf, canal) {
    if (!conf.id || !texto(canal)) return null;
    const [v] = await consultar(`SELECT v.USUARIO_ID AS vendedor, NULLIF(v.TIPO_RECEBIMENTO_ID, 0) AS tipo, NULLIF(v.FORMA_PAGAMENTO_ID, 0) AS forma
          FROM ${B('principal')}.vendedores_sax_plug4market v JOIN ${B('publico')}.cad_vend c ON c.CODIGO = v.USUARIO_ID
         WHERE v.INTEGRACAO_PLUG4MARKET_ID = :integracao AND TRIM(v.PLUG4MARKET_ID) = :canal ORDER BY v.ID LIMIT 1`, { integracao: conf.id, canal: texto(canal) });
    return v ? { vendedor: n(v.vendedor), tipo: n(v.tipo), forma: n(v.forma) } : null;
}

async function intermediadorDoCanal(canal) {
    const [f] = await consultar(`SELECT FORNECEDOR_ID AS codigo FROM ${B('publico')}.fornecedor_marketplaces_ids
        WHERE MARKETPLACE = '${MARKETPLACE}' AND TRIM(MARKETPLACE_ID) = :canal ORDER BY FORNECEDOR_ID LIMIT 1`, { canal: texto(canal) });
    return f ? n(f.codigo) : 0;
}

async function canalDeVenda(canal) {
    const [c] = await consultar(`SELECT ID AS id, IFNULL(IMPORTAR_VALOR_FRETE_PEDIDOS, 'N') AS frete FROM ${B('principal')}.canais_vendas_plug4market
        WHERE CANAL_VENDA_ID = :canal AND IFNULL(ATIVO, 'S') = 'S' ORDER BY ID LIMIT 1`, { canal: n(canal) }).catch(() => []);
    return c || null;
}

/** Transportadora: por estado (com a opção), pelo nome do envio (cad_forn.PLUG4MARKET_ID) ou a padrão. */
async function transportadoraDoPedido(conf, pedido, ufEntrega) {
    if (conf.flags.integra_transportadora_estado && ufEntrega) {
        const [t] = await consultar(`SELECT cf.CODIGO AS codigo FROM ${B('publico')}.cad_forn cf JOIN ${B('publico')}.fornecedor_plug4market_estados e ON e.FORNECEDOR_ID = cf.CODIGO
            WHERE UPPER(TRIM(e.ESTADO)) = :uf ORDER BY cf.CODIGO LIMIT 1`, { uf: ufEntrega }).catch(() => []);
        if (t) return { codigo: n(t.codigo) };
        return { problema: `Transportadora para o estado ${ufEntrega} não encontrada (cadastre a transportadora por estado do MaestriaTech Marketplace)` };
    }
    const nome = texto(pedido.shipping && pedido.shipping.shippingName);
    if (nome) {
        const [t] = await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_forn WHERE TRIM(PLUG4MARKET_ID) = :nome ORDER BY CODIGO LIMIT 1`, { nome });
        if (t) return { codigo: n(t.codigo) };
        if (!conf.codigos.transportador_padrao_id) return { problema: `Transportadora "${nome}" não encontrada (informe o nome do envio no campo MaestriaTech Marketplace da transportadora ou a transportadora padrão da integração)` };
    }
    if (conf.codigos.transportador_padrao_id) return { codigo: conf.codigos.transportador_padrao_id };
    return { problema: 'Transportadora padrão não cadastrada na integração' };
}

async function codigoIbge(cidade, estado, informado = '') {
    if (/^\d{7}$/.test(texto(informado))) return texto(informado);
    if (!cidade || !UF_CODIGO[estado]) return '';
    try {
        const [l] = await consultar(`SELECT CODIGO_IBGE AS ibge FROM ${B('publico')}.municipios WHERE UF = :uf AND UPPER(NOME) IN (:nomes) LIMIT 1`,
            { uf: String(UF_CODIGO[estado]), nomes: [...new Set([String(cidade).toUpperCase(), semAcento(cidade)])] });
        return l && Number(l.ibge) ? String(l.ibge) : '';
    } catch (e) { return ''; }
}

const ROTULOS_CLIENTE = {
    nome: 'Nome', apelido: 'Nome fantasia', doc: 'CPF/CNPJ', email: 'E-mail', telefone: 'Telefone comercial', celular: 'Celular', endereco: 'Endereço',
    numero: 'Número', complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', cep: 'CEP',
};
const CAMPOS_ENDERECO = ['endereco', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'cep'];

/**
 * Cliente pelo CPF/CNPJ (sem diferenciar a formatação) ou, sem documento, pelo e-mail (como o desktop). Existente: recebe o
 * endereço do pedido (como o desktop) e o e-mail/telefone vazios. Novo: cadastrado pelo serviço de clientes.
 */
async function resolverCliente(dados, req) {
    const auditoria = require('../../../utils/auditoria');
    const cond = dados.docDigitos
        ? `UPPER(REPLACE(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', ''), ' ', '')) = :d`
        : 'LOWER(TRIM(EMAIL)) = :d';
    const valor = dados.docDigitos || dados.email.toLowerCase();
    if (!valor) throw new Pendencia('Pedido sem CPF/CNPJ e sem e-mail do cliente');
    const achados = await consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido, TRIM(EMAIL) AS email, TRIM(TELEFONE_COM) AS telefone,
            TRIM(CELULAR) AS celular, TRIM(ENDERECO) AS endereco, TRIM(NUMERO) AS numero, TRIM(COMPLEMENTO) AS complemento, TRIM(BAIRRO) AS bairro,
            TRIM(CIDADE) AS cidade, TRIM(ESTADO) AS estado, TRIM(CEP) AS cep
          FROM ${B('publico')}.cad_clie WHERE ${cond} ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 2`, { d: valor });
    const vazio = (v) => !String(v ?? '').trim() || String(v).replace(/\D/g, '').replace(/0/g, '') === '';
    if (achados.length) {
        const atual = achados[0];
        const novos = {};
        for (const campo of ['email', 'telefone', 'celular']) if (dados[campo] && vazio(atual[campo])) novos[campo] = dados[campo];
        // Endereço oculto pelo marketplace ("XXXXXXX", CEP 00000-000) nunca substitui o do cadastro
        if (dados.endereco && dados.cep && !dados.oculto) for (const c of CAMPOS_ENDERECO) if (texto(dados[c]) !== texto(atual[c])) novos[c] = dados[c];
        if (Object.keys(novos).length) {
            if (novos.cidade || novos.estado) novos.codigo_ibge = await codigoIbge(dados.cidade, dados.estado, dados.ibge);
            await require('../../geral/cliente').update({ codigo: atual.codigo, ...novos });
            const chaves = Object.keys(novos).filter((k) => ROTULOS_CLIENTE[k]);
            await auditoria.registrar(reqSistema(req), {
                tabela: 'cad_clie', entidade: 'Cliente', registroId: atual.codigo, acao: 'A', rotulos: ROTULOS_CLIENTE,
                antes: Object.fromEntries(chaves.map((k) => [k, atual[k] || ''])), depois: Object.fromEntries(chaves.map((k) => [k, novos[k]])),
                descricao: `${atual.apelido || atual.nome}: endereço atualizado pelo pedido do MaestriaTech Marketplace`,
            });
        }
        return { codigo: Number(atual.codigo), criado: false, atualizado: Object.keys(novos).length > 0, endereco: atual };
    }
    if (!dados.docDigitos) throw new Pendencia(`Cliente sem CPF/CNPJ e sem cadastro pelo e-mail ${dados.email}: o MaestriaTech não cadastra cliente sem documento`);
    const Cliente = require('../../../models/geral/cliente');
    const regras = await require('../../../utils/parametros_cliente').regras().catch(() => ({}));
    const novo = {
        tipo: dados.tipo, nome: dados.nome, apelido: dados.apelido, doc: dados.doc, rg: dados.rg, email: dados.email, telefone: dados.telefone, celular: dados.celular,
        endereco: dados.endereco, numero: dados.numero, complemento: dados.complemento, bairro: dados.bairro, cidade: dados.cidade, estado: dados.estado, cep: dados.cep,
        codigo_ibge: await codigoIbge(dados.cidade, dados.estado, dados.ibge), pais: '1058', ativo: 'S',
        consumidor_final: dados.tipo === 'F' ? 'S' : (regras.consumidor_final_padrao ? 'S' : 'N'), indicador_presenca: 2,
        observacoes: '', obs_bancaria: '', obs_comercial1: '', obs_comercial2: '', obs_comercial3: '', obs_pessoal: '', subregioes: [], contatos: [],
    };
    for (const [nome, attr] of Object.entries((Cliente && Cliente.rawAttributes) || {})) {
        if (nome === 'codigo' || attr.allowNull !== false || novo[nome] !== undefined) continue;
        novo[nome] = /INT|DECIMAL|FLOAT|DOUBLE/.test(String(attr.type && attr.type.key)) ? 0 : '';
    }
    const criado = await require('../../geral/cliente').create(novo);
    const codigo = Number(criado && criado.codigo);
    await auditoria.registrar(reqSistema(req), {
        tabela: 'cad_clie', entidade: 'Cliente', registroId: codigo, acao: 'I', antes: null, rotulos: ROTULOS_CLIENTE,
        depois: Object.fromEntries(Object.keys(ROTULOS_CLIENTE).map((k) => [k, novo[k]])),
        descricao: `${dados.nome}: cadastrado pelo pedido do MaestriaTech Marketplace`,
    });
    return { codigo, criado: true, atualizado: false };
}

// ------------------------------------------------------------------------------------------------- montagem e gravação

/**
 * Situação no SAX do pedido novo: CREATED → EA; APPROVED → AI ou EA ("Gravar os pedidos aprovados como"); já faturado no
 * marketplace (INVOICED/SHIPPED/COMPLETED, etapa 5) → AI, faturado em seguida pelo "Faturamento por canal".
 */
function situacaoNova(conf, statusMarketplace) {
    if (STATUS_FATURADOS.includes(statusMarketplace)) return 'AI';
    if (statusMarketplace === 'APPROVED' && conf.gravarComo !== 'ORCAMENTO') return 'AI';
    return 'EA';
}

/** Tudo o que o pedido precisa antes de gravar (não grava nada; o cliente é resolvido na gravação). */
async function montar(conf, pedido) {
    const problemas = [];
    const avisos = [];
    const lista = itens(pedido);
    if (!lista.length) problemas.push('Pedido sem produtos');
    const skus = await itensDosSkus(conf.empresaId, lista);
    problemas.push(...skus.problemas);
    const end = enderecoDoPedido(conf, pedido);
    if (!end.cep || !end.endereco) problemas.push('Pedido sem endereço (CEP e rua)');
    const canal = texto(pedido.saleChannel);
    const v = await vendedorDoCanal(conf, canal);
    const vendedor = (v && v.vendedor) || conf.codigos.vendedor_padrao_id || 0;
    if (!vendedor) problemas.push(`Vendedor do canal ${canal || '(sem canal)'} não encontrado: ligue o canal a um vendedor em "Vendedores por canal" da integração`);
    else if (!v && canal) avisos.push(`Canal ${canal} sem vendedor em "Vendedores por canal": usado o vendedor padrão`);
    const intermediador = canal ? await intermediadorDoCanal(canal) : 0;
    if (!intermediador) problemas.push(`Fornecedor marketplace/intermediador do canal ${canal || '(sem canal)'} não encontrado (cadastre o canal no fornecedor, em Marketplaces, como MaestriaTech Marketplace)`);
    const t = await transportadoraDoPedido(conf, pedido, end.estado);
    if (t.problema) problemas.push(t.problema);
    const tipo = (v && v.tipo) || conf.codigos.tipo_recebimento_pedido_id || 0;
    if (!tipo) problemas.push('Sem tipo de recebimento: configure o do canal ou o padrão da integração');
    const forma = (v && v.forma) || conf.codigos.forma_pagamento_pedido_id || 0;
    const situacao = situacaoNova(conf, texto(pedido.status));
    // Nota do marketplace (pedido já faturado lá): o pedido fica na empresa do CNPJ emitente, como o desktop
    const fat = faturamento();
    const nota = fat.notaDoMarketplace(pedido);
    const emitente = nota && nota.cnpjEmitente ? await fat.empresaDoCnpj(nota.cnpjEmitente) : 0;
    if (nota && nota.cnpjEmitente && !emitente) avisos.push(`CNPJ emitente da nota do marketplace (${nota.cnpjEmitente}) não é de nenhuma empresa do MaestriaTech: pedido gravado na empresa da integração`);
    const filial = emitente || conf.empresaId;
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(filial);
    if (situacao === 'AI' && !transacao) problemas.push(`Pedido aprovado sem transação de venda: preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas${filial !== conf.empresaId ? ` (empresa ${filial}, a do CNPJ emitente da nota)` : ''}`);
    if (!(conf.codigos.setor_estoque_pedido_id)) avisos.push('Sem setor de estoque dos pedidos na integração: usado o setor 1, como o desktop');
    if (conf.flags.calcular_ipi_pedido) avisos.push('"Calcular o IPI no pedido" ligado: os impostos foram calculados pelo MaestriaTech sobre o preço do marketplace; confira o total');
    if (problemas.length) throw new Pendencia(problemas);

    // Itens (padronizado → itens do padronizado, rateando o preço pelo valor de cada item, como o desktop)
    const produtos = [];
    for (const i of lista) {
        const pad = skus.padronizados.get(i.sku);
        if (!pad) { produtos.push({ produto: skus.produtos.get(i.sku), quantidade: i.quantidade, unitario: i.unitario, desconto: i.desconto, padronizado: 0 }); continue; }
        const its = await itensDoPadronizado(pad);
        if (!its.length) throw new Pendencia(`O serviço padronizado ${pad} (SKU ${i.sku}) não tem itens`);
        const soma = its.reduce((s, x) => s + n(x.total), 0);
        for (const x of its) {
            const perc = soma > 0 ? n(x.total) / soma : 1 / its.length;
            const qi = n(x.quantidade) || 1;
            produtos.push({ produto: Number(x.produto), quantidade: qi * i.quantidade, unitario: r2((i.unitario * perc) / qi), desconto: r2(i.desconto * perc), padronizado: pad });
        }
    }
    produtos.forEach((p, k) => { p.sequencia = k + 1; p.bruto = r2(p.quantidade * p.unitario); p.impostos = {}; });
    const bloqueados = await require('../../precos').bloqueio.conferir(produtos.map((p) => p.produto));
    if (bloqueados.length) throw new Pendencia(bloqueados);

    const canalSax = await canalDeVenda(canal);
    const valorFrete = canalSax && canalSax.frete === 'S' ? r2(pedido.shippingCost) : 0;
    const v2 = vendas();
    const [fp] = forma ? await consultar(`SELECT IFNULL(DIAS_ENTRADA, 0) AS dias FROM ${B('publico')}.cad_fpgt WHERE CODIGO = :f`, { f: forma }) : [];
    const vencimento = horaLocal(n(fp && fp.dias) * 1440).slice(0, 10);
    // pedido parceiro (mesma regra do desktop, CanalPlug4MarketEhLojaVirtual, 02/12/2026): nos marketplaces, o código do
    // pedido no canal (saleChannelOrderId), o número do arquivo de liberações usado na conciliação, e o orderIdCustom só
    // quando ele vier vazio/null; nas lojas virtuais, o orderIdCustom (número que o cliente vê na loja) e, sem ele, o do canal
    const valido = (v) => (texto(v) && texto(v).toLowerCase() !== 'null' ? texto(v) : '');
    const parceiro = lojaVirtual(n(pedido.saleChannel), pedido.saleChannelName)
        ? valido(pedido.orderIdCustom) || valido(pedido.saleChannelOrderId)
        : valido(pedido.saleChannelOrderId) || valido(pedido.orderIdCustom);
    // Fulfillment (OrderType 1) da Magalu, B2W e Mercado Livre: marcado no pedido como o desktop (o faturamento manual recusa)
    const colFulfillment = fat.tipoPedido(pedido) === 1 ? fat.FULFILLMENT_DO_CANAL[n(canal)] : null;
    const statusFulfillment = fat.ehFulfillment(conf, pedido) && conf.codigos.status_pedido_fulfillment_id ? conf.codigos.status_pedido_fulfillment_id : 0;
    const cab = {
        FILIAL: filial, VENDEDOR: vendedor, SETOR: conf.codigos.setor_estoque_pedido_id || 1,
        TABELA_PRECO_ID: conf.codigos.tabela_preco_pedido_id || conf.codigos.tabela_preco_produto_id || 0, FORMA_PAGAMENTO: forma, TRANSPORTADORA: t.codigo,
        FRETE: conf.modalidadeFrete || 'C', VALOR_FRETE: valorFrete, OUTRAS_DESPESAS: r2(pedido.interest),
        ID_INTERNA: texto(pedido.orderId).slice(0, 30), COD_EXTERNO: Number(String(pedido.orderId || '').replace(/\D/g, '').slice(-9)) || 0,
        PLUG4MARKET: 'S', PLUG4MARKET_ID: String(pedido.id).slice(0, 100), CANAL_VENDA_PLUG4MARKET_ID: n(canal), MARKETPLACE: 'S', INDICADOR_PRESENCA: 2,
        MARKETPLACE_INTERMEDIADOR_ID: intermediador, PEDIDO_PARCEIRO_PRECODE: parceiro.slice(0, 60) || null,
        DATA_ATUALIZACAO_INTEGRACAO: dataMarketplace(pedido.updatedAt) || dataMarketplace(pedido.createdAt),
        ...(dataMarketplace(pedido.estimatedDeliveredAt) ? { PREVISAO_ENTREGA: dataMarketplace(pedido.estimatedDeliveredAt).slice(0, 10) } : {}),
        ...(statusFulfillment ? { STATUS: statusFulfillment } : (conf.codigos.status_pedido_id ? { STATUS: conf.codigos.status_pedido_id } : {})),
        ...(colFulfillment ? { [colFulfillment]: 'S' } : {}),
        OBSERVACOES: v2.paraLatin1(`note: ${texto(pedido.note)} fulfillmentRefId: ${texto(pedido.fulfillmentRefId)} saleChannelDocumentId: ${texto(pedido.saleChannelDocumentId)} saleChannelOrderId: ${texto(pedido.saleChannelOrderId)} saleChannelName: ${texto(pedido.saleChannelName)}`).slice(0, 60000),
        ENDERECO_CLI: v2.paraLatin1(end.endereco), NUMERO_CLI: v2.paraLatin1(end.numero), COMPLEMENTO_CLI: v2.paraLatin1(end.complemento), BAIRRO_CLI: v2.paraLatin1(end.bairro),
        CIDADE_CLI: v2.paraLatin1(end.cidade), ESTADO_CLI: end.estado, CEP_CLI: end.cep, CODIGO_IBGE_CLI: await codigoIbge(end.cidade, end.estado, end.ibge),
    };
    const parcelas = [{ parcela: 1, valor: r2(n(pedido.totalAmount) - (valorFrete ? 0 : n(pedido.shippingCost))), vencimento, tipo_receb: tipo }];
    return { situacao, cab, produtos, parcelas, avisos, transacao, nota, emitente, dadosCli: dadosCliente(conf, pedido) };
}

/** Pedido do SAX que já tem este id da Plug4Market (inclusive gravado pelo desktop). */
async function pedidoExistente(idMarketplace) {
    const [o] = await consultar(`SELECT CODIGO AS codigo, SITUACAO AS situacao, FILIAL AS filial, DATE_FORMAT(DATA_ATUALIZACAO_INTEGRACAO, '%Y-%m-%d %H:%i:%s') AS atualizacao
        FROM ${B('principal')}.cad_orca WHERE PLUG4MARKET_ID = :id ORDER BY CODIGO LIMIT 1`, { id: String(idMarketplace) });
    return o || null;
}

async function enfileirarDepois(conf, codigo, produtos) {
    const retorno = require('./retorno');
    await retorno.enfileirar({ objeto: 'STATUS_PEDIDO', idObjeto: codigo, empresa: conf.empresaId }).catch((e) => console.error('[plug4market] fila da confirmação:', e.message));
    if (!conf.flags.integra_estoque_sincronizar_ped) return;
    for (const p of [...new Set(produtos.map((x) => x.produto))]) {
        await retorno.enfileirar({ objeto: 'ESTOQUE_PRODUTO', idObjeto: p, empresa: conf.empresaId }).catch(() => {});
    }
    for (const pad of [...new Set(produtos.map((x) => x.padronizado).filter(Boolean))]) {
        await retorno.enfileirar({ objeto: 'ESTOQUE_PADRONIZADO', idObjeto: pad, empresa: conf.empresaId }).catch(() => {});
    }
}

function ajustarParcelas(parcelas, total) {
    if (!parcelas.length) return parcelas;
    const q = parcelas.length;
    const base = Math.floor((total / q) * 100) / 100;
    return parcelas.map((p, i) => ({ ...p, valor: i === q - 1 ? r2(total - base * (q - 1)) : base }));
}

async function gravarNovo(conf, pedido, registro, m, ctx) {
    const g = gravacao();
    const v = vendas();
    const cliente = await resolverCliente(m.dadosCli, ctx.req);
    m.cab.CLIENTE = cliente.codigo;
    if (m.dadosCli.oculto) {
        // Passou o prazo de espera com o endereço ainda oculto: o pedido leva o endereço do cadastro, se houver um de verdade
        const e = cliente.endereco;
        if (e && e.endereco && e.cep && !enderecoOculto({ street: e.endereco, zipCode: e.cep })) {
            Object.assign(m.cab, {
                ENDERECO_CLI: v.paraLatin1(e.endereco), NUMERO_CLI: v.paraLatin1(e.numero), COMPLEMENTO_CLI: v.paraLatin1(e.complemento), BAIRRO_CLI: v.paraLatin1(e.bairro),
                CIDADE_CLI: v.paraLatin1(e.cidade), ESTADO_CLI: e.estado, CEP_CLI: e.cep, CODIGO_IBGE_CLI: await codigoIbge(e.cidade, e.estado),
            });
            m.avisos.push('Endereço oculto pelo marketplace: usado o endereço do cadastro do cliente; confira antes de faturar');
        } else {
            m.avisos.push('Endereço oculto pelo marketplace (XXXXXXX): corrija o endereço do cliente e do pedido antes de faturar');
        }
    }
    const quando = v.agora();
    await require('../../../controllers/vendas/pedido_venda_parametros').preencherPadroes({}, { cab: m.cab, parcelas: m.parcelas, os: false, dataCadastro: quando.data, paraLatin1: v.paraLatin1 });
    const erros = [];
    g.ratearDesconto(m.produtos, r2(m.produtos.reduce((s, p) => s + p.desconto, 0)));
    await g.validarCodigos(m.cab, m.produtos, [], m.parcelas, erros, true);
    if (erros.length) throw new Pendencia(erros);
    const avisos = [...m.avisos];
    const usuario = Number(ctx.req && ctx.req.userId) || 0;
    const codigo = await db().transaction(async (t) => {
        const atual = await registroDo(conf.empresaId, pedido.id, t, true);
        if (atual && Number(atual.PEDIDO_ID)) return -Number(atual.PEDIDO_ID);
        const imp = await g.calcularImpostos(null, {
            efetivo: m.cab, produtos: m.produtos, servicos: [], transaction: t,
            fiscal: { transacao: m.transacao, presenca: { nfe: 2, indice: 2 }, consumidor: null },
        });
        const totais = { ...g.totais(m.produtos, []), TOTAL_GERAL: r2(imp.totalGeral) };
        let parcelas = m.parcelas;
        const soma = r2(parcelas.reduce((s, p) => s + p.valor, 0));
        if (Math.abs(soma - totais.TOTAL_GERAL) > 0.05) {
            avisos.push(`Total no MaestriaTech (${totais.TOTAL_GERAL.toFixed(2).replace('.', ',')}) diferente do total do marketplace (${soma.toFixed(2).replace('.', ',')}): confira os impostos e a parcela`);
            parcelas = ajustarParcelas(parcelas, totais.TOTAL_GERAL);
        }
        const aprovado = m.situacao === 'AI';
        const id = await g.inserir('cad_orca', {
            TIPO: '1', SITUACAO: m.situacao, DATA_CADASTRO: quando.data, HORA_CADASTRO: quando.hora,
            ...(aprovado ? { DATA_PEDIDO: quando.data, HORA_PEDIDO: quando.hora, DATA_APROV: quando.data, HORA_APROV: quando.hora } : {}),
            LIG_ID_USUARIO: usuario, TABELA: 'P', STATUS: 0, QTDE_PARCELAS: parcelas.length, OBSERVACOES: '', OBSERVACOES2: '',
            ...m.cab, ...totais, ...imp.cabecalho, TRANSACAO: m.transacao || 0,
        }, t);
        const errosT = [];
        await g.gravarProdutos(id, m.produtos, m.cab.TABELA_PRECO_ID, t, errosT);
        await g.gravarParcelas(id, parcelas, t, errosT);
        if (errosT.length) throw new Pendencia(errosT);
        await g.gravarImpostosItens(id, imp, t);
        for (const p of m.produtos) if (p.padronizado) await g.atualizar('pro_orca', { PADRONIZADO: p.padronizado }, { ORCAMENTO: id, SEQUENCIA: p.sequencia }, t);
        await marcar(registro.ID, {
            PEDIDO_ID: id, SITUACAO: 'I', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
            UPDATED_AT_PLUG4MARKET: dataMarketplace(pedido.updatedAt),
        }, t);
        return id;
    });
    if (codigo < 0) return { resultado: 'sem_mudanca', pedido_id: -codigo };
    await enfileirarDepois(conf, codigo, m.produtos);
    let fat = { faturado: false, pendencias: [] };
    const resumoLog = await gravacao().resumoParaLog(codigo).catch(() => null);
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: m.situacao === 'AI' ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: resumoLog,
        descricao: `nº ${codigo} incluído pela integração MaestriaTech Marketplace (pedido ${pedido.orderId} do canal ${texto(pedido.saleChannelName) || texto(pedido.saleChannel)})${cliente.criado ? '; cliente cadastrado' : ''}`,
    });
    await require('../../../utils/auditoria').logDesktop(reqSistema(ctx.req), '5', `PEDIDO CADASTRADO PELA IMPORTACAO DE PEDIDOS MaestriaTech Marketplace (MaestriaTech) CODIGO MaestriaTech: ${codigo} CODIGO MaestriaTech Marketplace: ${pedido.orderId}`).catch(() => {});
    // Faturamento automático pelo "Faturamento por canal" (etapa 5): falha vira pendência, o pedido fica
    let msgComissao = null;
    if (m.situacao === 'AI') {
        msgComissao = await comissaoDepois(codigo, ctx, 'CALCULADA NA IMPORTACAO');
        fat = await faturarDepois(conf, pedido, codigo, ctx, { nota: m.nota, emitente: m.emitente });
        if (fat.pendencias.length || fat.descricao) {
            const lista = [...fat.pendencias, ...avisos];
            await marcar(registro.ID, { PENDENCIA: textoPendencia(lista), MENSAGEM: [fat.descricao ? `Pedido ${fat.descricao}` : '', ...lista].filter(Boolean).join('\n') || null });
            avisos.splice(0, avisos.length, ...lista);
        }
        await acrescentarMensagem(registro.ID, msgComissao);
    }
    return { resultado: 'importado', pedido_id: codigo, situacao: fat.faturado ? 'FI' : m.situacao, faturado: fat.faturado, nota_id: fat.nota || null, cliente_criado: cliente.criado, pendencia: textoPendencia(avisos) };
}

/**
 * Comissão marketplace do pedido pelas regras (como o desktop, ao gravar o pedido; aqui também ao aprovar o orçamento e
 * ao cancelar): troca só os lançamentos da regra e não mexe no pedido já conciliado. Falha não impede a importação nem o
 * faturamento: devolve a mensagem para o pedido (o recálculo do Gerenciador de comissões corrige). Base sem as tabelas
 * de comissão marketplace: nada a fazer. Devolve a mensagem ou null.
 */
async function comissaoDepois(codigo, ctx, motivo) {
    try {
        const r = await (ctx.recalcularComissao || require('../../vendas/gestao_comissao_marketplace/recalculo').recalcularPedido)(codigo);
        if (r.resultado === 'calculada') {
            const valor = Number(r.total || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            await require('../../../utils/auditoria').logDesktop(reqSistema(ctx.req), '5',
                `PEDIDO ${codigo}: COMISSAO MARKETPLACE ${motivo} PELA INTEGRACAO MaestriaTech Marketplace (MaestriaTech): R$ ${valor} EM ${r.lancamentos} LANCAMENTO(S)`).catch(() => {});
        }
        return null;
    } catch (e) {
        // Base sem as tabelas de comissão marketplace (422 da estrutura ou tabela inexistente): nada a calcular
        if (e.status === 422 || e.statusCode === 422 || /doesn't exist|ER_NO_SUCH_TABLE/i.test(`${e.code || ''} ${e.message || ''}`)) return null;
        console.error('[plug4market] comissão marketplace do pedido', codigo, e.message);
        return `Comissão marketplace não calculada: ${e.message} (use o recálculo do Gerenciador de comissões marketplace)`;
    }
}

/** Acrescenta uma linha à mensagem do pedido lido (sem mexer na pendência). */
async function acrescentarMensagem(registroId, linha) {
    if (!linha) return;
    await executar(`UPDATE ${B('principal')}.pedido_plug4market SET MENSAGEM = CONCAT_WS('\n', NULLIF(MENSAGEM, ''), :linha) WHERE ID = :id`, { linha, id: Number(registroId) }).catch(() => {});
}

/**
 * Fatura o pedido pelo "Faturamento por canal" (faturamento.js). Pedido já faturado no marketplace sem linha para o canal:
 * fica aprovado, com aviso (o desktop o marcava faturado sem nota). Devolve { faturado, nota, descricao, pendencias }.
 */
async function faturarDepois(conf, pedido, codigo, ctx, { nota = undefined, emitente = undefined } = {}) {
    const fat = faturamento();
    const nf = nota === undefined ? fat.notaDoMarketplace(pedido) : nota;
    const emit = emitente === undefined ? (nf && nf.cnpjEmitente ? await fat.empresaDoCnpj(nf.cnpjEmitente) : 0) : emitente;
    const r = await fat.faturarPedido(conf, codigo, {
        req: ctx.req, nota: nf, fulfillment: fat.ehFulfillment(conf, pedido), empresaEmitente: emit, numero: texto(pedido.orderId),
        faturar: ctx.faturar, criarNotificacao: ctx.criarNotificacao,
    });
    if (r.resultado === 'faturado') return { faturado: true, nota: r.nota, descricao: r.descricao, pendencias: r.pendencias };
    if (r.resultado === 'sem_regra' && STATUS_FATURADOS.includes(texto(pedido.status))) {
        const canal = `${texto(pedido.saleChannelName) || texto(pedido.saleChannel)}${fat.ehFulfillment(conf, pedido) ? ' (fulfillment)' : ''}`;
        let msg = `Pedido faturado no marketplace sem linha no "Faturamento por canal" para o canal ${canal}: ficou aprovado no MaestriaTech, sem nota`;
        if (r.motivo === 'cnpj') {
            const porque = !nf || !nf.cnpjEmitente ? 'o marketplace não mandou o XML da nota'
                : !emit ? `o CNPJ ${nf.cnpjEmitente} não é de empresa do MaestriaTech` : `a nota é da empresa ${emit}`;
            msg = `Linha do "Faturamento por canal" do canal ${canal} só para a empresa do CNPJ emitente e ${porque}: ficou aprovado no MaestriaTech, sem nota`;
        }
        await fat.avisar(conf, { pedido: codigo, numero: texto(pedido.orderId), mensagem: msg, req: ctx.req, criar: ctx.criarNotificacao });
        return { faturado: false, pendencias: [msg] };
    }
    return { faturado: false, pendencias: r.pendencias || [] };
}

/**
 * Pedido que o SAX já tem e que precisa do faturamento: chegou faturado no marketplace (EA/AI) ou "Reprocessar" de um pedido
 * com o faturamento pendente. Orçamento (EA) vira pedido aprovado antes (o desktop o marcava faturado direto).
 */
async function faturarExistente(conf, pedido, registro, existente, ctx) {
    const v = vendas();
    const codigo = Number(existente.codigo);
    const alteradoEm = dataMarketplace(pedido.updatedAt);
    let msgComissao = null;
    if (existente.situacao === 'EA') {
        const quando = v.agora();
        const ok = await db().transaction(async (t) => {
            const atual = await v.registroParaAcao(codigo, t);
            if (!atual || atual.situacao !== 'EA') return false;
            await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'AI', DATA_PEDIDO = :data, HORA_PEDIDO = :hora, DATA_APROV = :data, HORA_APROV = :hora
                WHERE CODIGO = :codigo AND SITUACAO = 'EA'`, { data: quando.data, hora: quando.hora, codigo }, t);
            return true;
        });
        if (ok) {
            await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
                ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
                antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
                descricao: `nº ${codigo} aprovado pela integração MaestriaTech Marketplace: orçamento atualizado para pedido (pedido ${pedido.orderId} faturado no marketplace)`,
            });
            msgComissao = await comissaoDepois(codigo, ctx, 'CALCULADA NA APROVACAO');
        }
    }
    await executar(`UPDATE ${B('principal')}.cad_orca SET DATA_ATUALIZACAO_INTEGRACAO = :a WHERE CODIGO = :codigo`, { a: alteradoEm, codigo }).catch(() => {});
    const fat = await faturarDepois(conf, pedido, codigo, ctx);
    const lista = fat.pendencias;
    await marcar(registro.ID, {
        PEDIDO_ID: codigo, SITUACAO: 'I', TENTATIVAS: 0, PROXIMA_TENTATIVA: null, PENDENCIA: textoPendencia(lista),
        MENSAGEM: [fat.descricao ? `Pedido ${fat.descricao}` : '', ...lista, msgComissao].filter(Boolean).join('\n') || null, UPDATED_AT_PLUG4MARKET: alteradoEm,
    });
    if (fat.faturado) return { resultado: 'faturado', pedido_id: codigo, nota_id: fat.nota, pendencia: textoPendencia(lista) };
    if (lista.length) return { resultado: 'pendencia', pedido_id: codigo, pendencia: textoPendencia(lista) };
    return marcarJaImportado(registro, pedido, codigo);
}

/** O registro tem o faturamento pendente (falhou ou faltava a linha do canal)? Usado pelo "Reprocessar". */
const faturamentoPendente = (registro) => /Faturamento não feito|sem linha no "Faturamento por canal"|só para a empresa do CNPJ emitente/.test(`${registro.PENDENCIA || ''} ${registro.MENSAGEM || ''}`);

/** Orçamento (EA) que foi aprovado no marketplace: vira pedido aprovado (AI), como o desktop, se ainda não foi faturado. */
async function aprovarNoSax(conf, pedido, registro, existente, ctx) {
    const v = vendas();
    const codigo = Number(existente.codigo);
    const quando = v.agora();
    const ok = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual || atual.situacao !== 'EA') return false;
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'AI', DATA_PEDIDO = :data, HORA_PEDIDO = :hora, DATA_APROV = :data, HORA_APROV = :hora,
            DATA_ATUALIZACAO_INTEGRACAO = :atualizacao WHERE CODIGO = :codigo AND SITUACAO = 'EA'`,
        { data: quando.data, hora: quando.hora, atualizacao: dataMarketplace(pedido.updatedAt), codigo }, t);
        await marcar(registro.ID, { PEDIDO_ID: codigo, SITUACAO: 'I', PENDENCIA: null, UPDATED_AT_PLUG4MARKET: dataMarketplace(pedido.updatedAt) }, t);
        return true;
    });
    if (!ok) return marcarJaImportado(registro, pedido, codigo);
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
        descricao: `nº ${codigo} aprovado pela integração MaestriaTech Marketplace: orçamento atualizado para pedido (pedido ${pedido.orderId} aprovado no marketplace)`,
    });
    return { resultado: 'aprovado', pedido_id: codigo };
}

/** Cancelado no marketplace: cancela no SAX o orçamento ou pedido (EA/AI); faturado → aviso (como o desktop). */
async function cancelarNoSax(conf, pedido, registro, existente, ctx) {
    const v = vendas();
    const codigo = Number(existente.codigo);
    const quando = v.agora();
    const r = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual) return { aviso: `Cancelado no marketplace, mas o pedido ${codigo} não existe mais no MaestriaTech` };
        if (atual.situacao === 'CA') return { ja: true };
        if (!['EA', 'AI'].includes(atual.situacao) || Number(atual.faturado) > 0) return { aviso: `Pedido cancelado no marketplace já faturado no MaestriaTech (pedido ${codigo}): cancele ou devolva a nota fiscal e cancele o pedido` };
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'CA', DATA_CANCELAMENTO = :data WHERE CODIGO = :codigo AND SITUACAO IN ('EA', 'AI')`, { data: quando.data, codigo }, t);
        await v.gravarObservacao(codigo, Number(ctx.req && ctx.req.userId) || 0, `Motivo do cancelamento : pedido ${pedido.orderId} cancelado no MaestriaTech Marketplace`, quando, t);
        await marcar(registro.ID, { PEDIDO_ID: codigo, SITUACAO: 'C', PENDENCIA: null, UPDATED_AT_PLUG4MARKET: dataMarketplace(pedido.updatedAt) }, t);
        return { cancelado: true, antes: atual };
    });
    if (r.aviso) return marcarAviso(registro, pedido, r.aviso, codigo);
    if (r.ja) {
        await marcar(registro.ID, { PEDIDO_ID: codigo, SITUACAO: 'C', UPDATED_AT_PLUG4MARKET: dataMarketplace(pedido.updatedAt) });
        return { resultado: 'ja_importado', pedido_id: codigo, pendencia: 'pedido já cancelado anteriormente' };
    }
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: v.entidade(r.antes), registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES[r.antes.situacao], motivo: '' },
        depois: { situacao: v.SITUACOES.CA, data_cancelamento: v.dataBr(quando.data), motivo: `Pedido ${pedido.orderId} cancelado no MaestriaTech Marketplace` },
        descricao: `nº ${codigo} cancelado pela integração MaestriaTech Marketplace (cancelado no marketplace)`,
    });
    // Pedido (não orçamento) cancelado: recalcula a comissão (regras sem "considerar cancelamento" deixam de valer)
    if (r.antes.situacao === 'AI') await acrescentarMensagem(registro.ID, await comissaoDepois(codigo, ctx, 'RECALCULADA NO CANCELAMENTO'));
    return { resultado: 'cancelado', pedido_id: codigo };
}

async function marcarAviso(registro, pedido, aviso, codigo = null) {
    await marcar(registro.ID, { ...(codigo ? { PEDIDO_ID: codigo } : {}), SITUACAO: 'I', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso, UPDATED_AT_PLUG4MARKET: dataMarketplace(pedido.updatedAt) });
    return { resultado: 'pendencia', pedido_id: codigo || Number(registro.PEDIDO_ID) || null, pendencia: aviso };
}

/** Pedido que o SAX já tem: liga a linha e conta no relatório ("já importado anteriormente", como o desktop). */
async function marcarJaImportado(registro, pedido, codigo, motivo = 'pedido já importado anteriormente') {
    const novo = !Number(registro.PEDIDO_ID);
    await marcar(registro.ID, {
        PEDIDO_ID: codigo, SITUACAO: registro.SITUACAO === 'C' ? 'C' : 'I', TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
        ...(novo ? { MENSAGEM: `${motivo} (pedido ${codigo} no MaestriaTech)` } : {}), UPDATED_AT_PLUG4MARKET: dataMarketplace(pedido.updatedAt),
    });
    return { resultado: novo ? 'ja_importado' : 'sem_mudanca', pedido_id: codigo, pendencia: novo ? `${motivo} (pedido ${codigo} no MaestriaTech)` : null };
}

/**
 * Um pedido do marketplace (completo, de GET /orders/{id}). ctx: { req, forcar }.
 * Devolve { resultado: importado | aprovado | cancelado | ja_importado | pendencia | erro | sem_mudanca | ignorado, ... }.
 */
async function processarPedido(conf, pedido, ctx = {}) {
    const status = texto(pedido.status);
    if (!texto(pedido.orderId) || !texto(pedido.id)) return { resultado: 'ignorado', pendencia: 'pedido sem conteúdo informado pela API' };
    const existente = await pedidoExistente(pedido.id);
    let registro = await registroDo(conf.empresaId, pedido.id);
    // Cancelado que o SAX nunca teve: não é gravado (o desktop também não importa)
    if (status === 'CANCELED' && !existente && !registro) return { resultado: 'ignorado', pendencia: 'pedido cancelado não importado anteriormente' };
    registro = await registrarLeitura(conf, pedido);
    const alteradoEm = dataMarketplace(pedido.updatedAt);
    const faturadoMkt = STATUS_FATURADOS.includes(status);
    // Fulfillment do ML descartado antes de faturado volta quando chega faturado (etapa 5)
    const voltaFaturado = faturadoMkt && conf.flags.sincronizar_fulfillment && String(registro.PENDENCIA || '').startsWith('Fulfillment do Mercado Livre');
    if (registro.SITUACAO === 'G' && !ctx.forcar && !voltaFaturado) return { resultado: 'ignorado' };
    if (!ctx.forcar && registro.SITUACAO === 'E' && registro.UPDATED_AT_PLUG4MARKET === alteradoEm && registro.PODE_TENTAR !== 'S') return { resultado: 'sem_mudanca', pedido_id: null };
    try {
        if (existente) {
            if (status === 'CANCELED') return await cancelarNoSax(conf, pedido, registro, existente, ctx);
            // Faturado no marketplace (etapa 5): o orçamento/pedido do SAX é faturado pelo "Faturamento por canal"
            if (faturadoMkt && conf.flags.sincronizar_fulfillment && ['EA', 'AI'].includes(existente.situacao) && (existente.atualizacao !== alteradoEm || ctx.forcar)) {
                return await faturarExistente(conf, pedido, registro, existente, ctx);
            }
            if (status === 'APPROVED' && existente.situacao === 'EA' && conf.gravarComo !== 'ORCAMENTO' && existente.atualizacao !== alteradoEm) {
                const r = await aprovarNoSax(conf, pedido, registro, existente, ctx);
                if (r.resultado !== 'aprovado') return r;
                // O pedido aprovado ganha a comissão marketplace e é faturado pelo "Faturamento por canal" (como o desktop)
                const msgComissao = await comissaoDepois(Number(existente.codigo), ctx, 'CALCULADA NA APROVACAO');
                const fat = await faturarDepois(conf, pedido, Number(existente.codigo), ctx);
                if (fat.faturado || fat.pendencias.length) {
                    await marcar(registro.ID, { PENDENCIA: textoPendencia(fat.pendencias), MENSAGEM: [fat.descricao ? `Pedido ${fat.descricao}` : '', ...fat.pendencias].filter(Boolean).join('\n') || null });
                }
                await acrescentarMensagem(registro.ID, msgComissao);
                return { ...r, faturado: fat.faturado, nota_id: fat.nota || null, pendencia: textoPendencia(fat.pendencias) };
            }
            // "Reprocessar" do pedido com o faturamento pendente: tenta de novo (decisão 8)
            if (ctx.forcar && ['AI', 'AP', 'FP'].includes(existente.situacao) && faturamentoPendente(registro)) {
                return await faturarExistente(conf, pedido, registro, existente, ctx);
            }
            if (['FP', 'FI'].includes(existente.situacao)) return await marcarJaImportado(registro, pedido, existente.codigo, 'pedido já faturado anteriormente');
            return await marcarJaImportado(registro, pedido, existente.codigo);
        }
        // Fulfillment do Mercado Livre antes de faturado: não importa (como o desktop); volta quando chegar faturado
        if (Number(pedido.OrderType || pedido.orderType) === 1 && n(pedido.saleChannel) === 7 && !faturadoMkt) {
            await marcar(registro.ID, { SITUACAO: 'G', PENDENCIA: MSG_FULFILLMENT_ML, UPDATED_AT_PLUG4MARKET: alteradoEm });
            return { resultado: 'ignorado', pendencia: 'pedido fulfillment com status anterior a faturado não importado' };
        }
        if (aguardarEnderecoOculto(conf, pedido)) throw new Pendencia(MENSAGEM_ENDERECO_OCULTO, { aguardarMin: ESPERA_ENDERECO_OCULTO_MIN });
        const m = await montar(conf, pedido);
        return await gravarNovo(conf, pedido, registro, m, ctx);
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[plug4market] pedido ${pedido.orderId}:`, erro && erro.message);
        registro = (await registroDo(conf.empresaId, pedido.id)) || registro;
        if (Number(registro.PEDIDO_ID)) return marcarAviso(registro, pedido, erro instanceof Pendencia ? erro.message : `Erro: ${erro.message}`);
        return registrarErro(registro, pedido, erro);
    }
}

// ------------------------------------------------------------------------------------------------- importação

function novoResumo() {
    return { lidos: 0, importados: 0, aprovados: 0, faturados: 0, cancelados: 0, ja_importados: 0, repetidos: 0, com_pendencia: 0, com_erro: 0, sem_mudanca: 0, ignorados: 0, mensagens: [], relatorio: [] };
}
function contar(resumoR, r, pedido) {
    resumoR.lidos += 1;
    const chave = { importado: 'importados', aprovado: 'aprovados', faturado: 'faturados', cancelado: 'cancelados', ja_importado: 'ja_importados', pendencia: 'com_pendencia', erro: 'com_erro', sem_mudanca: 'sem_mudanca', ignorado: 'ignorados' }[r.resultado];
    if (chave) resumoR[chave] += 1;
    if (r.resultado === 'importado' && r.pendencia) resumoR.com_pendencia += 1;
    if (r.resultado !== 'faturado' && r.faturado) resumoR.faturados += 1;
    const numero = texto(pedido && (pedido.orderId || pedido.id));
    if (resumoR.relatorio.length < 500) resumoR.relatorio.push({ pedido: numero, resultado: r.resultado, pedido_sax: r.pedido_id || null, mensagem: r.pendencia || '' });
    if (['erro', 'pendencia', 'ja_importado'].includes(r.resultado) && resumoR.mensagens.length < 20) resumoR.mensagens.push(`Pedido ${numero}: ${r.pendencia}`);
}

/** Consultas de leitura, na ordem do desktop (orçamentos, pedidos, fulfillment faturados/enviados/entregues, cancelados), só as ligadas na integração. */
function leituras(conf, agora = new Date()) {
    const lista = [];
    if (conf.flags.sincronizar_orcamentos) lista.push({ status: 'CREATED', query: {} });
    if (conf.flags.sincronizar_pedidos) lista.push({ status: 'APPROVED', query: conf.flags.sincronizar_pedidos_integrados ? {} : { integratedStore: 'False' } });
    // Já faturados no marketplace (etapa 5, como o desktop: faturados, enviados e entregues ainda não integrados)
    if (conf.flags.sincronizar_fulfillment) for (const status of STATUS_FATURADOS) lista.push({ status, query: { integratedStore: 'False' } });
    if (conf.flags.sincronizar_cancelados) {
        const desde = conf.dataIntegracaoCancelados ? conf.dataIntegracaoCancelados : new Date(agora.getTime() - 30 * 86400000);
        lista.push({ status: 'CANCELED', query: { integratedStore: 'True', updatedStartDate: `${desde.toISOString().slice(0, 19)}Z`, updatedEndDate: `${agora.toISOString().slice(0, 19)}Z` } });
    }
    return lista;
}

async function gravarDatas(conf, { cancelados = null, sucesso = false } = {}) {
    const sets = [];
    const repl = { empresa: conf.empresaId };
    if (sucesso) sets.push('DATA_ULTIMA_INTEGRACAO_PEDIDO = NOW()');
    if (cancelados) { sets.push('DATA_INTEGRACAO_CANCELADOS = GREATEST(IFNULL(DATA_INTEGRACAO_CANCELADOS, :c), :c)'); repl.c = cancelados; }
    if (!sets.length) return;
    await executar(`UPDATE ${B('principal')}.integracao_plug4market SET ${sets.join(', ')} WHERE EMPRESA_ID = :empresa`, repl).catch((e) => console.error('[plug4market] datas da importação:', e.message));
}

/**
 * Importa os pedidos da empresa (rodada da rotina ou "Sincronizar pedidos", 433.75). opcoes: { req, http (testes) }.
 * Devolve o resumo (relatório: lidos, importados, já importados, repetidos, com erro...).
 */
async function importar(conf, { req = null, http = null } = {}) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração MaestriaTech Marketplace desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" na tela da integração.');
    const chave = `${prefixo()}:${conf.empresaId}`;
    if (emAndamento.has(chave)) throw new ErroImportacao('A importação de pedidos desta empresa já está em andamento. Aguarde alguns instantes.');
    emAndamento.add(chave);
    const r = novoResumo();
    try {
        const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'pedidos' });
        const ctx = { req };
        const vistos = new Set();
        let maiorCancelado = null;
        let falhou = false;
        for (const leitura of leituras(conf)) {
            for (let pagina = 1; pagina <= MAX_PAGINAS; pagina += 1) {
                let lista;
                try {
                    const resp = await cliente.chamar('GET', 'orders', { query: { status: leitura.status, ...leitura.query, _page: pagina } });
                    lista = resp && Array.isArray(resp.data) ? resp.data : [];
                } catch (erro) {
                    falhou = true;
                    r.mensagens.push(`Não foi possível ler os pedidos ${SITUACOES_MARKETPLACE[leitura.status] ? `${SITUACOES_MARKETPLACE[leitura.status].toLowerCase()}s` : leitura.status}: ${erro.message}`);
                    if (!r.lidos) throw erro;
                    break;
                }
                if (!lista.length) break;
                for (const item of lista) {
                    if (texto(item.status) !== leitura.status) continue;
                    if (vistos.has(String(item.id))) { r.repetidos += 1; r.relatorio.push({ pedido: texto(item.orderId || item.id), resultado: 'repetido', pedido_sax: null, mensagem: 'pedido repetido na leitura: considerado uma vez só' }); continue; }
                    vistos.add(String(item.id));
                    let pedido;
                    try {
                        pedido = await cliente.chamar('GET', `orders/${encodeURIComponent(item.id)}`);
                    } catch (erro) {
                        falhou = true;
                        r.mensagens.push(`Pedido ${texto(item.orderId || item.id)}: não foi possível ler (${erro.message})`);
                        continue;
                    }
                    if (!pedido || typeof pedido !== 'object' || String(pedido.status) === '429' || !Object.keys(pedido).length) continue;
                    contar(r, await processarPedido(conf, pedido, ctx), pedido);
                    if (leitura.status === 'CANCELED') {
                        const d = dataMarketplace(pedido.updatedAt);
                        if (d && (!maiorCancelado || d > maiorCancelado)) maiorCancelado = d;
                    }
                }
            }
        }
        // Novas tentativas dos pedidos com erro que não voltaram na leitura
        const repetir = await consultar(`SELECT PLUG4MARKET_ID AS id FROM ${B('principal')}.pedido_plug4market
            WHERE EMPRESA_ID = :empresa AND SITUACAO = 'E' AND TENTATIVAS < :max AND PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW()
            ORDER BY PROXIMA_TENTATIVA LIMIT 50`, { empresa: conf.empresaId, max: MAX_TENTATIVAS });
        for (const { id } of repetir) {
            if (vistos.has(String(id))) continue;
            try {
                const pedido = await cliente.chamar('GET', `orders/${encodeURIComponent(id)}`);
                contar(r, await processarPedido(conf, pedido, { ...ctx, forcar: true }), pedido);
            } catch (erro) { r.mensagens.push(`Pedido ${id}: ${erro.message}`); }
        }
        await gravarDatas(conf, { cancelados: maiorCancelado, sucesso: !falhou && !r.com_erro });
        return r;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Reprocessa pedidos já lidos (linhas de pedido_plug4market da mesma empresa): lê de novo no marketplace, zerando as tentativas. */
async function reprocessar(conf, registros, { req = null, http = null } = {}) {
    const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'reprocessar' });
    const resultados = [];
    for (const reg of registros) {
        await marcar(reg.ID, { TENTATIVAS: 0, PROXIMA_TENTATIVA: null, USUARIO_ID: Number(req && req.userId) || null, ...(reg.SITUACAO === 'G' ? { SITUACAO: 'P' } : {}) });
        try {
            const pedido = await cliente.chamar('GET', `orders/${encodeURIComponent(reg.PLUG4MARKET_ID)}`);
            resultados.push({ id: reg.ID, numero: reg.NUMERO_PEDIDO, ...(await processarPedido(conf, pedido, { req, forcar: true })) });
        } catch (erro) {
            resultados.push({ id: reg.ID, numero: reg.NUMERO_PEDIDO, resultado: 'erro', pendencia: erro.message });
        }
    }
    return resultados;
}

module.exports = {
    lojaVirtual,
    importar, reprocessar, processarPedido, montar, itens, resumo, dadosCliente, endereco, enderecoDoPedido, enderecoOculto, aguardarEnderecoOculto, telefone, uf, itensDosSkus, transportadoraDoPedido,
    situacaoNova, leituras, dataMarketplace, faturarDepois, comissaoDepois, faturamentoPendente, STATUS_FATURADOS, Pendencia, ErroImportacao, SITUACOES, SITUACOES_MARKETPLACE, MAX_TENTATIVAS, textoPendencia, resolverCliente,
};
