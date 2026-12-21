const { QueryTypes } = require('sequelize');

/*
 * SIS eCommerce — vínculo de produto, grade e serviço padronizado com a loja, por empresa (tela do desktop "Produto
 * SISeCommerce", TFrmProdutoFilialSISeCommerce). Na web: Produtos, Grades e Padronizados > Mais
 * ações > SIS eCommerce.
 *
 * Tabelas do desktop (publico), uma linha por registro e empresa:
 *   <tipo>_sisecommerce_filial  INTEGRAR_SISECOMMERCE (S/N, "Ativo" na tela) e PRAZO_ADICIONAL (cross-docking, dias;
 *                                guardado como no desktop, que também não o envia à loja)
 *   <tipo>_sisecommerce_ids     códigos do registro na loja (SISECOMMERCE_ID, varchar 20), vários por empresa
 *
 * Diferenças conscientes em relação ao desktop:
 *   - grava só as empresas enviadas (o desktop apagava os códigos de TODAS as empresas e regravava só as de integração
 *     ativa, perdendo os das empresas com a integração desligada), numa transação;
 *   - código repetido na mesma empresa é recusado (422): outro produto (grade, padronizado) da empresa já usa o código —
 *     a importação do pedido acharia dois registros para o mesmo item da loja;
 *   - só as empresas com linha em integracao_sisecommerce (ativa ou não) e liberadas ao usuário;
 *   - grade: "aplicar aos produtos da grade" (aplicar_produtos = S) leva o "integrar" de cada empresa aos produtos da
 *     grade, como a pergunta do desktop ao gravar (atualizarProdutosGrade); os códigos de cada produto não mudam.
 */

const TIPOS = {
    produto: { nome: 'produto', ids: 'produto_sisecommerce_ids', filial: 'produto_sisecommerce_filial', coluna: 'PRODUTO_ID', origem: 'cad_prod', tabelaLog: 'cad_prod', entidade: 'Produto' },
    grade: { nome: 'grade', ids: 'grade_sisecommerce_ids', filial: 'grade_sisecommerce_filial', coluna: 'GRADE_ID', origem: 'grades', tabelaLog: 'grades', entidade: 'Grade de produtos' },
    padronizado: { nome: 'padronizado', ids: 'padronizado_sisecommerce_ids', filial: 'padronizado_sisecommerce_filial', coluna: 'PADRONIZADO_ID', origem: 'cad_padr', tabelaLog: 'cad_padr', entidade: 'Padronizado' },
};
const ARTIGO = { produto: 'o produto', grade: 'a grade', padronizado: 'o padronizado' };
const TAMANHO_CODIGO = 20;
const MAX_CODIGOS = 50;
const PRAZO_MAXIMO = 999;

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

/** Empresas com a integração (linha em integracao_sisecommerce): [{ empresa, nome, ativo, processado_por }]. */
async function empresasDaIntegracao(transaction = null) {
    const linhas = await consultar(`SELECT i.EMPRESA_ID AS empresa, MAX(i.ATIVO = 'S') AS ativo, MAX(IFNULL(i.PROCESSADO_POR, '') = 'WEB') AS web,
            COALESCE(NULLIF(TRIM(MAX(e.NOME_FANTASIA)), ''), TRIM(MAX(e.RAZAO_SOCIAL)), CONCAT('Empresa ', i.EMPRESA_ID)) AS nome
          FROM ${B('principal')}.integracao_sisecommerce i LEFT JOIN ${B('principal')}.empresas e ON e.FILIAL = i.EMPRESA_ID
         GROUP BY i.EMPRESA_ID ORDER BY i.EMPRESA_ID`, {}, transaction);
    return linhas.map((l) => ({ empresa: Number(l.empresa), nome: l.nome, ativo: Number(l.ativo) === 1, processado_por: Number(l.web) === 1 ? 'WEB' : 'DESKTOP' }));
}

