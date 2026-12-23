const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const qive = require('../../services/vendas/qive/cliente');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const dfe = require('../../services/fiscal/dfe/configuracao');

/*
 * Parâmetros e Configurações > Integrações > Qive (antes, menu "Integrações > Qive" da tela Empresas do desktop,
 * uFrmParametroIntegracaoQive.pas): liga a captura de notas da empresa e guarda o acesso da API, usado pelas telas Notas
 * Fiscais, Notas Fiscais de Serviço e Conhecimentos de Transporte Qive (services/vendas/qive).
 *
 *   GET  /empresa/:id/integracao_qive            configuração (API ID e API KEY nunca voltam)
 *   PUT  /empresa/:id/integracao_qive            grava (API ID ou API KEY vazios mantêm os atuais)
 *   POST /empresa/:id/integracao_qive/testar     consulta uma nota recebida hoje, só leitura
 *
 * Permissões: 1014 (.01 consultar, .03 alterar, .06 testar) ou, na transição, 315 (.01 / .03), como as outras integrações.
 * INTEGRACAO_AUTOMATICA não aparece na tela (nenhuma rotina do desktop a usa) e o valor gravado é mantido.
 * A tabela não tem unicidade por empresa: vale a linha de menor ID, a mesma que as consultas usam.
 */

const PERMISSOES = {
    consultar: ['1014.01', '315.01'],
    alterar: ['1014.03', '315.03'],
    testar: ['1014.06', '315.03'],
};
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = { consultar: 'Consultar (1014.01)', alterar: 'Alterar (1014.03)', testar: 'Testar conexão (1014.06)' };
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const DFE_NA_WEB = 'A busca de documentos recebidos na SEFAZ desta empresa é feita pelo MaestriaTech. A Qive também busca na SEFAZ com o certificado da empresa, e duas buscas no mesmo CNPJ fazem a SEFAZ bloquear as consultas (656). Antes de ligar a Qive, passe a empresa para "MaestriaTech desktop" em Vendas > Documentos fiscais recebidos > Certificado digital e configuração.';

const TABELA = () => `${bancoEmpresa.prefixo()}_principal.integracao_qive`;
const texto = (v) => String(v ?? '').trim();
const sn = (v, atual) => (v === undefined ? atual : (texto(v).toUpperCase() === 'S' ? 'S' : 'N'));

const LOG = {
    tabela: 'integracao_qive',
    entidade: 'Integração Qive',
    rotulos: { ativo: 'Integração ativa', homologacao: 'Ambiente', api_id: 'API ID', api_key: 'API KEY' },
};

