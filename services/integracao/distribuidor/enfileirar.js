const { QueryTypes } = require('sequelize');

/*
 * API Distribuidor — produto na fila quando ele é gravado na web. Só as empresas processadas pelo SAX Web com "Enviar
 * produtos" ligado e o produto com vínculo na empresa (Produtos > Mais ações > API Distribuidor). O envio (produtos.js) leva
 * nome, situação, preço e estoque juntos: qualquer mudança vira uma pendência PRODUTO só. O preço e o estoque entram pelos
 * ganchos de services/precos/extensoes.js e services/estoque/integracoes.js.
 * Falha aqui nunca impede a gravação do cadastro: só vai para o console.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);

/** SQL que põe na fila os produtos com vínculo nas empresas que enviam. onde: condição sobre i (integração), v (vínculo) e p (cad_prod). */
function sqlFila(onde, bancos = { principal: B('principal'), publico: B('publico') }) {
    return `INSERT INTO ${bancos.principal}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        SELECT DISTINCT p.CODIGO, 'PRODUTO', 'DISTRIBUIDOR', NOW(), i.EMPRESA_ID, 1, '', 0, ''
          FROM ${bancos.principal}.integracao_distribuidor i
          JOIN ${bancos.publico}.produto_distribuidor v ON v.EMPRESA_ID = i.EMPRESA_ID
          JOIN ${bancos.publico}.cad_prod p ON p.CODIGO = v.PRODUTO_ID
         WHERE i.ATIVO = 'S' AND i.PROCESSADO_POR = 'WEB' AND i.INTEGRAR_PRODUTO = 'S' AND ${onde}
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`;
}

async function produto(codigo) {
    try {
        const [r] = await db().query(sqlFila('p.CODIGO = :id'), { replacements: { id: Number(codigo) || 0 }, type: QueryTypes.RAW });
        return Number(r && r.affectedRows) || 0;
    } catch (erro) {
        // Base sem o script da integração: a integração não existe nela
        if (!/doesn't exist|Unknown column/i.test(String(erro.message))) console.error(`[distribuidor] fila do produto ${codigo}:`, erro.message);
        return 0;
    }
}

module.exports = { produto, sqlFila };
