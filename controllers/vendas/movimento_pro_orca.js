const service = require('../../services/vendas/movimento_pro_orca');

module.exports.list = async function (req, res) {
    try {
        const params = { ...req.query, ...req.params };
        const movimentos = await service.list(params);
        res.json(movimentos);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.list:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao consultar movimentos de separação." });
    }
};

module.exports.salvarSeparacao = async function (req, res) {
    try {
        const dados = req.body;
        const usuarioId = req.userId || dados.separacao_usuario_id || 0;
        const resultado = await service.salvarSeparacao(dados, usuarioId);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.salvarSeparacao:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao gravar separação dos produtos." });
    }
};

module.exports.listarPendentes = async function (req, res) {
    try {
        const resultado = await service.listarPendentes(req.query);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.listarPendentes:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao listar separações pendentes." });
    }
};

module.exports.obterItens = async function (req, res) {
    try {
        const { orcamento_id, sequencia } = req.params;
        const itens = await service.obterItensSeparacao(orcamento_id, sequencia);
        res.json(itens);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.obterItens:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao obter itens da separação." });
    }
};

module.exports.salvarSeparacaoEfetiva = async function (req, res) {
    try {
        const dados = req.body;
        const usuarioId = req.userId || 0;
        const resultado = await service.salvarSeparacaoEfetiva(dados, usuarioId);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.salvarSeparacaoEfetiva:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao salvar separação efetiva." });
    }
};

