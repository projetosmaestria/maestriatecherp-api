const { QueryTypes } = require('sequelize');

/*
 * Magento 2 — leituras e gravações do SAX usadas pelo envio do catálogo (catalogo.js e fotos.js). Separado da lógica
 * para os testes trocarem o banco por um objeto em memória (mesmas funções).
 *
 * Tabelas do SAX (só leitura): publico.cad_prod, grades, itens_grade, carac_grade, carac_prod, cad_pmar, cad_pgru,
 * subgrupos, fotos_prod, produto_magento2_filial, grade_magento2_filial; principal.produto_magento2_lojas /
 * grade_magento2_lojas + loja_magento2 (sites da loja escolhidos em Mais ações > Magento 2 ou no desktop) e parametros (DEFINICAO_KILO_GRAMA).
 * Gravadas: publico.produto_magento2_ids e grade_magento2_ids (SKU na loja, como o desktop), principal.magento2_vinculo
 * (marca e categorias por empresa), magento2_foto (fotos enviadas) e a fila pendencias_integracao (preço, estoque e fotos
 * de um SKU novo).
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).replace(/\0/g, '').trim();
const um = async (sql, repl) => (await consultar(sql, repl))[0] || null;

// Prioridades do desktop (uFuncoesIntegracoes.pas, lista da Magento 2)
const PRIORIDADES = { MARCA_PRODUTO: 1, GRUPO_PRODUTO: 2, SUBGRUPO_PRODUTO: 3, PRODUTO: 5, PRECO_PRODUTO: 6, FOTO_PRODUTO: 7, ESTOQUE_PRODUTO: 8, GRADE: 11, FOTO_GRADE: 12 };

const CAMPOS_PRODUTO = `p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS descricao, CONVERT(p.DESCRICAO_ECOMMERCE USING utf8) AS descricao_ecommerce,
    p.INFORMACAO_HTML AS html, p.peso AS peso, TRIM(p.NUM_ORIGINAL) AS num_original, TRIM(p.NUM_FABRICANTE) AS num_fabricante,
    IFNULL(p.GRADE, 0) AS grade, IFNULL(p.MARCA, 0) AS marca, IFNULL(p.GRUPO, 0) AS grupo, IFNULL(p.SUBGRUPO, 0) AS subgrupo,
    IF(IFNULL(p.ATIVO, 'S') = 'N', 'N', 'S') AS ativo`;

function normalizarItem(l) {
    if (!l) return null;
    return {
        ...l, codigo: Number(l.codigo), grade: Number(l.grade) || 0, marca: Number(l.marca) || 0, grupo: Number(l.grupo) || 0, subgrupo: Number(l.subgrupo) || 0,
        descricao: texto(l.descricao), descricao_ecommerce: texto(l.descricao_ecommerce), html: texto(l.html), num_original: texto(l.num_original),
        num_fabricante: texto(l.num_fabricante), peso: Number(l.peso) || 0,
    };
}

async function produto(codigo) {
    return normalizarItem(await um(`SELECT ${CAMPOS_PRODUTO} FROM ${B('publico')}.cad_prod p WHERE p.CODIGO = :codigo`, { codigo: Number(codigo) || 0 }));
}

async function grade(codigo) {
    return normalizarItem(await um(`SELECT g.CODIGO AS codigo, TRIM(g.DESCRICAO) AS descricao, CONVERT(g.DESCRICAO_ECOMMERCE USING utf8) AS descricao_ecommerce,
        g.INFORMACAO_HTML AS html, g.peso AS peso, TRIM(g.NUM_ORIGINAL) AS num_original, TRIM(g.NUM_FABRICANTE) AS num_fabricante, 0 AS grade,
        IFNULL(g.MARCA, 0) AS marca, IFNULL(g.GRUPO, 0) AS grupo, IFNULL(g.SUBGRUPO, 0) AS subgrupo, IF(IFNULL(g.ATIVO, 'S') = 'N', 'N', 'S') AS ativo
        FROM ${B('publico')}.grades g WHERE g.CODIGO = :codigo`, { codigo: Number(codigo) || 0 }));
}

/** Variações (produtos) da grade, ativas e inativas. */
async function variacoes(gradeId) {
    const linhas = await consultar(`SELECT ${CAMPOS_PRODUTO} FROM ${B('publico')}.cad_prod p WHERE p.GRADE = :grade ORDER BY p.CODIGO`, { grade: Number(gradeId) || 0 });
    return linhas.map(normalizarItem);
}

