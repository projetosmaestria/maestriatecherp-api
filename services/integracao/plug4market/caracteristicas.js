const { QueryTypes } = require('sequelize');

/*
 * Xkey Marketplace (Plug4Market), etapa 6a: característica de grade (Mais ações > Xkey Marketplace em Características de
 * grade; telas do desktop CadCaracGrade "Característica XPlug" + TFrmCaracteristicaFilialPlug4Market).
 *
 *   carac_grade.CARACTERISTICA_PLUG4MARKET          em qual campo da variação o valor vai (COR → color, TAMANHO → size,
 *                                                    VOLTAGEM → voltage, SABOR → flavor, GENERO → gender, CAMPO_EXTRA →
 *                                                    metafields); NULL = não vai
 *   publico.item_caracte_grade_plug4market          código do valor (itens_carac.ITEM) na Xkey Marketplace, por empresa
 *
 * Diferenças conscientes em relação ao desktop (decisões de 19/12/2026): gravar troca só as empresas enviadas (o desktop
 * apagava as de todas); código apagado sai (o desktop o mantinha).
 */

const CAMPOS = ['COR', 'TAMANHO', 'VOLTAGEM', 'SABOR', 'GENERO', 'CAMPO_EXTRA'];
const NOMES_CAMPO = { COR: 'Cor', TAMANHO: 'Tamanho', VOLTAGEM: 'Voltagem', SABOR: 'Sabor', GENERO: 'Gênero', CAMPO_EXTRA: 'Campo extra' };
// tipos de atributo da Plug4Market (GET /attributes?type=N), como no desktop (uFrmPesquisaAtributosPlug4Market)
const TIPOS_ATRIBUTO = { COR: 0, TAMANHO: 1, SABOR: 2, VOLTAGEM: 3, POTENCIA: 4, MODELO: 6 };
const NOMES_ATRIBUTO = { COR: 'Cor', TAMANHO: 'Tamanho', SABOR: 'Sabor', VOLTAGEM: 'Voltagem', POTENCIA: 'Potência', MODELO: 'Modelo' };
const TAMANHO_CODIGO = 50;

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();

/** Característica: { codigo, descricao, campo } ou null. */
async function registro(id, transaction = null) {
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(CARACTERISTICA_PLUG4MARKET, '') AS campo
          FROM ${B('publico')}.carac_grade WHERE CODIGO = :id`, { id: Number(id) }, transaction);
    return r ? { ...r, codigo: Number(r.codigo) } : null;
}

/** Valores da característica: [{ item, valor, valor_reduzido }]. */
async function itens(id, transaction = null) {
    const linhas = await consultar(`SELECT ITEM AS item, TRIM(IFNULL(VALOR, '')) AS valor, TRIM(IFNULL(VALOR_REDUZIDO, '')) AS valor_reduzido
          FROM ${B('publico')}.itens_carac WHERE CARAC = :id ORDER BY ITEM`, { id: Number(id) }, transaction);
    return linhas.map((l) => ({ ...l, item: Number(l.item) }));
}

/** Códigos por empresa: Map(empresa → Map(item → codigo)). */
async function codigos(id, empresas, transaction = null) {
    const mapa = new Map(empresas.map((e) => [Number(e), new Map()]));
    if (!empresas.length) return mapa;
    const linhas = await consultar(`SELECT EMPRESA_ID AS empresa, ITEM AS item, TRIM(PLUG4MARKET_ID) AS codigo FROM ${B('publico')}.item_caracte_grade_plug4market
         WHERE CARACTERISTICA_ID = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
    for (const l of linhas) {
        const m = mapa.get(Number(l.empresa));
        if (m && l.codigo) m.set(Number(l.item), l.codigo);
    }
    return mapa;
}

