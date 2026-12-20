const { QueryTypes } = require('sequelize');

/*
 * AnyMarket — vínculos dos cadastros com a AnyMarket (decisão 12). Na web: Produtos, Grades e Padronizados > Mais ações >
 * AnyMarket, e Fornecedores > Mais ações > AnyMarket (transportadora).
 *
 * Tabelas do desktop (publico):
 *   produto_anymarket_filial / grade_anymarket_filial  por empresa: INTEGRAR_ANYMARKET (S/N), PRAZO_ADICIONAL (cross-docking,
 *       dias, vai no estoque), CONTROLE_PRECO (SKU, SKU_MARKETPLACE ou COST: o definitionPriceScope da AnyMarket) e
 *       ATUALIZAR_CADASTRO_PRODUTO (S/N: o envio do catálogo atualiza o cadastro que já está na AnyMarket);
 *   produto_anymarket_ids / grade_anymarket_ids / padronizado_anymarket_ids  códigos na AnyMarket por empresa, com o tipo
 *       (TIPO_CODIGO). Produto (simples ou variação): SKU = partnerId do SKU (o código do estoque e dos pedidos), ID = id
 *       do SKU na AnyMarket. Grade: ID = id do produto (com as variações) na AnyMarket. O envio do catálogo (catalogo.js)
 *       e o "Ligar a um produto da AnyMarket" gravam assim. Padronizado (kit) só tem códigos.
 *   transportadora_anymarket      códigos da transportadora na AnyMarket (nome da forma de envio, sem empresa);
 *   fornecedor_anymarket_estados  UFs que a transportadora atende (escolha da transportadora do pedido pela UF).
 *
 * Diferenças conscientes em relação ao desktop: grava só as empresas enviadas (numa transação), recusa código repetido
 * por outro registro do mesmo tipo na mesma empresa (422) e só aceita as empresas com a integração e liberadas ao usuário.
 */

const TIPOS = {
    produto: { nome: 'produto', ids: 'produto_anymarket_ids', filial: 'produto_anymarket_filial', coluna: 'PRODUTO_ID', origem: 'cad_prod', tabelaLog: 'cad_prod', entidade: 'Produto' },
    grade: { nome: 'grade', ids: 'grade_anymarket_ids', filial: 'grade_anymarket_filial', coluna: 'GRADE_ID', origem: 'grades', tabelaLog: 'grades', entidade: 'Grade de produtos' },
    padronizado: { nome: 'padronizado', ids: 'padronizado_anymarket_ids', filial: null, coluna: 'PADRONIZADO_ID', origem: 'cad_padr', tabelaLog: 'cad_padr', entidade: 'Padronizado' },
};
const ARTIGO = { produto: 'o produto', grade: 'a grade', padronizado: 'o padronizado' };
const CONTROLES_PRECO = ['SKU', 'SKU_MARKETPLACE', 'COST'];
const TIPOS_CODIGO = ['SKU', 'ID'];
const TAMANHO_CODIGO = 20;
const TAMANHO_TRANSPORTADORA = 100;
const MAX_CODIGOS = 50;
const PRAZO_MAXIMO = 999;
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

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

/** Empresas com a integração (linha em integracao_anymarket): [{ empresa, nome, ativo, processado_por }]. */
async function empresasDaIntegracao(transaction = null) {
    const linhas = await consultar(`SELECT i.EMPRESA_ID AS empresa, MAX(i.ATIVO = 'S') AS ativo, MAX(IFNULL(i.PROCESSADO_POR, '') = 'WEB') AS web,
            COALESCE(NULLIF(TRIM(MAX(e.NOME_FANTASIA)), ''), TRIM(MAX(e.RAZAO_SOCIAL)), CONCAT('Empresa ', i.EMPRESA_ID)) AS nome
          FROM ${B('principal')}.integracao_anymarket i LEFT JOIN ${B('principal')}.empresas e ON e.FILIAL = i.EMPRESA_ID
         WHERE i.EMPRESA_ID > 0 GROUP BY i.EMPRESA_ID ORDER BY i.EMPRESA_ID`, {}, transaction);
    return linhas.map((l) => ({ empresa: Number(l.empresa), nome: l.nome, ativo: Number(l.ativo) === 1, processado_por: Number(l.web) === 1 ? 'WEB' : 'DESKTOP' }));
}