async function permitido(req, res, tipo, acao) {
    for (const codigo of PERMISSOES[tipo]) {
        if (await helper.verificarPermissao(codigo, req.userId)) return true;
    }
    res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_1014} &gt; Marcar ${FUNCOES[tipo]}</small>`,
    });
    return false;
}

async function empresaExiste(req) {
    const { id } = req.params;
    if (!/^\d+$/.test(String(id)) || !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

/** Dados da tela (sem as chaves). Sem linha gravada, vale o inicial do desktop: desligada e em homologação. */
function paraTela(empresaId, c) {
    return {
        empresa_id: Number(empresaId), configurado: !!c, ativo: c && c.ativo ? 'S' : 'N', homologacao: !c || c.homologacao ? 'S' : 'N',
        api_id_configurado: !!(c && c.apiId), chave_configurada: !!(c && c.apiKey),
    };
}

/** Para o log: as chaves nunca aparecem, só se estão configuradas ou se foram trocadas. */
function paraLog(t, novas = {}) {
    const chave = (nova, antes) => (nova ? (antes ? 'alterada' : 'configurada') : (antes ? 'configurada' : ''));
    return {
        ativo: t.ativo, homologacao: t.homologacao === 'S' ? 'Homologação' : 'Produção',
        api_id: chave(novas.apiId, t.api_id_configurado), api_key: chave(novas.apiKey, t.chave_configurada),
    };
}

/** Confere o corpo: { dados, problemas }. O que não veio mantém o valor atual. */
function montarDados(corpo, atual) {
    const b = corpo || {};
    const dados = { ativo: sn(b.ativo, atual.ativo), homologacao: sn(b.homologacao, atual.homologacao), apiId: texto(b.api_id), apiKey: texto(b.api_key) };
    const problemas = [];
    if (dados.apiId.length > 255) problemas.push('API ID aceita no máximo 255 caracteres');
    if (dados.apiKey.length > 255) problemas.push('API KEY aceita no máximo 255 caracteres');
    if (/[^\x21-\x7e]/.test(dados.apiId)) problemas.push('API ID inválido (não use espaços nem acentos)');
    if (/[^\x21-\x7e]/.test(dados.apiKey)) problemas.push('API KEY inválida (não use espaços nem acentos)');
    if (dados.ativo === 'S') {
        if (!dados.apiId && !atual.api_id_configurado) problemas.push('Para ligar, informe o API ID');
        if (!dados.apiKey && !atual.chave_configurada) problemas.push('Para ligar, informe a API KEY');
    }
    return { dados, problemas };
}

module.exports.obter = async function (req, res) {
    try {
        if (!await permitido(req, res, 'consultar', 'consultar a integração com a Qive')) return;
        if (!await empresaExiste(req)) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(paraTela(req.params.id, await qive.configuracao(req.params.id)));
    } catch (erro) {
        console.error('Erro em integracao_qive.obter:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar a integração com a Qive.' });
    }
};

module.exports.salvar = async function (req, res) {
    try {
        if (!await permitido(req, res, 'alterar', 'alterar a integração com a Qive')) return;
        if (!await empresaExiste(req)) return res.status(404).json({ message: NAO_LIBERADA });
        const empresaId = Number(req.params.id);
        const antes = paraTela(empresaId, await qive.configuracao(empresaId));
        const { dados, problemas } = montarDados(req.body, antes);
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
        if (dados.ativo === 'S' && antes.ativo !== 'S' && await dfe.bancoAtualizado()) {
            const c = await dfe.ler(empresaId);
            if (c && c.processadoPor === 'WEB') return res.status(409).json({ message: DFE_NA_WEB });
        }

        const valores = { empresaId, ativo: dados.ativo, homologacao: dados.homologacao, apiId: dados.apiId, apiKey: dados.apiKey };
        const [linha] = await db_principal.query(`SELECT ID id FROM ${TABELA()} WHERE EMPRESA_ID = :empresaId ORDER BY ID LIMIT 1`,
            { type: QueryTypes.SELECT, replacements: { empresaId } });
        if (linha) {
            await db_principal.query(`UPDATE ${TABELA()} SET ATIVO = :ativo, HOMOLOGACAO = :homologacao${dados.apiId ? ', API_ID = :apiId' : ''}${dados.apiKey ? ', API_KEY = :apiKey' : ''} WHERE ID = :id`,
                { type: QueryTypes.UPDATE, replacements: { ...valores, id: linha.id } });
        } else {
            await db_principal.query(`INSERT INTO ${TABELA()} (EMPRESA_ID, ATIVO, HOMOLOGACAO, API_ID, API_KEY) VALUES (:empresaId, :ativo, :homologacao, :apiId, :apiKey)`,
                { type: QueryTypes.INSERT, replacements: valores });
        }

        const depois = paraTela(empresaId, await qive.configuracao(empresaId));
        await auditoria.registrar(req, {
            ...LOG, registroId: empresaId, acao: linha ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linha ? paraLog(antes) : null,
            depois: { ...paraLog(depois), ...(({ api_id, api_key }) => ({ api_id, api_key }))(paraLog(antes, dados)) },
        });
        if (dados.ativo === 'S') {
            await require('./integracoes').registrarAtivacao(req, empresaId, 'qive')
                .catch((e) => console.error('Qive: falha ao registrar a ativação na loja:', e.message));
        }
        res.json({ message: 'Integração com a Qive salva.', data: depois });
    } catch (erro) {
        console.error('Erro em integracao_qive.salvar:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar a integração com a Qive.' });
    }
};

/** Testa com os dados da tela (os que não vieram usam os gravados). Não grava nada. */
module.exports.testar = async function (req, res) {
    try {
        if (!await permitido(req, res, 'testar', 'testar a integração com a Qive')) return;
        if (!await empresaExiste(req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await qive.configuracao(req.params.id)) || { homologacao: true, apiId: '', apiKey: '' };
        const b = req.body || {};
        const conf = {
            homologacao: sn(b.homologacao, gravada.homologacao ? 'S' : 'N') === 'S',
            apiId: texto(b.api_id) || gravada.apiId, apiKey: texto(b.api_key) || gravada.apiKey,
        };
        if (!conf.apiId || !conf.apiKey) return res.json({ ok: false, motivo: 'Informe o API ID e a API KEY da Qive.' });
        if (/[^\x21-\x7e]/.test(conf.apiId + conf.apiKey)) return res.json({ ok: false, motivo: 'API ID ou API KEY com espaço ou acento: confira o que foi colado.' });
        try {
            await qive.testar(conf, new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10));
        } catch (e) {
            if (e instanceof ErroBaixa) return res.json({ ok: false, motivo: e.message.replace(qive.CONFIGURAR, '').trim() });
            throw e;
        }
        res.json({ ok: true, ambiente: conf.homologacao ? 'homologação' : 'produção' });
    } catch (erro) {
        console.error('Erro em integracao_qive.testar:', erro.message);
        res.status(500).json({ message: 'Erro ao testar a integração com a Qive.' });
    }
};

module.exports._teste = { montarDados, paraTela, paraLog };
