const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — vínculo dos cadastros com a Mercos, por empresa (telas do desktop TFrmClienteFilialMercos,
 * TFrmFornecedorFilialMercos, TFrmFormaPagamentoFilialMercos, TFrmTipoRecebimentoFilialMercos, TFrmStatusFilialMercos,
 * TFrmTipoPedidoMercos e TFrmProdutoMercosFilial). Na web: Mais ações > Mercos de cada cadastro.
 *
 * Tabelas do desktop (publico):
 *   <tipo>_mercos_filial  INTEGRAR_MERCOS (S/N: a fila do desktop só envia o registro marcado na empresa) e, no cliente,
 *                         SEGMENTO_MERCOS_ID. O produto não usa a marca: vai à Mercos pelo "Site" e pelos parâmetros.
 *   <tipo>_mercos_ids     códigos do registro na Mercos (MERCOS_ID), vários por empresa; no produto, um por unidade de
 *                         medida (UNIDADE_ID = cad_unid.CODIGO).
 *
 * Diferenças conscientes em relação ao desktop:
 *   - grava só as empresas enviadas, numa transação;
 *   - código NOVO já usado por OUTRO registro do mesmo tipo na mesma empresa é recusado (422): a importação do pedido
 *     acharia dois registros; os conflitos antigos (gravados pelo desktop) continuam, e a tela os mostra;
 *   - só as empresas com linha em integracao_mercos (ativa ou não) e liberadas ao usuário.
 */

const TIPOS = {
    cliente: {
        coluna: 'CLIENTE_ID', banco: 'publico', origem: 'cad_clie', nome: "COALESCE(NULLIF(TRIM(o.APELIDO), ''), TRIM(o.NOME))",
        entidade: 'Cliente', artigo: 'o cliente', segmento: true, flag: true,
    },
    fornecedor: {
        coluna: 'FORNECEDOR_ID', banco: 'publico', origem: 'cad_forn', nome: "COALESCE(NULLIF(TRIM(o.NOME_FANTASIA), ''), TRIM(o.RAZAO_SOCIAL))",
        entidade: 'Fornecedor', artigo: 'o fornecedor', flag: true,
    },
    forma_pagamento: {
        coluna: 'FORMA_PAGAMENTO_ID', banco: 'publico', origem: 'cad_fpgt', nome: 'TRIM(o.DESCRICAO)',
        entidade: 'Forma de pagamento', artigo: 'a forma de pagamento', flag: true,
    },
    tipo_recebimento: {
        coluna: 'TIPO_RECEBIMENTO_ID', banco: 'financeiro', origem: 'tip_rece', nome: 'TRIM(o.NOME)',
        entidade: 'Tipo de recebimento', artigo: 'o tipo de recebimento', flag: true,
    },
    status: {
        coluna: 'STATUS_ID', banco: 'publico', origem: 'cad_status', nome: 'TRIM(o.DESCRICAO)', semAtivo: true,
        entidade: 'Status', artigo: 'o status', flag: true,
    },
    tipo_pedido: {
        coluna: 'TIPO_PEDIDO_ID', banco: 'publico', origem: 'tipos_pedidos', nome: 'TRIM(o.TIPO)',
        entidade: 'Tipo de pedido', artigo: 'o tipo de pedido', flag: true,
    },
    produto: {
        coluna: 'PRODUTO_ID', banco: 'publico', origem: 'cad_prod', nome: 'TRIM(o.DESCRICAO)',
        entidade: 'Produto', artigo: 'o produto', unidade: true, flag: false,
    },
};
/** Tabela do log de alteração (o histórico do cadastro) de cada tipo. */
const TABELA_LOG = { cliente: 'cad_clie', fornecedor: 'cad_forn', forma_pagamento: 'cad_fpgt', tipo_recebimento: 'tip_rece', status: 'cad_status', tipo_pedido: 'tipos_pedidos', produto: 'cad_prod' };
const TAMANHO_CODIGO = 20;
const MAX_CODIGOS = 50;

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const ids = (tipo) => `${B('publico')}.${tipo}_mercos_ids`;
const filial = (tipo) => `${B('publico')}.${tipo}_mercos_filial`;

/** Registro do SAX: { codigo, descricao, ativo } ou null. */
async function registro(tipo, id, transaction = null) {
    const t = TIPOS[tipo];
    const ativo = t.semAtivo ? "'S'" : "IFNULL(o.ATIVO, 'S')";
    const [r] = await consultar(`SELECT o.CODIGO AS codigo, ${t.nome} AS descricao, ${ativo} AS ativo FROM ${B(t.banco)}.${t.origem} o WHERE o.CODIGO = :id`,
        { id: Number(id) }, transaction);
    if (!r) return null;
    // ATIVO varia entre os cadastros do desktop (S/N, 1/0)
    return { ...r, ativo: ['N', '0'].includes(String(r.ativo ?? '').trim().toUpperCase()) ? 'N' : 'S' };
}

