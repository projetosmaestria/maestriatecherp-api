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
    1037: '1037 - Horários de trabalho', 1038: '1038 - Ajuste de empenho',
};
// Nome de cada função no catálogo (permissoes_funcoes) e o que ela libera, para a mensagem
const FUNCOES = {
    '400.06': ['Alterar Recurso', 'alterar o recurso da operação'],
    '400.07': ['Alterar Célula', 'alterar a célula de trabalho da operação'],
    '400.09': ['Excluir Entradas/Apontamentos/Pausas', 'excluir entradas, apontamentos e pausas'],
    '400.10': ['Iniciar/Finalizar', 'iniciar e finalizar apontamentos'],
    '400.12': ['Visualiza todas as produções', 'ver as ordens de produção de todos os usuários e escolher outro responsável pela produção'],
    '424.02': ['Inserir', 'criar ordens de produção'],
    '424.03': ['Alterar', 'alterar ordens de produção'],
    '424.05': ['Separar Estoque', 'separar e transferir estoque para a produção'],
    '424.06': ['Encerrar', 'encerrar ordens de produção'],
    '424.11': ['Excluir', 'excluir ordens de produção'],
    // Ordens de produção (PPCP > Ordens de produção): consulta, relatório, estorno e etiquetas
    '400.01': ['Consultar', 'consultar as operações e os apontamentos de produção'],
    '400.03': ['Imprimir', 'imprimir os relatórios e exportar a lista de operações'],
    '400.08': ['Imprimir Etiquetas', 'imprimir etiquetas da produção'],
    '424.01': ['Consultar', 'consultar ordens de produção'],
    '424.04': ['Relatórios', 'emitir o relatório da ordem de produção'],
    '424.07': ['Estornar', 'estornar o encerramento de ordens de produção'],
    '424.08': ['Encerramento Parcial', 'fazer o encerramento parcial de ordens de produção'],
    '424.09': ['Estornar Encerramento Parcial', 'estornar o encerramento parcial'],
    '424.10': ['Reimprimir Relatórios', 'reimprimir o relatório de uma ordem de produção já impresso'],
    '703.01': ['Imprimir', 'imprimir mais etiquetas que a quantidade da produção'],
    '1007.02': ['Novo', 'cadastrar roteiros de produção'],
    '1007.03': ['Alterar', 'alterar roteiros de produção'],
    '1007.04': ['Excluir', 'excluir roteiros de produção'],
    '1008.02': ['Novo', 'cadastrar motivos de perda'],
    '1008.03': ['Alterar', 'alterar motivos de perda'],
    '1008.04': ['Excluir', 'excluir motivos de perda'],
    // Cadastros auxiliares (controllers/ppcp/cadastros): no desktop .02 Inserir, .03 Alterar, .04 Excluir
    ...Object.fromEntries([['427', 'máquinas'], ['428', 'ferramentas'], ['429', 'conjuntos'], ['430', 'recursos'], ['431', 'células de trabalho']]
        .flatMap(([item, objeto]) => [[`${item}.02`, ['Inserir', `cadastrar ${objeto}`]], [`${item}.03`, ['Alterar', `alterar ${objeto}`]], [`${item}.04`, ['Excluir', `excluir ${objeto}`]]])),
    '1009.02': ['Novo', 'cadastrar operadores'],
    '1009.03': ['Alterar', 'alterar operadores'],
    '1009.04': ['Excluir', 'excluir operadores'],
    '1037.02': ['Novo', 'cadastrar horários de trabalho'],
    '1037.03': ['Alterar', 'alterar horários de trabalho'],
    '1037.04': ['Excluir', 'excluir horários de trabalho'],
    '009.02': ['Novo', 'cadastrar os produtos novos da planilha'],
    '009.03': ['Alterar', 'alterar a estrutura (composição) e o roteiro dos produtos já cadastrados'],
    // PPCP > Previsão de carregamento (grupo Producao)
    '1028.01': ['Consultar', 'consultar a previsão de carregamento'],
    '1028.02': ['Checklist de carregamento', 'gerar o checklist de carregamento'],
    '1028.03': ['Relatórios', 'exportar a previsão de carregamento'],
    // PPCP > Ajuste de empenho (grupo Cadastro, ao lado da 424 - Ordem de Produção)
    '1038.01': ['Consultar', 'consultar o ajuste de empenho das ordens de produção'],
    '1038.02': ['Gravar o ajuste', 'gravar o ajuste de empenho (utilizado, perdido, setor e lotes dos componentes)'],
    '1038.03': ['Incluir, trocar e excluir componente', 'incluir, trocar ou excluir componentes do empenho da ordem de produção'],
    '1038.04': ['Registrar perdas', 'registrar ou remover perdas no ajuste de empenho'],
    '1038.05': ['Relatórios', 'emitir o relatório do ajuste de empenho'],
    // PPCP > Retrabalhos (grupo Producao, depois da 1028; docs/retrabalhos/decisoes.md)
    '1048.01': ['Consultar', 'consultar os retrabalhos'],
    '1048.02': ['Novo', 'registrar retrabalhos e cadastrar classificações de retrabalho'],
    '1048.03': ['Alterar', 'alterar retrabalhos e classificações de retrabalho'],
    '1048.04': ['Excluir', 'excluir retrabalhos e classificações de retrabalho'],
    '1048.05': ['Relatórios', 'exportar os retrabalhos e ver a análise'],
    '1048.06': ['Gerar OP de retrabalho', 'gerar a ordem de produção de retrabalho'],
    '1048.07': ['Importar planilha', 'importar a planilha de retrabalhos'],
    '1048.08': ['Alterar situação', 'alterar a situação dos retrabalhos'],
    '1048.09': ['Termo de entrega', 'gerar e enviar o termo de entrega dos retrabalhos'],
    '1048.10': ['Lançar despesas', 'lançar, alterar e excluir as despesas dos retrabalhos'],
    '1048.11': ['Aprovar despesas e gerar financeiro', 'aprovar as despesas dos retrabalhos e gerar o título no Contas a pagar'],
};
// Funções de fora do módulo PPCP usadas por estas rotas: caminho completo do item
const FORA_DO_PPCP = { '703': 'Aba PPCP &gt; Producao &gt; 703 - Imprimir quantidade superior de etiquetas', '1028': 'Aba PPCP &gt; Producao &gt; 1028 - Previsão de carregamento', '1048': 'Aba PPCP &gt; Producao &gt; 1048 - Retrabalhos', '009': 'Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba PPCP &gt; Cadastro';

function mensagem(codigo) {
    const [item] = codigo.split('.');
    const [funcao, acao] = FUNCOES[codigo] || ['', 'fazer esta operação'];
    return `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${FORA_DO_PPCP[item] ? CAMINHO.replace(/Aba PPCP.*$/, FORA_DO_PPCP[item]) : `${CAMINHO} &gt; ${ITENS[item] || item}`} &gt; Marcar ${funcao || 'a função'} (${codigo})</small>`;
}

// Aceita um código ou uma lista (basta ter um deles; a mensagem cita o primeiro), ex.: a lista de OPs usada pela busca
// de OP do Ajuste de empenho vale com 424.01 ou 1038.01
function exigir(codigo) {
    const codigos = Array.isArray(codigo) ? codigo : [codigo];
    return async (req, res, next) => {
        try {
            for (const c of codigos) if (await helper.verificarPermissao(c, req.userId)) return next();
            return res.status(403).json({ success: false, message: mensagem(codigos[0]) });
        } catch (erro) {
            console.error('Erro ao conferir permissão do PPCP:', erro);
            return res.status(500).json({ success: false, message: 'Não foi possível conferir a permissão agora.' });
        }
    };
}

module.exports = { exigir, mensagem };
