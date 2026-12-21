const { QueryTypes } = require('sequelize');

/*
 * AnyMarket — leituras e gravações do SAX usadas pelo envio do catálogo (catalogo.js, fotos.js e o estoque por local).
 * Separado da lógica para os testes trocarem o banco por um objeto em memória (mesmas funções).
 *
 * Reaproveita a leitura do produto, da grade, das variações, dos valores da grade, das características (medidas), da
 * marca, do grupo, do subgrupo e da unidade do peso do catálogo do Magento 2 (services/integracao/magento2/catalogo_dados.js),
 * sem copiar: só acrescenta o que a AnyMarket pede a mais (NCM, origem, garantia, categoria, setor, códigos e fotos).
 *
 * Gravadas:
 *   publico.cad_pmar / cad_categ / cad_pgru / subgrupos.ANYMARKET_ID e principal.setores.ANYMARKET_ID  id do registro na
 *       AnyMarket, a mesma coluna que o desktop lê e grava (salvarAnyMarket das classes do desktop);
 *   publico.produto_anymarket_ids / grade_anymarket_ids  códigos na AnyMarket por empresa, com o tipo certo:
 *       produto (simples ou variação): TIPO_CODIGO SKU = partnerId do SKU (o código que o estoque e os pedidos usam),
 *                                      TIPO_CODIGO ID  = id do SKU na AnyMarket;
 *       grade:                         TIPO_CODIGO ID  = id do produto (com as variações) na AnyMarket.
 *       O desktop gravava o id do produto como SKU e o procurava como ID (POST repetido a cada envio);
 *   publico.produto_anymarket_filial  marcação das variações de uma grade marcada (para o estoque e o preço delas irem);
 *   principal.pendencias_integracao   estoque, preço e fotos de um produto ou grade recém-criados na AnyMarket.
 */

const m2 = () => require('../magento2/catalogo_dados');
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).replace(/\0/g, '').trim();
const um = async (sql, repl) => (await consultar(sql, repl))[0] || null;

// Prioridades do desktop (InserePendenciaIntegracaoAnyMarket: posição na lista + 1; SETOR_ESTOQUE fora da lista = 0)
const PRIORIDADES = {
    SETOR_ESTOQUE: 0, MARCA_PRODUTO: 5, CATEGORIA_PRODUTO: 6, GRUPO_PRODUTO: 7, SUBGRUPO_PRODUTO: 8, PRODUTO: 9, PRECO_PRODUTO: 11,
    ESTOQUE_PRODUTO: 12, FOTO_PRODUTO: 13, GRADE: 14, FOTO_GRADE: 15,
};

/** Tabela e chave de cada cadastro auxiliar com ANYMARKET_ID. */
const AUXILIARES = {
    MARCA: { banco: 'publico', tabela: 'cad_pmar', chave: 'CODIGO' },
    CATEGORIA: { banco: 'publico', tabela: 'cad_categ', chave: 'CODIGO' },
    GRUPO: { banco: 'publico', tabela: 'cad_pgru', chave: 'CODIGO' },
    SUBGRUPO: { banco: 'publico', tabela: 'subgrupos', chave: 'ID' },
    SETOR: { banco: 'principal', tabela: 'setores', chave: 'CODIGO' },
};

const IDS = { produto: ['produto_anymarket_ids', 'PRODUTO_ID'], grade: ['grade_anymarket_ids', 'GRADE_ID'] };
const FILIAL = { produto: ['produto_anymarket_filial', 'PRODUTO_ID'], grade: ['grade_anymarket_filial', 'GRADE_ID'] };

// ------------------------------------------------------------------------------------------------ do Magento 2

const produto = (codigo) => m2().produto(codigo);
const grade = (codigo) => m2().grade(codigo);
const variacoes = (gradeId) => m2().variacoes(gradeId);
const valoresGrade = (gradeId) => m2().valoresGrade(gradeId);
const caracteristicaProduto = (produtoId, caracId) => m2().caracteristicaProduto(produtoId, caracId);
const marca = (codigo) => m2().marca(codigo);
const grupo = (codigo) => m2().grupo(codigo);
const subgrupo = (filtro) => m2().subgrupo(filtro);
const definicaoPeso = () => m2().definicaoPeso();

// ------------------------------------------------------------------------------------------------ próprios da AnyMarket

