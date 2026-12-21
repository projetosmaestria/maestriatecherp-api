const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — pendências dos cadastros gravados no SAX Web e cargas iniciais (etapa 4;
 * docs/integracao_mercos/decisoes.md, "Etapa 4").
 *
 * aoGravar(objeto, ids): como InserePendenciaIntegracaoMercos (uFuncoesIntegracoes.pas) ao gravar no desktop, uma
 * pendência por empresa com a Mercos ATIVA — processada pela web ou pelo desktop (decisão 1 da etapa 4: o que é gravado
 * na web chega à Mercos também nas empresas do desktop). Regras do desktop, por empresa:
 *   PRODUTO                         "Somente itens com Site" ligado, "Enviar os produtos" ligado, produto ativo e com
 *                                   "Site" (DESTACAR <> 'N');
 *   TABELA_PRECO                    tabela com "Site" (sem olhar a empresa);
 *   CLIENTE, TABELA_PRECO_CLIENTE,  "Somente itens com Site" ligado e o registro marcado para a Mercos na empresa
 *   VENDEDOR_USUARIO_CLIENTE,       (<tipo>_mercos_filial.INTEGRAR_MERCOS = 'S': Mais ações > Mercos do cadastro);
 *   CONDICAO_PAGAMENTO_CLIENTE,
 *   FORNECEDOR, CONDICAO_PAGAMENTO,
 *   TIPO_RECEBIMENTO, STATUS,
 *   TIPO_PEDIDO
 *   FOTO_PRODUTO (etapa 5)          as regras do PRODUTO; entra ao incluir, reordenar ou remover uma foto do produto
 *                                   (controllers/compra/produto_cadastro.js) e na carga de produtos (os que têm foto);
 *   ALTERACAO_PEDIDO_VENDA (etapa 5) aoAlterarPedido: pedido importado da Mercos (pedido_mercos) gravado no SAX Web ou
 *                                   no aplicativo, na empresa que o importou, com "Enviar à Mercos as alterações do
 *                                   pedido feitas no SAX" ligado (CadOrcamentos.pas faz o mesmo ao gravar);
 * PRECO_PROMOCIONAL entra depois do envio do preço (fila.js → fotos_promocao.enfileirarPromocoes).
 * GRUPO_PRODUTO, SUBGRUPO_PRODUTO e CARACTERISTICA_GRADE já entram pela gravação dos próprios cadastros
 * (services/geral/cadastro_integracoes.js e carac_grade_integracoes.js).
 *
 * aoExcluir(objeto, codigos): como o desktop ao excluir, uma pendência por código da Mercos (VALOR = código), só na
 * empresa dona do código (o desktop mandava para todas as empresas ativas). Os códigos são lidos ANTES de apagar o
 * registro (codigosNaMercos).
 *
 * VENDEDOR_USUARIO_CLIENTE: na troca do vendedor do cliente, VALOR = código na Mercos do vendedor anterior (o
 * desktop tira o vínculo antigo e grava o novo).
 *
 * Falha ao gravar a pendência nunca desfaz a gravação do cadastro: vai ao log da API (como o desktop).
 *
 * carga(empresa, tipo): cargas iniciais da tela (decisão 3 da etapa 4: pela fila, em segundo plano), na empresa
 * escolhida e com as mesmas regras: clientes, produtos, estoques (uma linha de estoque por produto: o envio soma o
 * saldo dos setores da integração), preços (das tabelas com "Site") e cadastros auxiliares (tabelas de preço, grupos e
 * subgrupos com "Site" e os marcados para a Mercos: transportadoras, condições e formas de pagamento, status e tipos
 * de pedido). Os títulos vencidos já têm o botão próprio (etapa 3).
 */

const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });

/** Prioridade do desktop: posição do objeto na lista de InserePendenciaIntegracaoMercos + 1. */
const PRIORIDADES = {
    FORNECEDOR: 1, TABELA_PRECO: 2, TIPO_RECEBIMENTO: 3, CONDICAO_PAGAMENTO: 4, CLIENTE: 5, CONTA_RECEBER: 6,
    TABELA_PRECO_CLIENTE: 7, VENDEDOR_USUARIO_CLIENTE: 8, CONDICAO_PAGAMENTO_CLIENTE: 9, CARACTERISTICA_GRADE: 10,
    GRUPO_PRODUTO: 11, SUBGRUPO_PRODUTO: 12, PRODUTO: 13, FOTO_PRODUTO: 14, ESTOQUE_PRODUTO: 15, PRECO_PRODUTO: 16,
    PRECO_PROMOCIONAL: 17, TIPO_PEDIDO: 18, STATUS: 19, ALTERACAO_PEDIDO_VENDA: 20, STATUS_PEDIDO: 21, NOTA_FISCAL: 22,
};

