const helper = require('../utils/helper.util');

/*
 * Permissões do endereçamento (Compras > Estoque > Endereços, Áreas e Setores de endereçamento), códigos do SAX Web
 * criados por scripts_banco/script_enderecamento.sql e no PERMISSOES.xml do desktop (aba Venda e Faturamento >
 * Estoque, ao lado da 051). Responde 403 com o caminho de liberação; supervisor e acesso restrito passam
 * (helper.verificarPermissao). As consultas (GET) não são barradas: as listas são usadas pelo aplicativo e pelas
 * buscas de outras telas.
 *
 *   router.post('/', verificarjwt, exigir('1040.02'), ...)            na rota
 *   if (!(await permitido(req, res, '1039.06'))) return;               no controller (403 já respondido)
 */

const ITENS = {
    1039: '1039 - Endereços',
    1040: '1040 - Áreas de endereçamento',
    1041: '1041 - Setores de endereçamento',
};
// Nome de cada função no catálogo (permissoes_funcoes) e o que ela libera, para a mensagem
const FUNCOES = {
    '1039.01': ['Consultar', 'consultar os endereços'],
    '1039.02': ['Novo', 'cadastrar endereços'],
    '1039.03': ['Alterar', 'alterar endereços'],
    '1039.04': ['Excluir', 'excluir endereços'],
    '1039.05': ['Relatórios e etiquetas', 'emitir relatórios e etiquetas de endereços'],
    '1039.06': ['Vincular produtos', 'vincular produtos aos endereços e marcar o endereço principal'],
    '1039.07': ['Reposição', 'pedir e finalizar a reposição de produtos nos endereços'],
    '1040.01': ['Consultar', 'consultar as áreas de endereçamento'],
    '1040.02': ['Novo', 'cadastrar áreas de endereçamento'],
    '1040.03': ['Alterar', 'alterar áreas de endereçamento'],
    '1040.04': ['Excluir', 'excluir áreas de endereçamento'],
    '1040.05': ['Relatórios', 'emitir relatórios das áreas de endereçamento'],
    '1041.01': ['Consultar', 'consultar os setores de endereçamento'],
    '1041.02': ['Novo', 'cadastrar setores de endereçamento'],
    '1041.03': ['Alterar', 'alterar setores de endereçamento'],
    '1041.04': ['Excluir', 'excluir setores de endereçamento'],
    '1041.05': ['Relatórios', 'emitir relatórios dos setores de endereçamento'],
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque';

function mensagem(codigo) {
    const [item] = codigo.split('.');
    const [funcao, acao] = FUNCOES[codigo] || ['a função', 'fazer esta operação'];
    return `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${ITENS[item] || item} &gt; Marcar ${funcao} (${codigo})</small>`;
}

/** 403 com a mensagem (com `erro`, que o aplicativo mostra). */
function negar(res, codigo) {
    const texto = mensagem(codigo);
    return res.status(403).json({ success: false, message: texto, erro: texto.replace(/<br>/g, '\n').replace(/<[^>]+>/g, '').replace(/&gt;/g, '>') });
}

/** No controller: true se pode; senão responde 403 e devolve false. */
async function permitido(req, res, codigo) {
    if (await helper.verificarPermissao(codigo, req.userId)) return true;
    negar(res, codigo);
    return false;
}

function exigir(codigo) {
    return async (req, res, next) => {
        try {
            if (await helper.verificarPermissao(codigo, req.userId)) return next();
            return negar(res, codigo);
        } catch (erro) {
            console.error('Erro ao conferir permissão do endereçamento:', erro);
            return res.status(500).json({ success: false, message: 'Não foi possível conferir a permissão agora.' });
        }
    };
}

module.exports = { exigir, permitido, mensagem, negar, ITENS, FUNCOES };
