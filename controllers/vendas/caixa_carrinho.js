const service = require('../../services/vendas/caixa_carrinho');

module.exports.listar = async function (req, res) {
    try {
        const params = { ...req.query, ...req.params };
        const resultado = await service.listar(params);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.listar:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao consultar caixas/carrinhos." });
    }
};

module.exports.obterPorId = async function (req, res) {
    try {
        const id = req.params.id;
        const resultado = await service.obterPorId(id);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.obterPorId:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao consultar caixa/carrinho." });
    }
};

module.exports.buscarPorCodigo = async function (req, res) {
    try {
        const codigo = req.params.codigo || req.query.codigo;
        const empresaId = req.query.empresa_id;
        const resultado = await service.buscarPorCodigo(codigo, empresaId);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.buscarPorCodigo:", erro);
        res.status(404).json({ error: true, message: erro.message || "Caixa/carrinho não encontrado." });
    }
};

module.exports.criar = async function (req, res) {
    try {
        const dados = req.body;
        const resultado = await service.criar(dados);
        res.status(201).json(resultado);
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.criar:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao cadastrar caixa/carrinho." });
    }
};

module.exports.atualizar = async function (req, res) {
    try {
        const id = req.params.id;
        const dados = req.body;
        const resultado = await service.atualizar(id, dados);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.atualizar:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao atualizar caixa/carrinho." });
    }
};

module.exports.remover = async function (req, res) {
    try {
        const id = req.params.id;
        const resultado = await service.remover(id);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.remover:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao remover caixa/carrinho." });
    }
};

module.exports.obterEmUsoUsuario = async function (req, res) {
    try {
        const usuarioId = req.query.usuario_id || req.userId;
        const empresaId = req.query.empresa_id;
        const resultado = await service.obterEmUsoUsuario(usuarioId, empresaId);
        res.json({
            success: true,
            data: resultado
        });
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.obterEmUsoUsuario:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao consultar caixa do usuário." });
    }
};

module.exports.vincular = async function (req, res) {
    try {
        const dados = req.body;
        const usuarioId = req.userId || dados.usuario_id;
        const resultado = await service.vincular(dados, usuarioId);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.vincular:", erro);
        res.status(400).json({ error: true, message: erro.message || "Erro ao vincular caixa/carrinho." });
    }
};

module.exports.desvincular = async function (req, res) {
    try {
        const { caixa_id, usuario_id } = req.body;
        const usuarioId = req.userId || usuario_id;
        const resultado = await service.desvincular(caixa_id, usuarioId);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.desvincular:", erro);
        res.status(400).json({ error: true, message: erro.message || "Erro ao desvincular caixa/carrinho." });
    }
};

module.exports.obterHistorico = async function (req, res) {
    try {
        const id = req.params.id;
        const resultado = await service.obterHistorico(id);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.obterHistorico:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao consultar histórico do caixa/carrinho." });
    }
};
