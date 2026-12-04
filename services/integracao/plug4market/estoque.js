const { QueryTypes } = require('sequelize');

/*
 * Xkey Marketplace (Plug4Market) — estoque enviado ao marketplace (etapa 3), como o desktop
 * (uIntegracaoPlug4Market.integrarEstoqueProduto / getEstoqueProduto / integrarEstoquePadronizado / getEstoquePadronizado).
 *
 * Anúncios: publico.produto_plug4market_anuncio (um produto pode ter vários anúncios na empresa, cada um com o SKU em
 * PLUG4MARKET_ID). Anúncio com "integrar" desligado encerra o envio do produto (o desktop dá "exit" no laço); anúncio sem
 * SKU (vazio ou 0) é pulado. Sem anúncio nenhum, nada a enviar.
 *
 * Saldo (getEstoqueProduto): soma, nos setores de estoque da integração em que o produto tem linha em prod_setor, do
 * cálculo escolhido (SINCRONIZAR_ESTOQUE) multiplicado pelo FATOR_QTDE do setor do produto (quando diferente de 1).
 * Sempre pela rotina de estoque da API (services/compras/setor.js getEstoqueReal, a mesma fórmula do TEstoqueReal):
 *   ESTOQUE_ATUAL        saldo do setor (funEstoqueAtual)
 *   ESTOQUE_REAL         fórmula de estoque real dos parâmetros do sistema
 *   ESTOQUE_CUSTOMIZADO  fórmula da integração (FORMULA_ESTOQUE); vazia = erro de configuração (não manda 0)
 * Tipo de saldo do anúncio (TIPO_SALDO): DISPONIVEL = saldo fixo (SALDO_FIXO) e prazo adicional (PRAZO_ADICIONAL) como
 * crossDockingDays; RESERVA = saldo − saldo fixo; RESERVA_PERCENTUAL = saldo − trunc(saldo × %); SALDO_REAL = o saldo.
 * Negativo vira 0.
 *
 * Envio: PUT /products/{sku} { productId, crossDockingDays, stock }; produto de grade: productId = SKU da grade (pelo
 * "SKU do produto" da integração: código da grade, número original ou outro código) e sku = SKU do anúncio. Resposta com
 * "cadastrado na plataforma" conta como enviado (como o desktop: já integrado pela grade).
 *
 * Serviço padronizado (ESTOQUE_PADRONIZADO): o menor trunc(saldo do item ÷ quantidade do item) entre os itens do
 * padronizado, nos anúncios de publico.padronizado_plug4market_anuncio.
 */

const r5 = (v) => Math.round((Number(v) || 0) * 100000) / 100000;
const texto = (v) => String(v ?? '').trim();
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });

class ErroEstoque extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

/** Fórmula a passar ao getEstoqueReal (null = a do sistema). */
function formulaDoCalculo(conf) {
    if (conf.sincronizarEstoque === 'ESTOQUE_REAL') return null;
    if (conf.sincronizarEstoque === 'ESTOQUE_CUSTOMIZADO') {
        if (!texto(conf.formulaEstoque)) throw new ErroEstoque('a fórmula de estoque customizada da integração está vazia: marque as parcelas da fórmula ou escolha outro cálculo de estoque', { configuracao: true });
        return texto(conf.formulaEstoque);
    }
    return 'funEstoqueAtual';
}

/** Saldo do anúncio pelo tipo de saldo (puro). Devolve { stock, crossDockingDays }. */
function saldoDoAnuncio(anuncio, saldo) {
    const tipo = texto(anuncio.tipo_saldo).toUpperCase() || 'SALDO_REAL';
    if (tipo === 'DISPONIVEL') return { stock: Math.max(0, r5(anuncio.saldo_fixo)), crossDockingDays: Math.max(0, Math.trunc(Number(anuncio.prazo_adicional) || 0)) };
    let s = Math.max(0, r5(saldo));
    if (s > 0 && tipo === 'RESERVA') s = Math.max(0, r5(s - (Number(anuncio.saldo_fixo) || 0)));
    else if (s > 0 && tipo === 'RESERVA_PERCENTUAL') s = Math.max(0, r5(s - Math.trunc(s * ((Number(anuncio.saldo_fixo) || 0) / 100))));
    return { stock: s, crossDockingDays: 0 };
}

