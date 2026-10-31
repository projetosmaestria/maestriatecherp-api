const helper = require('../utils/helper.util');

/*
 * Permissões das rotas do PPCP (módulo PPCP do desktop, menu "Cadastro"): responde 403 com o caminho de liberação
 * antes de chegar ao controller. Supervisor e acesso restrito passam (helper.verificarPermissao).
 *
 *   router.post('/', verificarjwt, exigir('424.02'), ...)
 */

const ITENS = {
    400: '400 - Lista de Operações', 424: '424 - Ordem de Produção', 427: '427 - Máquinas', 428: '428 - Ferramentas',
    429: '429 - Conjunto', 430: '430 - Recursos', 431: '431 - Células', 1007: '1007 - Roteiros de produção',
    1008: '1008 - Motivos de perda', 1009: '1009 - Operadores', 1010: '1010 - Lotes de produção',
};
// Nome de cada função no catálogo (permissoes_funcoes) e o que ela libera, para a mensagem
const FUNCOES = {
    '400.06': ['Alterar Recurso', 'alterar o recurso da operação'],
    '400.07': ['Alterar Célula', 'alterar a célula de trabalho da operação'],
    '400.09': ['Excluir Entradas/Apontamentos/Pausas', 'excluir entradas, apontamentos e pausas'],
    '400.10': ['Iniciar/Finalizar', 'iniciar e finalizar apontamentos'],
    '424.02': ['Inserir', 'criar ordens de produção'],
    '424.03': ['Alterar', 'alterar ordens de produção'],
    '424.05': ['Separar Estoque', 'separar e transferir estoque para a produção'],
    '424.06': ['Encerrar', 'encerrar ordens de produção'],
    '424.11': ['Excluir', 'excluir ordens de produção'],
    '1007.02': ['Novo', 'cadastrar roteiros de produção'],
    '1007.03': ['Alterar', 'alterar roteiros de produção'],
    '1007.04': ['Excluir', 'excluir roteiros de produção'],
    '1008.02': ['Novo', 'cadastrar motivos de perda'],
    '1008.03': ['Alterar', 'alterar motivos de perda'],
    '1008.04': ['Excluir', 'excluir motivos de perda'],
    '009.03': ['Alterar', 'alterar a estrutura (composição) do produto'],
};
// Funções de fora do módulo PPCP usadas por estas rotas: caminho completo do item
const FORA_DO_PPCP = { '009': 'Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro' };
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba PPCP &gt; Cadastro';

function mensagem(codigo) {
    const [item] = codigo.split('.');
    const [funcao, acao] = FUNCOES[codigo] || ['', 'fazer esta operação'];
    return `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${FORA_DO_PPCP[item] ? CAMINHO.replace(/Aba PPCP.*$/, FORA_DO_PPCP[item]) : `${CAMINHO} &gt; ${ITENS[item] || item}`} &gt; Marcar ${funcao || 'a função'} (${codigo})</small>`;
}

function exigir(codigo) {
    return async (req, res, next) => {
        try {
            if (await helper.verificarPermissao(codigo, req.userId)) return next();
            return res.status(403).json({ success: false, message: mensagem(codigo) });
        } catch (erro) {
            console.error('Erro ao conferir permissão do PPCP:', erro);
            return res.status(500).json({ success: false, message: 'Não foi possível conferir a permissão agora.' });
        }
    };
}

module.exports = { exigir, mensagem };
