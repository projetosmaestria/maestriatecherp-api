const service = require('../../services/vendas/caixa_carrinho');
const CaixaCarrinho = require('../../models/vendas/caixa_carrinho');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');

// Cadastros > Colaboradores > Configurar Permissões > 1001 - Caixas / Carrinhos (faixa reservada ao SAX Web).
// Valem para o SAX Web e para o aplicativo; vincular/desvincular (separação) não dependem delas.
const PERMISSAO_NOVO = '1001.02';
const PERMISSAO_ALTERAR = '1001.03';
const PERMISSAO_CONSULTAR = '1001.01';
const PERMISSAO_EXCLUIR = '1001.04';
const PERMISSAO_RELATORIOS = '1001.05';
const PERMISSAO_HISTORICO = '1001.06';
const PERMISSAO_LIBERAR = '1001.07';
const filiais = require('../../utils/filiais_usuario');
const filtrosCaixa = require('./caixa_carrinho_filtros');
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Separação de Pedido &gt; 1001 - Caixas / Carrinhos';

const SITUACOES = { L: 'Livre', U: 'Em uso', M: 'Manutenção', AC: 'Aguardando conferência' };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
    tabela: 'caixa_carrinho',
    entidade: 'Caixa/carrinho',
    rotulos: { empresa_id: 'Empresa', codigo: 'Código / QR Code', nome: 'Nome', situacao: 'Situação', ativo: 'Ativo' },
    ignorar: ['id', 'usuario_atual_id', 'pedido_atual_id', 'data_vinculo'],
};