/** Unidades de medida do produto: [{ unidade_id, sigla, descricao, padrao_saida }]. */
async function unidadesDoProduto(id, transaction = null) {
    const l = await consultar(`SELECT u.CODUNID AS unidade_id, TRIM(u.SIGLA) AS sigla, TRIM(u.DESCRICAO) AS descricao, IFNULL(u.PADR_SAI, 'N') AS padrao_saida
        FROM ${B('publico')}.unid_prod u WHERE u.PRODUTO = :id AND IFNULL(u.CODUNID, 0) > 0 ORDER BY (u.PADR_SAI = 'S') DESC, u.ITEM`, { id: Number(id) }, transaction);
    const vistas = new Set();
    return l.filter((x) => !vistas.has(Number(x.unidade_id)) && vistas.add(Number(x.unidade_id)))
        .map((x) => ({ unidade_id: Number(x.unidade_id), sigla: x.sigla || '', descricao: x.descricao || '', padrao_saida: x.padrao_saida === 'S' ? 'S' : 'N' }));
}

/** Empresas com a integração (linha em integracao_mercos): [{ empresa, nome, ativo, processado_por }]. */
async function empresasDaIntegracao(transaction = null) {
    const linhas = await consultar(`SELECT i.EMPRESA_ID AS empresa, MAX(i.INTEGRACAO_MERCOS = 'ATIVO') AS ativo, MAX(IFNULL(i.PROCESSADO_POR, '') = 'WEB') AS web,
            COALESCE(NULLIF(TRIM(MAX(e.NOME_FANTASIA)), ''), TRIM(MAX(e.RAZAO_SOCIAL)), CONCAT('Empresa ', i.EMPRESA_ID)) AS nome
          FROM ${B('principal')}.integracao_mercos i LEFT JOIN ${B('principal')}.empresas e ON e.FILIAL = i.EMPRESA_ID
         GROUP BY i.EMPRESA_ID ORDER BY i.EMPRESA_ID`, {}, transaction);
    return linhas.map((l) => ({ empresa: Number(l.empresa), nome: l.nome, ativo: Number(l.ativo) === 1, processado_por: Number(l.web) === 1 ? 'WEB' : 'DESKTOP' }));
}

/**
 * Vínculos de um registro nas empresas pedidas: Map(empresa → { integrar, segmento, codigos: [{ codigo, unidade_id }] }).
 * Sem linha na _filial, integrar = N (como o desktop).
 */
