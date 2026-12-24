const { QueryTypes } = require('sequelize');

/*
 * Wapstore — cadastro e fotos na fila quando o produto, a foto, a grade ou o kit é gravado na web. Só as empresas processadas
 * pelo SAX Web com o envio ligado e o registro marcado (INTEGRAR_WAPSTORE = 'S'): as do desktop seguem como estão.
 * Falha aqui nunca impede a gravação do cadastro: só vai para o console.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);

const FOTO = "IFNULL(i.INTEGRAR_FOTO_PRODUTO, 'S') <> 'N'";
const SELECOES = {
    PRODUTO: { prioridade: 6, ligado: "i.INTEGRAR_PRODUTO = 'S'", de: 'cad_prod' },
    FOTO_PRODUTO: { prioridade: 0, ligado: FOTO, de: 'cad_prod' },
    GRADE: { prioridade: 5, ligado: "IFNULL(i.INTEGRAR_GRADE, 'S') <> 'N'", de: 'grades' },
    FOTO_GRADE: { prioridade: 0, ligado: FOTO, de: 'grades' },
    PADRONIZADO: { prioridade: 9, ligado: "i.INTEGRAR_PADRONIZADO = 'S'", de: 'cad_padr' },
    FOTO_PADRONIZADO: { prioridade: 10, ligado: FOTO, de: 'cad_padr' },
};

/** SQL do INSERT de um objeto (puro, dado o nome dos bancos). */
function sql(objeto, onde, { principal, publico }) {
    const s = SELECOES[objeto];
    return `INSERT INTO ${principal}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        SELECT DISTINCT p.CODIGO, '${objeto}', 'WAPSTORE', NOW(), i.EMPRESA_ID, ${s.prioridade}, CAST(p.CODIGO AS CHAR), 0, ''
          FROM ${principal}.integracao_wapstore i JOIN ${publico}.${s.de} p ON ${onde}
         WHERE i.ATIVO = 'S' AND i.PROCESSADO_POR = 'WEB' AND ${s.ligado} AND p.INTEGRAR_WAPSTORE = 'S'
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`;
}

async function executar(objetos, onde, id, rotulo) {
    let total = 0;
    try {
        for (const objeto of objetos) {
            const [r] = await db().query(sql(objeto, onde, { principal: B('principal'), publico: B('publico') }), { replacements: { id: Number(id) || 0 }, type: QueryTypes.RAW });
            total += Number(r && r.affectedRows) || 0;
        }
    } catch (erro) {
        // Base sem o script da integração: a integração não existe nela
        if (!/doesn't exist|Unknown column/i.test(String(erro.message))) console.error(`[wapstore] fila do cadastro (${rotulo}):`, erro.message);
    }
    return total;
}

/** Cadastro e fotos do produto (as fotos que não mudaram não são enviadas de novo). */
const produto = (codigo) => executar(['PRODUTO', 'FOTO_PRODUTO'], 'p.CODIGO = :id', codigo, `produto ${codigo}`);
/** Cadastro e fotos da grade e o cadastro das variações dela. */
async function grade(codigo) {
    return await executar(['GRADE', 'FOTO_GRADE'], 'p.CODIGO = :id', codigo, `grade ${codigo}`) + await executar(['PRODUTO'], 'p.GRADE = :id', codigo, `variações da grade ${codigo}`);
}

/** Cadastro e fotos do kit. */
const kit = (codigo) => executar(['PADRONIZADO', 'FOTO_PADRONIZADO'], 'p.CODIGO = :id', codigo, `kit ${codigo}`);

module.exports = { produto, grade, kit, sql };
