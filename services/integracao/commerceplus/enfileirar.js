const { QueryTypes } = require('sequelize');

/*
 * Commerceplus — cadastro do produto na fila quando ele (ou a foto, ou a grade dele) é gravado na web. Só as empresas
 * processadas pelo SAX Web com "Enviar o cadastro dos produtos" ligado e o produto marcado: as do desktop seguem como
 * estão. A loja só inclui produto novo; o que já existe tem o preço e o estoque atualizados (catalogo.js).
 * Falha aqui nunca impede a gravação do cadastro: só vai para o console.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);

async function executar(onde, id, rotulo) {
    try {
        const [r] = await db().query(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
            SELECT DISTINCT p.CODIGO, 'PRODUTO', 'COMMERCEPLUS', NOW(), i.EMPRESA_ID, 5, '', 0, ''
              FROM ${B('principal')}.integracao_commerceplus i
              JOIN ${B('publico')}.produto_commerceplus_filial f ON f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_COMMERCEPLUS = 'S'
              JOIN ${B('publico')}.cad_prod p ON p.CODIGO = f.PRODUTO_ID
             WHERE i.ATIVO = 'S' AND i.PROCESSADO_POR = 'WEB' AND IFNULL(i.INTEGRAR_PRODUTO, 'S') <> 'N' AND ${onde}
            ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { replacements: { id: Number(id) || 0 }, type: QueryTypes.RAW });
        return Number(r && r.affectedRows) || 0;
    } catch (erro) {
        // Base sem o script da integração: a integração não existe nela
        if (!/doesn't exist|Unknown column/i.test(String(erro.message))) console.error(`[commerceplus] fila do cadastro (${rotulo}):`, erro.message);
        return 0;
    }
}

const produto = (codigo) => executar('p.CODIGO = :id', codigo, `produto ${codigo}`);
const grade = (codigo) => executar('p.GRADE = :id', codigo, `grade ${codigo}`);

module.exports = { produto, grade };