/** Cadastro marcado por empresa: tabela de vínculo do desktop (publico) e coluna do registro. */
const MARCADOS = {
    CLIENTE: ['cliente', 'CLIENTE_ID'],
    TABELA_PRECO_CLIENTE: ['cliente', 'CLIENTE_ID'],
    VENDEDOR_USUARIO_CLIENTE: ['cliente', 'CLIENTE_ID'],
    CONDICAO_PAGAMENTO_CLIENTE: ['cliente', 'CLIENTE_ID'],
    FORNECEDOR: ['fornecedor', 'FORNECEDOR_ID'],
    CONDICAO_PAGAMENTO: ['forma_pagamento', 'FORMA_PAGAMENTO_ID'],
    TIPO_RECEBIMENTO: ['tipo_recebimento', 'TIPO_RECEBIMENTO_ID'],
    STATUS: ['status', 'STATUS_ID'],
    TIPO_PEDIDO: ['tipo_pedido', 'TIPO_PEDIDO_ID'],
};
/** Tipo da tela de vínculos (vinculos.js) → objeto da fila. */
const OBJETO_DO_TIPO = { cliente: 'CLIENTE', fornecedor: 'FORNECEDOR', forma_pagamento: 'CONDICAO_PAGAMENTO', tipo_recebimento: 'TIPO_RECEBIMENTO', status: 'STATUS', tipo_pedido: 'TIPO_PEDIDO', produto: 'PRODUTO' };

const ids = (lista) => [...new Set((Array.isArray(lista) ? lista : [lista]).map(Number).filter((x) => x > 0))];
const INSERIR = () => `INSERT INTO ${B('principal')}.pendencias_integracao
    (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)`;
const DUPLICADA = 'ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)';
const ATIVAS = "i.INTEGRACAO_MERCOS = 'ATIVO'";
const SITE = "i.SINCRONIZAR_SITE_MERCOS = 'S'";
const PRODUTO_OK = "IFNULL(p.DESTACAR, 'N') <> 'N' AND IFNULL(p.ATIVO, 'S') <> 'N'";

/**
 * SELECT (id, empresa) dos registros `:ids` (ou de todos, com `todos`) que passam na regra do objeto, por empresa
 * ativa (`:empresa` > 0 restringe a uma empresa).
 */
function selecao(objeto, { todos = false } = {}) {
    const filtroEmpresa = '(:empresa = 0 OR i.EMPRESA_ID = :empresa)';
    if (objeto === 'PRODUTO' || objeto === 'FOTO_PRODUTO') {
        return `SELECT p.CODIGO AS id, i.EMPRESA_ID AS empresa FROM ${B('principal')}.integracao_mercos i
            JOIN ${B('publico')}.cad_prod p ON ${todos ? '1 = 1' : 'p.CODIGO IN (:ids)'} AND ${PRODUTO_OK}
            WHERE ${ATIVAS} AND ${SITE} AND IFNULL(i.INTEGRAR_PRODUTOS, 'S') <> 'N' AND ${filtroEmpresa}`;
    }
    if (objeto === 'TABELA_PRECO') {
        return `SELECT t.CODIGO AS id, i.EMPRESA_ID AS empresa FROM ${B('principal')}.integracao_mercos i
            JOIN ${B('publico')}.tab_precos t ON ${todos ? '1 = 1' : 't.CODIGO IN (:ids)'} AND IFNULL(t.SITE, 'N') = 'S'
            WHERE ${ATIVAS} AND ${filtroEmpresa}`;
    }
    const m = MARCADOS[objeto];
    if (!m) throw new Error(`Objeto da Mercos sem regra de fila: ${objeto}`);
    const [tipo, coluna] = m;
    return `SELECT f.${coluna} AS id, i.EMPRESA_ID AS empresa FROM ${B('principal')}.integracao_mercos i
        JOIN ${B('publico')}.${tipo}_mercos_filial f ON f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_MERCOS = 'S' ${todos ? '' : `AND f.${coluna} IN (:ids)`}
        WHERE ${ATIVAS} AND ${SITE} AND ${filtroEmpresa}`;
}

/** Linhas afetadas: num INSERT o Sequelize devolve [insertId, affectedRows]. */
const afetadas = (r) => (Array.isArray(r) ? Number(typeof r[1] === 'number' ? r[1] : r[0] && r[0].affectedRows) || 0 : 0);

