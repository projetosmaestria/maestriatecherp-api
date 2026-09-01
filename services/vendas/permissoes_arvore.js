const Op = require('sequelize').Op;
const PermissoesModulo = require('../../models/vendas/permissoes_modulo');
const PermissoesItem = require('../../models/vendas/permissoes_item');
const PermissoesFuncoes = require('../../models/vendas/permissoes_funcoes');

/**
 * Monta a árvore hierárquica de permissões agrupada por módulo.
 * Retorna: [ { id, nome, children: [ { id, nome, tipo, opcao, children, funcoes } ] } ]
 */
module.exports.list = async function () {
    // Busca todos os módulos
    const modulos = await PermissoesModulo.findAll({
        order: [['nome', 'asc']],
        raw: true
    });

    // Busca todos os itens de permissão com hierarquia
    const itens = await PermissoesItem.findAll({
        order: [['item_idx', 'asc'], ['id', 'asc']],
        raw: true
    });

    // Busca todas as funções (permissões concedíveis)
    const funcoes = await PermissoesFuncoes.findAll({
        order: [['item_idx', 'asc']],
        raw: true
    });

    // Agrupa itens por módulo
    const itensPorModulo = {};
    itens.forEach(item => {
        if (!itensPorModulo[item.modulo_id]) {
            itensPorModulo[item.modulo_id] = [];
        }
        itensPorModulo[item.modulo_id].push(item);
    });

    // Agrupa funções por item_codigo (código de 3 dígitos da opção)
    const funcoesPorCodigo = {};
    funcoes.forEach(funcao => {
        if (!funcoesPorCodigo[funcao.item_codigo]) {
            funcoesPorCodigo[funcao.item_codigo] = [];
        }
        funcoesPorCodigo[funcao.item_codigo].push({
            id: funcao.id,
            item_codigo: funcao.item_codigo,
            item_nome: funcao.item_nome,
            item: funcao.item,
            item_numero: funcao.item_numero,
            item_idx: funcao.item_idx,
        });
    });

    // Monta a árvore para cada módulo
    const resultado = modulos.map(modulo => {
        const itensDoModulo = itensPorModulo[modulo.id] || [];
        const children = montarArvore(itensDoModulo, null, funcoesPorCodigo);

        return {
            id: modulo.id,
            nome: modulo.nome,
            children: children
        };
    });

    // Remove módulos vazios (sem itens nem funções)
    const resultadoFiltrado = resultado.filter(m => m.children.length > 0);

    return { data: resultadoFiltrado };
};

/**
 * Monta recursivamente a árvore de itens a partir do pai informado.
 */
function montarArvore(itens, paiId, funcoesPorCodigo) {
    const filhos = itens.filter(item => {
        if (paiId === null) {
            return item.item_pai_id === null || item.item_pai_id === 0;
        }
        return item.item_pai_id === paiId;
    });

    return filhos.map(item => {
        const children = montarArvore(itens, item.id, funcoesPorCodigo);
        const funcoes = funcoesPorCodigo[item.opcao] || [];

        return {
            id: item.id,
            nome: item.nome,
            tipo: item.tipo,
            opcao: item.opcao,
            descricao: item.descricao,
            item_idx: item.item_idx,
            children: children,
            funcoes: funcoes
        };
    });
}
