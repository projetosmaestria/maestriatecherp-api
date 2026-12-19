const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — vínculo do colaborador (vendedor) com a Mercos, como no cadastro de usuário do desktop
 * (uUsuario: campo "ID Mercos" e a grade "Setor de estoque por tipo de pedido Mercos"). Na web: Colaboradores >
 * Mais ações > Mercos. Usado pela importação dos pedidos (etapa 2):
 *   cad_vend.MERCOS_ID                       código do usuário na Mercos (único em toda a base, índice
 *                                            unq_usuario_mercos_id): o criador do pedido vira o vendedor do SAX quando
 *                                            o cliente não tem vendedor (ou a opção do vendedor do cliente está desligada);
 *   publico.setor_estoque_tipo_pedid_mercos  setor de estoque do pedido por vendedor × tipo de pedido (único pelo par,
 *                                            script_integracao_mercos_pedidos.sql); sem linha, vale o setor padrão.
 */

const TAMANHO_CODIGO = 10; // int(10)
const MAX_SETORES = 100;

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();

/** Colaborador: { codigo, nome, ativo, mercos_id } ou null. */
async function colaborador(id, transaction = null) {
    if (!/^\d+$/.test(String(id))) return null;
    const [r] = await consultar(`SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) AS nome, IFNULL(ATIVO, 'S') AS ativo, MERCOS_ID AS mercos_id
        FROM ${B('publico')}.cad_vend WHERE CODIGO = :id`, { id: Number(id) }, transaction);
    if (!r) return null;
    return { ...r, ativo: ['N', '0'].includes(String(r.ativo).trim().toUpperCase()) ? 'N' : 'S', mercos_id: Number(r.mercos_id) > 0 ? Number(r.mercos_id) : null };
}

/** Setores por tipo de pedido do colaborador: [{ tipo_pedido_id, tipo_pedido, setor_id, setor, empresa }]. */
async function setores(id, transaction = null) {
    const l = await consultar(`SELECT s.TIPO_PEDIDO_ID AS tipo_pedido_id, TRIM(t.TIPO) AS tipo_pedido, s.SETOR_ESTOQUE_ID AS setor_id, TRIM(e.NOME) AS setor, e.FILIAL AS empresa
          FROM ${B('publico')}.setor_estoque_tipo_pedid_mercos s
          LEFT JOIN ${B('publico')}.tipos_pedidos t ON t.CODIGO = s.TIPO_PEDIDO_ID
          LEFT JOIN ${B('principal')}.setores e ON e.CODIGO = s.SETOR_ESTOQUE_ID
         WHERE s.VENDEDOR_ID = :id ORDER BY t.TIPO, s.ID`, { id: Number(id) }, transaction);
    return l.map((x) => ({ tipo_pedido_id: Number(x.tipo_pedido_id), tipo_pedido: x.tipo_pedido || '', setor_id: Number(x.setor_id), setor: x.setor || '', empresa: Number(x.empresa) || null }));
}

/** Opções da tela: tipos de pedido de venda ativos e setores ativos das empresas liberadas. */
async function opcoes(empresas, transaction = null) {
    const tipos = await consultar(`SELECT CODIGO AS valor, TRIM(TIPO) AS texto FROM ${B('publico')}.tipos_pedidos
        WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY TIPO`, {}, transaction);
    const lista = empresas.length ? await consultar(`SELECT s.CODIGO AS valor, TRIM(s.NOME) AS texto, s.FILIAL AS empresa FROM ${B('principal')}.setores s
        WHERE IFNULL(s.ATIVO, 'S') <> 'N' AND s.FILIAL IN (:empresas) ORDER BY s.FILIAL, s.NOME`, { empresas }, transaction) : [];
    return {
        tipos_pedido: tipos.map((t) => ({ valor: Number(t.valor), texto: t.texto || `Tipo ${t.valor}` })),
        setores: lista.map((s) => ({ valor: Number(s.valor), texto: s.texto || `Setor ${s.valor}`, empresa: Number(s.empresa) })),
    };
}

/**
 * Valida o corpo do PUT (puro): { mercos_id: número ou vazio, setores: [{ tipo_pedido_id, setor_id }] }.
 * tiposValidos / setoresValidos: códigos aceitos. Devolve { mercosId, setores, erros }.
 */