async function inserirSelecao(objeto, sel, replacements, { valor = '', transaction = null } = {}) {
    const r = await executar(`${INSERIR()} SELECT DISTINCT x.id, :objeto, 'MERCOS', NOW(), x.empresa, :prioridade, :valor, 0, ''
        FROM (${sel}) x ${DUPLICADA}`, { ...replacements, objeto, prioridade: PRIORIDADES[objeto], valor: String(valor || '').slice(0, 20) }, transaction);
    return afetadas(r);
}

async function semFalha(rotulo, trabalho) {
    try {
        return await trabalho();
    } catch (erro) {
        const codigo = erro && erro.original ? erro.original.code : '';
        if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(codigo)) return 0; // base sem a integração
        console.error(`[mercos] pendências (${rotulo}): não gravadas`, erro && erro.message);
        return 0;
    }
}

/** Pendências do cadastro gravado (um ou vários códigos). Devolve quantas linhas entraram/renovaram. */
async function aoGravar(objeto, lista, { transaction = null, valor = '' } = {}) {
    const codigos = ids(lista);
    if (!codigos.length) return 0;
    return semFalha(`${objeto} ${codigos.slice(0, 5).join(',')}`, () => inserirSelecao(objeto, selecao(objeto), { ids: codigos, empresa: 0 }, { valor, transaction }));
}

/** Objetos com o código da Mercos por empresa (codigos.js). */
const POR_EMPRESA = ['TABELA_PRECO', 'GRUPO_PRODUTO', 'SUBGRUPO_PRODUTO'];

/**
 * Códigos do registro na Mercos, por empresa ativa: [{ id, empresa, mercos }]. Ler ANTES de excluir.
 * PRODUTO: um por unidade (produto_mercos_ids); TABELA_PRECO, GRUPO_PRODUTO e SUBGRUPO_PRODUTO: o código de cada
 * empresa ativa (mercos_codigo_empresa, ou o do desktop quando a base usa uma conta só — codigos.js).
 */
async function codigosNaMercos(objeto, lista, { transaction = null } = {}) {
    const codigos = ids(lista);
    if (!codigos.length) return [];
    return semFalha(`códigos ${objeto}`, async () => {
        let sql;
        if (POR_EMPRESA.includes(objeto)) {
            const cod = require('./codigos');
            const empresas = await consultar(`SELECT DISTINCT i.EMPRESA_ID AS e FROM ${B('principal')}.integracao_mercos i WHERE ${ATIVAS}`, {}, transaction);
            const r = [];
            for (const { e } of empresas) {
                for (const id of codigos) {
                    const m = Number(await cod.codigo(Number(e), objeto, id, { transaction })) || 0;
                    if (m > 0) r.push({ id, empresa: Number(e), mercos: m });
                }
            }
            return r;
        } else {
            const [tipo, coluna] = objeto === 'PRODUTO' ? ['produto', 'PRODUTO_ID'] : MARCADOS[objeto] || [];
            if (!tipo) return [];
            sql = `SELECT v.${coluna} AS id, v.EMPRESA_ID AS empresa, v.MERCOS_ID AS mercos FROM ${B('publico')}.${tipo}_mercos_ids v
                JOIN ${B('principal')}.integracao_mercos i ON i.EMPRESA_ID = v.EMPRESA_ID AND ${ATIVAS}
                WHERE v.${coluna} IN (:ids) AND IFNULL(v.MERCOS_ID, 0) > 0`;
        }
        return (await consultar(sql, { ids: codigos }, transaction))
            .map((l) => ({ id: Number(l.id), empresa: Number(l.empresa), mercos: Number(l.mercos) }))
            .filter((l) => l.mercos > 0);
    }).then((r) => r || []);
}

/** Pendências de exclusão: uma por código da Mercos, na empresa dona do código. */
async function aoExcluir(objeto, codigos, { transaction = null } = {}) {
    const lista = (codigos || []).filter((c) => c && c.mercos > 0 && c.empresa > 0 && c.id > 0);
    if (!lista.length) return 0;
    return semFalha(`exclusão ${objeto}`, async () => {
        const valores = lista.flatMap((c) => [c.id, objeto, c.empresa, PRIORIDADES[objeto], String(c.mercos)]);
        return afetadas(await executar(`${INSERIR()} VALUES ${lista.map(() => "(?, ?, 'MERCOS', NOW(), ?, ?, ?, 0, '')").join(', ')} ${DUPLICADA}`, valores, transaction));
    });
}

