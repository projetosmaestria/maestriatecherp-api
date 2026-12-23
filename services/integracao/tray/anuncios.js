const { QueryTypes } = require('sequelize');

/*
 * Tray — anúncios (códigos na loja) dos produtos, das grades e dos kits de uma empresa, para o envio de estoque, preço,
 * cadastro e fotos. Tabelas do desktop (publico): <produto|grade|padronizado>_tray_filial (marcação, saldo fixo, margem,
 * tipo do identificador) e <...>_tray_ids (códigos, vários por empresa).
 *
 * Como o código é usado na loja:
 *   VARIACAO_ID          variação: PUT /products/variants/:id, com product_id = o produto pai (CODIGO_AGRUPADOR_TRAY_ID)
 *   TRAY_ID e SKU        produto: PUT /products/:id. Produto de uma grade ligada à loja é variação: o pai é o código da grade
 *   REFERENCIA           o código é a referência do anúncio: o produto é procurado na loja (GET /products?reference=) antes.
 *                        O desktop usava a referência como se fosse o código do produto e alterava o anúncio errado.
 * Corpo: { "Product": {...} } no produto; na variação os campos vão soltos, como o desktop (a confirmar na homologação).
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const texto = (v) => String(v ?? '').trim();

const TIPOS = {
    produto: { tabela: 'produto_tray', coluna: 'PRODUTO_ID', origem: 'cad_prod', grade: 'IFNULL(o.GRADE, 0)' },
    grade: { tabela: 'grade_tray', coluna: 'GRADE_ID', origem: 'grades', grade: '0' },
    padronizado: { tabela: 'padronizado_tray', coluna: 'PADRONIZADO_ID', origem: 'cad_padr', grade: '0' },
};

/** Códigos da loja das grades: Map(grade → ['123', ...]). */
async function codigosDasGrades(empresaId, grades) {
    const mapa = new Map();
    if (!grades.length) return mapa;
    const linhas = await consultar(`SELECT GRADE_ID AS grade, TRAY_ID AS codigo FROM ${B('publico')}.grade_tray_ids WHERE EMPRESA_ID = :empresa AND GRADE_ID IN (:grades) AND TRAY_ID > 0 ORDER BY ID`,
        { empresa: Number(empresaId), grades });
    linhas.forEach((l) => { if (!mapa.has(Number(l.grade))) mapa.set(Number(l.grade), []); mapa.get(Number(l.grade)).push(String(l.codigo)); });
    return mapa;
}

/** Para onde vai cada código (puro): [{ id, variacao, pai, tipo }]. */
function alvosDe({ tipo, codigos, agrupador = '', pais = [] }) {
    const variacao = tipo === 'VARIACAO_ID' || pais.length > 0;
    // Com mais de um código na grade não dá para saber qual é o pai: vale o agrupador ou o product_id não vai
    const pai = agrupador && (pais.includes(agrupador) || !pais.length) ? agrupador : (pais.length === 1 ? pais[0] : agrupador || '');
    return codigos.map((id) => ({ id: String(id), variacao, pai: variacao ? pai : '', tipo }));
}

/** Uma linha do banco → anúncio (puro). */
function anuncio(l, codigos, pais) {
    const tipo = texto(l.tipo) || 'TRAY_ID';
    return {
        codigo: Number(l.codigo), temLinha: Number(l.linha) > 0, integrar: l.integrar === 'S', ativo: l.ativo === 'S', integrado: l.integrado === 'S', tipo,
        grade: Number(l.grade) || 0, agrupador: texto(l.agrupador), fixo: texto(l.saldo_tipo) === 'FIXO', valorFixo: Number(l.valor_fixo) || 0, margem: Number(l.margem) || 0,
        codigos, alvos: alvosDe({ tipo, codigos, agrupador: texto(l.agrupador), pais }),
    };
}

/**
 * Anúncios de uma empresa: Map(código do SAX → anúncio). codigos = null → todos os marcados. todos = true traz também os
 * desmarcados e os sem linha (só com códigos informados).
 */
