const { QueryTypes } = require('sequelize');

/*
 * Commerceplus — cadastro do produto na loja (decisão 12; uIntegracaoCommerceplus.pas integrarProduto).
 *
 * Pendência PRODUTO no formato do desktop: ID_OBJETO = produto, prioridade 5. POST /v1/produtos, um por código (SKU) do
 * produto na empresa; produto sem código vai com o próprio código do SAX, como no desktop.
 *
 * A API da loja só inclui: SKU que já existe volta como "SKU já cadastrado" (o desktop dava como enviado e nada mudava).
 * Aqui, nesse caso, o preço e o estoque são atualizados e a mensagem diz que o cadastro não mudou.
 *
 * Variação de grade: codigoagrupadorvariacao "grade_<grade>" e descricaovariacao "Cor=Azul;Tamanho=M".
 * Fotos (fotos.js): com problema viram aviso e o produto segue. O corpo é montado como objeto (o desktop concatenava o
 * texto e uma aspa na marca ou na descrição quebrava o envio).
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).replace(/\s+/g, ' ').trim();
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const SKU_EXISTE = /j[aá]\s+(est[aá]\s+|foi\s+)?cadastrad/i;

class ErroProduto extends Error {
    constructor(mensagem, { definitivo = false } = {}) { super(mensagem); this.definitivo = definitivo; }
}

/** Medida da característica do produto ("12,5" → 12.5). */
function medida(v) {
    const t = texto(v).replace(/[^\d,.]/g, '');
    return r2(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
}

/** Corpo do POST /v1/produtos (puro). d = dados lidos por ler(); preco = precos.montar(). */
function corpo(conf, d, { sku, preco, estoque, fotos = [] }) {
    const p = d.produto;
    const categorias = [];
    if (d.grupo) {
        categorias.push({ categoria: d.subgrupo ? `${d.grupo}>${d.subgrupo}` : d.grupo });
        if (d.temCategoria && d.marca) categorias.push({ categoria: d.marca });
    }
    return {
        sku: String(sku), nome: p.descricao.slice(0, 100), marca: d.marca, preco: preco.cheio, precopromo: preco.preco, estoque: String(estoque),
        descricao: texto(p.descricao_ecommerce).slice(0, 100), peso: r2(p.peso), largura: d.largura, altura: d.altura, comprimento: d.comprimento,
        cost: r2(d.custo), fretegratis: 2, mpn: conf.mpn === 'IDENTIFICACAO_2' ? d.outroCodigo : p.num_original, ean: p.num_fabricante, gtin: p.num_fabricante,
        ...(p.grade ? { codigoagrupadorvariacao: `grade_${p.grade}` } : {}),
        ...(d.variacao.length ? { descricaovariacao: d.variacao.map((v) => `${v.descricao}=${v.valor}`).join(';') } : {}),
        ...(categorias.length ? { categorizacao: categorias } : {}),
        ...(fotos.length ? { fotos: fotos.map((url) => ({ url })) } : {}),
        servico: 0, aluguel: 0, tementrega: 1, ncm: d.ncm, liberado: d.ativoNaLoja ? 1 : 0, importado: 1, garantia: d.garantia,
    };
}

/** Lê o produto do SAX com tudo o que o corpo precisa, ou null. */
async function ler(conf, codigo) {
    const m2 = require('../magento2/catalogo_dados');
    const produto = await m2.produto(codigo);
    if (!produto) return null;
    const [x] = await consultar(`SELECT TRIM(IFNULL(p.OUTRO_COD, '')) AS outro, IFNULL(p.CUSTO_MEDIO, 0) AS medio, IFNULL(p.ULT_CUSTO, 0) AS ultimo, IFNULL(p.GARANTIA, 0) AS garantia,
            IFNULL(p.CATEGORIA, 0) AS categoria, TRIM(IFNULL(cf.NCM, '')) AS ncm,
            (SELECT f.COMMERCEPLUS_ATIVO FROM ${B('publico')}.produto_commerceplus_filial f WHERE f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = :empresa ORDER BY f.ID DESC LIMIT 1) AS ativo
          FROM ${B('publico')}.cad_prod p LEFT JOIN ${B('publico')}.class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL WHERE p.CODIGO = :codigo`,
    { codigo: Number(codigo), empresa: Number(conf.empresaId) });
    const marca = produto.marca ? await m2.marca(produto.marca) : null;
    const grupo = produto.grupo ? await m2.grupo(produto.grupo) : null;
    const subgrupo = grupo && produto.subgrupo ? await m2.subgrupo({ grupo: produto.grupo, codigo: produto.subgrupo }) : null;
    const variacao = produto.grade ? (await m2.valoresGrade(produto.grade)).filter((v) => v.produto === produto.codigo && v.descricao && v.valor) : [];
    return {
        produto, marca: marca ? marca.descricao : '', grupo: grupo ? grupo.descricao : '', subgrupo: subgrupo ? subgrupo.descricao : '', variacao,
        largura: medida(await m2.caracteristicaProduto(codigo, conf.caracteristicaLargura)), altura: medida(await m2.caracteristicaProduto(codigo, conf.caracteristicaAltura)),
        comprimento: medida(await m2.caracteristicaProduto(codigo, conf.caracteristicaComprimento)),
        outroCodigo: texto(x && x.outro), custo: Number(x && x.medio) > 0 ? Number(x.medio) : Number(x && x.ultimo) || 0, garantia: Math.max(0, Math.trunc(Number(x && x.garantia) || 0)),
        temCategoria: Number(x && x.categoria) > 0, ncm: texto(x && x.ncm).replace(/\D/g, ''), ativoNaLoja: !!x && x.ativo === 'S',
    };
}

/** Envia o cadastro de um produto. Devolve { ok, nada?, definitivo?, mensagem }. opcoes (testes): { ler, contexto, saldo, fotos, ligados }. */
async function enviarProduto(conf, http, codigo, opcoes = {}) {
    const estoque = require('./estoque');
    const precos = require('./precos');
    const produto = Number(codigo);
    const ligados = opcoes.ligados || await estoque.idsLigados(conf.empresaId, [produto]);
    const l = ligados.get(produto);
    if (!l) return { ok: true, nada: true, mensagem: 'produto desmarcado para a Commerceplus nesta empresa: nada a enviar' };
    const d = await (opcoes.ler || ler)(conf, produto);
    if (!d) return { ok: true, nada: true, mensagem: 'o produto não existe mais no MaestriaTech: nada a enviar' };
    if (!conf.tabelaPrecoProduto) throw new ErroProduto('a integração não tem a tabela de preço do produto: escolha a tabela em "Preço enviado à loja" na tela da integração', { definitivo: true });
    const ctxs = await (opcoes.contexto || ((ps) => require('../../precos').tabelas.contexto(ps)))([produto]);
    const preco = precos.montar(ctxs.get(produto), conf.tabelaPrecoProduto, { hoje: opcoes.hoje });
    if (preco.problema) return { ok: false, definitivo: true, mensagem: `Não enviado: ${preco.problema}` };
    const saldo = opcoes.saldo ? await opcoes.saldo(produto) : await estoque.saldo(conf, produto);
    const novos = [];
    const existentes = [];
    const falhas = [];
    const avisos = [];
    for (const sku of l.ids) {
        const f = await (opcoes.fotos || require('./fotos').preparar)(conf, produto, sku);
        avisos.push(...f.avisos);
        try {
            await http.chamar('POST', 'v1/produtos', { corpo: corpo(conf, d, { sku, preco, estoque: saldo, fotos: f.urls }) });
            novos.push(sku);
        } catch (erro) {
            if (!SKU_EXISTE.test(String(erro.mensagemLoja || ''))) { falhas.push(`a loja recusou o produto ${sku}: ${erro.mensagemLoja || erro.message}`); continue; }
            try {
                if (conf.integrarPreco) await http.chamar('PUT', 'v1/precos', { corpo: [precos.linha(sku, preco)] });
                if (conf.integrarEstoque) await http.chamar('PUT', 'v1/estoques', { corpo: [estoque.linha(sku, saldo)] });
                existentes.push(sku);
            } catch (e) { falhas.push(`produto ${sku} já cadastrado na loja, mas o preço ou o estoque foi recusado: ${e.mensagemLoja || e.message}`); }
        }
    }
    const atualizados = [conf.integrarPreco ? 'preço' : '', conf.integrarEstoque ? 'estoque' : ''].filter(Boolean).join(' e ');
    const partes = [
        novos.length ? `cadastrado na loja (${novos.join(', ')})` : '',
        existentes.length ? `${existentes.join(', ')} já existe na loja: ${atualizados ? `${atualizados} atualizado${atualizados.includes(' e ') ? 's' : ''}, ` : ''}o cadastro não mudou (altere no painel da loja)` : '',
        ...falhas, avisos.length ? `fotos: ${[...new Set(avisos)].join('; ')}` : '',
    ].filter(Boolean).join('; ');
    return falhas.length ? { ok: false, mensagem: `Não enviado: ${partes}` } : { ok: true, avisos: [...new Set(avisos)], mensagem: `produto ${partes}` };
}

module.exports = { enviarProduto, corpo, ler, medida, SKU_EXISTE, ErroProduto };