/**
 * Cliente gravado: CLIENTE sempre; TABELA_PRECO_CLIENTE / CONDICAO_PAGAMENTO_CLIENTE quando as listas mudaram;
 * VENDEDOR_USUARIO_CLIENTE quando o vendedor mudou (VALOR = código na Mercos do vendedor anterior), como
 * CADCLIENTES.pas (btnGravar).
 */
async function aoGravarCliente(codigo, { tabelas = false, formas = false, vendedorAnterior = null, vendedorNovo = null, transaction = null } = {}) {
    let total = await aoGravar('CLIENTE', codigo, { transaction });
    if (tabelas) total += await aoGravar('TABELA_PRECO_CLIENTE', codigo, { transaction });
    if (formas) total += await aoGravar('CONDICAO_PAGAMENTO_CLIENTE', codigo, { transaction });
    if (vendedorAnterior !== null && Number(vendedorAnterior || 0) !== Number(vendedorNovo || 0)) {
        // VALOR = código da Mercos do vendedor anterior NA EMPRESA (cada conta tem o seu número do usuário): uma
        // pendência por empresa ativa, com o código dela (codigos.js)
        const lista = ids(codigo);
        const empresas = lista.length ? await semFalha('empresas do vendedor anterior', () => consultar(`SELECT DISTINCT i.EMPRESA_ID AS e
            FROM ${B('principal')}.integracao_mercos i WHERE ${ATIVAS}`, {}, transaction)) : [];
        for (const { e } of empresas || []) {
            const anterior = Number(vendedorAnterior) > 0
                ? await semFalha('vendedor anterior', async () => Number(await require('./codigos').codigo(Number(e), 'COLABORADOR', Number(vendedorAnterior), { transaction })) || 0)
                : 0;
            total += await semFalha(`VENDEDOR_USUARIO_CLIENTE ${lista.slice(0, 5).join(',')}`, () => inserirSelecao('VENDEDOR_USUARIO_CLIENTE', selecao('VENDEDOR_USUARIO_CLIENTE'),
                { ids: lista, empresa: Number(e) }, { valor: anterior > 0 ? String(anterior) : '', transaction })) || 0;
        }
    }
    return total;
}

/**
 * Pedido gravado no SAX Web ou no aplicativo: se veio da Mercos (pedido_mercos), a alteração entra na fila da empresa
 * que o importou (sem o controle da importação, a empresa do pedido), com "Enviar à Mercos as alterações do pedido".
 */
async function aoAlterarPedido(codigo, { transaction = null } = {}) {
    const lista = ids(codigo);
    if (!lista.length) return 0;
    return semFalha(`alteração do pedido ${lista.join(',')}`, () => inserirSelecao('ALTERACAO_PEDIDO_VENDA', `SELECT o.CODIGO AS id, i.EMPRESA_ID AS empresa
        FROM ${B('principal')}.cad_orca o
        JOIN ${B('principal')}.pedido_mercos m ON m.PEDIDO_SAX_ID = o.CODIGO
        JOIN ${B('principal')}.integracao_mercos i ON ${ATIVAS} AND IFNULL(i.INTEGRAR_ATUALIZACAO_PEDIDO, 'N') = 'S'
         AND i.EMPRESA_ID = COALESCE((SELECT c.EMPRESA_ID FROM ${B('principal')}.pedido_mercos_importacao c WHERE c.PEDIDO_ID = o.CODIGO ORDER BY c.ID DESC LIMIT 1), o.FILIAL)
        WHERE o.CODIGO IN (:ids) AND IFNULL(o.MERCOS, 'N') = 'S' AND IFNULL(o.COD_EXTERNO, 0) > 0 AND IFNULL(o.SITUACAO, '') <> 'CA'`, { ids: lista }, { transaction }));
}

/** Marca "Enviar à Mercos" ligada em Mais ações > Mercos: o registro entra na fila da empresa (melhoria da web). */
async function aoMarcarVinculo(tipo, id) {
    const objeto = OBJETO_DO_TIPO[tipo];
    if (!objeto) return 0;
    return aoGravar(objeto, id);
}

// ------------------------------------------------------------------------------------------------ cargas iniciais

const CARGAS = {
    clientes: { rotulo: 'Clientes', objetos: ['CLIENTE', 'TABELA_PRECO_CLIENTE', 'CONDICAO_PAGAMENTO_CLIENTE'] },
    produtos: { rotulo: 'Produtos', objetos: ['PRODUTO', 'FOTO_PRODUTO'] },
    estoques: { rotulo: 'Estoques', objetos: ['ESTOQUE_PRODUTO'] },
    precos: { rotulo: 'Preços', objetos: ['PRECO_PRODUTO'] },
    auxiliares: { rotulo: 'Cadastros auxiliares', objetos: ['FORNECEDOR', 'TABELA_PRECO', 'TIPO_RECEBIMENTO', 'CONDICAO_PAGAMENTO', 'GRUPO_PRODUTO', 'SUBGRUPO_PRODUTO', 'TIPO_PEDIDO', 'STATUS'] },
};