async function ler(empresaId, tipo, codigos = null, { todos = false } = {}) {
    const t = TIPOS[tipo];
    const lista = codigos ? [...new Set(codigos.map(Number).filter((c) => c > 0))] : null;
    if (lista && !lista.length) return new Map();
    const onde = todos && lista ? 'o.CODIGO IN (:lista)' : `f.INTEGRAR_TRAY = 'S' ${lista ? 'AND o.CODIGO IN (:lista)' : ''}`;
    const linhas = await consultar(`SELECT o.CODIGO AS codigo, IFNULL(f.ID, 0) AS linha, IFNULL(f.INTEGRAR_TRAY, 'N') AS integrar, IFNULL(f.TRAY_ATIVO, 'N') AS ativo, IFNULL(f.INTEGRADO, 'N') AS integrado,
            f.TIPO_IDENTIFICADOR AS tipo, f.CODIGO_AGRUPADOR_TRAY_ID AS agrupador, f.SALDO_DISPONIVEL_TRAY AS saldo_tipo, f.VALOR_SALDO_FIXO_TRAY AS valor_fixo, f.MARGEM_SEGURANCA AS margem, ${t.grade} AS grade
          FROM ${B('publico')}.${t.origem} o ${todos && lista ? 'LEFT ' : ''}JOIN ${B('publico')}.${t.tabela}_filial f ON f.${t.coluna} = o.CODIGO AND f.EMPRESA_ID = :empresa
         WHERE ${onde} ORDER BY o.CODIGO`, { empresa: Number(empresaId), lista });
    const mapa = new Map();
    if (!linhas.length) return mapa;
    const ids = new Map();
    const achados = await consultar(`SELECT ${t.coluna} AS codigo, TRAY_ID AS id FROM ${B('publico')}.${t.tabela}_ids WHERE EMPRESA_ID = :empresa AND TRAY_ID > 0 ${lista ? `AND ${t.coluna} IN (:lista)` : ''} ORDER BY ID`,
        { empresa: Number(empresaId), lista });
    achados.forEach((l) => { if (!ids.has(Number(l.codigo))) ids.set(Number(l.codigo), []); ids.get(Number(l.codigo)).push(String(l.id)); });
    const pais = await codigosDasGrades(empresaId, [...new Set(linhas.map((l) => Number(l.grade)).filter((g) => g > 0))]);
    linhas.forEach((l) => mapa.set(Number(l.codigo), anuncio(l, [...new Set(ids.get(Number(l.codigo)) || [])], pais.get(Number(l.grade)) || [])));
    return mapa;
}

class ErroAnuncio extends Error {
    constructor(mensagem) { super(mensagem); this.mensagemLoja = mensagem; }
}

/** Código do produto na loja de um alvo (procura pela referência quando o identificador é a referência). */
async function idNaLoja(http, alvo) {
    if (alvo.tipo !== 'REFERENCIA') return alvo.id;
    if (alvo.resolvido) return alvo.resolvido;
    const { itens } = await http.listarPaginas('products', { reference: alvo.id }, 'Products', { maxPaginas: 1 });
    const iguais = itens.filter((p) => texto(p.reference) === alvo.id && Number(p.id) > 0);
    if (iguais.length !== 1) throw new ErroAnuncio(iguais.length ? `a loja tem ${iguais.length} produtos com a referência ${alvo.id}` : `a loja não tem produto com a referência ${alvo.id}`);
    alvo.resolvido = String(iguais[0].id);
    return alvo.resolvido;
}

/** Altera um anúncio. */
async function alterar(http, alvo, dados) {
    if (alvo.variacao) {
        return http.chamar('PUT', `products/variants/${encodeURIComponent(alvo.id)}`, { corpo: { ...(alvo.pai ? { product_id: Number(alvo.pai) || alvo.pai } : {}), ...dados } });
    }
    return http.chamar('PUT', `products/${encodeURIComponent(await idNaLoja(http, alvo))}`, { corpo: { Product: dados } });
}

/** Envia os mesmos dados a todos os códigos de um anúncio. Devolve as falhas: ['...']. */
async function alterarTodos(http, alvos, dados, oque) {
    const falhas = [];
    for (const alvo of alvos) {
        try { await alterar(http, alvo, dados); } catch (erro) {
            // Acesso vencido, limite de chamadas e rede param o envio inteiro: não é problema deste código
            if (erro.configuracao || erro.desligado || erro.rede || erro.status === 429) throw erro;
            falhas.push(`a loja recusou ${oque} do código ${alvo.id}: ${erro.mensagemLoja || erro.message}`);
        }
    }
    return falhas;
}

module.exports = { ler, alvosDe, anuncio, codigosDasGrades, idNaLoja, alterar, alterarTodos, ErroAnuncio, TIPOS };
