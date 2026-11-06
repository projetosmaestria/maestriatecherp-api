const Dashboard = require('../../services/financeiro/dashboard_competencia');
const erroBanco = require('../../utils/erro_banco');
const helper = require('../../utils/helper.util');

/*
 * Dashboard de competência (722), competências anuais (723) e, nas versões anteriores do SAX Web, o DRE Gerencial
 * (149.01), que chamava o mês por aqui. Cada rota aceita a permissão do próprio painel ou a do DRE.
 */
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro';
const PERMISSOES = {
    mes: { codigos: ['722.01', '149.01'], texto: 'Dashboards &gt; 722 - Dashboard Competência &gt; Marcar Acessar (722.01), ou Movimentação &gt; 149 - Análise financeira &gt; Marcar Acessar (149.01)' },
    anual: { codigos: ['723.01', '149.01'], texto: 'Dashboards &gt; 723 - Competências anuais &gt; Marcar Acessar (723.01), ou Movimentação &gt; 149 - Análise financeira &gt; Marcar Acessar (149.01)' },
};

async function barrar(req, res, chave) {
    for (const codigo of PERMISSOES[chave].codigos) {
        if (await helper.verificarPermissao(codigo, req.userId)) return null;
    }
    return res.status(403).json({
        success: false,
        message: `Você não tem permissão para ver este painel.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${PERMISSOES[chave].texto}</small>`,
    });
}

function responderErro(res, error) {
    if (error instanceof Dashboard.ErroParametro) {
        return res.status(400).json({ success: false, message: error.message });
    }
    if (error instanceof Dashboard.ErroAcesso) {
        return res.status(403).json({ success: false, message: error.message });
    }
    if (erroBanco.bancoOcupado(error)) {
        console.error('Erro no dashboard competência: banco ocupado (Operation timeout)');
        return res.status(503).json({ success: false, message: erroBanco.MENSAGEM_OCUPADO });
    }
    console.error('Erro no dashboard competência:', error);
    return res.status(500).json({
        success: false,
        message: 'Erro ao processar dados do dashboard',
        error: error.message,
    });
}

// GET /dashboard_competence?mes=&ano= — um mês
module.exports.index = async function (req, res) {
    if (await barrar(req, res, 'mes')) return;
    try {
        const filtros = Dashboard.lerFiltros(req.query);
        const [{ mes, ...dados }] = await Dashboard.calcular(filtros, req);
        res.json({ success: true, data: dados });
    } catch (error) {
        responderErro(res, error);
    }
};

// GET /dashboard_competence/anual?ano=&meses= — todos os meses em uma requisição (dashboard anual)
module.exports.anual = async function (req, res) {
    if (await barrar(req, res, 'anual')) return;
    try {
        const filtros = Dashboard.lerFiltros(req.query, { anual: true });
        const meses = await Dashboard.calcular(filtros, req);
        res.json({ success: true, data: { ano: filtros.ano, meses } });
    } catch (error) {
        responderErro(res, error);
    }
};
