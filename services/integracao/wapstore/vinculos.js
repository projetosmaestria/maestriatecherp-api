const { QueryTypes } = require('sequelize');

/*
 * Wapstore — vínculo do produto, da grade e do kit (padronizado) com a loja: Produtos, Grades e Padronizados > Mais ações >
 * Wapstore (no desktop, a aba Wapstore de cada cadastro).
 *
 * No próprio cadastro (vale para todas as empresas, como no desktop): INTEGRAR_WAPSTORE, DESTACAR (ativo na loja), WAPSTORE_ID
 * e as fotos marcadas (WAPSTORE = 'S' em fotos_prod, fotos_grade e fotos_padronizados).
 * Por empresa: reserva do estoque (produto_wapstore, só produto) e categorias da loja (categoria_produto_wapstore e
 * categoria_padronizado_wapstore; a grade usa a categoria do grupo e do subgrupo dela).
 *
 * Diferenças conscientes em relação ao desktop:
 *   - código já usado por outro registro é recusado (o pedido acharia dois para o mesmo item), exceto nas variações da mesma
 *     grade, que dividem o código da grade;
 *   - uma categoria principal por empresa, obrigatória quando há categorias;
 *   - código trocado ou tirado apaga a lembrança das fotos enviadas: elas vão de novo.
 */

const TIPOS = {
    produto: { nome: 'produto', origem: 'cad_prod', entidade: 'Produto', fotos: ['fotos_prod', 'PRODUTO'], categorias: ['categoria_produto_wapstore', 'PRODUTO_ID'], reserva: true },
    grade: { nome: 'grade', origem: 'grades', entidade: 'Grade de produtos', fotos: ['fotos_grade', 'GRADE'] },
    padronizado: { nome: 'kit', origem: 'cad_padr', entidade: 'Padronizado', fotos: ['fotos_padronizados', 'PADRONIZADO'], categorias: ['categoria_padronizado_wapstore', 'PADRONIZADO_ID'] },
};
const ARTIGO = { produto: 'o produto', grade: 'a grade', padronizado: 'o kit' };
const RESERVAS = { '': 'Sem reserva', RESERVA: 'Quantidade', RESERVA_PERCENTUAL: 'Percentual' };
const MAX_CODIGO = 2147483647;
const MAX_CATEGORIAS = 30;
const MAX_RESERVA = 999.99; // SALDO decimal(5,2)

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const codigoOk = (v) => /^\d{1,10}$/.test(texto(v)) && Number(v) > 0 && Number(v) <= MAX_CODIGO;

