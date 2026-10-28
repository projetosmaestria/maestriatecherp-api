const helper = require("../../utils/helper.util");

module.exports.verificar = async function (req, res) {
    if (req.supervisor === "S") return res.json({ allowed: true });
    
    const tipo = req.params.tipo;
    let codigoPermissao = '';
    let nomeDashboard = '';

    switch (tipo) {
        case 'financeiro': 
            codigoPermissao = '720.01'; 
            nomeDashboard = '720 - Dashboard Financeiro'; 
            break;
        case 'vendedores': 
            codigoPermissao = '721.01'; 
            nomeDashboard = '721 - Dashboard Vendedores'; 
            break;
        case 'competencia': 
            codigoPermissao = '722.01'; 
            nomeDashboard = '722 - Dashboard Competência'; 
            break;
        case 'competencia_anual': 
            codigoPermissao = '723.01'; 
            nomeDashboard = '723 - Dashboard Competência Anual'; 
            break;
        case 'caixa': 
            codigoPermissao = '724.01'; 
            nomeDashboard = '724 - Dashboard Caixa'; 
            break;
        case 'caixa_anual': 
            codigoPermissao = '725.01'; 
            nomeDashboard = '725 - Dashboard Caixa Anual'; 
            break;
        default: 
            return res.status(400).json({ message: "Dashboard inválido." });
    }
    
    const temPermissao = await helper.verificarPermissao(codigoPermissao, req.userId);

    if (!temPermissao) {
        return res.status(403).json({ 
            message: `Você não tem permissão para acessar este dashboard.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Dashboard Gerencial &gt; ${nomeDashboard} &gt; Marcar Visualizar (${codigoPermissao})</small>`
        });
    }
    
    return res.json({ allowed: true });
};