const vazio = (tipo) => (TIPOS[tipo].filial
    ? { integrar: 'N', prazo_adicional: 0, controle_preco: 'SKU', atualizar_cadastro: 'N', codigos: [] }
    : { codigos: [] });

/** Vínculos de um registro nas empresas pedidas: Map(empresa → { integrar, prazo_adicional, controle_preco, atualizar_cadastro, codigos: [{ codigo, tipo }] }). */
async function vinculos(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const mapa = new Map(empresas.map((e) => [Number(e), vazio(tipo)]));
    if (!empresas.length) return mapa;
    if (t.filial) {
        const filiais = await consultar(`SELECT EMPRESA_ID AS empresa, INTEGRAR_ANYMARKET AS integrar, IFNULL(PRAZO_ADICIONAL, 0) AS prazo,
                IFNULL(CONTROLE_PRECO, 'SKU') AS controle, IFNULL(ATUALIZAR_CADASTRO_PRODUTO, 'N') AS atualizar
              FROM ${B('publico')}.${t.filial} WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
        for (const f of filiais) {
            const v = mapa.get(Number(f.empresa));
            if (!v) continue;
            v.integrar = f.integrar === 'S' ? 'S' : 'N';
            v.prazo_adicional = Number(f.prazo) || 0;
            v.controle_preco = CONTROLES_PRECO.includes(f.controle) ? f.controle : 'SKU';
            v.atualizar_cadastro = f.atualizar === 'S' ? 'S' : 'N';
        }
    }
    const ids = await consultar(`SELECT EMPRESA_ID AS empresa, TRIM(ANYMARKET_ID) AS codigo, IFNULL(TIPO_CODIGO, 'ID') AS tipo FROM ${B('publico')}.${t.ids}
         WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
    for (const l of ids) {
        const v = mapa.get(Number(l.empresa));
        if (v && l.codigo && !v.codigos.some((c) => c.codigo === l.codigo && c.tipo === l.tipo)) v.codigos.push({ codigo: l.codigo, tipo: l.tipo });
    }
    return mapa;
}

/**
 * Valida o corpo do PUT (puro). corpo.empresas: [{ empresa_id, integrar, prazo_adicional, controle_preco,
 * atualizar_cadastro, codigos: [{ codigo, tipo: SKU|ID }] }] (código em texto = SKU). Devolve { empresas, erros }.
 */
function validar(tipo, corpo, empresasPermitidas) {
    const comFilial = !!TIPOS[tipo].filial;
    const erros = [];
    const lista = Array.isArray(corpo && corpo.empresas) ? corpo.empresas : null;
    if (!lista || !lista.length) return { empresas: [], erros: ['Informe as empresas (empresas: [{ empresa_id, integrar, prazo_adicional, controle_preco, codigos }]).'] };
    const vistas = new Set();
    const empresas = [];
    for (const e of lista) {
        const empresa = Number(e && (e.empresa_id ?? e.empresa));
        if (!Number.isInteger(empresa) || empresa <= 0) { erros.push('Empresa inválida na lista.'); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        vistas.add(empresa);
        if (!empresasPermitidas.includes(empresa)) { erros.push(`Empresa ${empresa}: sem a integração AnyMarket ou não liberada para você.`); continue; }
        const item = { empresa, codigos: [] };
        if (comFilial) {
            item.integrar = texto(e.integrar).toUpperCase();
            if (!['S', 'N'].includes(item.integrar)) erros.push(`Empresa ${empresa}: informe se integra (S ou N).`);
            const prazoTexto = texto(e.prazo_adicional);
            const prazo = prazoTexto === '' ? 0 : Number(prazoTexto);
            if (!Number.isInteger(prazo) || prazo < 0 || prazo > PRAZO_MAXIMO) erros.push(`Empresa ${empresa}: o prazo adicional deve ser um número inteiro de 0 a ${PRAZO_MAXIMO} dias.`);
            item.prazo_adicional = Number.isInteger(prazo) ? prazo : 0;
            item.controle_preco = texto(e.controle_preco || 'SKU').toUpperCase();
            if (!CONTROLES_PRECO.includes(item.controle_preco)) erros.push(`Empresa ${empresa}: controle de preço inválido (use SKU, SKU_MARKETPLACE ou COST).`);
            item.atualizar_cadastro = texto(e.atualizar_cadastro || 'N').toUpperCase();
            if (!['S', 'N'].includes(item.atualizar_cadastro)) erros.push(`Empresa ${empresa}: "atualizar o cadastro" deve ser S ou N.`);
        }
        if (e.codigos !== undefined && !Array.isArray(e.codigos)) erros.push(`Empresa ${empresa}: os códigos da AnyMarket devem vir numa lista.`);
        for (const c of Array.isArray(e.codigos) ? e.codigos : []) {
            const cod = texto(c && typeof c === 'object' ? c.codigo : c);
            const tipoCodigo = texto(c && typeof c === 'object' ? c.tipo : 'SKU').toUpperCase() || 'SKU';
            if (!cod) { erros.push(`Empresa ${empresa}: código da AnyMarket vazio.`); continue; }
            if (cod.length > TAMANHO_CODIGO) { erros.push(`Empresa ${empresa}: o código ${cod} passa de ${TAMANHO_CODIGO} caracteres.`); continue; }
            if (!/^[0-9A-Za-z_.-]+$/.test(cod)) { erros.push(`Empresa ${empresa}: o código ${cod} tem caracteres inválidos.`); continue; }
            if (!TIPOS_CODIGO.includes(tipoCodigo)) { erros.push(`Empresa ${empresa}: o tipo do código ${cod} deve ser SKU ou ID.`); continue; }
            if (item.codigos.some((x) => x.codigo.toLowerCase() === cod.toLowerCase() && x.tipo === tipoCodigo)) { erros.push(`Empresa ${empresa}: o código ${cod} está repetido na lista.`); continue; }
            item.codigos.push({ codigo: cod, tipo: tipoCodigo });
        }
        if (item.codigos.length > MAX_CODIGOS) erros.push(`Empresa ${empresa}: no máximo ${MAX_CODIGOS} códigos.`);
        empresas.push(item);
    }
    return { empresas, erros };
}

/** Códigos já usados por OUTRO registro do mesmo tipo na mesma empresa (mesmo tipo de código): [{ empresa, codigo, registro, descricao }]. */
async function codigosEmUso(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const usados = [];
    for (const e of empresas) {
        for (const tipoCodigo of TIPOS_CODIGO) {
            const codigos = e.codigos.filter((c) => c.tipo === tipoCodigo).map((c) => c.codigo);
            if (!codigos.length) continue;
            const linhas = await consultar(`SELECT i.${t.coluna} AS registro, TRIM(i.ANYMARKET_ID) AS codigo, TRIM(o.DESCRICAO) AS descricao
                  FROM ${B('publico')}.${t.ids} i LEFT JOIN ${B('publico')}.${t.origem} o ON o.CODIGO = i.${t.coluna}
                 WHERE i.EMPRESA_ID = :empresa AND TRIM(i.ANYMARKET_ID) IN (:codigos) AND IFNULL(i.TIPO_CODIGO, 'ID') = :tipo AND i.${t.coluna} <> :id`,
            { empresa: e.empresa, codigos, tipo: tipoCodigo, id: Number(id) }, transaction);
            linhas.forEach((l) => usados.push({ empresa: e.empresa, codigo: l.codigo, registro: Number(l.registro), descricao: l.descricao || '' }));
        }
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
            await executar(`INSERT INTO ${B('publico')}.${t.ids} (${t.coluna}, ANYMARKET_ID, EMPRESA_ID, TIPO_CODIGO) VALUES (:id, :codigo, :empresa, :tipo)`,
                { ...repl, codigo: c.codigo, tipo: c.tipo }, transaction);
        }
        if (!t.filial) continue;
        const valores = { ...repl, integrar: e.integrar, prazo: e.prazo_adicional, controle: e.controle_preco, atualizar: e.atualizar_cadastro };
        const [existe] = await consultar(`SELECT ID AS linha FROM ${B('publico')}.${t.filial} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, repl, transaction);
        if (existe) {
            await executar(`UPDATE ${B('publico')}.${t.filial} SET INTEGRAR_ANYMARKET = :integrar, PRAZO_ADICIONAL = :prazo, CONTROLE_PRECO = :controle,
                ATUALIZAR_CADASTRO_PRODUTO = :atualizar WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa`, valores, transaction);
        } else {
            await executar(`INSERT INTO ${B('publico')}.${t.filial} (${t.coluna}, EMPRESA_ID, INTEGRAR_ANYMARKET, PRAZO_ADICIONAL, CONTROLE_PRECO, ATUALIZAR_CADASTRO_PRODUTO)
                VALUES (:id, :empresa, :integrar, :prazo, :controle, :atualizar)`, valores, transaction);
        }
    }
}

const NOMES_CONTROLE = { SKU: 'Preço do SKU', SKU_MARKETPLACE: 'Preço por anúncio (marketplace)', COST: 'Pelo custo' };

/** Objeto plano para a auditoria e os rótulos. */
function paraLog(mapa, nomes) {
    const valores = {};
    const rotulos = {};
    for (const [empresa, v] of mapa) {
        const n = nomes.get(empresa) || `Empresa ${empresa}`;
        if (v.integrar !== undefined) {
            valores[`e${empresa}_integrar`] = v.integrar === 'S' ? 'Sim' : 'Não';
            valores[`e${empresa}_prazo`] = String(v.prazo_adicional);
            valores[`e${empresa}_controle`] = NOMES_CONTROLE[v.controle_preco] || v.controle_preco;
            valores[`e${empresa}_atualizar`] = v.atualizar_cadastro === 'S' ? 'Sim' : 'Não';
            rotulos[`e${empresa}_integrar`] = `AnyMarket (${n}): integrar`;
            rotulos[`e${empresa}_prazo`] = `AnyMarket (${n}): prazo adicional (dias)`;
            rotulos[`e${empresa}_controle`] = `AnyMarket (${n}): controle de preço`;
            rotulos[`e${empresa}_atualizar`] = `AnyMarket (${n}): atualizar o cadastro na AnyMarket`;
        }
        valores[`e${empresa}_codigos`] = v.codigos.map((c) => `${c.codigo} (${c.tipo})`).join(', ');
        rotulos[`e${empresa}_codigos`] = `AnyMarket (${n}): códigos na AnyMarket`;
    }
    return { valores, rotulos };
}

// ------------------------------------------------------------------------------------------------ transportadora

/** Vínculo da transportadora (fornecedor): { codigos: [texto], estados: [UF] }. */
async function transportadora(fornecedor, transaction = null) {
    const codigos = await consultar(`SELECT TRIM(ANYMARKET_ID) AS codigo FROM ${B('publico')}.transportadora_anymarket WHERE FORNECEDOR_ID = :id AND TRIM(ANYMARKET_ID) <> '' ORDER BY ID`,
        { id: Number(fornecedor) }, transaction);
    const estados = await consultar(`SELECT UPPER(TRIM(ESTADO)) AS uf FROM ${B('publico')}.fornecedor_anymarket_estados WHERE FORNECEDOR_ID = :id ORDER BY ESTADO`, { id: Number(fornecedor) }, transaction);
    return { codigos: [...new Set(codigos.map((c) => c.codigo))], estados: [...new Set(estados.map((e) => e.uf).filter((u) => UFS.includes(u)))] };
}

/** Valida o corpo { codigos: [texto], estados: [UF] } (puro). */
function validarTransportadora(corpo) {
    const erros = [];
    const codigos = [];
    const estados = [];
    if (corpo.codigos !== undefined && !Array.isArray(corpo.codigos)) erros.push('Os códigos da AnyMarket devem vir numa lista.');
    for (const c of Array.isArray(corpo.codigos) ? corpo.codigos : []) {
        const cod = texto(c);
        if (!cod) continue;
        if (cod.length > TAMANHO_TRANSPORTADORA) { erros.push(`O código ${cod.slice(0, 30)}... passa de ${TAMANHO_TRANSPORTADORA} caracteres.`); continue; }
        if (codigos.some((x) => x.toLowerCase() === cod.toLowerCase())) { erros.push(`O código ${cod} está repetido na lista.`); continue; }
        codigos.push(cod);
    }
    if (codigos.length > MAX_CODIGOS) erros.push(`No máximo ${MAX_CODIGOS} códigos.`);
    if (corpo.estados !== undefined && !Array.isArray(corpo.estados)) erros.push('Os estados devem vir numa lista.');
    for (const e of Array.isArray(corpo.estados) ? corpo.estados : []) {
        const uf = texto(e).toUpperCase();
        if (!UFS.includes(uf)) { erros.push(`Estado inválido: ${texto(e) || '(vazio)'}.`); continue; }
        if (!estados.includes(uf)) estados.push(uf);
    }
    return { codigos, estados: estados.sort(), erros };
}

/** Códigos já usados por OUTRA transportadora: [{ codigo, fornecedor, nome }]. */
async function codigosTransportadoraEmUso(fornecedor, codigos, transaction = null) {
    if (!codigos.length) return [];
    const linhas = await consultar(`SELECT t.FORNECEDOR_ID AS fornecedor, TRIM(t.ANYMARKET_ID) AS codigo, TRIM(f.RAZAO_SOCIAL) AS nome
          FROM ${B('publico')}.transportadora_anymarket t LEFT JOIN ${B('publico')}.cad_forn f ON f.CODIGO = t.FORNECEDOR_ID
         WHERE TRIM(t.ANYMARKET_ID) IN (:codigos) AND t.FORNECEDOR_ID <> :id`, { codigos, id: Number(fornecedor) }, transaction);
    return linhas.map((l) => ({ codigo: l.codigo, fornecedor: Number(l.fornecedor), nome: l.nome || '' }));
}

async function gravarTransportadora(fornecedor, dados, transaction) {
    const repl = { id: Number(fornecedor) };
    await executar(`DELETE FROM ${B('publico')}.transportadora_anymarket WHERE FORNECEDOR_ID = :id`, repl, transaction);
    for (const c of dados.codigos) await executar(`INSERT INTO ${B('publico')}.transportadora_anymarket (FORNECEDOR_ID, ANYMARKET_ID) VALUES (:id, :codigo)`, { ...repl, codigo: c }, transaction);
    await executar(`DELETE FROM ${B('publico')}.fornecedor_anymarket_estados WHERE FORNECEDOR_ID = :id`, repl, transaction);
    for (const uf of dados.estados) await executar(`INSERT INTO ${B('publico')}.fornecedor_anymarket_estados (FORNECEDOR_ID, ESTADO) VALUES (:id, :uf)`, { ...repl, uf }, transaction);
}

module.exports = {
    TIPOS, ARTIGO, CONTROLES_PRECO, TIPOS_CODIGO, UFS, ErroVinculo, registro, empresasDaIntegracao, vinculos, validar, codigosEmUso, gravar, paraLog,
    transportadora, validarTransportadora, codigosTransportadoraEmUso, gravarTransportadora, TAMANHO_CODIGO, MAX_CODIGOS, PRAZO_MAXIMO,
};