/** Valores das características da grade: [{ produto, carac, descricao, valor }] na ordem das características. */
async function valoresGrade(gradeId) {
    const linhas = await consultar(`SELECT ig.PRODUTO AS produto, ig.CARAC AS carac, TRIM(cg.DESCRICAO) AS descricao, TRIM(ig.VALOR) AS valor
        FROM ${B('publico')}.itens_grade ig JOIN ${B('publico')}.carac_grade cg ON cg.CODIGO = ig.CARAC
        WHERE ig.GRADE = :grade ORDER BY IFNULL(cg.ORDEM, cg.CODIGO), cg.CODIGO, ig.PRODUTO`, { grade: Number(gradeId) || 0 });
    return linhas.map((l) => ({ produto: Number(l.produto), carac: Number(l.carac), descricao: texto(l.descricao), valor: texto(l.valor) }));
}

/** Valores de uma característica da grade em todas as grades (para CARACTERISTICA_GRADE). */
async function valoresCaracteristica(caracId) {
    const linhas = await consultar(`SELECT DISTINCT TRIM(cg.DESCRICAO) AS descricao, TRIM(ig.VALOR) AS valor FROM ${B('publico')}.itens_grade ig
        JOIN ${B('publico')}.carac_grade cg ON cg.CODIGO = ig.CARAC WHERE ig.CARAC = :carac ORDER BY valor`, { carac: Number(caracId) || 0 });
    return linhas.map((l) => ({ carac: Number(caracId), descricao: texto(l.descricao), valor: texto(l.valor) }));
}

