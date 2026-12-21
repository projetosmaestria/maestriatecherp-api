const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — vínculo do colaborador (vendedor) com a Mercos, como no cadastro de usuário do desktop
 * (uUsuario: campo "ID Mercos" e a grade "Setor de estoque por tipo de pedido Mercos"). Na web: Colaboradores >
 * Mais ações > Mercos. Usado pela importação dos pedidos (etapa 2). POR EMPRESA (cada conta Mercos tem o seu número
 * do usuário; script_integracao_mercos_codigos_empresa.sql, decisões "Código da Mercos por empresa"):
 *   código do usuário na Mercos   publico.mercos_codigo_empresa (OBJETO COLABORADOR, codigos.js); o do desktop
 *                                 (cad_vend.MERCOS_ID, único na base) vale e é mantido quando a base usa uma conta só.
 *                                 O criador do pedido vira o vendedor do SAX quando o cliente não tem vendedor (ou a
 *                                 opção do vendedor do cliente está desligada);
 *   setor por tipo de pedido      publico.mercos_colaborador_setor (empresa × vendedor × tipo); sem linha da empresa e
 *                                 com uma conta só, vale o do desktop (setor_estoque_tipo_pedid_mercos, que o desktop
 *                                 apaga e regrava inteiro ao gravar o colaborador); sem nenhum, vale o setor padrão.
 */

const TAMANHO_CODIGO = 10; // int(10)
const MAX_SETORES = 100;

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const codigos = () => require('./codigos');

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

// ------------------------------------------------------------------------------------------------ por empresa

/** Setores da empresa (mercos_colaborador_setor): [{ tipo_pedido_id, tipo_pedido, setor_id, setor, empresa }]. */
async function setoresDaEmpresa(empresa, id, transaction = null) {
    const l = await consultar(`SELECT s.TIPO_PEDIDO_ID AS tipo_pedido_id, TRIM(t.TIPO) AS tipo_pedido, s.SETOR_ESTOQUE_ID AS setor_id, TRIM(e.NOME) AS setor, e.FILIAL AS empresa
          FROM ${B('publico')}.mercos_colaborador_setor s
          LEFT JOIN ${B('publico')}.tipos_pedidos t ON t.CODIGO = s.TIPO_PEDIDO_ID
          LEFT JOIN ${B('principal')}.setores e ON e.CODIGO = s.SETOR_ESTOQUE_ID
         WHERE s.EMPRESA_ID = :empresa AND s.VENDEDOR_ID = :id ORDER BY t.TIPO, s.ID`, { empresa: Number(empresa), id: Number(id) }, transaction);
    return l.map((x) => ({ tipo_pedido_id: Number(x.tipo_pedido_id), tipo_pedido: x.tipo_pedido || '', setor_id: Number(x.setor_id), setor: x.setor || '', empresa: Number(x.empresa) || null }));
}

/**
 * O que vale para o colaborador em cada empresa: [{ empresa, mercos_id, mercos_origem, setores, setores_origem }].
 * origem 'empresa' (gravado para a empresa), 'desktop' (o do desktop, que vale com uma conta Mercos só) ou ''.
 */
async function porEmpresa(id, empresas, transaction = null) {
    const r = [];
    for (const empresa of empresas) {
        const c = await codigos().efetivo(empresa, 'COLABORADOR', id, { transaction });
        let lista = await setoresDaEmpresa(empresa, id, transaction);
        let origem = lista.length ? 'empresa' : '';
        if (!lista.length && await codigos().contaUnica(empresa)) {
            lista = await setores(id, transaction);
            origem = lista.length ? 'desktop' : '';
        }
        r.push({ empresa: Number(empresa), mercos_id: Number(c.codigo) > 0 ? Number(c.codigo) : null, mercos_origem: c.origem, setores: lista, setores_origem: origem });
    }
    return r;
}

