const { QueryTypes } = require('sequelize');

/*
 * Wapstore — avisos no sino: usuários ativos com a 433.35 (Integrar Objetos Wapstore) e a empresa liberada (usuario_filial),
 * mais os supervisores. Falha aqui só vai para o console.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);

async function avisar(empresa, aviso) {
    try {
        const usuarios = await db().query(`SELECT DISTINCT v.CODIGO AS usuario FROM ${B('publico')}.cad_vend v
            WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
              AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${B('principal')}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = '433.35')
                AND EXISTS (SELECT 1 FROM ${B('principal')}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :empresa)))`,
        { type: QueryTypes.SELECT, replacements: { empresa: Number(empresa) } });
        const notificacao = require('../../../utils/notificacao');
        for (const { usuario } of usuarios) await notificacao.criar(usuario, { link: `param/integracoes/wapstore/${Number(empresa)}`, ...aviso });
        return usuarios.length;
    } catch (erro) {
        console.error(`[wapstore] aviso no sino (empresa ${empresa}):`, erro.message);
        return 0;
    }
}

module.exports = { avisar };
