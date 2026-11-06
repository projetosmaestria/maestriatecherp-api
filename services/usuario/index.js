const { QueryTypes } = require('sequelize');
const dbPublico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const roteiro = require('../ppcp/roteiro');

/*
 * Usuário do sistema = registro de cad_vend (colaborador/vendedor). Ponto único para ler os dados do usuário logado
 * que moram no cadastro dele; as regras que dependem do usuário (célula, filiais, supervisor...) são lidas daqui.
 *
 *   await usuario.celulaTrabalho(req)   { id, nome } da célula do usuário (cad_vend.CELULA_TRAB_ID) ou null
 *
 * O login "Acesso restrito" entra com o colaborador 1 (req.userId = 1): vale a célula do cad_vend de código 1.
 * Antes do script scripts_banco/script_celula_usuario.sql a coluna não existe: retorna null, sem erro.
 */

async function celulaTrabalho(req) {
    if (!req || !Number(req.userId)) return null;
    const publico = bancoEmpresa.banco('publico');
    if (!(await roteiro.temColuna(`${publico}.cad_vend`, 'CELULA_TRAB_ID'))) return null;
    const [linha] = await dbPublico.query(
        `SELECT v.CELULA_TRAB_ID id, TRIM(c.NOME) nome
         FROM ${publico}.cad_vend v
         LEFT JOIN ${bancoEmpresa.banco('producao')}.celulas_trab c ON c.CODIGO = v.CELULA_TRAB_ID
         WHERE v.CODIGO = :codigo`,
        { replacements: { codigo: Number(req.userId) }, type: QueryTypes.SELECT }
    );
    const id = linha ? Number(linha.id) : 0;
    return id > 0 ? { id, nome: linha.nome || null } : null;
}

module.exports = { celulaTrabalho };