/** Setor do vendedor × tipo de pedido na empresa (0 sem): o da empresa ou, com uma conta só, o do desktop. */
async function setorDoTipo(empresa, vendedor, tipoPedido, transaction = null) {
    const [w] = await consultar(`SELECT SETOR_ESTOQUE_ID AS s FROM ${B('publico')}.mercos_colaborador_setor WHERE EMPRESA_ID = :e AND VENDEDOR_ID = :v AND TIPO_PEDIDO_ID = :t LIMIT 1`,
        { e: Number(empresa), v: Number(vendedor), t: Number(tipoPedido) }, transaction);
    if (w && Number(w.s)) return Number(w.s);
    // A empresa com setores próprios não herda os do desktop (o tipo sem linha usa o setor padrão)
    const [tem] = await consultar(`SELECT 1 AS x FROM ${B('publico')}.mercos_colaborador_setor WHERE EMPRESA_ID = :e AND VENDEDOR_ID = :v LIMIT 1`,
        { e: Number(empresa), v: Number(vendedor) }, transaction);
    if (tem || !(await codigos().contaUnica(empresa))) return 0;
    const [d] = await consultar(`SELECT SETOR_ESTOQUE_ID AS s FROM ${B('publico')}.setor_estoque_tipo_pedid_mercos WHERE VENDEDOR_ID = :v AND TIPO_PEDIDO_ID = :t ORDER BY ID DESC LIMIT 1`,
        { v: Number(vendedor), t: Number(tipoPedido) }, transaction);
    return d ? Number(d.s) || 0 : 0;
}

/**
 * Valida o corpo do PUT por empresa (puro): { empresas: [{ empresa_id, mercos_id, setores }] }. O corpo antigo
 * ({ mercos_id, setores }) vale para todas as empresas liberadas. Devolve { empresas: [{ empresa, mercosId, setores }], erros }.
 */
