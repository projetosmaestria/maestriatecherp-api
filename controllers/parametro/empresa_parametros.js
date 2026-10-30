const service = require('../../services/parametro/empresa_parametros');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');

// Endereço público da API para montar a URL do webhook do Helena (API_URL_PUBLICA no .env, opcional)
function baseUrl(req) {
    if (bancoEmpresa.config('API_URL_PUBLICA')) return bancoEmpresa.config('API_URL_PUBLICA');
    const protocolo = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    return `${protocolo}://${req.headers['x-forwarded-host'] || req.get('host')}`;
}

const LOG = {
    tabela: 'empresa_parametros',
    entidade: 'Parâmetros da empresa',
    rotulos: {
        separacao_cegas: 'Separação às cegas', permitir_encerrar_pendente: 'Permitir encerrar com pendência',
        habilitar_separacao_caixa: 'Separação com caixa/carrinho', nomenclatura_caixa: 'Nomenclatura do caixa',
        status_iniciar_separacao: 'Status ao iniciar a separação', status_finalizar_separacao: 'Status ao finalizar a separação',
        whatsapp_faturamento_entrada: 'Enviar WhatsApp no faturamento de entrada (app)',
        mensagem_whatsapp_faturamento: 'Mensagem do WhatsApp',
    },
};

function paraLog(p) {
    if (!p) return null;
    const campos = Object.keys(LOG.rotulos);
    return Object.fromEntries(campos.map((c) => [c, p[c] ?? '']));
}

function responderErro(res, erro, padrao) {
    const status = erro.status || (/inválido/i.test(erro.message || '') ? 422 : 500);
    res.status(status).json({ error: true, message: erro.message || padrao });
}

module.exports.obter = async function (req, res) {
    try {
        const empresaId = req.params.empresa_id || req.query.empresa_id;
        const resultado = await service.obterPorEmpresa(empresaId, baseUrl(req));
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller empresa_parametros.obter:", erro);
        responderErro(res, erro, "Erro ao consultar parâmetros da empresa.");
    }
};

module.exports.salvar = async function (req, res) {
    try {
        const dados = req.body;
        const antes = await service.obterPorEmpresa(dados.empresa_id, baseUrl(req)).catch(() => null);
        const resultado = await service.salvar(dados, baseUrl(req));
        await auditoria.registrar(req, {
            ...LOG, registroId: resultado.data.empresa_id, acao: 'A',
            antes: paraLog(antes), depois: paraLog(resultado.data), descricao: `empresa ${resultado.data.empresa_id}`,
        });
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller empresa_parametros.salvar:", erro);
        responderErro(res, erro, "Erro ao salvar parâmetros da empresa.");
    }
};

// POST /empresa_parametros/:empresa_id/whatsapp_chave — nova chave do webhook do Helena
module.exports.novaChaveWebhook = async function (req, res) {
    try {
        const resultado = await service.novaChaveWebhook(req.params.empresa_id, baseUrl(req));
        await auditoria.registrar(req, {
            ...LOG, registroId: resultado.empresa_id, acao: 'A', rotulos: { chave_webhook: 'Chave do webhook do Helena' },
            antes: { chave_webhook: 'anterior' }, depois: { chave_webhook: 'nova chave gerada' }, descricao: `empresa ${resultado.empresa_id}`,
        });
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller empresa_parametros.novaChaveWebhook:", erro);
        responderErro(res, erro, "Erro ao gerar a chave do webhook.");
    }
};

// POST /empresa_parametros/:empresa_id/whatsapp_previa { mensagem } — pré-visualização com dados de exemplo
module.exports.previaWhatsapp = async function (req, res) {
    try {
        res.json(service.previaMensagem((req.body || {}).mensagem));
    } catch (erro) {
        responderErro(res, erro, "Erro ao montar a pré-visualização.");
    }
};
