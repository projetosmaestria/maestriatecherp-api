const Dashboard = require('../../services/financeiro/dashboard_competencia');
const erroBanco = require('../../utils/erro_banco');

function responderErro(res, error) {
    if (error instanceof Dashboard.ErroParametro) {
        return res.status(400).json({ success: false, message: error.message });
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

// GET /dashboard_competence?mes=&ano= — um mês (dashboard de competência e DRE)
module.exports.index = async function (req, res) {
    try {
        const filtros = Dashboard.lerFiltros(req.query);
        const [{ mes, ...dados }] = await Dashboard.calcular(filtros, { supervisor: req.supervisor, userId: req.userId });
        res.json({ success: true, data: dados });
    } catch (error) {
        responderErro(res, error);
    }
};

// GET /dashboard_competence/anual?ano=&meses= — todos os meses em uma requisição (dashboard anual)
module.exports.anual = async function (req, res) {
    try {
        const filtros = Dashboard.lerFiltros(req.query, { anual: true });
        const meses = await Dashboard.calcular(filtros, { supervisor: req.supervisor, userId: req.userId });
        res.json({ success: true, data: { ano: filtros.ano, meses } });
    } catch (error) {
        responderErro(res, error);
    }
};