function validarEmpresas(corpo, empresasLiberadas, tiposValidos, setoresValidos, setorEmpresa = null) {
    const b = corpo || {};
    const erros = [];
    // Setor de estoque é de uma empresa (principal.setores.FILIAL): cada empresa só aceita os seus
    const daEmpresa = (empresa) => (setorEmpresa ? setoresValidos.filter((s) => setorEmpresa.get(s) === empresa) : setoresValidos);
    if (!Array.isArray(b.empresas) && (b.mercos_id !== undefined || b.setores !== undefined)) {
        // Corpo antigo { mercos_id, setores }: o mesmo código em todas as empresas liberadas e cada setor na sua empresa
        const v = validar(b, tiposValidos, setoresValidos);
        if (!empresasLiberadas.length) v.erros.push('Informe o vínculo de ao menos uma empresa.');
        if (v.erros.length) return { empresas: [], erros: v.erros };
        return {
            empresas: empresasLiberadas.map((e) => ({ empresa: e, mercosId: v.mercosId, setores: v.setores.filter((x) => daEmpresa(e).includes(x.setor_id)) })),
            erros: [],
        };
    }
    const lista = Array.isArray(b.empresas) ? b.empresas : [];
    if (!lista.length) erros.push('Informe o vínculo de ao menos uma empresa.');
    const saida = [];
    const vistas = new Set();
    for (const item of lista) {
        const empresa = Number(item && item.empresa_id);
        if (!empresasLiberadas.includes(empresa)) { erros.push(`A empresa ${item && item.empresa_id} não tem a integração Mercos ou não está liberada para você.`); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: está repetida.`); continue; }
        vistas.add(empresa);
        const v = validar(item, tiposValidos, daEmpresa(empresa));
        v.erros.forEach((x) => erros.push(`Empresa ${empresa}: ${x}`));
        if (!v.erros.length) saida.push({ empresa, mercosId: v.mercosId, setores: v.setores });
    }
    return { empresas: saida, erros };
}

/** Códigos que outro colaborador já usa na mesma empresa: [{ empresa, codigo, colaborador, nome }]. */
async function codigosEmUsoEmpresas(id, empresas, transaction = null) {
    const r = [];
    for (const e of empresas) {
        if (!e.mercosId) continue;
        const outro = await codigos().outroComCodigo(e.empresa, 'COLABORADOR', id, e.mercosId, { transaction });
        if (!outro) continue;
        const reg = await colaborador(outro, transaction);
        r.push({ empresa: e.empresa, codigo: e.mercosId, colaborador: outro, nome: reg ? reg.nome : '' });
    }
    return r;
}

/**
 * Grava cada empresa (na transação recebida): o código (codigos.js, que mantém cad_vend.MERCOS_ID com uma conta só) e
 * os setores da empresa. Com uma conta só, os setores também vão para a tabela do desktop, como antes (só as linhas dos
 * setores das empresas liberadas ao usuário são trocadas).
 */
async function gravarEmpresas(id, empresas, setoresDoUsuario, transaction) {
    for (const e of empresas) {
        await codigos().gravar(e.empresa, 'COLABORADOR', id, e.mercosId ? String(e.mercosId) : '', { transaction });
        await executar(`DELETE FROM ${B('publico')}.mercos_colaborador_setor WHERE EMPRESA_ID = :e AND VENDEDOR_ID = :id`, { e: e.empresa, id: Number(id) }, transaction);
        for (const s of e.setores) {
            await executar(`INSERT INTO ${B('publico')}.mercos_colaborador_setor (EMPRESA_ID, VENDEDOR_ID, TIPO_PEDIDO_ID, SETOR_ESTOQUE_ID) VALUES (:e, :id, :t, :s)`,
                { e: e.empresa, id: Number(id), t: s.tipo_pedido_id, s: s.setor_id }, transaction);
        }
    }
    const unica = [];
    for (const e of empresas) if (await codigos().contaUnica(e.empresa)) unica.push(e);
    if (unica.length) {
        const ultima = unica[unica.length - 1];
        await gravarSetoresDesktop(id, ultima.setores, setoresDoUsuario, transaction);
    }
}

/** Setores na tabela do desktop (como antes da gravação por empresa). */
async function gravarSetoresDesktop(id, lista, setoresDoUsuario, transaction) {
    if (setoresDoUsuario.length) {
        await executar(`DELETE FROM ${B('publico')}.setor_estoque_tipo_pedid_mercos WHERE VENDEDOR_ID = :id AND SETOR_ESTOQUE_ID IN (:setores)`,
            { id: Number(id), setores: setoresDoUsuario }, transaction);
    }
    for (const s of lista) {
        await executar(`DELETE FROM ${B('publico')}.setor_estoque_tipo_pedid_mercos WHERE VENDEDOR_ID = :id AND TIPO_PEDIDO_ID = :t`,
            { id: Number(id), t: s.tipo_pedido_id }, transaction);
        await executar(`INSERT INTO ${B('publico')}.setor_estoque_tipo_pedid_mercos (SETOR_ESTOQUE_ID, VENDEDOR_ID, TIPO_PEDIDO_ID) VALUES (:s, :id, :t)`,
            { s: s.setor_id, id: Number(id), t: s.tipo_pedido_id }, transaction);
    }
}

/** Valores para a auditoria, por empresa. lista = porEmpresa(...); nomes: Map(empresa → nome). */
function paraLogEmpresas(lista, nomes = new Map()) {
    const valores = {};
    const rotulos = {};
    for (const e of lista) {
        const nome = nomes.get(e.empresa) || `Empresa ${e.empresa}`;
        valores[`e${e.empresa}_mercos_id`] = e.mercos_id ? String(e.mercos_id) : '';
        valores[`e${e.empresa}_mercos_setores`] = (e.setores || []).map((s) => `${s.tipo_pedido || s.tipo_pedido_id} → ${s.setor || s.setor_id}`).join('; ');
        rotulos[`e${e.empresa}_mercos_id`] = `${nome}: código na Mercos`;
        rotulos[`e${e.empresa}_mercos_setores`] = `${nome}: setor de estoque por tipo de pedido`;
    }
    return { valores, rotulos };
}

module.exports = {
    TAMANHO_CODIGO, MAX_SETORES, colaborador, setores, opcoes, validar, codigoEmUso, gravar, paraLog,
    setoresDaEmpresa, porEmpresa, setorDoTipo, validarEmpresas, codigosEmUsoEmpresas, gravarEmpresas, paraLogEmpresas,
};