/** NCM (class_fiscal), origem da mercadoria (0 a 8), garantia (meses) e categoria do produto ou da grade. */
async function fiscais(tipo, codigo) {
    const tabela = tipo === 'grade' ? 'grades' : 'cad_prod';
    const l = await um(`SELECT TRIM(cf.NCM) AS ncm, TRIM(x.ORIGEM) AS origem, IFNULL(x.GARANTIA, 0) AS garantia, IFNULL(x.CATEGORIA, 0) AS categoria
        FROM ${B('publico')}.${tabela} x LEFT JOIN ${B('publico')}.class_fiscal cf ON cf.CODIGO = x.CLASS_FISCAL WHERE x.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
    if (!l) return { ncm: '', origem: null, garantia: 0, categoria: 0 };
    const origem = /^[0-8]$/.test(texto(l.origem)) ? Number(l.origem) : null;
    return { ncm: texto(l.ncm).replace(/\D/g, ''), origem, garantia: Math.max(0, Number(l.garantia) || 0), categoria: Number(l.categoria) || 0 };
}

async function categoria(codigo) {
    const l = await um(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, IF(IFNULL(ATIVO, 'S') = 'N', 'N', 'S') AS ativo FROM ${B('publico')}.cad_categ WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return l ? { codigo: Number(l.codigo), descricao: texto(l.descricao), ativo: l.ativo } : null;
}

/** Categoria do grupo (cad_pgru.CATEGORIA_PRODUTO_ID, a "categoria raiz" do grupo no desktop) ou 0. */
async function categoriaDoGrupo(grupoId) {
    const l = await um(`SELECT IFNULL(CATEGORIA_PRODUTO_ID, 0) AS c FROM ${B('publico')}.cad_pgru WHERE CODIGO = :g`, { g: Number(grupoId) || 0 });
    return l ? Number(l.c) || 0 : 0;
}

async function setor(codigo) {
    const l = await um(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, IF(IFNULL(ATIVO, 'S') = 'N', 'N', 'S') AS ativo, IFNULL(SITE, 'N') AS site
        FROM ${B('principal')}.setores WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return l ? { codigo: Number(l.codigo), nome: texto(l.nome), ativo: l.ativo, site: l.site } : null;
}

/** Id do registro na AnyMarket (coluna ANYMARKET_ID do desktop) ou null. */
async function idAnyMarket(objeto, registro) {
    const a = AUXILIARES[objeto];
    const l = await um(`SELECT IFNULL(ANYMARKET_ID, 0) AS id FROM ${B(a.banco)}.${a.tabela} WHERE ${a.chave} = :r`, { r: Number(registro) || 0 });
    return l && Number(l.id) > 0 ? Number(l.id) : null;
}

async function gravarIdAnyMarket(objeto, registro, id) {
    const a = AUXILIARES[objeto];
    await executar(`UPDATE ${B(a.banco)}.${a.tabela} SET ANYMARKET_ID = :id WHERE ${a.chave} = :r`, { id: Number(id) > 0 ? Number(id) : null, r: Number(registro) || 0 });
}

/** Marcação do produto/grade na empresa: { integrar, atualizar, controle, prazo } ou null. */
async function filial(tipo, empresa, id) {
    const [tabela, coluna] = FILIAL[tipo];
    const l = await um(`SELECT INTEGRAR_ANYMARKET AS integrar, IFNULL(ATUALIZAR_CADASTRO_PRODUTO, 'N') AS atualizar, IFNULL(CONTROLE_PRECO, 'SKU') AS controle,
        IFNULL(PRAZO_ADICIONAL, 0) AS prazo FROM ${B('publico')}.${tabela} WHERE ${coluna} = :id AND EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`,
    { id: Number(id) || 0, empresa: Number(empresa) });
    return l ? { integrar: l.integrar === 'S' ? 'S' : 'N', atualizar: l.atualizar === 'S' ? 'S' : 'N', controle: texto(l.controle).toUpperCase() || 'SKU', prazo: Number(l.prazo) || 0 } : null;
}

/**
 * Marca as variações de uma grade marcada que ainda não têm a marcação na empresa (copia controle de preço e prazo da
 * grade), para o estoque e o preço delas irem à AnyMarket. Marcação que já existe não é mexida. Devolve quantas marcou.
 */
async function marcarVariacoes(empresa, produtos, gf) {
    let n = 0;
    for (const p of produtos) {
        const [r] = await executar(`INSERT IGNORE INTO ${B('publico')}.produto_anymarket_filial (PRODUTO_ID, EMPRESA_ID, INTEGRAR_ANYMARKET, PRAZO_ADICIONAL, CONTROLE_PRECO, ATUALIZAR_CADASTRO_PRODUTO)
            VALUES (:p, :empresa, 'S', :prazo, :controle, 'N')`, { p: Number(p), empresa: Number(empresa), prazo: gf.prazo || 0, controle: gf.controle || 'SKU' });
        if (r && Number(r.affectedRows) > 0) n += 1;
    }
    return n;
}

/** Códigos gravados do produto/grade na empresa: { skus: [partnerIds], ids: [ids na AnyMarket] } (na ordem gravada). */
async function codigos(tipo, empresa, id) {
    const [tabela, coluna] = IDS[tipo];
    const linhas = await consultar(`SELECT TRIM(ANYMARKET_ID) AS codigo, IFNULL(TIPO_CODIGO, 'ID') AS tipo FROM ${B('publico')}.${tabela}
        WHERE ${coluna} = :id AND EMPRESA_ID = :empresa AND TRIM(ANYMARKET_ID) NOT IN ('', '0') ORDER BY ID`, { id: Number(id) || 0, empresa: Number(empresa) });
    const r = { skus: [], ids: [] };
    for (const l of linhas) {
        const alvo = l.tipo === 'SKU' ? r.skus : r.ids;
        if (!alvo.includes(texto(l.codigo))) alvo.push(texto(l.codigo));
    }
    return r;
}

/** Outro produto/grade da empresa com o mesmo código e tipo: { id } ou null. */
async function donoDoCodigo(tipo, empresa, codigo, tipoCodigo, id) {
    const [tabela, coluna] = IDS[tipo];
    const l = await um(`SELECT ${coluna} AS id FROM ${B('publico')}.${tabela} WHERE EMPRESA_ID = :empresa AND TRIM(ANYMARKET_ID) = :codigo
        AND IFNULL(TIPO_CODIGO, 'ID') = :tipo AND ${coluna} <> :id LIMIT 1`, { empresa: Number(empresa), codigo: String(codigo), tipo: tipoCodigo, id: Number(id) || 0 });
    return l ? { id: Number(l.id) } : null;
}

/**
 * Grava um código (tipo SKU ou ID). unico = troca os códigos do mesmo tipo do registro na empresa (o id do SKU ou do
 * produto na AnyMarket é um só); senão só acrescenta (o partnerId pode ter vários, como no desktop).
 */
async function gravarCodigo(tipo, empresa, id, codigo, tipoCodigo, { unico = false } = {}) {
    const [tabela, coluna] = IDS[tipo];
    const repl = { id: Number(id), empresa: Number(empresa), codigo: String(codigo).slice(0, 20), tipo: tipoCodigo };
    if (unico) await executar(`DELETE FROM ${B('publico')}.${tabela} WHERE ${coluna} = :id AND EMPRESA_ID = :empresa AND IFNULL(TIPO_CODIGO, 'ID') = :tipo AND TRIM(ANYMARKET_ID) <> :codigo`, repl);
    // Chave única (registro, código, empresa) sem o tipo: o mesmo texto já gravado com o outro tipo fica como está
    await executar(`INSERT IGNORE INTO ${B('publico')}.${tabela} (${coluna}, ANYMARKET_ID, EMPRESA_ID, TIPO_CODIGO) VALUES (:id, :codigo, :empresa, :tipo)`, repl);
}

/**
 * Fotos do produto (fotos_prod) ou da grade (fotos_grade) na ordem do cadastro, sem o conteúdo: [{ codigo, seq,
 * descricao, versao }]. A versão é o MD5 calculado no banco (a imagem não trafega): muda quando a foto muda e vai na URL.
 */
async function fotos(tipo, id) {
    const [tabela, coluna] = tipo === 'grade' ? ['fotos_grade', 'GRADE'] : ['fotos_prod', 'PRODUTO'];
    const linhas = await consultar(`SELECT CODIGO AS codigo, SEQ AS seq, DESCRICAO AS descricao, MD5(FOTO) AS versao FROM ${B('publico')}.${tabela}
        WHERE ${coluna} = :id AND FOTO IS NOT NULL AND LENGTH(FOTO) > 0 ORDER BY SEQ, CODIGO`, { id: Number(id) || 0 });
    return linhas.map((l) => ({ codigo: Number(l.codigo), seq: Number(l.seq), descricao: texto(l.descricao), versao: texto(l.versao) }));
}

/** Põe (ou renova) uma pendência ANYMARKET na fila, no formato do desktop. */
async function enfileirar(empresa, objeto, id) {
    await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES (:id, :objeto, 'ANYMARKET', NOW(), :empresa, :prioridade, '', 0, '')
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { id: Number(id), objeto, empresa: Number(empresa), prioridade: PRIORIDADES[objeto] ?? 9 });
}

/** Preço "de", "por" e o LBC da tabela de preço do produto da integração (serviço único de preços), ou { problema }. */
async function preco(conf, produtoId) {
    if (!conf.tabelaPrecoProduto) return { problema: 'a integração não tem a tabela de preço do produto (aba Dados da tela da integração)' };
    const ctxs = await require('../../precos').tabelas.contexto([Number(produtoId)]);
    const ctx = ctxs instanceof Map ? ctxs.get(Number(produtoId)) : ctxs;
    const m = require('./precos').montar(ctx, conf.tabelaPrecoProduto);
    if (m.problema) return m;
    const linha = ((ctx && ctx.linhas) || []).find((x) => Number(x.TABELA) === Number(conf.tabelaPrecoProduto));
    return { ...m, lbc: Number(linha && linha.LBC) || 0, custo: Number(ctx && ctx.produto && ctx.produto.custo) || 0 };
}

module.exports = {
    PRIORIDADES, AUXILIARES, produto, grade, variacoes, valoresGrade, caracteristicaProduto, marca, grupo, subgrupo, definicaoPeso, fiscais, categoria,
    categoriaDoGrupo, setor, idAnyMarket, gravarIdAnyMarket, filial, marcarVariacoes, codigos, donoDoCodigo, gravarCodigo, fotos, enfileirar, preco,
};