/** Registro do SAX: { codigo, descricao, ativo, grade, integrar, destacar, wapstore_id, sku } ou null. */
async function registro(tipo, id, transaction = null) {
    const t = TIPOS[tipo];
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(ATIVO, 'S') AS ativo, IFNULL(INTEGRAR_WAPSTORE, 'N') AS integrar, IFNULL(DESTACAR, 'N') AS destacar,
            IFNULL(WAPSTORE_ID, 0) AS wapstore_id, TRIM(IFNULL(NUM_ORIGINAL, '')) AS sku, ${tipo === 'produto' ? 'IFNULL(GRADE, 0)' : '0'} AS grade
          FROM ${B('publico')}.${t.origem} WHERE CODIGO = :id`, { id: Number(id) }, transaction);
    return r ? { ...r, codigo: Number(r.codigo), grade: Number(r.grade) || 0, wapstore_id: Number(r.wapstore_id) || 0 } : null;
}

/** Empresas com a integração (linha em integracao_wapstore): [{ empresa, nome, ativo, processado_por }]. */
async function empresasDaIntegracao(transaction = null) {
    const linhas = await consultar(`SELECT i.EMPRESA_ID AS empresa, MAX(i.ATIVO = 'S') AS ativo, MAX(IFNULL(i.PROCESSADO_POR, '') = 'WEB') AS web,
            COALESCE(NULLIF(TRIM(MAX(e.NOME_FANTASIA)), ''), TRIM(MAX(e.RAZAO_SOCIAL)), CONCAT('Empresa ', i.EMPRESA_ID)) AS nome
          FROM ${B('principal')}.integracao_wapstore i LEFT JOIN ${B('principal')}.empresas e ON e.FILIAL = i.EMPRESA_ID
         GROUP BY i.EMPRESA_ID ORDER BY i.EMPRESA_ID`, {}, transaction);
    return linhas.map((l) => ({ empresa: Number(l.empresa), nome: l.nome, ativo: Number(l.ativo) === 1, processado_por: Number(l.web) === 1 ? 'WEB' : 'DESKTOP' }));
}

/** Fotos do cadastro (sem a imagem): [{ codigo, seq, descricao, enviar }]. */
async function fotos(tipo, id, transaction = null) {
    const [tabela, coluna] = TIPOS[tipo].fotos;
    return (await consultar(`SELECT CODIGO AS codigo, SEQ AS seq, TRIM(IFNULL(DESCRICAO, '')) AS descricao, IFNULL(WAPSTORE, 'N') AS enviar FROM ${B('publico')}.${tabela} WHERE ${coluna} = :id ORDER BY SEQ, CODIGO`, { id: Number(id) }, transaction))
        .map((f) => ({ codigo: Number(f.codigo), seq: Number(f.seq) || 0, descricao: f.descricao, enviar: f.enviar === 'S' ? 'S' : 'N' }));
}

/** Reserva e categorias de cada empresa: Map(empresa → { reserva, saldo_reserva, categorias: [{ id, descricao, principal }] }). */
async function porEmpresa(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const mapa = new Map(empresas.map((e) => [Number(e), { reserva: '', saldo_reserva: 0, categorias: [] }]));
    if (!empresas.length) return mapa;
    const repl = { id: Number(id), empresas };
    if (t.reserva) {
        for (const l of await consultar(`SELECT EMPRESA_ID AS empresa, TIPO_SALDO AS tipo, SALDO AS saldo FROM ${B('publico')}.produto_wapstore WHERE PRODUTO_ID = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, repl, transaction)) {
            const saldo = Number(l.saldo) || 0;
            Object.assign(mapa.get(Number(l.empresa)) || {}, { reserva: saldo > 0 ? l.tipo : '', saldo_reserva: saldo > 0 ? saldo : 0 });
        }
    }
    if (t.categorias) {
        const [tabela, coluna] = t.categorias;
        for (const l of await consultar(`SELECT EMPRESA_ID AS empresa, WAPSTORE_ID AS id, TRIM(IFNULL(DESCRICAO, '')) AS descricao, IFNULL(PRINCIPAL, 'N') AS principal
              FROM ${B('publico')}.${tabela} WHERE ${coluna} = :id AND EMPRESA_ID IN (:empresas) AND WAPSTORE_ID > 0 ORDER BY PRINCIPAL = 'S' DESC, ID`, repl, transaction)) {
            const v = mapa.get(Number(l.empresa));
            if (v && !v.categorias.some((c) => c.id === Number(l.id))) v.categorias.push({ id: Number(l.id), descricao: l.descricao, principal: l.principal === 'S' ? 'S' : 'N' });
        }
    }
    return mapa;
}

/**
 * Valida o corpo do PUT (puro): { integrar, destacar, wapstore_id, fotos: [códigos], empresas: [{ empresa_id, reserva, saldo_reserva,
 * categorias: [{ id, descricao, principal }] }] }. Campo ausente fica como está (null no resultado). Devolve { dados, erros }.
 */