function validar(corpo, tiposValidos, setoresValidos) {
    const erros = [];
    const b = corpo || {};
    let mercosId = null;
    const cod = texto(b.mercos_id);
    if (cod !== '') {
        if (!/^\d+$/.test(cod) || /^0+$/.test(cod) || cod.length > TAMANHO_CODIGO || Number(cod) > 2147483647) erros.push('O código na Mercos deve ser o número do usuário na Mercos.');
        else mercosId = Number(cod);
    }
    if (b.setores !== undefined && !Array.isArray(b.setores)) erros.push('Os setores por tipo de pedido devem vir numa lista.');
    const lista = Array.isArray(b.setores) ? b.setores : [];
    if (lista.length > MAX_SETORES) erros.push(`No máximo ${MAX_SETORES} tipos de pedido.`);
    const saida = [];
    const vistos = new Set();
    lista.forEach((s, i) => {
        const tipo = Number(s && s.tipo_pedido_id);
        const setor = Number(s && s.setor_id);
        const linha = `Linha ${i + 1}`;
        if (!Number.isInteger(tipo) || tipo <= 0) { erros.push(`${linha}: escolha o tipo de pedido.`); return; }
        if (!Number.isInteger(setor) || setor <= 0) { erros.push(`${linha}: escolha o setor de estoque.`); return; }
        if (!tiposValidos.includes(tipo)) { erros.push(`${linha}: o tipo de pedido ${tipo} não existe ou está inativo.`); return; }
        if (!setoresValidos.includes(setor)) { erros.push(`${linha}: o setor ${setor} não existe, está inativo ou é de uma empresa não liberada para você.`); return; }
        if (vistos.has(tipo)) { erros.push(`${linha}: o tipo de pedido está repetido (um setor por tipo de pedido).`); return; }
        vistos.add(tipo);
        saida.push({ tipo_pedido_id: tipo, setor_id: setor });
    });
    return { mercosId, setores: saida, erros };
}

/** Outro colaborador que já usa o código na Mercos: { codigo, nome } ou null. */
async function codigoEmUso(mercosId, id, transaction = null) {
    if (!mercosId) return null;
    const [r] = await consultar(`SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) AS nome FROM ${B('publico')}.cad_vend
        WHERE MERCOS_ID = :m AND CODIGO <> :id LIMIT 1`, { m: mercosId, id: Number(id) }, transaction);
    return r || null;
}

/**
 * Grava o código e a lista, na transação recebida. Os setores de empresas não liberadas ao usuário (que ele não vê)
 * ficam como estão: só as linhas dos setores das empresas liberadas são trocadas.
 */
async function gravar(id, { mercosId, setores: lista }, setoresDoUsuario, transaction) {
    await executar(`UPDATE ${B('publico')}.cad_vend SET MERCOS_ID = :m WHERE CODIGO = :id`, { m: mercosId, id: Number(id) }, transaction);
    if (setoresDoUsuario.length) {
        await executar(`DELETE FROM ${B('publico')}.setor_estoque_tipo_pedid_mercos WHERE VENDEDOR_ID = :id AND SETOR_ESTOQUE_ID IN (:setores)`,
            { id: Number(id), setores: setoresDoUsuario }, transaction);
    }
    for (const s of lista) {
        // único por vendedor × tipo: a linha de um setor não liberado (que o usuário não vê) dá lugar à escolhida
        await executar(`DELETE FROM ${B('publico')}.setor_estoque_tipo_pedid_mercos WHERE VENDEDOR_ID = :id AND TIPO_PEDIDO_ID = :t`,
            { id: Number(id), t: s.tipo_pedido_id }, transaction);
        await executar(`INSERT INTO ${B('publico')}.setor_estoque_tipo_pedid_mercos (SETOR_ESTOQUE_ID, VENDEDOR_ID, TIPO_PEDIDO_ID) VALUES (:s, :id, :t)`,
            { s: s.setor_id, id: Number(id), t: s.tipo_pedido_id }, transaction);
    }
}

/** Valores para a auditoria. */
function paraLog(reg, lista) {
    return {
        valores: {
            mercos_id: reg.mercos_id ? String(reg.mercos_id) : '',
            mercos_setores: lista.map((s) => `${s.tipo_pedido || s.tipo_pedido_id} → ${s.setor || s.setor_id}`).join('; '),
        },
        rotulos: { mercos_id: 'Código na Mercos', mercos_setores: 'Mercos: setor de estoque por tipo de pedido' },
    };
}

module.exports = { TAMANHO_CODIGO, MAX_SETORES, colaborador, setores, opcoes, validar, codigoEmUso, gravar, paraLog };
