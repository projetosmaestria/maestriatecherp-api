const { QueryTypes } = require('sequelize');

/*
 * Magento 2 — marcação do produto e da grade para a loja, por empresa (tela do desktop "Produto Magento2",
 * uFrmProdutoFilialMagento2). Na web: Produtos e Grades > Mais ações > Magento 2.
 *
 * Tabelas do desktop:
 *   publico.produto_magento2_filial / grade_magento2_filial   INTEGRAR_MAGENTO2, ATIVO_PAINEL e VISIBILIDADE (1 = não aparece
 *                                                             sozinho, 4 = catálogo e pesquisa) por empresa
 *   publico.produto_magento2_ids / grade_magento2_ids         SKU na loja, um por empresa (chave única do SAX Web)
 *   principal.produto_magento2_lojas / grade_magento2_lojas   lojas (sites, loja_magento2) em que aparece na empresa
 *
 * Diferenças conscientes em relação ao desktop:
 *   - grava só as empresas enviadas, numa transação (o desktop apagava SKUs e lojas de TODAS as empresas e regravava só as
 *     de integração ativa);
 *   - SKU de outro produto ou grade da mesma empresa é recusado (422): a loja guarda um produto por SKU;
 *   - loja inativa não entra em marcação nova; a que já estava marcada fica;
 *   - PRAZO_ADICIONAL não aparece: nem o desktop nem a web o enviam à loja. O valor gravado é mantido;
 *   - registro ainda sem marcação vem com "ativo na loja" ligado (o padrão da coluna; o desktop trazia desligado).
 */

const TIPOS = {
    produto: { ids: 'produto_magento2_ids', filial: 'produto_magento2_filial', lojas: 'produto_magento2_lojas', coluna: 'PRODUTO_ID', origem: 'cad_prod', tabelaLog: 'cad_prod', entidade: 'Produto' },
    grade: { ids: 'grade_magento2_ids', filial: 'grade_magento2_filial', lojas: 'grade_magento2_lojas', coluna: 'GRADE_ID', origem: 'grades', tabelaLog: 'grades', entidade: 'Grade de produtos' },
};
const ARTIGO = { produto: 'o produto', grade: 'a grade' };
const TAMANHO_SKU = 50;
const VISIBILIDADES = { 1: 'Não aparece sozinho', 4: 'Catálogo e pesquisa' };

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const igual = (a, b) => texto(a).toLowerCase() === texto(b).toLowerCase();