async function caracteristicaGrade(caracId) {
    const l = await um(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao FROM ${B('publico')}.carac_grade WHERE CODIGO = :c`, { c: Number(caracId) || 0 });
    return l ? { codigo: Number(l.codigo), descricao: texto(l.descricao) } : null;
}

/** Valor de uma característica do produto (carac_prod.VALOR, ex.: largura). */
async function caracteristicaProduto(produtoId, caracId) {
    if (!(Number(caracId) > 0)) return null;
    const l = await um(`SELECT VALOR AS valor FROM ${B('publico')}.carac_prod WHERE PRODUTO = :p AND CARAC = :c`, { p: Number(produtoId) || 0, c: Number(caracId) });
    return l ? texto(l.valor) : null;
}

const FILIAL = (tabela, coluna) => `SELECT INTEGRAR_MAGENTO2 AS integrar, IFNULL(ATIVO_PAINEL, 'S') AS ativo_painel, IFNULL(VISIBILIDADE, '4') AS visibilidade
    FROM ${B('publico')}.${tabela} WHERE ${coluna} = :id AND EMPRESA_ID = :empresa`;
async function produtoFilial(empresa, produtoId) { return um(FILIAL('produto_magento2_filial', 'PRODUTO_ID'), { id: Number(produtoId) || 0, empresa: Number(empresa) }); }
async function gradeFilial(empresa, gradeId) { return um(FILIAL('grade_magento2_filial', 'GRADE_ID'), { id: Number(gradeId) || 0, empresa: Number(empresa) }); }

/** Sites (website_id) escolhidos para o produto/grade na empresa (produto_magento2_lojas + loja_magento2). */
async function sites(empresa, tipo, id) {
    const [tabela, coluna] = tipo === 'grade' ? ['grade_magento2_lojas', 'GRADE_ID'] : ['produto_magento2_lojas', 'PRODUTO_ID'];
    try {
        const linhas = await consultar(`SELECT DISTINCT l.LOJA_MAGENTO2_ID AS site FROM ${B('principal')}.${tabela} pl
            JOIN ${B('principal')}.loja_magento2 l ON l.ID = pl.LOJA_MAGENTO2_ID WHERE pl.${coluna} = :id AND pl.EMPRESA_ID = :empresa AND l.LOJA_MAGENTO2_ID > 0`,
        { id: Number(id) || 0, empresa: Number(empresa) });
        return linhas.map((l) => Number(l.site)).filter((n) => n > 0);
    } catch (e) { return []; }
}

const IDS = { produto: ['produto_magento2_ids', 'PRODUTO_ID'], grade: ['grade_magento2_ids', 'GRADE_ID'] };

/** SKU gravado na loja (produto ou grade) para a empresa, ou ''. */
async function sku(empresa, tipo, id) {
    const [tabela, coluna] = IDS[tipo];
    const l = await um(`SELECT TRIM(MAGENTO2_ID) AS sku FROM ${B('publico')}.${tabela} WHERE ${coluna} = :id AND EMPRESA_ID = :empresa AND TRIM(MAGENTO2_ID) NOT IN ('', '0') ORDER BY ID LIMIT 1`,
        { id: Number(id) || 0, empresa: Number(empresa) });
    return l ? texto(l.sku) : '';
}

/** Outro produto/grade da empresa com o mesmo SKU (o Magento guarda um produto por SKU). */
async function donoDoSku(empresa, skuLoja) {
    const p = await um(`SELECT PRODUTO_ID AS id FROM ${B('publico')}.produto_magento2_ids WHERE EMPRESA_ID = :empresa AND MAGENTO2_ID = :sku LIMIT 1`, { empresa: Number(empresa), sku: skuLoja });
    if (p) return { tipo: 'produto', id: Number(p.id) };
    const g = await um(`SELECT GRADE_ID AS id FROM ${B('publico')}.grade_magento2_ids WHERE EMPRESA_ID = :empresa AND MAGENTO2_ID = :sku LIMIT 1`, { empresa: Number(empresa), sku: skuLoja });
    return g ? { tipo: 'grade', id: Number(g.id) } : null;
}

async function gravarSku(empresa, tipo, id, skuLoja) {
    const [tabela, coluna] = IDS[tipo];
    await executar(`INSERT INTO ${B('publico')}.${tabela} (${coluna}, EMPRESA_ID, MAGENTO2_ID) VALUES (:id, :empresa, :sku)
        ON DUPLICATE KEY UPDATE MAGENTO2_ID = VALUES(MAGENTO2_ID)`, { id: Number(id), empresa: Number(empresa), sku: String(skuLoja).slice(0, 50) });
}

/** Nº do fabricante repetido em outra variação da mesma grade (o SKU da variação seria o mesmo). */
async function numFabricanteRepetido(gradeId, numFabricante, produtoId) {
    if (!numFabricante) return false;
    const l = await um(`SELECT COUNT(*) AS n FROM ${B('publico')}.cad_prod WHERE GRADE = :grade AND TRIM(NUM_FABRICANTE) = :num AND CODIGO <> :produto`,
        { grade: Number(gradeId), num: numFabricante, produto: Number(produtoId) });
    return Number(l && l.n) > 0;
}

async function marca(codigo) {
    const l = await um(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao FROM ${B('publico')}.cad_pmar WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return l ? { codigo: Number(l.codigo), descricao: texto(l.descricao) } : null;
}
async function grupo(codigo) {
    const l = await um(`SELECT CODIGO AS codigo, TRIM(NOME) AS descricao, IF(IFNULL(ATIVO, 'S') = 'N', 'N', 'S') AS ativo FROM ${B('publico')}.cad_pgru WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return l ? { codigo: Number(l.codigo), descricao: texto(l.descricao), ativo: l.ativo } : null;
}
/** Subgrupo pelo ID (o desktop enfileira SUBGRUPO_PRODUTO pelo ID) ou pelo par grupo + código do produto. */
async function subgrupo({ id = 0, grupo: g = 0, codigo = 0 } = {}) {
    const onde = Number(id) > 0 ? 'ID = :id' : 'COD_GRUPO = :grupo AND CODIGO = :codigo';
    const l = await um(`SELECT ID AS id, CODIGO AS codigo, COD_GRUPO AS grupo, TRIM(DESCRICAO) AS descricao, IF(IFNULL(ATIVO, 'S') = 'N', 'N', 'S') AS ativo
        FROM ${B('publico')}.subgrupos WHERE ${onde} LIMIT 1`, { id: Number(id) || 0, grupo: Number(g) || 0, codigo: Number(codigo) || 0 });
    return l ? { id: Number(l.id), codigo: Number(l.codigo), grupo: Number(l.grupo), descricao: texto(l.descricao), ativo: l.ativo } : null;
}

/** Código na loja da marca/grupo/subgrupo na empresa (magento2_vinculo), ou ''. */
async function vinculo(empresa, objeto, registro) {
    const l = await um(`SELECT MAGENTO2_ID AS id FROM ${B('principal')}.magento2_vinculo WHERE EMPRESA_ID = :empresa AND OBJETO = :objeto AND REGISTRO_ID = :registro`,
        { empresa: Number(empresa), objeto, registro: Number(registro) || 0 });
    return l ? texto(l.id) : '';
}
async function gravarVinculo(empresa, objeto, registro, id) {
    await executar(`INSERT INTO ${B('principal')}.magento2_vinculo (EMPRESA_ID, OBJETO, REGISTRO_ID, MAGENTO2_ID, DATA_ALTERACAO) VALUES (:empresa, :objeto, :registro, :id, NOW())
        ON DUPLICATE KEY UPDATE MAGENTO2_ID = VALUES(MAGENTO2_ID), DATA_ALTERACAO = NOW()`, { empresa: Number(empresa), objeto, registro: Number(registro), id: String(id) });
}
async function apagarVinculo(empresa, objeto, registro) {
    await executar(`DELETE FROM ${B('principal')}.magento2_vinculo WHERE EMPRESA_ID = :empresa AND OBJETO = :objeto AND REGISTRO_ID = :registro`, { empresa: Number(empresa), objeto, registro: Number(registro) });
}

/** DEFINICAO_KILO_GRAMA dos parâmetros do sistema (0 não definida, 1 kg, 2 g). */
async function definicaoPeso() {
    try {
        const l = await um(`SELECT DEFINICAO_KILO_GRAMA AS d FROM ${B('principal')}.parametros LIMIT 1`);
        return Number(l && l.d) || 0;
    } catch (e) { return 0; }
}

/** Fotos do produto na ordem do cadastro (fotos_prod): [{ codigo, seq, descricao, foto (conteúdo bruto) }]. */
async function fotos(produtoId) {
    const linhas = await consultar(`SELECT CODIGO AS codigo, SEQ AS seq, DESCRICAO AS descricao, FOTO AS foto FROM ${B('publico')}.fotos_prod
        WHERE PRODUTO = :produto ORDER BY SEQ, CODIGO`, { produto: Number(produtoId) || 0 });
    return linhas.map((l) => ({ codigo: Number(l.codigo), seq: Number(l.seq), descricao: texto(l.descricao), foto: l.foto }));
}

async function fotosEnviadas(empresa, skuLoja) {
    const linhas = await consultar(`SELECT FOTO_ID AS foto, ENTRY_ID AS entrada, HASH AS hash, POSICAO AS posicao FROM ${B('principal')}.magento2_foto
        WHERE EMPRESA_ID = :empresa AND SKU = :sku`, { empresa: Number(empresa), sku: skuLoja });
    return linhas.map((l) => ({ foto: Number(l.foto), entrada: Number(l.entrada), hash: texto(l.hash), posicao: Number(l.posicao) }));
}
async function gravarFotoEnviada(empresa, skuLoja, { foto, entrada, hash, posicao }) {
    await executar(`INSERT INTO ${B('principal')}.magento2_foto (EMPRESA_ID, SKU, FOTO_ID, ENTRY_ID, HASH, POSICAO, DATA_ENVIO) VALUES (:empresa, :sku, :foto, :entrada, :hash, :posicao, NOW())
        ON DUPLICATE KEY UPDATE ENTRY_ID = VALUES(ENTRY_ID), HASH = VALUES(HASH), POSICAO = VALUES(POSICAO), DATA_ENVIO = NOW()`,
    { empresa: Number(empresa), sku: skuLoja, foto: Number(foto), entrada: Number(entrada), hash, posicao: Number(posicao) || 0 });
}
async function apagarFotoEnviada(empresa, skuLoja, foto) {
    await executar(`DELETE FROM ${B('principal')}.magento2_foto WHERE EMPRESA_ID = :empresa AND SKU = :sku AND FOTO_ID = :foto`, { empresa: Number(empresa), sku: skuLoja, foto: Number(foto) });
}

/** Põe (ou renova) uma pendência MAGENTO2 na fila, no formato do desktop. */
async function enfileirar(empresa, objeto, id) {
    await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES (:id, :objeto, 'MAGENTO2', NOW(), :empresa, :prioridade, '', 0, '')
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { id: Number(id), objeto, empresa: Number(empresa), prioridade: PRIORIDADES[objeto] || 5 });
}

/** Preço base do produto para criar o produto na loja (o Magento pede preço no produto novo; variação sem linha usa a da grade). null sem preço. */
async function precoBase(conf, produtoId) {
    const tabelas = await require('./configuracao').tabelasPreco(conf.id);
    const base = tabelas.find((t) => !t.grupo);
    if (!base) return null;
    const ctxs = await require('../../precos').tabelas.contexto([Number(produtoId)]);
    await require('./precos').completarComGrade(ctxs, [Number(produtoId)], [base.tabela]); // variação sem linha: preço da grade
    const p = require('./precos').precoDaTabela(ctxs.get(Number(produtoId)), base.tabela);
    return p && p.preco > 0 ? p.preco : null;
}

module.exports = {
    PRIORIDADES, produto, grade, variacoes, valoresGrade, valoresCaracteristica, caracteristicaGrade, caracteristicaProduto, produtoFilial, gradeFilial,
    sites, sku, donoDoSku, gravarSku, numFabricanteRepetido, marca, grupo, subgrupo, vinculo, gravarVinculo, apagarVinculo, definicaoPeso, fotos,
    fotosEnviadas, gravarFotoEnviada, apagarFotoEnviada, enfileirar, precoBase,
};
