const service = require('../../services/parametro/empresa_parametros');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const EmpresaService = require('../../services/parametro/empresa');

// Gravar os parâmetros da empresa exige Empresas > Alterar (315.03); só valem as empresas liberadas ao usuário
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 315 - Cadastro/parâmetros de empresas';
async function podeGravar(req, res, empresaId) {
    if (!(await helper.verificarPermissao('315.03', req.userId))) {
        res.status(403).json({ message: `Você não tem permissão para alterar os parâmetros das empresas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Alterar (315.03)</small>` });
        return false;
    }
    if (!(await EmpresaService.liberada(req, Number(helper.verificarDecodificarPk(empresaId)) || 0))) {
        res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você (Parâmetros > Colaboradores > Liberação de filial).' });
        return false;
    }
    return true;
}

// Endereço público da API para montar a URL do webhook do XKEYchat (API_URL_PUBLICA no .env, opcional)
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
        foto_obrigatoria_faturamento_entrada: 'Foto obrigatória no faturamento de entrada (app)',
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
        if (!(await EmpresaService.liberada(req, Number(helper.verificarDecodificarPk(empresaId)) || 0))) {
            return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você (Parâmetros > Colaboradores > Liberação de filial).' });
        }
        const resultado = await service.obterPorEmpresa(empresaId, baseUrl(req));
        res.json(resultado);
    } catch (erro) {
        console.error("Erro no controller empresa_parametros.obter:", erro);
        responderErro(res, erro, "Erro ao consultar parâmetros da empresa.");
    }
};

module.exports.salvar = async function (req, res) {
    try {
        const dados = req.body || {};
        if (!(await podeGravar(req, res, dados.empresa_id))) return;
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

// POST /empresa_parametros/:empresa_id/whatsapp_chave — nova chave do webhook do XKEYchat
module.exports.novaChaveWebhook = async function (req, res) {
    try {
        if (!(await podeGravar(req, res, req.params.empresa_id))) return;
        const resultado = await service.novaChaveWebhook(req.params.empresa_id, baseUrl(req));
        await auditoria.registrar(req, {
            ...LOG, registroId: resultado.empresa_id, acao: 'A', rotulos: { chave_webhook: 'Chave do webhook do XKEYchat' },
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
