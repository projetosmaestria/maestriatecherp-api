const { QueryTypes } = require('sequelize');

/*
 * Wapstore — produtos, grades e kits do SAX como a loja os conhece, para o envio de estoque, preço, cadastro e fotos.
 *
 * Marcação e código da loja ficam no próprio cadastro (cad_prod, grades e cad_padr: INTEGRAR_WAPSTORE, DESTACAR = ativo na
 * loja, WAPSTORE_ID), um só para todas as empresas, como no desktop. A reserva do estoque é por empresa (produto_wapstore).
 *
 * Variação: a loja identifica pelo código da grade (gravado também no produto) + o código do valor da característica
 * (itens_carac.WAPSTORE_ID ou, sem ele, ID_EXTERNO). A característica é a "Tamanho" da configuração; sem ela, a primeira da
 * grade com código na loja.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const texto = (v) => String(v ?? '').trim();

const TIPOS = {
    produto: { origem: 'cad_prod', nome: 'produto', grade: 'IFNULL(o.GRADE, 0)' },
    grade: { origem: 'grades', nome: 'grade', grade: '0' },
    padronizado: { origem: 'cad_padr', nome: 'kit', grade: '0' },
};

/** Códigos dos valores da grade de cada produto: Map(produto → 'idAtributoSimples'). caracteristica = a configurada (ou 0). */
async function atributos(produtos, caracteristica = 0) {
    const mapa = new Map();
    if (!produtos.length) return mapa;
    const linhas = await consultar(`SELECT ig.PRODUTO AS produto, ig.CARAC AS carac, IFNULL(ic.WAPSTORE_ID, 0) AS codigo, TRIM(IFNULL(ic.ID_EXTERNO, '')) AS externo
          FROM ${B('publico')}.itens_grade ig JOIN ${B('publico')}.cad_prod p ON p.CODIGO = ig.PRODUTO AND p.GRADE = ig.GRADE
          JOIN ${B('publico')}.itens_carac ic ON ic.CARAC = ig.CARAC AND ic.VALOR = ig.VALOR
          LEFT JOIN ${B('publico')}.carac_grade cg ON cg.CODIGO = ig.CARAC
         WHERE ig.PRODUTO IN (:produtos) ${caracteristica ? 'AND ig.CARAC = :caracteristica' : ''} ORDER BY IFNULL(cg.ORDEM, ig.CARAC), ig.CARAC, ic.CODIGO`, { produtos, caracteristica: Number(caracteristica) || 0 });
    for (const l of linhas) {
        const cod = Number(l.codigo) > 0 ? String(l.codigo) : (/^[1-9]\d{0,9}$/.test(l.externo) ? l.externo : '');
        if (cod && !mapa.has(Number(l.produto))) mapa.set(Number(l.produto), cod);
    }
    return mapa;
}

/** Map(código → { codigo, descricao, integrar, ativo, wapstore, sku, outro, grade, reserva: { tipo, saldo }, atributo }). codigos = null → os marcados. */
async function ler(conf, tipo, codigos = null) {
    const t = TIPOS[tipo];
    const lista = codigos ? [...new Set(codigos.map(Number).filter((c) => c > 0))] : null;
    const mapa = new Map();
    if (lista && !lista.length) return mapa;
    const produto = tipo === 'produto';
    const linhas = await consultar(`SELECT o.CODIGO AS codigo, TRIM(o.DESCRICAO) AS descricao, IFNULL(o.INTEGRAR_WAPSTORE, 'N') AS integrar, IFNULL(o.DESTACAR, 'N') AS destacar, IFNULL(o.ATIVO, 'S') AS ativo_sax,
            IFNULL(o.WAPSTORE_ID, 0) AS wapstore, IFNULL(o.NUM_ORIGINAL, '') AS num_original, IFNULL(o.OUTRO_COD, '') AS outro, ${t.grade} AS grade
            ${produto ? `, (SELECT CONCAT(IFNULL(w.TIPO_SALDO, ''), '|', IFNULL(w.SALDO, 0)) FROM ${B('publico')}.produto_wapstore w WHERE w.PRODUTO_ID = o.CODIGO AND w.EMPRESA_ID = :empresa ORDER BY w.ID DESC LIMIT 1) AS reserva` : ''}
          FROM ${B('publico')}.${t.origem} o WHERE ${lista ? 'o.CODIGO IN (:lista)' : "o.INTEGRAR_WAPSTORE = 'S' AND IFNULL(o.ATIVO, 'S') <> 'N'"} ORDER BY o.CODIGO`, { lista, empresa: Number(conf.empresaId) || 0 });
    const deGrade = produto ? await atributos(linhas.filter((l) => Number(l.grade) > 0).map((l) => Number(l.codigo)), conf.caracteristicaTamanho) : new Map();
    const { limparSku } = require('./conversao');
    for (const l of linhas) {
        const [tipoReserva, saldoReserva] = texto(l.reserva).split('|');
        mapa.set(Number(l.codigo), {
            codigo: Number(l.codigo), descricao: l.descricao, integrar: l.integrar === 'S', ativo: l.destacar === 'S' && l.ativo_sax !== 'N', wapstore: Number(l.wapstore) || 0,
            sku: limparSku(l.num_original), outro: limparSku(l.outro), grade: Number(l.grade) || 0,
            reserva: { tipo: ['RESERVA', 'RESERVA_PERCENTUAL'].includes(tipoReserva) ? tipoReserva : '', saldo: Math.max(0, Number(saldoReserva) || 0) }, atributo: deGrade.get(Number(l.codigo)) || '',
        });
    }
    return mapa;
}