/** Vínculos de um registro nas empresas pedidas: Map(empresa → { integrar, prazo_adicional, codigos }). */
async function vinculos(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const mapa = new Map(empresas.map((e) => [Number(e), { integrar: 'N', prazo_adicional: 0, codigos: [] }]));
    if (!empresas.length) return mapa;
    const filiais = await consultar(`SELECT EMPRESA_ID AS empresa, INTEGRAR_SISECOMMERCE AS integrar, IFNULL(PRAZO_ADICIONAL, 0) AS prazo
          FROM ${B('publico')}.${t.filial} WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
    for (const f of filiais) {
        const v = mapa.get(Number(f.empresa));
        if (v) { v.integrar = f.integrar === 'S' ? 'S' : 'N'; v.prazo_adicional = Number(f.prazo) || 0; }
    }
    const ids = await consultar(`SELECT EMPRESA_ID AS empresa, TRIM(SISECOMMERCE_ID) AS codigo FROM ${B('publico')}.${t.ids}
         WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
    for (const l of ids) {
        const v = mapa.get(Number(l.empresa));
        if (v && l.codigo && !v.codigos.includes(l.codigo)) v.codigos.push(l.codigo);
    }
    return mapa;
}

/** Valida o corpo do PUT (puro). Devolve { empresas: [{ empresa, integrar, prazo_adicional, codigos }], erros }. */
function validar(corpo, empresasPermitidas) {
    const erros = [];
    const lista = Array.isArray(corpo && corpo.empresas) ? corpo.empresas : null;
    if (!lista || !lista.length) return { empresas: [], erros: ['Informe as empresas (empresas: [{ empresa_id, integrar, prazo_adicional, codigos }]).'] };
    const vistas = new Set();
    const empresas = [];
    for (const e of lista) {
        const empresa = Number(e && (e.empresa_id ?? e.empresa));
        if (!Number.isInteger(empresa) || empresa <= 0) { erros.push('Empresa inválida na lista.'); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        vistas.add(empresa);
        if (!empresasPermitidas.includes(empresa)) { erros.push(`Empresa ${empresa}: sem a integração SIS eCommerce ou não liberada para você.`); continue; }
        const integrar = texto(e.integrar).toUpperCase();
        if (!['S', 'N'].includes(integrar)) erros.push(`Empresa ${empresa}: informe se integra (S ou N).`);
        const prazoTexto = texto(e.prazo_adicional);
        const prazo = prazoTexto === '' ? 0 : Number(prazoTexto);
        if (!Number.isInteger(prazo) || prazo < 0 || prazo > PRAZO_MAXIMO) erros.push(`Empresa ${empresa}: o prazo adicional deve ser um número inteiro de 0 a ${PRAZO_MAXIMO} dias.`);
        const codigos = [];
        if (e.codigos !== undefined && !Array.isArray(e.codigos)) erros.push(`Empresa ${empresa}: os códigos da loja devem vir numa lista.`);
        for (const c of Array.isArray(e.codigos) ? e.codigos : []) {
            const cod = texto(c);
            if (!cod) { erros.push(`Empresa ${empresa}: código da loja vazio.`); continue; }
            if (cod.length > TAMANHO_CODIGO) { erros.push(`Empresa ${empresa}: o código ${cod} passa de ${TAMANHO_CODIGO} caracteres.`); continue; }
            if (!/^[0-9A-Za-z_-]+$/.test(cod)) { erros.push(`Empresa ${empresa}: o código ${cod} tem caracteres inválidos (use o número do produto na loja).`); continue; }
            if (codigos.some((x) => x.toLowerCase() === cod.toLowerCase())) { erros.push(`Empresa ${empresa}: o código ${cod} está repetido na lista.`); continue; }
            codigos.push(cod);
        }
        if (codigos.length > MAX_CODIGOS) erros.push(`Empresa ${empresa}: no máximo ${MAX_CODIGOS} códigos.`);
        empresas.push({ empresa, integrar, prazo_adicional: Number.isInteger(prazo) ? prazo : 0, codigos });
    }
    return { empresas, erros };
}

/** Códigos já usados por OUTRO registro do mesmo tipo na mesma empresa: [{ empresa, codigo, registro, descricao }]. */
async function codigosEmUso(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const usados = [];
    for (const e of empresas) {
        if (!e.codigos.length) continue;
        const linhas = await consultar(`SELECT i.${t.coluna} AS registro, TRIM(i.SISECOMMERCE_ID) AS codigo, TRIM(o.DESCRICAO) AS descricao
              FROM ${B('publico')}.${t.ids} i LEFT JOIN ${B('publico')}.${t.origem} o ON o.CODIGO = i.${t.coluna}
             WHERE i.EMPRESA_ID = :empresa AND TRIM(i.SISECOMMERCE_ID) IN (:codigos) AND i.${t.coluna} <> :id`,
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
            await executar(`INSERT INTO ${B('publico')}.${t.ids} (${t.coluna}, SISECOMMERCE_ID, EMPRESA_ID) VALUES (:id, :codigo, :empresa)`, { ...repl, codigo: c }, transaction);
        }
        const [existe] = await consultar(`SELECT ID AS linha FROM ${B('publico')}.${t.filial} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, repl, transaction);
        if (existe) {
            await executar(`UPDATE ${B('publico')}.${t.filial} SET INTEGRAR_SISECOMMERCE = :integrar, PRAZO_ADICIONAL = :prazo WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa`,
                { ...repl, integrar: e.integrar, prazo: e.prazo_adicional }, transaction);
        } else {
            await executar(`INSERT INTO ${B('publico')}.${t.filial} (${t.coluna}, EMPRESA_ID, INTEGRAR_SISECOMMERCE, PRAZO_ADICIONAL) VALUES (:id, :empresa, :integrar, :prazo)`,
                { ...repl, integrar: e.integrar, prazo: e.prazo_adicional }, transaction);
        }
    }
}

/** Leva o "integrar" de cada empresa da grade aos produtos dela (linha nova quando o produto não tem). Devolve os produtos. */
async function marcarProdutosDaGrade(gradeId, empresas, transaction) {
    const produtos = (await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE GRADE = :g`, { g: Number(gradeId) }, transaction)).map((l) => Number(l.c));
    if (!produtos.length) return 0;
    for (const e of empresas) {
        await executar(`UPDATE ${B('publico')}.produto_sisecommerce_filial SET INTEGRAR_SISECOMMERCE = :integrar WHERE PRODUTO_ID IN (:produtos) AND EMPRESA_ID = :empresa`,
            { integrar: e.integrar, produtos, empresa: e.empresa }, transaction);
        await executar(`INSERT INTO ${B('publico')}.produto_sisecommerce_filial (PRODUTO_ID, EMPRESA_ID, INTEGRAR_SISECOMMERCE, PRAZO_ADICIONAL)
            SELECT p.CODIGO, :empresa, :integrar, 0 FROM ${B('publico')}.cad_prod p
             WHERE p.CODIGO IN (:produtos) AND NOT EXISTS (SELECT 1 FROM ${B('publico')}.produto_sisecommerce_filial f WHERE f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = :empresa)`,
        { integrar: e.integrar, produtos, empresa: e.empresa }, transaction);
    }
    return produtos.length;
}

/** Objeto plano para a auditoria: { e1_integrar, e1_prazo, e1_codigos } e os rótulos. */
function paraLog(mapa, nomes) {
    const valores = {};
    const rotulos = {};
    for (const [empresa, v] of mapa) {
        const n = nomes.get(empresa) || `Empresa ${empresa}`;
        valores[`e${empresa}_integrar`] = v.integrar === 'S' ? 'Sim' : 'Não';
        valores[`e${empresa}_prazo`] = String(v.prazo_adicional);
        valores[`e${empresa}_codigos`] = v.codigos.join(', ');
        rotulos[`e${empresa}_integrar`] = `SIS eCommerce (${n}): integrar`;
        rotulos[`e${empresa}_prazo`] = `SIS eCommerce (${n}): prazo adicional (dias)`;
        rotulos[`e${empresa}_codigos`] = `SIS eCommerce (${n}): códigos na loja`;
    }
    return { valores, rotulos };
}

module.exports = { TIPOS, ARTIGO, ErroVinculo, registro, empresasDaIntegracao, vinculos, validar, codigosEmUso, gravar, marcarProdutosDaGrade, paraLog, TAMANHO_CODIGO, MAX_CODIGOS, PRAZO_MAXIMO };