/** Valida o corpo do PUT (puro): { campo?, empresas: [{ empresa_id, codigos: [{ item, codigo }] }] }. */
function validar(corpo, empresasPermitidas, itensValidos) {
    const erros = [];
    let campo;
    if (corpo && corpo.campo !== undefined) {
        campo = texto(corpo.campo).toUpperCase();
        if (campo && !CAMPOS.includes(campo)) erros.push('Campo da variação inválido: use COR, TAMANHO, VOLTAGEM, SABOR, GENERO, CAMPO_EXTRA ou vazio.');
    }
    const lista = Array.isArray(corpo && corpo.empresas) ? corpo.empresas : [];
    const vistas = new Set();
    const empresas = [];
    for (const e of lista) {
        const empresa = Number(e && (e.empresa_id ?? e.empresa));
        if (!Number.isInteger(empresa) || empresa <= 0) { erros.push('Empresa inválida na lista.'); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        vistas.add(empresa);
        if (!empresasPermitidas.includes(empresa)) { erros.push(`Empresa ${empresa}: sem a integração MaestriaTech Marketplace ou não liberada para você.`); continue; }
        if (!Array.isArray(e.codigos)) { erros.push(`Empresa ${empresa}: os códigos devem vir numa lista.`); continue; }
        const cods = [];
        for (const c of e.codigos) {
            const item = Number(c && c.item);
            const codigo = texto(c && c.codigo);
            if (!itensValidos.includes(item)) { erros.push(`Empresa ${empresa}: o valor ${c && c.item} não é desta característica.`); continue; }
            if (cods.some((x) => x.item === item)) { erros.push(`Empresa ${empresa}: o valor ${item} está repetido.`); continue; }
            if (codigo.length > TAMANHO_CODIGO) { erros.push(`Empresa ${empresa}, valor ${item}: o código passa de ${TAMANHO_CODIGO} caracteres.`); continue; }
            if (codigo) cods.push({ item, codigo });
        }
        empresas.push({ empresa, codigos: cods });
    }
    if (campo === undefined && !empresas.length && !erros.length) erros.push('Nada para gravar: informe o campo da variação ou os códigos das empresas.');
    return { campo, empresas, erros };
}

/** Grava na transação: o campo (se enviado) e troca os códigos de cada empresa enviada. */
async function gravar(id, campo, empresas, transaction) {
    if (campo !== undefined) {
        await executar(`UPDATE ${B('publico')}.carac_grade SET CARACTERISTICA_PLUG4MARKET = :campo WHERE CODIGO = :id`, { campo: campo || null, id: Number(id) }, transaction);
    }
    for (const e of empresas) {
        await executar(`DELETE FROM ${B('publico')}.item_caracte_grade_plug4market WHERE CARACTERISTICA_ID = :id AND EMPRESA_ID = :empresa`, { id: Number(id), empresa: e.empresa }, transaction);
        for (const c of e.codigos) {
            await executar(`INSERT INTO ${B('publico')}.item_caracte_grade_plug4market (CARACTERISTICA_ID, ITEM, EMPRESA_ID, PLUG4MARKET_ID) VALUES (:id, :item, :empresa, :codigo)`,
                { id: Number(id), item: c.item, empresa: e.empresa, codigo: c.codigo }, transaction);
        }
    }
}

/** Atributos da loja de um tipo (GET /attributes?type=N): [{ id, valor }]. */
async function atributos(cliente, tipo) {
    const r = await cliente.chamar('GET', 'attributes', { query: { type: TIPOS_ATRIBUTO[tipo] } });
    const lista = Array.isArray(r) ? r : (r && Array.isArray(r.data) ? r.data : []);
    return lista.map((a) => ({ id: texto(a && a.id), valor: texto(a && a.value) })).filter((a) => a.id && a.valor);
}

function paraLog(campo, mapa, nomes, listaItens) {
    const valores = { campo: campo ? NOMES_CAMPO[campo] : '' };
    const rotulos = { campo: 'MaestriaTech Marketplace: campo da variação' };
    const nomeItem = new Map(listaItens.map((i) => [i.item, i.valor]));
    for (const [empresa, m] of mapa) {
        valores[`e${empresa}_codigos`] = [...m].map(([item, cod]) => `${nomeItem.get(item) || item} = ${cod}`).join('; ');
        rotulos[`e${empresa}_codigos`] = `MaestriaTech Marketplace (${nomes.get(empresa) || `Empresa ${empresa}`}): códigos dos valores`;
    }
    return { valores, rotulos };
}

module.exports = { CAMPOS, NOMES_CAMPO, TIPOS_ATRIBUTO, NOMES_ATRIBUTO, registro, itens, codigos, validar, gravar, atributos, paraLog };
