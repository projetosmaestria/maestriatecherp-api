const { QueryTypes } = require('sequelize');

/*
 * Commerceplus — vínculo do produto e da grade com a loja, por empresa (tela do desktop "Produto Commerceplus",
 * TFrmProdutoFilialCommerceplus). Na web: Produtos e Grades > Mais ações > Commerceplus.
 *
 * Tabelas do desktop (publico):
 *   produto_commerceplus_filial  uma linha por produto e empresa: INTEGRAR_COMMERCEPLUS (S/N) e COMMERCEPLUS_ATIVO (S/N: o
 *                                produto fica liberado para venda na loja)
 *   produto_commerceplus_ids e grade_commerceplus_ids   códigos (SKU) na loja (varchar 20), vários por empresa
 * A grade não tem tabela de marcação: o "integrar" e o "ativo" dela são o que as variações têm (todas marcadas = S) e, ao
 * gravar, "aplicar aos produtos da grade" os leva às variações.
 *
 * Diferenças conscientes em relação ao desktop:
 *   - grava só as empresas enviadas, numa transação (o desktop apagava os códigos de TODAS as empresas e regravava só as de
 *     integração ativa);
 *   - código repetido na mesma empresa é recusado (422): a importação do pedido acharia dois produtos para o mesmo item;
 *   - só as empresas com linha em integracao_commerceplus (ativa ou não) e liberadas ao usuário.
 */

const TIPOS = {
    produto: { nome: 'produto', ids: 'produto_commerceplus_ids', coluna: 'PRODUTO_ID', origem: 'cad_prod', tabelaLog: 'cad_prod', entidade: 'Produto' },
    grade: { nome: 'grade', ids: 'grade_commerceplus_ids', coluna: 'GRADE_ID', origem: 'grades', tabelaLog: 'grades', entidade: 'Grade de produtos' },
};
const ARTIGO = { produto: 'o produto', grade: 'a grade' };
const TAMANHO_CODIGO = 20;
const MAX_CODIGOS = 50;

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();

class ErroVinculo extends Error {
    constructor(mensagem, status = 422, erros = []) { super(mensagem); this.status = status; this.erros = erros; }
}