/** SELECT (id, empresa) dos objetos que só existem na carga. */
function selecaoCarga(objeto) {
    const empresa = 'i.EMPRESA_ID = :empresa';
    if (objeto === 'ESTOQUE_PRODUTO') {
        // uma linha de prod_setor por produto, num setor da integração: o envio soma o saldo dos setores (etapa 3)
        return `SELECT MIN(ps.CODIGO) AS id, i.EMPRESA_ID AS empresa FROM ${B('principal')}.integracao_mercos i
            JOIN ${B('principal')}.mercos_setor_estoque s ON s.INTEGRACAO_MERCOS_ID = i.ID
            JOIN ${B('principal')}.prod_setor ps ON ps.SETOR = s.SETOR_ESTOQUE_ID
            JOIN ${B('publico')}.cad_prod p ON p.CODIGO = ps.PRODUTO AND ${PRODUTO_OK}
            WHERE ${ATIVAS} AND ${SITE} AND IFNULL(i.INTEGRAR_ESTOQUE_PRODUTO, 'S') <> 'N' AND ${empresa}
            GROUP BY ps.PRODUTO, i.EMPRESA_ID`;
    }
    if (objeto === 'PRECO_PRODUTO') {
        return `SELECT p.CODIGO AS id, i.EMPRESA_ID AS empresa FROM ${B('principal')}.integracao_mercos i
            JOIN ${B('publico')}.cad_prod p ON ${PRODUTO_OK}
            WHERE ${ATIVAS} AND ${SITE} AND ${empresa}
              AND EXISTS (SELECT 1 FROM ${B('publico')}.tab_precos t WHERE IFNULL(t.SITE, 'N') = 'S')`;
    }
    if (objeto === 'FOTO_PRODUTO') {
        // só os produtos com foto (o envio manda só as fotos que ainda não foram)
        return `SELECT x.id, x.empresa FROM (${selecao('PRODUTO', { todos: true })}) x
            WHERE EXISTS (SELECT 1 FROM ${B('publico')}.fotos_prod f WHERE f.PRODUTO = x.id)`;
    }
    if (objeto === 'GRUPO_PRODUTO') {
        return `SELECT g.CODIGO AS id, i.EMPRESA_ID AS empresa FROM ${B('principal')}.integracao_mercos i
            JOIN ${B('publico')}.cad_pgru g ON IFNULL(g.NO_SITE, 'N') = 'S' WHERE ${ATIVAS} AND ${empresa}`;
    }
    if (objeto === 'SUBGRUPO_PRODUTO') {
        return `SELECT s.ID AS id, i.EMPRESA_ID AS empresa FROM ${B('principal')}.integracao_mercos i
            JOIN ${B('publico')}.subgrupos s ON IFNULL(s.NO_SITE, 'N') = 'S' WHERE ${ATIVAS} AND ${empresa}`;
    }
    return selecao(objeto, { todos: true });
}

/** Carga inicial de uma empresa. Devolve { tipo, rotulo, objetos: { OBJETO: quantidade }, total }. */
async function carga(empresaId, tipo) {
    const c = CARGAS[tipo];
    if (!c) throw Object.assign(new Error('Carga desconhecida.'), { status: 422 });
    const objetos = {};
    let total = 0;
    for (const objeto of c.objetos) {
        const sel = selecaoCarga(objeto);
        const repl = { empresa: Number(empresaId) };
        // conta os registros (a renovação de uma pendência que já estava na fila conta 2 no MySQL)
        const [{ n }] = await consultar(`SELECT COUNT(DISTINCT x.id) AS n FROM (${sel}) x`, repl);
        if (Number(n) > 0) await inserirSelecao(objeto, sel, repl);
        objetos[objeto] = Number(n) || 0;
        total += objetos[objeto];
    }
    return { tipo, rotulo: c.rotulo, objetos, total };
}

module.exports = {
    PRIORIDADES, MARCADOS, OBJETO_DO_TIPO, CARGAS, selecao, selecaoCarga, aoGravar, aoGravarCliente, aoExcluir, codigosNaMercos, aoMarcarVinculo, aoAlterarPedido, carga,
};