function validar(corpo, empresasPermitidas, tipo = 'produto') {
    const b = corpo || {};
    const t = TIPOS[tipo];
    const erros = [];
    const sn = (campo, rotulo) => {
        if (b[campo] === undefined) return null;
        const v = texto(b[campo]).toUpperCase();
        if (!['S', 'N'].includes(v)) erros.push(`${rotulo}: informe S ou N.`);
        return v;
    };
    const dados = { integrar: sn('integrar', 'Enviar à loja'), destacar: sn('destacar', 'Ativo na loja'), wapstore_id: null, fotos: null, empresas: [] };
    if (b.wapstore_id !== undefined) {
        const v = texto(b.wapstore_id);
        if (v && v !== '0' && !codigoOk(v)) erros.push(`Código na loja inválido (só números, até ${MAX_CODIGO}).`);
        dados.wapstore_id = Number(v) || 0;
    }
    if (b.fotos !== undefined) {
        if (!Array.isArray(b.fotos) || b.fotos.some((f) => !codigoOk(f))) erros.push('Fotos inválidas: envie a lista dos códigos das fotos que vão à loja.');
        else dados.fotos = [...new Set(b.fotos.map(Number))];
    }
    if (b.empresas !== undefined && !Array.isArray(b.empresas)) erros.push('Empresas inválidas: envie uma lista.');
    const vistas = new Set();
    for (const e of Array.isArray(b.empresas) ? b.empresas : []) {
        const empresa = Number(e && e.empresa_id);
        if (!Number.isInteger(empresa) || empresa <= 0) { erros.push('Empresa inválida na lista.'); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        vistas.add(empresa);
        if (!empresasPermitidas.includes(empresa)) { erros.push(`Empresa ${empresa}: sem a integração Wapstore ou não liberada para você.`); continue; }
        const linha = { empresa, reserva: null, saldo_reserva: 0, categorias: null };
        if (t.reserva && e.reserva !== undefined) {
            linha.reserva = texto(e.reserva).toUpperCase();
            const saldo = texto(e.saldo_reserva) === '' ? 0 : Number(texto(e.saldo_reserva).replace(',', '.'));
            if (!(linha.reserva in RESERVAS)) erros.push(`Empresa ${empresa}: reserva inválida (vazia, RESERVA ou RESERVA_PERCENTUAL).`);
            else if (linha.reserva && !(saldo > 0)) erros.push(`Empresa ${empresa}: informe quanto reservar.`);
            else if (linha.reserva && saldo > (linha.reserva === 'RESERVA_PERCENTUAL' ? 100 : MAX_RESERVA)) erros.push(`Empresa ${empresa}: a reserva vai até ${linha.reserva === 'RESERVA_PERCENTUAL' ? '100%' : '999,99'}.`);
            linha.saldo_reserva = linha.reserva ? Math.round(saldo * 100) / 100 : 0;
        }
        if (t.categorias && e.categorias !== undefined) {
            const lista = Array.isArray(e.categorias) ? e.categorias : null;
            if (!lista) erros.push(`Empresa ${empresa}: categorias inválidas (envie uma lista).`);
            const cats = [];
            for (const c of lista || []) {
                if (!codigoOk(c && c.id)) { erros.push(`Empresa ${empresa}: categoria com código inválido.`); continue; }
                if (cats.some((x) => x.id === Number(c.id))) { erros.push(`Empresa ${empresa}: categoria ${c.id} repetida.`); continue; }
                cats.push({ id: Number(c.id), descricao: texto(c.descricao).slice(0, 100), principal: texto(c.principal).toUpperCase() === 'S' ? 'S' : 'N' });
            }
            const principais = cats.filter((c) => c.principal === 'S').length;
            if (cats.length > MAX_CATEGORIAS) erros.push(`Empresa ${empresa}: no máximo ${MAX_CATEGORIAS} categorias.`);
            if (cats.length && principais !== 1) erros.push(`Empresa ${empresa}: escolha uma categoria principal${principais > 1 ? ' (só uma)' : ''}.`);
            linha.categorias = cats;
        }
        vistas.add(empresa);
        dados.empresas.push(linha);
    }
    return { dados, erros };
}

/**
 * Outros registros com o mesmo código da loja: [{ tipo, registro, descricao }]. A grade disputa com grades e com produtos de
 * outra grade; o produto, com os que não são da mesma grade e com grades que não a dele; o kit, com kits (a loja numera à parte).
 */
async function codigoEmUso(tipo, reg, codigo, transaction = null) {
    if (!codigo || codigo === reg.wapstore_id) return [];
    const usados = [];
    const buscar = async (outro, onde) => (await consultar(`SELECT CODIGO AS registro, TRIM(DESCRICAO) AS descricao FROM ${B('publico')}.${TIPOS[outro].origem} WHERE WAPSTORE_ID = :codigo ${onde} ORDER BY CODIGO LIMIT 5`,
        { codigo, id: reg.codigo, grade: reg.grade || 0 }, transaction)).forEach((l) => usados.push({ tipo: outro, registro: Number(l.registro), descricao: l.descricao || '' }));
    if (tipo === 'padronizado') await buscar('padronizado', 'AND CODIGO <> :id');
    else if (tipo === 'grade') { await buscar('grade', 'AND CODIGO <> :id'); await buscar('produto', 'AND IFNULL(GRADE, 0) <> :id'); } else {
        await buscar('produto', 'AND CODIGO <> :id AND (:grade = 0 OR IFNULL(GRADE, 0) <> :grade)');
        await buscar('grade', 'AND CODIGO <> :grade');
    }
    return usados;
}

/** Grava o que foi validado, na transação recebida. */
async function gravar(tipo, reg, dados, transaction) {
    const t = TIPOS[tipo];
    const id = reg.codigo;
    const campos = {};
    if (dados.integrar !== null) campos.INTEGRAR_WAPSTORE = dados.integrar;
    if (dados.destacar !== null) campos.DESTACAR = dados.destacar;
    if (dados.wapstore_id !== null) campos.WAPSTORE_ID = dados.wapstore_id || null;
    if (Object.keys(campos).length) await executar(`UPDATE ${B('publico')}.${t.origem} SET ${Object.keys(campos).map((c) => `${c} = :${c}`).join(', ')} WHERE CODIGO = :id`, { ...campos, id }, transaction);
    if (dados.wapstore_id !== null && dados.wapstore_id !== reg.wapstore_id) {
        await executar(`DELETE FROM ${B('principal')}.wapstore_foto WHERE TIPO = :tipo AND REGISTRO_ID = :id`, { tipo: tipo.toUpperCase(), id }, transaction);
    }
    if (dados.fotos !== null) {
        const [tabela, coluna] = t.fotos;
        await executar(`UPDATE ${B('publico')}.${tabela} SET WAPSTORE = ${dados.fotos.length ? "IF(CODIGO IN (:fotos), 'S', 'N')" : "'N'"} WHERE ${coluna} = :id`, { id, fotos: dados.fotos }, transaction);
    }
    for (const e of dados.empresas) {
        if (e.reserva !== null) {
            await executar(`DELETE FROM ${B('publico')}.produto_wapstore WHERE PRODUTO_ID = :id AND EMPRESA_ID = :empresa`, { id, empresa: e.empresa }, transaction);
            if (e.reserva) await executar(`INSERT INTO ${B('publico')}.produto_wapstore (PRODUTO_ID, EMPRESA_ID, TIPO_SALDO, SALDO) VALUES (:id, :empresa, :reserva, :saldo)`, { id, empresa: e.empresa, reserva: e.reserva, saldo: e.saldo_reserva }, transaction);
        }
        if (e.categorias !== null) {
            const [tabela, coluna] = t.categorias;
            await executar(`DELETE FROM ${B('publico')}.${tabela} WHERE ${coluna} = :id AND EMPRESA_ID = :empresa`, { id, empresa: e.empresa }, transaction);
            for (const c of e.categorias) {
                await executar(`INSERT INTO ${B('publico')}.${tabela} (${coluna}, EMPRESA_ID, WAPSTORE_ID, PRINCIPAL, DESCRICAO) VALUES (:id, :empresa, :categoria, :principal, :descricao)`,
                    { id, empresa: e.empresa, categoria: c.id, principal: c.principal, descricao: c.descricao || null }, transaction);
            }
        }
    }
}

async function produtosDaGrade(gradeId, transaction = null) {
    return (await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE GRADE = :g ORDER BY CODIGO`, { g: Number(gradeId) }, transaction)).map((l) => Number(l.c));
}

/** Leva o "enviar" e o "ativo na loja" da grade às variações dela. Devolve quantas são. */
async function marcarProdutosDaGrade(gradeId, { integrar, destacar }, transaction) {
    const produtos = await produtosDaGrade(gradeId, transaction);
    if (!produtos.length || (integrar === null && destacar === null)) return 0;
    const sets = [integrar !== null && 'INTEGRAR_WAPSTORE = :integrar', destacar !== null && 'DESTACAR = :destacar'].filter(Boolean).join(', ');
    await executar(`UPDATE ${B('publico')}.cad_prod SET ${sets} WHERE CODIGO IN (:produtos)`, { produtos, integrar, destacar }, transaction);
    return produtos.length;
}

/** Objeto plano para a auditoria e os rótulos. mapa: porEmpresa(); nomes: Map(empresa → nome). */
function paraLog(reg, listaFotos, mapa, nomes) {
    const sn = (v) => (v === 'S' ? 'Sim' : 'Não');
    const valores = { wap_integrar: sn(reg.integrar), wap_ativo: sn(reg.destacar), wap_codigo: reg.wapstore_id || '', wap_fotos: listaFotos.filter((f) => f.enviar === 'S').map((f) => f.descricao || `foto ${f.seq || f.codigo}`).join(', ') };
    const rotulos = { wap_integrar: 'Wapstore: enviar à loja', wap_ativo: 'Wapstore: ativo na loja', wap_codigo: 'Wapstore: código na loja', wap_fotos: 'Wapstore: fotos enviadas' };
    for (const [empresa, v] of mapa) {
        const nome = nomes.get(empresa) || `Empresa ${empresa}`;
        valores[`e${empresa}_reserva`] = v.reserva ? `${v.saldo_reserva}${v.reserva === 'RESERVA_PERCENTUAL' ? '%' : ''}` : '';
        rotulos[`e${empresa}_reserva`] = `Wapstore (${nome}): reserva do estoque`;
        valores[`e${empresa}_categorias`] = v.categorias.map((c) => `${c.descricao || c.id}${c.principal === 'S' ? ' (principal)' : ''}`).join(', ');
        rotulos[`e${empresa}_categorias`] = `Wapstore (${nome}): categorias`;
    }
    return { valores, rotulos };
}

module.exports = { TIPOS, ARTIGO, RESERVAS, registro, empresasDaIntegracao, fotos, porEmpresa, validar, codigoEmUso, gravar, produtosDaGrade, marcarProdutosDaGrade, paraLog };