/** Registro do SAX: { codigo, descricao, ativo, grade } ou null. */
async function registro(tipo, id) {
    const extra = tipo === 'produto' ? ', IFNULL(GRADE, 0) AS grade' : '';
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(ATIVO, 'S') AS ativo${extra} FROM ${B('publico')}.${TIPOS[tipo].origem} WHERE CODIGO = :id`, { id: Number(id) });
    return r || null;
}

/** Empresas com a integração: [{ empresa, nome, ativo, processado_por, lojas_padrao: [ids] }]. */
async function empresasDaIntegracao() {
    const linhas = await consultar(`SELECT i.EMPRESA_ID AS empresa, MAX(i.ATIVO = 'S') AS ativo, MAX(IFNULL(i.PROCESSADO_POR, '') = 'WEB') AS web,
            COALESCE(NULLIF(TRIM(MAX(e.NOME_FANTASIA)), ''), TRIM(MAX(e.RAZAO_SOCIAL)), CONCAT('Empresa ', i.EMPRESA_ID)) AS nome
          FROM ${B('principal')}.integracao_magento2 i LEFT JOIN ${B('principal')}.empresas e ON e.FILIAL = i.EMPRESA_ID
         GROUP BY i.EMPRESA_ID ORDER BY i.EMPRESA_ID`);
    // Lojas padrão da integração (configuradas no desktop): sugeridas ao registro que ainda não tem marcação
    const padrao = await consultar(`SELECT DISTINCT i.EMPRESA_ID AS empresa, l.LOJA_MAGENTO2_ID AS loja FROM ${B('principal')}.integracao_magento2_lojas l
          JOIN ${B('principal')}.integracao_magento2 i ON i.ID = l.INTEGRACAO_MAGENTO2_ID`);
    return linhas.map((l) => ({
        empresa: Number(l.empresa), nome: l.nome, ativo: Number(l.ativo) === 1, processado_por: Number(l.web) === 1 ? 'WEB' : 'DESKTOP',
        lojas_padrao: padrao.filter((p) => Number(p.empresa) === Number(l.empresa)).map((p) => Number(p.loja)),
    }));
}

/** Cadastro das lojas (sites): [{ id, codigo_loja, descricao, ativo }]. */
async function lojas() {
    const linhas = await consultar(`SELECT ID AS id, LOJA_MAGENTO2_ID AS codigo_loja, TRIM(DESCRICAO) AS descricao, IFNULL(ATIVO, 'S') AS ativo
          FROM ${B('principal')}.loja_magento2 ORDER BY LOJA_MAGENTO2_ID, ID`);
    return linhas.map((l) => ({ id: Number(l.id), codigo_loja: Number(l.codigo_loja), descricao: texto(l.descricao), ativo: l.ativo === 'N' ? 'N' : 'S' }));
}

/** Marcação de um registro nas empresas pedidas: Map(empresa → { marcado, integrar, ativo, visibilidade, sku, lojas }). */
async function vinculos(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const mapa = new Map(empresas.map((e) => [Number(e), { marcado: false, integrar: 'N', ativo: 'S', visibilidade: '4', sku: '', lojas: [] }]));
    if (!empresas.length) return mapa;
    const repl = { id: Number(id), empresas };
    for (const f of await consultar(`SELECT EMPRESA_ID AS empresa, INTEGRAR_MAGENTO2 AS integrar, IFNULL(ATIVO_PAINEL, 'S') AS ativo, IFNULL(VISIBILIDADE, '4') AS visibilidade
          FROM ${B('publico')}.${t.filial} WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, repl, transaction)) {
        Object.assign(mapa.get(Number(f.empresa)) || {}, { marcado: true, integrar: f.integrar === 'S' ? 'S' : 'N', ativo: f.ativo === 'N' ? 'N' : 'S', visibilidade: String(f.visibilidade) === '1' ? '1' : '4' });
    }
    // O primeiro SKU preenchido, o mesmo que o envio usa (catalogo_dados.sku)
    for (const l of await consultar(`SELECT EMPRESA_ID AS empresa, TRIM(MAGENTO2_ID) AS sku FROM ${B('publico')}.${t.ids}
          WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) AND TRIM(MAGENTO2_ID) NOT IN ('', '0') ORDER BY ID`, repl, transaction)) {
        const v = mapa.get(Number(l.empresa));
        if (v && !v.sku) v.sku = texto(l.sku);
    }
    for (const l of await consultar(`SELECT DISTINCT EMPRESA_ID AS empresa, LOJA_MAGENTO2_ID AS loja FROM ${B('principal')}.${t.lojas}
          WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY LOJA_MAGENTO2_ID`, repl, transaction)) {
        const v = mapa.get(Number(l.empresa));
        if (v) v.lojas.push(Number(l.loja));
    }
    return mapa;
}

/** Empresas em que a grade está marcada (a variação vai à loja com ela). */
async function empresasDaGrade(gradeId) {
    if (!(Number(gradeId) > 0)) return new Set();
    return new Set((await consultar(`SELECT EMPRESA_ID AS empresa FROM ${B('publico')}.grade_magento2_filial WHERE GRADE_ID = :g AND INTEGRAR_MAGENTO2 = 'S'`, { g: Number(gradeId) })).map((l) => Number(l.empresa)));
}

/**
 * Valida o corpo do PUT (puro). permitidas: empresas com a integração liberadas ao usuário; atuais: Map de vinculos();
 * cadastro: lojas(). O que não vem (ativo, visibilidade, sku, lojas) fica como está. Devolve { empresas, erros }.
 */