function semPermissao(res, acao, funcao) {
    return res.status(403).json({
        error: true,
        message: `Você não tem permissão para ${acao} caixas/carrinhos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
    });
}

// Registro no formato do log (situação por extenso)
async function paraLog(id) {
    const caixa = await CaixaCarrinho.findOne({ where: { id }, raw: true });
    if (!caixa) return null;
    return { ...caixa, situacao: SITUACOES[caixa.situacao] || caixa.situacao };
}

// Erros de regra do service trazem o status (422/404/409); os demais são 500
function responderErro(res, erro, mensagem) {
    res.status(erro && erro.status ? erro.status : 500).json({ error: true, message: (erro && erro.message) || mensagem });
}

/**
 * GET /caixa_carrinho — listagem do SAX Web e do aplicativo (texto, empresa_id, situacao, ativo, avancado, somente_total,
 * colunas, ordem, offset, limit). Só empresas liberadas ao usuário. Sem paginação (limit=-1) é a exportação: exige
 * Relatórios (1001.05).
 */
module.exports.listar = async function (req, res) {
    try {
        if (String(req.query.limit) === '-1' && !await helper.verificarPermissao(PERMISSAO_RELATORIOS, req.userId)) {
            return semPermissao(res, 'exportar', 'Relatórios (1001.05)');
        }
        const params = { ...req.query, ...req.params };
        const resultado = await service.listar(params, { req, permitido: await filtrosCaixa.permitido(req) });
        res.json(resultado);
    } catch (erro) {
        if (erro.status) return responderErro(res, erro, "Erro ao consultar caixas/carrinhos.");
        console.error("Erro no controller caixa_carrinho.listar:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao consultar caixas/carrinhos." });
    }
};

/** GET /caixa_carrinho/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res, 'consultar', 'Consultar (1001.01)');
    return filtrosCaixa.catalogo(req, res);
};

/** Caixa de uma empresa liberada ao usuário; a de outra empresa responde como não encontrada (404). */
async function lerLiberado(req, id) {
    const caixa = await service.obterPorId(id);
    if (!caixa || !await filiais.liberada(req, caixa.empresa_id)) {
        const erro = new Error('Caixa/carrinho não encontrado.');
        erro.status = 404;
        throw erro;
    }
    return caixa;
}

module.exports.obterPorId = async function (req, res) {
    try {
        const resultado = await lerLiberado(req, req.params.id);
        res.json(resultado);
    } catch (erro) {
        if (!erro.status) console.error("Erro no controller caixa_carrinho.obterPorId:", erro);
        responderErro(res, erro, "Erro ao consultar caixa/carrinho.");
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
    if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (1001.02)');
    try {
        const empresa = parseInt(helper.verificarDecodificarPk((req.body || {}).empresa_id), 10);
        if (empresa > 0 && !await filiais.liberada(req, empresa)) {
            return res.status(422).json({ error: true, message: `A empresa ${empresa} não está liberada para você (Colaboradores > Liberação de filial).` });
        }
        const resultado = await service.criar(req.body || {});
        const id = resultado.data && resultado.data.id;
        if (id) await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: await paraLog(id), descricao: resultado.data.nome });
        res.status(201).json(resultado);
    } catch (erro) {
        if (!erro.status) console.error("Erro no controller caixa_carrinho.criar:", erro);
        responderErro(res, erro, "Erro ao cadastrar caixa/carrinho.");
    }
};

module.exports.atualizar = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (1001.03)');
    try {
        const id = parseInt(helper.verificarDecodificarPk(req.params.id), 10);
        await lerLiberado(req, id);
        const antes = await paraLog(id);
        const resultado = await service.atualizar(req.params.id, req.body || {});
        if (antes) await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes, depois: await paraLog(id), descricao: resultado.data && resultado.data.nome });
        res.json(resultado);
    } catch (erro) {
        if (!erro.status) console.error("Erro no controller caixa_carrinho.atualizar:", erro);
        responderErro(res, erro, "Erro ao atualizar caixa/carrinho.");
    }
};

// "Excluir" inativa o caixa/carrinho, preservando o histórico de uso
module.exports.remover = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'inativar', 'Excluir (1001.04)');
    try {
        const ids = String(req.params.id).split(',').map((v) => parseInt(helper.verificarDecodificarPk(v), 10));
        // Tudo ou nada: se algum selecionado estiver em uso, nenhum é inativado e a resposta lista os que impedem
        const emUso = [];
        for (const id of ids) {
            const caixa = await CaixaCarrinho.findOne({ where: { id }, raw: true });
            if (!caixa || !await filiais.liberada(req, caixa.empresa_id)) return res.status(404).json({ error: true, message: `Caixa/carrinho ${id} não encontrado.` });
            if (caixa && ['U', 'EM_USO', 'AC'].includes(caixa.situacao)) emUso.push(`${caixa.codigo || id} - ${caixa.nome}`);
        }
        if (emUso.length) {
            return res.status(409).json({ success: false, message: `Caixa/carrinho em uso ou aguardando conferência não pode ser inativado; libere-o pela separação.${ids.length > 1 ? ' Nenhum dos selecionados foi inativado.' : ''} ${emUso.join('; ')}` });
        }
        let resultado = null;
        for (const id of ids) {
            const antes = await paraLog(id);
            resultado = await service.remover(id);
            if (antes) await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes, depois: await paraLog(id), descricao: antes.nome });
        }
        res.json(ids.length > 1 ? { success: true, message: `${ids.length} caixas/carrinhos inativados.` } : resultado);
    } catch (erro) {
        if (!erro.status) console.error("Erro no controller caixa_carrinho.remover:", erro);
        responderErro(res, erro, "Erro ao inativar caixa/carrinho.");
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

/**
 * POST /caixa_carrinho/:id/liberar { motivo } — liberação manual (SAX Web, tela Caixas / carrinhos) do carrinho em uso
 * no celular ou aguardando conferência, pela rotina única do service (liberarManual). Permissão 1001.07.
 */
module.exports.liberar = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_LIBERAR, req.userId)) return semPermissao(res, 'liberar manualmente', 'Liberar carrinho manualmente (1001.07)');
    try {
        const id = parseInt(helper.verificarDecodificarPk(req.params.id), 10);
        const antes = await paraLog(id);
        const r = await service.liberarManual({
            caixaId: id, usuarioId: req.userId, motivo: (req.body || {}).motivo, origem: 'MaestriaTech', computador: 'MaestriaTech',
            empresasLiberadas: await filiais.permitidas(req),
        });
        if (antes) await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes, depois: await paraLog(id), descricao: `${antes.nome}: liberado manualmente. Motivo: ${String(req.body.motivo || '').trim()}` });
        res.json({ success: true, ...r, message: `Caixa/carrinho ${r.caixa.codigo} liberado.${r.pedido ? ` O registro ficou nas observações do pedido ${r.pedido}.` : ''}` });
    } catch (erro) {
        if (!erro.status) console.error("Erro no controller caixa_carrinho.liberar:", erro);
        responderErro(res, erro, "Erro ao liberar o caixa/carrinho.");
    }
};

module.exports.desvincular = async function (req, res) {
    try {
        const { caixa_id, usuario_id } = req.body;
        const usuarioId = req.userId || usuario_id;
        // Carrinho aguardando conferência ou em uso por outra pessoa: só com a 1001.07, pela liberação manual (com registro)
        if (caixa_id) {
            const caixa = await CaixaCarrinho.findOne({ where: { id: parseInt(helper.verificarDecodificarPk(caixa_id), 10) }, raw: true });
            const sit = caixa ? String(caixa.situacao || '').toUpperCase() : '';
            const deOutro = caixa && (sit === 'AC' || ((sit === 'U' || sit === 'EM_USO') && Number(caixa.usuario_atual_id) !== Number(usuarioId)));
            if (deOutro) {
                if (!await helper.verificarPermissao(PERMISSAO_LIBERAR, usuarioId)) {
                    return semPermissao(res, 'liberar manualmente (em uso por outra pessoa ou aguardando conferência)', 'Liberar carrinho manualmente (1001.07)');
                }
                const r = await service.liberarManual({
                    caixaId: caixa.id, usuarioId, motivo: (req.body.motivo || 'Liberado pelo aplicativo de celular'), origem: 'aplicativo', computador: 'APLICATIVO',
                    empresasLiberadas: await filiais.permitidas(req),
                });
                return res.json({ success: true, ...r, message: `Caixa/carrinho ${r.caixa.codigo} liberado.` });
            }
        }
        const resultado = await service.desvincular(caixa_id, usuarioId);
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller caixa_carrinho.desvincular:", erro);
        res.status(erro && erro.status ? erro.status : 400).json({ error: true, message: erro.message || "Erro ao desvincular caixa/carrinho." });
    }
};

module.exports.obterHistorico = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_HISTORICO, req.userId)) return semPermissao(res, 'ver o histórico de uso de', 'Histórico de uso (1001.06)');
    try {
        const caixa = await lerLiberado(req, req.params.id);
        const resultado = await service.obterHistorico(caixa.id);
        res.json(resultado);
    } catch (erro) {
        if (erro.status) return responderErro(res, erro, "Erro ao consultar histórico do caixa/carrinho.");
        console.error("Erro no controller caixa_carrinho.obterHistorico:", erro);
        res.status(500).json({ error: true, message: erro.message || "Erro ao consultar histórico do caixa/carrinho." });
    }
};

/**
 * GET /caixa_carrinho/:id/resumo — prévia da listagem: o caixa com o uso atual e, com Histórico de uso (1001.06), a
 * quantidade de usos, o último uso e os 5 usos mais recentes. Sem a permissão o bloco vem `bloqueado` com o caminho.
 */
module.exports.resumo = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res, 'consultar', 'Consultar (1001.01)');
    try {
        const caixa = await lerLiberado(req, req.params.id);
        let uso;
        if (await helper.verificarPermissao(PERMISSAO_HISTORICO, req.userId)) {
            const historico = await service.obterHistorico(caixa.id);
            uso = { total: historico.length, ultimo: historico[0] ? historico[0].data_inicio : null, recentes: historico.slice(0, 5) };
        } else {
            uso = { bloqueado: `Você não tem permissão para ver o histórico de uso de caixas/carrinhos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Histórico de uso (1001.06)</small>` };
        }
        res.json({ ...caixa, uso });
    } catch (erro) {
        if (!erro.status) console.error("Erro no controller caixa_carrinho.resumo:", erro);
        responderErro(res, erro, "Erro ao consultar o resumo do caixa/carrinho.");
    }
};