/** Registro do SAX: { codigo, descricao, ativo, grade } ou null. */
async function registro(tipo, id, transaction = null) {
    const t = TIPOS[tipo];
    const extra = tipo === 'produto' ? ', IFNULL(GRADE, 0) AS grade' : '';
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(ATIVO, 'S') AS ativo${extra} FROM ${B('publico')}.${t.origem} WHERE CODIGO = :id`, { id: Number(id) }, transaction);
    return r || null;
}

/** Empresas com a integração (linha em integracao_commerceplus): [{ empresa, nome, ativo, processado_por }]. */
async function empresasDaIntegracao(transaction = null) {
    const linhas = await consultar(`SELECT i.EMPRESA_ID AS empresa, MAX(i.ATIVO = 'S') AS ativo, MAX(IFNULL(i.PROCESSADO_POR, '') = 'WEB') AS web,
            COALESCE(NULLIF(TRIM(MAX(e.NOME_FANTASIA)), ''), TRIM(MAX(e.RAZAO_SOCIAL)), CONCAT('Empresa ', i.EMPRESA_ID)) AS nome
          FROM ${B('principal')}.integracao_commerceplus i LEFT JOIN ${B('principal')}.empresas e ON e.FILIAL = i.EMPRESA_ID
         GROUP BY i.EMPRESA_ID ORDER BY i.EMPRESA_ID`, {}, transaction);
    return linhas.map((l) => ({ empresa: Number(l.empresa), nome: l.nome, ativo: Number(l.ativo) === 1, processado_por: Number(l.web) === 1 ? 'WEB' : 'DESKTOP' }));
}

/** Vínculos de um registro nas empresas pedidas: Map(empresa → { integrar, ativo, codigos }). */
async function vinculos(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const mapa = new Map(empresas.map((e) => [Number(e), { integrar: 'N', ativo: 'N', codigos: [] }]));
    if (!empresas.length) return mapa;
    const filiais = await consultar(tipo === 'grade'
        ? `SELECT e.EMPRESA_ID AS empresa, IF(COUNT(*) > 0 AND MIN(IFNULL(f.INTEGRAR_COMMERCEPLUS, 'N') = 'S') = 1, 'S', 'N') AS integrar,
                IF(COUNT(*) > 0 AND MIN(IFNULL(f.COMMERCEPLUS_ATIVO, 'N') = 'S') = 1, 'S', 'N') AS ativo
              FROM (SELECT DISTINCT EMPRESA_ID FROM ${B('principal')}.integracao_commerceplus WHERE EMPRESA_ID IN (:empresas)) e
              JOIN ${B('publico')}.cad_prod p ON p.GRADE = :id
              LEFT JOIN ${B('publico')}.produto_commerceplus_filial f ON f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = e.EMPRESA_ID GROUP BY e.EMPRESA_ID`
        : `SELECT EMPRESA_ID AS empresa, INTEGRAR_COMMERCEPLUS AS integrar, IFNULL(COMMERCEPLUS_ATIVO, 'N') AS ativo
              FROM ${B('publico')}.produto_commerceplus_filial WHERE PRODUTO_ID = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
    for (const f of filiais) {
        const v = mapa.get(Number(f.empresa));
        if (v) { v.integrar = f.integrar === 'S' ? 'S' : 'N'; v.ativo = f.ativo === 'S' ? 'S' : 'N'; }
    }
    const ids = await consultar(`SELECT EMPRESA_ID AS empresa, TRIM(COMMERCEPLUS_ID) AS codigo FROM ${B('publico')}.${t.ids}
         WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
    for (const l of ids) {
        const v = mapa.get(Number(l.empresa));
        if (v && l.codigo && !v.codigos.includes(l.codigo)) v.codigos.push(l.codigo);
    }
    return mapa;
}

/** Valida o corpo do PUT (puro). Devolve { empresas: [{ empresa, integrar, ativo, codigos }], erros }. */
function validar(corpo, empresasPermitidas) {
    const erros = [];
    const lista = Array.isArray(corpo && corpo.empresas) ? corpo.empresas : null;
    if (!lista || !lista.length) return { empresas: [], erros: ['Informe as empresas (empresas: [{ empresa_id, integrar, ativo, codigos }]).'] };
    const vistas = new Set();
    const empresas = [];
    for (const e of lista) {
        const empresa = Number(e && (e.empresa_id ?? e.empresa));
        if (!Number.isInteger(empresa) || empresa <= 0) { erros.push('Empresa inválida na lista.'); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        vistas.add(empresa);
        if (!empresasPermitidas.includes(empresa)) { erros.push(`Empresa ${empresa}: sem a integração Commerceplus ou não liberada para você.`); continue; }
        const integrar = texto(e.integrar).toUpperCase();
        if (!['S', 'N'].includes(integrar)) erros.push(`Empresa ${empresa}: informe se integra (S ou N).`);
        const ativo = texto(e.ativo).toUpperCase() || 'N';
        if (!['S', 'N'].includes(ativo)) erros.push(`Empresa ${empresa}: informe se fica ativo na loja (S ou N).`);
        const codigos = [];
        if (e.codigos !== undefined && !Array.isArray(e.codigos)) erros.push(`Empresa ${empresa}: os códigos da loja devem vir numa lista.`);
        for (const c of Array.isArray(e.codigos) ? e.codigos : []) {
            const cod = texto(c);
            if (!cod) { erros.push(`Empresa ${empresa}: código da loja vazio.`); continue; }
            if (cod.length > TAMANHO_CODIGO) { erros.push(`Empresa ${empresa}: o código ${cod} passa de ${TAMANHO_CODIGO} caracteres.`); continue; }
            if (!/^[0-9A-Za-z_-]+$/.test(cod)) { erros.push(`Empresa ${empresa}: o código ${cod} tem caracteres inválidos (use letras, números, hífen e sublinhado).`); continue; }
            if (codigos.some((x) => x.toLowerCase() === cod.toLowerCase())) { erros.push(`Empresa ${empresa}: o código ${cod} está repetido na lista.`); continue; }
            codigos.push(cod);
        }
        if (codigos.length > MAX_CODIGOS) erros.push(`Empresa ${empresa}: no máximo ${MAX_CODIGOS} códigos.`);
        empresas.push({ empresa, integrar, ativo, codigos });
    }
    return { empresas, erros };
}

/** Códigos já usados por OUTRO registro do mesmo tipo na mesma empresa: [{ empresa, codigo, registro, descricao }]. */
async function codigosEmUso(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const usados = [];
    for (const e of empresas) {
        if (!e.codigos.length) continue;
        const linhas = await consultar(`SELECT i.${t.coluna} AS registro, TRIM(i.COMMERCEPLUS_ID) AS codigo, TRIM(o.DESCRICAO) AS descricao
              FROM ${B('publico')}.${t.ids} i LEFT JOIN ${B('publico')}.${t.origem} o ON o.CODIGO = i.${t.coluna}
             WHERE i.EMPRESA_ID = :empresa AND TRIM(i.COMMERCEPLUS_ID) IN (:codigos) AND i.${t.coluna} <> :id`,
        { empresa: e.empresa, codigos: e.codigos, id: Number(id) }, transaction);
        linhas.forEach((l) => usados.push({ empresa: e.empresa, codigo: l.codigo, registro: Number(l.registro), descricao: l.descricao || '' }));
    }
    return usados;
}

/** Grava as empresas validadas, na transação recebida (troca a lista de códigos de cada empresa enviada). */
async function gravar(tipo, id, empresas, transaction) {
    const t = TIPOS[tipo];
    for (const e of empresas) {
        const repl = { id: Number(id), empresa: e.empresa };
        await executar(`DELETE FROM ${B('publico')}.${t.ids} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa`, repl, transaction);
        for (const c of e.codigos) {
            await executar(`INSERT INTO ${B('publico')}.${t.ids} (${t.coluna}, COMMERCEPLUS_ID, EMPRESA_ID) VALUES (:id, :codigo, :empresa)`, { ...repl, codigo: c }, transaction);
        }
        if (tipo === 'produto') await marcar([Number(id)], e, transaction);
    }
}

/** Grava o "integrar" e o "ativo na loja" dos produtos numa empresa (linha nova quando o produto não tem). */
async function marcar(produtos, { empresa, integrar, ativo }, transaction) {
    const repl = { produtos, empresa, integrar, ativo };
    await executar(`UPDATE ${B('publico')}.produto_commerceplus_filial SET INTEGRAR_COMMERCEPLUS = :integrar, COMMERCEPLUS_ATIVO = :ativo
        WHERE PRODUTO_ID IN (:produtos) AND EMPRESA_ID = :empresa`, repl, transaction);
    await executar(`INSERT INTO ${B('publico')}.produto_commerceplus_filial (PRODUTO_ID, EMPRESA_ID, INTEGRAR_COMMERCEPLUS, COMMERCEPLUS_ATIVO)
        SELECT p.CODIGO, :empresa, :integrar, :ativo FROM ${B('publico')}.cad_prod p
         WHERE p.CODIGO IN (:produtos) AND NOT EXISTS (SELECT 1 FROM ${B('publico')}.produto_commerceplus_filial f WHERE f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = :empresa)`,
    repl, transaction);
}

async function produtosDaGrade(gradeId, transaction = null) {
    return (await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE GRADE = :g ORDER BY CODIGO`, { g: Number(gradeId) }, transaction)).map((l) => Number(l.c));
}

