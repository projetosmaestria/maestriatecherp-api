const { QueryTypes } = require('sequelize');

/*
 * Tray — cadastro e fotos na fila quando o produto, a foto ou a grade é gravada na web. Só as empresas processadas pelo SAX
 * Web com "Enviar o cadastro" (ou "Enviar as fotos") ligado e o registro marcado: as do desktop seguem como estão. A
 * variação sem linha própria vale pela marcação da grade.
 * Falha aqui nunca impede a gravação do cadastro: só vai para o console.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);

const SELECOES = {
    PRODUTO: { prioridade: 7, ligado: "IFNULL(i.INTEGRAR_PRODUTO, 'S') <> 'N'", de: 'cad_prod' },
    FOTO_PRODUTO: { prioridade: 10, ligado: "IFNULL(i.INTEGRAR_FOTO_PRODUTO, 'S') <> 'N'", de: 'cad_prod' },
    GRADE: { prioridade: 5, ligado: "IFNULL(i.INTEGRAR_PRODUTO, 'S') <> 'N'", de: 'grades' },
    FOTO_GRADE: { prioridade: 6, ligado: "IFNULL(i.INTEGRAR_FOTO_PRODUTO, 'S') <> 'N'", de: 'grades' },
};

/** SQL do INSERT de um objeto (puro, dado o nome dos bancos). */
function sql(objeto, onde, { principal, publico }) {
    const s = SELECOES[objeto];
    const marcado = s.de === 'grades'
        ? `JOIN ${publico}.grade_tray_filial g ON g.EMPRESA_ID = i.EMPRESA_ID AND g.INTEGRAR_TRAY = 'S' JOIN ${publico}.grades p ON p.CODIGO = g.GRADE_ID`
        : `JOIN ${publico}.cad_prod p ON ${onde}
              LEFT JOIN ${publico}.produto_tray_filial f ON f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = i.EMPRESA_ID
              LEFT JOIN ${publico}.grade_tray_filial g ON g.GRADE_ID = p.GRADE AND p.GRADE > 0 AND g.EMPRESA_ID = i.EMPRESA_ID`;
    const filtro = s.de === 'grades' ? onde : "IFNULL(f.INTEGRAR_TRAY, IFNULL(g.INTEGRAR_TRAY, 'N')) = 'S'";
    return `INSERT INTO ${principal}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        SELECT DISTINCT p.CODIGO, '${objeto}', 'TRAY', NOW(), i.EMPRESA_ID, ${s.prioridade}, CAST(p.CODIGO AS CHAR), 0, ''
          FROM ${principal}.integracao_tray i ${marcado}
         WHERE i.ATIVO = 'S' AND i.PROCESSADO_POR = 'WEB' AND ${s.ligado} AND ${filtro}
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
        if (!/doesn't exist|Unknown column/i.test(String(erro.message))) console.error(`[tray] fila do cadastro (${rotulo}):`, erro.message);
    }
    return total;
}

/** Cadastro e fotos do produto (as fotos que não mudaram não são enviadas de novo). */
const produto = (codigo) => executar(['PRODUTO', 'FOTO_PRODUTO'], 'p.CODIGO = :id', codigo, `produto ${codigo}`);
/** Cadastro e fotos da grade e o cadastro das variações dela. */
async function grade(codigo) {
    return await executar(['GRADE', 'FOTO_GRADE'], 'p.CODIGO = :id', codigo, `grade ${codigo}`) + await executar(['PRODUTO'], 'p.GRADE = :id', codigo, `variações da grade ${codigo}`);
}

module.exports = { produto, grade, sql };