/**
 * Como o produto vai em estoque e preço (puro): { sku } ou { idProduto, idAtributoSimples } — ou { problema }.
 * campo: CODIGO, IDENTIFICACAO_1, IDENTIFICACAO_2 ou WAPSTORE_ID (só no formato SKU).
 */
function identificador(conf, a, campo = 'IDENTIFICACAO_1') {
    if (conf.formatoProduto === 'SKU') {
        // A variação sem Identificação 1 vai à loja com o código do SAX (catalogo.js)
        if (campo === 'WAPSTORE_ID') return a.wapstore ? { sku: String(a.wapstore) } : { problema: 'produto ainda sem código na loja', espera: true };
        const sku = { CODIGO: String(a.codigo), IDENTIFICACAO_1: a.sku || (a.grade ? String(a.codigo) : ''), IDENTIFICACAO_2: a.outro }[campo];
        return sku ? { sku } : { problema: `sem ${campo === 'IDENTIFICACAO_2' ? 'Identificação 2' : 'Identificação 1'} no cadastro do produto (é o SKU da loja)` };
    }
    if (!a.wapstore) return { problema: 'produto ainda sem código na loja', espera: true };
    if (a.grade && !a.atributo) return { problema: 'o valor da característica da grade está sem o código da loja (envie a característica ou informe o código)' };
    return { idProduto: String(a.wapstore), idAtributoSimples: a.atributo || '0' };
}

const paraTudo = (erro) => !!(erro && (erro.configuracao || erro.desligado || erro.rede || erro.status === 429 || erro.status === 401 || erro.status >= 500));

/**
 * PUT em lote. linhas: [{ codigo, corpo }]. Lote recusado (400, 404, 422) com mais de um item é repetido um a um: um produto
 * com problema não segura os outros. Devolve Map(codigo → null | 'motivo'). Erro de acesso, rede e limite sobem.
 */
async function emLotes(http, caminho, chave, linhas, tamanho = 50) {
    const r = new Map();
    const enviar = (lote) => http.chamar('PUT', caminho, { corpo: { [chave]: lote.map((l) => l.corpo) }, textoOk: false });
    for (let k = 0; k < linhas.length; k += tamanho) {
        const lote = linhas.slice(k, k + tamanho);
        try { await enviar(lote); lote.forEach((l) => r.set(l.codigo, null)); continue; } catch (erro) {
            if (paraTudo(erro)) throw erro;
            if (lote.length === 1) { r.set(lote[0].codigo, erro.mensagemLoja || erro.message); continue; }
        }
        for (const l of lote) {
            try { await enviar([l]); r.set(l.codigo, null); } catch (erro) {
                if (paraTudo(erro)) throw erro;
                r.set(l.codigo, erro.mensagemLoja || erro.message);
            }
        }
    }
    return r;
}

/**
 * Conferência do código usado no estoque (decisão 11): quantos produtos marcados usam no estoque um código diferente do SKU do
 * cadastro (Identificação 1), quantos estão sem ele e quantas identificações se repetem.
 */
async function conferirCodigos(conf) {
    const campo = { CODIGO: 'CAST(p.CODIGO AS CHAR)', IDENTIFICACAO_2: "TRIM(IFNULL(p.OUTRO_COD, ''))", WAPSTORE_ID: "CAST(IFNULL(p.WAPSTORE_ID, 0) AS CHAR)" }[conf.codigoEstoque] || "TRIM(IFNULL(p.NUM_ORIGINAL, ''))";
    const base = `FROM ${B('publico')}.cad_prod p WHERE p.INTEGRAR_WAPSTORE = 'S' AND IFNULL(p.ATIVO, 'S') <> 'N'`;
    const [l] = await consultar(`SELECT COUNT(*) AS total, SUM(TRIM(IFNULL(p.NUM_ORIGINAL, '')) = '') AS sem, SUM(TRIM(IFNULL(p.NUM_ORIGINAL, '')) <> '' AND ${campo} <> TRIM(p.NUM_ORIGINAL)) AS diferentes ${base}`);
    const [d] = await consultar(`SELECT COUNT(*) AS n FROM (SELECT TRIM(p.NUM_ORIGINAL) AS s ${base} AND TRIM(IFNULL(p.NUM_ORIGINAL, '')) <> '' GROUP BY 1 HAVING COUNT(*) > 1) x`);
    return {
        codigo_estoque: conf.codigoEstoque, usa_sku: conf.formatoProduto === 'SKU', produtos: Number(l.total) || 0, sem_identificacao: Number(l.sem) || 0,
        diferentes: conf.formatoProduto === 'SKU' ? Number(l.diferentes) || 0 : 0, repetidas: Number(d.n) || 0,
    };
}

module.exports = { ler, atributos, identificador, emLotes, paraTudo, conferirCodigos, TIPOS };