/** Anúncios do produto (ou padronizado) na empresa, na ordem do desktop. */
async function anuncios(empresaId, id, { padronizado = false } = {}) {
    const tabela = padronizado ? 'padronizado_plug4market_anuncio' : 'produto_plug4market_anuncio';
    const coluna = padronizado ? 'PADRONIZADO_ID' : 'PRODUTO_ID';
    return consultar(`SELECT ID AS id, ${coluna} AS item, IFNULL(INTEGRAR_PLUG4MARKET, 'S') AS integrar, TRIM(IFNULL(PLUG4MARKET_ID, '')) AS sku,
            NULLIF(TABELA_PRECO_ID, 0) AS tabela_preco_id, PRAZO_ADICIONAL AS prazo_adicional, SALDO_FIXO AS saldo_fixo, IFNULL(TIPO_SALDO, 'SALDO_REAL') AS tipo_saldo
          FROM ${B('publico')}.${tabela} WHERE ${coluna} = :id AND EMPRESA_ID = :empresa ORDER BY ID`, { id: Number(id), empresa: Number(empresaId) });
}

/** Anúncios que valem: até o 1º com "integrar" desligado (o desktop para aí), sem os que não têm SKU. */
function anunciosValidos(lista) {
    const saida = [];
    for (const a of lista) {
        if (a.integrar !== 'S') break;
        if (['', '0'].includes(texto(a.sku))) continue;
        saida.push(a);
    }
    return saida;
}

/** SKU da grade do produto (productId do PUT), pelo "SKU do produto" da integração; '' sem grade. */
async function skuDaGrade(conf, produto) {
    const [p] = await consultar(`SELECT IFNULL(p.GRADE, 0) AS grade, TRIM(IFNULL(g.num_original, '')) AS numero_original, TRIM(IFNULL(g.OUTRO_COD, '')) AS outro_codigo
          FROM ${B('publico')}.cad_prod p LEFT JOIN ${B('publico')}.grades g ON g.CODIGO = p.GRADE WHERE p.CODIGO = :produto`, { produto: Number(produto) });
    if (!p || !(Number(p.grade) > 0)) return '';
    if (conf.skuProduto === 'IDENTIFICACAO_1') return p.numero_original;
    if (conf.skuProduto === 'IDENTIFICACAO_2') return p.outro_codigo;
    return String(Number(p.grade));
}

/** Saldo do produto: soma dos setores da integração em que ele tem linha, × FATOR_QTDE. opcoes.estoqueReal para testes. */
async function saldoDoProduto(conf, produto, { estoqueReal = null, setoresDoProduto = null } = {}) {
    const calcular = estoqueReal || require('../../compras/setor').getEstoqueReal;
    const formula = formulaDoCalculo(conf);
    const setores = setoresDoProduto || await consultar(`SELECT ps.SETOR AS setor, IFNULL(ps.FATOR_QTDE, 1) AS fator
          FROM ${B('principal')}.prod_setor ps
          JOIN ${B('principal')}.integracao_plug4market_setor_est s ON s.SETOR_ESTOQUE_ID = ps.SETOR AND s.INTEGRACAO_PLUG4MARKET_ID = :integracao
         WHERE ps.PRODUTO = :produto ORDER BY ps.SETOR`, { integracao: Number(conf.id) || 0, produto: Number(produto) });
    let total = 0;
    for (const s of setores) {
        let saldo = Number(await calcular(Number(produto), Number(s.setor), conf.empresaId, 'S', formula)) || 0;
        const fator = Number(s.fator);
        if (Number.isFinite(fator) && fator !== 1 && fator !== 0) saldo *= fator;
        total += saldo;
    }
    return r5(total);
}