async function vinculos(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const mapa = new Map(empresas.map((e) => [Number(e), { integrar: 'N', segmento: null, codigos: [] }]));
    if (!empresas.length) return mapa;
    if (t.flag) {
        const seg = t.segmento ? ', SEGMENTO_MERCOS_ID AS segmento' : '';
        const f = await consultar(`SELECT EMPRESA_ID AS empresa, INTEGRAR_MERCOS AS integrar${seg} FROM ${filial(tipo)}
            WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
        for (const x of f) {
            const v = mapa.get(Number(x.empresa));
            if (!v) continue;
            v.integrar = x.integrar === 'S' ? 'S' : 'N';
            if (t.segmento) v.segmento = Number(x.segmento) > 0 ? Number(x.segmento) : null;
        }
    }
    const uni = t.unidade ? ', UNIDADE_ID AS unidade' : '';
    const l = await consultar(`SELECT EMPRESA_ID AS empresa, TRIM(MERCOS_ID) AS codigo${uni} FROM ${ids(tipo)}
        WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
    for (const x of l) {
        const v = mapa.get(Number(x.empresa));
        if (!v || !x.codigo) continue;
        const unidade = t.unidade ? (Number(x.unidade) || null) : null;
        if (!v.codigos.some((c) => c.codigo === x.codigo && c.unidade_id === unidade)) v.codigos.push({ codigo: x.codigo, unidade_id: unidade });
    }
    return mapa;
}

/**
 * Valida o corpo do PUT (puro). corpo.empresas: [{ empresa_id, integrar, segmento, codigos: [{ codigo, unidade_id }] | ['123'] }].
 * unidades: códigos de unidade válidos do produto. Devolve { empresas, erros }.
 */
function validar(tipo, corpo, empresasPermitidas, unidades = []) {
    const t = TIPOS[tipo];
    const erros = [];
    const lista = Array.isArray(corpo && corpo.empresas) ? corpo.empresas : null;
    if (!lista || !lista.length) return { empresas: [], erros: ['Informe as empresas (empresas: [{ empresa_id, integrar, codigos }]).'] };
    const vistas = new Set();
    const empresas = [];
    for (const e of lista) {
        const empresa = Number(e && (e.empresa_id ?? e.empresa));
        if (!Number.isInteger(empresa) || empresa <= 0) { erros.push('Empresa inválida na lista.'); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        vistas.add(empresa);
        if (!empresasPermitidas.includes(empresa)) { erros.push(`Empresa ${empresa}: sem a integração Mercos ou não liberada para você.`); continue; }
        let integrar = 'N';
        if (t.flag) {
            integrar = texto(e.integrar).toUpperCase();
            if (!['S', 'N'].includes(integrar)) erros.push(`Empresa ${empresa}: informe se integra (S ou N).`);
        }
        let segmento = null;
        if (t.segmento && texto(e.segmento) !== '') {
            segmento = Number(texto(e.segmento));
            if (!Number.isInteger(segmento) || segmento <= 0) { erros.push(`Empresa ${empresa}: o segmento da Mercos deve ser o número do segmento.`); segmento = null; }
        }
        if (e.codigos !== undefined && !Array.isArray(e.codigos)) erros.push(`Empresa ${empresa}: os códigos da Mercos devem vir numa lista.`);
        const codigos = [];
        for (const c of Array.isArray(e.codigos) ? e.codigos : []) {
            const cod = texto(c && typeof c === 'object' ? c.codigo : c);
            const unidade = t.unidade ? Number(c && typeof c === 'object' ? c.unidade_id : 0) || null : null;
            if (!cod) { erros.push(`Empresa ${empresa}: código da Mercos vazio.`); continue; }
            if (cod.length > TAMANHO_CODIGO || !/^\d+$/.test(cod) || /^0+$/.test(cod)) { erros.push(`Empresa ${empresa}: o código ${cod} não é um código da Mercos (só números, até ${TAMANHO_CODIGO}).`); continue; }
            if (t.unidade && !unidade) { erros.push(`Empresa ${empresa}: escolha a unidade de medida do código ${cod}.`); continue; }
            if (t.unidade && !unidades.includes(unidade)) { erros.push(`Empresa ${empresa}: a unidade do código ${cod} não é uma unidade do produto.`); continue; }
            if (codigos.some((x) => x.codigo === cod)) { erros.push(`Empresa ${empresa}: o código ${cod} está repetido na lista.`); continue; }
            if (t.unidade && codigos.some((x) => x.unidade_id === unidade)) { erros.push(`Empresa ${empresa}: mais de um código para a mesma unidade de medida (um código da Mercos por unidade).`); continue; }
            codigos.push({ codigo: cod, unidade_id: unidade });
        }
        if (codigos.length > MAX_CODIGOS) erros.push(`Empresa ${empresa}: no máximo ${MAX_CODIGOS} códigos.`);
        empresas.push({ empresa, integrar, segmento, codigos });
    }
    return { empresas, erros };
}

/**
 * Códigos NOVOS (que o registro ainda não tinha na empresa) já usados por OUTRO registro do mesmo tipo na mesma empresa:
 * [{ empresa, codigo, registro, descricao }].
 */
async function codigosEmUso(tipo, id, empresas, atuais, transaction = null) {
    const t = TIPOS[tipo];
    const usados = [];
    for (const e of empresas) {
        const ja = new Set(((atuais.get(e.empresa) || {}).codigos || []).map((c) => c.codigo));
        const novos = e.codigos.map((c) => c.codigo).filter((c) => !ja.has(c));
        if (!novos.length) continue;
        const linhas = await consultar(`SELECT i.${t.coluna} AS registro, TRIM(i.MERCOS_ID) AS codigo, ${t.nome} AS descricao
              FROM ${ids(tipo)} i LEFT JOIN ${B(t.banco)}.${t.origem} o ON o.CODIGO = i.${t.coluna}
             WHERE i.EMPRESA_ID = :empresa AND TRIM(i.MERCOS_ID) IN (:codigos) AND i.${t.coluna} IS NOT NULL AND i.${t.coluna} <> :id`,
        { empresa: e.empresa, codigos: novos, id: Number(id) }, transaction);
        linhas.forEach((l) => usados.push({ empresa: e.empresa, codigo: l.codigo, registro: Number(l.registro), descricao: l.descricao || '' }));
    }
    return usados;
}

/** Conflitos já gravados: códigos do registro que OUTRO registro também usa na mesma empresa (mostrados na tela). */
async function conflitos(tipo, id, mapa, transaction = null) {
    const t = TIPOS[tipo];
    const r = [];
    for (const [empresa, v] of mapa) {
        const codigos = v.codigos.map((c) => c.codigo);
        if (!codigos.length) continue;
        const l = await consultar(`SELECT TRIM(i.MERCOS_ID) AS codigo, i.${t.coluna} AS registro, ${t.nome} AS descricao FROM ${ids(tipo)} i
            LEFT JOIN ${B(t.banco)}.${t.origem} o ON o.CODIGO = i.${t.coluna}
            WHERE i.EMPRESA_ID = :empresa AND TRIM(i.MERCOS_ID) IN (:codigos) AND i.${t.coluna} IS NOT NULL AND i.${t.coluna} <> :id`,
        { empresa, codigos, id: Number(id) }, transaction);
        l.forEach((x) => r.push({ empresa, codigo: x.codigo, registro: Number(x.registro), descricao: x.descricao || '' }));
    }
    return r;
}

/** Grava as empresas validadas, na transação recebida (troca a lista de códigos de cada empresa enviada). */
async function gravar(tipo, id, empresas, transaction) {
    const t = TIPOS[tipo];
    for (const e of empresas) {
        const repl = { id: Number(id), empresa: e.empresa };
        await executar(`DELETE FROM ${ids(tipo)} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa`, repl, transaction);
        for (const c of e.codigos) {
            if (t.unidade) {
                await executar(`INSERT INTO ${ids(tipo)} (${t.coluna}, MERCOS_ID, EMPRESA_ID, UNIDADE_ID) VALUES (:id, :codigo, :empresa, :unidade)`,
                    { ...repl, codigo: c.codigo, unidade: c.unidade_id }, transaction);
            } else {
                await executar(`INSERT INTO ${ids(tipo)} (${t.coluna}, MERCOS_ID, EMPRESA_ID) VALUES (:id, :codigo, :empresa)`, { ...repl, codigo: c.codigo }, transaction);
            }
        }
        if (!t.flag) continue;
        const seg = t.segmento ? ', SEGMENTO_MERCOS_ID = :segmento' : '';
        const [existe] = await consultar(`SELECT ID AS linha FROM ${filial(tipo)} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, repl, transaction);
        if (existe) {
            await executar(`UPDATE ${filial(tipo)} SET INTEGRAR_MERCOS = :integrar${seg} WHERE ID = :linha`, { ...repl, linha: existe.linha, integrar: e.integrar, segmento: e.segmento }, transaction);
        } else {
            const colSeg = t.segmento ? ', SEGMENTO_MERCOS_ID' : '';
            const valSeg = t.segmento ? ', :segmento' : '';
            await executar(`INSERT INTO ${filial(tipo)} (${t.coluna}, EMPRESA_ID, INTEGRAR_MERCOS${colSeg}) VALUES (:id, :empresa, :integrar${valSeg})`,
                { ...repl, integrar: e.integrar, segmento: e.segmento }, transaction);
        }
    }
}

/** Objeto plano para a auditoria ({ e1_integrar, e1_codigos, ... }) e os rótulos. siglas: Map(unidade → sigla). */
function paraLog(tipo, mapa, nomes, siglas = new Map()) {
    const t = TIPOS[tipo];
    const valores = {};
    const rotulos = {};
    for (const [empresa, v] of mapa) {
        const n = nomes.get(empresa) || `Empresa ${empresa}`;
        if (t.flag) {
            valores[`e${empresa}_integrar`] = v.integrar === 'S' ? 'Sim' : 'Não';
            rotulos[`e${empresa}_integrar`] = `Mercos (${n}): integrar`;
        }
        if (t.segmento) {
            valores[`e${empresa}_segmento`] = v.segmento ? String(v.segmento) : '';
            rotulos[`e${empresa}_segmento`] = `Mercos (${n}): segmento`;
        }
        valores[`e${empresa}_codigos`] = v.codigos.map((c) => (c.unidade_id ? `${c.codigo} (${siglas.get(c.unidade_id) || c.unidade_id})` : c.codigo)).join(', ');
        rotulos[`e${empresa}_codigos`] = `Mercos (${n}): códigos na Mercos`;
    }
    return { valores, rotulos };
}

module.exports = { TIPOS, TABELA_LOG, TAMANHO_CODIGO, MAX_CODIGOS, registro, unidadesDoProduto, empresasDaIntegracao, vinculos, validar, codigosEmUso, conflitos, gravar, paraLog };
