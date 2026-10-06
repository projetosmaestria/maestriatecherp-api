const service = require('../../services/parametro/empresa_parametros');

module.exports.obter = async function (req, res) {
    try {
        const empresaId = req.params.empresa_id || req.query.empresa_id;
        const resultado = await service.obterPorEmpresa(empresaId);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller empresa_parametros.obter:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao consultar parâmetros da empresa." });
    }
};

module.exports.salvar = async function (req, res) {
    try {
        const dados = req.body;
        const resultado = await service.salvar(dados);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller empresa_parametros.salvar:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao salvar parâmetros da empresa." });
    }
};