/** Saldo do padronizado: menor trunc(saldo do item ÷ quantidade do item). */
async function saldoDoPadronizado(conf, padronizado, opcoes = {}) {
    const itens = opcoes.itens || await consultar(`SELECT PROD_SERV AS produto, QUANTIDADE AS quantidade FROM ${B('publico')}.ite_padr
        WHERE PADRONIZADO = :p ORDER BY SEQ`, { p: Number(padronizado) });
    if (!itens.length) throw new ErroEstoque(`o serviço padronizado ${padronizado} não tem itens`);
    let menor = null;
    for (const i of itens) {
        const q = Number(i.quantidade) || 1;
        const s = Math.trunc((await saldoDoProduto(conf, i.produto, opcoes)) / q);
        if (menor === null || s < menor) menor = s;
    }
    return menor;
}

const jaIntegrado = (erro) => /cadastrado na plataforma/i.test(String(erro && erro.message));

/**
 * Envia o estoque de um produto (ou padronizado) a todos os anúncios dele. Devolve { ok, nada?, mensagem }.
 * Erro de configuração (fórmula vazia) sobe como ErroEstoque (configuracao = true).
 */
async function enviarItem(conf, http, id, { padronizado = false, ...opcoes } = {}) {
    if (!conf.flags || !conf.flags.integrar_estoque) return { ok: true, nada: true, mensagem: 'envio do estoque desligado na integração' };
    formulaDoCalculo(conf);
    const lista = anunciosValidos(opcoes.anuncios || await anuncios(conf.empresaId, id, { padronizado }));
    const nome = padronizado ? `serviço padronizado ${id}` : `produto ${id}`;
    if (!lista.length) return { ok: true, nada: true, mensagem: `${nome} sem anúncio com SKU ligado ao MaestriaTech Marketplace nesta empresa: nada a enviar` };
    const precisaSaldo = lista.some((a) => texto(a.tipo_saldo).toUpperCase() !== 'DISPONIVEL');
    let saldo = 0;
    if (precisaSaldo) {
        try { saldo = padronizado ? await saldoDoPadronizado(conf, id, opcoes) : await saldoDoProduto(conf, id, opcoes); } catch (erro) {
            if (erro instanceof ErroEstoque && erro.configuracao) throw erro;
            return { ok: false, mensagem: `Não foi possível calcular o estoque do ${nome}: ${erro.message}` };
        }
    }
    const grade = padronizado ? '' : (opcoes.skuGrade !== undefined ? opcoes.skuGrade : await skuDaGrade(conf, id));
    const enviados = [];
    for (const a of lista) {
        const { stock, crossDockingDays } = saldoDoAnuncio(a, saldo);
        const corpo = grade ? { productId: grade, sku: a.sku, crossDockingDays, stock } : { productId: a.sku, crossDockingDays, stock };
        try {
            await http.chamar('PUT', `products/${encodeURIComponent(a.sku)}`, { corpo });
            enviados.push(`${a.sku}: ${String(stock).replace('.', ',')}`);
        } catch (erro) {
            if (jaIntegrado(erro)) { enviados.push(`${a.sku}: já integrado pela grade`); continue; }
            const motivo = erro.status === 404 ? `o SKU ${a.sku} não existe no MaestriaTech Marketplace` : erro.message;
            return { ok: false, mensagem: `Não foi possível enviar o estoque do ${nome}: ${motivo}` };
        }
    }
    return { ok: true, mensagem: `estoque enviado (${enviados.join('; ')})` };
}

module.exports = { formulaDoCalculo, saldoDoAnuncio, anuncios, anunciosValidos, skuDaGrade, saldoDoProduto, saldoDoPadronizado, enviarItem, ErroEstoque };