/** Leva o "integrar" e o "ativo" de cada empresa da grade às variações dela. Devolve quantas são. */
async function marcarProdutosDaGrade(gradeId, empresas, transaction) {
    const produtos = await produtosDaGrade(gradeId, transaction);
    if (!produtos.length) return 0;
    for (const e of empresas) await marcar(produtos, e, transaction);
    return produtos.length;
}

/** Objeto plano para a auditoria: { e1_integrar, e1_ativo, e1_codigos } e os rótulos. */
function paraLog(mapa, nomes) {
    const valores = {};
    const rotulos = {};
    for (const [empresa, v] of mapa) {
        const n = nomes.get(empresa) || `Empresa ${empresa}`;
        valores[`e${empresa}_integrar`] = v.integrar === 'S' ? 'Sim' : 'Não';
        valores[`e${empresa}_ativo`] = v.ativo === 'S' ? 'Sim' : 'Não';
        valores[`e${empresa}_codigos`] = v.codigos.join(', ');
        rotulos[`e${empresa}_integrar`] = `Commerceplus (${n}): integrar`;
        rotulos[`e${empresa}_ativo`] = `Commerceplus (${n}): ativo na loja`;
        rotulos[`e${empresa}_codigos`] = `Commerceplus (${n}): códigos na loja`;
    }
    return { valores, rotulos };
}

module.exports = { TIPOS, ARTIGO, ErroVinculo, registro, empresasDaIntegracao, vinculos, validar, codigosEmUso, gravar, marcarProdutosDaGrade, produtosDaGrade, paraLog, TAMANHO_CODIGO, MAX_CODIGOS };