function validar(corpo, permitidas, atuais, cadastro) {
    const lista = Array.isArray(corpo && corpo.empresas) ? corpo.empresas : null;
    if (!lista || !lista.length) return { empresas: [], erros: ['Informe as empresas (empresas: [{ empresa_id, integrar, ativo, visibilidade, sku, lojas }]).'] };
    const erros = [];
    const empresas = [];
    const vistas = new Set();
    for (const e of lista) {
        const empresa = Number(e && e.empresa_id);
        if (!Number.isInteger(empresa) || empresa <= 0) { erros.push('Empresa inválida na lista.'); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        vistas.add(empresa);
        if (!permitidas.includes(empresa)) { erros.push(`Empresa ${empresa}: sem a integração Magento 2 ou não liberada para você.`); continue; }
        const atual = atuais.get(empresa);
        const sn = (campo, frase) => {
            if (e[campo] === undefined) return atual[campo];
            const v = texto(e[campo]).toUpperCase();
            if (!['S', 'N'].includes(v)) erros.push(`Empresa ${empresa}: informe ${frase} (S ou N).`);
            return v;
        };
        const novo = {
            empresa, integrar: sn('integrar', 'se vai para a loja'), ativo: sn('ativo', 'se fica ativo na loja'),
            visibilidade: e.visibilidade === undefined ? atual.visibilidade : texto(e.visibilidade), sku: e.sku === undefined ? atual.sku : texto(e.sku), lojas: atual.lojas,
        };
        if (!VISIBILIDADES[novo.visibilidade]) erros.push(`Empresa ${empresa}: visibilidade inválida (use 1 ou 4).`);
        if (novo.sku.length > TAMANHO_SKU) erros.push(`Empresa ${empresa}: o SKU passa de ${TAMANHO_SKU} caracteres.`);
        // eslint-disable-next-line no-control-regex
        else if (/[\u0000-\u001f]/.test(novo.sku) || novo.sku === '0') erros.push(`Empresa ${empresa}: SKU inválido.`);
        if (e.lojas !== undefined) {
            if (!Array.isArray(e.lojas)) erros.push(`Empresa ${empresa}: as lojas devem vir numa lista.`);
            else {
                novo.lojas = [...new Set(e.lojas.map(Number))];
                for (const id of novo.lojas) {
                    const loja = cadastro.find((l) => l.id === id);
                    if (!loja) erros.push(`Empresa ${empresa}: a loja escolhida não existe mais no cadastro. Abra a janela de novo.`);
                    else if (loja.ativo === 'N' && !atual.lojas.includes(id)) erros.push(`Empresa ${empresa}: a loja "${loja.descricao}" está inativa.`);
                }
            }
        }
        empresas.push(novo);
    }
    return { empresas, erros };
}

/** SKU novo já usado por outro produto ou grade da mesma empresa: [{ empresa, sku, tipo, registro, descricao }]. */
async function skusEmUso(tipo, id, empresas, atuais, transaction = null) {
    const usados = [];
    for (const e of empresas) {
        if (!e.sku || igual(e.sku, atuais.get(e.empresa).sku)) continue; // SKU que não mudou não impede de gravar o resto
        for (const [outro, t] of Object.entries(TIPOS)) {
            const linhas = await consultar(`SELECT i.${t.coluna} AS registro, TRIM(o.DESCRICAO) AS descricao FROM ${B('publico')}.${t.ids} i
                  LEFT JOIN ${B('publico')}.${t.origem} o ON o.CODIGO = i.${t.coluna}
                 WHERE i.EMPRESA_ID = :empresa AND TRIM(i.MAGENTO2_ID) = :sku${outro === tipo ? ` AND i.${t.coluna} <> :id` : ''}`, { empresa: e.empresa, sku: e.sku, id: Number(id) }, transaction);
            linhas.forEach((l) => usados.push({ empresa: e.empresa, sku: e.sku, tipo: outro, registro: Number(l.registro), descricao: l.descricao || '' }));
        }
    }
    return usados;
}

/** Marcação ("integrar", "ativo" e, se vier, a visibilidade) de vários registros numa empresa; linha nova para quem não tem. */
async function marcar(tipo, ids, { empresa, integrar, ativo, visibilidade = null }, transaction) {
    const t = TIPOS[tipo];
    const repl = { ids, empresa, integrar, ativo, visibilidade };
    await executar(`UPDATE ${B('publico')}.${t.filial} SET INTEGRAR_MAGENTO2 = :integrar, ATIVO_PAINEL = :ativo, VISIBILIDADE = IFNULL(:visibilidade, VISIBILIDADE)
        WHERE ${t.coluna} IN (:ids) AND EMPRESA_ID = :empresa`, repl, transaction);
    await executar(`INSERT INTO ${B('publico')}.${t.filial} (${t.coluna}, EMPRESA_ID, INTEGRAR_MAGENTO2, ATIVO_PAINEL, VISIBILIDADE)
        SELECT o.CODIGO, :empresa, :integrar, :ativo, IFNULL(:visibilidade, '4') FROM ${B('publico')}.${t.origem} o
         WHERE o.CODIGO IN (:ids) AND NOT EXISTS (SELECT 1 FROM ${B('publico')}.${t.filial} f WHERE f.${t.coluna} = o.CODIGO AND f.EMPRESA_ID = :empresa)`, repl, transaction);
}

/** Grava as empresas validadas, na transação recebida; SKU e lojas só são tocados quando mudaram. */
async function gravar(tipo, id, empresas, atuais, transaction) {
    const t = TIPOS[tipo];
    for (const e of empresas) {
        const antes = atuais.get(e.empresa);
        const repl = { id: Number(id), empresa: e.empresa };
        await marcar(tipo, [Number(id)], e, transaction);
        if (e.sku !== antes.sku) {
            await executar(`DELETE FROM ${B('publico')}.${t.ids} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa`, repl, transaction);
            if (e.sku) await executar(`INSERT INTO ${B('publico')}.${t.ids} (${t.coluna}, EMPRESA_ID, MAGENTO2_ID) VALUES (:id, :empresa, :sku)`, { ...repl, sku: e.sku }, transaction);
        }
        const saem = antes.lojas.filter((l) => !e.lojas.includes(l));
        if (saem.length) await executar(`DELETE FROM ${B('principal')}.${t.lojas} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa AND LOJA_MAGENTO2_ID IN (:saem)`, { ...repl, saem }, transaction);
        for (const loja of e.lojas.filter((l) => !antes.lojas.includes(l))) {
            await executar(`INSERT INTO ${B('principal')}.${t.lojas} (LOJA_MAGENTO2_ID, ${t.coluna}, EMPRESA_ID) VALUES (:loja, :id, :empresa)`, { ...repl, loja }, transaction);
        }
    }
}

/** Leva o "integrar" e o "ativo" de cada empresa aos produtos da grade (a pergunta do desktop). Devolve quantos são. */
async function marcarProdutosDaGrade(gradeId, empresas, transaction) {
    const produtos = (await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE GRADE = :g ORDER BY CODIGO`, { g: Number(gradeId) }, transaction)).map((l) => Number(l.c));
    if (!produtos.length) return 0;
    for (const e of empresas) await marcar('produto', produtos, { empresa: e.empresa, integrar: e.integrar, ativo: e.ativo }, transaction);
    return produtos.length;
}

/** Objeto plano para a auditoria (uma linha por campo e empresa) e os rótulos. */
function paraLog(mapa, nomes, cadastro) {
    const valores = {};
    const rotulos = {};
    const sim = (v) => (v === 'S' ? 'Sim' : 'Não');
    for (const [empresa, v] of mapa) {
        const campo = (chave, rotulo, valor) => { valores[`e${empresa}_${chave}`] = valor; rotulos[`e${empresa}_${chave}`] = `Magento 2 (${nomes.get(empresa) || `Empresa ${empresa}`}): ${rotulo}`; };
        campo('integrar', 'enviar à loja', sim(v.integrar));
        campo('ativo', 'ativo na loja', sim(v.ativo));
        campo('visibilidade', 'visibilidade', VISIBILIDADES[v.visibilidade]);
        campo('sku', 'SKU', v.sku);
        campo('lojas', 'lojas', v.lojas.map((id) => (cadastro.find((l) => l.id === id) || { descricao: `loja ${id}` }).descricao).join(', '));
    }
    return { valores, rotulos };
}

module.exports = { TIPOS, ARTIGO, VISIBILIDADES, TAMANHO_SKU, registro, empresasDaIntegracao, lojas, vinculos, empresasDaGrade, validar, skusEmUso, gravar, marcarProdutosDaGrade, paraLog };
