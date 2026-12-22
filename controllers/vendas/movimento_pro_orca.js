const service = require('../../services/vendas/movimento_pro_orca');
const { ErroEstoque } = require('../../services/estoque/erro');
const helper = require('../../utils/helper.util');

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
        // Separação feita pelo SAX Web (Pedidos, Controle de pedidos e Contratos); o aplicativo usa as rotas *-app
        if (!(await helper.verificarPermissao('019.18', req.userId))) {
            return res.status(403).json({ error: true, message: 'Você não tem permissão para separar produtos de pedidos e contratos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 019 - Contratos (finalizados)/Pedidos &gt; Marcar Separar produtos (019.18)</small>' });
        }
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

module.exports.addToWaitList = async function (req, res) {
    try {
        const usuarioId = req.userId || 0;
        const result = await service.addToWaitList(req.body, usuarioId);
        res.status(201).json(result);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.addToWaitList:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao adicionar à lista de espera de separação." });
    }
};

module.exports.getWaitList = async function (req, res) {
    try {
        const result = await service.getWaitList(req.query);
        res.status(200).json(result);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.getWaitList:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao buscar lista de espera de separação." });
    }
};

module.exports.releaseSeparation = async function (req, res) {
    try {
        const usuarioId = req.userId || 0;
        const result = await service.releaseSeparation(req.body, usuarioId);
        res.status(200).json(result);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.releaseSeparation:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao liberar separação." });
    }
};

module.exports.liberarSeparacao = async function (req, res) {
    try {
        const usuarioId = req.userId || 0;
        const result = await service.liberarSeparacao(req.body, usuarioId);
        res.status(200).json(result);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.liberarSeparacao:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao liberar separação." });
    }
};

module.exports.cancelarLiberacao = async function (req, res) {
    try {
        const usuarioId = req.userId || 0;
        const result = await service.cancelarLiberacao(req.body, usuarioId);
        res.status(200).json(result);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.cancelarLiberacao:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao cancelar liberação da separação." });
    }
};

module.exports.obterHistorico = async function (req, res) {
    try {
        const { orcamento_id, sequencia } = req.params;
        const historico = await service.obterHistorico(orcamento_id, sequencia);
        res.status(200).json(historico);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.obterHistorico:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao consultar histórico da separação." });
    }
};

module.exports.obterProdutosParaSeparacaoApp = async function (req, res) {
    try {
        const { orcamento_id } = req.params;
        const resultado = await service.obterProdutosParaSeparacaoApp(orcamento_id);
        res.status(200).json(resultado);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.obterProdutosParaSeparacaoApp:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao buscar produtos para separação." });
    }
};

module.exports.iniciarSeparacaoApp = async function (req, res) {
    try {
        const usuarioId = req.userId || req.body.usuario_id;
        // 580.06 Assumir a separação de outro colaborador (supervisor e acesso restrito passam)
        const podeAssumir = await helper.verificarPermissao('580.06', usuarioId).catch(() => false);
        const resultado = await service.iniciarSeparacaoApp(req.body, usuarioId, { podeAssumir });
        res.status(200).json(resultado);
    } catch (erro) {
        // Pedido já em separação por outra pessoa: 409 com quem e desde quando (e se o usuário pode assumir)
        if (erro instanceof service.ErroSeparacao) return res.status(erro.status).json({ error: true, message: erro.message, ...erro.dados });
        console.error("Erro no controller movimento_pro_orca.iniciarSeparacaoApp:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao iniciar separação pelo aplicativo." });
    }
};

module.exports.encerrarSeparacaoApp = async function (req, res) {
    try {
        const usuarioId = req.userId || req.body.usuario_id;
        const resultado = await service.encerrarSeparacaoApp(req.body, usuarioId);
        res.status(200).json(resultado);
    } catch (erro) {
        // Lotes da separação recusados pela rotina única de estoque (422 com a lista de problemas)
        if (erro instanceof ErroEstoque) {
            return res.status(erro.status).json({ error: true, message: erro.message, problemas: erro.problemas || [] });
        }
        if (erro instanceof service.ErroSeparacao) return res.status(erro.status).json({ error: true, message: erro.message, ...erro.dados });
        console.error("Erro no controller movimento_pro_orca.encerrarSeparacaoApp:", erro);
        res.status(400).json({ error: true, message: erro.message || "Erro ao encerrar separação pelo aplicativo." });
    }
};

module.exports.salvarProgressoApp = async function (req, res) {
    try {
        const usuarioId = req.userId || req.body.usuario_id;
        const resultado = await service.salvarProgressoSeparacaoApp(req.body, usuarioId);
        res.status(200).json(resultado);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.salvarProgressoApp:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao salvar progresso da separação." });
    }
};

module.exports.obterSeparacaoEmAndamentoUsuario = async function (req, res) {
    try {
        const usuarioId = req.query.usuario_id || req.userId;
        const empresaId = req.query.empresa_id;
        const resultado = await service.obterSeparacaoEmAndamentoUsuario(usuarioId, empresaId);
        res.status(200).json(resultado);
    } catch (erro) {
        console.error("Erro no controller movimento_pro_orca.obterSeparacaoEmAndamentoUsuario:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao verificar separação em andamento." });
    }
};




